# AGENTS.md

面向 agent 的仓库常驻规范，所有 harness（ZCode / Codex / Claude Code 等）以本文件为单一事实源，不要在其它副本追加规则。内容操作的完整流程在 `.agents/skills/` 下的各 skill 里。

## 项目速览

- VitePress 在线阅读站。`docs/` 是站点源码目录：首页 `docs/index.md`，书籍在 `docs/books/<slug>/`（每本书一个 `index.md` + 编号章节文件），配置与主题在 `docs/.vitepress/`，静态资源在 `docs/public/`，辅助脚本在 `scripts/`。
- `books.json` 是唯一书籍注册表。`category` 只表示来源类型（`booklet`=Markdown 文件夹 / `ebook`=EPUB）；展示分组由可选的 `genre` 决定，注册表在 `docs/.vitepress/genres-registry.mjs`。
- `sidebar-generated.json` 与 `content-stats.json` 是 prebuild 生成的 gitignore 产物：不手改、不提交。`sidebar-generated.json` 缺失时 `config.mts` 会兜底重建。
- `dist/`、依赖、缓存、日志、IDE 文件不手动编辑、不入库。
- 本地「导入电子书」按钮只在 `npm run dev` 时存在（插件 `apply: 'serve'`），线上构建不加载，预览时钩子不生效；代码位置与回滚见「本地导入按钮（dev-only）」。

## 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动 VitePress dev server；页面右下角带本地「导入电子书」按钮（仅本机可用）。 |
| `npm run build` | 先跑 prebuild（重建 `sidebar-generated.json` 与 `content-stats.json`）再构建到 `dist/`，不修改源 Markdown。本地约 6 分钟，放后台跑。 |
| `npm run preview` | 本地预览构建产物。 |
| `npm run generate:sidebar` | 内容结构变化后重建 `sidebar-generated.json`，并幂等刷新各书 `index.md` 的目录块。 |
| `npm run import:book -- <源> --slug <slug> --title "<书名>" --desc "<简介>"` | 导入 Markdown 文件夹或 EPUB；完整流程见 skill `local-book-import`。 |
| `npm run import:article -- --url <url>` | 收录单篇文章到「文章收藏」；知乎等防抓站用 `--markdown`（见 skill `article-link-import`）。 |
| `npm run remove:book -- --find <关键词>` | 下架书籍：先 `--find` 定位 slug，再 `--dry-run` 预览（见 skill `book-removal`）。 |
| `npm run check:deadlinks` | 扫 `docs/` 下全部内部 Markdown 链接与图片引用；外部 http(s) 链接不检查。 |
| `npm run audit:content -- <slug> <source.epub>` | EPUB 源与导入正文对账（总量 + 逐 spine 抽样），证明没有内容被静默丢弃；源 EPUB 还在手边时跑。 |
| `npm run lint` | markdownlint-cli2 全站格式检查（CI 跑）；EPUB/掘金书源的结构性规则刻意关闭。 |
| `npm run lint:fix` | 自动修格式（行尾空格、空行、末尾换行）。独立运行，不接进构建流程。 |
| `npm test` | Node 内置测试套件（`node --test scripts/*.test.mjs`）。 |
| `node scripts/verify-import.mjs <slug>` | 单书导入后自检，默认只做结构检查不构建（`--build` 才构建），输出 pass/fail JSON。 |

## 硬规则

### 分支与提交

- 从 `main` 拉 `feat|fix|docs|chore/xxx` 分支，绝不直接提交 `main`。提交信息用 Conventional Commit 前缀（`docs:` / `fix:` / `feat:` / `chore:`）+ 中文主题行。
- PR 写清改动、列出实际跑过的验证命令、能关联就关联 issue；站点或主题的可见变化附截图；涉及书时写明 slug。
- 不提交私有源书、凭据、本地日志、`dist/`。Giscus 与 GitHub Pages 是仓库级配置，没有明确的部署理由不要动。

### 并行会话

- 动手前先看 `git status --short --branch` 与当前分支；`git add` / `git commit` 前再跑一次 `git branch --show-current` 确认。
- 工作树有别人的未提交改动、或分支被切走时，不要切分支——改用 `git worktree`，或停下告知用户。

### 内容操作的范围边界

- 一次只动一个 slug。一次正常导入/下架只应改 `docs/books/<slug>/`、`books.json`、`README.md`，以及确有必要时的少量脚本/测试。
- 不改其它书、站点主题、VitePress 配置、部署、评论、搜索、`dist/`。
- 覆盖已有 `docs/books/<slug>/` 必须用户明确要求，并显式加 `--force`。
- README「内容目录」表格行由导入器自动写入、由下架脚本按同一口径删除。手动改了某本书的 `genre` 后，要把它的 README 行挪到对应的表。

### docs/ 下的每个 .md 都会发布到公网

- 内部文档不要放进 `docs/`；`docs/plans/`、`docs/superpowers/` 已通过 `config.mts` 的 `srcExclude` 排除，新增内部目录要同步加排除。

### 部署

- push 到 `main` 后由 `.github/workflows/deploy.yml` 构建并做 gh-pages 增量发布；用线上首页的 `app.*.js` 指纹校验是否生效。
- 仓库 Pages 的 Source 是 **Deploy from a branch（分支 `gh-pages`、目录 `/`）**，不要切回 GitHub Actions 源——那是 2026-11 为绕开 syncing_files 卡死切换的（PR #55），切回去发布会断。

### CI

- 只在 `pull_request` 事件触发，顺序：lint → build → check:deadlinks → test。
- 判断 CI 用 `gh run list --branch <分支>` / `gh run watch <id> --exit-status`，不要用 `gh pr checks --watch`——PR 刚建、还没有 run 时它会以 exit 0 假绿。

## 内容操作入口

### 导入技术小册 / EPUB

用户给本地小册/EPUB 要求上架时用。完整流程读 skill `local-book-import`（`.agents/skills/local-book-import/SKILL.md`）。最关键两条：显式传 `--slug`（小写 kebab-case）；先 `--dry-run` 预览再正式导入。

### 本地导入按钮（dev-only）

给人用的第二个导入入口：`npm run dev` 后页面右下角的「导入电子书」。只收 EPUB，背后跑的是同一条 `import-book.mjs`（预览即 `--dry-run`），导入后自动跑快校验；不做 git 写操作，只列出下一步命令供复制。选完文件后会按文件名预填书名和拼音 slug，并按 EPUB 简介或作者预填简介，仍可手改。agent 批量操作仍用 CLI。

- 代码：插件 `docs/.vitepress/dev-import/index.mjs`（在 `config.mts` 的 `vite.plugins` 注册）、界面 `docs/.vitepress/dev-import/client.js` + `ImportPanel.vue`、接口与编排 `scripts/import-workflow.mjs`。
- 线上零变化：插件 `apply: 'serve'`，`npm run build` 不加载；`npm run preview` 时 serve 钩子不生效。改这些文件后，构建完要确认 `grep -rlE "\.vitepress/dev-import|__dev-import|导入电子书" dist/` 零命中。
- 只接受本机请求（回环地址 + 本机 Host + 同源 Origin）；`npm run dev -- --host` 开到局域网时按钮自动消失。
- 覆盖已有书比 CLI 多一道守卫：旧书目录、`books.json`、`README.md` 有未提交改动就拒绝覆盖（恢复只能靠 git 历史）。先提交，或用 `git stash` 收起改动（只 `git add` 不算）。
- 「重启开发服务器」不调用 Vite 的 `server.restart()`，而是改插件自身源文件的 mtime，走 VitePress 的配置依赖重建；成功后页面自动刷新、面板清空。
- 排障：dev server 终端与浏览器 console 里相关日志都带 `[dev-import]` 前缀；接口不可用时按钮不渲染并告警。重启 15 秒内页面没刷新时，面板会提示看终端并重新 `npm run dev`。
- 回滚：从 `config.mts` 的 `vite.plugins` 去掉 `devImport()` 一行，按钮与接口即完全停用。

### 收录单篇文章

用户发文章链接（知乎/公众号/掘金/博客）时用。完整流程读 skill `article-link-import`。合辑 slug 固定 `articles`；防抓站走浏览器 DOM 抽取，不依赖页面「复制」按钮。

### 下架一本书

用户要求删除/下架某本书时用。完整流程读 skill `book-removal`（`.agents/skills/book-removal/SKILL.md`）。绝不猜 slug：`npm run remove:book -- --find <关键词>` 定位，`--dry-run` 预览给用户确认后再删。

### 堆叠分支（并行导入 PR）

上一个导入 PR 未合并时，从它上面叠新分支而不是从 `main`——每次导入都改 `books.json` / `README.md` 尾部，从 `main` 拉必然冲突。上游 squash 合并后 git 认不出已合并的旧提交（squash 产生新 SHA），会在同一批文件上报幻影冲突：用 `git rebase --onto origin/main <stacked-parent-commit> <branch>` 只重放新书的提交，核对 `books.json` / `README.md` 后 `--force-with-lease` 推送。

## PR 前验证门

按序跑，全绿才算完：

1. `npm run lint`
2. `npm run build`（慢，放后台）
3. `npm run check:deadlinks`
4. `npm test`

`ignoreDeadLinks: true`，build 通过不代表链接没问题——死链必须靠 check:deadlinks 兜底。改了导入/规范化逻辑时，补聚焦测试并跑对应的 `node --test scripts/<file>.test.mjs`。

## 代码约定

- 两空格缩进（JS/TS/Vue/JSON 及 Markdown 邻接配置）。
- 脚本用 ESM `.mjs` + Node 内置模块；共享工具函数放 `scripts/content-utils.mjs`，不要在各脚本里重复实现。
- 测试用 `node:test` + `node:assert/strict`，参照 `scripts/import-book.test.mjs`。
- 测试里 spawn 仓库脚本时，临时目录要取真实路径（`realpathSync(mkdtempSync(...))`）：macOS 的 tmpdir 是符号链接，脚本的入口守卫比较的是 `import.meta.url` 的真实路径，经符号链接路径调用会静默跳过主逻辑并 exit 0。
- `config.mts` 级联 import 到的文件都是 VitePress 的配置依赖，一改就重启 dev server；需要在那条链上引用脚本时用动态 `import()`，且路径必须是非字面量（变量或表达式），字面量 `import('./x.mjs')` 仍会被打进配置包（见 `scripts/import-workflow.mjs`）。
- Markdown 文件名可读且有序（如 `01-开篇.md`）；书 slug 小写 kebab-case；中文标点与标题保持原样。
