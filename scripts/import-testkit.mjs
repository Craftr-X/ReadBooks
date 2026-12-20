/**
 * import-testkit.mjs — 「dev 导入」功能（import-book 的 README 行 / import-workflow / 插件）的测试夹具。
 *
 * 不是测试文件（文件名不以 .test.mjs 结尾），只被各 *.test.mjs import。
 * 所有产物都建在 os.tmpdir() 下，绝不写真实仓库的 docs/、books.json、README.md。
 *
 * - makeFakeProject()           假项目：拷贝真实 scripts/*.mjs（不含测试与本夹具）+ genre 注册表 + 空书库
 * - buildEpub()                 纯 Buffer 拼的 stored ZIP（合法 EPUB 容器），可供真实 CLI 导入
 * - snapshot()                  目录内容快照，用于「零写入」断言
 * - gitInit() / gitCommitAll()  把假项目初始化为 git 仓库 / 追加一次提交
 * - request()                   基于 http.request 的 Promise 助手（Host 等请求头可任意设置）
 * - startApi()                  起一个挂了 createImportApi 中间件的本地 HTTP server
 * - slugRows()                  按 `books/<slug>` 边界从文本里抽出匹配行（README 断言用）
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createImportApi } from './import-workflow.mjs'

const realScriptsDir = import.meta.dirname
const KIT_FILENAME = 'import-testkit.mjs'

/** 假项目 README：三张表齐全，电子书表预置一本与任何测试 slug 都无关的旧书行 */
const FAKE_README = [
  '# CraftX Books（测试夹具）',
  '',
  '## 内容目录',
  '',
  '### 技术小册',
  '',
  '| 小册 | 简介 | 阅读链接 |',
  '| --- | --- | --- |',
  '',
  '### 电子书',
  '',
  '| 电子书 | 简介 | 阅读链接 |',
  '| --- | --- | --- |',
  '| 旧书 | 与本次导入无关的旧书 | [开始阅读](./docs/books/old-book/) |',
  '',
  '### 文章收藏',
  '',
  '| 合辑 | 简介 | 阅读链接 |',
  '| --- | --- | --- |',
  '',
  '## 快速开始',
  '',
  '正文。',
  '',
].join('\n')

/**
 * 在 tmpdir 下建一个临时目录并返回其 realpath。
 *
 * 必须取 realpath：macOS 的 os.tmpdir() 是 /var/folders/…（符号链接到 /private/var/…），
 * 而仓库里的 CLI 脚本都用 `resolve(process.argv[1]) === fileURLToPath(import.meta.url)` 做 main 守卫——
 * Node 对入口模块会解析符号链接，两边不等时脚本静默退出（exit 0、零输出、什么都不做）。
 * 只要用路径去 spawn 这些脚本（或 git），就该用本函数拿目录。
 * @param {string} [prefix]
 */
export function makeTmpDir(prefix = 'craftx-dev-import-') {
  return realpathSync(mkdtempSync(join(realpathSync(tmpdir()), prefix)))
}

/**
 * 在 tmpdir 建一个结构与真实仓库一致的最小假项目，返回 { root, cleanup }（root 已取 realpath，见 makeTmpDir）。
 *
 * root/
 *   scripts/*.mjs                         真实仓库 scripts/ 下的全部 .mjs（排除 *.test.mjs 与本夹具）
 *   docs/.vitepress/genres-registry.mjs   真实注册表
 *   docs/books/                           空目录
 *   books.json                            []
 *   README.md                             三张表（电子书表带一行旧书）
 *
 * 故意不放 node_modules：lintFixBook 找不到 markdownlint-cli2 时告警并跳过，属正常。
 * import-book.mjs 的仓库根按脚本自身位置推导，所以 CLI 测试必须跑这份拷贝。
 */
export function makeFakeProject() {
  const root = makeTmpDir()
  try {
    const scriptsDir = join(root, 'scripts')
    mkdirSync(scriptsDir)
    for (const name of readdirSync(realScriptsDir).sort()) {
      if (!name.endsWith('.mjs') || name.endsWith('.test.mjs') || name === KIT_FILENAME) continue
      copyFileSync(join(realScriptsDir, name), join(scriptsDir, name))
    }
    const vitepressDir = join(root, 'docs', '.vitepress')
    mkdirSync(vitepressDir, { recursive: true })
    copyFileSync(
      join(realScriptsDir, '..', 'docs', '.vitepress', 'genres-registry.mjs'),
      join(vitepressDir, 'genres-registry.mjs'),
    )
    mkdirSync(join(root, 'docs', 'books'), { recursive: true })
    writeFileSync(join(root, 'books.json'), '[]\n', 'utf8')
    writeFileSync(join(root, 'README.md'), FAKE_README, 'utf8')
  } catch (error) {
    rmSync(root, { recursive: true, force: true })
    throw error
  }
  return {
    root,
    cleanup() {
      rmSync(root, { recursive: true, force: true })
    },
  }
}

// ===== EPUB 构造 =====

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buffer) {
  let c = 0xffffffff
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/**
 * 用纯 Buffer 拼 stored（method 0）ZIP：local file header + central directory + EOCD，
 * 是标准工具也能识别的合法归档。readZipEntries 顺序扫描 local header 签名即可读出。
 * @param {Array<[string, string]>} files [归档内路径, UTF-8 文本内容]
 */
function zipStore(files) {
  const enc = new TextEncoder()
  const local = []
  const central = []
  let offset = 0
  for (const [name, content] of files) {
    const nameBytes = enc.encode(name)
    const body = enc.encode(content)
    const crc = crc32(body)

    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0) // local file header signature
    header.writeUInt16LE(20, 4) // version needed to extract
    header.writeUInt16LE(0x0800, 6) // flags: UTF-8 文件名；不含加密(0x1)/data descriptor(0x8)
    header.writeUInt16LE(0, 8) // method: stored
    header.writeUInt16LE(0, 10) // mod time
    header.writeUInt16LE(0x21, 12) // mod date: 1980-01-01
    header.writeUInt32LE(crc, 14)
    header.writeUInt32LE(body.length, 18) // compressed size
    header.writeUInt32LE(body.length, 22) // uncompressed size
    header.writeUInt16LE(nameBytes.length, 26)
    header.writeUInt16LE(0, 28) // extra field length
    local.push(header, nameBytes, body)

    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0) // central directory file header signature
    entry.writeUInt16LE(20, 4) // version made by
    entry.writeUInt16LE(20, 6) // version needed to extract
    entry.writeUInt16LE(0x0800, 8)
    entry.writeUInt16LE(0, 10)
    entry.writeUInt16LE(0, 12)
    entry.writeUInt16LE(0, 14)
    entry.writeUInt32LE(crc, 16)
    entry.writeUInt32LE(body.length, 20)
    entry.writeUInt32LE(body.length, 24)
    entry.writeUInt16LE(nameBytes.length, 28)
    entry.writeUInt16LE(0, 30) // extra field length
    entry.writeUInt16LE(0, 32) // comment length
    entry.writeUInt16LE(0, 34) // disk number start
    entry.writeUInt16LE(0, 36) // internal attrs
    entry.writeUInt32LE(0, 38) // external attrs
    entry.writeUInt32LE(offset, 42) // local header offset
    central.push(entry, nameBytes)

    offset += header.length + nameBytes.length + body.length
  }
  const centralDir = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0) // end of central directory signature
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20) // comment length
  return Buffer.concat([...local, centralDir, eocd])
}

/** 1–99 的中文数字（章节标题用） */
function chineseNumeral(n) {
  const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']
  if (n < 10) return digits[n]
  if (n < 20) return `十${n % 10 ? digits[n % 10] : ''}`
  return `${digits[Math.floor(n / 10)]}十${n % 10 ? digits[n % 10] : ''}`
}

/**
 * 章节正文：标记高密度重复（同 audit-content.test.mjs 的 chapterBody）。
 * 每章标记互不相同（第一章 / 第二章 …），任何 24 字抽样窗口都只在本章产出里命中，
 * 使 auditBook 零缺失样本且不会误命中；可见文本远超空壳页阈值（30 字）。
 * 无图片、无链接，verify 的图片/残留/源 HTML 链接检查全过。
 */
function chapterBody(marker, bulk) {
  const paragraph = `<p>${marker.repeat(20 * bulk)}</p>`
  return `<html><body><h1>${marker}</h1>${paragraph.repeat(8)}</body></html>`
}

/**
 * 构造一本可供真实 CLI 导入成 N 个编号章节的 EPUB（带 NCX 目录给章节标题）。
 * @param {{ title?: string, chapters?: number, bulk?: number }} [options]
 *   title     书名（写进 OPF metadata）
 *   chapters  章节数（默认 3），标题为「第一章」「第二章」…
 *   bulk      正文放大倍数（默认 1；每章可见文本约 483 × bulk 字），用于造出跑得更久的导入任务
 * @returns {Buffer}
 */
export function buildEpub({ title = '测试书', chapters = 3, bulk = 1, creator = '测试作者', description = '' } = {}) {
  if (!Number.isInteger(chapters) || chapters < 1 || chapters > 99) {
    throw new Error(`chapters 必须是 1–99 的整数：${chapters}`)
  }
  const titles = Array.from({ length: chapters }, (_, index) => `第${chineseNumeral(index + 1)}章`)
  const manifest = titles
    .map((_, index) => `    <item id="c${index + 1}" href="Text/c${index + 1}.html" media-type="application/xhtml+xml"/>`)
    .join('\n')
  const spine = titles.map((_, index) => `<itemref idref="c${index + 1}"/>`).join('')
  const navPoints = titles
    .map((chapterTitle, index) => [
      `    <navPoint id="nav-${index + 1}" playOrder="${index + 1}">`,
      `      <navLabel><text>${chapterTitle}</text></navLabel>`,
      `      <content src="Text/c${index + 1}.html"/>`,
      '    </navPoint>',
    ].join('\n'))
    .join('\n')

  return zipStore([
    ['mimetype', 'application/epub+zip'],
    ['META-INF/container.xml', [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">',
      '  <rootfiles>',
      '    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>',
      '  </rootfiles>',
      '</container>',
      '',
    ].join('\n')],
    ['OEBPS/content.opf', [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">',
      '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">',
      `    <dc:title>${title}</dc:title>`,
      ...(creator ? [`    <dc:creator>${creator}</dc:creator>`] : []),
      ...(description ? [`    <dc:description>${description}</dc:description>`] : []),
      '  </metadata>',
      '  <manifest>',
      manifest,
      '    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
      '  </manifest>',
      `  <spine toc="ncx">${spine}</spine>`,
      '</package>',
      '',
    ].join('\n')],
    ['OEBPS/toc.ncx', [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">',
      '  <navMap>',
      navPoints,
      '  </navMap>',
      '</ncx>',
      '',
    ].join('\n')],
    ...titles.map((chapterTitle, index) => [`OEBPS/Text/c${index + 1}.html`, chapterBody(chapterTitle, bulk)]),
  ])
}

// ===== 快照 / git =====

/** 文件内容转字符串：合法 UTF-8 按 utf8 存，二进制（EPUB 等）带 base64: 前缀，保证逐字节可比 */
function fileContent(buffer) {
  const text = buffer.toString('utf8')
  return Buffer.from(text, 'utf8').equals(buffer) ? text : `base64:${buffer.toString('base64')}`
}

/**
 * 递归返回 { 相对路径(统一用 /) → 文件内容字符串 | null(目录) }，用于零写入断言。
 * 排除 .git（git 操作会改动它）与 .DS_Store。
 * @param {string} root
 */
export function snapshot(root) {
  const out = {}
  const walk = (dir, rel) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === '.git' || entry.name === '.DS_Store') continue
      const relPath = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        out[relPath] = null
        walk(join(dir, entry.name), relPath)
      } else {
        out[relPath] = fileContent(readFileSync(join(dir, entry.name)))
      }
    }
  }
  walk(root, '')
  return out
}

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(`夹具 git ${args.join(' ')} 失败（exit ${result.status}）：${result.stderr || result.stdout}`)
  }
  return result.stdout
}

/**
 * 把当前目录内容全部提交一次（带 user.email/user.name 配置）。
 * @param {string} root
 * @param {string} [message]
 */
export function gitCommitAll(root, message = 'fixture snapshot') {
  git(root, ['add', '-A'])
  git(root, [
    '-c', 'user.email=test@test.local',
    '-c', 'user.name=test',
    '-c', 'commit.gpgsign=false',
    'commit', '-q', '-m', message,
  ])
}

/** git init -q 并把当前内容全部提交；之后可用 gitCommitAll 追加提交 */
export function gitInit(root) {
  git(root, ['init', '-q'])
  gitCommitAll(root, 'init')
}

// ===== HTTP =====

/**
 * 基于 http.request 的 Promise 助手（不用 fetch：fetch 不允许改 Host 头）。
 * @param {import('node:http').Server} server 已监听的 server（取端口）
 * @param {{ method?: string, path?: string, headers?: object, body?: Buffer|string }} [options]
 *   headers 原样下发（host / origin / sec-fetch-site 等由测试任意设置）；未显式给 content-length 时自动补
 * @returns {Promise<{ status: number, headers: object, body: string, json: () => any }>}
 */
export function request(server, { method = 'GET', path = '/', headers = {}, body } = {}) {
  const { port } = server.address()
  const payload = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(body)
  const finalHeaders = { ...headers }
  const hasLength = Object.keys(finalHeaders).some(key => key.toLowerCase() === 'content-length')
  if (payload && !hasLength) finalHeaders['content-length'] = String(payload.length)

  return new Promise((resolve, reject) => {
    let responded = false
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers: finalHeaders }, res => {
      responded = true
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('aborted', () => reject(new Error(`响应中断：${method} ${path}`)))
      res.on('error', error => reject(error))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: text,
          json: () => JSON.parse(text),
        })
      })
    })
    // 服务端提前拒绝（如 413）并断开时，请求侧的 error 不应盖掉已收到的响应
    req.on('error', error => {
      if (!responded) reject(error)
    })
    req.setTimeout(15_000, () => req.destroy(new Error(`请求超时：${method} ${path}`)))
    if (payload) req.write(payload)
    req.end()
  })
}

/**
 * 与 remove-book.mjs referencePattern 同语义：`books/<slug>` 且前后不是 [a-z0-9-]。
 * @param {string} text
 * @param {string} slug
 * @returns {string[]}
 */
export function slugRows(text, slug) {
  const escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`(?<![a-z0-9-])books/${escaped}(?![a-z0-9-])`)
  return text.split(/\r?\n/).filter(line => pattern.test(line))
}

/**
 * 起一个挂了 createImportApi 中间件的本地 HTTP server（127.0.0.1 随机端口）。
 * 不属于 API 前缀的请求落到 fallthrough：记一次 fallbackHits 并回 404 纯文本。
 *
 * @param {Parameters<typeof createImportApi>[0]} options 透传给 createImportApi
 * @returns {Promise<{ server, address, prefix, api, fallbackHits, close }>}
 *   prefix       `<base 保证以 / 结尾>__dev-import/`
 *   fallbackHits getter，实时返回 fallthrough 次数。
 *                注意不要用 { ...handle } 展开本对象——展开会把 getter 求值成一次快照（永远是 0）。
 *   close()      幂等：api.close() + 关 server（可重复调用）
 */
export async function startApi(options) {
  const state = { fallbackHits: 0 }
  const api = createImportApi(options)
  const server = createServer((req, res) => {
    api(req, res, () => {
      state.fallbackHits += 1
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('fallthrough')
    })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  // 前缀按契约字面量拼，不取模块导出的常量：常量本身由单元测试单独断言
  const base = options.base ?? '/'
  return {
    server,
    address: server.address(),
    prefix: `${base.endsWith('/') ? base : `${base}/`}__dev-import/`,
    api,
    get fallbackHits() {
      return state.fallbackHits
    },
    close: () => new Promise(resolve => {
      api.close()
      server.close(() => resolve())
      server.closeAllConnections()
    }),
  }
}
