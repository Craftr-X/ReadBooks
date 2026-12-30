import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildNav,
  buildShelfLink,
  pickPreviewBooks,
  NAV_PREVIEW_BOOKS,
} from '../docs/.vitepress/navCore.mjs'
import { groupBooks } from '../docs/.vitepress/genres-registry.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const realBooks = JSON.parse(readFileSync(join(here, '../books.json'), 'utf-8'))

const sideCount = (books, side) => groupBooks(books, side).reduce((n, g) => n + g.books.length, 0)
const slugOfLink = link => link.replace(/^\/books\//, '').replace(/\/$/, '')
const mkBooks = (genre, n, category = 'ebook') =>
  Array.from({ length: n }, (_, i) => ({
    slug: `${genre}-${i + 1}`,
    title: `${genre} ${i + 1}`,
    category,
    genre,
  }))

test('buildNav keeps top-level nav bounded on real books.json', () => {
  const nav = buildNav(realBooks)
  const labels = nav.map(item => item.text)
  assert.deepEqual(labels, ['首页', '技术小册', '电子书', '文章收藏', '统计'])
})

test('side dropdowns are flat preview lists ending in a view-all shelf link', () => {
  const nav = buildNav(realBooks)
  for (const [label, side] of [
    ['技术小册', 'group'],
    ['电子书', 'top'],
  ]) {
    const menu = nav.find(item => item.text === label)
    assert.ok(menu && Array.isArray(menu.items), `${label} menu missing`)
    const total = sideCount(realBooks, side)
    assert.ok(total > NAV_PREVIEW_BOOKS, 'fixture expectation: real side overflows the preview')

    assert.equal(menu.items.length, NAV_PREVIEW_BOOKS + 1)
    assert.ok(menu.items.every(item => item.items === undefined), 'dropdown must stay flat')
    for (const item of menu.items.slice(0, -1)) {
      assert.match(item.link, /^\/books\/[^/]+\/$/)
    }
    const last = menu.items[menu.items.length - 1]
    assert.equal(last.text, `查看全部书籍（共 ${total} 本）→`)
    assert.equal(last.link, `/?side=${side}#shelf`)
  }
})

test('every genre gets exposure in the preview when genres fit within the limit', () => {
  const nav = buildNav(realBooks)
  for (const [label, side] of [
    ['技术小册', 'group'],
    ['电子书', 'top'],
  ]) {
    const groups = groupBooks(realBooks, side)
    assert.ok(groups.length <= NAV_PREVIEW_BOOKS, 'fixture expectation: genre count within preview')
    const preview = new Set(
      nav
        .find(item => item.text === label)
        .items.slice(0, -1)
        .map(item => slugOfLink(item.link)),
    )
    for (const group of groups) {
      const key = group.genre ? group.genre.key : 'other'
      assert.ok(group.books.some(book => preview.has(book.slug)), `genre ${key} missing from ${label}`)
    }
  }
})

test('pickPreviewBooks round-robins across genre groups in shelf order', () => {
  const books = [...mkBooks('literature', 5), ...mkBooks('history', 2), ...mkBooks('finance', 1)]
  const groups = groupBooks(books, 'top')

  const picked = pickPreviewBooks(groups, 5)
  assert.deepEqual(
    picked.map(book => book.slug),
    ['literature-1', 'history-1', 'finance-1', 'literature-2', 'history-2'],
  )
  // limit 超过总本数时全取；limit 为 0 时为空
  assert.equal(pickPreviewBooks(groups, 99).length, 8)
  assert.deepEqual(pickPreviewBooks(groups, 0), [])
})

test('a side that fits within the preview is listed in full without the view-all link', () => {
  const genres = ['ai', 'frontend', 'backend', 'devops', 'career']
  const books = Array.from({ length: NAV_PREVIEW_BOOKS }, (_, i) => ({
    slug: `b-${i + 1}`,
    title: `B ${i + 1}`,
    category: 'booklet',
    genre: genres[i % genres.length],
  }))
  const nav = buildNav(books)
  const techMenu = nav.find(item => item.text === '技术小册')
  assert.equal(techMenu.items.length, NAV_PREVIEW_BOOKS)
  assert.ok(techMenu.items.every(item => !item.text.includes('查看全部')))
  // 电子书侧没有书：不出现该菜单
  assert.equal(nav.some(item => item.text === '电子书'), false)
})

test('buildShelfLink targets the whole side when no genre is given', () => {
  assert.equal(buildShelfLink('group'), '/?side=group#shelf')
  assert.equal(buildShelfLink('top', 'history'), '/?side=top&genre=history#shelf')
})

test('uncategorized ebooks are previewed inside 电子书, not 技术小册', () => {
  const nav = buildNav([{ slug: 'plain-ebook', title: '未分类电子书', category: 'ebook' }])
  assert.equal(nav.some(item => item.text === '技术小册'), false)
  const ebookMenu = nav.find(item => item.text === '电子书')
  assert.deepEqual(ebookMenu.items, [{ text: '未分类电子书', link: '/books/plain-ebook/' }])
})
