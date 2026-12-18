import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { categoryStats, formatMinutes, splitDuration } from '../docs/.vitepress/theme/statsCore.mjs'
import { GENRES } from '../docs/.vitepress/genres-registry.mjs'

const here = dirname(fileURLToPath(import.meta.url))
// 用真实 books.json 做全量断言，避免夹具漂移导致口径失真。
// 计数断言按「独立口径重算」对比，不冻结具体数字：增删书籍无需改测试，
// 只有归类规则本身实现错误时才会失败。
const realBooks = JSON.parse(readFileSync(join(here, '../books.json'), 'utf-8'))

/**
 * 独立口径重算（不复用 groupBooks）：写了合法 genre 的书归该 genre 注册的
 * nav 侧；否则按 category 兜底——booklet 进 group 侧兜底组，ebook 进 top 侧
 * 兜底组，link 侧无兜底。
 */
function recount(books) {
  const sides = { group: new Map(), top: new Map(), link: new Map() }
  const rest = { group: 0, top: 0 }
  for (const book of books) {
    const genre = GENRES.find(g => g.key === book.genre)
    if (genre) {
      const counts = sides[genre.nav]
      counts.set(genre.key, (counts.get(genre.key) || 0) + 1)
      continue
    }
    const isBooklet = (book.category || 'booklet') === 'booklet'
    if (isBooklet) rest.group += 1
    else rest.top += 1
  }
  return { sides, rest }
}

test('real books.json: total equals registry size and per-key counts match an independent recount', () => {
  const stats = categoryStats(realBooks)
  assert.equal(stats.total, realBooks.length)

  const { sides, rest } = recount(realBooks)
  for (const side of ['group', 'top', 'link']) {
    const actual = Object.fromEntries(stats[side].filter(r => r.key !== null).map(r => [r.key, r.count]))
    assert.deepEqual(actual, Object.fromEntries(sides[side]), `side=${side}`)
  }

  // 兜底行计数一致（没有兜底书时输出里不会有 key 为 null 的行）
  const groupRest = stats.group.find(r => r.key === null)
  assert.equal(groupRest ? groupRest.count : 0, rest.group)
  const topRest = stats.top.find(r => r.key === null)
  assert.equal(topRest ? topRest.count : 0, rest.top)
})

test('rows follow registry order and carry registry label/icon', () => {
  const stats = categoryStats(realBooks)
  const { sides } = recount(realBooks)
  for (const side of ['group', 'top', 'link']) {
    // 期望顺序 = 注册表顺序 ∩ 独立重算里有书的 genre（空组被过滤，兜底行恒在末尾）
    const expectedKeys = GENRES.filter(g => g.nav === side && sides[side].has(g.key)).map(g => g.key)
    const actualKeys = stats[side].map(r => r.key).filter(key => key !== null)
    assert.deepEqual(actualKeys, expectedKeys, `side=${side}`)
    assert.equal(stats[side].at(-1)?.key === null, stats[side].some(r => r.key === null), `兜底行必须在末尾：side=${side}`)
  }
  for (const row of [...stats.group, ...stats.top, ...stats.link]) {
    const genre = GENRES.find(g => g.key === row.key)
    if (genre) {
      assert.equal(row.label, genre.label, `key=${row.key}`)
      assert.equal(row.icon, genre.icon, `key=${row.key}`)
    } else {
      assert.equal(row.label, '未分类')
    }
  }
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
  assert.equal(formatMinutes(16070), '268 小时')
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
