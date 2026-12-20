<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { GENRES } from '../genres-registry.mjs'

/**
 * 本地导入面板（仅 dev）：选 EPUB → 填信息 → 预览（dry-run）→ 确认导入 → 快校验。
 * - 预览成功后才允许导入；任何字段改动都会让预览作废，必须重新预览
 * - 契约见 scripts/import-workflow.mjs；界面只做展示，校验与守卫都在服务端
 */
const props = defineProps<{ api: string }>()

type JobKind = 'preview' | 'run' | 'deep-check'
interface CheckItem {
  id: string
  label: string
  status: 'pass' | 'warn' | 'fail' | 'skip'
  detail?: string
  items?: { check: string; status: string; detail?: string }[]
}
interface Job {
  id: string
  kind: JobKind
  status: 'running' | 'done' | 'failed'
  log: string
  result: any
}

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const POLL_MS = 1000
// 「文章收藏」表是单篇文章合辑，不放书，下拉里不提供
const genreOptions = GENRES.filter(g => g.key !== 'articles')

const open = ref(false)
const uploading = ref(false)
const upload = ref<null | { uploadId: string; name: string; size: number }>(null)
const slug = ref('')
const title = ref('')
const desc = ref('')
const genre = ref('')
const force = ref(false)
const formVersion = ref(0)
const previewJob = ref<Job | null>(null)
const previewVersion = ref(-1)
const runJob = ref<Job | null>(null)
const deepJob = ref<Job | null>(null)
const watching = ref<Job | null>(null)
const status = ref<{ busy: boolean; branch: string | null } | null>(null)
const error = ref<null | { message: string; errors?: { field: string; message: string }[]; files?: string[] }>(null)
const copied = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
const restarting = ref(false)
const restartFailed = ref(false)
let restartTimer: ReturnType<typeof setTimeout> | undefined

watch([slug, title, desc, genre, force], () => {
  formVersion.value += 1
})

const serverBusy = computed(() => !!status.value?.busy && watching.value?.status !== 'running')
const busy = computed(() => uploading.value || watching.value?.status === 'running' || serverBusy.value)
const slugInvalid = computed(() => slug.value !== '' && !SLUG_PATTERN.test(slug.value))
const formReady = computed(() => !!upload.value && slug.value !== '' && title.value !== '' && desc.value !== '')
const canPreview = computed(() => formReady.value && !slugInvalid.value && !busy.value)
const previewValid = computed(
  () =>
    !!upload.value &&
    previewJob.value?.status === 'done' &&
    previewJob.value?.result?.ok === true &&
    previewVersion.value === formVersion.value,
)
const previewStale = computed(() => !!previewJob.value && !!upload.value && previewVersion.value !== formVersion.value)
const checks = computed<CheckItem[]>(() => runJob.value?.result?.checks?.results ?? [])
const hasRed = computed(() => (runJob.value?.result?.checks?.failed ?? 0) > 0)
const nextSteps = computed(() => (runJob.value?.result?.nextSteps ?? []) as { label: string; command: string }[])
const previewText = computed(() => {
  const r = previewJob.value?.result
  if (!r) return ''
  return [r.stdout?.trimEnd(), r.stderr?.trim()].filter(Boolean).join('\n')
})

const branchNotice = computed(() => {
  const branch = status.value?.branch
  if (branch === 'main') return '当前在 main 分支：导入只改工作区、不会提交。导入后请先建分支再提交（命令见结果区）。'
  if (branch === 'HEAD') return '当前不在任何分支上（detached HEAD），建议先切到分支再导入。'
  return branch ? `当前分支：${branch}` : ''
})

const STATUS_ICON = { pass: '✓', warn: '⚠', fail: '✗', skip: '－' }

function formatBytes(size: number) {
  return size >= 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`
}

function detailText(item: CheckItem) {
  if (item.items?.length) {
    return item.items.map(sub => `${sub.check}: ${sub.status}${sub.detail ? `\n    ${sub.detail}` : ''}`).join('\n')
  }
  return item.detail || ''
}

async function request(path: string, init?: RequestInit) {
  const res = await fetch(props.api + path, init)
  const text = await res.text()
  let data: any = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (!res.ok || !data || data.ok === false) {
    const err: any = new Error(data?.error?.message || `请求失败（HTTP ${res.status}）`)
    err.errors = data?.error?.errors
    err.files = data?.error?.files
    throw err
  }
  return data
}

function json(payload: unknown): RequestInit {
  return { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }
}

function showError(e: any) {
  error.value = { message: e?.message || String(e), errors: e?.errors, files: e?.files }
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
let watchSeq = 0

function resetFormFields() {
  slug.value = ''
  title.value = ''
  desc.value = ''
  genre.value = ''
  force.value = false
  formVersion.value += 1
}

function applyJob(job: Job) {
  watching.value = job
  if (job.kind === 'preview') previewJob.value = job
  else if (job.kind === 'run') runJob.value = job
  else deepJob.value = job
  // 导入成功后服务端已删除暂存的 EPUB，同一个上传不能再用
  if (job.kind === 'run' && job.status === 'done') {
    upload.value = null
    previewJob.value = null
    previewVersion.value = -1
    resetFormFields()
    deepJob.value = null
  }
}

async function refreshStatus(silent = false) {
  try {
    const data = await request('status')
    status.value = { busy: !!data.busy, branch: data.branch ?? null }
  } catch (e) {
    // 周期轮询失败只记日志，避免每两秒刷一次错误框
    if (silent) console.warn('[dev-import] status 轮询失败：', e?.message || e)
    else showError(e)
  }
}

/** 轮询到任务结束；发起新任务时旧轮询自动失效 */
async function watchJob(initial: Job) {
  const mine = ++watchSeq
  applyJob(initial)
  while (mine === watchSeq) {
    if (watching.value?.status !== 'running') {
      watching.value = null
      await refreshStatus()
      return
    }
    await sleep(POLL_MS)
    if (mine !== watchSeq) return
    try {
      const data = await request(`job?id=${encodeURIComponent(initial.id)}`)
      applyJob(data.job)
    } catch (e) {
      showError(e)
      watching.value = null
      return
    }
  }
}

async function uploadFile(file: File) {
  error.value = null
  uploading.value = true
  try {
    const data = await request('upload', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'x-import-filename': encodeURIComponent(file.name) },
      body: file,
    })
    upload.value = { uploadId: data.uploadId, name: data.name, size: data.size }
    // 换了文件：表单、预览、上次导入结果与深度校验全部作废
    runJob.value = null
    previewJob.value = null
    previewVersion.value = -1
    deepJob.value = null
    resetFormFields()
    if (data.suggested?.title) title.value = data.suggested.title
    if (data.suggested?.slug) slug.value = data.suggested.slug
    if (data.suggested?.desc) desc.value = data.suggested.desc
  } catch (e) {
    showError(e)
  } finally {
    uploading.value = false
  }
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) uploadFile(file)
}

function onDrop(event: DragEvent) {
  const file = event.dataTransfer?.files?.[0]
  if (file) uploadFile(file)
}

function onOverlayDrop(event: DragEvent) {
  event.preventDefault()
  onDrop(event)
}

function pickAgain() {
  fileInput.value?.click()
}

function formPayload() {
  return { uploadId: upload.value!.uploadId, slug: slug.value, title: title.value, desc: desc.value, genre: genre.value, force: force.value }
}

async function submitPreview() {
  error.value = null
  const version = formVersion.value
  try {
    const data = await request('job', json({ kind: 'preview', ...formPayload() }))
    previewVersion.value = version
    await watchJob(data.job)
  } catch (e) {
    showError(e)
  }
}

async function submitRun() {
  if (!previewValid.value) return
  if (force.value && !window.confirm('覆盖会删除现有的这本书再重新导入，旧版本只能从 git 历史找回。确定覆盖？')) return
  error.value = null
  try {
    const data = await request('job', json({ kind: 'run', ...formPayload() }))
    await watchJob(data.job)
  } catch (e) {
    showError(e)
  }
}

async function submitDeepCheck() {
  error.value = null
  try {
    const data = await request('job', json({ kind: 'deep-check' }))
    await watchJob(data.job)
  } catch (e) {
    showError(e)
  }
}

async function restart() {
  if (!window.confirm('重启会刷新页面并清空本面板里的导入结果。确定现在重启？')) return
  error.value = null
  restartFailed.value = false
  try {
    await request('restart', { method: 'POST' })
    restarting.value = true
    if (restartTimer) clearTimeout(restartTimer)
    restartTimer = setTimeout(() => {
      restarting.value = false
      restartFailed.value = true
    }, 15_000)
  } catch (e) {
    showError(e)
  }
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    copied.value = text
    setTimeout(() => {
      if (copied.value === text) copied.value = ''
    }, 1200)
  } catch {
    window.prompt('复制下面的命令：', text)
  }
}

let statusTimer: ReturnType<typeof setInterval> | undefined
function openPanel() {
  open.value = true
  refreshStatus()
  if (!statusTimer) statusTimer = setInterval(() => refreshStatus(true), 2000)
}
function closePanel() {
  open.value = false
  if (statusTimer) clearInterval(statusTimer)
  statusTimer = undefined
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && watching.value?.status !== 'running') closePanel()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  watchSeq += 1
  if (statusTimer) clearInterval(statusTimer)
  if (restartTimer) clearTimeout(restartTimer)
})
</script>

<template>
  <button v-if="!open" class="dev-import-fab" type="button" title="导入电子书（仅本地开发）" @click="openPanel">
    📥 导入电子书
  </button>

  <div
    v-else
    class="dev-import-overlay"
    @click.self="closePanel"
    @dragover.self.prevent
    @drop.self.prevent="onOverlayDrop"
  >
    <section class="dev-import-panel" role="dialog" aria-modal="true" aria-label="导入电子书">
      <header class="di-header">
        <strong>导入电子书</strong>
        <span class="di-tag">仅本地开发</span>
        <button class="di-close" type="button" aria-label="关闭" @click="closePanel">×</button>
      </header>

      <p v-if="branchNotice" class="di-notice">{{ branchNotice }}</p>
      <p v-if="serverBusy" class="di-warn">服务器正在执行另一个任务，请等它结束。</p>

      <fieldset class="di-step" :disabled="busy">
        <legend>1. 选择 EPUB</legend>
        <div class="di-drop" @dragover.prevent @drop.prevent="onDrop">
          <template v-if="upload">
            <span>📄 {{ upload.name }} · {{ formatBytes(upload.size) }}</span>
            <button class="di-btn" type="button" @click="pickAgain">重新选择</button>
          </template>
          <template v-else>
            <span>把 .epub 拖到这里，或</span>
            <button class="di-btn" type="button" @click="pickAgain">{{ uploading ? '上传中…' : '选择文件' }}</button>
          </template>
        </div>
        <input ref="fileInput" class="di-file-input" type="file" accept=".epub" @change="onFileChange" />
      </fieldset>

      <fieldset class="di-step" :disabled="busy">
        <legend>2. 填写信息</legend>
        <label class="di-field">
          <span>slug</span>
          <input
            v-model="slug"
            :class="{ 'is-invalid': slugInvalid }"
            placeholder="小写英文、数字、连字符，如 wanli-shiwunian"
            spellcheck="false"
          />
        </label>
        <label class="di-field">
          <span>书名</span>
          <input v-model="title" placeholder="如：万历十五年" />
        </label>
        <label class="di-field">
          <span>简介</span>
          <input v-model="desc" placeholder="一句话简介" />
        </label>
        <label class="di-field">
          <span>展示分类</span>
          <select v-model="genre">
            <option value="">不指定（归入「电子书」）</option>
            <option v-for="g in genreOptions" :key="g.key" :value="g.key">{{ g.icon }} {{ g.label }}</option>
          </select>
        </label>
      </fieldset>

      <fieldset class="di-step" :disabled="busy">
        <legend>3. 预览，然后导入</legend>
        <div class="di-actions">
          <button class="di-btn" type="button" :disabled="!canPreview" @click="submitPreview">预览</button>
          <button class="di-btn is-primary" type="button" :disabled="!previewValid" @click="submitRun">
            {{ watching?.kind === 'run' ? '导入中…' : '确认导入' }}
          </button>
        </div>

        <div v-if="watching?.kind === 'preview'" class="di-muted">预览中…</div>
        <template v-else-if="previewJob && previewVersion === formVersion">
          <pre class="di-output" :class="{ 'is-error': previewJob.status !== 'done' }">{{ previewText }}</pre>
          <div v-if="previewJob.result?.existingTarget" class="di-danger">
            这个 slug 已存在。覆盖会用新文件替换旧书，旧版本只能从 git 历史找回；旧书目录、books.json、
            README.md 有未提交改动时会拒绝覆盖。
            <label class="di-check">
              <input v-model="force" type="checkbox" />
              覆盖已有书籍
            </label>
          </div>
        </template>
        <p v-else-if="previewStale" class="di-muted">信息已修改，预览已作废，请重新预览。</p>
      </fieldset>

      <div v-if="error" class="di-danger di-error">
        <div>{{ error.message }}</div>
        <ul v-if="error.errors?.length">
          <li v-for="e in error.errors" :key="e.field + e.message">{{ e.field }}：{{ e.message }}</li>
        </ul>
        <template v-if="error.files?.length">
          <div>以下文件有未提交改动，先提交，或用 git stash 收起改动（只 git add 不算）：</div>
          <ul>
            <li v-for="f in error.files" :key="f"><code>{{ f }}</code></li>
          </ul>
        </template>
      </div>

      <div v-if="runJob" class="di-result">
        <div class="di-step-title">4. 导入结果</div>
        <div v-if="runJob.status === 'running'" class="di-muted">导入中，请勿关闭页面…</div>
        <template v-else>
          <div v-if="runJob.status === 'done'" class="di-ok">导入完成 ✓</div>
          <div v-else class="di-danger">
            <template v-if="runJob.result?.existingTarget && !force">
              导入失败：这个 slug 已有书籍。未勾选覆盖时不会改动现有内容。
            </template>
            <template v-else-if="runJob.result?.partial && (runJob.result.partial.bookDirExists || runJob.result.partial.inBooksJson || runJob.result.partial.inReadme)">
              导入失败（退出码 {{ runJob.result?.exitCode }}），仓库里留下了半成品，清理命令：
              <code>{{ runJob.result?.cleanup }}</code>
            </template>
            <template v-else>
              导入失败（退出码 {{ runJob.result?.exitCode }}）。
              <template v-if="runJob.result?.cleanup">
                如需清理：
                <code>{{ runJob.result?.cleanup }}</code>
              </template>
            </template>
          </div>

          <ul v-if="checks.length" class="di-checks">
            <li v-for="item in checks" :key="item.id">
              <span class="di-status" :class="`is-${item.status}`">{{ STATUS_ICON[item.status] }}</span>
              <span>{{ item.label }}</span>
              <details v-if="detailText(item)">
                <summary>详情</summary>
                <pre>{{ detailText(item) }}</pre>
              </details>
            </li>
          </ul>
          <p v-if="hasRed" class="di-warn">有校验项未通过：先修掉红色项再提交。</p>
          <pre v-if="runJob.result?.stdout || runJob.result?.stderr" class="di-output">{{ runJob.result.stdout }}{{ runJob.result.stderr }}</pre>

          <p v-if="runJob.status === 'done' && runJob.result?.bookUrl" class="di-links">
            <a :href="runJob.result.bookUrl" target="_blank" rel="noopener">打开新书 ↗</a>
          </p>

          <div v-if="nextSteps.length" class="di-next">
            <div class="di-step-title">下一步（手动执行；点命令可复制；适用于 bash / Git Bash）</div>
            <ul>
              <li v-for="step in nextSteps" :key="step.command">
                <code :class="{ 'is-copied': copied === step.command }" title="点击复制" @click="copy(step.command)">{{
                  step.command
                }}</code>
                <span class="di-muted">{{ copied === step.command ? '已复制' : step.label }}</span>
              </li>
            </ul>
          </div>

          <div class="di-actions">
            <button class="di-btn" type="button" :disabled="busy" @click="submitDeepCheck">深度校验（完整构建，约几分钟）</button>
            <button class="di-btn" type="button" :disabled="busy" @click="restart">重启开发服务器</button>
          </div>
          <p class="di-muted">
            导航和侧边栏要重启后才出现新书。重启会刷新页面并清空本面板——先看完结果、复制好命令再重启。
          </p>
          <p v-if="restarting" class="di-notice">正在重启，页面会自动刷新</p>
          <p v-if="restartFailed" class="di-danger">
            重启没有完成，页面没有自动刷新。请查看运行 npm run dev 的终端日志，按 Ctrl+C 停掉后再重新执行 npm run dev。
          </p>

          <div v-if="deepJob" class="di-deep">
            <div>
              {{
                deepJob.status === 'running'
                  ? '深度校验进行中…'
                  : deepJob.status === 'done'
                    ? '深度校验通过 ✓'
                    : '深度校验未通过 ✗'
              }}
            </div>
            <pre class="di-output">{{ deepJob.log }}</pre>
          </div>
        </template>
      </div>
    </section>
  </div>
</template>

<style scoped>
/* 右下角悬浮，叠在字号控件（bottom 5.25rem）上方，避免遮挡 */
.dev-import-fab {
  position: fixed;
  right: 1.25rem;
  bottom: 9.25rem;
  z-index: 30;
  padding: 6px 12px;
  font-family: var(--vp-font-family-base);
  font-size: 13px;
  font-weight: 600;
  color: var(--vp-c-brand-1);
  cursor: pointer;
  background: color-mix(in srgb, var(--vp-c-bg-elv) 88%, transparent);
  border: 1px solid var(--vp-c-divider);
  border-radius: 999px;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.08);
  backdrop-filter: blur(8px);
}

/* 旧内核不支持 color-mix 时的不透明兜底 */
@supports not (background: color-mix(in srgb, red 50%, blue)) {
  .dev-import-fab {
    background: var(--vp-c-bg-elv);
  }
}

.dev-import-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  background: rgba(0, 0, 0, 0.45);
}

.dev-import-panel {
  width: 100%;
  max-width: 640px;
  max-height: 88vh;
  padding: 1rem 1.25rem 1.25rem;
  overflow: auto;
  font-family: var(--vp-font-family-base);
  font-size: 14px;
  line-height: 1.6;
  color: var(--vp-c-text-1);
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.2);
}

.di-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 16px;
}

.di-tag {
  padding: 0 8px;
  font-size: 12px;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  border-radius: 999px;
}

.di-close {
  margin-left: auto;
  font-size: 22px;
  line-height: 1;
  color: var(--vp-c-text-2);
  cursor: pointer;
  background: transparent;
  border: none;
}

.di-step {
  padding: 8px 12px 12px;
  margin: 0 0 10px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
}

.di-step legend,
.di-step-title {
  padding: 0 4px;
  font-size: 13px;
  font-weight: 600;
  color: var(--vp-c-text-2);
}

.di-step-title {
  margin: 10px 0 6px;
}

.di-drop {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: center;
  padding: 14px;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  border: 1px dashed var(--vp-c-divider);
  border-radius: 8px;
}

.di-file-input {
  display: none;
}

.di-field {
  display: grid;
  grid-template-columns: 72px 1fr;
  gap: 8px;
  align-items: center;
  margin-top: 8px;
}

.di-field > span {
  color: var(--vp-c-text-2);
}

.di-field input,
.di-field select {
  width: 100%;
  padding: 6px 10px;
  font: inherit;
  color: inherit;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
}

.di-field input.is-invalid {
  border-color: var(--vp-c-red-1);
}

.di-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 8px 0;
}

.di-btn {
  padding: 6px 14px;
  font: inherit;
  font-weight: 500;
  color: var(--vp-c-text-1);
  cursor: pointer;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
}

.di-btn:hover:not(:disabled) {
  color: var(--vp-c-brand-1);
  border-color: var(--vp-c-brand-1);
}

.di-btn.is-primary {
  color: var(--vp-c-white);
  background: var(--vp-c-brand-1);
  border-color: var(--vp-c-brand-1);
}

.di-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.di-output {
  max-height: 260px;
  padding: 8px 10px;
  margin: 8px 0 0;
  overflow: auto;
  font-family: var(--vp-code-font-family);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
  background: var(--vp-c-bg-soft);
  border-radius: 8px;
}

.di-output.is-error {
  color: var(--vp-c-red-1);
}

.di-notice,
.di-warn,
.di-danger,
.di-ok,
.di-muted {
  margin: 8px 0;
  padding: 8px 10px;
  border-radius: 8px;
}

.di-notice {
  background: var(--vp-c-bg-soft);
}

.di-warn {
  color: var(--vp-c-yellow-1);
  background: var(--vp-c-bg-soft);
}

.di-danger {
  color: var(--vp-c-red-1);
  background: var(--vp-c-bg-soft);
}

.di-ok {
  color: var(--vp-c-green-1);
}

.di-muted {
  color: var(--vp-c-text-3);
  background: transparent;
}

.di-error {
  margin-bottom: 10px;
}

.di-check {
  display: block;
  margin-top: 6px;
  color: var(--vp-c-text-1);
  cursor: pointer;
}

.di-checks {
  padding: 0;
  margin: 8px 0;
  list-style: none;
}

.di-checks li {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: baseline;
  padding: 2px 0;
}

.di-status {
  width: 14px;
  font-weight: 700;
}

.di-status.is-pass {
  color: var(--vp-c-green-1);
}

.di-status.is-warn {
  color: var(--vp-c-yellow-1);
}

.di-status.is-fail {
  color: var(--vp-c-red-1);
}

.di-status.is-skip {
  color: var(--vp-c-text-3);
}

.di-checks details {
  flex-basis: 100%;
}

.di-checks summary,
.di-next code,
.di-result code {
  cursor: pointer;
}

.di-next ul {
  padding-left: 16px;
}

.di-next li {
  margin: 6px 0;
}

.di-next code,
.di-result code {
  font-family: var(--vp-code-font-family);
  font-size: 12px;
  word-break: break-all;
}

.di-next code.is-copied {
  color: var(--vp-c-green-1);
}

.di-links a {
  color: var(--vp-c-brand-1);
}

@media (max-width: 768px) {
  .dev-import-fab {
    right: 0.75rem;
    bottom: 9rem;
  }
}
</style>
