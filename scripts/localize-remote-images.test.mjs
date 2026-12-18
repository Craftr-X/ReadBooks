import test from 'node:test'
import assert from 'node:assert/strict'

import { collectUrls, rewriteText } from './localize-remote-images.mjs'

test('collectUrls 与 rewriteText 兼容无 title、双引号/单引号 title 及 title 内括号', () => {
  const plainUrl = 'https://static001.geekbang.org/resource/image/a/b/plain.jpg?wh=100x50'
  const titledUrl = 'https://static001.geekbang.org/resource/image/c/d/titled.png?wh=200x100'
  const singleUrl = 'https://static001.geekbang.org/resource/image/e/f/single.png'
  const md = [
    `![普通](${plainUrl})`,
    `![](${titledUrl} "父 pom.xml (核心模块)")`,
    `![单引号](${singleUrl} '说明')`,
  ].join('\n')

  assert.deepEqual([...collectUrls(md)].sort(), [plainUrl, titledUrl, singleUrl].sort())

  const map = new Map([
    [plainUrl, './_assets/remote-111111111111.jpg'],
    [titledUrl, './_assets/remote-222222222222.png'],
    [singleUrl, './_assets/remote-333333333333.png'],
  ])
  assert.equal(
    rewriteText(md, map),
    [
      '![普通](./_assets/remote-111111111111.jpg)',
      '![](./_assets/remote-222222222222.png "父 pom.xml (核心模块)")',
      "![单引号](./_assets/remote-333333333333.png '说明')",
    ].join('\n'),
  )
})

test('未映射的 URL 与非热链域名保持原样', () => {
  const md = '![](https://example.com/a.png "keep")'
  assert.equal(collectUrls(md).size, 0)
  assert.equal(rewriteText(md, new Map()), md)
})
