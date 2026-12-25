# M8 真实浏览器 Playtest（M8-T-25 / M8-T-32 / M8-AC-16）

> 本文件为将来 `docs/M8_PLAYTEST.md` 的正文草稿（C11b 逐字复制）。证据目录：`../artifacts/m8-playtest-2026-12-23/`，月 868 证据：`../artifacts/m8-playtest-2026-12-23/scale-868/`。

## 运行环境

| 项 | 实测值 |
|---|---|
| 构建 HEAD | `67179354c2f07cd48162f8219ba34740678862a9`（`6717935`），`git status --short` 受跟踪文件空 |
| 构建与预览 | `npm run build`（通过，`dist/assets/index-DU6JQThl.js`）；`npx vite preview --host 127.0.0.1 --port 4196 --strictPort --bypass-lock` |
| 浏览器实际引擎/UA | Brave Chromium-family headless，`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`，Playwright-core 1.65.1 CDP |
| 存储分区 | 4 个全新 `browser.newContext()` 分区；无 IndexedDB 直接写入，`stagedImportUsed=false`；所有导入/导出走真实 UI 文件输入与真实下载 |
| 种子 | `m8-campaign-1`；主世界 `world_7675bb5e97d2` |
| 断言统计 | 64/64 PASS（A 42 + B 6 + C 16），`pageErrors=0`，外部网络请求 `0` |
| 视口 | `1280×900` 桌面；`390×844` 移动；键盘 Tab 全页遍历 |
| `computer_use` 桌面窗口 | NOT MET（本机 `cua-driver session setup failed`；未声称 MET） |

## 14 步战役记录（预期 / 实际 / 结果）

### 步骤 1 — 历史起点创建与取消

预期：菜单列出 0/5/10/15/20 年 zh-CN；选 5 年观察逐月进度与「取消」；先取消一次确认无半成品；重建 5 年前史世界；桌面与移动截图。

实际：选项精确 `[{"value":"0","label":"0 年（新世界，0 月）"},{"value":"60","label":"5 年（60 月）"},{"value":"120","label":"10 年（120 月）"},{"value":"180","label":"15 年（180 月）"},{"value":"240","label":"20 年（240 月）"}]`；进度 `正在创建历史起点：1/60 个月（修订版 1，第 1 月）`；取消 `已取消创建：完成 4/60 个月，未留下任何世界。`，存储列表空；重建 `60/60 sha256:7c6f12afd4e5e700d0098bed69aa3a20b9bce2990555d9e84b34b2a6710eab18`。

结果：**MET**。截图：[菜单桌面](../artifacts/m8-playtest-2026-12-23/m8-campaign-1-01-menu-desktop.png)、[菜单 390×844](../artifacts/m8-playtest-2026-12-23/m8-campaign-1-01-menu-mobile-390x844.png)、[进度桌面](../artifacts/m8-playtest-2026-12-23/m8-campaign-1-01-progress-desktop.png)、[进度 390×844](../artifacts/m8-playtest-2026-12-23/m8-campaign-1-01-progress-mobile-390x844.png)、[取消桌面](../artifacts/m8-playtest-2026-12-23/m8-campaign-1-01-cancelled-desktop.png)、[创建桌面](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-01-historical-start-created-desktop.png)、[创建 390×844](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-01-historical-start-created-mobile-390x844.png)。

### 步骤 2 — 起始月选择起点角色

预期：`clock.monthIndex===60`；候选仅在世；选非当前受控角色；1 条 `historical_start_selected` 中文事件；再次打开禁用并 `aria-describedby` 可读。

实际：`受控角色：曹雪`，事件 `#9943 · 第 60 月 · 选定起点角色` 唯一；原因 `历史选择窗口已关闭（非起始月、已选择过、迁移世界或分支世界）`。

结果：**MET**。截图：[桌面](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-02-start-character-selected-desktop.png)、[390×844](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-02-start-character-selected-mobile-390x844.png)。

### 步骤 3 — 推进 3 月

预期：起始月已过、选择入口仍禁用、Legends 入口可见。实际：`63/64 sha256:5775f70d4307610f79d01a97c4cdac82e3d31bf0170fc45b7c8317d8e723fe78`，禁用原因同上，`LEGENDS（传奇）` 可见。结果：**MET**。截图：[桌面](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-03-advance-3-desktop.png)。

### 步骤 4 — 快照上限与删除

预期：4 个快照；第 5 个拒 `SNAPSHOT_LIMIT` 中文原因；删 1 个。实际：`检查点一…检查点四` 均 `第 63 月 · 修订版 64 · 1969-12-31 14:00`（时间戳因 worker 默认 `now=()=>0` 显示 epoch 0 本地时间）；第 5 个 `快照数量已达上限（每分支最多 4 个）`；删 `检查点四` 余 3。结果：**MET**。截图：[桌面](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-04-snapshot-limit-desktop.png)、[390×844](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-04-snapshot-limit-mobile-390x844.png)。

### 步骤 5 — 恢复快照为新分支

预期：分支列表主线+新分支（来源/fork 月），月/revision/哈希等于快照。实际：`回滚分支 · 来源：分支「主线」 · 分叉于第 63 月 · 第 63 月 · 修订版 64`，`63/64 sha256:5775f70d4307610f79d01a97c4cdac82e3d31bf0170fc45b7c8317d8e723fe78`。结果：**MET**。截图：[桌面](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-05-snapshot-restored-desktop.png)、[390×844](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-05-snapshot-restored-mobile-390x844.png)。

### 步骤 6 — G1 分支隔离

预期：派生分支推进 3 月；主线月/revision/哈希未变；各自历史页只显示 fork 后事件。实际：派生 `66/67 sha256:ddc3bafd0be8f66d611adffc7c81f865f332473c07550f3b9fef59ba435fb5b4`（`#10931/#10930/#10929 · 第 66 月`），主线 `63/64 sha256:5775f70d4307610f79d01a97c4cdac82e3d31bf0170fc45b7c8317d8e723fe78`（`#10428/#10427/#10426 · 第 63 月`）。结果：**MET**（事件描述 `未知事件` 见 [QA 报告](M8_QA_REPORT.md) 缺陷 D1）。截图：[派生分支](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-06-branch-rollback-advanced-desktop.png)、[主线不变桌面](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-06-branch-main-unchanged-desktop.png)、[主线不变 390×844](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-06-branch-main-unchanged-mobile-390x844.png)。（2026-12-24 补测闭环：`未知事件` 已由 `fc29d4b`（coder `t_0ee47cab`）修复并经独立 reviewer `t_bc9dd8a9` APPROVE，见 [M8_QA_REPORT.md](M8_QA_REPORT.md) `D1 修复闭环（补测，2026-12-24）`；证据 [artifacts/m8-playtest-2026-12-24/](../artifacts/m8-playtest-2026-12-24/)）

### 步骤 7 — 分支上限、改名与删除保护

预期：第 5 分支拒 `BRANCH_LIMIT`；改名；删叶子；有子分支的中间分支拒删。实际：`分支数量已达上限（每世界含主线最多 4 个）`、`该分支仍有子分支，不能删除`；叶子删后余 `["主线","并行分支改名","回滚分支"]`。结果：**MET**。截图：[上限桌面](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-07-branch-limit-desktop.png)、[上限 390×844](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-07-branch-limit-mobile-390x844.png)、[中间分支拒删](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-07-middle-branch-delete-rejected-desktop.png)。

### 步骤 8 — G3 Legends

预期：6 类计数、floor=1 无缺口、person/event/place 列表与详情、时间线顺序、关联链接、翻页、键盘 Tab。实际：`["人物：72 条","家族：4 条","地点：20 条","技法：12 条","器物：4 条","事件：47 条"]`，无历史缺口；person `第 1 / 2 页（共 72 条）` → `第 2 / 2 页（共 72 条） / 已是最后一页`；event `第 1 / 1 页（共 47 条）`；place `第 1 / 1 页（共 20 条）`；详情时间线递增有序、关联链接可打开；Tab 可达 `m8-legends-kind / m8-legends-entry / m8-legends-timeline-link`。小世界 event=47<200 故 `truncated` 提示不适用，由步骤 11 月 868 覆盖。结果：**MET**。截图：[人物列表桌面](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-08-legends-person-list-desktop.png)、[人物列表 390×844](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-08-legends-person-list-mobile-390x844.png)、[末页](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-08-legends-last-page-desktop.png)、[事件列表](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-08-legends-event-list-desktop.png)。

### 步骤 9 — 分享·导出

预期：gzip 导出、记录文件名/字节/sha256、无 `EXPORT_TOO_LARGE`、明文 fallback 记录。实际：`主线-m63-r64.shinobi.gz`，`539161 字节`，`sha256:8afcbc7c9a298ae3cb2990094998019341f87a87ae3974799ab16df06e6fb892`，gzip magic `1f 8b`，界面与下载文件一致；状态 `已导出便携存档（539161 字节）。`；界面仅 gzip（无明文 v2 切换）。结果：**MET**。截图：[桌面](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-09-export-gzip-desktop.png)、[390×844](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-09-export-gzip-mobile-390x844.png)。

### 步骤 10 — 门 G3 新分区导入 / 不覆盖 / M7 v1 迁移 / 损坏拒绝

预期：全新分区导入步骤 9 文件；重复导入不覆盖；M7 v1 明文迁移为 main；截断文件拒绝且不新增世界。实际：分区 2 初始空；导入 `63/64 sha256:5775f70d4307610f79d01a97c4cdac82e3d31bf0170fc45b7c8317d8e723fe78`；重复 `导入失败：该世界已存在，不会覆盖（WORLD_ALREADY_EXISTS）`；`tests/fixtures/m7-portable-archive.json` 迁移 `36/56 主线 sha256:65657be756fc6345ee0755e7f0ca0d6bdd240cfd36a3dfd90f3665a975c5a303`（与 `compat-expected.json` 一致）；1000 字节截断文件 `导入失败：导入的归档已损坏或被截断（IMPORT_INVALID_ARCHIVE）`，仍 2 世界。结果：**MET**。截图：[导入成功桌面](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-10-import-success-desktop.png)、[导入成功 390×844](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-10-import-success-mobile-390x844.png)、[重复拒](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-10-duplicate-rejected-desktop.png)、[M7 v1 迁移](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-10-m7-migration-success-desktop.png)、[损坏拒](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-10-corrupt-rejected-desktop.png)。

> **勘误（实施日期 2026-12-24，F3 / `t_9f38fc8d` 评论 #607）**：本步骤实际记录中「与 C10 文件差 1 字节为 gzip 元数据」的归因不准确（两文件实测 gzip 头相同；删除 `exportedAtEpochMs` 后其余解析 JSON 内容一致，并非原始解压字节完全相同，也不据此断言压缩大小差的唯一成因）。以下步骤 11 的原始数字与原文保留为 2026-12-23 当时记录；当前有效解释以 [M8_QA_REPORT.md](M8_QA_REPORT.md) 的「gzip 差异归因勘误」一节为准。

### 步骤 11 — M8-T-32 月 868 规模往返

预期：分区 3 导入 C10 `.shinobi.gz` → 核验月 868/Legends → 界面真实导出 ≤16 MiB → 分区 4 导入并重开核对哈希与事件数、`pageErrors=0`、无外部请求；scale-868 证据目录。

实际：C10 输入 `主线-m868-r868.shinobi.gz`（`3561685 字节`，`sha256:3029d68baf3fe7f99e3337f4b62586200e9b486731336f393fa0fa20c5d94251`）；分区 3 导入耗时 `134300 ms`，`868/868 sha256:fcaedce93b15bb1a4272e055041f1e4f85019d9f8599fd04666edcc208811b17`（与 `export-scale-868/report.json` 一致）；Legends 6 类 `["人物：72 条","家族：4 条","地点：22 条","技法：12 条","器物：4 条","事件：200 条"]`，`仅显示最早的 200 条`、`第 1 / 4 页（共 200 条）`；界面导出 `主线-m868-r868.shinobi.gz` `3561684 字节` `sha256:542740244cdd7469a563205fc6ba6cf4b16e9a9ec6032c3cb9f9c90428d67a8b`（≤16 MiB，无 `EXPORT_TOO_LARGE`；与 C10 文件差 1 字节为 gzip 元数据，状态哈希与事件内容一致）；分区 4 导入 `135632 ms`，重开月/revision/哈希与 Legends 计数一致；`pageErrors=0`、外部请求 `0`。

证据：`../artifacts/m8-playtest-2026-12-23/scale-868/`（8 张 PNG、`scale-868-result.json`、`sha256-manifest.txt`、`sha256-manifest-all.txt`、导出 `.shinobi.gz`）。截图：[导入桌面](../artifacts/m8-playtest-2026-12-23/scale-868/scale-868-11-imported-world-desktop.png)、[导入 390×844](../artifacts/m8-playtest-2026-12-23/scale-868/scale-868-11-imported-world-mobile-390x844.png)、[Legends 桌面](../artifacts/m8-playtest-2026-12-23/scale-868/scale-868-11-legends-list-desktop.png)、[Legends 390×844](../artifacts/m8-playtest-2026-12-23/scale-868/scale-868-11-legends-list-mobile-390x844.png)、[导出桌面](../artifacts/m8-playtest-2026-12-23/scale-868/scale-868-11-ui-export-desktop.png)、[导出 390×844](../artifacts/m8-playtest-2026-12-23/scale-868/scale-868-11-ui-export-mobile-390x844.png)、[重开桌面](../artifacts/m8-playtest-2026-12-23/scale-868/scale-868-11-reopened-roundtrip-desktop.png)、[重开 390×844](../artifacts/m8-playtest-2026-12-23/scale-868/scale-868-11-reopened-roundtrip-mobile-390x844.png)。

结果：**MET**。

### 步骤 12 — 响应式 390×844 与键盘

预期：重复步骤 2/4/5/8/9 关键界面；Tab 走完时间线 6 分区与 Legends；无水平溢出。实际：五个检查点 `scrollWidth===clientWidth===390`；Tab 覆盖时间线推进、历史起点创建、存储世界、起点角色、快照、分支、Legends、导出/导入共 26 个 `data-testid`。结果：**MET**（390×844 截图见各步）。

### 步骤 13 — 历史缺口披露（floor>1）

仓库 `tests/fixtures/*portable-archive.json` 全部 `archiveFloorSequence=1, legacyEventsUnavailable=0`，reviewer 只读边界下无 UI 路径构造 floor>1 样本。结果：**not applicable（无 floor>1 样本；由 M8-T-21 人工样本覆盖）**。

### 步骤 14 — 汇总与目视

39 张独立捕获 PNG（目录内 47 个 PNG 文件，8 张月 868 截图复制到 `scale-868/`）全部经 `vision_analyze` 目视核对，确认真实应用 zh-CN 内容、非锁屏/空白/横向裁切；结论、缺陷与缺口见 [M8_QA_REPORT.md](M8_QA_REPORT.md) 与 [qa-report.md](../artifacts/m8-playtest-2026-12-23/qa-report.md)。结果：**MET**。

## 复现命令

```bash
cd /Users/panyeung/Projects/ShinobiSim/.worktrees/m8-int
npm run build
npx vite preview --host 127.0.0.1 --port 4196 --strictPort --bypass-lock
node /Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m8-playtest-driver.mjs A
node /Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m8-playtest-driver.mjs B
node /Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m8-playtest-driver.mjs C
```
