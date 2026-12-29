/**
 * favorites.ts — 本地书籍收藏（星标）localStorage 读写封装（纯前端，零后端）。
 */

import {
  FAVORITES_STORAGE_KEY,
  normalizeFavorites,
  toggleFavoriteSlug,
} from './favoritesCore.mjs'

export function getFavorites(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY)
    if (!raw) return []
    return normalizeFavorites(JSON.parse(raw))
  } catch {
    return []
  }
}

export function saveFavorites(slugs: string[]): string[] {
  const normalized = normalizeFavorites(slugs)
  if (typeof window === 'undefined') return normalized
  try {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(normalized))
  } catch {
    // localStorage 不可用时静默降级
  }
  return normalized
}

export function toggleFavorite(slug: string): string[] {
  const next = toggleFavoriteSlug(getFavorites(), slug)
  return saveFavorites(next)
}
