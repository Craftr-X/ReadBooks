/**
 * continueReadingCore.mjs — 「继续阅读 / 最近在读」选章纯逻辑（无 window/DOM 依赖）。
 *
 * 与 readingProgressCore.mjs 同一约定：进度表以章节归一化路径为 key
 * （如 /books/ta-de-guo/04-第01章），值含 scrollRatio / maxScrollRatio / updatedAt。
 * 抽成纯模块以便 node --test 直测（组件侧只做渲染）。
 */

import { statusOf } from './readingProgressCore.mjs'

export const DEFAULT_RECENT_BOOKS_LIMIT = 4

/**
 * 从进度表中选出「继续阅读」目标章节：
 * 1. 候选池优先取状态为 reading 的章节；没有任何 reading 时回退到全部记录
 * 2. 池内按 updatedAt 降序，取最近的一条
 * 3. isKnown(path) 为 false 的条目跳过（书下架 / 章节改名后的陈旧记录）；
 *    整池都未知时返回 null（组件据此隐藏区块）
 *
 * @param {Record<string, {scrollRatio:number, maxScrollRatio:number, updatedAt:number}>} progressMap
 * @param {(path: string) => boolean} [isKnown] 路径有效性过滤，缺省全部有效
 * @returns {{ path: string, maxScrollRatio: number, status: 'unread'|'reading'|'read' } | null}
 */
export function pickContinueTarget(progressMap, isKnown) {
  const known = typeof isKnown === 'function' ? isKnown : () => true
  const entries = Object.entries(progressMap || {})
  if (entries.length === 0) return null

  const reading = entries.filter(([, p]) => statusOf(p) === 'reading')
  const pool = reading.length > 0 ? reading : entries
  pool.sort((a, b) => b[1].updatedAt - a[1].updatedAt)

  for (const [path, progress] of pool) {
    if (!known(path)) continue
    return { path, maxScrollRatio: progress.maxScrollRatio, status: statusOf(progress) }
  }
  return null
}

/**
 * 从进度表中按书聚合出最近读过的多本书（用于首页「最近在读」书架）：
 * 1. 通过 lookup(path) 过滤失效路径并关联到 { slug, book, chapter }；
 * 2. 忽略 status 为 unread（未达起步阈值）的章节记录；
 * 3. 同一本书优先取最近一条 reading 章节，若无则取最近一条 read 章节，
 *    但整本书在跨书排序时始终以最新触达时间（updatedAt）降序排列；
 * 4. 最多返回 limit 本书。
 *
 * @param {Record<string, {scrollRatio:number, maxScrollRatio:number, updatedAt:number}>} progressMap
 * @param {(path: string) => ({ slug: string, book: string, chapter: string } | null | undefined)} lookup
 * @param {number} [limit]
 * @returns {Array<{ slug: string, book: string, chapter: string, path: string, maxScrollRatio: number, status: 'reading'|'read', updatedAt: number, percent: number }>}
 */
export function pickRecentBooks(progressMap, lookup, limit = DEFAULT_RECENT_BOOKS_LIMIT) {
  if (typeof lookup !== 'function' || limit <= 0) return []

  const bySlug = new Map()
  for (const [path, progress] of Object.entries(progressMap || {})) {
    const meta = lookup(path)
    if (!meta || !meta.slug) continue

    const status = statusOf(progress)
    if (status === 'unread') continue

    const updatedAt = progress.updatedAt || 0
    const candidate = {
      slug: meta.slug,
      book: meta.book,
      chapter: meta.chapter,
      path,
      maxScrollRatio: progress.maxScrollRatio,
      status,
      updatedAt,
      percent: Math.min(100, Math.round(progress.maxScrollRatio * 100)),
    }

    const existing = bySlug.get(meta.slug)
    if (!existing) {
      bySlug.set(meta.slug, {
        bestReading: status === 'reading' ? candidate : null,
        bestRead: status === 'read' ? candidate : null,
        latestAt: updatedAt,
      })
      continue
    }

    if (updatedAt > existing.latestAt) existing.latestAt = updatedAt
    if (status === 'reading') {
      if (!existing.bestReading || updatedAt > existing.bestReading.updatedAt) {
        existing.bestReading = candidate
      }
    } else if (!existing.bestRead || updatedAt > existing.bestRead.updatedAt) {
      existing.bestRead = candidate
    }
  }

  const books = []
  for (const entry of bySlug.values()) {
    const picked = entry.bestReading || entry.bestRead
    if (!picked) continue
    books.push({
      ...picked,
      sortAt: entry.latestAt,
    })
  }

  books.sort((a, b) => b.sortAt - a.sortAt)
  return books.slice(0, limit).map(({ sortAt: _sortAt, ...rest }) => rest)
}
