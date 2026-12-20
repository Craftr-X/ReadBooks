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
- README「内容目录」表格行由导入器自动写入（按展示分类选表，重复导入更新原行），不需要手工补行。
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

重点核对输出里的书名、slug、章节数、目标路径、README 表格和可疑项。展示分类用可选 `--genre <key>` 直接指定（注册表：`docs/.vitepress/genres-registry.mjs`，写错 key 直接报错）；不传则先落 category 兜底分组，之后可在 `books.json` 手动补。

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
- 章节重命名时手写整个 `index.md` 的 `## 目录` 块（顺序 + 显示文本）再跑 `npm run generate:sidebar`——见「已知坑」第 5 条。

### 4. 确认 README 表格行（导入器自动写入）

导入器把这本书登记进 README「内容目录」对应的表，口径与站点导航一致：有合法 `genre` 按 genre 归类（group 侧进「技术小册」/ top 侧进「电子书」/ link 侧进「文章收藏」），否则按来源（EPUB → 电子书，Markdown 文件夹 → 技术小册）。同一 slug 重复导入会更新原行；换了分类会整行挪到新表。

只需确认两件事：预览小票里的 `- README 表格：…` 符合预期；`verify-import` 的 `README.md contains slug` 通过。导入器找不到对应表标题时只告警不写，只有这时才需要手动补行。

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

## 入口二：本地导入按钮（给人用）

`npm run dev` 后，页面右下角有「导入电子书」悬浮按钮。它只在本机开发时存在（线上站点与 `npm run build` 不包含；`npm run preview` 时 serve 钩子不生效），背后跑的是同一条导入命令，所以结果与 CLI 完全一致。

- 流程：选 EPUB → 填 slug / 书名 / 简介 / 展示分类 →「预览」（即 `--dry-run`，零写入）→ 预览通过才能「确认导入」；改了任何字段预览作废。书名预填为文件名；slug 由文件名转成拼音短名（中文、英文、中英混合都给）；简介优先用 EPUB 自带简介，没有则填「作者：作者名」，都没有就留空。三项都可以再改。
- 导入后自动跑五项快校验：结构自检、内容对账（只告警不拦截，有已知误报）、全站死链、新书格式、残留扫描。有红项先修再提交；「深度校验」会完整构建一次。
- 不做 git 写操作：结果区列出建分支、提交、推送、发 PR 的命令，点一下复制，由人手动执行（适用于 bash / Git Bash）。
- 覆盖已有书比 CLI 多一道守卫：旧书目录、`books.json`、`README.md` 有未提交改动时拒绝覆盖。先提交，或用 `git stash` 收起改动（只 `git add` 不算）再重试。
- 导航和侧边栏要点「重启开发服务器」才出现新书。按钮会改插件源文件的 mtime，走 VitePress 配置依赖重建（不是 Vite 的 `server.restart()`）；成功后页面自动刷新并清空面板，先看完结果、复制好命令再重启。点下去后面板显示「正在重启，页面会自动刷新」；15 秒内没刷新会提示查看终端，Ctrl+C 后重新 `npm run dev`。
- agent 做批量或无人值守导入时用 CLI，不要去点浏览器里的按钮。

## 登记契约

- `books.json` 条目：稳定的小写 kebab-case `slug`、清晰的 `title`、一句 `desc`、正确的 `category`（`booklet`=Markdown 文件夹，`ebook`=EPUB，除非用户另有说明）；可选 `genre` 必须是注册表 key。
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
4. **README 表格行由导入器自动写入**（`upsertReadmeRow`，按 genre / 来源选表，重复导入更新原行）。导入后手动改了某本书的 `genre`，要把它的 README 行挪到对应的表，否则表格与导航不一致。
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
12. **经符号链接路径调用脚本会静默 no-op**：脚本入口守卫比较的是 `import.meta.url` 的真实路径，而 `process.argv[1]` 不解符号链接。macOS 的 tmpdir、`/tmp` 都是符号链接，从这类路径运行 `import-book.mjs` 会 exit 0、零输出、什么都不做。在测试或临时目录里 spawn 脚本时，一律用 `realpathSync` 之后的路径。
13. **本地导入按钮只在本机可用**：`npm run dev -- --host` 开到局域网时它会自动消失（接口只接受本机同源请求）。排查按钮问题看 dev server 终端与浏览器 console 里带 `[dev-import]` 前缀的日志。
