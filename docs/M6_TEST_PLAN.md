# M6 验收测试计划

Status：**M6 设计与本计划由 architect 于 2026-12-17 记录（卡 `t_435ec611`，基线 main `303db85`）；2026-12-16 总监委托下 architect 记录即批准，不等总监。本文件是验收计划，不是实现，也不是验收证据。** 设计依据见 [M6_DESIGN.md](M6_DESIGN.md)；阶段范围见 [ROADMAP.md](../ROADMAP.md)；项目状态见 [STATUS.md](../STATUS.md)。结构沿用 [M5_TEST_PLAN.md](M5_TEST_PLAN.md)，机械层按 [M5_5_V2_DESIGN.md](M5_5_V2_DESIGN.md)。

M6 验收门（`ROADMAP.md` M6 行原文）：

> Emergent political change; war costs and peace; knowledge invention and loss

范围行（同一行）：Modular institutions, village founding, nations, war, expanded research and economy。

独立审查者不得是 M6 实现者（`TESTING.md`、D31）。记录确切 commit、环境、命令、种子、结果、工件与已知限制。每个测试行最终必须是 **passed**、**not applicable（附原因）** 或 **unverified**；2026-12-18 C16 已在测试矩阵「状态」列填入实跑结果（完整记录见 [M6_PLAYTEST.md](M6_PLAYTEST.md)）。下文设计正文中出现的 **planned** 为设计时原文；对应命令均已由 C11/C12/C14 添加并在矩阵前核对。

## 必须保留的回归与冻结边界

- M0–M5 的全部单元、集成、属性、确定性、持久化、worker、应用/浏览器回归继续运行并保持绿：当前 `tests/**/*.test.ts` 共 117 个文件（orchestrator 2026-12-17 @ `303db85` 统计），M6 只增不删，既有断言不得为通过 M6 而削弱或跳过；`npm run check`（`docs:check`→`typecheck`→`lint`→`test`→`build`→`smoke:headless`→`smoke:m4`）每张卡与里程碑底线。
- 冻结契约不变：M2 schema 4、M3 schema 5、M4 schema 6、**M5 schema 7**（engine `0.7.0`、event format `5`、content pack `shinobi-m5@1.0.0`、durable/portable history format `4`、outer `1`、IndexedDB `shinobi-chronicles-m5`）及其各自独立验证器、迁移器、读取器；M6 不改写它们，冻结读取器必须拒绝 M6 格式（M6-P-08）。D01–D33 不变，新增 D34、D35（设计文档 §9）；512/128 容量（D32）不变；currency 总量 144 不变；S1–S6/P1–P8 冻结 ID 与初始经济不变。
- M5.5 机械层继续生效：层边界 lint、`Math.random`/时钟/seed 绕过禁令、死代码检查、三份 M5 golden、`m3/m4/m5` 兼容 fixture、`mutation:report`（M5 的 19 条目录，门 0.8，现状 18/19 杀、杀率 0.947）、`evidence:manifest`、`gate:merge`、PAUSE 开关。
- 当前 M4/M5 已披露但未被 M6 关闭的缺口不得被 M6 声称关闭：M4 自然 fresh-world 3v3 与 1,169/1,200 包络可达性；M1 的移动/非 Chromium/缓存后离线/屏幕阅读器缺口；M5 的全历史导出 >8 MiB 缺口（见设计文档 R2）。M6 新增的桌面与 390×844 验证是新门，不等于关闭它们。

## M6 范围与非目标

范围：设计文档 §1 逐项（制度蓝图 6、建村 ≤4、国家初始 2、抽象战争、12 项知识、研究与再发明、经济扩展 = 新村账户/制度加成与 upkeep/研究与军需消耗/赔款转移）。

非目标（不得因本计划被实现或验收）：战术战斗与指名角色战争后果、占领与贡赋、外交联盟、技术发明、新资源/制造/贸易、废弃或迁移村庄、玩家称王命令、制度自定义、修复 8 MiB 导出、M7 超自然/M8 历史起点与分支/M9 mod 编辑器。`knowledge-12` 仅记录，无机制效果。

## 验收项目（Acceptance criteria）

门槛列：G1 = Emergent political change，G2 = War costs and peace，G3 = Knowledge invention and loss，R = ROADMAP M6 范围行条款，B = 里程碑通用要求（TESTING.md/D31）。

| ID | 验收标准 | 门槛 | 规格来源 | 测试行 | 证据 |
|---|---|---|---|---|---|
| M6-AC-01 | 3 个自动种子（仅 `advance`，无玩家命令）各跑 120 个月：至少 2 个种子出现国家级变化（`nation_formed` reason≠`initial` / `nation_dissolved` / `settlement_nation_changed`），每条变化 `payload.reason` 在封闭枚举内且可追溯触发实体；3 个种子都至少出现 1 次 `institution_founded`(emergence)。 | G1 | 设计 §3.5、§4.3 | M6-T-19 | `artifacts/m6-scenarios/emergence/` 报告 + 事件时间线 |
| M6-AC-02 | 制度可组合与涌现：6 个蓝图的实例化、角色槽补缺、upkeep、产出加成、`declining`/`dissolved` 迁移均有事件与账本证据；NPC 涌现只在需求条件成立时发生。 | R, G1 | 设计 §3.2 | M6-T-03、M6-T-06、M6-T-19 | 属性测试输出 + 场景报告 |
| M6-AC-03 | 玩家可通过 UI 建立制度并在被拒绝时看到 zh-CN 原因（成本不足/无权限/已存在/未解锁）。 | R | 设计 §6 | M6-T-15、M6-T-24、M6-T-25 | 截图 + smoke:m6 |
| M6-AC-04 | 建村：命令与 NPC 路径都满足成本 12 currency + 12 food、200 迁移人口、每省 ≤2、总数 ≤10、冷却 12 个月、总督非办公室持有者；成功后 currency 恒 144、`Σpop` 不变。 | R | 设计 §3.4、I-02..I-04 | M6-T-04、M6-T-06、M6-T-22 | 属性测试 + 暂存场景报告 |
| M6-AC-05 | 冻结内容不被改写：S1–S6/P1–P8 的 ID、位置、初始余额/比率、初始人口 1000、6 个冻结办公室不变；新村使用 `shinobi-m6:settlement-v1..v4`。 | R, B | D34、设计 §4.1 | M6-T-08、M6-T-12 | 内容哈希对照 + 迁移 fixture 比对 |
| M6-AC-06 | 国家：初始 2 国与统治家族/成员/合法性正确；统治者恒等于统治家族现任首领；合法性按规则限幅；任意序列后每个定居点恰属一国。 | G1, R | 设计 §3.4、I-05 | M6-T-06、M6-T-19 | 属性测试 + 查询输出 |
| M6-AC-07 | 战争：玩家 `declare_war` 与 NPC 宣战都遵守条件（无战、无休战、相邻、库存门槛、统治者权限）；被拒绝时给出封闭枚举码。 | G2 | 设计 §3.4、§6.1 | M6-T-06、M6-T-20 | 属性测试 + 暂存场景 |
| M6-AC-08 | 战争成本可核对：军需账本合计 = 各方各月应付（短缺月除外）；伤亡事件之和 = 人口净减；`war_ended` payload 含累计成本；currency 每月 144；`Σpop + casualtiesTotal = 6000`。 | G2 | D35、设计 §3.4–§3.5 | M6-T-06、M6-T-20 | 逐月核对表（`artifacts/m6-scenarios/war/`） |
| M6-AC-09 | 和平：白和平命令（含 NPC 接受规则与 `PEACE_REFUSED`）、victory（转移前线定居点 + 赔款）、exhaustion（24 个月）、collapse（统治家族空缺 3 个月）、annexed 都有确定性结局；休战阻止同对再宣战（`WAR_TRUCE_ACTIVE`）。 | G2 | 设计 §3.4 | M6-T-20 | 暂存场景 + 属性测试 |
| M6-AC-10 | 研究：`start_research` 与 NPC 起研遵守前置/权限/技能门槛；材料 `consumption` 账本存在；突破后 `knowledge_invented`(origin research) 且 `projectId` 可回溯。 | G3, R | 设计 §3.3 | M6-T-06、M6-T-21 | 属性测试 + 场景报告 |
| M6-AC-11 | 失传与再发明：载体全亡且无档案馆保存 → `knowledge_lost`；档案馆解散/衰落当月月末清除对其的知识链接（零悬空，I-07）；无载体的条目在下一个 M6-2 失传判定，reason `archive_dissolved`；失传后效果加成不再出现于账本；可再研究并以 origin `reinvention` 再发明。 | G3 | 设计 §3.3 | M6-T-06、M6-T-21 | 暂存夹具场景 + 账本对照 |
| M6-AC-12 | 知识传播：教学完成与学院每 6 个月的传承增加载体，每项每月 ≤1 条事件，载体 ≤8。 | G3, R | 设计 §5 | M6-T-06、M6-T-21 | 属性测试 |
| M6-AC-13 | 经济扩展可观察：新村账户、制度产出加成、upkeep、研究/军需消耗、赔款转移均反映在账本且每月账本 ≤540（月 0 仍 256）。 | R | 设计 §7 | M6-T-06、M6-T-07 | 账本月计数报告 |
| M6-AC-14 | 事件/预算：18 个新事件严格 schema、每类月上限、月硬上限 2,050、月 0 包络 838、迁移 42；预算守卫拒绝错配来源。 | B | 设计 §7 | M6-T-07 | `tests/unit/m6SharedContract.test.ts` |
| M6-AC-15 | 存档往返：保存→刷新→重开、导出→新分区导入→重开，civics 全部状态与 canonical hash 一致，无重复事件。 | B | PERSISTENCE.md | M6-P-01、M6-P-06、M6-P-08 | 持久化测试 + 浏览器 smoke |
| M6-AC-16 | 迁移：M5→M6 以及 M4/M3/M2/M1/M0 链都迁移到 M6，源字节保留，v6 标记唯一，civics 初始状态与新世界一致，迁移事件 ≤42。 | B | 设计 §2 | M6-P-05 | fixture 链测试 + `compat-expected.json` |
| M6-AC-17 | 确定性：同版本/内容/种子/命令 → 同 canonical hash 与事件序列；save/resume 等于不中断；M6 与 M5 同种子前缀对照一致（滤掉 M6 事件，对照月数 ≥4）。 | B | TESTING.md | M6-T-05、M6-T-11 | 确定性套件 + golden 快照 |
| M6-AC-18 | 响应式 UI：桌面与 390×844 的文明页签（国家/制度/知识/战争/定居点）无文档水平溢出、键盘可达、禁用动作显示原因、历史页能显示 18 个新事件类型。 | R, B | UI_UX_DESIGN.md | M6-T-15、M6-T-24、M6-T-25 | 桌面 + mobile 截图 |
| M6-AC-19 | 本地化：每个 M6 事件类型、拒绝码、蓝图名、知识名、国家名有 zh-CN 键；界面不暴露原始 ID。 | B | 设计 §6.3 | M6-T-15 | `tests/app/m6Localization.test.ts` |
| M6-AC-20 | 冻结边界：M0–M5 验证器/迁移/读取器/测试字节不变；冻结 M5 读取器拒绝 M6；D01–D33 不变，D34/D35 已记录且 `docs:check` 35 条。 | B | D34、D35 | M6-T-01、M6-T-02、M6-P-08 | `npm run check` + diff 范围核对 |
| M6-AC-21 | 容量不变：512 总记录 / 128 在世；M6 不新增角色；定居点 ≤10、办公室 ≤10。 | B | D32、D34 | M6-T-06、M6-T-07 | 属性测试 |
| M6-AC-22 | 性能：同机同日对照，civics 活跃 M6 月 tick p50 ≤ 1.5 × M5 基线；>2.0 × 为失败；剖析结论与优化结果按 C15 卡记录。 | B | D33、设计 §11 | M6-T-23 | `npm run baseline:m5` 与 `baseline:m6` 对照输出 |
| M6-AC-23 | 机械层：civics 导入边界 lint、时钟 owner、死亡代码检查、M6 变异目录（8 条，杀率 ≥0.8）、compat/golden 扩展按设计 §8 落地。 | B | M5_5_V2_DESIGN.md | M6-T-09、M6-T-10、M6-T-11、M6-T-12 | lint/变异/golden 输出 |
| M6-AC-24 | 多种子分布而非单种子：每个数值/场景结论基于 ≥3 个固定种子，报告分布（出生月、首个制度月、国家变化数、战争时长/伤亡/成本、突破月数、失传数），区分有效崩溃与不变量违反。 | B | TESTING.md Long-run | M6-T-19、M6-T-20、M6-T-21 | `artifacts/m6-scenarios/*/` |
| M6-AC-25 | 真实浏览器 playtest：reviewer 在真实浏览器完成设计 §3.5 三个门的 UI 路径，保存桌面 + 390×844 截图；总监/人工试玩未发生则如实记录为 unverified，由 architect checkpoint 审查裁决。 | G1, G2, G3 | TESTING.md Playability | M6-T-25 | `docs/M6_PLAYTEST.md`、`artifacts/m6-playtest-<YYYY-MM-DD>/` |
| M6-AC-26 | 披露缺口：8 MiB 全历史导出缺口、自然场景战争/失传稀少（由暂存夹具保证）、M6 之前已披露缺口仍列示，不被记为通过。 | B | 设计 R2/R6 | M6-T-13、M6-T-19、M6-T-21 | PR 正文「已知缺口」 |

## 测试矩阵（Test matrix）

下列命令已对照当前 `package.json`（2026-12-18 @ 集成头 `aae6ae2`，M6 各卡已合并）核对：`docs:check`、`typecheck`、`lint`、`test`、`build`、`smoke:headless`、`smoke:browser`、`smoke:m4`、`smoke:m5`、`smoke:m6`、`evidence:manifest`、`gate:merge`、`golden:run`、`mutation:report`、`mutation:report:m6`、`baseline:m1|m2|m5|m6`、`report:m1:npc`、`report:m5:longrun`、`report:m6:scenarios`、`check` **当前全部存在**（`smoke:m6`、`baseline:m6`、`report:m6:scenarios`、`mutation:report:m6` 已分别由 C14、C12、C12、C11 添加）；实际结果见 [M6_PLAYTEST.md](M6_PLAYTEST.md) 与下表「状态」列。

| ID | 范围与预期 | 规格来源 | 命令/证据 | 状态 |
|---|---|---|---|---|
| M6-T-01 | 全量检查通过：`npm run check`。 | TESTING.md | `npm run check` | passed — 集成头 `aae6ae2` exit 0（159 文件 / 1796 测试，1067.07 s；docs:check 42 md / 35 decisions；build 156 模块；smoke:headless PASS；smoke:m4 PASS）；`../artifacts/m6-playtest-2026-12-18/logs/full-check.log`（C16 历史 `full-check-final.log` 见 M6_PLAYTEST §2.9） |
| M6-T-02 | 文档检查通过：无重复 Markdown、无断链、35 条决定行（D01–D33 不变 + D34 + D35）、README npm script 均存在。 | D34、D35、设计 §9 | `npm run docs:check` | passed — `docs:check passed (42 Markdown files, 35 decisions, local links, README scripts)` |
| M6-T-03 | 单元：civics 规则模块（制度/建村/国家/战争/知识）与 M6 内容单元测试；聚焦运行 `npx vitest run tests/unit/civics tests/unit/m6Content.test.ts --maxWorkers=1`。 | 设计 §10 | 同左 | passed — 含于全量 `npm test`（159 文件 / 1796 测试全过；未单独重复聚焦子集） |
| M6-T-04 | 集成：`m6Engine` 月度阶段与 5 条命令；建村/建制度/研究/宣战/和平全链；月份/revision 记录。 | 设计 §5–§6 | `npx vitest run tests/integration/m6*.test.ts --maxWorkers=1` | passed — `tests/integration/m6*.test.ts`（m6Engine/m6Commands/m6Determinism/m6GoldenReconcile/m6InstitutionRejection/m6Property）含于全量 `npm test` 通过 |
| M6-T-05 | 确定性：同种子同命令同 hash；save/resume 等价；前缀对照（同种子 M6 与 M5 前 ≥4 个月，滤掉 M6 类事件后逐字节相同，月数由测试动态求出并断言 ≥4）。 | TESTING.md Determinism | `npx vitest run tests/integration/m6Determinism.test.ts tests/integration/m5Determinism.test.ts --maxWorkers=1` | passed — `m6Determinism` + `m5Determinism` 含于全量 `npm test`；golden `m6-public-24m` `sha256:2b72d75e…3980` PASS |
| M6-T-06 | 属性（fast-check）：设计 §4.2 的 I-01..I-12 全部以「任意合法命令/推进序列后成立」形式覆盖；§10 每块列出的块级属性；生成器必须真实到达失败类（reviewer 检查非空洞）；已确认缺陷先 RED 再修。 | TESTING.md Property；v2 层 3 | `npx vitest run tests/unit/civics tests/integration/m6*.test.ts --maxWorkers=1`，记录种子与保留反例 | passed — `tests/unit/civics/*.property.test.ts` 与 `tests/integration/m6Property.test.ts`（I-01..I-12）含于全量 `npm test`；四场景报告 0 invariant problems |
| M6-T-07 | 契约/预算算术：`tests/unit/m6SharedContract.test.ts` 重算 §7 全表（2,018 / 2,050 / 838 / 42 / 540 / 1,080 / 342 / 1,230,000）；预算守卫拒绝未知类与错配来源；18 类 `currentMonthBudgetCounts`。 | 设计 §7 | `npx vitest run tests/unit/m6SharedContract.test.ts tests/unit/m6Budget.test.ts --maxWorkers=1` | passed — 两文件含于全量 `npm test` 通过（18 类/月上限/预算守卫） |
| M6-T-08 | 内容：6 蓝图、12 知识（前置 DAG 无环、初始 4 项）、规则常量、村庄比率、registry 哈希；冻结 M3/M4/M5 内容哈希不变。 | 设计 §3 | `npx vitest run tests/unit/m6Content.test.ts --maxWorkers=1` | passed — `m6Content.test.ts` 含于全量 `npm test`；m3/m4/m5 fixtures 字节不变 |
| M6-T-09 | lint 边界与规则测试：`src/simulation/civics/**` 不得 import 引擎/持久层/worker/app；新增时钟 owner；正反例进 `tests/tools/lintRules.test.ts`。 | M5_5_V2_DESIGN.md §1–§3 | `npm run lint`；`npx vitest run tests/tools/lintRules.test.ts --maxWorkers=1` | passed — `npm run lint` exit 0（eslint 无诊断；dead-code 0 dead, 1 allowlisted）；`lintRules.test.ts` 含于全量 `npm test` |
| M6-T-10 | 变异测试 M6 目录 8 条（军需不扣、赔款重复入账、战役符号反、休战检查被删、失传取反、档案馆不阻止失传、建村人口不守恒、每省上限 off-by-one），杀率 ≥0.8，报告 `artifacts/m6-mutation/`。 | M5_5_V2_DESIGN.md §10 | `npm run mutation:report:m6` | passed — 实跑 exit 0：8/8 killed、survived 0、error 0、killedRate 1.000、dirty=false、head `438deda`；副本 `../artifacts/m6-playtest-2026-12-18/mutation/report.md`（C11 原目录已还原） |
| M6-T-11 | golden run：`m6-public-24m` 进 `npm test`；`m6-staged-war-36m`、`m6-natural-emergence-120m` 仅 CLI；M5 三份 golden 字节不变。 | M5_5_V2_DESIGN.md §8 | `npm run golden:run`；`npx vitest run tests/integration/golden-run.test.ts --maxWorkers=1` | passed — 实跑 5/5 PASS（public-24m `33441a2f…`、lineage-staged `1f648e80…`、m6-public-24m `2b72d75e…`、m6-staged-war-36m `24f48dd1…`、m6-natural-emergence-120m `8efa6fdb…`）；M5 三快照字节不变；`golden-run.test.ts` 含于全量 `npm test` |
| M6-T-12 | 存档兼容：`m3/m4/m5-portable-archive.json` 全部迁到 M6 且 `compat-expected.json` 的 `hashM6WorldState` 吻合；`m6-portable-archive.json` 由真实 M6 writer 生成并作为 M7 canary。 | 设计 §8 | `npx vitest run tests/persistence/m5Compat*.test.ts tests/persistence/m6*.test.ts --maxWorkers=1` | passed — `m6CompatFixtures.test.ts`、`m5Compat*.test.ts`、`m6Persistence.test.ts` 含于全量 `npm test`；m3/m4/m5 fixture 对 main 无 diff；m6 canary 4,018,256 B 被 M6 接受/被 M5 拒绝 |
| M6-T-13 | 持久化：中断写、损坏导入、迁移、世界隔离、8 MiB 边界（见 M6-P）。缺失 mod 记 not applicable（M9）。 | PERSISTENCE.md | `npx vitest run tests/persistence --maxWorkers=1` | passed — `tests/persistence/**`（含 `m6Persistence.test.ts`）含于全量 `npm test` 通过；缺失 mod 混用 not applicable（M6-P-09） |
| M6-T-14 | worker：`m6EngineService` 命令/查询/迁移往返、取消推进、过期 revision 拒绝。 | 设计 §10 C10 | `npx vitest run tests/workers --maxWorkers=1` | passed — `tests/workers/m6Client.test.ts`、`m6EngineService.test.ts`、`m6Property.test.ts` 含于全量 `npm test` |
| M6-T-15 | UI 单元与本地化：5 个分区渲染、禁用原因、18 事件 zh-CN、拒绝码 zh-CN、无原始 ID、桌面/移动布局断言。 | 设计 §6.3 | `npx vitest run tests/app/m6*.test.ts --maxWorkers=1` | passed — `tests/app/m6*.test.ts` 含于全量 `npm test`；`smoke:m6` 11 步 472/472 断言 |
| M6-T-16 | M0–M3 浏览器 smoke 回归。 | docs/M2_TEST_PLAN.md、M3_TEST_PLAN.md | `npm run smoke:browser` | passed — 实跑 exit 0，`M2 browser smoke PASS`（创建/推进/保存/导出/取消推进/导入恢复/只读锁/双上下文确定性）；`logs/smoke-browser.log` |
| M6-T-17 | M4 浏览器 smoke 回归（fresh create→travel→duel、重载、自然 2v2、导入 duel/3v3）；M4 未证明项不被重新声明。 | M4_TEST_PLAN.md | `npm run smoke:m4` | passed — `npm run check` 内 `smoke:m4` exit 0（六条 PASS 行；M4 未证明项未重声明）；`logs/full-check.log` |
| M6-T-18 | M5 浏览器 smoke 回归：里程碑闸门时运行一次（不在 CI）；若 M6 入口取代 M5 入口使其不可达，须在 C14 卡决定更新 smoke 或记 not applicable + 原因，不得静默跳过。 | M5_TEST_PLAN.md | `npm run smoke:m5` | passed — 实跑 exit 0：19/19 步、525/525 断言、0 失败、pageErrors 0；M5 入口仍可达（非 not applicable）；`logs/smoke-m5.log` + `smoke-m5/` 36 张 PNG |
| M6-T-19 | 自然涌现场景（M6-AC-01、M6-AC-24）：见「固定种子场景协议」S-A。 | 设计 §3.5 | `npm run report:m6:scenarios -- --scenario emergence` | passed — 全量实跑 exit 0（S-A gate `M6-AC-01` PASSED：3×120 月、3 种子国家变化、enum/可追溯、3/3 emergence 制度、hash 互异、0 invariant）；`scenarios/emergence/report.md` |
| M6-T-20 | 暂存战争场景（M6-AC-07/08/09）：见 S-B。 | 设计 §3.4 | `npm run report:m6:scenarios -- --scenario war` | passed — 同次全量实跑 S-B gate PASSED：3 暂存种子（`staging` = `player_declares` / `npc_declares` / `npc_declares_then_propose_peace`，完成月 17/17/14），结局 victory/victory/white_peace，战争时长 17/2/1≤24，44/44 与 48/48 核对，休战阻止再宣战；`scenarios/war/report.md` |
| M6-T-21 | 知识场景（M6-AC-10/11/12）：自然短寿命场景报告 + 暂存夹具保证失传；见 S-C。 | 设计 §3.3 | `npm run report:m6:scenarios -- --scenario knowledge` | passed — 同次全量实跑 S-C gate PASSED：自然 3×96 月 + 暂存 3×36 月；39 发明可回溯、3 暂存失传（carriers_dead/archive_dissolved/carriers_dead）、3/3 加成消失、5 再发明；自然 32 失传只作分布；`scenarios/knowledge/report.md` |
| M6-T-22 | 建村场景：玩家经 UI/命令到目标省建村；NPC 建村在 S-A 中的出现率；currency/人口守恒逐月核对。 | 设计 §3.4 | S-A 报告 + smoke:m6 步骤 | passed — S-D village gate `M6-AC-04` PASSED（玩家 m6-campaign-1 + NPC 暂存 m6-found-1；7/7、currency 144、pop 6000、总督非持有者）；S-A NPC 建村 4/2/3；UI 建村 `smoke:m6` 步骤 06 |
| M6-T-23 | 性能：同机同日 `baseline:m5` 与 `baseline:m6`，报告 p50/p95/p99、生成时间、内存、存储字节、设备/运行时；剖析结论与优化前后。 | D33、设计 §11 | `npm run baseline:m5`；`npm run baseline:m6` | passed（当前 after2）— 当前权威 `artifacts/m6-performance/report.md` §1/§4/§5 与 `m5-baseline-after2.json` / `m6-baseline-after2.json`：M5 p50 1079.71 ms（36 样本）vs M6 p50 1034.55 ms（12 样本，12/12 月，`archiveValidated=true`，`invariantFailures=0`），比值 **0.958× ≤ 1.5× passed**（硬失败线 2.0× 未触及）；剖析（after2）`advanceM6Month` 子树 1706.16 ms（parse 891.15 / safeParse 569.11 / structuredClone 10.26 = 0.60%）；M6 p50 仍低于 M5 基线按 D33 如实披露，architect checkpoint 接受当前 0.958×、不重定 D33、不新增 D 行（`DECISIONS.md` 未改）。历史（仅留档）：C16 972.51 vs 527.71 ms = 0.54×（C15 0.544×）产生于被拒的 module-level 校验跳过实现，不可作当前证据（详见 `M6_PLAYTEST.md` §2.8） |
| M6-T-24 | `npm run smoke:m6`：生产构建 fresh `m6-campaign-1` → 文明页签 → 建制度 → 研究 → 建村 → 战争/和平（可用暂存导入，必须在输出里标 `stagedImportUsed`）→ save/reload/reopen → 桌面 + 390×844 截图，断言无水平溢出、键盘可达。 | 设计 §6.3 | `npm run smoke:m6`；截图 `artifacts/m6-playtest-2026-12-18/` | passed — 实跑 exit 0：11/11 步、472/472 断言、0 失败、pageErrors 0、`stagedImportUsed=false`；world_9209f7956ffe、月 10/rev 18、22 PNG；`logs/smoke-m6.log`、`smoke-m6/` |
| M6-T-25 | reviewer 真实浏览器 QA：按 §「手动/QA 战役步骤」逐步记录，记录实际引擎/UA；`computer_use` 桌面窗口截图需解锁 GUI，否则记缺口并走补测小卡，不得声称 MET。 | v2 Reviewer QA | `docs/M6_PLAYTEST.md` | passed（真实浏览器 QA 见 [`M6_QA_REPORT.md`](M6_QA_REPORT.md)）— 独立 reviewer 子卡 `t_d6e935a8` 已执行真实浏览器 QA：`docs/M6_QA_REPORT.md` + `artifacts/m6-playtest-2026-12-18/reviewer-browser/`（23 张 PNG + `screenshots.sha256` + 暂存夹具），引擎 HeadlessChrome 158 / CDP，`1280×900` 与 `390×844` 视口模拟。限制：仅 HeadlessChrome/CDP；GUI 桌面窗口（`computer_use`）子项在该 QA 报告 §1/§6 记为未执行、按后续补测单独跟踪（不写成 MET）；人工/总监试玩仍未发生 = `unverified` |
| M6-T-26 | 生产构建与已知 chunk 警告记录。 | TESTING.md | `npm run build` | passed — `npm run check` 内 `build` exit 0，156 模块；chunk 警告 `index-CIZPCv0m.js` 1,016.47 kB、`m6EngineWorker-BCH00vID.js` 882.24 kB、`m5Worker--ohkJBYK.js` 658.22 kB 等已记录 |
| M6-T-27 | M0 headless smoke 回归。 | docs/M0_TEST_PLAN.md | `npm run smoke:headless` | passed — `npm run check` 内 `smoke:headless` exit 0（`M0 headless smoke PASS`）；`logs/full-check.log` |
| M6-T-28 | 机械合并闸门：PR CI 用 `npm run evidence:manifest` 生成并上传 `evidence-manifest-<m>` artifact（`artifacts/m6/manifest.json` / `manifest.md`，脚本产出，不得手改）→ `npm run gate:merge -- m6 <PR号>` 下载并校验 run/head/conclusion/success 输出 `GATE GREEN` exit 0；architect 只读重跑一次并以其输出为准。 | skill v2 | 同左 | unverified（本文件不手写通过行）— 证据由机械闸门脚本产出（PR CI 生成并上传 manifest artifact → gate 下载校验 → 结果见 PR 正文结果表；本文件不手写通过行；architect 只读重跑为准） |

## 持久化 / 迁移 / 导出检查（M6-P）

证据须记录命令、输出、种子、worldId、月份与 revision。

| ID | 场景 | 预期结果 | 规格来源 |
|---|---|---|---|
| M6-P-01 | IndexedDB 保存 → 刷新 → 重开同一 `worldId` | 月份、revision、事件历史、`civics` 全部字段（国家/制度/知识/研究/战争/休战/村庄/计数器）与 canonical hash 与保存时一致；无页面错误。 | PERSISTENCE.md |
| M6-P-02 | 中断写入（提交中注入失败/关闭页面）→ 重启校验 | 保留上一有效检查点；不覆盖损坏源；无部分提交的 revision/事件/命令幂等记录；civics 与 economy 不出现半更新。 | PERSISTENCE.md 提交协议 |
| M6-P-03 | 损坏/篡改导入（改 checksum、截断、改版本、civics 非法引用如不存在的国家/蓝图、人口和 ≠6000、currency ≠144） | 明确拒绝，不静默重置，不改写现有存档。 | M5-P-03 先例 |
| M6-P-04 | 导出 UTF-8 字节 8,388,608 接受 / 8,388,609 拒绝 | `EXPORT_TOO_LARGE`，无部分输出，不压缩，不改写源。 | PERSISTENCE.md |
| M6-P-05 | M5→M6 迁移（强制）及 M4→M6、M3→M6、M2→M6、M1→M6、M0→M6 链 | 源按冻结验证器验证，源字节/历史/身份保持；目标保留完整历史、floor、unavailable 计数、`sourceHistoryDigest`、迁移标记；v6 标记唯一；civics 初始状态 = `createInitialCivics`；迁移月事件 ≤42；相同源快照幂等，源变化冲突且不写入。 | 设计 §2；源可为 fresh M5（4 家族）或迁移型 M5（2 家族）；迁移后保留源家族集合；M6-AC-16 不变 |
| M6-P-06 | 导出 → 导入全新分区 → 重开 | 状态、civics、沙盒设置、档案、hash 一致，无重复事件或重复奖励。 | M5-P-06 先例 |
| M6-P-07 | 世界/时间线隔离 | 两个世界互不影响；同世界第二标签页只读（Web Locks）；分支/fork 属 M8，记 not applicable + 原因。 | ROADMAP M8 |
| M6-P-08 | 版本拒绝矩阵 | 冻结 M2/M3/M4/M5 读取器与验证器拒绝 M6 状态/事件/头/便携包；M6 读取器拒绝 M5 状态、更低版本与更高格式；缺失/多余 v6 标记拒绝。 | D34 |
| M6-P-09 | 缺失 mod | not applicable：mod 加载器属 M9；记原因，不记通过。 | ROADMAP M9 |
| M6-P-10 | 沙盒设置往返（沿用 M5 `lifespanScaleBp`，短寿命场景使用） | 保存/重开/导出/导入后保持；标准默认下寿命规则回归通过。 | M5-P-10、D25 |
| M6-P-11 | 8 MiB 披露 | 在导出可行月数内完成 round-trip；超限时 UI 显示拒绝原因；PR 正文列示全历史导出缺口（不声称修复）。 | 设计 R2 |

## 固定种子场景协议

时长按现实估算：M5 实测月 tick p50 ≈1.0 s（D33），M6 按 1.0–1.6 s/月预算；全部 CLI 场景合计预算约 25–30 分钟，仅在 C12/C16 与闸门时运行，不进 `npm test`（`npm test` 内只有 `m6-public-24m` golden 与有界属性测试，新增 ≤ +150 s，需 C8 合并后实测）。每个场景输出 JSON + Markdown 到 `artifacts/m6-scenarios/<scenario>/`，每月断言 I-01..I-12，任何不变量违反都是失败而非「有效崩溃」。

| 场景 | 种子 | 月数 | 操作者 | 断言 | 预算 |
|---|---|---|---|---|---|
| S-A `emergence`（M6-T-19） | `m6-campaign-1`、`m6-campaign-2`、`m6-campaign-3`（新世界，标准寿命） | 各 120 | 无玩家命令，仅 `advance`；受控角色死亡时按 M5 继承规则自动 | M6-AC-01 全部；报告：首个制度月、国家变化时间线（每条含 reason 与触发 ID）、NPC 建村出现数（目标 ≥2 个种子至少 1 次，作为分布报告而非硬门）、军需/战争出现数、`Σpop+casualties=6000`、currency 144、每月事件/账本不超上界；各种子 canonical hash 互不相同 | 约 2–3.5 min/种子，合计 ≤12 min |
| S-B `war`（M6-T-20） | 暂存：`m6-war-1`、`m6-war-2`、`m6-war-3` | 各 ≤48（战争开始后 ≤24 个月内必须结束） | 暂存状态由 `tools/m6-scenario-report.mts` 在新世界上经「严格 schema 校验的状态构造」生成（相邻两国、挑衅条件成立、首都库存充足）；一个种子由玩家 `declare_war`，其余 NPC 宣战；再有一个种子执行 `propose_peace` | M6-AC-07/08/09 全部；逐月成本核对表；休战阻止再宣战；每个种子以 `victory/white_peace/exhaustion/collapse` 之一结束；对照基线：同种子的国库/粮食曲线 | 约 1–2 min/种子，合计 ≤6 min |
| S-C `knowledge`（M6-T-21） | 自然短寿命：`m6-short-1`、`m6-short-2`、`m6-short-3`（沙盒 `lifespanScaleBp = 2500`，只用沙盒设置，标准规则不改）；暂存失传：`m6-know-1..3` | 自然各 96；暂存各 ≤36 | 无玩家命令；暂存夹具把某已知项的载体设为仅 1 人且高龄，并在另一暂存里把唯一存档馆解散 | M6-AC-10/11/12：至少 1 次 `knowledge_invented`(research) 与回溯链；暂存里至少 1 次 `knowledge_lost` 与对应 reason（档案馆解散夹具：唯一档案馆在月 N 解散时，该档案专属条目的 `knowledge_lost` 出现在**月 N+1**（下一个 M6-2），`reason = archive_dissolved`，不是解散当月 N）；失传后账本加成消失；可再发明（origin `reinvention`）；自然场景只报告分布，**不要求**必然出现失传，如实披露 | 约 2 min/种子（自然），≤1.5 min（暂存），合计 ≤12 min |
| S-D `village`（M6-T-22） | `m6-campaign-1`（玩家路径）、`m6-found-1`（NPC 暂存） | ≤24 | 玩家旅行到目标省并 `found_village`（UI 与命令各一次）；NPC 暂存满足全部建村条件 | M6-AC-04 全部；总督非办公室持有者；`economy.settlements` 7 条、办公室 7 个 | ≤3 min |

规则：
- 种子字符串固定记录，用于验收后不得更改；暂存夹具选种过程（哪些种子触发了失传/战争）须记录在场景报告中，种子在选定后冻结。
- 调参只许动设计 §3 标「T」的旋钮；任何一次调整都要附同三种子的前后分布表，并保留旧报告；调参无法让 M6-AC-01/M6-AC-24 达标时升级给 architect，不得悄悄改门槛。
- 自然场景与暂存场景必须在报告里分开标注；暂存不得被写成自然证据。

## 手动/QA 战役步骤（M6-T-25，reviewer 真实浏览器）

记录构建 commit、浏览器引擎/UA、存储分区、种子、起始月份。标准路径用生产构建（`npm run build && npm run preview`），新存储分区，种子 `m6-campaign-1`：

1. 创建世界；打开文明页签；确认 2 个国家、统治者=所属家族首领、合法性 6000、0 个制度、12 项知识（4 已知）、6 个定居点；桌面与 390×844 各截图。
2. 检查禁用动作的 zh-CN 原因（例如无权限、成本不足）。
3. 以受控角色（S1 权威办公室持有者）建立 workshop 与 academy，记录成本、upkeep、角色槽补缺事件；推进月份观察产出加成进入账本。
4. 以 academy 学者起研一项可研究知识，推进至突破；历史页核对 `research_started` → `knowledge_invented`；知识页显示载体与状态。
5. 旅行到 P7，经 UI 建村（选择总督），核对定居点页与账本转移、`Σpop` 不变。
6. 载入或推进到暂存战争状态（`stagedImportUsed` 必须记录）：宣战 → 推进若干月 → 观察成本/伤亡/合法性 → 白和平或胜负结局 → 休战阻止再宣战。
7. 载入暂存失传状态：观察 `knowledge_lost` 与效果消失；再研究并再发明。
8. 保存 → 刷新 → 重开，核对 revision、civics 与 hash；导出 → 导入新分区 → 重开。
9. 390×844 重复 3、6 的关键步骤；键盘 Tab 走完文明页签；记录无水平溢出。
10. 汇总：逐步预期/实际/结果、截图清单、未覆盖项、已知缺陷与严重度、可复现命令。自动化 `smoke:m6` 只作为自动化证据，不替代 reviewer QA；`computer_use` 桌面窗口截图受锁屏限制时按 v2 skill 走补测小卡。

证据布局：截图 `artifacts/m6-playtest-<YYYY-MM-DD>/<world-id>-NN-<step>-desktop.png` / `-mobile-390x844.png`；报告 `docs/M6_PLAYTEST.md`（由 C16 产出，不在本计划卡创建）；脚本产物 `artifacts/m6/manifest.{json,md}` 只能由 `evidence:manifest` 生成。

## 发布门槛（Release gate）

1. `M6-AC-01`–`M6-AC-26` 每项有 **passed** 证据，或 architect 记录的披露缺口（单独列示，不计为通过）。
2. 独立 reviewer 通过（非实现者）；reviewer 核对命令真实存在、manifest 与 PR head 一致、截图与报告一致，不重写证据文件。
3. critical/high 缺陷已解决，或 architect 记录接受。
4. 全部 M0–M5 回归 + `npm run check` 通过；`smoke:browser`、`smoke:m5`、`smoke:m6` 在闸门时各运行一次并记录。
5. 存档恢复已验证（`M6-P-01`–`M6-P-11`；not applicable 项附原因并经审查确认）。
6. 文档更新：`STATUS.md`、`CHANGELOG.md`、`docs/M6_PLAYTEST.md`、`DATA_SCHEMA.md` 的 M6 段、`DECISIONS.md` D34/D35（C0 卡）。
7. 机械合并闸门：`npm run gate:merge -- m6 <PR号>` 输出 `GATE GREEN` 且 exit 0，architect 只读重跑；PAUSE 不存在；architect 记 PASS。二者同时满足才合并并开 M7。
8. 跳过的测试与原因逐行披露；`passed` / `not applicable + 原因` / `unverified` 三态不留空。

## 提案假设：哪些数字已冻结

- **本轮 architect 冻结（2026-12-16 委托下记录即批准，不再待总监）**：设计文档 §2 版本号、§3 全部数值表、§7 预算/容量重算、D34/D35、场景协议种子名与月数、性能门槛 1.5×/2.0×。
- **可调旋钮（仅这些，须附分布报告）**：`M6_EMERGENCE_BP`、`M6_NPC_FOUNDING_BP`、`M6_SECESSION_BP`、`M6_NPC_WAR_BP`、`M6_BREAKTHROUGH_BASE_BP` 与合法性每月增减量。
- **未验证（不得在 PR 里写成事实）**：成年年龄 192 与 M2 对齐；`education_completed` payload 形状；`refineM3PoliticsReferences` 对 7–10 个办公室的容忍；M5 面板对 M6 状态的适配可行性；月 tick 剖析结论；`npm test` 时长增量对 CI 45 分钟上限的影响；自然场景里 NPC 战争与失传的出现频率。

## 规格边界检查

| 探针 | 状态 | 处理 |
|---|---|---|
| 边界值 | resolved | 每省 ≤2、定居点 ≤10、制度 ≤30、国家 ≤8、战争 ≤4、载体 ≤8、`score ±3`、合法性 0/10000、人口 600 门槛与 200 迁移、库存门槛恰等于/差 1，由 M6-T-06/T-07 覆盖。 |
| 相邻集合 | resolved | 相邻国判定（同省/直连路径）、前线定居点并列取最小 ID、国都变更并列取最小 ID，由 M6-T-06 覆盖。 |
| 空/退化输入 | resolved | 无统治家族首领、无合格总督/学者/角色、载体为空、国家 0 成员、休战到期当月，由 M6-T-06 与暂存场景覆盖。 |
| 编码 | dismissed | 命令只含 ID 与封闭枚举；显示走本地化键。 |
| 顺序/稳定性 | resolved | 稳定 ID 排序、阶段顺序、RNG 流隔离、同月同类事件顺序，由 M6-T-05 与 golden 覆盖。 |
| 精度/溢出 | resolved | 整数 BP 公式、`max(1,…)` 下界、人口不为负、ledger delta 上限，由属性测试覆盖。 |
| 幂等性 | resolved | 命令重试、保存重试、导入重复不重复建村/重复赔款，由 M6-T-04、M6-P-01/06 覆盖。 |
| 并发/副作用顺序 | resolved | 多标签单写锁、中断写、取消推进，由 M6-P-02/07、M6-T-14 覆盖。 |
| 仅有示例的性质 | resolved | 每个规则块有属性测试；场景用 ≥3 种子分布，不用单例。 |
| 变体覆盖 | resolved | 新世界 vs 迁移世界、标准寿命 vs 短寿命沙盒、玩家 vs NPC 触发、桌面 vs 390×844 均有场景或测试行。 |
| 相似术语 | resolved | 「国家 vs 家族 vs 定居点」「制度（institution）vs 办公室（office）」「知识（knowledge）vs 技术（technique）」「伤亡（聚合人口）vs 指名角色死亡」「全历史导出缺口 vs 单次导出」在 M6-AC-06/02/10/08/26 中区分，验收记录不得混用。 |
