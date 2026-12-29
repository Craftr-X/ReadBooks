/**
 * favoritesCore.mjs — 本地书籍收藏（星标）纯逻辑（无 window/DOM 依赖）。
 */

export const FAVORITES_STORAGE_KEY = 'craftx:favorites'

/**
 * 规范化收藏 slug 列表：过滤非字符串/空串并去重，保持原有顺序。
 * @param {unknown} raw
 * @returns {string[]}
 */
export function normalizeFavorites(raw) {
  if (!Array.isArray(raw)) return []
  const seen = new Set()
  const out = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const slug = item.trim()
    if (!slug || seen.has(slug)) continue
    seen.add(slug)
    out.push(slug)
  }
  return out
}

/**
 * 切换某本书的收藏状态，返回新数组（不修改原数组）。
 * 新收藏的书放在最前，便于用户最近收藏的书靠前展示。
 * @param {string[]} current
 * @param {string} slug
 * @returns {string[]}
 */
export function toggleFavoriteSlug(current, slug) {
  const list = normalizeFavorites(current)
  const target = typeof slug === 'string' ? slug.trim() : ''
  if (!target) return list
  if (list.includes(target)) {
    return list.filter(item => item !== target)
  }
  return [target, ...list]
}
