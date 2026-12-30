/**
 * navCore.mjs — 顶部导航纯构建逻辑（无 VitePress 运行时依赖）。
 *
 * 将「技术小册」（group 侧）与「电子书」（top 侧）各自收拢为单个顶级下拉菜单，
 * 避免新增 genre 时横向撑爆顶栏。下拉内不再按分类分组展开全部书，而是平铺预览
 * 少量书（各分类轮换），超出时末尾附「查看全部书籍」跳转到首页书架对应分区，
 * 保证菜单在常见视口高度下一屏放得下。
 */

import { groupBooks, FALLBACK } from './genres-registry.mjs'

/** 每个下拉最多预览的书数；其余通过末尾「查看全部书籍」到书架查看 */
export const NAV_PREVIEW_BOOKS = 5

const bookLink = book => ({
  text: book.title,
  link: `/books/${book.slug}/`,
})

/**
 * 构建首页书架直达链接（配合 HomePage.vue 解析 ?side=...&genre=...#shelf）。
 * @param {'group' | 'top'} side
 * @param {string} [genreKey] 不传时跳到整个分区
 */
export function buildShelfLink(side, genreKey) {
  const params = new URLSearchParams({ side })
  if (genreKey) params.set('genre', genreKey)
  return `/?${params.toString()}#shelf`
}

/**
 * 从某一侧的分类分组里轮换选取预览书：第一轮每个分类取第 1 本、第二轮取第 2 本，
 * 取满 limit 为止。分类顺序与组内顺序同书架默认分组（兜底「其他」组排最后），
 * 让每个分类在下拉里都有曝光，而不是被排在最前的分类占满。
 *
 * @param {Array<{ genre: { key: string } | null, books: Array<{ slug: string, title: string }> }>} groups
 * @param {number} limit
 * @returns {Array<{ slug: string, title: string }>}
 */
export function pickPreviewBooks(groups, limit) {
  const picked = []
  const queues = groups.map(group => [...group.books])
  while (picked.length < limit) {
    let taken = false
    for (const queue of queues) {
      if (queue.length === 0) continue
      picked.push(queue.shift())
      taken = true
      if (picked.length >= limit) break
    }
    // 所有分类都取空了仍没到 limit：没有更多书可取
    if (!taken) break
  }
  return picked
}

/**
 * 把某一侧的书收拢为一个顶级下拉：平铺预览书，超出预览条数时附「查看全部书籍」。
 * 该侧没有书时返回 null（不出现这个菜单）。
 *
 * @param {Array<{ slug: string, title: string, category?: string, genre?: string }>} books
 * @param {'group' | 'top'} side
 * @param {string} label
 * @param {number} previewCount
 */
function buildSideMenu(books, side, label, previewCount) {
  const groups = groupBooks(books, side)
  const total = groups.reduce((n, group) => n + group.books.length, 0)
  if (total === 0) return null
  const items = pickPreviewBooks(groups, previewCount).map(bookLink)
  if (total > previewCount) {
    items.push({
      text: `查看全部书籍（共 ${total} 本）→`,
      link: buildShelfLink(side),
    })
  }
  return { text: label, items }
}

/**
 * 根据 books.json 生成 VitePress themeConfig.nav 数组。
 * 顶级项恒定收拢为：首页 | 技术小册 | 电子书 | 文章收藏 | 统计。
 *
 * @param {Array<{ slug: string, title: string, category?: string, genre?: string }>} books
 * @param {{ previewBooks?: number }} [options]
 */
export function buildNav(books, options = {}) {
  const previewCount = options.previewBooks ?? NAV_PREVIEW_BOOKS
  const linkGroups = groupBooks(books, 'link')

  const nav = [{ text: '首页', link: '/' }]

  const techMenu = buildSideMenu(books, 'group', '技术小册', previewCount)
  if (techMenu) nav.push(techMenu)

  const ebookMenu = buildSideMenu(books, 'top', FALLBACK.top, previewCount)
  if (ebookMenu) nav.push(ebookMenu)

  for (const group of linkGroups) {
    const label = group.genre ? group.genre.label : '专栏'
    if (group.books.length === 1) {
      nav.push({ text: label, link: `/books/${group.books[0].slug}/` })
    } else {
      nav.push({ text: label, items: group.books.map(bookLink) })
    }
  }

  nav.push({ text: '统计', link: '/stats/' })
  return nav
}
