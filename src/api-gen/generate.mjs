// Генератор SDK для работы с API на основе $fetch из OpenAPI-схемы.
// Запуск: npm run api:gen (см. package.json)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import openapiTS, { astToString } from 'openapi-typescript'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'))
const { swaggerUrl, outputFile, outputPath, rmMethodPrefix } = config

const outputDir = path.resolve(__dirname, outputPath)
const typesFileName = outputFile.replace(/\.ts$/, '.types.ts')

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete']

function sanitizeName(name) {
  return name.replace(/[^a-zA-Z0-9_$]/g, '_').replace(/^[0-9]/, '_$&')
}

// Имя метода: operationId либо fallback из пути и метода
function buildMethodName(operation, apiPath, method) {
  if (operation.operationId) return sanitizeName(operation.operationId)

  const pathParts = apiPath.split('/').filter(p => p && !p.startsWith('{'))
  const name = method + pathParts
    .map(part => part
      .split(/[-_]/)
      .map(word => word.charAt(0).toUpperCase() + word.slice(1))
      .join(''))
    .join('')
  return sanitizeName(name)
}

// Предпочитаем application/json, иначе первый content-type
function pickContentType(content) {
  const types = Object.keys(content || {})
  if (types.length === 0) return null
  return types.includes('application/json') ? 'application/json' : types[0]
}

function buildMethodLine(apiPath, method, operation) {
  const pathParams = (apiPath.match(/{([^}]+)}/g) || []).map(p => p.slice(1, -1))
  const hasQuery = (operation.parameters || []).some(p => p.in === 'query')
  const requestContentType = ['post', 'put', 'patch'].includes(method)
    ? pickContentType(operation.requestBody?.content)
    : null
  const isMultipart = requestContentType === 'multipart/form-data'

  // Тип успешного ответа: первый 2xx с контентом, иначе void
  let responseType = 'void'
  const successEntry = Object.entries(operation.responses || {})
    .find(([code]) => /^2\d\d$/.test(code))
  if (successEntry) {
    const [code, response] = successEntry
    const responseContentType = pickContentType(response?.content)
    if (responseContentType) {
      responseType = `paths['${apiPath}']['${method}']['responses']['${code}']['content']['${responseContentType}']`
    }
  }

  const args = pathParams.map(p => `${p}: string | number`)
  if (requestContentType) {
    const bodyType = isMultipart
      ? 'FormData'
      : `NonNullable<paths['${apiPath}']['${method}']['requestBody']>['content']['${requestContentType}']`
    args.push(`body: ${bodyType}`)
  }
  if (hasQuery) {
    args.push(`query?: paths['${apiPath}']['${method}']['parameters']['query']`)
  }

  // Последний аргумент каждого метода — прямые опции $fetch,
  // спред в конце позволяет перекрыть всё (headers, query, method и т.д.)
  const argCount = args.length
  args.push('options?: NitroFetchOptions<NitroFetchRequest>')

  const urlTemplate = pathParams.length > 0
    ? '`' + pathParams.reduce((acc, p) => acc.replace(`{${p}}`, `\${${p}}`), apiPath) + '`'
    : `'${apiPath}'`

  const fetchOptions = [`method: '${method.toUpperCase()}'`]
  if (requestContentType) fetchOptions.push('body')
  if (hasQuery) fetchOptions.push('query')
  fetchOptions.push('...options')

  return {
    code: `(${args.join(', ')}) => fetcher<${responseType}>(${urlTemplate}, { ${fetchOptions.join(', ')} })`,
    argCount
  }
}

async function generate() {
  console.log(`Получение схемы: ${swaggerUrl}`)
  const response = await fetch(swaggerUrl, { headers: { Accept: 'application/json' } })
  if (!response.ok) throw new Error(`Не удалось получить схему: ${response.status} ${response.statusText}`)
  const schema = await response.json()
  if (!schema.paths) throw new Error('В схеме OpenAPI не найдены пути')

  fs.mkdirSync(outputDir, { recursive: true })

  console.log('Генерация типов (openapi-typescript)...')
  const ast = await openapiTS(schema)
  fs.writeFileSync(path.join(outputDir, typesFileName), astToString(ast))

  console.log('Генерация SDK-методов...')
  const groups = {}
  const httpVerbs = {}

  for (const [apiPath, pathItem] of Object.entries(schema.paths)) {
    if (!pathItem) continue

    for (const method of HTTP_METHODS) {
      const operation = pathItem[method]
      if (!operation) continue

      const groupName = sanitizeName((operation.tags || ['default'])[0])
      let methodName = buildMethodName(operation, apiPath, method)
      if (rmMethodPrefix && methodName.startsWith(`${groupName}_`)) {
        methodName = methodName.slice(groupName.length + 1)
      }

      const { code, argCount } = buildMethodLine(apiPath, method, operation)
      groups[groupName] ??= []
      groups[groupName].push(`    ${methodName}: ${code},`)
      httpVerbs[groupName] ??= {}
      httpVerbs[groupName][methodName] = { verb: method, args: argCount }
    }
  }

  let sdk = `// Автосгенерированный SDK для API\n`
  sdk += `// Источник: ${swaggerUrl}\n`
  sdk += `// Не редактировать вручную — запустите \`npm run api:gen\` для перегенерации.\n\n`
  sdk += `import type { $Fetch, NitroFetchOptions, NitroFetchRequest } from 'nitropack'\n`
  sdk += `import type { paths } from './${typesFileName.replace(/\.ts$/, '')}'\n\n`
  sdk += `export const createSdk = (fetcher: $Fetch<unknown, NitroFetchRequest>) => ({\n`
  for (const [groupName, methods] of Object.entries(groups)) {
    sdk += `  ${groupName}: {\n${methods.join('\n')}\n  },\n`
  }
  sdk += `})\n\n`
  sdk += `export type ApiSdk = ReturnType<typeof createSdk>\n\n`
  sdk += `// Метаданные методов SDK: HTTP-глагол (GET — авто-вызов в useApiService)\n`
  sdk += `// и число собственных аргументов без учёта options\n`
  sdk += `export const sdkMethodMeta = ${JSON.stringify(httpVerbs, null, 2)} as const\n`

  fs.writeFileSync(path.join(outputDir, outputFile), sdk)

  const methodCount = Object.values(groups).reduce((sum, m) => sum + m.length, 0)
  console.log(`Готово: ${methodCount} методов в ${Object.keys(groups).length} группах
  - Типы: ${path.join(outputDir, typesFileName)}
  - SDK:  ${path.join(outputDir, outputFile)}`)
}

generate().catch((error) => {
  console.error('Ошибка генерации API:', error)
  process.exit(1)
})
