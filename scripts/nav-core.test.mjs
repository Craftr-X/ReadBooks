import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildNav, buildShelfLink, NAV_MAX_BOOKS_PER_GROUP } from '../docs/.vitepress/navCore.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const realBooks = JSON.parse(readFileSync(join(here, '../books.json'), 'utf-8'))

test('buildNav keeps top-level nav bounded on real books.json', () => {
  const nav = buildNav(realBooks)
  const labels = nav.map(item => item.text)
  assert.deepEqual(labels, ['首页', '技术小册', '电子书', '文章收藏', '统计'])
})

test('ebook dropdown groups top-side genres inside a single menu', () => {
  const nav = buildNav(realBooks)
  const ebookMenu = nav.find(item => item.text === '电子书')
  assert.ok(ebookMenu && Array.isArray(ebookMenu.items))
  const subLabels = ebookMenu.items.map(g => g.text)
  assert.ok(subLabels.some(l => l.includes('文学小说')))
  assert.ok(subLabels.some(l => l.includes('历史人文')))
  assert.ok(subLabels.some(l => l.includes('认知成长')))
  assert.ok(subLabels.some(l => l.includes('财富理财')))
})

test('caps items per group and appends view-all shelf link when exceeding maxPerGroup', () => {
  const books = Array.from({ length: 8 }, (_, i) => ({
    slug: `hist-${i + 1}`,
    title: `历史书 ${i + 1}`,
    category: 'ebook',
    genre: 'history',
  }))
  const nav = buildNav(books, { maxPerGroup: 6 })
  const ebookMenu = nav.find(item => item.text === '电子书')
  const historyGroup = ebookMenu.items[0]

  assert.equal(historyGroup.items.length, 7)
  assert.equal(historyGroup.items[5].text, '历史书 6')
  assert.equal(historyGroup.items[6].text, '查看全部（共 8 本）→')
  assert.equal(historyGroup.items[6].link, buildShelfLink('top', 'history'))
})

test('does not append view-all link when book count equals maxPerGroup', () => {
  const books = Array.from({ length: NAV_MAX_BOOKS_PER_GROUP }, (_, i) => ({
    slug: `ai-${i + 1}`,
    title: `AI 书 ${i + 1}`,
    category: 'booklet',
    genre: 'ai',
  }))
  const nav = buildNav(books)
  const techMenu = nav.find(item => item.text === '技术小册')
  assert.equal(techMenu.items[0].items.length, NAV_MAX_BOOKS_PER_GROUP)
})

test('uncategorized ebooks fall back inside 电子书 dropdown under 其他', () => {
  const books = [
    { slug: 'plain-ebook', title: '未分类电子书', category: 'ebook' },
  ]
  const nav = buildNav(books)
  const ebookMenu = nav.find(item => item.text === '电子书')
  assert.equal(ebookMenu.items[0].text, '其他')
  assert.equal(ebookMenu.items[0].items[0].link, '/books/plain-ebook/')
})
