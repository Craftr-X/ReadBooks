/**
 * navCore.mjs — 顶部导航纯构建逻辑（无 VitePress 运行时依赖）。
 *
 * 将「技术小册」（group 侧）与「电子书」（top 侧）各自收拢为单个顶级下拉菜单，
 * 避免新增 genre 时横向撑爆顶栏；同时限制单组下拉展示条数，超出时附带
 * 「查看全部」入口跳转到首页书架对应筛选态。
 */

import { groupBooks, FALLBACK } from './genres-registry.mjs'

export const NAV_MAX_BOOKS_PER_GROUP = 6

const bookLink = book => ({
  text: book.title,
  link: `/books/${book.slug}/`,
})

/**
 * 构建首页书架直达链接（配合 HomePage.vue 解析 ?side=...&genre=...#shelf）。
 * @param {'group' | 'top'} side
 * @param {string} genreKey
 */
export function buildShelfLink(side, genreKey) {
  const params = new URLSearchParams({ side, genre: genreKey })
  return `/?${params.toString()}#shelf`
}

function buildGroupItems(group, side, maxPerGroup) {
  const visible = group.books.slice(0, maxPerGroup).map(bookLink)
  if (group.books.length > maxPerGroup) {
    const genreKey = group.genre ? group.genre.key : 'other'
    visible.push({
      text: `查看全部（共 ${group.books.length} 本）→`,
      link: buildShelfLink(side, genreKey),
    })
  }
  return visible
}

function toSubGroups(groups, side, maxPerGroup) {
  return groups.map(group => ({
    text: group.genre ? `${group.genre.icon} ${group.genre.label}` : FALLBACK.group,
    items: buildGroupItems(group, side, maxPerGroup),
  }))
}

/**
 * 根据 books.json 生成 VitePress themeConfig.nav 数组。
 * 顶级项恒定收拢为：首页 | 技术小册 | 电子书 | 文章收藏 | 统计。
 *
 * @param {Array<{ slug: string, title: string, category?: string, genre?: string }>} books
 * @param {{ maxPerGroup?: number }} [options]
 */
export function buildNav(books, options = {}) {
  const maxPerGroup = options.maxPerGroup ?? NAV_MAX_BOOKS_PER_GROUP
  const techGroups = groupBooks(books, 'group')
  const ebookGroups = groupBooks(books, 'top')
  const linkGroups = groupBooks(books, 'link')

  const nav = [{ text: '首页', link: '/' }]

  if (techGroups.length > 0) {
    nav.push({
      text: '技术小册',
      items: toSubGroups(techGroups, 'group', maxPerGroup),
    })
  }

  if (ebookGroups.length > 0) {
    nav.push({
      text: FALLBACK.top,
      items: toSubGroups(ebookGroups, 'top', maxPerGroup),
    })
  }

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
