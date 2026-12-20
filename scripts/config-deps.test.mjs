/**
 * config-deps.test.mjs — VitePress 配置依赖链的守卫。
 *
 * VitePress 用 esbuild 把 docs/.vitepress/config.mts 连同它引用到的模块打成一个文件再加载。
 * 这条链上「写死路径的 import（含字面量的 import()）」都会被打进包：
 * - 带 shebang（#!/usr/bin/env node）的脚本一旦入链，打包后 #! 出现在文件中间，构建直接语法报错
 *   （本地导入按钮上线时就栽在这里：单测与冒烟都走 Node 直加载，只有真实构建能暴露）；
 * - 导入/校验类 CLI 脚本一旦入链就变成配置依赖，改一下脚本就重启 dev server、打断正在跑的导入。
 * 需要运行时才加载的脚本必须用非字面量的动态 import（见 scripts/import-workflow.mjs 的 loadScript）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const configPath = join(root, 'docs', '.vitepress', 'config.mts')
// 这些脚本既是 CLI（带 shebang）又会频繁修改，不得进入配置依赖链
const CLI_SCRIPTS = [
  'scripts/import-book.mjs',
  'scripts/verify-import.mjs',
  'scripts/audit-content.mjs',
  'scripts/check-deadlinks.mjs',
]

/** 取 source 里的字面量模块说明符：`… from 'x'`、副作用 `import 'x'`、字面量 `import('x')` */
function literalSpecifiers(source) {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1')
  const found = new Set()
  for (const pattern of [/\bfrom\s*["']([^"']+)["']/g, /\bimport\s*["']([^"']+)["']/g, /\bimport\s*\(\s*["']([^"']+)["']/g]) {
    for (const match of code.matchAll(pattern)) found.add(match[1])
  }
  return [...found]
}

/** 从 entry 出发，沿字面量相对导入可达的全部文件（省略扩展名的 ./genres 解析到 genres.ts） */
function collectReachable(entry) {
  const seen = new Set()
  const visit = file => {
    if (seen.has(file) || !existsSync(file)) return
    seen.add(file)
    for (const specifier of literalSpecifiers(readFileSync(file, 'utf8'))) {
      if (!specifier.startsWith('.')) continue
      const target = resolve(dirname(file), specifier)
      const hit = [target, `${target}.ts`, `${target}.mts`, `${target}.js`, `${target}.mjs`].find(existsSync)
      if (hit) visit(hit)
    }
  }
  visit(entry)
  return [...seen]
}

const reachable = collectReachable(configPath)
const rel = file => relative(root, file).split('\\').join('/')

test('依赖链遍历有效：配置、本地导入插件与其编排模块都在链上', () => {
  for (const expected of ['docs/.vitepress/config.mts', 'docs/.vitepress/dev-import/index.mjs', 'scripts/import-workflow.mjs']) {
    assert.equal(reachable.some(file => rel(file) === expected), true, `${expected} 应在配置依赖链上`)
  }
})

test('配置依赖链上没有任何以 shebang 开头的文件（esbuild 打包配置时会直接语法报错）', () => {
  const withShebang = reachable.filter(file => readFileSync(file, 'utf8').startsWith('#!'))
  assert.deepEqual(withShebang.map(rel), [], '这些文件被 config.mts 引用，不能以 #! 开头')
})

test('导入/校验类 CLI 脚本不进入配置依赖链（否则改脚本会重启 dev server、打断导入）', () => {
  const onChain = CLI_SCRIPTS.filter(script => reachable.some(file => rel(file) === script))
  assert.deepEqual(onChain, [], '这些脚本只能在运行时按需加载')
})
