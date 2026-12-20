/**
 * dev-import-plugin.test.mjs — VitePress 插件 devImport()（../docs/.vitepress/dev-import/index.mjs）的规格测试。
 *
 * 测纯 Node 可测的部分：插件身份与生效范围、transformIndexHtml、configureServer 挂载的中间件、
 * 以及 restart 时只碰注入的 restartFile（绝不碰真实插件源文件）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

import { devImport } from '../docs/.vitepress/dev-import/index.mjs'
import { makeTmpDir, request } from './import-testkit.mjs'

const HTML = '<!doctype html>\n<html lang="zh-CN">\n  <head></head>\n  <body>\n    <div id="app"></div>\n  </body>\n</html>\n'
const CLIENT = '.vitepress/dev-import/client.js'

/** handler 应注入的唯一标签：module script，插到 body 最前 */
const expectedTags = base => [
  { tag: 'script', attrs: { type: 'module', src: `${base}${CLIENT}` }, injectTo: 'body-prepend' },
]

test('devImport：返回 VitePress 插件对象，name 固定、只在 dev server 生效（apply: serve）', () => {
  for (const plugin of [devImport(), devImport({})]) {
    assert.ok(plugin && typeof plugin === 'object', '应返回插件对象')
    assert.equal(plugin.name, 'craftx:dev-import')
    assert.equal(plugin.apply, 'serve')
  }
})

test('devImport：transformIndexHtml 是 { order, handler } 形式的对象钩子', () => {
  const { transformIndexHtml: hook } = devImport()

  assert.equal(typeof hook, 'object')
  assert.ok(hook !== null, 'transformIndexHtml 不应是 null')
  assert.equal('order' in hook, true, '钩子应带 order')
  assert.equal(typeof hook.handler, 'function')
})

test('devImport：handler 注入 module script 到 body-prepend，src = ctx.server.config.base + .vitepress/dev-import/client.js', async () => {
  const { transformIndexHtml: { handler } } = devImport()

  const result = await handler(HTML, { path: '/index.html', server: { config: { base: '/ReadBooks/' } } })

  assert.ok(Array.isArray(result.tags), '应返回 { tags: [...] }')
  assert.deepEqual(result.tags, expectedTags('/ReadBooks/'))
  assert.equal(result.tags.length, 1)
})

test('devImport：ctx.server 缺失时 base 按 /', async () => {
  const { transformIndexHtml: { handler } } = devImport()

  for (const ctx of [{ path: '/index.html' }, {}]) {
    const result = await handler(HTML, ctx)
    assert.deepEqual(result.tags, expectedTags('/'), JSON.stringify(ctx))
  }
})

test('devImport：base 为 / 时 src 不出现双斜杠', async () => {
  const { transformIndexHtml: { handler } } = devImport()

  const result = await handler(HTML, { path: '/index.html', server: { config: { base: '/' } } })

  assert.deepEqual(result.tags, expectedTags('/'))
})

test('devImport({ restartFile })：返回插件对象（与无参 / 空对象调用同一形状）', () => {
  const plugin = devImport({ restartFile: '/tmp/unused-restart-file' })
  assert.ok(plugin && typeof plugin === 'object')
  assert.equal(plugin.name, 'craftx:dev-import')
  assert.equal(plugin.apply, 'serve')
  assert.equal(typeof plugin.configureServer, 'function')
})

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** 模拟 Vite configureServer 传入的 server；middlewares.use 捕获挂上的函数 */
function mockViteServer({ restart } = {}) {
  const captured = { middleware: null }
  let closeCb = null
  const server = {
    config: { base: '/', logger: { info() {} } },
    middlewares: {
      use(fn) {
        captured.middleware = fn
      },
    },
    httpServer: {
      once(ev, cb) {
        if (ev === 'close') closeCb = cb
      },
    },
    restart: restart || (() => {}),
  }
  return {
    server,
    get middleware() {
      return captured.middleware
    },
    fireClose() {
      if (closeCb) closeCb()
    },
  }
}

/** 把插件挂上的中间件包进真实 127.0.0.1 HTTP server，便于带 Host/Origin 发请求 */
async function listenMiddleware(middleware) {
  const server = createServer((req, res) => {
    middleware(req, res, () => {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('fallthrough')
    })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    server,
    prefix: '/__dev-import/',
    close: () => new Promise(resolve => {
      server.close(() => resolve())
      server.closeAllConnections()
    }),
  }
}

function pluginHeaders(server, method = 'GET') {
  const host = `127.0.0.1:${server.address().port}`
  const headers = { host }
  if (!['GET', 'HEAD'].includes(method)) headers.origin = `http://${host}`
  return headers
}

test('configureServer：挂上的中间件是带 close 的函数；POST restart 只改 restartFile 的 mtime、不调 server.restart', async () => {
  const tmp = makeTmpDir('craftx-dev-import-restart-')
  const restartFile = join(tmp, 'restart-marker')
  const content = 'restart-token-please-dont-change\n'
  writeFileSync(restartFile, content, 'utf8')
  const past = new Date('2020-01-01T00:00:00Z')
  utimesSync(restartFile, past, past)
  const mtimeBefore = statSync(restartFile).mtimeMs

  let restartCalled = false
  const plugin = devImport({ restartFile })
  const mock = mockViteServer({ restart() { restartCalled = true } })
  let http
  try {
    plugin.configureServer(mock.server)
    assert.equal(typeof mock.middleware, 'function', 'configureServer 应通过 middlewares.use 挂上中间件')
    assert.equal(typeof mock.middleware.close, 'function', '中间件应带 close()')

    http = await listenMiddleware(mock.middleware)
    const res = await request(http.server, {
      method: 'POST',
      path: `${http.prefix}restart`,
      headers: pluginHeaders(http.server, 'POST'),
    })
    assert.equal(res.status, 202, `POST restart 应为 202，实际 ${res.status}：${res.body}`)
    assert.equal(JSON.parse(res.body).ok, true)

    await sleep(50)
    assert.equal(readFileSync(restartFile, 'utf8'), content, 'restartFile 内容必须不变')
    assert.ok(
      statSync(restartFile).mtimeMs > mtimeBefore,
      `restartFile mtime 必须变化（触发 Vite 监视重启），之前 ${mtimeBefore}，之后 ${statSync(restartFile).mtimeMs}`,
    )
    assert.equal(restartCalled, false, '不得调用 server.restart()')
  } finally {
    if (http) await http.close()
    mock.fireClose()
    if (mock.middleware?.close) mock.middleware.close()
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('configureServer：同一插件实例被 Vite 复用时，关闭旧 httpServer 不得拆掉新接口', async () => {
  const tmp = makeTmpDir('craftx-dev-import-reuse-')
  const restartFile = join(tmp, 'restart-marker')
  writeFileSync(restartFile, 'reuse\n', 'utf8')

  const plugin = devImport({ restartFile })
  const first = mockViteServer()
  const second = mockViteServer()
  let http1
  let http2
  try {
    plugin.configureServer(first.server)
    assert.equal(typeof first.middleware, 'function')
    http1 = await listenMiddleware(first.middleware)

    plugin.configureServer(second.server)
    assert.equal(typeof second.middleware, 'function')
    http2 = await listenMiddleware(second.middleware)

    await http1.close()
    first.fireClose()

    const res = await request(http2.server, {
      method: 'GET',
      path: `${http2.prefix}status`,
      headers: pluginHeaders(http2.server, 'GET'),
    })
    assert.equal(res.status, 200, `旧 httpServer 关闭后新接口应仍可用，实际 ${res.status}：${res.body}`)
    assert.equal(JSON.parse(res.body).ok, true)
    assert.notEqual(res.status, 503, '新中间件不得因旧 close 回调而返回 503 CLOSED')
  } finally {
    if (http2) await http2.close()
    if (http1) await http1.close()
    second.fireClose()
    first.fireClose()
    if (second.middleware?.close) second.middleware.close()
    if (first.middleware?.close) first.middleware.close()
    rmSync(tmp, { recursive: true, force: true })
  }
})
