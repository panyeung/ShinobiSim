# M6 设计决议（M6-A）

状态：架构决议（architect，2026-12-17，基线 main `303db85`，M5 与 M5.5 已合并）。范围：ROADMAP M6 行「Modular institutions, village founding, nations, war, expanded research and economy」，验收门「Emergent political change; war costs and peace; knowledge invention and loss」。
本文件是 M6-B（orchestrator 拆卡）与全部 M6 coder/reviewer 卡的唯一设计依据；验收计划见 [M6_TEST_PLAN.md](M6_TEST_PLAN.md)。依据 2026-12-16 总监委托，本记录即批准，不等总监；总监只保留文末「§12」所列事项。
本卡不改任何代码、配置、测试、`DECISIONS.md`；D 行原文写在 §9，由 docs-sync 卡落地。不新增 npm 依赖。

已核实（本 worktree 实读/实跑，文件:行）：M5 常量 `src/simulation/core/m5Types.ts:38-117`；月度流水线 `src/simulation/core/m5Engine.ts:2273-2879`；`offices` 与 `economy.settlements` 在冻结 schema 链里写死长度 6（`src/simulation/core/types.ts:770`、`:1210`；M4 预算 `src/simulation/core/m4Budget.ts:169`）；全部办公室同属互斥组 `shinobi-m3:authority-office`（`src/simulation/core/state.ts:201`，一个角色最多持有一个办公室）；结算点初始 food 42/materials 6/currency 24，food 产 14 耗 7，materials 产 1 耗 2，currency 0/0（`src/simulation/core/registry.ts:96-98`）；账本 reason 枚举封闭为 `production|consumption|public_transfer|escrow_deposit|escrow_payment|escrow_refund|contract_delivery`（`DATA_SCHEMA.md:173`），M5 验证器硬编码 currency 总量 144 与每月账本 468（月 0 为 256）（`src/simulation/core/m5Types.ts:1085-1098`）；CI 45 分钟上限（`.github/workflows/ci.yml`）；`docs:check` 硬编码 33 条 D 行（`tools/check-docs.ts:54,55,70`、`tests/tools/docsInventory.test.ts:20,57`）。未在本卡内运行 M5 引擎做性能剖析（见 §11 的未验证项）。

## 0. 决议一览

| # | 决议 |
|---|---|
| 1 | M6 = 在 M5 世界上增加一个确定性的「文明层」`civics`：制度（6 蓝图）、建村（≤4 新村，总定居点 ≤10）、国家（初始 2 个，由 M3 两个家族派生）、小规模抽象战争（逐月战役结算，无战术战斗）、知识/研究（12 项，发明与失传）。不引入新资源、不引入制造链、不引入大规模战争（ROADMAP「Deferred scope」不变）。 |
| 2 | 版本：engine `0.8.0`、schema `8`、event format `6`、content pack `shinobi-m6@1.0.0`、durable header `5`、portable history `5`、outer envelope 仍为 `1`、IndexedDB `shinobi-chronicles-m6` v1。容量沿用 D32 的 512/128。旧读取器拒绝 M6。M5→M6 是常规升级；链 M0…M5→M6 由冻结迁移器先到 M5 再做 M5→M6。 |
| 3 | 内容包与全部数字见 §3（可断言整数，放 `m6Types.ts`/`m6Content.ts`）。 |
| 4 | 制度 = 蓝图（内容）+ 实例（状态）+ 角色槽 + 月度上缺陷（upkeep）；受控涌现 = NPC 按需求条件 + 固定概率（独立 RNG 流）触发，玩家可直接建；不新增资源，效果仅为 food/materials 产出加成、研究/传承/战争/合法性修正。 |
| 5 | 建村：从父定居点向相邻省份转移 12 currency + 12 food（`public_transfer`，currency 守恒）与 200 人口；新村 ID `shinobi-m6:settlement-v1..v4`；S1–S6/P1–P8 冻结 ID 与初始经济不变。 |
| 6 | 国家 = `civics.nations`：成员 = 定居点集合，统治者 = `rulingClanId` 对应家族的现任首领（派生，不重复存储）；合法性 0..10000；脱离（secession）、征服转移、建村入籍产生政治变化；M3 办公室权限不变。 |
| 7 | 战争：同一时间每国最多 1 场，逐月 1 次抽象战役（RNG 流 `m6_war_campaign`），每方每月从首都账户支付 food 4 + materials 1 的军需（`consumption`），伤亡只减少定居点聚合人口；战争分数 ±3 决出胜负；结束方式 victory / white_peace / exhaustion / collapse，随后进入休战期。currency 仅转移（赔款），144 守恒基线不变。 |
| 8 | 研究：学院制度的学者每月投入材料与点数，达到阈值后按概率突破 → `knowledge_invented`；失传 = 载体全部死亡且无档案馆保存 → `knowledge_lost`；教学完成与学院传承增加载体。技术（M5 的 15 项）不在 M6 可发明，战斗内容不被改写。 |
| 9 | 月度顺序：M5 全部既有阶段原样保留，M6 阶段整体追加在 M5 `runM1IdleDecisions` 之后（见 §5），保证 M5 前缀事件流可做对照测试；村庄产出/消耗并入既有经济阶段。 |
| 10 | 新增 5 条公共命令、6 个查询、5 个预算类、18 个新事件类型；月事件总上限 2,050，月 0 包络 838，账本月上限 540（月 0 仍 256）。见 §6/§7。 |
| 11 | 加 2 行 D：D34（M6 版本/容量/定居点上限）、D35（战争范围与守恒边界）。同步 `DECISIONS.md`、`tools/check-docs.ts`、`tests/tools/docsInventory.test.ts`，33→35。见 §9。 |
| 12 | M5.5 机械层义务：civics 目录导入边界 lint、时钟 owner 白名单加 `m6Store.ts`、M6 变异目录（8 条，`mutation:report:m6`）、`m6-portable-archive.json` + compat-expected 扩展、golden `m6-public-24m` 进 `npm test`，`m6-natural-emergence-120m`/`m6-staged-war-36m` 仅 CLI。 |
| 13 | 拆卡建议见 §10：契约 → 6 个纯规则模块并行 → 单卡引擎集成 → 存档 → UI → smoke → 验收。`package.json` 脚本键按卡归属，不并发改。 |
| 14 | D33 性能：M6 不承诺月 tick 变快；门槛 = 同机同日对照 M5 基线，civics 活跃世界月 tick p50 ≤ 1.5 × M5 基线，硬失败线 2.0 ×；另开一张有界的「先剖析、后优化」卡。 |
| 15 | 明确不做与风险见 §11；8 MiB 全历史导出缺口 M6 不修复、不隐瞒。 |

## 1. 范围与非目标（决议 1）

| ROADMAP 项 | M6 内做到什么 | 边界/不做 |
|---|---|---|
| Modular institutions（D19 受控涌现） | 6 个蓝图（granary、workshop、academy、archive、garrison、council）；实例有角色槽、upkeep、兴衰（active→declining→dissolved）；NPC 受控涌现 + 玩家 `found_institution`。 | 不做玩家自定义蓝图（M9 声明式规则）；不做制度之间的任意组合语言；不做新资源/制造链。 |
| Village founding | 玩家 `found_village` 与 NPC 概率建村；≤4 个新村（`settlement-v1..v4`），每省 ≤2 个定居点，总数 ≤10。 | 不改写 S1–S6/P1–P8 的 ID、位置、初始经济、人口 1000；不新建省份、不改地图/路网；新村不可废弃或迁移。 |
| Nations | 初始 2 国（家族 `shinobi-m3:clan-s1-s3` 与 `shinobi-m3:clan-s4-s6` 各自统治 S1–S3、S4–S6）；合法性、脱离新建国家、征服转移、建村入籍、国家消亡。 | 不做外交条约系统、联盟、朝贡关系、玩家主权/称王命令；不新增 M3 办公室权限字符串。 |
| War | 国与国抽象战争：宣战、逐月战役结算、军需消耗、人口伤亡、征服前线定居点、白和平、休战。复用 M4 的**仅限**：无（M6 战争不调用 M4 战斗解析器，不产生 `combat` 类事件）。 | 战术战斗、编队、攻城、指名角色战死/被俘的战争后果、大规模战争（ROADMAP Deferred scope）、占领的持续状态与贡赋、多国同盟战争——全部不做。 |
| Expanded research and economy | 12 项知识（4 初始已知、8 可研究）、学院研究项目、发明/失传/再发明、教学传播；经济扩展 = 新村账户、制度产出加成与 upkeep、研究/战争消耗、赔款转移。 | 不加资源种类（仍是 food/materials/currency）；不做市场/价格/贸易路线；不做技术发明（D08 的「modular invention」留 M7+/M9）；不改 M2 教育规则、M4 战斗内容、M5 沙盒。 |

M7（遗迹/神器/生物/超自然）、M8（历史起点/快照/分支/Legends Mode/分享）、M9（声明式规则/mod 管理器/可视化编辑器）明确不在 M6。M6 为 M7 留的唯一扩展点是知识条目 `knowledge-12` 的 `effect: none`（只记录，无机制）。

## 2. 冻结契约版本（决议 2）

按 M5 先例，常规升级 = 版本串与格式号、内容包、迁移、验证器、IndexedDB 库，不需要 D 行；需要 D 行的是改变容量/不变量/范围边界（D34、D35）。

| 项 | 冻结值 | 位置 |
|---|---|---|
| Engine | `M6_ENGINE_VERSION = '0.8.0'` | `src/simulation/core/m6Types.ts`（新建；不改 `m5Types.ts`） |
| World schema | `M6_SCHEMA_VERSION = 8` | 同上 |
| Event format | `M6_EVENT_FORMAT_VERSION = 6` | 同上 |
| Content pack | `M6_CONTENT_PACK_ID = 'shinobi-m6'`，`M6_CONTENT_VERSION = '1.0.0'`，`M6_CONTENT_PACK_VERSION = 'shinobi-m6@1.0.0'` | 同上；内容在 `src/simulation/core/m6Content.ts` |
| Durable header / nested portable history | `M6_DURABLE_FORMAT_VERSION = 5`、`M6_PORTABLE_HISTORY_FORMAT_VERSION = 5` | 同上；读写在 `src/persistence/m6Archive.ts` |
| Portable outer envelope | 仍为 `1`（`M6_PORTABLE_OUTER_FORMAT_VERSION = 1`），8 MiB 拒绝边界不变 | 同上 |
| IndexedDB | `shinobi-chronicles-m6`，version `1`，store `m6Worlds`（keyPath `worldId`） | `src/persistence/m6Store.ts` |
| 沙盒设置 | 沿用 `M5_SANDBOX_SETTINGS_VERSION = 1`，M6 不加设置项 | 复用 `m5Types.ts` 导出 |
| 世界 ID | `deriveStableId('world', canonicalJson([M6_ENGINE_VERSION, M6_SCHEMA_VERSION, content.hash, seed, origin]))`；控制者 ID 同 M5 公式换 M6 版本 | `m6State.ts` 验证 |
| 容量 | 沿用 D32：512 总记录 / 128 在世；不改。M6 不新增角色。 | 复用 `M5_MAX_CHARACTER_RECORDS` 等 |
| 定居点/办公室 | 6 冻结 + ≤4 新村 = ≤10；每个定居点恰好 1 个权威办公室（≤10 个） | `m6Types.ts` 重定义，覆盖冻结 schema 链里写死的 6 |

**迁移语义**
- 直接迁移源只有 M5（schema 7）。M5→M6 产生新 M6 世界（新 worldId），原 M5 存档字节保留（保留在 M5 库，不改写），沿用 M5 `m5Migration.ts` 的「源字节保留 + `sourceHistoryDigest` + `migrationId` + 冲突不写」语义。
- M0–M4 来源：在内存里先用**冻结**的 M5 迁移器迁到 M5（得到 v4/v5 标记），再做 M5→M6，一次原子提交，只写最终 M6 世界与源保留记录。M6 `world_upgraded`（v6 标记）的 `sourceEngineVersion` 只取 `'0.7.0'`，`sourceSchemaVersion` 只取 `7`。
- 事件边界：v6 标记之前允许格式 1–5（含 M5 复制过来的 v4/v5 标记），标记之后每个事件必须是 v6；整库只有 1 个 v6 `world_upgraded`，固定在 `worldUpgradedSequence`。
- 迁移新增事件：1（v6 标记）+ 6（`nation_formed`×2 与 `knowledge_invented`×4，origin `initial`，预算类 `migration`；新世界同一批事件用 `initialization`）。`M6_MAX_MIGRATION_EVENTS = 35 + 1 + 6 = 42`；迁移源月事件上限 `M6_MAX_MIGRATION_SOURCE_MONTH_EVENTS = 1,850`（M5 月上限）。
- 迁移出的 civics 初始状态与新世界完全相同的纯函数 `createInitialCivics(state, content)`：2 个国家（按 M3 家族，不依赖 M5 的 2 个新家族）、4 项初始知识及载体、0 个制度、0 个新村、0 场战争。初始知识 `i`（1..4）的载体 = `M5_M3_CLAN_IDS[(i-1) % 2]` 家族的活跃成员里稳定 ID 最小的 2 个在世角色（不足则取现有；0 个则该项起始为 `lost`）。
- 迁移源 M5 可为 fresh M5（4 家族）或迁移型 M5（2 个 M3 家族）；迁移后 `origin='migrated'` 保留源家族集合（2 个 M3 家族，或全部 4 个 M5 家族），civics 初始状态仍只用 M3 家族。

**验证器分工**：冻结的 M0–M5 验证器、迁移器、存档读取器、测试一字不改；M6 严格验证器 `createM6WorldStateSchema` 在 `m6State.ts`，对冻结的 `refineWorldStateReferences`/`refineM3*` 函数只复用、不修改；凡写死 6 的字段（`politics.offices`、`economy.settlements`）在 `m6Types.ts` 用 `.extend` 覆盖为 6..10；`refineM3PoliticsReferences` 对 7–10 个办公室的容忍度**未验证**，契约卡第一步必须用属性测试证实，不成立时在 M6 内复制并参数化该函数（不改冻结原函数）。冻结 M5 读取器对任何 M6 状态/事件/头/便携包必须拒绝（M6-P-08）。

## 3. 内容包规模与冻结常数（决议 3）

全部放 `src/simulation/core/m6Types.ts`（常量与 zod）与 `src/simulation/core/m6Content.ts`（定义记录与 registry 注册，新定义种类 `m6_blueprint`、`m6_knowledge`、`m6_rules`；`registry.ts` 仅允许加法式改动且只归契约卡）。下表是**本轮 architect 冻结值**；允许在数值卡里调整的只有标「T」的调参旋钮，且每次调整须附分布报告（见测试计划 §场景协议）；其余常数改动必须回到 architect。

### 3.1 规模

| 项 | 值 |
|---|---|
| 制度蓝图 / 实例上限 | 6 / 30（同一定居点同一蓝图至多 1 个） |
| 新村 / 定居点总数 / 每省上限 | 4 / 10 / 2 |
| 国家（活跃上限） / 初始 | 8 / 2 |
| 同时战争 / 休战记录上限 | 4 / 16 |
| 知识条目 / 初始已知 / 每条载体上限 | 12 / 4 / 8 |
| 研究项目上限 | 10（每个学院 1 个） |
| 事件类型（M6 新增，严格 schema） | 18 个（§7） |
| 新预算类 | 5（`institution_monthly`、`village_monthly`、`knowledge_monthly`、`nation_monthly`、`war_monthly`） |
| 新公共命令 | 5 |
| 新 RNG 流 | `m6_institution`、`m6_village`、`m6_secession`、`m6_war_declare`、`m6_war_campaign`、`m6_research`（互不扰动；每次抽取按稳定 ID 顺序且只在候选合格时抽取一次） |

### 3.2 制度蓝图（`shinobi-m6:blueprint-*`）

| 蓝图 | 角色槽 | 建造成本（支出，非转移） | 每月 upkeep | 效果（active 时） | NPC 涌现需求（T 为调参） | 解锁 |
|---|---|---|---|---|---|---|
| granary | steward×1 | food 10 | food 1 | 宿主 food +3/月 | 宿主 food ≥ 40 且无 granary | 无 |
| workshop | steward×1 | food 12 | food 1 | 宿主 materials +2/月 | 宿主 materials ≤ 2 | 无 |
| academy | scholar×2 | food 8 + materials 4 | food 1 | 允许 1 个研究项目；每 6 个月传承 1 项知识 | 省内 ≥2 个合格学者候选 且 materials ≥ 4 | 无 |
| archive | keeper×1 | food 8 + materials 4 | food 1 | 保存最多 4 项知识（有 k-11 为 6），防失传 | 宿主有 active academy 且存在载体 ≤2 的已知知识 | 需 k-03 已知 |
| garrison | captain×1 | food 10 | food 2 | 战争强度 +5 | 宿主所在国处于战争或合法性 < 4000 | 无 |
| council | speaker×1 | food 8 | food 1 | 所属国合法性 +100/月（仅国都有效） | 宿主是国都且合法性 < 5000 | 无 |

- 涌现概率 `M6_EMERGENCE_BP = 1500`（T），每月全局 NPC 建制度 ≤ 2（`M6_MAX_NPC_INSTITUTION_FOUNDINGS_PER_MONTH`）。创始人 = 宿主定居点权威办公室的在世持有者（NPC 即非受控角色）。
- 角色合格者：在世、年龄 ≥ 192 个月（`M6_ADULT_AGE_MONTHS`，与 M2 成年规则的对齐为**未验证**，契约卡需 grep 核对，不一致则以 M2 为准并更新本表）、`locationId` 等于宿主省份、不在囚禁中、不持有其它制度角色；按稳定 ID 取最小者补缺。
- 兴衰：连续 3 个月 upkeep 付不起 → `declining`（效果停、角色保留）；`declining` 中补付并角色齐 → 回 `active`；角色全空 ≥ 6 个月 或 `declining` 连续 12 个月 → `dissolved`（实例移除，事件保留）。付不起 = 宿主账户余额不足，不做部分扣款。

### 3.3 知识条目（`shinobi-m6:knowledge-01..12`）

研究点 = 学者每月 `min(12, 4 + floor(skillXP/100))` 之和，`skillXP` 为 taijutsu+ninjutsu+genjutsu 经验总和，研究者须 ≥ `M6_RESEARCH_MIN_SKILL_XP = 60`。达到点数后每月突破概率 `3500 + 1500 × 超额月数` BP（上限 10000，`M6_BREAKTHROUGH_BASE_BP = 3500` 为 T）。每月研究消耗材料 `matPerMonth`（`consumption` 账本）；付不起则停滞，连续 3 月停滞取消并清零进度。

| ID | 名 | 域 | 前置 | 点数 | 材料/月 | 效果 | 初始 |
|---|---|---|---|---|---|---|---|
| 01 | crop-rotation | craft | — | — | — | granary 额外 food +1 | 已知 |
| 02 | forged-tools | craft | — | — | — | workshop 额外 materials +1 | 已知 |
| 03 | record-keeping | governance | — | — | — | 解锁 archive | 已知 |
| 04 | militia-drill | war | — | — | — | garrison 强度 +3 | 已知 |
| 05 | irrigation | craft | 01 | 48 | 2 | granary 额外 food +2 | 否 |
| 06 | smelting | craft | 02 | 48 | 2 | workshop 额外 materials +2 | 否 |
| 07 | supply-trains | war | 04 | 36 | 2 | 本国战争军需 food −1（不低于 1） | 否 |
| 08 | fortification | war | 04 | 48 | 2 | garrison 强度 +5；防守加成 +500 BP | 否 |
| 09 | census | governance | 03 | 36 | 2 | 国都有 council 时合法性 +25/月 | 否 |
| 10 | law-codes | governance | 03,09 | 72 | 3 | 脱离阈值 3000→2000 | 否 |
| 11 | sealing-lore | lore | 03 | 60 | 2 | archive 容量 4→6 | 否 |
| 12 | forbidden-scroll | lore | 11 | 96 | 3 | 无（`effect: none`，仅记录，M7 钩子） | 否 |

知识效果的作用范围：效果只在已 `known` 且对应制度（granary/workshop/garrison/council/archive）`active` 的宿主定居点或所属国生效，不依赖载体所在位置。载体仅决定「是否会失传」。

### 3.4 建村、国家、战争数值

| 常数 | 值 | 备注 |
|---|---|---|
| `M6_FOUNDING_COST_CURRENCY` / `_FOOD` | 12 / 12 | 由父定居点转入新村，`public_transfer` 两对（共 4 条账本，守恒） |
| `M6_FOUNDING_MIGRANTS` | 200 | 父减新村加（总人口守恒） |
| `M6_FOUNDING_PARENT_MIN_POPULATION` | 600 | 转出后父 ≥ 400 |
| 村庄比率 | food +8/−4，materials +2/−1，currency 0/0 | `M6_VILLAGE_RATES`，初始余额 = 转入量 |
| 每月建村上限 / 父冷却 | 1 / 12 个月 | |
| NPC 建村 | `M6_NPC_FOUNDING_BP = 120`（T），父需人口 ≥ 700、currency ≥ 14、food ≥ 30，目标省为与父省有直连路径的省份，先选无定居点的省，再选只有 1 个的省，同级按省份 ID 最小 | |
| 总督（village governor） | 玩家命令显式给 `governorCharacterId`；NPC 取稳定 ID 最小的合格者：在世、成年、无办公室、有活跃家族成员资格、位于父省或目标省；无人则拒绝建村 | 办公室互斥组，发起人本身不能兼任 |
| 初始国家 | `nation-1`：S1–S3，首都 S1，`rulingClanId = shinobi-m3:clan-s1-s3`；`nation-2`：S4–S6，首都 S4，`shinobi-m3:clan-s4-s6`；合法性均 6000 | ID 用 `formatSequenceId('nation', serial)`，初始序号 1、2 |
| 合法性每月 | 统治者在位 +50；空缺 −300；国都有 active council +100；k-09 且有 council 再 +25；军需短缺 −200；战役败方 −300；战争胜方 +200；限幅 0..10000 | T |
| 脱离 | 成员数 ≥2、非国都、合法性 < 3000（k-10 为 2000）、该点权威办公室持有者属某活跃家族且该家族 ≠ `rulingClanId` 且首领在世、该点不在战争前线冷却内；概率 `M6_SECESSION_BP = 800`（T）；每月至多 1 次；该国 24 个月冷却 | 新国统治家族 = 持有者家族，首都 = 该点，合法性 5000 |
| 消亡 | 成员为 0 → `nation_dissolved`；国都被征服 → 新国都 = 剩余成员里人口最大者（并列取 ID 最小） | |
| 宣战条件 | 本国无战、目标无战、无有效休战、两国相邻（成员定居点省份相同或存在直连路径）、本国首都 food ≥ 16 且 materials ≥ 4 | |
| NPC 宣战 | 每国每月合格且有挑衅时按 `M6_NPC_WAR_BP = 250`（T）抽取；挑衅 = 目标含权威持有者属本国统治家族的定居点 / 本国合法性 < 4000 / 本国首都 food < 6 且目标首都 food ≥ 本国 3 倍 | |
| 军需 | 每方每月自首都付 food 4、materials 1（k-07 则 food 3）；不足则不扣款、该方强度减半、合法性 −200、发 `war_supply_shortage` | `consumption` 账本 |
| 强度 | `floor(Σ成员人口/100) + Σ active garrison(5 + k-04 的 3 + k-08 的 5)`；短缺则 `floor(强度/2)`；防守方 `floor(×(10000 + 2000 + k-08 的 500)/10000)` | |
| 战役 | 进攻胜率 `floor(10000×A/(A+D'))` BP，抽取 1 次 `m6_war_campaign`；胜方 `score±1` | `A,D' ≥ 1` |
| 伤亡 | 前线定居点（防守方人口最大的非首都成员，无则首都）：败方损失 `max(1, floor(pop×300/10000))`，胜方（取其人口最大的成员）损失 `max(1, floor(pop×100/10000))` | 只减少 `population`，累计 `casualtiesTotal` |
| 胜负 | `|score| = 3` → `victory`：胜方获前线定居点（非首都则转移；若该点即败方唯一成员/首都则败方整体并入、败方国家消亡 `annexed`，`annexed` 属 victory 类）；败方首都向胜方首都转移 `min(6, 败方首都 currency)` | 转移用 `public_transfer`（2 条账本） |
| 其它结局 | `white_peace`（命令，NPC 接受规则见 §6）、`exhaustion`（满 24 个月）、`collapse`（任一方统治家族首领空缺连续 3 个月） | 无转移 |
| 休战 | victory 类（victory、annexed）24 个月；其它结局 12 个月；到期自动清除 | |

### 3.5 三个验收门的可观察判据

| 门 | 判据（全部由事件/状态/账本可机检） |
|---|---|
| Emergent political change | 在**无玩家命令**（仅 `advance`）的 120 个月自动场景里：(a) 国家集合或成员关系在月 0 与终点不同，由至少一条 `nation_formed`(reason≠`initial`)、`nation_dissolved` 或 `settlement_nation_changed` 事件解释；(b) 每条此类事件的 `payload.reason` 在封闭枚举内且 `causalRefs` 非空或 payload 含触发实体 ID；(c) 3 个种子中 ≥2 个出现 (a)，且每个种子至少 1 个 `institution_founded`(trigger `emergence`)。数字不达标只能先调 T 旋钮（需分布报告）；调不到则回 architect。 |
| War costs and peace | 对每场战争，报告可逐月核对：军需账本合计 = 各方各月应付量（短缺月除外）、伤亡事件之和 = 人口净减、`Σpop + casualtiesTotal = 6000`、currency 每月仍为 144；战争以 `war_ended` 结束且 payload 含累计成本（军需 food/materials、伤亡、赔款）；休战记录阻止同对再宣战（`WAR_TRUCE_ACTIVE`）；3 个种子的 `m6-war` 暂存场景都在 ≤24 个月内以 victory/white_peace/exhaustion/collapse 之一结束。 |
| Knowledge invention and loss | 至少 1 项 `knowledge_invented`(origin `research`) 且其 `projectId` 能在 `research_started` 事件找到、期间材料 `consumption` 账本存在；至少 1 项 `knowledge_lost`，`reason` 为 `carriers_dead` 或 `archive_dissolved`，并核对该项效果产出加成在失传后不再出现于账本；失传后可再研究并以 origin `reinvention` 再发明。自然场景缺失时由暂存夹具证明（见测试计划 M6-T-21），并如实披露。 |

## 4. 数据模型（决议 4–8）

新世界状态在 M5 字段之上增加 `civics`；所有 civics 纯规则在 `src/simulation/civics/*`（不 import 引擎、持久层、worker、app），经依赖注入拿内容与状态投影，返回「状态补丁 + 经济操作 + 事件草稿」，由 `m6Engine.ts` 应用。

### 4.1 `civics` 状态（schema 8 新字段，strict）

| 字段 | 形状 | 上界 |
|---|---|---|
| `nextNationSerial` / `nextInstitutionSerial` / `nextWarSerial` / `nextProjectSerial` | 正整数 | ≤ 1,000,000,000 |
| `nations[]` | `{nationId, capitalSettlementId, memberSettlementIds[sorted], rulingClanId, legitimacyBP 0..10000, lastKnownRulerId \| null, vacantMonths, foundedMonthIndex, lastSecessionMonthIndex \| null}` | 8 |
| `villages[]` | `{settlementId, serial 1..4, parentSettlementId, provinceId, officeId, governorCharacterId \| null, foundedMonthIndex}` | 4 |
| `institutions[]` | `{institutionId, blueprintId, settlementId, status, foundedMonthIndex, roles:{slotId→characterId \| null}[], unpaidMonths, vacantMonths, decliningMonths}` | 30 |
| `knowledge[]` | 固定 12 条，内容顺序：`{knowledgeId, status 'known'\|'unknown'\|'lost', inventedMonthIndex \| null, inventorId \| null, carrierIds[sorted, ≤8], archivedInInstitutionId \| null}` | 12 |
| `research[]` | `{projectId, institutionId, knowledgeId, startedMonthIndex, points, stalledMonths, overshootMonths}` | 10 |
| `wars[]` | `{warId, aggressorNationId, defenderNationId, declaredMonthIndex, score -3..3, cost:{foodA,matsA,foodD,matsD,casualtiesA,casualtiesD}, vacantMonthsA, vacantMonthsD}` | 4 |
| `truces[]` | `{nationIdLow, nationIdHigh, untilMonthIndex}`（按 ID 排序成对） | 16 |
| `casualtiesTotal` | 整数 ≥ 0 | |
| `lastVillageFoundedMonthIndex` / `parentCooldowns[]` | 月索引 \| null / `{settlementId, untilMonthIndex}` ≤ 10 | |

其它 schema 8 改动：`economy.settlements[]` 6..10 条且 `population` 变为可变；`politics.offices[]` 6..10 条（新村办公室 `shinobi-m6:office-authority-v1..v4`，权限 `account.spend:<id>`、`contract.issue:<id>`，互斥组沿用 `shinobi-m3:authority-office`，持有者 = 总督）；新村账户沿用 `deriveStableId('account', settlementId|resourceId)` 三个资源各一；`economy.settlements` 与 `civics.villages` 一一对应（冻结 6 个不在 villages）。

### 4.2 不变量（`createM6WorldStateSchema` 必须逐条检查；属性测试逐条覆盖）

| # | 不变量 |
|---|---|
| I-01 | `schemaVersion=8`、`engineVersion='0.8.0'`；世界 ID/控制者 ID 按 §2 派生。 |
| I-02 | 定居点集合 = 6 冻结 ID + `villages` 的 ID，数量 6..10，每省 ≤2；办公室与定居点一一对应；每个定居点 3 个账户。 |
| I-03 | 全部账户 currency 余额总和（含 escrow）恒为 144。 |
| I-04 | `Σ settlements.population + casualtiesTotal = 6000`。 |
| I-05 | 每个定居点恰属一个活跃国家；国家成员有序唯一；首都 ∈ 成员；`rulingClanId` ∈ `politics.clans`；活跃国家 ≤ 8，ID 唯一且序号 < `nextNationSerial`。 |
| I-06 | 制度：宿主存在、蓝图合法、同定居点同蓝图至多 1 个非 dissolved；角色持有者引用角色记录（可已故，月度清理）；一个角色至多 1 个制度角色；总数 ≤30；active 需 k 解锁（archive 需 k-03）。 |
| I-07 | 知识：12 条按内容顺序；载体去重有序 ≤8 且引用角色记录；`archivedInInstitutionId` 指向 active archive；`known` 必有 `inventedMonthIndex` 与 inventor 或 origin initial；前置未 `known` 的条目不得 `known`（`lost` 的前置不算 known）。 |
| I-08 | 研究：项目宿主是 active academy，每学院 ≤1 个项目、每知识 ≤1 个项目；知识状态为 `unknown`/`lost`，前置全为 `known`；`points ≥ 0`。 |
| I-09 | 战争：每国至多出现在 1 场战争；双方不同、均为活跃国家；`|score| ≤ 3`；休战成对排序唯一，`untilMonthIndex > currentMonthIndex`（月初清理到期）。 |
| I-10 | 账本：沿用 M5 全部账本不变量，月上限改为 540（月 0 仍 256）、保留尾巴 1,080；M6 不新增 reason；paired 转移仍需两条相反 delta。 |
| I-11 | 事件：格式边界（§2）、预算类与来源配对、月包络 ≤ 2,050、月 0 ≤ 838；每个事件 ≤4,096 字节、参与者规范排序。 |
| I-12 | 序列计数器严格大于已出现的最大序号；dissolved 实例与已结束战争不留在状态里。 |

家族集合（`refineM6Clans`）：`origin='new'` 时 `politics.clans` 恰为 4 个冻结 M5 家族 ID；`origin≠'new'`（迁移）时恰为 2 个冻结 M3 家族 ID，或全部 4 个冻结 M5 家族 ID；其余组合（1/3/5 个、混合、重复、未知 ID）一律拒绝。

### 4.3 受控涌现的确定性约束

- 所有 M6 随机性只经 §3.1 的 6 条独立 RNG 流；流名常量集中在 `src/simulation/civics/streams.ts`，RNG 原语仍只许 `rng.ts`（沿用 M5.5 规则）。
- 候选与结算一律按稳定 ID 排序；同月同类事件的相对顺序 = 阶段号 × 稳定 ID。
- 玩家与 NPC 共用同一条规则函数；玩家命令只是跳过「需求条件」与「概率门」，不跳过成本/权限/上限校验。

## 5. 月度阶段顺序（决议 9）

按 `advanceM5Month`（`m5Engine.ts:2273-2879`）实际代码核实的现有顺序：`month_advanced` → M1 活动推进/到达（`progressM1Activities`）→ 健康恢复 → NPC 逃脱 → **经济结算**（`settleEconomyMonth`）→ 合约完成/到期 → NPC 合约接受 → 死亡（`resolveM1Mortality`，含合约失败、囚徒释放、受控角色继承）→ 家族首领继任/空缺 → 死者健康清理 → 政治月（`resolvePoliticsMonth`：委托到期/死亡撤销、办公室空缺/补位）→ NPC 空闲决策（`runM1IdleDecisions`）→ 预算/账本校验 → 提交。

M6 规则：
- 现有阶段**一字不改顺序**。M6 的唯一一处进入既有阶段：经济结算的结算点列表改为「冻结 6 + 村庄」，村庄比率取自 `civics`（并入同一调用，不新增 `economy_monthly` 阶段）。
- 其余 M6 阶段整体追加在 `runM1IdleDecisions` 之后、预算校验之前，按下表顺序；每个阶段只读取之前阶段已落定的状态，并读取本月已发生的事件（死亡、`education_completed`、`clan_leader_changed`）。

| 阶段 | 内容 | 与既有系统的交互 |
|---|---|---|
| M6-1 civics_economy | 制度 upkeep 与建造外的月度消耗（`consumption`）、制度/知识产出加成（`production`）、研究材料消耗与点数推进；每个 (定居点, 资源) 的消耗合并为 1 条账本、产出加成合并为 1 条 | 付不起即标记未付，不影响 M5 经济结算 |
| M6-2 knowledge | 清理已故载体；本月 `education_completed` 的施教者若是载体则学习者成为载体（每项每月至多 1 条）；学院每 6 个月（`monthIndex % 6 = 0`）为每所 active academy 传承 1 项；档案馆装载；突破抽取与发明；失传判定（失传判定见下条：档案馆在 M6-3 解散/衰落后，月末清链，次月判定） | 读取死亡事件与教学事件；不改 M2 规则 |
| M6-3 institutions | 清理已故角色持有者并补缺（稳定 ID 最小的合格者）；兴衰迁移；NPC 涌现（`m6_institution`）；月末由编排层调用 C7 `detachInactiveArchiveLinks` 清除指向非 active 档案馆的知识链接 | 办公室持有者来自 M5 政治月 |
| M6-4 villages | NPC 建村（`m6_village`），经济转移用 `applyEconomyOperations` | 总督不得是办公室持有者 |
| M6-5 nations | 对照 `clan_leader_changed` 与现任首领更新 `lastKnownRulerId` 并发 `nation_ruler_changed`；合法性更新；脱离抽取（`m6_secession`）；消亡 | 统治者继任完全依赖 M5 家族首领规则 |
| M6-6 war | NPC 宣战（`m6_war_declare`）→ 军需消耗/短缺 → 战役抽取与伤亡 → 胜负/exhaustion/collapse 与转移 → 休战到期清理 | 不调用 M4 战斗；死亡/继承/被俘/合约不受战争直接影响 |
| M6-7 counters | 重建 civics 计数、账本月上限检查、预算类累计、完整 `createM6WorldStateSchema.parse` | |

与死亡/继承/战斗的交互：受控角色继承与家族首领继任仍由 M5 阶段完成，M6 随后读取结果；`start_combat` 命令内的死亡不触发 M6 逻辑，载体/角色持有者里出现已故者是允许的瞬态，由下一个月度 M6-2/M6-3 清理（对应 I-06/I-07 允许引用已故角色记录）。M6 阶段内部若抛 `M6MonthFailure` 则整月原子拒绝，与 M5 相同。

## 6. 命令、查询、UI、本地化（决议 10 上半）

### 6.1 新命令（`src/simulation/core/m6Commands.ts`；信封同 M5：`{commandId, actorId, expectedRevision, kind, payload}`，payload strict）

| kind | payload | 权限 | 事件 | 限额/拒绝码（新增 `M6_ONLY_REJECTION_CODES`） |
|---|---|---|---|---|
| `found_village` | `{actingCharacterId, parentSettlementId, provinceId, governorCharacterId}` | actor 持有 `account.spend:<parent>`，且 `locationId = provinceId` | `village_founded`（1） | `FOUNDING_SITE_INVALID`、`FOUNDING_POPULATION_TOO_LOW`、`SETTLEMENT_CAP`、`PROVINCE_SETTLEMENT_CAP`、`FOUNDING_COOLDOWN`、`NO_ELIGIBLE_GOVERNOR`、`INSUFFICIENT_STOCK` |
| `found_institution` | `{actingCharacterId, settlementId, blueprintId}` | actor 持有 `account.spend:<settlementId>` | `institution_founded` + ≤2 `institution_role_changed`（≤3） | `BLUEPRINT_LOCKED`、`INSTITUTION_CAP`、`INSTITUTION_EXISTS`、`INSUFFICIENT_STOCK` |
| `start_research` | `{actingCharacterId, institutionId, knowledgeId}` | actor 是该 active academy 的学者且 skillXP ≥ 60 | `research_started`（1） | `KNOWLEDGE_NOT_RESEARCHABLE`、`RESEARCH_SLOT_BUSY`、`INSUFFICIENT_STOCK` |
| `declare_war` | `{actingCharacterId, targetNationId}` | actor = 本国统治家族首领 | `war_declared`（1） | `NOT_NATION_RULER`、`NATION_AT_WAR`、`WAR_TRUCE_ACTIVE`、`NATIONS_NOT_ADJACENT`、`INSUFFICIENT_STOCK` |
| `propose_peace` | `{actingCharacterId, warId}`（仅白和平） | actor = 交战一方统治家族首领 | `war_ended`（1） | `NOT_NATION_RULER`、`WAR_NOT_FOUND`、`PEACE_REFUSED` |

- NPC 对方的接受规则（确定性，无 RNG）：对方 `score ≤ 0`（对其不利或持平）或对方供给短缺或战争已满 6 个月 → 接受；否则 `PEACE_REFUSED`（状态不变）。
- 每个命令占用 1 个月内命令执行名额（≤64 总额不变）；`M6_COMMAND_EVENT_CAPS`：以上五项分别 1/3/1/1/1，`start_combat` 的打包上限因政治类上限 77→85 变为 342（`22+7+85+96+128+4`）。新命令一律走既有预算类 `public_command`。
- 拒绝时不产生事件、不改状态，与 M5 一致；`commandLog` 幂等沿用。
- 命令码名字是契约卡冻结的唯一来源；与已有 `M5_REJECTION_CODES` 重名者必须复用而非另起。

### 6.2 查询与检查器

新增 6 个只读查询（`src/simulation/core/m6Queries.ts`）：`listNations`（成员/首都/统治者/合法性/战争/休战）、`listSettlementsCivics`（含村庄、人口、制度）、`listInstitutions`、`listKnowledge`（状态/载体数/是否存档/效果）、`listResearch`、`listWars`（含累计成本）。检查器（既有历史/角色检查器）新增：角色页显示「制度角色/是否知识载体/是否国家统治者」；历史页对 18 个新事件类型按 zh-CN 渲染。

### 6.3 UI（`src/app/m6App.ts`、`src/app/m6View.ts`、`src/app/m6Localization.ts`；不编辑 `m5View.ts`/`m5App.ts`/`localization.ts`，除非仅为导出已有符号且单独说明）

「文明」页签，5 个分区，足以验收 3 个门：**国家**（列表+合法性+战争/休战状态）、**制度**（按定居点；建立按钮与禁用原因）、**知识**（12 项状态表、研究按钮）、**战争**（列表、逐月成本摘要、宣战/和平按钮）、**定居点**（人口、建村控件）。
- 所有可点击动作在不可用时显示 zh-CN 原因（沿用 M5 `禁用动作说明原因`）；390×844 无文档水平溢出；键盘可达。
- 本地化：每个 M6 事件类型、拒绝码、蓝图名、知识名、国家名（用序号键，如 `nation.m6.1`）都需 zh-CN 键，`tests/app/m6Localization.test.ts` 逐项断言存在（先红后绿）；ID 不直接展示。
- M5 面板复用方式：app 层允许一个纯只读适配器 `toM5ViewState(m6State)`（只用于渲染，从不回写）；`m5View.ts` 的类型字面量不兼容时的做法**未验证**，UI 卡第一步先用 typecheck 证实，必要时做 `m6View` 对少数 M5 渲染函数的薄封装，不得复制 3,281 行。

## 7. 事件目录与预算（决议 10 下半）

18 个新严格事件类型（格式 6，`src/simulation/core/m6Types.ts`；其余 M1–M5 事件经 M5 先例的「桥接变体」以格式 6 重发）：

| 类型 | 预算类 | 关键 payload |
|---|---|---|
| `world_upgraded` | migration | 同 M5，`sourceEngineVersion='0.7.0'`、`sourceSchemaVersion=7`、目标 M6 版本与内容哈希、`migrationId` |
| `institution_founded` | institution_monthly / public_command | institutionId, blueprintId, settlementId, founderCharacterId, trigger `player\|emergence`, cost{food,materials} |
| `institution_role_changed` | institution_monthly / public_command | institutionId, slotId, previousHolderId \| null, holderId \| null, reason `assigned\|holder_died\|holder_unavailable` |
| `institution_status_changed` | institution_monthly | institutionId, from, to, reason `upkeep_unpaid\|recovered\|roles_vacant\|decline_timeout` |
| `village_founded` | village_monthly / public_command | settlementId, parentSettlementId, provinceId, governorCharacterId, officeId, nationId, migrants, transferred{currency,food}, trigger |
| `nation_formed` | initialization / migration / nation_monthly | nationId, capitalSettlementId, rulingClanId, memberSettlementIds, reason `initial\|secession` |
| `nation_dissolved` | nation_monthly | nationId, reason `no_settlements\|annexed` |
| `settlement_nation_changed` | nation_monthly | settlementId, fromNationId \| null, toNationId \| null, reason `founding\|secession\|conquest` |
| `nation_ruler_changed` | nation_monthly | nationId, previousRulerId \| null, rulerId \| null |
| `research_started` | knowledge_monthly / public_command | projectId, institutionId, knowledgeId, scholarIds, trigger |
| `research_cancelled` | knowledge_monthly | projectId, reason `stalled\|institution_dissolved\|invented_elsewhere` |
| `knowledge_invented` | initialization / migration / knowledge_monthly | knowledgeId, origin `initial\|research\|reinvention`, inventorId \| null, projectId \| null, carrierIds |
| `knowledge_transmitted` | knowledge_monthly | knowledgeId, learnerId, teacherId \| null, via `teaching\|academy` |
| `knowledge_lost` | knowledge_monthly | knowledgeId, reason `carriers_dead\|archive_dissolved` |
| `war_declared` | war_monthly / public_command | warId, aggressorNationId, defenderNationId, reason `player\|border\|legitimacy\|famine` |
| `war_campaign_resolved` | war_monthly | warId, advantageNationId, frontSettlementId, strengthA, strengthD, rollBP, casualtiesA, casualtiesD, scoreAfter |
| `war_supply_shortage` | war_monthly | warId, nationId, foodShort, materialsShort |
| `war_ended` | war_monthly / public_command | warId, outcome `victory\|white_peace\|exhaustion\|collapse\|annexed`, winnerNationId \| null, transferredSettlementId \| null, indemnityCurrency, truceUntilMonthIndex, cost{…累计…}；`truceUntilMonthIndex` 严格大于事件 `monthIndex`，且 victory 类（victory、annexed）≤ `monthIndex + 24`、其它合法 outcome ≤ `monthIndex + 12` |

**预算重算（M6 容量下，沿用 `m5Types.ts:71-110` 的算式，常量放 `m6Types.ts`，全部用属性/算术测试 `tests/unit/m6SharedContract.test.ts` 复核）**

| 预算类/上界 | M6 值 | 推导 |
|---|---:|---|
| inherited_pipeline | 642 | 同 M5（128 在世） |
| economy_monthly | 10 | 每定居点 1 个，≤10 个 |
| contract_monthly | 240 | 同 M5 |
| politics_monthly | 85 | `64 委托撤销 + 10 办公室空缺 + 10 办公室补位 + 1 控制者变更` |
| public_command | 315 / 310 遭遇月 / 320 月 0 | 同 M5（每命令 ≤5 事件，总执行 64） |
| combat / captivity / health_monthly / clan_leadership / sandbox / player_action | 22 / 256 / 128 / 4 / 64 / 64 | 同 M5 |
| institution_monthly | 90 | 30 实例 × 每实例每月至多 3 事件（≤2 角色变更 + 1 状态/创建） |
| village_monthly | 1 | 每月建村 ≤1 |
| knowledge_monthly | 54 | `10 取消 + 10 发明 + 12 传播 + 12 失传 + 10 NPC 起研` |
| nation_monthly | 23 | `1 脱离新国 + 4 消亡 + 10 定居点归属变更 + 8 统治者变更` |
| war_monthly | 20 | `4 宣战 + 4 战役 + 8 短缺 + 4 结束` |
| migration | 42 | `35 + 1 v6 标记 + 6 civics 初始` |
| 独立类上界总和 | 2,018 | `1,818 − 6 + 10 − 77 + 85 + 188` |
| 遭遇月 / 无遭遇月包络 | 2,013 / 1,996 | `2,018 − 5` / `2,018 − 22` |
| 月硬上限 = 事件窗口 `M6_MAX_EVENTS` = `currentMonthEventCount` 上限 | 2,050 | `2,018 + 32`（外层防线，沿用 M5 的 32 余量） |
| 月 0 初始化 | 518 | `512 角色 + 6 civics` |
| 月 0 包络 | 838 | `518 + 64×5` |
| `advance` 结果上限 | 1,230,000 | `2,050 × 600` |
| 账本每月 / 月 0 / 保留尾巴 | 540 / 256 / 1,080 | `468 + 16（新增 4 个村的产销）+ 20（产出加成合并）+ 20（M6 消耗合并）+ 4（NPC 建制度成本）+ 4（NPC 建村转移）+ 8（赔款）`；月 0 无 civics 活动 |
| `currentMonthBudgetCounts` | 18 类 | M5 的 13 + 5 |

- 迁移月与月 0 计数规则：沿用 M5「迁移月用 effectiveTotal」；M6 civics 初始事件计入 `migration`/`initialization` 类，不计入 `*_monthly`。
- 新类到事件来源的配对表（`M6_BUDGET_SOURCE_CLASSES`）与 `M5_BUDGET_SOURCE_CLASSES` 同构，由契约卡复制并加 5 类；预算守卫 `checkM6EventBudget` 必须拒绝未知类与错配来源。

## 8. M5.5 机械层义务（决议 12，层 1/2/3）

| 层 | M6 义务 | 归属卡 |
|---|---|---|
| 层 1 | 新增 `src/simulation/civics/**`：用 `no-restricted-imports` 禁止其 import `../core/m*Engine*`、`../core/m6*`（civics 类型自成一格，`m6Types.ts` 反向 import civics）、`persistence`、`workers`、`app`；规则测试加入 `tests/tools/lintRules.test.ts`。civics 内的 `Date`/`performance`/定时器/`Math.random`/`RngStreams.fromSeed` 已被 `src/simulation` 通配规则覆盖，新增文件不必改规则，但需用规则测试证明覆盖。 | 机械层卡 |
| 层 2 | 时钟 owner 白名单加 `src/persistence/m6Store.ts`（及 `m6App.ts` 若用 `Date.now`）；死代码检查：新导出必须被引用，否则只许进 `tools/dead-code-allowlist.json` 并附原因；`npm run lint` 全绿。 | 机械层卡 + 各卡 |
| 层 3 | 变异目录新增 8 条（MUT-20..27，门 0.8，报告 `artifacts/m6-mutation/`，脚本 `mutation:report:m6`，不进 `check`）：①军需不扣 ②赔款重复入账 ③战役胜负符号反 ④休战检查被删 ⑤失传条件取反 ⑥档案馆不阻止失传 ⑦建村人口不守恒 ⑧每省上限 off-by-one。 | 机械层卡 |
| 层 3 | `tools/gen-compat-fixtures.mts` 扩展：从仓库内真实 M6 writer 生成 `tests/fixtures/m6-portable-archive.json`（月 ≥ 36，含至少 1 个制度、1 次知识变更）；`compat-expected.json` 为每条既有链增加 `hashM6WorldState`；`m5-portable-archive.json` 作为 M5→M6 迁移输入，`m6-portable-archive.json` 是 M7 的前向 canary。 | 存档卡 + 机械层卡 |
| 层 3 | golden run：新增 `m6-public-24m`（公共命令 bot，24 个月，进 `npm test`）、`m6-staged-war-36m`、`m6-natural-emergence-120m`（只走 CLI，闸门时由 reviewer 跑）；快照 `tests/fixtures/golden-run-m6-*.json`。M5 的三份 golden 与 M5 快照字节不变。 | 机械层卡 |

## 9. 新的决定记录（决议 11）

两行原文如下，可直接粘贴进 `DECISIONS.md` 的表末（D33 之后，表格行格式与既有一致）：

```
| D34 | M6 versioning, capacity and settlement cap | A | M6 engine `0.8.0`, schema `8`, event format `6`, content pack `shinobi-m6@1.0.0`, durable/portable history format `5`, outer envelope `1`; M5→M6 and the M0–M5→M6 chain are routine upgrades following the M3→M4→M5 precedent. D32 capacity (512 records / 128 living) unchanged. Settlements may grow from the frozen S1–S6 to at most 10 through village founding (at most 4 new villages, at most 2 settlements per province); the S1–S6/P1–P8 IDs, initial economy and the 144 currency baseline are unchanged. Settlement population becomes mutable only through village founding (conserved transfer) and war casualties (tracked in `casualtiesTotal`, invariant sum population + casualties = 6,000). D01–D33 otherwise unchanged. |
| D35 | M6 war scope and conservation | A | War is an abstract settlement-scale monthly campaign between nations: no tactical combat, no use of the M4 resolver, no named-character war casualties, no persistent occupation. War costs are food/materials consumption, aggregate population casualties and currency transfers (indemnity) only; currency is never created or destroyed. Large wars, alliances and diplomacy stay deferred scope. D07 tactical combat and D09 role-based authority are unchanged; only the ruling-clan leader may declare war or propose peace. D01–D34 otherwise unchanged. |
```

需同步改动的硬编码位置（已用 `grep -rn "33" tools tests` 与 `grep -rn "D33\|33 decisions"` 核对，历史叙述文本如 `CHANGELOG.md`、`STATUS.md`、`docs/M5_TEST_PLAN.md` 中的「33 条」属历史记录，不改）：

| 文件:行 | 现状 | 改为 |
|---|---|---|
| `DECISIONS.md` 表末 | 33 行 | 追加 D34、D35（35 行） |
| `DECISIONS.md:43` | 句中「validates exactly 32 table rows」（已过时） | 「validates exactly 35 table rows」 |
| `tools/check-docs.ts:54` | `decisionIds.length !== 33 \|\| new Set(...).size !== 33` | 两处 35 |
| `tools/check-docs.ts:55` | 失败信息 `expected 33 unique decision rows` | `expected 35 …` |
| `tools/check-docs.ts:70` | 成功信息 `33 decisions` | `35 decisions` |
| `tests/tools/docsInventory.test.ts:20` | `Array.from({ length: 33 }, …)` | `length: 35` |
| `tests/tools/docsInventory.test.ts:57` | `…3 Markdown files, 33 decisions…` | `…35 decisions…` |

这七处必须在**同一张** docs-sync 卡里一起改（单独改任一处 `docs:check`/`docsInventory.test.ts` 都会红）。docs-sync 卡同时：`ROADMAP.md` M6 行状态、`STATUS.md`、`CHANGELOG.md`、`DATA_SCHEMA.md` 追加简短「M6 schema 8」段（版本表 + 指回本文件，不复制全文）、`OPEN_QUESTIONS.md` 把「Performance → Next milestone」更新为 M6 门槛（§11）。必须先于其它 M6 卡合并，否则每张卡都在 33 与 35 之间互踩。

为什么需要 D 行而不是只写里程碑契约：D34 改变了 D32 之外的「容量/不变量」（定居点数 6→≤10、人口可变），D35 划定了 ROADMAP「Large wars」的 M6 边界，并规定战争对 currency 基线的约束——都是后续里程碑会依赖的方向性约束，不是单里程碑数值。

## 10. 拆卡建议与每卡证据（决议 13、14）

类型取并集：规则 / 数值 / 存档 / UI / 美术。所有 coder 卡都有独立 reviewer 子卡；属性测试先红后绿；`npm run check` 为每卡底线。命名为规划名，M6-B 可调整编号，**不得合并跨所有权文件**。

| 规划卡 | 标题 | 类型 | 文件所有权（独占） | 验证命令 | 依赖 |
|---|---|---|---|---|---|
| M6-C0 | docs-sync：D34/D35 + 计数 33→35 + DATA_SCHEMA 指针 + ROADMAP/STATUS/OPEN_QUESTIONS | 规则（文档） | `DECISIONS.md`、`tools/check-docs.ts`、`tests/tools/docsInventory.test.ts`、`DATA_SCHEMA.md`、`ROADMAP.md`、`STATUS.md`、`CHANGELOG.md`、`OPEN_QUESTIONS.md` | `npm run docs:check`、`npx vitest run tests/tools/docsInventory.test.ts --maxWorkers=1` | 无（最先合并） |
| M6-C1 | 契约：`m6Types.ts`/`m6Budget.ts`/`m6Commands.ts`/`m6State.ts` + civics 状态 schema | 规则+存档 | `src/simulation/core/m6Types.ts`、`m6Budget.ts`、`m6Commands.ts`、`m6State.ts`、`src/simulation/civics/types.ts`、`streams.ts`、`tests/unit/m6*.test.ts`（契约/预算/状态） | `npx vitest run tests/unit/m6SharedContract.test.ts tests/unit/m6Budget.test.ts tests/unit/m6State.test.ts --maxWorkers=1`；`npm run check` | C0 |
| M6-C2 | 内容包与 registry：`m6Content.ts`（蓝图/知识/规则常量，哈希） | 规则+数值 | `src/simulation/core/m6Content.ts`、`src/simulation/core/registry.ts`（仅加法式）、`tests/unit/m6Content.test.ts` | `npx vitest run tests/unit/m6Content.test.ts tests/unit/registry.test.ts --maxWorkers=1` | C1 |
| M6-C3 | civics 纯规则：制度 | 规则+数值 | `src/simulation/civics/institutions.ts`、`economyEffects.ts`、`tests/unit/civics/institutions*.test.ts` | 同目录 vitest + `npm run lint` | C1、C2 |
| M6-C4 | civics 纯规则：建村 | 规则 | `src/simulation/civics/villages.ts`、`tests/unit/civics/villages*.test.ts` | 同上 | C1、C2 |
| M6-C5 | civics 纯规则：国家 | 规则+数值 | `src/simulation/civics/nations.ts`、`tests/unit/civics/nations*.test.ts` | 同上 | C1、C2 |
| M6-C6 | civics 纯规则：战争 | 规则+数值 | `src/simulation/civics/war.ts`、`tests/unit/civics/war*.test.ts` | 同上 | C1、C2、C5 |
| M6-C7 | civics 纯规则：知识与研究 | 规则+数值 | `src/simulation/civics/knowledge.ts`、`tests/unit/civics/knowledge*.test.ts` | 同上 | C1、C2、C3 |
| M6-C8 | 引擎集成：`m6Engine.ts`、`m6WorldCreation.ts`、月度阶段与 5 条命令执行、前缀对照测试、golden `m6-public-24m` | 规则+存档 | `src/simulation/core/m6Engine.ts`、`m6WorldCreation.ts`、`src/simulation/civics/monthly.ts`、`tests/integration/m6*.test.ts`、`tests/fixtures/golden-run-m6-public-24m.json` | `npx vitest run tests/integration/m6*.test.ts --maxWorkers=1`；`npm run golden:run`；`npm run check` | C3–C7 全部 |
| M6-C9 | 存档：`m6Archive.ts`、`m6Migration.ts`、`m6Store.ts` + 迁移/损坏/中断写/8 MiB 测试 | 存档 | `src/persistence/m6*.ts`、`tests/persistence/m6*.test.ts` | `npx vitest run tests/persistence/m6*.test.ts --maxWorkers=1`；`npm run check` | C1、C8 |
| M6-C10 | worker：`m6Protocol/EngineService/EngineClient/Worker` | 规则+存档 | `src/workers/m6*.ts`、`tests/workers/m6*.test.ts` | `npx vitest run tests/workers --maxWorkers=1` | C9 |
| M6-C11 | 机械层：lint 边界规则、时钟 owner、变异目录 MUT-20..27、compat fixture/期望、golden CLI 场景 | 规则（工具） | `eslint.rules.js`、`eslint.config.js`、`tests/tools/lintRules.test.ts`、`tools/mutation-*.mts`、`tools/gen-compat-fixtures.mts`、`tools/golden-run.mts`、`tests/fixtures/m6-*`、`tests/fixtures/compat-expected.json`、`tools/dead-code-allowlist.json` | `npm run lint`、`npm run mutation:report:m6`、`npm run golden:run`、`npm test` | C8、C9 |
| M6-C12 | 数值与场景工具：`tools/m6-scenario-report.mts`、`tools/m6-performance-baseline.ts`、分布报告、调参旋钮 | 数值 | `tools/m6-*.ts`、`tests/performance/m6*.test.ts`、`artifacts/m6-scenarios/` | `npm run report:m6:scenarios`、`npm run baseline:m6` | C8 |
| M6-C13 | UI：`m6App.ts`、`m6View.ts`、`m6Localization.ts`、入口接线 | UI | `src/app/m6*.ts`、`src/app/main.ts`（仅入口接线）、`tests/app/m6*.test.ts` | `npx vitest run tests/app/m6*.test.ts --maxWorkers=1`；reviewer 真浏览器截图（桌面 + 390×844 + 键盘） | C10 |
| M6-C14 | 浏览器冒烟：`smoke:m6` | UI | `tools/m6-browser-smoke.mts`、`tests/tools/m6BrowserSmoke.test.ts`、`package.json`（`smoke:m6` 键） | `npm run smoke:m6` | C13 |
| M6-C15 | 性能：先剖析，再做有界优化 | 数值 | `src/simulation/core/m6Engine.ts`、`m6State.ts` 内的校验调用点（C8 合并后） | `npm run baseline:m6`、golden 哈希不变 | C8、C12 |
| M6-C16 | 验收：reviewer 真浏览器 playtest + 场景 CLI 报告 + `docs/M6_PLAYTEST.md` | 美术（目视）/UI | `docs/M6_PLAYTEST.md`、`artifacts/m6-playtest-<date>/` | `npm run smoke:m6`、`npm run report:m6:scenarios`、测试计划 M6-T-xx | C14、C15、C11、C12 |
| M6-C17 | 集成与闸门（orchestrator） | — | 集成分支、PR | `npm run check` → `npm run evidence:manifest -- m6` → PR CI → `npm run gate:merge -- m6 <PR>` | 全部 |

**碰撞热点（须在卡正文逐条写明）**
- `package.json` 脚本键：`baseline:m6`、`report:m6:scenarios`（C12），`mutation:report:m6`（C11），`smoke:m6`（C14）；三张卡不得并行合并 `package.json`，由 M6-B 串行化合并顺序 C11→C12→C14，或让集成卡统一解决冲突。**`smoke:m6` 只由 C14 添加**（`evidence:manifest` 看到该键才会把它纳入）。
- 版本模块与内容包：新建 `m6Types.ts`/`m6Content.ts`，不复用不改 `m5Types.ts`；`registry.ts` 只许加法式改动且只归 C2。
- 月度/命令引擎：`m6Engine.ts` 只归 C8；C3–C7 不得 import 它（lint 强制）；C15 在 C8 合并后才开始。
- docs 计数：`DECISIONS.md`、`tools/check-docs.ts`、`tests/tools/docsInventory.test.ts` 只归 C0。
- UI：不编辑 `m5View.ts`（3,281 行）、`m5App.ts`、`localization.ts`；新 UI 全在 `m6*.ts`。
- 不可触碰集合：M5.5 跟进卡 `t_01c0dc30` / `t_aa023a4b` 的 `tests/app/m5Ui.test.ts` 与 MUT-08 相关测试。

**每类卡的证据要求（对应 v2 卡片类型模板）**

| 块 | 必须的属性/证据 |
|---|---|
| 制度（C3） | 属性：同定居点同蓝图至多 1 实例；upkeep 付不起不做部分扣款；兴衰迁移的有向图无环（active→declining→dissolved，recover 只回 active）；角色持有者唯一；账本合并规则下每 (定居点,资源) 每月产出/消耗各 ≤1 条；成本支出后余额 ≥0。数值：涌现概率旋钮的多种子分布（x 月内首个制度出现月的分布）。 |
| 建村（C4） | 属性：成功建村前后 currency 总和 144、`Σpop` 不变、每省 ≤2、定居点 ≤10、冷却生效、新村 3 账户存在、冻结 S1–S6 字段不变；总督不是办公室持有者。 |
| 国家（C5） | 属性：每定居点恰属一国（任意事件序列后）；国都 ∈ 成员；脱离不产生空国或悬挂成员；统治者派生等于家族首领；合法性限幅。数值：合法性/脱离概率的多种子分布。 |
| 战争（C6） | 属性：任意战争序列后 currency=144、`Σpop+casualties=6000`、每国 ≤1 场、休战阻止再宣战、`|score|≤3`、战争在 ≤24 个月内必终结；胜负符号性质（强度越大胜率不降）；伤亡下界 `max(1,…)`。数值：多种子胜率/时长/伤亡分布与基线对比。 |
| 知识（C7） | 属性：载体 ≤8；`known` 的前置恒为 known；失传当且仅当（载体为空且未存档）；档案馆解散/衰落当月月末清链，下一 M6-2 失传判定（reason `archive_dissolved`）；发明事件与研究项目一一对应；传播不超过上限；再发明 origin 正确。数值：突破月数分布。 |
| 引擎（C8） | 属性：任意 `advance` 序列后 I-01..I-12 全成立；前缀对照（M6 与 M5 同种子前 ≥4 个月，滤掉 M6 类事件后事件流逐字节相同，对照月数由测试动态求出且 ≥4）；同种子同结果与 save/resume 等价；golden 快照；预算每类不超上界。 |
| 存档（C9） | 四类：兼容/迁移（M5→M6、M4→M6、M3→M6、M2/M1/M0 链，源字节保留）、损坏导入、中断写入、旧存档加载；加 8 MiB 边界 8,388,608 接受/8,388,609 拒绝；冻结 M5 读取器拒绝 M6；M6 读取器拒绝 M5 与更高格式。 |
| UI（C13/C14） | reviewer 真浏览器截图：桌面 + 390×844 + 键盘；`smoke:m6`；禁用原因可读；zh-CN 键齐全测试。 |

## 11. 性能（D33）、明确不做与风险（决议 14、15）

**D33 决议（architect，本轮冻结）**
- M6 不把「月 tick 变快」作为产品承诺；但 D33 写明「优化推迟到下一里程碑」，所以 M6 必须交代：C15 卡先用 `node --cpu-prof`/`--prof` 在 `tools/m6-performance-baseline.ts` 上剖析，提交剖析结论，再做**有界**优化。我的未验证推测：每月 `schema.safeParse(state)`（月初）+ `schema.parse(draft)`（月末）两次全量严格校验与 `structuredClone(state)` 占大头（`m5Engine.ts:2306-2308`、`:2855`、`:2314`）；候选优化是「同一 `advance` 内上月刚通过的状态跳过月初全量校验」，必须 golden 哈希不变且属性测试通过。该推测未经剖析验证，不得当作事实写进 PR。
- 门槛：同一机器同一天用同一脚本对照 M5 基线（`npm run baseline:m5`，72 在世）与 `npm run baseline:m6`（civics 活跃，种子 `m6-campaign-1`）；M6 月 tick p50 ≤ 1.5 × M5 p50 通过；> 2.0 × 为失败；之间记为「已披露偏差」要求 reviewer 复核。优化卡结果若使 M6 p50 低于 M5 基线，按 D33 的先例由 architect 追加一行 D 行重定基线，不在本轮预记。
- 场景耗时预算按 ~1.0–1.6 s/月估算：见测试计划「固定种子场景协议」，总计约 25–30 分钟，仅 CLI/闸门时运行；`npm test` 新增 M6 部分预算 ≤ +150 s（总套件现约 470 s，CI 上限 45 分钟，需 C8 合并后实测，**未验证**）。

**明确不做**：战术战斗与战争对指名角色的后果；占领状态与贡赋；外交/联盟；技术（战斗）发明；新资源、制造、贸易、价格；废弃/迁移村庄；玩家称王/建国命令；制度自定义；全历史导出 >8 MiB 的修复；M7/M8/M9 全部内容；改动 M0–M5 任何冻结契约、验证器、测试断言。

**风险与未验证（诚实清单）**

| # | 项 | 状态 |
|---|---|---|
| R1 | 第三份引擎副本：`m6Engine.ts` 按 M4→M5 先例复制 `m5Engine.ts` 的装配层再追加 M6 阶段（约 +3,000 行重复）；我评估过「包装 M5 核心」方案并否决：M5 核心对 schema 字面量、世界 ID 派生、事件格式与预算上下文做严格校验，包装会需要伪造这些，风险大于复制。缓解：纯规则全部在 `civics/*`（可独立评审、独立变异）；前缀对照测试守住与 M5 的一致。**建议 M7 开卡前由 architect 评估把装配层抽成生成无关的 month-core。** | 已决策，债务披露 |
| R2 | 8 MiB 全历史导出缺口：M5 已披露约第 70–100 月后全历史导出超限；M6 事件更多，缺口只会更早出现。M6 不修复、不压缩（OPEN_QUESTIONS 已选「拒绝，无压缩格式」）；M6 场景与浏览器 round-trip 控制在导出可行的月数内，超限必须显式显示 `EXPORT_TOO_LARGE` 原因。真正的解法属 M8「archive recovery」。 | 披露缺口，非 M6 门 |
| R3 | `refineM3PoliticsReferences`/`refineWorldStateReferences` 对 7–10 个办公室与定居点的容忍度未验证（`types.ts:770,1210` 写死 6 已核实）。 | 契约卡第一步验证 |
| R4 | `education_completed` 的 payload 字段（teacher/learner）未核对；载体传播依赖它（`src/simulation/characters/monthly.ts:586`）。 | C7 第一步核对，必要时改读 `completedTeachings` 状态差 |
| R5 | 成年年龄 192 个月与 M2 规则是否一致未核对。 | C2 核对 |
| R6 | 「自然涌现」门依赖概率调参；NPC 战争与自然失传在自然场景里可能很少发生，所以 M6-T-20/21 的保证由**暂存夹具**提供并披露，自然场景只报告分布。 | 披露 |
| R7 | UI 复用 M5 面板的适配器可行性未验证（类型字面量 7 vs 8）。 | C13 第一步验证 |
| R8 | 月 tick ≈1 s 的开销使 120 个月场景每种子约 2–3.5 分钟；M6 civics 额外开销未测。 | C12 实测 |
| R9 | `npm test` 总时长增长对 CI 45 分钟上限的影响未实测。 | C8/C11 实测，超 +150 s 回 architect |

## 12. 本轮 architect 冻结 vs 仍属总监

- **architect 已冻结（记录即批准，委托 2026-12-16）**：本文 §1–§11 的全部数字、常量、事件/命令目录、D34/D35、拆卡建议、性能门槛、场景协议；调参只许动 §3 标「T」的旋钮并附分布报告。
- **仍属总监**：M6 里程碑最终产品验收签字；真正的死胡同（architect 判定无设计可行，例如 §3.5 门在调参后仍不可达且无替代设计）；凭据/工具损坏；预算/范围的显式承诺变更（如把大规模战争或 mod 纳入 M6）。里程碑合并闸门按 v2 规则：architect 终审 PASS **且** `gate:merge` 输出 `GATE GREEN`。
