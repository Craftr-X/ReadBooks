import test from 'node:test'
import assert from 'node:assert/strict'
import { GENRES, genreKeys, getGenre } from '../docs/.vitepress/genres-registry.mjs'

// 用户 2026-12-30 决定：GENRES 封顶，不再新增展示分类。顶栏下拉与首页书架都按 genre
// 展开，继续加分类会把刚收拢的导航重新撑开；新书的新分类走 books.json 的 tags / author
// （见 AGENTS.md「项目速览」与 local-book-import skill）。要放宽上限必须先改这里的数字并同步文档。
const GENRE_CAP = 10

test('GENRES stays within the agreed cap and keys are unique', () => {
  assert.ok(
    GENRES.length <= GENRE_CAP,
    `GENRES 已有 ${GENRES.length} 个，超过封顶 ${GENRE_CAP} 个：新书的新分类请用 tags / author，不要新增 genre`,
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
