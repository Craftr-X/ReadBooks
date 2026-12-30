/**
 * homeShelfCore.mjs — 首页书架筛选、搜索、排序与单书进度汇总纯逻辑（无 DOM/Vue 依赖）。
 *
 * 与 statsCore.mjs / continueReadingCore.mjs 保持同一架构：
 * 纯逻辑放在 .mjs 中供 node --test 直测，HomePage.vue 仅负责响应式绑定与渲染。
 */

import { GENRES, getGenre } from '../genres-registry.mjs'
import { statusOf } from './readingProgressCore.mjs'

const VALID_SIDES = new Set(['all', 'group', 'top', 'link', 'favorites'])
const VALID_SORTS = new Set(['default', 'reading', 'shortest', 'longest'])
const GENRE_BY_KEY = new Map(GENRES.map(g => [g.key, g]))

/**
 * 解析一本书在首页书架中的所属分区（side）与展示分类 key（genreKey）。
 * 规则与 genres-registry.mjs 的 groupBooks 保持一致：
 * - 显式写了合法 genre 时归属该 genre 注册的一侧；
 * - 未写或无效时按 category 兜底（booklet → group，ebook → top），genreKey 记为 'other'。
 *
 * @param {{ slug: string, category?: string, genre?: string }} book
 * @returns {{ side: 'group' | 'top' | 'link', genreKey: string }}
 */
export function resolveBookSideAndGenre(book) {
  const g = getGenre(book.genre)
  if (g) return { side: g.nav, genreKey: g.key }
  const isBooklet = (book.category || 'booklet') === 'booklet'
  return { side: isBooklet ? 'group' : 'top', genreKey: 'other' }
}

/**
 * 解析 URL query（如 ?side=top&genre=history&q=明朝&sort=shortest）为合法的书架状态。
 * - 若只传了合法 genre（如 ?genre=history），自动推导出其所在 side（top）。
 * - 若传入的 genre 在目标 side 下不存在，则回退为 'all'。
 *
 * @param {string} search
 * @param {Array<{ slug: string, category?: string, genre?: string }>} [books]
 * @returns {{ side: 'all'|'group'|'top'|'link', genre: string, q: string, sort: 'default'|'reading'|'shortest'|'longest' }}
 */
export function parseShelfQuery(search, books = []) {
  const params = new URLSearchParams(search || '')
  let side = params.get('side') || 'all'
  if (!VALID_SIDES.has(side)) side = 'all'

  let genre = params.get('genre') || 'all'
  const q = params.get('q') || ''
  let sort = params.get('sort') || 'default'
  if (!VALID_SORTS.has(sort)) sort = 'default'

  if (genre !== 'all') {
    const reg = GENRE_BY_KEY.get(genre)
    if (reg) {
      if (side === 'all') side = reg.nav
      else if (reg.nav !== side) genre = 'all'
    } else if (genre === 'other') {
      if (side !== 'group' && side !== 'top') genre = 'all'
      else if (books.length > 0) {
        const hasOther = books.some(b => {
          const resolved = resolveBookSideAndGenre(b)
          return resolved.side === side && resolved.genreKey === 'other'
        })
        if (!hasOther) genre = 'all'
      }
    } else {
      genre = 'all'
    }
  }

  return { side, genre, q, sort }
}

/**
 * 将书架筛选状态序列化为 URL query 字符串（全默认值时返回空串，保持首页 URL 干净）。
 * @param {{ side: string, genre: string, q: string, sort: string }} state
 */
export function serializeShelfQuery(state) {
  const params = new URLSearchParams()
  if (state.side && state.side !== 'all') params.set('side', state.side)
  if (state.genre && state.genre !== 'all') params.set('genre', state.genre)
  const trimmedQ = (state.q || '').trim()
  if (trimmedQ) params.set('q', trimmedQ)
  if (state.sort && state.sort !== 'default') params.set('sort', state.sort)
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

/**
 * 扁平化 sidebar-generated.json（结构：{ "/books/<slug>/": [{ text: 书名, items }] }）。
 * items 可能直接是章节，也可能再套「第 01-10 章」这类没有 link 的分组——全站 46 本里
 * 29 本是嵌套的——所以必须递归收集，只认带 link 的叶子：
 * - catalog：章节路径 → { slug, book, chapter }，书名取顶层分组 text
 * - chapterSets：slug → 本书全部章节路径的 Set（用于过滤已下线 / 改名的失效进度）
 *
 * @param {Record<string, Array<{ text?: string, items?: any[] }>>} sidebarGenerated
 * @returns {{ catalog: Map<string, { slug: string, book: string, chapter: string }>, chapterSets: Map<string, Set<string>> }}
 */
export function flattenSidebar(sidebarGenerated) {
  const catalog = new Map()
  const chapterSets = new Map()
  for (const [routePrefix, groups] of Object.entries(sidebarGenerated || {})) {
    const match = routePrefix.match(/^\/books\/([^/]+)\/?$/)
    if (!match) continue
    const slug = match[1]
    for (const group of groups || []) {
      const book = group.text || slug
      const walk = items => {
        for (const item of items || []) {
          if (item.link) {
            let set = chapterSets.get(slug)
            if (!set) {
              set = new Set()
              chapterSets.set(slug, set)
            }
            set.add(item.link)
            catalog.set(item.link, { slug, book, chapter: item.text })
          }
          if (item.items) walk(item.items)
        }
      }
      walk(group.items)
    }
  }
  return { catalog, chapterSets }
}

/**
 * 从 localStorage 阅读进度表 + sidebar-generated.json 汇总每本书的阅读进度。
 * 只统计仍存在于 sidebar-generated.json 的有效章节（章节清单经 flattenSidebar 递归取得，
 * 兼容嵌套分组），且只把 status 为 read/reading 的章节计入已读进度
 * （与 BookIndexProgress.vue 阈值口径一致）。
 *
 * @param {Record<string, { scrollRatio: number, maxScrollRatio: number, updatedAt: number }>} progressMap
 * @param {Record<string, Array<{ items?: Array<{ link: string }> }>>} sidebarGenerated
 * @param {Record<string, { chapterCount?: number }>} [statsBooks]
 * @returns {Record<string, { totalChapters: number, readChapters: number, readingChapters: number, lastUpdatedAt: number, percent: number }>}
 */
export function summarizeBookProgress(progressMap, sidebarGenerated, statsBooks = {}) {
  const chapterSets = flattenSidebar(sidebarGenerated).chapterSets

  const acc = new Map()
  for (const [path, progress] of Object.entries(progressMap || {})) {
    const match = path.match(/^\/books\/([^/]+)\//)
    if (!match) continue
    const slug = match[1]
    const validChapters = chapterSets.get(slug)
    if (validChapters && !validChapters.has(path)) continue

    const status = statusOf(progress)
    if (status === 'unread') continue

    let entry = acc.get(slug)
    if (!entry) {
      entry = { readChapters: 0, readingChapters: 0, lastUpdatedAt: 0 }
      acc.set(slug, entry)
    }
    if (status === 'read') entry.readChapters += 1
    else if (status === 'reading') entry.readingChapters += 1
    if ((progress.updatedAt || 0) > entry.lastUpdatedAt) {
      entry.lastUpdatedAt = progress.updatedAt || 0
    }
  }

  const result = {}
  for (const [slug, entry] of acc.entries()) {
    const sidebarCount = chapterSets.get(slug)?.size || 0
    const statsCount = statsBooks?.[slug]?.chapterCount || 0
    const totalChapters = sidebarCount || statsCount
    const percent =
      totalChapters > 0
        ? Math.min(
            100,
            Math.round(((entry.readChapters + entry.readingChapters * 0.5) / totalChapters) * 100),
          )
        : 0
    result[slug] = {
      totalChapters,
      readChapters: entry.readChapters,
      readingChapters: entry.readingChapters,
      lastUpdatedAt: entry.lastUpdatedAt,
      percent,
    }
  }
  return result
}

/**
 * 判断当前是否适合按分区/分类分组展示（非收藏视图、未选特定 genre、未输入搜索词、且使用默认排序）。
 * @param {{ side?: string, genre: string, q: string, sort: string }} state
 */
export function isGroupedView(state) {
  return (
    state.side !== 'favorites' &&
    (state.genre || 'all') === 'all' &&
    !(state.q || '').trim() &&
    (state.sort || 'default') === 'default'
  )
}

/**
 * 按 side、genre、搜索词、排序方式过滤并排序书籍列表。
 *
 * @param {Array<{ slug: string, title: string, desc?: string, category?: string, genre?: string, author?: string, tags?: string[] }>} books
 * @param {{ side?: string, genre?: string, q?: string, sort?: string }} state
 * @param {{ statsBooks?: Record<string, { readingMinutes?: number }>, progressBySlug?: Record<string, { lastUpdatedAt: number, percent: number }>, favoriteSlugs?: Set<string> | string[] }} [context]
 */
export function filterAndSortBooks(books, state, context = {}) {
  const side = state.side || 'all'
  const genre = state.genre || 'all'
  const tokens = (state.q || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
  const sort = state.sort || 'default'
  const statsBooks = context.statsBooks || {}
  const progressBySlug = context.progressBySlug || {}
  const favoriteSet =
    context.favoriteSlugs instanceof Set
      ? context.favoriteSlugs
      : new Set(Array.isArray(context.favoriteSlugs) ? context.favoriteSlugs : [])

  const indexed = []
  for (let i = 0; i < books.length; i++) {
    const book = books[i]
    const resolved = resolveBookSideAndGenre(book)
    if (side === 'favorites') {
      if (!favoriteSet.has(book.slug)) continue
    } else if (side !== 'all' && resolved.side !== side) {
      continue
    }
    if (genre !== 'all' && resolved.genreKey !== genre) continue

    if (tokens.length > 0) {
      const genreLabel = GENRE_BY_KEY.get(resolved.genreKey)?.label || ''
      // author / tags 是可选的细分维度：搜索框能按作者名、标签命中
      const tagsText = Array.isArray(book.tags) ? book.tags.join(' ') : ''
      const haystack = `${book.title} ${book.desc || ''} ${book.slug} ${genreLabel} ${book.author || ''} ${tagsText}`.toLowerCase()
      if (!tokens.every(t => haystack.includes(t))) continue
    }
    indexed.push({ book, index: i })
  }

  if (sort === 'shortest') {
    indexed.sort((a, b) => {
      const minA = statsBooks[a.book.slug]?.readingMinutes ?? Number.POSITIVE_INFINITY
      const minB = statsBooks[b.book.slug]?.readingMinutes ?? Number.POSITIVE_INFINITY
      return minA !== minB ? minA - minB : a.index - b.index
    })
  } else if (sort === 'longest') {
    indexed.sort((a, b) => {
      const minA = statsBooks[a.book.slug]?.readingMinutes ?? -1
      const minB = statsBooks[b.book.slug]?.readingMinutes ?? -1
      return minA !== minB ? minB - minA : a.index - b.index
    })
  } else if (sort === 'reading') {
    indexed.sort((a, b) => {
      const progA = progressBySlug[a.book.slug]
      const progB = progressBySlug[b.book.slug]
      const hasA = Boolean(progA)
      const hasB = Boolean(progB)
      if (hasA !== hasB) return hasA ? -1 : 1
      if (progA && progB) {
        if (progA.lastUpdatedAt !== progB.lastUpdatedAt) {
          return progB.lastUpdatedAt - progA.lastUpdatedAt
        }
        if (progA.percent !== progB.percent) return progB.percent - progA.percent
      }
      return a.index - b.index
    })
  }

  return indexed.map(item => item.book)
}
