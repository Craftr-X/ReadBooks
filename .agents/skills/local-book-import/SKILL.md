---
name: local-book-import
description: 导入本地技术小册或 EPUB 电子书到本站（导入 / import / 上架一本书），含完整校验流水线与已知坑清单。
---

# Local Book Import（导入书籍）

## 触发条件

用户给一个本地 Markdown 文件夹或 EPUB 文件，要求上架为一本可在线阅读的书。完成状态：`docs/books/<slug>/` 下是完整可构建的 VitePress 书，登记进 `books.json`，`README.md` 有表格行，图片、章节目录、正文、构建校验全部通过。

## 硬约束

- 一次只导入一个 slug，除非用户明确要求多本。
- 正常只改：`docs/books/<slug>/`、`books.json`、`README.md`，以及导入器行为必须修时的 `scripts/import-book.mjs` / `scripts/import-book.test.mjs`。`sidebar-generated.json` 是 gitignore 产物：导入器本地更新它，但 prebuild 每次重建，不出现在版本控制里。
- 不改已有书内容、站点主题、VitePress 配置、部署设置、评论、搜索、`dist/`——除非用户明确要求，或导入确实离不开一个窄范围修复。
- 不覆盖已有 `docs/books/<slug>/`，除非用户明确要求替换且 `--force` 恰当。
- 不提交私有源书、凭据、日志、`dist/`、依赖、缓存。
- 分支：从 `main` 拉 `docs/import-<slug>`；提交信息：`docs: 导入《书名》（slug）`。并行会话与堆叠分支规则见 `AGENTS.md`。

## 输入类型

- Markdown 文件夹：直接导入 `.md` 页面与所需图片资源。
- EPUB 文件：导入器把 EPUB HTML 转成 Markdown 并复制图片资源；不要手工转换，除非导入器失败且需要修。
- 混合文件夹：把 Markdown 页面与所需资源复制到临时源目录再导入，排除 PDF、音频、TXT 旁车、日志、缓存与无关源文件；保持图片相对路径。
- 不支持的来源：停下来明确上报，不要硬转。

## 步骤

### 0. 预检分支与并行会话

- `git status --short --branch`：工作树要干净；在 `main` 就先建 `docs/import-<slug>` 分支再动手。
- 确认 `docs/books/<slug>/` 是否已存在（存在则只有用户明确要求替换时才走 `--force` 覆盖）。
- `git fetch origin` 后看上游是否有并行导入 PR 未合并——有则按 `AGENTS.md` 的「堆叠分支」叠上去。

### 1. `--dry-run` 预览

```bash
npm run import:book -- <输入路径> --slug <slug> --title "<书名>" --desc "<简介>" --dry-run
```

重点核对输出里的书名、slug、章节数、目标路径和可疑项。展示分类用可选 `--genre <key>` 直接指定（注册表：`docs/.vitepress/genres-registry.mjs`，写错 key 直接报错）；不传则先落 category 兜底分组，之后可在 `books.json` 手动补。**注册表原则上不再扩充：只有某主题攒到 3 本以上、且现有分类都装不下时才新增 `genre`**（确需新增时同步调大 `scripts/genres-registry.test.mjs` 里的上限）；放不进的书挂最接近的现有分类，细分主题用 `--tags "<标签1>,<标签2>"` 标注；作者用 `--author "<作者>"`（EPUB 不传时默认取 OPF 作者）。

### 2. 正式导入

```bash
npm run import:book -- <输入路径> --slug <slug> --title "<书名>" --desc "<简介>"
```

`--force` 只用于用户明确要求的替换。确认导入器更新了 `docs/books/<slug>/`、`books.json`、本地 `sidebar-generated.json`。

### 3. 导入后修整

- 残留扫描，每条命中都要修掉：

  ```bash
  rg -n "\[图片：|\[缺失资源：|缺失资源|图片未找到|text[0-9]+\.html|filepos" docs/books/<slug>
  ```

- 校验每个 Markdown 文件里的本地链接与图片引用都能解析（build 抓不全，`ignoreDeadLinks: true`）。
- EPUB 内链在最终文件名确定后改写为生成的 `.md` 链接；解析不了且不安全的直接移除，绝不留源 `.html` 链接或 `filepos` 锚点。
- 缺失图片从源复制补齐，或恢复 Markdown 图片语法。
- **缺字图片检查（仅 EPUB 源）**：`node scripts/fix-epub-glyph-images.mjs --slug <slug>` 是只读报告，列出夹在未结句正文之间的小图——多为字体缺字被做成图片、导入后句子被截断。有命中就逐处看图认字，再用 `--map <图片文件名>=<接回文字>` 预览，确认后加 `--write` 接回正文，并删掉脚本提示的已无引用图片。掘金小册源的示意图属正常，不需要跑。
- 章节重命名时手写整个 `index.md` 的 `## 目录` 块（顺序 + 显示文本）再跑 `npm run generate:sidebar`——见「已知坑」第 5 条。

### 4. 登记 README 表格行

导入器不写 README 表格行，这是唯一的手工步骤；没有它 `verify-import` 会 fail。按书的展示分类选表（技术小册 / 电子书 / 文章收藏），一行：书名、一句简介、`./docs/books/<slug>/` 链接。

### 5. 验证

```bash
rg -n "\[图片：|\[缺失资源：|缺失资源|图片未找到|text[0-9]+\.html|filepos" docs/books/<slug>   # 0 命中
node scripts/verify-import.mjs <slug>          # 全部 pass（秒级，默认不构建）
node --test scripts/import-book.test.mjs       # 改了导入器逻辑时必跑，并补聚焦测试
npm run audit:content -- <slug> <source.epub>  # 源 EPUB 还在手边时跑；0 缺失样本
npm run build                                  # 放后台；代码块语言降级警告不阻塞，退出成功即可
npm run check:deadlinks                        # 全站 0 死链
```

### 6. 提交与 PR

- `git status --short --branch` + `git diff --stat`：改动保持在导入边界内。
- 提交信息：`docs: 导入《书名》（slug）`。PR 写明 slug，确认 `books.json` 与 README 表格已更新，列出实际跑过的验证命令。

## 登记契约

- `books.json` 条目：稳定的小写 kebab-case `slug`、清晰的 `title`、一句 `desc`、正确的 `category`（`booklet`=Markdown 文件夹，`ebook`=EPUB，除非用户另有说明）；可选 `genre` 必须是注册表 key；可选 `author` 为非空字符串，可选 `tags` 为去空格、去重后的非空字符串数组（首页书架搜索会匹配它们）。`--force` 重新导入会整体替换该条目，`--genre` / `--author` / `--tags` 要一并带上。
- `docs/books/<slug>/index.md` + 数字编号章节文件（如 `01-开篇.md`），文件名可读有序。
- `index.md` 必须有 `## 目录` 块链接全部章节；`generate:sidebar`（prebuild 里跑）幂等刷新它，保留手写的显示文本与章节顺序——不要手改其中的章节链接。
- 章节页渲染为正常 VitePress Markdown（不是裸 EPUB HTML 片段）；保留有意义的标题让右侧页面大纲工作；不要在章节页禁用 `aside`（书的 `index.md` 可以 `aside: false`）。
- 所有本地图片必须在书目录内（通常 `_assets/` 或 `images/`）且能渲染。

## EPUB 转换规则

- 优先用 EPUB nav/NCX 标题，不用 spine 文件名。
- 一个 HTML spine 文件内含多个 TOC 锚点章节时，拆成多个编号 Markdown 文件。
- TOC 锚点在 HTML 里找不到时：不丢内容，整个 spine 文件导入为一章并记录警告。
- 标题、链接、图片 alt 里的 HTML 实体要解码。
- 生成的 Markdown 里绝不留源 `.html` 链接或 `filepos` 锚点。
- 改动 EPUB 解析、拆分、标题提取、资源映射、内链改写时，补 `scripts/import-book.test.mjs` 聚焦测试。

## 验收

导入完成的充要条件（一份清单）：

1. `docs/books/<slug>/index.md` 存在且链接全部章节；`node scripts/verify-import.mjs <slug>` 全部 pass。
2. `books.json` 与 README 表格包含新书；`sidebar-generated.json` 能解析 `/books/<slug>/`（自动生成，不需提交）。
3. 残留扫描 0 命中：无缺失资源占位、无解析不了的本地图片、无源 EPUB HTML 链接、无损坏的本地 Markdown 链接。
4. EPUB 导入时 `npm run audit:content -- <slug> <source.epub>` 0 缺失样本。
5. 改了导入器代码时 `node --test scripts/import-book.test.mjs` 通过。
6. `npm run check:deadlinks` 全站 0 死链；`npm run build` 通过。
7. 边界外零改动：已有书与站点共享行为未被触碰。

## 已知坑

1. **中文书名必须显式传 `--slug`**（拼音或英文）：zlib 等来源的 OPF 标题常是一长串营销文案，`--title` 和 `--desc` 也要同时给。
2. **Git Bash 下给 Node 传路径用 `C:/...`，不要 `/c/...`**（Node 会解析错）；很长的中文文件名先 `cp` 到短路径临时目录再导入。
3. **中文文件名的批量处理用 `grep -rlZ ... | xargs -0`**：`$(grep -rl ...)` 会因编码出错。
4. **README 表格行是唯一手工步骤**：导入器不写它，缺了 `verify-import` 会 fail。按书的展示分类选表（技术小册 / 电子书 / 文章收藏）。
5. **导入后重命名章节文件时**，`generate:sidebar` 会把改名后的文件追加到 `index.md` 目录块末尾。正确做法：手写整个 `## 目录` 块（顺序 + 显示文本），之后它就是幂等的；目录块里的显示文本就是侧边栏文字。
6. **`verify-import` 默认不构建**（秒级，只做结构自检），需要旧行为加 `--build`；全站 build 单独跑一次即可。结果形状是 `{ check, status: 'pass' | 'fail' }`。
7. **`audit:content` 要在源 EPUB 还在手边时跑**。已知误报与处理：
   - 脚注锚点解析不了时导入器会生成 `[[N]](./同一章.md)`，audit 的链接剥离正则处理不了嵌套括号，于是报缺样本。修法是在受影响文件上执行 `sed -E -i 's/\[\[([0-9]+)\]\]\(\.\/[^)]+\)/[\1]/g'`，变成纯 `[N]` 后渲染正常、audit 通过。
   - 书内嵌的目录页（如 `01-目录.md`）里链接文本也算源可见文本：修目录页只能改 href、不能删行；分篇行指向的分篇页没被导入时，把 href 改指向该分篇正文实际所在的章节。
   - 空壳分篇页（源 EPUB 把「卷名 + 第一章」放同一文件，锚点拆分后标题段为空）是老书普遍现象，正文在下一章、没有内容丢失；新导入的书可以直接删文件，老书是否统一处理要问用户。
   - 已知基线：`wanli-shiwunian` 在 main 上 audit 本身就不过（脚注样本缺失、总量 +12%），不是新导入造成的。
8. **源书完全没有章节标记**（例如整本一个文件）时，先问用户是否接受按累计字数在段落边界均分，不要自行决定。
9. **`scripts/fix-epub-prose.mjs <slug>` 与 `normalizeProseBlocks` 只适用于散文类 EPUB**：掘金类技术书里有意为之的缩进代码块不能跑它。
10. **zlib 转制 EPUB 需要人工的残留情形**：NCX 标签全是「未知」、标签被截断、多作品合集（显示文本里加作品名）。
11. **EPUB 打不开 / 导入失败的常见原因**：有 DRM 或加密；ZIP 使用了 data descriptor（导入器不兼容）；缺标准 OPF 元数据或阅读顺序；文件损坏。先用常规 EPUB 工具重新导出或重新打包再试。
