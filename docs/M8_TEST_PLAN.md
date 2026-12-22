# M8 验收测试计划

Status：**M8 设计与本计划由 architect 于 2026-12-22 记录（卡 `t_c7372780`，基线 main `1ab1563923f1d0327aa224814e94898c314754d4`，M7 已合并 PR #8）；2026-12-16 总监委托下 architect 记录即批准，不等总监。本文件是验收计划，不是实现，也不是验收证据。** 设计依据见 [M8_DESIGN.md](M8_DESIGN.md)；阶段范围见 [ROADMAP.md](../ROADMAP.md)；项目状态见 [STATUS.md](../STATUS.md)；机械层见 [M5_5_V2_DESIGN.md](M5_5_V2_DESIGN.md) 与 [TESTING.md](../TESTING.md) 的「Mechanical merge gate (v2)」「Nightly full-gate」「Post-merge main CI」。结构沿用 [M7_TEST_PLAN.md](M7_TEST_PLAN.md)。

M8 验收门（`ROADMAP.md` M8 行原文）：

> Branch isolation; historical selection; compatible replay and archive recovery

范围行（同一行）：Historical starts, snapshots, branches, Legends Mode, sharing。M9 行（Declarative rules, mod manager, visual editors, total conversions）全部是**非目标**。

独立审查者不得是 M8 实现者（`TESTING.md`、D31）。记录确切 commit、环境、命令、种子、结果、工件与已知限制。每个测试行最终必须是 **passed**、**not applicable（附原因）** 或 **unverified**。本文件撰写时 M8 实现尚未开始：下表「状态」列一律为 `planned`；凡命令列带 **[新]** 的脚本/键在 `package.json` 里尚不存在（`smoke:m8`、`mutation:report:m8`、`baseline:m8`、`report:m8:scenarios`、`m8:export-scale`），由 M8 设计 §12 所列 owner 卡添加。**M8 验收卡（C11）与集成卡（C12）在验收时回填真实结果，本文件不得手写通过行。** M7 的既有回填与 QC 记录保留在 [M7_TEST_PLAN.md](M7_TEST_PLAN.md)、[M7_PLAYTEST.md](M7_PLAYTEST.md)、[M7_QA_REPORT.md](M7_QA_REPORT.md)，M8 不改写它们（除 F1/F2 两张专门的 docs-only 修正卡）。

## 必须保留的回归与冻结边界

- M0–M7 的全部单元、集成、属性、确定性、持久化、worker、应用/浏览器回归继续运行并保持绿：当前 `tests/**/*.test.ts` 共 **213** 个文件（architect 2026-12-22 @ `1ab1563` 实际统计 `git ls-files 'tests/**/*.test.ts' | wc -l`）；M8 只增不删，既有断言不得为通过 M8 而削弱或跳过；`npm run check`（`docs:check`→`typecheck`→`lint`→`test`→`build`→`smoke:headless`→`smoke:m4`，`package.json:41`）每张卡与里程碑底线。
- 冻结契约不变：M2 schema 4、M3 schema 5、M4 schema 6、M5 schema 7、**M6 schema 8**（engine `0.8.0`、format `6`、content `shinobi-m6@1.0.0`、durable/portable `5`）、**M7 schema 9**（engine `0.9.0`、format `7`、content `shinobi-m7@1.0.0`、durable/portable `6`、outer `1`、IndexedDB `shinobi-chronicles-m7` v1 三 store）及各自独立验证器、迁移器、读取器、`m5Engine.ts`/`m6Engine.ts`/`m7Engine.ts`、`monthCore.ts`、`m6Types.ts`/`m7Types.ts`、`m6State.ts`/`m7State.ts`、`m6Content.ts`/`m7Content.ts`、`m6Archive.ts`/`m7Archive.ts`、`m6Store.ts`/`m7Store.ts`、`archive.ts`、`worldLock.ts`；M8 **不改写**它们，冻结 M0–M7 读取器必须拒绝 M8 格式（M8-P-08）。D01–D40 不变，新增 D41–D45（设计 §11.1）；D32 容量 512/128 不变；currency 总量 144 与 `Σ population + casualtiesTotal = 6,000` 不变；S1–S6/P1–P8 冻结 ID 与初始经济不变。
- M5.5/M6/M7 机械层继续生效：层边界 lint、`Math.random`/时钟/seed 绕过禁令、死代码检查、**8 份 golden 快照**（`tests/fixtures/golden-run-{public-24m,lineage-staged,natural-3gen,m6-public-24m,m6-staged-war-36m,m6-natural-emergence-120m,m7-public-24m,m7-staged-ruin-24m}.json`）与 `m{0,1,3,4,5,6,7}-*{save,portable-archive}.json` 兼容 fixture 字节不变（除新增 `m8-*` 与 `compat-expected.json` 加 `hashM8WorldState`）、`mutation:report`（base）/`:m6`/`:m7`、`evidence:manifest`、`gate:merge`、PAUSE 开关、nightly 新鲜度规则与 `requiredCheckIds('m7')=11` 不变。
- M7 R3 8 MiB 上限的**两条边界都要测**：冻结 M7 写器/读取器的 8,388,608 / 8,388,609 行为不变（M7-P-04 仍绿）；M8 的新上限 16,777,216 文件字节 / 67,108,864 文档字节 独立成行（M8-P-04）。
- M7 已披露但未关闭的缺口不得被 M8 声称关闭（逐条在 §「遗留缺口重列」列出）：M6 GUI 桌面窗口 `computer_use` 仍 **NOT MET**；M7 步骤 8 受控角色突破 / wear 60 / wear 120 仍 **UNVERIFIED-BLOCKED**；R1 `monthCore` 等价性（已由 M7 关闭）；R4 自然场景稀少（暂存夹具不能代替自然门）；R6 能力枚举仅 `insight` 被机制消费；R9 无 PAT 时 revert 退化为指引；无人工/总监试玩；非 Chromium/触屏/读屏/离线；worker now=0；M4 自然 fresh-world 3v3 与 1,169/1,200 包络可达性；M1 移动/离线/读屏缺口；M7 `usedJSHeapSize` 18 个离散样本 17,056,953–25,696,888 B 不代表永久有界（M7-MAINT-F2 更正口径）。

## M8 范围与非目标

范围（设计 §1.1 逐项）：历史起点（封闭菜单 0/60/120/180/240 月真实引擎前史 + 起点角色选择 `select_start_character`）；显式命名快照（每分支 ≤4，恢复 = 新分支）；分支（同一 `worldId` 下 `main` + ≤3 派生 `branchId`、无 merge、结构隔离、独立写锁、删除清理）；Legends Mode（只读按需 6 类索引，≤200/类、50/页、200 时间线，历史缺口披露）；本地文件分享（gzip v2 便携包 + 明文 v2 + M7 v1 迁移导入）；导出压缩/存档恢复（M7 R3 修复：16 MiB 文件 / 64 MiB 文档上限、868 月规模真实往返）；schema 10 / engine `0.10.0` / format `8` / content `shinobi-m8@1.0.0` / durable+portable `7` / outer `2` / IndexedDB `shinobi-chronicles-m8`；机械层与 v3 流程（`requiredCheckIds('m8')`=12、`M8_MUTANTS`、golden、compat、nightly task、main 首次真实 run 核对）。

非目标（不得因本计划被实现或验收）：云端/账号/服务器/联机/同步冲突合并；分支 merge、变基、cherry-pick、跨分支事件复制；任意前史月数、fast mode/近似前史、脚本化时代；自动周期快照、原地回退已有分支、跨世界共享快照；Legends 的 AI prose、belief/myth 系统、持久化索引、全事件逐条词条、跨分支合并视图；gzip 字节跨运行时一致；增量/差分导出、加密/口令导出、分享码；M9 全部内容（声明式规则、mod 管理器、可视化编辑器、总转换）；修改任何 M0–M7 冻结模块/测试/golden/兼容 fixture；修复 M6/M7 已披露但非 R3 的缺口（见上节）。

## 验收项目（Acceptance criteria）

门槛列：G1 = Branch isolation，G2 = Historical selection，G3 = Compatible replay and archive recovery，R = ROADMAP M8 范围行条款，B = 里程碑通用要求（TESTING.md/D31）。状态列：撰写时一律 `planned`；由 C11 验收卡与 C12 集成卡回填 `passed` / `not applicable + 原因` / `unverified`。

| ID | 验收标准 | 门槛 | 规格来源 | 测试行 | 证据 | 状态 |
|---|---|---|---|---|---|---|
| M8-AC-01 | 历史起点创建：`createM8World({seed, historicalStartMonths: N})` 对 N ∈ {60,120,180,240} 得到 `origin='historical:<N>'`、`clock.monthIndex===N`、archive 从序列 1 连续覆盖 0..N、`schemaVersion===10`、v8 标记唯一且位于 `worldUpgradedSequence`；同参数两次哈希相同；N=0（缺省）哈希与 `createM8World({seed})` 相同；N 不在菜单 → 拒绝且零写入；前史月用派生命令 id；worker 逐月进度、支持取消、取消后无半成品记录。 | G2 | 设计 §2.2、§5.1、I-17/I-18 | M8-T-10、M8-P-10 | 单元/集成测试输出 + `createM8World` 哈希；`artifacts/m8-scenarios/historical-240m/report.md` | planned |
| M8-AC-02 | 历史选择命令：`select_start_character { characterId }` 仅当 `origin ∈ {new, historical:<N>}`、`clock.monthIndex === 起始月`、起始月保留事件中无 `historical_start_selected`、目标为在世角色时成功；成功 = `politics.controlledCharacterId` 改为目标 + 恰 1 条 `historical_start_selected`（`budgetClass:'public_command'`、`commandExecutionId` 非空、`prehistoryMonths` 等） + revision+1；同月第二次、任何推进后、`migrated:*` 或分支世界 → `HISTORICAL_SELECTION_CLOSED`；已故/未知角色 → `CHARACTER_UNAVAILABLE`；多余字段/未知 kind → `INVALID_COMMAND`；拒绝不改状态不产生事件；重复 commandId → `duplicate`；任意合法序列后 I-19 成立（每世界至多 1 条且只在起始月）。 | G2 | 设计 §5.2、§4.1、I-19 | M8-T-08、M8-T-05、M8-T-06 | `tests/integration/m8Commands.test.ts`、`tests/integration/m8Property.test.ts`、`tests/unit/m8State.test.ts` | planned |
| M8-AC-03 | 分支隔离：从 head 或快照分叉产生新分支记录（`worldKey = worldId#branchId`），两分支 `worldId` 相同、`branchId` 不同；对 A 执行 SA、对 B 执行 SB（含交错与 reload）后 `hash(A) === hash(fork 状态 + SA)`、`hash(B) === hash(fork 状态 + SB)` 且与对方操作无关；fork 前共同前缀事件逐字节相等；fork 后事件互不出现在对方 history；每分支 checkpoint/快照/写锁独立；同 fork 同标签 → `BRANCH_NAME_TAKEN`；第 5 个分支 → `BRANCH_LIMIT`；无 merge 路径；`deleteBranch` 拒绝 main（`BRANCH_CANNOT_DELETE_MAIN`）与有子分支者（`BRANCH_HAS_CHILDREN`），成功时同事务清除该分支 world/checkpoints/snapshots/branch 记录且无悬挂引用（I-25）。 | G1 | 设计 §6、I-23/I-25 | M8-T-12、M8-T-06、M8-P-07、M8-P-13 | 属性测试 + 场景 S-B 报告（`artifacts/m8-scenarios/branch-isolation/`） | planned |
| M8-AC-04 | 快照：`createSnapshot` 写入自包含记录（state+header+history+`stateChecksum`+label+`createdAtEpochMs`），该分支 ≥5 个 → `SNAPSHOT_LIMIT`；`listSnapshots`/`deleteSnapshot`；`restoreSnapshot` = 新分支，新分支 head 哈希 === 快照 `stateChecksum`、revision/monthIndex 同快照、源分支 head 不变；快照损坏 → `SNAPSHOT_CORRUPT` 且不覆盖现存 head；快照不改变 head、不发事件。 | G1 | 设计 §6.2、I-24 | M8-T-13、M8-T-06、M8-P-12 | `tests/persistence/m8Snapshots.test.ts` | planned |
| M8-AC-05 | 只读查询 Legends Mode：`legends_overview`/`legends_list {kind,page}`/`legends_entry {entryId}` 覆盖 6 类；每类条目 ≤200（超限 `truncated:true`）、每页 50（越界 `LEGENDS_PAGE_OUT_OF_RANGE`）、详情时间线 ≤200 且按 `(monthIndex, sequence)` 升序；同输入同输出、对事件数组顺序不敏感；查询前后 `hashM8WorldState` 与存储字节不变、无事件；`archiveFloorSequence>1` 或 `legacyEventsUnavailable>0` 时 `historyGap` 必填并在 UI 固定提示；未知 entryId → `LEGENDS_ENTRY_NOT_FOUND`；UI 无原始 ID。 | R, G3 | 设计 §7、I-27 | M8-T-14、M8-T-21、M8-T-22、M8-T-15 | `tests/unit/history/legends*.test.ts`、`tests/integration/m8LegendsQuery.test.ts`、`artifacts/m8-scenarios/legends/report.md` | planned |
| M8-AC-06 | 本地分享：`export` 产出 gzip v2 文件（`compression:'gzip'`，gzip 魔数 `1f 8b`）与 `{fileName, encoding, sha256, byteLength}`；`importPortable` 在全新分区恢复为 `main` 分支，`hashM8WorldState`、事件数组深等、无重复事件；明文 v2（`compression:'none'`）同样可导入；M7 v1 明文导入经冻结读取器 + M7→M8 迁移成功（`m7-portable-archive.json`）；损坏/截断/篡改/超限/不支持版本按 §8.2 明确拒绝且零写入；`worldId` 已存在 → `WORLD_ALREADY_EXISTS`（不覆盖）；导出/导入模块无网络调用（reviewer 记录 Network 面板）；UI 明示文件含种子与分支名。 | G3, R | 设计 §8、I-26 | M8-T-24、M8-T-06、M8-P-03、M8-P-06、M8-P-14 | `tests/persistence/m8Archive*.test.ts`、`tests/workers/m8*.test.ts`、`artifacts/m8-playtest-<date>/` | planned |
| M8-AC-07 | 导出压缩 / 存档恢复（M7 R3 修复）：月 868 规模世界（`m8:export-scale` 固定种子构建，月 ≥ 868）真实导出 → 解码校验 → 全新分区导入 → 重开：文件 ≤ 16 MiB、文档 ≤ 64 MiB、记录文件字节数/sha256/解压文档字节/事件数/最后事件 id/`hashM8WorldState`/事件数组深等一致、无重复事件、耗时记录；M7 开放的导出拒绝点（月 697、868、终局）不再触发 `EXPORT_TOO_LARGE`；明文 fallback（`compression:'none'`）小世界路径可用并测试；文件/文档上限 cap 与 cap+1 两向边界由 M8-P-04 覆盖；冻结 M7 写器/读取器 8 MiB 行为不变。 | G3 | 设计 §8.1–§8.3、决议 11、I-26 | M8-T-23（S-D）、M8-T-24、M8-T-32、M8-P-04、M8-P-11 | `artifacts/m8-scenarios/export-scale-868/report.md` + `.shinobi.gz` 的 sha256/字节表 + 浏览器导入/再导出/新分区导入重开截图与日志 | planned |
| M8-AC-08 | 兼容重放：同 (engine, content, seed, 命令序列) → 同 `hashM8WorldState` 与事件序列，跨重复运行、save/reload、export/import（gzip 与明文）、M7→M8 迁移、快照恢复、分支复制、前史重放；M7 冻结引擎与 M8 引擎同种子/同脚本对照 M0–M7 事件一致（动态月数 ≥4）；既有 8 份 golden 快照与 M0–M7 兼容 fixture 字节不变；`m7-portable-archive.json` 迁到 M8 的 `hashM8WorldState` 与 `compat-expected.json` 新键吻合且旧键不变；确定性套件与 golden 通过。 | G3 | 设计 §2.2–§2.3、§4.3、决议 12 | M8-T-07、M8-T-11、M8-T-19、M8-T-11（S-E） | `tests/integration/m8ReplayParity.test.ts`、`tests/integration/m8Determinism.test.ts`、`tests/tools/m8CompatFixtures.test.ts`、`npm run golden:run` 输出 | planned |
| M8-AC-09 | 持久化与版本拒绝：保存→刷新→重开（每分支）保持 state/hash/事件；M7→M8（stored 与 portable，含 M0…M6 冻结链包装）迁到 schema 10、源字节保留、v8 标记唯一、迁移事件恰 1 条（≤56）、同源幂等/变源冲突；损坏/篡改/截断导入明确拒绝且不静默重置；中断写入保留上一 checkpoint（每分支 3 份，无半更新）；冻结 M0–M7 读取器拒绝 M8 状态/事件/头/便携包；M8 读取器拒绝 schema ≤9（除迁移包装）与更高格式；`m8-portable-archive.json(.gz)` canary 被 M8 接受、被 M7 拒绝。 | B | 设计 §2.2–§2.3、§6.1、§8.3、I-22/I-28 | M8-T-11、M8-P-01/02/03/05/08、M8-T-13 | `tests/persistence/m8*.test.ts`、`tests/tools/m8CompatFixtures.test.ts` | planned |
| M8-AC-10 | 状态 schema 与不变量：schema 10 strict 拒绝未知键；键集合与 schema 9 逐键相同（无新状态切片）；I-17..I-22 每条有负例被拒（原因带 `[I-xx]`）与「任意合法命令/推进序列后成立」的 fast-check 属性；I-23..I-28 系统不变量由属性测试覆盖；D32 512/128 不变；版本常量精确。 | B | 设计 §4.1–§4.2 | M8-T-05、M8-T-06、M8-T-10 | `tests/unit/m8State.test.ts`、`tests/unit/m8Contract.test.ts`、`tests/integration/m8Property.test.ts` | planned |
| M8-AC-11 | 命令与预算：公共命令 10 条（M7 的 9 条 + `select_start_character`），既有 9 条语义/拒绝码/事件/预算类不变；预算类 24、事件类型 24（23+1；`historical_start_selected` 仅 `public_command`）、独立类上界 2,087、包络 2,082/2,065、月硬上限 2,119、月 0 初始化 531/包络 851、迁移 56、迁移源月 2,119、账本 548/256/1,096、公共命令 64 执行/315/315/310、`advance` 结果 1,271,400；M7 预算常量与 M8 逐项相等（除 531/851/56）；守卫拒绝未知类与错配来源。 | B | 设计 §3、§9.3、I-20 | M8-T-04、M8-T-08、M8-T-09 | `tests/unit/m8Budget.test.ts`、`tests/unit/m8Contract.test.ts` | planned |
| M8-AC-12 | 响应式 UI：新世界「历史起点」菜单（0/5/10/15/20 年）、进度与取消、起始月「选择起点角色」、快照列表/创建/恢复、分支列表/创建/改名/删除/切换、Legends 总览/分类/详情、导出/导入；桌面 1280×900 与 390×844 无文档水平溢出、键盘可达、禁用动作显示 zh-CN 原因（aria-describedby）、zh-CN 键齐全、不显示原始 ID、历史缺口提示可见。 | R, B | 设计 §5–§8、UI_UX_DESIGN.md | M8-T-15、M8-T-25、M8-T-26 | 桌面 + 390×844 + 键盘截图；`tests/app/m8*.test.ts` | planned |
| M8-AC-13 | 浏览器冒烟 `smoke:m8`：生产构建、fresh 存储分区、固定种子完成「历史起点 60 月 → 选择起点角色 → 推进 3 月 → 创建快照 → 恢复快照为新分支 → 创建分支 → 切换 → Legends 总览/列表/详情 → 导出（gzip）→ 新分区导入 → 重开」，记录 `stagedImportUsed`（应为 false，全部经真实 UI 路径），桌面 + 390×844 截图，断言无水平溢出、键盘可达、`pageErrors === 0`。 | B | 设计 §10、§12 | M8-T-26 | `CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run smoke:m8` 输出 + 截图 `artifacts/m8-playtest-<date>/` | planned |
| M8-AC-14 | 机械层与 v3：lint（`history/**` 块、SEED 豁免 `m8WorldCreation.ts`、时钟 owner `m8Store.ts`/`m8App.ts`、ARCHIVE 白名单扩 m8）；`M8_MUTANTS` 10 条杀率 ≥0.8（`mutation:report:m8`）；golden `m8-public-24m` 进 `npm test` + `m8-historical-240m` CLI；`m8-portable-archive.json(.gz)` 与 compat 扩展；`requiredCheckIds('m8')`=12（`m7` 仍 11、未知仍报错）；nightly 加 `mutation:report:m8` 且 main 上首个真实 nightly 与 `push: main` CI run 被核对记录（run/head/artifact/`nightly-result.json`）；`gate:merge -- m8 <PR>` 在真 PR 输出 `GATE GREEN`；D41–D45 已记录且 `docs:check` 45 decisions / 48 Markdown files。 | B | 设计 §10、§11 | M8-T-03（contract/lint 正反例，含 `tests/tools/lintRules.test.ts`）、M8-T-27、M8-T-29、M8-T-28 | lint/变异/golden/compat/gate 输出 | planned |
| M8-AC-15 | 性能 D33：同机同日 `baseline:m7` 与 `baseline:m8` 对照，月 tick p50 ≤ 1.5× 通过、> 2.0× 失败、其间为已披露偏差；`baseline:m8` 报 p50/p95/p99、样本数、设备/运行时、内存、存储字节、`archiveValidated`、invariant failures=0；M8 特性计时实测记录（前史 60/240 月、Legends 查询 24/240/868 月、快照/分支创建耗时与存储增长、868 月导出/导入耗时与字节）。 | B | D33、设计 §10、§13 R3/R4/R6 | M8-T-23、M8-T-19 | `npm run baseline:m7`、`npm run baseline:m8`、`report:m8:scenarios`、`m8:export-scale` 输出 | planned |
| M8-AC-16 | 真实浏览器 playtest：reviewer 在真实浏览器按 §「QA 战役步骤」完成三条验收门的 UI 路径（历史起点 + 选择、分支隔离与快照、Legends、分享往返、**月 868 规模文件导入 → 界面真实导出 → 新二次全新分区导入 → 重开**）；保存桌面 + 390×844 + 键盘截图并 `vision_analyze` 目视；输出 `docs/M8_PLAYTEST.md` 与 `docs/M8_QA_REPORT.md`；`computer_use` 桌面窗口未解锁则重列 NOT MET；人工/总监试玩未发生则记 unverified。 | G1, G2, G3 | TESTING.md Playability、设计 §1.2 | M8-T-25、M8-T-32 | `docs/M8_PLAYTEST.md`、`docs/M8_QA_REPORT.md`、`artifacts/m8-playtest-<date>/` | planned |
| M8-AC-17 | 披露缺口：R1–R14 全部列入 PR 正文「已知缺口」（含 M6 GUI NOT MET 重列、M7 步骤 8 UNVERIFIED-BLOCKED 重列、R3 对 M8 世界已修但对冻结 M7 写器不变、浏览器内不从头推进 868 月、CompressionStream 非本机浏览器未验证、R12 运维项实际观察、R13 observer 路径、R4 存储膨胀）；M7-MAINT F1/F2 修正已随 M8 分支落地；不计为通过。 | B | 设计 §13、§11.3 | M8-T-30、M8-T-31 | PR 正文「已知缺口」；`docs/M8_QA_REPORT.md` 缺口表 | planned |

## 测试矩阵（Test matrix）

命令列已对照 `package.json:11-41`（2026-12-22 @ `1ab1563`）：现有键 = `dev/build/preview/typecheck/lint/test/test:watch/smoke:headless/smoke:browser/smoke:m4/smoke:m5/smoke:m6/smoke:m7/evidence:manifest/gate:merge/baseline:m1|m2|m5|m6|m7/report:m1:npc/report:m5:longrun/report:m6:scenarios/report:m7:scenarios/golden:run/docs:check/mutation:report/mutation:report:m6/mutation:report:m7/check`。**尚无 `smoke:m8`、`mutation:report:m8`、`baseline:m8`、`report:m8:scenarios`、`m8:export-scale`**，标 **[新]** 的由 owner 卡添加（设计 §12）。状态列撰写时一律 `planned`。

| ID | 范围与预期 | 规格来源 | 命令/证据 | 状态 |
|---|---|---|---|---|
| M8-T-01 | 全量检查通过：`npm run check`。 | TESTING.md | `npm run check` | planned |
| M8-T-02 | 文档检查通过：无重复 Markdown、无断链、45 条决定行（D01–D40 不变 + D41–D45）、README npm script 均存在；实跑输出 `docs:check passed (48 Markdown files, 45 decisions, local links, README scripts)`。 | D41–D45、设计 §11 | `npm run docs:check` | planned |
| M8-T-03 | 单元（契约/内容/预算/状态）：`m8Contract.test.ts`（版本串、`origin` 联合、事件表 24、预算类 24、Legends 常量、`requiredCheckIds('m8')` 12、owner 文件清单存在、层边界静态断言、schema 10 键集 === schema 9 键集、`M8_MAX_*` 全表、拒绝码表）、`m8Content.test.ts`（`shinobi-m8@1.0.0` pack、4 条历史起点记录、冻结 M3–M7 内容哈希不变）、`m8Budget.test.ts`（§9.3 整表重算 + 与 M7 逐项相等除 531/851/56 + 守卫拒绝未知类/错配来源）、`m8State.test.ts`（I-17..I-22 正反例）。另含 `tests/tools/lintRules.test.ts` 的 M8 正反例（`history/**` 导入块、SEED 豁免 `m8WorldCreation.ts`、时钟 owner `m8Store.ts`/`m8App.ts`、ARCHIVE 公开名含 m8）。 | 设计 §2–§4、§9.3、§10 | `npx vitest run tests/unit/m8Contract.test.ts tests/unit/m8Content.test.ts tests/unit/m8Budget.test.ts tests/unit/m8State.test.ts tests/tools/lintRules.test.ts --maxWorkers=1` | planned |
| M8-T-04 | 预算算术（独立复核）：月 0 531/851、2,087/2,119、2,082/2,065、56、2,119、548/256/1,096、1,271,400、24 类、`M8_COMMAND_EVENT_CAPS.select_start_character=1`；`checkM8EventBudget` 拒绝 `historical_start_selected` 挂 `initialization`/`m8_monthly`。 | 设计 §9.3、I-20 | `npx vitest run tests/unit/m8Budget.test.ts --maxWorkers=1` | planned |
| M8-T-05 | 状态 schema 与不变量：I-17..I-22 每条负例被拒且 message 含 `[I-xx]`；schema 10 strict 拒绝额外 `m8`/`branchId`/`legends` 键；`origin='historical:30'` 被拒；`historical:<N>` 且 `monthIndex<N` 被拒；历史选择负例（两条事件、非起始月、next 与 controlled 不符、迁移世界含选择事件）；预算负例；D32 512/128 保持。 | 设计 §4.1–§4.2、I-17..I-22 | `npx vitest run tests/unit/m8State.test.ts --maxWorkers=1` | planned |
| M8-T-06 | 属性（fast-check）：I-23..I-28 每条以「任意合法命令/推进/分支/快照/导出/导入序列后成立」覆盖；块级属性（历史选择窗口唯一且只在起始月；分支隔离与共同前缀；快照恢复即分叉且源不变；删除无悬挂；便携包往返与上限拒绝；Legends 只读/确定性/上限/缺口字段）；生成器必须真实到达失败类（reviewer 检查非空洞、断言未削弱、记录反例固定为回归）。 | TESTING.md Property、设计 §4.2、§12 | `npx vitest run tests/integration/m8Property.test.ts tests/unit/history --maxWorkers=1` | planned |
| M8-T-07 | 确定性与重放对照：同种子同命令同 `hashM8WorldState`；save/resume 等价；导出/导入等价（gzip 与明文）；快照恢复/分支复制哈希一致；M7 冻结引擎 vs M8 引擎同种子/同脚本 M0–M7 事件逐月对照（动态月数 ≥4）；M5/M6/M7 八份 golden 字节不变。 | TESTING.md Determinism、设计 §4.3 | `npx vitest run tests/integration/m8Determinism.test.ts tests/integration/m8ReplayParity.test.ts tests/integration/golden-run.test.ts --maxWorkers=1` | planned |
| M8-T-08 | 命令矩阵：`select_start_character` 的权限/前提/拒绝码（§5.2）全组合；strict payload；拒绝不改状态不产生事件；`commandLog` 幂等（重复 commandId → `duplicate`）；既有 9 条命令回归不变。 | 设计 §5.2、§9.1 | `npx vitest run tests/integration/m8Commands.test.ts --maxWorkers=1` | planned |
| M8-T-09 | 引擎集成：月阶段与 M7 相同（无新阶段）、`M8MonthFailure` 原子拒绝（状态引用不变）、`create_birth`/`advance` 与 M7 语义一致、I-17..I-20 在任意序列末态成立、`migrated:*` 与分支世界不提供选择窗口。 | 设计 §9.4、§5.2 | `npx vitest run tests/integration/m8Engine.test.ts --maxWorkers=1` | planned |
| M8-T-10 | 历史起点：N=60/120/180/240 的 `createM8World`（月数、revision、archive 连续、无选择事件、两次同哈希）；N=0 与缺省同哈希；非法 N 拒绝且零写入；前史命令 id 派生公式单源；`upgradeM7StateToM8` 幂等/确定性；前史中受控者死亡/无继承人（observer）路径；与逐月 `advance`（同样派生 id）逐事件对照。 | 设计 §5.1、§2.2 | `npx vitest run tests/unit/m8WorldCreation.test.ts tests/integration/m8HistoricalStart.test.ts --maxWorkers=1` | planned |
| M8-T-11 | 迁移与拒绝：M7 四条 fixture 链（`m3/m4/m5/m6/m7-portable-archive.json`）迁到 M8；`m7-portable-archive.json` stored→M8 与 portable→M8；v8 标记唯一（source `0.9.0`/9、target `0.10.0`/10、targetOrigin、content）；迁移事件恰 1 条（≤56）；源字节保留；M0…M6 链包装；同源幂等/变源冲突；冻结 M0–M7 读取器拒 M8；M8 拒绝 schema ≤9（未走迁移）与更高格式；`m8-portable-archive.json(.gz)` canary。 | 设计 §2.2–§2.3、§8.3、I-22/I-28 | `npx vitest run tests/persistence/m8Migration.test.ts tests/tools/m8CompatFixtures.test.ts --maxWorkers=1` | planned |
| M8-T-12 | 分支隔离：`createBranch`（head 与快照两种源）/`listBranches`/`renameBranch`/`deleteBranch`；同标签 `BRANCH_NAME_TAKEN`、第 5 个 `BRANCH_LIMIT`；A/B 交错推进后各自哈希只依赖自身序列；共同前缀逐字节一致；fork 后事件互不泄漏；每分支 checkpoint/snapshot 独立；删除 main / 有子分支拒绝；删除后无悬挂记录。 | 设计 §6、I-23/I-25 | `npx vitest run tests/persistence/m8Branches.test.ts tests/persistence/m8BranchLifecycle.test.ts --maxWorkers=1` | planned |
| M8-T-13 | 快照：`createSnapshot`（幂等同 label 同 revision）、`listSnapshots`、`deleteSnapshot`、`restoreSnapshot`；上限 4→5 拒 `SNAPSHOT_LIMIT`；恢复得到新分支且 head 哈希 === 快照；源分支不变；快照记录被篡改 → `SNAPSHOT_CORRUPT`；快照创建不改 head、无事件。 | 设计 §6.2、I-24 | `npx vitest run tests/persistence/m8Snapshots.test.ts --maxWorkers=1` | planned |
| M8-T-14 | Legends 纯函数：6 类条目、上限 200/50/200、稳定排序、对输入顺序不敏感、不修改输入（深等前后）、`truncated` 标志、`historyGap` 字段在 floor>1 或 legacyEventsUnavailable>0 时必填、未知 entryId 拒绝、`M8_LEGENDS_EVENT_TYPES` 之外事件不产 `event` 条目；属性测试非空洞。 | 设计 §7、I-27 | `npx vitest run tests/unit/history/legends.test.ts tests/unit/history/legends.property.test.ts --maxWorkers=1` | planned |
| M8-T-15 | UI 单元与本地化：时间线页签 6 分区渲染、历史起点菜单与进度/取消、选择起点角色按钮状态与原因、快照/分支操作与禁用原因、Legends 总览/列表/详情、导出/导入状态与错误码文案、1 个新事件类型与全部新拒绝码 zh-CN 键、无原始 ID、桌面/移动布局断言。 | 设计 §5–§8 | `npx vitest run tests/app/m8*.test.ts --maxWorkers=1` | planned |
| M8-T-16 | M0–M3 浏览器 smoke 回归。 | docs/M2_TEST_PLAN.md、M3_TEST_PLAN.md | `npm run smoke:browser` | planned |
| M8-T-17 | M4 浏览器 smoke 回归；M4 未证明项不被重新声明。 | M4_TEST_PLAN.md | `npm run smoke:m4` | planned |
| M8-T-18 | M5/M6/M7 浏览器 smoke 回归：闸门时各运行一次；若 M8 入口取代旧入口使其不可达，须在 C7/C8 卡决定更新 smoke 或记 not applicable + 原因，不得静默跳过。 | M5/M6/M7_TEST_PLAN.md | `npm run smoke:m5`；`npm run smoke:m6`；`npm run smoke:m7` | planned |
| M8-T-19 | 场景 S-A `historical-240m`（见 §场景协议）：前史 240 月 + 起始月选择 + 12 月推进；断言 I-17..I-20 逐月成立、哈希固定、耗时记录；场景 S-B `branch-isolation`；S-E `migrate-m7`。 | 设计 §5、§6、§9 | `npm run report:m8:scenarios -- --scenario historical-240m`；`-- --scenario branch-isolation`；`-- --scenario migrate-m7` | planned |
| M8-T-20 | 场景 S-B `branch-isolation` 报告：fork 后两分支各 12 月不同命令；隔离不变量逐月断言；哈希表；存储字节。 | 设计 §6、I-23 | `npm run report:m8:scenarios -- --scenario branch-isolation` | planned |
| M8-T-21 | 场景 S-C `legends`：在 24 月世界（`m8-golden-public-1`）与 240 月世界（S-A）上跑 `legends_overview`/`legends_list`/`legends_entry`；断言行数/上限/排序/`truncated`/`historyGap=false`；另在迁移世界（floor>1 的人工样本或 M3 fixture 迁移后）断言 `historyGap` 如实披露；查询前后状态哈希与存储不变。 | 设计 §7、I-27 | `npm run report:m8:scenarios -- --scenario legends` | planned |
| M8-T-22 | Legends 经 worker：query 协议往返、只读保证（不调用 store 写、不发事件、不写 IndexedDB）、分页越界拒绝、未知 entry 拒绝、缓存随 revision 失效。 | 设计 §7、§9.2 | `npx vitest run tests/workers/m8*.test.ts tests/integration/m8LegendsQuery.test.ts --maxWorkers=1` | planned |
| M8-T-23 | 性能与规模：`baseline:m7` 与 `baseline:m8` 同机同日（p50 ≤1.5× 通过、>2.0× 失败、其间披露）；报告字段齐全；M8 特性计时（前史 60/240 月、Legends 24/240/868 月延迟、快照/分支创建耗时与存储增长）；**S-D `export-scale-868`**：固定种子（`m8-export-scale-1`）构建到月 868、导出 gzip、记录字节数/sha256/文档字节/事件数/编码与解码耗时、解码校验往返一致、产出 `artifacts/m8-scenarios/export-scale-868/*.shinobi.gz`。 | D33、设计 §8.1、§10、§13 R1/R3/R4/R6 | `npm run baseline:m7`；`npm run baseline:m8`；`npm run report:m8:scenarios -- --scenario legends`；`npm run m8:export-scale` [新] | planned |
| M8-T-24 | 导出/导入往返（worker 与 archive）：gzip 与明文 v2 往返（哈希/事件数组深等/无重复事件）；文件名字段；16,777,216/16,777,217 与文档 67,108,864/67,108,865 边界；gzip 截断/坏魔数/非 JSON；篡改 checksum/事件/history checksum；`compression` 字段不符；导入失败零写入。 | 设计 §8.1–§8.2、I-26 | `npx vitest run tests/persistence/m8Archive.test.ts tests/workers/m8*.test.ts --maxWorkers=1` | planned |
| M8-T-25 | reviewer 真实浏览器 QA：按 §「QA 战役步骤」逐步记录，记录实际引擎/UA；`computer_use` 桌面窗口截图需解锁 GUI，否则记缺口并走补测小卡（Q0），不得声称 MET。 | v2 Reviewer QA | `docs/M8_PLAYTEST.md`、`docs/M8_QA_REPORT.md`、`artifacts/m8-playtest-<date>/` | planned |
| M8-T-26 | `npm run smoke:m8` [新]：生产构建 fresh 分区、种子 `m8-campaign-1`、历史起点 60 月（进度/取消可用）→ 选择起点角色 → 推进 3 月 → 创建快照 → 恢复为新分支 → 创建分支 → 切换 → Legends 总览/列表/详情 → 导出（gzip）→ 新分区导入 → 重开；桌面 + 390×844 截图；无水平溢出、键盘可达、`pageErrors=0`；输出标 `stagedImportUsed`。 | 设计 §10 | `CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run smoke:m8` [新] | planned |
| M8-T-27 | 变异测试 M8 目录 10 条（MUT-36..M45），杀率 ≥0.8，报告 `artifacts/m8-mutation/`；base/m6/m7 目录回归不被破坏。 | M5_5_V2_DESIGN.md、设计 §10 | `npm run mutation:report:m8` [新]；`npm run mutation:report`；`npm run mutation:report:m6`；`npm run mutation:report:m7` | planned |
| M8-T-28 | 机械合并闸门（v3）：PR CI 用 `npm run evidence:manifest -- m8 …` 生成并上传 `evidence-manifest-m8` artifact（`requiredCheckIds('m8')` = 12 项，含 `smoke:m8`）→ `npm run gate:merge -- m8 <PR>` 下载并校验 run/head/conclusion、保护白名单双评论、测试完整性，输出 `GATE GREEN` exit 0；architect 只读重跑一次并以其输出为准；PAUSE 不存在。 | skill v3、设计 §10 | 同左 | planned（本文件不写通过行；由 C12 集成卡/PR CI 产出） |
| M8-T-29 | v3 流程工具链：`requiredCheckIds('m8')`=12（`m7`=11、未知报错）；`smoke:m8` 缺失时 producer 拒绝；nightly 新任务 `mutation:report:m8` 在 `nightly-gate.ts` 必需任务表与 `workflow` 中生效；**main 首次真实 run 核对**（`gh run list --workflow=nightly.yml --limit 5`、`gh run list --workflow=ci.yml --branch main --event push`、下载 `nightly-result.json` 记录 run/head/artifact/`ok`/tasks；未跑则 `workflow_dispatch` 一次并等；失败开修复卡）；`tools/main-red-watch.ts` cron 与 `REVERT_PAT` 现状如实记录。 | 设计 §10、TESTING.md | `npx vitest run tests/tools/gateV2*.test.ts tests/tools/mergeGate.test.ts tests/tools/nightlyGate.test.ts tests/tools/ciWorkflow.test.ts --maxWorkers=1`；gh 只读命令 | planned |
| M8-T-30 | 场景证据类型标注：自然/固定种子（`historical-240m`、`branch-isolation`、`legends`、`export-scale-868`）与暂存/人工样本（`historyGap` 样本）分开标注；暂存不得写成自然证据，不得填补任何自然门计数；`m8-export-scale` 的月 868 世界是固定种子确定性构建（非暂存状态修补），报告写明构建方式与耗时。 | 设计 §10 | 各场景 `report.md`/`report.json` | planned |
| M8-T-31 | 披露缺口核对与回归清单：M8-AC-17 全部缺口逐项核对；M0–M7 冻结边界（213 测试文件只增不删、8 份 golden 字节不变、旧 compat 值不变）；D41–D45 已记录；`docs:check` 45 decisions / 48 md；M7-MAINT F1/F2 修正落地（`docs/M7_QA_REPORT.md:209,214`、`docs/M7_TEST_PLAN.md:61`、`qa-report.md:47` 更正块与历史保留）。 | 设计 §11、§13 | diff 范围核对 + `npm run check` | planned |
| M8-T-32 | 月 868 规模真实浏览器往返：把 `m8:export-scale` 产出的 `export-scale-868/shinobi-*.shinobi.gz` 在**全新浏览器存储分区**经 UI 导入 → 核验世界月 868 可打开、Legends 可查询 → 点界面「导出（压缩）」得到真实导出文件（记录字节数/sha256/事件数/耗时）→ 在**第二个全新分区**经 UI 导入 → 重开核对 `hashM8WorldState` 与事件数一致、`pageErrors=0`；桌面 + 390×844 截图（导入成功、月 868 状态、导出成功、重开核对）并 `vision_analyze`。 | 设计 §8.1、§13 R1、M8-AC-07 | `docs/M8_QA_REPORT.md` 月 868 块 + `artifacts/m8-playtest-<date>/scale-868/`（PNG + JSON/日志 + sha256 清单） | planned |
| M8-T-33 | 生产构建与已知 chunk 警告记录。 | TESTING.md | `npm run build` | planned |
| M8-T-34 | M0 headless smoke 回归。 | docs/M0_TEST_PLAN.md | `npm run smoke:headless` | planned |

## 持久化 / 迁移 / 导出 / 兼容检查（M8-P）

证据须记录命令、输出、种子、worldId/branchId、月份与 revision。与 M7 先例一致；not applicable 必须附原因并经审查确认。

| ID | 场景 | 预期结果 | 规格来源 | 状态 |
|---|---|---|---|---|
| M8-P-01 | IndexedDB 保存 → 刷新 → 重开同一 `worldKey`（`main` 与一个派生分支各测一次；含至少 1 次历史选择、1 个活跃 pact、1 条 awakened、1 名领域内访客） | 月份、revision、事件历史、全部 M0–M7 切片与 `hashM8WorldState` 与保存时一致；两分支互不影响；无页面错误。 | PERSISTENCE.md、设计 §6.1 | planned |
| M8-P-02 | 中断写入（提交中注入失败/关闭页面）→ 重启校验（每分支） | 保留上一有效 checkpoint（每分支 3 份，裁剪按 `worldKey`）；不覆盖损坏源；无部分提交的 revision/事件/幂等记录；另一分支的 checkpoint 不受影响；`quarantine` 记录损坏 head。 | PERSISTENCE.md 提交协议、设计 §6.2、I-23/I-25 | planned |
| M8-P-03 | 损坏/篡改导入（改 checksum、改事件 payload、删事件、改 history checksum、截断 gzip、坏魔数、`compression` 谎报、版本不符、非法引用、双领域访客、escalation 超界、I-17/I-18/I-19 负例） | 明确拒绝（`IMPORT_CHECKSUM_MISMATCH`/`IMPORT_INVALID_ARCHIVE`/`IMPORT_INVALID_JSON`/`IMPORT_INVALID_FORMAT`/`IMPORT_INCOMPATIBLE`/`IMPORT_UNSUPPORTED_VERSION`），零写入、不静默重置、不改写现有存档。 | 设计 §8.1–§8.2、I-26 | planned |
| M8-P-04 | 上限边界：冻结 M7 `MAX_ARCHIVE_BYTES` 8,388,608 接受 / 8,388,609 拒绝（M7 写器，行为不变）；M8 文件 16,777,216 接受 / 16,777,217 拒绝（`IMPORT_TOO_LARGE`/`EXPORT_TOO_LARGE`）；M8 文档 67,108,864 接受 / 67,108,865 拒绝（流式早停 `IMPORT_TOO_LARGE`）。 | 接受/拒绝精确到 1 字节；超限导出无部分输出；解压炸弹不使内存超过上限量级。 | 设计 §3、§8.2、I-26 | planned |
| M8-P-05 | M7→M8 迁移（强制）及 M6→M8、M5→M8、M4→M8、M3→M8、M2→M8、M1→M8、M0→M8 链（stored 与 portable 两路） | 源按冻结验证器验证，源字节/历史/身份保持；目标保留完整历史、floor、unavailable 计数、`sourceHistoryDigest`、v8 标记唯一（`0.9.0`/9 → `0.10.0`/10、content `shinobi-m8@1.0.0`、origin 匹配）；迁移事件恰 1 条（≤56）；除 §2.2 所列字段外源字段逐字节保留（I-22/I-28）；同源幂等、变源冲突；M6 的 `civics` 与 M7 的 `supernatural` 完整保留；`m7-portable-archive.json` 迁移后的 `hashM8WorldState` 与 `compat-expected.json` 吻合。 | 设计 §2.2、§2.3、I-22/I-28 | planned |
| M8-P-06 | 导出（gzip）→ 导入全新分区（fake-indexeddb 与浏览器各一次）→ 重开；以及明文 v2 路径 | 状态、`civics`、`supernatural`（含 provenance 链）、沙盒设置、档案、hash 一致；无重复事件或重复奖励；`main` 分支记录与 `createdBy:'import'`；明文 v2 与 gzip v2 结果哈希一致。 | M6/M7-P-06 先例、设计 §8.1 | planned |
| M8-P-07 | 世界/分支隔离 | 两个世界互不影响；同世界 `main` 与派生分支互不影响（I-23）；同分支第二标签页只读（单写锁按 `worldKey`）；不同分支锁名不同；跨世界/跨分支无共享 id。 | 设计 §6.2、I-23 | planned |
| M8-P-08 | 版本拒绝矩阵 | 冻结 M0–M7 读取器/验证器拒绝 M8 状态/事件/头/便携包（明文 v2 → `INCOMPATIBLE`；gzip → 非 JSON 拒绝）；M8 读取器拒绝 schema ≤9（未走迁移包装）、更低版本与更高格式（≥11）；缺失/多余 v8 标记拒绝；`m8-portable-archive.json(.gz)` 被 M7 拒绝、被 M8 接受；`m7-portable-archive.json` 走迁移包装成功。 | D41、设计 §2.1–§2.2、§8.3 | planned |
| M8-P-09 | 未知内容包 / mod 加载 | not applicable：mod 加载器属 M9；M8 的未知 content hash 只以 `IMPORT_INCOMPATIBLE` 拒绝，不加载外部定义；记原因，不记通过。 | ROADMAP M9 | planned |
| M8-P-10 | 历史起点创建原子性：前史中途取消（worker `cancel`）、注入失败、超时 | 零写入：`m8Worlds`/`m8Branches`/`m8Checkpoints`/`m8Snapshots` 无该世界任何记录；`listStored` 不出现半成品；再次创建同 seed+N 成功且哈希与一次成功创建相同。 | 设计 §5.1、§9.4 | planned |
| M8-P-11 | **月 868 规模导出→全新分区导入→重开（M7 R3 关闭证据）** | 世界（`m8:export-scale` 固定种子，月 ≥868，完整 0..868+ 事件历史）导出 gzip 文件 ≤16 MiB、解压文档 ≤64 MiB；记录：文件字节数、sha256、解压文档字节、事件数、最后事件 id/sequence、`hashM8WorldState`、编码耗时、解码+校验耗时、导入耗时；导入全新分区重开后 `hashM8WorldState`、事件数、事件数组深等一致、无重复事件、Legends 可查询、`pageErrors=0`；月 697/868 不再是 `EXPORT_TOO_LARGE`。 | 设计 §8.1、决议 11、M8-AC-07、M8-T-32 | planned |
| M8-P-12 | 快照专项：创建/列表/删除/恢复；×4 上限；篡改快照恢复被拒；恢复后源分支 head/revision/哈希不变、新分支 head === 快照哈希 | 符合 I-24；`SNAPSHOT_LIMIT`/`SNAPSHOT_CORRUPT` 精确；快照记录完整可独立校验。 | 设计 §6.2、I-24 | planned |
| M8-P-13 | 分支删除清理：删除叶子分支后 `m8Worlds`/`m8Checkpoints`/`m8Snapshots`/`m8Branches` 无该 `worldKey`/`branchId` 残留；锁与列表正确；主分支/有子分支删除被拒 | 符合 I-25；事务原子（注入失败后无部分删除）；其它分支字节不变。 | 设计 §6.2、I-25 | planned |
| M8-P-14 | 导入归一与冲突：导入带 `branch.label`/`parentBranchId` 的子分支导出文件 → 成为该 `worldId` 的 `main`（header 分支字段重建）；再次导入同 `worldId` → `WORLD_ALREADY_EXISTS`，不覆盖 | 符合 I-25（无悬挂 `parentBranchId`）；哈希与原分支一致（分支元数据不入状态）。 | 设计 §6.1、§8.1、决议 13 | planned |
| M8-P-15 | M7 切片跨分支/快照/导出往返：领域内访客 + 活跃 pact + awakened 记录的世界 → 分支 → 快照 → 导出 → 新分区导入 → 重开 | `supernatural`/`civics`/领域访客字段（`locationId`、`monthsInside`、`trapMonths`、`trialPasses`、`fails`）与 `hashM8WorldState` 全链路一致；`m7Persistence` 原有断言不被削弱。 | 设计 §6.1、§8.1、M7-P-12 先例 | planned |
| M8-P-16 | 压缩一致性口径：同文档两次 encode 的解压内容相等（gzip 字节可不同）；decode 后 `hashM8WorldState`/`history.checksum`/事件数组深等；跑多次（含不同进程）记录字节与哈希 | 符合 I-26 与「内容一致而非压缩字节一致」的判据；证据里分别记录文件 sha256 与解压后哈希。 | 设计 §4.3、§8.1、I-26 | planned |

## 固定种子场景协议

时长按现实估算（**未验证**；M7 实测 Node 端 `baseline:m7` p50 ≈ 0.62 s/月，浏览器端 M7 campaign 逐段 12 月平均 ≈ 514 s ≈ 43 s/月，差距来自浏览器端保存/序列化，M8 未测）：CLI 场景合计预算约 25–50 分钟，仅在 C10/C11 与闸门时运行，不进 `npm test`（`npm test` 内只有 `m8-public-24m` golden 与有界属性测试，新增 ≤ +180 s，需 C2/C9c 合并后实测；⚠ 超预算回 architect）。每个场景输出 JSON + Markdown 到 `artifacts/m8-scenarios/<scenario>/`，每月断言 I-17..I-20，任何不变量违反都是失败而非「有效崩溃」。

| 场景 | 种子 | 月数 | 操作者 | 断言 | 预算（未验证） |
|---|---|---|---|---|---|
| S-A `historical-240m`（M8-T-19、AC-01/02/08） | `m8-historical-1`（另 `m8-historical-0` 作 N=0 对照） | 前史 240 + 12 | `createM8World({seed, historicalStartMonths: 240})` → 起始月 `select_start_character`（选一个在世非当前受控角色）→ 12 次 `advance`（每次 1 月，派生或显式 commandId 固定） | 月 240 时有 `historical_start_selected` 恰 1 条且 `budgetClass:'public_command'`；`politics.controlledCharacterId` === 所选角色；逐月 I-17..I-20；最终 `hashM8WorldState` 固定（写入 `report.json` 与 golden `m8-historical-240m`）；耗时、存储字节；N=0 对照哈希与 `createM8World({seed})` 相同 | 240 月 × ~0.6–2 s ≈ 3–8 min |
| S-B `branch-isolation`（M8-T-20、AC-03/04） | `m8-branch-1` | 24 + 2×12 | 新建世界 → 推进 24 月 → `createSnapshot('before-fork')` → `createBranch('alpha', from:'head')` 与 `restoreSnapshot('before-fork' as 'beta')` → alpha 与 beta 各执行不同的 12 月命令脚本（交替顺序，中间各 reload 一次）→ 删除一个叶子分支 | fork 点前共同前缀事件逐字节一致；两条分支最终哈希只依赖自身命令序列（`hash(A) === hash(fork + SA)` 等）；fork 后事件互不泄漏；每分支 checkpoint/snapshot 独立；删除后无悬挂；存储字节统计 | ≤5 min |
| S-C `legends`（M8-T-21、AC-05） | `m8-golden-public-1`（24 月）与 S-A 的 240 月世界 | — | 对两世界分别 `legends_overview`、6 类 `legends_list` 各页、抽样 `legends_entry`（每类 ≥2）；对一个 `archiveFloorSequence > 1` 的人工样本（迁移 M3 fixture 后或显式样本）跑 overview 核对 `historyGap` | 行数 ≤200/类、页 ≤50、时间线 ≤200 且有序；`truncated` 正确；同输入两次输出相同；查询前后哈希与存储字节不变、无事件；`historyGap` 在缺失前缀样本必填；延迟（ms）记录 | ≤2 min |
| S-D `export-scale-868`（M8-T-23、AC-07、P-11） | `m8-export-scale-1` | 868（另做一次月 697 抽查） | `m8:export-scale`：`createM8World({seed})` → 868 次月推进（派生 id）→ 导出 gzip → 记录字节/sha256 → 解码校验 → 写 `artifacts/m8-scenarios/export-scale-868/<name>.shinobi.gz`（供浏览器 QA 导入） | 文件 ≤16 MiB、文档 ≤64 MiB；解码后 `hashM8WorldState`/事件数/事件数组深等一致；编码/解码耗时；月 697 与 868 均不再 `EXPORT_TOO_LARGE`；产出文件 sha256 记录 | 868 月 × ~0.6–2 s + 编解码 ≈ 15–35 min（CLI only） |
| S-E `migrate-m7`（M8-T-11、AC-08） | `m7-portable-archive.json` 源世界（月 36、6,132 事件） | 迁移 + 12 | portable 导入（M7 v1）→ 迁移 → 12 月推进（固定命令脚本）；另 stored 路径（fake-indexeddb）| 迁移后 `hashM8WorldState` 与 `compat-expected.json` 吻合；v8 标记唯一、迁移事件 1 条；12 月后哈希固定；源 `supernatural`/`civics` 字段逐字节保留（I-28） | ≤2 min |

规则：
- 种子字符串固定记录，验收后不得更改；本设计**无「T」可调旋钮**，任何常量改动回 architect 卡。
- 固定种子确定性与暂存样本分开标注（`evidenceKind: 'deterministic-seed'` vs `'constructed-sample'`）；构造样本只用于边界/披露（如 `historyGap`），不得写成自然证据。
- 测试环境（主机、Node 版本、CPU/内存、是否 CI）须记录在报告头。

## 手动/QA 战役步骤（M8-T-25 / M8-T-32，reviewer 真实浏览器）

记录构建 commit、浏览器引擎/UA、存储分区、种子、起始月份。标准路径用生产构建（`npm run build && npm run preview`），**新存储分区**，种子 `m8-campaign-1`：

0. 准备：`npm run build`；`npx vite preview --port <free> --strictPort`；打开预览地址；清空该源下的 IndexedDB（或使用全新浏览器 profile/incognito）。另准备 `m8:export-scale` 产出的 `artifacts/m8-scenarios/export-scale-868/*.shinobi.gz` 与 sha256 记录供步骤 9 使用。
1. 新建世界：历史起点菜单列出 0/5/10/15/20 年（`m8.historicalStart.*` zh-CN 文案）；选 5 年（60 月）→ 观察进度（逐月递增）与「取消」可用；**先点一次取消**：确认无残留世界（列表不含半成品）→ 重新创建 5 年前史世界；桌面 1280×900 与 390×844 各截图（选择前/进度中）。
2. 起始月：`clock.monthIndex === 60`、受控角色为内容的初始持有者；点「选择起点角色」打开候选人列表（仅在世）；选一个非当前受控角色并确认 → 状态显示新受控角色、历史出现 1 条 `historical_start_selected` 中文条目；再次点开确认按钮已禁用并显示 zh-CN 原因（aria-describedby 可读）；截图。
3. 推进 3 月（1 月 ×3 或 3 月）：确认起始月已过、选择入口保持禁用；Legends 入口可见。
4. 快照：创建快照「检查点一」；列表显示 1 条（含月份/revision/时间）；再创建 3 个（达到 4），确认第 5 个被拒并显示 zh-CN 原因；删除 1 个。
5. 恢复为分支：`restoreSnapshot('检查点一', '回滚分支')` → 分支列表出现 `主线` 与新分支（含来源与 fork 月）；切到新分支确认月份/revision 回到快照值、哈希与快照一致（若 UI 显示哈希/校验摘要则核对；否则记录导出后核对）。
6. 分支隔离（门 G1）：在「回滚分支」执行 `advance` 3 月与一次 M7 命令（如 `explore_ruin` 若可点），再切回「主线」确认主线的月份/revision/哈希**未变**；两分支各自的历史页只显示自己的 fork 后事件；截图（两分支列表 + 各自月份）。
7. 从 head 创建第三个分支（从「主线」当前 head），确认上限：再创建第 4 个派生 → 拒绝 `BRANCH_LIMIT` 文案；改名一个分支；删除一个叶子分支 → 列表消失且无残留；尝试删除有父子关系的中间分支被拒（如构造两代：从分支再建分支，再尝试删父）。
8. Legends（门 G3）：打开 Legends → 总览（6 类计数、历史缺口提示应为**无**，因为新世界 floor=1）；进入 `person`/`event`/`place` 列表与详情（时间线顺序、关联链接）；逐类翻页至 `truncated` 提示；键盘 Tab 到列表项与详情链接；截图。
9. 分享 · 导出：在当前分支点「导出（压缩）」→ 记录文件名、字节数、sha256（界面显示与下载文件）；确认无 `EXPORT_TOO_LARGE`；对**小世界**再导一次明文 v2（如界面提供 fallback 切换则记录；否则记为仅 gzip）；截图。
10. 分享 · 导入新分区（门 G3）：开**第二个全新存储分区**（另一 profile 或清空后）→ 导入步骤 9 的 `.shinobi.gz` → 世界出现（`main`），月份/revision/哈希与导出时一致；再导入一次同一文件 → 明确提示已存在（不覆盖）；导入一个 M7 v1 明文样本（`tests/fixtures/m7-portable-archive.json` 或 reviewer 准备的 M7 导出）→ 迁移成功并显示为该世界的 `main`；导入一个被截断/改字节的文件 → 明确拒绝且不新增世界；截图（成功/拒绝各一）。
11. 月 868 规模（M8-T-32，AC-07）：在**第三个全新分区**导入 `export-scale-868` 的 `.shinobi.gz` → 记录导入耗时、月 868 世界可打开（月份/revision/事件数/校验摘要与发布记录对照）→ Legends 总览/列表可用 → 点界面「导出（压缩）」得到真实导出文件 → 记录字节数、sha256（须 ≤16 MiB、无 `EXPORT_TOO_LARGE`）→ 在**第四个全新分区**导入该导出文件 → 重开核对哈希/事件数一致、`pageErrors=0`；记录 Network 面板无任何外部请求（分享 = 本地文件）；桌面 + 390×844 截图。
12. 390×844 重复步骤 2、4、5、8、9 的关键界面；键盘 Tab 走完时间线页签 6 分区与 Legends；记录无水平溢出（`document.documentElement.scrollWidth <= clientWidth`）。
13. 历史缺口披露（若 reviewer 能构造/取得 floor>1 样本，例如迁移的 M3 fixture 世界）：Legends 总览显示缺口提示、条目计数覆盖可用归档；若无法构造则记 `not applicable（无 floor>1 样本；由 M8-T-21 人工样本覆盖）`。
14. 汇总：逐步预期/实际/结果、截图清单、`vision_analyze` 目视结论、未覆盖项、已知缺陷与严重度、可复现命令。自动化 `smoke:m8` 只作自动化证据，不替代 reviewer QA；`computer_use` 桌面窗口截图受锁屏限制时按 v2 skill 走补测小卡（Q0）并在报告里保留 NOT MET 记录，不得声称 MET。

证据布局：截图 `artifacts/m8-playtest-<YYYY-MM-DD>/<world-or-branch>-NN-<step>-desktop.png` / `-mobile-390x844.png`；规模证据 `artifacts/m8-playtest-<date>/scale-868/`（PNG + JSON/日志 + sha256 清单）；报告 `docs/M8_PLAYTEST.md` 与 `docs/M8_QA_REPORT.md`（由 C11 产出，不在本计划卡创建）；脚本产物 `artifacts/m8/manifest.{json,md}` 只能由 `evidence:manifest` 生成；`artifacts/m7-playtest-2026-12-21/` 既有证据不改动（F1/F2 只在指定两处文本加历史引用/更正块）。

## 发布门槛（Release gate，v3）

1. `M8-AC-01`–`M8-AC-17` 每项有 **passed** 证据，或 architect 记录的披露缺口（单独列示，不计为通过）。
2. 独立 reviewer 通过（非实现者）；reviewer 核对命令真实存在、manifest 与 PR head 一致、截图与报告一致，不重写或伪造证据文件。
3. critical/high 缺陷已解决，或 architect 记录接受。
4. 全部 M0–M7 回归 + `npm run check` 通过；`smoke:browser`、`smoke:m5`、`smoke:m6`、`smoke:m7`、`smoke:m8` 在闸门时各运行一次并记录。
5. 存档恢复已验证（`M8-P-01`–`M8-P-16`；not applicable 项附原因并经审查确认）。
6. 文档更新：`STATUS.md`、`CHANGELOG.md`、`docs/M8_PLAYTEST.md`、`docs/M8_QA_REPORT.md`、`DATA_SCHEMA.md` 的 M8 段、`DECISIONS.md` D41–D45（C0）、`ROADMAP.md` M7/M8 行、`OPEN_QUESTIONS.md`（`:44`、`:46`、backlog 行）；契约先行 checklist：C1 契约已先合、`tests/unit/m8Contract.test.ts` 在每张 C 卡跑过、本里程碑 ESC/FIX 卡数量与原因分类。
7. **机械合并闸门（v3）**：PR CI 用 `npm run evidence:manifest -- m8 …` 生成并上传 `evidence-manifest-m8` artifact → `npm run gate:merge -- m8 <PR号>` 从 `main` 取整套 `tools/` 校验「PAUSE 不存在 / manifest head == PR head / manifest 必跑 12 项（`requiredCheckIds('m8')`）全过且 exitCode-status 一致 / PR CI 全绿 / 保护白名单未被无授权触及或已有双评论 / 测试完整性未降级 / nightly golden+mutation（含 `mutation:report:m8`）结果有效且新鲜」输出 `GATE GREEN` 且 exit 0；**architect 只读重跑一次并以重跑输出为准**。nightly 结果缺失自动 `workflow_dispatch` 并等待（带超时，超时 RED）；过期 RED 重跑；`main` CI 跑 `evidence:manifest -- <m>`（`<m>` 从 merge commit subject 解析，M8 的 merge subject 必须以 `M8:` 开头；解析不到 RED 并报 Manager）；`main` 红 → revert PR（PAT/App；无 secret 时 workflow 明确失败 + Manager 本地 revert 指引）+ `touch ~/.hermes/PAUSE` + 报 Manager。
8. **architect checkpoint 终审 PASS**（仅在 GATE GREEN 后进入，只看证据包：manifest.json/md、截图、报告、diff stat、是否触及决策记录/边界文件）。
9. **master-reviewer 二审**（Codex `openai-codex/gpt-6.1-sol`，只读、跨 vendor，在 architect PASS + GATE GREEN + PAUSE 不存在之后、合并之前）：`GO` 或 `CONCERNS (non-blocking)` 放行（CONCERNS 每条自动开跟进卡）；`NO-GO` 或**无 verdict（卡 blocked/超时/模型不可用）视为未过、不合并**；30 分钟无结论 → block ship 卡并报 Manager。
10. 三条件同时满足（architect PASS **且** `GATE GREEN` **且** master-reviewer GO/CONCERNS）且 `~/.hermes/PAUSE` 不存在 → orchestrator 用 `gh pr merge --merge --subject "M8: … (#N)"` 合并（不打 tag），通知 assistant，并立即开 M9 启动卡。
11. 跳过的测试与原因逐行披露；`passed` / `not applicable + 原因` / `unverified` 三态不留空。

## 提案假设：哪些数字已冻结

- **本轮 architect 冻结（2026-12-16 委托下记录即批准，不再待总监；v3 2026-12-18；并行 lane 2026-12-21）**：设计 §3 全部版本/规模/上限/预算常量与算式；`origin` 联合与 schema 10 无新状态切片；`select_start_character` 与 `historical_start_selected`；历史起点菜单与派生命令 id 公式；分支/快照上限 4/4/3 与 `worldKey` 键；v2 信封与 gzip 方案、16 MiB / 64 MiB 上限；Legends 6 类与 200/50/200；D41–D45 原文；拆卡与热点；性能门槛 1.5×/2.0×；场景协议种子名与月数；`OPEN_QUESTIONS.md:44/:46` 与 backlog 行文本；M7-MAINT F1/F2 随 M8 落地。
- **可调旋钮**：**无**（M8 不引入随机数值规则）。特性计时软目标（前史 240 月 ≤15 min、Legends 868 月查询 ≤5 s、868 导出编码 ≤60 s、导入 ≤120 s——均为**未验证**目标，超限回 architect 评估缩菜单/缓存/降级，不作自动失败判据，但必须如实记录）。
- **未验证（不得在 PR 里写成事实）**：浏览器 worker 内的前史每月耗时（240 月总耗时）；`CompressionStream` 在 Firefox/Safari 的支持（本机只在 Node v26.12.1 实测；CI Node 22 未在本机实测）；月 868 规模的 gzip 文件大小（按 `m7-portable-archive.json` 11.2×、月 1 导出 9.4× 估计 2–4 MB，需实测）；`m8Engine.ts` 克隆与 M7 的月事件等价（C2 第一步）；Legends 868 月延迟；分支/快照存储膨胀是否触及浏览器配额；导入 v2 在 `base64` worker 传输下的内存峰值；nightly/main CI 首次真实 run 的可用性。

## 规格边界检查

| 探针 | 状态 | 处理 |
|---|---|---|
| 边界值 | resolved | 历史起点 N = 0 / 60 / 120 / 180 / 240 / 非法（如 30、480、-1）；选择窗口：起始月内首/次/再选、推进 1 月后、迁移世界、分支世界、已故/未知角色；分支数 4/5；快照数 4/5；标签长度 0/1/40/41、重复标签；文件 16,777,216 / 16,777,217；文档 67,108,864 / 67,108,865；Legends 条目 200/201、页 3/4、时间线 200/201；`archiveFloorSequence` 1 / 2；`usedJSHeapSize` 不作为边界。由 M8-T-05/06/08/10/12/13/14/24 与 M8-P-04 覆盖。 |
| 相邻集合 | resolved | 起始月前/后一月（选择窗口开/关）；fork 点前/后一事件（共同前缀/分叉）；快照 revision 与 head revision 相邻；`compression: 'gzip' \| 'none'`；`encoding` 返回两种；排序键相邻（`(firstMonthIndex, entryId)`、`(monthIndex, sequence)`）。 |
| 空/退化输入 | resolved | 无在世角色（observer 模式）起始月选择 `previousCharacterId=null`；前史中受控者死亡无继承人；分支无子分支/有子分支；空快照列表；Legends 对无事件世界（月 0）；空/损坏 gzip；空文件；`truncated` 边界；迁移世界无复制 v8 标记之外事件。 |
| 编码 | resolved | 分支标签为任意 Unicode 文本（去空白 1..40，文件名替换非法字符）；gzip 二进制经 base64 过 worker；zh-CN 文案走本地化键；文档 UTF-8。 |
| 顺序/稳定性 | resolved | 前史月 m=1..N 递增；派生命令 id 单源；Legends 稳定排序与输入顺序无关；分支/快照列表排序（main 首、`branchId`/`createdAtEpochMs` 降序）；事件序列连续；`m8Branches` 排序。由 M8-T-06/12/13/14 覆盖。 |
| 精度/溢出 | resolved | 月数/事件数/字节数均为整数；`M8_MAX_HISTORICAL_START_MONTHS=240`；字节上限用整数比较；耗时用 `performance.now()` 仅限 tools/注入计时（`src/simulation` 内禁）。由 M8-T-06/23 覆盖。 |
| 幂等性 | resolved | 命令重试（`duplicate`）；重复 `createSnapshot` 同 label 同 revision；同源迁移幂等/变源冲突；同一 v2 文件再次导入 → `WORLD_ALREADY_EXISTS`；同参数 `createM8World` 同哈希；同源重放不重复发事件。由 M8-T-08/10/11/24 与 M8-P-06/12/14 覆盖。 |
| 并发/副作用顺序 | resolved | 每 `worldKey` 单写锁 + `expectedPreviousRevision` 乐观并发；中断写；`cancel` 前史零写入；删除分支单事务；保存与 checkpoint 同事务；导入失败零写入；Legends 只读零写入。由 M8-T-06/22、M8-P-01/02/10/13 覆盖。 |
| 仅有示例的性质 | resolved | 每规则块有属性测试与生成器到达失败类的证据（I-17..I-28）；场景用固定种子确定性构建；不用单例证明普适性。 |
| 变体覆盖 | resolved | `new` vs `historical:<N>` vs `migrated:*`；main vs 派生分支；head 分叉 vs 快照分叉；gzip vs 明文；M7 portable vs stored 迁移；桌面 vs 390×844；Chromium vs 非 Chromium（披露）；有/无 `CompressionStream`（单测注入缺失路径）；有/无历史缺口；N=60/120/180/240。 |
| 相似术语 | resolved | 「branch（时间线）vs world（世界身份）vs snapshot（显式命名快照）vs checkpoint（自动 3 份恢复副本）」「historical start（前史世界）vs historical selection（起始月选受控角色）vs succession（死亡继任）」「Legends（只读呈现）vs objective archive（权威事件）vs belief（未模拟）」「sharing（本地文件）vs cloud（不做）vs export（含快照/分支无关的单分支打包）」在 AC-01/02/03/04/05/06/07 中区分，验收记录不得混用。 |

## 遗留缺口重列（M6/M7 带入，M8 不得声称关闭）

| # | 缺口 | 状态 | 依据 |
|---|---|---|---|
| 1 | M6 GUI 桌面窗口 `computer_use` 子项 | **NOT MET**（本机 GUI 锁定，Q0 未开）；解锁后按届时 head 走单项补测卡 | `t_68e199e5` 裁定；M6/M7 报告 |
| 2 | M7 步骤 8 受控角色突破 / wear 60 / wear 120 | **UNVERIFIED-BLOCKED**（`t_26e26675` Q1=A：自然可达性缺口，非缺陷）；M8 不做规则改动，`OPEN_QUESTIONS.md` 立 backlog 行 | `docs/M7_QA_REPORT.md` §8.5；设计 §11.3 |
| 3 | M7 R3 8 MiB 全历史导出 | **对 M8 世界关闭**（M8-AC-07/M8-P-11/M8-T-32 证据）；冻结 M7 写器/读取器 8 MiB 行为不变；M7 历史报告保留其缺口原文 | 设计 §8、决议 11 |
| 4 | M7 PR #8 master-reviewer 两条 LOW CONCERNS | docs-only 修正随 M8 分支落地（F1/F2），保留历史与原始 logs | `t_70731a40` #453、`t_e1c30b11` #452 |
| 5 | 人工/总监试玩 | unverified（未发生） | 各里程碑报告 |
| 6 | 非 Chromium（Firefox/Safari）、物理触屏、屏幕阅读器、离线 | 未覆盖 | M1–M7 报告 |
| 7 | worker `now=0` | 未覆盖 | M7 报告 |
| 8 | M4 自然 fresh-world 3v3 与 1,169/1,200 包络可达性 | 未证明，不重新声明 | M4/M7 报告 |
| 9 | M1 移动/离线/屏幕阅读器缺口 | 未关闭 | M1 报告 |
| 10 | `M7_ARTIFACT_CAPABILITIES` 仅 `insight` 被机制消费 | 披露简化，M8 不变 | M7 设计 R6 |
| 11 | `usedJSHeapSize` 仅 18 个离散样本（17,056,953–25,696,888 B） | 不代表永久有界；M7-MAINT-F2 更正口径已采用 | `t_e1c30b11` #452 |
| 12 | R12 运维项：main 首次真实 nightly / `push: main` CI、`main-red-watch.ts` cron、`REVERT_PAT` | C9a 核对并记录实际观察；`nightly.yml` 首个真实 run 在 M8 期间核对（若未跑则 dispatch 一次） | `TESTING.md`、设计 §13 R12 |
