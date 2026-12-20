// 本地「导入电子书」按钮入口：仅由 devImport 插件注入 dev server 的 HTML，
// 线上构建不含本文件。接口不可用（--host 暴露到局域网、守卫拒绝等）时不渲染按钮。
import { createApp } from 'vue'
import ImportPanel from './ImportPanel.vue'

const BASE = import.meta.env.BASE_URL || '/'
const API = `${BASE}__dev-import/`

fetch(`${API}status`, { cache: 'no-store' })
  .then(res => res.json())
  .then(status => {
    if (!status || !status.ok) throw new Error('status 返回异常')
    const root = document.createElement('div')
    root.id = 'dev-import-root'
    document.body.appendChild(root)
    // 挂在 VitePress 的 #app 之外：SPA 切页不卸载，导入结果不会因跳转丢失
    createApp(ImportPanel, { api: API }).mount(root)
  })
  .catch(error => {
    console.warn('[dev-import] 本地导入接口不可用，按钮不显示：', error?.message || error)
  })
