/**
 * import-book-readme.test.mjs — 导入器「自动补 README 表格行」的规格测试。
 *
 * 覆盖两块：
 * - upsertReadmeRow(info, { root }) 单元：选表、行格式、原位替换/合并/迁移、转义、换行风格、skipped
 * - CLI（spawn 真实命令）：正式导入 / --dry-run / --genre / --force / 目标已存在 / 未知参数
 *
 * 夹具说明见 ./import-testkit.mjs。import-book.mjs 的仓库根按脚本自身位置推导，
 * 所以 CLI 用例一律跑假项目里那份拷贝；单元用例一律显式传 { root }，绝不碰真实仓库的 README。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { upsertReadmeRow } from './import-book.mjs'
import { verify } from './verify-import.mjs'
import { GENRES, genreKeys } from '../docs/.vitepress/genres-registry.mjs'
import { buildEpub, makeFakeProject, makeTmpDir, slugRows, snapshot } from './import-testkit.mjs'

const NEW_ROW = '| 书名 | 简介 | [开始阅读](./docs/books/x/) |'
const ROW_JIA = '| 甲小册 | 甲简介 | [开始阅读](./docs/books/jia/) |'
const ROW_JIU = '| 旧书 | 旧简介 | [开始阅读](./docs/books/jiu-shu/) |'
const ROW_WEN = '| 文章收藏 | 合集 | [开始阅读](./docs/books/articles/) |'

/** 三张表齐全的 README；每张表是「表头 + 分隔行 + 若干行」 */
function readme({ booklets = [], ebooks = [], articles = [] } = {}) {
  return [
    '# 书库',
    '',
    '## 内容目录',
    '',
    '### 技术小册',
    '',
    '| 小册 | 简介 | 阅读链接 |',
    '| --- | --- | --- |',
    ...booklets,
    '',
    '### 电子书',
    '',
    '| 电子书 | 简介 | 阅读链接 |',
    '| --- | --- | --- |',
    ...ebooks,
    '',
    '### 文章收藏',
    '',
    '| 合辑 | 简介 | 阅读链接 |',
    '| --- | --- | --- |',
    ...articles,
    '',
    '## 快速开始',
    '',
    '正文。',
    '',
  ].join('\n')
}

/** 建独立临时目录并写入 README（lines 为 null 时不创建文件），fn 跑完后在 finally 里清理 */
function withReadme(lines, fn) {
  const root = makeTmpDir('craftx-readme-')
  try {
    if (lines !== null) writeFileSync(join(root, 'README.md'), lines, 'utf8')
    return fn(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const readmeOf = root => readFileSync(join(root, 'README.md'), 'utf8')

/** 表 = 标题行之后、下一个以 # 开头的行之前，第一段连续的以 | 开头的行（契约定义，兼容 CRLF） */
function tableRows(text, heading) {
  const lines = text.split(/\r?\n/)
  const start = lines.indexOf(heading)
  assert.notEqual(start, -1, `README 应含标题行：${heading}`)
  const rows = []
  let collecting = false
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('#')) break
    if (line.startsWith('|')) {
      collecting = true
      rows.push(line)
    } else if (collecting) {
      break
    }
  }
  return rows
}

/** root 一律显式传：实现出现前这里会以清晰的断言失败，而不是误写真实仓库的 README */
function upsert(root, info) {
  return upsertReadmeRow(info, { root })
}

function captureWarn(fn) {
  const original = console.warn
  const calls = []
  console.warn = (...args) => calls.push(args.map(String).join(' '))
  try {
    return { value: fn(), calls }
  } finally {
    console.warn = original
  }
}

// ===== upsertReadmeRow：选表 =====

test('upsertReadmeRow 1/18：EPUB 无 genre → 插在电子书表最后一行之后、下一个标题之前，返回 inserted', () => {
  withReadme(readme({ booklets: [ROW_JIA], ebooks: [ROW_JIU], articles: [ROW_WEN] }), root => {
    const before = readmeOf(root)

    const result = upsert(root, { slug: 'x', title: '书名', desc: '简介', kind: 'epub' })

    assert.equal(result, 'inserted')
    const after = readmeOf(root)
    // 整份文件只多了一行：紧跟电子书表原有的最后一行（后面还有文章收藏表，不是文件末尾）
    assert.equal(after, before.replace(`${ROW_JIU}\n`, `${ROW_JIU}\n${NEW_ROW}\n`))
    assert.deepEqual(tableRows(after, '### 电子书'), [
      '| 电子书 | 简介 | 阅读链接 |',
      '| --- | --- | --- |',
      ROW_JIU,
      NEW_ROW,
    ])
    // 技术小册表与文章收藏表不变
    assert.deepEqual(tableRows(after, '### 技术小册'), ['| 小册 | 简介 | 阅读链接 |', '| --- | --- | --- |', ROW_JIA])
    assert.deepEqual(tableRows(after, '### 文章收藏'), ['| 合辑 | 简介 | 阅读链接 |', '| --- | --- | --- |', ROW_WEN])
  })
})

const tableCases = [
  { name: '2：markdown 无 genre', info: { kind: 'markdown' }, heading: '### 技术小册', anchor: ROW_JIA },
  { name: '3：kind epub + genre ai（nav group）', info: { kind: 'epub', genre: 'ai' }, heading: '### 技术小册', anchor: ROW_JIA },
  { name: '4：kind markdown + genre history（nav top）', info: { kind: 'markdown', genre: 'history' }, heading: '### 电子书', anchor: ROW_JIU },
  { name: '5：genre articles（nav link）', info: { kind: 'epub', genre: 'articles' }, heading: '### 文章收藏', anchor: ROW_WEN },
  { name: '6：非法 genre 字符串 nope → 按 kind 兜底', info: { kind: 'epub', genre: 'nope' }, heading: '### 电子书', anchor: ROW_JIU },
  { name: '无 genre（undefined）按 kind：markdown → 技术小册', info: { kind: 'markdown', genre: undefined }, heading: '### 技术小册', anchor: ROW_JIA },
  { name: '空串 genre 按 kind：epub → 电子书', info: { kind: 'epub', genre: '' }, heading: '### 电子书', anchor: ROW_JIU },
  { name: 'kind 非 epub 的其它值 → 技术小册', info: { kind: 'booklet' }, heading: '### 技术小册', anchor: ROW_JIA },
]

for (const { name, info, heading, anchor } of tableCases) {
  test(`upsertReadmeRow ${name}：行落在「${heading}」表末尾`, () => {
    withReadme(readme({ booklets: [ROW_JIA], ebooks: [ROW_JIU], articles: [ROW_WEN] }), root => {
      const before = readmeOf(root)

      const result = upsert(root, { slug: 'x', title: '书名', desc: '简介', ...info })

      assert.equal(result, 'inserted')
      const after = readmeOf(root)
      assert.equal(after, before.replace(`${anchor}\n`, `${anchor}\n${NEW_ROW}\n`))
      assert.deepEqual(slugRows(after, 'x'), [NEW_ROW])
      assert.deepEqual(tableRows(after, heading).slice(-1), [NEW_ROW])
    })
  })
}

test('upsertReadmeRow：注册表每个合法 genre key 都落到其 nav 对应的表（group/top/link）', () => {
  // 夹具前提：契约点名的三个 key 在注册表里的 nav 必须如此，否则上面的用例选表依据就不成立
  const navOf = key => GENRES.find(genre => genre.key === key)?.nav
  assert.equal(navOf('ai'), 'group')
  assert.equal(navOf('history'), 'top')
  assert.equal(navOf('articles'), 'link')
  const headingOfNav = { group: '### 技术小册', top: '### 电子书', link: '### 文章收藏' }

  for (const key of genreKeys()) {
    withReadme(readme({ booklets: [ROW_JIA], ebooks: [ROW_JIU], articles: [ROW_WEN] }), root => {
      const result = upsert(root, { slug: 'x', title: '书名', desc: '简介', kind: 'markdown', genre: key })

      const heading = headingOfNav[navOf(key)]
      assert.equal(result, 'inserted', `genre ${key}`)
      assert.deepEqual(tableRows(readmeOf(root), heading).slice(-1), [NEW_ROW], `genre ${key}（nav ${navOf(key)}）应落到 ${heading}`)
      assert.deepEqual(slugRows(readmeOf(root), 'x'), [NEW_ROW], `genre ${key}`)
    })
  }
})

// ===== upsertReadmeRow：已有行 =====

test('upsertReadmeRow 7：已有内容完全相同的行 → unchanged，文件字节与 mtime 都不变', () => {
  withReadme(readme({ booklets: [ROW_JIA], ebooks: [ROW_JIU, NEW_ROW], articles: [ROW_WEN] }), root => {
    const file = join(root, 'README.md')
    const before = readmeOf(root)
    // 把 mtime 固定到一个过去时间：若实现仍然写盘，mtime 会变成"现在"
    const past = new Date('2020-01-01T00:00:00Z')
    utimesSync(file, past, past)

    const result = upsert(root, { slug: 'x', title: '书名', desc: '简介', kind: 'epub' })

    assert.equal(result, 'unchanged')
    assert.equal(readmeOf(root), before)
    assert.equal(Math.round(statSync(file).mtimeMs), past.getTime())
  })
})

test('upsertReadmeRow 8：目标表内已有旧行（书名不同）→ updated，原行号原位替换，全文件仍只有一行匹配 slug', () => {
  const oldRow = '| 旧书名 | 旧简介 | [开始阅读](./docs/books/x/) |'
  withReadme(readme({ booklets: [ROW_JIA], ebooks: [ROW_JIU, oldRow], articles: [ROW_WEN] }), root => {
    const before = readmeOf(root)

    const result = upsert(root, { slug: 'x', title: '书名', desc: '简介', kind: 'epub' })

    assert.equal(result, 'updated')
    const after = readmeOf(root)
    assert.equal(after, before.replace(oldRow, NEW_ROW))
    const oldIndex = before.split('\n').findIndex(line => line === oldRow)
    assert.equal(after.split('\n')[oldIndex], NEW_ROW)
    assert.deepEqual(slugRows(after, 'x'), [NEW_ROW])
  })
})

test('upsertReadmeRow 9：旧行在电子书表、本次 genre ai → 电子书表旧行消失，新行出现在技术小册表末尾，updated', () => {
  const oldRow = '| 旧书名 | 旧简介 | [开始阅读](./docs/books/x/) |'
  withReadme(readme({ booklets: [ROW_JIA], ebooks: [ROW_JIU, oldRow], articles: [ROW_WEN] }), root => {
    const before = readmeOf(root)

    const result = upsert(root, { slug: 'x', title: '书名', desc: '简介', kind: 'epub', genre: 'ai' })

    assert.equal(result, 'updated')
    const after = readmeOf(root)
    assert.equal(after, before.replace(`${oldRow}\n`, '').replace(`${ROW_JIA}\n`, `${ROW_JIA}\n${NEW_ROW}\n`))
    assert.deepEqual(tableRows(after, '### 电子书'), ['| 电子书 | 简介 | 阅读链接 |', '| --- | --- | --- |', ROW_JIU])
    assert.deepEqual(tableRows(after, '### 技术小册'), ['| 小册 | 简介 | 阅读链接 |', '| --- | --- | --- |', ROW_JIA, NEW_ROW])
    assert.deepEqual(slugRows(after, 'x'), [NEW_ROW])
  })
})

test('upsertReadmeRow 10：同一 slug 出现两行（重复行）→ 合并为一行，updated', () => {
  const oldRowA = '| 旧书名甲 | 甲简介 | [开始阅读](./docs/books/x/) |'
  const oldRowB = '| 旧书名乙 | 乙简介 | [开始阅读](./docs/books/x/) |'
  withReadme(readme({ booklets: [ROW_JIA], ebooks: [oldRowA, ROW_JIU, oldRowB], articles: [ROW_WEN] }), root => {
    const before = readmeOf(root)

    const result = upsert(root, { slug: 'x', title: '书名', desc: '简介', kind: 'epub' })

    assert.equal(result, 'updated')
    const after = readmeOf(root)
    // 目标表内的第一条匹配行原位替换，另一条重复行删除
    assert.equal(after, before.replace(`${oldRowA}\n`, `${NEW_ROW}\n`).replace(`${oldRowB}\n`, ''))
    assert.deepEqual(slugRows(after, 'x'), [NEW_ROW])
  })
})

test('upsertReadmeRow：匹配用 books/<slug> 且前后不是 [a-z0-9-]，不误伤前缀相近的行（slug 需正则转义）', () => {
  const prefixRows = [
    '| X 二代 | 前缀相近 | [开始阅读](./docs/books/x-2/) |',
    '| XY | 前缀相近 | [开始阅读](./docs/books/xy/) |',
  ]
  withReadme(readme({ ebooks: [...prefixRows, ROW_JIU] }), root => {
    const result = upsert(root, { slug: 'x', title: '书名', desc: '简介', kind: 'epub' })
    assert.equal(result, 'inserted')
    for (const row of prefixRows) assert.ok(readmeOf(root).includes(row), `前缀相近的行不应被动：${row}`)
  })
  // slug 含正则元字符时按字面量匹配：a.b 不能命中 axb
  withReadme(readme({ ebooks: ['| AXB | 点号不当代码 | [开始阅读](./docs/books/axb/) |', ROW_JIU] }), root => {
    const result = upsert(root, { slug: 'a.b', title: '书名', desc: '简介', kind: 'epub' })
    assert.equal(result, 'inserted')
    assert.deepEqual(slugRows(readmeOf(root), 'a.b'), ['| 书名 | 简介 | [开始阅读](./docs/books/a.b/) |'])
    assert.ok(readmeOf(root).includes('| AXB | 点号不当代码 | [开始阅读](./docs/books/axb/) |'))
  })
})

// ===== upsertReadmeRow：单元格格式 =====

test('upsertReadmeRow 11：title/desc 含 | 输出 \\|（已转义的不二次转义），换行折叠为一个空格，单元格 trim', () => {
  const cases = [
    { title: '甲|乙', desc: '丙 | 丁', row: '| 甲\\|乙 | 丙 \\| 丁 | [开始阅读](./docs/books/x/) |' },
    { title: '甲 \n  乙', desc: '简介', row: '| 甲 乙 | 简介 | [开始阅读](./docs/books/x/) |' },
    { title: '甲\r\n乙', desc: '简介', row: '| 甲 乙 | 简介 | [开始阅读](./docs/books/x/) |' },
    { title: '书名', desc: '第一行\n第二行  \n 第三行', row: '| 书名 | 第一行 第二行 第三行 | [开始阅读](./docs/books/x/) |' },
    { title: '书名', desc: '已 \\| 转义', row: '| 书名 | 已 \\| 转义 | [开始阅读](./docs/books/x/) |' },
    { title: '  书名  ', desc: '  简介  ', row: '| 书名 | 简介 | [开始阅读](./docs/books/x/) |' },
  ]
  for (const { title, desc, row } of cases) {
    withReadme(readme({ ebooks: [ROW_JIU] }), root => {
      const result = upsert(root, { slug: 'x', title, desc, kind: 'epub' })
      assert.equal(result, 'inserted', JSON.stringify({ title, desc }))
      assert.deepEqual(slugRows(readmeOf(root), 'x'), [row], JSON.stringify({ title, desc }))
    })
  }
})

test('upsertReadmeRow 12：desc 为空 → 空单元格（两个竖线间一个空格）', () => {
  const emptyRow = '| 书名 |  | [开始阅读](./docs/books/x/) |'
  for (const desc of ['', undefined]) {
    withReadme(readme({ ebooks: [ROW_JIU] }), root => {
      const result = upsert(root, { slug: 'x', title: '书名', desc, kind: 'epub' })
      assert.equal(result, 'inserted')
      assert.deepEqual(slugRows(readmeOf(root), 'x'), [emptyRow])
    })
  }
})

// ===== upsertReadmeRow：skipped =====

test('upsertReadmeRow 13：README 不存在 → skipped，不创建文件', () => {
  withReadme(null, root => {
    const result = upsert(root, { slug: 'x', title: '书名', desc: '简介', kind: 'epub' })
    assert.equal(result, 'skipped')
    assert.equal(existsSync(join(root, 'README.md')), false)
  })
})

/** 标题行之后、下一个以 # 开头的行之前的所有行；标题不存在时返回 null */
function linesAfterHeading(text, heading) {
  const lines = text.split('\n')
  const start = lines.indexOf(heading)
  if (start === -1) return null
  const rest = []
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('#')) break
    rest.push(line)
  }
  return rest
}

test('upsertReadmeRow 14：找不到目标表标题，或标题后没有任何表格行 → skipped + console.warn，文件字节不变', () => {
  const cases = [
    {
      name: '只有技术小册表，没有 ### 电子书',
      lines: readme({ booklets: [ROW_JIA] }).replace('### 电子书\n\n| 电子书 | 简介 | 阅读链接 |\n| --- | --- | --- |\n\n', ''),
      sanity: lines => assert.equal(linesAfterHeading(lines, '### 电子书'), null),
    },
    {
      name: '### 电子书 之后没有任何以 | 开头的行',
      lines: readme({ booklets: [ROW_JIA] }).replace('| 电子书 | 简介 | 阅读链接 |\n| --- | --- | --- |\n', '暂无电子书。\n'),
      sanity: lines => {
        const rest = linesAfterHeading(lines, '### 电子书')
        assert.ok(rest, '夹具应保留 ### 电子书 标题')
        assert.equal(rest.some(line => line.startsWith('|')), false, '夹具在标题后不应有表格行')
      },
    },
    {
      name: '只有 ## 电子书（二级）与 ### 电子书籍，都不算目标标题',
      lines: readme({ booklets: [ROW_JIA] }).replace('### 电子书\n', '## 电子书\n').replace('### 文章收藏', '### 电子书籍'),
      sanity: lines => assert.equal(linesAfterHeading(lines, '### 电子书'), null),
    },
  ]
  for (const { name, lines, sanity } of cases) {
    sanity(lines) // 夹具自证，避免因夹具没改对而假绿
    withReadme(lines, root => {
      const before = readmeOf(root)
      const { value: result, calls } = captureWarn(() => upsert(root, { slug: 'x', title: '书名', desc: '简介', kind: 'epub' }))
      assert.equal(result, 'skipped', name)
      assert.ok(calls.length > 0, `${name}：应 console.warn`)
      assert.equal(readmeOf(root), before, name)
    })
  }
})

test('upsertReadmeRow：标题与表格之间夹着一段文字时，仍以第一段连续表格行为目标表', () => {
  const lines = [
    '# 书库',
    '',
    '### 电子书',
    '',
    '下面是电子书列表。',
    '',
    '| 电子书 | 简介 | 阅读链接 |',
    '| --- | --- | --- |',
    ROW_JIU,
    '',
  ].join('\n')
  withReadme(lines, root => {
    const result = upsert(root, { slug: 'x', title: '书名', desc: '简介', kind: 'epub' })
    assert.equal(result, 'inserted')
    assert.equal(readmeOf(root), lines.replace(`${ROW_JIU}\n`, `${ROW_JIU}\n${NEW_ROW}\n`))
  })
})

// ===== upsertReadmeRow：位置与换行风格 =====

test('upsertReadmeRow 15：文件末尾无换行 → 写回后以恰好一个 \\n 结尾（表格在文件最末 / 表格后还有正文）', () => {
  const tableAtEof = [
    '# 书库',
    '',
    '### 技术小册',
    '',
    '| 小册 | 简介 | 阅读链接 |',
    '| --- | --- | --- |',
    ROW_JIA,
    '',
    '### 电子书',
    '',
    '| 电子书 | 简介 | 阅读链接 |',
    '| --- | --- | --- |',
    ROW_JIU, // 文件最后一行就是表格行，且没有换行
  ].join('\n')
  const proseAtEof = `${tableAtEof}\n\n## 快速开始\n\n正文。`
  const cases = [
    { name: '电子书表是文件最后的内容', lines: tableAtEof, expected: `${tableAtEof}\n${NEW_ROW}\n` },
    { name: '电子书表后还有正文', lines: proseAtEof, expected: proseAtEof.replace(ROW_JIU, `${ROW_JIU}\n${NEW_ROW}`) + '\n' },
  ]
  for (const { name, lines, expected } of cases) {
    withReadme(lines, root => {
      const result = upsert(root, { slug: 'x', title: '书名', desc: '简介', kind: 'epub' })
      assert.equal(result, 'inserted', name)
      const after = readmeOf(root)
      assert.equal(after, expected, name)
      assert.equal(after.endsWith('\n'), true, name)
      assert.equal(after.endsWith('\n\n'), false, name)
    })
  }
})

test('upsertReadmeRow 16：目标表后紧跟非空内容（无空行）→ 新行插在该表最后一行之后、非空内容之前', () => {
  const cases = [
    { name: '直接是下一个 ### 标题', tail: '### 文章收藏\n\n| 合辑 | 简介 | 阅读链接 |\n| --- | --- | --- |\n\n## 快速开始\n\n正文。\n' },
    { name: '直接是一段文字', tail: '紧接着的一段文字，前面没有空行。\n\n## 快速开始\n\n正文。\n' },
  ]
  for (const { name, tail } of cases) {
    const lines = [
      '# 书库',
      '',
      '### 技术小册',
      '',
      '| 小册 | 简介 | 阅读链接 |',
      '| --- | --- | --- |',
      ROW_JIA,
      '',
      '### 电子书',
      '',
      '| 电子书 | 简介 | 阅读链接 |',
      '| --- | --- | --- |',
      ROW_JIU,
      ...tail.split('\n').slice(0, -1),
      '',
    ].join('\n')
    withReadme(lines, root => {
      const result = upsert(root, { slug: 'x', title: '书名', desc: '简介', kind: 'epub' })
      assert.equal(result, 'inserted', name)
      assert.equal(readmeOf(root), lines.replace(`${ROW_JIU}\n`, `${ROW_JIU}\n${NEW_ROW}\n`), name)
      assert.deepEqual(tableRows(readmeOf(root), '### 电子书').slice(-1), [NEW_ROW], name)
    })
  }
})

test('upsertReadmeRow 17：CRLF 的 README 写回后仍是 CRLF（插入与迁移两种写法都不出现裸 \\n）', () => {
  const toCrlf = text => text.split('\n').join('\r\n')
  const assertPureCrlf = text => {
    assert.equal(text.includes('\r\n'), true)
    assert.equal(/(?<!\r)\n/.test(text), false, '不应出现裸 \\n')
  }

  withReadme(toCrlf(readme({ booklets: [ROW_JIA], ebooks: [ROW_JIU], articles: [ROW_WEN] })), root => {
    const result = upsert(root, { slug: 'x', title: '书名', desc: '简介', kind: 'epub' })
    assert.equal(result, 'inserted')
    const after = readmeOf(root)
    assertPureCrlf(after)
    assert.deepEqual(tableRows(after, '### 电子书'), ['| 电子书 | 简介 | 阅读链接 |', '| --- | --- | --- |', ROW_JIU, NEW_ROW])
  })

  const oldRow = '| 旧书名 | 旧简介 | [开始阅读](./docs/books/x/) |'
  withReadme(toCrlf(readme({ booklets: [ROW_JIA], ebooks: [ROW_JIU, oldRow], articles: [ROW_WEN] })), root => {
    const result = upsert(root, { slug: 'x', title: '书名', desc: '简介', kind: 'epub', genre: 'ai' })
    assert.equal(result, 'updated')
    const after = readmeOf(root)
    assertPureCrlf(after)
    assert.deepEqual(slugRows(after, 'x'), [NEW_ROW])
    assert.deepEqual(tableRows(after, '### 技术小册').slice(-1), [NEW_ROW])
  })
})

// ===== CLI（spawn 真实命令，跑假项目里的拷贝）=====

const IMPORT_ARGS = ['--slug', 'demo', '--title', '测试书', '--desc', '测试简介']
const DEMO_ROW = '| 测试书 | 测试简介 | [开始阅读](./docs/books/demo/) |'

function runImport(root, args) {
  return spawnSync(process.execPath, [join(root, 'scripts', 'import-book.mjs'), join(root, 'source.epub'), ...args], {
    cwd: root,
    encoding: 'utf8',
  })
}

/** 建假项目并写入 <root>/source.epub，fn 跑完后在 finally 里清理 */
function withProject(fn, epubOptions) {
  const project = makeFakeProject()
  try {
    writeFileSync(join(project.root, 'source.epub'), buildEpub(epubOptions))
    return fn(project.root)
  } finally {
    project.cleanup()
  }
}

function readJson(root, file) {
  return JSON.parse(readFileSync(join(root, file), 'utf8'))
}

const booksOf = (root, slug) => readJson(root, 'books.json').filter(book => book.slug === slug)

test('CLI 19a：正式导入 exit 0、打印「导入完成。」、落位书目录与 books.json（现有行为）', () => {
  withProject(root => {
    const result = runImport(root, IMPORT_ARGS)

    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /导入完成。/)
    const bookDir = join(root, 'docs', 'books', 'demo')
    assert.equal(existsSync(join(bookDir, 'index.md')), true)
    const chapters = readdirSync(bookDir).filter(name => /^\d{2,}-.+\.md$/.test(name))
    assert.ok(chapters.length >= 2, `应有 ≥2 个编号章节：${chapters.join(', ')}`)
    const [entry] = booksOf(root, 'demo')
    assert.equal(entry.category, 'ebook')
    assert.equal(entry.title, '测试书')
    assert.equal(entry.desc, '测试简介')
    assert.equal('genre' in entry, false)
  })
})

test('CLI 19b：正式导入后 README 电子书表恰有一行、结构自检全过（新行为）', () => {
  withProject(root => {
    const rowsBefore = tableRows(readFileSync(join(root, 'README.md'), 'utf8'), '### 电子书')

    const result = runImport(root, IMPORT_ARGS)

    assert.equal(result.status, 0, result.stderr)
    const readmeText = readFileSync(join(root, 'README.md'), 'utf8')
    assert.deepEqual(tableRows(readmeText, '### 电子书'), [...rowsBefore, DEMO_ROW])
    assert.deepEqual(slugRows(readmeText, 'demo'), [DEMO_ROW])
    const notPassed = verify('demo', { root }).filter(item => item.status !== 'pass')
    assert.deepEqual(notPassed, [])
  })
})

test('CLI 20a：--dry-run 零写入、exit 0、打印小票（现有行为）', () => {
  withProject(root => {
    const before = snapshot(root)

    const result = runImport(root, [...IMPORT_ARGS, '--dry-run'])

    assert.deepEqual(snapshot(root), before)
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /导入预览/)
    assert.match(result.stdout, /- 章节数量：/)
  })
})

test('CLI 20b：--dry-run 小票在「- 目标路径：」之后多一行「- README 表格：电子书」（新行为）', () => {
  withProject(root => {
    const result = runImport(root, [...IMPORT_ARGS, '--dry-run'])

    assert.equal(result.status, 0, result.stderr)
    const lines = result.stdout.split('\n')
    const targetIndex = lines.findIndex(line => line.startsWith('- 目标路径：'))
    assert.notEqual(targetIndex, -1, result.stdout)
    assert.equal(lines[targetIndex + 1], '- README 表格：电子书')
  })
})

test('CLI 21a：--genre ai 写入 books.json 的 genre（现有行为）', () => {
  withProject(root => {
    const result = runImport(root, [...IMPORT_ARGS, '--genre', 'ai'])

    assert.equal(result.status, 0, result.stderr)
    const [entry] = booksOf(root, 'demo')
    assert.equal(entry.genre, 'ai')
    assert.equal(entry.category, 'ebook')
  })
})

test('CLI 21b：--genre ai → README 行进技术小册表；dry-run 小票显示「- README 表格：技术小册」（新行为）', () => {
  withProject(root => {
    const rowsBefore = tableRows(readFileSync(join(root, 'README.md'), 'utf8'), '### 技术小册')

    const dry = runImport(root, [...IMPORT_ARGS, '--genre', 'ai', '--dry-run'])
    assert.equal(dry.status, 0, dry.stderr)
    assert.match(dry.stdout, /- README 表格：技术小册/)

    const result = runImport(root, [...IMPORT_ARGS, '--genre', 'ai'])

    assert.equal(result.status, 0, result.stderr)
    const readmeText = readFileSync(join(root, 'README.md'), 'utf8')
    assert.deepEqual(tableRows(readmeText, '### 技术小册'), [...rowsBefore, DEMO_ROW])
    assert.deepEqual(slugRows(readmeText, 'demo'), [DEMO_ROW])
  })
})

test('CLI 22a：--force 重导并换 title → books.json 仍恰一条且已更新（现有行为）', () => {
  withProject(root => {
    const first = runImport(root, IMPORT_ARGS)
    assert.equal(first.status, 0, first.stderr)

    const second = runImport(root, ['--slug', 'demo', '--title', '新书名', '--desc', '测试简介', '--force'])

    assert.equal(second.status, 0, second.stderr)
    assert.match(second.stdout, /导入完成。/)
    const entries = booksOf(root, 'demo')
    assert.equal(entries.length, 1)
    assert.equal(entries[0].title, '新书名')
  })
})

test('CLI 22b：--force 重导并换 title → README 仍恰一行且书名已更新（新行为）', () => {
  withProject(root => {
    const first = runImport(root, IMPORT_ARGS)
    assert.equal(first.status, 0, first.stderr)

    const second = runImport(root, ['--slug', 'demo', '--title', '新书名', '--desc', '测试简介', '--force'])

    assert.equal(second.status, 0, second.stderr)
    const readmeText = readFileSync(join(root, 'README.md'), 'utf8')
    assert.deepEqual(slugRows(readmeText, 'demo'), ['| 新书名 | 测试简介 | [开始阅读](./docs/books/demo/) |'])
  })
})

test('CLI 23：目标已存在且不带 --force → exit 1、stderr 含「目标书籍已存在」、零写入（现有行为）', () => {
  withProject(root => {
    const first = runImport(root, IMPORT_ARGS)
    assert.equal(first.status, 0, first.stderr)
    const before = snapshot(root)

    const second = runImport(root, IMPORT_ARGS)

    assert.equal(second.status, 1)
    assert.match(second.stderr, /目标书籍已存在/)
    assert.deepEqual(snapshot(root), before)
  })
})

test('CLI 24：未知参数 --nope → exit 1、stderr 含「未知参数」（现有行为）', () => {
  withProject(root => {
    const before = snapshot(root)

    const result = runImport(root, [...IMPORT_ARGS, '--nope'])

    assert.equal(result.status, 1)
    assert.match(result.stderr, /未知参数/)
    assert.deepEqual(snapshot(root), before)
  })
})

test('CLI：--title 含「: 」时 index.md frontmatter 的 title 必须是 JSON 字符串，朴素按冒号分割不得截断', () => {
  withProject(root => {
    const title = '书名: 副标题'
    const result = runImport(root, ['--slug', 'demo', '--title', title, '--desc', '测试简介'])
    assert.equal(result.status, 0, result.stderr)

    const index = readFileSync(join(root, 'docs', 'books', 'demo', 'index.md'), 'utf8')
    const match = index.match(/^---\n([\s\S]*?)\n---/)
    assert.ok(match, `index.md 应有 frontmatter：${index.slice(0, 200)}`)
    const frontmatter = match[1]
    const titleLine = frontmatter.split('\n').find(line => line.startsWith('title:'))
    assert.ok(titleLine, `frontmatter 应含 title 行：${frontmatter}`)
    assert.ok(
      frontmatter.includes(`title: ${JSON.stringify(title)}`),
      `title 应写成 JSON.stringify 形式，实际：${titleLine}`,
    )
    const rawValue = titleLine.slice('title:'.length).trim()
    assert.equal(JSON.parse(rawValue), title, '解析 frontmatter title 应得到完整书名')
    const naive = titleLine.split(': ')[1]
    assert.notEqual(naive, '书名', '朴素按 ": " 分割不应把标题截成「书名」')
  })
})

test('README 里提到该书但不是表格行的正文行：既不被替换也不被删除（只有 | 开头的表格行才算可替换的行）', () => {
  const prose = '更多说明见 [books/x/ 的介绍](./docs/books/x/) 这一段正文。'
  withReadme(`${readme({ ebooks: [ROW_JIU] })}\n${prose}\n`, root => {
    const status = upsert(root, { slug: 'x', title: '书名', desc: '简介', kind: 'epub' })

    const text = readmeOf(root)
    assert.equal(status, 'inserted')
    assert.deepEqual(slugRows(text, 'x'), [NEW_ROW, prose])
    assert.deepEqual(tableRows(text, '### 电子书'), ['| 电子书 | 简介 | 阅读链接 |', '| --- | --- | --- |', ROW_JIU, NEW_ROW])
  })
})
