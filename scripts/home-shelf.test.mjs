import test from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveBookSideAndGenre,
  parseShelfQuery,
  serializeShelfQuery,
  flattenSidebar,
  summarizeBookProgress,
  filterAndSortBooks,
  isGroupedView,
} from '../docs/.vitepress/theme/homeShelfCore.mjs'

const SAMPLE_BOOKS = [
  { slug: 'claude-dev', title: 'Claude Code 实战', desc: 'AI 工程化开发', category: 'booklet', genre: 'ai' },
  { slug: 'mysql', title: 'MySQL 运行原理', desc: 'InnoDB 存储引擎', category: 'booklet', genre: 'backend' },
  { slug: 'wanli', title: '万历十五年', desc: '黄仁宇史学名著', category: 'ebook', genre: 'history' },
  { slug: 'sanzhongmen', title: '三重门', desc: '作者：韩寒', category: 'ebook', genre: 'literature' },
  { slug: 'untagged-ebook', title: '未归类电子书', desc: '散文集', category: 'ebook' },
  { slug: 'articles', title: '文章收藏', desc: '好文章摘录', category: 'booklet', genre: 'articles' },
]

const SAMPLE_STATS = {
  'claude-dev': { chapterCount: 10, readingMinutes: 300 },
  mysql: { chapterCount: 20, readingMinutes: 450 },
  wanli: { chapterCount: 7, readingMinutes: 180 },
  sanzhongmen: { chapterCount: 12, readingMinutes: 240 },
  'untagged-ebook': { chapterCount: 5, readingMinutes: 90 },
  articles: { chapterCount: 3, readingMinutes: 25 },
}

test('resolveBookSideAndGenre aligns with genre registry and category fallback', () => {
  assert.deepEqual(resolveBookSideAndGenre(SAMPLE_BOOKS[0]), { side: 'group', genreKey: 'ai' })
  assert.deepEqual(resolveBookSideAndGenre(SAMPLE_BOOKS[2]), { side: 'top', genreKey: 'history' })
  assert.deepEqual(resolveBookSideAndGenre(SAMPLE_BOOKS[4]), { side: 'top', genreKey: 'other' })
  assert.deepEqual(resolveBookSideAndGenre(SAMPLE_BOOKS[5]), { side: 'link', genreKey: 'articles' })
})

test('parseShelfQuery auto-resolves side from genre and validates invalid params', () => {
  assert.deepEqual(parseShelfQuery('?genre=history', SAMPLE_BOOKS), {
    side: 'top',
    genre: 'history',
    q: '',
    sort: 'default',
  })
  assert.deepEqual(parseShelfQuery('?side=group&genre=history', SAMPLE_BOOKS), {
    side: 'group',
    genre: 'all',
    q: '',
    sort: 'default',
  })
  assert.deepEqual(parseShelfQuery('?side=bogus&sort=weird&q=mysql', SAMPLE_BOOKS), {
    side: 'all',
    genre: 'all',
    q: 'mysql',
    sort: 'default',
  })
  assert.deepEqual(parseShelfQuery('?side=top&genre=other', SAMPLE_BOOKS), {
    side: 'top',
    genre: 'other',
    q: '',
    sort: 'default',
  })
})

test('serializeShelfQuery omits default values', () => {
  assert.equal(serializeShelfQuery({ side: 'all', genre: 'all', q: '', sort: 'default' }), '')
  assert.equal(
    serializeShelfQuery({ side: 'top', genre: 'history', q: ' 明朝 ', sort: 'shortest' }),
    '?side=top&genre=history&q=%E6%98%8E%E6%9C%9D&sort=shortest',
  )
})

test('summarizeBookProgress counts read/reading chapters and ignores stale or unread chapters', () => {
  const sidebarGenerated = {
    '/books/wanli/': [
      {
        text: '万历十五年',
        items: [
          { text: '01', link: '/books/wanli/01' },
          { text: '02', link: '/books/wanli/02' },
          { text: '03', link: '/books/wanli/03' },
          { text: '04', link: '/books/wanli/04' },
        ],
      },
    ],
  }
  const progressMap = {
    '/books/wanli/01': { scrollRatio: 0.95, maxScrollRatio: 0.95, updatedAt: 1000 }, // read
    '/books/wanli/02': { scrollRatio: 0.4, maxScrollRatio: 0.4, updatedAt: 2000 }, // reading
    '/books/wanli/03': { scrollRatio: 0.05, maxScrollRatio: 0.05, updatedAt: 3000 }, // unread (<0.15)
    '/books/wanli/removed': { scrollRatio: 0.9, maxScrollRatio: 0.9, updatedAt: 4000 }, // stale
  }
  const summary = summarizeBookProgress(progressMap, sidebarGenerated, SAMPLE_STATS)
  assert.deepEqual(summary.wanli, {
    totalChapters: 4,
    readChapters: 1,
    readingChapters: 1,
    lastUpdatedAt: 2000,
    percent: 38,
  })
})

test('filterAndSortBooks filters by side, genre, multi-token query, and sorts correctly', () => {
  // Multi-token search across title & desc
  const searched = filterAndSortBooks(
    SAMPLE_BOOKS,
    { side: 'all', genre: 'all', q: '韩寒 三重', sort: 'default' },
    { statsBooks: SAMPLE_STATS },
  )
  assert.deepEqual(searched.map(b => b.slug), ['sanzhongmen'])

  // Shortest sort
  const shortest = filterAndSortBooks(
    SAMPLE_BOOKS,
    { side: 'top', genre: 'all', q: '', sort: 'shortest' },
    { statsBooks: SAMPLE_STATS },
  )
  assert.deepEqual(shortest.map(b => b.slug), ['untagged-ebook', 'wanli', 'sanzhongmen'])

  // Reading priority sort
  const readingOrder = filterAndSortBooks(
    SAMPLE_BOOKS,
    { side: 'all', genre: 'all', q: '', sort: 'reading' },
    {
      statsBooks: SAMPLE_STATS,
      progressBySlug: {
        sanzhongmen: { lastUpdatedAt: 5000, percent: 20 },
        mysql: { lastUpdatedAt: 8000, percent: 50 },
      },
    },
  )
  assert.equal(readingOrder[0].slug, 'mysql')
  assert.equal(readingOrder[1].slug, 'sanzhongmen')
})

test('isGroupedView returns true only when side!=favorites, genre=all, q empty, and sort=default', () => {
  assert.equal(isGroupedView({ side: 'all', genre: 'all', q: '', sort: 'default' }), true)
  assert.equal(isGroupedView({ side: 'top', genre: 'all', q: '', sort: 'default' }), true)
  assert.equal(isGroupedView({ side: 'favorites', genre: 'all', q: '', sort: 'default' }), false)
  assert.equal(isGroupedView({ side: 'top', genre: 'history', q: '', sort: 'default' }), false)
  assert.equal(isGroupedView({ side: 'all', genre: 'all', q: 'ai', sort: 'default' }), false)
  assert.equal(isGroupedView({ side: 'all', genre: 'all', q: '', sort: 'shortest' }), false)
})

test('filterAndSortBooks matches author and tags in the search haystack', () => {
  const books = [
    {
      slug: 'courage',
      title: '被讨厌的勇气',
      desc: '阿德勒心理学入门',
      category: 'ebook',
      genre: 'cognition',
      author: '岸见一郎',
      tags: ['心理学', '阿德勒'],
    },
    { slug: 'plain', title: '没有元数据的书', desc: '普通简介', category: 'ebook', genre: 'cognition' },
  ]
  const state = { side: 'all', genre: 'all', q: '', sort: 'default' }
  const search = q => filterAndSortBooks(books, { ...state, q }).map(b => b.slug)

  assert.deepEqual(search('岸见一郎'), ['courage'])
  assert.deepEqual(search('心理学'), ['courage'])
  // 多词 AND：作者 + 标签
  assert.deepEqual(search('岸见一郎 阿德勒'), ['courage'])
  assert.deepEqual(search('岸见一郎 普通'), [])
  // 没有元数据的书不受影响
  assert.deepEqual(search(''), ['courage', 'plain'])
})

test('favorites side filters by favoriteSlugs and combines with query and sort', () => {
  assert.deepEqual(parseShelfQuery('?side=favorites&genre=history', SAMPLE_BOOKS), {
    side: 'favorites',
    genre: 'all',
    q: '',
    sort: 'default',
  })

  const favFiltered = filterAndSortBooks(
    SAMPLE_BOOKS,
    { side: 'favorites', genre: 'all', q: '', sort: 'shortest' },
    { statsBooks: SAMPLE_STATS, favoriteSlugs: ['mysql', 'wanli'] },
  )
  assert.deepEqual(favFiltered.map(b => b.slug), ['wanli', 'mysql'])
})

// 真实 sidebar-generated.json：{ "/books/<slug>/": [{ text: 书名, items }] }，
// 全站 46 本里有 29 本的 items 是「第 01-10 章」这类没有 link 的分组，章节在更深层。
// 只走两层会让这些书在「最近在读」与进度汇总里整体消失。
test('summarizeBookProgress descends into nested sidebar groups', () => {
  const sidebarGenerated = {
    '/books/claude-dev/': [
      {
        text: 'Claude Code 企业级全链路开发实战',
        items: [
          {
            text: '第 01-10 章',
            items: [
              { text: '01', link: '/books/claude-dev/01' },
              { text: '02', link: '/books/claude-dev/02' },
            ],
          },
          {
            text: '第 11-20 章',
            items: [{ text: '11', link: '/books/claude-dev/11' }],
          },
        ],
      },
    ],
  }
  const progressMap = {
    '/books/claude-dev/01': { scrollRatio: 0.95, maxScrollRatio: 0.95, updatedAt: 1000 }, // read
    '/books/claude-dev/11': { scrollRatio: 0.4, maxScrollRatio: 0.4, updatedAt: 2000 }, // reading
    '/books/claude-dev/removed': { scrollRatio: 0.9, maxScrollRatio: 0.9, updatedAt: 3000 }, // stale
  }
  assert.deepEqual(summarizeBookProgress(progressMap, sidebarGenerated, {}), {
    'claude-dev': { totalChapters: 3, readChapters: 1, readingChapters: 1, lastUpdatedAt: 2000, percent: 50 },
  })
})

test('flattenSidebar indexes only leaf links at any depth and keeps the top-level text as book name', () => {
  const sidebarGenerated = {
    '/books/a/': [
      {
        text: 'Book A',
        items: [
          { text: 'Part 1', items: [{ text: 'Ch 1', link: '/books/a/01' }] },
          { text: 'Ch 2', link: '/books/a/02' },
        ],
      },
    ],
    '/stats/': [{ text: 'x', items: [{ text: 'y', link: '/stats/01' }] }],
  }
  const { catalog, chapterSets } = flattenSidebar(sidebarGenerated)
  assert.deepEqual([...chapterSets.keys()], ['a'])
  assert.deepEqual([...chapterSets.get('a')], ['/books/a/01', '/books/a/02'])
  assert.deepEqual(catalog.get('/books/a/01'), { slug: 'a', book: 'Book A', chapter: 'Ch 1' })
  assert.deepEqual(catalog.get('/books/a/02'), { slug: 'a', book: 'Book A', chapter: 'Ch 2' })
  assert.equal(catalog.size, 2)
})
