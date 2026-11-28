/**
 * vercount.ts — 站点访问量统计（Vercount，不蒜子兼容的开源计数服务）。
 *
 * 接入方式与 imageZoom.ts / sidebarAutoExpand.ts 同一模式，但首屏钩子语义相反：
 *   - VitePress 1.6.4 客户端启动时会无条件调用 router.go()
 *     （dist/client/app/index.js），go() 末尾必然触发 onAfterRouteChange
 *   - 所以首屏由 installVercount 显式计数一次、钩子跳过首跳；之后每次
 *     SPA 切页由钩子计数一次 —— 首屏恰好 1 次
 *
 * 计数语义：
 *   - 全站所有页面（含章节页）都触发；site_uv 由服务端按 Cookie 去重，
 *     本地 dev 与生产按 host 分开计数
 *   - 数字展示：首页/统计页的 <span id="vercount_value_site_pv|site_uv">，
 *     脚本执行时按 ID 回填
 *   - 降级：脚本本身加载失败时保持占位符「…」；脚本已加载但 API 不可达时，
 *     脚本自身会回落到 localStorage 上次成功的值（不是「…」）
 *
 * 已知限制（评审 P1-1，本次未处理）：脚本在「执行时」才读
 * window.location.href，且移除在途脚本不会取消其执行；极快连续切页时
 * 可能出现「中间页漏计、最后页被计两次」。
 */

import type { Router } from 'vitepress'

// Vercount 当前推荐的脚本端点（curl 实测 200；换域名只改这一处）
const VERCOUNT_SCRIPT_URL = 'https://events.vercount.one/js'
// 脚本节点 id：重复挂载前先移除旧节点，避免同一脚本重复执行
const SCRIPT_ID = 'vercount-stats'

/** 上报一次页面访问：移除旧脚本节点后重新挂载。 */
function trackVisit() {
  const previous = document.getElementById(SCRIPT_ID)
  if (previous) previous.remove()

  const script = document.createElement('script')
  script.id = SCRIPT_ID
  script.src = VERCOUNT_SCRIPT_URL
  // 动态插入的 script 默认 async，defer 属性无效
  script.async = true
  document.head.appendChild(script)
}

export function installVercount(router: Router) {
  if (typeof window === 'undefined') return

  // 首屏计数一次；随后 router.go() 触发的首跳钩子会跳过
  trackVisit()

  const previousOnAfterRouteChange = router.onAfterRouteChange
  let isFirstRoute = true

  router.onAfterRouteChange = async (to) => {
    await previousOnAfterRouteChange?.(to)
    // VitePress 启动时的 router.go() 也会走这里，避免与首屏调用重复上报
    if (isFirstRoute) {
      isFirstRoute = false
      return
    }
    trackVisit()
  }
}
