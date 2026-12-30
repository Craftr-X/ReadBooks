import test from 'node:test'
import assert from 'node:assert/strict'
import { GENRES, genreKeys, getGenre } from '../docs/.vitepress/genres-registry.mjs'

// 用户 2026-12-30 定策：genre 注册表原则上不再扩充——只有某主题攒到 3 本以上、且现有分类
// 都装不下时才新增；放不进的书挂最接近的 genre，细分主题用 books.json 的 tags / author
// （见 AGENTS.md「项目速览」与 local-book-import skill）。顶栏下拉与首页书架都按 genre
// 展开，继续加分类会把刚收拢的导航重新撑开。确需新增 genre 时同步调大 GENRE_CAP 并在 PR 里说明。
const GENRE_CAP = 10

test('GENRES stays within the agreed cap and keys are unique', () => {
  assert.ok(
    GENRES.length <= GENRE_CAP,
    `GENRES 已有 ${GENRES.length} 个，超过上限 ${GENRE_CAP} 个：只有某主题攒够 3 本且现有分类都装不下才能新增；确认后同步调大 GENRE_CAP`,
  )
  assert.equal(new Set(genreKeys()).size, GENRES.length)
})

test('every GENRES entry is fully specified and has a known nav side', () => {
  for (const genre of GENRES) {
    assert.match(genre.key, /^[a-z]+$/)
    assert.ok(genre.label && genre.icon)
    assert.ok(['top', 'group', 'link'].includes(genre.nav))
    assert.equal(getGenre(genre.key), genre)
  }
  assert.equal(getGenre('not-a-genre'), undefined)
  assert.equal(getGenre(undefined), undefined)
})
