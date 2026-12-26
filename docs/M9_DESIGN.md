# M9 设计决议（M9-A）

状态：架构决议（architect，2026-12-24，基线 main `f254e5bb95bec4b6d2143f928528d2770925728e`，M8 已合并 PR #9）。范围：ROADMAP M9 行「Declarative rules, mod manager, visual editors, total conversions」，验收门「Validated package loading; compatibility and security tests; custom scenario playable」。本文件是 M9-B（orchestrator 拆卡）与全部 M9 coder/reviewer 卡的唯一设计依据；验收计划见 [M9_TEST_PLAN.md](M9_TEST_PLAN.md)。依据 2026-12-16 总监委托（游戏设计决议归 architect，记录即批准，不等总监）、2026-12-18 v3 定稿与 2026-12-21 并行 lane 批准，本记录即批准；仍属总监的只有 §14 所列事项。M9 是 ROADMAP 末尾（无 M10），最终交付签收归 Director/assistant，本文件不宣称最终验收通过。

本卡（`t_5a67bff7`）只读设计：不改任何已跟踪文件、不改 `DECISIONS.md`、不提交、不安装依赖；D46–D50 原文在 §10，由 C0 docs-sync 卡落地。两份文档在本 worktree 为 untracked 新文件。

**命名决议（立即生效）**：
- **mod**：一个可安装的声明式内容包（单个 UTF-8 JSON 文档，`.shinobi-mod.json`，格式 `shinobi-mod` v1）。**package** 与 mod 同义，指同一文件。
- **scenario**：内容定义种类 `m9_scenario`；标准场景 `shinobi-m9:scenario-standard`（无 mod、基础规则面），**custom scenario** = 由 mod 包提供、pin 了 mod 闭包的 `m9_scenario` 世界。
- **total conversion**：`mode: 'total-conversion'` 的 mod 包——用自己的场景、规则、trait、meter、文本与命名空间内容替换 **M9 受支持内容与规则面**，**不**替换冻结 M0–M8 内容包或引擎机制。
- **rule**：`m9_rule` 定义（封闭谓词/效果/能力集的声明式规则）；**DSL** 指该封闭词汇与求值语义。
- **扩展内容面（supported content）**：M9 新增的 4 类内容定义 `m9_rule` / `m9_trait` / `m9_meter` / `m9_scenario`。「替换受支持内容与规则」指替换这一面及其规则集，不是改写冻结 M0–M8 定义。
- 「visual editors」= 复用既有开发检查器（character/bloodline/technique/event/institution/world）作为只读内容浏览，加上面向扩展内容面的结构化编辑表单；**不是**改写冻结内容的 CRUD 编辑器。

## 已核实事实（本 worktree 实读 `f254e5b`，file:line）

版本与持久化：`src/simulation/core/m8Types.ts:56-66`（engine `0.10.0`、schema `10`、format `8`、content pack `shinobi-m8@1.0.0`、durable/portable history `7`、outer `2`、便携上限 16 MiB / 64 MiB）、`:68-82`（IndexedDB `shinobi-chronicles-m8` v1 五 store：`m8Worlds`/`m8Checkpoints`/`m8Quarantine`/`m8Snapshots`/`m8Branches`、`worldKey`）、`:85-90`（`m8OriginSchema` = `new` \| `historical:(60\|120\|180\|240)` \| `migrated:<64 hex>`）、`:96-108`（D32 容量与分支/快照/checkpoint/标签上限 4/4/3/40）、`:114-132`（M8 预算：`M8_MAX_INITIALIZATION_EVENTS = M7+1`、`M8_MONTH_ZERO_ENVELOPE`、`M8_INDEPENDENT_CLASS_CAP_SUM = 2,087`、`M8_ENCOUNTER_MONTH_ENVELOPE = 2,082`、`M8_NO_ENCOUNTER_MONTH_ENVELOPE = 2,065`、`M8_MAX_EVENTS = +32`、`M8_MAX_MIGRATION_EVENTS = M7+1`、`M8_MAX_MIGRATION_SOURCE_MONTH_EVENTS = M7_MAX_EVENTS`）、`:138-147`（`M8_EVENT_BUDGET_CLASSES = M7 的 24 类`、`M8_EVENT_TYPES = [...M7, 'historical_start_selected']`、`M8_EVENT_BUDGET_CLASSES_BY_TYPE`）、`:513-523`（`m8WorldStateObjectSchema = m5WorldStateObjectSchema.extend({origin, schemaVersion, engineVersion, events, politics, economy, currentMonthEventCount, civics, supernatural}).strict()`）、`:96-127`（`M7_MAX_EVENT_TYPES` 之类见 m7Types）。

引擎与命令：`src/simulation/core/m8Engine.ts:1552-1594` `finalizeM8Month`、`:1604-1635` `advanceM8MonthInternal`（`extraStages`/`finalize`/`isRealmBound` 注入）、`:1646+` `advanceM8Month`；`src/simulation/core/monthCore.ts:1260-1299`（`extraStages` 在冻结 M5/M6 阶段之后、`finalize` 之前被调用）；`src/simulation/core/m8Commands.ts:14-23`（`M8_ONLY_REJECTION_CODES`、`M8_REJECTION_CODES`）、`:30-53`（`m8CommandSchema`、`M8_COMMAND_KINDS` 10 条、`M8_COMMAND_EVENT_CAPS`）；`src/simulation/core/m8State.ts:47-55`（`deriveM8WorldId`/`deriveM8ControllerId`）、`:76`（`M8_STATE_KEYS`）；`src/simulation/core/m8WorldCreation.ts:51-53`（`m8PrehistoryAdvanceCommandId`）、`:99-187`（`upgradeM7StateToM8`：只改版本/身份/origin/content/标记/序列、追加 v8 `world_upgraded` 标记、保留全部 M7 切片）；`src/simulation/characters/monthly.ts:62-63`（`GOAL_WEIGHTS = [4500,1500,2500,1500]`、`ACTION_WEIGHTS = [5000,2500,1000,1500]`）、`:705-779`（`chooseAndStart`：整数因子 0..10000 × 权重、`compareStableIds` tie-break、同分用 `streams.nextInt('character.ai', n)`）。

内容注册与校验：`src/simulation/core/registry.ts:26-28`（`DEFINITION_ID = /^[a-z][a-z0-9-]*:[a-z][a-z0-9._-]*$/`、`PACK_ID = /^[a-z][a-z0-9-]*$/`、`HASH = /^sha256:[0-9a-f]{64}$/`）、`:30-45`（`contentDefinitionSchema`/`contentPackSchema` strict）、`:354-408`（`ContentRegistry`：pack/definition 去重、按 id 排序、pack hash = `hashCanonical({id, version, definitions})`、manifest hash = `hashCanonical({definitionFormat:1, packs})` 并在 `:407` 登记 `registriesByManifestHash`）；`src/simulation/core/m8Content.ts:12-18`（`M8_CONTENT_DEFINITION_KINDS = ['m8_historical_start']`）、`:82-91`（`createM8ContentRegistry(baseRegistry, m8Pack)` 加法式 `withPacks`、`M8_CONTENT_MANIFEST`/`M8_CONTENT_HASH`）、`:112-163`（`m8Content(registry)`：要求 base packs 存在、按前缀过滤本 pack 定义、严格计数）；`src/simulation/core/m5Content.ts:394-566`（冻结基准 pack 定义计数校验：66 模板 / 2 新阵营 / 2 扩展 / 4 血统 / 15 技法 / 4 职业 / 6 定居点等）；`src/simulation/core/m8State.ts:34-36`（复用 `m5WorldStateObjectSchema`）、`src/simulation/core/m8Types.ts:513-523`。

预算与类型：`src/simulation/core/m7Types.ts:250-258`（`M7_EVENT_BUDGET_CLASSES` = 24 类：M6 的 18 类 + `ruin_monthly`/`artifact_monthly`/`creature_monthly`/`pact_monthly`/`realm_monthly`/`breakthrough_monthly`）、`:261-286`（`M7_EVENT_TYPES` = 23 个）、`:288-320+`（类型→类映射）、`:188-243`（`M7_MAX_PUBLIC_COMMAND_EXECUTIONS`/`M7_MAX_MIGRATION_EVENTS`/`M7_MAX_INITIALIZATION_EVENTS = 512+6+12`/`M7_MAX_EVENTS = caps+32`、`M7_LEDGER_* = 548/256/1,096`）；`src/simulation/core/m6Types.ts:122-169`（`M6_MAX_PUBLIC_COMMAND_EXECUTIONS = 64`、`M6_MAX_PUBLIC_COMMAND_EVENTS = 5`、`M6_MAX_PUBLIC_COMMAND_CAP` 系列、`M6_WAR_SCORE_LIMIT`、`M6_INITIAL_TOTAL_POPULATION = 6,000`、`M6_TOTAL_CURRENCY = 144`、`M6_LEDGER_MONTHLY_CAP`、`M6_MAX_EVENTS = 2,050`）；`src/simulation/core/m8Budget.ts:54-62`（`M8_MONTHLY_CLASS_CAPS`、`M8_BUDGET_SOURCE_CLASSES`）、`:88-100`（`currentMonthBudgetCounts` 拒绝未知类）；`src/simulation/core/m8Types.ts:141`（`M8_EVENT_TYPES` 24 个）。

状态投影（DSL 谓词消费的既有字段，只读）：`src/simulation/core/m5Types.ts:600,716,826`（`bloodlineId`、`ageMonths === clock.monthIndex − birthMonthIndex`）、`src/simulation/civics/types.ts:129-133`（`knowledgeId`/`status`/`carrierIds`）、`src/simulation/supernatural/types.ts:121-127`（`M7SupernaturalArtifactView { artifactId, status, holder: {kind,id} }`）、`:191-201`（`M7SupernaturalAwakenedView { characterId, status, ... }`）；`src/simulation/core/m8Engine.ts:1472-1474`（`authorityPermissions` 投影先例）。

持久层与 worker：`src/persistence/m8Store.ts:51-58`（store 名常量）、`:124-138`（`M8StoreErrorCode` 表）、`:777-809`（`M8SaveStore` 打开 `shinobi-chronicles-m8` v1、`onupgradeneeded` 建五 store）、`:1880`（`openM8SaveStore`）；`src/persistence/m8Archive.ts:60-81`（`M8ArchiveErrorCode` 八码、`M8ArchiveError`）、`:85-110`（`M8DurableHeaderV7`）；`src/workers/m8Protocol.ts:96-116`（`M8_WORKER_OPERATION_TYPES` 19 条）、`:141-163`（`m8EngineQuerySchema` 9 种查询：6 个 `list_*` + `legends_overview`/`legends_list`/`legends_entry`）、`:189+`（`m8WorkerOperationSchema` strict 联合）；`src/app/m6App.ts:625-654`（`m6CharacterInspector` 先例：从视图/查询投影拼装检查器文本）；`src/workers/m5Protocol.ts:170,322`（`M5CharacterInspector`、`character_inspector` 查询）。

测试、文档与闸门：`package.json:11-46`（scripts；`check` 在 `:46` = `docs:check && typecheck && lint && test && build && smoke:headless && smoke:m4`；现有 `smoke:m8`、`mutation:report:m8`、`report:m8:scenarios`、`baseline:m8`、`m8:export-scale`）；`git ls-files 'tests/**/*.test.ts' | wc -l` = **250**；`git ls-files 'tests/fixtures/golden-run-*.json'` = **10** 份（M5 3 / M6 3 / M7 2 / M8 2）；`DECISIONS.md:45-49`（D41–D45）、`:51`（「validates exactly 45 table rows」）；`tools/check-docs.ts:26`（`validationInventory` 排除 `artifacts/`）、`:52-56`（硬编码 45 个唯一 D-row）、`:70`（输出 `docs:check passed (N Markdown files, 45 decisions, local links, README scripts)`）；`tests/tools/docsInventory.test.ts:20`（45 行合成 fixture）、`:57`（`3 Markdown files, 45 decisions`）；本 worktree 实跑 `npm run docs:check` → `docs:check passed (50 Markdown files, 45 decisions, local links, README scripts)`，exit 0；`tools/v2-gate.ts:76-89`（`CHECK_LABELS` 含 `smoke:m8`）、`:91-106`（`BASE_CHECK_IDS` 7 项；`MILESTONE_EXTRA_CHECK_IDS`：`m5.5` 0、`m6` 3、`m7` 4、`m8` 5）、`:115-119`（未知里程碑抛错）、`:398-443`（受保护白名单 `isProtectedPath`：`package.json`/`tsconfig.json`/`eslint.rules.js`/`.gitignore`/`tools/**`/`tests/**`/`.github/workflows/**`/`vitest.config.*`；两条独立 PR 评论 `architect: change-approved`、`manager: gate-change-approved`）；`tools/nightly-gate.ts:13-18`（`NIGHTLY_REQUIRED_TASKS` = `golden:run`、`mutation:report`、`mutation:report:m7`、`mutation:report:m8` 4 项）；`.github/workflows/nightly.yml:20`（`timeout-minutes: 90`）、`:33-76`（四个 nightly 任务步骤）；`.github/workflows/ci.yml:15`（`timeout-minutes: 360`）、`:19`（checkout `head.sha`）、`:37`（`evidence:manifest -- <milestone> --include smoke:m5 --include smoke:browser`）；`eslint.rules.js:31-33`（SEED 文案/豁免）、`:49-69`（`NOT_CIVICS_CORE`/`NOT_SUPERNATURAL_CORE`/`NOT_HISTORY_CORE` 导入块）、`:70-107`（`ARCHIVE_MODULES`/`ARCHIVE_PUBLIC_NAMES`/`ARCHIVE_INTERNALS` 含 m8）、`:112-115`（`CLOCK_OWNER_FILES`）、`:119-156`（`v2Rules` 块）；`tests/tools/docsInventory.test.ts`、`tools/mutation-catalog.ts:8+`（`MUTANTS` 目录 + `M6_MUTANTS`/`M7_MUTANTS`/`M8_MUTANTS` 文件内分目录）；`MODDING.md:2,5,8,11`；`ROADMAP.md:15`（M9 行）、`:24`（Deferred scope 含「visual mod editors」）；`OPEN_QUESTIONS.md:48`（`| Mods | DSL operations, schema and total-conversion boundaries open | M0–M9 |`）、`:49`（Cloud 行）；`TESTING.md:27-49`（v2 闸门、预登记规则、受保护白名单、M8 机械层说明）、`:51-66`（nightly 全门与新鲜度）、`:87-95`（post-merge main CI/revert/watchdog）。

**本轮未在真实浏览器/Node 重跑的性能与时间数字**：M8 CI ubuntu `test` ≈ 3h（manifest 12 项）；M9 新增测试的耗时、规则阶段耗时、包校验耗时均**未实测**，在 §13 逐条列为 R/未验证；本卡不写任何实测通过行。

## 0. 决议一览

| # | 决议 |
|---|---|
| 1 | M9 = 四项：声明式规则 DSL（封闭谓词/效果/能力、有界确定性求值、NPC 同 AI 选择）；mod 包（单 JSON 文档、严格 manifest、确定性依赖拓扑、显式 override、pin 与拒绝移除、清洗、上限）与 mod 管理器（7 个新 worker op + `m9Mods` store + UI 管理面）；可视化编辑器（复用开发检查器 + 结构化场景/规则编辑 + 预览/校验/隔离沙盒测试/导出包）；总转换与自定义场景（`mode: 'total-conversion'` 包提供自己的场景/规则/扩展内容，**不**替换冻结 M0–M8 内容与引擎机制）。不做云端/社区分享、包签名、任意 JS、网络、文件系统、冻结内容改写、M10。 |
| 2 | 版本：engine `0.11.0`、schema `11`、event format `9`、content pack `shinobi-m9@1.0.0`、durable header `8`、portable history `8`、outer envelope `2`（沿用 gzip/plain v2 编解码）、IndexedDB `shinobi-chronicles-m9` v1 六 store（`m9Worlds`/`m9Checkpoints`/`m9Quarantine`/`m9Snapshots`/`m9Branches`/`m9Mods`）。D32 容量 512/128、currency 144、`Σ population + casualtiesTotal = 6,000` 不变。旧读取器（M0–M8）拒绝 M9；M8→M9 与 M0…M8→M9 为常规迁移。 |
| 3 | **schema 11 = schema 10 键集合 + 1 个新切片 `rules`**（`traitIdsByCharacterId`/`metersByCharacterId`/`ruleFireCounts`）。其余冻结 M0–M8 切片逐键不变、字段不变（I-31）；迁移世界 `rules` 初始为空映射。`origin` 联合加 `scenario:<packId>/<defName>`。 |
| 4 | **规则 DSL 封闭词汇**：15 个白名单谓词、3 个白名单效果（`trait.add`/`trait.remove`/`meter.add`）、4 个显式能力（`read:frozen`/`write:traits`/`write:meters`/`emit:events`）；触发器 = `monthly` 或封闭事件类型表（5 个）；每规则 ≤8 条件、≤4 选择（整数权重和 = 10,000）、≤2 费用项、≤4 效果、`maxFiresPerWorld` 1..1000；**无任意 JS、无 `eval`/`new Function`、无网络/文件系统/时钟、无新 RNG 流**。 |
| 5 | **有界确定性求值**：规则按稳定 id 升序、在世角色按稳定 id 升序；整数算术 + 安全整数检查；`M9_MAX_RULES_ACTIVE = 64`、每角色 ≤8 trait / ≤8 meter（meter 界 0..1,000）、每世界月 ≤32 次触发（`M9_RULE_MONTHLY_CAP = 32`）、每世界月 ≤65,664 规则步（算式见 §5）；超限整月原子拒绝（`RULE_FIRE_LIMIT`/`RULE_EVALUATION_LIMIT`/`RULE_STATE_LIMIT`）。规则阶段在冻结 M7 阶段之后、M9 finalize 之前运行，只写 `rules` 切片与追加 `rule_fired` 事件。 |
| 6 | **NPC 同 AI 选择契约**：选择评分沿用 M1 选择器的封闭整数效用契约（因子 0..10000 × 权重、`Σ floor(factor × weight / 10000)`、最高分胜、同分按 `choiceId` 升序、**不**消耗 RNG）；因子 = `needBP`（meter 余量）与 `costBP`（费用负担）；得分 `scoreBP` 写入 `rule_fired` 事件。受控角色与 NPC 走同一路径（本引擎受控者本就由同一 AI 驱动），不新增玩家选择命令。 |
| 7 | **事件与预算**：新增 1 事件类型 `rule_fired`（仅 `rule_monthly` 类）、1 预算类 `rule_monthly`（月上限 32）⇒ 25 类 / 25 事件类型；独立类上界和 2,119、遭遇月包络 2,114、无遭遇 2,097、月硬上限 2,151、月 0 初始化 532 / 包络 852、迁移 57、迁移源月 2,119、账本 548/256/1,096、公共命令 64 执行与 315/315/310、`advance` 结果 1,290,600。**公共命令与拒绝码 10 条全部不变**。 |
| 8 | **mod 包格式**：单 UTF-8 JSON 文档 `shinobi-mod` v1（≤ 1,048,576 B），严格 manifest（id/version/mode/compatibleEngineRange/dependencies/conflicts/contentPackIds/capabilities/files+sha256/文本/PNG 资源）；≤4 packs、≤128 定义、≤64 files、≤16 依赖、≤16 冲突、≤8 override、≤16 资源（PNG ≤64 KiB，总 ≤512 KiB）、≤128 文本（值 ≤512 字符）；定义 id 沿用命名空间语法；重复 id/未知 kind/未知谓词/能力越权/哈希不符/超限/非 PNG/控制字符或 bidi 字符 → 明确 `MOD_*` 拒绝码且零写入。 |
| 9 | **依赖解析**：确定性 Kahn 拓扑排序 + min-id tie-break；环（`MOD_DEPENDENCY_CYCLE`）、缺失（`MOD_DEPENDENCY_MISSING`）、版本不符（`MOD_DEPENDENCY_VERSION`）、冲突（`MOD_CONFLICT`）、深度 >6（`MOD_DEPENDENCY_DEPTH`）、闭包 >8（`MOD_DEPENDENCY_CLOSURE`）、全库已装 >16（`MOD_LIMIT`）均拒绝。**显式 override** 仅能覆盖其它 mod 拥有的 M9 扩展定义（`m9_rule`/`m9_trait`/`m9_meter`/`m9_scenario`），冻结命名空间 `core` 与 `shinobi-m1`..`shinobi-m9` 永不可覆盖（`MOD_OVERRIDE_FORBIDDEN`）；同一目标被两处 override → `MOD_OVERRIDE_CONFLICT`。 |
| 10 | **campaign pin 与移除政策**：世界 `state.content.hash` 即 pin；加载/导入只在 pinned manifest 的每个 pack id/version/hash 能由基础包 + 已装 mod 重建时成功，否则 `MOD_MISSING`/`MOD_MANIFEST_PIN_MISMATCH`（绝不静默回退）；`removeMod`/`setModEnabled(false)` 在任何已存世界（任一分支）pin 了该 mod 时以 `MOD_IN_USE` 拒绝；删除世界记录不动 `m9Mods`。`exportMod` 重发原始包字节（往返逐字节相同）。 |
| 11 | **可视化编辑器**：复用既有开发检查器（character/bloodline/technique/event/institution/world）作只读内容浏览（`character_inspector` 与 M7/M8 列表查询）；结构化表单只编辑 M9 扩展面（scenario/rule/trait/meter/文本）；预览（zh-CN 解析后的规则/场景）、校验（与 `installMod` 同一校验器）、隔离沙盒测试（内存世界、固定种子 `m9-editor-sandbox-1`、12 月、零存储写入）、导出包（清单/哈希由 packager 计算）。不编辑冻结 M0–M8 内容定义。 |
| 12 | **总转换与自定义场景**：`mode: 'total-conversion'` 包必须含 `m9_scenario`（`baseRules: 'exclude'`）并以自己的场景、规则、扩展内容替换 M9 受支持面；标准场景 `shinobi-m9:scenario-standard`（`baseRules: 'include'`、无 mod）保持 M8 行为。自定义场景世界 `origin = scenario:<packId>/<defName>`，pin mod 闭包，历史起点菜单不支持（`SCENARIO_HISTORICAL_UNSUPPORTED`）。 |
| 13 | **兼容与迁移**：已有 10 份 golden 与 M0–M8 兼容 fixture 字节不变；新增 `golden-run-m9-standard-24m.json`、`golden-run-m9-custom-scenario-24m.json`、`m9-portable-archive.json`、`tests/fixtures/m9-custom-scenario.package.json` 与非法包 fixture；`compat-expected.json` 增 `hashM9WorldState`（旧键不动）；M8→M9 stored/portable + M0…M7 冻结链包装，迁移事件恰 1 条 v9 标记（≤57），迁移世界无 mod。 |
| 14 | **公开面**：公共命令 10 条不变；查询 11 种（M8 的 9 种 + `rules_overview`、`character_rules`）；worker op 26 条（M8 的 19 条 + `installMod`/`listMods`/`removeMod`/`setModEnabled`/`validateMod`/`exportMod`/`listScenarios`）；拒绝码表见 §8.4。 |
| 15 | **机械层与 v3 流程**：`requiredCheckIds('m9')` = 13（基七 + `smoke:m5`..`smoke:m9` + `smoke:browser`）；`m7`=11、`m8`=12、未知里程碑仍抛错；新脚本键 `smoke:m9`、`mutation:report:m9`、`baseline:m9`、`report:m9:scenarios`、`m9:package-check`；`M9_MUTANTS` = MUT-46..MUT-57（12 条，杀率 ≥0.8）；nightly 加 `mutation:report:m9`（5 个必需任务）；`m9` 登记必须先经独立 `M8:` 维护 PR 合入 `origin/main`（预登记规则）；`.github/workflows/**`、`tools/**`、`tests/**`、`package.json`、`eslint.rules.js` 属受保护白名单 → 相关 PR 需 `architect: change-approved` + `manager: gate-change-approved`。 |
| 16 | 文档同步：新增 D46–D50（§10 原文）；D 表 45→50 七处同卡修改；`OPEN_QUESTIONS.md:48` Mods 行关闭 + 新增 backlog 行；`DATA_SCHEMA.md` 加「M9 schema 11」段；`ROADMAP.md` M8 行 → 已合并 PR #9、M9 行 → 进行中并链本文件；`STATUS.md`/`CHANGELOG.md` 条目。 |
| 17 | M8 遗留：M8-MAINT F1（`t_f65bf5e0` 评论 #605，C10 原件归档）、F2（`t_735c9663` 评论 #606，`docs/M8_TEST_PLAN.md` 三态回填）、F3（`t_9f38fc8d` 评论 #607，`docs/M8_QA_REPORT.md`/`docs/M8_PLAYTEST.md` 勘误）按裁定在 M9 分支由 coder+独立 reviewer 落地，与 M9 文件不相交；M6 GUI `computer_use` 仍 NOT MET；M7 步骤 8 UNVERIFIED-BLOCKED；M8 R12 运维项（`main-red-watch.ts` cron、`REVERT_PAT`）原样重列。 |
| 18 | 性能 D33 沿用：同机同日 `baseline:m9` vs `baseline:m8` 月 tick p50 ≤ 1.5× 通过、> 2.0× 失败、其间为已披露偏差；M9 特性计时（规则阶段、包校验、依赖解析、场景世界创建、`rule_fired` 计数）与存储字节为**实测记录项**，超软目标回 architect，不作自动失败判据。 |
| 19 | 拆卡与 lane：C0 docs-sync → C1 契约 → 并行 lane（`rules` C2→C3→C4、`modding` C5a→C5b→C5c、`worker-ui` C6→C7→C8、`mech` C9b→C9c、`flow` C9a、`scenarios` C10、`m8-maint` F1→F2→F3）→ C11 验收 → C12 集成；先跑 4–6 张 lane 卡度量；上限 coder ≤2 / reviewer ≤2 / 全局 ≤3；同文件只允许一张在途卡（§11）。 |

## 1. 范围与非目标（决议 1）

### 1.1 ROADMAP 四项逐项边界

| ROADMAP 项 | M9 内做到什么 | 边界 / 不做 |
|---|---|---|
| Declarative rules | `m9_rule` 声明式规则：15 谓词 / 3 效果 / 4 能力封闭枚举；触发器 `monthly` 或 5 个封闭事件类型；条件→选择（整数效用、NPC/受控同 AI）→效果（费用先校验）；有界确定性求值（§7.1）；新增 1 事件类型 `rule_fired` 与 1 预算类 `rule_monthly`；规则阶段只写新 `rules` 切片 | 不做任意 JS、`eval`/`new Function`、网络、文件系统、时钟、新 RNG 流；不做递归/嵌套规则、跨世界规则、定时（月内顺序）规则、玩家手动选择命令；不做改写冻结 M0–M8 切片的效果；规则不能读归档事件正文（只读当前月保留事件类型存在性与状态投影） |
| Mod manager | 单文件包格式 `shinobi-mod` v1；严格 manifest 校验；哈希/大小/清洗；确定性依赖拓扑与冲突/环拒绝；显式 override（仅扩展面）；`m9Mods` store；7 个新 worker op；pin/移除拒绝；UI 管理面（导入/校验/导出/启停/删除/场景列表） | 不做 zip/tar 归档、远端下载、签名/信任链、自动更新、依赖自动安装（缺失即拒）、社区分享（ROADMAP Deferred 的「cloud」、`MODDING.md:11` 的「Community sharing optional later」）、包内任意脚本 |
| Visual editors | 复用开发检查器（character/bloodline/technique/event/institution/world）作只读浏览；结构化编辑 scenario/rule/trait/meter/文本；预览（zh-CN）；与安装同一校验器；隔离沙盒测试（内存、固定种子、12 月、零存储写入）；导出包 | 不做冻结 M0–M8 内容定义的编辑/覆盖；不做通用节点图/脚本编辑器；不做撤销栈/协作/版本历史；不做云保存 |
| Total conversions | `mode: 'total-conversion'` 包：自有场景 + 规则 + 扩展内容（trait/meter/rule/scenario）+ 文本 + PNG 资源；`baseRules: 'exclude'`；作为自定义场景世界可创建/可推进/可存读/可导出导入 | **不**替换冻结 M0–M8 内容包/定义与引擎机制（那需要改冻结验证器与引擎，会破坏 M0–M8 存档兼容）；不做多总转换并行叠加；不做剧本/任务脚本系统（规则即全部） |

### 1.2 三条验收门的可机检判据

| 门 | 判据（全部可由状态/事件/存档哈希与测试输出机检） |
|---|---|
| Validated package loading | (a) `validateMod`/`installMod` 对合法 fixture 包返回规范化 manifest 与 `packageHash`；落 `m9Mods`，`listMods` 可见；`exportMod` 返回的字节与导入字节逐字节相同（I-36）。(b) 非法包矩阵每条给出唯一 `MOD_*` 码且 `m9Mods`/`m9Worlds` 零变化：超 1,048,576 B、JSON 非法、manifest 缺字段/多字段、id/版本/range 语法错、engine range 不符、files 哈希不符、重复 pack/定义 id、未知 kind、未知谓词/效果、能力越权、成本/边界越界、依赖缺失/环/版本/冲突/深度/闭包、override 冻结命名空间/冲突、非 PNG 资源/尺寸超限/魔数错、文本控制字符/bidi/超长/缺键、`m9_scenario.modIds` 与闭包不符（I-39/I-40；M9-T-13..M9-T-18）。(c) 确定性：同包字节两次 `validateMod` 得同 `packageHash`/同 pack hash/同闭包顺序；依赖集合的拓扑顺序是 mod 集合的纯函数（I-37）。 |
| Compatibility and security tests | (a) 现有 10 份 golden、M0–M8 兼容 fixture 字节不变；`compat-expected.json` 旧键不变、新键 `hashM9WorldState` 吻合；`m8-portable-archive.json` 迁到 M9 后 `hashM9WorldState` 吻合（M9-AC-11）。(b) 冻结 M0–M8 读取器拒绝 M9（schema 11 / format 9 / history 8）；M9 读取器拒绝 schema ≤10（除迁移包装）与更高格式（M9-P-07）。(c) 安全矩阵：恶意包、依赖冲突、能力越权、超限输入、清洗、缺失 mod 加载/导入、篡改哈希、pin 不符、无网络/无文件系统/无 `eval`（lint + 包检查 + reviewer Network 面板记录）；规则越界整月拒绝且状态不变（M9-AC-06..M9-AC-09、M9-P-07..P-12）。(d) 无规则标准世界与 M8 引擎逐月规范化事件流一致（I-34）。 |
| Custom scenario playable | (a) 固定包 `tests/fixtures/m9-custom-scenario.package.json` 经 `installMod` 安装、`listScenarios` 列出 `m9-fixture-cultivation:scenario-jade-cultivation`；`create { seed, scenarioId }` 得到 `schemaVersion === 11`、`origin === 'scenario:m9-fixture-cultivation/scenario-jade-cultivation'`、`content.packs` 含该包 pack 且 `content.hash` 与重建 registry 相同。(b) 固定种子 `m9-custom-scenario-1` 24 月：至少 1 条 `rule_fired`（规则 `...:rule-spiritual-breakthrough`）、trait/meter 按效果更新、`hashM9WorldState` 与 `golden-run-m9-custom-scenario-24m.json` 相等；重复运行/存读/导出导入/分支快照哈希一致（I-29/I-30/I-32/I-34/I-35）。(c) 浏览器：UI 「扩展」页签可见已装 mod 与自定义场景 → 「以此场景新建世界」→ 推进月份 → 历史出现 zh-CN 规则条目、角色检查器显示 trait/meter → 保存刷新重开 → 导出 gzip → 新分区导入重开；`smoke:m9` 与 reviewer 真实浏览器 QA 各一次并留截图（M9-AC-15、M9-AC-16、M9-AC-19）。(d) pin 与缺失：停用/删除被 pin 的 mod 被拒（`MOD_IN_USE`）；删除 `m9Mods` 记录后加载该世界 → `MOD_MISSING` 且不静默回退。（e）规则有界：注入越界规则集 → 整月拒绝 `RULE_FIRE_LIMIT`/`RULE_EVALUATION_LIMIT`/`RULE_STATE_LIMIT`，状态与哈希不变。 |

### 1.3 与既有决策、未决问题、延期边界的关系

- **D14（Creation starts）**：M9 追加「custom scenario start」入口（`create` op 的 `scenarioId`，`origin = scenario:<packId>/<defName>`）；既有 `new`/`historical:<N>`/`migrated:<hex>` 不变。
- **D22/D24/D26/D27**：objective archive 仍是权威（`rule_fired` 是 objective 事件）；local-first 不变（无网络）；每世界多分支/快照/导出导入契约沿用 M8。
- **D32**：512 记录 / 128 在世不变；`rules` 切片的 trait/meter 只附着于既有角色记录，不新增角色。
- **D41–D45**：M8 版本/分支/快照/历史起点/Legends/分享契约全部冻结沿用（同一 `worldKey`、4 分支、4 快照、3 checkpoint、16 MiB/64 MiB、outer v2、`CompressionStream`）。
- **`OPEN_QUESTIONS.md:48`（Mods 行）在 M9 关闭**，配套 backlog 行（社区分享/签名/冻结内容总转换/包内脚本）在 §10.3 给出替换文本。
- **`MODDING.md`** 各句的落点：manifest 字段（§7.3）、命名空间 ID（沿用 `registry.ts:26-28`）、确定性依赖顺序（§7.4）、显式 override（§7.4）、环/未解析引用拒绝（§7.4）、campaign pin（§7.4）、移除需迁移或拒绝（§7.4 拒绝路径；迁移路径不在 M9）、资源/文本清洗与有界归档/规则执行（§5/§7.3/§7.1）、验证 schema（M1–M8 冻结 schema + M9 扩展 schema）、白名单谓词/效果/有界求值/确定性算术/显式权限（§7.1）、事件触发→条件→选择→效果 + NPC 同 AI（§7.1）、无网络/文件系统/不受限 eval（§2.4 lint + §7.1）、复用检查器/预览/校验/沙盒/导出（§7.6）、总转换（§7.6）、社区分享后置（§1.1/§13）。
- **ROADMAP Deferred scope（`ROADMAP.md:24`）**：cloud、AI prose、advanced branching、multiplayer、large wars、detailed manufacturing、immortality、advanced realms 仍不做；「visual mod editors」正是 M9 的范围（M9 将其纳入并按 §1.1 定界）。

## 2. 冻结契约、迁移链与架构边界（决议 2–3、13）

### 2.1 冻结版本与身份

| 项 | 冻结值 | 位置 |
|---|---|---|
| Engine | `M9_ENGINE_VERSION = '0.11.0'` | `src/simulation/core/m9Types.ts`（新建；不改 `m8Types.ts`） |
| World schema | `M9_SCHEMA_VERSION = 11` | 同上 |
| Event format | `M9_EVENT_FORMAT_VERSION = 9` | 同上 |
| Content pack | `M9_CONTENT_PACK_ID = 'shinobi-m9'`、`M9_CONTENT_VERSION = '1.0.0'`、`M9_CONTENT_PACK_VERSION = 'shinobi-m9@1.0.0'`（1 条定义：`shinobi-m9:scenario-standard`，kind `m9_scenario`） | `m9Types.ts` + `m9Content.ts` |
| Durable header / nested portable history | `M9_DURABLE_FORMAT_VERSION = 8`、`M9_PORTABLE_HISTORY_FORMAT_VERSION = 8` | `src/persistence/m9Archive.ts` |
| Portable outer envelope | `M9_PORTABLE_OUTER_FORMAT_VERSION = 2`（沿用 gzip/plain v2 文档与 `CompressionStream`/`DecompressionStream` 编解码，不新建外信封） | `m9Archive.ts` |
| 便携上限 | `M9_MAX_PORTABLE_FILE_BYTES = 16 * 1024 * 1024`（16,777,216）、`M9_MAX_PORTABLE_DOCUMENT_BYTES = 64 * 1024 * 1024`（67,108,864） | `m9Types.ts`/`m9Archive.ts` |
| IndexedDB | `shinobi-chronicles-m9`，version `1`；stores：`m9Worlds`（keyPath `worldKey` = `<worldId>#<branchId>`）、`m9Checkpoints`（keyPath `checkpointId` = `<worldKey>@<revision>`，index `worldKey`）、`m9Quarantine`（autoIncrement）、`m9Snapshots`（keyPath `snapshotId`，index `worldKey`）、`m9Branches`（keyPath `worldKey`，非唯一 index `worldId`）、`m9Mods`（keyPath `modId`） | `src/persistence/m9Store.ts` |
| 世界 ID | `deriveM9WorldId({contentHash, seed, origin}) = deriveStableId('world', canonicalJson(['0.11.0', 11, contentHash, seed, origin]))`；控制者 ID `deriveStableId('player', '0.11.0|' + worldId + '|controller|' + seed)` | `m9State.ts` |
| `origin` 联合 | `'new'` \| `'historical:<60\|120\|180\|240>'` \| `'migrated:<64 hex>'` \| `'scenario:<packId>/<defName>'`（正则 `^scenario:[a-z][a-z0-9-]*/[a-z][a-z0-9._-]*$`） | `m9Types.ts` / `m9State.ts` |
| 容量 | 沿用 D32：512 总记录 / 128 在世；M8 数组上限不变 | `m9Types.ts` 重命名导出 |
| 分支/快照/checkpoint/标签 | `M9_MAX_BRANCHES_PER_WORLD = 4`、`M9_MAX_SNAPSHOTS_PER_BRANCH = 4`、`M9_CHECKPOINTS_PER_BRANCH = 3`、`M9_MAX_BRANCH_LABEL_LENGTH = 40` | `m9Types.ts` |
| 历史起点 | `M9_HISTORICAL_START_MONTHS = [0, 60, 120, 180, 240]`（仅标准场景支持） | `m9Types.ts` |
| 包格式 | `M9_PACKAGE_FORMAT = 'shinobi-mod'`、`M9_PACKAGE_FORMAT_VERSION = 1` | `src/modding/m9Package.ts` |
| Legacy Legends | `M9_LEGENDS_*` 沿用 M8（6 类、200/50/200），`M9_LEGENDS_EVENT_TYPES = [...M8_LEGENDS_EVENT_TYPES, 'rule_fired']` | `m9Types.ts` |

**常规升级（只写契约与迁移，不需 D 行）**：以上全部版本串/格式号/包、`m9WorldCreation.upgradeM8StateToM9`、v9 `world_upgraded` 标记、`m9Archive`/`m9Migration`/`m9Store`、`m9-portable-archive.json` canary、`compat-expected.json` 加 `hashM9WorldState`、`tools/v2-gate.ts` `m9` 登记（预登记 PR）。**需 D 行**：D46（版本/schema 11/`rules` 切片/`m9Mods`）、D47（DSL + 预算）、D48（包/依赖/管理器/pin）、D49（编辑器/总转换/自定义场景）、D50（兼容/安全/机械层/关闭 Mods 行）。

### 2.2 迁移链语义

- 直接迁移源只有 M8（schema 10、engine `0.10.0`、event format 8、durable/portable history 7）。`m9Migration.ts` 提供 `migrateM8WorldToM9`（stored）与 `migrateM8PortableWorldToM9`（portable v2，gzip 或明文，经冻结 `decodeM8PortableArchive`/`parseM8PortableArchive`），以及冻结链薄包装：`migrateM0ArchiveToM9`…`migrateM7WorldToM9`、`migrateM3PortableWorldToM9`…`migrateM7PortableWorldToM9`（先经冻结 M8 迁移器到 M8 再 M8→M9），一次原子提交，源字节保留在源库/源文件不改写；同源幂等、变源冲突语义沿用 M8（`M9MigrationConflictError`）。
- M8→M9 新增事件**只有 1 条**：v9 `world_upgraded` 标记（复用 `world_upgraded` 类型名），payload 与 v8 同构：`{ sourceWorldId, sourceEngineVersion: '0.10.0', sourceSchemaVersion: 10, sourceArchiveFloorSequence, sourceLegacyEventsUnavailable, sourceHistoryDigest, targetEngineVersion: '0.11.0', targetSchemaVersion: 11, targetOrigin, targetContentVersion: 'shinobi-m9@1.0.0', targetContentHash, migrationId }`，`budgetClass: 'migration'`、`commandExecutionId: null`。`M9_MAX_MIGRATION_EVENTS = 56 + 1 = 57`，`M9_MAX_MIGRATION_SOURCE_MONTH_EVENTS = M8_MAX_EVENTS = 2,119`。
- 迁移只改：`schemaVersion`、`engineVersion`、`worldId`、`controllerId`、`origin`（`migrated:<migrationId>`）、`content`（`shinobi-m9@1.0.0` 的 M9 基础 registry manifest）、追加标记事件、`eventSequence`、`worldUpgradedSequence`、`diagnostics`、`currentMonthEventCount`，并把新切片 `rules` 初始化为 `{ traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} }`。**迁移世界不携带 mod**（content = 基础 registry manifest；标准场景、`baseRules: 'include'`，无规则定义可触发）。其余所有 M8 切片（含 `supernatural`/`civics`/`politics`/`economy`/`characters`/`healthByCharacterId` 等）逐字节保留（I-35）。标记之前允许冻结 M8 archive 接受的历史事件（无版本及 format 1..8、既有 v4..v8 标记），原样保留；标记及之后严格 format 9。
- 新 M9 标准世界（`origin: 'new'` 或 `'historical:<N>'`）走 `createM9World`：冻结 M5 自举 → v4…v8 标记链（`createM8World` 基底，worldId 按 M9 公式重派生）→ v9 标记（`targetOrigin` = 世界 origin，`budgetClass: 'migration'`）→ 若 N>0 用真实 M9 月引擎推进 N 月（派生命令 id `m9PrehistoryAdvanceCommandId(worldId, m) = deriveStableId('cmd', 'm9-prehistory|' + worldId + '|' + m)`，`commandPrefix: 'm9-prehistory'`）。
- 自定义场景世界（`origin: 'scenario:<packId>/<defName>'`）走 `createM9ScenarioWorld`：同一条基底路径（M8 自举 → v9 标记，`targetOrigin` = scenario origin，`content` = 基础 registry + 该场景闭包的 mod packs 构建的 manifest），`historicalStartMonths` 必须为 0/缺省（否则 `SCENARIO_HISTORICAL_UNSUPPORTED`），不推进前史。
- **验证器分工**：冻结 M0–M8 验证器/迁移器/读取器/引擎/内容/测试一字不改；M9 严格验证器 `createM9WorldStateSchema`（`m9State.ts`）只复用不修改冻结 `refineWorldStateReferences`/M3..M8 refiners；`m9WorldStateObjectSchema = m8WorldStateObjectSchema.extend({ origin: m9OriginSchema, schemaVersion, engineVersion, events, currentMonthEventCount, rules: m9RulesStateSchema }).strict()`（键集合 = schema 10 键集合 + `rules`，I-31）。冻结 M0–M8 读取器必须拒绝 M9；M9 读取器拒绝 schema ≤10（除迁移包装）与更高格式（M9-P-07）。

### 2.3 兼容 fixture 扩展

- 新增 `tests/fixtures/m9-custom-scenario.package.json`（合法自定义场景 fixture，§7.6）：包 id `m9-fixture-cultivation`、version `1.0.0`、mode `total-conversion`、compatibleEngineRange `>=0.11.0 <0.12.0`、无依赖/冲突/override；1 个 pack `m9-fixture-cultivation`，含 2 个 `m9_trait`（`...:trait-awakened-mark`、`...:trait-awakened-deferred`）、1 个 `m9_meter`（`...:meter-spirit-energy`，min 0 / max 10 / initial 3）、1 个 `m9_rule`（`...:rule-spiritual-breakthrough`，§7.6 示例）、1 个 `m9_scenario`（`...:scenario-jade-cultivation`，`baseRules:'exclude'`，`modIds:['m9-fixture-cultivation']`，`iconPath:'assets/jade.png'`）、7 条文本（`...:scenario.label` 等）；1 个 PNG 资源（≤ 2 KiB，由生成工具写入）。哈希由 `tools/gen-compat-fixtures.mts`（按现有参数）或 `m9:package-check` 生成，**禁止手写哈希**。
- 新增非法包矩阵 fixture 由单元测试内联构造或 `tools/gen-compat-fixtures.mts` 写入 `tests/fixtures/m9-invalid-packages/`（不强制入库，只要测试可复现）。
- `tools/gen-compat-fixtures.mts` 扩展：`tests/fixtures/m9-portable-archive.json`（**明文 outer v2 信封**，月 ≥ 36，来自 `m9-golden-standard-1` 的标准世界 + ≥12 次 `advance`，含 v9 标记与完整事件链）；`tests/fixtures/compat-expected.json` 每条链新增 `hashM9WorldState`（旧 `hashM5..hashM8` 值不动）。

### 2.4 引擎复用决议

1. **`monthCore.ts`、`m5Types.ts`…`m8Types.ts`、`m5Content.ts`…`m8Content.ts`、`m5WorldCreation.ts`…`m8WorldCreation.ts`、`m6Engine.ts`/`m7Engine.ts`/`m8Engine.ts`、`m7*`/`m8*` 持久层/worker/app、`archive.ts`/`worldLock.ts`、`registry.ts` 一字不改**（M8 golden 与兼容哈希依赖它们；`registry.ts` 已足够支持加法式 `withPacks`，`tests/unit/m9Contract.test.ts` 断言其哈希不变）。
2. `src/simulation/core/m9Engine.ts` 是按先例的新世代引擎：`advanceM9Month` 调 `monthCore.advanceGenerationMonth`，`extraStages` 先执行冻结 M7 阶段路线（复用 `m8Engine` 同构的 `runM8ExtraStages` 等价实现）再执行 `runM9RuleStage`（来自 `src/simulation/rules/monthly.ts`），`finalize` = `finalizeM9Month`（`finalizeM8Month` 等价 + 25 类预算重算 + `rules` 切片校验），`isRealmBound` 同 M8；`executeM9Command` = M8 的 10 条命令（逐条沿用语义/拒绝码/事件/预算类）。
3. **规则阶段只拿到投影参数**：`runM9RuleStage({ draft, monthIndex, monthlyId, retainedMonthEvents, ruleSet, registry, push })` 为纯函数模块，**不 import** `core/m*Engine*`、persistence、workers、app；对 `core/m9*` 只允许从 `core/m9Types` 显式 type-only 导入/重导出（当前合法类型 `M9MonthFailureCode`、`M9RulesState`、`RuleFiredEvent`；`m9Types` 的运行时导入、命名空间/default/副作用导入、`export *` 与非 type-only 重导出全禁；其余 `core/m9*` 含 type-only 全禁；状态/内容以投影参数注入；lint 块见 §2.5）。它只允许写 `draft.rules`、调用 `push('rule_fired', …)`。
4. `m8Engine.ts` 与 M8 一切模块保持冻结；M9 vs M8 月语义等价由 `tests/integration/m9ReplayParity.test.ts` 守住（标准场景无规则时逐月一致，I-34）。
5. 复制债务：`m9Engine.ts` 约 ~1,900 行，其中 ~1,700 行与 `m8Engine.ts` 同构（命令信封/月度预算上下文/查询接线）——接受为已披露复制债务（先例 M5→M8），唯一新逻辑隔离在 `src/simulation/rules/**`；C3 卡注释写明。

### 2.5 新文件清单与层边界（层 1，C1 契约卡冻结为 owner 清单）

| 文件 | 层 / 所有权 | 说明 |
|---|---|---|
| `src/simulation/core/m9Types.ts` | 契约（C1） | 版本/上限/包常量、`m9OriginSchema`、zod 事件（`rule_fired` + v9 标记）、DSL 常量与封闭枚举、`M9_EVENT_TYPES`/`M9_EVENT_BUDGET_CLASSES_BY_TYPE`、`rules` 切片 schema、`M9_OWNER_FILES`/`M9_MOD_ERROR_CODES`/`M9_STORE_ERROR_CODES`/`M9_OP_NAMES` |
| `src/simulation/core/m9Budget.ts` | 契约（C1） | `checkM9EventBudget`（25 类）、`M9_MONTHLY_CLASS_CAPS`（加 `rule_monthly: 32`）、`currentMonthBudgetCounts` 25 类重建、`M9_BUDGET_SOURCE_CLASSES`（`advance` 加 `rule_monthly`） |
| `src/simulation/core/m9Commands.ts` | 契约（C1） | `m9CommandSchema` = `m8CommandSchema`（**不新增命令**）、`M9_COMMAND_KINDS` 10、`M9_COMMAND_EVENT_CAPS` 同 M8、`M9_REJECTION_CODES` = `M8_REJECTION_CODES` |
| `src/simulation/core/m9State.ts` | 契约（C1） | `createM9WorldStateSchema`（复用冻结 refiners + I-29..I-33）、`hashM9WorldState`、`deriveM9WorldId`/`deriveM9ControllerId` |
| `src/simulation/core/m9Content.ts` | 契约（C1） | `M9_CONTENT_DEFINITION_KINDS = ['m9_scenario','m9_rule','m9_trait','m9_meter']`、`createM9ContentRegistry(baseRegistry, m9Pack)`、`M9_CONTENT_MANIFEST`/`M9_CONTENT_HASH`、`m9Content(registry)`（基础包 + `shinobi-m9@1.0.0` 恰 1 条标准场景；允许 mod packs 存在） |
| `src/simulation/rules/types.ts` | 契约（C1） | DSL 类型：`M9RuleDefinition`、`M9Predicate`（15 种）、`M9Effect`（3 种）、`M9Capability`（4 种）、`M9Trigger`、`M9RuleChoice`、`M9TriggerEventType`（5 个）、校验错误码；纯类型+zod schema，无引擎 import |
| `src/simulation/rules/validate.ts` | 规则（C2） | DSL 定义校验（谓词/效果/能力/权重和/界/引用存在性/至少一个非空效果选择/能力覆盖）→ 错误码；纯函数 |
| `src/simulation/rules/score.ts` | 规则（C2） | `needBP`/`costBP`/`scoreChoice`（整数算术、安全整数守卫、同分 tie-break） |
| `src/simulation/rules/evaluate.ts` | 规则（C2） | `evaluateRulePredicate`（15 谓词 × 状态投影）、`selectEligibleCharacters`、`evaluateRule`（条件→选择→效果计划，含步数计费与界检查） |
| `src/simulation/rules/effects.ts` | 规则（C2） | 效果应用（trait.add/remove、meter.add clamp）到 `rules` 切片的纯函数 + 捕获结果 |
| `src/simulation/rules/monthly.ts` | 规则（C2） | `runM9RuleStage`（排序、循环、预算类 `rule_monthly`、月 32 触发上限、步数上限、状态上限、`rule_fired` 事件构造） |
| `src/simulation/core/m9Engine.ts` | 引擎（C3） | `executeM9Command`（10 条）、`advanceM9Month`、`finalizeM9Month`、`M9MonthFailure` |
| `src/simulation/core/m9WorldCreation.ts`、`m9Queries.ts` | 引擎/查询（C4） | `upgradeM8StateToM9`、`createM9World`（标准：`new`/`historical:<N>`）、`createM9ScenarioWorld`、`m9PrehistoryAdvanceCommandId`；查询 = M8 9 种 + `rules_overview` + `character_rules`；`RngStreams.fromSeed` 唯一 M9 允许文件 = `m9WorldCreation.ts`（不新增流） |
| `src/modding/m9Package.ts` | 包（C5a） | 包格式 schema、manifest 校验、`packageHash` = `sha256Hex(canonicalJson({manifest, content, assets, text}))`、文本/资源清洗、`parseM9ModPackage`/`validateM9ModPackage`/`encodeM9ModPackage`、`M9ModError` 与 `MOD_*` 码；纯函数，无 persistence/workers/app |
| `src/modding/m9ModResolution.ts` | 包（C5b） | 依赖闭包、确定性 Kahn 拓扑、冲突/环/版本/深度/闭包检查、override 解析、`buildM9ContentRegistry(base, installed, closure)`（基础 registry + 闭包 packs → 校验 manifest hash 可重建）、`resolveM9ModSet` |
| `src/persistence/m9Archive.ts` | 持久（C5c） | durable header v8、portable history v8、outer v2 复用（调用冻结 M8 编解码不可改 → 在本模块复制外层 v2 编解码实现并用 `M9PortableOuterFormat` 常量；M8 模块不动）、严格校验、`M9ArchiveErrorCode` |
| `src/persistence/m9Migration.ts`、`m9Store.ts` | 持久（C5c） | M8→M9 与 M0…M7 链包装；`shinobi-chronicles-m9` 六 store（含 `m9Mods`）、分支/快照/checkpoint/隔离/恢复/删除、`migrateStored`（经 `openM8SaveStore`）、`installModRecord`/`listModRecords`/`deleteModRecord`/`setModEnabled`/`pinCheck` |
| `src/workers/{m9Protocol,m9EngineService,m9EngineClient,m9EngineWorker}.ts` | worker（C6） | 26 op（含 7 新 op）与 11 查询；`installMod`/`validateMod` 入参 `{ base64 }`、`exportMod` 返回 `{ fileName, base64, sha256, byteLength }`；`create` 增 `scenarioId?` |
| `src/app/{m9App,m9View,m9Localization}.ts`、`src/app/main.ts` | UI（C7） | 「扩展」页签（mods/scenarios/编辑器/沙盒测试）；`m9App` 增角色 rules 检查器；`main.ts` 仅接线 |
| `src/app/m9Editor.ts` | UI（C7） | 编辑器草稿模型 → `M9ModPackage` 导出（调用 `src/modding/m9Package.ts`/`m9ModResolution.ts` 的纯函数），不写存储 |
| `tests/unit/m9Contract.test.ts` | 契约测试（C1；此后每张 C 卡必跑） | 常量/版本/命名/owner 清单/事件类型表/预算类表/DSL 枚举表/op 名表/查询表/schema 11 键集 = schema 10 键集 + `rules`/层边界静态断言 |
| `tests/integration/m9ReplayParity.test.ts` | 引擎测试（C3） | 标准场景 M8 vs M9 月事件对照（归一化，≥4 月动态）与 `rule_fired` 阶段属性 |

层依赖（沿用 M5.5/M6/M7/M8）：`simulation < modding < persistence < workers < app`。`src/modding/**` 不得 import persistence/workers/app 或 `core/m*Engine*`（可 import `simulation/core/registry` 与 `simulation/rules/types`）。`eslint.rules.js`（C9b 独占；边界经 architect 裁定 `t_0c72a2c7` #750 窄化为精确模块/符号白名单）：
- 新块 `src/simulation/rules/**`：同 `history/**` 块，`no-restricted-imports` 禁 `**/core/m*Engine*` 与除 `core/m9Types` 外的全部 `**/core/m9*`（含 type-only）；仅 `**/core/m9Types` 允许**显式 type-only** 导入/重导出（`allowTypeImports: true`；当前合法类型 `M9MonthFailureCode`、`M9RulesState`、`RuleFiredEvent`）；`m9Types` 的运行时导入、命名空间/default/副作用导入、`export *` 与非 type-only 重导出全禁（已有禁 persistence/workers/app 保留）。
- 新块 `src/modding/**`：禁 `**/persistence/**`、`**/workers/**`、`**/app/**`、`**/core/m*Engine*` 与其余 `**/core/m9*`；仅 `**/core/m9Types` 允许命名符号 `M9_ENGINE_VERSION`、`M9_MOD_ERROR_CODES`、`M9ModErrorCode`（后者按既有 consistent-type-imports 约束为 type），`**/core/m9Content` 允许命名符号 `createM9ContentRegistry`、`M9_STANDARD_SCENARIO_ID`。用精确模块模式 + `allowImportNames`，未被许可的符号（如 `M9_SCHEMA_VERSION`、`M9_CONTENT_HASH`）、命名空间/default/副作用导入、`export *`、空 `export {}`、动态导入均拒；命名 alias 不能绕过符号限制；未知后缀路径（`m9TypesX`、`m9Content2`、`m9Types.ts`、`m9Types/extra` 等）不因前缀相同获准；保留 RANDOM/SIM_TIME/ENTROPY/ENVELOPE_WRITE/SEED/DYNAMIC_IMPORT。
- `SEED`（`eslint.rules.js:31-33` 文案与 `:120` 豁免）加 `src/simulation/core/m9WorldCreation.ts`（并为该文件建独立块，同 m8 先例 `:127-128`）。
- `CLOCK_OWNER_FILES`（`:112-115`）加 `src/persistence/{store,m3Store,m4Store,m5Store,m6Store,m7Store,m8Store,m9Store}.ts` 与 `src/app/{main,diagnosticApp,m4Playtest,m6App,m7App,m8App,m9App}.ts`（保持既有文件不变，只追加）。
- `ARCHIVE_MODULES`/`ARCHIVE_PUBLIC_NAMES`（`:70-106`）扩 `**/persistence/m9Archive`、`**/persistence/m9Migration` 与其公开名。C1 契约测试的 `M9_ARCHIVE_PUBLIC_NAMES` 12 名是「C5c 必须导出的最低必备契约」，不是全部允许入口；lint 的 `ARCHIVE_PUBLIC_NAMES` 允许集合 = 既有集合 + C1 公共名 + 显式 lint 辅助入口 `m9PortableFileName`（C6 `src/workers/m9EngineService.ts` 使用，照 `m8PortableFileName` 先例）；两表不声称严格相等；仍禁 archive 私有入口、default/namespace 导入。
- `src/modding/m9Package.ts`/`m9ModResolution.ts` 为公开模块（不被 ARCHIVE 限制）；`no-eval`/`no-new-func` 禁令由 `eslint.rules.js` 经最终配置（`eslint.config.js` 展开 `v2Rules`）全局启用（C9b 在 `tests/tools/lintRules.test.ts` 加正反例）。

## 3. 内容、规模与上限常数（决议 4–6、8–9）

全部落 `m9Types.ts`（版本/预算/DSL 常量与 zod）、`m9Content.ts`（基础 pack）、`src/modding/m9Package.ts`（包常量）。数值为本轮 architect 冻结；**无「T」可调旋钮**（M9 不引入随机数值规则；所有常量改动回 architect）。

### 3.1 版本与规模常数

| 常量 | 值 | 说明 |
|---|---:|---|
| `M9_ENGINE_VERSION` / `M9_SCHEMA_VERSION` / `M9_EVENT_FORMAT_VERSION` | `0.11.0` / `11` / `9` | §2.1 |
| `M9_CONTENT_PACK_VERSION` | `shinobi-m9@1.0.0` | 1 条定义（标准场景） |
| `M9_DURABLE_FORMAT_VERSION` / `M9_PORTABLE_HISTORY_FORMAT_VERSION` / `M9_PORTABLE_OUTER_FORMAT_VERSION` | `8` / `8` / `2` | §2.1 |
| `M9_MAX_PORTABLE_FILE_BYTES` / `M9_MAX_PORTABLE_DOCUMENT_BYTES` | `16,777,216` / `67,108,864` | 同 M8 |
| `M9_MAX_BRANCHES_PER_WORLD` / `M9_MAX_SNAPSHOTS_PER_BRANCH` / `M9_CHECKPOINTS_PER_BRANCH` / `M9_MAX_BRANCH_LABEL_LENGTH` | `4` / `4` / `3` / `40` | 同 M8 |
| `M9_HISTORICAL_START_MONTHS` | `[0,60,120,180,240]` | 仅标准场景 |
| `M9_MAX_CHARACTER_RECORDS` / `M9_MAX_LIVING_CHARACTERS` | `512` / `128` | D32 不变 |
| `M9_LEGENDS_KINDS` / `_MAX_ENTRIES_PER_KIND` / `_PAGE_SIZE` / `_MAX_TIMELINE` | 6 / `200` / `50` / `200` | 同 M8 |
| `M9_LEGENDS_EVENT_TYPES` | M8 的 28 项 + `rule_fired` = 29 项 | C1 列全表 |

### 3.2 DSL 常数

| 常量 | 值 | 算式 / 说明 |
|---|---:|---|
| `M9_RULE_PREDICATE_KINDS` | 15 | §7.1.1 封闭表 |
| `M9_RULE_EFFECT_KINDS` | 3 | `trait.add`、`trait.remove`、`meter.add` |
| `M9_RULE_CAPABILITIES` | 4 | `read:frozen`、`write:traits`、`write:meters`、`emit:events` |
| `M9_RULE_TRIGGER_EVENT_TYPES` | 5 | `character_born`、`character_died`、`controlled_character_changed`、`breakthrough_achieved`、`historical_start_selected` |
| `M9_MAX_RULES_ACTIVE` | `64` | 一个世界 pin 的 registry 内 `m9_rule` 定义总数上限（校验时强制） |
| `M9_MAX_TRAITS_DEFINED` | `64` | 扩展面 `m9_trait` 定义总数上限 |
| `M9_MAX_METERS_DEFINED` | `32` | 扩展面 `m9_meter` 定义总数上限 |
| `M9_MAX_CONDITIONS_PER_RULE` | `8` | — |
| `M9_MAX_CHOICES_PER_RULE` | `4` | — |
| `M9_MAX_EFFECTS_PER_CHOICE` | `4` | 允许 0（defer）；至少一个选择须有 ≥1 效果 |
| `M9_MAX_COSTS_PER_CHOICE` | `2` | 费用项 `{meterId, amount 1..1000}`，meterId 唯一 |
| `M9_MAX_CHOICE_WHEN` | `4` | 选择级附加条件 |
| `M9_MAX_TRIGGER_EVENT_TYPES` | `4` | 每条事件触发规则列出的类型数 |
| `M9_MAX_TRAITS_PER_CHARACTER` | `8` | 超限整月拒绝 `RULE_STATE_LIMIT` |
| `M9_MAX_METERS_PER_CHARACTER` | `8` | 同上 |
| `M9_MAX_METER_BOUND` | `1,000` | meter `min` 0、`max ≤ 1,000`、`initial ∈ [min,max]` |
| `M9_MAX_FIRES_PER_WORLD` | `1,000` | 每规则 `maxFiresPerWorld ∈ 1..1000` |
| `M9_MAX_RULE_FIRES_PER_MONTH` = `M9_RULE_MONTHLY_CAP` | `32` | 每世界月 `rule_fired` 事件上限；超限 `RULE_FIRE_LIMIT` |
| `M9_RULE_STEP_CAP_PER_MONTH` | `65,664` | `64 × 128 × 8 + 32 × 4`（规则×在世×条件 + 触发×效果）；超限 `RULE_EVALUATION_LIMIT` |
| `M9_MAX_RULE_TRAIT_ADDITIONS_PER_FIRE` | `4` | 由 `M9_MAX_EFFECTS_PER_CHOICE` 限定 |
| `M9_MAX_METER_DELTA` | `±1,000` | `meter.add.delta` 整数范围（安全整数检查） |
| `M9_MAX_WEIGHT_BP` | `10,000` | 选择权重 `needBP`、`costBP` 各 0..10000 且和 === 10000 |
| `M9_NEED_FACTOR_DEFAULT_BP` | `5,000` | 规则未解析出 meter 时 `needBP` 固定值 |
| `M9_RULE_SCORE_MAX_BP` | `10,000` | `scoreBP ∈ 0..10000` |
| `M9_EDITOR_SANDBOX_SEED` | `'m9-editor-sandbox-1'` | 编辑器沙盒固定种子 |
| `M9_EDITOR_SANDBOX_MONTHS` | `12` | 编辑器沙盒推进月数 |
| `M9_MAX_RULE_EVAL_MONTHS_IN_UI` | `12` | 编辑器预览只展示 12 月结果 |

### 3.3 包格式常数（`src/modding/m9Package.ts`）

| 常量 | 值 | 算式 / 说明 |
|---|---:|---|
| `M9_PACKAGE_FORMAT` / `M9_PACKAGE_FORMAT_VERSION` | `'shinobi-mod'` / `1` | — |
| `M9_MAX_PACKAGE_FILE_BYTES` | `1,048,576` | 1 MiB，文件字节（UTF-8 JSON 文档，明文，无 gzip） |
| `M9_MAX_PACKAGE_PACKS` | `4` | 每包 `content.packs` 数 |
| `M9_MAX_PACKAGE_DEFINITIONS` | `128` | 每包定义总数 |
| `M9_MAX_PACKAGE_FILES` | `64` | manifest `files` 条目数 |
| `M9_MAX_PACKAGE_DEPENDENCIES` | `16` | — |
| `M9_MAX_PACKAGE_CONFLICTS` | `16` | — |
| `M9_MAX_PACKAGE_OVERRIDES` | `8` | — |
| `M9_MAX_PACKAGE_ASSETS` | `16` | — |
| `M9_MAX_PACKAGE_ASSET_BYTES` | `65,536` | 单 PNG 上限 |
| `M9_MAX_PACKAGE_ASSETS_TOTAL_BYTES` | `524,288` | 16 × 32 KiB 预算；单文件仍可到 64 KiB，但总和解码后 ≤ 512 KiB |
| `M9_MAX_PACKAGE_ASSET_DIMENSION` | `512` | PNG IHDR 宽、高各 ≤ 512 px |
| `M9_MAX_PACKAGE_TEXT_ENTRIES` | `128` | `text[]` 条目数 |
| `M9_MAX_PACKAGE_TEXT_VALUE_CHARS` | `512` | 每文本值（Unicode 码点数） |
| `M9_MAX_MODS_INSTALLED` | `16` | `m9Mods` 记录总数（含停用） |
| `M9_MAX_MODS_PER_WORLD` | `8` | 闭包（包自身 + 传递依赖）上限 |
| `M9_MAX_DEPENDENCY_DEPTH` | `6` | 从根包的依赖边深度上限 |
| `M9_MOD_ID_PATTERN` | `/^[a-z][a-z0-9-]{1,39}$/` | 1..40 字符，小写 slug |
| `M9_MOD_VERSION_PATTERN` | `/^\d+\.\d+\.\d+$/` | 三段整数，各 0..65535 |
| `M9_MOD_ENGINE_RANGE_PATTERN` | `/^>=\d+\.\d+\.\d+ <\d+\.\d+\.\d+$/` | 两比较器闭语法；`engine >= lo && engine < hi` |
| `M9_MOD_TEXT_KEY_PATTERN` | `/^[a-z][a-z0-9-]*:[A-Za-z0-9._-]{1,64}$/` | 命名空间键 |
| `M9_MOD_ASSET_PATH_PATTERN` | `/^assets\/[a-z][a-z0-9._-]{0,47}\.png$/` | v1 只收 PNG |
| `M9_MOD_FILE_PATH_PATTERN` | `/^(content\|assets\|text)\/[a-z][a-z0-9._/-]{0,95}$/` | manifest `files[].path` |
| `M9_MOD_PNG_MAGIC` | `89 50 4E 47 0D 0A 1A 0A` | 魔数校验 |
| `M9_MOD_CAPABILITIES` | `['rules','traits','meters','scenarios']` | manifest 级声明（须与实际内容种类相符） |

## 4. 数据模型与不变量（决议 3–6、8–10）

### 4.1 schema 11 的差异（唯一新切片 `rules`）

`m9WorldStateObjectSchema = m8WorldStateObjectSchema.extend({ origin: m9OriginSchema, schemaVersion: z.literal(11), engineVersion: z.literal('0.11.0'), events: z.array(m9ArchiveEventSchema).max(M9_MAX_EVENTS), currentMonthEventCount: z.number().int().min(0).max(M9_MONTH_EVENT_CAP), rules: m9RulesStateSchema }).strict()`；键集合 = schema 10 键集合 + `rules`（I-31 契约测试逐键比对）。

```ts
type M9RulesState = {
  traitIdsByCharacterId: Record<string /*characterId*/, string[]>;   // 键必须是 state.characters 的角色 id；值 = 声明的 m9_trait 定义 id，升序唯一，1..8 项
  metersByCharacterId: Record<string /*characterId*/, Record<string /*meterId*/, number>>;
      // 键必须是角色 id；meterId 必须是声明的 m9_meter 定义 id；值整数且在 [min,max]；每角色 1..8 个 meter
  ruleFireCounts: Record<string /*ruleId*/, number>;                  // 键必须是活跃 m9_rule 定义 id；整数 0..maxFiresPerWorld(≤1000)
};
```

- 语义：trait 集合按角色保存；meter **惰性**——未写过的 meter 读值 = 定义 `initial`，`meter.add` 以 `(stored ?? initial)` 为基数 clamp 后写回；`ruleFireCounts` 只增不减（每规则触发 +1），`maxFiresPerWorld` 以此判定。`rules` 切片**不**缓存待选选择、不缓存当前月已触发集合（当前月已触发集合由保留事件中 `monthIndex === clock.monthIndex` 的 `rule_fired` 事件推导）。
- 为什么所有效果只写 `rules` 切片：冻结 M0–M8 切片有各自的容量/守恒/引用不变量（D32、currency 144、population 6,000、M7 supernatural 上限等），由 mod 规则改写它们会在不修改冻结验证器的前提下无法证明安全，也会让 M8 存档迁移语义不可判定；`rules` 切片 + 既有投影读取（只读）是"最小完整"边界（§7.1）。
- `rules` 切片不进入任何冻结 M8 验证器的输入（冻结验证器只看自己的切片）；M9 验证器用 `structuredClone` 深等断言规则阶段之外不改冻结切片（I-38）。
- 迁移世界：`rules = { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} }`；标准新世界同。

```ts
// durable header v8（M9DurableHeaderV8）= M8 header v7 字段（formatVersion 8、engineVersion 0.11.0、schemaVersion 11、origin 联合含 scenario:*、contentVersion 'shinobi-m9@1.0.0'、……）+ { scenarioId: string | null; modClosure: string[] }  // modClosure = 排序的 modId 列表（标准世界 []）
// portable history v8（M9PortableHistoryV8）= M8 history v7 字段（formatVersion 8、worldId、…、events、checksum）
// m9Mods（keyPath modId）：{ modId, version, mode, manifest: M9ModManifest, packageHash, packageBytesBase64, packageByteLength, contentHash, enabled, installedAtEpochMs, fileName }
//   contentHash = 由「基础 registry + 本包及其依赖闭包」构建的 registry manifest hash（闭包未齐时安装即拒，故记录自洽）
```

### 4.2 不变量（每条必须有负例拒绝 + 「任意合法命令/推进/导入/安装序列后成立」的 fast-check 属性测试；先红后绿）

**状态不变量（`m9State.ts`，由 `createM9WorldStateSchema` 强制）**

| ID | 不变量 | 负例例子（必须被拒且 message 带 `[I-xx]`） |
|---|---|---|
| I-29 | 身份与 origin：`worldId === deriveStableId('world', canonicalJson(['0.11.0', 11, content.hash, seed, origin]))`；`controllerId` 同公式；`origin` ∈ 联合；`origin = 'historical:<N>'` ⇒ `clock.monthIndex >= N`；`origin = 'scenario:<packId>/<defName>'` ⇒ 该场景定义存在于 pinned content 且 `modIds` 与 header `modClosure` 一致；`schemaVersion === 11`、`engineVersion === '0.11.0'`；`scenarioId` 与 origin 一致（标准场景 `shinobi-m9:scenario-standard` ↔ `new`/`historical:<N>`/`migrated:*`；自定义场景 ↔ `scenario:*`） | 改 worldId；`origin='historical:30'`；`origin='scenario:foo/bar'` 而 content 无该场景；schemaVersion 10 |
| I-30 | format-9 边界：`events` 中恰有 1 条 v9 `world_upgraded` 标记在 `worldUpgradedSequence`（位于 floor..eventSequence 内），payload `sourceEngineVersion='0.10.0'`、`sourceSchemaVersion=10`、`targetEngineVersion='0.11.0'`、`targetSchemaVersion=11`、`targetOrigin === state.origin`、`targetContentVersion='shinobi-m9@1.0.0'`、`targetContentHash === state.content.hash`；标记之前无 format-9 事件、标记之后全部 format 9；`rule_fired` 只能 format 9；`rule_fired` 的 `ruleId` 必须在 pinned content 的活跃 `m9_rule` 集合内，`characterId` 必须解析到一条角色记录，`choiceId` 必须是该规则声明的选择 id，`scoreBP ∈ 0..10000` ；**v9 合法事件域澄清（C1 实施勘误 `t_1e2b3f57`）**：25 条 `M9_EVENT_TYPES` 只是预算映射目录条目数，不是 v9 事件域全集——v9 合法事件域由 `m9EmittedEventSchema`/`m9ArchiveEventSchema` 的 union 定义（含 frozen M1–M8 旧事件的 format-9 retag），非目录 v9 事件仍须通过对应旧 strict schema 且预算类必须有效；本条的标记唯一性/位置/顺序/版本边界适用于所有 v9 事件，不只 `world_upgraded`/`rule_fired` | 两条 v9 标记；标记后出现 format 8 事件；`rule_fired.ruleId` 不在 content；payload targetContentVersion 写 `shinobi-m8@1.0.0` |
| I-31 | schema 11 形状：键集合 === schema 10 键集合 + `rules`；`rules.traitIdsByCharacterId` 键 ∈ `characters[].characterId`，值升序唯一 ∈ 活跃 `m9_trait` 定义 id，1..8 项；`metersByCharacterId` 键 ∈ 角色 id，meterId ∈ 活跃 `m9_meter` 定义 id，值整数且在定义 `[min,max]`，每角色 1..8 项；`ruleFireCounts` 键 ∈ 活跃 `m9_rule` id，值整数 0..`maxFiresPerWorld`；strict 拒绝未知键；D32 512/128 与全部冻结 M8 切片校验器不变 | 状态多出 `mods` 键（mod 状态只在 `m9Mods`，不进 state）；trait 集合乱序/重复；meter 值 1001 或超定义 max；ruleFireCounts 超过 maxFiresPerWorld；未声明 traitId |
| I-32 | 规则执行不变量（月度）：任一 M9 世界里，`clock.monthIndex` 月的 `rule_fired` 事件数 ≤ 32；每条 `rule_fired` 的 `budgetClass === 'rule_monthly'`、`commandExecutionId` 为该月 advance 执行 id、`participants === [{kind:'character', id: characterId}]`、`visibility === 'objective'`；`ruleFireCounts[ruleId]` 非减且等于上一月值 + 本月该规则 `rule_fired` 次数（从保留事件可重算）；任意序列后 `trait`/`meter`/`ruleFireCounts` 界成立；同输入两次推进哈希相等 | 伪造第 33 条 `rule_fired`；`rule_fired` 挂 `public_command` 类；`ruleFireCounts` 与事件数不符；meter 越界后未拒 |
| I-33 | 预算与事件目录：预算类 25（`rule_monthly` 仅由 `advance` 来源、仅 `rule_fired` 使用）；事件类型 25；`M9_EVENT_BUDGET_CLASSES_BY_TYPE['rule_fired'] === ['rule_monthly']`；月 0 初始化 532、月 0 包络 852、独立类和 2,119、遭遇 2,114、无遭遇 2,097、月硬上限 2,151、迁移 57、迁移源月 2,119、账本 548/256/1,096、公共命令 64/315/315/310、结果事件 1,290,600；与 M8 常量逐项相等（除 532/852/57 与新增 32 类项） ；**目录语义澄清（C1 实施勘误 `t_1e2b3f57`）**：25 是**预算映射目录条目数**（`M9_EVENT_BUDGET_CLASSES_BY_TYPE` 的键数），不是合法事件域全集；非目录 v9 事件不做逐类型目录映射校验，但仍须满足预算类有效性（`[I-33] Unknown M9 budget class`）、类上限与月包络 | `rule_fired` 挂 `initialization`；月 0 计数 853；预算类 24（漏 `rule_monthly`） |
| I-34 | M8 月语义等价（标准场景无规则）：`M9_SCHEMA_VERSION` 下 `createM9World({seed})` 与冻结 `m8Engine` 世界在同种子/同命令脚本下逐月 M0–M8 事件（类型/序列/关键 payload/预算类，按 C3 归一化版本与标记）相等，动态月数 ≥ 4；`rule_fired` 数 === 0；规范状态除版本/身份/`content`/`rules`/`worldUpgradedSequence` 外深等 | 同脚本某月 M9 少一条 M7 事件；标准场景出现 `rule_fired` |
| I-35 | 迁移保真：`migrated:<sha256>` 世界 = 源 M8 世界按迁移规则映射：除 `schemaVersion`/`engineVersion`/`worldId`/`controllerId`/`origin`/`content`/`events`（追加 1 条 v9 标记）/`eventSequence`/`worldUpgradedSequence`/`diagnostics`/`currentMonthEventCount`/`rules`（空映射）之外，所有字段与源逐字节深等；源 M8 事件原样保留；`migrationId`/`sourceHistoryDigest` 同 M8 公式；`modClosure === []`、`scenarioId === 'shinobi-m9:scenario-standard'`；同源幂等、变源冲突 | 迁移时改写某角色字段；丢一条源事件；迁移世界带 mod packs；`rules` 非空 |

**系统不变量（规则/包/持久层，由属性测试 + 负例强制）**

| ID | 不变量 | 负责模块 / 测试 |
|---|---|---|
| I-36 | **确定性包校验与往返**：`validateM9ModPackage(bytes)` 纯函数、确定性；对任意通过校验的包，`parse(encode(parse(bytes)))` 的 `packageHash` 与 pack 哈希相同；通过 `installMod` 存储的字节经 `exportMod` 原样返回（逐字节相同）；任何失败不写 `m9Mods`/`m9Worlds`；`packageHash` 与各 pack hash 由 canonical JSON 计算，不手写 | `m9Package.ts`（C5a）+ `tests/unit/m9Package.property.test.ts` |
| I-37 | **依赖解析确定性**：对任意合法 mod 集合，Kahn 拓扑排序（min-id tie-break）产生唯一、有效、无环顺序；两次解析与不同入参排列得同顺序与同 `contentHash`；缺失/环/版本/冲突/深度 >6/闭包 >8/全库 >16 全部拒绝且零写入；override 仅作用于扩展面非冻结命名空间，同目标双 override 拒绝，override 后 registry 的 manifest hash 稳定且反映于世界 pin | `m9ModResolution.ts`（C5b）+ `tests/unit/m9ModResolution.property.test.ts` |
| I-38 | **规则阶段只写 `rules` 切片**：单月推进前后（规则阶段入口/出口）所有冻结 M8 切片（`characters`、`economy`、`politics`、`civics`、`supernatural`、`healthByCharacterId`、`relationships`、`memories`、`goals`、`activities`、`clans`、`parentage`、`completedTeachings`、`rng`、`commandLog`）`structuredClone` 深等；规则阶段只新增 `rule_fired` 事件、只写 `rules` 与 `revision`/`eventSequence`/计数（finalize 负责）；规则阶段不消费 RNG（`rng` 快照前后相等） | `src/simulation/rules/monthly.ts`（C2）+ `tests/unit/rules/monthly.property.test.ts` |
| I-39 | **pin 与移除政策 / mod store 生命周期**：世界加载/导入只在 pinned manifest 全部 pack id/version/hash 可由基础包 + 已装 mod 重建时成功，失败码 `MOD_MISSING` 或 `MOD_MANIFEST_PIN_MISMATCH`，绝不静默降级；任一已存世界（任一分支）pin 的 mod 不可被 `removeMod` 或停用（`MOD_IN_USE`）；删除世界/分支记录不改 `m9Mods`；`installMod` 同 id 不同 `packageHash` 拒绝（`MOD_ALREADY_INSTALLED`；升级需先卸载且无世界 pin）；`m9Mods` 记录数与字段类型校验；`listScenarios` 只列已验证安装的包场景 + 标准场景 | `m9Store.ts`（C5c）+ `tests/persistence/m9Mods.test.ts` |
| I-40 | **清洗与有界输入**：文本值 NFC 规范化、去除 C0/C1 控制字符（保留 `\n`/`\t`）与 bidi 覆盖字符、长度 ≤ 512 码点；含剩余控制字符/超长/未声明键 → `MOD_TEXT_INVALID`/`MOD_TEXT_TOO_LONG`/`MOD_TEXT_KEY_MISSING`；资源仅 PNG（魔数、IHDR ≤ 512×512、单 ≤ 64 KiB、总 ≤ 512 KiB、sha256 匹配）；包 ≤ 1,048,576 B 在解析前检查；JSON 深度 ≤ 32、对象键 ≤ 512、数组 ≤ 1024（解析前扫描）；超限以 `MOD_*` 码拒绝且零写入 | `m9Package.ts`（C5a）+ `tests/unit/m9Package.test.ts` |

## 5. 规则 DSL 规格（决议 4–6）

### 5.1 定义（内容种类 `m9_rule` / `m9_trait` / `m9_meter` / `m9_scenario`）

- `m9_trait`：`{ labelKey: string(1..128), descriptionKey?: string(1..128) }`（trait id = 定义 id）。
- `m9_meter`：`{ labelKey, descriptionKey?, min: int 0..1000, max: int 0..1000, initial: int min..max }`（要求 `min <= initial <= max`；`min === max` 合法但不推荐）。
- `m9_rule`：见 §5.2。
- `m9_scenario`：`{ labelKey, descriptionKey, iconPath?: string (assets/*.png，须在包资源里), modIds: string[] (0..8，标准场景为 []；自定义场景 = 包闭包排序列表且必须含所属包 id), baseRules: 'include' | 'exclude'（标准场景 'include'；total-conversion 包必须 'exclude'；其余包必须 'include'） }`。
- 所有 `*Key` 必须在基础本地化键表或某已装包的 `text` 条目中可解析（否则 `MOD_TEXT_KEY_MISSING`）；`m9Content`/C5a 校验时检查。UI 永不显示原始 id。

### 5.2 规则对象

```ts
type M9RuleDefinition = {
  readonly labelKey: string;                 // 1..128
  readonly descriptionKey?: string;
  readonly trigger: { readonly kind: 'monthly' } | { readonly kind: 'event'; readonly eventTypes: M9TriggerEventType[] }; // 1..4
  readonly appliesTo: 'living_characters' | 'controlled_character';
  readonly capabilities: M9Capability[];     // 1..4 唯一，必须覆盖实际使用（§5.4）
  readonly conditions: M9Predicate[];        // 0..8（全部成立 = AND）
  readonly needMeterId?: string;             // 声明的 m9_meter id；缺省 = 首个费用 meter ?? 首个 meter.add 的 meter；都没有 → needBP 固定 5000
  readonly choices: M9RuleChoice[];          // 1..4；至少 1 个 choices[].effects.length > 0
  readonly maxFiresPerWorld: number;         // 1..1000
};
type M9RuleChoice = {
  readonly choiceId: string;                 // ^[a-z][a-z0-9-]{0,15}$，规则内唯一
  readonly weights: { readonly needBP: number; readonly costBP: number }; // 0..10000 且和 === 10000
  readonly cost?: M9Cost[];                  // 0..2；meterId 唯一；amount 1..1000
  readonly when?: M9Predicate[];             // 0..4
  readonly effects: M9Effect[];              // 0..4（0 = 仅记录选择，如 defer）
};
type M9Cost = { readonly meterId: string; readonly amount: number };
```

### 5.3 谓词（15 种，封闭；每个可带 `negate: true`；比较用 `op ∈ gte/lte/gt/lt/eq/neq` 与整数 `value ∈ -1_000_000 .. 1_000_000`）

| # | kind | 参数 | 求值（只读投影；字符作用域谓词对当前被评角色 `characterId`） |
|---:|---|---|---|
| 1 | `character.living` | — | `character.status === 'living'`（求值循环只遍历在世角色，保留供 `negate`/显式表达） |
| 2 | `character.controlled` | — | `politics.controlledCharacterId === characterId` |
| 3 | `character.ageMonths` | `op, value` | `character.ageMonths`（`m5Types.ts:826`：`clock.monthIndex − birthMonthIndex`） |
| 4 | `character.hasTrait` | `traitId` | `rules.traitIdsByCharacterId[characterId]?.includes(traitId) ?? false`（traitId 须为活跃 `m9_trait` 定义） |
| 5 | `character.hasBloodline` | `bloodlineId` | `character.bloodlineId === bloodlineId`（bloodlineId 须为 pinned content 的 M5 血统定义 id，`m5Types.ts:600`） |
| 6 | `character.carriesKnowledge` | `knowledgeId` | `civics.knowledge` 中 `knowledgeId` 对应条目 `carrierIds.includes(characterId)` 且 `status === 'active'`（`civics/types.ts:129-133`） |
| 7 | `character.holdsArtifact` | `artifactId?`（省略 = 任一件） | `supernatural.artifacts` 中 `status` 为持有态且 `holder.kind === 'character' && holder.id === characterId`（若给 `artifactId` 则同 id；字段见 `supernatural/types.ts:121-127`） |
| 8 | `character.holdsOffice` | `officeId?`（省略 = 任一） | `politics.memberships` 中 `characterId`、`status === 'active'`、且（若给 `officeId`）`officeId` 相等 |
| 9 | `character.skillXp` | `skillId, op, value` | `character.skills[skillId]?.xp ?? 0` |
| 10 | `character.meter` | `meterId, op, value` | 有效 meter 值 `metersByCharacterId[characterId]?.[meterId] ?? meterDefinition.initial` |
| 11 | `character.hasAwakened` | — | `supernatural.awakened.some(a => a.characterId === characterId && a.status === 'active')`（`supernatural/types.ts:191-201`） |
| 12 | `character.inProvince` | `provinceId` | 角色当前所在省份（由 `character.locationId` 经 pinned content 省份/地点映射投影；`provinceId` 须为 8 省之一） |
| 13 | `world.monthIndex` | `op, value` | `clock.monthIndex` |
| 14 | `world.traitCount` | `traitId, op, value` | 在世角色中拥有 `traitId` 的人数（O(在世) 计数，计入步数 1 次） |
| 15 | `rule.fires` | `op, value` | 当前规则 `rules.ruleFireCounts[ruleId] ?? 0` |

未知 `kind`、未知参数键、多余字段、非整数 `value`、未声明的 `traitId`/`meterId`/`bloodlineId`/`knowledgeId`/`officeId`/`provinceId`/`artifactId` 引用 → 校验期 `MOD_PREDICATE_INVALID` / `MOD_PREDICATE_REFERENCE`（安装即拒；不进入运行期）。运行期谓词只读冻结投影 + `rules` 切片，无副作用、无时钟、无 RNG。

### 5.4 效果与能力（封闭）

| # | 效果 | 参数 | 能力要求 | 应用语义 |
|---:|---|---|---|---|
| 1 | `trait.add` | `traitId` | `write:traits` | 若角色无该 trait：加入并保持升序唯一；若已有：无操作（仍计 1 步、仍算已应用）。加入后若该角色 trait 数 > 8 → 整月拒绝 `RULE_STATE_LIMIT` |
| 2 | `trait.remove` | `traitId` | `write:traits` | 若有则移除；若无则无操作 |
| 3 | `meter.add` | `meterId, delta`（int ±1000） | `write:meters` | `after = clamp((stored ?? initial) + delta, min, max)`；写回 `after`（若 `after === initial` 且原本未存，仍写入）；角色已有 8 个不同 meter 且这是第 9 个 → 整月拒绝 `RULE_STATE_LIMIT` |

能力集 `M9_RULE_CAPABILITIES = ['read:frozen','write:traits','write:meters','emit:events']`。校验期强制覆盖：`conditions.length > 0 || choices.some(c => c.when?.length)` ⇒ 须含 `read:frozen`；任一 `trait.add`/`trait.remove` ⇒ `write:traits`；任一 `meter.add` ⇒ `write:meters`；每条规则必须含 `emit:events`（触发即发事件）。缺少 → `MOD_CAPABILITY_MISSING`；多余声明（声明了却没用）允许但不鼓励（不拒绝，避免脆弱校验）；未知能力 → `MOD_CAPABILITY_UNKNOWN`。没有任何效果能触及网络、文件系统、`eval`、时钟、RNG 或冻结切片。

成本（选择级）：`cost` 在条件通过后逐项检查 `effectiveMeter(characterId, meterId) >= amount`；任一不足 → 该选择**不合格**（不报错）；所有选择都不合格 → 该规则对此角色**不触发**（不增 `ruleFireCounts`、不发事件）。选中最优选择后，按声明顺序应用费用（`meter.add` 语义，delta = −amount，clamp），再按声明顺序应用效果。

### 5.5 触发、顺序与选择评分

- **触发**：`monthly` 恒成立；`event` 看当前月保留事件（`monthIndex === draft.clock.monthIndex`）中是否存在 `eventTypes` 列出的任一类型（每规则每月最多计算一次，O(当前月事件数)）。
- **顺序**：活跃规则 = pinned content 中全部 `m9_rule` 定义（标准场景：基础 pack 的规则（当前 0 条）+ `baseRules==='include'` 时的 mod 规则；总转换场景 `baseRules==='exclude'` 时不含基础规则——基础 pack 本就无规则，此位是为未来保留的显式语义位），按定义 id `compareStableIds` 升序。角色 = 在世角色按 `characterId` 升序（`appliesTo: 'controlled_character'` 时只用当前受控者且须在世）。外层循环规则、内层角色；每条规则每角色每月至多触发 1 次。
- **月度上限与步数**：每触发 1 次记 1 次（超过 32 → 整月拒绝 `RULE_FIRE_LIMIT`）；步数计费 = 每个谓词求值 1 步（条件 + 选择 `when` + 费用选择时的 `world.traitCount` 亦 1 步）+ 每个已应用效果 1 步；步数 > 65,664 → 整月拒绝 `RULE_EVALUATION_LIMIT`。
- **因子**：
  - `needBP`：`needMeterId` 解析（§5.2）。无 meter → `5000`。有 meter：`range = max − min`；`range === 0` → `5000`；否则 `clamp(10000 − floor(10000 × (v − min) / range), 0, 10000)`（`v` = 有效 meter 值）。余量越小分越高（越需要）。
  - `costBP`：`A = Σ cost[].amount`（无 cost → 0）；`A === 0` → `10000`；否则 `clamp(10000 − floor(10000 × A / M9_MAX_METER_BOUND), 0, 10000)`（= `10000 − 10 × A`，`M9_MAX_METER_BOUND = 1000`）。
- **评分（同 M1 选择器的封闭整数效用契约）**：`score = floor(needBP × weights.needBP / 10000) + floor(costBP × weights.costBP / 10000)` ∈ `0..10000`；所有乘除为整数运算且 ≤ 10^8（安全整数，I-33 守卫 `Number.isSafeInteger`）。最高分选择胜出；同分 → `compareStableIds(choiceId)` 较小者胜出且 `tie: true`；**不消耗任何 RNG**（I-38；因此同一世界在有/无规则定义时的冻结阶段随机流不受影响）。评分与选择结果写入 `rule_fired.payload`（`scoreBP`、`tie`），供测试与 UI 解释（TESTING.md「NPC: rejected actions explained」，见 §7.5 的 `rules_overview` 与历史详情）。
- **`rule_fired` 事件**（唯一新事件类型，format 9，`visibility: 'objective'`，`budgetClass: 'rule_monthly'`，`commandExecutionId` = 该月 advance 执行 id，`participants: [{kind:'character', id: characterId}]`，`causalRefs: []`）：

```ts
payload: {
  ruleId: string; characterId: string; choiceId: string;
  scoreBP: number;            // 0..10000
  tie: boolean;
  outcomes: {                 // 由已应用的费用/效果汇总（升序、只记非空）
    traitsAdded: string[];    // 0..4
    traitsRemoved: string[];  // 0..4
    meterChanges: { meterId: string; before: number; after: number }[]; // 0..6（费用+效果）
  };
}
```

- 规则阶段在 `finalizeM9Month` 之前、冻结 M7 阶段之后运行（`monthCore.ts:1260-1299` 的 `extraStages` → `finalize` 顺序）；`finalizeM9Month` 重建 25 类 `currentMonthBudgetCounts`、校验月上限 2,151、账本 548/256/1,096、`revision += 1`、`commandLog` 追加、`validateM9WorldState`（失败 → `M9MonthFailure('INVARIANT_VIOLATION')`）。任一规则阶段拒绝 → 整月原子拒绝（与 M8 `M8MonthFailure` 同语义：状态/哈希/revision 不变，返回 `{status:'rejected', code}`）。

### 5.6 清理责任表（每个阶段转换谁清理）

| 转换 | 触发 | 责任模块 / 清理动作 | 不变量 / 测试 |
|---|---|---|---|
| 规则触发（成功） | `advanceM9Month` 的规则阶段 | `monthly.ts` 写 `rules` 切片（trait/meter/`ruleFireCounts`）并追加 `rule_fired`；不触碰其它切片 | I-32、I-38、M9-T-09 |
| 规则触发（拒绝） | `RULE_FIRE_LIMIT`/`RULE_EVALUATION_LIMIT`/`RULE_STATE_LIMIT` | `advanceM9Month` 原子丢弃草稿；不写任何状态 | I-32、M9-T-10 |
| 角色死亡 | 冻结 M5 死亡阶段（规则阶段之前） | 无规则侧清理：已死角色的 trait/meter 记录保留（有界于 512 记录）；下一月起 `appliesTo` 只在世角色，故不再触发；`world.traitCount` 只数在世者；需要清理时由规则用 `trait.remove` 自决（不是引擎职责） | I-31、I-32 |
| 世界创建（标准/场景） | `createM9World`/`createM9ScenarioWorld` | 在内存完成自举/前史/校验后由 store 单事务写入；`rules` 初始化为空映射；取消/异常 → 零写入 | M9-T-11、M9-P-09 |
| 世界保存/读取 | `save`/`load` | store 只动目标 `worldKey`；加载前用 `buildM9ContentRegistry` 重建 pin 的 registry（缺包 → `MOD_MISSING`/`MOD_MANIFEST_PIN_MISMATCH`，不写/不清任何记录） | I-39、M9-P-04 |
| 分支/快照 | 沿用 M8 op | 复制带 `rules` 的完整记录；删除分支清该 `worldKey` 全部记录；`m9Mods` 不受影响 | I-39、M8 I-23..I-25 回归 |
| mod 安装（成功/失败） | `installMod` | 成功后写 1 条 `m9Mods` 记录 + 同事务校验 `contentHash`；失败零写入 | I-36、I-39、M9-T-14 |
| mod 删除/停用 | `removeMod`/`setModEnabled` | 先扫 `m9Worlds`/`m9Branches`（只读）检查任一世界/分支 pin；被 pin → `MOD_IN_USE`；否则删/改 `m9Mods` 记录 | I-39、M9-P-05 |
| mod 依赖/override 解析 | `installMod`/`validateMod`/`load` | `m9ModResolution.ts` 纯函数；失败不改任何记录 | I-37、M9-T-16/17 |
| 迁移 | `migrateStored`/导入 v1/v2 M8 档 | 源保留不改写；写新 `migrated:<id>` 世界（`main` 分支，`modClosure: []`）；同源幂等、变源冲突 | I-35、M9-P-02/03 |
| 导入（M9 v2 便携包） | `importPortable` | 校验通过才写；须重建 pin 的 registry（缺包 → `MOD_MISSING`）；失败零写入；`worldId` 已存在 → `WORLD_ALREADY_EXISTS` | I-39、M9-P-06 |
| 编辑器沙盒测试 | `m9Editor` | 仅内存世界（`createM9ScenarioWorld` 内存态 + 12 月推进），零存储写入；不改 `m9Mods`；导出包只生成字节 | M9-T-28、M9-P-12 |
| 分支删除/世界删除 | 沿用 M8 op | 删世界记录不动 `m9Mods`；之后该 mod 若不再被任何世界 pin 才可 `removeMod` | I-39 |

dangling 引用政策（沿用 skill「接缝默认规则」）：`m9_scenario.modIds` 必须在安装时解析为已装包闭包（否则 `MOD_DEPENDENCY_MISSING`）；`m9_rule` 引用的 trait/meter/bloodline/knowledge/office/province/artifact 必须在 pinned content 或基础内容可解析（否则安装期拒绝）；`rules` 切片键必须解析到角色与活跃定义（I-31）；`m9Mods` 记录删除前检查 `m9Worlds`/`m9Branches` 的 pin（I-39）；`m9Scenario` 的 `iconPath` 必须在包资源中存在（`MOD_ASSET_MISSING`）。

## 6. mod 包格式、加载与依赖解析（决议 8–10）

### 6.1 包文档（单 UTF-8 JSON 文件，≤ 1,048,576 B）

```ts
type M9ModPackage = {
  format: 'shinobi-mod';
  formatVersion: 1;
  manifest: {
    id: string;                         // M9_MOD_ID_PATTERN；pack id 必须 === mod id
    version: string;                    // M9_MOD_VERSION_PATTERN
    nameKey: string;                    // 必须在 text 条目或基础键表中解析
    descriptionKey: string;
    mode: 'content' | 'scenario' | 'total-conversion';
    compatibleEngineRange: string;      // '>=A.B.C <D.E.F'；engine 0.11.0 必须满足，否则 MOD_INCOMPATIBLE_ENGINE
    dependencies: { id: string; versionRange: string }[];   // 0..16；versionRange 同闭语法；不允许自依赖
    conflicts: string[];                // 0..16；mod id，唯一
    contentPackIds: string[];           // 1..4；必须 === content.packs[].id，排序唯一，且全部等于 mod id（每包最多 1 个 pack id？见下）
    capabilities: ('rules'|'traits'|'meters'|'scenarios')[]; // 与 content 实际种类相符
    overrides: { target: string; with: string }[];          // 0..8；target = 其它 mod 的扩展定义 id；with = 本包内定义 id
    files: { path: string; sha256: string }[];              // 1..64；path 匹配 M9_MOD_FILE_PATH_PATTERN；sha256 = 小写 64 hex
  };
  content: { packs: ContentPack[] };    // 1..4；每个 pack = { id, version, definitions }，id === manifest.id（单命名空间），version === manifest.version；definitions ≤128 总计
  assets?: { path: string; sha256: string; bytesBase64: string }[];  // 0..16；仅 PNG；解码后 ≤64 KiB；总 ≤512 KiB
  text?: { locale: 'zh-CN'; key: string; value: string }[];         // 0..128
};
```

- 命名空间：包只能定义 id 以 `<modId>:` 开头的定义（`registry.ts:26-28` 语法）；pack id === mod id（`PACK_ID` 语法）。**跨 mod 引用**（如规则 A 引用 B 定义的 meter）允许，但 B 必须在闭包内且已声明依赖；校验时以闭包 registry 解析引用（`MOD_DEPENDENCY_MISSING` 若不在闭包）。
- 定义 id 唯一性由 `ContentRegistry` 强制（`registry.ts:375-379` 重复即抛）；M9 包装为 `MOD_DEFINITION_CONFLICT`。
- `files`：语义为「包内文件的声明清单」。v1 的实体只有 `content`（pack JSON，逻辑路径 `content/pack-<n>.json`，sha256 = `sha256Hex(canonicalJson(pack))`）、`assets/*`（sha256 = 解码字节）与 `text`（逻辑路径 `text/zh-CN.json`，sha256 = `sha256Hex(canonicalJson(text))`）；`files` 必须**恰好**列出这些逻辑文件（缺失/多余/哈希不符 → `MOD_FILES_MISMATCH`/`MOD_HASH_MISMATCH`）。
- `overrides`：`target` 必须匹配 `^[a-z][a-z0-9-]*:[a-z][a-z0-9._-]*$` 且命名空间 ∉ {`core`,`shinobi-m1`..`shinobi-m9`}；`target` 的定义种类必须 ∈ {`m9_rule`,`m9_trait`,`m9_meter`,`m9_scenario`}；`with` 必须是本包内同种类定义；同一目标被两个 override（含同一包重复）→ `MOD_OVERRIDE_CONFLICT`；目标不存在（闭包内无该定义）→ `MOD_OVERRIDE_TARGET_MISSING`；解析后以 `target` id 发布 `with` 的数据（引用解析在 override 之后，so 其它规则可继续引用原 id）。
- `conflicts`：对称（若 A 声明冲突 B 或 B 声明冲突 A，二者同时激活 → `MOD_CONFLICT`）；已知冲突按 id 直接拒绝，不尝试消解。
- `compatibleEngineRange`：闭语法两比较器；`engine 0.11.0` 须满足 `>= lo && < hi`，否则 `MOD_INCOMPATIBLE_ENGINE`。
- 哈希算法：`hashCanonical`/`sha256Hex`（`src/simulation/core/hash.ts`，`sha256:<hex>` 前缀在 hashCanonical 输出）；`files[].sha256` 与 `assets[].sha256` 为小写 64 hex（无前缀）；`packageHash` = `sha256Hex(canonicalJson({ format, formatVersion, manifest, content, assets, text }))`（规范化 JSON，键排序）。

### 6.2 清洗（sanitize）与资源

- 文本（`text[].value` + 所有 `*Key` 解析到的值若来自 `text`）：`value.normalize('NFC')`；删除 C0 控制符（保留 `\t` `\n`）与 C1 控制符、U+200E/U+200F/U+202A..U+202E/U+2066..U+2069 bidi 控制；其余字符原样保留；码点数 ≤ 512；空串拒绝；任何**清洗后仍有**不允许字符不出现（清洗是确定变换），但若原文含不允许 bidi/控制字符 → 清洗后接受并记录 `sanitized: true` 到 `validateMod` 结果；若清洗后长度仍 > 512 或为空 → `MOD_TEXT_TOO_LONG`/`MOD_TEXT_INVALID`。UI 以 `textContent` 渲染（绝不 `innerHTML`）；HTML 标记作为普通文本显示。
- 资源：仅 PNG；解码字节以 `M9_MOD_PNG_MAGIC` 开头；IHDR 读宽高（bytes 16..23 大端）各 ∈ 1..512；字节长 1..65,536；总解码长 ≤ 524,288；sha256 与 `assets[].sha256` 相符；路径匹配 `M9_MOD_ASSET_PATH_PATTERN` 且唯一；`iconPath` 必须引用包内资源。v1 拒绝 SVG 与其他 MIME（`MOD_ASSET_TYPE`）。
- 包解析前守卫：`byteLength > 1,048,576` → `MOD_TOO_LARGE`；JSON 解析失败/顶层非对象 → `MOD_INVALID_JSON`；嵌套深度 > 32、对象键数 > 512、数组长度 > 1024（任一节点）→ `MOD_TOO_COMPLEX`；`format`/`formatVersion` 不符 → `MOD_UNSUPPORTED_FORMAT`。全部在写入前完成；失败零写入。

### 6.3 依赖闭包与确定性顺序（`src/modding/m9ModResolution.ts`）

- 输入：已安装 `m9Mods` 记录集合 + 待解析的根 id（场景的 `modIds` 或单个包校验时的自身）。闭包 = 根 + 传递依赖（按 `dependencies[].id`）；每个依赖 id 必须在已安装集合内（`MOD_DEPENDENCY_MISSING`）；版本区间须由已装版本满足（`MOD_DEPENDENCY_VERSION`）；环 → `MOD_DEPENDENCY_CYCLE`（Kahn 剩余节点非空即环）；深度 > 6 → `MOD_DEPENDENCY_DEPTH`；闭包 > 8 → `MOD_DEPENDENCY_CLOSURE`；冲突对同时出现在闭包 → `MOD_CONFLICT`。
- 拓扑序：Kahn，入度 0 的候选按 `id` 升序（`compareStableIds`）取最小；输出序用于构建 registry（`withPacks` 依序）与 override 解析。顺序是 mod 集合的纯函数（I-37）。
- `buildM9ContentRegistry(baseRegistry, installed, closureIds)`：`baseRegistry` = `createM9ContentRegistry()`（M0–M8 基础 pack + `shinobi-m9`）；按拓扑序对每个闭包包校验 mode/pack ids/版本后 `withPacks(pack)`（override 已在此前把定义数据换为目标 id）；产出 `{ registry, manifest, manifestHash, order }`。`ContentRegistry` 构造后 manifest hash 由 `registry.ts:404` 计算并登记到 `registriesByManifestHash`，因此 `findContentRegistry(state.content.hash)` 在加载后自然可用。
- 世界创建/加载/导入：`create { scenarioId }` → 读场景定义 → `closure = scenario.modIds` → `buildM9ContentRegistry` → `createM9ScenarioWorld`（content = manifest）。`load`/`importPortable`：从 `state.content.packs` 读出所需 pack id/version/hash → 对已装 `m9Mods` 中可提供者构建 registry → 逐 pack 比对 id/version/hash 与 pin 相等 → 不等/缺 → `MOD_MANIFEST_PIN_MISMATCH`/`MOD_MISSING`（不降级、不静默用当前版本）。
- 标准世界（无 mod）：pack 集合 = 基础 pack 集合；`modClosure: []`；`scenarioId: 'shinobi-m9:scenario-standard'`。

### 6.4 上限汇总（与 §3.3 一致）

| 场景 | 期望 |
|---|---|
| 包 1,048,576 B 接受 / 1,048,577 B 拒绝 | 接受 / `MOD_TOO_LARGE`（解析前，无部分写入） |
| 定义 128 / 129；packs 4 / 5；files 64 / 65；assets 16 / 17；文本 128 / 129 | 接受 / `MOD_LIMIT`（按种类） |
| 单 PNG 65,536 / 65,537 B；总资源 524,288 / 524,289 B；PNG 513×513；SVG 伪装 | 接受 / `MOD_ASSET_TOO_LARGE`、`MOD_ASSET_LIMIT`、`MOD_ASSET_DIMENSION`、`MOD_ASSET_TYPE` |
| 文本值 512 / 513 码点；空值；含 U+202E | 接受 / `MOD_TEXT_TOO_LONG`、`MOD_TEXT_INVALID`；含控制符被清洗（记录 `sanitized`） |
| 依赖闭包 8 / 9 mods；深度 6 / 7；已装 16 / 17 | 接受 / `MOD_DEPENDENCY_CLOSURE`、`MOD_DEPENDENCY_DEPTH`、`MOD_LIMIT` |
| engine 0.11.0 在 `>=0.11.0 <0.12.0` 内 / 不在 `>=0.10.0 <0.11.0` 内 | 接受 / `MOD_INCOMPATIBLE_ENGINE` |
| 冻结命名空间 `shinobi-m8:...` 被 override；同目标双 override；目标不存在 | `MOD_OVERRIDE_FORBIDDEN`、`MOD_OVERRIDE_CONFLICT`、`MOD_OVERRIDE_TARGET_MISSING` |
| 世界 pin 的 mod 被卸载/停用/改版本；世界记录存在时删 mod | `MOD_IN_USE`（删/停用）/ `MOD_MISSING` 或 `MOD_MANIFEST_PIN_MISMATCH`（加载/导入） |

## 7. 可视化编辑器、总转换与自定义场景（决议 11–12）

### 7.1 编辑器范围（复用检查器 + 结构化表单）

- 只读浏览（复用既有查询，不改其实现）：角色检查器（`character_inspector`，M5 worker；`m9App` 另加 `character_rules { characterId }` 查询显示该角色的 trait 列表与 meter 值/界）；血统/技法列表（从 pinned content 解析 `shinobi-m5:bloodline-*` 与 `shinobi-m5:technique-*` 的名称键）；事件（当前月 + 保留历史）；制度（institution 列表沿用 M6 查询）；世界摘要（沿用 overview/legends_overview）。
- 结构化编辑（只产出 M9 扩展内容）：场景表单（labelKey/descriptionKey/iconPath/baseRules/modIds）→ `m9_scenario`；规则表单（触发器/条件行/选择行（权重、费用、效果）/`maxFiresPerWorld`）→ `m9_rule`；trait/meter 表单 → `m9_trait`/`m9_meter`；文本表（键 → zh-CN 值）。表单只能选封闭枚举（下拉），不能输入任意表达式；规则引用（bloodlineId/knowledgeId/officeId/provinceId/artifactId）从检查器列表选择（防止未解析引用）。
- 四个动作（对应 `MODDING.md:11`）：
  1. **预览**：把草稿解析为 zh-CN 文本（标签、条件句、选择与权重、效果句），不执行仿真。
  2. **校验**：把草稿组装成 `M9ModPackage`（`m9Editor.ts` 计算 manifest/files/哈希）→ 调用 `validateM9ModPackage`（与 `validateMod`/`installMod` 同一函数）→ 返回码或 `ok` + `packageHash`。
  3. **隔离沙盒测试**：在内存 `createM9ScenarioWorld({ seed: 'm9-editor-sandbox-1', package: draft })` 后推进 12 月（纯内存、零存储写入、零 `m9Mods` 写入），回报每月 `rule_fired` 计数、trait/meter 变化、最终 `hashM9WorldState`；沙盒世界不写 `m9Worlds`。
  4. **导出包**：生成规范化 JSON 字节并下载（文件名 `<modId>-<version>.shinobi-mod.json`；非法字符替换为 `-`，长度 ≤ 120）。
- UI 约束：zh-CN 本地化键前缀 `m9.editor.*`/`m9.mods.*`/`m9.scenarios.*`/`m9.rules.*`；不显示原始 ID（显示 labelKey 解析后的名称 + 必要的稳定 id 时用代码字体且仅在开发者视图？——本设计决定：主界面不显示任何原始 id，开发者只读视图仅显示定义名的人类标签）；桌面 1280×900 与 390×844 无文档水平溢出；键盘 Tab 可达；禁用动作带 zh-CN 原因（`aria-describedby`）。不做撤销栈/协作/云保存。

### 7.2 总转换的边界

- 一个 `mode: 'total-conversion'` 包必须：① 含至少 1 个 `m9_scenario` 且全部 `m9_scenario` 的 `baseRules === 'exclude'`；② 其场景的 `modIds` 覆盖完整闭包；③ `capabilities` 含其实际内容种类。总转换世界的活跃规则定义 = 闭包内全部 `m9_rule` 定义（不含基础 pack 规则）；活跃 trait/meter 定义 = 闭包内全部定义；基础 M0–M8 pack 仍在 registry 中（冻结校验需要）但其内容不可被 override 或修改。
- 明确**不做**：替换冻结 `shinobi-m1..m8` 内容包/定义、改写 M5 血统/技法/模板、改写 M6 制度/知识、改写 M7 超自然定义或 M8 历史起点菜单、改写引擎机制（月度阶段、预算、AI 选择器、事件联合）。理由：冻结验证器按精确计数与 id 校验这些 pack（`m5Content.ts:394-566` 等），且每个 M8 存档 pin 了它们的 hash；改写会让冻结存档不可读、M8 兼容夹具失效（违反 D45/D41）。「Total conversion replaces content and supported rules, not necessarily all engine mechanics」（`MODDING.md:11`）在本设计中的落点就是：替换 **M9 受支持内容与规则面**（§命名决议），不改引擎机制与冻结内容。

### 7.3 自定义场景 fixture（示例规则）

`m9-fixture-cultivation:rule-spiritual-breakthrough`（演示 `MODDING.md:8` 例子）：
- `trigger: {kind:'monthly'}`；`appliesTo: 'living_characters'`；`capabilities: ['read:frozen','write:traits','write:meters','emit:events']`；`needMeterId: 'm9-fixture-cultivation:meter-spirit-energy'`；`maxFiresPerWorld: 6`。
- `conditions`: ① `character.hasBloodline { bloodlineId: 'shinobi-m5:bloodline-1' }`；② `character.hasAwakened { negate: true }`；③ `character.meter { meterId: 'm9-fixture-cultivation:meter-spirit-energy', op: 'gte', value: 2 }`。
- `choices`: `awaken`（`weights {needBP:4000, costBP:6000}`，`cost [{meterId:'...:meter-spirit-energy', amount:2}]`，`effects [trait.add trait-awakened-mark, meter.add meter-spirit-energy delta:-1]`）与 `defer`（`weights {needBP:7000, costBP:3000}`，`cost []`，`effects []`）。（M9-B2-RULING：仅交换两组权重使 AC-05 下 v=3 时 awaken 8788 > defer 7900 自然胜出；不改评分公式、强制选择或存档语义。）
- 场景 `m9-fixture-cultivation:scenario-jade-cultivation`：`baseRules:'exclude'`，`modIds:['m9-fixture-cultivation']`，`iconPath:'assets/jade.png'`；trait `...:trait-awakened-deferred` 作为 defer 之外的第二 trait 定义（供编辑器演示）。文本 7 条（`...:scenario.label`/`...:scenario.description`/`...:rule.breakthrough.label`/`...:rule.breakthrough.description`/`...:trait.awakenedMark.label`/`...:meter.spiritEnergy.label`/`...:choice.awaken.label` + `...:choice.defer.label` = 8 条，C5a fixture 生成器写实际条数并在测试中断言）。

## 8. 命令、查询、事件、预算与公开面（决议 6–7、14）

### 8.1 公共命令（10 条，不变）

| 命令 | 事件上限 | 说明 |
|---|---:|---|
| `advance`、`explore_ruin`、`confront_creature`、`offer_pact`、`break_pact`、`transfer_artifact`、`enter_realm`、`leave_realm`、`create_birth`、`select_start_character` | 同 M8 | 语义、拒绝码、事件、预算类全部冻结沿用；`M9_COMMAND_KINDS` 10、`M9_REJECTION_CODES` = `M8_REJECTION_CODES`（无新增命令拒绝码）。规则的效果由 `advance` 月内规则阶段自动执行，不需要玩家选择命令。 |

非引擎命令（worker op，见 §8.2）无事件、无预算类。

### 8.2 worker op 与查询（26 op / 11 查询）

- M8 的 19 个 op 全部保留（`create` 增可选 `scenarioId?: string` 与 `modIds?: string[]`——`modIds` 只允许等于所选场景的闭包或省略；不等 → `SCENARIO_MODS_MISMATCH`；`load`/`listStored`/`migrateStored`/`save`/`command`/`advance`/`cancel`/`query`/`export`/`importPortable` 与分支/快照 4 个 op 原样）。
- 新增 7 个 op：

| op | 入参 | 语义 / 拒绝码 |
|---|---|---|
| `validateMod` | `{ base64 }` | 仅校验不落库；返回 `{ ok: true, manifest: 规范化 manifest, packageHash, contentHash, closure, dependencyOrder, sanitizedCount, warnings }` 或 `{ ok:false, code, message }`。码：§8.4 `MOD_*` 全部 |
| `installMod` | `{ base64, fileName? }` | 校验 → 检查全库已装 <16（`MOD_LIMIT`）→ 同 id 已装（`MOD_ALREADY_INSTALLED`，含同哈希；同哈希幂等返回既有记录不算错——决定：同 id 同 `packageHash` → 幂等返回既有记录；同 id 异哈希 → `MOD_ALREADY_INSTALLED`）→ 解析闭包（依赖已在库）→ 计算 `contentHash` → 单事务写 `m9Mods`；失败零写入 |
| `listMods` | — | 返回 `[{ modId, version, mode, manifest, packageHash, packageByteLength, contentHash, enabled, installedAtEpochMs, fileName }]`（按 modId 升序） |
| `removeMod` | `{ modId }` | 被任一 `m9Worlds`/`m9Branches` 的 pin 引用 → `MOD_IN_USE`；不存在 → `MOD_NOT_FOUND`；否则删记录 |
| `setModEnabled` | `{ modId, enabled }` | 停用时被 pin → `MOD_IN_USE`；启用时依赖未满足 → `MOD_DEPENDENCY_MISSING`；写 `enabled` |
| `exportMod` | `{ modId }` | 返回 `{ fileName, base64, sha256, byteLength }`；字节 = 存库原始 `packageBytesBase64`（逐字节相同） |
| `listScenarios` | — | 返回 `[{ scenarioId, labelKey, descriptionKey, iconAssetPath | null, mode, modIds, modClosureReady, baseRules }]`：标准场景（`shinobi-m9:scenario-standard`）+ 每个已启用且闭包可解析的包场景；闭包不满足的场景标 `modClosureReady:false` 并附 `reasonCode`（UI 禁用按钮并显示 zh-CN 原因） |

- 查询（11 种）：M8 的 9 种（6 个 `list_*` + `legends_overview`/`legends_list`/`legends_entry`）原样 + 2 个新查询：
  - `rules_overview`：返回 `{ scenarioId, scenarioLabelKey, baseRules, modClosure: string[], ruleCount, traitDefinitionCount, meterDefinitionCount, firesThisMonth, fireCounts: [{ruleId, labelKey, fires, maxFiresPerWorld}], activeTraits: string[], historyGap }`（只读、payload-free，纯函数由 state+content 构建）。
  - `character_rules { characterId }`：返回 `[{ traitId, labelKey }]` 与 `[{ meterId, labelKey, value, min, max, initial }]`（按 id 升序；未知角色 → 错误结果 `CHARACTER_NOT_FOUND` 沿用 M5 检查器约定）。
- 编辑器不新增 op：沙盒测试由 `m9Editor` 在**主线程内存**调用纯函数 `createM9ScenarioWorld` + `advanceM9Month`（不经 worker，不写存储）；导出包在主线程用 `encodeM9ModPackage`。理由：沙盒 12 月 × 128 角色的纯计算在 Node/浏览器主线程可行（M8 浏览器 12 月推进 ≤ 数秒量级，未实测，列入 R5），避免为编辑器增 worker 生命周期；若实测 > 5 s，回 architect 允许走 worker 内存沙盒（不加存储）。

### 8.3 事件目录与预算重算（照 M8 §9.3 全表重算）

`M9_EVENT_TYPES = [...M8_EVENT_TYPES, 'rule_fired']`（25）；`M9_EVENT_BUDGET_CLASSES = [...M8_EVENT_BUDGET_CLASSES, 'rule_monthly']`（25）；`M9_EVENT_BUDGET_CLASSES_BY_TYPE` = M8 表 + `rule_fired: ['rule_monthly']`；`M9_BUDGET_SOURCE_CLASSES.advance` = M8 的 `advance` 列表 + `rule_monthly`。

**目录语义澄清（C1 实施勘误 `t_1e2b3f57`）**：`M9_EVENT_TYPES` 的 25 条是**预算映射目录条目数**（每类在 `M9_EVENT_BUDGET_CLASSES_BY_TYPE` 中声明允许的预算类）；v9 合法事件域不封闭在这 25 条内，而由 `m9EmittedEventSchema`/`m9ArchiveEventSchema` 的 union 定义（含 frozen M1–M8 旧事件的 format-9 retag）。非目录 v9 事件仍须通过对应旧 strict schema（未知类型、payload 缺字段/额外字段均拒），预算类必须 ∈ 25 个合法预算类；I-30 的标记唯一性/顺序/版本边界仍适用于所有事件。

| 项 | M9 值 | 算式 |
|---|---:|---|
| 预算类 | 25 | M8 24 + `rule_monthly` |
| 事件类型 | 25 | M8 24 + `rule_fired` |
| 新类月上限 | 32 | `M9_RULE_MONTHLY_CAP = M9_MAX_RULE_FIRES_PER_MONTH = 32` |
| 独立类上界总和 | 2,119 | `M8_INDEPENDENT_CLASS_CAP_SUM (2,087) + 32` |
| 遭遇月包络 | 2,114 | `M8_ENCOUNTER_MONTH_ENVELOPE (2,082) + 32` |
| 无遭遇月包络 | 2,097 | `M8_NO_ENCOUNTER_MONTH_ENVELOPE (2,065) + 32` |
| 月硬上限 = 事件窗口上限 | 2,151 | `M9_INDEPENDENT_CLASS_CAP_SUM + 32`（`M9_MAX_EVENTS = M9_MONTH_EVENT_CAP`） |
| 月 0 初始化 / 包络 | 532 / 852 | `M8_MAX_INITIALIZATION_EVENTS (531) + 1 v9 标记`；`532 + 64 × 5` |
| 迁移 | 57 | `M8_MAX_MIGRATION_EVENTS (56) + 1 v9 标记` |
| 迁移源月事件上限 | 2,119 | `M8_MAX_EVENTS` |
| 账本月 / 月 0 / 尾巴 | 548 / 256 / 1,096 | 同 M8 |
| 公共命令执行 / 事件上限 | 64 / 315（月 0 315、遭遇月 310） | 同 M8（`M6_MAX_PUBLIC_COMMAND_*`） |
| `advance` 结果事件上限 | 1,290,600 | `2,151 × 600` |
| `M9_COMMAND_EVENT_CAPS` | 同 M8（10 条） | — |
| RNG 流 | **无新增** | 规则阶段不消费 RNG（I-38） |

`tests/unit/m9Budget.test.ts` 必须重算上表全表，并证明 M8 预算常量与 M9 预算常量逐项相等（除 532/852/57 与新增 32 类/事件项）。

### 8.4 拒绝码与错误码封闭表

- 命令拒绝码：`M9_REJECTION_CODES` = `M8_REJECTION_CODES`（冻结，无新增）。
- 月份失败码：`M9MonthFailureCode` = M8 的 `M8MonthFailureCode`（含 `MONTH_EVENT_BUDGET_EXCEEDED`/`PUBLIC_COMMAND_BUDGET_EXCEEDED`/`INVARIANT_VIOLATION` 等）+ 3 个新码：`RULE_FIRE_LIMIT`、`RULE_EVALUATION_LIMIT`、`RULE_STATE_LIMIT`。
- 存档码：`M9ArchiveErrorCode` = M8 八码（`EXPORT_TOO_LARGE`、`IMPORT_TOO_LARGE`、`IMPORT_INVALID_JSON`、`IMPORT_INVALID_FORMAT`、`IMPORT_INVALID_ARCHIVE`、`IMPORT_INCOMPATIBLE`、`IMPORT_UNSUPPORTED_VERSION`、`IMPORT_CHECKSUM_MISMATCH`）。
- store 码：`M9StoreErrorCode` = M8 的 13 码（`INVALID_IDENTITY`…`SNAPSHOT_CORRUPT`）+ `MOD_IN_USE`、`MOD_MISSING`、`MOD_MANIFEST_PIN_MISMATCH`、`MOD_NOT_FOUND`、`SCENARIO_NOT_FOUND`、`SCENARIO_MODS_MISMATCH`、`SCENARIO_HISTORICAL_UNSUPPORTED`。
- 包/DSL 码（`M9ModErrorCode`，`MOD_*` 封闭表）：

| 码 | 触发 |
|---|---|
| `MOD_TOO_LARGE` | 文件 > 1,048,576 B（解析前） |
| `MOD_INVALID_JSON` / `MOD_UNSUPPORTED_FORMAT` / `MOD_TOO_COMPLEX` | JSON 非法 / format/formatVersion 不符 / 深度/键数/数组超限 |
| `MOD_MANIFEST_INVALID` | manifest 缺/多字段、类型/模式/模式组合不合法（strict zod） |
| `MOD_ID_INVALID` / `MOD_VERSION_INVALID` / `MOD_RANGE_INVALID` | id 语法 / 版本语法 / engine range 闭语法 |
| `MOD_INCOMPATIBLE_ENGINE` | engine 0.11.0 不满足 compatibleEngineRange |
| `MOD_LIMIT` | packs/定义/files/assets/text/deps/conflicts/overrides 超常数，或全库已装 ≥16 |
| `MOD_PACK_ID_MISMATCH` | pack id ≠ manifest id 或 contentPackIds 不符/不排序 |
| `MOD_DEFINITION_CONFLICT` | 重复定义 id（含与基础/其它 mod 命名空间冲突） |
| `MOD_DEFINITION_KIND_UNKNOWN` | 定义 kind 不在 `m9_rule`/`m9_trait`/`m9_meter`/`m9_scenario` 或与 capabilities 不符 |
| `MOD_RULE_INVALID` | 规则字段/界/权重和 ≠ 10000/选择 id 重复/无条件且无效果的选择集/`maxFiresPerWorld` 越界 |
| `MOD_PREDICATE_INVALID` / `MOD_PREDICATE_REFERENCE` | 未知谓词/参数 → 无效；引用不存在（trait/meter/bloodline/knowledge/office/province/artifact） |
| `MOD_EFFECT_INVALID` / `MOD_EFFECT_REFERENCE` | 未知效果/delta 越界 / trait/meter 未定义 |
| `MOD_CAPABILITY_UNKNOWN` / `MOD_CAPABILITY_MISSING` | 未知能力 / 未声明所需能力 |
| `MOD_FILES_MISMATCH` / `MOD_HASH_MISMATCH` | files 清单不等于逻辑文件集合 / sha256 不符 |
| `MOD_ASSET_TYPE` / `MOD_ASSET_INVALID` / `MOD_ASSET_TOO_LARGE` / `MOD_ASSET_LIMIT` / `MOD_ASSET_DIMENSION` / `MOD_ASSET_MISSING` | 非 PNG / 魔数坏 / 单文件超限 / 总数或总字节超限 / 宽高超限 / iconPath 未在资源中 |
| `MOD_TEXT_INVALID` / `MOD_TEXT_TOO_LONG` / `MOD_TEXT_KEY_MISSING` | 空/不可清洗 / 超 512 码点 / `*Key` 或 `nameKey` 不可解析 |
| `MOD_DEPENDENCY_MISSING` / `MOD_DEPENDENCY_VERSION` / `MOD_DEPENDENCY_CYCLE` / `MOD_DEPENDENCY_DEPTH` / `MOD_DEPENDENCY_CLOSURE` | 依赖/版本/环/深度/闭包 |
| `MOD_CONFLICT` | 冲突对同时激活 |
| `MOD_OVERRIDE_FORBIDDEN` / `MOD_OVERRIDE_CONFLICT` / `MOD_OVERRIDE_TARGET_MISSING` | 冻结命名空间或非扩展面 / 同目标双 override / 目标不存在 |
| `MOD_ALREADY_INSTALLED` / `MOD_NOT_FOUND` | 同 id 异哈希已装 / 未装 |
| `MOD_IN_USE` | 停用/删除被任何世界或分支 pin 的 mod |
| `MOD_SCENARIO_INVALID` | `m9_scenario`：`modIds` ≠ 闭包、`baseRules` 与 mode 不符（total-conversion 必须 `exclude`，其它必须 `include`）、`iconPath` 不合规 |
| `MOD_UNRESOLVED_REFERENCE` | 跨 mod 引用不在闭包内 |

码表由 `m9Types.ts`/`m9Package.ts` 单源导出，`tests/unit/m9Contract.test.ts` 断言集合封闭。

## 9. 机械层与 v3 流程义务（决议 15、18）

| 层 | M9 义务 | 归属卡 |
|---|---|---|
| 层 1（见 §2.5） | `rules/**` 与 `modding/**` 导入块、SEED 豁免 `m9WorldCreation.ts`、时钟 owner 加 `m9Store.ts`/`m9App.ts`、ARCHIVE 白名单扩 m9 | C9b |
| 层 2 | `tests/tools/lintRules.test.ts` 正反例（`rules/**` 禁 `core/m*Engine*`/`core/m9*`；`modding/**` 禁 persistence/workers/app/engine；`Math.random`/时钟/`fromSeed`/`Date`；ARCHIVE 公开名 m9；`no-eval`/`no-new-func` 正反例）；死代码检查：新导出须被引用或列入 `tools/dead-code-allowlist.json` + 原因；`npm run lint` 全绿 | C9b + 各卡 |
| 层 3 变异 | `tools/mutation-catalog.ts` 加 `M9_MUTANTS`（**MUT-46..MUT-57，12 条**），`mutation-run.mts` 目录枚举加 `'m9'`，脚本键 `mutation:report:m9` → `artifacts/m9-mutation --min-killed-rate 0.8 --catalog m9`（不进 `check`）。建议锚点：① 谓词 `negate` 忽略 ② 规则遍历逆序 ③ 同分 tie-break 反向 ④ 评分权重 +1 偏移 ⑤ `maxFiresPerWorld` 比较改 `>`（允许 +1 次） ⑥ 月 32 触发上限检查删 ⑦ 步数上限检查删 ⑧ `meter.add` clamp 删 ⑨ 费用资格检查删 ⑩ `rule_fired` 预算类错配/`commandExecutionId` 置 null ⑪ Kahn 环检测删 / 重复 id 检查删 ⑫ override 冻结命名空间检查删 / `packageHash` 比较删。杀率 ≥0.8 | C9b |
| 层 3 golden | 新 `golden-run-m9-standard-24m.json`（进 `npm test`；种子 `m9-golden-standard-1`，标准场景、24 月 `advance`，断言 `rule_fired` 0 条）与 `golden-run-m9-custom-scenario-24m.json`（进 `npm test`；种子 `m9-custom-scenario-1`，fixture 包场景、24 月，断言 ≥1 条 `rule_fired`）；现有 10 份 golden 字节不变；`tools/golden-run.mts`/`golden-run-lib.ts` 只加法式注册 m9 场景（继续用冻结 `m8Engine`/`m7Engine` 跑旧场景） | C9c |
| 层 3 存档 | `gen-compat-fixtures.mts` 产出 `m9-portable-archive.json`（明文 outer v2，月 ≥36）与 `m9-custom-scenario.package.json`（+ PNG/文本/哈希，工具计算）；`compat-expected.json` 每条链加 `hashM9WorldState`（旧值不动）；`m8-portable-archive.json` 作 M8→M9 迁移输入；`tests/tools/m9CompatFixtures.test.ts`；四类存档测试（M8→M9 迁移、旧档加载、损坏导入、中断写入）+ 导出压缩往返 + 上限边界 + mod pin 缺失 | C5c + C9c |
| 层 3 场景/性能 | `tools/m9-scenario-report.mts`（`report:m9:scenarios` → `artifacts/m9-scenarios/<scenario>/`）、`tools/m9-performance-baseline.ts`（`baseline:m9`）、`tools/m9-package-check.mts`（`m9:package-check`：校验 fixture 包与非法矩阵，输出码表）、`tests/performance/m9*.test.ts` | C10 |
| 流程 `m9` 登记 + 预登记 PR + nightly | `tools/v2-gate.ts`：`MILESTONE_EXTRA_CHECK_IDS` 加 `['m9', ['smoke:m5','smoke:m6','smoke:m7','smoke:m8','smoke:m9','smoke:browser']]` ⇒ `requiredCheckIds('m9')` = **13 项**；`CHECK_LABELS['smoke:m9'] = 'M9 浏览器冒烟'`；`m7`=11、`m8`=12、未知仍抛错；`tests/tools/gateV2*.test.ts`/`mergeGate.test.ts`/`evidenceManifest.test.ts`/`ciWorkflow.test.ts` 更新。**预登记规则**（skill v3 + `TESTING.md:31`）：先以独立 **`M8:`** 维护 PR（标题以 `M8:` 开头，含 `m9` 登记行 + `CHECK_LABELS` + 测试更新）合入 `origin/main`，再开 `M9:` 里程碑 PR；该 PR 触及 `tools/**`/`tests/**` → 需 `architect: change-approved` + `manager: gate-change-approved` 两条 PR 评论，并跑 `evidence:manifest -- m8`（m8 12 项已存在）。`.github/workflows/nightly.yml` 加 `mutation:report:m9` 步骤 + 状态/日志捕获；`tools/nightly-gate.ts` `NIGHTLY_REQUIRED_TASKS` 加 `mutation:report:m9`（共 5 项：`golden:run`、`mutation:report`、`mutation:report:m7`、`mutation:report:m8`、`mutation:report:m9`）；`TESTING.md` 同步 `m9` 段。`.github/workflows/**`、`tools/**`、`tests/**`、`package.json`、`eslint.rules.js` 属受保护白名单 → 每张相关 PR 需两条 PR 评论。**main 首次真实 run 核对**（沿用 M8 记录）：M9 合并后核对 `push: main` CI（merge subject 以 `M9:` 开头）与含 `mutation:report:m9` 的 nightly run，记录 run id/head/artifact/`ok`/tasks；不得把 M8 的 ops-observation 当 M9 证据 | C9a（+ C9b 的 `mutation:report:m9` 键） |
| 性能 D33 | `baseline:m9` vs 同机同日 `baseline:m8`：月 tick p50 ≤ 1.5× 通过、> 2.0× 失败、其间为已披露偏差；`baseline:m9` 报 p50/p95/p99、样本数、设备/运行时、内存、存储字节、`archiveValidated`、invariant failures，并按 M9 特性记录：规则阶段每月耗时（0 规则 / fixture 场景 / 32 触发上限）、包校验耗时（1 KiB 与 ~1 MiB）、依赖解析耗时（8 包）、场景世界创建耗时、`rule_fired` 计数、`m9Mods` 存储字节 | C10 |
| 卡片机械义务 | 每张 PR 触及 `tests/**`/`tools/**`/`package.json`/`eslint.rules.js` 时先读 `TESTING.md:37-49` 并请两条批准评论；`tests/tools/docsInventory.test.ts:20,57` 与 `tools/check-docs.ts:54-56,70` 由 C0 独占改；`package.json` 键按卡独占（C8 `smoke:m9`、C9b `mutation:report:m9`、C10 `report:m9:scenarios`/`baseline:m9`/`m9:package-check`）串行合并；`tools/v2-gate.ts`/`nightly-gate.ts`/`nightly.yml` 只归 C9a | 各卡 |

**CI 时间**：`.github/workflows/ci.yml:15` `timeout-minutes: 360`（6h 硬上限），M8 实测 `test` ≈ 3h。C10/C11 必须记录 M9 新增测试后的 `test` 时长；新增测试须写显式 timeout（先例 M8 C12e 的 per-test timeout），若预计逼近 6h 回 architect（可能选项：合并重复用例、降低 `numRuns` 但**不得降**——保护检查要求 `numRuns` 不降，所以只能减少用例数或优化时长）。

## 10. 决定记录（D46–D50）与 docs-sync 计划

### 10.1 D 行原文（可直接粘贴进 `DECISIONS.md` 表末，D45 之后）

```
| D46 | M9 versioning, schema 11 and package store | A | M9 engine `0.11.0`, schema `11`, event format `9`, content pack `shinobi-m9@1.0.0`, durable header and nested portable history format `8`, outer portable envelope `2` (gzip-compressed or plain UTF-8 JSON; readers accept both). M8→M9 and the M0–M8→M9 chains are routine upgrades following the M7→M8 precedent and add exactly one v9 `world_upgraded` marker; migrated worlds carry no mods. Schema 11 adds exactly one state slice `rules` (trait sets, meters, rule fire counts) to the schema-10 key set; the `origin` union adds `scenario:<packId>/<definitionName>`; no frozen M0–M8 slice is modified. IndexedDB moves to `shinobi-chronicles-m9` version 1 with stores `m9Worlds`, `m9Checkpoints`, `m9Quarantine`, `m9Snapshots`, `m9Branches` (same `worldKey` = `<worldId>#<branchId>` contract as M8) and `m9Mods` (keyPath `modId`). Portable limits stay 16,777,216 bytes per file and 67,108,864 bytes per decoded document; D32 capacity 512 records / 128 living, currency conservation 144 and the population invariant sum population + casualtiesTotal = 6,000 are unchanged. D01–D45 otherwise unchanged. |
| D47 | M9 declarative rule DSL and bounded evaluation | A | Rules are declarative content definitions of kind `m9_rule` in namespaced packs; the DSL is a closed vocabulary: 15 whitelisted predicates (`character.living`, `character.controlled`, `character.ageMonths`, `character.hasTrait`, `character.hasBloodline`, `character.carriesKnowledge`, `character.holdsArtifact`, `character.holdsOffice`, `character.skillXp`, `character.meter`, `character.hasAwakened`, `character.inProvince`, `world.monthIndex`, `world.traitCount`, `rule.fires`, each optionally negated), 3 whitelisted effects (`trait.add`, `trait.remove`, `meter.add`) and 4 explicit capabilities (`read:frozen`, `write:traits`, `write:meters`, `emit:events`); there is no arbitrary JavaScript, no `eval` or `new Function`, no network, no filesystem, no clock and no new RNG stream. Each rule is a trigger (`monthly` or one of the closed event types `character_born`, `character_died`, `controlled_character_changed`, `breakthrough_achieved`, `historical_start_selected`), up to 8 conditions, up to 4 choices with integer weights summing to 10,000, optional meter costs and up to 4 effects, 1..1000 fires per world, and fires at most once per rule per character per month. Evaluation is deterministic and bounded: rules sorted by stable id, living characters sorted by stable id, integer arithmetic only with safe-integer guards, at most 64 active rules, 8 traits and 8 meters per character (meter bounds 0..1,000), 32 fires per world month and 65,664 rule steps per month (64 rules × 128 living × 8 conditions + 32 fires × 4 effects); exceeding a bound rejects the month atomically with `RULE_FIRE_LIMIT`, `RULE_EVALUATION_LIMIT` or `RULE_STATE_LIMIT`. NPC choice evaluation uses the same closed integer utility contract as the M1 selector (factors 0..10000 times weights summing to 10,000, score = sum of floor(factor × weight / 10,000), highest score wins, ties broken by ascending `choiceId` with no RNG): factors are `needBP` (meter headroom) and `costBP` (cost burden), and the chosen score is recorded in the `rule_fired` event payload. The DSL adds exactly one event type `rule_fired` and one budget class `rule_monthly` (cap 32 events per month): 25 budget classes and 25 event types in total; independent class cap sum 2,119, encounter envelope 2,114, no-encounter envelope 2,097, month hard cap 2,151, month-zero initialization 532 and envelope 852, migration 57, migration source month 2,119, ledger 548/256/1,096, public commands 64 executions and 315/315/310 caps, advance result cap 1,290,600; the 10 public commands and their rejection codes are unchanged. The rule stage runs after the frozen M7 stages and before the M9 finalize step, writes only the `rules` slice and appends `rule_fired` events, and never mutates a frozen M0–M8 slice. D01–D46 otherwise unchanged. |
| D48 | M9 mod packages, dependency resolution and mod manager | A | A mod package is a single UTF-8 JSON document (format `shinobi-mod`, formatVersion `1`, at most 1,048,576 bytes) with a strict manifest (id, version, mode content/scenario/total-conversion, compatibleEngineRange, dependencies, conflicts, contentPackIds, capabilities, files with paths and sha256 hashes, text entries, optional PNG assets) and up to 4 content packs with at most 128 definitions, 64 files, 16 dependencies, 16 conflicts, 8 overrides, 16 assets (each ≤ 65,536 bytes, PNG only, total ≤ 524,288 bytes) and 128 text entries (each ≤ 512 characters). Definition ids and pack ids follow the existing namespaced registry grammar; duplicate ids, unknown kinds, unknown predicates or effects, capability escalation, hash mismatches, oversized or over-complex input, unsupported asset types, control or bidi characters and invalid localization keys are rejected with explicit `MOD_*` codes and zero storage writes. Dependencies are resolved by a deterministic Kahn topological sort with a min-id tie-break; cycles, missing dependencies, version errors, conflicts, depth beyond 6 and closures beyond 8 mods are rejected; at most 16 mods may be installed. Overrides are explicit, namespace-scoped and only allowed on M9 extension kinds owned by other mods (the frozen namespaces `core` and `shinobi-m1`..`shinobi-m9` can never be overridden); two overrides of the same target are rejected. A campaign pins its content manifest hash: every world record loads only when every pack id, version and hash in its pinned manifest is reconstructible from the base packs plus installed mods, otherwise loading fails with `MOD_MISSING` or `MOD_MANIFEST_PIN_MISMATCH`; `removeMod` and `setModEnabled(false)` are refused with `MOD_IN_USE` while any stored world (any branch) pins the mod, so a world whose active definitions would disappear is rejected rather than silently migrated. The mod manager is the worker operations `validateMod`, `installMod`, `listMods`, `removeMod`, `setModEnabled`, `exportMod` and `listScenarios`, backed by the `m9Mods` store; `exportMod` re-emits the stored original package bytes so a round trip is byte-identical. D01–D47 otherwise unchanged. |
| D49 | M9 visual editors, total conversions and custom scenarios | A | Visual editors reuse the existing developer inspectors (character, bloodline, technique, event, institution and world) as read-only content browsers and add structured forms for authoring M9 extension content only: custom scenarios (`m9_scenario`), rules (`m9_rule`), traits (`m9_trait`), meters (`m9_meter`) and package text. Editors preview the resolved rule or scenario in zh-CN, validate with the same package validator used by install, test in an isolated in-memory sandbox world (fixed seed `m9-editor-sandbox-1`, 12 months, no storage writes) and export a package whose hashes and manifest are computed by the packager. A total conversion is a package with mode `total-conversion`: it supplies its own scenario, rules, traits, meters, text and namespaced content and excludes the base M9 rule pack for its worlds (`baseRules: 'exclude'`), but it does not replace frozen M0–M8 content packs, frozen content definitions or engine mechanics; the standard scenario (`shinobi-m9:scenario-standard`, `baseRules: 'include'`, no mods) keeps the M8 game behaviour. A custom scenario is a `m9_scenario` definition naming its mod closure (1..8 mods), its text and optional icon; creating a world from a scenario pins the closure's content manifest and gives origin `scenario:<packId>/<definitionName>`; custom scenarios do not support the historical-start menu (`SCENARIO_HISTORICAL_UNSUPPORTED`). Community sharing, cloud distribution, package signing and editing of frozen M0–M8 content stay out of M9. D01–D48 otherwise unchanged. |
| D50 | M9 compatibility, security tests and milestone closure | A | M9 keeps every M0–M8 golden snapshot and compatibility fixture byte-identical, adds M9 canaries (`m9-portable-archive.json`, `golden-run-m9-standard-24m.json`, `golden-run-m9-custom-scenario-24m.json`) and records `hashM9WorldState` in `compat-expected.json` without changing earlier values. Frozen M0–M8 readers reject M9 archives (schema 11 / format 9 / durable history 8); M9 readers reject schema ≤10 except through the frozen migration wrappers and reject higher formats. Security tests cover malformed packages, dependency cycles and conflicts, capability escalation, oversized and over-nested inputs, sanitization, missing mods on load and import, tampered hashes and pin mismatches. The mechanical layer registers `requiredCheckIds('m9')` = 13 checks (seven base plus `smoke:m5`, `smoke:m6`, `smoke:m7`, `smoke:m8`, `smoke:m9`, `smoke:browser`) through a separate `M8:` pre-registration PR merged to main before the `M9:` milestone PR, adds 12 M9 mutants (MUT-46..MUT-57, kill rate ≥ 0.8), the `mutation:report:m9` nightly task (five required nightly tasks), and keeps the protected whitelist, PAUSE switch, gate:merge, architect checkpoint and master-reviewer second review unchanged. `OPEN_QUESTIONS.md` Mods row is closed by this design with follow-ups recorded as backlog; M9 is the last ROADMAP milestone and final delivery sign-off remains with the Director. D01–D49 otherwise unchanged. |
```

### 10.2 硬编码计数同步（七处，同一张 C0 卡一起改；45 → 50）

已在 `f254e5b` 本 worktree 实读核对：

| 文件:行 | 现状 | 改为 |
|---|---|---|
| `DECISIONS.md` 表末（`:49` 之后、`:51` 之前） | D01–D45 | 追加 D46–D50（50 行） |
| `DECISIONS.md:51` | 「validates exactly 45 table rows」 | 「50 table rows」 |
| `tools/check-docs.ts:54` | `decisionIds.length !== 45 \|\| new Set(decisionIds).size !== 45` | 两处 `50` |
| `tools/check-docs.ts:55` | `expected 45 unique decision rows` | `expected 50 …` |
| `tools/check-docs.ts:70` | `45 decisions` | `50 decisions` |
| `tests/tools/docsInventory.test.ts:20` | `Array.from({ length: 45 }, …)` | `length: 50` |
| `tests/tools/docsInventory.test.ts:57` | `…3 Markdown files, 45 decisions…` | `…50 decisions…` |

C0 落地后 `npm run docs:check` 期望输出 `docs:check passed (52 Markdown files, 50 decisions, local links, README scripts)`（50 + `docs/M9_DESIGN.md` + `docs/M9_TEST_PLAN.md`）。注：`tools/check-docs.ts:26` 的 Markdown 计数是动态（排除 `artifacts/`），只有 D-row 数硬编码；根目录不得留未跟踪的 `.worktrees/` 嵌套副本（M8-MAINT F2 裁定指出会触发 duplicate 失败，C0 在干净 worktree 跑）。

### 10.3 C0 docs-sync 同时要改的文本

- **`OPEN_QUESTIONS.md:48`（Mods）** → 替换为：
  `| Mods | Resolved by the M9 design: declarative rule DSL with 15 whitelisted predicates, 3 effects, 4 capabilities and bounded deterministic evaluation; single-file mod packages with strict manifest, deterministic dependency order, explicit namespace-scoped overrides, campaign manifest pinning and removal rejection; visual editors (inspector reuse plus structured scenario/rule authoring, sandbox test, package export); total conversions replace M9 supported content and rules only, not frozen M0–M8 content or engine mechanics (<M9 design link>) | Resolved in the M9 design |`
  > `<M9 design link>` 是占位：C0 在 `OPEN_QUESTIONS.md` 写成相对仓库根的合法本地链接，链接文字 `M9 design`、目标 `docs/M9_DESIGN.md`（在 `OPEN_QUESTIONS.md` 中可解析；本设计文档内不得直写 `](docs/...)`，否则 `tools/check-docs.ts` 按相对 `docs/` 解析成断链）。
- **新增 backlog 行（插在 `:48` 之后、`:49` Cloud 之前）**：
  `| Mod community sharing | Distributing, signing/trusting and updating mod packages beyond local files is deliberately out of M9; packages are unsigned local single JSON documents (architect, M9 design) | Backlog (after M9) |`
  `| Total conversion of frozen content | Replacing frozen M0–M8 content packs or engine mechanics inside a total conversion is out of M9: total conversions replace the M9 supported content and rule surface only, because frozen validators and every M8 save pin those pack hashes | Backlog (architect, M9 design; would need a new content-generation contract) |`
  `| Package scripting | Mod packages are declarative only; there is no script escape hatch, no network and no filesystem access by design (M9 design D47/D48) | Not planned |`
- **`DATA_SCHEMA.md` 末尾**追加「## M9 schema 11」：版本表（engine `0.11.0`、schema `11`、format `9`、content pack `shinobi-m9@1.0.0`、durable/portable `8`、outer `2`、IndexedDB `shinobi-chronicles-m9` v1 六 store 含 `m9Mods`、`worldKey` 键、分支/快照/checkpoint/标签上限 4/4/3/40）+ 一行「状态形状 = schema 10 键集合 + 唯一新切片 `rules`（`traitIdsByCharacterId`/`metersByCharacterId`/`ruleFireCounts`）；`origin` 联合加 `scenario:<packId>/<defName>`；新增 1 事件 `rule_fired`（`rule_monthly` 类）与 1 预算类；I-29..I-33 见设计 §4.2」+ 一句迁移（M8→M9 + M0…M8 链 + v9 标记 + 迁移 ≤57 事件 + 迁移世界 `rules` 为空）+ 两个合法本地链接（相对仓库根 `docs/M9_DESIGN.md` 与 `docs/M9_TEST_PLAN.md`；链接文字 `M9 design` 与 `M9 test plan`）。
- **`ROADMAP.md`**：`M8` 行改为「Merged 2026-12-24 (PR #9); see the <M8 design link>, <M8 test plan link> and <M8 QA report link>.」——即在 `ROADMAP.md` 中写三个仓库根相对链接（链接文字 `M8 design`、`test plan`、`QA report`，目标分别是 `docs/M8_DESIGN.md`、`docs/M8_TEST_PLAN.md`、`docs/M8_QA_REPORT.md`）；`M9` 行改为「In progress (2026-12-24, design recorded in the <M9 design link>); Declarative rules, mod manager, visual editors, total conversions — Validated package loading; compatibility and security tests; custom scenario playable」（链接文字 `M9 design`、目标 `docs/M9_DESIGN.md`；原验收门文字保留）。这些链接由 C0 在 `ROADMAP.md` 内写成仓库根相对路径；本设计文档内**不得**出现字面的方括号加括号链接形式（`tools/check-docs.ts` 会把整段文字按相对 `docs/` 解析成断链）。
- **`STATUS.md`** 追加 M9 条目（冻结契约 + D46–D50 + 「设计冻结，实现未开始」）；**`CHANGELOG.md`** 追加 M9 设计条目。
- C0 不得改 `docs/M7_*`、`docs/M8_*`、`artifacts/**`、`src/**`、`tests/**` 其它文件、`tools/**` 其它文件。

## 11. 拆卡建议与每卡证据（给 M9-B）

类型取并集：规则/数值/存档/UI/美术/流程。每张 coder 卡都有独立 reviewer 子卡（只读）；属性测试先红后绿；`npm run check` 是每卡底线。命名是规划名，M9-B 可调编号；**不得合并跨所有权文件**。契约先行：C1 独立 APPROVE 后**当天** `--no-ff` 合入 `wt/m9-integration` 并落 `tests/unit/m9Contract.test.ts`；此后每张 C 卡必跑门包含该 contract test，且从**最新 `wt/m9-integration` HEAD** 开分支；APPROVE 当天合入 + 跑 `npm run typecheck && npm run lint && npm test` 快检。并发上限 coder ≤2 / reviewer ≤2 / 全局 ≤3。

| 规划卡 | 标题 | 类型 | lane / owns（独占） / forbidden | 验证命令 | 依赖 |
|---|---|---|---|---|---|
| C0 | docs-sync：M9 设计/测试计划落盘 + D46–D50 + 计数 45→50 + OPEN_QUESTIONS/DATA_SCHEMA/ROADMAP/STATUS/CHANGELOG | 规则（文档） | lane `docs-core`；owns `docs/M9_DESIGN.md`, `docs/M9_TEST_PLAN.md`, `DECISIONS.md`, `tools/check-docs.ts`, `tests/tools/docsInventory.test.ts`, `OPEN_QUESTIONS.md`, `DATA_SCHEMA.md`, `ROADMAP.md`, `STATUS.md`, `CHANGELOG.md`；forbidden 其它全部（`src/**`, `tests/**` 其它, `tools/**` 其它, `artifacts/**`, `docs/M7_*`, `docs/M8_*`） | `npm run docs:check`；`npx vitest run tests/tools/docsInventory.test.ts --maxWorkers=1` | 无（最先合并） |
| F1 | M8-MAINT-F1 执行（`t_f65bf5e0` 评论 #605）：C10 原件逐字节归档到 `artifacts/m8-scenarios/...`、`artifacts/m8/baseline/...`、`artifacts/m8/c10-archive/{README.md,SHA256SUMS,logs/}` + `docs/M8_TEST_PLAN.md` AC-07/P-11 归档补记 | 流程（文档/证据） | lane `m8-maint`；owns 评论 #605 列出的确切 artifacts 路径、`artifacts/m8/c10-archive/**`、`docs/M8_TEST_PLAN.md`；forbidden 其余全部（`src/**`、`tools/**`、`tests/**`、`DECISIONS.md`、golden、其它 QA 证据） | `cmp` 逐文件、`shasum -a 256 -c`、`jq -e .`、`gzip -t`、`npm run docs:check`、`CHROME_PATH=... npm run check` | 无（与 C0 并行，文件不重叠；F2 依赖它） |
| F2 | M8-MAINT-F2 执行（`t_735c9663` 评论 #606）：`docs/M8_TEST_PLAN.md` 67 行三态回填（整行合取；保守 37 passed / 1 N-A / 29 unverified） | 流程（文档） | lane `m8-maint`；owns `docs/M8_TEST_PLAN.md`；forbidden 其余全部 | `npm run docs:check`；`npx vitest run tests/tools/docsInventory.test.ts --maxWorkers=1` | F1（同改该文件，串行） |
| F3 | M8-MAINT-F3 执行（`t_9f38fc8d` 评论 #607）：`docs/M8_QA_REPORT.md` 与 `docs/M8_PLAYTEST.md` 追加日期勘误（gzip 1 B 差 = `exportedAtEpochMs` 字段差，非 gzip 元数据） | 流程（文档） | lane `m8-maint`；owns `docs/M8_QA_REPORT.md`, `docs/M8_PLAYTEST.md`；forbidden 其余全部（尤其历史 `artifacts/m8-playtest-2026-12-23/**`、`docs/M8_TEST_PLAN.md`、`DECISIONS.md`） | `npm run docs:check`；复跑评论 #607 的 gzip/wc/jq/diff | 无（与 F1/F2 文件不重叠；建议 F1 归档合入后引用持久路径） |
| C1 | 契约冻结：`m9Types/Budget/Commands/State/Content` + `rules/types.ts` + `tests/unit/m9{Contract,Budget,State,Content}.test.ts` | 规则+存档 | lane `contract`；owns `src/simulation/core/m9{Types,Budget,Commands,State,Content}.ts`, `src/simulation/rules/types.ts`, `tests/unit/m9{Contract,Budget,State,Content}.test.ts`；forbidden 其它全部（尤其 `m8Types.ts`/`monthCore.ts`/`registry.ts`） | focused vitest + `npm run check`；contract test 独立 APPROVE 后当天合入 + 快检 | C0 |
| C2 | 规则 DSL 纯模块：`rules/{validate,score,evaluate,effects,monthly}.ts` + 属性/负例测试 | 规则 | lane `rules`；owns `src/simulation/rules/{validate,score,evaluate,effects,monthly}.ts`, `tests/unit/rules/**.test.ts`；forbidden `src/simulation/core/**` 全部（只 import `rules/types.ts` 与以参数注入的投影） | focused vitest + `npm run lint` + `npm run check` | C1 |
| C3 | 引擎：`m9Engine.ts`（10 命令 + 月度/finalize + 规则阶段接线）、`m9ReplayParity` | 规则 | lane `rules`；owns `src/simulation/core/m9Engine.ts`, `tests/integration/m9{Engine,Commands,Property,Determinism,ReplayParity}.test.ts`；forbidden `monthCore.ts`, `m7*`, `m8*`, `m9WorldCreation.ts`, `m9Queries.ts` | focused vitest（含 `tests/unit/m9Contract.test.ts`）+ `npm run check` | C2 |
| C4 | 世界创建与查询：`m9WorldCreation.ts`（标准/场景自举、`upgradeM8StateToM9`、前史）、`m9Queries.ts`（`rules_overview`/`character_rules`） | 规则+存档 | lane `rules`；owns `src/simulation/core/m9WorldCreation.ts`, `src/simulation/core/m9Queries.ts`, `tests/unit/m9WorldCreation.test.ts`, `tests/integration/m9Scenario*.test.ts`；forbidden `m9Engine.ts`, `rules/**`（只 import） | focused vitest + `npm run check` | C3 |
| C5a | 包格式：`src/modding/m9Package.ts`（schema/manifest/哈希/清洗/守卫/码表）+ 单元/属性/负例 | 存档 | lane `modding`；owns `src/modding/m9Package.ts`, `tests/unit/m9Package*.test.ts`；forbidden `src/simulation/**` 除 `core/registry` 与 `rules/types`、`src/persistence/**` | focused vitest + `npm run check` | C1 |
| C5b | 依赖解析与 registry 构建：`src/modding/m9ModResolution.ts` + 单元/属性 | 规则 | lane `modding`；owns `src/modding/m9ModResolution.ts`, `tests/unit/m9ModResolution*.test.ts`；forbidden `m9Package.ts`, `src/persistence/**` | focused vitest + `npm run check` | C5a |
| C5c | 持久层：`m9Archive.ts`、`m9Migration.ts`、`m9Store.ts`（六 store、`m9Mods`、pin 检查、分支/快照/checkpoint/删除、导入/迁移）+ 四类存档测试 | 存档 | lane `modding`；owns `src/persistence/{m9Archive,m9Migration,m9Store}.ts`, `tests/persistence/m9*.test.ts`；forbidden `m8Archive.ts`, `m8Store.ts`, `m7Store.ts` | focused vitest + `npm run check` | C1、C4、C5b |
| C6 | worker：`m9{Protocol,EngineService,EngineClient,EngineWorker}.ts`（26 op / 11 查询） | 规则+存档 | lane `worker-ui`；owns `src/workers/m9*.ts`, `tests/workers/m9*.test.ts`；forbidden `m8*.ts` worker、`src/persistence/**`、`src/simulation/**` | focused vitest + `npm run check` | C5c |
| C7 | UI：`m9{App,View,Localization}.ts` + `m9Editor.ts` + `main.ts` 接线（「扩展」页签：mods/scenarios/编辑器/沙盒） | UI | lane `worker-ui`；owns `src/app/{m9App,m9View,m9Localization,m9Editor}.ts`, `src/app/main.ts`, `tests/app/m9*.test.ts`；forbidden `m8App.ts`, `m8View.ts`, `m8Localization.ts`, `m7*` app | focused vitest + `npm run check`；reviewer 真浏览器截图 | C6 |
| C8 | `smoke:m9` 浏览器冒烟 + `package.json` 键 `smoke:m9` + 测试 | UI | lane `worker-ui`；owns `tools/m9-browser-smoke.mts`, `tests/tools/m9BrowserSmoke.test.ts`, `package.json`（仅 `smoke:m9` 键）；forbidden 其它 | `CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run smoke:m9` | C7 |
| C9a | 流程：`v2-gate` m9 登记（13 项）+ gate 测试 + nightly 加 `mutation:report:m9`（5 任务）+ `TESTING.md` m9 段 + **`M8:` 预登记维护 PR** | 流程 | lane `flow`；owns `tools/v2-gate.ts`, `tools/nightly-gate.ts`, `tools/merge-gate.mts`（仅必要适配）, `.github/workflows/nightly.yml`, `tests/tools/gateV2*.test.ts`, `mergeGate.test.ts`, `nightlyGate.test.ts`, `tests/tools/ciWorkflow.test.ts`, `TESTING.md`；forbidden `tools/golden-run*`, `tools/mutation-*`, `eslint.rules.js`, `package.json`；**受保护白名单 → PR 双评论** | focused vitest + `npm run check`；预登记 PR CI（标题 `M8:`） | C0；`mutation:report:m9` 键（C9b） |
| C9b | 机械层：lint 块（`rules/**`、`modding/**`、SEED、时钟 owner、ARCHIVE m9）、`lintRules.test.ts`、`M9_MUTANTS` MUT-46..57、`mutation-run` `'m9'`、`package.json` `mutation:report:m9`、死代码豁免 | 流程 | lane `mech`；owns `eslint.rules.js`, `tests/tools/lintRules.test.ts`, `tools/mutation-catalog.ts`, `tools/mutation-run.mts`, `tests/tools/mutation*.test.ts`, `tools/dead-code-allowlist.json`, `package.json`（仅 `mutation:report:m9`）；forbidden 其它；**受保护白名单 → PR 双评论** | `npm run lint`、`npm run mutation:report:m9`、`npm test` | C2、C3、C4、C5c |
| C9c | 机械层 golden/compat：`golden-run` m9 注册与两份 m9 golden、`gen-compat-fixtures` m9、`m9-portable-archive.json`、`m9-custom-scenario.package.json`、`compat-expected.json` 加 `hashM9WorldState`、`m9CompatFixtures.test.ts` | 流程 | lane `mech`；owns `tools/golden-run.mts`, `tools/golden-run-lib.ts`, `tests/integration/golden-run*.test.ts`, `tests/fixtures/golden-run-m9-*.json`, `tools/gen-compat-fixtures.mts`, `tests/tools/m9CompatFixtures.test.ts`, `tests/fixtures/m9-portable-archive.json`, `tests/fixtures/m9-custom-scenario.package.json`, `tests/fixtures/compat-expected.json`；forbidden `package.json`、`eslint.rules.js`；**受保护白名单 → PR 双评论** | `npm run golden:run`、`npm test`、`npx tsx tools/gen-compat-fixtures.mts` | C4、C5c（与 C9b 串行，避免同时改 `tests/fixtures`/`package.json` 邻近冲突） |
| C10 | 场景与性能：`tools/m9-scenario-report.mts`、`m9-performance-baseline.ts`、`m9-package-check.mts` + `package.json` 三键 + `tests/performance/m9*.test.ts` + 报告 | 数值 | lane `scenarios`；owns `tools/m9-*.{mts,ts}`, `tests/performance/m9*.test.ts`, `package.json`（仅 `report:m9:scenarios`, `baseline:m9`, `m9:package-check`）；forbidden `tools/golden-run*`, `tools/m8-*`；**`package.json` 受保护 → PR 双评论** | `npm run report:m9:scenarios`、`npm run baseline:m9`（+ 同日 `baseline:m8`）、`npm run m9:package-check` | C4、C5c、C8（`smoke:m9` 键存在以便 v2-gate 名单一致；非硬依赖） |
| C11 | 验收：reviewer 真浏览器 playtest（安装包→场景世界→规则事件→trait/meter→存读→导出导入→编辑器校验/沙盒/导出→pin 拒绝）+ `docs/M9_PLAYTEST.md`/`docs/M9_QA_REPORT.md` + `artifacts/m9-playtest-<date>/` | 美术（目视）/UI | lane `acceptance`；owns `docs/M9_PLAYTEST.md`, `docs/M9_QA_REPORT.md`, `artifacts/m9-playtest-<date>/`；forbidden 其余全部 | 测试计划 M9-AC/M9-T/M9-P 全表；`npm run smoke:m9`；`artifacts/m9-scenarios/custom-scenario-24m/` 包与报告供浏览器安装 | C8、C9c、C10 |
| C12 | 集成与闸门（orchestrator）：合 `wt/m9-integration` → `npm run check` → push + `M9:` PR → CI `evidence:manifest -- m9` → `gate:merge -- m9 <PR>` → architect checkpoint → master-reviewer → 合并 → 最终交付摘要报 assistant（不自行宣称最终验收通过） | — | 集成分支、PR | 见 M9-B 卡 | 全部 |

**碰撞热点（必须写进各卡正文）**
- `package.json`：键 `smoke:m9`（C8）、`mutation:report:m9`（C9b）、`report:m9:scenarios`/`baseline:m9`/`m9:package-check`（C10）——串行合并或由集成卡解冲突；同一时刻只有一张在途卡改 `package.json`。
- 契约模块：`src/simulation/core/m9{Types,Budget,Commands,State,Content}.ts` 与 `src/simulation/rules/types.ts` 只归 C1（合并后其它卡只 import，不改；需改回 architect）。`monthCore.ts`、`m7*`、`m8*`、`registry.ts`、`archive.ts`、`worldLock.ts` **一律不改**。
- `src/simulation/rules/**`（除 `types.ts` 归 C1）只归 C2；C3 只 import `rules/monthly.ts`；C2 不 import `core/m9*`。
- `src/modding/m9Package.ts` 只归 C5a；`m9ModResolution.ts` 只归 C5b（modding lane 串行 C5a→C5b→C5c）；`src/persistence/m9*` 只归 C5c；`m8Archive.ts`/`m8Store.ts`/`m7Store.ts` 不改。
- `src/app/main.ts`、`src/app/m9*.ts` 只归 C7；`m8App.ts`/`m8View.ts`/`m8Localization.ts`/`m7*` app 不改。
- 工具/夹具：`tools/v2-gate.ts`/`nightly-gate.ts`/`merge-gate.mts`/`.github/workflows/**`/`TESTING.md` 只归 C9a；`eslint.rules.js`/`tools/mutation-*`/`tests/tools/lintRules.test.ts` 只归 C9b；`tools/golden-run*`/`tools/gen-compat-fixtures.mts`/`tests/fixtures/{golden-run-*,m9-*,compat-expected.json}` 只归 C9c；`tools/m9-*` 只归 C10。**这些路径全在保护白名单 → 每张 PR 需独立 `architect: change-approved`（绑定该 head）+ `manager: gate-change-approved` 两条 PR 评论。**
- `DECISIONS.md`、`tools/check-docs.ts`、`tests/tools/docsInventory.test.ts` 只归 C0。
- `docs/M8_TEST_PLAN.md` 只归 F1/F2（串行）；`docs/M8_QA_REPORT.md`/`docs/M8_PLAYTEST.md` 只归 F3；M9 其它卡不得触碰；F1/F2/F3 的 artifacts 路径（`artifacts/m8-scenarios/**`、`artifacts/m8/baseline/**`、`artifacts/m8/c10-archive/**`）只归 F1。

**并行 lane 波次**
- 波 1（串行地基）：C0 → C1（C1 独立 APPROVE 当天合入基线 + 落 contract tests）。F1/F2/F3 可自波 1 起在 `m8-maint` lane 串行跑。
- 波 2（并行试验，最多 2 个 coder 同时）：`rules` lane 的 C2、`modding` lane 的 C5a、`flow` lane 的 C9a 准备（依赖 C9b 键，可后置）；彼此文件不相交；每张 APPROVE 当天合入并把新 HEAD `git merge` 进其它在途 lane 分支。
- 波 3：C3 → C4（rules lane 串行）；C5b → C5c（modding lane 串行）；C5c 之后 C6 → C7 → C8（worker-ui lane 串行）。
- 波 4：C9b → C9c（mech lane 串行）→ C9a 预登记 PR；C10（scenarios lane，依赖 C4/C5c/C8）。
- 波 5：C11 验收 → C12 集成（`M8:` 预登记 PR 已合入 `origin/main` 后才开 `M9:` 里程碑 PR）。
- 度量（记 M9 goal 卡评论）：合并冲突率、一次过 reviewer 比例、CI 等待时间；若冲突率 > 20% 或一次过比例 < 50%，停止并行回到单线并报 architect。

**每类卡的证据要求（v2 模板）**

| 类型 | 必须证据 |
|---|---|
| 规则（C1/C2/C3/C4/C5b） | 不变量 fast-check 属性先红后绿（I-29..I-38 归属项）；负例被拒且原因命中 `[I-xx]` 或 `MOD_*`；C2 含谓词/效果/评分/有界/无 RNG/只写 `rules` 的属性；C3 含 M8-vs-M9 月事件对照（I-34）与确定性哈希；`npm run check` |
| 存档（C4/C5a/C5c/C6） | 四类存档测试（M8→M9 迁移、旧档加载、损坏导入、中断写入）+ 导出压缩往返（gzip/明文）+ 上限边界（16 MiB/64 MiB 与包 1 MiB 的 cap/cap+1）+ 分支/快照属性（M8 I-23..I-26 回归）+ pin/缺失/停用拒绝（I-39）+ 包往返（I-36）+ `npm run check` |
| 数值（C10） | `baseline:m8` vs `baseline:m9` 同机同日报告（p50/p95/p99、样本数、设备/运行时、内存、存储字节、`archiveValidated`、invariant 0）+ 特性计时（规则阶段 0/fixture/上限、包校验 1 KiB/~1 MiB、依赖解析 8 包、场景创建）+ `report:m9:scenarios` 各场景报告 + `m9:package-check` 码表 + `npm run check` |
| UI（C7/C8/C11） | reviewer 真浏览器截图（桌面 1280×900 + 390×844 + 键盘）+ `smoke:m9`（`stagedImportUsed` 如实记录）+ zh-CN 键齐全测试 + 无原始 ID + 无水平溢出 + `npm run check` |
| 流程（C9a/C9b/C9c/F1/F2/F3） | 先 RED 后 GREEN 的属性/回归测试；保护白名单双评论；`mutation:report:m9` ≥0.8 报告；`golden:run` 全通过且旧 10 份不变；compat 新键吻合且旧值不变；预登记 PR 合并后 `nightly`/`push: main` 真实 run 记录（不编造）；docs 补记保留历史原文 |
| 美术/目视（C11） | 截图清单与 `vision_analyze` 目视核对（mods 列表、场景列表、自定义场景世界、规则历史条目、角色 trait/meter 检查器、编辑器预览/校验/沙盒/导出、pin 拒绝提示）；报告与证据目录一致 |

## 12. 明确不做与风险/未验证清单

**明确不做**：云端/账号/服务器/联机/同步合并/社区分享/包下载；包签名/信任链/自动更新；任意 JS、`eval`/`new Function`、网络、文件系统、时钟、新 RNG 流；zip/tar 归档与包内二进制（仅 PNG 资源）；递归/嵌套规则、跨世界规则、玩家手动选择命令；规则改写冻结 M0–M8 切片；替换冻结 M0–M8 内容包/定义或引擎机制；编辑冻结内容的 CRUD 编辑器；撤销栈/协作/云保存；多总转换叠加；M10；修改任何 M0–M8 冻结契约/验证器/引擎/存储/测试/golden/兼容 fixture；修复 M6/M7/M8 已披露但非本里程碑裁定的缺口（见下）。

**风险与未验证（诚实清单，编号供 PR 正文「已知缺口」引用）**

| # | 项 | 状态 |
|---|---|---|
| R1 | 规则阶段新增计算与事件对 `npm test`/CI 时长的影响**未实测**（M8 CI `test` ≈ 3h / 6h 上限）；新增 m9 golden 两份 24 月 + 规则属性测试可能使 CI 逼近上限。C3/C9c/C10 必须记录实测并写显式 per-test timeout；若逼近 6h 回 architect | 待实测；披露 |
| R2 | `src/simulation/rules/` 与 `src/modding/` 是新的 lint 块；M9 同步更新 `eslint.rules.js` 有把冻结文件的新规则误套到 `civics/**`/`history/**`/`persistence/**` 的风险（flat config 替换语义见 `eslint.rules.js:117-118`）。C9b 必须跑 `tests/tools/lintRules.test.ts` 正反例并对旧文件全量 `npm run lint` | C9b 实测；披露 |
| R3 | 浏览器主线程沙盒（编辑器 12 月 × 128 角色纯计算）耗时**未实测**；超 5 s 回 architect 允许 worker 内存沙盒（不加存储） | C7/C10 实测；披露 |
| R4 | 含 mod 世界在浏览器里重建 registry（`buildM9ContentRegistry`）与加载耗时、`m9Mods` 存储体积（16 包 × ≤1 MiB 原字节 base64 存库 ≈ 21 MB 上限）**未实测**；浏览器配额/存储配额风险 | C5c/C10/C11 实测；披露 |
| R5 | 规则表达力有限：只读既有冻结投影（15 谓词）、只写新 `rules` 切片（3 效果）；不能改血统/技法/制度/经济/超自然实体；不能定义新事件类型（只有 `rule_fired` 聚合 payload）；`world.traitCount` 每次求值 O(在世)；「同 AI」是同一整数效用契约而非同一函数（M1 选择器在 `characters/monthly.ts` 用 `character.ai` 流处理同分，M9 规则同分用稳定 id 排序）——已设计明示，非缺陷 | 披露（D47） |
| R6 | 总转换**不能**替换冻结 M0–M8 内容包或引擎机制（否则破坏冻结验证器与 M8 存档 pin）；自称「total conversion」的用户可能期望更多内容替换。已作为 D49 边界与 `OPEN_QUESTIONS` backlog 行披露 | 披露（D49） |
| R7 | 无撤销/迁移路径真的删除活跃定义：M9 只**拒绝**（`MOD_IN_USE`/`MOD_MISSING`），不提供迁移；「Removing active definitions requires migration or rejection」由拒绝路径满足，迁移路径未做 | 披露（D48） |
| R8 | 文本清洗后可能改变原文（控制符/bidi 移除）；记录 `sanitized` 计数但不保留原文差异；PNG 尺寸只读 IHDR 头（不完整解码验证像素数据合法性）；超大解压炸弹不适用（包为明文，无解压）；但这些非目标可在后续 milestone 加强 | 披露（I-40） |
| R9 | 规则触发顺序与事件写作：规则阶段不写冻结切片，但通过 `push('rule_fired')` 追加事件会增加 `eventSequence`；`ruleFireCounts` 与保留事件窗口的一致性只保证"以保留事件可重算当前月"，历史窗口截断后无法从事件反推全部计数——由 `ruleFireCounts` 自身状态承担（I-32 只断言非减 + ≤maxFires + 月内增量） | 披露（I-32） |
| R10 | 版本/包/码表规模：`M9ModErrorCode` 30+ 常量、25 类预算、15 谓词、M9 golden 2 份、M8-MAINT F1 盘约 5.3 MB 二进制约 6 MB 进仓库——仓库体积增长（M8-MAINT F1 已有裁定；这里只重列） | 披露 |
| R11 | M6 GUI 桌面窗口 `computer_use` **NOT MET**（GUI 未解锁前不得写成 MET）；M7 步骤 8 受控突破/wear **UNVERIFIED-BLOCKED**（`t_26e26675` Q1=A）；M8 R12 运维（`tools/main-red-watch.ts` 未注册为 orchestrator cron、`REVERT_PAT` secret 未配置，Manager 侧）；M8 LOW/INFO 未修 UI 文案（`docs/M8_QA_REPORT.md` 已知缺陷表）；非 Chromium/物理触屏/读屏/离线/人工试玩未覆盖；M4 自然 fresh-world 3v3 与 1,169/1,200 包络可达性；worker `now=0`；`usedJSHeapSize` 18 个离散样本 | 重列，不写成 MET（§M9_TEST_PLAN 遗留表） |
| R12 | M8-MAINT F1/F2/F3 执行卡在本 M9 分支落地的证据（归档 5.3 MB、M8_TEST_PLAN 三态回填、QA 勘误）在 M9 验收时属**已完成文档维护**，不改变 M8 checkpoint 结论；若归档原件在执行时缺失，按裁定停下报告而非重跑冒充 | 执行时核对；披露 |
| R13 | M9 新增/改动的 `M9_LEGENDS_EVENT_TYPES`（含 `rule_fired`）可能使 Legends 的 200 条上限在 24 月内被规则事件挤占（每世界月 ≤32 × 24 = 768 条 `rule_fired` 远超 200）⇒ 场景世界 Legends 事件类条目截断（`truncated: true`）更早出现。这是上限设计使然，UI 显示「仅显示最早的 200 条」；若需更多回 architect 调 `M9_LEGENDS_MAX_ENTRIES_PER_KIND`（需 D 行） | 披露（设计决定：上限不变） |
| R14 | 单账号 GitHub 限制（评论不等身份验证、`GITHUB_TOKEN` 开的 PR 不触发 CI）；预登记 PR 标题 `M8:` 与 `M9:` 里程碑 PR 的 merge subject 解析（`ci-milestone --from-git` 取首个 `M\d+` token）——`M9:` 标题解析为 `m9`；若 merge subject 不是 `M9:` 开头则 post-merge CI 红 | 沿用 `TESTING.md`；披露 |

## 13. 本轮 architect 冻结 vs 仍属总监

- **architect 已冻结（记录即批准，委托 2026-12-16；v3 定稿 2026-12-18；并行 lane 2026-12-21）**：本文 §1–§12 全部数字、常量、命名、版本串与 `origin` 联合、schema 11（10 键集合 + `rules`）、DSL 封闭枚举与有界求值、NPC 同 AI 选择契约、`rule_fired` 与 `rule_monthly`、预算重算全表、包格式/常量/清洗/拒绝码表、依赖解析/override/pin 移除政策、worker op 与查询表、编辑器/总转换/自定义场景边界、D46–D50 原文、拆卡与热点、D33 性能门槛沿用、`OPEN_QUESTIONS.md:48` 替换与 backlog 行文本、`tools/v2-gate.ts` m9 13 项登记与预登记要求、M8-MAINT F1/F2/F3 随 M9 分支落地、M9 为 ROADMAP 末尾与最终交付签收门清单。
- **仍属总监**：最终产品交付签收；真正的死胡同（architect 判定无设计可行，例如 DSL 规模或包格式无法在浏览器内可接受时间内运行且缩规模仍不可行）；凭据/工具损坏；预算/范围的显式承诺变更（如把云端分享、包签名、冻结内容总转换或 M10 纳入）。
- **最终交付签收门清单（供 Director/assistant 使用；本卡不自行宣称通过）**：
  1. `M8:` 预登记维护 PR 已合入 `origin/main`，`M9:` 里程碑 PR 的 CI 在 exact head 上 `evidence:manifest -- m9` 产出 13/13 通过且 manifest head == PR head。
  2. `gate:merge -- m9 <PR>` 输出 `GATE GREEN` exit 0（由 architect 只读重跑，以其输出为准）；`~/.hermes/PAUSE` 不存在。
  3. architect checkpoint 终审 PASS（证据包 = manifest.json/md + 截图 + 报告 + diff stat + 触及决策/边界文件的核对）。
  4. master-reviewer 二审 `GO` 或 `CONCERNS (non-blocking)`（无 verdict 视为未过）；CONCERNS 每条开 architect-owner 跟进卡。
  5. `docs/M9_TEST_PLAN.md` 三态账本无 `planned` 残留（passed / not applicable + 原因 / unverified 且逐项绑定真实原件）；M9-AC/M9-T/M9-P 全表有终态。
  6. 三条件同时满足后 `gh pr merge --merge --subject "M9: … (#N)"`，不打 tag；合并后核对 `push: main` CI（subject 解析 `m9`）与含 `mutation:report:m9` 的 nightly。
  7. 遗留缺口（R11 重列表）、R1–R14、未验证项逐条写入 PR 正文「已知缺口」；Director 拿到的最终交付摘要包含可运行构建与试玩步骤（`npm run build && npm run preview`）、证据包路径、已知缺口，**由 Director/assistant 判定最终交付是否签收**。
