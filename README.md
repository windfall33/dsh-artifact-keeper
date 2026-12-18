# 产出管家 · Artifact Keeper

一个 DeepSeek Harness 插件，用来盘点并清理工作区临时产物、旧项目、旧会话和 DSH 全局缓存。所有项目/会话/全局缓存只在你手动勾选并确认后才移动，且先进入可恢复的回收站。

## 安装

从 GitHub 源码安装：

```powershell
dsh plugin --profile web add github:windfall33/dsh-artifact-keeper
```

本插件需要 DSH `0.3.0-rc.4` 或更新的 `0.3.x`，并在宿主中提供 `@deepseek-ai/schemastery`（DSH 自带）。

## 入口

- **设置 → 产出管家**：分类面板（临时与缓存、项目、会话、全局缓存、回收站），可切换工作区、查看每项说明、筛选、保护/取消保护、勾选清理、还原或清空回收站。
- **输入框左侧「产出」按钮**：打开同一分类面板的弹窗，自动定位到当前会话的工作区。
- **工具 `artifact_keeper`**：让代理扫描或清理工作区临时目录/缓存，动作有 `scan`、`clean`、`purge_trash`、`restore`、`protect`、`unprotect`。`clean` 和 `purge_trash` 必须显式传 `confirm: true`。项目、会话、全局缓存**不**暴露给模型工具，只在界面里由人选择。
- **命令 `/artifacts`**：直接由用户触发，不经过模型，只处理工作区临时与缓存。例如：
  - `/artifacts` 或 `/artifacts scan`
  - `/artifacts clean <id...> [--young]`
  - `/artifacts trash`
  - `/artifacts restore <批次>`
  - `/artifacts purge <批次|--all|--expired>`
  - `/artifacts protect <相对路径>` 或 `/artifacts unprotect <相对路径>`

## 扫描范围

默认候选来自：

- 工作区根目录下的临时目录：`.tmp`、`tmp`、`scratch`、`_scratch`、`.scratch`。每个一级子项是一个候选项，目录会显示聚合大小。
- 任意项目子目录中名为 `__pycache__`、`.pytest_cache`、`.mypy_cache`、`.ruff_cache`、`.cache`、`.turbo`、`.parcel-cache`、`.vite`、`coverage`、`.nyc_output`、`playwright-report`、`test-results` 的缓存目录。
- 扫描不会进入 `.git`、`.artifact-keeper`、`node_modules`、`.venv` 等目录；临时目录里的 `.git` 仓库整体受保护。
- `includeDependencyDirs: true` 时，还会把最外层 `node_modules` 目录列为候选项，默认关闭。

## 保护规则

以下任一种情况都会让候选项不能清理：

- 当前仍存活的会话在最终回复链接、图片或 `present` 工具里声明过该路径（或其所在目录包含该路径）。这里的“交付物”按保守策略处理，历史消息里提到过的预览图也可能被保护。
- 工作区或 DSH 配置目录的 `package.json` 用 `file:`、`link:`、`portal:` 引用了候选项里的文件，例如 `.tmp` 下被 profile 依赖的 `.tgz` 安装包。
- 路径匹配 `protectedPaths` 通配规则，或在面板里点过「保护」（记录在工作区 `.artifact-keeper/state.json`）。
- 候选项是符号链接/联接点、含 `.git` 仓库，或扫描时读不全。

`minAgeHours`（默认 72）是宽限期：宽限期内的项目仍会列出，但自动清理和 `/artifacts clean` 默认跳过；只有显式勾选「允许清理宽限期内的项」、传 `include_young: true` 或 `/artifacts clean ... --young` 才会处理。

## 清理与回收站

`clean` 先把选中项移动到 `<工作区>/.artifact-keeper/trash/<批次>/`，原位置消失，但磁盘空间还没有释放。回收站面板可按批次「还原」；如果原位置已被新文件占用，还原会拒绝覆盖并保留回收站副本。`purge` 或「清空回收站」才会真正删除，释放磁盘。

回收站默认保留 7 天；插件启动约 8 秒后以及此后每小时检查一次，只彻底删除已到期的回收站批次。若 DSH 在过期期间没有运行，下次启动后会补做。自动清理工作区候选项默认关闭（`autoClean: false`）；需要时可在「插件 → 产出管家」里开启，开启后仍只处理超过宽限期且未受保护的项目。

## 分类盘点（项目 / 会话 / 全局缓存）

面板另外提供四个分类，每个候选项都带可读名称和说明，方便隔一段时间仍能认出它是什么：

- **项目**：列出工作区顶层项目目录（排除隐藏目录、临时目录和插件自身）。标题和说明来自 README 的一级标题与首段、`package.json` 描述，或目录内容摘要；类型会标成 Godot 游戏、Three.js 网页、Flutter 应用、文档资料、图片产出等。大小包含 `node_modules` 和 `.git`，清理时整个目录一起移动。不会自动清理，也不会自动彻底删除。
- **会话**：从 `DSH_HOME/storages/session_projcache` 读取标题、首次提问、最近提问、时间和子代理目录，与 DSH 侧栏的所选工作区对齐：只列该工作区里真实存在会话日志的用户会话，不列 `mnemon-*` 自动任务会话；只剩投影缓存、没有日志的残留由「全局缓存 → 会话投影缓存」处理。每个会话连同其子代理日志与投影缓存作为一项；没有父会话索引的残留日志合并为「未归属会话日志」。归档状态实时从 DSH 工作区状态读取：默认隐藏已归档，勾选「显示已归档」后列出并标记，侧栏归档或取消归档会即时反映。存活或当前会话受保护不可选。在面板删除或从回收站还原会话后，会调用 DSH 客户端的会话列表刷新，使侧栏同步消失或重新出现；打开会话标签时也会从磁盘重读并刷新侧栏。共享附件不会随会话删除。
- **全局缓存**：
  - 图片附件派生缓存 `cache/attachments`
  - Claude 风格主题缓存 `cache/dsh-claude-style`
  - `cache/` 下其他衍生缓存目录
  - dsh-ops 持久终端会话快照 `dsh-ops/shells`
  - 会话投影缓存 `storages/session_projcache`
  - 桌面应用缓存 `appdata/userdata/{Cache, Code Cache, GPUCache, GrShaderCache, ShaderCache, DawnGraphiteCache, DawnWebGPUCache}`
  - 会话共享附件 `attachments` 只展示并标为受保护：它是原始用户资料，不是可重建缓存，整批删除会让旧会话图片打不开。

这些分类的清理入口只在面板里，需要显式勾选并在确认框里确认。移动目标为独立的 `<DSH_HOME>/.artifact-keeper/trash/<批次>/`，记录每个原始路径与所属项目/会话/缓存。还原不覆盖已存在路径；批次默认**长期保留、不自动彻底删除**，需要到「回收站」标签手动清空。回收站标签合并显示工作区临时回收站和这个独立回收站，并标明每批来源分类与包含内容。

**会话与归档同步说明**：归档只写入 DSH 的 `archivedSessionIds` 集合，不移动日志；插件删除会话则把日志、子代理日志和投影缓存移入回收站，不改归档标记。因此已归档会话从插件删除再还原后仍是归档状态；插件清理或还原会话后都会刷新 DSH 侧栏列表，但不会替用户取消归档。

## 配置

在 DSH 的插件页面配置：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 关闭后不注册工具、命令、面板与定时器 |
| `scratchRoots` | `.tmp` 等 5 项 | 工作区相对路径，不能越出工作区 |
| `cacheDirNames` | 12 个常见缓存目录名 | 目录名，不含路径分隔符 |
| `protectedPaths` | `[]` | 工作区相对通配规则，如 `**/*.pdf` |
| `minAgeHours` | `72` | 宽限期小时数 |
| `autoClean` | `false` | 是否自动清理超过宽限期且未受保护的候选项 |
| `trashRetentionDays` | `7` | 回收站保留天数 |
| `autoPurgeTrash` | `true` | 是否自动彻底删除到期回收站批次 |
| `maxItemsReturned` | `200` | 单次工具/API 返回上限；面板会自动翻页取全量，工具用 `offset` 翻页 |
| `includeDependencyDirs` | `false` | 是否把 `node_modules` 列为候选项 |

## 边界

- 只管理磁盘上的临时文件和缓存，不清理内存，也不结束进程或终端。
- 代理通过任意脚本写到扫描范围之外的文件不会被发现；只用 `scan` 的候选集合做删除。
- 历史会话中已不在存活会话里的交付物不会动态读取；依赖配置中的包引用、固定路径和 `protectedPaths` 仍然生效。
- 清理操作拒绝工作区外路径、受保护路径和未知批次 ID。

## 验证

```powershell
node --test dsh-artifact-keeper/test/engine.test.mjs dsh-artifact-keeper/test/catalog.test.mjs
```

测试覆盖临时/缓存扫描与保护、宽限期、自动清空，以及项目说明解析、会话标题/预览/子代理归组、存活会话保护、mnemon 排除、全局缓存分类、共享附件保护、独立回收站移入/还原/冲突/彻底清空和篡改清单校验。
