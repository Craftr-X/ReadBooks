import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { categoryStats, formatMinutes, splitDuration } from '../docs/.vitepress/theme/statsCore.mjs'

const here = dirname(fileURLToPath(import.meta.url))
// 用真实 books.json 做全量断言，避免夹具漂移导致口径失真。
// 下方的 total/各分类计数/总时长是刻意冻结的快照守卫：增删书籍后需同步更新这几个数字。
const realBooks = JSON.parse(readFileSync(join(here, '../books.json'), 'utf-8'))

test('real books.json: total equals registry size and per-genre counts match', () => {
  const stats = categoryStats(realBooks)
  assert.equal(stats.total, realBooks.length)
  assert.equal(stats.total, 43)

  const groupCounts = Object.fromEntries(stats.group.map(r => [r.key, r.count]))
  assert.deepEqual(groupCounts, { ai: 4, frontend: 4, backend: 2, devops: 3, career: 3 })
  const topCounts = Object.fromEntries(stats.top.map(r => [r.key, r.count]))
  assert.deepEqual(topCounts, { literature: 8, history: 7, cognition: 9, finance: 2 })
  const linkCounts = Object.fromEntries(stats.link.map(r => [r.key, r.count]))
  assert.deepEqual(linkCounts, { articles: 1 })
})

test('rows follow registry order and carry registry label/icon', () => {
  const stats = categoryStats(realBooks)
  assert.deepEqual(stats.group.map(r => r.key), ['ai', 'frontend', 'backend', 'devops', 'career'])
  assert.equal(stats.group[0].label, 'AI 与智能体')
  assert.equal(stats.group[0].icon, '🤖')
  assert.deepEqual(stats.top.map(r => r.key), ['literature', 'history', 'cognition', 'finance'])
  assert.equal(stats.top[0].label, '文学小说')
  assert.deepEqual(stats.link.map(r => r.key), ['articles'])
  assert.equal(stats.link[0].label, '文章收藏')
})

test('显式 genre 跨 category：ebook + group genre 计入 group 侧而非 top', () => {
  const stats = categoryStats([
    { slug: 'x', title: 'X', category: 'ebook', genre: 'career' },
    { slug: 'y', title: 'Y', category: 'booklet', genre: 'career' },
  ])
  const career = stats.group.find(r => r.key === 'career')
  assert.equal(career.count, 2)
  assert.deepEqual(stats.top, [])
})

test('三侧计数之和等于 total（一本书不多算不少算）', () => {
  const stats = categoryStats(realBooks)
  const sum = [...stats.group, ...stats.top, ...stats.link].reduce((n, r) => n + r.count, 0)
  assert.equal(sum, stats.total)
})

test('missing / unknown genre falls back to 未分类 by category side', () => {
  const books = [
    { slug: 'a', title: 'A', category: 'booklet' }, // 缺 genre → group 侧兜底
    { slug: 'b', title: 'B', category: 'ebook', genre: 'nope' }, // 未知 genre → top 侧兜底
    { slug: 'c', title: 'C', category: 'booklet', genre: 'ai' }, // 合法 genre
    { slug: 'd', title: 'D' }, // 缺 category → 按 booklet 兜底 → group 侧
  ]
  const stats = categoryStats(books)
  assert.equal(stats.total, 4)

  assert.deepEqual(stats.group[0], { key: 'ai', icon: '🤖', label: 'AI 与智能体', count: 1 })
  const groupRest = stats.group[1]
  assert.equal(groupRest.key, null)
  assert.equal(groupRest.label, '未分类')
  assert.equal(groupRest.count, 2)

  assert.equal(stats.top.length, 1)
  assert.equal(stats.top[0].key, null)
  assert.equal(stats.top[0].label, '未分类')
  assert.equal(stats.top[0].count, 1)

  const sum = [...stats.group, ...stats.top, ...stats.link].reduce((n, r) => n + r.count, 0)
  assert.equal(sum, 4)
  assert.deepEqual(stats.link, [])
})

test('empty input yields zeroed stats', () => {
  const stats = categoryStats([])
  assert.equal(stats.total, 0)
  assert.deepEqual(stats.group, [])
  assert.deepEqual(stats.top, [])
  assert.deepEqual(stats.link, [])
})

test('formatMinutes 与首页口径一致', () => {
  assert.equal(formatMinutes(0), '0 分')
  assert.equal(formatMinutes(59), '59 分')
  assert.equal(formatMinutes(60), '1 小时')
  assert.equal(formatMinutes(90), '1½ 小时')
  assert.equal(formatMinutes(91), '2 小时')
  assert.equal(formatMinutes(16070), '268 小时') // 当前全站总阅读时长
})

test('splitDuration 把时长文案拆成数值与单位', () => {
  assert.deepEqual(splitDuration('268 小时'), { value: '268', unit: '小时' })
  assert.deepEqual(splitDuration('1½ 小时'), { value: '1½', unit: '小时' })
  assert.deepEqual(splitDuration('45 分'), { value: '45', unit: '分' })
  assert.deepEqual(splitDuration('0 分'), { value: '0', unit: '分' })
  assert.deepEqual(splitDuration('43'), { value: '43', unit: '' }) // 不带单位的纯数字
})

test('splitDuration 与 formatMinutes 往返：拼回原文且 value 不含空格', () => {
  for (const min of [0, 59, 60, 90, 91, 16070]) {
    const text = formatMinutes(min)
    const { value, unit } = splitDuration(text)
    assert.equal(value + ' ' + unit, text, `min=${min}`)
    assert.equal(value.includes(' '), false, `min=${min}`)
  }
})
