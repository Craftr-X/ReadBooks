/**
 * import-workflow.mjs — 本地「导入电子书」按钮背后的编排层（仅 dev server 使用）。
 *
 * 职责：校验输入、暂存上传、驱动 scripts/import-book.mjs、跑导入后快校验，
 * 以 connect 风格中间件的形式暴露给 Vite 插件（docs/.vitepress/dev-import/index.mjs）。
 * 不做任何 git 写操作：只读当前分支，生成供用户手动执行的命令文案。
 *
 * 安全边界：只接受本机回环地址 + 本机 Host + 同源 Origin 的请求（--host 开到局域网时
 * 接口自动关闭）；子进程一律 shell: false（深度校验的固定命令串除外）；
 * 生成的命令文案一律 POSIX 单引号转义。
 *
 * 本模块被 config.mts 级联 import，esbuild 打包配置时会把它和它引用到的模块打成一个文件。
 * 所以：本文件不能带 shebang（打包后 #! 出现在文件中间会直接语法报错）；只静态 import 已经是
 * 配置依赖的纯模块（genres-registry / content-utils）；import-book / verify-import /
 * audit-content / check-deadlinks 一律用非字面量的动态 import 在运行时加载（见 loadScript），
 * 否则它们会成为配置依赖，改一下脚本就重启 dev server、打断正在跑的导入。
 */

import { spawn, spawnSync } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { pinyin } from 'pinyin-pro'
import { genreKeys } from '../docs/.vitepress/genres-registry.mjs'
import { referencePattern } from './content-utils.mjs'

const moduleRoot = resolve(import.meta.dirname, '..')
const LOG_TAG = '[dev-import]'

/**
 * 运行时按源文件的真实地址加载脚本。实参必须是「非字面量」：esbuild 只打包写死路径的
 * import()，留成表达式的会原样保留为真正的运行时加载；Vite 打包时会把 import.meta.url
 * 替换成本文件的原始地址，所以这里解析到的仍是源文件而不是打包产物。
 * scripts/config-deps.test.mjs 守着这条约定。
 */
const loadScript = name => import(new URL(`./${name}`, import.meta.url).href)

export const LIMITS = Object.freeze({ maxUploadBytes: 100 * 1024 * 1024, maxJsonBytes: 64 * 1024, maxLogLines: 200 })
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const API_PREFIX = '__dev-import/'

const STAGING_PREFIX = 'readbooks-dev-import-'
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04])
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]'])
const ROUTES = new Set(['status', 'upload', 'job', 'restart'])
const MAX_STREAM_CHARS = 64 * 1024
const MAX_FINISHED_JOBS = 50
// 与 remove-book 的 assertCleanWorktree 同一理由：覆盖/删除的恢复兜底是 git 历史
const OVERWRITE_GUARD_PATHS = slug => [`docs/books/${slug}`, 'books.json', 'README.md']

class ApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message)
    this.status = status
    this.code = code
    this.extra = extra
  }
}

function header(headers, name) {
  if (!headers) return undefined
  const key = Object.keys(headers).find(candidate => candidate.toLowerCase() === name)
  if (key === undefined) return undefined
  const value = headers[key]
  return Array.isArray(value) ? value[0] : value
}

function sendJson(res, status, body) {
  if (res.writableEnded) return
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

const toPosix = value => String(value).split(sep).join('/')

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** 删文件/目录：Windows 下子进程刚被 kill 时句柄可能还没释放，短暂重试 */
function safeRemove(target) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      rmSync(target, { recursive: true, force: true })
      return true
    } catch {
      sleepSync(200)
    }
  }
  console.warn(`${LOG_TAG} 无法删除 ${target}，请手动清理`)
  return false
}

// --- 纯函数：校验 ---

/** 导入表单校验：返回归一后的值，或逐字段的错误列表 */
export function validateImportRequest(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const errors = []
  const singleLine = (value, field, label, max) => {
    if (typeof value !== 'string' || value.trim() === '') errors.push({ field, message: `${label}不能为空` })
    else if (/[\r\n]/.test(value)) errors.push({ field, message: `${label}不能包含换行` })
    else if (value.length > max) errors.push({ field, message: `${label}不能超过 ${max} 个字符` })
  }

  const { slug, title, desc } = source
  if (typeof slug !== 'string' || slug === '') errors.push({ field: 'slug', message: 'slug 不能为空' })
  else if (!SLUG_PATTERN.test(slug)) errors.push({ field: 'slug', message: 'slug 只能由小写字母、数字和连字符组成，且不能以连字符开头或结尾' })
  else if (slug.length > 100) errors.push({ field: 'slug', message: 'slug 不能超过 100 个字符' })
  singleLine(title, 'title', '书名', 200)
  singleLine(desc, 'desc', '简介', 300)

  const genre = source.genre ?? ''
  if (genre !== '' && (typeof genre !== 'string' || !genreKeys().includes(genre))) {
    errors.push({ field: 'genre', message: `展示分类必须是注册表里的 key：${genreKeys().join(' / ')}` })
  }
  const force = source.force ?? false
  if (typeof force !== 'boolean') errors.push({ field: 'force', message: 'force 必须是布尔值' })

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value: { slug, title, desc, genre: genre || '', force } }
}

/** 上传校验：扩展名、大小、ZIP 魔数（EPUB 必以 PK\x03\x04 开头） */
export function validateUpload({ name, size, head, maxBytes = LIMITS.maxUploadBytes } = {}) {
  const errors = []
  if (typeof name !== 'string' || !/\.epub$/i.test(name)) errors.push({ field: 'name', message: '只支持 .epub 文件' })
  if (!Number.isInteger(size) || size <= 0) errors.push({ field: 'size', message: '文件不能为空' })
  else if (size > maxBytes) errors.push({ field: 'size', message: `文件超过上限 ${maxBytes} 字节` })
  if (head !== undefined && head !== null) {
    const bytes = head instanceof Uint8Array ? Buffer.from(head.buffer, head.byteOffset, head.byteLength) : null
    if (!bytes || bytes.length < 4 || !bytes.subarray(0, 4).equals(ZIP_MAGIC)) {
      errors.push({ field: 'head', message: '不是有效的 EPUB（ZIP）文件' })
    }
  }
  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value: { name, size } }
}

/**
 * 请求守卫：回环地址 + 本机 Host（挡 DNS rebinding）+ 同源 Origin（写请求必须带）。
 * Host 一旦不是本机（如 --host 后用局域网 IP 访问），接口整体关闭。
 */
export function isAllowedRequest({ headers, remoteAddress, method = 'GET' } = {}) {
  if (!LOOPBACK_ADDRESSES.has(remoteAddress)) return { ok: false, reason: '请求不是来自本机' }
  const host = header(headers, 'host')
  if (typeof host !== 'string' || host === '') return { ok: false, reason: '缺少 Host 头' }
  // Host 只应是「主机名[:端口]」。带 userinfo、路径、反斜杠或空白的一律视为畸形：
  // `evil.com@127.0.0.1` 解析出的主机名虽是本机，但绝不是浏览器会正常发出的 Host。
  if (/[\s@/\\]/.test(host)) return { ok: false, reason: 'Host 格式畸形' }
  let hostname
  try {
    hostname = new URL(`http://${host}`).hostname
  } catch {
    return { ok: false, reason: 'Host 无法解析' }
  }
  if (!LOCAL_HOSTNAMES.has(hostname)) return { ok: false, reason: `Host 不是本机地址：${hostname}` }

  const origin = header(headers, 'origin')
  if (origin !== undefined && origin !== `http://${host}`) return { ok: false, reason: 'Origin 与 Host 不同源' }
  if (String(method).toUpperCase() === 'POST' && origin === undefined) return { ok: false, reason: '写请求缺少 Origin 头' }

  const fetchSite = header(headers, 'sec-fetch-site')
  if (fetchSite !== undefined && fetchSite !== 'same-origin') return { ok: false, reason: `Sec-Fetch-Site 不是 same-origin：${fetchSite}` }
  return { ok: true }
}

export function readGitBranch(root) {
  const result = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, encoding: 'utf8' })
  if (result.error || result.status !== 0) return null
  return (result.stdout || '').trim() || null
}

// POSIX 单引号引用：单引号内一切都是字面量，唯一需要转义的是单引号本身（'\''）。
// 书名来自 EPUB 元数据/用户输入，必须这样引用，否则复制粘贴的命令会执行书名里的 $() 和反引号。
function quoteForShell(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`
}

/** 导入成功后供用户手动执行的 git / gh 命令文案（本工具不执行任何 git 写操作） */
export function nextStepCommands({ slug, title, branch } = {}) {
  const safeSlug = SLUG_PATTERN.test(slug || '') ? slug : 'book'
  const target = `docs/import-${safeSlug}`
  const message = `docs: 导入《${title}》（${safeSlug}）`
  const commands = []
  if (branch !== target) commands.push({ label: '建分支', command: `git switch -c ${target}` })
  commands.push({ label: '暂存本书文件', command: `git add docs/books/${safeSlug} books.json README.md` })
  commands.push({ label: '提交', command: `git commit -m ${quoteForShell(message)}` })
  commands.push({ label: '推送分支', command: `git push -u origin ${target}` })
  commands.push({
    label: '创建 PR',
    command: `gh pr create --title ${quoteForShell(message)} --body ${quoteForShell(`导入《${title}》（${safeSlug}）。`)}`,
  })
  return commands
}

// --- 导入后快校验 ---

const RESIDUAL_CHECKS = new Set(['no residual placeholders', 'no source HTML links'])
const CHECK_LABELS = { structure: '结构自检', audit: '内容对账', deadlinks: '全站死链', lint: '新书格式', residual: '残留扫描' }

function checkItem(id, status, detail, items) {
  return { id, label: CHECK_LABELS[id], status, ...(detail ? { detail } : {}), ...(items ? { items } : {}) }
}

/**
 * 五项快校验，全部复用现有脚本（显式传 root / docsDir / booksPath，这些脚本默认按自身位置找仓库）：
 * structure + residual 来自同一次 verify（按检查项分桶，同一条残留不会被重复计数）；
 * audit 只告警不拦截——它对脚注、书内目录页有已知误报；lint 找不到 markdownlint 时跳过。
 * 本函数永不抛错：任何异常都落成一条 fail 结果。
 */
export async function runQuickChecks({ root, slug, epubPath, lintCliPath } = {}) {
  if (!root || !slug) return { passed: 0, failed: 1, warned: 0, results: [checkItem('structure', 'fail', '缺少 root 或 slug')] }
  const bookDir = join(root, 'docs', 'books', slug)
  try {
    const [{ verify }, { auditBook }, { scan }] = await Promise.all([
      loadScript('verify-import.mjs'),
      loadScript('audit-content.mjs'),
      loadScript('check-deadlinks.mjs'),
    ])

    let verifyResults
    try {
      verifyResults = verify(slug, { root })
    } catch (error) {
      verifyResults = null
      console.warn(`${LOG_TAG} verify 执行失败：${error.message}`)
    }
    const structureItems = (verifyResults || []).filter(result => !RESIDUAL_CHECKS.has(result.check))
    const residualItems = (verifyResults || []).filter(result => RESIDUAL_CHECKS.has(result.check))
    const allPass = items => items.length > 0 && items.every(item => item.status === 'pass')

    const audit = (() => {
      if (!epubPath || !existsSync(epubPath)) return checkItem('audit', 'skip', '源 EPUB 不可用，跳过对账')
      try {
        const report = auditBook({ slug, epubPath, booksDir: join(root, 'docs', 'books') })
        if (!report.toleranceExceeded && report.misses.length === 0) return checkItem('audit', 'pass')
        const percent = (Math.abs(report.delta) * 100).toFixed(2)
        return checkItem('audit', 'warn', [
          `源与产出的可见字符总量相差 ${percent}%，抽样缺失 ${report.misses.length} 处。`,
          '脚注、书内目录页会触发已知误报；修法见 .agents/skills/local-book-import/SKILL.md「已知坑」第 7 条。',
          ...report.misses.slice(0, 5).map(miss => `${miss.href} → "${miss.sample}"`),
        ].join('\n'))
      } catch (error) {
        return checkItem('audit', 'warn', `对账执行失败：${error.message}`)
      }
    })()

    const deadlinks = (() => {
      try {
        const scanned = scan({ root, docsDir: join(root, 'docs'), booksPath: join(root, 'books.json') })
        const ownPrefix = `docs/books/${slug}/`
        const own = (scanned.dead || []).filter(item => toPosix(item.file).startsWith(ownPrefix))
        if (own.length > 0) {
          const lines = own.map(item => `${item.file}:${item.line} ${item.kind === 'image' ? '[图片]' : '[链接]'} ${item.target}`)
          return checkItem('deadlinks', 'fail', lines.join('\n'))
        }
        const others = (scanned.dead || []).length + (scanned.missingBooks || []).length
        if (scanned.error || others > 0) return checkItem('deadlinks', 'warn', scanned.error || `全站其它位置有 ${others} 处问题，与本次导入无关`)
        return checkItem('deadlinks', 'pass')
      } catch (error) {
        return checkItem('deadlinks', 'warn', `死链扫描执行失败：${error.message}`)
      }
    })()

    const lint = (() => {
      if (!lintCliPath || !existsSync(lintCliPath)) return checkItem('lint', 'skip', '未找到 markdownlint-cli2，跳过格式检查')
      const rel = relative(root, bookDir)
      const result = spawnSync(process.execPath, [lintCliPath, `${toPosix(rel)}/**/*.md`], { cwd: root, encoding: 'utf8' })
      if (result.status === 0) return checkItem('lint', 'pass')
      const output = `${result.stdout || ''}${result.stderr || ''}`.trim().split('\n').slice(-30).join('\n')
      return checkItem('lint', 'fail', output || `markdownlint 退出码 ${result.status}`)
    })()

    const results = [
      verifyResults
        ? checkItem('structure', allPass(structureItems) ? 'pass' : 'fail', undefined, structureItems)
        : checkItem('structure', 'fail', 'verify 无法执行'),
      audit,
      deadlinks,
      lint,
      residualItems.length > 0
        ? checkItem('residual', allPass(residualItems) ? 'pass' : 'fail', undefined, residualItems)
        : checkItem('residual', 'fail', 'verify 没有返回残留检查结果'),
    ]
    const count = status => results.filter(item => item.status === status).length
    return { passed: count('pass'), failed: count('fail'), warned: count('warn'), results }
  } catch (error) {
    return { passed: 0, failed: 1, warned: 0, results: [checkItem('structure', 'fail', `快校验无法执行：${error.message}`)] }
  }
}

/** 清掉上次 dev server 异常退出残留在系统临时目录里的暂存目录（超过 maxAgeMs 没动过的） */
export function sweepStaleStaging(tmpDir, { maxAgeMs = 24 * 60 * 60 * 1000, now = Date.now() } = {}) {
  const removed = []
  let entries
  try {
    entries = readdirSync(tmpDir)
  } catch {
    return removed
  }
  for (const name of entries) {
    if (!name.startsWith(STAGING_PREFIX)) continue
    const dir = join(tmpDir, name)
    try {
      if (!statSync(dir).isDirectory() || now - statSync(dir).mtimeMs < maxAgeMs) continue
      rmSync(dir, { recursive: true, force: true })
      removed.push(name)
    } catch {
      // 正被另一个 dev server 使用或无权限：不动它
    }
  }
  return removed
}

// --- 中间件 ---

/**
 * 创建本地导入接口：connect 风格中间件，挂在 `${base}__dev-import/` 下。
 * 路由与返回形状见 docs/.vitepress/dev-import/ImportPanel.vue 的使用方式；
 * 一切失败都以 `{ ok: false, error: { code, message } }` 返回，便于界面原样展示。
 */
export function createImportApi(options = {}) {
  if (!options.root) throw new Error('createImportApi 需要 root（项目根目录）')
  // 现有脚本的入口守卫比较的是 realpath（import.meta.url），而 process.argv[1] 不解符号链接：
  // root 若经符号链接（macOS 的 /var → /private/var 很常见），spawn 出去的 CLI 会静默跳过 main() 且 exit 0。
  // 所以这里一律用真实路径。
  const root = realpathSync(resolve(options.root))
  const base = options.base && options.base.endsWith('/') ? options.base : `${options.base || ''}/`
  const prefix = `${base}${API_PREFIX}`
  const stagingDir = options.stagingDir || mkdtempSync(join(tmpdir(), STAGING_PREFIX))
  const maxUploadBytes = options.maxUploadBytes ?? LIMITS.maxUploadBytes
  const maxJsonBytes = options.maxJsonBytes ?? LIMITS.maxJsonBytes
  const maxLogLines = options.maxLogLines ?? LIMITS.maxLogLines
  const deepCheckCommand = options.deepCheckCommand || 'npm run build'
  const lintCliPath = options.lintCliPath === undefined
    ? join(moduleRoot, 'node_modules', 'markdownlint-cli2', 'markdownlint-cli2-bin.mjs')
    : options.lintCliPath
  const importScript = options.importScript || join(root, 'scripts', 'import-book.mjs')

  const uploads = new Map()
  const jobs = new Map()
  const jobMeta = new Map()
  const children = new Map()
  let closed = false
  let importBookPromise = null
  const loadImportBook = () => (importBookPromise ||= loadScript('import-book.mjs'))

  const log = (...args) => console.info(LOG_TAG, ...args)
  const isBusy = () => [...jobs.values()].some(job => job.status === 'running')

  function finishJob(job, status, result) {
    job.status = status
    job.finishedAt = Date.now()
    job.result = result
    const meta = jobMeta.get(job.id)
    jobMeta.delete(job.id)
    if (job.kind === 'run' && meta?.slug) sweepImportTemp(meta.slug)
    log(`任务结束：${job.kind} → ${status}`)
    // 只保留最近若干个已结束任务，长时间开着的 dev server 不会无限攒日志
    const finished = [...jobs.values()].filter(item => item.status !== 'running')
    for (const item of finished.slice(0, Math.max(0, finished.length - MAX_FINISHED_JOBS))) jobs.delete(item.id)
  }

  function appendLog(job, text) {
    job.log = `${job.log}${text}`.split('\n').slice(-maxLogLines).join('\n')
  }

  function pushTail(buffer, text) {
    buffer.push(text)
    let total = buffer.reduce((sum, part) => sum + part.length, 0)
    while (buffer.length > 1 && total > MAX_STREAM_CHARS) total -= buffer.shift().length
    if (buffer.length === 1 && buffer[0].length > MAX_STREAM_CHARS) buffer[0] = buffer[0].slice(-MAX_STREAM_CHARS)
  }

  /** 进程组 kill：深度校验经 shell 启动，只杀 shell 会留下孤儿构建进程 */
  function killTree(child) {
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    try {
      if (process.platform === 'win32') {
        if (child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'])
      } else if (child.pid) {
        process.kill(-child.pid, 'SIGTERM')
      }
    } catch {
      // 进程组不存在（子进程没有 detached）时退回只杀直接子进程
      try {
        child.kill('SIGTERM')
      } catch {
        // 已退出
      }
    }
  }

  /** 被中止的导入来不及清自己的临时目录（docs/books/.import-<slug>-XXXXXX）：兜底清掉 */
  function sweepImportTemp(slug) {
    const booksDir = join(root, 'docs', 'books')
    let names
    try {
      names = readdirSync(booksDir)
    } catch {
      return
    }
    for (const name of names) {
      if (!name.startsWith(`.import-${slug}-`)) continue
      const dir = join(booksDir, name)
      try {
        rmSync(dir, { recursive: true, force: true })
        log(`已清理被中止导入的临时目录：${dir}`)
      } catch {
        console.warn(`${LOG_TAG} 无法清理导入临时目录：${dir}，请手动删除`)
      }
    }
  }

  function close() {
    if (closed) return
    closed = true
    for (const [jobId, child] of children) {
      const job = jobs.get(jobId)
      const meta = jobMeta.get(jobId)
      killTree(child)
      if (job && job.status === 'running') {
        job.status = 'failed'
        job.finishedAt = Date.now()
        job.result = { ok: false, error: 'dev server 已关闭，任务被中止' }
      }
      if (job && job.kind === 'run' && meta) sweepImportTemp(meta.slug)
    }
    children.clear()
    jobs.clear()
    jobMeta.clear()
    uploads.clear()
    safeRemove(stagingDir)
  }

  function readJsonBody(req) {
    const declared = Number(header(req.headers, 'content-length'))
    if (Number.isFinite(declared) && declared > maxJsonBytes) {
      return Promise.reject(new ApiError(413, 'TOO_LARGE', '请求体过大'))
    }
    return new Promise((resolveBody, rejectBody) => {
      let size = 0
      let done = false
      const chunks = []
      req.on('data', chunk => {
        if (done) return
        size += chunk.length
        if (size > maxJsonBytes) {
          done = true
          rejectBody(new ApiError(413, 'TOO_LARGE', '请求体过大'))
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        if (done) return
        done = true
        try {
          resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch {
          rejectBody(new ApiError(400, 'BAD_JSON', '请求体不是合法的 JSON'))
        }
      })
      req.on('error', error => {
        if (done) return
        done = true
        rejectBody(error)
      })
    })
  }

  function handleStatus(res) {
    sendJson(res, 200, { ok: true, busy: isBusy(), branch: readGitBranch(root) })
  }

  function handleUpload(req, res) {
    const invalidHeader = message => new ApiError(400, 'INVALID_UPLOAD', message, { errors: [{ field: 'name', message }] })
    const encoded = header(req.headers, 'x-import-filename')
    if (typeof encoded !== 'string' || encoded === '') throw invalidHeader('缺少文件名请求头 x-import-filename')
    let name
    try {
      name = decodeURIComponent(encoded)
    } catch {
      throw invalidHeader('文件名编码无效')
    }
    name = name.split(/[\\/]/).pop()
    const nameCheck = validateUpload({ name, size: 1, maxBytes: maxUploadBytes })
    if (!nameCheck.ok) {
      throw new ApiError(400, 'INVALID_UPLOAD', nameCheck.errors.map(error => error.message).join('；'), { errors: nameCheck.errors })
    }
    const declared = Number(header(req.headers, 'content-length'))
    if (Number.isFinite(declared) && declared > maxUploadBytes) throw new ApiError(413, 'TOO_LARGE', `文件超过上限 ${maxUploadBytes} 字节`)

    const uploadId = randomUUID()
    // 先写 .part，校验全部通过再改名；任何失败都不留半截文件。
    // 写入流懒创建：空 body 这类在收到数据前就失败的情形不会创建任何文件
    // （提前 createWriteStream 再 destroy，pending 的 open 仍会把空文件建出来）。
    mkdirSync(stagingDir, { recursive: true })
    const partPath = join(stagingDir, `${uploadId}.part`)
    const finalPath = join(stagingDir, `${uploadId}.epub`)
    let output = null
    let size = 0
    let head = null
    let settled = false

    const rejectUpload = (status, code, message, errors) => {
      if (settled) return
      settled = true
      if (output) output.destroy()
      safeRemove(partPath)
      sendJson(res, status, { ok: false, error: { code, message, ...(errors ? { errors } : {}) } })
    }

    req.on('data', chunk => {
      if (settled) return
      if (head === null || head.length < 4) head = Buffer.concat([head || Buffer.alloc(0), chunk]).subarray(0, 4)
      size += chunk.length
      if (size > maxUploadBytes) {
        rejectUpload(413, 'TOO_LARGE', `文件超过上限 ${maxUploadBytes} 字节`)
        return
      }
      if (head.length >= 4 && !head.equals(ZIP_MAGIC)) {
        rejectUpload(400, 'INVALID_UPLOAD', '不是有效的 EPUB（ZIP）文件', [{ field: 'head', message: '不是有效的 EPUB（ZIP）文件' }])
        return
      }
      if (!output) {
        output = createWriteStream(partPath)
        output.on('error', error => rejectUpload(500, 'INTERNAL', `写入暂存文件失败：${error.message}`))
      }
      output.write(chunk)
    })
    req.on('end', () => {
      if (settled) return
      const check = validateUpload({ name, size, head, maxBytes: maxUploadBytes })
      if (!check.ok) {
        rejectUpload(400, 'INVALID_UPLOAD', check.errors.map(error => error.message).join('；'), check.errors)
        return
      }
      output.end(() => {
        if (settled) return
        try {
          renameSync(partPath, finalPath)
        } catch (error) {
          rejectUpload(500, 'INTERNAL', `保存上传文件失败：${error.message}`)
          return
        }
        uploads.set(uploadId, { id: uploadId, name, size, path: finalPath })
        loadImportBook()
          .then(({ slugCandidate, parseOpf, readZipEntries }) => {
            // 预填：书名取文件名；slug 由文件名转拼音；简介优先 EPUB 自带，否则「作者：…」
            const stem = name.replace(/\.epub$/i, '').trim()
            const roman = pinyin(stem, { toneType: 'none', nonZh: 'consecutive' })
            const candidate = slugCandidate(roman)
            let desc = ''
            try {
              const opf = parseOpf(readZipEntries(finalPath))
              const metaDesc = String(opf.description || '').replace(/\s+/g, ' ').trim()
              desc = metaDesc || (opf.creator ? `作者：${opf.creator}` : '')
            } catch {
              desc = ''
            }
            settled = true
            sendJson(res, 201, {
              ok: true,
              uploadId,
              name,
              size,
              suggested: { title: stem, slug: SLUG_PATTERN.test(candidate) ? candidate : '', desc },
            })
            log(`已接收上传：${name}（${size} 字节）`)
          })
          .catch(error => rejectUpload(500, 'INTERNAL', error.message))
      })
    })
    req.on('error', () => rejectUpload(400, 'INVALID_UPLOAD', '上传中断'))
    req.on('aborted', () => rejectUpload(400, 'INVALID_UPLOAD', '上传中断'))
  }

  function assertIdle() {
    if (isBusy()) throw new ApiError(409, 'BUSY', '已有任务在执行，请等它结束再试')
  }

  /**
   * 覆盖守卫：--force 会让导入器删掉旧书目录再写新的，恢复只能靠 git 历史。
   * 旧书目录、books.json、README.md 任一有未提交改动就拒绝；非 git 仓库跳过。
   */
  function assertOverwriteClean(slug) {
    if (!existsSync(join(root, 'docs', 'books', slug))) return
    const result = spawnSync('git', ['-c', 'core.quotePath=false', 'status', '--porcelain', '--', ...OVERWRITE_GUARD_PATHS(slug)], {
      cwd: root,
      encoding: 'utf8',
    })
    if (result.error || result.status !== 0) return
    const files = (result.stdout || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    if (files.length > 0) {
      throw new ApiError(409, 'DIRTY_WORKTREE', '覆盖会删除现有的这本书，旧版本只能从 git 历史找回。以下文件有未提交改动，先提交，或用 git stash 收起改动（只 git add 不算）：', {
        files,
      })
    }
  }

  function startJob(res, fields, start, meta) {
    const job = { id: randomUUID(), ...fields, status: 'running', startedAt: Date.now(), finishedAt: null, log: '', result: null }
    jobs.set(job.id, job)
    if (meta) jobMeta.set(job.id, meta)
    log(`任务开始：${job.kind}${meta?.slug ? ` ${meta.slug}` : ''}`)
    sendJson(res, 202, { ok: true, job: { ...job } })
    setImmediate(() => {
      if (jobs.has(job.id)) start(job)
    })
  }

  async function handleJobCreate(req, res) {
    const body = await readJsonBody(req)
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'INVALID_REQUEST', '请求体必须是 JSON 对象')
    if (body.kind === 'deep-check') {
      assertIdle()
      startJob(res, { kind: 'deep-check' }, runDeepCheck)
      return
    }
    if (body.kind !== 'preview' && body.kind !== 'run') {
      throw new ApiError(400, 'INVALID_REQUEST', `未知的任务类型：${String(body.kind)}`)
    }
    const upload = uploads.get(body.uploadId)
    if (!upload) throw new ApiError(404, 'UPLOAD_NOT_FOUND', '上传不存在或已被使用，请重新选择文件')
    const check = validateImportRequest({ slug: body.slug, title: body.title, desc: body.desc, genre: body.genre, force: body.force })
    if (!check.ok) {
      throw new ApiError(400, 'INVALID_REQUEST', check.errors.map(error => `${error.field}：${error.message}`).join('；'), { errors: check.errors })
    }
    assertIdle()
    const form = check.value
    if (body.kind === 'run' && form.force) assertOverwriteClean(form.slug)
    startJob(res, { kind: body.kind }, job => runImport(job, upload, form), { slug: form.slug })
  }

  function handleJobGet(req, res) {
    const id = new URL(req.url, 'http://localhost').searchParams.get('id')
    if (!id) throw new ApiError(400, 'INVALID_REQUEST', '缺少 job id')
    const job = jobs.get(id)
    if (!job) throw new ApiError(404, 'JOB_NOT_FOUND', '任务不存在（dev server 可能已重启）')
    sendJson(res, 200, { ok: true, job: { ...job } })
  }

  function handleRestart(res) {
    assertIdle()
    sendJson(res, 202, { ok: true })
    // 先把响应发出去再重启：重启会断开连接，202 才不会丢
    res.on('finish', () => {
      if (typeof options.onRestart !== 'function') return
      setImmediate(() => {
        Promise.resolve()
          .then(() => options.onRestart())
          .catch(error => {
            console.warn(`${LOG_TAG} 重启失败：${error?.message || error}`)
          })
      })
    })
  }

  /** 跑子进程并收集输出；onComplete 收到 (exitCode, stdout, stderr)，被信号杀死时 exitCode 为 -1 */
  function runProcess(job, command, args, spawnOptions, onComplete) {
    const out = []
    const err = []
    let child
    try {
      child = spawn(command, args, spawnOptions)
    } catch (error) {
      finishJob(job, 'failed', { ok: false, error: `无法启动子进程：${error.message}` })
      return
    }
    children.set(job.id, child)
    let settled = false
    const settle = code => {
      if (settled) return
      settled = true
      children.delete(job.id)
      Promise.resolve()
        .then(() => onComplete(code === null ? -1 : code, out.join(''), err.join('')))
        .catch(error => finishJob(job, 'failed', { ok: false, error: error.message }))
    }
    child.on('error', error => {
      if (settled) return
      settled = true
      children.delete(job.id)
      finishJob(job, 'failed', { ok: false, error: `子进程启动失败：${error.message}` })
    })
    child.on('close', settle)
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', text => {
      pushTail(out, text)
      appendLog(job, text)
    })
    child.stderr?.on('data', text => {
      pushTail(err, text)
      appendLog(job, text)
    })
  }

  function partialState(slug) {
    let inBooksJson = false
    let inReadme = false
    try {
      inBooksJson = JSON.parse(readFileSync(join(root, 'books.json'), 'utf8')).some(book => book.slug === slug)
    } catch {
      inBooksJson = false
    }
    try {
      inReadme = referencePattern(slug).test(readFileSync(join(root, 'README.md'), 'utf8'))
    } catch {
      inReadme = false
    }
    return { bookDirExists: existsSync(join(root, 'docs', 'books', slug)), inBooksJson, inReadme }
  }

  function removeUpload(upload) {
    uploads.delete(upload.id)
    safeRemove(upload.path)
  }

  function runImport(job, upload, form) {
    const existingTarget = existsSync(join(root, 'docs', 'books', form.slug))
    const args = [importScript, upload.path, '--slug', form.slug, '--title', form.title, '--desc', form.desc]
    if (form.genre) args.push('--genre', form.genre)
    if (form.force) args.push('--force')
    if (job.kind === 'preview') args.push('--dry-run')
    runProcess(job, process.execPath, args, { cwd: root, shell: false, env: process.env }, async (exitCode, stdout, stderr) => {
      const output = { exitCode, stdout, stderr, existingTarget }
      // exit 0 却没有任何输出 = 导入脚本的入口守卫没有触发（典型原因：脚本经符号链接路径被调用，
      // 见 skill local-book-import 已知坑 12）。这种静默空跑必须判为失败，否则会被报成导入成功。
      if (exitCode === 0 && !stdout.includes(job.kind === 'preview' ? '导入预览' : '导入完成。')) {
        finishJob(job, 'failed', {
          ok: false,
          error: '导入脚本没有产生任何输出，它可能根本没有执行。请检查脚本路径是否经过符号链接。',
          ...output,
        })
        return
      }
      if (job.kind === 'preview') {
        finishJob(job, exitCode === 0 ? 'done' : 'failed', { ok: exitCode === 0, ...output })
        return
      }
      if (exitCode !== 0) {
        finishJob(job, 'failed', {
          ok: false,
          ...output,
          partial: partialState(form.slug),
          cleanup: `npm run remove:book -- --find ${form.slug}`,
        })
        return
      }
      // 暂存的 EPUB 要留给内容对账用；对账跑完再删。失败时保留，便于修完重试
      const checks = await runQuickChecks({ root, slug: form.slug, epubPath: upload.path, lintCliPath })
      removeUpload(upload)
      finishJob(job, 'done', {
        ok: true,
        ...output,
        checks,
        bookUrl: `${base}books/${form.slug}/`,
        nextSteps: nextStepCommands({ slug: form.slug, title: form.title, branch: readGitBranch(root) }),
      })
    })
  }

  function runDeepCheck(job) {
    // 固定命令串、不含任何用户输入，才允许走 shell（Windows 上 npm 是 .cmd，必须经 shell）
    runProcess(job, deepCheckCommand, [], { cwd: root, shell: true, detached: process.platform !== 'win32' }, exitCode => {
      finishJob(job, exitCode === 0 ? 'done' : 'failed', { ok: exitCode === 0, exitCode })
    })
  }

  async function middleware(req, res, next) {
    let pathname
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    } catch {
      return next()
    }
    if (!pathname.startsWith(prefix)) return next()
    const route = pathname.slice(prefix.length).replace(/\/+$/, '')

    const guard = isAllowedRequest({ headers: req.headers, remoteAddress: req.socket?.remoteAddress, method: req.method })
    if (!guard.ok) {
      log(`已拒绝 ${req.method} ${pathname}：${guard.reason}`)
      return sendJson(res, 403, { ok: false, error: { code: 'FORBIDDEN', message: `已拒绝：${guard.reason}。本地导入接口只接受本机同源请求。` } })
    }
    // close() 之后内存状态已清空：查询一律 404，其余操作一律 503（暂存目录已删，不能再接活）
    try {
      if (closed) {
        if (route === 'job' && req.method === 'GET') throw new ApiError(404, 'JOB_NOT_FOUND', '任务不存在（dev server 可能已重启）')
        throw new ApiError(503, 'CLOSED', '本地导入接口已关闭')
      }
      if (route === 'status' && req.method === 'GET') return handleStatus(res)
      if (route === 'upload' && req.method === 'POST') return handleUpload(req, res)
      if (route === 'job' && req.method === 'POST') return await handleJobCreate(req, res)
      if (route === 'job' && req.method === 'GET') return handleJobGet(req, res)
      if (route === 'restart' && req.method === 'POST') return handleRestart(res)
      if (ROUTES.has(route)) throw new ApiError(405, 'METHOD_NOT_ALLOWED', `${req.method} ${route} 不被支持`)
      throw new ApiError(404, 'NOT_FOUND', `未知路由：${route}`)
    } catch (error) {
      if (error instanceof ApiError) {
        return sendJson(res, error.status, { ok: false, error: { code: error.code, message: error.message, ...error.extra } })
      }
      log(`处理 ${req.method} ${pathname} 出错：${error.message}`)
      sendJson(res, 500, { ok: false, error: { code: 'INTERNAL', message: error.message } })
    }
  }

  middleware.close = close
  return middleware
}
