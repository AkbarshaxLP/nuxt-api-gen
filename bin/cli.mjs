#!/usr/bin/env node
// Копирует шаблоны из src/ пакета в текущую папку.
// Использование: npx nuxt-api-gen [--force | -y] [--skip]
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const DEP = 'openapi-typescript'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const templateDir = path.resolve(__dirname, '../src')
const targetDir = process.cwd()

const argv = process.argv.slice(2)
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`
nuxt-api-gen — копирует генератор API и composables в текущую папку

Использование:
  npx nuxt-api-gen            спрашивать перед заменой существующих файлов
  npx nuxt-api-gen --force    заменить все существующие файлы без вопросов (alias: -y)
  npx nuxt-api-gen --skip     не трогать существующие файлы
`)
  process.exit(0)
}

// 'ask' | 'all' (заменять всё) | 'none' (пропускать всё)
let mode = argv.includes('--force') || argv.includes('-y')
  ? 'all'
  : argv.includes('--skip') ? 'none' : 'ask'

const c = {
  green: s => `\x1b[32m${s}\x1b[0m`,
  yellow: s => `\x1b[33m${s}\x1b[0m`,
  cyan: s => `\x1b[36m${s}\x1b[0m`,
  bold: s => `\x1b[1m${s}\x1b[0m`,
  dim: s => `\x1b[2m${s}\x1b[0m`
}

function listFiles(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? listFiles(full, base) : [path.relative(base, full)]
  })
}

// Очередь строк ввода: при вводе через pipe readline может прочитать
// несколько ответов сразу, поэтому не теряем их между вопросами.
let rl = null
let stdinClosed = false
const lines = []
let waiting = null

function initInput() {
  rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY })
  rl.on('line', (line) => {
    if (waiting) { const w = waiting; waiting = null; w(line) } else lines.push(line)
  })
  rl.on('close', () => {
    stdinClosed = true
    if (waiting) { const w = waiting; waiting = null; w(null) }
  })
}

async function ask(question) {
  if (!rl) initInput()
  process.stdout.write(question)
  let line
  if (lines.length > 0) line = lines.shift()
  else if (stdinClosed) line = null
  else line = await new Promise(resolve => { waiting = resolve })
  if (!process.stdin.isTTY) process.stdout.write(`${line ?? ''}\n`)
  return line === null ? null : line.trim().toLowerCase()
}

async function shouldOverwrite(relPath) {
  if (mode === 'all') return true
  if (mode === 'none') return false

  while (true) {
    const answer = await ask(
      `${c.yellow('?')} Файл ${c.bold(relPath)} уже существует. Заменить? `
      + c.dim('[y] да / [n] нет / [a] да для всех / [s] нет для всех: ')
    )
    if (answer === null) { mode = 'none'; return false } // ввод закрыт
    if (['y', 'yes', 'д', 'да'].includes(answer)) return true
    if (['n', 'no', 'н', 'нет', ''].includes(answer)) return false
    if (['a', 'all'].includes(answer)) { mode = 'all'; return true }
    if (['s', 'skip'].includes(answer)) { mode = 'none'; return false }
  }
}

async function main() {
  if (!fs.existsSync(templateDir)) {
    console.error('Не найдена папка шаблонов пакета:', templateDir)
    process.exit(1)
  }

  console.log(`${c.cyan('nuxt-api-gen')} → ${targetDir}\n`)

  const created = []
  const replaced = []
  const skipped = []

  for (const relPath of listFiles(templateDir)) {
    const src = path.join(templateDir, relPath)
    const dest = path.join(targetDir, relPath)
    const shown = relPath.split(path.sep).join('/')

    if (fs.existsSync(dest)) {
      if (!(await shouldOverwrite(shown))) {
        skipped.push(shown)
        continue
      }
      replaced.push(shown)
    } else {
      created.push(shown)
    }

    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(src, dest)
  }

  console.log('')
  created.forEach(f => console.log(`  ${c.green('+ создан')}    ${f}`))
  replaced.forEach(f => console.log(`  ${c.yellow('~ заменён')}   ${f}`))
  skipped.forEach(f => console.log(`  ${c.dim('- пропущен')}  ${f}`))
  console.log('')

  const depInstalled = await offerInstall()
  rl?.close()

  const steps = [
    ...(depInstalled ? [] : [`Установите зависимость:   ${c.bold(`npm i -D ${DEP}`)}`]),
    `Добавьте скрипт в package.json:\n       ${c.dim('"api:gen": "node api-gen/generate.mjs"')}`,
    `Запустите генерацию:      ${c.bold('npm run api:gen')}`
  ]

  console.log(`
${c.green('✔ Готово!')}

${c.bold(c.yellow('⚠ Сначала настройте api-gen/config.json:'))}
  ${c.cyan('swaggerUrl')}      — URL OpenAPI/Swagger схемы (JSON)
  ${c.cyan('outputFile')}      — имя файла SDK (по умолчанию apiMethods.ts)
  ${c.cyan('outputPath')}      — папка для сгенерированных файлов относительно api-gen/
  ${c.cyan('rmMethodPrefix')}  — убирать префикс тега из имени метода

Затем:
${steps.map((s, i) => `  ${i + 1}. ${s}`).join('\n')}
`)
}

// Ближайший package.json вверх по дереву (CLI могут запустить, например, в app/)
function findPackageDir(dir) {
  let current = dir
  while (true) {
    if (fs.existsSync(path.join(current, 'package.json'))) return current
    const parent = path.dirname(current)
    if (parent === current) return null
    current = parent
  }
}

// Спрашивает и устанавливает openapi-typescript. Возвращает true, если он установлен.
async function offerInstall() {
  const pkgDir = findPackageDir(targetDir)
  if (!pkgDir) return false

  const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'))
  if (pkg.dependencies?.[DEP] || pkg.devDependencies?.[DEP]) {
    console.log(`${c.dim('=')} ${DEP} уже установлен`)
    return true
  }

  const answer = await ask(`${c.yellow('?')} Установить ${c.bold(`npm i -D ${DEP}`)}? ${c.dim('[Y/n]: ')}`)
  if (answer === null || !['', 'y', 'yes', 'д', 'да'].includes(answer)) return false

  console.log('')
  const result = spawnSync(`npm install -D ${DEP}`, { cwd: pkgDir, stdio: 'inherit', shell: true })
  if (result.status !== 0) {
    console.log(`\n${c.yellow('!')} не удалось установить ${DEP}`)
    return false
  }
  return true
}

main().catch((error) => {
  rl?.close()
  console.error(error)
  process.exit(1)
})
