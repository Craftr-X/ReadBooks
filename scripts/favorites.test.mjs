import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeFavorites, toggleFavoriteSlug } from '../docs/.vitepress/theme/favoritesCore.mjs'

test('normalizeFavorites filters invalid values and deduplicates while preserving order', () => {
  assert.deepEqual(normalizeFavorites(null), [])
  assert.deepEqual(normalizeFavorites(['a', ' ', 123, 'b', 'a', ' c ']), ['a', 'b', 'c'])
})

test('toggleFavoriteSlug adds new slug at front and removes existing slug', () => {
  const added = toggleFavoriteSlug(['old'], 'new-book')
  assert.deepEqual(added, ['new-book', 'old'])

  const removed = toggleFavoriteSlug(added, 'old')
  assert.deepEqual(removed, ['new-book'])
})
