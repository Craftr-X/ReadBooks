/**
 * import-workflow.test.mjs — dev server「导入电子书」背后的纯 Node 中间件（./import-workflow.mjs）的规格测试。
 *
 * 三块：
 * - 纯函数单元：常量、validateImportRequest、validateUpload、isAllowedRequest、readGitBranch、
 *   nextStepCommands、sweepStaleStaging
 * - runQuickChecks：先在假项目里用真实 CLI 导入，再跑快速检查
 * - HTTP 集成：真实 http.createServer + createImportApi 中间件，完整流程 / 守卫 / 错误码 / 互斥 /
 *   覆盖守卫 / api.close()
 *
 * 夹具见 ./import-testkit.mjs。HTTP 用例的 stagingDir 用 root 之外的另一个临时目录。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  API_PREFIX,
  LIMITS,
  SLUG_PATTERN,
  createImportApi,
  isAllowedRequest,
  nextStepCommands,
  readGitBranch,
  runQuickChecks,
  sweepStaleStaging,
  validateImportRequest,
  validateUpload,
} from './import-workflow.mjs'
import { genreKeys } from '../docs/.vitepress/genres-registry.mjs'
import {
  buildEpub,
  gitCommitAll,
  gitInit,
  makeFakeProject,
  makeTmpDir,
  request,
  slugRows,
  snapshot,
  startApi,
} from './import-testkit.mjs'

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04])
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// ===== 常量 =====

test('常量：LIMITS / SLUG_PATTERN / API_PREFIX 与契约一致', () => {
  assert.deepEqual(LIMITS, { maxUploadBytes: 100 * 1024 * 1024, maxJsonBytes: 64 * 1024, maxLogLines: 200 })
  assert.equal(API_PREFIX, '__dev-import/')
  assert.equal(SLUG_PATTERN.source, '^[a-z0-9]+(?:-[a-z0-9]+)*$')
  // 带 g 标志的正则用 test() 会状态化（隔次命中），必须无标志
  assert.equal(SLUG_PATTERN.flags, '')
  for (const ok of ['a', 'demo', 'a-1', 'my-book-2', 'a'.repeat(100)]) assert.equal(SLUG_PATTERN.test(ok), true, ok)
  // 长度上限（≤ 100）不归正则管，由 validateImportRequest 负责
  for (const bad of ['', 'A', '-a', 'a-', 'a--b', 'a_b', 'a b', '中', 'a/b', 'a.b']) {
    assert.equal(SLUG_PATTERN.test(bad), false, bad)
  }
})

// ===== validateImportRequest =====

function fieldsOf(result) {
  assert.equal(result.ok, false)
  assert.ok(Array.isArray(result.errors), '失败结果应带 errors 数组')
  for (const error of result.errors) {
    assert.equal(typeof error.field, 'string')
    assert.equal(typeof error.message, 'string')
    assert.ok(error.message.length > 0)
  }
  return [...new Set(result.errors.map(error => error.field))]
}

test('validateImportRequest：合法输入返回 value，genre 缺省/null/空串归一为空串，force 缺省 false', () => {
  const full = validateImportRequest({ slug: 'my-book', title: '书名', desc: '简介', genre: 'ai', force: true })
  assert.deepEqual(full, { ok: true, value: { slug: 'my-book', title: '书名', desc: '简介', genre: 'ai', force: true } })

  const expected = { ok: true, value: { slug: 'my-book', title: '书名', desc: '简介', genre: '', force: false } }
  assert.deepEqual(validateImportRequest({ slug: 'my-book', title: '书名', desc: '简介' }), expected)
  for (const genre of [undefined, null, '']) {
    assert.deepEqual(validateImportRequest({ slug: 'my-book', title: '书名', desc: '简介', genre }), expected)
  }
  for (const key of genreKeys()) {
    assert.deepEqual(
      validateImportRequest({ slug: 'my-book', title: '书名', desc: '简介', genre: key }).value.genre,
      key,
    )
  }
  assert.deepEqual(
    validateImportRequest({ slug: 'my-book', title: '书名', desc: '简介', force: false }).value.force,
    false,
  )
})

test('validateImportRequest：slug 必填、必须是整体匹配 SLUG_PATTERN 的字符串、长度 ≤ 100', () => {
  const base = { title: '书名', desc: '简介' }
  for (const slug of [undefined, null, '', 'Bad Slug', ' leading', 'trailing ', '-lead', 'trail-', 'a--b', 'my_book', '中文名', 'a/b', 123, {}, 'x'.repeat(101)]) {
    assert.deepEqual(fieldsOf(validateImportRequest({ ...base, slug })), ['slug'], `slug=${String(slug)}`)
  }
  assert.equal(validateImportRequest({ ...base, slug: 'x'.repeat(100) }).ok, true)
})

test('validateImportRequest：title 必填、非空、单行、trim 后非空、长度 ≤ 200', () => {
  const base = { slug: 'my-book', desc: '简介' }
  for (const title of [undefined, null, '', '   ', '\n', '甲\n乙', '甲\r乙', 'x'.repeat(201), 123]) {
    assert.deepEqual(fieldsOf(validateImportRequest({ ...base, title })), ['title'], `title=${String(title)}`)
  }
  assert.equal(validateImportRequest({ ...base, title: 'x'.repeat(200) }).ok, true)
  assert.equal(validateImportRequest({ ...base, title: ' 书名 ' }).ok, true)
})

test('validateImportRequest：desc 必填、非空、单行、长度 ≤ 300', () => {
  const base = { slug: 'my-book', title: '书名' }
  for (const desc of [undefined, null, '', '甲\n乙', '甲\r乙', 'x'.repeat(301), 123]) {
    assert.deepEqual(fieldsOf(validateImportRequest({ ...base, desc })), ['desc'], `desc=${String(desc)}`)
  }
  assert.equal(validateImportRequest({ ...base, desc: 'x'.repeat(300) }).ok, true)
})

test('validateImportRequest：genre 只接受注册表里的合法 key', () => {
  const base = { slug: 'my-book', title: '书名', desc: '简介' }
  for (const genre of ['nope', 'AI', 'ai-', 123, true, {}]) {
    assert.deepEqual(fieldsOf(validateImportRequest({ ...base, genre })), ['genre'], `genre=${String(genre)}`)
  }
})

test('validateImportRequest：force 必须是布尔（非布尔非法），缺省 false', () => {
  const base = { slug: 'my-book', title: '书名', desc: '简介' }
  for (const force of ['yes', 'false', 0, 1, []]) {
    assert.deepEqual(fieldsOf(validateImportRequest({ ...base, force })), ['force'], `force=${String(force)}`)
  }
  assert.equal(validateImportRequest({ ...base, force: true }).value.force, true)
})

test('validateImportRequest：多个字段非法时 errors 并列给出（每条含 field 与非空 message），不带 value', () => {
  const result = validateImportRequest({ slug: 'Bad Slug', title: '', desc: 'x'.repeat(301), genre: 'nope', force: 'yes' })

  assert.deepEqual(fieldsOf(result).sort(), ['desc', 'force', 'genre', 'slug', 'title'])
  assert.equal(result.errors.length, 5)
  assert.equal('value' in result, false)
})

// ===== validateUpload =====

const validHead = Buffer.concat([ZIP_MAGIC, Buffer.alloc(16, 0x01)])

test('validateUpload：合法上传返回 { name, size }；head 可省略；.epub 大小写不敏感', () => {
  assert.deepEqual(
    validateUpload({ name: '书.EPUB', size: 1234, head: validHead }),
    { ok: true, value: { name: '书.EPUB', size: 1234 } },
  )
  assert.deepEqual(
    validateUpload({ name: 'book.epub', size: 1 }),
    { ok: true, value: { name: 'book.epub', size: 1 } },
  )
  assert.deepEqual(
    validateUpload({ name: 'book.EPUB', size: 10, head: new Uint8Array(validHead) }),
    { ok: true, value: { name: 'book.EPUB', size: 10 } },
  )
})

test('validateUpload：name 必须是以 .epub 结尾的字符串', () => {
  for (const name of ['a.txt', 'a', 'a.epubx', '', undefined, null, 123]) {
    const result = validateUpload({ name, size: 10, head: validHead })
    assert.equal(result.ok, false, `name=${String(name)}`)
    assert.deepEqual(result.errors.map(error => error.field), ['name'])
    assert.ok(result.errors.every(error => typeof error.message === 'string' && error.message.length > 0))
  }
})

test('validateUpload：size 必须是 > 0 且 ≤ maxBytes 的整数；maxBytes 缺省为 LIMITS.maxUploadBytes', () => {
  for (const size of [0, -1, 1.5, 1001, '500', NaN, Infinity, undefined, null]) {
    const result = validateUpload({ name: 'a.epub', size, maxBytes: 1000 })
    assert.equal(result.ok, false, `size=${String(size)}`)
    assert.deepEqual(result.errors.map(error => error.field), ['size'], `size=${String(size)}`)
  }
  assert.equal(validateUpload({ name: 'a.epub', size: 1, maxBytes: 1000 }).ok, true)
  assert.equal(validateUpload({ name: 'a.epub', size: 1000, maxBytes: 1000 }).ok, true)
  assert.equal(validateUpload({ name: 'a.epub', size: LIMITS.maxUploadBytes }).ok, true)
  assert.equal(validateUpload({ name: 'a.epub', size: LIMITS.maxUploadBytes + 1 }).ok, false)
})

test('validateUpload：给了 head 就必须以 ZIP 魔数 PK\\x03\\x04 开头，否则 field 为 head', () => {
  for (const head of [Buffer.from('text'), Buffer.from('PK\x05\x06'), Buffer.from('PK\x03'), new Uint8Array(4)]) {
    const result = validateUpload({ name: 'a.epub', size: 10, head })
    assert.equal(result.ok, false, `head=${Buffer.from(head).toString('hex')}`)
    assert.deepEqual(result.errors.map(error => error.field), ['head'])
  }
})

// ===== isAllowedRequest =====

const HOST = '127.0.0.1:5173'
const guarded = overrides => ({
  headers: { host: HOST, origin: `http://${HOST}` },
  remoteAddress: '127.0.0.1',
  method: 'POST',
  ...overrides,
})

function assertRejected(input, label) {
  const result = isAllowedRequest(input)
  assert.equal(result.ok, false, label)
  assert.equal(typeof result.reason, 'string', label)
  assert.ok(result.reason.length > 0, label)
}

test('isAllowedRequest：回环地址 + 合法 Host + 同源 Origin 的 POST 通过', () => {
  assert.deepEqual(isAllowedRequest(guarded()), { ok: true })
})

test('isAllowedRequest：remoteAddress 必须是 127.0.0.1 / ::1 / ::ffff:127.0.0.1', () => {
  for (const remoteAddress of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
    assert.equal(isAllowedRequest(guarded({ remoteAddress })).ok, true, remoteAddress)
  }
  for (const remoteAddress of ['192.168.1.5', '10.0.0.1', '::ffff:10.0.0.1', '2001:db8::1', 'localhost', '', undefined]) {
    assertRejected(guarded({ remoteAddress }), `remoteAddress=${remoteAddress}`)
  }
})

test('isAllowedRequest：Host 必填，主机名（按 new URL 解析）只能是 localhost / 127.0.0.1 / [::1]', () => {
  for (const host of ['localhost:5173', 'localhost', '127.0.0.1:5173', '127.0.0.1', '[::1]:5173', '[::1]']) {
    const input = guarded({ headers: { host, origin: `http://${host}` } })
    assert.equal(isAllowedRequest(input).ok, true, host)
  }
  const bad = [undefined, '', 'evil.example', 'localhost.evil.example', '127.0.0.1.evil.example', 'example.com:5173', '0.0.0.0:5173', '[::]:5173', 'not a host']
  for (const host of bad) {
    const headers = host === undefined ? {} : { host, origin: `http://${host}` }
    assertRejected(guarded({ headers }), `host=${host}`)
  }
})

test('isAllowedRequest：带 Origin 时必须精确等于 http://<原始 Host 头>', () => {
  const host = 'localhost:5173'
  assert.equal(isAllowedRequest(guarded({ headers: { host, origin: `http://${host}` } })).ok, true)
  for (const origin of [`https://${host}`, `http://${host}/`, 'http://localhost', 'http://127.0.0.1:5173', 'http://localhost:5174', 'null', '']) {
    assertRejected(guarded({ headers: { host, origin } }), `origin=${origin}`)
  }
})

test('isAllowedRequest：POST 必须带 Origin；GET 不要求', () => {
  assertRejected(guarded({ headers: { host: HOST } }), 'POST 缺 Origin')
  assert.equal(isAllowedRequest(guarded({ method: 'GET', headers: { host: HOST } })).ok, true)
  // method 缺省为 GET
  const { method, ...withoutMethod } = guarded({ headers: { host: HOST } })
  assert.equal(isAllowedRequest(withoutMethod).ok, true)
})

test('isAllowedRequest：带 sec-fetch-site 时必须等于 same-origin', () => {
  const withSite = secFetchSite => guarded({ headers: { host: HOST, origin: `http://${HOST}`, 'sec-fetch-site': secFetchSite } })
  assert.equal(isAllowedRequest(withSite('same-origin')).ok, true)
  for (const value of ['cross-site', 'same-site', 'none', '']) assertRejected(withSite(value), `sec-fetch-site=${value}`)
})

test('isAllowedRequest：头名大小写不敏感', () => {
  // 只给大写开头的 Host 也能被识别（否则会被当成缺 Host 而拒绝）
  assert.equal(isAllowedRequest({ headers: { Host: 'localhost:5173' }, remoteAddress: '127.0.0.1', method: 'GET' }).ok, true)
  // 大写开头的 Origin / Sec-Fetch-Site 也必须被读到并判定
  assertRejected(
    { headers: { host: HOST, ORIGIN: 'http://evil.example' }, remoteAddress: '127.0.0.1', method: 'POST' },
    'ORIGIN 大小写不敏感',
  )
  assertRejected(
    { headers: { host: HOST, 'Sec-Fetch-Site': 'cross-site' }, remoteAddress: '127.0.0.1', method: 'GET' },
    'Sec-Fetch-Site 大小写不敏感',
  )
  assert.equal(
    isAllowedRequest({
      headers: { Host: 'localhost:5173', Origin: 'http://localhost:5173', 'Sec-Fetch-Site': 'same-origin' },
      remoteAddress: '127.0.0.1',
      method: 'POST',
    }).ok,
    true,
  )
})

// ===== readGitBranch =====

test('readGitBranch：git 仓库返回当前分支名；非 git 目录与不存在的目录返回 null', () => {
  const project = makeFakeProject()
  try {
    gitInit(project.root)
    const expected = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: project.root, encoding: 'utf8' }).stdout.trim()
    assert.ok(expected.length > 0 && expected !== 'HEAD', '夹具应已有一个提交')
    assert.equal(readGitBranch(project.root), expected)
  } finally {
    project.cleanup()
  }
  const plain = makeTmpDir('craftx-dev-import-plain-')
  try {
    assert.equal(readGitBranch(plain), null)
    assert.equal(readGitBranch(join(plain, 'no-such-dir')), null)
  } finally {
    rmSync(plain, { recursive: true, force: true })
  }
})

// ===== nextStepCommands =====

test('nextStepCommands：依次为建分支 / add / commit / push / 建 PR，顺序与内容精确', () => {
  const steps = nextStepCommands({ slug: 'demo', title: '测试书', branch: 'main' })
  const commands = steps.map(step => step.command)

  assert.equal(steps.length, 5)
  assert.deepEqual(commands.slice(0, 4), [
    'git switch -c docs/import-demo',
    'git add docs/books/demo books.json README.md',
    "git commit -m 'docs: 导入《测试书》（demo）'",
    'git push -u origin docs/import-demo',
  ])
  assert.equal(commands[4].startsWith("gh pr create --title 'docs: 导入《测试书》（demo）' --body '"), true, commands[4])
  assert.equal(commands[4].endsWith("'"), true, commands[4])
  assert.ok(commands[4].length > "gh pr create --title 'docs: 导入《测试书》（demo）' --body ''".length, 'PR 正文不应为空')
  // 每条都有非空中文 label 与命令
  for (const step of steps) {
    assert.equal(typeof step.label, 'string')
    assert.ok(step.label.length > 0)
    assert.match(step.label, /\p{Script=Han}/u, `label 应为中文：${step.label}`)
    assert.equal(typeof step.command, 'string')
    assert.ok(step.command.length > 0)
  }
})

test('nextStepCommands：已在目标分支时不再建分支；branch 为 null 或缺省时保留建分支', () => {
  const onTarget = nextStepCommands({ slug: 'demo', title: '测试书', branch: 'docs/import-demo' })
  assert.equal(onTarget.length, 4)
  assert.equal(onTarget[0].command, 'git add docs/books/demo books.json README.md')
  assert.equal(onTarget.some(step => step.command.includes('git switch')), false)

  for (const branch of [null, undefined]) {
    const steps = branch === undefined
      ? nextStepCommands({ slug: 'demo', title: '测试书' })
      : nextStepCommands({ slug: 'demo', title: '测试书', branch })
    assert.equal(steps.length, 5)
    assert.equal(steps[0].command, 'git switch -c docs/import-demo')
  }
})

test('nextStepCommands：敌意标题下每条命令 bash -n 通过，提交信息字面量保真且不被执行', { skip: process.platform === 'win32' }, () => {
  /** 取出 text 开头的 POSIX 单引号引用参数，返回 [带引号的参数, 其后的剩余文本] */
  const takeSingleQuoted = text => {
    assert.equal(text[0], "'", `参数应以单引号开头：${text}`)
    for (let index = 1; index < text.length; index += 1) {
      if (text[index] !== "'") continue
      // '\'' 是单引号的转义形式，不是结束引号
      if (text.slice(index, index + 4) === "'\\''") {
        index += 3
        continue
      }
      return [text.slice(0, index + 1), text.slice(index + 1)]
    }
    throw new Error(`单引号未闭合：${text}`)
  }
  /** 把一个单引号参数交给 bash 求值，应原样得到它的字面量 */
  const evaluate = quoted => {
    const result = spawnSync('bash', ['-c', `printf '%s' ${quoted}`], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout
  }

  const canaryDir = makeTmpDir('craftx-dev-import-canary-')
  try {
    const canary = join(canaryDir, 'pwned')
    assert.equal(/['"`$\\]/.test(canary), false, '夹具路径不应含 shell 特殊字符')
    const title = `$(touch ${canary}) \`id\` it's "双引号" !bang ;&| 结 尾`
    const slug = 'demo'
    const message = `docs: 导入《${title}》（${slug}）`

    const commands = nextStepCommands({ slug, title, branch: 'main' }).map(step => step.command)
    assert.equal(commands.length, 5)

    for (const command of commands) {
      const syntax = spawnSync('bash', ['-n', '-c', command], { encoding: 'utf8' })
      assert.equal(syntax.status, 0, `bash -n 应通过：${command}\n${syntax.stderr}`)
    }

    // git commit -m '<信息>'：求值后应原样得到提交信息（引号、命令替换、反引号都被字面化）
    const commit = commands.find(command => command.startsWith('git commit -m '))
    assert.ok(commit, '应有 git commit 命令')
    const [commitArg] = takeSingleQuoted(commit.slice('git commit -m '.length))
    assert.equal(evaluate(commitArg), message)

    // gh pr create --title '<信息>' --body '<正文>'：title 与提交信息一致，正文非空
    const pr = commands.find(command => command.startsWith('gh pr create '))
    assert.ok(pr, '应有 gh pr create 命令')
    const [titleArg, afterTitle] = takeSingleQuoted(pr.slice('gh pr create --title '.length))
    assert.equal(afterTitle.startsWith(' --body '), true, `PR 命令应为 --title <参数> --body <参数>：${pr}`)
    const [bodyArg] = takeSingleQuoted(afterTitle.slice(' --body '.length))
    assert.equal(evaluate(titleArg), message)
    assert.ok(evaluate(bodyArg).length > 0, 'PR 正文不应为空')

    // 命令替换若被意外执行，会落下 canary 文件
    assert.equal(existsSync(canary), false, '敌意标题里的 $(touch …) 不应被执行')
  } finally {
    rmSync(canaryDir, { recursive: true, force: true })
  }
})

// ===== sweepStaleStaging =====

const STALE_MS = 2 * 3600_000

function makeStale(path, ageMs, now) {
  const stamp = new Date(now - ageMs)
  utimesSync(path, stamp, stamp)
}

test('sweepStaleStaging：只删过期的 readbooks-dev-import-* 目录，新目录、他人目录与同名文件都不动', () => {
  const tmpDir = makeTmpDir('craftx-dev-import-sweep-')
  try {
    const now = Date.now()
    mkdirSync(join(tmpDir, 'readbooks-dev-import-old'))
    mkdirSync(join(tmpDir, 'readbooks-dev-import-new'))
    mkdirSync(join(tmpDir, 'someone-else-stale'))
    writeFileSync(join(tmpDir, 'readbooks-dev-import-file'), 'not a directory')
    makeStale(join(tmpDir, 'readbooks-dev-import-old'), STALE_MS, now)
    makeStale(join(tmpDir, 'someone-else-stale'), STALE_MS, now)
    makeStale(join(tmpDir, 'readbooks-dev-import-file'), STALE_MS, now)

    const removed = sweepStaleStaging(tmpDir, { maxAgeMs: 3600_000, now })

    assert.deepEqual(removed, ['readbooks-dev-import-old'])
    assert.equal(existsSync(join(tmpDir, 'readbooks-dev-import-old')), false)
    assert.deepEqual(readdirSync(tmpDir).sort(), [
      'readbooks-dev-import-file',
      'readbooks-dev-import-new',
      'someone-else-stale',
    ])
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('sweepStaleStaging：tmpDir 不存在时返回空数组', () => {
  assert.deepEqual(sweepStaleStaging(join(tmpdir(), 'craftx-dev-import-missing-' + Date.now())), [])
})

test('sweepStaleStaging：maxAgeMs 缺省 24 小时（25 小时前的删、23 小时前的留）', () => {
  const tmpDir = makeTmpDir('craftx-dev-import-sweep-')
  try {
    const now = Date.now()
    mkdirSync(join(tmpDir, 'readbooks-dev-import-25h'))
    mkdirSync(join(tmpDir, 'readbooks-dev-import-23h'))
    makeStale(join(tmpDir, 'readbooks-dev-import-25h'), 25 * 3600_000, now)
    makeStale(join(tmpDir, 'readbooks-dev-import-23h'), 23 * 3600_000, now)

    assert.deepEqual(sweepStaleStaging(tmpDir), ['readbooks-dev-import-25h'])
    assert.equal(existsSync(join(tmpDir, 'readbooks-dev-import-23h')), true)
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
})

// ===== runQuickChecks =====

/** 在假项目里用真实 CLI（假项目里那份拷贝）导入 buildEpub() 产出的书 */
function importWithCli(root, slug = 'demo') {
  writeFileSync(join(root, 'source.epub'), buildEpub())
  const result = spawnSync(
    process.execPath,
    [join(root, 'scripts', 'import-book.mjs'), join(root, 'source.epub'), '--slug', slug, '--title', '测试书', '--desc', '测试简介'],
    { cwd: root, encoding: 'utf8' },
  )
  assert.equal(result.status, 0, `夹具导入失败：${result.stderr}`)
}

const CHECK_IDS = ['structure', 'audit', 'deadlinks', 'lint', 'residual']

function reportById(report) {
  assert.deepEqual(report.results.map(item => item.id), CHECK_IDS)
  assert.equal(report.passed, report.results.filter(item => item.status === 'pass').length)
  assert.equal(report.warned, report.results.filter(item => item.status === 'warn').length)
  assert.equal(report.failed, report.results.filter(item => item.status === 'fail').length)
  for (const item of report.results) assert.ok(['pass', 'warn', 'fail', 'skip'].includes(item.status), `${item.id} 的 status 非法：${item.status}`)
  return Object.fromEntries(report.results.map(item => [item.id, item]))
}

test('runQuickChecks：真实导入后的书 → 5 项顺序与标签固定，除 lint（无 CLI）skip 外全部 pass', async () => {
  const project = makeFakeProject()
  try {
    importWithCli(project.root)

    const report = await runQuickChecks({ root: project.root, slug: 'demo', epubPath: join(project.root, 'source.epub'), lintCliPath: null })

    assert.deepEqual(report.results.map(item => item.label), ['结构自检', '内容对账', '全站死链', '新书格式', '残留扫描'])
    const byId = reportById(report)
    assert.equal(byId.structure.status, 'pass')
    assert.equal(byId.audit.status, 'pass')
    assert.equal(byId.deadlinks.status, 'pass')
    assert.equal(byId.lint.status, 'skip')
    assert.equal(byId.residual.status, 'pass')
    assert.equal(report.failed, 0)
    assert.equal(report.passed, 4)
    assert.equal(report.warned, 0)

    // structure：verify 里除 residual 归属的两项外，每一项都列出且 pass
    const structureChecks = byId.structure.items.map(item => item.check)
    assert.ok(structureChecks.includes('README.md contains slug'))
    assert.ok(structureChecks.includes('sidebar contains slug'))
    assert.equal(structureChecks.includes('no residual placeholders'), false)
    assert.equal(structureChecks.includes('no source HTML links'), false)
    for (const item of byId.structure.items) assert.equal(item.status, 'pass', `${item.check}：${item.detail || ''}`)
    // residual：恰好是 verify 的那两项
    assert.deepEqual(byId.residual.items.map(item => item.check).sort(), ['no residual placeholders', 'no source HTML links'])
    for (const item of byId.residual.items) assert.equal(item.status, 'pass', item.check)
  } finally {
    project.cleanup()
  }
})

test('runQuickChecks：章节里塞入残留占位与缺失图片 → residual 与 deadlinks 为 fail，failed ≥ 2', async () => {
  const project = makeFakeProject()
  try {
    importWithCli(project.root)
    const bookDir = join(project.root, 'docs', 'books', 'demo')
    const chapter = readdirSync(bookDir).find(name => /^\d{2,}-.+\.md$/.test(name))
    assert.ok(chapter, `夹具应有编号章节：${readdirSync(bookDir).join(', ')}`)
    writeFileSync(join(bookDir, chapter), '\n[图片：_assets/a.png]\n\n![x](_assets/missing.png)\n', { flag: 'a' })

    const report = await runQuickChecks({ root: project.root, slug: 'demo', epubPath: join(project.root, 'source.epub'), lintCliPath: null })

    const byId = reportById(report)
    assert.equal(byId.residual.status, 'fail')
    assert.equal(byId.deadlinks.status, 'fail')
    assert.ok(report.failed >= 2)
    assert.equal(report.passed + report.warned + report.failed + report.results.filter(item => item.status === 'skip').length, 5)
  } finally {
    project.cleanup()
  }
})

test('runQuickChecks：epubPath 不存在时 audit 不报 fail（skip 或 warn）', async () => {
  const project = makeFakeProject()
  try {
    importWithCli(project.root)

    const report = await runQuickChecks({ root: project.root, slug: 'demo', epubPath: join(project.root, 'no-such.epub'), lintCliPath: null })

    const byId = reportById(report)
    assert.ok(['skip', 'warn'].includes(byId.audit.status), `audit 应为 skip 或 warn，实际 ${byId.audit.status}`)
    assert.equal(report.failed, 0)
    assert.equal(report.passed, 3)
  } finally {
    project.cleanup()
  }
})

test('runQuickChecks：lintCliPath 指向脚本时用 node 跑它——exit 0 → pass，非 0 → fail；文件不存在 → skip', async () => {
  const project = makeFakeProject()
  const lintDir = makeTmpDir('craftx-dev-import-lint-')
  try {
    importWithCli(project.root)
    const okCli = join(lintDir, 'ok.mjs')
    const badCli = join(lintDir, 'bad.mjs')
    writeFileSync(okCli, 'process.exit(0)\n')
    writeFileSync(badCli, 'process.exit(2)\n')
    const run = lintCliPath => runQuickChecks({ root: project.root, slug: 'demo', epubPath: join(project.root, 'source.epub'), lintCliPath })

    const ok = await run(okCli)
    assert.equal(reportById(ok).lint.status, 'pass')
    assert.equal(ok.failed, 0)

    const bad = await run(badCli)
    assert.equal(reportById(bad).lint.status, 'fail')
    assert.equal(bad.failed, 1)

    const missing = await run(join(lintDir, 'missing.mjs'))
    assert.equal(reportById(missing).lint.status, 'skip')
    assert.equal(missing.failed, 0)
  } finally {
    rmSync(lintDir, { recursive: true, force: true })
    project.cleanup()
  }
})

// ===== HTTP 集成 =====

const BASE = '/ReadBooks/'
const DEMO_ROW = '| 测试书 | 测试简介 | [开始阅读](./docs/books/demo/) |'
const DEMO_REQUEST = { slug: 'demo', title: '测试书', desc: '测试简介' }

/** 通过守卫所需的请求头：回环 Host；非 GET 带同源 Origin */
function allowedHeaders(server, method = 'GET', extra = {}) {
  const host = `127.0.0.1:${server.address().port}`
  const headers = { host }
  if (!['GET', 'HEAD'].includes(method)) headers.origin = `http://${host}`
  return { ...headers, ...extra }
}

function assertJsonResponse(res, status, label = '') {
  assert.equal(res.status, status, `${label} 期望 HTTP ${status}，实际 ${res.status}：${res.body}`)
  assert.match(String(res.headers['content-type']), /application\/json/, `${label} content-type`)
  assert.equal(res.headers['cache-control'], 'no-store', `${label} cache-control`)
  return res.json()
}

function assertError(res, status, code, label = '') {
  const json = assertJsonResponse(res, status, label)
  assert.equal(json.ok, false, label)
  assert.equal(json.error.code, code, `${label} error.code`)
  assert.equal(typeof json.error.message, 'string', label)
  assert.ok(json.error.message.length > 0, label)
  return json
}

// 所有 HTTP 用例默认把深检命令换成立刻返回的假命令：契约默认值是 `npm run build`，测试绝不触发真实构建
const FAKE_DEEP_CHECK = 'node -e "process.exit(0)"'

/** 假项目 + root 之外的 stagingDir + 挂好中间件的本地 server；用完必须 await cleanup() */
async function setupHttp(overrides = {}) {
  const project = makeFakeProject()
  const stagingDir = makeTmpDir('craftx-dev-import-staging-')
  const removeDirs = () => {
    rmSync(stagingDir, { recursive: true, force: true })
    project.cleanup()
  }
  let handle
  try {
    handle = await startApi({
      root: project.root,
      base: BASE,
      stagingDir,
      lintCliPath: null,
      deepCheckCommand: FAKE_DEEP_CHECK,
      ...overrides,
    })
  } catch (error) {
    removeDirs()
    throw error
  }
  // 不用 { ...handle } 展开：那会把 fallbackHits 的 getter 求值成一次快照
  return {
    server: handle.server,
    address: handle.address,
    prefix: handle.prefix,
    api: handle.api,
    get fallbackHits() {
      return handle.fallbackHits
    },
    root: project.root,
    stagingDir,
    cleanup: async () => {
      await handle.close()
      removeDirs()
    },
  }
}

const getStatus = async ctx => assertJsonResponse(
  await request(ctx.server, { method: 'GET', path: `${ctx.prefix}status`, headers: allowedHeaders(ctx.server) }),
  200,
  'GET status',
)

function post(ctx, subPath, payload, extraHeaders = {}) {
  return request(ctx.server, {
    method: 'POST',
    path: `${ctx.prefix}${subPath}`,
    headers: allowedHeaders(ctx.server, 'POST', { 'content-type': 'application/json', ...extraHeaders }),
    body: payload === undefined ? undefined : typeof payload === 'string' ? payload : JSON.stringify(payload),
  })
}

function uploadEpub(ctx, { filename = '测试书.epub', epub, headers = {} } = {}) {
  return request(ctx.server, {
    method: 'POST',
    path: `${ctx.prefix}upload`,
    headers: allowedHeaders(ctx.server, 'POST', {
      'content-type': 'application/epub+zip',
      'x-import-filename': encodeURIComponent(filename),
      ...headers,
    }),
    body: epub ?? buildEpub(),
  })
}

/** 上传一本默认夹具 EPUB，断言成功并返回 uploadId */
async function uploadOk(ctx, options) {
  const json = assertJsonResponse(await uploadEpub(ctx, options), 201, 'POST upload')
  assert.equal(json.ok, true)
  assert.ok(json.uploadId, '应返回 uploadId')
  return json.uploadId
}

const JOB_KEYS = ['finishedAt', 'id', 'kind', 'log', 'result', 'startedAt', 'status']

function assertRunningJob(job, kind) {
  assert.ok(job && typeof job === 'object', '202 应携带 job 对象')
  // 对外只有契约列出的字段
  assert.deepEqual(Object.keys(job).sort(), JOB_KEYS)
  assert.ok(job.id, 'job.id 应存在')
  assert.equal(job.kind, kind)
  assert.equal(job.status, 'running', '202 返回时任务应仍在运行（先响应后执行）')
  assert.equal(job.result, null, 'running 时 result 应为 null')
  assert.equal(job.finishedAt, null, 'running 时 finishedAt 应为 null')
  assert.equal(typeof job.startedAt, 'number')
  assert.equal(typeof job.log, 'string')
  return job
}

async function startJob(ctx, payload) {
  const json = assertJsonResponse(await post(ctx, 'job', payload), 202, `POST job ${payload.kind}`)
  assert.equal(json.ok, true)
  return assertRunningJob(json.job, payload.kind)
}

/** 轮询 GET job?id= 直到 status 不是 running（默认超时 30 秒） */
async function waitJob(ctx, id, { timeoutMs = 30_000, intervalMs = 50 } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const json = assertJsonResponse(
      await request(ctx.server, { method: 'GET', path: `${ctx.prefix}job?id=${encodeURIComponent(id)}`, headers: allowedHeaders(ctx.server) }),
      200,
      'GET job',
    )
    assert.equal(json.ok, true)
    assert.equal(json.job.id, id)
    if (json.job.status !== 'running') return json.job
    await sleep(intervalMs)
  }
  throw new Error(`job ${id} 在 ${timeoutMs}ms 内没有结束`)
}

function assertFinishedJob(job, status) {
  assert.deepEqual(Object.keys(job).sort(), JOB_KEYS)
  assert.equal(job.status, status)
  assert.equal(typeof job.startedAt, 'number')
  assert.equal(typeof job.finishedAt, 'number')
  assert.ok(job.finishedAt >= job.startedAt)
  assert.equal(typeof job.log, 'string')
  assert.ok(job.result && typeof job.result === 'object')
  return job
}

/** 413 TOO_LARGE 的 error 只有 code 与 message 两个键 */
function assertBareError(res, status, code, label) {
  const json = assertError(res, status, code, label)
  assert.deepEqual(Object.keys(json.error).sort(), ['code', 'message'], label)
  return json
}

const stagedFiles = ctx => (existsSync(ctx.stagingDir) ? readdirSync(ctx.stagingDir).sort() : [])

test('createImportApi：返回中间件函数，带同步且可重复调用的 close()（close 删除整个 stagingDir）', () => {
  const project = makeFakeProject()
  try {
    const stagingDir = makeTmpDir('craftx-dev-import-staging-')
    try {
      const api = createImportApi({ root: project.root, stagingDir })

      assert.equal(typeof api, 'function')
      assert.equal(typeof api.close, 'function')
      assert.equal(existsSync(stagingDir), true)

      const returned = api.close()
      assert.notEqual(returned && typeof returned.then, 'function', 'close() 应是同步的')
      assert.equal(existsSync(stagingDir), false)
      api.close() // 可重复调用
    } finally {
      rmSync(stagingDir, { recursive: true, force: true })
    }
  } finally {
    project.cleanup()
  }
})

test('HTTP：GET status → { ok, busy, branch }；非 git 项目 branch 为 null，git 项目为当前分支名', async () => {
  const ctx = await setupHttp()
  try {
    assert.deepEqual(await getStatus(ctx), { ok: true, busy: false, branch: null })

    gitInit(ctx.root)
    const branch = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ctx.root, encoding: 'utf8' }).stdout.trim()
    assert.deepEqual(await getStatus(ctx), { ok: true, busy: false, branch })
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP：POST upload 成功 → 201 + uploadId/name/size/suggested，文件落盘为 <uploadId>.epub', async () => {
  const ctx = await setupHttp()
  try {
    const epub = buildEpub({ title: '测试书' })
    const json = assertJsonResponse(await uploadEpub(ctx, { filename: '测试书.epub', epub }), 201, 'POST upload 中文名')
    assert.equal(json.ok, true)
    assert.equal(json.name, '测试书.epub')
    assert.equal(json.size, epub.length)
    assert.deepEqual(json.suggested, { title: '测试书', slug: 'ce-shi-shu', desc: '作者：测试作者' }, '中文书名转拼音，无简介时用作者')
    assert.deepEqual(readFileSync(join(ctx.stagingDir, `${json.uploadId}.epub`)), epub)

    // 大写扩展名也接受；英文名去掉扩展名作为 title，并给出纯转写的 slug 建议（没有哈希兜底）
    const ascii = assertJsonResponse(await uploadEpub(ctx, { filename: 'My Great Book.EPUB' }), 201, 'POST upload 英文名')
    assert.equal(ascii.name, 'My Great Book.EPUB')
    assert.deepEqual(ascii.suggested, { title: 'My Great Book', slug: 'my-great-book', desc: '作者：测试作者' })
    const clean = assertJsonResponse(await uploadEpub(ctx, { filename: 'Clean Name.epub' }), 201, 'POST upload 空格分隔')
    assert.deepEqual(clean.suggested, { title: 'Clean Name', slug: 'clean-name', desc: '作者：测试作者' })
    const wanli = assertJsonResponse(await uploadEpub(ctx, { filename: '万历十五年.epub' }), 201, 'POST upload 纯中文名')
    assert.deepEqual(wanli.suggested, { title: '万历十五年', slug: 'wan-li-shi-wu-nian', desc: '作者：测试作者' })

    const uploadIds = [json, ascii, clean, wanli].map(result => result.uploadId)
    assert.equal(new Set(uploadIds).size, 4, '每次上传的 uploadId 都不同')
    assert.deepEqual(stagedFiles(ctx), uploadIds.map(id => `${id}.epub`).sort())
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP：upload 失败码——扩展名/魔数/空 body/文件名头 → 400 INVALID_UPLOAD，超限 → 413 TOO_LARGE，且不留半截文件', async () => {
  const ctx = await setupHttp({ maxUploadBytes: 1000 })
  try {
    const small = Buffer.concat([ZIP_MAGIC, Buffer.alloc(500, 0x41)]) // 504 字节、魔数正确
    // 400 INVALID_UPLOAD 的 error.errors 一律是 [{ field, message }]
    const assertInvalidUpload = (res, field, label) => {
      const json = assertError(res, 400, 'INVALID_UPLOAD', label)
      assert.ok(Array.isArray(json.error.errors), `${label}：error.errors 应为数组`)
      assert.ok(json.error.errors.some(error => error.field === field && typeof error.message === 'string'), `${label}：error.errors 应含 field=${field}`)
      assert.deepEqual(stagedFiles(ctx), [], `${label}：失败后 stagingDir 不应留半截文件`)
      return json
    }

    assertInvalidUpload(await uploadEpub(ctx, { filename: 'note.txt', epub: small }), 'name', '.txt')
    assertInvalidUpload(await uploadEpub(ctx, { filename: 'fake.epub', epub: Buffer.alloc(504, 0x41) }), 'head', '魔数错')
    assertInvalidUpload(await uploadEpub(ctx, { filename: 'empty.epub', epub: Buffer.alloc(0) }), 'size', '空 body')
    assertInvalidUpload(
      await request(ctx.server, { method: 'POST', path: `${ctx.prefix}upload`, headers: allowedHeaders(ctx.server, 'POST'), body: small }),
      'name',
      '缺文件名头',
    )
    assertInvalidUpload(
      await uploadEpub(ctx, { epub: small, headers: { 'x-import-filename': '%E0%A4%A.epub' } }),
      'name',
      '文件名头坏 percent-encoding',
    )

    // 413 TOO_LARGE：error 只有 code 与 message
    assertBareError(await uploadEpub(ctx, { filename: 'big.epub', epub: Buffer.concat([small, Buffer.alloc(600)]) }), 413, 'TOO_LARGE', '1104 > 1000')
    assert.deepEqual(stagedFiles(ctx), [])

    // 对照：恰好 1000 字节（未超限）、其余条件都成立的上传成功
    const ok = assertJsonResponse(
      await uploadEpub(ctx, { filename: 'edge.epub', epub: Buffer.concat([ZIP_MAGIC, Buffer.alloc(996, 0x41)]) }),
      201,
      '恰好 1000 字节',
    )
    assert.equal(ok.size, 1000)
    assert.deepEqual(stagedFiles(ctx), [`${ok.uploadId}.epub`])
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP 守卫：Host 非本机 / POST 缺 Origin 或 Origin 不匹配 / sec-fetch-site 非 same-origin → 403 FORBIDDEN；GET 不带 Origin 通过', async () => {
  const ctx = await setupHttp()
  try {
    const body = Buffer.concat([ZIP_MAGIC, Buffer.alloc(8)])
    // Host 改成外部域名（Origin 也随之对不上）
    assertError(
      await request(ctx.server, { method: 'GET', path: `${ctx.prefix}status`, headers: { host: 'evil.example' } }),
      403,
      'FORBIDDEN',
      'Host=evil.example',
    )
    // POST 不带 Origin
    assertError(
      await request(ctx.server, {
        method: 'POST',
        path: `${ctx.prefix}upload`,
        headers: { host: `127.0.0.1:${ctx.server.address().port}`, 'x-import-filename': 'a.epub' },
        body,
      }),
      403,
      'FORBIDDEN',
      'POST 缺 Origin',
    )
    // POST 带了别处的 Origin
    assertError(
      await uploadEpub(ctx, { filename: 'a.epub', epub: body, headers: { origin: 'http://evil.example' } }),
      403,
      'FORBIDDEN',
      'Origin 不匹配',
    )
    // sec-fetch-site 不是 same-origin
    assertError(
      await request(ctx.server, { method: 'GET', path: `${ctx.prefix}status`, headers: allowedHeaders(ctx.server, 'GET', { 'sec-fetch-site': 'cross-site' }) }),
      403,
      'FORBIDDEN',
      'sec-fetch-site=cross-site',
    )
    assert.equal(ctx.fallbackHits, 0, '守卫拒绝的请求不应落回 next()')

    // 对照：GET status 不带 Origin → 200
    assert.equal((await getStatus(ctx)).ok, true)
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP 路由：未知 job id → 404 JOB_NOT_FOUND；未知子路径 → 404 NOT_FOUND；已知子路径方法不对 → 405 METHOD_NOT_ALLOWED', async () => {
  const ctx = await setupHttp()
  try {
    assertError(
      await request(ctx.server, { method: 'GET', path: `${ctx.prefix}job?id=no-such-job`, headers: allowedHeaders(ctx.server) }),
      404,
      'JOB_NOT_FOUND',
      '未知 job id',
    )
    assertError(
      await request(ctx.server, { method: 'GET', path: `${ctx.prefix}no-such-route`, headers: allowedHeaders(ctx.server) }),
      404,
      'NOT_FOUND',
      '未知子路径',
    )
    assertError(
      await request(ctx.server, { method: 'GET', path: `${ctx.prefix}upload`, headers: allowedHeaders(ctx.server) }),
      405,
      'METHOD_NOT_ALLOWED',
      'GET upload',
    )
    assertError(await post(ctx, 'status', {}), 405, 'METHOD_NOT_ALLOWED', 'POST status')
    assertError(
      await request(ctx.server, { method: 'GET', path: `${ctx.prefix}restart`, headers: allowedHeaders(ctx.server) }),
      405,
      'METHOD_NOT_ALLOWED',
      'GET restart',
    )
    assertError(
      await request(ctx.server, { method: 'DELETE', path: `${ctx.prefix}job?id=x`, headers: allowedHeaders(ctx.server, 'DELETE') }),
      405,
      'METHOD_NOT_ALLOWED',
      'DELETE job',
    )
    assert.equal(ctx.fallbackHits, 0, '前缀内的请求不应落回 next()')
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP：前缀之外的请求落回 next()（404 纯文本，fallbackHits 增加）', async () => {
  const ctx = await setupHttp()
  try {
    for (const path of ['/ReadBooks/', '/ReadBooks/__dev-impor/status', '/__dev-import/status', '/']) {
      const res = await request(ctx.server, { method: 'GET', path, headers: allowedHeaders(ctx.server) })
      assert.equal(res.status, 404, path)
      assert.equal(res.body, 'fallthrough', path)
    }
    assert.equal(ctx.fallbackHits, 4)
    assert.equal((await getStatus(ctx)).ok, true, '前缀内仍由中间件处理')
    assert.equal(ctx.fallbackHits, 4)
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP：前缀 = base（保证以 / 结尾）+ __dev-import/，base 缺省为 /', async () => {
  for (const [base, expectedPrefix] of [[undefined, '/__dev-import/'], ['/', '/__dev-import/'], ['/ReadBooks', '/ReadBooks/__dev-import/']]) {
    const ctx = await setupHttp({ base })
    try {
      assert.equal(ctx.prefix, expectedPrefix)
      const res = await request(ctx.server, { method: 'GET', path: `${expectedPrefix}status`, headers: allowedHeaders(ctx.server) })
      assertJsonResponse(res, 200, `base=${base}`)
      // 少一层 base 的路径不归中间件管
      const other = await request(ctx.server, { method: 'GET', path: expectedPrefix === '/__dev-import/' ? '/ReadBooks/__dev-import/status' : '/__dev-import/status', headers: allowedHeaders(ctx.server) })
      assert.equal(other.status, 404)
      assert.equal(ctx.fallbackHits, 1)
    } finally {
      await ctx.cleanup()
    }
  }
})

test('HTTP：POST job 失败码——非 JSON → 400 BAD_JSON；超 maxJsonBytes → 413 TOO_LARGE；不是对象 / 未知 kind → 400 INVALID_REQUEST', async () => {
  const ctx = await setupHttp({ maxJsonBytes: 300 })
  try {
    assertError(await post(ctx, 'job', '{ not json'), 400, 'BAD_JSON', '非 JSON')
    // 413 TOO_LARGE：error 只有 code 与 message
    assertBareError(await post(ctx, 'job', JSON.stringify({ pad: 'x'.repeat(400) })), 413, 'TOO_LARGE', '超过 maxJsonBytes')
    // 合法 JSON 但不是对象：数组 / 字符串 / 数字 / null / 布尔
    for (const raw of ['[]', '"text"', '123', 'null', 'true']) {
      assertError(await post(ctx, 'job', raw), 400, 'INVALID_REQUEST', `不是对象：${raw}`)
    }
    assertError(await post(ctx, 'job', { kind: 'explode' }), 400, 'INVALID_REQUEST', '未知 kind')
    assertError(await post(ctx, 'job', {}), 400, 'INVALID_REQUEST', '缺 kind')
    assert.equal((await getStatus(ctx)).busy, false, '失败的请求不应创建任务')
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP：POST job——uploadId 缺失或未知 → 404 UPLOAD_NOT_FOUND；字段非法 → 400 INVALID_REQUEST 且零写入', async () => {
  const ctx = await setupHttp()
  try {
    const uploadId = await uploadOk(ctx)

    assertError(await post(ctx, 'job', { kind: 'preview', ...DEMO_REQUEST }), 404, 'UPLOAD_NOT_FOUND', '缺 uploadId')
    assertError(await post(ctx, 'job', { kind: 'run', uploadId: 'no-such-upload', ...DEMO_REQUEST }), 404, 'UPLOAD_NOT_FOUND', '未知 uploadId')

    const before = snapshot(ctx.root)
    const badFields = [['slug', 'Bad Slug'], ['slug', ''], ['title', ''], ['desc', ''], ['genre', 'nope'], ['force', 'yes']]
    for (const kind of ['preview', 'run']) {
      for (const [field, value] of badFields) {
        const json = assertError(
          await post(ctx, 'job', { kind, uploadId, ...DEMO_REQUEST, [field]: value }),
          400,
          'INVALID_REQUEST',
          `${kind} ${field}=${JSON.stringify(value)}`,
        )
        assert.ok(Array.isArray(json.error.errors), 'error.errors 应为数组')
        assert.ok(json.error.errors.some(error => error.field === field), `${kind} ${field} 应出现在 error.errors`)
        for (const error of json.error.errors) assert.equal(typeof error.message, 'string')
      }
    }
    assert.deepEqual(snapshot(ctx.root), before)
    assert.equal((await getStatus(ctx)).busy, false)
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP 全流程：upload → preview（零写入）→ run（落位 + 快速检查 + 后续步骤，busy 由 true 回到 false）', async () => {
  const ctx = await setupHttp()
  try {
    // 用一本稍大的书，让导入子进程跑几百毫秒，运行期间能稳定观察到 busy
    const epub = buildEpub({ title: '测试书', chapters: 12, bulk: 300 })
    const uploaded = assertJsonResponse(await uploadEpub(ctx, { filename: '测试书.epub', epub }), 201, 'POST upload')
    assert.equal(uploaded.size, epub.length)
    const { uploadId } = uploaded
    // 另有一次之后不会被使用的上传
    const unusedId = await uploadOk(ctx, { filename: '另一本.epub' })

    // preview：只出小票，零写入
    const before = snapshot(ctx.root)
    const previewStarted = await startJob(ctx, { kind: 'preview', uploadId, ...DEMO_REQUEST })
    const preview = assertFinishedJob(await waitJob(ctx, previewStarted.id), 'done')
    assert.equal(preview.result.ok, true)
    assert.equal(preview.result.exitCode, 0)
    assert.equal(preview.result.existingTarget, false)
    assert.match(preview.result.stdout, /导入预览/)
    assert.match(preview.result.stdout, /- 章节数量：/)
    assert.match(preview.result.stdout, /- README 表格：电子书/)
    assert.equal(typeof preview.result.stderr, 'string')
    assert.deepEqual(snapshot(ctx.root), before, 'preview 不应写入项目')

    // run：任务刚建好时 busy 为 true，结束后回到 false
    const runStarted = await startJob(ctx, { kind: 'run', uploadId, ...DEMO_REQUEST })
    assert.equal((await getStatus(ctx)).busy, true, 'run 运行期间 status.busy 应为 true')
    const run = assertFinishedJob(await waitJob(ctx, runStarted.id), 'done')

    assert.equal(run.result.ok, true)
    assert.equal(run.result.exitCode, 0)
    assert.equal(run.result.existingTarget, false)
    assert.match(run.result.stdout, /导入完成。/)
    assert.equal(typeof run.result.stderr, 'string')
    assert.match(run.log, /导入完成。/)
    const { checks } = run.result
    assert.equal(checks.failed, 0)
    assert.deepEqual(checks.results.map(item => item.id), CHECK_IDS)
    assert.equal(run.result.bookUrl, `${BASE}books/demo/`)
    assert.ok(Array.isArray(run.result.nextSteps) && run.result.nextSteps.length > 0, 'nextSteps 应非空')
    for (const step of run.result.nextSteps) {
      assert.ok(step.label, '每个下一步都应有 label')
      assert.ok(step.command, '每个下一步都应有 command')
    }
    assert.ok(run.result.nextSteps.some(step => step.command === 'git switch -c docs/import-demo'), '非 git 项目 branch 为 null，应包含建分支')

    // 落位：书目录 / README 行 / books.json
    assert.equal(existsSync(join(ctx.root, 'docs', 'books', 'demo', 'index.md')), true)
    const entries = JSON.parse(readFileSync(join(ctx.root, 'books.json'), 'utf8')).filter(book => book.slug === 'demo')
    assert.equal(entries.length, 1)
    assert.equal(entries[0].category, 'ebook')
    assert.deepEqual(slugRows(readFileSync(join(ctx.root, 'README.md'), 'utf8'), 'demo'), [DEMO_ROW])

    // 成功后只删除这一次上传对应的 staged EPUB；之前上传但没被使用的留在 staging 里；busy 回到 false
    assert.equal(existsSync(join(ctx.stagingDir, `${uploadId}.epub`)), false, '本次导入用的 staged EPUB 应被删除')
    assert.equal(existsSync(join(ctx.stagingDir, `${unusedId}.epub`)), true, '未被使用的上传应保留')
    assert.deepEqual(await getStatus(ctx), { ok: true, busy: false, branch: null })
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP：deep-check 任务经 shell 执行命令——exit 0 → done，exit 3 → failed', async () => {
  for (const [exitCode, status, ok] of [[0, 'done', true], [3, 'failed', false]]) {
    const ctx = await setupHttp({ deepCheckCommand: `node -e "process.exit(${exitCode})"` })
    try {
      const started = await startJob(ctx, { kind: 'deep-check' })
      const job = assertFinishedJob(await waitJob(ctx, started.id), status)
      assert.deepEqual(job.result, { ok, exitCode })
    } finally {
      await ctx.cleanup()
    }
  }
})

test('HTTP：job.log 合并 stdout 与 stderr，只保留尾部若干行（默认上限 200，可用 maxLogLines 覆盖）', async () => {
  const splitLines = text => {
    const lines = String(text).split('\n')
    if (lines[lines.length - 1] === '') lines.pop()
    return lines
  }

  let ctx = await setupHttp({ deepCheckCommand: `node -e "for (let i = 0; i < 30; i++) console.log('line-' + i)"`, maxLogLines: 5 })
  try {
    const started = await startJob(ctx, { kind: 'deep-check' })
    const job = assertFinishedJob(await waitJob(ctx, started.id), 'done')
    const lines = splitLines(job.log)
    assert.ok(lines.length <= 5, `maxLogLines: 5 时日志不应超过 5 行，实际 ${lines.length}`)
    assert.equal(lines[lines.length - 1], 'line-29', '应保留的是尾部')
  } finally {
    await ctx.cleanup()
  }

  ctx = await setupHttp({ deepCheckCommand: `node -e "for (let i = 0; i < 500; i++) console.log('line-' + i)"` })
  try {
    const started = await startJob(ctx, { kind: 'deep-check' })
    const job = assertFinishedJob(await waitJob(ctx, started.id), 'done')
    const lines = splitLines(job.log)
    assert.ok(lines.length <= LIMITS.maxLogLines, `默认上限 ${LIMITS.maxLogLines} 行，实际 ${lines.length}`)
    assert.equal(lines[lines.length - 1], 'line-499')
  } finally {
    await ctx.cleanup()
  }

  ctx = await setupHttp({ deepCheckCommand: `node -e "console.log('OUT-MARK'); console.error('ERR-MARK')"` })
  try {
    const started = await startJob(ctx, { kind: 'deep-check' })
    const job = assertFinishedJob(await waitJob(ctx, started.id), 'done')
    assert.match(job.log, /OUT-MARK/)
    assert.match(job.log, /ERR-MARK/)
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP：POST restart → 202，响应后 onRestart 恰好调用一次；未提供 onRestart 也正常', async () => {
  let calls = 0
  let ctx = await setupHttp({ onRestart: () => { calls += 1 } })
  try {
    const json = assertJsonResponse(await post(ctx, 'restart'), 202, 'POST restart')
    assert.equal(json.ok, true)
    const deadline = Date.now() + 1000
    while (calls === 0 && Date.now() < deadline) await sleep(10)
    assert.equal(calls, 1, 'onRestart 应被调用一次')
    await sleep(100)
    assert.equal(calls, 1, 'onRestart 不应被重复调用')
  } finally {
    await ctx.cleanup()
  }

  ctx = await setupHttp()
  try {
    assertJsonResponse(await post(ctx, 'restart'), 202, 'POST restart（无 onRestart）')
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP 互斥：任务运行期间再 POST job / restart → 409 BUSY，status.busy 为 true；结束后恢复', async () => {
  const ctx = await setupHttp({ deepCheckCommand: 'node -e "setTimeout(() => {}, 2500)"' })
  try {
    const started = await startJob(ctx, { kind: 'deep-check' })
    assert.equal((await getStatus(ctx)).busy, true)
    assertError(await post(ctx, 'job', { kind: 'deep-check' }), 409, 'BUSY', '运行期间再 POST job')
    assertError(await post(ctx, 'restart'), 409, 'BUSY', '运行期间 POST restart')

    const job = assertFinishedJob(await waitJob(ctx, started.id), 'done')
    assert.deepEqual(job.result, { ok: true, exitCode: 0 })
    assert.equal((await getStatus(ctx)).busy, false)
    assertJsonResponse(await post(ctx, 'restart'), 202, '结束后 POST restart')
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP：run 以数组参数、不经 shell 启动导入器——书名里的空格与 shell 元字符原样落位', async () => {
  const ctx = await setupHttp()
  try {
    const title = `Bash $HOME \`id\` "dq" 'sq'; &`
    const desc = '简介 $PWD `pwd`'
    const uploadId = await uploadOk(ctx)

    const started = await startJob(ctx, { kind: 'run', uploadId, slug: 'demo', title, desc })
    const job = assertFinishedJob(await waitJob(ctx, started.id), 'done')

    assert.equal(job.result.ok, true, job.result.stderr)
    assert.deepEqual(slugRows(readFileSync(join(ctx.root, 'README.md'), 'utf8'), 'demo'), [`| ${title} | ${desc} | [开始阅读](./docs/books/demo/) |`])
    const [entry] = JSON.parse(readFileSync(join(ctx.root, 'books.json'), 'utf8')).filter(book => book.slug === 'demo')
    assert.equal(entry.title, title)
    assert.equal(entry.desc, desc)
    assert.ok(
      readFileSync(join(ctx.root, 'docs', 'books', 'demo', 'index.md'), 'utf8').includes(`title: ${JSON.stringify(title)}`),
      'index.md 的 title 必须是 JSON.stringify 后的 YAML/JSON 字符串，避免冒号等字符被截断',
    )
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP 覆盖守卫：run + force 在工作树有未提交改动时 → 409 DIRTY_WORKTREE；提交后放行并仍恰一行 README', async () => {
  const ctx = await setupHttp()
  try {
    gitInit(ctx.root)
    const first = await startJob(ctx, { kind: 'run', uploadId: await uploadOk(ctx), ...DEMO_REQUEST })
    assert.equal((await waitJob(ctx, first.id)).status, 'done', '第一次导入应成功并留下未提交改动')

    const uploadId = await uploadOk(ctx)
    const before = snapshot(ctx.root)
    const blocked = assertError(
      await post(ctx, 'job', { kind: 'run', uploadId, ...DEMO_REQUEST, force: true }),
      409,
      'DIRTY_WORKTREE',
      '工作树脏时的 force run',
    )
    const { files } = blocked.error
    assert.ok(Array.isArray(files) && files.length > 0, 'error.files 应为非空数组')
    for (const file of files) assert.equal(typeof file, 'string', 'error.files 的每一项应为字符串')
    assert.ok(
      blocked.error.message.includes('先提交，或用 git stash 收起改动（只 git add 不算）'),
      `覆盖守卫文案应要求提交或 stash，实际：${blocked.error.message}`,
    )
    assert.deepEqual(snapshot(ctx.root), before, '被守卫拦截的请求不应改动项目')
    assert.equal((await getStatus(ctx)).busy, false, '被拦截时不应创建任务')

    gitCommitAll(ctx.root)
    const allowed = await startJob(ctx, { kind: 'run', uploadId, ...DEMO_REQUEST, force: true })
    const rerun = assertFinishedJob(await waitJob(ctx, allowed.id), 'done')
    assert.equal(rerun.result.ok, true)
    assert.deepEqual(slugRows(readFileSync(join(ctx.root, 'README.md'), 'utf8'), 'demo'), [DEMO_ROW])
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP 覆盖守卫：目标书籍不存在时不算覆盖——即使工作树脏，run + force 也放行（202）', async () => {
  const ctx = await setupHttp()
  try {
    gitInit(ctx.root)
    // 弄脏守卫关注的路径（README.md），但不创建目标书目录
    const readmePath = join(ctx.root, 'README.md')
    writeFileSync(readmePath, `${readFileSync(readmePath, 'utf8')}<!-- 未提交改动 -->\n`)
    const dirty = spawnSync('git', ['status', '--porcelain', '--', 'docs/books/demo', 'books.json', 'README.md'], { cwd: ctx.root, encoding: 'utf8' }).stdout.trim()
    assert.ok(dirty.length > 0, '夹具：与导入相关的路径应已有未提交改动')

    const started = await startJob(ctx, { kind: 'run', uploadId: await uploadOk(ctx), ...DEMO_REQUEST, force: true })

    const job = assertFinishedJob(await waitJob(ctx, started.id), 'done')
    assert.equal(job.result.ok, true)
    assert.deepEqual(slugRows(readFileSync(readmePath, 'utf8'), 'demo'), [DEMO_ROW])
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP：非 git 的假项目里 run + force 不被覆盖守卫拦截（202 并正常完成）', async () => {
  const ctx = await setupHttp()
  try {
    const started = await startJob(ctx, { kind: 'run', uploadId: await uploadOk(ctx), ...DEMO_REQUEST, force: true })
    const job = assertFinishedJob(await waitJob(ctx, started.id), 'done')
    assert.equal(job.result.ok, true)
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP：目标已存在且不带 force——preview 以 exit 1 结束并报告 existingTarget=true；run 失败并带残留与清理命令，书目录与 books.json 不变', async () => {
  const ctx = await setupHttp()
  try {
    const first = await startJob(ctx, { kind: 'run', uploadId: await uploadOk(ctx), ...DEMO_REQUEST })
    assert.equal((await waitJob(ctx, first.id)).status, 'done')
    const afterFirst = snapshot(ctx.root)

    const uploadId = await uploadOk(ctx)

    const previewStarted = await startJob(ctx, { kind: 'preview', uploadId, ...DEMO_REQUEST })
    // 小票照出，但目标已存在且不带 --force → 导入器 exit 1 → 任务 failed
    const preview = assertFinishedJob(await waitJob(ctx, previewStarted.id), 'failed')
    assert.equal(preview.result.ok, false)
    assert.equal(preview.result.exitCode, 1)
    assert.equal(preview.result.existingTarget, true)
    assert.match(`${preview.result.stdout}${preview.result.stderr}`, /目标书籍已存在/)

    const runStarted = await startJob(ctx, { kind: 'run', uploadId, ...DEMO_REQUEST })
    const run = assertFinishedJob(await waitJob(ctx, runStarted.id), 'failed')
    assert.equal(run.result.ok, false)
    assert.equal(run.result.exitCode, 1)
    assert.equal(run.result.existingTarget, true)
    assert.deepEqual(run.result.partial, { bookDirExists: true, inBooksJson: true, inReadme: true })
    assert.equal(typeof run.result.cleanup, 'string')
    assert.ok(run.result.cleanup.includes('demo'), '清理命令应含该 slug')

    assert.deepEqual(snapshot(ctx.root), afterFirst, '失败的 run 不应改动书目录与 books.json')
    assert.deepEqual(stagedFiles(ctx), [`${uploadId}.epub`], '失败的 run 保留 staged EPUB')
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP：api.close() 同步删除整个 stagingDir、清空内存状态（GET job → 404），可重复调用', async () => {
  const ctx = await setupHttp()
  try {
    const started = await startJob(ctx, { kind: 'deep-check' })
    await waitJob(ctx, started.id)
    const uploadId = await uploadOk(ctx)
    assert.deepEqual(stagedFiles(ctx), [`${uploadId}.epub`])

    const returned = ctx.api.close()

    assert.notEqual(returned && typeof returned.then, 'function', 'close() 应是同步的')
    assert.equal(existsSync(ctx.stagingDir), false)
    assertJsonResponse(
      await request(ctx.server, { method: 'GET', path: `${ctx.prefix}job?id=${encodeURIComponent(started.id)}`, headers: allowedHeaders(ctx.server) }),
      404,
      'close 后 GET job',
    )
    ctx.api.close()
    assert.equal(existsSync(ctx.stagingDir), false)
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP：api.close() 终止正在运行的 job 子进程', { skip: process.platform === 'win32' }, async () => {
  const pidDir = makeTmpDir('craftx-dev-import-pid-')
  try {
    const pidFile = join(pidDir, 'pid')
    assert.equal(/['"`$\\]/.test(pidFile), false, '夹具路径不应含 shell 特殊字符')
    // exec 让 shell 被 node 顶替：被 spawn 出来的 pid 就是 node 进程本身
    const deepCheckCommand = `exec node -e "require('node:fs').writeFileSync('${pidFile}', String(process.pid)); setTimeout(() => {}, 5000)"`
    const ctx = await setupHttp({ deepCheckCommand })
    try {
      const started = await startJob(ctx, { kind: 'deep-check' })

      const deadline = Date.now() + 5000
      while (!existsSync(pidFile) && Date.now() < deadline) await sleep(20)
      assert.equal(existsSync(pidFile), true, 'deep-check 子进程应在 5 秒内写出 pid 文件')
      const pid = Number(readFileSync(pidFile, 'utf8'))
      assert.ok(Number.isInteger(pid) && pid > 0)
      assert.notEqual(pid, process.pid)
      process.kill(pid, 0) // close 之前：进程确实还活着

      ctx.api.close()

      let alive = true
      const killDeadline = Date.now() + 3000
      while (Date.now() < killDeadline) {
        try {
          process.kill(pid, 0)
        } catch {
          alive = false
          break
        }
        await sleep(25)
      }
      assert.equal(alive, false, `api.close() 后子进程 ${pid} 应在 3 秒内终止`)
    } finally {
      await ctx.cleanup()
    }
  } finally {
    rmSync(pidDir, { recursive: true, force: true })
  }
})

test('isAllowedRequest：Host 含 userinfo、路径、反斜杠或空白等畸形写法一律拒绝（即使主机名部分是本机）', () => {
  for (const host of ['evil.com@127.0.0.1', 'evil.com@localhost:5173', '127.0.0.1/x', '127.0.0.1\\x', 'local host:5173']) {
    const result = isAllowedRequest({ headers: { host, origin: `http://${host}` }, remoteAddress: '127.0.0.1', method: 'GET' })
    assert.equal(result.ok, false, `Host=${host} 应被拒绝`)
    assert.equal(typeof result.reason, 'string')
  }
})

test('validateImportRequest：force 为 null 视同未传，归一为 false', () => {
  const result = validateImportRequest({ slug: 'demo', title: '测试书', desc: '测试简介', force: null })

  assert.equal(result.ok, true)
  assert.equal(result.value.force, false)
})

// 现有 CLI 的入口守卫比较 realpath：脚本经符号链接路径被调用时会静默跳过 main() 并 exit 0。
// 这种「成功但什么都没做」绝不能被报成导入成功。
test('HTTP：导入脚本静默空跑（exit 0 但没有任何输出）必须判为失败，不能报成功', async () => {
  const silentDir = makeTmpDir('craftx-dev-import-silent-')
  const silentScript = join(silentDir, 'silent.mjs')
  writeFileSync(silentScript, 'process.exit(0)\n', 'utf8')
  const ctx = await setupHttp({ importScript: silentScript })
  try {
    const previewStarted = await startJob(ctx, { kind: 'preview', uploadId: await uploadOk(ctx), ...DEMO_REQUEST })
    const preview = assertFinishedJob(await waitJob(ctx, previewStarted.id), 'failed')
    assert.equal(preview.result.ok, false)
    assert.equal(preview.result.exitCode, 0)
    assert.match(String(preview.result.error), /没有产生任何输出/)

    const runStarted = await startJob(ctx, { kind: 'run', uploadId: await uploadOk(ctx), ...DEMO_REQUEST })
    const run = assertFinishedJob(await waitJob(ctx, runStarted.id), 'failed')
    assert.equal(run.result.ok, false)
    assert.match(String(run.result.error), /没有产生任何输出/)
    assert.equal(existsSync(join(ctx.root, 'docs', 'books', 'demo')), false, '空跑不应产生书目录')
  } finally {
    await ctx.cleanup()
    rmSync(silentDir, { recursive: true, force: true })
  }
})

test('HTTP：onRestart 返回 rejected promise 时不得触发 unhandledRejection，且仍返回 202', async () => {
  const rejections = []
  const onUnhandled = reason => {
    rejections.push(reason)
  }
  process.on('unhandledRejection', onUnhandled)
  const ctx = await setupHttp({
    onRestart: () => Promise.reject(new Error('restart rejected')),
  })
  try {
    const json = assertJsonResponse(await post(ctx, 'restart'), 202, 'POST restart（onRestart reject）')
    assert.equal(json.ok, true)
    await sleep(80)
    assert.equal(rejections.length, 0, `不得出现 unhandledRejection，实际 ${rejections.map(String).join('; ')}`)
  } finally {
    await ctx.cleanup()
    process.off('unhandledRejection', onUnhandled)
  }
})

test('HTTP：upload 正文收齐后 rename 失败必须返回 500 INTERNAL JSON，进程不得崩溃', async () => {
  const ctx = await setupHttp()
  const epub = buildEpub()
  try {
    const uploadPromise = new Promise((resolve, reject) => {
      const { port } = ctx.server.address()
      const host = `127.0.0.1:${port}`
      const head = epub.subarray(0, 32)
      const rest = epub.subarray(32)
      const req = httpRequest({
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: `${ctx.prefix}upload`,
        headers: {
          host,
          origin: `http://${host}`,
          'content-type': 'application/epub+zip',
          'x-import-filename': encodeURIComponent('测试书.epub'),
          'content-length': String(epub.length),
        },
      }, res => {
        const chunks = []
        res.on('data', chunk => chunks.push(chunk))
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8')
          resolve({ status: res.statusCode, headers: res.headers, body, json: () => JSON.parse(body) })
        })
      })
      req.on('error', reject)
      req.setTimeout(15_000, () => req.destroy(new Error('rename 失败用例上传超时')))
      req.write(head)
      ;(async () => {
        const deadline = Date.now() + 5000
        while (Date.now() < deadline) {
          const names = existsSync(ctx.stagingDir) ? readdirSync(ctx.stagingDir) : []
          if (names.some(name => name.endsWith('.part'))) {
            chmodSync(ctx.stagingDir, 0o555)
            req.end(rest)
            return
          }
          await sleep(10)
        }
        req.destroy(new Error('5 秒内未出现 .part 暂存文件'))
      })().catch(reject)
    })

    const res = await uploadPromise
    assert.equal(res.status, 500, `rename 失败应 500，实际 ${res.status}：${res.body}`)
    const json = assertError(res, 500, 'INTERNAL', 'rename 失败')
    assert.equal(json.ok, false)
  } finally {
    try {
      chmodSync(ctx.stagingDir, 0o755)
    } catch {
      // stagingDir 可能已被 close 删掉
    }
    await ctx.cleanup()
  }
})

test('HTTP：upload 文件名「Node.js 设计模式.epub」→ 中英混合也给出拼音 slug', async () => {
  const ctx = await setupHttp()
  try {
    const mixed = assertJsonResponse(await uploadEpub(ctx, { filename: 'Node.js 设计模式.epub' }), 201, '混排文件名')
    assert.deepEqual(mixed.suggested, { title: 'Node.js 设计模式', slug: 'node-js-she-ji-mo-shi', desc: '作者：测试作者' })
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP：upload 文件名「Node.js.epub」→ suggested.slug 为非空合法 slug', async () => {
  const ctx = await setupHttp()
  try {
    const ascii = assertJsonResponse(await uploadEpub(ctx, { filename: 'Node.js.epub' }), 201, '纯 ASCII 文件名')
    assert.equal(ascii.suggested.title, 'Node.js')
    assert.ok(ascii.suggested.slug.length > 0, `纯 ASCII 应给出 slug，实际 ${JSON.stringify(ascii.suggested)}`)
    assert.equal(SLUG_PATTERN.test(ascii.suggested.slug), true, `slug 应合法：${ascii.suggested.slug}`)
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP：upload 文件名「设计模式 Node.epub」→ 中文在前也给出拼音 slug', async () => {
  const ctx = await setupHttp()
  try {
    const mixedCn = assertJsonResponse(await uploadEpub(ctx, { filename: '设计模式 Node.epub' }), 201, '中文+ASCII 文件名')
    assert.deepEqual(mixedCn.suggested, { title: '设计模式 Node', slug: 'she-ji-mo-shi-node', desc: '作者：测试作者' })
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP：upload 优先用 EPUB 自带简介，并去掉其中的标签', async () => {
  const ctx = await setupHttp()
  try {
    const epub = buildEpub({ title: '测试书', description: '<p>第一句 &amp; 第二句</p>' })
    const json = assertJsonResponse(await uploadEpub(ctx, { filename: '测试书.epub', epub }), 201, '带简介的 EPUB')
    assert.equal(json.suggested.desc, '第一句 & 第二句')
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP：upload 既无简介也无作者时，suggested.desc 为空串', async () => {
  const ctx = await setupHttp()
  try {
    const epub = buildEpub({ title: '测试书', creator: '' })
    const json = assertJsonResponse(await uploadEpub(ctx, { filename: '测试书.epub', epub }), 201, '无简介无作者')
    assert.equal(json.suggested.desc, '')
    assert.equal(json.suggested.slug, 'ce-shi-shu')
  } finally {
    await ctx.cleanup()
  }
})

test('HTTP 覆盖守卫：git status 的中文路径必须原样出现在 error.files（不得八进制转义）', async () => {
  const ctx = await setupHttp()
  try {
    gitInit(ctx.root)
    const first = await startJob(ctx, { kind: 'run', uploadId: await uploadOk(ctx), ...DEMO_REQUEST })
    assert.equal((await waitJob(ctx, first.id)).status, 'done', '第一次导入应成功')
    gitCommitAll(ctx.root)

    const bookDir = join(ctx.root, 'docs', 'books', 'demo')
    const chapter = readdirSync(bookDir).find(name => /[\u4e00-\u9fff]/.test(name) && name.endsWith('.md'))
    assert.ok(chapter, `导入后应有中文章节文件，实际：${readdirSync(bookDir).join(', ')}`)
    writeFileSync(join(bookDir, chapter), `${readFileSync(join(bookDir, chapter), 'utf8')}\n<!-- dirty -->\n`)

    const uploadId = await uploadOk(ctx)
    // 本机/CI 可能通过 GIT_CONFIG_* 把 core.quotePath 设成 false；覆盖守卫必须自己传 -c，
    // 所以这里临时拿掉这些环境变量，让 git 走默认的八进制转义。
    const savedGitConfig = {}
    for (const key of Object.keys(process.env)) {
      if (key === 'GIT_CONFIG_COUNT' || key.startsWith('GIT_CONFIG_KEY_') || key.startsWith('GIT_CONFIG_VALUE_')) {
        savedGitConfig[key] = process.env[key]
        delete process.env[key]
      }
    }
    let blocked
    try {
      blocked = assertError(
        await post(ctx, 'job', { kind: 'run', uploadId, ...DEMO_REQUEST, force: true }),
        409,
        'DIRTY_WORKTREE',
        '中文路径弄脏后的 force run',
      )
    } finally {
      Object.assign(process.env, savedGitConfig)
    }
    const { files } = blocked.error
    assert.ok(Array.isArray(files) && files.length > 0, 'error.files 应为非空数组')
    const joined = files.join('\n')
    assert.ok(joined.includes(chapter), `error.files 应含未转义的中文文件名 ${chapter}，实际：${joined}`)
    assert.equal(/\\[0-7]{3}/.test(joined), false, `error.files 不得含 git 八进制转义：${joined}`)
  } finally {
    await ctx.cleanup()
  }
})

for (const [label, exitCode, stdout] of [
  ['success', 0, '导入完成。\n'],
  ['failure', 1, '导入失败\n'],
]) {
  test(`HTTP：run 任务结束（${label}）后不得残留 docs/books/.import-<slug>-*`, async () => {
    const scriptDir = makeTmpDir('craftx-dev-import-leftover-')
    const importScript = join(scriptDir, 'plant-leftover.mjs')
    writeFileSync(
      importScript,
      [
        "import { mkdirSync, writeFileSync } from 'node:fs'",
        "import { join } from 'node:path'",
        'const root = process.cwd()',
        "const slug = process.argv.includes('--slug') ? process.argv[process.argv.indexOf('--slug') + 1] : 'demo'",
        "const leftover = join(root, 'docs', 'books', `.import-${slug}-planted`)",
        'mkdirSync(leftover, { recursive: true })',
        "writeFileSync(join(leftover, 'marker'), 'leftover')",
        `process.stdout.write(${JSON.stringify(stdout)})`,
        `process.exit(${exitCode})`,
        '',
      ].join('\n'),
      'utf8',
    )
    const ctx = await setupHttp({ importScript })
    try {
      const started = await startJob(ctx, { kind: 'run', uploadId: await uploadOk(ctx), ...DEMO_REQUEST })
      await waitJob(ctx, started.id)
      const leftovers = readdirSync(join(ctx.root, 'docs', 'books')).filter(name => name.startsWith('.import-demo-'))
      assert.deepEqual(leftovers, [], `${label}：run 结束后 .import-demo-* 必须被清掉，实际：${leftovers.join(', ')}`)
    } finally {
      await ctx.cleanup()
      rmSync(scriptDir, { recursive: true, force: true })
    }
  })
}
