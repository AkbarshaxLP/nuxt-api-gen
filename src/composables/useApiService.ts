import type { FetchError } from 'ofetch'
import type { NitroFetchOptions, NitroFetchRequest } from 'nitropack'
import { sdkMethodMeta, type ApiSdk } from '~/api/apiMethods'

type ApiServiceStatus = 'idle' | 'pending' | 'success' | 'error'

// Формат ошибки бэкенда (domain_error и т.п.)
export interface ApiErrorItem {
  key: string | null
  code: number
  show: boolean
  icon_type: string
  type: string
  messages: string[]
}

type FetchOpts = NitroFetchOptions<NitroFetchRequest>

// Любые опции $fetch (headers, query, timeout, signal и т.д.) — уходят
// в вызов как спред и перекрывают опции метода. Значения могут быть ref'ами:
// они разворачиваются в момент запроса, а не при создании сервиса.
// Плюс флаг execute: авто-вызов, по умолчанию true для GET и false для остальных.
type ApiServiceOptions = { [K in keyof FetchOpts]?: MaybeRef<FetchOpts[K]> } & {
  execute?: boolean
}

type ApiServiceResult<R, A extends unknown[]> = {
  data: Ref<R | undefined>
  error: Ref<ApiErrorItem[] | undefined>
  status: Ref<ApiServiceStatus>
  loading: ComputedRef<boolean>
  execute: (...args: A | []) => Promise<void>
  reload: (...args: A | []) => Promise<void>
}

type ApiServiceMethod<F> = F extends (...args: infer A) => Promise<infer R>
  ? (...args: A) => ApiServiceResult<R, A>
  : never

type ApiServiceSdk = {
  [G in keyof ApiSdk]: { [M in keyof ApiSdk[G]]: ApiServiceMethod<ApiSdk[G][M]> }
}

// Глубокая распаковка ref'ов в опциях. Функции (интерсепторы) и не-плоские
// объекты (FormData, Blob, Headers, AbortSignal…) передаются как есть.
function resolveDeep(value: unknown): unknown {
  if (isRef(value)) return resolveDeep(value.value)
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(resolveDeep)
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return value
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) out[key] = resolveDeep(item)
  return out
}

// Реактивное зеркало SDK на чистом $fetch: useApiService().organization.list()
// возвращает { data, error, status, execute, reload }.
export function useApiService(options: MaybeRefOrGetter<ApiServiceOptions> = {}): ApiServiceSdk {
  const api = useApi() as unknown as Record<string, Record<string, (...args: unknown[]) => Promise<unknown>>>
  const meta = sdkMethodMeta as Record<string, Record<string, { verb: string, args: number }>>

  return new Proxy({} as ApiServiceSdk, {
    get(_target, groupName) {
      if (typeof groupName !== 'string') return undefined

      return new Proxy({}, {
        get(_group, methodName) {
          if (typeof methodName !== 'string') return undefined

          return (...args: unknown[]) => {
            const methodMeta = meta[groupName]?.[methodName]
            const autoExecute = toValue(options)?.execute ?? methodMeta?.verb === 'get'

            const data = ref<unknown>()
            const error = ref<ApiErrorItem[]>()
            const status = ref<ApiServiceStatus>(autoExecute ? 'pending' : 'idle')
            const loading = computed(() => status.value === 'pending')

            async function execute(...overrideArgs: unknown[]) {
              // Опции разворачиваются на каждый запрос — ref'ы всегда свежие
              const { execute: _flag, ...fetchOptions }
                = resolveDeep(toValue(options)) as ApiServiceOptions

              // @click="execute" передаёт MouseEvent — не считаем его аргументом запроса
              const freshArgs = overrideArgs.filter(a => !(a instanceof Event))
              const callArgs = [...(freshArgs.length > 0 ? freshArgs : args)]

              // Собственные аргументы метода дополняем до полной арности,
              // позиционные опции (если переданы) сливаем с опциями сервиса
              const argCount = methodMeta?.args ?? callArgs.length
              const positionalOptions = callArgs[argCount] as object | undefined
              const finalArgs = callArgs.slice(0, argCount)
              finalArgs.length = argCount

              status.value = 'pending'
              error.value = undefined
              try {
                data.value = await api[groupName as string]![methodName as string]!(
                  ...finalArgs,
                  { ...fetchOptions, ...positionalOptions }
                )
                status.value = 'success'
              } catch (e) {
                error.value = (e as FetchError<ApiErrorItem[]>).data
                status.value = 'error'
              }
            }

            if (autoExecute) execute()

            return { data, error, status, loading, execute, reload: execute }
          }
        }
      })
    }
  })
}
