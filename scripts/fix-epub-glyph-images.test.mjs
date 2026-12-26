import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// 被测脚本与本测试同目录：scripts/fix-epub-glyph-images.mjs（见下方 scriptPath）
const scriptPath = fileURLToPath(new URL('./fix-epub-glyph-images.mjs', import.meta.url))

// ---------- 夹具工具 ----------

/** 临时项目根：macOS 的 tmpdir 是符号链接，必须 realpath */
function makeProject() {
  return mkdtempSync(join(realpathSync(tmpdir()), 'craftx-glyph-'))
}

function demoDir(root) {
  return join(root, 'docs', 'books', 'demo')
}

/** 写指定字节数的假图片；内容随意，字节数才是被断言的东西 */
function writeImage(bookDir, name, bytes) {
  mkdirSync(join(bookDir, '_assets'), { recursive: true })
  const file = join(bookDir, '_assets', name)
  writeFileSync(file, Buffer.alloc(bytes, 0x78))
  return file
}

/**
 * 主夹具 01-a.md（行号 = 数组下标 + 1）：
 * - 5 行：前文「俞大猷、卢镗、刘」句读不完整 → 疑似缺字图片
 * - 11 行：前文「前言」句读不完整 → 疑似缺字图片
 * - 17 行：前文以句号收尾、句读完整 → 不标
 * - 23 行：后面没有非空行 → 不标
 */
const MAIN_01A = [
  '# 第一章',
  '',
  '俞大猷、卢镗、刘',
  '',
  '![](_assets/image-001.jpeg)',
  '',
  '，也统统没有好结果。',
  '',
  '前言',
  '',
  '![](./_assets/photo.jpg)',
  '',
  '获得幸福。',
  '',
  '这是完整的一句话。',
  '',
  '![](_assets/photo.jpg)',
  '',
  '这是另一段完整的话。',
  '',
  '末尾一段。',
  '',
  '![](_assets/photo.jpg)',
].join('\n') + '\n'

/**
 * 主夹具：
 * - 01-a.md + index.md + 02-fence.md + 两张假图片
 * - 02-fence.md 的图片在代码围栏内部，任何模式下都不得成为处理候选
 * - index.md 不在处理范围内，但「已无引用」扫描要包含它
 */
function writeMainFixture(root) {
  const bookDir = demoDir(root)
  mkdirSync(bookDir, { recursive: true })
  writeImage(bookDir, 'image-001.jpeg', 20)
  writeImage(bookDir, 'photo.jpg', 5000)
  writeFileSync(join(bookDir, 'index.md'), '# demo\n\n## 目录\n\n', 'utf8')
  writeFileSync(join(bookDir, '02-fence.md'), '```\n![](_assets/image-001.jpeg)\n```\n', 'utf8')
  writeFileSync(join(bookDir, '01-a.md'), MAIN_01A, 'utf8')
  return bookDir
}

/** 递归快照：相对路径 → Buffer，供逐字节比较 */
function snapshotDir(dir, base = dir) {
  const snap = {}
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      Object.assign(snap, snapshotDir(full, base))
    } else {
      snap[relative(base, full)] = readFileSync(full)
    }
  }
  return snap
}

/** 全部用例走 CLI：node <script> [...args] --root <root> */
function runCli(args, root) {
  return spawnSync(process.execPath, [scriptPath, ...args, '--root', root], { encoding: 'utf8' })
}

/** 成功路径：退出码 0，且 stdout 非空（退出码 0 但 stdout 为空一律判失败） */
function assertSuccess(result) {
  assert.equal(result.status, 0, `退出码应为 0，实际 stderr：${result.stderr}`)
  assert.ok(result.stdout.trim().length > 0, '退出码 0 但 stdout 为空，判失败')
}

// ---------- 用例 ----------

test('报告模式只读：标记 2 处疑似缺字图片，全部文件逐字节不变', (t) => {
  const root = makeProject()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bookDir = writeMainFixture(root)
  const before = snapshotDir(bookDir)

  const result = runCli(['--slug', 'demo'], root)

  assertSuccess(result)
  assert.match(result.stdout, /疑似缺字图片 2 处/)
  // 第 5 行与第 11 行被标记
  assert.match(result.stdout, /01-a\.md:5/)
  assert.match(result.stdout, /01-a\.md:11/)
  assert.match(result.stdout, /image-001\.jpeg/)
  assert.match(result.stdout, /photo\.jpg/)
  assert.match(result.stdout, /20 B/)
  assert.match(result.stdout, /5000 B/)
  // 第 17 行（前文句读完整）与第 23 行（后面没有行）不标
  assert.equal(result.stdout.includes('01-a.md:17'), false)
  assert.equal(result.stdout.includes('01-a.md:23'), false)
  // 围栏里的图片不是候选，不得出现 02-fence.md
  assert.equal(result.stdout.includes('02-fence.md'), false)
  // 只读：全部文件逐字节不变
  assert.deepEqual(snapshotDir(bookDir), before)
})

test('预览模式零副作用：给出合并整行但不写入', (t) => {
  const root = makeProject()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bookDir = writeMainFixture(root)
  const before = snapshotDir(bookDir)

  const result = runCli(['--slug', 'demo', '--map', 'image-001.jpeg=綎'], root)

  assertSuccess(result)
  assert.match(result.stdout, /将修复 1 处（未写入）/)
  // 「修复前 → 修复后」里要含合并后的整行
  assert.match(result.stdout, /俞大猷、卢镗、刘綎，也统统没有好结果。/)
  // 只读：全部文件逐字节不变
  assert.deepEqual(snapshotDir(bookDir), before)
})

test('写入模式：接回后的 01-a.md 逐字符相等，未映射的 photo.jpg 原样保留', (t) => {
  const root = makeProject()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bookDir = writeMainFixture(root)

  const result = runCli(['--slug', 'demo', '--map', 'image-001.jpeg=綎', '--write'], root)

  assertSuccess(result)
  assert.match(result.stdout, /已修复 1 处，更新 1 个文件。/)
  // 只有第 3–7 行变为一行，前后各保留一个空行，其余（含结尾换行与三处 photo.jpg）原样不变
  const expected = [
    '# 第一章',
    '',
    '俞大猷、卢镗、刘綎，也统统没有好结果。',
    '',
    '前言',
    '',
    '![](./_assets/photo.jpg)',
    '',
    '获得幸福。',
    '',
    '这是完整的一句话。',
    '',
    '![](_assets/photo.jpg)',
    '',
    '这是另一段完整的话。',
    '',
    '末尾一段。',
    '',
    '![](_assets/photo.jpg)',
  ].join('\n') + '\n'
  assert.equal(readFileSync(join(bookDir, '01-a.md'), 'utf8'), expected)
  // 未在 map 里的文件一律不动
  assert.equal(readFileSync(join(bookDir, 'index.md'), 'utf8'), '# demo\n\n## 目录\n\n')
  assert.equal(readFileSync(join(bookDir, '02-fence.md'), 'utf8'), '```\n![](_assets/image-001.jpeg)\n```\n')
})

test('写入模式：路径含 ../ 归一化到文件名，U+3000 接回文字原样插入并进入已无引用清单', (t) => {
  const root = makeProject()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bookDir = demoDir(root)
  mkdirSync(bookDir, { recursive: true })
  writeImage(bookDir, 'image-025.jpeg', 100)
  writeFileSync(join(bookDir, 'index.md'), '# demo\n\n## 目录\n\n', 'utf8')
  writeFileSync(
    join(bookDir, '03-bib.md'),
    [
      '周玄',
      '',
      '![](_assets/../_assets/image-025.jpeg)',
      '',
      '《泾林续记》（《涵芬楼秘笈》本）',
      '',
      '戚继光\u3000《纪效新书》（1841版）',
    ].join('\n') + '\n',
    'utf8',
  )

  // map 值「暐\u3000」末尾是全角空格 U+3000，必须原样插入合并行
  const result = runCli(['--slug', 'demo', '--map', 'image-025.jpeg=暐\u3000', '--write'], root)

  assertSuccess(result)
  assert.equal(
    readFileSync(join(bookDir, '03-bib.md'), 'utf8'),
    '周玄暐\u3000《泾林续记》（《涵芬楼秘笈》本）\n\n戚继光\u3000《纪效新书》（1841版）\n',
  )
  // 修复后 image-025.jpeg 在全书（含 index.md）已无任何引用
  assert.match(result.stdout, /已无引用的图片：image-025\.jpeg/)
})

test('写入模式：同一段落两处合并为单行', (t) => {
  const root = makeProject()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bookDir = demoDir(root)
  mkdirSync(bookDir, { recursive: true })
  writeImage(bookDir, 'a.gif', 10)
  writeImage(bookDir, 'b.gif', 10)
  writeFileSync(
    join(bookDir, '04-two.md'),
    ['铸金为', '', '![](_assets/a.gif)', '', '埏埴', '', '![](_assets/b.gif)', '', '为器'].join('\n') + '\n',
    'utf8',
  )

  const result = runCli(['--slug', 'demo', '--map', 'a.gif=鉶', '--map', 'b.gif=·', '--write'], root)

  assertSuccess(result)
  // 全文只剩一行；夹具原文以单个换行结尾，断言取「与原文结尾一致」
  assert.equal(readFileSync(join(bookDir, '04-two.md'), 'utf8'), '铸金为鉶埏埴·为器\n')
})

test('失败闭合：任一处不满足即整体失败，任何文件都不写', (t) => {
  const root = makeProject()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bookDir = writeMainFixture(root)
  writeFileSync(
    join(bookDir, '05-bad.md'),
    ['# 标题', '', '![](_assets/image-001.jpeg)', '', '后文。'].join('\n') + '\n',
    'utf8',
  )
  const before = snapshotDir(bookDir)

  // 子用例一：图片前面是标题（非正文行）→ 整体失败
  const result = runCli(['--slug', 'demo', '--map', 'image-001.jpeg=綎', '--write'], root)

  assert.equal(result.status, 1)
  assert.match(result.stderr, /无法修复：05-bad\.md:3/)
  // 同一夹具里的 01-a.md 也必须逐字节不变（整体不写）
  assert.deepEqual(snapshotDir(bookDir), before)

  // 子用例二：图片后面是标题 → 同样整体失败
  writeFileSync(
    join(bookDir, '05-bad.md'),
    ['# 标题', '', '![](_assets/image-001.jpeg)', '', '# 后标题'].join('\n') + '\n',
    'utf8',
  )
  const before2 = snapshotDir(bookDir)

  const result2 = runCli(['--slug', 'demo', '--map', 'image-001.jpeg=綎', '--write'], root)

  assert.equal(result2.status, 1)
  assert.match(result2.stderr, /无法修复：/)
  assert.deepEqual(snapshotDir(bookDir), before2)
})

test('错误参数：未知参数/缺 --slug/目录不存在/--map 缺等号，均退出码 1 且信息在 stderr', (t) => {
  const root = makeProject()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bookDir = demoDir(root)
  mkdirSync(bookDir, { recursive: true })

  const unknown = runCli(['--slug', 'demo', '--bogus'], root)
  assert.equal(unknown.status, 1)
  assert.match(unknown.stderr, /未知参数/)

  const noSlug = runCli([], root)
  assert.equal(noSlug.status, 1)
  assert.match(noSlug.stderr, /缺少 --slug/)

  const noDir = runCli(['--slug', 'nope'], root)
  assert.equal(noDir.status, 1)
  assert.match(noDir.stderr, /书籍目录不存在/)

  const badMap = runCli(['--slug', 'demo', '--map', 'image-001.jpeg'], root)
  assert.equal(badMap.status, 1)
  assert.match(badMap.stderr, /--map 格式应为 文件名=文字/)
})

test('非独占一行的引用：不处理并提示，不进已无引用清单', (t) => {
  const root = makeProject()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bookDir = demoDir(root)
  mkdirSync(bookDir, { recursive: true })
  writeImage(bookDir, 'image-001.jpeg', 20)
  writeFileSync(join(bookDir, 'index.md'), '# demo\n\n## 目录\n\n', 'utf8')
  writeFileSync(join(bookDir, '06-inline.md'), '前文 ![](_assets/image-001.jpeg) 后文\n', 'utf8')

  const result = runCli(['--slug', 'demo', '--map', 'image-001.jpeg=綎', '--write'], root)

  assertSuccess(result)
  assert.match(result.stdout, /仍有 1 处非独占一行的引用，未处理/)
  assert.match(result.stdout, /已无引用的图片：无/)
  // 文件不变
  assert.equal(readFileSync(join(bookDir, '06-inline.md'), 'utf8'), '前文 ![](_assets/image-001.jpeg) 后文\n')
})

// ---------- 契约 v2 修订用例 ----------

test('修订1：链接后还有文字的行算正文行，可接回修复', (t) => {
  const root = makeProject()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bookDir = demoDir(root)
  mkdirSync(bookDir, { recursive: true })
  writeImage(bookDir, 'image-001.jpeg', 20)
  // 行首是 [[4]](…) 但链接后面还有正文，不是链接引用定义也不是整行链接 → 正文行
  writeFileSync(
    join(bookDir, '07-footnote.md'),
    [
      '[[4]](./07-footnote.md) 《明史》卷212页2467～2468。又《明代名人传》有刘',
      '',
      '![](_assets/image-001.jpeg)',
      '',
      '条。',
    ].join('\n') + '\n',
    'utf8',
  )

  const report = runCli(['--slug', 'demo'], root)

  assertSuccess(report)
  assert.match(report.stdout, /疑似缺字图片 1 处/)
  assert.match(report.stdout, /07-footnote\.md:3/)

  const result = runCli(['--slug', 'demo', '--map', 'image-001.jpeg=綎', '--write'], root)

  assertSuccess(result)
  assert.equal(
    readFileSync(join(bookDir, '07-footnote.md'), 'utf8'),
    '[[4]](./07-footnote.md) 《明史》卷212页2467～2468。又《明代名人传》有刘綎条。\n',
  )
})

test('修订1防过头：链接引用定义与整行链接仍不是正文行，不可修复', (t) => {
  const root = makeProject()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bookDir = demoDir(root)
  mkdirSync(bookDir, { recursive: true })
  writeImage(bookDir, 'image-001.jpeg', 20)
  // 链接引用定义 [标签]: 目标 → 非正文行
  writeFileSync(
    join(bookDir, '08-ref.md'),
    ['[site]: ./x.md', '', '![](_assets/image-001.jpeg)', '', '后文。'].join('\n') + '\n',
    'utf8',
  )
  // 整行只有一个链接 → 非正文行
  writeFileSync(
    join(bookDir, '09-linkonly.md'),
    ['[标题](./y.md)', '', '![](_assets/image-001.jpeg)', '', '后文。'].join('\n') + '\n',
    'utf8',
  )
  const before = snapshotDir(bookDir)

  const report = runCli(['--slug', 'demo'], root)

  assertSuccess(report)
  assert.match(report.stdout, /疑似缺字图片 0 处/)

  const result = runCli(['--slug', 'demo', '--map', 'image-001.jpeg=綎', '--write'], root)

  assert.equal(result.status, 1)
  // 逐条报错：两处都要出现
  assert.match(result.stderr, /无法修复：08-ref\.md:3/)
  assert.match(result.stderr, /无法修复：09-linkonly\.md:3/)
  // 整体失败：任何文件都不写
  assert.deepEqual(snapshotDir(bookDir), before)
})

test('修订2：行尾脚注标记去掉后再判句读，不算疑似缺字', (t) => {
  const root = makeProject()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bookDir = demoDir(root)
  mkdirSync(bookDir, { recursive: true })
  writeImage(bookDir, 'image-001.jpeg', 20)
  // 行尾 [[53]](…) 去掉后以「。」收尾 → 句读完整
  writeFileSync(
    join(bookDir, '10-tail.md'),
    [
      '她是在最适当的时机来到了他的生活里。[[53]](./10-tail.md)',
      '',
      '![](_assets/image-001.jpeg)',
      '',
      '当时的一幅版画表明。',
    ].join('\n') + '\n',
    'utf8',
  )
  // 行尾 [^3] 去掉后以「。」收尾 → 句读完整
  writeFileSync(
    join(bookDir, '11-tail2.md'),
    ['同上。[^3]', '', '![](_assets/image-001.jpeg)', '', '后文。'].join('\n') + '\n',
    'utf8',
  )

  const report = runCli(['--slug', 'demo'], root)

  assertSuccess(report)
  assert.match(report.stdout, /疑似缺字图片 0 处/)
})

test('修订3：围栏按开栏字符与长度闭栏，围栏内图片不是候选', (t) => {
  const root = makeProject()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bookDir = demoDir(root)
  mkdirSync(bookDir, { recursive: true })
  writeImage(bookDir, 'image-001.jpeg', 20)
  // 四反引号开栏：中间两个三反引号行都闭不了栏，图片始终在围栏内
  writeFileSync(
    join(bookDir, '12-fence4.md'),
    ['````md', '```', '![](_assets/image-001.jpeg)', '```', '````'].join('\n') + '\n',
    'utf8',
  )
  // 波浪号开栏：反引号行闭不了栏，直到 ~~~ 才闭
  writeFileSync(
    join(bookDir, '13-tilde.md'),
    ['~~~', '```', '![](_assets/image-001.jpeg)', '```', '~~~'].join('\n') + '\n',
    'utf8',
  )
  const before = snapshotDir(bookDir)

  const report = runCli(['--slug', 'demo'], root)

  assertSuccess(report)
  assert.match(report.stdout, /疑似缺字图片 0 处/)

  const result = runCli(['--slug', 'demo', '--map', 'image-001.jpeg=綎', '--write'], root)

  assertSuccess(result)
  assert.match(result.stdout, /已修复 0 处/)
  // 围栏内的图片不得被改动
  assert.deepEqual(snapshotDir(bookDir), before)
})

test('修订4：大图不计入疑似，汇总另起一行提示人工判断', (t) => {
  const root = makeProject()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bookDir = demoDir(root)
  mkdirSync(bookDir, { recursive: true })
  writeImage(bookDir, 'big.jpg', 20000)
  writeFileSync(
    join(bookDir, '14-big.md'),
    ['前言', '', '![](_assets/big.jpg)', '', '获得幸福。'].join('\n') + '\n',
    'utf8',
  )
  // 图片文件不存在：按小图处理，仍计入疑似
  writeFileSync(
    join(bookDir, '15-missing.md'),
    ['前言', '', '![](_assets/nope.jpg)', '', '获得幸福。'].join('\n') + '\n',
    'utf8',
  )

  const report = runCli(['--slug', 'demo'], root)

  assertSuccess(report)
  // 只有缺失图片（按小图）计入疑似；20000 B 的大图不列条目
  assert.match(report.stdout, /疑似缺字图片 1 处/)
  assert.match(report.stdout, /15-missing\.md:3/)
  assert.match(report.stdout, /另有 1 处大图/)
  assert.equal(report.stdout.includes('14-big.md'), false)
})
