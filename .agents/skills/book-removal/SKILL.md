---
name: book-removal
description: 从站点下架一本书（下架 / 删除 / remove book），零残留移除且不影响其它书与站点共享行为。
---

# Book Removal（下架书籍）

用户要求下架 / 删除一本书（例如「删除<分类>标签下的<书名>」）时使用本 skill。目标：这本书的所有挂钩全部移除、零残留引用，其它书与站点共享行为不受影响。

## 硬约束

- 一次只下架一个 slug。绝不猜 slug：用 `npm run remove:book -- --find <书名关键词>` 定位（匹配 title/desc/slug，大小写不敏感）。
- 用户说的分类要与匹配条目在 registry 里的 `genre` 对照；对不上时先向用户确认再删。
- 一律先 `--dry-run`，把预览（书名 / slug / 分类 / 章节数 / 外部引用）给用户看过之后才执行真实删除。
- 范围只限一个 slug，只允许改动：`docs/books/<slug>/`、`books.json`、`README.md`，以及仅当脚本因 `docs/` 硬编码引用而阻断时才动的那几个引用文件（目前至多 `docs/index.md`）。
- 不改其它书、站点主题、VitePress 配置、部署设置、评论、搜索、`dist/`。
- 分支：从 `main` 拉 `docs/remove-<slug>`；提交信息：`docs: 移除《书名》（slug）`。

## 脚本自带的安全栏

- 拒绝未知 slug。
- `books.json`、`README.md` 或 `docs/books/<slug>/` 有未提交改动时拒绝执行（git 历史是恢复路径；`--force` 可越过，但只应在明知故为时使用）。
- `docs/` 仍引用该书时阻断删除（例如首页硬编码链接）。先修掉引用，或明知故为地传 `--force`——随后内置自检会把残留报出来。
- `--dry-run` 执行完整校验与预览，零写入。

## 步骤

0. 预检：`git status --short --branch` 确认工作树干净；从 `main` 建 `docs/remove-<slug>` 分支，不在 `main` 上直接动手。
1. 定位：`npm run remove:book -- --find <书名关键词>`，用输出确认 slug；对照用户说的分类与 registry `genre`。
2. 预览：`npm run remove:book -- --slug <slug> --dry-run`，把预览交给用户确认。
3. 执行：`npm run remove:book -- --slug <slug>`。脚本自动删除 README 表格行、registry 条目、内容目录，并重建 `sidebar-generated.json` / `content-stats.json`。不要手改这些生成产物，也不要在脚本输出之后再加工。
4. 自检：确认脚本内置自检六项全部通过（registry / book-dir / sidebar / content-stats / readme / docs-references）。

## 验收

```bash
rg -n "<slug>" docs README.md books.json   # 每条命中都要能解释（如历史文档），否则处理掉
npm run check:deadlinks                    # 全站 0 死链
npm test                                   # 全部套件通过（含 scripts/remove-book.test.mjs）
npm run build                              # 通过
npm run preview                            # 可选：目检首页卡片、导航、继续阅读卡与一本留存书页面
```

PR 里写明 slug 与实际跑过的验证命令。

## 完成标准

以下全部为真才算完成：

- 自检六项全过；`books.json` / `README.md` 不再列出该书；`docs/books/<slug>/` 已删除。
- 导航、首页卡片、分类分组不再出现该书；其它书分毫未动。
- 残留扫描的命中全部可解释；deadlinks、测试、构建全绿。

## 已知可容忍行为（无需处理）

- 首页「继续阅读」卡会过滤已下架书的阅读进度（`continueReadingCore.mjs`）；用户 localStorage 里的旧条目无害。
- 搜索索引与 `sitemap.xml` 在下一次构建自动丢掉该书。
- 从 git 恢复一本已下架的书时，`sidebar-generated.json` 显示文本可能出现一次性无害 diff（文本保留缓存向 `index.md` 目录块收敛，已验证幂等）。
