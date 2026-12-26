// 修复存量 EPUB 导入书籍的"缺字图片"排版遗留：EPUB 源里字体缺的生僻字被做成
// 小图片，导入器又把图片切成单独一行，句子被拦腰截断：
//
//   俞大猷、卢镗、刘
//
//   ![](_assets/image-001.jpeg)
//
//   ，也统统没有好结果。
//
// 本脚本把这种"独占一行的图片"按 --map 给出的接回文字并回句子：
//   俞大猷、卢镗、刘綎，也统统没有好结果。
//
// 用法：
//   node scripts/fix-epub-glyph-images.mjs --slug <slug> \
//     [--map <图片文件名>=<接回文字>]... [--write] [--root <项目根目录>]
//
// 三种模式：
//   无 --map            报告模式（只读）：列出疑似缺字图片（小图）；
//   --map 且无 --write  预览模式（只读）：逐处展示修复前 → 修复后；
//   --map --write       写入模式：全部文件先在内存算好并逐文件做不变量校验
//                       （去空白后字符不增不减），全部通过才一次性写回。
//
// 报告模式判定细节：
// - 以 [ 开头的行：链接引用定义（[标签]: …）与整行唯一一个链接（[[4]](./x.md)
//   等）不是正文行；链接后面还有其它文字的（如脚注段）是正文行。![ 开头的
//   图片行始终不是正文行。
// - 判断前文句读是否完整前，先去掉行尾连续的脚注标记（[[N]](…)、[N](…)、[^N]）。
// - 围栏按开栏字符与长度闭栏：闭栏行必须由同一围栏字符、长度不短于开栏的连续
//   围栏组成；围栏内更短或另一种字符的围栏行仍是围栏内。开栏行可带信息串。
// - 图片 ≤ SMALL_IMAGE_BYTES（8192 B）视为缺字小图，文件不存在也按小图处理；
//   更大的图多为插图，只计数提示人工判断，不列条目。
//
// 处理范围：walkMarkdown(书目录)（已排除 index.md）；"已无引用"扫描用
// collectMarkdownFiles（含 index.md，围栏内的引用也算引用）。

import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectMarkdownFiles, sortMarkdown, walkMarkdown } from './content-utils.mjs'

// 默认仓库根目录（scripts/ 的上一级）；--root 仅内部/测试使用
const defaultRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

// 正文行以这些字符结尾视为句读完整。字符集照抄自 scripts/import-book.mjs
// 第 684 行的 PROSE_TERMINAL（未导出，无法直接复用）。
const PROSE_TERMINAL = /[。！？…”』」）》〉…；：!?;:—]$/

// 围栏标记：以 ``` 或 ~~~（至少 3 个）开头的行
const FENCE_RE = /^(`{3,}|~{3,})/
// 分隔线（---、*** 等）的整行判定，口径与 import-book.mjs 一致
const HR_RE = /^[-*_~=.\s]{3,}$/
// 链接引用定义（[标签]: 目标）不是正文行
const LINK_REF_RE = /^\[[^\[\]]*\]:/
// 整行只有一个链接（含双方括号形式 [[4]](./x.md)）不是正文行。标签字符集用
// [^\[\]] 而非贪婪 .：[a](./x) 见 [b](./y) 这类"链接 + 文字"不能误判成整行链接
const WHOLE_LINE_LINK_RE = /^\[\[[^\[\]]*\]\]\([^)]*\)$|^\[[^\[\]]*\]\([^)]*\)$/
// 行尾连续的脚注标记（[[N]](…)、[N](…)、[^N]），判句读前先去掉
const TRAILING_FOOTNOTE_RE = /(?:\[\[\d+\]\]\([^)]*\)|\[\d+\]\([^)]*\)|\[\^\d+\])+$/
// 报告模式的大小图分界：≤ 此字节数的图片视为缺字小图，更大的多为插图
const SMALL_IMAGE_BYTES = 8192

// ---------- 参数解析 ----------

/** 解析 CLI 参数；格式问题（未知参数 / --map 缺等号 / 缺参数值）记入 errors */
function parseArgs(argv) {
  const options = { slug: null, maps: [], write: false, root: null }
  const errors = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--slug' || arg === '--map' || arg === '--root') {
      const value = argv[++i]
      if (value === undefined) {
        errors.push(`缺少参数值：${arg}`)
        continue
      }
      if (arg === '--slug') options.slug = value
      else if (arg === '--root') options.root = value
      else if (!value.includes('=')) errors.push('--map 格式应为 文件名=文字')
      else {
        const eq = value.indexOf('=')
        options.maps.push([value.slice(0, eq), value.slice(eq + 1)])
      }
    } else if (arg === '--write') {
      options.write = true
    } else {
      errors.push(`未知参数：${arg}`)
    }
  }
  return { options, errors }
}

// ---------- 行分类（含围栏跟踪） ----------

/** 图片文件名：路径去掉 #锚点/?查询串 后，按 / 取最后一段（<> 已在上游剥掉） */
function imageFileName(path) {
  return path.split('#')[0].split('?')[0].split('/').pop()
}

/** 独占一行的图片：整行（去首尾空白）形如 ![alt](路径 "标题")，路径可带 <...> */
function parseOwnLineImage(line) {
  const match = line.trim().match(/^!\[[^\]]*\]\((.+)\)$/)
  if (!match) return null
  const dest = match[1].trim()
    .replace(/\s+"[^"]*"$/, '') // 去掉可选的 "标题"
    .replace(/^</, '')
    .replace(/>$/, '')          // 去掉可选的 <...> 包裹
    .trim()
  return { rawPath: dest, fileName: imageFileName(dest) }
}

/**
 * 正文行：非空、非围栏标记，且不是标题/列表/引用/表格/HTML/图片/分隔线。
 * 以 [ 开头的行只有链接引用定义与整行唯一链接不算正文，链接后还有文字的
 * （如脚注段 [[4]](./a.md) 《明史》…）算正文行。
 */
function isProseText(trimmed) {
  if (trimmed === '' || FENCE_RE.test(trimmed)) return false
  if (/^#/.test(trimmed)) return false                // 标题
  if (/^[-*+] /.test(trimmed)) return false           // 无序列表
  if (/^\d+[.)] /.test(trimmed)) return false         // 有序列表
  if (/^>/.test(trimmed)) return false                // 引用
  if (/^\|/.test(trimmed)) return false               // 表格
  if (/^</.test(trimmed)) return false                // HTML
  if (/^!\[/.test(trimmed)) return false              // 图片
  if (LINK_REF_RE.test(trimmed)) return false         // 链接引用定义
  if (WHOLE_LINE_LINK_RE.test(trimmed)) return false  // 整行只有一个链接
  if (HR_RE.test(trimmed)) return false               // 分隔线
  return true
}

/** 闭栏判定：整行（去首尾空白）由同一围栏字符组成，且长度不短于开栏 */
function closesFence(trimmed, fence) {
  if (trimmed.length < fence.len) return false
  for (const ch of trimmed) {
    if (ch !== fence.char) return false
  }
  return true
}

/**
 * 逐行分析：给每行标注 kind —— fence（围栏标记行或围栏内行）/ image（围栏外
 * 独占一行图片）/ prose（正文行）/ other（其余非空行）。围栏按开栏字符与长度
 * 闭栏，围栏内的行——包括更短或另一种字符的围栏行——既不算正文行也不作为
 * 图片候选。
 */
function analyzeLines(lines) {
  const infos = []
  let fence = null // 围栏内时记录开栏字符与长度
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    let kind = null
    let image = null
    if (fence) {
      kind = 'fence'
      if (closesFence(trimmed, fence)) fence = null
    } else if (FENCE_RE.test(trimmed)) {
      kind = 'fence'
      const marker = trimmed.match(/^(`{3,}|~{3,})/)[1]
      fence = { char: marker[0], len: marker.length } // 开栏行可带信息串
    } else {
      image = parseOwnLineImage(line)
      kind = image ? 'image' : isProseText(trimmed) ? 'prose' : 'other'
    }
    infos.push({ index: i, line, trimmed, kind, image })
  }
  return infos
}

/** 前一个非空行（围栏内行非空但不是 prose，前后文判定会自然失败） */
function prevNonEmpty(infos, index) {
  for (let i = index - 1; i >= 0; i--) {
    if (infos[i].trimmed !== '') return infos[i]
  }
  return null
}

/** 后一个非空行 */
function nextNonEmpty(infos, index) {
  for (let i = index + 1; i < infos.length; i++) {
    if (infos[i].trimmed !== '') return infos[i]
  }
  return null
}

/** 围栏外、独占一行的图片行：处理候选的单一来源 */
function findOwnLineImages(infos) {
  return infos.filter(info => info.kind === 'image')
}

// ---------- 候选收集与合并 ----------

/**
 * 收集一个文件里文件名在 map 中的候选，并做可修复性校验：
 * 前一非空行、后一非空行都必须是正文行，任何一处不满足记入 failures。
 */
function collectMappedCandidates(infos, map) {
  const candidates = []
  const failures = []
  for (const info of findOwnLineImages(infos)) {
    if (!map.has(info.image.fileName)) continue
    const prev = prevNonEmpty(infos, info.index)
    const next = nextNonEmpty(infos, info.index)
    const fixable = Boolean(prev) && prev.kind === 'prose' && Boolean(next) && next.kind === 'prose'
    if (fixable) candidates.push({ info, prev, next })
    else failures.push(info)
  }
  return { candidates, failures }
}

/**
 * 迭代合并一个文件：每步取当前内容里最靠前的未处理映射图片行，按
 * 合并行 = 前一行去尾部空白 + 接回文字 + 后一行去首尾空白
 * 并成一行，放在前一行的位置；图片行及其与前后行之间的空行删掉，其余行原样
 * 保留。每步重新分析定位，同一段落里连续多处因此能链式并成一行。
 */
function applyMerges(lines, map) {
  let work = lines
  const mergedLines = []
  for (;;) {
    const infos = analyzeLines(work)
    const info = findOwnLineImages(infos).find(item => map.has(item.image.fileName))
    if (!info) break
    const prev = prevNonEmpty(infos, info.index)
    const next = nextNonEmpty(infos, info.index)
    const merged = prev.line.replace(/\s+$/, '') + map.get(info.image.fileName) + next.line.trim()
    const out = []
    for (let i = 0; i < work.length; i++) {
      if (i === prev.index) out.push(merged)
      else if (i > prev.index && i <= next.index) continue // 图片行、与前后行之间的空行、后一行
      else out.push(work[i])
    }
    work = out
    mergedLines.push(merged)
  }
  return { work, mergedLines }
}

/**
 * 不变量校验（"字符不增不减"的思路与 fix-epub-prose.mjs 一致）：把原文里每个
 * 被处理的图片行按出现顺序原位替换成接回文字，与新内容各自去掉全部空白
 * （/\s+/g），必须逐字符相等——即除空白排版与图片标记本身外不允许任何增删。
 */
function checkInvariant(originalLines, candidates, map, newContent) {
  const expectedLines = []
  let k = 0
  for (let i = 0; i < originalLines.length; i++) {
    if (k < candidates.length && candidates[k].info.index === i) {
      expectedLines.push(map.get(candidates[k].info.image.fileName))
      k++
    } else {
      expectedLines.push(originalLines[i])
    }
  }
  const compact = text => text.replace(/\s+/g, '')
  return compact(expectedLines.join('\n')) === compact(newContent)
}

// ---------- 三种模式 ----------

/** 图片字节数：路径相对 md 文件所在目录解析；文件不存在返回 null（按小图处理） */
function imageSizeBytes(mdDir, rawPath) {
  const imagePath = join(mdDir, rawPath)
  if (!existsSync(imagePath)) return null
  return statSync(imagePath).size
}

/**
 * 模式一：报告（只读）。前后文成立且前文句读不完整的，计为疑似缺字图片：
 * 小图（含文件缺失）逐条列出；大图多为插图，只计数提示人工判断。
 */
function reportMode(files, bookDir) {
  let count = 0
  let bigCount = 0
  for (const file of files) {
    const infos = analyzeLines(readFileSync(file, 'utf8').split('\n'))
    for (const info of findOwnLineImages(infos)) {
      const prev = prevNonEmpty(infos, info.index)
      const next = nextNonEmpty(infos, info.index)
      // 判句读前先去掉前文行尾连续的脚注标记（[[N]](…)、[N](…)、[^N]）
      const prevBroken = Boolean(prev) && prev.kind === 'prose'
        && !PROSE_TERMINAL.test(prev.trimmed.replace(TRAILING_FOOTNOTE_RE, ''))
      const nextOk = Boolean(next) && next.kind === 'prose'
      if (!prevBroken || !nextOk) continue
      const bytes = imageSizeBytes(dirname(file), info.image.rawPath)
      if (bytes !== null && bytes > SMALL_IMAGE_BYTES) {
        bigCount += 1
        continue
      }
      count += 1
      const size = bytes === null ? '图片不存在' : `${bytes} B`
      console.log(`${relative(bookDir, file)}:${info.index + 1}  ${info.image.fileName}  ${size}`)
    }
  }
  console.log(`疑似缺字图片 ${count} 处`)
  console.log(`另有 ${bigCount} 处大图夹在未结句的正文之间，多为插图，需人工判断`)
}

/** 读取处理范围全部文件并收集映射候选；failures 非空即整体失败 */
function collectPlans(files, map) {
  const plans = []
  const failures = []
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split('\n')
    const infos = analyzeLines(lines)
    const { candidates, failures: fileFailures } = collectMappedCandidates(infos, map)
    for (const info of fileFailures) failures.push({ file, info })
    plans.push({ file, lines, candidates })
  }
  return { plans, failures }
}

/** 任一处无法修复：按 原行号 逐条报错，整体失败、不写任何文件 */
function failUnfixable(bookDir, failures) {
  for (const { file, info } of failures) {
    console.error(`无法修复：${relative(bookDir, file)}:${info.index + 1}`)
  }
  process.exitCode = 1
}

/** 模式二：预览（只读）。逐处展示 修复前 → 修复后（含合并后的整行）。 */
function previewMode(files, bookDir, map) {
  const { plans, failures } = collectPlans(files, map)
  if (failures.length > 0) return failUnfixable(bookDir, failures)
  let count = 0
  for (const plan of plans) {
    if (plan.candidates.length === 0) continue
    const { mergedLines } = applyMerges(plan.lines, map)
    plan.candidates.forEach((candidate, k) => {
      count += 1
      const where = `${relative(bookDir, plan.file)}:${candidate.info.index + 1}`
      console.log(`${where}  ${candidate.info.line.trim()} → ${mergedLines[k]}`)
    })
  }
  console.log(`将修复 ${count} 处（未写入）`)
}

/** 模式三：写入。全部文件在内存算好且校验通过后，一次性写回有变化的文件。 */
function writeMode(files, bookDir, map) {
  const { plans, failures } = collectPlans(files, map)
  if (failures.length > 0) return failUnfixable(bookDir, failures)

  // 逐文件合并并做不变量校验；任一文件校验失败即整体失败、不写任何文件
  let fixedCount = 0
  const changed = []
  const contents = new Map()
  for (const plan of plans) {
    const { work } = applyMerges(plan.lines, map)
    const content = work.join('\n')
    if (plan.candidates.length > 0 && !checkInvariant(plan.lines, plan.candidates, map, content)) {
      console.error(`${relative(bookDir, plan.file)} 修复后字符发生变化，已中止写回，请人工检查。`)
      process.exitCode = 1
      return
    }
    contents.set(plan.file, content)
    fixedCount += plan.candidates.length
    if (content !== plan.lines.join('\n')) changed.push(plan.file)
  }
  for (const file of changed) writeFileSync(file, contents.get(file), 'utf8')
  console.log(`已修复 ${fixedCount} 处，更新 ${changed.length} 个文件。`)

  reportStillReferenced(bookDir, contents, map)
  reportUnreferenced(bookDir, contents, map)
}

// ---------- 写入模式的两项扫描 ----------

/**
 * 仍有非独占一行的引用：修复后的内容里，映射图片名出现在围栏内、或与其它
 * 文字同一行（不是独占一行的图片）的文件，逐文件提示；这类引用不处理。
 */
function reportStillReferenced(bookDir, contents, map) {
  for (const file of collectMarkdownFiles(bookDir)) {
    const content = contents.get(file) ?? readFileSync(file, 'utf8')
    let count = 0
    for (const info of analyzeLines(content.split('\n'))) {
      if (info.kind === 'image') continue // 独占一行的图片不算"非独占一行"
      for (const name of map.keys()) count += info.line.split(name).length - 1
    }
    if (count > 0) console.log(`${relative(bookDir, file)} 仍有 ${count} 处非独占一行的引用，未处理`)
  }
}

/**
 * 已无引用的图片：对 map 里每个文件名，在书目录全部 .md（含 index.md，
 * 围栏内的引用也算引用）的修复后内容里搜索，再也搜不到的列出来。
 */
function reportUnreferenced(bookDir, contents, map) {
  const gone = [...map.keys()]
  for (const file of collectMarkdownFiles(bookDir)) {
    const content = contents.get(file) ?? readFileSync(file, 'utf8')
    for (let i = gone.length - 1; i >= 0; i--) {
      if (content.includes(gone[i])) gone.splice(i, 1)
    }
  }
  console.log(gone.length === 0 ? '已无引用的图片：无' : `已无引用的图片：${gone.join('、')}`)
}

// ---------- 入口 ----------

function main() {
  const { options, errors } = parseArgs(process.argv.slice(2))
  if (errors.length > 0) {
    for (const message of errors) console.error(message)
    process.exitCode = 1
    return
  }
  if (!options.slug) {
    console.error('缺少 --slug。用法：node scripts/fix-epub-glyph-images.mjs --slug <slug> [--map <图片文件名>=<接回文字>]... [--write] [--root <项目根目录>]')
    process.exitCode = 1
    return
  }
  const bookDir = join(resolve(options.root || defaultRoot), 'docs', 'books', options.slug)
  if (!existsSync(bookDir)) {
    console.error(`书籍目录不存在：${bookDir}`)
    process.exitCode = 1
    return
  }
  const map = new Map(options.maps)
  const files = walkMarkdown(bookDir).sort(sortMarkdown)
  if (options.maps.length === 0) reportMode(files, bookDir)
  else if (options.write) writeMode(files, bookDir, map)
  else previewMode(files, bookDir, map)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
