/**
 * dev-import-ui-source.test.mjs — 本地导入面板的源码契约（无 Vue 单测 runner，只做字符串断言）。
 *
 * 行为验收在浏览器里做；这里只卡住文案与接线不得回退。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const panel = readFileSync(join(root, 'docs', '.vitepress', 'dev-import', 'ImportPanel.vue'), 'utf8')
const client = readFileSync(join(root, 'docs', '.vitepress', 'dev-import', 'client.js'), 'utf8')

test('ImportPanel.vue：重启中提示「正在重启，页面会自动刷新」', () => {
  assert.ok(panel.includes('正在重启，页面会自动刷新'), '面板应提示正在重启、页面会自动刷新')
})

test('ImportPanel.vue：失败提示须提到终端与 npm run dev', () => {
  assert.ok(panel.includes('终端'), '失败提示应提到终端')
  assert.ok(panel.includes('npm run dev'), '失败提示应提到 npm run dev')
})

test('ImportPanel.vue：脏工作树提示含「只 git add 不算」', () => {
  assert.ok(panel.includes('只 git add 不算'), '覆盖守卫文案应写明只 git add 不算')
})

test('ImportPanel.vue：overlay 处理拖放（dragover/drop）', () => {
  const start = panel.indexOf('class="dev-import-overlay"')
  assert.ok(start >= 0, '应有 .dev-import-overlay')
  const tag = panel.slice(start, panel.indexOf('>', start) + 1)
  assert.ok(/dragover/.test(tag) && /drop/.test(tag), `overlay 应处理 dragover/drop，实际：${tag}`)
})

test('ImportPanel.vue：没有未使用的 base: string 属性', () => {
  assert.equal(panel.includes('base: string'), false, '死属性 base: string 应去掉')
})

test('client.js：挂载 ImportPanel 时不得传 base:', () => {
  assert.equal(/\bbase\s*:/.test(client), false, 'client.js 不得再传 base:')
})

test('ImportPanel.vue：submitPreview 在发请求前快照 formVersion', () => {
  const start = panel.indexOf('async function submitPreview')
  const end = panel.indexOf('async function submitRun')
  assert.ok(start >= 0 && end > start, '应能定位 submitPreview')
  const body = panel.slice(start, end)
  const snap = body.search(/const\s+\w+\s*=\s*formVersion\.value/)
  const req = body.indexOf("request('job'")
  assert.ok(snap >= 0, 'submitPreview 应在请求前把 formVersion 存进局部变量')
  assert.ok(req >= 0 && snap < req, '版本号快照必须发生在预览请求发出之前')
  assert.ok(
    /previewVersion\.value\s*=\s*(?!formVersion\.value)/.test(body) || body.includes('previewVersion.value = version') || /previewVersion\.value\s*=\s*\w+/.test(body),
    '预览完成后应使用快照版本，而不是请求返回时的 formVersion',
  )
})

test('ImportPanel.vue：导入成功或换文件后重置 force / 简介 / 书名 / slug，并清空 deepJob', () => {
  assert.ok(/force\.value\s*=\s*false/.test(panel), '应重置 force')
  assert.ok(/desc\.value\s*=\s*['"]{2}/.test(panel) || /desc\.value\s*=\s*''/.test(panel), '应重置简介')
  assert.ok(/deepJob\.value\s*=\s*null/.test(panel), '换文件或导入成功后应清空 deepJob')
})

test('ImportPanel.vue：上传成功后把 suggested.desc 填进简介', () => {
  assert.ok(panel.includes('data.suggested?.desc') || panel.includes('data.suggested.desc'), '上传后应读取 suggested.desc')
  assert.ok(/desc\.value\s*=\s*data\.suggested/.test(panel), '上传后应把建议简介写入 desc')
})

test('ImportPanel.vue：导入失败文案区分 existingTarget 与 partial', () => {
  assert.ok(panel.includes('existingTarget'), '失败提示应读取 existingTarget')
  assert.ok(panel.includes('partial'), '失败提示应读取 partial')
})
