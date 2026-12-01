import { createSdk, type ApiSdk } from '~/api/apiMethods'

let sdk: ApiSdk | null = null

export function useApi(): ApiSdk {
  if (sdk) return sdk

  const config = useRuntimeConfig()

  const apiFetch = $fetch.create({
    baseURL: config.public.apiBase as string
  })

  sdk = createSdk(apiFetch)
  return sdk
}
