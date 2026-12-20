/**
 * devImport — 本地「导入电子书」按钮的 Vite 插件。
 *
 * 只在 dev server（`vitepress dev`）里生效：挂载本地导入接口、往每个页面注入悬浮按钮脚本。
 * apply: 'serve' → `vitepress build` 不加载；`vitepress preview` 虽会读到插件对象，但 serve 钩子不生效。
 * 停用或回滚：从 config.mts 的 vite.plugins 里去掉 devImport() 即可，不影响其它功能。
 *
 * 失败怎么看见：接口与界面所有日志都带 `[dev-import]` 前缀（dev server 终端 + 浏览器 console）；
 * 接口不可用时按钮不渲染，并 console.warn 原因。
 *
 * 重启：不要调 Vite 的 server.restart()。VitePress 1.6.4 的 createServer 只创建一次插件实例，
 * Vite 重启会复用旧实例，站内搜索索引把页面加第二遍而抛错，且 books.json / 侧边栏不会重新加载。
 * 正确路径是改配置依赖文件的 mtime，走 VitePress 自己的「配置变更 → 整体重建」。
 */
import { mkdtempSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createImportApi, sweepStaleStaging } from '../../../scripts/import-workflow.mjs'

const LOG_TAG = '[dev-import]'
const STAGING_PREFIX = 'readbooks-dev-import-'
// 相对站点 base 的按钮入口脚本；不经 config 引入，改界面不会触发 dev server 重启
const CLIENT_SRC = '.vitepress/dev-import/client.js'

/** @param {{ restartFile?: string }} [options] restartFile 仅测试注入；默认碰本插件源文件（配置依赖） */
export function devImport(options = {}) {
  const restartFile = options.restartFile || fileURLToPath(import.meta.url)
  return {
    name: 'craftx:dev-import',
    apply: 'serve',

    configureServer(server) {
      // VitePress 把 config.mts 打包后再加载，但注入的 import.meta.dirname 仍指向本文件的源位置
      const root = resolve(import.meta.dirname, '../../..')
      const stale = sweepStaleStaging(tmpdir())
      if (stale.length > 0) server.config.logger.info(`${LOG_TAG} 已清理 ${stale.length} 个过期暂存目录`)
      // 上传的 EPUB 放系统临时目录：不进仓库，本轮 httpServer 关闭时整体删除
      const stagingDir = mkdtempSync(join(tmpdir(), STAGING_PREFIX))
      // 每次 configureServer 自己一份 api：旧 httpServer 的 close 不得关掉新一轮接口
      const api = createImportApi({
        root,
        base: server.config.base,
        stagingDir,
        onRestart: () => {
          const now = new Date()
          utimesSync(restartFile, now, now)
        },
      })
      server.middlewares.use(api)
      server.httpServer?.once('close', () => api.close())
      server.config.logger.info(`${LOG_TAG} 本地导入接口就绪（仅本机可用）`)
    },

    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const base = ctx?.server?.config?.base || '/'
        return {
          tags: [{ tag: 'script', attrs: { type: 'module', src: `${base}${CLIENT_SRC}` }, injectTo: 'body-prepend' }],
        }
      },
    },
  }
}
