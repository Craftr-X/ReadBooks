# CraftX Books

[![VitePress](https://img.shields.io/badge/VitePress-1.6.4-646cff?logo=vite&logoColor=white)](https://vitepress.dev/)
[![GitHub Pages](https://img.shields.io/badge/Deploy-GitHub%20Pages-222?logo=github)](https://github.com/Craftr-X/ReadBooks/actions)

CraftX Books 是一个基于 VitePress 构建的在线阅读站点，发布到 GitHub Pages。站点聚合技术小册、EPUB 转 Markdown 的电子书，以及随手收录的短文「文章收藏」，支持在线阅读、目录导航、本地搜索、深浅色主题切换和章节评论讨论，适合沉浸式阅读与系统化学习。

> 仓库地址：<https://github.com/Craftr-X/ReadBooks>

## ✨ 主要特性

- 📚 技术小册与电子书在线阅读：所有内容统一放在 `docs/books/` 下，按目录生成阅读路径。
- 🧭 自动化导航：顶部导航固定为「首页｜技术小册｜电子书｜文章收藏｜统计」，技术小册与电子书各收拢为一个下拉（按 genre 分组、每组最多 3 本，超出时给「查看全部」直达首页书架的对应筛选）；侧边栏与页面目录提供清晰的章节浏览体验。
- 🗂️ 内容分类：`books.json` 使用 `category` 区分 `booklet` 技术小册和 `ebook` 电子书（来源类型，导入/校验依赖）；可选的 `genre` 字段决定展示分类（AI 与智能体 / 前端与调试 / 文学小说 / 历史人文等，注册表见 `docs/.vitepress/genres.ts`），顶部导航与首页分区按 `genre` 自动分组，缺省时按 `category` 兜底。
- 🔎 本地搜索：使用 VitePress 内置 local search，支持站内内容检索。
- 💬 评论讨论：章节页接入 Giscus，基于 GitHub Discussions 承载读者交流。
- 🌓 主题切换：沿用 VitePress 深色/浅色模式，评论主题跟随系统偏好。
- 🔤 字号调节：章节页右下角 A−/A+ 浮动控件（14–22px），localStorage 持久化，点击中间数字恢复默认。
- 📊 阅读进度：章节顶栏进度条、预计阅读时长、书籍目录页进度；数据存 localStorage，无后端。
- 📖 最近在读：首页展示最近在读的最多 4 本书（复用章节阅读进度数据），卡片带本章进度与全书进度，一键回到上次位置；无记录时不显示。
- 🗃️ 首页书架：全部书籍按「技术小册 / 电子书 / 文章收藏」分区、按 genre 分组展示；支持分区与分类筛选、书名/简介即时搜索、「最近在读优先 / 篇幅长短」排序，筛选状态同步到 URL 可直接分享；每张卡片显示章节数、预计时长与已读百分比。
- ⭐ 本地收藏：书籍卡片右上角星标收藏（存 localStorage，无后端），「我的收藏」分区一键查看。
- 📈 站点统计：独立 `/stats/` 页汇总各展示分类书籍数量、章节总数与预计阅读时长；顶部导航「统计」与首页底部均有入口。
- 🧩 内容预处理：花括号转义与缺失资源占位卡在构建渲染阶段处理，构建不修改源 Markdown。
- 🚀 自动部署：推送到 `main` 分支后通过 GitHub Actions 构建并发布到 GitHub Pages（增量发布 + 构建确定性）。

## 📖 内容目录

以下顺序与站点导航配置保持一致。

### 技术小册

| 小册 | 简介 | 阅读链接 |
| --- | --- | --- |
| Claude Code 企业级全链路开发实战 | 一个人用 Claude Code 造一个简版 Dify | [开始阅读](./docs/books/claude-code-dev/) |
| Claude Code 企业级老项目改造实战 | 用 AI 重构遗留代码的实战指南 | [开始阅读](./docs/books/claude-code-legacy/) |
| MySQL 是怎样运行的 | 从根儿上理解 MySQL | [开始阅读](./docs/books/mysql-running/) |
| TypeScript 入门教程 | 从 JavaScript 到 TypeScript 的第一步 | [开始阅读](./docs/books/typescript-intro/) |
| TypeScript 全面进阶指南 | 深入理解 TypeScript 类型系统 | [开始阅读](./docs/books/typescript-advanced/) |
| 从 0 打造通用型低代码产品 | 低代码平台架构与实现 | [开始阅读](./docs/books/low-code-platform/) |
| 从 0 到 1 实现一套 CI/CD 流程 | Jenkins + Kubernetes 持续集成部署 | [开始阅读](./docs/books/cicd-guide/) |
| 说透 Redis 7 | 深度解析 Redis 核心原理与实战 | [开始阅读](./docs/books/redis7/) |
| 你不知道的 Chrome 调试技巧 | 提升前端调试效率的实用技巧 | [开始阅读](./docs/books/chrome-devtools/) |
| 开发者必备的 Docker 实践指南 | 容器化技术从入门到实践 | [开始阅读](./docs/books/docker-guide/) |
| 程序员的必修课 | 计算机基础与编程素养 | [开始阅读](./docs/books/programmer-essential/) |
| 程序员职业小白书 | 如何规划和经营你的职业 | [开始阅读](./docs/books/career-guide/) |
| 微信小程序开发入门 | 从 0 到 1 实现天气小程序 | [开始阅读](./docs/books/wechat-miniprogram/) |
| 从0开始构建AgentHarness | 从零开始构建 Agent Harness 的完整指南 | [开始阅读](./docs/books/build-agent-harness/) |
| AI 大模型之美 | 大语言模型与生成式 AI 应用实战 | [开始阅读](./docs/books/ai-model-beauty/) |
| 技术人求职指南 | 技术人求职全流程指南，从市场认知到入职抉择 | [开始阅读](./docs/books/technology-career-guide/) |

### 电子书

| 电子书 | 简介 | 阅读链接 |
| --- | --- | --- |
| 小狗钱钱 | 博多·舍费尔财商教育童话 | [开始阅读](./docs/books/money-dog/) |
| 富爸爸穷爸爸 | 全球最佳财商教育系列 | [开始阅读](./docs/books/rich-dad-poor-dad/) |
| 认知觉醒 | 开启自我改变的原动力 | [开始阅读](./docs/books/renzhi-juexing/) |
| 认知驱动 | 《认知觉醒》姊妹篇，有效行动，用实践创造可控人生 | [开始阅读](./docs/books/renzhi-qudong/) |
| 学会提问 | 批判性思维入门经典，原书第12版 | [开始阅读](./docs/books/xuehui-tiwen/) |
| 乡土中国（修订本） | 费孝通社会学经典，中国乡土社会结构与文化深层解读 | [开始阅读](./docs/books/xiangtu-zhongguo/) |
| 疾病原理 | 中医基础理论与疾病成因解析 | [开始阅读](./docs/books/jibing-yuanli/) |
| 无悔追踪 | 作者：张策 | [开始阅读](./docs/books/wuhui-zhuizong/) |
| 以日为鉴 | 借鉴日本“失去的三十年”在就业、学历、医疗、出海等领域的经验教训，写给普通人的经济衰退期生存与抉择指南 | [开始阅读](./docs/books/yi-ri-wei-jian/) |
| 明朝那些事儿 | 当年明月著，以通俗幽默的笔法全景讲述明朝三百年兴衰 | [开始阅读](./docs/books/mingchao-naxieshier/) |
| 我所理解的生活 | 韩寒杂文集，谈国事、世事、成长与自己的生活态度 | [开始阅读](./docs/books/wosuo-lijie-de-shenghuo/) |
| 三重门 | 韩寒长篇小说处女作，少年林雨翔的校园与成长故事 | [开始阅读](./docs/books/sanzhongmen/) |
| 1988：我想和这个世界谈谈 | 韩寒公路小说，一场旅行中照见时代与人心 | [开始阅读](./docs/books/1988/) |
| 幸福的方法 | 哈佛大学最受欢迎的幸福课，泰勒·本-沙哈尔谈如何获得快乐与意义兼具的幸福人生 | [开始阅读](./docs/books/xingfu-de-fangfa/) |
| 一座城池 | 韩寒长篇小说，两个青年在一座陌生城市里的荒诞漂泊 | [开始阅读](./docs/books/yizuo-chengchi/) |
| 他的国 | 韩寒长篇小说，小镇青年左小龙与他的"国"的寓言 | [开始阅读](./docs/books/ta-de-guo/) |
| 时代三部曲 | 王小波经典套装，《黄金时代》《白银时代》《青铜时代》三部曲 | [开始阅读](./docs/books/shidai-sanbuqu/) |
| 云中人 | 路内首部悬疑推理长篇，《少年巴比伦》作者的暗黑校园迷案 | [开始阅读](./docs/books/yun-zhong-ren/) |
| 万历十五年 | 黄仁宇经典史学著作，以万历朝为切面剖析明代政治制度与社会运行逻辑 | [开始阅读](./docs/books/wanli-shiwunian/) |
| 如何避免孤独终老 | 行为科学家洛根·尤里的寻爱指南：用科学方法避开择偶陷阱，找到并留住真爱 | [开始阅读](./docs/books/how-to-not-die-alone/) |
| 关系的重建 | 成人依恋科学经典：读懂自己与伴侣的依恋风格，重建亲密关系 | [开始阅读](./docs/books/attached/) |
| 下流社会：一个新社会阶层的出现 | 三浦展社会观察经典：日本中产阶层分化为"上流"与"下流"的现实警示 | [开始阅读](./docs/books/xialiu-shehui/) |
| 被讨厌的勇气："自我启发之父"阿德勒的哲学课 | 岸见一郎、古贺史健对话体呈现阿德勒心理学：一切烦恼皆来自人际关系，获得被讨厌的勇气 | [开始阅读](./docs/books/bei-taoyan-de-yongqi/) |
| 非暴力沟通 | 马歇尔·卢森堡经典之作：观察、感受、需要、请求四要素，让爱与理解融入生活 | [开始阅读](./docs/books/feibaoli-goutong/) |
| 经营未来 | 韩国前总统李明博自传：从贫困少年到现代集团CEO、首尔市长、总统的成长与经营人生 | [开始阅读](./docs/books/jingying-weilai/) |
| 置身事内：中国政府与经济发展 | 兰小欢：从微观机制到宏观现象，解读中国政府在经济发展中的角色 | [开始阅读](./docs/books/zhishen-shinei/) |
| 军绅政权：近代中国的军阀时期 | 陈志让著。北洋军阀史研究的经典著作，分析军绅政权的形成及军阀时期社会的变迁，讨论政治的离心力、派系斗争、宪法与传统、财政与军费等问题 | [开始阅读](./docs/books/junshen-zhengquan/) |
| 中国近代史（彩图增订本） | 蒋廷黻著。以近代化为主线，讲述鸦片战争以来近百年中国应对西方冲击、探索民族复兴的历程；中华书局彩图增订本，附九篇史学专论与彩色历史图片 | [开始阅读](./docs/books/zhongguo-jindaishi/) |
| 辛亥：摇晃的中国 | 张鸣著。以大历史和小历史相结合的笔法，从武昌起义前后的关键人物、政治博弈、社会百态与经济运作切入，全景还原1911年辛亥革命前后摇晃的中国 | [开始阅读](./docs/books/xinhai-yaohuang-de-zhongguo/) |

### 文章收藏

| 合辑 | 简介 | 阅读链接 |
| --- | --- | --- |
| 文章收藏 | 知乎等平台看到的好文章，随手收录 | [开始阅读](./docs/books/articles/) |

**收录流程**：

- **推荐（发链接即可）**：把原文 URL 发给 Agent；Agent 按 `.agents/skills/article-link-import/SKILL.md` 抽取正文（开放站自动抓；知乎/公众号走浏览器 DOM，不依赖页面「复制」；长图则转写），再执行：

  ```bash
  npm run import:article -- --markdown ./draft.md --url "<原文url>" --title "<标题>" --author "<作者>"
  ```

  开放站点也可直接：`npm run import:article -- --url "<url>"`。
- 文件名 `NN-短标题.md` 编号递增；文首引用块含来源链接 / 作者 / 收录日期；`## 目录` 由脚本追加（`generate:sidebar` 幂等对齐）。
- 栏目 genre 为 `nav: link`（独立顶级直达，不计入技术小册/电子书分区）。

## 🚀 快速开始

环境要求：

- Node.js 20 或更高版本
- npm

安装依赖：

```bash
npm install
```

启动开发服务器：

```bash
npm run dev
```

构建静态站点：

```bash
npm run build
```

预览构建结果：

```bash
npm run preview
```

## 💬 评论功能说明

评论组件位于：

```text
docs/.vitepress/theme/components/BookComment.vue
```

当前使用 Giscus，并绑定到以下 GitHub 仓库与 Discussions 分类：

```text
repo: Craftr-X/ReadBooks
category: Announcements
mapping: specific
term: <base 标签 + 解码后的逻辑路径>
theme: preferred_color_scheme
lang: zh-CN
```

示例：`base='/ReadBooks/'` 且页面为 `/books/money-dog/26-童话与理财` 时，term 为 `ReadBooks/books/money-dog/26-童话与理财`。不用 `pathname` 映射，是因为浏览器对中文路径会百分号编码，Discussion 标题会变成乱码。

评论默认在普通章节页渲染，首页、页面型内容以及各小册首页不会显示评论区。评论能力依赖目标仓库开启 GitHub Discussions，并正确安装或启用 Giscus。

> ⚠️ **改仓库名/域名/章节文件名时务必同步迁移评论**：匹配键是组件算出的 `term`（含 VitePress `base` 标签 + 解码路径）。base 或章节路径一旦变化，新 term 和旧 discussion 标题对不上，评论区会整体变空（**评论数据并未丢失**，仍在仓库的 Discussions 里）。恢复方式：把对应 discussion 标题改成新 term 即可。本仓库曾两次迁移：`Craftx-books.github.io` → `ReadBooks` 改名前缀；以及从「编码 pathname」切到「解码 term」时，把相关 discussion 标题改为中文解码形式。

## 🖼️ 页面截图

> 网站地址：<https://craftr-x.github.io/ReadBooks/>

![screenshot](./docs/public/index.png)

## 🧱 技术栈

- VitePress `^1.6.4`
- Vue 3 / VitePress 默认主题扩展
- Markdown 内容体系
- Giscus + GitHub Discussions
- GitHub Actions
- GitHub Pages
- Node.js 20

## 📁 项目结构

```text
.
├── docs/                         # VitePress 文档站点源码
│   ├── .vitepress/               # VitePress 配置、主题和组件
│   ├── books/                    # 技术小册、电子书与文章收藏正文
│   ├── stats/                    # 站点统计页
│   ├── plans/                    # 内部规划文档（不发布，srcExclude 排除）
│   ├── superpowers/              # 内部设计文档（不发布，srcExclude 排除）
│   ├── public/                   # 静态资源
│   └── index.md                  # 首页入口
├── .agents/skills/               # 项目 skill：agent 内容操作流程（ZCode / Codex 共享）
├── scripts/                      # 导入、校验、构建辅助脚本
├── books.json                    # 书籍注册表（唯一事实源）
├── AGENTS.md                     # agent 常驻规范（单一事实源）
├── sidebar-generated.json        # 侧边栏配置（gitignore，构建期生成）
├── content-stats.json            # 内容统计（gitignore，构建期生成）
├── package.json                  # npm 脚本与依赖
└── .github/workflows/            # CI 校验 + GitHub Pages 部署
```

根目录下的原始中文书籍文件夹只作为本地素材保留，已经在 `.gitignore` 中排除，不会随站点源码提交。

## 🛠️ 构建说明

`npm run build` 会先执行 `prebuild`，生成两份构建期产物（均已 gitignore，不入库）：

- `sidebar-generated.json` — 各书左侧章节目录
- `content-stats.json` — 首页统计卡片数据

构建本身是纯产出函数，**不会修改源 Markdown 文件**。历史上曾有的两处就地改写已迁移：

- **花括号转义**（防 VitePress 把正文 `{{ }}` 当 Vue 模板）→ 迁移到 `docs/.vitepress/config.mts` 的运行时 markdown-it 转换。
- **缺失资源占位**（把指向不存在文件的 `![](path)` 改写为占位文本）→ 改为按需修复命令 `npm run fix:missing-assets`，主要在导入新书后运行；配套的占位卡片渲染仍在运行时由 `config.mts` 完成。

最终产物输出到 `dist/`。构建过程中可能出现代码块语言名降级警告，例如部分 Markdown 使用了不标准的语言标识。这类警告不影响站点发布。

## 🧹 Markdown Lint

全站 Markdown 通过 [markdownlint-cli2](https://github.com/DavidAnson/markdownlint-cli2) 检查纯格式问题。CI 会在每次 PR 自动执行 `npm run lint`。

```bash
npm run lint       # 检查全站 Markdown 格式（CI 使用）
npm run lint:fix   # 自动修复可修复的格式问题（行尾空格、空行、换行等）
```

配置在 [`.markdownlint-cli2.yaml`](./.markdownlint-cli2.yaml)，遵循「只管纯格式、不碰结构和内容」的原则：

- **保留开启**：行尾空格、多余空行、标题/列表/代码块前后空行、文件结尾换行、硬 tab 等机械格式规则。
- **关闭的结构性规则**：MD001（标题跳级）、MD025（多 H1）、MD041（首行须 H1）—— 中文小册源（EPUB/掘金）的标题结构已定，章节标题由文件名承载。
- **关闭的内容治理类规则**：见下方 TODO。

lint 与构建隔离：`npm run lint:fix` 会就地修改源 Markdown，应在本地独立运行后再提交；`npm run fix:missing-assets` 同理（仅导入新书后按需运行）。`prebuild` 只生成 JSON 产物，不触碰源文件。

### 待治理的内容问题（未纳入 lint）

以下问题属于书源内容残留，无法机械修复，已记为 TODO，留待后续梯队单独治理：

- **代码块缺语言标识**（MD040）：✅ 已由 `scripts/fix-codeblock-lang.mjs` 按内容推断批量补全（813→1），VitePress 语法高亮已启用。
- **图片缺 alt 文本**（MD045，保持关闭）：不计划全量补全（2026-12-26 决策）。装饰图、栏目图标与技术截图保持空 alt，读屏软件会自动跳过；真正需要修的是"缺字图片"——EPUB 把字体缺的生僻字做成图片、导入后句子被截断，按书用 `scripts/fix-epub-glyph-images.mjs` 接回正文（已完成 wanli-shiwunian，待处理 xiangtu-zhongguo）。需要数字时用 `docs/superpowers/specs/image-alt-sop.md` 里的统计命令现算。
- **裸 HTML / 坏链接**：MD042 空链接死链已清零（FAQ 中 pnpm 官网单例已修）。掘金源 `<p align=center><img></p>` 居中图片（121 处 / 39 文件）功能正常、图片为外链，改动 `<img>` 结构有访问风险，**暂不治理**；MD053 未用引用定义为少量残留。代码块内 `<div>`/`<table>` 等系教程示例，属合法内容不计。
- **标题风格/重复**：书源评论区的 `----` 分隔线（MD003 误报）、不同章节同名小标题（MD024）等结构特性，已关闭对应规则。

## 🚢 GitHub Pages 部署

PR 合入前，CI（`.github/workflows/ci.yml`）会按顺序跑：`npm run lint` → `npm run build` → `npm run check:deadlinks` → `npm test`。

推送到 `main` 后，部署流程（`.github/workflows/deploy.yml`）会构建静态站并以 **gh-pages 增量发布**（仅推变化文件；本地搜索索引经确定性规范化，避免无改动时全站重写）。概要步骤：

1. 安装 Node.js 24（与 CI 一致），执行 `npm ci`
2. 执行 `npm run build`（含 `prebuild` 生成侧边栏与统计）
3. 将 `dist/` 增量同步到 `gh-pages` 并发布到 GitHub Pages
4. 用线上首页的 `app.*.js` 指纹校验部署是否生效（失败时自动重试）

首次部署或排查时，到仓库确认：`Settings -> Pages` 的 Source 必须是 **Deploy from a branch**（分支 `gh-pages`、目录 `/`）。这是 2026-11 为绕开 Actions 部署通道 syncing_files 卡死而切换的方案（PR #55），不要切回 GitHub Actions 源，否则发布会断。站点地址以 Pages 页面显示的 URL 为准。

## 🔧 维护说明

- 修改首页：`docs/index.md`
- 修改主题样式：`docs/.vitepress/theme/custom.css`
- 修改 VitePress 配置：`docs/.vitepress/config.mts`
- 修改内容目录：`docs/books/`
- 侧边栏 / 内容统计：由 `prebuild` 自动生成（勿手改 gitignore 产物）
- 修改内容元数据：`books.json`
- 修改评论组件：`docs/.vitepress/theme/components/BookComment.vue`
- 站点统计页：`docs/stats/index.md` + `docs/.vitepress/theme/components/StatsPage.vue`

本地导入技术小册或电子书时，使用 CLI：

```bash
npm run import:book -- ./path/to/markdown-folder --slug my-book
npm run import:book -- ./path/to/book.epub --slug my-book
```

导入工具仅支持 Markdown 文件夹或无 DRM 的 EPUB 文件。默认禁止覆盖已有 `docs/books/<book-slug>/`，需要覆盖时显式添加 `--force`；只预览不写入时添加 `--dry-run`。导入完成后会写入 `docs/books/<book-slug>/`，并更新 `books.json` 和本地 `sidebar-generated.json`。

下架书籍（一行入口，完整规范见 [`.agents/skills/book-removal/SKILL.md`](./.agents/skills/book-removal/SKILL.md)）：

```bash
npm run remove:book -- --find <书名关键词> --dry-run   # 先预览
npm run remove:book -- <slug>                          # 确认后再删
```

常用校验（导入 EPUB / 发 PR 前）：

```bash
npm run check:deadlinks                  # 全站本地链接与图片
npm run audit:content -- <slug> <epub>   # EPUB 源与导入正文对账（有源文件时）
node scripts/verify-import.mjs <slug>    # 单书导入后自检
```

分类规则：

- Markdown 文件夹导入默认写入 `category: "booklet"`，归入顶部导航的“技术小册”，首页技术小册数量自动更新。
- EPUB 文件导入默认写入 `category: "ebook"`，归入顶部导航的“电子书”，首页电子书数量自动更新。
- 展示分类（genre）与来源分类（category）相互独立：导入时可加 `--genre <key>` 直接指定（如 `--genre literature`），也可以之后在 `books.json` 手动补 `"genre"`；未指定的书会先落入「技术小册」或「电子书」下拉里的“其他”兜底分组，`verify-import` 会对非法 genre 报错。取值须是 `docs/.vitepress/genres-registry.mjs` 注册表里的 key。显式写了 genre 的书跨 category 生效（如 EPUB 来源的技术书可归入“技术小册”下拉的分组），首页统计与分区数字均按展示分组口径计算。

完整说明见：[`.agents/skills/local-book-import/SKILL.md`](./.agents/skills/local-book-import/SKILL.md)

新增内容后，建议人工同步更新本 README 的“内容目录”表格；站点顶部导航和首页数量会从 `books.json` 自动更新。

更新内容后建议先执行：

```bash
npm run build
```

确认本地构建通过后再提交推送。

## 📄 开源协议

本项目采用「代码」与「内容」分离的**混合许可**（详见 [`LICENSE`](./LICENSE)）：

- **代码**（`scripts/`、`docs/.vitepress/`、构建脚本、配置文件等）采用 **MIT License** —— 可自由复用、修改、再分发。
- **内容**（`docs/books/` 下的电子书与小册正文、图片等）采用 **CC BY-NC 4.0** —— 允许署名后演绎与分享，但**禁止商业使用**。涉及第三方原著版权的资料，相关权利仍归原作者所有，本仓库仅以学习交流为目的收录。

如需超出上述范围（例如商业使用内容），请先与仓库维护者联系确认。

## 🤝 致谢 / 贡献指南

欢迎通过 Issue 或 Pull Request 反馈错别字、失效链接、章节排版问题或新增小册内容。提交前请先运行 `npm run build`，确保站点可以正常构建。
