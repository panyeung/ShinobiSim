# M8 设计决议（M8-A）

状态：架构决议（architect，2026-12-22，基线 main `1ab1563923f1d0327aa224814e94898c314754d4`，M7 已合并 PR #8）。范围：ROADMAP M8 行「Historical starts, snapshots, branches, Legends Mode, sharing」，验收门「Branch isolation; historical selection; compatible replay and archive recovery」。本文件是 M8-B（orchestrator 拆卡）与全部 M8 coder/reviewer 卡的唯一设计依据；验收计划见 [M8_TEST_PLAN.md](M8_TEST_PLAN.md)。依据 2026-12-16 总监委托（游戏设计决议归 architect，记录即批准，不等总监）与 2026-12-21 并行 lane 开发批准，本记录即批准；仍属总监的只有 §14 所列事项。

本卡（`t_c7372780`）只读设计：不改任何已跟踪文件、不改 `DECISIONS.md`；D41–D45 原文在 §11，由 C0 docs-sync 卡落地。不新增 npm 依赖。

**命名决议（立即生效）**：`DATA_SCHEMA.md` 的 `Timeline` 概念在 M8 代码、状态以外元数据、UI 与文档中一律写作 **branch**（`branchId`；分支 = 同一 `worldId` 下的一条时间线）。「snapshot」专指用户显式命名、可恢复的快照记录；「checkpoint」专指每分支自动保留 3 份的崩溃恢复副本（沿用 `docs/M0.md:112`「Save retention is three checkpoints」与 `m7Store.ts:313` 的 `maxCheckpoints=3`）。M8 的「sharing」一律指**本地文件导出/导入**，不是云端、服务器、联机或同步冲突合并。

## 已核实事实（本 worktree 实读，file:line；基线 main `1ab1563`）

版本与持久化：`docs/M7_DESIGN.md` §2.1；`src/persistence/m7Archive.ts:72-132,1635-1738`（`M7DurableHeaderV6`、`M7PortableHistoryV6`、`M7PortableArchive` outer `formatVersion: 1`、`serializeM7PortableArchive` 超 `MAX_ARCHIVE_BYTES` 抛 `EXPORT_TOO_LARGE` :1664-1672、`parseM7PortableArchive` 拒 schema ≤8 与格式 2–5 历史 :1694-1724）；`src/persistence/archive.ts:30` `MAX_ARCHIVE_BYTES = 8 * 1024 * 1024`；`src/persistence/m7Store.ts:42-44`（`shinobi-chronicles-m7` v1，store `m7Worlds` keyPath `worldId`）、`:46-48`（`m7Checkpoints` keyPath `checkpointId` = `${worldId}@${revision}` + 索引 `worldId`；`m7Quarantine` autoIncrement）、`:52-64` 记录形状、`:313` `maxCheckpoints` 默认 3、`:398-411` 保存时 head 变化即写 checkpoint、`:417-429` 按 revision 倒序裁剪、`:445-562` 加载/恢复/隔离、`:21` 用 `openM6SaveStore` 读旧 DB 做迁移。`hashCanonical`/`sha256Hex` 在 `src/simulation/core/hash.ts:57-63`（`sha256:<hex>`）。单写锁 `src/persistence/worldLock.ts:16`，调用点 `src/app/main.ts:36,414`。

引擎与每月装配：`src/simulation/core/m7Engine.ts:1476-1522` `finalizeM7Month`、`:1532-1564` `advanceM7MonthInternal`（`monthCore` 注入 `extraStages`/`finalize`/`isRealmBound`）、`:1571-1599` `advanceM7Month`、`:1610+` `executeM7Command`；`src/simulation/core/monthCore.ts:231,235` 注入钩子、`:708-711` realm-bound 排除、`:1262-1279` extraStages 调用点；`src/simulation/core/m7WorldCreation.ts:251-349` `upgradeM6StateToM7`（含 v7 `world_upgraded` 标记 :280-305、12 条初始事件）、`:356-368` `createM7World`（= `createM6World` + 升级，故新世界也带 v4…v7 标记链）；派生命令 id 先例 `tools/golden-run.mts:150`（`deriveStableId('cmd', 'm6-month|…')`）；角色 ID 由 worldId 派生 `src/simulation/core/m5WorldCreation.ts:118`（`deriveStableId('character', `${worldId}|${templateId}`)`）；`src/simulation/core/monthCore.ts:1-73` 与 `m7Engine.ts:60-68`（纯规则子层 `supernatural/monthly.ts` 提供 M7 阶段）。

常量与预算：`src/simulation/core/m7Types.ts:88-90`（版本串）、`:188-244`（`M7_MAX_MIGRATION_EVENTS = M6_MAX_MIGRATION_EVENTS + 1 + 12`、`M7_MAX_INITIALIZATION_EVENTS = 512 + 6 + 12 = 530`、`M7_MONTH_ZERO_ENVELOPE = 850`、`M7_INDEPENDENT_CLASS_CAP_SUM = 2,087`、`M7_ENCOUNTER_MONTH_ENVELOPE = 2,082`、`M7_NO_ENCOUNTER_MONTH_ENVELOPE = 2,065`、`M7_MAX_EVENTS = M7_MONTH_EVENT_CAP = 2,119`、`M7_LEDGER_MONTHLY_CAP = 548`、`M7_LEDGER_MONTH_ZERO_CAP = 256`、`M7_LEDGER_RETENTION_TAIL_CAP = 1,096`）；`:250-286`（24 预算类、23 事件类型）；`:1178-1187` `m7WorldStateObjectSchema = m5WorldStateObjectSchema.extend({schemaVersion, engineVersion, events, politics, economy, currentMonthEventCount, civics, supernatural})`；`src/simulation/core/m7State.ts:123-131` 世界/控制者 ID 派生、`:173-238` 身份与 v7 标记边界、`:244-309` 窗口/计数校验、`:1441-1472` `createM7WorldStateSchema`、`:1474-1476` `hashM7WorldState`。`src/simulation/core/m6Types.ts:122-136`（64 执行 / 5 事件每命令 / 315·315·310 公共命令上限不变）、`:156` `M6_MAX_EVENTS = 2_050`。

导入/导出与压缩现状：`src/workers/m7EngineService.ts:380,468,674,748-754`（`export` 返回 UTF-8 文本、`importPortable(text: string)`）；`src/workers/m7Protocol.ts:86-88`（`export { worldId }`、`importPortable { text }`）；`src/persistence/m7Store.ts` 每次保存把 **完整** `state + header + history(全部事件)` 写入 `m7Worlds` 并同时写一份 checkpoint 副本。**实测数据（M7 playtest，`docs/M7_QA_REPORT.md` §8.6/§8.7）**：月 697、月 868 与终局公开导出均 `EXPORT_TOO_LARGE`；跨 868 月 IndexedDB 存储观测峰值 27,293,375 B（月 793）、月 868 回落 25,912,650 B（含 head + 3 checkpoints，Chrome 存储估计值）；`usedJSHeapSize` 18 个离散样本范围 17,056,953–25,696,888 B（M7-MAINT-F2 更正口径）。**本卡新实测**（scratch 探针，Node v26.12.1）：`CompressionStream`/`DecompressionStream` 均为 `function`；gzip 头字节 `1f 8b 08 00 00 00 00 00 00 13`（MTIME=0）、同运行时两次输出字节相同、解压 round-trip 相等；`gzip -c artifacts/m7-playtest-2026-12-21/birth-campaign/export-gen1-after-birth-m0-r1.json | wc -c` → 252,611 B ⇒ 26,813 B（9.4×）；`gzip -c tests/fixtures/m7-portable-archive.json | wc -c` → 4,160,981 B（6,132 事件、月 36、revision 56）⇒ 371,171 B（11.2×）。

测试与文档现状：`git ls-files 'tests/**/*.test.ts' | wc -l` = **213**；golden 快照 8 份（`tests/fixtures/golden-run-*.json`，M5 3 份 + M6 3 份 + M7 2 份）；兼容 fixture `tests/fixtures/m{0,1,3,4,5,6,7}-*{save,portable-archive}.json` + `compat-expected.json`；`DECISIONS.md` D01–D40 = 40 行，硬编码七处：`DECISIONS.md:50`、`tools/check-docs.ts:54,55,70`、`tests/tools/docsInventory.test.ts:20,57`；实跑 `npx --no-install tsx tools/check-docs.ts` → `docs:check passed (46 Markdown files, 40 decisions, local links, README scripts)` exit 0。`tools/v2-gate.ts:100-104` `MILESTONE_EXTRA_CHECK_IDS`（`m5.5`=0、`m6`=3、`m7`=4 ⇒ `requiredCheckIds('m7')` 11 项 :113-117）；`eslint.rules.js:65-92`（`ARCHIVE_MODULES`/`ARCHIVE_PUBLIC_NAMES` 含 m6/m7）、`:97-100` `CLOCK_OWNER_FILES`、`:105-122`（SEED 豁免 `state.ts`/`m5WorldCreation.ts`/`m7WorldCreation.ts`/`rng.ts`；`supernatural/**` 导入块）；`.github/workflows/ci.yml`（PR `evidence:manifest -- <m> --include smoke:m5 --include smoke:browser`；push main 用 `ci-milestone.mts --from-git` 解析 merge subject）；`.github/workflows/nightly.yml`（`golden:run` + `mutation:report` + `mutation:report:m7`，artifact `nightly-result`）。M7 合并后 `nightly.yml` 与 `push: main` CI 在 main 上**尚无已核对的首个真实 run**；`tools/main-red-watch.ts` 未注册为 orchestrator cron（`TESTING.md`「post-merge main CI…」）。

## 0. 决议一览

| # | 决议 |
|---|---|
| 1 | M8 = 六项：历史起点（有界确定性前史 + 起点角色选择）、显式快照、分支（同一 `worldId` 下多条时间线、无 merge）、Legends Mode 只读查询、本地文件分享（gzip 便携存档）、**导出压缩/存档恢复**（修 M7 R3 8 MiB 缺口）。不做云端/服务器/联机/账号、不做 AI prose、不做分支 merge 或「advanced branching」、不做可视化编辑器/mod（M9）、不做总转换。 |
| 2 | 版本：engine `0.10.0`、schema `10`、event format `8`、content pack `shinobi-m8@1.0.0`、durable header `7`、portable history `7`、outer envelope `2`（gzip 或 plain v2）、IndexedDB `shinobi-chronicles-m8` v1（stores `m8Worlds`/`m8Checkpoints`/`m8Quarantine`/`m8Snapshots`/`m8Branches`）。D32 容量 512/128 不变；currency 144、`Σ population + casualtiesTotal = 6,000` 不变。旧读取器（M0–M7）拒绝 M8；M7→M8 与 M0…M7→M8 链为常规升级。 |
| 3 | **schema 10 不新增状态切片**：状态字段集合与 schema 9 完全相同（契约测试逐键比对），差异只有版本字面量、`origin` 联合（加 `historical:<N>`）、事件联合（加 1 个事件类型 `historical_start_selected`）与 format-8 边界。分支/快照/Legends 索引都**不**进状态。 |
| 4 | 历史起点 = 同种子 `new` 世界的月 0 自举后，用**真实 M8 月引擎**连续推进 N 个月（N ∈ 封闭菜单 `M8_HISTORICAL_START_MONTHS = [0, 60, 120, 180, 240]`，即 0/5/10/15/20 年），**无近似/fast mode**；前史推进用确定性派生命令 id（`deriveStableId('cmd', 'm8-prehistory|<worldId>|<monthIndex>')`），因此世界逐字节可复现。`origin = 'historical:<N>'`（N=0 用 `'new'`）。 |
| 5 | 历史选择 = 唯一新增公共命令 `select_start_character { characterId }`：仅当 `origin ∈ {new, historical:<N>}`、`clock.monthIndex === 起始月（0 或 N）`、且当月保留事件中尚无 `historical_start_selected` 时允许；置 `politics.controlledCharacterId` 并发 1 条 `historical_start_selected`（`budgetClass: 'public_command'`）；推进任何一个月后窗口自动关闭（无需状态字段）。拒绝码 `HISTORICAL_SELECTION_CLOSED`、`CHARACTER_UNAVAILABLE`、`INVALID_COMMAND`。 |
| 6 | 分支 = 同一 `worldId` 下的新 `branchId`（状态内 `worldId`/`controllerId`/派生角色 ID **不变**，避免改写全部引用）；记录键 `worldKey = `${worldId}#${branchId}``；`main` 分支 `branchId = 'main'`；派生分支 `branchId = deriveStableId('branch', canonicalJson([worldId, label]))`。分支创建（从 head 或从快照）复制完整记录（state+header+history）并重写 header 的 `branchId`/`parentBranchId`/`forkRevision`；无 merge；`M8_MAX_BRANCHES_PER_WORLD = 4`（含 main）；删除分支要求无子分支（`BRANCH_HAS_CHILDREN`）且 main 不可删（`BRANCH_CANNOT_DELETE_MAIN`），删除在同事务移除该分支的 world 记录、checkpoints、snapshots 与 branch 记录。`m8Worlds` 与 `m8Branches` 均以 `worldKey` 为物理主键；`branchId` 只在世界内唯一，因此各世界 `main` 可并存。 |
| 7 | 快照 = 用户显式命名的自包含记录（state+header+history+checksum+label+`createdAtEpochMs`），存 `m8Snapshots`，`M8_MAX_SNAPSHOTS_PER_BRANCH = 4`（第 5 个拒 `SNAPSHOT_LIMIT`，不自动淘汰）。**恢复快照永不原地回退**：`restoreSnapshot(snapshotId, label)` 等价于「以该快照为源创建新分支」（新分支 head 哈希 == 快照哈希，源分支不变）。 |
| 8 | 分支隔离 = 结构隔离：每分支独立 world 记录、独立 3 份 checkpoint、独立快照、独立写锁（锁名含 `worldKey`）；加载/推进/分支/删除只触及指定 `worldKey`。分支共享 fork 之前的共同前缀事件；fork 之后事件、控制角色、账本、存档互不可见、互不写入（I-23 属性测试）。`m8Branches.parentBranchId` 必须可解析（导入时归一到 main，见决议 13）。 |
| 9 | Legends Mode = **只读、按需、不持久化**：`buildLegendsIndex(state, history, content)` 从完整目标档案 + 当前状态 + 内容纯函数构建；6 类条目 `person`/`family`/`place`/`technique`/`artifact`/`event`；上限 `M8_LEGENDS_MAX_ENTRIES_PER_KIND = 200`、`M8_LEGENDS_PAGE_SIZE = 50`、`M8_LEGENDS_MAX_TIMELINE = 200`；不写状态、不发事件、不写存储（worker 可在会话内缓存，随 revision 失效）；历史缺口如实披露（`archiveFloorSequence`/`legacyEventsUnavailable`）；zh-CN 模板唯一权威、无 AI prose、不模拟 belief/myth（D16 延后）、UI 不显示原始 ID。 |
| 10 | 分享 = 本地便携文件：导出生成 gzip 压缩的 v2 信封文件 `<label>-m<month>-r<rev>.shinobi.gz`；导入在全新存储分区重建世界并开 `main` 分支。无云端、无服务器、无网络调用、无分享码、无同步冲突合并。导出/导入 UI 明示「文件含种子与分支名」。 |
| 11 | 导出压缩/存档恢复（修 M7 R3）：v2 信封 = UTF-8 JSON 文档，`formatVersion: 2`、`compression: 'gzip' \| 'none'`，用浏览器/Node 原生 `CompressionStream('gzip')`/`DecompressionStream('gzip')`（不可用时 fallback `compression: 'none'` 明文）；导入同时接受 gzip 与明文 v2 与 M7 明文 v1（经冻结 M7 读取器 + M7→M8 迁移）。新上限 `M8_MAX_PORTABLE_FILE_BYTES = 16,777,216`（文件字节，压缩或明文）、`M8_MAX_PORTABLE_DOCUMENT_BYTES = 67,108,864`（解压后 JSON 文本，流式早停防解压炸弹）；`MAX_ARCHIVE_BYTES = 8,388,608` 原样保留给冻结 M7 读取器/写器。**不要求压缩字节跨运行时一致**（gzip 输出随 zlib 实现变化）；一致性判据 = 解压校验后的 `hashM8WorldState`、`history.checksum` 与事件数组深等。实测基准：`m7-portable-archive.json` 4,160,981 B → 371,171 B（11.2×）、月 1 导出 252,611 B → 26,813 B（9.4×）；月 868 规模（≥26 MB 级 JSON）预计 2–4 MB，远低于 16 MiB——实际以 C6 的 868 月 scale 实测为准。 |
| 12 | 事件与预算：**不新增预算类、不新增月度阶段**；`M8_EVENT_BUDGET_CLASSES` = M7 的 24 类；`M8_EVENT_TYPES` = 23 + `historical_start_selected` = 24；月硬上限仍 2,119、独立类上界 2,087、包络 2,082/2,065、账本 548/256/1,096、公共命令 315/315/310、64 执行不变；仅 `M8_MAX_INITIALIZATION_EVENTS = 531`（+1 条 v8 标记）⇒ `M8_MONTH_ZERO_ENVELOPE = 851`、`M8_MAX_MIGRATION_EVENTS = 56`（55+1）、`M8_MAX_MIGRATION_SOURCE_MONTH_EVENTS = 2,119`。**不新增 RNG 流**（前史走正常月引擎既有流）。 |
| 13 | 持久化四类 + 版本拒绝：保存→刷新→重开；M7→M8（stored 与 portable，含 M0…M6 链包装）；损坏/篡改/截断/超限文件明确拒绝且不静默重置；中断写入保留上一 checkpoint（每分支 3 份）。`m8Branches.parentBranchId` 在导入时归一为 `null`（导入的分支一律成为该 `worldId` 的 `main`；`worldId` 已存在 → `WORLD_ALREADY_EXISTS`）。 |
| 14 | 文档同步：新增 D41–D45（§11 原文）；D 表 40→45 七处同卡修改；`OPEN_QUESTIONS.md:44`（Historical fast mode）与 `:46`（Archives）更新，新增「玩家如何获得觉醒名额/洞见文物」backlog 行（§11.3 原文）；`DATA_SCHEMA.md` 加「M8 schema 10」段；`ROADMAP.md` M7 行 → 已合并、M8 行 → 设计中/进行中并链本文件；`STATUS.md`/`CHANGELOG.md` 条目。 |
| 15 | 机械层与 v3 流程：`requiredCheckIds('m8')` 登记 = 12 项（基七 + `smoke:m5`/`m6`/`m7`/`m8`/`browser`），未知里程碑仍报错；`package.json` 新键 `smoke:m8`、`mutation:report:m8`、`baseline:m8`、`report:m8:scenarios`、`m8:export-scale`（都不进 `npm run check`）；`M8_MUTANTS` 10 条杀率 ≥0.8；golden `m8-public-24m`（进 `npm test`）+ `m8-historical-240m`（CLI）；`m8-portable-archive.json` + `.gz` + `compat-expected.json` 加 `hashM8WorldState`；lint：`history/**` 导入块、SEED 豁免加 `m8WorldCreation.ts`、时钟 owner 加 `m8Store.ts`/`m8App.ts`、ARCHIVE 白名单扩 m8；nightly 加 `mutation:report:m8` 任务并核对 main 上首个真实 run；`.github/workflows/**`+`tools/**`+`tests/**` 属受保护白名单（PR 需 `architect: change-approved` + `manager: gate-change-approved`）。 |
| 16 | M7 遗留：M6 GUI `computer_use` 桌面窗口继续重列 NOT MET（解锁后 Q0 单项补测）；M7 步骤 8 受控突破/wear 60/120 继续重列 UNVERIFIED-BLOCKED 并在 `OPEN_QUESTIONS.md` 立 backlog 行；M7 R3 8 MiB 缺口对 **M8 世界**由决议 11 关闭（接受行与证据见测试计划 M8-AC-07/M8-P-11），冻结 M7 写器/读取器不动；M7 PR #8 master-reviewer 两条 LOW CONCERNS 的 docs-only 修正（`t_70731a40` 评论 #453、`t_e1c30b11` 评论 #452）在 M8 分支由 docs-only coder+reviewer 卡落地（本设计与测试计划已采用更正后引用：`gen2-succession-mobile-390x844.png`、heap 范围 17,056,953–25,696,888 B）。 |
| 17 | 性能 D33 沿用：同机同日 `baseline:m8` vs `baseline:m7` 月 tick p50 ≤ 1.5× 通过、> 2.0× 失败、其间为已披露偏差；M8 特性计时与存储字节为**实测记录项**（前史 60/240 月耗时、868 月导出/导入耗时与字节、Legends 查询延迟、快照/分支创建耗时与存储增长），超软目标回 architect，不作自动失败判据。 |
| 18 | 拆卡与 lane：C0 docs-sync → C1 契约 → 并行（lane `engine` C2→C3、`history` C4、`persistence` C5a→C5b、`flow` C9a、`maint` F1/F2）→ C6 worker → C7 UI → C8 smoke → C9b/C9c 机械层 → C10 场景/性能 → C11 验收/playtest → C12 集成（orchestrator）。先跑 4–6 张 lane 卡度量（冲突率、一次过 reviewer 比例、CI 等待）；上限 coder ≤2 / reviewer ≤2 / 全局 ≤3；同文件只允许一张在途卡（§12）。 |

## 1. 范围与非目标（决议 1）

### 1.1 ROADMAP 六项逐项边界

| ROADMAP 项 | M8 内做到什么 | 边界 / 不做 |
|---|---|---|
| Historical starts | 新世界可带 N 个月前史（封闭菜单 0/60/120/180/240 月，内容记录在 `shinobi-m8@1.0.0`）；`origin='historical:<N>'`；前史由真实 M8 月引擎从月 0 自举推进 N 月；worker `create` 带进度与取消；取消/失败不留存储记录 | 不做 fast mode/近似前史、不做脚本化历史事件/预设时代、不做任意 N（只接受菜单值）、不做从他人存档的「历史起点」（那是导入/迁移） |
| Snapshots | 用户显式命名快照（`createSnapshot`/`listSnapshots`/`deleteSnapshot`/`restoreSnapshot`）；自包含记录；每分支 ≤4；恢复 = 以快照为源建新分支 | 不做自动周期快照（沿用每分支 3 份崩溃恢复 checkpoint，自动周期快照留后置）、不做跨世界共享快照、不做原地回退 |
| Branches | 同一 `worldId` 下多 `branchId`（`main` + ≤3 派生）；从 head 或快照分叉；列表/改名/删除/切换；结构隔离（记录、checkpoint、快照、写锁）；无 merge | 不做 merge/变基/冲突合并（ROADMAP Deferred「advanced branching」）、不做跨世界分支、不做分支级权限/多人、不做分支摘要分享（分享的是单分支导出） |
| Legends Mode | 只读查询：总览、分类列表（6 类，分页 ≤50、每类 ≤200）、条目详情（时间线 ≤200 条 + 关联链接）；按需从 archive+state 构建；历史缺口披露；zh-CN 本地化；性能实测 | 不做 AI prose、不做 belief/myth 系统（D16 延后）、不做持久化索引、不做全事件逐条词条（只有 `M8_LEGENDS_EVENT_TYPES` 主要事件 + 实体条目）、不做跨分支 Legends、不做时间轴可视化/地图重绘 |
| Sharing | 本地文件导出（gzip v2）与导入（新分区）；导出文件名/大小/sha256；完整性校验；v1 M7 与 v2 导入；老版本读取器拒绝说明；UI 隐私提示 | 不做云端/账号/服务器/联机（ROADMAP Deferred「cloud」「multiplayer」）、不做分享码、不做同步冲突合并（沿用 `M0.md:114`「conflicts are detected, not merged」）、不做加密/口令、不做匿名化 |
| Archive recovery（门 3） | 压缩 v2 便携存档容纳月 868 规模；16 MiB 文件/64 MiB 文档上限；损坏/截断/超限/炸弹拒绝；中断写入保 checkpoint；导出→全新分区导入→重开逐项一致 | 不改冻结 M7 写器/读取器与 8 MiB 常量；不做增量/差分导出（整世界 v2 压缩已足够并最小）；不做压缩字节跨运行时一致；不做云端备份 |

### 1.2 三条验收门的可机检判据

| 门 | 判据（全部可由状态/事件/存档哈希与测试输出机检） |
|---|---|
| Branch isolation | (a) 任一分叉序列后 I-23 成立：分支 `main` 与派生分支记录键不同（`${worldId}#${branchId}`）；对 A 执行命令序列 SA、对 B 执行 SB（含交错、含 reload）后 `hash(A) == hash(fork 状态 + SA)`、`hash(B) == hash(fork 状态 + SB)`，与对方操作无关；B 的 fork 后事件从不出现于 A 的 history（反之亦然）；fork 前共同前缀事件逐字节相等。(b) 每分支 checkpoint/快照独立；删除分支不触碰其它分支记录，且不留下悬挂 `parentBranchId`/`worldKey`（I-25）。(c) 从快照恢复得到的新分支 head 哈希 == 快照哈希，源分支 head 不变（I-24）。(d) 两分支各有独立写锁名（含 `worldKey`）。 |
| Historical selection | (a) `createM8World({seed, historicalStartMonths: N})` 对 N ∈ {60,120,180,240}：`clock.monthIndex === N`、`revision` 与前史月数一致、archive 从序列 1 连续覆盖 0..N、同参数两次哈希相同、N=0 哈希 == `createM8World({seed})`；N 不在菜单 → 拒绝；世界构造时间与取消行为有实测记录。(b) `select_start_character`：起始月内且无既有 `historical_start_selected` 时成功 → 1 条事件、`politics.controlledCharacterId` 改为所选在世角色、revision+1；同月第二次、任何推进后、迁移/派生分支世界 → `HISTORICAL_SELECTION_CLOSED`；已故/不存在角色 → `CHARACTER_UNAVAILABLE`；拒绝不改状态；I-19 属性测试（任意序列后每世界至多 1 条且只在起始月）。(c) 迁移世界（`migrated:*`）与分支世界不提供选择窗口（可机检：拒绝码）。 |
| Compatible replay and archive recovery | (a) 同 (engine, content, seed, 命令序列) → 同 `hashM8WorldState` 与事件序列，跨重复运行、save/reload、导出→导入（gzip 与明文）、M7→M8 迁移、快照恢复、分支复制、前史重放。(b) M7 vs M8 月引擎对照：同种子/同脚本下 M0–M7 事件逐月可比（≥4 月，动态月数），差异只在版本/格式/M8 自有事件。(c) 既有 8 份 golden 快照与 M0–M7 兼容 fixture 字节不变；`m7-portable-archive.json` 迁到 M8 后 `hashM8WorldState` 与 `compat-expected.json` 新键吻合、旧键不变。(d) 月 868 规模世界（`tools/m8-export-scale.mts` 固定种子构建）真实导出 → 全新分区导入 → 重开：文件 ≤ 16 MiB、文档 ≤ 64 MiB、记录字节数/sha256/事件数/`hashM8WorldState`/事件数组深等一致、无重复事件、无页面错误；M7 的 `EXPORT_TOO_LARGE` 点（月 697+）不再触发。(e) 冻结 M0–M7 读取器拒 M8（schema 10 / format 8 / gzip 信封）；M8 读取器拒 schema ≤9（除非经迁移包装）与更高格式。 |

### 1.3 与既有决策、未决问题、延期边界的关系

- **D14（Creation: random/balanced/unrestricted/existing NPC/observer starts）**：M8 落地「existing NPC start」的**入口**——新世界/历史起点在起始月可通过 `select_start_character` 选定任一在世角色为受控者（一次）；M8 不新增随机/平衡/无限制角色生成器（沿用 M1/M5 内容模板），observer 模式（无受控者）沿用 M2/M5 既有「无继承人回 observer」规则，不新增 observer 开局开关。
- **D22（History: objective archive and living mythology）**：objective archive 已是权威（每分支完整历史 + checkpoint）；Legends Mode 是它的只读呈现（「living mythology」的模板化叙事层）；belief/myth 与角色的主观记忆差异不模拟（D16 延后）。
- **D24（World generation: hybrid procedural civilization, prehistory and historical starts）**：M8 的 historical start 即 D24 的「prehistory」——由真实引擎从种子确定性推进 N 月，不是独立的内容脚本；「hybrid procedural civilization」的文明自举仍是 M5/M6 已有引擎。
- **D26（Architecture: local-first modular browser engine, optional cloud）**：M8 坚持 local-first；「sharing」= 本地文件；cloud 保持 optional-later，不选 provider、不做同步。
- **D27（Persistence: persistent worlds, branches and portable archives）**：M8 把 D27 的 branches + portable archives 落成：每世界多分支（≤4）、每分支 3 checkpoint + ≤4 快照、gzip 便携包（v2）与 M7→M8 迁移。
- **`OPEN_QUESTIONS.md:44`（Historical fast mode）在 M8 关闭**：不引入近似/fast mode；前史走真实引擎 + 封闭菜单 + 确定性派生命令 id；replay 兼容性由 M8-AC-08 判据定义。
- **`OPEN_QUESTIONS.md:46`（Archives）在 M8 部分关闭**：retention = 每分支 3 checkpoint + ≤4 快照（冻结数值）；分支与快照问题关闭；「完整 objective archive 的进一步压缩/归档策略」「云端档案」留待后置（§11.3 给出替换文本）。
- **D16（Information: belief simulation, optional omniscience）**、**D12（Narrative: emergent stories, optional assisted play）**：Legends 不做 AI prose（D12 的 assisted play 与 D22 的 AI prose 都是可选后置）；Legends 只用离线 zh-CN 模板。
- **ROADMAP Deferred scope（`ROADMAP.md:24`）**：cloud、AI prose、visual mod editors、advanced branching、multiplayer、large wars、detailed manufacturing、immortality、advanced realms 全都不在 M8；M9（declarative rules、mod manager、visual editors、total conversions）全部不做。`knowledge-12`、`supernatural` 等 M7 切片只读保留。

## 2. 冻结契约、迁移链与架构边界（决议 2–4、11）

### 2.1 冻结版本与身份

| 项 | 冻结值 | 位置 |
|---|---|---|
| Engine | `M8_ENGINE_VERSION = '0.10.0'` | `src/simulation/core/m8Types.ts`（新建；不改 `m7Types.ts`） |
| World schema | `M8_SCHEMA_VERSION = 10` | 同上 |
| Event format | `M8_EVENT_FORMAT_VERSION = 8` | 同上 |
| Content pack | `M8_CONTENT_PACK_ID = 'shinobi-m8'`、`M8_CONTENT_VERSION = '1.0.0'`、`M8_CONTENT_PACK_VERSION = 'shinobi-m8@1.0.0'`（4 条历史起点内容记录） | `src/simulation/core/m8Types.ts` + `m8Content.ts` |
| Durable header / nested portable history | `M8_DURABLE_FORMAT_VERSION = 7`、`M8_PORTABLE_HISTORY_FORMAT_VERSION = 7` | `src/persistence/m8Archive.ts` |
| Portable outer envelope | `M8_PORTABLE_OUTER_FORMAT_VERSION = 2`（JSON 文档 + 可选 gzip）；`compression: 'gzip' \| 'none'` | 同上 |
| 便携上限 | `M8_MAX_PORTABLE_FILE_BYTES = 16 * 1024 * 1024`（16,777,216）、`M8_MAX_PORTABLE_DOCUMENT_BYTES = 64 * 1024 * 1024`（67,108,864）；冻结 `MAX_ARCHIVE_BYTES = 8,388,608` 仅留给 M7 读取器/写器 | `m8Archive.ts`（不改 `archive.ts` 的常量） |
| IndexedDB | `shinobi-chronicles-m8`，version `1`；stores：`m8Worlds`（keyPath `worldKey` = `${worldId}#${branchId}`）、`m8Checkpoints`（keyPath `checkpointId` = `${worldKey}@${revision}`，index `worldKey`）、`m8Quarantine`（autoIncrement）、`m8Snapshots`（keyPath `snapshotId`，index `worldKey`）、`m8Branches`（keyPath `worldKey` = `${worldId}#${branchId}`，非唯一 index `worldId`） | `src/persistence/m8Store.ts` |
| 世界 ID | `deriveM8WorldId({contentHash, seed, origin}) = deriveStableId('world', canonicalJson(['0.10.0', 10, contentHash, seed, origin]))`；控制者 ID 同公式 `'player'` | `m8State.ts` |
| `origin` 联合 | `'new'` \| `'historical:<60\|120\|180\|240>'` \| `'migrated:<64 hex>'`（分支不改 origin、不改 worldId） | `m8Types.ts` / `m8State.ts` |
| 容量 | 沿用 D32：512 总记录 / 128 在世；M7 新数组上限不变 | 复用 `M6_MAX_*`/`M7_MAX_*` 并在 `m8Types.ts` 重命名导出 |
| 沙盒设置 | 沿用 `M5_SANDBOX_SETTINGS_VERSION = 1`，M8 不加设置项 | 复用 `m5Types.ts` |
| 分支/快照上限 | `M8_MAX_BRANCHES_PER_WORLD = 4`（含 main）、`M8_MAX_SNAPSHOTS_PER_BRANCH = 4`、`M8_CHECKPOINTS_PER_BRANCH = 3`、`M8_MAX_BRANCH_LABEL_LENGTH = 40` | `m8Types.ts`（持久层常量） |
| 历史起点 | `M8_MAX_HISTORICAL_START_MONTHS = 240`、`M8_HISTORICAL_START_MONTHS = [0, 60, 120, 180, 240]`（内容菜单为后 4 项） | `m8Types.ts` + `m8Content.ts` |
| Legends | `M8_LEGENDS_KINDS = ['person','family','place','technique','artifact','event']`、`M8_LEGENDS_MAX_ENTRIES_PER_KIND = 200`、`M8_LEGENDS_PAGE_SIZE = 50`、`M8_LEGENDS_MAX_TIMELINE = 200`、`M8_LEGENDS_EVENT_TYPES`（封闭主要事件类型表） | `m8Types.ts` |

**常规升级（只写契约与迁移，不需 D 行）**：版本串/格式号、内容包、`m8WorldCreation.upgradeM7StateToM8`、v8 `world_upgraded` 标记、`m8Archive`/`m8Migration`/`m8Store`、`m8-portable-archive.json(.gz)` canary、`compat-expected.json` 加 `hashM8WorldState`、`tools/v2-gate.ts` `m8` 登记。**需 D 行**：D41（版本/分支快照上限/无新切片/outer 2）、D42（历史起点/选择/replay）、D43（快照/分支/隔离/无 merge）、D44（Legends）、D45（分享/压缩便携包/上限/R3 修复）。

### 2.2 迁移链语义

- 直接迁移源只有 M7（schema 9、engine `0.9.0`）。`m8Migration.ts` 提供 `migrateM7WorldToM8`（stored）与 `migrateM7PortableWorldToM8`（portable v1 明文），以及冻结链薄包装：`migrateM0ArchiveToM8`…`migrateM6WorldToM8`、`migrateM3PortableWorldToM8`/`migrateM4PortableWorldToM8`/`migrateM5PortableWorldToM8`/`migrateM6PortableWorldToM8`（先经冻结 M7 迁移器到 M7，再做 M7→M8），一次原子提交，只写最终 M8 世界与源保留记录；源字节保留在源库（`shinobi-chronicles-m7` 或源便携文本）不改写，沿用 M7 的 `sourceHistoryDigest` + `migrationId` + 同源幂等/变源冲突语义。
- M7→M8 新增事件**只有 1 条**：v8 `world_upgraded` 标记（沿用 `world_upgraded` 类型名）：`{ sourceWorldId, sourceEngineVersion: '0.9.0', sourceSchemaVersion: 9, sourceArchiveFloorSequence, sourceLegacyEventsUnavailable, sourceHistoryDigest, targetEngineVersion: '0.10.0', targetSchemaVersion: 10, targetOrigin: state.origin, targetContentVersion: 'shinobi-m8@1.0.0', targetContentHash, migrationId }`，`budgetClass: 'migration'`、`commandExecutionId: null`。`M8_MAX_MIGRATION_EVENTS = 55 + 1 = 56`，迁移源月事件上限 `M8_MAX_MIGRATION_SOURCE_MONTH_EVENTS = M7_MAX_EVENTS = 2,119`。整库只有 1 个 v8 标记（固定在 `worldUpgradedSequence`）；标记之前允许冻结 M7 archive schema 接受的历史事件（包括 M0/M1/M2 链保留的无版本及 format 1/2 legacy，以及 format 3–7 与既有升级标记），原样保留；标记及之后严格 format 8。
- 迁移不改写任何 M7 切片值：`characters`（含其已派生 ID，冻结为不透明字符串）、`economy`、`politics`、`civics`、`supernatural`、`relationships`、`memories`、`goals`、`activities`、`parentage`、`completedTeachings`、`clans` 等全部保留；只改 `schemaVersion`、`engineVersion`、`worldId`、`controllerId`、`origin`、`content`、追加标记事件、`eventSequence`、`worldUpgradedSequence`、`diagnostics`、`currentMonthEventCount`。（I-28）
- 新 M8 世界（`origin: 'new'`）与历史起点世界（`origin: 'historical:<N>'`）走 `createM8World`：月 0 自举 = 冻结 M5 自举 + 既有 v4/v5/v6/v7 标记链 + **v8 标记（`targetOrigin` = 世界 origin）**。先例（`m7WorldCreation.ts:251-368`）：新世界经 `upgradeM6StateToM7(m6, {origin:'new'})` 产生，v7 标记的 `sourceWorldId` = 基底世界 id、`migrationId`/`sourceHistoryDigest` 按同公式计算；M8 照此在 `upgradeM7StateToM8(m7, {origin})` 生成 v8 标记，`sourceEngineVersion '0.9.0'`/`sourceSchemaVersion 9`；**v8 标记一律 `budgetClass: 'migration'`**（沿用 M7 `m7WorldCreation.ts:288` 先例：新世界与迁移同一处理，故月 0 包络比 M7 多 1 条）；历史起点的前史在标记之后由真实 M8 月引擎推进 N 个月（§5）。
- **验证器分工**：冻结的 M0–M7 验证器、迁移器、读取器、引擎、内容、测试一字不改；M8 严格验证器 `createM8WorldStateSchema`（`m8State.ts`）对冻结 `refineWorldStateReferences`/`refineM3*`/M7 refiners 只复用不修改；`m8WorldStateObjectSchema = m5WorldStateObjectSchema.extend({...与 M7 相同的键，版本字面量与事件联合换为 M8})`。冻结 M0–M7 读取器必须拒绝 M8 状态/事件/头/便携包（M8-P-08）；M8 读取器拒绝 schema ≤9（除迁移包装）与更高格式。**维护例外（2026-12-24，architect 裁定「M5–M8 archive union 版本成功快路径」，裁定卡 `t_6b6e184b` 评论 #616）：** M5–M8 archive event union 组合允许以受控辅助器在安全识别出当前层 `eventFormatVersion`（普通对象自有数值数据属性）时先试本层 emitted schema，失败或其它输入一律回退原 union；成功输出（含默认值、键顺序、未知键策略）与失败 issue 树/顺序原样保留，语义、schema、事件/存档字节、hash 与 M9 I-31 均不变。

### 2.3 兼容 fixture 扩展

- `tests/fixtures/m7-portable-archive.json`（4,160,981 B，月 36，6,132 事件）作为 **M7→M8 迁移输入**；M8 完整性测试断言迁移后 `schemaVersion === 10`、`sourceHistoryDigest`/`migrationId` 语义正确、`hashM8WorldState` 与 `compat-expected.json` 新键吻合。
- `tools/gen-compat-fixtures.mts` 扩展：从真实 M8 writer 生成 `tests/fixtures/m8-portable-archive.json`（**明文 v2 信封 JSON**，月 ≥ 36，必须含 ≥1 次 `select_start_character`（若起点世界在起始月）、≥1 个 M7 切片非空、完整事件链；用于证明 v2 信封与 M7 切片跨存档/导出往返）与 `tests/fixtures/m8-portable-archive.json.gz`（同文档 gzip 字节，用于 gzip 导入路径），作为 M9 前向 canary；`tests/fixtures/compat-expected.json` 每条链新增 `hashM8WorldState`（旧 `hashM5WorldState`/`hashM6WorldState`/`hashM7WorldState` 值不动）。

### 2.4 引擎复用决议（回应 M7 R5）

**现状**：M7 已把 M5/M6 月度装配提升到 `monthCore.ts`（`extraStages`/`finalize`/`isRealmBound` 注入点，`monthCore.ts:231,235`），`m7Engine.ts` 只负责命令面、查询与 `<M7>` finalize（`m7Engine.ts:1476-1599`）。

**决议（冻结）**：
1. **`monthCore.ts` 在 M8 一字不改**（M7 golden 哈希依赖它）；M8 不新增任何月度阶段（M8 无新的月度规则）。
2. `src/simulation/core/m8Engine.ts` 按 M1→M7 先例为**新世代引擎模块**：`advanceM8Month` 调 `monthCore.advanceGenerationMonth`，注入与 M7 完全相同的钩子（`extraStages` = M7 的 `runM7ExtraStages` 路线 + 无 M8 阶段；`finalize` = `finalizeM8Month`，即 `finalizeM7Month` 的等价实现 + M8 schema；`isRealmBound` 同 M7）；`executeM8Command` = M7 的 9 条公共命令（`advance`、7 条 M7 命令、`create_birth`）+ 1 条 `select_start_character`。命令分发中新增的规则逻辑放进纯函数 `src/simulation/history/selection.ts`，`m8Engine.ts` 只加一个分发分支 + 1 条事件构造。
3. **R5 债务关闭**：`isRealmBound` 钩子语义（领域访客被排除出空闲决策/合约候选/到达判定）在 M8 与 M7 完全一致，M7 世界继续由冻结 `m7Engine`（不经 monthCore）驱动，因此不存在语义差引入；若将来要重写旧引擎，另立 architect 卡。
4. `m7Engine.ts` 与 M7 一切模块保持冻结；M8 vs M7 月语义等价由 `tests/integration/m8ReplayParity.test.ts` 守住（§9.4）。
5. 东批：`m8Engine.ts` 预计 ~1,800 行，其中 ~1,600 行是与 `m7Engine.ts` 同构的克隆（命令信封校验、月度预算上下文、查询接线）——接受为已披露复制债务（先例 M5/M6/M7），唯一新逻辑隔离在 `history/selection.ts`；C2 卡注释写明。

### 2.5 新文件清单与层边界（层 1，C1 契约卡冻结为 owner 清单）

| 文件 | 层 / 所有权 | 说明 |
|---|---|---|
| `src/simulation/core/m8Types.ts` | 契约（C1） | 版本/上限/预算常量、zod 事件（含 `historical_start_selected`）、`origin` 联合、state 对象 schema 片段、`M8_EVENT_TYPES`/`M8_EVENT_BUDGET_CLASSES_BY_TYPE`、Legends 常量与 `M8_LEGENDS_EVENT_TYPES` |
| `src/simulation/core/m8Budget.ts` | 契约（C1） | `checkM8EventBudget`（复用 M7 表）、`M8_COMMAND_EVENT_CAPS`（`select_start_character: 1`）、`currentMonthBudgetCounts` 24 类重建 |
| `src/simulation/core/m8Commands.ts` | 契约（C1） | `m8CommandSchema`（M7 命令联合 + `select_start_character`）、strict payload、`m8CommandFingerprint`、`M8_ONLY_REJECTION_CODES`（`HISTORICAL_SELECTION_CLOSED`）与复用码 |
| `src/simulation/core/m8State.ts` | 契约（C1） | `createM8WorldStateSchema`（复用冻结 refiners + M8 边界/身份/事件校验）、`hashM8WorldState`、`deriveM8WorldId`/`deriveM8ControllerId`、`checkM8WorldInvariants` |
| `src/simulation/core/m8Content.ts` | 契约（C1） | `createM8ContentRegistry()`（M7 注册表 + `shinobi-m8@1.0.0` pack，4 条 `m8_historical_start` 记录）、`m8Content()`；registry 只加法式注册（`m8_historical_start` 定义种类） |
| `src/simulation/history/{types,legends,selection}.ts` | 纯规则（C4） | Legends 条目/索引类型与纯构建器、历史选择窗口纯谓词；**不 import** `core/m*Engine*`、`core/m8*`、persistence、workers、app（状态/内容/事件以投影参数注入） |
| `src/simulation/core/m8Engine.ts` | 引擎（C2） | `executeM8Command`、`advanceM8Month`、`finalizeM8Month` |
| `src/simulation/core/m8WorldCreation.ts`、`m8Queries.ts` | 引擎/查询（C3） | `createM8World`（含前史循环与派生命令 id）、`upgradeM7StateToM8`、`m8PrehistoryAdvanceCommandId`；查询生产器（`list_*` 同 M7 + `legends_overview`/`legends_list`/`legends_entry`）；`RngStreams.fromSeed` 的 M8 唯一允许文件 = `m8WorldCreation.ts`（仅前史自举时按 M7 先例沿用 `createM7World`/`createM6World` 内部调用，不新增流） |
| `src/persistence/m8Archive.ts` | 持久（C5a） | v2 信封（含 gzip 编解码器：`encodeM8PortableArchive`/`decodeM8PortableArchive` 异步、流式大小守卫）、`M8DurableHeaderV7`、`M8PortableHistoryV7`、严格校验、`IMPORT_*`/`EXPORT_TOO_LARGE` 码 |
| `src/persistence/m8Migration.ts`、`m8Store.ts` | 持久（C5b） | M7→M8 与 M0…M7 链包装；`shinobi-chronicles-m8` 五 store、分支/快照/checkpoint/隔离/恢复/删除、`migrateStored`（经 `openM7SaveStore`……见注） |
| `src/workers/{m8Protocol,m8EngineService,m8EngineClient,m8EngineWorker}.ts` | worker（C6） | 新 op 与查询种类；`export` 返回 `{fileName, encoding, base64, sha256, byteLength}`；`importPortable { base64 }`；分支/快照/历史起点 op |
| `src/app/{m8App,m8View,m8Localization}.ts`、`src/app/main.ts` | UI（C7） | 「时间线」页签（历史起点/起点角色/快照/分支/Legends/导出导入）；`main.ts` 仅接线 |
| `src/persistence/worldLock.ts` | 复用（不改） | 锁名改为按 `worldKey`：传给 `createWorldLock` 的 name 用 `${worldId}:${branchId}`（调用点在 `main.ts`，C7 接线；`worldLock.ts` 本身不改） |
| `tests/unit/m8Contract.test.ts` | 契约测试（C1；此后每张 C 卡必跑） | 常量/版本/命名/owner 清单/事件类型表/Legends 常量/文件存在与层边界静态断言；schema 10 键集 == schema 9 键集（除版本） |
| `tests/integration/m8ReplayParity.test.ts` | 引擎测试（C2） | M7 vs M8 月事件对照（≥4 月动态）与同种子 M8 两次哈希相等 |

注：`m8Store.ts` 的 `migrateStored` 需要读 M7 所在 DB。M7 的 `openM6SaveStore` 只在 `m7Store.ts:21` 内部使用；C5b 允许在 `m8Store.ts` 内 import `openM7SaveStore`（`m7Store.ts` 已导出），**不改 `m7Store.ts`**。

层依赖（沿用 M5.5/M6/M7）：`simulation < persistence < workers < app`。`eslint.rules.js`（C9b 独占）：
- 新块 `src/simulation/history/**`：同 `supernatural` 块，额外 `no-restricted-imports` 禁 `**/core/m*Engine*`、`**/core/m8*`（并禁 persistence/workers/app，已有通配）。
- `SEED`（`eslint.rules.js:32` 文案与 `:105` 豁免）加 `src/simulation/core/m8WorldCreation.ts`。
- `CLOCK_OWNER_FILES`（`:97-100`）加 `src/persistence/m8Store.ts`、`src/app/m8App.ts`。
- `ARCHIVE_MODULES`/`ARCHIVE_PUBLIC_NAMES` 扩 `**/persistence/m8Archive`、`**/persistence/m8Migration` 与其公开名（`createM8PortableArchive`、`encodeM8PortableArchive`、`decodeM8PortableArchive`、`parseM8PortableArchive`、`M8PortableArchive`、`M8DurableHeaderV7`、`M8PortableHistoryV7`、`migrateM7WorldToM8`、`migrateM7PortableWorldToM8`、`migrateM0ArchiveToM8`…`migrateM6WorldToM8`、`M8MigrationResult`、`M8ArchiveValidationOptions` 等——C1 契约测试列全表）。
- `CompressionStream`/`DecompressionStream`/`Blob`/`Response`/`TextDecoder` 不在现有 `RANDOM`/`ENTROPY`/`SIM_TIME` 禁列（`eslint.rules.js:7-25` 只禁 `Math.random`、`Date`/定时器、`performance.*`/`crypto.*`），无需新豁免；新代码仍必须过 `npm run lint` 且不靠新增豁免。

## 3. 内容、规模与上限常数（决议 3、4、6、7、9、11）

全部落 `m8Types.ts`（常量/zod）与 `m8Content.ts`（4 条历史起点内容记录，`kind: 'm8_historical_start'`：`{ months: 60|120|180|240, labelKey }`；600? 无 —— 只有 4 条）。数值为本轮 architect 冻结；**无「T」可调旋钮**（M8 不引入随机数值规则；所有常量改动回 architect）。

| 常量 | 值 | 说明 |
|---|---:|---|
| `M8_ENGINE_VERSION` / `M8_SCHEMA_VERSION` / `M8_EVENT_FORMAT_VERSION` | `0.10.0` / `10` / `8` | §2.1 |
| `M8_CONTENT_PACK_VERSION` | `shinobi-m8@1.0.0` | 内容包 |
| `M8_DURABLE_FORMAT_VERSION` / `M8_PORTABLE_HISTORY_FORMAT_VERSION` / `M8_PORTABLE_OUTER_FORMAT_VERSION` | `7` / `7` / `2` | §2.1 |
| `M8_MAX_HISTORICAL_START_MONTHS` / `M8_HISTORICAL_START_MONTHS` | `240` / `[0,60,120,180,240]` | 前史月数菜单（0 即 `origin 'new'`） |
| `M8_MAX_BRANCHES_PER_WORLD` | `4` | 含 `main` |
| `M8_MAX_SNAPSHOTS_PER_BRANCH` | `4` | 第 5 个拒 `SNAPSHOT_LIMIT` |
| `M8_CHECKPOINTS_PER_BRANCH` | `3` | 沿用 `m7Store.ts:313` |
| `M8_MAX_BRANCH_LABEL_LENGTH` | `40` | 去空白后 1..40 字符；同一世界内唯一 |
| `M8_MAX_PORTABLE_FILE_BYTES` | `16_777_216` | 16 MiB，文件（压缩或明文）字节上限 |
| `M8_MAX_PORTABLE_DOCUMENT_BYTES` | `67_108_864` | 64 MiB，解压后 JSON 文本上限 |
| `M8_LEGENDS_KINDS` | 6 类 | `person`/`family`/`place`/`technique`/`artifact`/`event` |
| `M8_LEGENDS_MAX_ENTRIES_PER_KIND` / `_PAGE_SIZE` / `_MAX_TIMELINE` | `200` / `50` / `200` | 每类条目上限、每页行数、详情时间线条数 |
| `M8_MAX_INITIALIZATION_EVENTS` | `531` | `M7_MAX_INITIALIZATION_EVENTS (530) + 1`（月 0 的 v8 标记，`budgetClass:'migration'`，沿用 M7 先例） |
| `M8_MONTH_ZERO_ENVELOPE` | `851` | `531 + 64 × 5` |
| `M8_INDEPENDENT_CLASS_CAP_SUM` / `M8_ENCOUNTER_MONTH_ENVELOPE` / `M8_NO_ENCOUNTER_MONTH_ENVELOPE` | `2,087` / `2,082` / `2,065` | 同 M7（无新类） |
| `M8_MAX_EVENTS` = `M8_MONTH_EVENT_CAP` | `2,119` | 同 M7 |
| `M8_MAX_ADVANCE_RESULT_EVENTS` | `1,271,400` | `2,119 × 600`（同 M7） |
| `M8_MAX_MIGRATION_EVENTS` / `M8_MAX_MIGRATION_SOURCE_MONTH_EVENTS` | `56` / `2,119` | `55 + 1` / `M7_MAX_EVENTS` |
| `M8_LEDGER_MONTHLY_CAP` / `_MONTH_ZERO_CAP` / `_RETENTION_TAIL_CAP` | `548` / `256` / `1,096` | 同 M7 |
| `M8_EVENT_BUDGET_CLASSES` | 24 类（同 M7） | 无新类 |
| `M8_EVENT_TYPES` | 24 个（23 M7 + `historical_start_selected`） | `historical_start_selected` 只允许 `public_command` |
| `M8_MAX_PUBLIC_COMMAND_EXECUTIONS` / `M8_PUBLIC_COMMAND_CAP` / `_MONTH_ZERO_CAP` / `_ENCOUNTER_CAP` | `64` / `315` / `315` / `310` | 同 M7（`M6_MAX_PUBLIC_COMMAND_*`） |
| `M8_EVENT_TYPES` 的 `world_upgraded` | v8 标记仅 1 条（固定在 `worldUpgradedSequence`） | 其余 M7 类型沿用 M7 语义 |
| RNG 流 | **无新增** | 前史走正常月引擎（`world.pulse`/`character.roster`/`character.ai` 与 M7 六流） |

## 4. 数据模型与不变量（决议 3、5、6、7）

### 4.1 schema 10 的差异（无新状态切片）

`m8WorldStateObjectSchema = m5WorldStateObjectSchema.extend({...})`，键集合与 `m7WorldStateObjectSchema`（`m7Types.ts:1178-1187`）**逐键相同**（`schemaVersion` 字面量 `10`、`engineVersion` 字面量 `'0.10.0'`、`events` 为 M8 事件联合数组、`politics`/`economy`/`civics`/`supernatural` 复用 M7 定义、`currentMonthEventCount` 上限 `M8_MONTH_EVENT_CAP`）。另：
- `origin` 字段（M5 基座）在 M8 schema 放宽为 `z.union([z.literal('new'), z.string().regex(/^historical:(60|120|180|240)$/), z.string().regex(/^migrated:[0-9a-f]{64}$/)])`。
- 事件联合新增 1 个变体：

```ts
type HistoricalStartSelectedEvent = {
  eventFormatVersion: 8; type: 'historical_start_selected'; visibility: 'objective';
  budgetClass: 'public_command'; commandExecutionId: string; // 非 null
  payload: { previousCharacterId: string | null; nextCharacterId: string; prehistoryMonths: 0 | 60 | 120 | 180 | 240 };
  // participants = [{ kind: 'character', id: nextCharacterId }] + (previousCharacterId === null ? [] : [{ kind: 'character', id: previousCharacterId }])
};
```

- **分支、快照、Legends、历史起点元数据都不进状态**：分支 = 持久层 `m8Branches` + 记录键的 `branchId` + durable header v7 的 `{ branchId, parentBranchId, forkRevision }`；快照 = `m8Snapshots`（复制 head 记录 + 元数据）；历史起点 = `origin` 与事件；Legends = 纯函数输出。
- **为什么不在 header 里放历史起点月数**：`origin = 'historical:<N>'` 已携带 N，header 的 `origin` 字段原样复制 state.origin；起始月 = N（`historical:<N>`）、0（`new`）、迁移月（`migrated:*` 的 v8 标记 `monthIndex`，即源世界月）、fork 月（分支世界不提供选择窗口）。

```ts
// durable header v7（M8DurableHeaderV7）= M7 header v6 字段（formatVersion 7、engineVersion 0.10.0、schemaVersion 10、
// origin 联合、contentVersion 'shinobi-m8@1.0.0'、……）+ { branchId: string; parentBranchId: string | null; forkRevision: number | null }
// portable history v7（M8PortableHistoryV7）= M7 history v6 字段（formatVersion 7、worldId、…、events、checksum）
```

### 4.2 不变量（每条必须有负例拒绝 + 「任意合法命令/推进/分支/导入序列后成立」的 fast-check 属性测试；先红后绿）

**状态不变量（`m8State.ts`，由 `createM8WorldStateSchema` 强制）**

| ID | 不变量 | 负例例子（必须被拒且 message 带 `[I-xx]`） |
|---|---|---|
| I-17 | 身份与 origin：`worldId === deriveStableId('world', canonicalJson(['0.10.0', 10, content.hash, seed, origin]))`；`controllerId === deriveStableId('player', '0.10.0|' + worldId + '|controller|' + seed)`；`origin` ∈ 联合；`origin === 'historical:<N>'` ⇒ `clock.monthIndex >= N`；`schemaVersion === 10`、`engineVersion === '0.10.0'` | 改 worldId；`origin='historical:30'`；`origin='historical:120'` 而 `monthIndex=60`；schemaVersion 9 |
| I-18 | format-8 边界：`events` 中恰有 1 条 `world_upgraded` v8 标记在 `worldUpgradedSequence`（位于 floor..eventSequence 内），其 payload `sourceEngineVersion='0.9.0'`、`sourceSchemaVersion=9`、`targetEngineVersion='0.10.0'`、`targetSchemaVersion=10`、`targetOrigin === state.origin`、`targetContentVersion='shinobi-m8@1.0.0'`、`targetContentHash === state.content.hash`；标记之前无 v8 事件、标记之后全部是 v8；v8 的 `world_upgraded` 只能出现在该序列；`historical_start_selected` 只能 v8 | 两条 v8 标记；标记后出现 v7 事件；标记 payload targetContentVersion 写 `shinobi-m7@1.0.0`；`historical_start_selected` 用 format 7 |
| I-19 | 历史选择窗口：每世界（存档内）至多 1 条 `historical_start_selected`；它只能在 `origin ∈ {new, historical:<N>}` 且 `monthIndex === startMonth`（`new`→0、`historical:<N>`→N）且当月保留事件中它是首条非 advance 事件时出现；其 `payload.prehistoryMonths` === 起始月数；`payload.nextCharacterId === politics.controlledCharacterId`；`payload.previousCharacterId` === 世界初始受控角色（内容绑定的 S1 持有者派生的 characterId）；`migrated:*` / 分支世界不得含该事件 | 两条选择事件；`historical_start_selected` 出现在 monthIndex 5（`historical:60`）；nextCharacterId 与 `politics.controlledCharacterId` 不符；迁移世界含该事件 |
| I-20 | 预算与计数：`historical_start_selected.budgetClass === 'public_command'` 且 `commandExecutionId !== null`；`currentMonthBudgetCounts` 24 类与保留窗口/归档一致（沿用 M7 重算规则）；`currentMonthEventCount ≤ M8_MONTH_EVENT_CAP`；月 0 `≤ 851`；`M8_EVENT_BUDGET_CLASSES_BY_TYPE` 拒绝未知类型/错配类；`M8_MAX_MIGRATION_EVENTS = 56`（迁移世界恰 1 条 v8 标记 + 源事件）；缺类仅限合法旧前缀（pre-marker + 冻结 schema 接受的历史/无版本 + budgetClass === undefined），每月 ≤ M7_MAX_UNCLASSIFIED_LEGACY_EVENTS(97)；24 类分类和 + 未分类数 = 事件总数，未分类仍占总包络 | 选择事件挂 `initialization` 类；月 0 计数 852；未知 budgetClass `m8_monthly` |
| I-21 | 状态形状与 M7 同构：schema 10 的键集合 === schema 9 的键集合（契约测试）；不得出现 `branchId`/`snapshot`/`legends` 等状态字段（strict `.strict()` 拒绝未知键）；D32 512/128 不变；`supernatural` 等 M7 切片校验器不变 | 状态多出 `m8` 键；`characters` 129 在世；`supernatural` 缺字段 |
| I-22 | 迁移保真：`migrated:<sha256>` 世界 = 源 M7 世界按迁移规则映射：除 `schemaVersion`/`engineVersion`/`worldId`/`controllerId`/`origin`/`content`/`events`（追加 1 条 v8 标记）/`eventSequence`/`worldUpgradedSequence`/`diagnostics`/`currentMonthEventCount` 之外，所有字段与源逐字节深等；源 M7 事件原样保留；`migrationId`/`sourceHistoryDigest` 同 M7 公式；同源幂等、变源冲突 | 迁移时改写了某个 character 字段；丢了一条源事件；`migrated:` 后 origin 校验不过 |

**系统不变量（持久层/历史模块，由属性测试 + 负例强制；对应 `M8-P` 与 `M8-T-06`）**

| ID | 不变量 | 负责模块 / 测试 |
|---|---|---|
| I-23 | **分支隔离**：分支记录键唯一（`worldKey`）；对分支 A 的保存/推进/分叉/删除/snapshot 只写 A 的 `worldKey` 记录与 `m8Checkpoints`/`m8Snapshots` 的 A 索引项；分支 B 的记录、revision、哈希、事件数组在 A 的任意操作前后深等不变；同世界两分支共享 fork 前共同前缀，fork 后事件互不出现在对方 history；同一 fork 点同标签 → `BRANCH_NAME_TAKEN`；`M8_MAX_BRANCHES_PER_WORLD = 4` 之外 `BRANCH_LIMIT`；无 merge 代码路径 | `m8Store.ts`（C5b）+ `tests/persistence/m8Branches.test.ts`（属性 + 负例） |
| I-24 | **快照完整性 / 恢复即分叉**：快照记录的 `stateChecksum === hashCanonical(state)`、`state.worldId === worldId`、`state.revision === revision`、`header` 与 `history` 通过校验；`restoreSnapshot` 产生**新分支**且新分支 head 哈希 === 快照 `stateChecksum`、head revision === 快照 revision、源分支 head 不变；不存在任何「原地回退已有分支」的路径；`M8_MAX_SNAPSHOTS_PER_BRANCH = 4` 之外 `SNAPSHOT_LIMIT` | `m8Store.ts`（C5b）+ `tests/persistence/m8Snapshots.test.ts` |
| I-25 | **删除清理 / 无悬挂**：`deleteBranch` 拒绝 main（`BRANCH_CANNOT_DELETE_MAIN`）与有子分支者（`BRANCH_HAS_CHILDREN`）；成功后该分支的 world 记录、checkpoints、snapshots、branch 记录在同一 readwrite 事务中全部消失；每条 branch 的 worldKey === worldId + '#' + branchId，且与对应 world 记录的 worldKey/worldId/branchId 一致；非 null parentBranchId 必须在同一 worldId 内解析到现存分支；checkpoint/snapshot 的 worldKey 必须解析到所属 world 和 branch，记录身份/header 分支字段相符。成功删除只清该完整 worldKey，另一世界即使同名 main 也不受影响。 | `m8Store.ts`（C5b）+ `tests/persistence/m8BranchLifecycle.test.ts` |
| I-26 | **便携包往返与上限**：`decode(encode(x))` 后 `hashM8WorldState`、`history.checksum`、事件数组深等（gzip 与明文两路）；`encode` 拒绝 > 16,777,216 B 文件（`EXPORT_TOO_LARGE`）与 > 67,108,864 B 文档；`decode` 拒绝 16,777,217 B（`IMPORT_TOO_LARGE`）、文档超限（流式早停 `IMPORT_TOO_LARGE`）、非 gzip 且非 JSON（`IMPORT_INVALID_JSON`）、截断 gzip（`IMPORT_INVALID_ARCHIVE`）、checksum/历史篡改（`IMPORT_CHECKSUM_MISMATCH`）、engine/schema 不符（`IMPORT_INCOMPATIBLE` / `IMPORT_UNSUPPORTED_VERSION`）；失败不写任何记录 | `m8Archive.ts`（C5a）+ `tests/persistence/m8Archive.test.ts` |
| I-27 | **Legends 只读与确定性**：`buildLegendsIndex` 不修改输入（`structuredClone` 前后深等）、无副作用、同输入同输出、对输入数组顺序不敏感（内部按稳定键排序）；每类条目 ≤200；`legends_entry` 时间线 ≤200 且按 `(monthIndex, sequence)` 升序；`historyGap` 字段在 `archiveFloorSequence > 1 || legacyEventsUnavailable > 0` 时必填；不产生事件、不写存储 | `history/legends.ts`（C4）+ `tests/unit/history/legends.property.test.ts` |
| I-28 | 迁移保真（同 I-22 的系统侧断言，覆盖 stored/portable 两条链与 M0…M6 冻结链包装）；且 M7 切片在导入→导出→导入后不变 | `m8Migration.ts`（C5b）+ `tests/persistence/m8Migration.test.ts` |

### 4.3 确定性、RNG 与「兼容重放」

- **无新 RNG 流**：历史起点前史不引入新流，它调用的是与普通月份完全相同的 `advanceGenerationMonth` 路径（世界 `rng` 快照按原规则逐月推进）。因此「同种子 + 同命令序列」的 M8 世界与「同种子 + 前史」的哈希遵循同一条确定性规则。
- 确定性判据（同 TESTING.md「Determinism」）：同版本/内容/种子/命令 → 同 `hashM8WorldState` 与事件序列；save/resume 等价于不中断；export→import（gzip 与明文）等价；快照恢复 = 分叉等价；M7→M8 迁移后新增命令的重放确定性。
- **M7 vs M8 月语义等价（对等 M7-C2 的前缀对照，`tests/integration/m7MonthCore.test.ts:324-400` 为先例）**：同种子、同内容基、同命令脚本，M7 冻结引擎世界与 M8 世界逐月对照 M0–M7 事件（类型/序列/关键 payload/预算类一致；ID 与版本字段按 C2 卡冻结的比较方式归一化），动态月数 ≥4；不一致即停手升级 architect（不得改 `m7Engine.ts`/`monthCore.ts` 迁就）。
- **压缩字节不要求跨运行时一致**（zlib 实现差异）；证据记录文件 sha256 与解压后的 `hashM8WorldState` 两个层次。

## 5. 历史起点与历史选择（决议 4、5）

### 5.1 `createM8World`

```ts
export interface CreateM8WorldOptions {
  readonly seed: string;                                // 1..128，同 M7 trim 规则
  readonly professionId?: string | null;                // 沿用 M5/M7 起始职业参数
  readonly historicalStartMonths?: 0 | 60 | 120 | 180 | 240; // 缺省 0
  readonly registry?: ContentRegistry;
}
```

- `N = historicalStartMonths ?? 0`；`origin = N === 0 ? 'new' : \`historical:${N}\``。不在菜单的 N → 抛 `INVALID_HISTORICAL_START`（UI/worker 层映射为拒绝，不产生任何存储记录）。
- 步骤：(1) 冻结 M5 自举 → 既有 v4…v7 标记链（内部调 `createM7World` 基底，世界 id 按 M8 公式重派生：**注意**——这与 M7 的 `upgradeM6StateToM7` 同构：基底世界用 M7 版本派生一次，再 `upgradeM7StateToM8` 用 M8 版本重派生 `worldId`/`controllerId`，角色 ID 保持基底已派生的字符串不变；`origin` = 世界 origin)。(2) 追加 v8 `world_upgraded` 标记（§2.2）。(3) 若 N > 0：从月 0 起对 m = 1..N 依次调用 `advanceM8Month`（`interruptionPolicy: 'none'`），每月命令 id 用 `m8PrehistoryAdvanceCommandId(worldId, m) = deriveStableId('cmd', \`m8-prehistory|${worldId}|${m}\`)`、预算上下文与普通 `advance` 完全同构（`commandPrefix: 'm8-month'`，月度 `public_command` 类）。前史期间受控角色死亡按冻结 M5 继任规则自动转移（与手动推进 N 月完全一致）；若无继承人则回 observer 模式（`politics.controlledCharacterId === null`），此时仍可用 `select_start_character` 选定任意在世角色（§5.2）。
- 结果状态：`clock.monthIndex === N`、`revision` 等于前史推进月数（与逐月 `advance` 相同累加）、archive 自序列 1 连续、无 `historical_start_selected` 事件。**`N=0` 时哈希必须与 `createM8World({seed})` / 单参数调用完全一致**（同一路径，无特例）。
- **成本与交互**：N=240 的前史是 240 次真实月推进（Node 基准 `baseline:m7` p50 ≈ 0.6 s/月 ⇒ 约 2.5–4 分钟量级，浏览器 worker 未实测）。因此 `create` op 必须：逐月上报进度（复用 M7 的 progress 消息形状，`completedMonths/totalMonths` 语义改为前史月数）、支持 `cancel`（取消则不写任何存储记录、不残留半成品世界）、并在 UI 显示进度与可取消。**上界与耗时是披露项**（M8-R3），若 240 月超过 15 分钟则回 architect 缩菜单（不得擅自改菜单）。

### 5.2 `select_start_character`（唯一新增公共命令）

```ts
{ kind: 'select_start_character', commandId, actorId: 'player', characterId }
```

- 允许条件（全部成立，否则拒绝且状态不变）：`origin ∈ {'new', 'historical:<N>'}`；`clock.monthIndex === startMonth`（`new`→0，`historical:<N>`→N）；起始月保留事件中没有 `historical_start_selected`；`characterId` 存在且 `status === 'living'`。
- 成功：`draft.politics.controlledCharacterId = characterId`；追加 1 条 `historical_start_selected`（payload 见 §4.1：`previousCharacterId` = 调用前 `politics.controlledCharacterId`（可为 `null`？——`new`/`historical` 起始必有内容绑定的初始受控者；若前史导致 observer 模式则为 `null`，因此 payload 的 `previousCharacterId` 允许 `string | null`，I-19 相应写为「`previousCharacterId` 要么为 `null`（前史后 observer）要么等于世界初始受控角色」）；`revision += 1`；`commandLog` 追加幂等记录；budgetClass `public_command`、事件上限 1（`M8_COMMAND_EVENT_CAPS.select_start_character = 1`）。
- 拒绝码（封闭）：`HISTORICAL_SELECTION_CLOSED`（起始月已过 / 已有选择事件 / `origin` 为 `migrated:*` 或分支 / 非起始月）；`CHARACTER_UNAVAILABLE`（不存在或已故）；`INVALID_COMMAND`（未知 kind 或多余字段）。重复 commandId → `duplicate` 幂等返回（沿用 M7）。
- 窗口关闭无需状态字段：一旦发生任何 `advance`（`monthIndex` 增 1），`clock.monthIndex !== startMonth` ⇒ 永远 `HISTORICAL_SELECTION_CLOSED`；分支世界的 `origin` 不是 `new`/`historical` ⇒ 永远关闭；迁移世界 `origin = migrated:*` ⇒ 关闭。
- 迁移世界/分支世界不改变既有受控者：`migrated:*` 保留 M7 的 `politics.controlledCharacterId`；分支复制源状态。

## 6. 快照与分支（决议 6、7、8）

### 6.1 持久记录

```ts
// m8Branches, keyPath 'worldKey', non-unique index 'worldId'
type M8BranchRecord = { worldKey: string; branchId: string; worldId: string;
  parentBranchId: string | null; forkRevision: number | null; forkMonthIndex: number | null;
  label: string; createdAtEpochMs: number; createdBy: 'new' | 'migrated' | 'branch' | 'import' };
// m8Worlds, keyPath 'worldKey'
type M8WorldRecord = { worldKey: `${worldId}#${branchId}`; worldId: string; branchId: string; revision: number; monthIndex: number;
  savedAtEpochMs: number; state: M8WorldState; stateChecksum: string; header: M8DurableHeaderV7; history: M8PortableHistoryV7 };
// m8Checkpoints: { checkpointId: `${worldKey}@${revision}`, worldKey, ...record }   （每分支自动 3 份，裁剪规则同 M7）
// m8Snapshots:  { snapshotId: deriveStableId('snapshot', `${worldKey}|${revision}|${label}`), worldKey, worldId, branchId,
//                 label, createdAtEpochMs, revision, monthIndex, state, stateChecksum, header, history }
```

`worldKey` 严格等于 `${worldId}#${branchId}`；`branchId` 仅在所属世界内唯一，不是全库身份；`main` 保持 `'main'`；派生分支公式不变；`parentBranchId` 保持逻辑 ID（不改 `worldKey`）；rename 只改 `label` 不改任何键；不增加 `branchId` 全库索引。

- `main`：`branchId = 'main'`、`label = '主线'`（zh-CN 键）、`parentBranchId = null`、`forkRevision = null`。
- 派生分支：`branchId = deriveStableId('branch', canonicalJson([worldId, label]))`；`parentBranchId` = 源分支；`forkRevision` = 源 head revision（从 head 分叉）或快照 revision（从快照分叉）；`forkMonthIndex` 对应月；`createdAtEpochMs` 由注入的 `now()` 提供（`m8Store` 是时钟 owner）。
- `header` 在每次写入时按「当前记录所属分支」重写 `{ branchId, parentBranchId, forkRevision }`（其余字段来自 state/history 计算，规则同 M7 `buildDurableParts`）。

### 6.2 操作（worker op，非引擎命令、不发事件、不改变 `state`）

| op | 语义与拒绝码 |
|---|---|
| `createBranch { worldId, branchId, label, from: 'head' \| { snapshotId } }`（`branchId` 为**源**分支） | 校验 label（trim、1..40、同世界唯一 → `BRANCH_NAME_TAKEN`）；世界分支数 < 4 → 否则 `BRANCH_LIMIT`；复制源记录（head 或快照）到新 `worldKey`，重写 header 分支字段并整体校验（不通过 → `BRANCH_SOURCE_INVALID`，不写入）；同一 readwrite 事务写 `m8Worlds` + `m8Branches`。**不**复制源分支的 checkpoints/snapshots。 |
| `listBranches(worldId)` | 按 `worldId` 列出 `m8Branches` + 每分支 head revision/monthIndex/savedAt（来自 `m8Worlds`），稳定排序（`branchId` 升序，main 恒首）。 |
| `renameBranch { worldId, branchId, label }` | 仅改 `label`（`branchId` 不变）；校验同上（唯一、1..40）。main 可改名（`branchId` 仍 `'main'`）。 |
| `deleteBranch { worldId, branchId }` | `branchId === 'main'` → `BRANCH_CANNOT_DELETE_MAIN`；存在 `parentBranchId === branchId` 的分支 → `BRANCH_HAS_CHILDREN`；否则在一个 readwrite 事务删除该分支的 world 记录、全部 checkpoints（index `worldKey`）、全部 snapshots（index `worldKey`）、branch 记录。 |
| `createSnapshot { label }` | 读当前分支 head 记录（必须已保存且通过校验），写入 `m8Snapshots`（`snapshotId` 派生，含 label/`createdAtEpochMs`）；该分支快照数 ≥ 4 → `SNAPSHOT_LIMIT`；同一 label 同 revision → 幂等（返回既有 `snapshotId`）。不改变 head、不发事件。 |
| `listSnapshots` | 列当前分支快照（`createdAtEpochMs` 降序、`snapshotId` 升序）。 |
| `deleteSnapshot { snapshotId }` | 只删该快照；不存在 → `SNAPSHOT_NOT_FOUND`。 |
| `restoreSnapshot { snapshotId, label }` | = `createBranch({ worldId, branchId, label, from: { snapshotId } })`（`branchId` 为快照所属源分支）；新分支 head = 快照记录（哈希、revision、monthIndex 相同）；源分支不动；源快照损坏/校验失败 → `SNAPSHOT_CORRUPT`（不覆盖任何现存 head）。 |

- **显式 `worldId` 与完整 `worldKey`**：分支管理 API 显式带 `worldId`（见上表：`createBranch { worldId, branchId, label, from: 'head' | { snapshotId } }`，其中 `branchId` 是**源**分支；`listBranches(worldId)`；`renameBranch { worldId, branchId, label }`；`deleteBranch { worldId, branchId }`）。内部 get/delete 一律用完整 `worldKey`；label 唯一性 / 分支数量上限 / 子分支检查只在本 `worldId` 内（扫 `worldId` index），禁止全库查裸 `branchId`；父引用只在同世界解析：`${record.worldId}#${record.parentBranchId}`（另一世界的同名 main 不满足引用）；snapshot/checkpoint 的 `worldKey`、`worldId`、`branchId`、`header.branchId` 与所属记录一致；读写/裁剪/删除按完整 `worldKey`，禁止按裸 `branchId` 扫删；当前分支 snapshot/save/load 以完整 `worldKey` 或显式二元身份定位，不新增只传裸 `branchId` 的入口；`m8Store.ts` 内一个内部纯键构造函数统一生成 world/branch/checkpoint/snapshot 用 `worldKey`（不从 label 拼键；拒绝空或含 `#` 的 `worldId`/`branchId`；读入记录 `worldKey` 与身份不符按损坏/校验失败拒绝，不静默重键写回）。
- **无 merge**：M8 不提供任何合并、变基、cherry-pick 或跨分支复制事件的路径。`m8Branches.parentBranchId` 只表示来源，不承载合并语义。
- **单写者**：每个 `worldKey` 一把锁（`createWorldLock` 的 name 用 `${worldId}:${branchId}`，`main.ts` 注入）；保存仍用 `expectedPreviousRevision` 乐观并发（`M8SaveConflictError`）。同一分支第二标签页只读（沿用 M7 语义）；不同分支是不同锁名，可各自推进（它们本就独立）。
- **存储**：每分支 head + 3 checkpoint = 4 份完整记录；世界分支 ≤4、快照 ≤4/分支 ⇒ 最坏（月 868 规模，Chrome 存储估计 ~6.5 MB/记录）≈ 4×4×6.5 MB + 16×6.5 MB ≈ 大 200 MB 级；浏览器配额因实现而异，属**披露风险**（M8-R8）。UI 在创建分支/快照前显示当前估算大小（`navigator.storage.estimate()` 可用时）并在超分支/快照上限时给出原因。
- **分支隔离的存储层含义**：`load(worldKey)` 只读该 `worldKey`；`save` 只写该 `worldKey`；checkpoint 索引/裁剪与 snapshot 均带 `worldKey`。任何「按 worldId 批量改」的操作都不存在（除 `deleteBranch` 明确指出 `worldId` + `branchId`）。

## 7. Legends Mode（决议 9）

- **输入**：`readonly state: M8WorldState`、`readonly history: { events: readonly M8ArchiveEvent[]; archiveFloorSequence: number; legacyEventsUnavailable: number; headSequence: number }`（完整已验证归档，来自存储记录/导入包）、`readonly content`（内容投影：名称/标题键、技术/知识定义、遗迹/文物/领域/省/定居点/阵营定义）。**纯函数**：不发事件、不写状态、不写存储、不碰 `Date`（除注入的计时）。
- **条目种类（6）与来源**：
  - `person`：`state.characters` 全部记录（在世与已故），`eventCount` 为其作为 participant 的事件数（扫描归档）；标题 = 角色显示名键（zh-CN 本地化）；副标题 = 生卒月/阵营/职位；关联：其 `family`（clan）、`place`（派驻地/所在地）、`artifact`（持有过的文物）。
  - `family`：`state.clans`（M3/M5 阵营）+ 每个 `pact` 无；标题 = 阵营名键；`eventCount` 为引用该 clanId 的事件数。
  - `place`：8 个省（内容）+ 现行定居点（`state.economy.settlements`，≤10）+ 4 个灵界（`state.supernatural.realms`）；`eventCount` 为引用该 province/settlement/realm id 的事件数。
  - `technique`：M2/M6 知识定义（`state.civics.knowledge` 条目的 `knowledgeId` 与状态/载体）映射为「技法/知识」条目；标题 = 内容标题键；关联 = 载体/发明者 `person`。
  - `artifact`：`state.supernatural.artifacts`（≤8）；关联 = provenance 链中的 `person`/`place`；`eventCount` = 该 artifactId 的事件数。
  - `event`：`M8_LEGENDS_EVENT_TYPES`（封闭表：`world_upgraded`、`character_died`、`controlled_character_changed`、`character_born`、`office_filled`/`office_vacated`、`war_declared`/`war_ended`（以 M6 实际类型名为准，C1 列全）、`village_founded`、`settlement_month_settled` 之类不进——**只收主要事件**：人物死亡/继任/生育、官职、战争/和平、建村、知识发明/失传、遗迹/文物/生物/pact/领域/突破的 M7 主要事件、`historical_start_selected`）——每条匹配事件一个条目（按 `eventId`）。
- **上限**：每类条目按 `(firstMonthIndex 升序, entryId 升序)` 取前 `M8_LEGENDS_MAX_ENTRIES_PER_KIND = 200`（超出时 `truncated: true` 并在 UI 显示中文提示「仅显示最早的 200 条」）；`legends_list { kind, page }` 页大小 50，`page ≥ 4` → `LEGENDS_PAGE_OUT_OF_RANGE`；`legends_entry { entryId }` 时间线 ≤ 200 条（按 `(monthIndex, sequence)` 升序，截断时 `truncated: true`）；未知 `entryId` → `LEGENDS_ENTRY_NOT_FOUND`。
- **查询（worker query kinds，payload-free 风格同 `m7Protocol.ts:49-57` 的既有查询）**：`legends_overview`（世界摘要：seed/月数/分支数入口、每类条目总数与 `truncated`、`historyGap`、头序列、`archiveFloorSequence`、`legacyEventsUnavailable`、`oldestMonth`/`newestMonth`）；`legends_list { kind, page }`；`legends_entry { entryId }`。结果只含本地化键与稳定 `entryId`/关联 `entryId`（不向 UI 传原始角色/事件 ID；`legends_entry` 的 `eventRefs` 只含 `{ entryId, monthIndex, typeKey, sequence }`）。
- **构建时机与缓存**：按需（每次查询在 worker 内由当前已加载分支的 state+history 构建）；同一 revision 的会话内缓存允许，revision 变化即失效；**不持久化**到 IndexedDB 或 state（I-27）。性能：24 月世界单次查询目标 ≤ 500 ms；240 月与 868 月世界实测并记录（M8-T-23），超 5 s 需在 M8 内给出缓存策略或降级说明（C4/C10 记录，回 architect 不自动失败）。
- **历史缺口**：`archiveFloorSequence > 1 || legacyEventsUnavailable > 0` 时 `legends_overview.historyGap = { floorSequence, legacyEventsUnavailable, messageKey: 'm8.legends.historyGap' }`，UI 顶部固定提示；条目 count 仅覆盖可用归档；不得声称「完整历史」。
- **本地化与边界**：所有标题/类型名/提示走 zh-CN 键（`m8Localization.ts`，由 C7 落，键表在 C1 契约测试中冻结名称前缀 `m8.legends.*`）；离线模板是唯一权威（GAME_DESIGN.md:30「offline narrative templates are authoritative presentation」）；**不做 AI prose**（可选后置）；不做 belief/myth（D16 延后）：Legends 只呈现 objective 事实（`visibility: 'objective'`）。
- **只读保证**：`buildLegendsIndex` 接受 `Readonly` 输入、返回冻结结果；worker 的 legends 查询分支不得调用 store 写方法、不得发事件（测试：查询前后 `hashM8WorldState` 与存储字节不变）。

## 8. 分享与压缩便携存档（决议 10、11、13）

### 8.1 v2 信封与压缩

```ts
interface M8PortableArchive {            // 明文 UTF-8 JSON 文档；导出时可 gzip
  format: typeof SAVE_FORMAT; formatVersion: 2;
  compression: 'gzip' | 'none';           // 导出实际使用的编码；导入两条都接受
  hashAlgorithm: typeof HASH_VERSION; engineVersion: '0.10.0'; contentManifestHash: string;
  checksum: string;                       // hashCanonical(state)
  exportedAtEpochMs: number;
  branch: { branchId: string; label: string; parentBranchId: string | null; forkRevision: number | null }; // 仅展示元数据；导入归一为 main
  state: M8WorldState; objectiveHistory: M8PortableHistoryV7; // formatVersion 7，含 checksum 与 events
}
```

- **编码**：`encodeM8PortableArchive(archive)`（异步）→ `Uint8Array`：`JSON.stringify(archive)` 的 UTF-8 字节；若 `typeof CompressionStream === 'function'` 则 `CompressionStream('gzip')` 流式压缩（`compression: 'gzip'` 写入文档——注意字段在 JSON 内先写 `'gzip'` 还是 `'none'` 不改变解压内容；实现先组装含 `compression:'gzip'` 的文档再压缩；`'none'` 时不压缩）；文件以 gzip 魔数 `1f 8b` 开头。导出字节上限 `M8_MAX_PORTABLE_FILE_BYTES = 16,777,216`（超出 → `EXPORT_TOO_LARGE`，无部分输出）；文档（未压缩 JSON 文本）上限 `M8_MAX_PORTABLE_DOCUMENT_BYTES = 67,108,864`（超出 → `EXPORT_TOO_LARGE`）。文件名字段/建议名：`<branchLabel>-m<monthIndex>-r<revision>.shinobi.gz`（非法文件名字符替换为 `-`，长度上限 120）。
- **解码**：`decodeM8PortableArchive(bytes)`（异步）：`byteLength > 16,777,216` → `IMPORT_TOO_LARGE`；前两字节 `1f 8b` → 流式 `DecompressionStream('gzip')` 解压，累计解压字节 > 67,108,864 立即取消并抛 `IMPORT_TOO_LARGE`（解压炸弹防护）；非 gzip → 按 UTF-8 文本解析（`compression` 字段必须是 `'none'`）；随后 `parseM8PortableArchive(text)`：JSON 解析失败 → `IMPORT_INVALID_JSON`；信封 strict 校验失败 → `IMPORT_INVALID_FORMAT`；`formatVersion === 1` 或 `engineVersion === '0.9.0'` → 转入 M7→M8 迁移路径（§8.3）；`engineVersion !== '0.10.0'` → `IMPORT_INCOMPATIBLE`；`state.schemaVersion !== 10` → 若为 9/8/7/… 分别导向冻结迁移链或 `IMPORT_UNSUPPORTED_VERSION`；`contentManifestHash !== state.content.hash` → `IMPORT_INCOMPATIBLE`；`hashCanonical(state) !== checksum` → `IMPORT_CHECKSUM_MISMATCH`；history 校验失败（formatVersion ≠ 7、checksum、序列/范围/事件）→ `IMPORT_INVALID_ARCHIVE`；`validateM8ArchiveState`（引用/不变量）失败 → `IMPORT_INVALID_ARCHIVE`；任何失败**不写存储**。
- **解压后的历史既兼容又权威**：`history.formatVersion = 7`、`worldId`、`archiveFloorSequence`、`legacyEventsUnavailable`、`contractFactsStartSequence`、`worldUpgradedEventId/Sequence`、`events[]`、`checksum`（算法同 M7 `createM7PortableHistoryV6` 的 body（排除 events 与 checksum？M7 的具体公式由 `m7Archive.ts:144-150` 的 `M7PortableHistoryChecksumBody` 冻结，M8 沿用同构：`Omit<History,'checksum'>` 的 canonical 哈希——C5a 照抄 `m7Archive` 的公式并写负例）。
- **导入落地**：`importPortable` 成功后在新存储分区写一个 `worldId` + `main` 分支记录（`createdBy: 'import'`、`label` 取导出时 `branch.label` 或 `'主线'`）、header 分支字段 `{branchId:'main', parentBranchId:null, forkRevision:null}`；若该 `worldId` 已有记录 → `WORLD_ALREADY_EXISTS`（不覆盖）。A 已在库时导入不同世界 B 成功且 A 字节不变；同 worldId 仍 `WORLD_ALREADY_EXISTS`；export 读取明确 worldId/branchId 的记录，portable/header/state 不增 `worldKey`。`worldKey` 仅是本地派生存储键，由目标 worldId 和归一 main 重算，不进入便携包。v1（M7）导入 → 走 `migrateM7PortableWorldToM8` 得新 `migrated:<id>` 世界，作为其 `main` 分支；schema ≤8 → 经冻结链包装迁移或明确报 `IMPORT_UNSUPPORTED_VERSION`（不静默重置）。
- **无网络**：导出/导入模块不引用 `fetch`/`XMLHttpRequest`/`WebSocket`；文件读写走浏览器 `Blob`/`File`/`URL.createObjectURL` 与 worker 消息（base64 传输，单条消息 ≤ 16 MiB → base64 约 22 MB 字符串，worker 消息可承载）。证据：代码无网络调用 + reviewer 浏览器 Network 面板记录。

### 8.2 上限与边界（M8-P 覆盖）

| 场景 | 期望 |
|---|---|
| 文件 16,777,216 B 接受 / 16,777,217 B 拒绝 | 接受 / `IMPORT_TOO_LARGE`；导出端 16,777,217 → `EXPORT_TOO_LARGE`（无部分输出） |
| 文档 67,108,864 B 接受 / 67,108,865 B 拒绝 | 接受 / `IMPORT_TOO_LARGE`（流式早停，不让解压超过上限） |
| gzip 截断/损坏/非 gzip 伪装（改魔数） | `IMPORT_INVALID_ARCHIVE` / `IMPORT_INVALID_JSON`，不写存储 |
| 改 `checksum`、改任一事件 payload、删事件、改 `history.checksum` | `IMPORT_CHECKSUM_MISMATCH` / `IMPORT_INVALID_ARCHIVE` |
| 旧读取器（冻结 M7 `parseM7PortableArchive`）读 M8 文件 | 明文 v2：`INCOMPATIBLE`（engine 0.10.0）；gzip：`IMPORT_INVALID_JSON`（非 JSON 文本）——两者都拒绝（M8-P-08） |
| v1 明文（M7，4.16 MB `m7-portable-archive.json`）导入 M8 | 迁移成功，`hashM8WorldState` 与 `compat-expected.json` 吻合 |
| 既有 8 份 golden、M0–M7 兼容 fixture 字节 | 不变（M8 不改冻结模块） |

### 8.3 旧格式兼容矩阵

| 输入 | 处理 | 结果 |
|---|---|---|
| gzip v2（engine 0.10.0 / schema 10） | `decodeM8PortableArchive` → `parseM8PortableArchive` | `main` 分支记录 |
| 明文 v2（`compression:'none'`，engine 0.10.0 / schema 10） | 同上（无解压） | `main` 分支记录 |
| 明文 v1（M7，engine 0.9.0 / schema 9 / history 6 / ≤8 MiB） | 冻结 `parseM7PortableArchive` → `migrateM7PortableWorldToM8` | 新 `migrated:<id>` M8 世界（`main`） |
| M0–M6 旧便携包（明文 v1/v2…，schema ≤8） | 冻结链包装（`migrateM*PortableWorldToM8`） | 同上 |
| gzip 内层 v1（非 M8 产品文件） | 解压后按 `compression` 字段不一致拒 `IMPORT_INVALID_FORMAT` | 拒绝 |
| schema ≥11 / 未知格式 | `IMPORT_UNSUPPORTED_VERSION` | 拒绝 |

## 9. 命令、查询、事件、预算与阶段（决议 5、12）

### 9.1 公共命令（10 条：M7 的 9 条 + 1 条新增）

| 命令 | 事件上限 | 说明 |
|---|---:|---|
| `advance`、`explore_ruin`、`confront_creature`、`offer_pact`、`break_pact`、`transfer_artifact`、`enter_realm`、`leave_realm`、`create_birth` | 同 M7 | 语义、拒绝码、事件、预算类全部冻结沿用 |
| `select_start_character { characterId }` | 1 | §5.2；拒绝码 `HISTORICAL_SELECTION_CLOSED`、`CHARACTER_UNAVAILABLE`、`INVALID_COMMAND` |

非引擎命令（worker op，无事件、无预算类）：`create`（含 `historicalStartMonths`）、`load`、`listStored`、`migrateStored`、`save`、`cancel`、`export`、`importPortable`、`createSnapshot`、`listSnapshots`、`deleteSnapshot`、`restoreSnapshot`、`createBranch`、`renameBranch`、`deleteBranch`、`listBranches`（op 名与 payload 形状由 C1 契约冻结进 `m8Protocol` 测试）。

### 9.2 查询（只读）

M7 的 6 个 `list_*` 原样保留（`m8Protocol` 复用 `m7Queries` 的行类型，不改 `m7Queries.ts`——C3 的 `m8Queries.ts` 重新导出/包装）+ 3 个 Legends 查询：`legends_overview`、`legends_list { kind, page }`、`legends_entry { entryId }`。

### 9.3 事件目录与预算重算

`M8_EVENT_TYPES = [...M7_EVENT_TYPES, 'historical_start_selected']`（24 个）；`M8_EVENT_BUDGET_CLASSES_BY_TYPE` = M7 表 + `historical_start_selected: ['public_command']`。

| 项 | M8 值 | 算式 |
|---|---:|---|
| 预算类 | 24 | 同 M7（无新类） |
| 独立类上界总和 | 2,087 | 同 M7 |
| 遭遇月 / 无遭遇月包络 | 2,082 / 2,065 | 同 M7 |
| 月硬上限 = 事件窗口上限 | 2,119 | 同 M7 |
| 月 0 初始化 / 包络 | 531 / 851 | `530 + 1 v8 标记`；`531 + 64×5` |
| 迁移 | 56 | `55 + 1 v8 标记` |
| 迁移源月事件上限 | 2,119 | `M7_MAX_EVENTS` |
| 账本月 / 月 0 / 尾巴 | 548 / 256 / 1,096 | 同 M7 |
| 公共命令执行 / 事件上限 | 64 / 315（月 0 315、遭遇月 310） | 同 M7（`M6_MAX_PUBLIC_COMMAND_*`） |
| `advance` 结果事件上限 | 1,271,400 | `2,119 × 600` |
| `M8_COMMAND_EVENT_CAPS` | M7 表 + `select_start_character: 1` | — |

`tests/unit/m8Budget.test.ts` 必须重算上表全表，并证明 M7 预算常量与 M8 预算常量逐项相等（除 531/851/56 三项）。

### 9.4 月度阶段顺序与清理责任表

**不新增月度阶段**：M8 月 = M5 冻结阶段 → M6 civics → M7-1..M7-5 → 计数/预算 finalize（`monthCore` 顺序原样；`monthCore.ts` 不改）。「阶段顺序」表照抄 M7 §5.2（M8 无新行）。

**生命周期转换与清理责任（M8 新增/涉及）**

| 转换 | 触发 | 责任模块 / 清理动作 | 不变量 / 测试 |
|---|---|---|---|
| 历史起点创建 | `create` op（`historicalStartMonths > 0`） | `m8WorldCreation` 在**内存**完成前史；只有全部成功且通过 schema 校验后才由 store 单事务写入；取消/异常 → 零写入（无半成品世界、无 checkpoint） | M8-T-10、M8-P-10 |
| 历史选择 | `select_start_character` | `m8Engine` 只改 `politics.controlledCharacterId` + 1 事件；无清理；窗口随 `monthIndex` 前进自动关闭（无状态字段） | I-19、M8-T-08 |
| 分支创建 | `createBranch` | `m8Store` 复制源记录 → 新 `worldKey`；不复制源 checkpoints/snapshots；源分支零改动 | I-23、M8-T-12 |
| 快照恢复 | `restoreSnapshot` | = `createBranch(from snapshot)`：新分支 head = 快照；源分支 head 不变；不删除快照 | I-24、M8-P-12 |
| 快照创建/删除 | `createSnapshot`/`deleteSnapshot` | 只动 `m8Snapshots`；不改变 head | I-24、M8-P-12 |
| 分支删除 | `deleteBranch` | 同事务删该分支 world 记录、checkpoints（index `worldKey`）、snapshots（index `worldKey`）、branch 记录；预检 main/子分支 | I-25、M8-T-12、M8-P-13 |
| checkpoint 裁剪 | 每次保存 head 变化 | 按分支保留最新 3 份（M7 `m7Store.ts:417-429` 语义） | M8-P-02 |
| 导入 | `importPortable` | 校验通过后才写；写 `main` 分支 + branch 记录；失败零写入；`worldId` 已存在 → 拒绝 | I-26、M8-P-06 |
| 迁移 | `migrateStored`/导入 v1 | 源保留不改写；写新 `migrated:<id>` 世界 + `main` 分支记录 + `createdBy:'migrated'`；同源幂等、变源冲突 | I-22/I-28、M8-P-05 |
| Legends 查询 | `legends_*` | 零写入（只读纯函数；不清扫、不缓存到存储） | I-27、M8-T-22 |

dangling 引用政策（沿用 skill「接缝默认规则」）：删除分支前先校验无子分支；`m8Branches.parentBranchId` 只在所属 `worldId` 内解析（`${worldId}#${parentBranchId}`），`checkpoint.worldKey`/`snapshot.worldKey` 必须可解析（I-25 属性测试）；删除只清目标完整 `worldKey`，另一世界即使同名 main 也不受影响；导入的 `branch.parentBranchId` 归一为 `null`（不做悬挂指针）；状态内引用仍由冻结 `refineWorldStateReferences`/M7 refiners 强制。

## 10. 机械层、v3 流程义务与性能（决议 15、17）

| 层 | M8 义务 | 归属卡 |
|---|---|---|
| 层 1（见 §2.5） | `history/**` 导入块 lint、SEED 豁免 `m8WorldCreation.ts`、时钟 owner `m8Store.ts`/`m8App.ts`、ARCHIVE 白名单扩 m8（含 `m8Archive`/`m8Migration` 公开名） | C9b |
| 层 2 | `tests/tools/lintRules.test.ts` 正反例（`history/**` 禁 `core/m*Engine*`/`core/m8*`；`Math.random`、时钟、`fromSeed`；ARCHIVE 公开名 m8）；死代码检查新导出须被引用或列入 `tools/dead-code-allowlist.json` + 原因；`npm run lint` 全绿 | C9b + 各卡 |
| 层 3 变异 | `tools/mutation-catalog.ts` 加 `M8_MUTANTS`（**MUT-36..M45，10 条**），`tools/mutation-run.mts` 目录枚举加 `'m8'`，脚本键 `mutation:report:m8` → `artifacts/m8-mutation --min-killed-rate 0.8 --catalog m8`（不进 `check`）。建议锚点：① 删 `HISTORICAL_SELECTION_CLOSED` 的月份守卫 ② 选择允许已故角色 ③ 前史循环 `m < N` 改 `m <= N`（多推 1 月） ④ 前史 `historicalStartMonths > 0` 时直接跳出（跳过前史） ⑤ `createBranch` 复用源 `worldKey`（隔离破坏） ⑥ `deleteBranch` 忽略 `BRANCH_HAS_CHILDREN` ⑦ `deleteSnapshot`/裁剪误按 `worldId` 删别的分支 ⑧ gzip 解压文档上限检查删 ⑨ `parseM8PortableArchive` 的 `engineVersion`/schema 检查删 ⑩ `buildLegendsIndex` 历史缺口字段恒为 null / 不截断到 200。杀率 ≥0.8 | C9b |
| 层 3 golden | `m8-public-24m`（进 `npm test`，种子 `m8-golden-public-1`，24 月，脚本含起始月一次 `select_start_character` 然后 `advance`）；CLI 场景 `m8-historical-240m`（种子 `m8-historical-golden-1`，前史 240 月 + 12 月推进，固定哈希）。M5/M6/M7 现有 8 份 golden 字节不变；`tools/golden-run.mts`/`golden-run-lib` 只加法式注册 m8 场景（继续用冻结 `m7Engine` 跑 `m7-*`） | C9c |
| 层 3 存档 | `gen-compat-fixtures.mts` 产出 `m8-portable-archive.json` + `m8-portable-archive.json.gz`（月 ≥36、含 M7 切片非空与完整事件链），`compat-expected.json` 每条链加 `hashM8WorldState`（旧值不动）；`m7-portable-archive.json` 作 M7→M8 迁移输入；`tests/tools/m8CompatFixtures.test.ts`；**四类存档测试**（M7→M8 迁移、旧档加载、损坏导入、中断写入）+ 导出压缩往返 + 上限边界由 C5a/C5b 写、reviewer 独立跑 | C5a/C5b + C9c |
| 层 3 场景/性能 | `tools/m8-scenario-report.mts`（`report:m8:scenarios`，输出 `artifacts/m8-scenarios/<scenario>/`）、`tools/m8-performance-baseline.ts`（`baseline:m8`）、`tools/m8-export-scale.mts`（`m8:export-scale`，868 月构建 + 导出 + 记录字节/sha256/耗时，产出可导入的 `.shinobi.gz` 供浏览器 QA 用）；`tests/performance/m8*.test.ts` | C10 |
| 流程 `m8` 登记 + nightly | `tools/v2-gate.ts` `MILESTONE_EXTRA_CHECK_IDS` 加 `['m8', ['smoke:m5','smoke:m6','smoke:m7','smoke:m8','smoke:browser']]` ⇒ `requiredCheckIds('m8')` = **12 项**（`docs:check`、`typecheck`、`lint`、`test`、`build`、`smoke:headless`、`smoke:m4`、`smoke:m5`、`smoke:m6`、`smoke:m7`、`smoke:m8`、`smoke:browser`）；`m7` 仍 11、未知里程碑仍报错；`tests/tools/gateV2*.test.ts`/`mergeGate.test.ts`/`evidenceManifest.test.ts` 更新。`.github/workflows/nightly.yml` 加 `mutation:report:m8` 任务 + `tools/nightly-gate.ts` 必需任务表加 `mutation:report:m8` + `TESTING.md` 同步。**注意**：`.github/workflows/**`、`tools/**`、`tests/**` 在保护白名单 → 该卡 PR 需 `architect: change-approved`（绑定该 head）+ `manager: gate-change-approved` 两条 PR 评论。**首次真实 main run 核对**：M7 合并后 main 上首次 `nightly.yml`（schedule `17 3 * * *` 或手动 `workflow_dispatch`）与首次 `push: main` CI 尚无已核对 run → C9a（或独立 flow 卡）必须：`gh run list --workflow=nightly.yml --limit 5`、`gh run list --workflow=ci.yml --branch main --event push`、下载 `nightly-result.json`、记录 run id/head/artifact/`ok`/各 task 状态到卡评论与 `artifacts/m8/` 证据；若 nightly 未自动跑 → 手动 dispatch 一次并等待；若失败 → 开修复卡（不把失败说成通过）；并确认 `tools/main-red-watch.ts` 是否已注册 orchestrator cron（未注册则在 M8 卡评论记「未注册，属 orchestrator 侧配置」并按 skill 记录；`REVERT_PAT` secret 属 Manager 侧运维项，记录现状）。C9a 不得 SPECULATE：只记录实际观察 |
| 性能 D33 | `baseline:m8` vs 同机同日 `baseline:m7`：月 tick p50 ≤ 1.5× 通过、> 2.0× 失败、介于为已披露偏差；`baseline:m8` 报 p50/p95/p99、样本数、设备/运行时、内存、存储字节、`archiveValidated`、invariant failures、并按 M8 特性记录：历史起点 60/240 月耗时、Legends 查询延迟（24/240 月）、快照/分支创建耗时与存储增长、868 月导出/导入耗时与字节（来自 `m8:export-scale`） | C10 |

## 11. 决定记录（D41–D45）与 docs-sync 计划

### 11.1 D 行原文（可直接粘贴进 `DECISIONS.md` 表末，D40 之后）

```
| D41 | M8 versioning, timeline branches and snapshot caps | A | M8 engine `0.10.0`, schema `10`, event format `8`, content pack `shinobi-m8@1.0.0`, durable/portable history format `7`, outer portable envelope `2` (gzip-compressed or plain UTF-8 JSON document; readers accept both); M7→M8 and the M0–M7→M8 chains are routine upgrades following the M7→M8 precedent. Schema 10 keeps the schema-9 state-shape keys unchanged (no new state slice): only the version literals, the `origin` union (adding `historical:<N>`) and one new event type differ. IndexedDB moves to `shinobi-chronicles-m8` version 1 with stores `m8Worlds` (keyPath `worldKey` = `<worldId>#<branchId>`), `m8Checkpoints`, `m8Quarantine`, `m8Snapshots` and `m8Branches`. D32 capacity (512 records / 128 living), currency conservation (144) and the population invariant (sum population + casualtiesTotal = 6,000) are unchanged. At most 4 branches per world (including `main`), at most 4 snapshots per branch, 3 automatic recovery checkpoints per branch, and branch labels of 1–40 characters unique within a world. D01–D40 otherwise unchanged. |
| D42 | M8 historical starts, historical selection and replay compatibility | A | A historical start is a fresh M8 world of the same seed whose `origin` is `historical:<N>` with N in the closed menu {60, 120, 180, 240} months (5/10/15/20 years), generated by the real M8 month engine from month 0 with deterministically derived prehistory command ids (`deriveStableId('cmd', 'm8-prehistory|<worldId>|<monthIndex>')`); there is no fast or approximate prehistory mode and no scripted era content. Historical selection is the single new public command `select_start_character`: it is allowed only in the start month (0 for `new`, N for `historical:<N>`) while the start month retains no `historical_start_selected` event, sets `politics.controlledCharacterId` to a living character and emits exactly one `historical_start_selected` event in the `public_command` class; it is rejected with `HISTORICAL_SELECTION_CLOSED` after any month advance, in migrated worlds and in branch worlds, and with `CHARACTER_UNAVAILABLE` for dead or unknown characters. Compatible replay means: identical engine/content/seed/command sequence yields the identical state hash and event sequence across repeated runs, save/reload, export/import (gzip or plain), M7→M8 migration, snapshot restore and branch copies; M7 and M8 month engines keep the M0–M7 event streams equal for the same seed and command script; existing M5–M7 golden snapshots stay byte-identical; no RNG stream is added. D01–D41 otherwise unchanged. |
| D43 | M8 snapshots, branches and isolation boundary | A | A branch is an additional timeline (`branchId`) under the same world identity: state keeps the same `worldId`, `controllerId` and derived character ids, and each branch owns its own world record, its own 3 automatic recovery checkpoints, its own named snapshots and its own single-writer lock. Branching copies the complete validated record from the current head or from a snapshot and rewrites only the durable header's branch fields; there is no merge, rebase or cross-branch event copy. A snapshot is a self-contained named record (state, header, history, checksum, label, creation time) and restoring a snapshot always creates a new branch whose head equals the snapshot — restoring never rewinds an existing branch head and never mutates the source branch. Deleting a branch is rejected for the main branch (`BRANCH_CANNOT_DELETE_MAIN`) and for a branch with children (`BRANCH_HAS_CHILDREN`) and otherwise removes that branch's world record, checkpoints, snapshots and branch record in one transaction so no dangling `parentBranchId`, checkpoint or snapshot reference can remain. Branch isolation means records, events, control transfer, ledger and archives of one branch are never visible to or written by another branch; branches share only the common prefix before their fork. Importing a portable archive always lands as the `main` branch of its `worldId` (an existing world is rejected, never overwritten). Advanced branching, merging and multiplayer remain deferred scope. Branch identity is scoped to its world: m8Worlds and m8Branches both use worldKey = <worldId>#<branchId> as their physical primary key, m8Branches retains a non-unique worldId index, and parentBranchId resolves only within that world; every world's main keeps branchId 'main'. D01–D42 otherwise unchanged. |
| D44 | M8 Legends Mode read-only query boundary | A | Legends Mode is a read-only, on-demand projection built by a pure function from the complete validated objective archive, the current state and versioned content, and it is never persisted in state or IndexedDB. It exposes six entry kinds (person, family, place, technique, artifact, event) with at most 200 entries per kind, 50 entries per page and a 200-entry detail timeline; every query is deterministic and ordered by stable keys, emits no event, mutates no state and writes no storage. Missing archive prefixes (`archiveFloorSequence` > 1 or `legacyEventsUnavailable` > 0) are disclosed explicitly on the overview and in entries and are never presented as complete history. Presentation uses offline zh-CN narrative templates as the sole authority; AI prose is not added, belief and myth mechanics are not simulated (D16 remains deferred), and no raw simulation ids are shown to the player. Legends Mode covers objective facts only and never changes simulation facts. D01–D43 otherwise unchanged. |
| D45 | M8 local sharing, compressed portable archives and export recovery | A | Sharing is a local file only: export writes a gzip-compressed UTF-8 JSON portable envelope (outer format version 2, `compression: 'gzip'` or `'none'`, using the runtime `CompressionStream`/`DecompressionStream` when available and falling back to plain JSON when not) and import accepts gzip-compressed or plain version-2 documents plus M7 version-1 plain archives through the frozen M7 reader and M7→M8 migration; there is no cloud service, account, server, network call, share code or sync-conflict merge. A portable file is capped at 16,777,216 bytes and its decompressed JSON document at 67,108,864 bytes, enforced fail-closed with streaming decompression; the frozen 8,388,608-byte limit remains only inside the frozen M7 reader/writer. This closes the M7 R3 gap for M8 archives: a world at the 868-month scale exports and re-imports into a fresh partition with identical state hash, event count and event bytes, at a file size well under the cap. Compressed bytes are not required to be identical across runtimes (zlib implementations differ); the equality contract is on the decoded, validated state hash, history checksum and event array. Corrupt, truncated, oversized, tampered or unsupported archives are rejected with explicit codes and never partially written. D01–D44 otherwise unchanged. |
```

### 11.2 硬编码计数同步（七处，同一张 C0 卡一起改；40 → 45）

已用本 worktree 实读核对（基线 `1ab1563`）：

| 文件:行 | 现状 | 改为 |
|---|---|---|
| `DECISIONS.md` 表末（`:44` 之后、`:46` 之前） | D01–D40 | 追加 D41–D45（45 行） |
| `DECISIONS.md:50` | 句中「validates exactly 40 table rows」 | 「45 table rows」 |
| `tools/check-docs.ts:54` | `decisionIds.length !== 40 \|\| new Set(decisionIds).size !== 40` | 两处 `45` |
| `tools/check-docs.ts:55` | `expected 40 unique decision rows` | `expected 45 …` |
| `tools/check-docs.ts:70` | `40 decisions` | `45 decisions` |
| `tests/tools/docsInventory.test.ts:20` | `Array.from({ length: 40 }, …)` | `length: 45` |
| `tests/tools/docsInventory.test.ts:57` | `…3 Markdown files, 40 decisions…` | `…45 decisions…` |

C0 落地后 `npx tsx tools/check-docs.ts` 期望输出 `docs:check passed (48 Markdown files, 45 decisions, local links, README scripts)`（46 + `docs/M8_DESIGN.md` + `docs/M8_TEST_PLAN.md`）。

### 11.3 C0 docs-sync 同时要改的文本

- **`OPEN_QUESTIONS.md:44`（Historical fast mode）** → 替换该行为：`| Historical fast mode | Resolved by the M8 design: historical starts run the real engine for a bounded prehistory from the closed menu 0/60/120/180/240 months using deterministic derived prehistory command ids; no approximation or fast mode is introduced; replay compatibility means identical hashes across repeated runs, save/reload, export/import, M7→M8 migration and branch copies (<M8 design link>) | Resolved in the M8 design |`
- **`OPEN_QUESTIONS.md:46`（Archives）** → 替换为：`| Archives | M8 closes the retention and timeline-branch questions: every branch keeps three automatic recovery checkpoints, up to four explicit named snapshots, and branches are bounded at four per world with no merge; the further compaction/archival policy for the complete objective archive beyond those retention bounds, and cloud or remote archives, remain open | M8 (branches/snapshots resolved) → <M8 design link>; further archive retention after M8 |`
> 替换文本里的 `<M8 design link>` 是占位：C0 落地到 `OPEN_QUESTIONS.md` 时写成相对仓库根的合法本地链接，链接文字 `M8 design`、目标 `docs/M8_DESIGN.md`（在 `OPEN_QUESTIONS.md` 内该路径可解析；本设计文档内若直写 `](docs/...)` 会被 `tools/check-docs.ts` 按相对 `docs/` 的断链拒绝）。

- **新增 backlog 行（插在 `OPEN_QUESTIONS.md:46` 之后）**：`| Awakening access | M7 step 8 was blocked because the controlled character had no reachable path to an insight artifact or an awakening slot: all six lifetime awakened records were taken by NPCs before month 80 of the natural campaign, the four artifacts stayed ruin-held and public transfer_artifact was unreachable. How a player obtains an awakening slot or an insight artifact (succession, artifact access, a narrower breakthrough window, or another discipline) is unresolved backlog, not M8 scope | Backlog (architect, M8 design; not M8 scope) |`
- **`DATA_SCHEMA.md` 末尾**追加「## M8 schema 10」：版本表（engine `0.10.0`、schema `10`、format `8`、content pack `shinobi-m8@1.0.0`、durable/portable `7`、outer `2`、IndexedDB `shinobi-chronicles-m8` v1 五 store、`worldKey` 键、分支/快照上限）+ 一行「状态形状与 schema 9 键集合相同（无新切片），只加 `origin` 联合的 `historical:<N>`、1 个事件 `historical_start_selected` 与 format-8 边界（I-17..I-22 见设计 §4.2）」+ 一句迁移（M7→M8 + M0…M7 链 + v8 标记 + 迁移 ≤56 事件）+ 两个合法本地链接（相对仓库根：`docs/M8_DESIGN.md` 与 `docs/M8_TEST_PLAN.md`；链接文字 `M8 design` 与 `M8 test plan`）。
- **`ROADMAP.md`**：`M7` 行改为「Merged 2026-12-22 (PR #8); see the M7 design, test plan and QA report.」并把它指向 `docs/M7_DESIGN.md`、`docs/M7_TEST_PLAN.md`、`docs/M7_QA_REPORT.md` 的三个合法本地链接（链接文字 `M7 design`、`test plan`、`QA report`）；`M8` 行改为「In progress (2026-12-22, design recorded in the M8 design); …」并链 `docs/M8_DESIGN.md`（链接文字 `M8 design`，原验收门文字保留）。
- **`STATUS.md`** 追加 M8 条目（冻结契约 + D41–D45 + 「设计冻结，实现未开始」）；**`CHANGELOG.md`** 追加 M8 设计条目。
- C0 不得改 `docs/M7_*`、`artifacts/**`、`src/**`、`tests/**` 其它文件、`tools/**` 其它文件。

## 12. 拆卡建议与每卡证据（给 M8-B）

类型取并集：规则 / 数值 / 存档 / UI / 美术 / 流程。每张 coder 卡都有独立 reviewer 子卡（只读）；属性测试先红后绿；`npm run check` 是每卡底线。命名是规划名，M8-B 可调编号；**不得合并跨所有权文件**。按 M7+ 契约先行：C1 独立 APPROVE 后**当天** `--no-ff` 合入 `wt/m8-integration` 并落 `tests/unit/m8Contract.test.ts`；此后每张 C 卡必跑门包含该 contract test，且从**最新 `wt/m8-integration` HEAD** 开分支；APPROVE 当天合入 + 跑 `npm run typecheck && npm run lint && npm test` 快检。

| 规划卡 | 标题 | 类型 | lane / owns（独占） / forbidden | 验证命令 | 依赖 |
|---|---|---|---|---|---|
| C0 | docs-sync：M8 设计/测试计划落盘 + D41–D45 + 计数 40→45 + OPEN_QUESTIONS/DATA_SCHEMA/ROADMAP/STATUS/CHANGELOG | 规则（文档） | lane `docs-core`；owns `docs/M8_DESIGN.md`, `docs/M8_TEST_PLAN.md`, `DECISIONS.md`, `tools/check-docs.ts`, `tests/tools/docsInventory.test.ts`, `OPEN_QUESTIONS.md`, `DATA_SCHEMA.md`, `ROADMAP.md`, `STATUS.md`, `CHANGELOG.md`；forbidden 其它全部（`src/**`, `tests/**` 其它, `tools/**` 其它, `artifacts/**`, `docs/M7_*`） | `npm run docs:check`、`npx vitest run tests/tools/docsInventory.test.ts --maxWorkers=1` | 无（最先合并） |
| F1 | M7-MAINT-F1 docs-only：按 `t_70731a40` 评论 #453 改两处导出拒绝截图引用 | 流程（docs-only） | lane `maint`；owns `docs/M7_QA_REPORT.md`, `docs/M7_TEST_PLAN.md`；forbidden 其它全部 | `npm run docs:check`、`git diff --check`；reviewer 目视 `gen2-succession-mobile-390x844.png` | 无（与 C0 并行，文件不重叠） |
| F2 | M7-MAINT-F2 docs-only：按 `t_e1c30b11` 评论 #452 加历史+更正块（usedJSHeapSize 范围） | 流程（docs-only） | lane `maint`；owns `artifacts/m7-playtest-2026-12-21/birth-campaign/qa-report.md`, `docs/M7_QA_REPORT.md`；forbidden 其它（尤其 `logs/**`、`docs/M7_TEST_PLAN.md`——F2 若也要改该文件则与 F1 串行） | 同上；reviewer `jq -s` 重算 18 样本极值 | F1（同改 `docs/M7_QA_REPORT.md`，串行） |
| C1 | 契约冻结：`m8Types/Budget/Commands/State/Content` + `tests/unit/m8{Contract,Budget,State,Content}.test.ts` | 规则+存档 | lane `contract`；owns `src/simulation/core/m8{Types,Budget,Commands,State,Content}.ts`, `tests/unit/m8{Contract,Budget,State,Content}.test.ts`；forbidden 其它全部（尤其 `m7Types.ts`/`monthCore.ts`/`registry.ts` 若需改回 architect） | focused vitest + `npm run check`；contract test 独立 APPROVE 后当天合入 + 快检 | C0 |
| C2 | 引擎：`m8Engine.ts`（10 命令 + 月度/finalize）、`history/selection.ts` 接线、`m8ReplayParity` | 规则 | lane `engine`；owns `src/simulation/core/m8Engine.ts`, `src/simulation/history/selection.ts`, `tests/integration/m8Engine.test.ts`, `m8Commands.test.ts`, `m8Property.test.ts`, `m8Determinism.test.ts`, `m8ReplayParity.test.ts`, `tests/unit/history/selection.test.ts`；forbidden `monthCore.ts`, `m7*.ts`, `m8WorldCreation.ts`, `m8Queries.ts` | focused vitest（含 `tests/unit/m8Contract.test.ts`）+ `npm run check` | C1、C4（selection 纯谓词） |
| C4 | 纯规则：`history/legends.ts`（只读索引构建）+ `history/types.ts` | 规则 | lane `history`；owns `src/simulation/history/{types,legends}.ts`, `tests/unit/history/legends*.test.ts`；forbidden `src/simulation/core/**` 全部 | focused vitest + `npm run lint` | C1 |
| C3 | 世界创建与查询：`m8WorldCreation.ts`（fresh/historical/migration 自举 + 前史循环 + `m8PrehistoryAdvanceCommandId`）、`m8Queries.ts`（legends 查询生产器） | 规则+存档 | lane `engine`；owns `src/simulation/core/m8WorldCreation.ts`, `m8Queries.ts`, `tests/unit/m8WorldCreation.test.ts`, `tests/integration/m8HistoricalStart.test.ts`, `m8LegendsQuery.test.ts`；forbidden `m8Engine.ts`, `history/legends.ts`（只 import） | focused vitest + `npm run check` | C2、C4 |
| C5a | 存档：`m8Archive.ts`（v2 信封、gzip 编解码、上限、历史/头 v7、严格校验）+ 单元/属性/负例测试 | 存档 | lane `persistence`；owns `src/persistence/m8Archive.ts`, `tests/persistence/m8Archive*.test.ts`, `tests/unit/m8Archive*.test.ts`；forbidden `m7Archive.ts`, `archive.ts` | focused vitest + `npm run check` | C1 |
| C5b | 存档：`m8Migration.ts`、`m8Store.ts`（五 store、分支/快照/checkpoint/删除/导入/迁移）+ 四类存档测试 + 分支/快照属性 | 存档 | lane `persistence`；owns `src/persistence/m8Migration.ts`, `src/persistence/m8Store.ts`, `tests/persistence/m8Migration.test.ts`, `m8Branches.test.ts`, `m8Snapshots.test.ts`, `m8BranchLifecycle.test.ts`, `m8Persistence.test.ts`；forbidden `m8Archive.ts`, `m7Store.ts`, `m6Store.ts` | focused vitest + `npm run check` | C3、C5a |
| C6 | worker：`m8{Protocol,EngineService,EngineClient,EngineWorker}.ts` | 规则+存档 | lane `worker`；owns `src/workers/m8*.ts`, `tests/workers/m8*.test.ts`；forbidden `m7EngineService.ts` 等 M7 worker、`src/persistence/**`、`src/simulation/**` | focused vitest + `npm run check` | C5b |
| C7 | UI：`m8{App,View,Localization}.ts` + `main.ts` 接线（时间线页签 6 分区）+ app 测试 | UI | lane `ui`；owns `src/app/m8*.ts`, `src/app/main.ts`, `tests/app/m8*.test.ts`；forbidden `m7App.ts`, `m6View.ts`, `m7View.ts`, `m7Localization.ts` | focused vitest + `npm run check`；reviewer 真浏览器截图 | C6 |
| C8 | `smoke:m8` 浏览器冒烟 + `package.json` 键 `smoke:m8` + 测试 | UI | lane `ui`；owns `tools/m8-browser-smoke.mts`, `tests/tools/m8BrowserSmoke.test.ts`, `package.json`（仅 `smoke:m8` 键）；forbidden 其它 | `CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run smoke:m8` | C7 |
| C9a | 流程：`v2-gate` m8 登记（12 项）+ gate 测试 + nightly 加 `mutation:report:m8` + `TESTING.md` + main 首次真实 nightly/main-CI 记录 | 流程 | lane `flow`；owns `tools/v2-gate.ts`, `tools/nightly-gate.ts`, `tools/merge-gate.mts`（仅必要适配）, `.github/workflows/nightly.yml`, `tests/tools/gateV2*.test.ts`, `mergeGate.test.ts`, `nightlyGate.test.ts`, `TESTING.md`, `tools/ciWorkflow.test.ts`；forbidden `tools/golden-run*`, `tools/mutation-*`, `eslint.rules.js`, `package.json`；**受保护白名单 → PR 双评论** | focused vitest + `npm run check`；`gh run list/download` 记录 | C0（可早启动；nightly 任务需 `mutation:report:m8` 键存在 → 依赖 C9b 或同批） |
| C9b | 机械层：lint（`history/**` 块、SEED、时钟 owner、ARCHIVE m8）、`lintRules.test.ts`、`M8_MUTANTS` MUT-36..45、`mutation-run` `'m8'`、`package.json` `mutation:report:m8`、死代码豁免 | 流程 | lane `mech`；owns `eslint.rules.js`, `tests/tools/lintRules.test.ts`, `tools/mutation-catalog.ts`, `tools/mutation-run.mts`, `tests/tools/mutation*.test.ts`, `tools/dead-code-allowlist.json`, `package.json`（仅 `mutation:report:m8`）；forbidden 其它；**受保护白名单 → PR 双评论** | `npm run lint`、`npm run mutation:report:m8`、`npm test` | C2、C3、C5b |
| C9c | 机械层 golden/compat：`golden-run` m8 注册与 `golden-run-m8-public-24m.json`/`golden-run-m8-historical-240m.json`、`gen-compat-fixtures` m8、`m8-portable-archive.json(.gz)`、`compat-expected.json` `hashM8WorldState`、`m8CompatFixtures.test.ts` | 流程 | lane `mech`；owns `tools/golden-run.mts`, `tools/golden-run-lib.ts`, `tests/integration/golden-run*.test.ts`, `tests/fixtures/golden-run-m8-*.json`, `tools/gen-compat-fixtures.mts`, `tests/tools/m8CompatFixtures.test.ts`, `tests/fixtures/m8-portable-archive.json`, `tests/fixtures/m8-portable-archive.json.gz`, `tests/fixtures/compat-expected.json`；forbidden `package.json`（golden 场景无需新键）、`eslint.rules.js`；**受保护白名单 → PR 双评论** | `npm run golden:run`、`npm test`、`npx tsx tools/gen-compat-fixtures.mts`（按现有参数） | C3、C5b（与 C9b 串行，避免同时改 `tests/fixtures`/`package.json` 邻近冲突） |
| C10 | 场景与性能：`tools/m8-scenario-report.mts`、`m8-performance-baseline.ts`、`m8-export-scale.mts` + `package.json` 三键 + `tests/performance/m8*.test.ts` + 报告 | 数值 | lane `scenarios`；owns `tools/m8-*.{mts,ts}`, `tests/performance/m8*.test.ts`, `package.json`（仅 `report:m8:scenarios`, `baseline:m8`, `m8:export-scale`）；forbidden `tools/golden-run*`, `tools/m7-*`；**`package.json` 受保护 → PR 双评论** | `npm run report:m8:scenarios`、`npm run baseline:m8`（+ 同日 `baseline:m7`）、`npm run m8:export-scale` | C3、C5b、C8（`smoke:m8` 键已存在便于 v2-gate 名单一致；非硬依赖） |
| C11 | 验收：reviewer 真浏览器 playtest（历史起点/选择、快照、分支隔离、Legends、分享导出导入含月 868 规模导入→再导出→新分区导入→重开）+ `docs/M8_PLAYTEST.md`/`docs/M8_QA_REPORT.md` + 证据 `artifacts/m8-playtest-<date>/` | 美术（目视）/UI | lane `acceptance`；owns `docs/M8_PLAYTEST.md`, `docs/M8_QA_REPORT.md`, `artifacts/m8-playtest-<date>/`；forbidden 其余全部 | 测试计划 M8-AC/M8-T/M8-P 全表；`npm run smoke:m8`；`m8:export-scale` 产出的 `.gz` 导入浏览器 | C8、C9c、C10 |
| C12 | 集成与闸门（orchestrator）：合 `wt/m8-integration` → `npm run check` → push + PR → CI `evidence:manifest -- m8` → `gate:merge -- m8 <PR>` → architect checkpoint → master-reviewer → 合并 → 通知 → 开 M9 | — | 集成分支、PR | 见 M8-B 卡 | 全部 |

**碰撞热点（必须写进各卡正文）**
- `package.json`：键 `smoke:m8`（C8）、`mutation:report:m8`（C9b）、`report:m8:scenarios`/`baseline:m8`/`m8:export-scale`（C10）——串行合并或由集成卡解冲突；同一时刻只有一张在途卡改 `package.json`。
- 契约模块：`src/simulation/core/m8{Types,Budget,Commands,State,Content}.ts` 只归 C1（合并后其它卡只 import，不改；需改回 architect）。`monthCore.ts`、`m7*.ts`、`m6*.ts`、`m5*.ts`、`archive.ts`、`worldLock.ts` **一律不改**。
- `src/simulation/history/**` 只归 C4 + C2 的 `selection.ts`（C4 只落 `types.ts`/`legends.ts`；`selection.ts` 归 C2）；C4/C2 不得直接互相编辑对方文件。
- `src/simulation/core/m8Engine.ts` 只归 C2；`m8WorldCreation.ts`/`m8Queries.ts` 只归 C3（engine lane 串行 C2→C3）。
- 持久层：`m8Archive.ts` 只归 C5a；`m8Migration.ts`/`m8Store.ts` 只归 C5b（persistence lane 串行 C5a→C5b）；`m7Store.ts`/`m6Store.ts` 不改。
- `src/app/main.ts` 只归 C7；`m7App.ts`/`m6View.ts`/`m7View.ts`/`m7Localization.ts` 不改。
- 工具/夹具：`tools/v2-gate.ts`/`tools/nightly-gate.ts`/`tools/merge-gate.mts`/`.github/workflows/**` 只归 C9a；`eslint.rules.js`/`tools/mutation-*` 只归 C9b；`tools/golden-run*`/`tools/gen-compat-fixtures.mts`/`tests/fixtures/{golden-run-*,m8-*,compat-expected.json}` 只归 C9c；`tools/m8-*` 只归 C10。**这些路径全在保护白名单 → 每张 PR 需独立 `architect: change-approved`（绑定该 head）+ `manager: gate-change-approved` 两条 PR 评论。**
- `DECISIONS.md`、`tools/check-docs.ts`、`tests/tools/docsInventory.test.ts` 只归 C0。
- `docs/M7_QA_REPORT.md`、`docs/M7_TEST_PLAN.md`、`artifacts/m7-playtest-2026-12-21/birth-campaign/qa-report.md` 只归 F1/F2（串行），M8 其它卡不得触碰。

**并行 lane 试验（先跑 4–6 张，再决定是否加至 3 lane——当前上限已是 coder ≤2/reviewer ≤2/全局 ≤3，不超）**
- 波 1（串行地基）：C0 → C1（C1 独立 APPROVE 当天合入基线 + 落 contract tests）。
- 波 2（首个 4 张 lane 并行试验）：C2（lane `engine`）、C4（lane `history`）、C5a（lane `persistence`）、C9a（lane `flow`）+ F1/F2（lane `maint`，只碰 M7 docs）。彼此文件不相交；每张 APPROVE 当天合入 `wt/m8-integration` 并把新 HEAD `git merge` 进其它在途 lane 分支。
- 波 3：C3、C5b、C9b、C7 的准备（不并行 C2/C3、C5a/C5b 同文件），随后 C6 → C7 → C8 → C9c → C10 → C11 → C12。
- 度量（记 M8 goal 卡评论）：合并冲突率（冲突合并数 / 合入数）、一次过 reviewer 比例（首轮 APPROVE / 总 review 卡）、CI 等待时间（push→PR CI 完成中位数）。若冲突率 > 20% 或一次过比例 < 50%，停止并行回到单线并报 architect。

**每类卡的证据要求（v2 模板）**

| 类型 | 必须证据 |
|---|---|
| 规则（C1/C2/C4） | 不变量 fast-check 属性先红后绿（I-17..I-22、I-27、I-19 选择窗口）；负例被拒且原因命中；C2 含 M7-vs-M8 月事件对照与确定性哈希；`npm run check` |
| 存档（C3/C5a/C5b/C6） | 四类存档测试（M7→M8 迁移、旧档加载、损坏导入、中断写入）+ 导出压缩往返（gzip 与明文）+ 上限边界（文件/文档 cap 与 cap+1）+ 分支/快照属性（I-23..I-26、I-28）+ 属性测试 + `npm run check` |
| 数值（C10） | `baseline:m7` vs `baseline:m8` 同机同日报告（p50/p95/p99、样本数、设备/运行时、内存、存储字节、`archiveValidated`、invariant 0）+ 特性计时（前史 60/240、Legends、快照/分支、868 导出/导入）+ `report:m8:scenarios` 各场景报告 + `npm run check` |
| UI（C7/C8/C11） | reviewer 真浏览器截图（桌面 1280×900 + 390×844 + 键盘）+ `smoke:m8`（`stagedImportUsed` 如实记录）+ zh-CN 键齐全测试 + 无原始 ID + 无水平溢出 + `npm run check` |
| 流程（C9a/C9b/C9c） | 先 RED 后 GREEN 的属性/回归测试；保护白名单双评论；`mutation:report:m8` ≥0.8 报告；`golden:run` 全通过且旧 8 份不变；compat 新键吻合且旧值不变；main nightly/main-CI 真实 run 记录 |
| 美术/目视（C11） | 截图清单与 `vision_analyze` 目视核对（含历史起点进度、选择、快照/分支列表、Legends 详情、868 月文件导入后重开）；报告与证据目录一致 |

## 13. 明确不做与风险/未验证清单

**明确不做**：云端/账号/服务器/联机/同步合并；分支 merge/变基；任意前史月数或 fast mode；预设时代/脚本化历史；自动周期快照；原地回退已有分支；Legends 的 AI prose、belief/myth、持久化索引、跨分支合并视图；gzip 字节跨运行时一致；增量/差分导出；加密/口令导出；M9 全部内容（声明式规则、mod 管理器、可视化编辑器、总转换）；修改任何 M0–M7 冻结契约/验证器/引擎/存储/测试/golden/兼容 fixture；修复 M6/M7 已披露但非 R3 的缺口（见下）。

**风险与未验证（诚实清单，编号供 PR 正文「已知缺口」引用）**

| # | 项 | 状态 |
|---|---|---|
| R1 | M7 R3 8 MiB 缺口修复的**真实 868 月规模**只在 Node（`m8-export-scale`）与浏览器导入路径上验证；浏览器内从 0 推进 868 月再导出仍不可行（M7 QA 实测 72 段 ≈ 10.28 h）——浏览器 QA 采用「导入 868 月 v2 文件 → 界面真实导出 → 新分区导入 → 重开」闭环，不声称浏览器内从头推进 868 月 | 验收行 M8-AC-07/M8-P-11 定义；C10/C11 实测 |
| R2 | `CompressionStream`/`DecompressionStream` 在 Firefox 113+ / Safari 16.4+ 的支持**本机未验证**（本轮只在 Node v26.12.1 实测为 `function`，且 CI 用 Node 22 支持但**未在本机 Node 22 实测**）；不支持时导出退化为 `compression:'none'`（超 16 MiB 明文则 `EXPORT_TOO_LARGE`）。非 Chromium 浏览器本就在 M1–M7 未覆盖清单 | C5a/CI 实测；披露 |
| R3 | 历史起点 N=240 的前史耗时（240 次真实月推进）在浏览器 worker 未实测；Node 基准 p50 ≈ 0.6 s/月，预计 2.5–4 分钟，浏览器可能更慢（M7 QA 观察到浏览器端逐月保存/序列化开销远高于 Node）；超过 15 分钟则回 architect 缩菜单 | C3/C10 实测；披露 |
| R4 | 存储膨胀：每分支 head + 3 checkpoint + ≤4 快照都是完整记录；月 868 规模（M7 QA 观测单世界 head+3 checkpoint 的 Chrome 存储估计 27,293,375 B）下 4 分支 + 16 快照可能达数百 MB，超出部分浏览器配额 | C5b/C10 实测存储字节；UI 显示估算；披露 |
| R5 | `m8Engine.ts` 是 `m7Engine.ts` 的大段克隆（~1,600 行同构），是已披露复制债务（monthCore 只保留了月度装配）；M7→M8 月对照测试只能证明「本次一致」 | 接受并记录（§2.4） |
| R6 | Legends 查询在 868 月归档（~96,000 事件）下的延迟未实测；超 5 s 需缓存或降级（C4/C10 记录） | C10 实测；披露 |
| R7 | 事件格式 8 与 schema 10 对 M0–M7 工具/测试的影响**仅以不改冻结模块为前提**；`golden:run` 通过冻结 `m7Engine` 跑 M7 场景，若 C9c 误改 `golden-run-lib` 共享代码可能改变旧场景输出 | C9c 必须证明 8 份旧 golden 字节不变；reviewer 独立跑 `npm run golden:run` |
| R8 | `m8Branches.parentBranchId` 只表达来源不表达合并；导入归一到 `main` 会让原分支名/父指针只留在 UI 展示字段，不恢复为多分支结构 | 设计明示（决议 13）；披露 |
| R9 | M6 GUI 桌面窗口 `computer_use` 子项继续 **NOT MET**（本机 GUI 锁定，Q0 未开）；解锁后按届时 head 走单项补测卡 | 重列，不写成 MET |
| R10 | M7 步骤 8 受控角色突破 / wear 60 / wear 120 继续 **UNVERIFIED-BLOCKED**（`t_26e26675` Q1=A）；`OPEN_QUESTIONS.md` 立 backlog 行（§11.3）；M8 不做“让受控者获得觉醒名额”的规则改动 | 重列，不写成 MET |
| R11 | M7 已披露但未关闭的其它缺口：无人工/总监试玩；非 Chromium（Firefox/Safari）/物理触屏/读屏/离线未覆盖；worker now=0；M4 自然 fresh-world 3v3 与 1,169/1,200 包络可达性；M1 移动/离线/读屏缺口；`M7_ARTIFACT_CAPABILITIES` 仅 `insight` 被机制消费；`usedJSHeapSize` 只有 18 个离散样本（17,056,953–25,696,888 B，M7-MAINT-F2 更正）不代表永久有界 | 测试计划逐条重列；不声称关闭 |
| R12 | v3 流程运维项：M7 合并后 main 上首次真实 nightly 与 `push: main` CI 尚无核对记录；`tools/main-red-watch.ts` 未注册为 orchestrator cron（orchestrator profile 侧配置）；`REVERT_PAT` secret 由 Manager 侧配置，无 secret 时 revert 退化为「workflow 明确失败 + 本地指引 + PAUSE」 | C9a 核对并记录真实观察（不编造）；披露 |
| R13 | 历史起点的「玩家选定起点角色」后若前史中受控角色死亡且无继承人（observer 模式），`select_start_character` 的 `previousCharacterId` 为 `null`；若从未选择就推进，世界保持 observer/既有继承结果——该路径需测试覆盖，但未做 UI 引导设计 | C2/C3/C7 测试；披露 |
| R14 | 单账号 GitHub 限制（评论不等于身份验证、`GITHUB_TOKEN` 开的 PR 不触发 CI）沿用 `TESTING.md` 已披露项 | 披露 |

## 14. 本轮 architect 冻结 vs 仍属总监

- **architect 已冻结（记录即批准，委托 2026-12-16；v3 定稿 2026-12-18；并行 lane 2026-12-21）**：本文 §1–§13 全部数字、常量、命名（branch/snapshot/checkpoint/historical start/historical selection）、版本串与 `origin` 联合、无新状态切片的 schema 10、`select_start_character` 与 `historical_start_selected`、v2 信封与 gzip 方案、上限 4/4/3/16 MiB/64 MiB、Legends 6 类与 200/50/200 上限、D41–D45 原文、拆卡建议与热点、D33 性能门槛沿用、`OPEN_QUESTIONS.md:44/:46` 与 backlog 行文本、`tools/v2-gate.ts` m8 12 项登记、M7-MAINT F1/F2 遗留文档修正随 M8 分支落地。
- **仍属总监**：M8 里程碑最终产品验收签字；真正的死胡同（architect 判定无设计可行，例如月 868 导出在 16 MiB/64 MiB 内不可行且无替代方案、或前史在可接受时间内不可行且缩菜单仍不可行）；凭据/工具损坏；预算/范围的显式承诺变更（如把云端分享、分支 merge、AI prose 或 M9 编辑器纳入 M8）。里程碑合并闸门按 v3 三条同时满足：architect checkpoint PASS **且** `gate:merge -- m8 <PR>` 输出 `GATE GREEN` **且** master-reviewer 二审 `GO`/`CONCERNS`（无 verdict 视为没过）**且** `~/.hermes/PAUSE` 不存在；此后 orchestrator 合并并开 M9，不打 tag。
