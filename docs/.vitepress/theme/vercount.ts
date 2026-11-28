/**
 * vercount.ts — 站点访问量统计（Vercount，不蒜子兼容的开源计数服务）。
 *
 * 接入方式与 imageZoom.ts / sidebarAutoExpand.ts 同一模式：
 *   - installVercount(router)：SSR 守卫 + 显式首次调用 + 链式包裹 router.onAfterRouteChange
 *   - VitePress 初始水合不触发 onAfterRouteChange（先例见 sidebarAutoExpand.ts 的
 *     「首次加载」注释），所以首次访问在这里显式计数，SPA 切页由钩子补触发
 *     —— 恰好每次页面访问上报一次，不重复、不漏计
 *
 * 计数语义：
 *   - 全站所有页面（含章节页）都触发：搜索引擎深链进章节页也算一次访问；
 *     「多少人」由服务端按 Cookie 去重（site_uv），本地 dev 与生产按 host 分开计数
 *   - 数字展示：首页/统计页手写的 <span id="vercount_value_site_pv|site_uv">，
 *     脚本执行时按 ID 自动回填；服务不可达时保持占位符，优雅降级
 */

import type { Router } from 'vitepress'

// Vercount 当前推荐的脚本端点（curl 实测 200；换域名只改这一处）
const VERCOUNT_SCRIPT_URL = 'https://events.vercount.one/js'
// 脚本节点 id：重复挂载前先移除旧节点，避免同一脚本重复执行
const SCRIPT_ID = 'vercount-stats'

/**
 * 上报一次页面访问：移除旧脚本节点后重新挂载，脚本执行时
 * 向 Vercount 上报（POST，不依赖 Referrer）并回填页面上的 vercount span。
 */
function trackVisit() {
  const previous = document.getElementById(SCRIPT_ID)
  if (previous) previous.remove()

  const script = document.createElement('script')
  script.id = SCRIPT_ID
  script.src = VERCOUNT_SCRIPT_URL
  script.defer = true
  document.head.appendChild(script)
}

export function installVercount(router: Router) {
  if (typeof window === 'undefined') return

  // 首次加载（初始水合不触发 onAfterRouteChange）
  trackVisit()

  const previousOnAfterRouteChange = router.onAfterRouteChange

  router.onAfterRouteChange = async (to) => {
    await previousOnAfterRouteChange?.(to)
    trackVisit()
  }
}
