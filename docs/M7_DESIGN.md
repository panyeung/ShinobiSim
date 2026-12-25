# M7 设计决议（M7-A）

状态：架构决议（architect，2026-12-18，基线 main `ca1fcc8`，M6 已合并 PR #7）。范围：ROADMAP M7 行「Ruins, artifacts, creatures, contracts, spiritual realms and rare breakthroughs」，验收门「Persistent provenance and autonomous supernatural actors; bounded power escalation」。本文件是 M7-B（orchestrator 拆卡）与全部 M7 coder/reviewer 卡的唯一设计依据；验收计划见 [M7_TEST_PLAN.md](M7_TEST_PLAN.md)。依据 2026-12-16 总监委托与 2026-12-18 v3 定稿，本记录即批准，不等总监；总监只保留文末 §11 所列事项。

本卡不改任何代码、配置、测试、`DECISIONS.md`；D 行原文写在 §8，由 docs-sync 卡落地。不新增 npm 依赖。

**命名决议（立即生效，防止与 M3 冲突）**：M3 已有经济合约 `contracts[]` / `contractId`（`src/simulation/contracts/`）。M7 的超自然「契约」一律称 **pact**（`pactId`、`supernatural_pacts_*`/`pact_*` 事件、`office` 之外的独立层），状态字段与类型放 `supernatural.pacts[]`，`src/simulation/pacts/` 子目录**不新建**、也不得与 `contracts` 目录混名；ROADMAP 的「contracts」在 M7 文档、代码、UI 与事件中一律写作「pact（超自然契约）」。M7 层目录名 = `src/simulation/supernatural/`。

已核实（本 worktree 实读，文件:行）：M6 版本常量 `src/simulation/core/m6Types.ts:41-49`；容量 `:55-57`；M6 规模常量 `:62-76`；可调旋钮 `:78-84`；事件预算常量 `:122-169`（`M6_MAX_EVENTS = 2_050` 在 `:156`，`M6_LEDGER_MONTHLY_CAP = 468+16+20+20+4+4+8` 在 `:165`）；月度装配 `src/simulation/core/m6Engine.ts:3911-4722`（`advanceM6MonthInternal` 起于 `:3911`，入口 safeParse 在 `:3950-3953`，`runM6CivicsMonthly` 调用在 `:4505`，导出 `advanceM6Month` 在 `:4716`）；M5 引擎 `src/simulation/core/m5Engine.ts:2273-2879`；`m6WorldStateObjectSchema` 由 `m5WorldStateObjectSchema.extend` 构造（`m6Types.ts:994`）；`createM6WorldStateSchema`/`hashM6WorldState` 在 `m6State.ts:973,1004`，世界 ID 派生在 `m6State.ts:441`；M5 世界创建的唯一 `RngStreams.fromSeed` 调用 `src/simulation/core/m5WorldCreation.ts:113`（`['world.pulse','character.roster','character.ai']`），`RngStreams.fromSeed(seed, streamNames)` 签名 `rng.ts:75`；`refineWorldStateReferences` 不按内容集校验 `character.locationId`（`types.ts:871-905`，`locationId` 字段类型为 `ID`，`types.ts:626`）；lint 规则 `eslint.rules.js`：SEED 仅豁免 `state.ts`/`m5WorldCreation.ts`（`:86`）、`ARCHIVE_MODULES`/`ARCHIVE_PUBLIC_NAMES`（`:60-73`，**未列 `m6Archive`/`m6Migration`**，是现存的 lint 缺口）、`CLOCK_OWNER_FILES`（`:78-81`）、无 `supernatural` 目录块；`tools/evidence-manifest.mts:10` 的 7 个 `BASE_CHECKS` 与里程碑 smoke 自动加入（`:79-81`），`--include` 去重（`:82-86`），`dirty` 用 `--untracked-files=no`（`:95`）；`tools/v2-gate.ts:36-58` 的 `GateInput` 尚无 `milestone` 字段（t_afdbe9c4 裁定待落）；`tools/mutation-run.mts:26,47,134-135` 目录仅 `'m5' | 'm6'`；`tools/mutation-catalog.ts:170-235` 现有 `M6_MUTANTS`（MUT-20..27，8 条）；`tools/gen-compat-fixtures.mts:444-469` 写 `m6-portable-archive.json`；`tests/fixtures/compat-expected.json` 每条链已含 `hashM6WorldState`（`tests/tools/m6CompatFixtures.test.ts:37,118` 读取）；CI 单 job 90 分钟、单 manifest 步与 include（`.github/workflows/ci.yml:15,36-43`）；`package.json:19-23` 现有 `smoke:headless|browser|m4|m5|m6`，`:37` 的 `check` 链；测试文件数 162（`find tests -name '*.test.ts' | wc -l`）；`tools/check-docs.ts:54-55,70` 与 `tests/tools/docsInventory.test.ts:20,57` 期望 35 条 D 行，`DECISIONS.md:45` 写「validates exactly 35 table rows」；`DATA_SCHEMA.md:476-500` 的 M6 段结构；`OPEN_QUESTIONS.md:45`；`GAME_DESIGN.md:15,24,26-28`；`DECISIONS.md` D11/D17/D18/D21 行 15/21/22/25；`docs/M6_DESIGN.md:39,120`（`knowledge-12` `effect: none` 唯一钩子）、`:398`（R1 债务）。本卡未运行 M6 引擎做性能剖析，M7 月 tick 与场景时长全部未实测（§11）。

## 0. 决议一览

| # | 决议 |
|---|---|
| 1 | M7 = 在未改动的 M0–M6 世界上新增一个严格状态切片 `supernatural`：4 处遗迹、≤8 个唯一文物/神器实例、4 只自主生物、≤8 份活跃超自然契约（pact）、4 个灵界、3 条稀有突破路径。不引入新资源、不改 M4 战斗解析器、不做永生/高位超越/大型灵界/可玩生物/生物繁衍/超自然医术（ROADMAP Deferred scope 不变）。 |
| 2 | 版本：engine `0.9.0`、schema `9`、event format `7`、content pack `shinobi-m7@1.0.0`、durable header `6`、portable history `6`、outer envelope 仍 `1`、IndexedDB `shinobi-chronicles-m7` v1（store `m7Worlds`）。容量沿用 D32 512/128；M7 新数组不计入角色记录。旧读取器拒绝 M7。M6→M7 常规升级，链 M0…M6→M7 由冻结迁移器先到 M6 再 M6→M7。 |
| 3 | R1：**不重写 `m5Engine.ts`/`m6Engine.ts`（冻结快照，零风险）**；把 M6 装配层一次性「提升」到新模块 `src/simulation/core/monthCore.ts`（生成无关装配 + 注入接口），只由 `m7Engine.ts` 使用（M6 civics 粘合也进 core，以 `extraStages` 回调给 M7 追加阶段）；M7 前缀对照测试守住与 M6 行为一致。失败则升级给 architect，不得静默复制第三份。 |
| 4 | 内容包与全部数字见 §3（可断言整数，放 `m7Types.ts`/`m7Content.ts`）。所有实例 ID 稳定派生；8 个文物蓝图各至多一个实例（唯一实例是构造性事实 + 不变量）。 |
| 5 | 状态形状 `supernatural`（strict）+ 16 条不变量 I-01..I-16（§4.2），每条对应 fast-check 属性测试；6 条新 RNG 流（`m7_init`/`m7_ruin`/`m7_creature`/`m7_pact`/`m7_realm`/`m7_breakthrough`），M7 初始化用独立 `RngStreams.fromSeed` 实例，不触碰世界 `rng` 快照的 M0–M6 流。 |
| 6 | 阶段转换与清理责任表（§5.3）：每次阶段转换（死亡、继任、契约终止、遗迹坍塌、领域退出、突破结束）指定清理 owner + 事件 + 不变量测试；月末无悬挂活跃引用（记忆/历史条目可引用已故者）。 |
| 7 | 遗迹：4 个蓝图 4 处实例，2 省候选组（互不相交），种子二选一；探索是公共命令，阈值由蓝图 wardBP 决定；每次探索计数 ≤6；120 个月未探索则坍塌（销毁其内文物）。与 M3 地图/M4 战斗/M5 旅行/M6 制度零改动边界。 |
| 8 | 文物：provenance 追加链（maker/holder/事件），8 个蓝图各至多 1 实例，能力枚举 + band 300/600，来源仅限初始化摆放、遗迹掉落、灵界馈赠；无锻造/复制/伪造；持有每角色 ≤3；死亡时当月清理（继承/`lost`）。 |
| 9 | 生物：4 种 4 只（独立实体，不占 characters 记录），AI-only 自主行动者（月度目标/记忆/义务），无繁衍、死亡永久、可灭绝；遭遇用新纯函数 `resolveCreatureConfrontation`/月度目标结算，**不改 M4 resolver**，只改 vitality/记忆/目标。 |
| 10 | Pacts（超自然契约）：4 类，每月食物/材料什一税（currency 恒 144），伙伴须有结算账户扣款权限；税短缺/主动毁约 → 违约计数与授予停效，3 次结束；期限 ≤24 月；每角色 ≤1、每生物 ≤2；NPC 可自主缔结。 |
| 11 | 灵界：4 个领域，由对应遗迹破盾（`wardBroken`）开启；全域至多 1 名访客（访客 `character.locationId = realm.realmLocationId`），与 8 省隔离（monthCore 排除钩子）；世界月照常推进（不另起 tick），≤12 月强制退出；被困概率 `T`；3 次试炼成功赠 1 件隐藏文物（每领域至多一次）。 |
| 12 | 突破与有界：3 条路径，全月至多 1 次成就、全世至多 6 条 awakened 记录且每角色 1 次、不可继承；awakened 加成 600 BP 在 wear≥60 衰为 0、120 或死亡结束；派生 escalation 总量 awakened ≤ 2,800、否则 ≤ 2,200（每角色 ≤3 文物、≤1 pact）。新流不扰动 M0–M6 流。 |
| 13 | 月度顺序：M5 既有阶段原样；M6 阶段原样（同一调用）；M7 阶段 M7-1..M7-5 追加在 M6 civics 之后、计数/预算校验之前；`monthCore` 提供 `isRealmBound` 排除钩子。新增 7 条公共命令、6 查询、6 个预算类（`currentMonthBudgetCounts` 24 类）、23 个新事件类型；独立类上界总和 2,087、月硬上限 2,119、月 0 包络 850、迁移 55、账本 548/256/1,096。见 §6/§7。 |
| 14 | 加 3 行 D：D36（M7 版本/容量/切片上限）、D37（超自然范围与 provenance/守恒边界）、D38（有界力量升级/稀有突破）。同步 `DECISIONS.md`、`tools/check-docs.ts`、`tests/tools/docsInventory.test.ts`、`DECISIONS.md:45` 计数 35→38。见 §8。 |
| 15 | M7 机械层与 v3 流程（层 2/层 3 + gate v2/nightly/post-merge/PAUSE）必须落到具体卡（§7、§9）：变异目录加 `'m7'`（MUT-28..35）、golden `m7-public-24m` 进 `npm test` + CLI 场景、`m7-portable-archive.json` canary、`smoke:m7`、`mutation:report:m7`、`baseline:m7`、`report:m7:scenarios`。R1 债务按决议 3 冻结。D33 性能门槛：同机同日对照 M6 基线 p50 ≤ 1.5× 通过，> 2.0× 失败（§10）；不为提速开专项承诺。 |

## 1. 范围与非目标（决议 1）

### 1.1 ROADMAP 六项逐项边界

| ROADMAP 项 | M7 内做到什么 | 边界 / 不做 |
|---|---|---|
| Ruins | 4 个遗迹蓝图/实例（`shinobi-m7:ruin-*`），按种子在互不相交的 2 省候选组里落位；`explore_ruin` 命令三种 approach；阈值结算（掉落/破盾/受击）；每处 ≤6 次探索；120 月未探索坍塌并销毁其内文物；与 M6 知识/制度无耦合 | 不做动态随机新遗迹（数量固定 4）、不做遗迹建造/修复、不做遗迹内战术地图、不改 M3 地图/省份/路线、不改 M5 旅行规则 |
| Artifacts | 8 个文物蓝图（每蓝图唯一实例），provenance（maker/holder/事件链）；holder ∈ {character, settlement, ruin, creature, none}；转移原因封闭枚举（inherited/gifted/looted/recovered/realm_granted/lost）；能力枚举 `M7_ARTIFACT_CAPABILITIES` + band 300/600；每角色持有 ≤3；死亡当月清理；`transfer_artifact` 命令 | 不做锻造/制作（D18 的 limited modular crafting 留既有 M6 材料经济）、不做复制/伪造/真伪鉴定、不做装备栏/属性重算（不改 M1/M2 技能与属性公式，只经派生 escalation 与能力枚举生效）、不改 `healthByCharacterId` 命中规则、不做 >8 个蓝图的扩展包 |
| Creatures | 4 种 4 只（`shinobi-m7:creature-*`），独立记录不占 D32 角色容量；栖地 = 2 省；独立目标（5 种封闭 goalKind）、记忆 ≤8、义务 ≤4（只指向活跃 pact）；月度自主决策；`confront_creature`（drive_off/slay）；死亡永久、无繁衍、可灭绝；`maul` 只减 vitality | 不做生物可玩角色（非受控角色，不可被 focus/控制；OPEN_QUESTIONS 已裁定）、不做繁衍/驯服为宠物/骑乘、不做生物间战斗、不做 M4 战术对抗（不调用 `resolveCombat`）、不做疫病/生态链 |
| Contracts（M7 统一称 **pacts**） | 4 类超自然契约（`beast_bond`/`spirit_covenant`/`guardian_ward`/`forbidden_bargain`），`offer_pact`/`break_pact` 命令 + NPC 自主缔结；伙伴须是活人且对某定居点有 `account.spend:<settlementId>`；每月什一税（food/materials，`consumption` 账本）；短缺 → 违约；主动毁约 → 违约；3 次毁约或到期结束；期 ≤24 月；每角色 ≤1、每生物 ≤2 赞助 pact | 不做货币/escrow、不做 M3 合约（`contracts[]`）语义改动、不做跨定居点众筹、不做违约惩罚的随机诅咒（后果只有确定性的授予停效 + 生物记忆 + 无法再缔结同 patron 的同角色）、不做「免费力量」 |
| Spiritual realms | 4 个领域蓝图，各绑定 1 个遗迹蓝图；遗迹 `wardBroken` 后领域 `open`；`enter_realm`/`leave_realm`（入口材料 4）；全域至多 1 访客；世界月照常推进（`monthsInside` 每月 +1），试炼 `T`、被困 `T`（1–2 月，期间 `REALM_TRAPPED`）、≤12 月强制退出、3 次失败驱逐、访客死亡强制退出；3 次试炼成功赠隐藏文物（至多一次）；与 8 省隔离不变量 I-07 | 不做独立 tick/独立时间线（ROADMAP 的 advanced realms 与 M8 分支不在 M7）、不做多访客/组队、不做领域自建、不改 8 省地图与路线、不做领域内战斗（试炼只是纯函数抽取） |
| Rare breakthroughs | 3 条路径（spirit-awakening / beast-bond / forbidden-insight），前置均为既有状态可见事实；全月至多 1 次、每条世界至多 6 条 awakened 记录、每角色至多 1 次、不可继承；awakened 600 BP 递减与结束；派生 escalation 硬上界 2,800/2,200；`knowledge-12` 钩子被 `forbidden-insight` 使用 | 不做永生/不老/不死（ROADMAP Deferred scope）、不做二阶层以上、不做超越者新身体/新地图、不做百分百可控突破命令（玩家靠满足前置与场景机会）、不改 M2 遗传规则（awakening 不写入 `heritableTraits`） |

**D40 补注（2026-12-20，architect 裁定 `t_4aabcb6d` RULING B）：** §0 决议 13 的「新增 7 条公共命令」在 M7 公开面**只追加**冻结的 M5/M6 `create_birth` 作为第 9 条公共命令（`advance` + 7 条 M7 命令 + `create_birth`），用于同世界多代继承路径；不开放其它旧命令，不改 M0–M6 规则、预算或 S-A 自然门（详见 §5.1 与 §8 D40）。

### 1.2 三条验收门的可机检判据

| 门 | 判据（全部可由状态/事件/账本/baseline 机检） |
|---|---|
| Persistent provenance | (a) 任意命令/推进序列后 I-04 成立：每个 `artifactId` 唯一、holder 唯一、provenance 第一条 `kind === 'recorded'` 且 `fromRef = {kind:'none'}`、相邻条目 `toRef == 下一条.fromRef`、holder == 最后一条 `toRef`；同一蓝图永不出现第二个实例（`artifact_recorded` 对已存在蓝图拒绝）。(b) 每条 `artifact_recorded` 的 `origin` ∈ `{initial, ruin_loot, realm_blessing}` 且来源与内容表一致（初始 4 件在 4 处遗迹、掉落 2 件只在各自遗迹、馈赠 2 件只在各自领域）；每条 `artifact_moved` 的 `reason` ∈ `{inherited, gifted, lost}` 且 `causalRefs` 非空或 payload 带源/目标实体 ID；`inherited`/`lost` 的源必在当月死亡名单。(c) 保存→刷新→重开与导出→导入后 provenance 数组与 `hashM7WorldState` 逐字节一致；M6→M7 迁移新增的 4 件初始文物 provenance 链完整（`recorded`）。(d) 月份末不存在 holder 为已故角色的文物。 |
| Autonomous supernatural actors | 在**无玩家命令**（仅 `advance`）的 120 个月场景里：(a) 每个月 M7-1..M7-5 阶段都执行，事件流里出现 `creature_goal_changed`（目标切换）与至少 1 次 `creature_encounter_resolved`（`hunt` 目标到达同省活人）——3 个门种子中 ≥2 个出现 (a)，每个种子 ≥1 次 `creature_goal_changed`；(b) NPC 自主产生 `pact_formed`（`trigger: 'npc'`）在 3 个门种子中 ≥1 个出现；(c) 每条 `creature_goal_changed`/`creature_encounter_resolved`/`pact_formed` 的 `causalRefs` 或 payload 可追溯到该月阶段号 + 稳定 ID 排序与 RNG 流名；(d) 4 只生物记录数恒为 4、`creature_died` 只来自 `confront_creature` 命令；(e) 自然场景出现不足时按测试计划 S-A 用分布报告披露，硬门 (a)(b) 由脚本 gate 判定并在 PR 正文如实列出实际计数。 |
| Bounded power escalation | (a) 任意序列后 I-11 成立：每名在世角色 `escalationTotalBP ≤ 2,800`，无 `active && wearMonths<60` awakened 记录的角色 `≤ 2,200`；每角色文物 ≤3、活跃 pact ≤1。(b) 任意序列后 I-10 成立：`awakened[]` 长度 ≤6（世界一生累计，含 ended）、每角色 ≤1、`breakthrough_achieved` 每月全局 ≤1。(c) 5 种子 × 120 月自然场景报告：每世界最大 `escalationTotalBP`、awakened 出现月分布、按世代切分的 awakened 数不呈单调上升（若某世代计数高于上一世代，必须伴随上一世代 ended/去世的解释行）；(d) 与 M6 同种子基线对照 `M6_GOLDEN` 哈希不变、M5/M6 golden 快照字节不变。 |

### 1.3 与既有决策、未决问题与延期边界的关系

- `OPEN_QUESTIONS.md:45` 的 Supernatural 项**在 M7 关闭**： immortality/indefinite transcendence 明确不做（ROADMAP Deferred scope）；transcendence 仅 = 有界 awakened 层；creature playability = AI-only 不可玩；D21 的 supernatural medicine 仍超出 M4 既有健康规则、M7 不做（§9 给替换文本）。
- D11（软上限/稀有突破/有限历史升级）：`GAME_DESIGN.md:15` 的五个防膨胀机制在 M7 落成硬不变量：稀有（每月 1 次/世界 6 条）、成本（pact 什一税、遗迹探索风险、灵界入口材料与被困）、反制（违约停效、生物记忆与敌对、`confront` 失败 vitality 伤害）、老化（awakened wear 60/120 衰减与结束）、失传（`forbidden-insight` 前置 `knowledge-12` 的既有失传/再发明规则直接生效；M7 不新增知识）。「later generations need not be stronger」由 awakened 不可继承 + 入世累计 ≤6 条记录证明。
- D17（分层 creatures/artifacts/realms/transcendence）：M7 落 creatures/artifacts/ruins/realms 四层与 transcendence 的单一有界层（awakened）；更高层与 immortal 延后。
- D18（持久器物与 provenance）：M7 落持久文物、maker/ownership/history 与能力枚举；锻造与 modular crafting 不改。
- D21（超自然医疗）：M7 不新增治疗手段；遭遇/遗迹伤害只扣 `vitality`，仍由既有 M4/M2 健康恢复按原规则恢复；「supernatural medicine」留待后续。
- `GAME_DESIGN.md:26-28`：creatures 有独立目标/记忆/义务（M7-2 与 `creature_*` 事件）；contracts 是关系不是免费力量（pact 什一税 + 违约停效 + 不变量 I-06/I-11）；artifact 保留 maker/ownership/history（provenance 链）；equipment 改能力不是只加分数（能力枚举 + 有界 band，不改属性公式）；objective vs belief（M7 事件 `visibility: 'objective'`，记忆只是角色/生物视角记录，不造 belief 系统）。
- ROADMAP「Deferred scope」（`ROADMAP.md:24`）：large wars、detailed manufacturing、immortality、advanced realms、cloud、AI prose、visual mod editors、advanced branching、multiplayer —— 全部不在 M7。M8（历史起点/快照/分支/Legends Mode/分享）与 M9（声明式规则/mod 编辑器/total conversions）明确不在 M7；M7 只按 M8 需要留下 `m7-portable-archive.json` canary。
- `knowledge-12` 钩子（`docs/M6_DESIGN.md:39,120`）：M7 **只读消费** `civics.knowledge` 中 `shinobi-m6:knowledge-12`（forbidden-scroll）的 `status` 与 `carrierIds`，作为 `path-forbidden-insight` 的前置；不改 M6 内容包、不给它加经济/制度效果、不改 `m6Content.ts`；若 knowledge-12 失传（`status: 'lost'`）则该路径不可得，再发明后恢复（利用既有失传/再发明规则）。

## 2. 冻结契约、迁移链与 R1 架构边界（决议 2–4）

### 2.1 冻结版本与身份

| 项 | 冻结值 | 位置 |
|---|---|---|
| Engine | `M7_ENGINE_VERSION = '0.9.0'` | `src/simulation/core/m7Types.ts`（新建；不改 `m6Types.ts`） |
| World schema | `M7_SCHEMA_VERSION = 9` | 同上 |
| Event format | `M7_EVENT_FORMAT_VERSION = 7` | 同上 |
| Content pack | `M7_CONTENT_PACK_ID = 'shinobi-m7'`，`M7_CONTENT_VERSION = '1.0.0'`，`M7_CONTENT_PACK_VERSION = 'shinobi-m7@1.0.0'` | 同上；内容在 `src/simulation/core/m7Content.ts` |
| Durable header / nested portable history | `M7_DURABLE_FORMAT_VERSION = 6`、`M7_PORTABLE_HISTORY_FORMAT_VERSION = 6` | 同上；读写在 `src/persistence/m7Archive.ts` |
| Portable outer envelope | 仍为 `1`（`M7_PORTABLE_OUTER_FORMAT_VERSION = 1`），8 MiB（8,388,608 B）拒绝边界不变 | 同上 |
| IndexedDB | `shinobi-chronicles-m7`，version `1`，store `m7Worlds`（keyPath `worldId`） | `src/persistence/m7Store.ts` |
| 沙盒设置 | 沿用 `M5_SANDBOX_SETTINGS_VERSION = 1`，M7 不加设置项 | 复用 `m5Types.ts` 导出 |
| 世界 ID | `deriveStableId('world', canonicalJson([M7_ENGINE_VERSION, M7_SCHEMA_VERSION, content.hash, seed, origin]))`；控制者 ID 同公式换 M7 版本 | `m7State.ts` 验证 |
| 容量 | 沿用 D32：512 总角色记录 / 128 在世；M7 的 ruins/creatures/artifacts/pacts/realms/awakened 数组**不计入** D32 记录数，各有独立上限（§3.1） | 复用 `M6_MAX_CHARACTER_RECORDS` 等；常量在 `m7Types.ts` 重命名导出 |

常规升级（只写契约与迁移，不需 D 行）：版本串/格式号、内容包、`M7_STATE` 迁移器、`world_upgraded` v7 标记、`m7Archive`/`m7Migration`/`m7Store`、`m7-portable-archive.json` canary、`compat-expected.json` 加 `hashM7WorldState`。需 D 行（已在 §8 给原文）：D36（版本 + 新数组上限 + 容量不变）、D37（超自然范围/provenance/守恒/延期边界 + 命名 pact）、D38（有界力量升级与稀有突破的硬上界）。

### 2.2 迁移链语义

- 直接迁移源只有 M6（schema 8）。M6→M7 产生新 M7 世界（新 worldId），源字节保留在源库不改写，沿用 M6 `m6Migration.ts` 的「源字节保留 + `sourceHistoryDigest` + `migrationId` + 冲突不写」语义。
- M0–M5 来源：先在内存里用**冻结** M6 迁移链到 M6，再做 M6→M7，一次原子提交，只写最终 M7 世界与源保留记录。
- M7 `world_upgraded`（v7 标记，沿用 `world_upgraded` 类型名，与 M5/M6 先例一致）的 `sourceEngineVersion` 只取 `'0.8.0'`，`sourceSchemaVersion` 只取 `8`；整库只有 1 个 v7 标记，固定在 `worldUpgradedSequence`；标记之前允许格式 1–6（含 M5/M6 复制来的 v4/v5/v6 标记），标记之后每个事件必须格式 7。
- 迁移新增事件：1（v7 标记）+ 12（`supernatural` 初始：4 `ruin_discovered` + 4 `creature_sighted` + 4 `artifact_recorded`，预算类 `migration`，等价新世界的 `initialization`）。`M7_MAX_MIGRATION_EVENTS = 42 + 1 + 12 = 55`；迁移源月事件上限 `M7_MAX_MIGRATION_SOURCE_MONTH_EVENTS = M6_MAX_EVENTS (2,050)`。
- 初始 `supernatural` 由纯函数 `createInitialSupernatural(state, content, initStreams)` 产出，新世界创建与迁移调用**同一函数**（新世界 `initialization`、迁移 `migration` 只是预算类与 `origin` 入参不同）：4 遗跡落位与 4 生物落位由 `m7_init` 流（2 省候选组二选一）决定；4 件初始文物按 §3.2 固定放在 4 处遗迹（「每个蓝图唯一的来源」是内容定义，不靠 RNG）。新世界 `origin='new'`，迁移 `origin='migrated'` 保留源世界结构。
- 迁移源可以是 fresh M6（4 家族 + 2 国）或迁移型 M6（M3 2 家族），`supernatural` 初始都只用内容常量，不依赖家族集合。

**验证器分工**：冻结的 M0–M6 验证器、迁移器、存档读取器、测试一字不改；M7 严格验证器 `createM7WorldStateSchema`（`m7State.ts`）对冻结的 `refineWorldStateReferences`/`refineM3*` 只复用不修改；`m6WorldStateObjectSchema` 的 `civics` 片沿用其 zod 对象定义（`m7Types.ts` 通过 `.extend({ supernatural })` 在 `m5WorldStateObjectSchema` 上构造，不经 `.merge` 改 M6 对象）；冻结 M0–M6 读取器对任何 M7 状态/事件/头/便携包必须拒绝（M7-P-08）。M7 读取器拒绝 schema ≤8 的状态（只接受经迁移器产生的 M7 世界）与更高格式。对 M6 遗留的 `refineM3PoliticsReferences` 等只读复用；若 M7 新字段触发某个冻结 refiner 的不容忍（契约卡先测），M7 内复制并参数化该函数，不改冻结原函数。

### 2.3 兼容 fixture 扩展

- `tests/fixtures/m6-portable-archive.json`（现存）作为 M6→M7 迁移输入；M7 完整性测试断言它在 M7 下迁成 schema 9 且 `sourceHistoryDigest`/`migrationId` 语义正确。
- `tools/gen-compat-fixtures.mts` 扩展：从真实 M7 writer 生成 `tests/fixtures/m7-portable-archive.json`（月 ≥ 36，必须含 ≥1 次遗迹探索、≥1 个已转移文物、≥1 个活跃 pact、≥1 条 awakened 记录；用于证明 provenance 与 supernatural 切片跨存档/导出往返）并作为 M8 前向 canary；`tests/fixtures/compat-expected.json` 每条既有链新增 `hashM7WorldState`（原 `hashM5WorldState`/`hashM6WorldState` 不动）。

### 2.4 R1 决议：month-core 抽取（回应 `docs/M6_DESIGN.md:398`）

**现状核实**：`m6Engine.ts` 4,722 行与 `m5Engine.ts` 2,879 行在月度装配上逐段复制（`m6Engine.ts:3911-4500` 与 `m5Engine.ts:2273-2879` 同构，`month_advanced`/活动推进/健康恢复/逃脱/经济结算/合约完成-到期-NPC 接受/mortality/clan leadership/politics/空闲决策的调用顺序与事件分类一致；M6 只在 `:4504-4610` 追加 civics 与计数）。若 M7 按先例再复制，将出现第三份约 2,000–2,400 行的重复装配；M7 的主要复杂度在 `supernatural/*` 纯规则与 `m7Engine` 命令层，不在重写装配。

**选项评估**：
- A（重写 M5/M6 引擎去调用新 core）：拒绝。要改两份冻结快照与它们 2 万行量级的测试/哈希契约，风险与工时都落在 M7 产品之前；M5/M6 golden 与 compat fixture 的字节不变是硬约束。
- B（继续复制到 `m7Engine.ts`）：拒绝。再增一份 2,000+ 行装配；此后每个月度 seam 修复要人工三处对照；前缀对照测试只能证明「这次一致」，不减少下一里程碑的负债（M8/M9 前必反弹）。
- **C（推荐并冻结）**：**把 M6 的装配层一次性提升到新模块 `src/simulation/core/monthCore.ts`，只由 `m7Engine.ts` 使用；`m5Engine.ts`/`m6Engine.ts` 一字不改**。core 是生成无关的（M1–M5 冻结阶段序列 + M6 civics 粘合），通过注入接口接收生成差异：

**`monthCore.ts` 边界（C2 卡冻结，接口名以 C1 契约为准）**
- 输入 `GenerationMonthInput`：`state`（泛型 `T extends GenerationState`）、`archive`（`worldId`/`headRevision`/`budget` 快照）、`interruptionPolicy`、`validateEntry(state) → Issue[] | null`、`validateExit(draft) → Issue[] | null`、`appendEvent(draft, draftEvent, commandExecutionId) → Event`、`budgetClassOf(type)`、`settleEconomy(ctx) → EconomyResult`、`extraStages(ctx)`（生成特有阶段，`draft` + `streams` + `push` + `economy` 只经注入 helper 写回）、`finalize(ctx)`（计数重建 + 预算校验）、`commandPrefix`（`'m7-month'`）、`isRealmBound(characterId) → boolean`（默认全 false）。
- core 负责：archive 上下文校验、`monthIndex/Month` 上限、内容注册表查找（`findContentRegistry(state.content.hash)`）、月末清链调用（`runM6CivicsMonthly` 的结果由 core 的 M6 粘合阶段或 `extraStages` 注入，二选一由 C2 卡按实现最小编写并记入卡评论——**硬要求**：M6 civics 逻辑不得再手抄一份，必须调用冻结的 `runM6CivicsMonthly` 纯函数并用同一份 `applyM6CivicsMonth` 粘合（从 `m6Engine.ts:4559` 附近提升到 `src/simulation/civics/monthlyApply.ts` 或 core 内，C2 决定并保证与 M6 事件流的等价性）、事件推动与修剪（滚动窗口 `MAX_EVENTS` 对应生成常量）、固定阶段（M1 活动/健康恢复/NPC 逃脱/经济/合约结算/合约接受/死亡与家族继任/健康清理/政治月/空闲决策）、RNG 快照、外层 try/catch 转 `M7MonthFailure`（同 M6 原子拒绝语义）。`isRealmBound` 排除集合在 core 内用于：`idleAtStart` 集合、NPC 合约候选筛选、合约 `reach_province` 到达判定（领域内角色不视为到达/不被选为候选人）——**这是 monthCore 相对于 M6 引擎唯一新增的语义**，对 M7 世界为真、对 M6 冻结路径不适用（M6 引擎不 import core）。
- **前缀一致性硬要求**：M7 测试 `tests/integration/m7MonthCore.test.ts` 构造同种子 M6 世界与 M7 世界（`createM7World(seed)` 基底调用既有 `createM6World` 链，然后 `createInitialSupernatural` 用独立 `RngStreams.fromSeed(seed, M7_INIT_STREAMS)`，不触碰基底 `world.pulse/character.roster/character.ai` 流），并行推进月份，比较事件流：滤掉 M7 类与 M6 类后 M5 及更早事件序列逐字节一致，且 M6 类事件序列（M7 侧滤出后）与 M6 世界侧一致；一致月数由测试动态求出且**断言 ≥4 个月**（M6 同先例；该月数只用于快速回归，不能用它替代 CLI 场景）。若提升 `applyM6CivicsMonth` 后前缀对照或 M6 事件流不能保持，C2 卡**停下升级 architect**（设计变更），不得在 `m7Engine.ts` 里静默再抄一份。

### 2.5 新文件清单与层边界（层 1，C1 契约卡冻结为 owner 清单）

| 文件 | 层 / 所有权 | 说明 |
|---|---|---|
| `src/simulation/core/m7Types.ts` | 契约（C1） | 版本常量、容量/规模/预算常量、zod 事件与 `supernatural` 状态对象 schema、`M7_EVENT_TYPES`/`M7_EVENT_BUDGET_CLASSES` |
| `src/simulation/core/m7Budget.ts` | 契约（C1） | 预算守卫 `checkM7EventBudget`、`M7_BUDGET_SOURCE_CLASSES`、`currentMonthBudgetCounts` 24 类 |
| `src/simulation/core/m7Commands.ts` | 契约（C1） | 7 条命令信封与 strict payload、`M7_COMMAND_EVENT_CAPS`、`m7CommandFingerprint`、`M7_ONLY_REJECTION_CODES` |
| `src/simulation/core/m7State.ts` | 契约（C1） | `createM7WorldStateSchema`（复用冻结 refiners + M7 refiner 组）、`hashM7WorldState`、世界/控制者 ID 派生 |
| `src/simulation/supernatural/types.ts` | 契约（C1，纯规则子层） | supernatural 分支投影类型、能力枚举、状态枚举 |
| `src/simulation/supernatural/streams.ts` | 契约（C1，纯规则子层） | 6 条 RNG 流名常量（单源）与流名派生的允许地点说明 |
| `src/simulation/core/monthCore.ts` | 装配（C2） | 生成无关月度装配（§2.4） |
| `src/simulation/core/m7WorldCreation.ts` | 装配（C2） | `createM7World`、`upgradeM6StateToM7` 的纯 bootstrap、`createInitialSupernatural`；`RngStreams.fromSeed` 的 M7 唯一允许文件 |
| `src/simulation/core/m7Content.ts` | 内容（C3） | 4 遗迹/8 文物/4 生物/4 pact 规则/4 领域/3 路径定义与常量表；`registry.ts` 仅加法式注册 `m7_*` 定义种类（C3 独占） |
| `src/simulation/supernatural/{ruins,artifacts,creatures,pacts,realms,breakthroughs,power,monthly}.ts` | 纯规则（C4–C9 各卡独占对应文件） | 不 import `core/m*Engine*`、`core/m7*`（类型也经注入投影，不得 import core 模块）、`persistence`、`workers`、`app`；返回「状态补丁 + 经济操作 + 事件草稿」 |
| `src/simulation/core/m7Engine.ts`、`m7Queries.ts` | 引擎（C9） | 命令执行、月度钩子、7 个命令的权限/拒绝、6 个查询；只由 `monthCore` 驱动装配 |
| `src/persistence/{m7Archive,m7Migration,m7Store}.ts` | 持久（C10） | v6 durable/portable、M6→M7 迁移、`shinobi-chronicles-m7` |
| `src/workers/{m7Protocol,m7EngineService,m7EngineClient,m7EngineWorker}.ts` | worker（C11） | 协议/服务/客户端/worker，命名对齐 `m6*` 系列 |
| `src/app/{m7App,m7View,m7Localization}.ts`、`src/app/main.ts` | UI（C13） | 「超自然」页签；`main.ts` 仅接线与入口选择；不改 `m6App.ts`/`m6View.ts`/`m6Localization.ts`（除既有导出被复用的最小接线，需在卡内单列） |
| `tests/unit/m7Contract.test.ts` | 契约测试（C1；此后每张 C 卡必跑） | 常量/命名/owner 清单/流名/事件类型表/拒绝码表/文件存在与层边界静态断言 |

层依赖：`simulation < persistence < workers < app`（沿用 M5.5/M6）。持久、worker、app 访问 archive/migration 只许经白名单符号：`eslint.rules.js` 的 `ARCHIVE_MODULES` 与 `ARCHIVE_PUBLIC_NAMES` 扩展为同时包含 `m6Archive`/`m6Migration`/`m7Archive`/`m7Migration` 与其公开符号（`createM7PortableArchive`、`serializeM7PortableArchive`、`parseM7PortableArchive`、`migrateM6WorldToM7` 包装、`M7PortableArchive` 等；**C12 卡同时补上现缺的 m6 条目**）。`src/simulation/supernatural/**` 新增 lint 块（同 `civics` 先例）：额外 `no-restricted-imports` 禁 `**/core/m*Engine*` 与 `**/core/m7*`；`RANDOM`/`SIM_TIME`/`ENTROPY`/`ENVELOPE_WRITE`/`SEED`/`DYNAMIC_IMPORT` 通配覆盖由 `lintRules.test.ts` 正反例证明。`SEED`（`eslint.rules.js:86`）豁免列表加 `src/simulation/core/m7WorldCreation.ts`，`eslint.rules.js:32` 文案同步列明允许文件；`CLOCK_OWNER_FILES`（`:78-81`）加 `src/persistence/m7Store.ts`、`src/app/m7App.ts`。`eslint.rules.js` 只归 C12 卡；`package.json` 脚本键归属见 §9 热点。

**R1 债务处置**：M7 内完成上述 monthCore 提升即偿还 M6 R1「第三份副本」风险；M5/M6 旧引擎保持冻结快照永不回填；未来 M8/M9 若复制新的生成引擎，默认继续用 `monthCore`（§11 记入 architect 冻结）。

## 3. 内容包规模与冻结常数（决议 4、5）

全部放 `src/simulation/core/m7Types.ts`（常量与 zod）与 `src/simulation/core/m7Content.ts`（定义记录与 registry 注册；新定义种类 `m7_blueprint` 子族或带 `kind` 字段的单一定义族——C3 卡按最小改动选一并冻结；`registry.ts` 只加法式且只归 C3 卡）。下表为本轮 architect 冻结值；允许数值卡调整的只有标「T」的旋钮（附同种子前后分布表 + 保留旧报告），其余改动回 architect。

### 3.1 规模与上限（`M7_MAX_*`）

| 常量 | 值 | 说明 |
|---|---:|---|
| `M7_RUIN_COUNT` / `M7_MAX_RUINS` | 4 / 4 | 固定 4 处，数量恒定（不新增） |
| `M7_ARTIFACT_BLUEPRINT_COUNT` / `M7_MAX_ARTIFACTS` | 8 / 8 | 每蓝图至多 1 实例（构造性唯一）；实例总数 ≤8 |
| `M7_MAX_ARTIFACTS_PER_CHARACTER` | 3 | 持有上限 |
| `M7_INITIAL_ARTIFACT_COUNT` | 4 | 初始化时放在 4 处遗迹内（holder = ruin） |
| `M7_CREATURE_SPECIES_COUNT` / `M7_INITIAL_CREATURES` / `M7_MAX_CREATURES` | 4 / 4 / 4 | 4 种各 1 只；不繁衍不复生（死亡永久） |
| `M7_CREATURE_MAX_GOALS` / `M7_CREATURE_MEMORY_CAP` / `M7_CREATURE_OBLIGATIONS_CAP` | 2 / 8 / 4 | |
| `M7_PACT_KIND_COUNT` / `M7_MAX_ACTIVE_PACTS` | 4 / 8 | 状态里只留 active（终态移除、事件保留，沿用 M6 先例） |
| `M7_MAX_PACTS_PER_CHARACTER` / `M7_MAX_PACTS_PER_CREATURE` | 1 / 2 | |
| `M7_MAX_ACTIVE_PACTS_PER_PATRON_RUIN` / `_PER_REALM` | 2 / 2 | 每 patron 上限（见 §3.5） |
| `M7_PACT_MAX_TERM_MONTHS` / `M7_PACT_BREACH_LIMIT` | 24 / 3 | 3 次违约结束 pact |
| `M7_REALM_COUNT` / `M7_MAX_REALMS` / `M7_MAX_REALM_VISITORS` | 4 / 4 / 1 | 全域同时至多 1 访客 |
| `M7_REALM_MAX_STAY_MONTHS` / `M7_REALM_MAX_TRAP_MONTHS` / `M7_REALM_TRAP_BP`（T） | 12 / 2 / 1_500 | 被困期间 `leave_realm` 拒绝 |
| `M7_REALM_TRIAL_BP`（T） / `M7_REALM_TRIALS_TO_BLESSING` / `M7_REALM_MAX_FAILS` | 5_000 / 3 / 3 | 3 次成功赠隐藏文物；3 次失败驱逐 |
| `M7_REALM_ENTRY_COST_MATERIALS` | 4 | 入口 `consumption`（`materials`），付不起拒绝 |
| `M7_BREAKTHROUGH_PATHS` / `M7_MAX_AWAKENED_BEINGS` / `M7_MAX_AWAKENED_PER_CHARACTER` | 3 / 6 / 1 | 全世 lifetime 记录 ≤6（含 ended）；每角色 ≤1 |
| `M7_BREAKTHROUGH_MONTHLY_CAP` / `M7_BREAKTHROUGH_BASE_BP`（T） | 1 / 800 | 每月全局至多 1 条 `breakthrough_achieved` |
| `M7_TIER_BONUS_BP` / `M7_AWAKENED_DECAY_START_MONTHS` / `M7_AWAKENED_END_MONTHS` | 600 / 60 / 120 | wear ≥60 加成有效值 0；wear ≥120 以 `aged` 结束 |
| `M7_ARTIFACT_MIN_BAND_BP` / `M7_ARTIFACT_MAX_BAND_BP` | 300 / 600 | 蓝图值，不可被实例覆盖 |
| `M7_PACT_GRANT_BP` | 400 | 仅当 `breachCount === 0` 有效 |
| `M7_ESCALATION_CAP_BP` / `M7_NON_AWAKENED_CAP_BP` | 2_800 / 2_200 | 派生量硬上界（§3.7 公式） |
| `M7_ARTIFACT_PROVENANCE_CAP` / `M7_ARTIFACT_CAPABILITIES` | 32 / 5 项封闭枚举 | `sealing`、`warding`、`insight`、`binding`、`sustaining`（能力，不是分数） |
| `M7_RUIN_MAX_EXPLORATIONS` / `M7_RUIN_EROSION_MONTHS` / `M7_RUIN_WOUND_VITALITY` / `M7_RUIN_APPROACH_BOLD_BP` | 6 / 120 / 250 / 500 | 探索上限、未探索坍塌、受击 vitality 扣减、`bold` 阈值右移 |
| `M7_CREATURE_MAUL_BP`（T） / `M7_CREATURE_MAUL_VITALITY` / `M7_CREATURE_GUARD_BP` / `M7_CREATURE_GOAL_MONTHS`（T） | 1_500 / 300 / 1_000 / 3 | 月度 hunt 伤害概率/伤害、守遗迹的 ward 加成、目标持续月 |
| `M7_CONFRONT_BASE_BP` / `M7_CONFRONT_MIN_BP` / `M7_CONFRONT_MAX_BP` | 5_000 / 1_000 / 9_000 | `confront_creature` 成功率公式的基线与夹取边界（§3.4） |
| RNG 流（单源 `supernatural/streams.ts`） | `m7_init`、`m7_ruin`、`m7_creature`、`m7_pact`、`m7_realm`、`m7_breakthrough` | 6 条互不扰动；每次抽取按稳定 ID 排序且只在候选合格时抽取一次；`M7_INIT_STREAMS = ['m7_init']` |

### 3.2 遗迹蓝图（`shinobi-m7:ruin-*`，4 个）

| 蓝图 | 省候选（互不相交，`m7_init` 二选一） | wardBP | 关联领域（gate） | 初始持有文物 | 待掉落 relic 蓝图 |
|---|---|---:|---|---|---|
| `shinobi-m7:ruin-cairn-of-the-first-blade` | P1 / P4 | 3_000 | `realm-ember-ward` | `artifact-founder-seal` | `artifact-blade-of-first-clan` |
| `shinobi-m7:ruin-tide-watchers-grotto` | P2 / P5 | 4_000 | `realm-tide-mirror` | `artifact-ward-mask` | `artifact-spirit-lantern` |
| `shinobi-m7:ruin-ash-stair` | P3 / P6 | 5_000 | `realm-ash-cloud` | `artifact-sealed-scroll-case` | `—`（`remainingRelicBlueprintId: null`） |
| `shinobi-m7:ruin-silent-bell-tower` | P7 / P8 | 6_000 | `realm-silent-bell` | `artifact-ash-crown` | `—`（`null`） |

- 落位：对 4 个遗迹蓝图（按 `ruinId` 升序）各抽一次 `nextInt('m7_init', 2)`，在各自 2 省候选组内选省；4 组互不相交 ⇒ 四省必不同。同一 seed 的创建与迁移调用同一 `createInitialSupernatural` 与同一 `m7_init` 流，结果一致。
- 探索结算（纯函数 `resolveRuinExploration`，`explore_ruin` 命令内同步执行；1 次 `m7_ruin` 抽取 `rollBP ∈ [0, 10000)`）：
  - 有效 ward `W = min(9_000, blueprint.wardBP + (该遗迹省内存在活体、`goalKind ∈ {guard, hoard}` 且 `targetRef = 该 ruin` 的生物 ? M7_CREATURE_GUARD_BP : 0))`。
  - 阈值 `L = 10_000 − W`（成功后段起点），`O = L + 1_000`（破盾后段起点）；`approach === 'bold'` 时 `L' = min(9_500, L + M7_RUIN_APPROACH_BOLD_BP)`、`O' = min(9_900, O + M7_RUIN_APPROACH_BOLD_BP)`，取 `L = L'`、`O = O'`（成功带整体右移 500：+5% 成功、−5% 受击，破盾带宽度不变）。
  - `rollBP < L`：若 `remainingRelicBlueprintId !== null` 且该蓝图尚无实例 → outcome `loot`，`ruin_explored` + `artifact_recorded`（holder = 探索者；该事件的首条 provenance 冻结为 `{kind:'recorded', fromRef:{kind:'none'}, toRef:{kind:'character', id: explorer}}`，遗迹来源由事件 `origin: 'ruin_loot'` 记录），`remainingRelicBlueprintId = null`；否则 outcome `lore`，仅 `ruin_explored`。
  - `L ≤ rollBP < O`：若 `wardBroken === false` → outcome `open`，`ruin_explored` + `ruin_opened` + `realm_gate_opened`（同命令 ≤3 事件；`wardBroken = true`，遗迹状态 `open`，绑定 realm 状态 `open`）；若 `wardBroken === true` → outcome `lore`，仅 `ruin_explored`。
  - `rollBP ≥ O`：outcome `ward_strike`，`ruin_explored`，探索者 `vitality = max(1, vitality − M7_RUIN_WOUND_VITALITY)`（不改其它健康字段）。
  - 命令被接受时 `explorationCount += 1`；`wardBroken && remainingRelicBlueprintId === null && heldArtifactId === null && explorationCount ≥ M7_RUIN_MAX_EXPLORATIONS` → 状态 `depleted`（命令或 M7-1 任一处设置，C9 冻结为 M7-1 统一做；拒绝码 `RUIN_EXPLORATION_LIMIT` 在命令入口按 `explorationCount ≥ 6` 判）。
- 侵蚀（M7-1）：`open` 状态遗迹若本月无探索，`erosionMonths += 1`；达到 120 月 → `ruin_collapsed`（`status: 'collapsed'`）；坍塌时其 `heldArtifactId` 所指文物 `artifact_destroyed`（provenance 末条 `destroyed`、holder 变 `none`）、`remainingRelicBlueprintId = null`。`sealed` 遗迹不侵蚀（尚未被发现/开启）。`depleted`（无可掉落且 wardBroken 后探索计数满且无持有文物）不发生新事件，仅状态字段。
- 命令拒绝码见 §6.1；与 M3 地图/M4 战斗/M5 旅行/M6 制度：不读不写这些模块的状态以外的字段，不新增省份/路线/战斗。

### 3.3 文物蓝图（`shinobi-m7:artifact-*`，8 个，每蓝图唯一实例）

| 蓝图 | bandBP | capability | 唯一来源 |
|---|---:|---|---|
| `artifact-founder-seal` | 300 | `sealing` | 初始化放在 `ruin-cairn-of-the-first-blade`（`M7_INITIAL_ARTIFACT_COUNT` 4 件之一） |
| `artifact-ward-mask` | 300 | `warding` | 初始化放在 `ruin-tide-watchers-grotto` |
| `artifact-sealed-scroll-case` | 300 | `insight` | 初始化放在 `ruin-ash-stair` |
| `artifact-ash-crown` | 300 | `insight` | 初始化放在 `ruin-silent-bell-tower` |
| `artifact-blade-of-first-clan` | 600 | `warding` | `ruin-cairn-of-the-first-blade` 的待掉落 relic |
| `artifact-spirit-lantern` | 600 | `binding` | `ruin-tide-watchers-grotto` 的待掉落 relic |
| `artifact-mirror-shard` | 600 | `sustaining` | `realm-tide-mirror` 第 3 次试炼成功赠礼（隐藏文物） |
| `artifact-ember-core` | 600 | `sealing` | `realm-ember-ward` 第 3 次试炼成功赠礼（隐藏文物） |

- `artifactId = deriveStableId('artifact', blueprintId)`：**每蓝图恒 1 实例**，所以「复制禁止/唯一性」是构造性成立 + I-04 检查 `artifact_recorded` 对已存在蓝图拒绝；由内容表 `source` 决定唯一来源（初始 4、遗迹掉落 2、领域馈赠 2），表外的创建路径不存在。
- `insight` 能力把 `path-spirit-awakening` 变为可得（§3.7）；`warding` 无额外数值 buff（能力枚举是未来扩展点，M7 里只被 `insight` 与 UI/查询消费，**不**叠加属性，记入 §11 未验证/简化说明）；band 只进 `escalationTotalBP`。
- 所有权转移：provenance 链 `kind`（6 值）= `recorded`（初始摆放/遗迹掉落/领域馈赠，`fromRef = {kind:'none'}`）、`inherited`（死亡月 M7 清理，继承人由既有 M5 继任排序 `selectM5SuccessionHeir` 同口径）、`gifted`（`transfer_artifact` 命令，actor = 当前持有者本人且活体；目标角色活体、非领域内且持有 intact 文物 ≤2）、`lost`（死亡且无继承人 → holder `{kind:'none'}`）、`realm_granted`（领域第 3 次试炼成功）、`destroyed`（遗迹坍塌）。`artifact_moved` 事件只表达 `inherited`/`gifted`/`lost` 三种转移；掉落与馈赠由 `artifact_recorded` 事件（`origin`: `ruin_loot`/`realm_blessing`）创建/落定 holder。provenance 链不含 `looted`/`recovered` 值：遗迹掉落的 provenance 首条为 `recorded`（`fromRef` = 该 ruin）。provenance 每条 `{monthIndex, eventId, kind, fromRef, toRef}`，`fromRef`/`toRef` 为 `{kind:'character'|'settlement'|'ruin'|'creature'|'none', id}`；`settlement` 与 `creature` holder 类型允许但 M7 无内置转移路径（保扩展位；I-04 仍需合法引用）。文物不可被重新找回（`destroyed` 后不可复活；`lost` 仅发生在无继承人的死亡，`artifact_moved(lost)` 后 holder 为 `none`，M7 无再获取路径）。

### 3.4 生物蓝图（`shinobi-m7:creature-*`，4 种，各 1 只初始实例）

| 物种 | 栖地省（2 省，`m7_init` 二选一） | mightBP | 初始内存全空 |
|---|---|---:|---|
| `creature-stone-ape` | P4 / P5 | 6_500 | 是 |
| `creature-river-serpent` | P2 / P6 | 6_000 | 是 |
| `creature-storm-raven` | P3 / P8 | 5_500 | 是 |
| `creature-ash-fox` | P1 / P7 | 5_000 | 是 |

- 目标（`goalKind` 封闭 5 种；现有重选时点固定优先级 `guard` → `hoard` → `seek_pact` → `hunt` → `wander`，选第一可行）：`wander`（在栖地 2 省间按 `m7_creature` 抽取移动，不产生事件，仅状态更新 `provinceId`）；`guard`（留驻并守护同省某遗迹，提升有效 ward 1000）；`hoard`（留驻，与 `guard` 同效应但触发条件 = 省内无 `up` 目标）；`seek_pact`（有真实合法候选：满足 `pact` 缔结条件，同省有可支付结算账户且可缔结的伙伴在；资格复用普通 NPC pact 规则含伙伴 1/patron 2/世界 8 上限；有合法协约机会先合作，排在 `hunt` 之前；patron 满额不永久锁在无效 `seek_pact`）；`hunt`（无合法协约机会时的回退 = 同省活体角色，按稳定 ID 最小者为候选；按月抽取 `m7_creature` 一次：`M7_CREATURE_MAUL_BP`，成功 `creature_encounter_resolved` outcome `mauled`（vitality −300，写记忆 `attacked`），失败 outcome `sighted`（写记忆 `sighted`）；随后目标清空进入 `M7_CREATURE_GOAL_MONTHS = 3` 月冷却；冷却期只跳过 `hunt`，不跳过 `seek_pact`）
- 记忆条目 `{memoryId, monthIndex, kind, characterId | null, settlementId | null}`，`kind` 为封闭 5 值枚举 `attacked | pacted | pact_broken | driven_off | sighted`；`memoryId = deriveStableId('memory', '<creatureId>|<monthIndex>|<index>')`；≤8 条，按 `(monthIndex, memoryId)` 排序，超限丢最旧。
- 义务 `{pactId, obligationKind: 'tithe_watch'|'pact_service', dueMonthIndex | null}` ≤4 条，只引用活跃 pact；pact 结束时由 M7-3 清理（§5.3）。
- 遇到无合格目标时停在 `wander`；目标过期（`expiresMonthIndex != null && < monthIndex`）→ `creature_goal_changed` reason `expired`。
- 生物不触发经济/人口/账本写入；只写自己的字段、角色 `vitality`（`max(1, vitality − 300)`）与角色 `lastEscapeAttemptMonthIndex` 不动。
- `creature_died` 仅由 `confront_creature` 的 `slay` 成功产生；死体 `status: 'dead'`，目标/义务清空（I-08），记忆保留为历史；`speciesId` 无存活者记「灭绝」（报告口径）。
- `confront_creature` 结算（纯函数 `resolveCreatureConfrontation`，命令内同步；1 次 `m7_creature` 抽取 `rollBP ∈ [0, 10000)`）：`actorBandBP = escalationTotalBP(state, actor)`；`successBP = clamp(5_000 + floor((actorBandBP − creature.mightBP) / 2), 1_000, 9_000)`（`M7_CONFRONT_BASE_BP = 5_000`、`M7_CONFRONT_MIN_BP = 1_000`、`M7_CONFRONT_MAX_BP = 9_000`，非 T 冻结常量）；`rollBP < successBP` 为成功，否则失败。`drive_off` 成功 → `creature_encounter_resolved`(outcome `driven_off`)、生物记忆 `driven_off`、目标清空 `wander` + 3 月冷却；`slay` 成功 → `creature_died`（payload: creatureId, killerCharacterId, approach `slay`）；失败 → `creature_encounter_resolved`(outcome `mauled`，vitality −`M7_CREATURE_MAUL_VITALITY`)、记忆 `attacked`、生物目标设为 `{kind:'hunt', targetRef:{kind:'character', id: actor}}`（持续 `M7_CREATURE_GOAL_MONTHS` 月）。每次 `confront_creature` 恰发 1 个事件（上限 1，见 §5.1）。

### 3.5 Pact 种类（4 种）

| 种类 | patron 类型（合法枚举值） | 什一税（每月，伙伴账户 `consumption`） | 期限 | 授予（仅 `breachCount === 0`） | 额外能力 |
|---|---|---|---|---|---|
| `beast_bond` | `creature`（活体，且可被同省角色缔结） | food 2 | 24 | `M7_PACT_GRANT_BP` | 满足 `path-beast-bond` 前置；生物记忆 `pacted` |
| `spirit_covenant` | `ruin`（该遗迹 `wardBroken`，patron = 遗迹之灵；id = ruinId） | materials 2 | 12 | 同上 | 生物记忆 `pacted`（若有生物同省） |
| `guardian_ward` | `creature` | food 1 | 12 | 同上 | 无 |
| `forbidden_bargain` | `realm`（该领域 `status === 'open'`，patron id = realmId） | materials 3 | 6 | 同上 | 无 |

- 伙伴 = `partnerCharacterId`（活体、可行动、非领域内）+ `settlementId`（伙伴当月必须对它有 `account.spend:<settlementId>` 权限，经冻结 `derivePoliticsAuthority` 口径检查）；`titheResourceId ∈ {food, materials}`（**永不 currency**，currency 144 守恒不变）。
- 缔结触发：玩家 `offer_pact` 命令（`trigger: 'player'`）/ NPC 在 M7-3 自主（`trigger: 'npc'`，候选 = 处于生物/遗迹/领域同省的活体权威持有者，按稳定 ID 升序，用 `m7_pact` 流，每月全局 ≤1 次 NPC 缔结）。`offer_pact` 前置：partner 是 actor 本人且具备 `account.spend:<settlementId>`；`beast_bond`/`guardian_ward` 要求该生物同省且 `goalKind === 'seek_pact'`；`spirit_covenant` 要求遗迹 `wardBroken`；`forbidden_bargain` 要求领域 `open` 且 actor 在 gate 遗迹省。拒绝码见 §6.1。
- 违约：M7-3 当月什一税账户余额不足（不做部分扣款）→ `pact_tithe_shortfall` + `breachCount += 1` + `pact_breached`（reason `tithe_shortfall`）+ 生物/patron 记忆 `pact_broken`；`break_pact` 命令 → `pact_breached`(reason `partner_break`)+`pact_ended`(reason `broken`)、记忆 `pact_broken`。`breachCount === 3` → `pact_ended`(reason `broken`)；`monthIndex ≥ startedMonthIndex + termMonths` → `pact_ended`(reason `fulfilled`)；伙伴死亡 → 当月清理 `pact_ended`(reason `partner_died`)。
- 「不是免费力量」不变式：每个 active pact 必有 1≤titheAmount≤4 与合法账户权限（I-06）；授予值仅当 `breachCount === 0` 计入 escalation（I-11）；违约不会自动恢复（active 期间 breach>0 永久停效直到 pact 结束）。同一角色 1 个 active pact。

### 3.6 灵界蓝图（`shinobi-m7:realm-*`，4 个）

| 领域 | gate 遗迹蓝图 | `realmLocationId`（内容常量） | 隐藏文物（3 次试炼成功赠） |
|---|---|---|---|
| `realm-ember-ward` | `ruin-cairn-of-the-first-blade` | `shinobi-m7:realm-location-ember-ward` | `artifact-ember-core` |
| `realm-tide-mirror` | `ruin-tide-watchers-grotto` | `shinobi-m7:realm-location-tide-mirror` | `artifact-mirror-shard` |
| `realm-ash-cloud` | `ruin-ash-stair` | `shinobi-m7:realm-location-ash-cloud` | `null` |
| `realm-silent-bell` | `ruin-silent-bell-tower` | `shinobi-m7:realm-location-silent-bell` | `null` |

- 进入 `enter_realm`：需该领域 `status === 'open'`、无访客（全域 1 人）、actor 在该领域 gate 遗迹所在省、活体、非囚禁、无 `activeActivityId`；扣 `materials 4`（`consumption` 账本）。**扣款账户选取冻结为**：从 actor 所在省（`character.locationId` 经 m3Map 映射到的省）的归属定居点中取人口最大者（并列取 `settlementId` 最小）的 `materials` 账户，需 actor 对该账户有 `account.spend:<settlementId>` 权限（无权限 `NO_DEBIT_AUTHORITY`；该省无定居点或无归属定居点 `REALM_GATE_AHEAD`；余额 <4 `INSUFFICIENT_STOCK`）。成功 → `realm_entered`，`visitorCharacterId = actor`，`monthsInside = 0`，`trapMonths = 0`，`trialPasses = 0`，`fails = 0`，角色 `locationId = realm.realmLocationId`，`activeActivityId` 保持 null。
- 月度（M7-4，世界月照常推进，不另起 tick）：`monthsInside += 1`；`trapMonths` 若 >0 递减并跳过试炼（`realm_trapped` 只在设置陷阱的当月发一次）；否则抽取 `m7_realm` 一次（`rollBP < M7_REALM_TRAP_BP` → 陷阱：`trapMonths = 1 + nextInt(2)`（1..2），`realm_trapped`；否则试炼：`rollBP' = nextInt(10_000)`，`<= M7_REALM_TRIAL_BP` → `passed`，否则 `failed`；`passed` 累加 `trialPasses`，`failed` 累加 `fails`；`passed` 使 `trialPasses` 达 3 且 `hiddenRelicBlueprintId != null` 且该蓝图尚无实例 → 同月追加 `artifact_recorded`（holder = visitor，provenance `realm_granted`），outcome 记 `blessing`）。`realm_trial_resolved` ≤1/月。
- 退出：`leave_realm`（`trapMonths === 0` 时允许；`trapMonths > 0` → `REALM_TRAPPED`），`realm_exited`(reason `player`)，角色 `locationId` 还原为 gate 遗迹所在省；强制退出：`monthsInside ≥ 12`（reason `timeout`）、`fails ≥ 3`（reason `ejected`）、访客死亡（reason `visitor_died`，死亡月清理）。退出后重置 `monthsInside/trialPasses/fails/trapMonths`，清 `visitorCharacterId`。领域状态 `open` 不关闭。
- 隔离：`realmLocationId` 不在 M1 路线图/M3 省集合内；访客只存在于 `realms[*].visitorCharacterId` + `character.locationId = realmLocationId`；I-07 要求无第二者、无合约/活动引用 realm location、`monthCore` 的 `isRealmBound` 排除该角色出空闲决策与 NPC 合约候选/到达判定；死亡/继任等 M5 冻结阶段照常作用于访客（可在领域内老死：强制退出清理）。存档/加载/导出：领域内访客状态随世界状态完整往返（M7-P-01/06/08）。
- 外部可见性：`realm_*` 事件 `visibility: 'objective'`（全知 UI 可见）；访客之外的角色不因领域内事件获得任何状态变化。

### 3.7 突破路径与有界力量（`shinobi-m7:path-*`，3 条）

| 路径 | 前置（全部是既有状态可见事实） | 说明 |
|---|---|---|
| `shinobi-m7:path-spirit-awakening` | 活体；无本条/任何 `awakened[]` 记录（每角色终身 1 次）；**持有**至少 1 件 `intact` 且 capability 含 `insight` 的文物（`sealed-scroll-case` 或 `ash-crown`） | 文物被转移/销毁后路径不再可得（下次抽取前重判） |
| `shinobi-m7:path-beast-bond` | 活体；无 `awakened[]` 记录；是某个 `kind === 'beast_bond'` 且 `status === 'active'` 的 pact 的 `partnerCharacterId` | 读 `supernatural.pacts` |
| `shinobi-m7:path-forbidden-insight` | 活体；无 `awakened[]` 记录；`civics.knowledge` 中 `shinobi-m6:knowledge-12` 的 `status === 'known'` 且角色 ID ∈ 其 `carrierIds` | 唯一消费 `knowledge-12` 钩子；失传则不可得 |

- 资格判定与抽取（M7-5）：候选人按 `characterId` 升序；仅当 `awakened.length < 6` 且本月尚未有 `breakthrough_achieved`；对每个合格候选取「满足的第一条路径」（路径顺序固定为表中顺序，保证确定）；每次抽取 `m7_breakthrough` 一次，成功概率 `M7_BREAKTHROUGH_BASE_BP = 800`；成功即停（全月 1 次）→ `breakthrough_achieved`（payload：characterId、pathId、breakthroughId、achievedMonthIndex），写入 `awakened[]` 记录 `{breakthroughId, characterId, pathId, tier: 1, achievedMonthIndex, wearMonths: 0, status: 'active', endedMonthIndex: null, endReason: null}`。
- wear 与结束（同月 M7-5 内、按 `breakthroughId` 升序；**顺序冻结为**先对既有 awakened 处理 wear/结束，再评估新成就，新成就在本月 `wearMonths = 0` 不衰减）：active 记录 `wearMonths += 1`；达到 60 且未发过 → `breakthrough_weakened`（`wearMonths === 60`）；达到 120 → `breakthrough_ended`(reason `aged`，`status: 'ended'`)。角色死亡月由 M7 清理发 `breakthrough_ended`(reason `deceased`)（若仍 active；已 ended 不重复）。ended 记录保留（lifetime 占用 1/6，不可再觉醒）。
- `effectiveTierBonusBP(record) = status === 'active' && wearMonths < 60 ? 600 : 0`。
- `escalationTotalBP(state, c) = effectiveTierBonusBP(c) + Σ_{artifact: holder={character,c}, status:'intact'} blueprint.bandBP + Σ_{pact: partner=c, status:'active', breachCount===0} M7_PACT_GRANT_BP`。不变量 I-11：`escalationTotalBP ≤ 2_800`；若 c 没有 `active && wearMonths < 60` 的 awakened 记录则 `≤ 2_200`。由对象上限（3×600 + 400 + 600 = 2_800；3×600 + 400 = 2_200）与 I-04/I-06/I-10 联合保证可达且不可超；schema 仍逐条检查（防御性 + 攻击面覆盖）。
- 不可继承：`awakened[]` 只按 `characterId` 精确匹配；M2 遗传、`m5InheritedBloodlineId`、`heritableTraits` 不读不写；出生不产生 awakened 记录（属性测试断言子代初态无记录、esc基础值 0）。
- 「later generations need not be stronger」：lifetime 记录 ≤6 全世累计 + 每角色 1 次 + 不可继承 + wear 衰减 + 死亡结束 → 任意世代 `Σ escalationTotalBP` 的可行上界不随世代增长；报告层（S-A）按世代统计并披露。

## 4. 数据模型与不变量（决议 4、5、6）

### 4.1 `supernatural` 状态切片（schema 9 新字段，strict）

新世界状态在 M5/M6 字段之上增加 `supernatural`（`m7WorldStateObjectSchema = m5WorldStateObjectSchema.extend({ supernatural: m7SupernaturalSchema })`；C1 契约卡以 zod 对象扩展实现并测试 strict 拒绝多余键）。所有纯规则在 `src/simulation/supernatural/*`（不 import `core/m*Engine*`、`core/m7*`、persistence/workers/app），经依赖注入拿内容与状态投影，返回「状态补丁 + 经济操作 + 事件草稿」，由 `m7Engine.ts`/`monthCore.ts` 应用。

| 字段 | 形状 | 上界 |
|---|---|---|
| `nextPactSerial` / `nextBreakthroughSerial` | 正整数（**仅此两个**序列号：`pactId = formatSequenceId('pact', serial)`、`breakthroughId = formatSequenceId('breakthrough', serial)`；ruin/artifact/creature/realm 的 ID 是内容派生常量，goal/memory 用 `deriveStableId`，不设自由字符串序） | ≤ 1,000,000,000 |
| `ruins[]` | `{ruinId, blueprintId, provinceId, status 'sealed'\|'open'\|'depleted'\|'collapsed', wardBroken, explorationCount 0..6, erosionMonths ≥0, heldArtifactId \| null, remainingRelicBlueprintId \| null}`，按 `ruinId` 排序 | 4 |
| `artifacts[]` | `{artifactId, blueprintId, status 'intact'\|'destroyed', holder: {kind, id \| null}, provenance: [...]}`，按 `artifactId` 排序；provenance 条目 `{monthIndex, eventId, kind, fromRef: {kind, id}, toRef: {kind, id}}` | 8 实例；provenance ≤32 |
| `creatures[]` | `{creatureId, speciesId, provinceId, status 'active'\|'dead', goals: [{goalId, kind, targetRef \| null, startedMonthIndex, expiresMonthIndex \| null}], memory: [{memoryId, monthIndex, kind, characterId \| null, settlementId \| null}], obligations: [{pactId, kind, dueMonthIndex \| null}], cooldownUntilMonthIndex \| null}`，按 `creatureId` 排序 | 4；goals ≤2；memory ≤8；obligations ≤4 |
| `pacts[]`（仅 active） | `{pactId, kind, patronRef: {kind 'creature'\|'ruin'\|'realm', id}, partnerCharacterId, settlementId, titheResourceId 'food'\|'materials', titheAmount 1..4, startedMonthIndex, termMonths 1..24, breachCount 0..3, trigger 'player'\|'npc'}`，按 `pactId` 排序 | 8 |
| `realms[]` | `{realmId, blueprintId, gateRuinId, realmLocationId, status 'sealed'\|'open', visitorCharacterId \| null, enteredMonthIndex \| null, monthsInside 0..12, trapMonths 0..2, trialPasses 0..3, fails 0..3, hiddenRelicBlueprintId \| null}`（`realmLocationId` 由内容常量固定，如 `shinobi-m7:realm-location-ember-ward`），按 `realmId` 排序 | 4 |
| `awakened[]` | `{breakthroughId, characterId, pathId, tier 1, achievedMonthIndex, wearMonths ≥0, status 'active'\|'ended', endedMonthIndex \| null, endReason 'aged'\|'deceased' \| null}`，按 `breakthroughId` 排序 | 6（lifetime，含 ended） |

其它 schema 9 改动：`schemaVersion=9`、`engineVersion='0.9.0'`；`civics`、`economy`、`politics` 与 M6 形状完全一致（M7 不改它们的字段）；事件格式边界 §2.2。

### 4.2 不变量（`createM7WorldStateSchema` 必须逐条检查；属性测试逐条覆盖）

| # | 不变量 | 对应属性测试（`tests/integration/m7Property.test.ts` + `tests/unit/m7State.test.ts`） |
|---|---|---|
| I-01 | 版本：`schemaVersion=9`、`engineVersion='0.9.0'`；世界/控制者 ID 按 §2.1 派生；格式边界：v7 标记前事件格式 ∈1..6、之后全 7、恰 1 个 v7 `world_upgraded` 固定在 `worldUpgradedSequence`（`sourceEngineVersion='0.8.0'`、`sourceSchemaVersion=8`）。 | `m7State.test.ts` 正反例 + `m7Property.test.ts` 「任意 advance 序列后」 |
| I-02 | `supernatural` 切片 strict；数组按稳定 ID 严格升序；ID 唯一且等于 `deriveStableId`/内容约定格式；senior 计数器 > 已出现最大序；上限 §3.1 全部成立（ruins=4、creatures=4、artifacts≤8、pacts≤8、realms=4、awakened≤6）。 | 生成器扰序/加未知键/超上限 MUST 拒绝 |
| I-03 | 遗迹：4 个固定 `ruinId`；`provinceId` 在其蓝图候选组内且四省互异；状态转移只允许 `sealed→open→depleted? / collapsed`，`collapsed` 吸收态；`explorationCount ≤6`；`heldArtifactId` 非 null ⇔ 该文物 holder = `{kind:'ruin', id: ruinId}` 且未 destroyed；`collapsed` ⇒ `remainingRelicBlueprintId === null` 且无持有文物。 | 序列生成器破状态转移/错省/超探索 |
| I-04 | 文物唯一与 provenance：`artifactId === deriveStableId('artifact', blueprintId)`；蓝图 ∈ 内容 8 个且不重复出现；`provenance` 非空、按 `(monthIndex, eventId)` 严格递增；`provenance[0].kind` ∈ `{recorded, forged}` 且 `fromRef = {kind:'none'}`；相邻条 `toRef` 深等 `fromRef`；`holder` = 最后一条 `toRef`；`destroyed` ⇒ `holder = {kind:'none'}` 且末条 kind `destroyed`；`kind` ∈ 封闭 6 值；holder 引用必存在（character 为在世、settlement 在 6..10、ruin 存在、creature 存在、`none` id null）。 | 生成器篡改链/断链/复活 destroyed/死角色持有 |
| I-05 | 文物 band/capability 只来自蓝图：`bandBP(artifactId)` = 蓝图值（300/600）、`capability` ∈ 5 项枚举；每在世角色持有 intact 文物 ≤3。 | 生成器超 3 件 / 伪造超过蓝图 band 的字段 |
| I-06 | Pacts：全部 active；`pactId` 唯一且序 < `nextPactSerial`；kind ∈ 4；patronRef 与 kind 匹配且 patron 活/开（creature 活体、ruin `wardBroken`、realm `open`）；`partnerCharacterId` 在世且非领域内且对 `settlementId` 当月具 `account.spend` 权限；`settlementId` ∈ 定居点；`titheResourceId ∈ {food, materials}`；`1≤titheAmount≤4`；`1≤termMonths≤24`；`breachCount ≤3`；每角色 ≤1、每生物 ≤2、每 patron ruin/realm ≤2；状态内无终态 pact。 | 生成器错配 patron/无权限/超每角色上限 |
| I-07 | 领域与隔离：4 个固定 `realmId` 与 `gateRuinId` 绑定；`status==='open'` ⇔ 对应遗迹 `wardBroken`（且 gate 省匹配）；至多 1 个领域的 `visitorCharacterId` 非 null；访客在世、`locationId === realmLocationId`、无活跃活动、无 `accepted` 合约；且**不存在第二个角色**的 `locationId` ∈ 4 个 realm location id 集合；没有任何 contract/activity/goal 引用 realm location id；`monthsInside ≤12`、`trapMonths ≤2`、`trialPasses ≤3`、`fails ≤3`；`visitor === null` ⇔ 计数全 0。 | 生成器双访客/门外角色带 realm 位置/`open` 但门未开 |
| I-08 | 生物：4 个固定 `creatureId`；`speciesId` 与内容 1:1；`provinceId` ∈ 该种栖地 2 省；`status ∈ {active, dead}`；`goals.length ≤2` 且 goal kind ∈ 5 个枚举、`targetRef` 类型匹配（`hunt`→在世 character、`guard`/`hoard`→该省 ruined? 遗迹 id、`wander`→无、`seek_pact`→null）；`memory ≤8` 且按 `(monthIndex, memoryId)` 升序；`obligations ≤4` 且只引用 pacts 里存在的 `pactId`；`dead` ⇒ 无 goals/obligations/cooldown。 | 生成器塞死生物目标/悬挂 pactId/超记忆 |
| I-09 | 突破与有界：`awakened` 每 `characterId` ≤1（终身）；`characterId` 存在且已记录「曾活」；`pathId` ∈ 3；`status ∈ {active, ended}`；`ended` ⇔ `endedMonthIndex !== null && endReason !== null`；`ended` 记录不可回到 `active`；`active` 记录 `characterId` 在世（死亡月清理后不留在 active）；`tier === 1`。 | 生成器复活 ended / 重复角色 / 死角色 active |
| I-10 | 稀有与不可继承：`awakened.length ≤6`；同一月份 `breakthrough_achieved` 事件 ≤1（由 events 窗口 + 月末重建检查，月 0/迁移 0 条）；`active` 的 `wearMonths` 与其 `achievedMonthIndex` 的月差一致（`wearMonths ≤ monthIndex − achievedMonthIndex` 且 active 且未 ended）；`breakthrough_weakened` 至多 1 条/记录/world；子代出生无 awakened 记录（由 I-09 每角色 ≤1 + 事件来源检查覆盖，另加出生属性测试）。 | 生成器同月 2 次 achievement / 伪造 wear |
| I-11 | 升级上界：对每个在世角色 `escalationTotalBP ≤ 2_800`，无 `active && wearMonths<60` 记录者 `≤ 2_200`（公式纯派生、逐条重算）。 | 生成器持 4 件文物 / 2 个 pact / 伪造高 band |
| I-12 | 守恒：沿用 M6 的 I-03/I-04/I-10：全部账户 currency 合计 144（M7 不新增 currency 来源；pact 只花 food/materials）；`Σ settlements.population + casualtiesTotal = 6000`；账本月上限 548（月 0 仍 256）、保留尾巴 1,096；paired 转移两条相反 delta。 | 任何命令/序列后恒成立 + 生成器往 pact 塞 currency |
| I-13 | 预算与来源：格式 7 事件预算类 ∈ `M7_EVENT_BUDGET_CLASSES`（24 类）；来源与类配对表（`M7_BUDGET_SOURCE_CLASSES`）拒绝未知类与错配来源；月包络 ≤ 2,119、月 0 ≤ 850、迁移 ≤55；每事件 ≤4,096 字节、参与者规范排序；每类月上限 §6.2。 | 预算守卫属性测试（复用 `m6Budget` 同构生成器） |
| I-14 | 月度计数：`currentMonthBudgetCounts` 24 类严格等于由当月事件重算值（沿用 M6 口径）；`currentMonthEventCount`、`currentMonthCommandExecutionIds`、`currentMonthBirthCount` 与事件窗口一致；`nextPactSerial`/`nextBreakthroughSerial` 严格 > 已出现最大序。 | 计数重建属性测试 |
| I-15 | 事件引用完整性：任何 `supernatural` 事件的 payload 引用的 ruin/artifact/creature/pact/realm/character/settlement id 在事件月份合法存在（或为该事件创建/删除的对象）；`artifact_moved` 的 `causalRefs` 非空或含源目标；事件预算类与「命令-authored ⇒ `public_command`」「月度阶段-authored ⇒ 对应 `*_monthly`」一致。 | 事件生成器 + 事件流对照属性 |
| I-16 | 无悬挂活跃引用（月末清理后）：在世角色的 `activeActivityId` 指向的活动存在；无 `accepted` 合约以领域内角色为 recipient；无 creature obligation 引用不存在的 pact；无 relic state 指向不存在的 artifact；无 awakened active 指向死人；无 pact 指向死 patron 或死 partner。 | 任意 `advance` 序列后的末态断言（最关键的跨 seam 属性） |

### 4.3 受控涌现确定性约束

- 所有 M7 随机性只经 §3.1 的 6 条独立 RNG 流；流名常量集中在 `src/simulation/supernatural/streams.ts`；RNG 原语仍只许 `rng.ts`（`v2/no-seed-bypass` 不变）。
- `RngStreams.fromSeed` 的允许地点新增 `src/simulation/core/m7WorldCreation.ts`（M7 世界创建/迁移初始化的 `m7_init` 实例）；月度流一律 `RngStreams.fromSnapshot(draft.rng)`（`monthCore` 内唯一的 `fromSnapshot` 调用）。
- 候选、结算、记忆清理一律按稳定 ID 排序；同月同类事件相对顺序 = 阶段号 × 稳定 ID。
- 玩家与 NPC 共用同一规则函数；玩家命令只跳过「需求/位置条件或概率门」中的**概率门**不适用——M7 命令本身确定（探索抽取用 `m7_ruin` 流），NPC 与玩家调用同一抽取值函数与同一候选规则，区别只在触发源（`trigger` 字段）。
- M7 初始化（`m7_init`）不得触碰世界 `rng` 快照的 M0–M6 流（新的 `RngStreams.fromSeed` 实例独立）；月度阶段的新流名从快照的 seed 惰性派生（`rng.ts` 现状），不改既有流的状态字节：同种子 M6 世界与 M7 世界在首次 M7 抽取前 `world.pulse/character.roster/character.ai` 状态相同（前缀对照与 M5/M6 golden 哈希不动的依据）。
- 自然可达性原则：自然场景验收行为必须给出前置条件、可达路径与优先级竞争分析，并由有界分支/集成属性证明无结构性遮蔽。有限种子硬门检验实际表现，不能替代设计可达性论证；可达性论证也不能替代硬门。暂存夹具不能填补自然门计数。

## 5. 规则细则（决议 6–12）

### 5.1 命令面（`src/simulation/core/m7Commands.ts`，信封同 M5/M6：`{commandId, actorId, expectedRevision, kind, payload}`，payload strict）

| kind | payload | 权限/前提 | 事件（上限） | 新建拒绝码（`M7_ONLY_REJECTION_CODES`） |
|---|---|---|---|---|
| `explore_ruin` | `{actingCharacterId, ruinId, approach: 'cautious'\|'bold'}` | acting 必须等于 `actorId`（7 条命令统一，防代他人行动）；活体、非囚禁、非领域内；`character.locationId === ruin.provinceId`；ruin `status !== 'collapsed'` 且 `explorationCount < 6` | `ruin_explored` + ≤1（`artifact_recorded` \| `ruin_opened`）→ ≤3（首破盾当月另发 `realm_gate_opened`） | `RUIN_NOT_FOUND`、`RUIN_NOT_ACCESSIBLE`、`RUIN_COLLAPSED`、`RUIN_EXPLORATION_LIMIT`、`NOT_AT_RUIN_PROVINCE`、`CHARACTER_UNAVAILABLE`、`INVALID_APPROACH` |
| `confront_creature` | `{actingCharacterId, creatureId, approach: 'drive_off'\|'slay'}` | acting 必须等于 `actorId`；活体、非囚禁、非领域内；`locationId === creature.provinceId`；creature active | `creature_encounter_resolved` 或 `creature_died`（恰 1）→ ≤1 | `CREATURE_NOT_FOUND`、`CREATURE_DEAD`、`NOT_AT_CREATURE_PROVINCE`、`CHARACTER_UNAVAILABLE`、`INVALID_APPROACH` |
| `offer_pact` | `{actingCharacterId, kind, patronRef: {kind, id}, settlementId}`（**不含 `termMonths`**：期限固定取 §3.5 内容值，少一个可变入口） | acting 必须等于 `actorId`；对 `settlementId` 有 `account.spend:<settlementId>`；patron 类型与 kind 匹配（§3.5）；每角色 ≤1 活跃 pact；每 patron 上限；生物 patron 须同省且 `goalKind === 'seek_pact'`（`beast_bond`/`guardian_ward`）；`spirit_covenant` 须 ruins 内该 ruin `wardBroken`；`forbidden_bargain` 须 realm `open` 且 actor 在 gate 遗迹省 | `pact_formed`（1） | `PACT_KIND_MISMATCH`、`PATRON_UNAVAILABLE`、`PACT_PATRON_LIMIT`、`PACT_PARTNER_LIMIT`、`NO_DEBIT_AUTHORITY`、`CHARACTER_UNAVAILABLE` |
| `break_pact` | `{actingCharacterId, pactId}` | acting 必须等于 `actorId`；actor 是该 pact 的 `partnerCharacterId` | `pact_breached` + `pact_ended`（≤2） | `PACT_NOT_FOUND`、`NOT_PACT_PARTNER`、`CHARACTER_UNAVAILABLE` |
| `transfer_artifact` | `{actingCharacterId, artifactId, recipientCharacterId}` | acting 必须等于 `actorId`；actor 是该 intact 文物的当前 holder；recipient 在世、非领域内、持有 intact 文物 ≤2 | `artifact_moved`（1） | `ARTIFACT_NOT_FOUND`、`ARTIFACT_NOT_HELD`、`RECIPIENT_UNAVAILABLE`、`ARTIFACT_HOLDER_CAP` |
| `enter_realm` | `{actingCharacterId, realmId}` | acting 必须等于 `actorId`；活体、非囚禁、无 `activeActivityId`、`locationId` 在该 realm gate 遗迹省；realm `open` 且无访客；有 spend 权限的定居点账户可付 `materials 4`（账户选取规则 §3.6） | `realm_entered`（1） | `REALM_NOT_FOUND`、`REALM_SEALED`、`REALM_OCCUPIED`、`NOT_AT_GATE_PROVINCE`、`REALM_GATE_AHEAD`（gate 省无定居点账户）、`NO_DEBIT_AUTHORITY`、`INSUFFICIENT_STOCK`、`CHARACTER_UNAVAILABLE` |
| `leave_realm` | `{actingCharacterId, realmId}` | acting 必须等于 `actorId`；actor 是该 realm 访客；`trapMonths === 0` | `realm_exited`（1） | `REALM_NOT_FOUND`、`NOT_REALM_VISITOR`、`REALM_TRAPPED` |
| `create_birth`（D40，冻结 M5/M6 命令） | 冻结 M5/M6 `create_birth` 同形：`{templateId, locationId, biologicalParentIds: string[], socialParentIds: string[]}`（strict） | 复用冻结 M5/M6 payload/资格/拒绝码：模板先 M1 后 M5 pack；地点须在模板 `initialLocationIds`；biological parent 在世、年龄 ≥ `minBiologicalParentAgeMonths`；parentage 无重复/无环；容量与当月出生上限沿用 M5/M6；`actorId` 仍须等于当前受控角色 | 冻结 3 事件：`character_born`、`parentage_established`、`character_initialized`（均 `public_command`）→ 3；沿用既有 cap 5（`M7_COMMAND_EVENT_CAPS.create_birth` 继承 `M5_MAX_ORDINARY_COMMAND_EVENTS`） | `UNKNOWN_TEMPLATE`、`UNKNOWN_LOCATION`、`LOCATION_NOT_ALLOWED`、`PARENT_TOO_YOUNG`、`UNKNOWN_CHARACTER`、`PARENT_DECEASED`、`INVALID_PARENTAGE`、`CHARACTER_CAP`、`BIRTH_MONTH_CAP`、`INVARIANT_VIOLATION`（全部沿用冻结 M5/M6，无新拒绝码） |

（`offer_pact` payload 最终冻结为 `{actingCharacterId, kind, patronRef, settlementId}`；正文不保留 `termMonths`。）
- D40（2026-12-20 architect 裁定 `t_4aabcb6d` RULING B）：`create_birth` 是 M7 公开面唯一追加的冻结旧命令；不新增事件类型、预算类、不变量或上限（月硬上限 2,119 不变），其它 M5/M6 legacy kind 仍 `INVALID_COMMAND`。
- `M7_COMMAND_EVENT_CAPS`：`explore_ruin 3`、`confront_creature 1`、`offer_pact 1`、`break_pact 2`、`transfer_artifact 1`、`enter_realm 1`、`leave_realm 1`；每命令仍占 1 个 64 执行名额、走既有 `public_command` 类；`M7_MAX_PUBLIC_COMMAND_EVENTS = 5` 不变、`start_combat` 打包上限公式不变（342）。
- 拒绝：不产生事件、不改状态、不消耗 ledger；`commandLog` 幂等沿用；与既有 `M5_REJECTION_CODES`/`M6_ONLY_REJECTION_CODES` 重名者复用不另起。
- 命令驱动的死亡：M7 命令不产生 `character_died`（`confront` 失败只扣 vitality、`ward_strike` 只扣 vitality）。

### 5.2 月度阶段顺序（决议 13）

沿用 M6 核实顺序（`m6Engine.ts:3911-4722`）：`month_advanced` → M1 活动推进/到达 → 健康恢复 → NPC 逃脱 → 经济结算 → 合约完成/到期 → NPC 合约接受 → 死亡/继承/家族首领继任与空缺 → 死者健康清理 → 政治月 → NPC 空闲决策 → **M6-1..M6-6（`runM6CivicsMonthly`）** → **M7-1..M7-5** → 计数/预算校验与 `createM7WorldStateSchema.parse` 提交。

规则：
- M5 各阶段与 M6 civics 阶段顺序与行为**一字不改**；唯一进入既有阶段的新语义是 `monthCore.isRealmBound` 排除钩子（只对 M7 世界生效：领域内访客不进 `idleAtStart`、不被选为 NPC 合约候选、其到达不计入 `reach_province` 完成）；M6 冻结引擎不使用 core，M5/M6 黄金哈希与事件前缀不受影响。
- M7 阶段全部追加在 M6 civics 之后、计数校验之前，按表顺序；每阶段只读前面已落定状态与本月已发生事件；任何 `M7MonthFailure` 整月原子拒绝（同 M6）。各阶段私有 RNG 抽取全部来自共享的 `streams`（`fromSnapshot`），`draft.rng = streams.snapshot()` 在最终提交前写回（`monthCore` 统一做）。

| 阶段 | 内容（按稳定 ID 升序） | 每类事件上限 | 交互 |
|---|---|---|---|
| M7-1 `ruin_erosion` | 对 4 处遗迹（按 `ruinId` 升序）：`open` 且本月无 `ruin_explored` 事件 → `erosionMonths += 1`；≥120 → `ruin_collapsed` + 其持有文物 `artifact_destroyed`（允许同月多处达阈值各坍：上限 4 坍 + 8 销毁 = `ruin_monthly` 12）；并按 §3.2 判据把满足条件者置为 `depleted`（无事件） | `ruin_monthly` 12 | 读命令期 `ruin_explored` 月份与 `explorationCount`；不写角色 |
| M7-2 `creature_monthly` | 对 4 只活体生物：过期目标清理；无目标时选新目标（`guard` 同省有未坍且未 depleted 遗迹优先于 `hoard`，否则 `seek_pact`（有真实合法候选，复用普通 NPC pact 资格；只读临时投影，M7-3 用真实状态重验），否则 `hunt`（同省有活体可猎角色；无合法协约机会时的回退），否则 `wander`——顺序固定为 `guard → hoard → seek_pact → hunt → wander`，选第一可行；`hunt` 同月立即结算一次 `m7_creature`：成功 `mauled` 扣目标 vitality 300 + 记忆 `attacked`，失败 `sighted`；随后目标清空 + 冷却 3 月）；目标变化发 `creature_goal_changed`（≤1/只/月），遭遇发 `creature_encounter_resolved`（≤1/只/月） | `creature_monthly` 8（4×2） | 只写生物字段、角色 `vitality`（`max(1, −300)`）、记忆；不写经济/人口；读 `realms` 排除领域内角色 |
| M7-3 `pact_monthly` | 先清理（§5.3：伙伴死 → `pact_ended` partner_died 并清 obligation/感情）、再 NPC 自主缔结（≤1/月，`m7_pact`）、再税：对每个 active pact：余额 < titheAmount → `pact_tithe_shortfall` + `breachCount+1` + `pact_breached`（若达 3 → `pact_ended` broken）；足额 → `consumption` 账本各 1 条（每 pact 合并 1 条账本）；到期末 → `pact_ended` fulfilled | `pact_monthly` 24（8×3：形成/短缺或毁约/结束各 ≤1 per pact） | 写 `economy`（仅 food/materials 消耗，≤8 条/月）、`pacts`、生物记忆；`ended` 的 pact 移出 `pacts[]` |
| M7-4 `realm_monthly` | 若存在访客：`monthsInside += 1`；`trapMonths>0` → 递减（本月不发事件，上月的 `realm_trapped` 已记状态）；否则抽 `m7_realm`：陷阱/试炼（§3.6）；`trialPasses` 达 3 且隐藏文物可得 → 本阶段追加 `artifact_recorded`（≤1）并把 outcome 记 `blessing`；随后强制退出判定（`monthsInside ≥ 12` → timeout；`fails ≥ 3` → ejected；访客若在本月 M5 死亡阶段已死 → visitor_died 优先于 trial，不再抽流）：`realm_exited` + 恢复 `locationId` | `realm_monthly` 4 | 只写 `realms`、访客 `locationId`、可选新文物；不写经济/账本（入口成本在命令账本） |
| M7-5 `breakthrough_monthly` | 先对既有 `awakened` active 记录（按 `breakthroughId`）：`wearMonths += 1`；`==60` → `breakthrough_weakened`；`>=120` → `breakthrough_ended`(aged)；本月死亡且仍 active 的由清理发 `breakthrough_ended`(deceased)（含在 M7-5 的死亡清理，保证事件在月内、计数归属 `breakthrough_monthly`）；再选新成就候选（§3.7、按 `characterId` 升序、命中即停）；写 `awakened[]` 与 `breakthrough_achieved` | `breakthrough_monthly` 13（1 achieved + ≤6 weakened + ≤6 ended） | 读角色活体、文物 holder、pacts、`civics.knowledge`（knowledge-12 状态/载体）；不写经济/属性/遗传 |

### 5.3 阶段转换与清理责任表（决议 6，写成不变式 I-16 的测试）

| 转换（触发月/阶段） | 清理 owner（阶段） | 必须做的事（事件） | 不变式测试断言 |
|---|---|---|---|
| 角色死亡（M5 mortality / 死亡清理） | M7-2/M7-3/M7-5 的死亡清理（在各自阶段开头用本月死亡名单 `character_died` 事件/状态差判定，**同月内**） | 文物持有人在世→继承人（M5 继任排序口径；无继承人 → holder `none`，`artifact_moved` reason `lost`）；pact 伙伴 → `pact_ended`(partner_died) 并移出 `pacts[]` 与生物 obligations；active awakened → `breakthrough_ended`(deceased)；领域访客 → `realm_exited`(visitor_died) 并清 visitor 字段；`hunt` 目标为死者 → 目标清空 | 死亡月结束不变量 I-16：无死角色 holder、无 active awakened 指向死人、un pact 引用死 partner、无 visitor 指向死人 |
| 遗跡坍塌（M7-1） | M7-1 | 持有文物 `artifact_destroyed`；`remainingRelicBlueprintId = null`；绑定领域若未 open 则永不 open（`gate` 崩） | I-03：collapsed ⇒ 无剩余 relic、无持有文物；I-04：destroyed 末条 provenance 与 holder none |
| Pact 结束（M7-3 或 `break_pact`） | M7-3 / 命令执行点 | 移出 `pacts[]`；清所有引用它的生物 obligations；写 patron 记忆 `pact_broken`（违约）或保留（fulfilled） | I-08/I-16：obligations 的 pactId 必在 `pacts[]` |
| 领域退出（命令/M7-4 强制/死亡） | `leave_realm` / M7-4 | 恢复访客 `locationId` 为 gate 省，清 visitor/计数，`realm_exited` 一条 | I-07：visitor null ⇔ 计数 0；无 realm location 悬挂 |
| 突破结束（M7-5 aging/死亡） | M7-5 | `status ended`、`endedMonthIndex`、`endReason`；不做复活 | I-09/I-10 |
| 继任/迁居（M5 阶段） | 不归 M7（M5 owner） | 只读结果；不写角色位置/继任 | 前缀对照测试 + I-16 |
| 删除/改名一个被引用的名字（dangling 政策） | 改名的卡（coder） | 卡片必须先全仓 grep 该名字（事件类型、拒绝码、状态键、owner 文件名、本地化键、测试、fixtures），同一张卡处理全部引用点；不允许「先删后补」 | 每卡证据规则：`grep -rn` 输出附 handoff；reviewer 复核 |

### 5.4 查询与检查器

`src/simulation/core/m7Queries.ts` 新增 6 个只读查询：`listRuins`（含 wardBroken/探索数/侵蚀/持有物）、`listArtifacts`（含 provenance 链、band、capability、holder）、`listCreatures`（目标/记忆/义务/栖地）、`listPacts`（含 patron、tithe、breachCount、期限）、`listRealms`（gate 状态、访客、月数）、`listBreakthroughs`（awakened 记录、wear、有效 tier 加成、escalationTotalBP 及构成）。既有历史/角色检查器扩展：角色页显示「持有文物 / 是否 awakened / 是否领域访客 / 是否 pact 伙伴」；历史页对 23 个新事件类型按 zh-CN 渲染。

### 5.5 UI（`src/app/m7App.ts`、`m7View.ts`、`m7Localization.ts`；不编辑 `m6App.ts`/`m6View.ts`/`m6Localization.ts`，除为复用既有符号且卡内单列）

「超自然」页签，6 个分区（足以验收 3 门）：**遗迹**（4 处：省/wardBroken/剩余探索/状态 + 探索按钮与禁用原因 + approach 选择）、**文物**（持有/位置、band、能力、provenance 时间线、赠送控件）、**生物**（4 只：栖地/目标/记忆/义务 + confront 控件与原因）、**契约（Pacts）**（活跃列表、什一税、违约计数、期限、缔结与毁约控件）、**灵界**（开放状态、访客、月数/试炼/被困、进入/退出按钮）、**突破**（awakened 列表、路径、wear、有效加成、可见的 escalationTotalBP 构成说明）。
- 所有可点击动作不可用时显示 zh-CN 原因（沿用 M5/M6「禁用动作说明原因」+ `aria-describedby`）；390×844 无文档水平溢出；键盘可达。
- 本地化：23 个新事件类型、全部 M7 拒绝码、4 遗迹名、8 文物名、4 生物名、4 pact 名、4 领域名、3 路径名、能力名、状态名都需 zh-CN 键，`tests/app/m7Localization.test.ts` 先红后绿逐项断言存在；ID 不直接展示（用序号键或内容键）。
- M6 面板复用：本 M7 页签独立渲染；若为复用只读适配需要 `m7View` 内薄封装，不复制 3k+ 行既有视图；`m6View.ts` 的类型字面量兼容性**未验证**（UI 卡第一步 typecheck 证实）。
- D40 子嗣控件：在「世界与推进」区追加最小「子嗣」块（`m7-birth-template`、`m7-birth-location`、`m7-birth` 生育子嗣按钮、`m7-birth-reason` 禁用原因），提交冻结 `create_birth`（`biologicalParentIds = [当前受控角色]`、`socialParentIds = []`），成功走 `reloadAfterMutation()`；不开放 sandbox/travel/succession/teaching/focus/combat 等其它旧控件。

## 6. 事件目录与预算（决议 13）

### 6.1 23 个新严格事件类型（格式 7，`m7Types.ts`；`world_upgraded` 沿用类型名以 v7 重发为迁移标记；M1–M6 事件经 M5/M6 先例的桥接变体以格式 7 重发）

| 类型 | 预算类 | 关键 payload |
|---|---|---|
| `ruin_discovered` | initialization / migration | ruinId, blueprintId, provinceId |
| `ruin_opened` | public_command | ruinId, provinceId, explorerCharacterId |
| `ruin_explored` | public_command | ruinId, explorerCharacterId, approach, rollBP, outcome `loot\|lore\|open\|ward_strike`, vitalityAfter |
| `ruin_collapsed` | ruin_monthly | ruinId, provinceId, destroyedArtifactIds[] |
| `artifact_recorded` | initialization / migration / public_command（ruin_loot）/ realm_monthly（realm_blessing） | artifactId, blueprintId, origin `initial\|ruin_loot\|realm_blessing`, holderRef, bandBP, capability |
| `artifact_moved` | public_command（gifted）/ artifact_monthly（inherited、lost） | artifactId, fromRef, toRef, reason `inherited\|gifted\|lost`（仅 3 种转移由本类型表达；掉落/馈赠走 `artifact_recorded` 的 `origin`：`ruin_loot`/`recovered`/`realm_blessing`。provenance 链的 `kind` 枚举为 6 值：`recorded\|inherited\|gifted\|lost\|realm_granted\|destroyed`） |
| `artifact_destroyed` | artifact_monthly | artifactId, reason `ruin_collapsed` |
| `creature_sighted` | initialization / migration | creatureId, speciesId, provinceId |
| `creature_goal_changed` | creature_monthly | creatureId, fromKind, toKind, reason `decided\|cooldown\|expired\|encounter` |
| `creature_encounter_resolved` | creature_monthly / public_command | creatureId, characterId, source `hunt\|confront`, approach, outcome `mauled\|sighted\|driven_off`, vitalityAfter |
| `creature_died` | public_command | creatureId, killerCharacterId, approach `slay` |
| `pact_formed` | public_command / pact_monthly | pactId, kind, patronRef, partnerCharacterId, settlementId, titheResourceId, titheAmount, termMonths, trigger `player\|npc` |
| `pact_tithe_shortfall` | pact_monthly | pactId, settlementId, resourceId, required, available, breachCount |
| `pact_breached` | public_command / pact_monthly | pactId, reason `tithe_shortfall\|partner_break`, breachCount |
| `pact_ended` | public_command / pact_monthly | pactId, reason `fulfilled\|broken\|partner_died`, endedMonthIndex |
| `realm_gate_opened` | public_command | realmId, gateRuinId, provinceId |
| `realm_entered` | public_command | realmId, visitorCharacterId, settlementId, costMaterials |
| `realm_trial_resolved` | realm_monthly | realmId, visitorCharacterId, outcome `passed\|failed\|blessing`, trialPasses, fails |
| `realm_trapped` | realm_monthly | realmId, visitorCharacterId, trapMonths |
| `realm_exited` | public_command / realm_monthly | realmId, visitorCharacterId, reason `player\|timeout\|ejected\|visitor_died` |
| `breakthrough_achieved` | breakthrough_monthly | breakthroughId, characterId, pathId, achievedMonthIndex |
| `breakthrough_weakened` | breakthrough_monthly | breakthroughId, characterId, wearMonths, effectiveTierBP |
| `breakthrough_ended` | breakthrough_monthly | breakthroughId, characterId, reason `aged\|deceased`, endedMonthIndex |

**计数修正（本表内闭环）**：`artifact_moved`/`artifact_destroyed` 的月度来源（继承/`lost`/坍塌销毁）需要一个月度预算类。**冻结**：新增第 6 个 M7 预算类 `artifact_monthly`，上限 `M7_ARTIFACT_MONTHLY_CAP = 8`（≤8 件文物各 1 条/月：继承/丢失或销毁）；`artifact_moved` 财政归属 `public_command`（gift）或 `artifact_monthly`（继承/lost）；`artifact_destroyed` 归 `artifact_monthly`（折叠进 ruin 坍塌同月）。据此：M7 新预算类 = **6 类**（`ruin_monthly` 12、`artifact_monthly` 8、`creature_monthly` 8、`pact_monthly` 24、`realm_monthly` 4、`breakthrough_monthly` 13），`currentMonthBudgetCounts` = 18 + 6 = 24 类；独立类上界总和 = 2,018 + (12+8+8+24+4+13) = 2,018 + 69 = **2,087**；遭遇月包络 = 2,087 − 5 = **2,082**；无遭遇月包络 = 2,087 − 22 = **2,065**；月硬上限 `M7_MAX_EVENTS = M7_MONTH_EVENT_CAP = 2,087 + 32 = 2,119`；`advance` 结果上限 = 2,119 × 600 = **1,271,400**；月 0 初始化 = 512 + 6 + 12 = **530**，月 0 包络 = 530 + 320 = **850**；迁移 `M7_MAX_MIGRATION_EVENTS = 42 + 1 + 12 = 55`；账本月上限 `M7_LEDGER_MONTHLY_CAP = 540 + 8 = 548`、月 0 = 256、尾巴 = 1,096、`M7_MAX_LEDGER_ENTRIES = 1,096`；`M7_MAX_ACCOUNTS = M6_MAX_ACCOUNTS`（M7 不新增账户）。

（`ruin_collapsed` 的 `destroyedArtifactIds` 固定为空数组，被销毁文物由 `artifact_destroyed` 单独记录（2026-12-25 按现有代码更正）；`realm_gate_opened` 与 `ruin_opened` 同时发生在破盾命令内，故 `explore_ruin` 上限 3。）

### 6.2 预算重算表

| 预算类/上界 | M7 值 | 推导 |
|---|---:|---|
| M6 的 18 类（inherited_pipeline 642、economy 10、contract 240、politics 85、public_command 315/310/320、combat 22、captivity 256、health 128、clan_leadership 4、sandbox 64、player_action 64、institution 90、village 1、knowledge 54、nation 23、war 20） | 同 M6 | 世界规模（角色/定居点/制度/战争/知识上限）未变 |
| `ruin_monthly` | 12 | 4 条坍塌加 8 条保守余量；销毁事件实际计入 `artifact_monthly`（2026-12-25 更正） |
| `artifact_monthly` | 8 | ≤8 件文物各 ≤1 条继承/丢失/销毁（与坍塌同月仍守恒计数） |
| `creature_monthly` | 8 | 4 只 ×（≤1 goal_changed + ≤1 encounter_resolved） |
| `pact_monthly` | 24 | 8 活跃 ×（≤1 formed/结束 + ≤1 短缺/毁约）→ 保守 8×3 |
| `realm_monthly` | 4 | 1 访客 ×（≤1 trial_resolved + ≤1 trapped + ≤1 exited + 余量 1） |
| `breakthrough_monthly` | 13 | `1 achieved + 6 weakened + 6 ended` |
| 独立类上界总和 | 2,087 | `2,018 + 69` |
| 遭遇月 / 无遭遇月包络 | 2,082 / 2,065 | `2,087 − 5` / `2,087 − 22` |
| 月硬上限 = 事件窗口上限 | 2,119 | `2,087 + 32` |
| 月 0 初始化 / 包络 | 530 / 850 | `512 + 6 civics + 12 M7` / `530 + 64×5` |
| 迁移 | 55 | `42 + 1 v7 标记 + 12 M7 初始` |
| 账本月 / 月 0 / 尾巴 | 548 / 256 / 1,096 | `540 + 8 什一税账本条`；月 0 无 M7 活动；`548×2` |
| `currentMonthBudgetCounts` | 24 类 | M6 的 18 + 6 |

- 迁移月与月 0 计数规则沿用 M6「迁移月用 effectiveTotal」；M7 初始事件计入 `migration`/`initialization`，不计入 `*_monthly`。
- `M7_BUDGET_SOURCE_CLASSES` 与 M6 同构，复制并加 6 类；守卫 `checkM7EventBudget` 拒绝未知类与错配来源（未知 `budgetClass`、来源 `'advance'` 却挂 `public_command` 类等）。`M7_COMMAND_EVENT_CAPS` 与月类上限的算术一致性由 `tests/unit/m7Budget.test.ts` 重算 §6.2 全表。

## 7. 机械层与 v3 流程义务（决议 15，层 2/层 3；本卡只定文档/脚本边界，不实施）

| 层 | M7 义务 | 归属卡 |
|---|---|---|
| 层 1（已见 §2.5） | `supernatural` 导入边界 lint 块；`m7WorldCreation.ts` 的 SEED 豁免；时钟 owner 加 `m7Store.ts`/`m7App.ts`；`ARCHIVE_MODULES`/`ARCHIVE_PUBLIC_NAMES` 扩 m6+m7 | C12 |
| 层 2 | `tests/tools/lintRules.test.ts` 正反例（supernatural 不得 import `core/m*Engine*`/`core/m7*`、persistence/workers/app；`Math.random`/时钟/`fromSeed` 覆盖）；死代码检查新导出须被引用否则只许 `tools/dead-code-allowlist.json` + 原因；`npm run lint` 全绿 | C12 + 各卡 |
| 层 3 变异 | `tools/mutation-catalog.ts` 扩 `M7_MUTANTS`（**MUT-28..35，8 条**），`tools/mutation-run.mts` 目录枚举加 `'m7'`（现 `:26,47,134` 只有 `m5\|m6`，同时加 `--catalog m7` 与 `validateCatalog(catalog, 8)`；脚本键 `mutation:report:m7` → `artifacts/m7-mutation --min-killed-rate 0.8 --catalog m7`，不进 `check`）；8 条建议：①探索 lootBP 阈值反号 ②文物 provenance 链不断开但允许多蓝图实例（`artifact_recorded` 对已存在蓝图不拒）③pact 税不扣 ④pact 违约不减授予 ⑤领域双访客（`REALM_OCCUPIED` 检查删）⑥breakthrough 全月多次（`breakthrough_monthly_cap` 删）⑦escalation 上界 off-by-one / 忽略 wear 衰减 ⑧creature hunt 目标含领域内角色。具体锚点由 C12 定，杀率 ≥0.8 | C12 |
| 层 3 存档 | `m7-portable-archive.json` 由真实 M7 writer 生成（`tools/gen-compat-fixtures.mts` 扩展），`compat-expected.json` 每条链加 `hashM7WorldState`；`m6-portable-archive.json` 作 M6→M7 迁移输入；`m7-portable-archive.json` 是 M8 canary；**四类存档测试**（M6→M7 迁移、旧档加载、损坏导入、中断写入）由 C10 写、reviewer 独立跑 | C10 + C12 |
| 层 3 golden | `m7-public-24m`（公共命令 bot，24 月，进 `npm test`，种子 `m7-golden-public-1`）、`m7-staged-ruin-24m` 或 `m7-natural-emergence-120m` 至少 1 个 CLI 场景（固定种子 + 哈希基线，放 `tests/fixtures/golden-run-m7-*.json`）；M5/M6 现有 5 份 golden 与快照字节不变；`golden-run.mts` 扩展注册 | C12 |
| 层 3 场景/性能 | `tools/m7-scenario-report.mts`（`report:m7:scenarios`，输出 `artifacts/m7-scenarios/<scenario>/`）、`tools/m7-performance-baseline.ts`（`baseline:m7`）、`baseline:m7` 与 `tests/performance/m7*.test.ts`、分布报告与 T 旋钮调参记录 | C13 |
| v3 流程 P0（M6 CONCERNS-F1 落地，先落） | 按 `t_afdbe9c4` 评论 #258 规格：`tools/v2-gate.ts` 共享显式里程碑必跑集合 + 目标 `milestone` 必填；M6 = 现存 10 项；缺项/重复/exitCode-status 矛盾一律 RED；额外项合法唯一且成功才允许；producer 执行全部 required ID 且跑前校验脚本存在；属性测试先红后绿。**与 M6 既有 gate 行为兼容且不回写 M6 历史 artifact** | P0（流程 coder + 独立 reviewer） |
| v3 流程 P1（gate v2 核心） | `gate:merge` 从 `main` 取整套 `tools/`（含 `v2-gate.ts` 同版契约）到临时目录运行（而非 PR 工作树中的版本）；保护白名单 `tools/**`、`package.json`、`tsconfig.json`、`vitest.config.*`、`tests/**`、`eslint.rules.js`、`.github/workflows/**`、`.gitignore`、golden 基线（`tools/golden-run.mts` 与 `tests/fixtures/golden-run-*.json`）、docs 检查脚本（`tools/check-docs.ts`、`tests/tools/docsInventory.test.ts`）任一被 PR diff 触及 → RED，除非 PR 同时有 `architect: change-approved` 与 `manager: gate-change-approved` 评论（由流程卡定义如何读取、缺失即红）；测试完整性：无新增 `.skip`/`.only`、skipped 总数不增、`numRuns` 不降、删测试文件需 D 行记录（解析 diff）；**登记 `m7` 行：`requiredCheckIds('m7')` = 11 项**（`docs:check`、`typecheck`、`lint`、`test`、`build`、`smoke:headless`、`smoke:m4`、`smoke:m5`、`smoke:m6`、`smoke:m7`、`smoke:browser`）；未知里程碑 RED。P1 自身的 PR 落地时旧 gate 仍生效（v1），因为它就是引入者；落地后对后续 PR 生效（此后任何改 `tools/**` 的 PR 一律双评论） | P1（流程 coder + 独立 reviewer） |
| v3 流程 P2（nightly full-gate） | 新 `.github/workflows/nightly.yml`（`schedule` + `workflow_dispatch`）：`npm run golden:run` 与全部已登记变异报告（至少 `mutation:report` 与 `mutation:report:m7`），上传 artifact（含 head SHA）；`gate:merge`（由 P2 卡决定复用 `v2-gate` 还是新 `nightly-gate.ts`，避免与 P1 并行改同一文件）读 nightly 结果并校验新鲜度；**边界**：golden/mutation 只校验「新鲜度」（同 head，或可接受的最新 main 上 head 且未超过由 P2 冻结的新鲜度窗口）——规则：缺失 → 自动 `workflow_dispatch` 并等待（带超时，超时 RED）；过期（head 不匹配或超过新鲜度窗口）→ 红并要求重跑。具体阈值/命令由 P2 卡冻结并写 `TESTING.md`，本设计只要求行为闭包：缺失或过期绝不放行；首引入例外（architect 裁定 `t_d94e3753` 评论 #389 / 卡 `t_065108b8`）：仅当既有 pre-v2 tools bootstrap 成立、成功查询的默认分支为 main 且其 head 与固定 `origin/main` SHA 一致、固定 SHA 的 main tree 无 `.github/workflows/nightly.yml`、已解析 PR diff 将该路径判为新增且 PR head 固定 SHA tree 中为普通 blob、且 `gh run list` 结构化命令结果为该仓库精确的「默认分支缺少 workflow」404 时，nightly 维度返回显式 `not-applicable`（N/A，不是 PASS）并打印审计上下文；任何其它 404、取证缺失/失败或非首引入仍 fail-closed | P2（流程 coder + 独立 reviewer） |
| v3 流程 P3（post-merge main CI + revert/PAUSE） | `main` 上 CI 跑 `evidence:manifest -- <m>`：`<m>` 从 merge commit subject 解析（复用 `tools/ci-milestone.mts` 逻辑；解析不到 RED 并报 Manager）；`main` 红 → 自动开 revert PR（需要 `contents:write` + `pull-requests:write`；`GITHUB_TOKEN` 开的 PR 不触发 CI → 需 PAT/App secret，例如 `secrets.REVERT_PAT`；**未配置 secret 时**：workflow 明确失败并输出「Manager 本地 revert + `touch ~/.hermes/PAUSE`」指引，不静默重试）；revert PR 免 architect/gate，Manager 手工批；另需 cron 看护：`main` CI 红 → `touch ~/.hermes/PAUSE` 并报 Manager（owner orchestrator/profile，配置权限变更属 orchestrator/Controller）。归 P3 卡定义文件与脚本边界（workflow + 看护脚本 + 测试） | P3（流程 coder + 独立 reviewer） |
| 流程顺序 | P0 → P1 → P2 → P3 串行（都触碰 `tools/v2-gate.ts`/`tools/merge-gate.mts`/`tests/tools/*`，为热点）；全部在 M7 checkpoint 前落地并至少被一个真 PR 走完 gate v2（P1 后任何 C 卡 PR 即验证）；P2/P3 用一次人工 `workflow_dispatch` + 模拟红（或 dry-run 测试）作证据 | 见 §10 |
| 性能 | D33 沿用；M7 门槛 §10：`baseline:m7` vs 同机同日 `baseline:m6` p50 ≤1.5× 通过、>2.0× 失败；不承诺提速；C13 卡先剖析再决定是否做有界优化（有界 = 只改 M7 新代码/`monthCore` 内开销点，不改语义、golden 哈希不变） | C13 |

**v3 流程语义边界（避免重复设计）**：P0 只收紧 manifest 的内容充分性；P1 拥有「可信 tools 来源 + 保护白名单 + 测试完整性 + m7 登记」；P2 拥有 nightly golden/mutation 的新鲜度规则（不把 nightly 结果塞成 manifest 的必跑 ID）；P3 拥有合并后 main CI 与自动 revert/PAUSE；game 设计不受这些工具卡影响，工具卡也不得修改 `docs/M7_DESIGN.md`/`M7_TEST_PLAN.md` 的规则数值（需要改就回 architect 卡）。

## 8. 新的决定记录（决议 14）

五行原文如下（D36–D38 为原三行，D39、D40 为后续补充），可直接粘贴进 `DECISIONS.md` 的表末（D35 之后，表格行格式与既有一致）：

```
| D36 | M7 versioning, capacity and supernatural slice | A | M7 engine `0.9.0`, schema `9`, event format `7`, content pack `shinobi-m7@1.0.0`, durable/portable history format `6`, outer envelope `1`; M6→M7 and the M0–M6→M7 chain are routine upgrades following the M5→M6 precedent. D32 character capacity (512 records / 128 living) is unchanged. The supernatural layer lives in one strict `supernatural` state slice with fixed content caps (4 ruins, 4 creatures, at most 8 unique artifact instances, at most 8 active pacts, 4 realms, at most 6 awakened records per world lifetime); these are not character records. Currency conservation (144) and the population invariant (sum population + casualtiesTotal = 6,000) are unchanged. M7 supernatural pacts are named `pact`/`pactId` and never reuse the M3 economic-contract identifiers. D01–D35 otherwise unchanged. |
| D37 | M7 supernatural scope, provenance and conservation | A | Ruins, artifacts, legendary creatures, supernatural pacts and spiritual realms are added as bounded data-driven actors over the unchanged M0–M6 world: ruins are four seeded sites whose relics are the only artifact sources; every artifact instance is unique per blueprint, is never copied, and retains maker, holder and an append-only provenance chain across save, migration and export; creatures are AI-only autonomous actors (not playable characters, no reproduction, at most four, death is permanent); supernatural pacts are relationships that always carry a recurring food/materials tithe and breach consequence and never create or destroy currency; spiritual realms are four gated locations isolated from the eight-province world, advance only with the ordinary world month and hold at most one visitor. Immortality, advanced realms, tactical creature combat (no M4 resolver change), supernatural medicine beyond existing health, and creature reproduction stay deferred or unmodelled. D01–D36 otherwise unchanged. |
| D38 | M7 bounded power escalation and rare breakthroughs | A | Rare breakthroughs are three content paths (spirit awakening, beast bond, forbidden insight) that only change capabilities and bounded escalation, never unbounded attributes: at most one breakthrough per world month, at most six awakened records over a world's entire lifetime, at most one per character, never inherited, and each awakened bonus decays to zero after 60 wear months and ends after 120 or at death. Every character's derived escalation total (awakened bonus + intact held artifact bands + operative pact grant) is capped at 2,800 BP for awakened and 2,200 BP otherwise, with at most three artifacts and one active pact per character; new randomness uses dedicated M7 streams that do not disturb M0–M6 streams. Later generations are therefore not automatically stronger. D11 is implemented by these bounds rather than replaced; D17 and D18 are scoped by D37. D01–D37 otherwise unchanged. |
| D39 | M7 natural creature-goal reachability | A | At existing goal-reselection points, creatures retain ruin guard/hoard priority, then seek a pact when an eligible creature-patron partner exists, then hunt when not cooling down, otherwise wander. Pact-opportunity eligibility reuses the ordinary NPC pact eligibility rules, including partner, patron and world caps, while ignoring only the goal prerequisite in a read-only hypothetical query; actual formation revalidates at M7-3. Existing goals, expiry, encounter resolution and month-start/month-end goal-change semantics are unchanged. Natural acceptance gates retain their frozen seeds and thresholds; staged coverage cannot substitute for natural evidence. D01–D38 otherwise unchanged. |
| D40 | M7 generational command surface | A | M7 exposes the frozen M5/M6 create_birth command as its only added public command (advance + seven M7 commands + create_birth); all birth eligibility, parentage, inheritance, caps, events, rejection codes and budget classes stay exactly the frozen M5/M6 rules (no new event type, budget class, invariant or cap; monthly hard cap 2,119 unchanged). This lets the controlled character produce a biological descendant so the frozen M5 succession (selectM5SuccessionHeir) yields successive controlled generations in the same world. Other legacy M5/M6 commands remain INVALID_COMMAND; no travel, sandbox, teaching, focus, combat or other controls are opened. |
```

需同步改动的硬编码位置（已用 `grep -rn "35" tools/check-docs.ts tests/tools/docsInventory.test.ts` 与 `grep -rn "35 decisions\|length: 35\|!== 35\|=== 35" tools tests` 核对；`tests/unit/m5Budget.test.ts:171` 的 35 是迁移事件数组长度，与本计数无关，**不要改**）：

| 文件:行 | 现状 | 改为 |
|---|---|---|
| `DECISIONS.md` 表末 | 35 行（D01–D35） | 追加 D36、D37、D38（38 行） |
| `DECISIONS.md:45` | 句中「validates exactly 35 table rows」 | 「38 table rows」 |
| `tools/check-docs.ts:54` | `decisionIds.length !== 35 \|\| new Set(...).size !== 35` | 两处 38 |
| `tools/check-docs.ts:55` | `expected 35 unique decision rows` | `expected 38 …` |
| `tools/check-docs.ts:70` | `35 decisions` | `38 decisions` |
| `tests/tools/docsInventory.test.ts:20` | `Array.from({ length: 35 }, …)` | `length: 38` |
| `tests/tools/docsInventory.test.ts:57` | `…3 Markdown files, 35 decisions…` | `…38 decisions…` |

这七处必须在**同一张** docs-sync 卡一起改（单独改任一处 `docs:check`/`docsInventory.test.ts` 都会红）。

**2026-12-20 同步说明（卡 `t_b6cf1e90`，PR #8 head `4bf5ed1`；上表 C0 历史口径不改）：** 上表七处是 C0（D36–D38，35→38）落地时的历史口径，已全部完成并保留原文。此后 D39（M7 natural creature-goal reachability，architect 裁定 `t_66100147`，落地卡 `t_2852e057` / C13-D2）已追加为 `DECISIONS.md` 的第 4 条 M7 决定行，同一组硬编码计数随后由 38 改为 **39**（`DECISIONS.md:49` 句中「validates exactly 39 table rows」、`tools/check-docs.ts:54-55,70`、`tests/tools/docsInventory.test.ts:20,57`）。**当前状态（2026-12-20 本 worktree 实跑）：** `DECISIONS.md` 有 D01–D39 共 **39** 条唯一决定行；`npm run docs:check` 实际输出 `docs:check passed (46 Markdown files, 39 decisions, local links, README scripts)`（exit 0）。`artifacts/**` 下的 Markdown（如 `artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/qa-report.md`）不计入该 46 个文件的 Markdown 清单（`tools/check-docs.ts:26` 的 `validationInventory` 过滤 `artifacts/`）。

**2026-12-20 D40 同步说明（卡 `t_5670f5e2`，architect 裁定 `t_4aabcb6d` RULING B）：** D40（M7 generational command surface）已追加为 `DECISIONS.md` 第 40 条决定行；同一组硬编码计数由 39 改为 **40**（`DECISIONS.md` 末段、`tools/check-docs.ts:54-55,70`、`tests/tools/docsInventory.test.ts:20,57`）。D36–D39 原文与 §5.2 阶段顺序、§5.3 清理责任表、§6 与 §11 的预算/决策数值均未改。`npm run docs:check` 期望输出 `40 decisions`。

`docs-sync` 卡（C0）同时：
- `OPEN_QUESTIONS.md:45` 的 Supernatural 行替换为（第三列文本；C0 落地时把该单元格写成从 `OPEN_QUESTIONS.md` 指向 `docs/M7_DESIGN.md` 的合法本地相对链接，链接文字「M7 design」、目标 `docs/M7_DESIGN.md`——在本设计文档正文里为避免自指断链，只写出单元格文字）：`| Supernatural | Resolved by the M7 design (architect 2026-12-18): immortality and indefinite transcendence are out of M7 scope (see ROADMAP deferred scope); transcendence is a bounded awakened tier (three paths, at most six lifetime records, aging decay); creatures are AI-only autonomous actors and not playable characters; supernatural medicine beyond M4 health stays deferred | Resolved in the M7 design (docs/M7_DESIGN.md) |`；若 reviewer 认为第三列语义应保持原样，可改为 `M7 (resolved) → docs/M7_DESIGN.md §1.3` 的纯文本，两者均接受，C0 卡内二选一记录。
- `DATA_SCHEMA.md` 末尾追加简短「## M7 schema 9」段（照 M6 段 `DATA_SCHEMA.md:476-500` 结构：版本表 + `supernatural` 一行 + 迁移一句话 + 指向 `docs/M7_DESIGN.md` 与 `docs/M7_TEST_PLAN.md` 的合法本地链接，不复制全文）。
- `ROADMAP.md` M7 行状态改为进行中并链接到 `docs/M7_DESIGN.md`（相对 `ROADMAP.md` 的 `docs/M7_DESIGN.md`）；`STATUS.md` 追加 M7 模块启动条目（冻结契约 + D 行号 + 设计记录来源，注明「设计冻结，实现未开始」）；`CHANGELOG.md` 追加对应条目。
- 必须先于其它 M7 卡合并，否则每张卡都在 35 与 38 之间互踩。

为什么需要 D 行而不是只写里程碑契约：D36 改变版本/引入新 strict 切片与数组上限并固化 `pact` 命名；D37 划定 ROADMAP「contracts/creatures/realms/immortality」在 M7 的边界与 provenance/守恒约束（D18/D17 的定向修订）；D38 把 D11 的「软上限/稀有突破」从方向落成可验收的硬上界与不可继承 / 衰减机制——三者都是后续里程碑依赖的方向性约束。

## 9. 拆卡建议与每卡证据（决议 14 下半）

类型取并集：规则 / 数值 / 存档 / UI / 美术 / 流程。所有 coder 卡都有独立 reviewer 子卡；属性测试先红后绿；`npm run check` 为每卡底线（`npm run check` 当前 = `docs:check → typecheck → lint → test → build → smoke:headless → smoke:m4`，`package.json:37`）。命名是规划名，M7-B 可调编号，**不得合并跨所有权文件**；按 M7+ 契约先行：C1 独立 APPROVE 后**当天**合入集成分支并落 contract tests；此后每张 C 卡 APPROVE 当天合入共享集成分支并跑快检 `npm run typecheck && npm run lint && npm test`（M7 卡可加 `npx vitest run tests/unit/m7Contract.test.ts --maxWorkers=1`）。

| 规划卡 | 标题 | 类型 | 文件所有权（独占） | 验证命令 | 依赖 |
|---|---|---|---|---|---|
| M7-U1 | M6 UX-A：旅行目的地可用性与现有引擎一致（按 `t_02bb7d62` 评论 #257 规格，不重开 M6） | UI+规则 | `src/app/m6App.ts`、`m6Localization.ts`、必要的 `m6View.ts`、`tests/app/m6Actions*.test.ts`、`tests/app/m6Ui.test.ts`、`tools/m6-browser-smoke.mts`、`tests/tools/m6BrowserSmoke.test.ts` | 相关 app 测试、`npm run smoke:m6`、`npm run smoke:m5`、`npm run check`；reviewer 真浏览器桌面+390×844+键盘 | 无（post-M6 main；与 U2 串行） |
| M7-U2 | M6 UX-B：导入成功更新 last-world + 稳定产品标题「忍者编年史」 | UI+存档（app 元数据） | `src/app/main.ts`、`m6View.ts`、必要的 `m6Localization.ts`、`index.html`、`tests/app/m6Entry.test.ts`、`tests/app/m6Ui.test.ts`、新增 `tests/app/m6WorldSelectionProperty.test.ts`、`tools/m6-browser-smoke.mts` 及测试 | 同上 + `npx vitest run tests/persistence/m6Persistence.test.ts tests/workers/m6ImportChain.test.ts --maxWorkers=1` | U1 |
| M7-Q0（条件） | M6 GUI 桌面窗口补测（仅当 Controller 确认 GUI 已解锁；`t_68e199e5` 裁定） | 美术/UI | 独立证据目录（`artifacts/m6-gui-<date>/`）+ `docs/M6_QA_REPORT.md` 补测块 + 报告提交由整合卡做 | `npx vite preview ...` + `open -a` + `computer_use` + `vision_analyze`；reviewer 单项卡 | Controller 解锁（未解锁则 M7 checkpoint 重列 NOT MET） |
| M7-P0 | 流程工具：gate manifest fail-closed（`t_afdbe9c4` 评论 #258） | 流程 | `tools/v2-gate.ts`、`tools/evidence-manifest.mts`、`tools/merge-gate.mts`、`tests/tools/mergeGate.test.ts`、`tests/tools/evidenceManifest.test.ts`、`tests/tools/ciWorkflow.test.ts`、`TESTING.md`（机械闸门小节） | 3 个 focused test（含新增 CLI 测试）→ `npm run check` | 无（最先之一） |
| M7-P1 | 流程工具：gate v2（可信 tools 来源 / 保护白名单双评论 / 测试完整性 / `m7` 必跑 11 项登记） | 流程 | `tools/v2-gate.ts`、`tools/merge-gate.mts`、`tools/evidence-manifest.mts`、`tools/ci-milestone.mts`（如需读评论辅助）、`tests/tools/mergeGate.test.ts`、`tests/tools/evidenceManifest.test.ts`、`tests/tools/ciWorkflow.test.ts`、新增 `tests/tools/gateV2*.test.ts`、`TESTING.md` | focused tests → `npm run check`；真实 PR 走一遍 gate v2 | P0（串行，热点 `tools/v2-gate.ts`） |
| M7-P2 | 流程工具：nightly full-gate workflow + 新鲜度规则 | 流程 | `.github/workflows/nightly.yml`、`tools/v2-gate.ts`（或新 `tools/nightly-gate.ts` 由 P2 卡定，避免与 P1 并行改 v2-gate）、`tests/tools/*`、`TESTING.md` | focused tests → `npm run check`；`workflow_dispatch` 干跑证据 | P1 |
| M7-P3 | 流程工具：post-merge main CI + 自动 revert/PAUSE + cron 看护 | 流程 | `.github/workflows/ci.yml`（main 分支步骤）、新 revert workflow/脚本、`tests/tools/ciWorkflow.test.ts`、`TESTING.md`、看护脚本配置（orchestrator profile 侧由 P3 handoff 说明） | focused tests → `npm run check`；模拟红/干跑证据 | P2 |
| M7-C0 | docs-sync：D36–D38 + 计数 35→38 + OPEN_QUESTIONS/DATA_SCHEMA/ROADMAP/STATUS/CHANGELOG | 规则（文档） | `DECISIONS.md`、`tools/check-docs.ts`、`tests/tools/docsInventory.test.ts`、`OPEN_QUESTIONS.md`、`DATA_SCHEMA.md`、`ROADMAP.md`、`STATUS.md`、`CHANGELOG.md` | `npm run docs:check`、`npx vitest run tests/tools/docsInventory.test.ts --maxWorkers=1` | 无（最先合并） |
| M7-C1 | 契约冻结：`m7Types.ts`/`m7Budget.ts`/`m7Commands.ts`/`m7State.ts` + `supernatural/{types,streams}.ts` + `tests/unit/m7Contract.test.ts` | 规则+存档 | `src/simulation/core/m7{Types,Budget,Commands,State}.ts`、`src/simulation/supernatural/{types,streams}.ts`、`tests/unit/m7{Contract,Budget,State}.test.ts` | `npx vitest run tests/unit/m7Contract.test.ts tests/unit/m7Budget.test.ts tests/unit/m7State.test.ts --maxWorkers=1`；`npm run check` | C0 |
| M7-C2 | 装配：`monthCore.ts`（提升 M6 装配）+ `m7WorldCreation.ts` + 前缀对照测试 | 规则 | `src/simulation/core/monthCore.ts`、`src/simulation/core/m7WorldCreation.ts`、`src/simulation/civics/monthlyApply.ts`（若 C2 选择提升该粘合，单列）、`tests/integration/m7MonthCore.test.ts`、`tests/unit/m7WorldCreation.test.ts` | 同左 + `npm run check`；M6 事件流对照 ≥4 月动态断言；M5/M6 golden 哈希不变 | C1 |
| M7-C3 | 内容包与 registry：`m7Content.ts`（4 遗迹/8 文物/4 生物/4 pact 规则/4 领域/3 路径常量，哈希） | 规则+数值 | `src/simulation/core/m7Content.ts`、`src/simulation/core/registry.ts`（仅加法式）、`tests/unit/m7Content.test.ts` | `npx vitest run tests/unit/m7Content.test.ts tests/unit/registry.test.ts --maxWorkers=1` | C1 |
| M7-C4 | 纯规则：遗迹与文物（`ruins.ts`、`artifacts.ts`：阈值结算、provenance 链、能力/band、持有上限、清理纯函数） | 规则+数值 | `src/simulation/supernatural/{ruins,artifacts}.ts`、`tests/unit/supernatural/{ruins,artifacts}*.test.ts` | 同目录 vitest + `npm run lint` | C1、C3 |
| M7-C5 | 纯规则：生物（目标选择、月度遭遇、记忆/义务、confront 结算、死亡/灭绝） | 规则+数值 | `src/simulation/supernatural/creatures.ts`、`tests/unit/supernatural/creatures*.test.ts` | 同上 | C1、C3 |
| M7-C6 | 纯规则：pact（缔结校验、什一税操作、违约/终止、NPC 自主缔结候选） | 规则+数值 | `src/simulation/supernatural/pacts.ts`、`tests/unit/supernatural/pacts*.test.ts` | 同上 | C1、C3 |
| M7-C7 | 纯规则：领域（进入成本校验、试炼/陷阱抽取、强制退出、隐藏文物授予、隔离投影） | 规则 | `src/simulation/supernatural/realms.ts`、`tests/unit/supernatural/realms*.test.ts` | 同上 | C1、C3 |
| M7-C8 | 纯规则：突破与 escalation（路径资格、抽取、wear/结束、`escalationTotalBP` 公式、不可继承断言） | 规则+数值 | `src/simulation/supernatural/{breakthroughs,power}.ts`、`tests/unit/supernatural/{breakthroughs,power}*.test.ts` | 同上 | C1、C3 |
| M7-C9 | 引擎集成：`m7Engine.ts`（8 命令/月度钩子/查询）、`m7Queries.ts`、`supernatural/monthly.ts`、`tests/integration/m7*.test.ts`（I-01..I-16 属性 + 前缀/确定性 + golden `m7-public-24m`） | 规则+存档 | `src/simulation/core/{m7Engine,m7Queries}.ts`、`src/simulation/supernatural/monthly.ts`、`tests/integration/m7*.test.ts`、`tests/fixtures/golden-run-m7-public-24m.json`、`src/simulation/core/m7WorldCreation.ts`（仅注册表/内容绑定小改，C2 合并后） | `npx vitest run tests/integration/m7*.test.ts --maxWorkers=1`；`npm run check` | C2、C4–C8 全部 |
| M7-C10 | 存档：`m7Archive.ts`、`m7Migration.ts`、`m7Store.ts` + 四类存档测试（M6→M7、旧档加载、损坏导入、中断写）+ 8 MiB + 领域内访客往返 | 存档 | `src/persistence/m7*.ts`、`tests/persistence/m7*.test.ts`、`tests/tools/m7CompatFixtures.test.ts`（如需） | `npx vitest run tests/persistence/m7*.test.ts --maxWorkers=1`；`npm run check` | C1、C9 |
| M7-C11 | worker：`m7Protocol/m7EngineService/m7EngineClient/m7EngineWorker` | 规则+存档 | `src/workers/m7*.ts`、`tests/workers/m7*.test.ts` | `npx vitest run tests/workers --maxWorkers=1` | C10 |
| M7-C12 | 机械层：lint 规则（supernatural 块、SEED 豁免、时钟 owner、ARCHIVE 扩 m6+m7）、`lintRules.test.ts`、`M7_MUTANTS` MUT-28..35 + `mutation-run.mts` `'m7'` 目录、`gen-compat-fixtures.mts` 扩展、golden CLI 场景、compat-expected 加 `hashM7WorldState`、`package.json` 键 `mutation:report:m7`（及 golden 注册需要的键） | 流程 | `eslint.rules.js`、`tests/tools/lintRules.test.ts`、`tools/mutation-catalog.ts`、`tools/mutation-run.mts`、`tools/gen-compat-fixtures.mts`、`tools/golden-run.mts`（仅注册）、`tests/fixtures/m7-*`、`tests/fixtures/compat-expected.json`、`package.json`（键 `mutation:report:m7`）、`tools/dead-code-allowlist.json` | `npm run lint`、`npm run mutation:report:m7`、`npm run golden:run`、`npm test` | C9、C10 |
| M7-C13 | 场景与性能：`tools/m7-scenario-report.mts`、`tools/m7-performance-baseline.ts`、分布/基线报告、T 旋钮调参记录、`baseline:m7` 与 `report:m7:scenarios` 键 | 数值 | `tools/m7-*.{mts,ts}`、`tests/performance/m7*.test.ts`、`artifacts/m7-scenarios/`（不入库原始 JSON 冲突？报告按既有先例）、`package.json`（键 `baseline:m7`、`report:m7:scenarios`） | `npm run report:m7:scenarios`、`npm run baseline:m7` | C9 |
| M7-C14 | UI：`m7App.ts`、`m7View.ts`、`m7Localization.ts`、入口接线 | UI | `src/app/m7*.ts`、`src/app/main.ts`（仅入口接线）、`tests/app/m7*.test.ts` | `npx vitest run tests/app/m7*.test.ts --maxWorkers=1`；reviewer 真浏览器截图（桌面+390×844+键盘） | C11 |
| M7-C15 | 浏览器冒烟：`smoke:m7` | UI | `tools/m7-browser-smoke.mts`、`tests/tools/m7BrowserSmoke.test.ts`、`package.json`（仅 `smoke:m7` 键） | `npm run smoke:m7` | C14 |
| M7-C16 | 验收：reviewer 真浏览器 playtest + 场景 CLI 报告 + `docs/M7_PLAYTEST.md`/`docs/M7_QA_REPORT.md` | 美术（目视）/UI | `docs/M7_PLAYTEST.md`、`docs/M7_QA_REPORT.md`、`artifacts/m7-playtest-<date>/` | `npm run smoke:m7`、`npm run report:m7:scenarios`、测试计划 M7-T-xx | C12、C13、C15 |
| M7-C17 | 集成与闸门（orchestrator） | — | 集成分支、PR | `npm run check` → `npm run evidence:manifest -- m7 --include smoke:m5 --include smoke:m6 --include smoke:m7 --include smoke:browser` → PR CI → `npm run gate:merge -- m7 <PR>` | 全部 |

**碰撞热点（须在卡正文逐条写明）**
- `package.json` 脚本键：`mutation:report:m7`（C12）、`baseline:m7` 与 `report:m7:scenarios`（C13）、`smoke:m7`（C15）。三张卡不得并行合并 `package.json`；M7-B 串行化合并顺序 C12→C13→C15 或由集成卡统一解冲突。**`smoke:m7` 只由 C15 添加**；CI 的 `evidence:manifest` 命令行改为 `--include smoke:m5 --include smoke:m6 --include smoke:m7 --include smoke:browser`（含 m7；producer 去重；P0/P1 的 required set 才是通过判据）。
- 契约/类型模块：`m7Types.ts`/`m7Budget.ts`/`m7Commands.ts`/`m7State.ts` 只归 C1；`m7Content.ts` 只归 C3；`registry.ts` 只许加法式且只归 C3；不得改 `m5Types.ts`/`m6Types.ts`/`m6State.ts`/`m6Content.ts`/`m5Engine.ts`/`m6Engine.ts`。
- `monthCore.ts` 与 `m7WorldCreation.ts` 只归 C2（C9 对 `m7WorldCreation.ts` 的绑定改动在 C2 合并后、卡内单列）；`m7Engine.ts` 只归 C9；C4–C8 不得 import `m7Engine`/`monthCore`（lint 强制）；`supernatural/monthly.ts` 只归 C9。
- docs 计数七处只归 C0（`DECISIONS.md`、`DECISIONS.md:45`、`tools/check-docs.ts`、`tests/tools/docsInventory.test.ts`）。
- UI：不编辑 `m6View.ts`/`m6App.ts`/`m6Localization.ts`/`m5View.ts`；新 UI 全在 `m7*.ts`；`main.ts` 在 U2 与 C14 两卡触碰 → U2 先合、C14 后合且只改入口接线（串联）。
- v3 工具：`tools/v2-gate.ts`/`tools/merge-gate.mts`/`tools/evidence-manifest.mts` 归 P0→P1→P2→P3 串行；P1 起 `tools/**` 进入保护白名单，**任何**改这些文件的 PR 都需要 `architect: change-approved` + `manager: gate-change-approved` 评论（本设计评论不是后者）；P0/P1 需在 M7 首个使用 gate v2 的 C 卡 PR 前落地。
- `eslint.rules.js` 只归 C12；其改动本身受保护白名单约束（C12 的 PR 需要双评论）。
- 不可触碰集合：M6 遗留修复卡 `t_02bb7d62` 所涉 `tests/app/m6Ui.test.ts` 相关断言（U1/U2 只能按 #257 规格调整现有错误断言，不得削弱其它断言；U1 与 U2 串行避免同时改 `m6View.ts`/`smoke:m6`）。

**每类卡的证据要求（对应 v2 卡片类型模板）**

| 块 | 必须的属性/证据 |
|---|---|
| 契约（C1） | `m7Contract.test.ts` 钉住 §2.1/§3 全部常量、§6.1 事件类型表、§6.2 预算算式重算、流名单源、owner 文件清单存在与层边界；`m7Budget.test.ts` 重算 2,087/2,119/850/55/548/1,096/1,271,400/24 类与守卫拒绝错配；`m7State.test.ts` 正反例覆盖 I-01..I-16 每条（反例必须被拒且原因命中）。 |
| 装配（C2） | 前缀对照属性（同种子 M6/M7 世界，M5 及更早事件滤 M7/M6 类后逐字节一致、M6 类事件序列一致，动态月数 ≥4）；`createM7World` 确定性；`createInitialSupernatural` 同输入同输出、4 省互异、与 `m7_init` 流单源；M5/M6 golden 快照字节不变 + M6 关键测试不删。 |
| 纯规则（C4–C8） | 先红后绿的 fast-check 属性：每模块的块级属性（§4.2 对应行）——如文物：任意转移序列后链连续、无第二实例、持有 ≤3、destroyed 不可复活；生物：目标/记忆/义务上界、遭遇只在 `hunt`+同省+活体+非领域内时发生、死体无目标；pact：税不足不部分扣、授予仅 breachCount 0 生效、每角色 ≤1/每生物 ≤2、期限/违约/伙伴死三终态正确；领域：双访客拒、陷阱拒退、≤12 强制退、隐藏文物至多一次；突破：eligible 判定三路径、wear 60/120、每角色一次、escalation 上界与公式；生成器必须真实到达失败类（reviewer 检查非空洞、断言未削弱、反例固定为回归）。数值：T 旋钮多种子分布。 |
| 引擎（C9） | 任意 `advance`/命令序列后 I-01..I-16 全成立；I-16 月末无悬挂活跃引用；同种子同命令同 `hashM7WorldState`；save/resume 等价；8 条命令的权限/拒绝码矩阵；预算每类不超上限且重建计数一致；golden `m7-public-24m` 快照；`M7MonthFailure` 整月原子拒绝（状态引用不变）。 |
| 存档（C10） | 四类：M6→M7 与 M0…M6→M7 链（源字节保留、55 上限、v7 标记唯一、`supernatural` 初始 = `createInitialSupernatural`）、旧档加载（`m6-portable-archive.json`、历史 portable fixtures 链）、损坏导入（篡改 checksum/截断/版本/非法引用/双访客/同月 2 achievement/`escalation` 超界/pact currency 税 → 拒且不静默重置）、中断写入（保留上一检查点、civics+supernatural 无半更新）；8 MiB 边界 8,388,608/8,388,609；冻结 M6 读取器拒 M7；M7 读取器拒 ≤8 与更高格式。 |
| worker（C11） | `m7EngineService` 命令/查询/迁移往返、取消推进、过期 revision 拒绝；`m7Client` 协议往返。 |
| 机械层（C12） | 正反例 lint 测试（supernatural 导入块、SEED、时钟 owner、ARCHIVE 公开名含 m6/m7）；`mutation:report:m7` 8/8 或 ≥0.8 杀率报告 `artifacts/m7-mutation/`；`gen-compat-fixtures` 产出 `m7-portable-archive.json`（月≥36、含 1 探索/1 转移文物/1 pact/1 awakened）；compat-expected `hashM7WorldState` 全链吻合；`golden:run` 全通过且 M5/M6 五份快照字节不变。 |
| 场景/性能（C13） | `report:m7:scenarios` 全场景报告（S-A..S-E）；`baseline:m6` vs `baseline:m7` 同机同日报告（p50/p95/p99、样本数、设备/运行时、`archiveValidated`、invariant failures=0）；剖析（node --cpu-prof/--prof）结论；调参旋钮每次调整附前后分布表。 |
| UI（C14/C15） | reviewer 真浏览器截图：桌面 + 390×844 + 键盘；`smoke:m7`（`stagedImportUsed` 如实记录）；禁用原因可不被读屏忽略（aria-describedby）；zh-CN 键齐全测试（`tests/app/m7Localization.test.ts`）；无原始 ID。 |
| 验收（C16） | `docs/M7_PLAYTEST.md`（含三世代 playtest、三门前/后截图清单、未覆盖项）与 `docs/M7_QA_REPORT.md`（reviewer 独立）一致；不重写既有 M6 报告。 |
| 流程（P0–P3） | 先 RED 后 GREEN 的属性/回归测试；保护白名单矩阵（逐路径被 diff 触及 → RED；双评论齐 → 放行；缺任一评论 → RED）；测试完整性（新增 skip/only、skipped 增加、numRuns 降低、删测试文件）逐项反例；未知里程碑/target 不匹配/缺 manifest/nightly 过期或缺失 → RED；`main` 解析不到里程碑 → RED 并报 Manager；revert workflow 在无 PAT secret 时明确失败带本地指引；不改 M6 历史 artifact 与 `tests/fixtures/compat-expected.json` 旧值。 |

## 10. 性能（D33）、明确不做与风险（决议 15 尾）

**D33 决议（architect，本轮冻结）**
- D33 沿用：M7 不把「月 tick 变快」作为产品承诺；不改 D33 数值；不新增 D 行重定基线；R1 的 monthCore 提升不是性能优化承诺（但应避免明显回归）。
- 门槛：同一机器同一天用 `npm run baseline:m6`（M6 基线，civics 活跃，种子 `m6-campaign-1`，现状见 `docs/M6_TEST_PLAN.md` M6-T-23 的 `artifacts/m6-performance/report.md`——本卡未重跑，数值以届时实跑为准）与新的 `npm run baseline:m7`（supernatural 活跃，种子 `m7-campaign-1`，须含至少 1 次探索/1 pact/1 领域试炼/1 awakened 或最接近的可达状态）对照：M7 月 tick p50 ≤ 1.5 × M6 p50 通过；> 2.0 × 为失败；之间记为「已披露偏差」要求 reviewer 复核。`baseline:m7` 须报 p50/p95/p99、样本数、设备/运行时、内存、存储字节、`archiveValidated`、invariant failures。
- 剖析：C13 先用 `node --cpu-prof`/`--prof` 在 `tools/m7-performance-baseline.ts` 上跑一遍并提交结论（M6 案例中 `schema.parse`/`safeParse` 与 `structuredClone` 占大头是 M6 的已核实事实，对 M7 的 schema 9 开销**未验证**；本卡不得把推测写成事实）。是否做有界优化由 C13 依据剖析结果决定（只改 M7 新代码/`monthCore` 内部且 golden 哈希不变、属性测试通过）；无优化义务。
- 场景耗时预算（**未验证**）：按 M6 实测 120 月 ≈ 2–3.5 min/种子、M7 假设 1.2–1.8× ⇒ 3–6 min/种子；S-A 5 种子 ≤30 min，S-B..S-E 各 3 种子合计 ≤30 min；CLI/闸门时运行，不进 `npm test`；`npm test` 新增 M7 部分（golden `m7-public-24m` + 有界属性）预算 ≤ +180 s，需 C9 合并后实测（CI 上限 90 分钟，`.github/workflows/ci.yml:15`）。

**明确不做**：永生/不老/不死与 indefinite transcendence；advanced realms/多访客/独立 tick 时间线；生物可玩、繁衍、驯服骑乘、生物间战斗、调用 M4 战术 resolver 的生物战；文物锻造/复制/伪造/鉴定、新增装备栏与属性重算公式；M3 经济合约语义改动或 max escrow 变化；currency 的任何新增来源/销毁；新资源、大规模战争、外交联盟、制造链、贸易价格；M6 遗留缺口修复（8 MiB 全历史导出、M6 GUI 锁屏补测本身由 Q0 条件卡处理、M6 已知披露项）；M8（历史起点/快照/分支/Legends Mode/分享）与 M9（声明式规则/mod 管理器/可视化编辑器/total conversions）全部内容；改动 M0–M6 任何冻结契约、验证器、引擎、测试断言、golden 快照字节。

**风险与未验证（诚实清单）**

| # | 项 | 状态 |
|---|---|---|
| R1 | monthCore 提升的等价性：M6 装配（`m6Engine.ts:3911-4722`）含大量闭包（`push`/`settleTerminal`/`authorizedAccounts`/`beforeCharacterDied` 回调等），提升后与 M6 事件流略有差异即破坏前缀对照；前已否决重写 M5/M6、也否决第三份复制 | C2 第一步用前缀对照测试证实；不成立即停升级 architect（设计变更），不静默复制 |
| R2 | 领域内访客用 `character.locationId = realmLocationId`：`refineWorldStateReferences` 不按内容集校验 `locationId`（已核实 `types.ts:871-905`），但其它未逐条核对的冻结代码（如 M3/M5 的 goal/route 逻辑）是否容忍非省 locationId **未验证** | C1/C2 契约卡第一步 grep/属性测试证实；必要时改 realm 位置表示法回 architect |
| R3 | 8 MiB 全历史导出缺口：M6 已披露约 70–100 月后超限；M7 新增 23 类事件会使其更早出现。M7 不修复、不压缩（`OPEN_QUESTIONS.md` 既有选择）；场景与浏览器 round-trip 控制在导出可行月数内，超限显式 `EXPORT_TOO_LARGE`；真正解法属 M8 | 披露缺口，非 M7 门 |
| R4 | 自然场景中 NPC 自主缔结 pact / 生物遭遇的可达性定位是优先级竞争与结构性遮蔽（D39：无 ruin 的省内 `seek_pact` 先于 `hunt`，候选资格复用普通 NPC pact 规则），不只是概率旋钮（`M7_CREATURE_MAUL_BP`、`M7_BREAKTHROUGH_BASE_BP` 等 T）与 4 只生物的有限数量；自然场景验收须给出前置条件、可达路径与优先级竞争分析，并由有界分支/集成属性证明无结构性遮蔽（§4.3 自然可达性原则）。"Autonomous supernatural actors" 门 (a)(b) 依赖固定种子 S-A 自然硬门与 S-C/S-B 等暂存夹具边界覆盖；暂存夹具是边界覆盖，不能代替 S-A 自然硬门，也不能填补自然门计数；自然分布按 S-A 报告披露 | 披露 + 调参旋钮带分布报告 |
| R5 | `monthCore` 引入 `isRealmBound` 排除钩子改变 core 与 M6 的语义差（对 M6 无影响因 M6 引擎不使用 core）；若将来 M8 复用 core 取代 M6 引擎，需要单独评审 | 已披露债务；C2 卡在代码注释与卡评论写明 |
| R6 | 能力枚举（`M7_ARTIFACT_CAPABILITIES`）在 M7 只有 `insight` 被机制消费（`path-spirit-awakening` 前置），其余 4 项仅为内容/UI/未来扩展，**不是**已生效的数值 buff；若 reviewer/总监期待「每个能力都改行为」，需后续里程碑补 | 披露简化 |
| R7 | UI 复用既有只读视图的可行性（`m6View.ts` 类型字面量 9 vs 迁移后状态）**未验证** | C14 第一步 typecheck 证实；否则 `m7View` 独立渲染，不复制 3k+ 行 |
| R8 | `npm test` 时长增量（新增 golden + 属性）与 CI 90 分钟上限的余量未实测（M6 159 文件 / 1796 测试曾约 1067 s）；月 tick 1.0–1.6 s 为 M6 口径、M7 未测 | C9/C13 实测，超 +180 s 回 architect |
| R9 | 3 个 v3 流程项（nightly、post-merge main CI、自动 revert）在单账号 GitHub 上的 PAT/App 限制：`GITHUB_TOKEN` 开的 PR 不触发 CI（已披露于 skill）；若无 PAT secret，自动开 revert PR 退化为「workflow 失败 + 本地指引 + PAUSE」，**不是**全自动 revert | P3 明示 fallback；披露 |
| R10 | M6 GUI 桌面窗口 `computer_use` 子项依旧 NOT MET（锁屏 capability blocker）；解锁后由 Q0 单项补测卡处理，M7 checkpoint 须重列未 MET | 披露 + 重列 |
| R11 | 单卡 `m7Engine.ts` 体量可能偏大（命令 + 月度钩子 + 查询 + 8 个命令拒绝码矩阵）；若拆两卡需注意 `m7Engine.ts` 所有权不能并行 | M7-B 可在 C9 内按「引擎+命令」「查询/检查器」拆为父子串行卡，文件所有权仍单卡独占 |

## 11. 本轮 architect 冻结 vs 仍属总监

- **architect 已冻结（记录即批准，委托 2026-12-16，v3 定稿 2026-12-18）**：本文 §1–§10 的全部数字、常量、命名（`supernatural`/`pact` 冲突解决）、事件/命令/查询目录、D36/D37/D38、R1 monthCore 决议、拆卡建议与热点、D33 性能门槛、场景协议种子名与月数、v3 流程卡的边界；调参只许动 §3 标「T」的旋钮并附分布报告；`OPEN_QUESTIONS.md:45` 由 M7 关闭。
- **仍属总监**：M7 里程碑最终产品验收签字；真正的死胡同（architect 判定无设计可行，例如「Autonomous supernatural actors」或「Bounded power escalation」门在调参后仍不可达且无替代设计，或 monthCore 提升与冻结约束不可调和且确定无替代方案）；凭据/工具损坏；预算/范围的显式承诺变更（如把永生、可玩生物、M8 分支或 M9 编辑器纳入 M7）。里程碑合并闸门按 v3 规则：architect 终审 PASS **且** `gate:merge` 输出 `GATE GREEN` **且** master-reviewer 二审 GO/CONCERNS（无 verdict 视为没过）**且** `~/.hermes/PAUSE` 不存在；此后 orchestrator 直接合并并开 M8，不打 tag。
