# nuxt-api-gen

Генерирует типы и SDK-методы из OpenAPI/Swagger-схемы, чтобы вызывать API в Nuxt через composable по имени метода с подсказками TypeScript.

## Установка

Запустите в папке, куда нужно положить файлы (например, `app/` в Nuxt 4):

```bash
npx nuxt-api-gen
```

Будут созданы:

```
api-gen/config.json        # настройки генератора
api-gen/generate.mjs       # генератор
composables/useApi.ts
composables/useApiService.ts
composables/useFormData.ts
```

Если файл уже существует, CLI спросит, заменять ли его: `y` — да, `n` — нет, `a` — да для всех, `s` — нет для всех.

В конце CLI предложит установить `openapi-typescript` (`npm i -D openapi-typescript`), если он ещё не установлен в проекте.

Флаги:

- `--force` / `-y` — заменить все существующие файлы без вопросов
- `--skip` — не трогать существующие файлы

## Настройка

**Сначала настройте `api-gen/config.json`:**

```json
{
  "swaggerUrl": "https://example.com/swagger.json",
  "outputFile": "apiMethods.ts",
  "outputPath": "../api/",
  "rmMethodPrefix": true
}
```

| Поле             | Описание                                                              |
| ---------------- | --------------------------------------------------------------------- |
| `swaggerUrl`     | URL OpenAPI-схемы (JSON)                                              |
| `outputFile`     | имя файла SDK; рядом создаётся `*.types.ts`                           |
| `outputPath`     | папка для сгенерированных файлов относительно `api-gen/`              |
| `rmMethodPrefix` | убирать префикс тега из `operationId` (`users_list` → `list`)         |

Затем, если вы отказались от установки в CLI, установите зависимость:

```bash
npm i -D openapi-typescript
```

Добавьте скрипт в `package.json`:

```json
"scripts": {
  "api:gen": "node api-gen/generate.mjs"
}
```

И запустите генерацию:

```bash
npm run api:gen
```

## Использование

```ts
// Прямой вызов
const api = useApi()
const users = await api.users.list({ page: 1 })

// Реактивно: GET вызывается автоматически, остальные — через execute()
const { data, loading, error, reload } = useApiService().users.list({ page: 1 })
const { execute } = useApiService().users.create({ name: 'John' })
```

### Base URL

`useApi` берёт `baseURL` из `runtimeConfig.public.apiBase`:

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  runtimeConfig: {
    public: { apiBase: 'https://api.example.com' } // или env NUXT_PUBLIC_API_BASE
  }
})
```

Заголовки авторизации, обработку ошибок и другие интерсепторы добавляйте в `$fetch.create(...)` в `composables/useApi.ts`.
