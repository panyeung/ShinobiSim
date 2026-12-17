# M5 验收测试计划

Status: **M5 已由总监于 2026-12-14 HST 授权（目标卡 `t_7dfbcc2c`）；本文件是 M5 验收测试计划，不是实现，也不是验收证据。** M0–M4 已验收，项目状态与已接受边界见 [STATUS.md](../STATUS.md)；阶段范围见 [ROADMAP.md](../ROADMAP.md)（“M5 vertical slice”与“Deferred scope”）。本计划沿用 [docs/M4_TEST_PLAN.md](M4_TEST_PLAN.md) 的结构（验收 ID 表、固定场景与分布报告、发布门槛、规格边界检查、提案假设），并保留 [docs/M3_TEST_PLAN.md](M3_TEST_PLAN.md)、[docs/M2_TEST_PLAN.md](M2_TEST_PLAN.md)、[docs/M2_DESIGN.md](M2_DESIGN.md) 及 [TESTING.md](../TESTING.md) 的既有回归要求。本文件已反映 2026-12-14 HST 总监决定：512/128 容量与 M5 版本升级/迁移记录为 [DECISIONS.md](../DECISIONS.md) `D32`，详见“已记录的总监决定”节。

M5 验收门槛（引用 `ROADMAP.md` 原文）：

> Manual three-generation campaign; multiple seeds; save/load and mobile validation

独立审查者不得是 M5 实现者（`TESTING.md`、D31）；记录确切 commit、环境、命令、种子、结果、工件与已知限制。本计划不声明任何 M5 测试行已通过；除下文明确标注“当前存在”的命令外，所有 M5 实现、命令与证据由后续 M5 实现卡与最终验收/试玩卡提供。

## 必须保留的回归与冻结边界

M5 必须运行全部 M0–M4 单元、集成、属性、确定性、持久化和应用/浏览器回归。D01–D31 不变，并新增 D32（见 [DECISIONS.md](../DECISIONS.md) 与下文“已记录的总监决定”节）；D32 不修改 D01–D31 或任何 M0–M4 冻结契约。M0–M4 已冻结的契约不变：M2 schema 4、M3 schema 5、M4 schema 6（engine `0.6.0`、event format `4`、content pack `shinobi-m4@1.0.0`、durable header/history format `3`、portable outer format `1`）、各自独立的验证器、`8 MiB` 导出拒绝、M3/M4 的月份/事件预算与 1,000/1,200 上限、M2/M3/M4 迁移语义与源字节保留。冻结的 M2/M3/M4 验证器按原有边界（含 M3/M4 的 256 条记录 / 64 名在世及由此推导的上限）校验，并继续拒绝更高版本事件与 `cause:'combat'`；D32 的 512/128 容量只适用于新的 M5 契约，不改写 M0–M4 验证器。既有 M0–M4 测试断言不得为通过 M5 而被削弱。

M5 的 engine/schema/content-pack 版本升级与 M4→M5 迁移已获批准为常规流程（沿用 M3→M4 先例，按 D32 记录），不是待决或可选事项。M5 契约卡必须先按本文件“已记录的总监决定”在 [DATA_SCHEMA.md](../DATA_SCHEMA.md) 中定义并冻结严格契约（具体版本号、事件格式、字段、事件目录与重算后的容量/预算边界），再开始实现；本计划不预设其确切版本号、事件目录或字段名。M4→M5 以及更早来源（M0→…→M5、M1→…→M5、M2→M3→M4→M5、M3→M5）的迁移为强制验收项（见 `M5-P-05`、`M5-P-08`）：必须保留源字节、完整可用历史、源身份摘要与源记录，不得静默改写或截断历史。冻结的 M2/M3/M4 读取器必须继续拒绝更新格式的存档/导入。

## M5 范围（Scope）

`ROADMAP.md` “M5 vertical slice” 原文：

> Proposed 60–100 named NPCs, four clans, six settlements, four bloodlines, 15–20 techniques and four initial professions. Player trains, travels, accepts a contract, fights or avoids conflict, builds relationships, teaches knowledge, ages and succeeds to an eligible character. Repeat through three generations; compare distinct histories. Include a shortened test scenario without changing standard lifespan rules. Do not require village founding for MVP; clan leadership changes suffice.

范围要点（除 D32 已解决的具名 NPC 计数与容量外，数值项仍为 ROADMAP 提案，见“提案假设”节）：

- 世界内容：60–100 名具名 NPC（**D32 已决定：按在世具名角色计数**，位于 128 在世 / 512 总记录容量内）、四家族（clans）、六定居点（settlements）、四条血脉（bloodlines）、15–20 门技术（techniques）、四个初始职业（professions）。六定居点与八省地图是 M3 已冻结内容，仍须验证；D32 只解决 60–100 具名 NPC 计数与容量，其余数量仍为待总监批准的提案。
- 玩家循环动作：训练（train）、旅行（travel）、接受合约（accept a contract）、战斗（fight）或避免冲突（avoid conflict）、建立关系（build relationships）、传授知识（teach knowledge）、老化（age）、继承给合格角色（succeed to an eligible character）。
- 三代重复与不同历史比较：至少三个固定种子、每一代打完全部或明确记录未覆盖动作，并跨种子/跨代比较不同历史。
- 缩短测试场景：必须存在一个缩短场景，且不得改变标准寿命规则；只能通过沙盒设置或种子夹具实现（见三代战役协议）。
- 不要求建村（village founding）：家族领导权变更（clan leadership changes）足以满足 MVP。
- M5 交付物还包含 `ROADMAP.md` M5 行所写的 responsive UI、history（历史视图）与 sandbox settings（沙盒设置）。

## 非目标与延期范围（Non-goals / Deferred scope）

`ROADMAP.md` “Deferred scope” 原文：

> Large wars, detailed manufacturing, immortality, advanced realms, cloud, AI prose, visual mod editors, advanced branching and multiplayer are not MVP. Multiplayer is outside approved scope. Preserve extension points only when needed; avoid speculative frameworks.

M6+ 延期项（`ROADMAP.md`）：village founding（建村，仅在 M6 作为制度/政治演进的一部分推进，M5 只需家族领导权变更）、nations（国家）、war（战争）、expanded research and economy（扩展研究与经济）。M7 的超自然/遗迹/神器/生物/精神领域、M8 的历史起点/快照/分支/Legends Mode/分享、M9 的声明式规则/mod 管理器/可视化编辑器亦不在 M5。

M5 不得：

- 修改已批准的 D01–D31 或任何已冻结的 M0–M4 验证器、schema、预算、迁移与验收边界（D32 仅批准新的 M5 512/128 容量与 M5 版本升级/迁移，不修改 M0–M4 冻结契约）；
- 把未批准的数字提案（四家族、四血脉、15–20 技术、四初始职业、缩短场景参数等；60–100 具名 NPC 的计数与容量已由 D32 决定）当作已批准规则实现或验收；
- 引入延期系统（战争、制造、云、AI 文本、可视化 mod 编辑器、多人、高级分支等）；
- 以本计划为依据宣称既有已接受缺口已自动关闭：M1 验收记录的总监接受缺口（移动、非 Chromium、缓存后离线、屏幕阅读器等，见 `ROADMAP.md` M1 行）与 M4 验收记录未证明项（自然 fresh-world 3v3、1,169/1,200 包络可达性，见 `ROADMAP.md` M4 行）均不在 M5 自动关闭；M5 新增的桌面与 390×844 移动验证是新的门槛，不等于关闭所有设备/浏览器/离线/无障碍缺口。

## 验收项目（Acceptance criteria）

每条验收标准有稳定 ID；门槛列指明其来自 `ROADMAP.md` M5 行门槛、M5 vertical slice 条款或通用要求；测试行引用下节测试矩阵 ID。

| ID | 验收标准（范围与预期） | 门槛/ROADMAP 条款 | 规格来源 | 测试行 | 证据 |
|---|---|---|---|---|---|
| M5-AC-01 | 由人工或受控的 headed 流程完成一次完整的三代手动战役：第 1 代创建/选择角色并经历完整生命周期，经继承进入第 2 代，再经继承进入第 3 代；每一步记录种子、worldId、月份、revision 与操作结果。 | 门槛：Manual three-generation campaign | ROADMAP M5 vertical slice；本文件“三代战役协议” | M5-T-10、M5-T-18、M5-T-19 | `docs/M5_PLAYTEST.md` 与 `artifacts/m5-playtest-<YYYY-MM-DD>/` |
| M5-AC-02 | 使用至少三个不同的命名战役种子（协议提案 `m5-campaign-1`、`m5-campaign-2`、`m5-campaign-3`），每个种子都达到三代并产出可比较记录；语料须固定、可复现。 | 门槛：multiple seeds | ROADMAP M5 vertical slice；TESTING.md 长跑要求 | M5-T-05、M5-T-16、M5-T-19 | 每种子逐代记录 JSON/Markdown；最终汇总在 `docs/M5_PLAYTEST.md` |
| M5-AC-03 | 保存/读取：IndexedDB 保存后刷新页面并重新打开同一世界，月份、revision、事件历史、健康/伤势、进行中合约、关系、家族/领导权状态保持一致；导出→新存储导入→重开得到相同状态。 | 门槛：save/load | PERSISTENCE.md；DATA_SCHEMA.md 冻结边界 | M5-T-09、M5-P-01、M5-P-06、M5-P-08 | 浏览器 smoke 截图 + 自动化持久化测试输出；`docs/M5_PLAYTEST.md` |
| M5-AC-04 | 桌面视口与 390×844 移动视口均可完成主要玩家循环：无水平溢出（no horizontal overflow）、控件可见可操作、键盘可访问、禁用动作说明原因。 | 门槛：mobile validation | UI_UX_DESIGN.md；TESTING.md Browser 行 | M5-T-10、M5-T-11、M5-T-21 | 桌面与 `-mobile-390x844.png` 截图；浏览器 smoke 输出（`npm run smoke:m5` 为计划命令） |
| M5-AC-05 | 世界包含 60–100 名具名 NPC（**D32 已决定：按在世具名角色计数**，位于 128 在世 / 512 总记录容量内；见“已记录的总监决定”）；名单可查询且在世界范围内唯一，名称/身份确定性生成。 | ROADMAP M5 vertical slice（Proposed 60–100 named NPCs） | ROADMAP；DECISIONS.md D32；DATA_SCHEMA.md | M5-T-06、M5-T-22 | 内容清单与不计名/具名边界测试报告 |
| M5-AC-06 | 世界包含四个家族（four clans，**提案**），每个家族有稳定 ID、成员与可观察的领导权状态；家族归属不破坏既有 M3 两家族初始夹具。 | ROADMAP M5 vertical slice（four clans） | ROADMAP；DATA_SCHEMA.md；M3 冻结内容 | M5-T-22、M5-T-23 | 内容测试与逐代记录中的 clan/leadership 变更 |
| M5-AC-07 | 世界保持六个定居点（six settlements），八省与既有 P1–P8/S1–S6 内容 ID、道路与 `initialPopulation: 1,000` 不被改写；玩家可在定居点之间旅行与接受合约。 | ROADMAP M5 vertical slice（six settlements） | DATA_SCHEMA.md M3 冻结内容；docs/M3_TEST_PLAN.md | M5-T-01、M5-T-22 | M3 回归 + 内容清单输出 |
| M5-AC-08 | 世界包含四条血脉（four bloodlines，**提案**），每条有稳定 ID 与继承/表达规则记录；不改变已批准 M2 遗传基线，只按经批准的 M5 契约扩展。 | ROADMAP M5 vertical slice（four bloodlines） | ROADMAP；docs/M2_DESIGN.md；OPEN_QUESTIONS.md（血脉规则仍开放） | M5-T-06、M5-T-22 | 内容与属性测试报告；总监批准记录 |
| M5-AC-09 | 世界包含 15–20 门技术（techniques，**提案**），全部通过冻结的 M4 内容边界或经批准的 M5 内容契约校验；未定义语义的元数据仍原子拒绝。 | ROADMAP M5 vertical slice（15–20 techniques） | ROADMAP；DATA_SCHEMA.md M4 content boundary；docs/M4_TEST_PLAN.md | M5-T-01、M5-T-22 | 内容校验与负例测试输出 |
| M5-AC-10 | 玩家可从四个初始职业（four initial professions，**提案**）中选择/获得起始职业；职业不改变 D20“无职业等级+制度资格”的方向。 | ROADMAP M5 vertical slice（four initial professions） | ROADMAP；DECISIONS.md D20；GAME_DESIGN.md | M5-T-22、M5-T-10 | 逐代记录中的 profession 字段；UI 截图 |
| M5-AC-11 | 玩家可执行训练（train）：训练开始、进度、完成或中断均有明确事件与历史记录，忙碌/不可用状态给出原因。 | ROADMAP：Player … trains | GAME_DESIGN.md；docs/M1_TEST_PLAN.md / M2 教育 | M5-T-07、M5-T-22 | 手动战役记录与事件历史截图 |
| M5-AC-12 | 玩家可旅行（travel）：经正常旅行流程改变省份/定居点位置，行程进度与到达为确定性事件；移动端键盘/触控可完成。 | ROADMAP：Player … travels | GAME_DESIGN.md；docs/M3_TEST_PLAN.md | M5-T-04、M5-T-21 | 浏览器 smoke + 战役记录 month/revision |
| M5-AC-13 | 玩家可接受合约（accept a contract）：合约被接受、推进、完成/失败或取消，托管与结算守恒，终态幂等。 | ROADMAP：Player … accepts a contract | docs/M3_TEST_PLAN.md；DATA_SCHEMA.md | M5-T-04、M5-T-19 | 合约生命周期记录与账本守恒测试输出 |
| M5-AC-14 | 玩家可战斗（fight）：通过正常 UI/命令启动一次遭遇并完成（含胜负/平局、伤势、生命/能量变化），结果不产生重复奖励或重复结算。 | ROADMAP：Player … fights | COMBAT_DESIGN.md；docs/M4_TEST_PLAN.md | M5-T-08、M5-T-15、M5-T-21 | M4 smoke 回归 + M5 战役记录；截图 |
| M5-AC-15 | 玩家可避免冲突（avoid conflict）：至少存在一条不进入或主动退出/不发起战斗的可完成路径，且系统给出可用原因说明（非静默禁用）。 | ROADMAP：Player … avoids conflict | GAME_DESIGN.md；UI_UX_DESIGN.md | M5-T-07、M5-T-18、M5-T-21 | 手动战役记录“avoided”条目与禁用/替代动作说明截图 |
| M5-AC-16 | 玩家可建立关系（build relationships）：关系维度变化可由训练/教学/共同活动等既有机制产生，并出现在关系/家族视图与事件历史中。 | ROADMAP：Player … builds relationships | docs/M2_DESIGN.md；DATA_SCHEMA.md | M5-T-04、M5-T-22 | 关系值前后对比记录 |
| M5-AC-17 | 玩家可传授知识（teach knowledge）：玩家作为教师或学习者均可完成一次教学，产生导师链接、记忆与知识传递记录。 | ROADMAP：Player … teaches knowledge | docs/M2_DESIGN.md；docs/M2_TEST_PLAN.md | M5-T-04、M5-T-07、M5-T-22 | 教学完成记录（事件、记忆、导师链接） |
| M5-AC-18 | 玩家角色老化（ages）：月结推进年龄，年龄影响死亡率或表现；死亡后进入继承流程；标准寿命规则不被缩短场景改写。 | ROADMAP：Player … ages | docs/M2_DESIGN.md；OPEN_QUESTIONS.md 寿命仍为暂定 | M5-T-20、M5-T-23 | 逐代记录 birth/death month 与年龄；标准寿命回归测试 |
| M5-AC-19 | 玩家可继承给合格角色（succeeds to an eligible character）：受控角色死亡后，按已批准继承排序选择合格继承人并转移控制；无合格继承人时回到观察者模式。 | ROADMAP：Player … succeeds to an eligible character | docs/M2_DESIGN.md；docs/M3_TEST_PLAN.md | M5-T-04、M5-T-19 | 继承事件记录、继承人 ID 与规则验证输出 |
| M5-AC-20 | 同一世界内可重复三代：第 1→2、2→3 代继承均在正常流程中发生；三代玩家角色 ID、姓名不同，且每代都有可核对记录。 | ROADMAP：Repeat through three generations | ROADMAP M5 vertical slice | M5-T-19、M5-T-18 | 逐代记录表；`docs/M5_PLAYTEST.md` 最终报告（见证据布局） |
| M5-AC-21 | 比较不同历史：跨至少三个种子及跨代的差异被列出并解释（事件、死亡、领导权变更、合约、关系、继承路径），不把不同种子间的差异当作失败。 | ROADMAP：compare distinct histories | ROADMAP M5 vertical slice；TESTING.md 长跑要求 | M5-T-16、M5-T-19 | 差异表与原始种子输出 |
| M5-AC-22 | 缩短测试场景存在且只能通过沙盒设置或种子夹具实现；默认/标准寿命规则不变，并有一条回归测试证明标准配置下的寿命规则与未改动前一致。 | ROADMAP：Include a shortened test scenario without changing standard lifespan rules | ROADMAP M5 vertical slice；DECISIONS.md D25/D29 | M5-T-20、M5-P-10 | 沙盒设置差异清单 + 标准寿命回归测试输出 |
| M5-AC-23 | 家族领导权可发生变化（例如首领死亡/继任），且不依赖也不要求建村（village founding）；领导权变更进入历史与状态。 | ROADMAP：Do not require village founding for MVP; clan leadership changes suffice | ROADMAP M5 vertical slice | M5-T-19、M5-T-23 | 逐代记录“clan leadership changes”字段与截图 |
| M5-AC-24 | 历史视图（history view）：可搜索或浏览客观事件、人物传记/档案，区分客观历史与感知历史（若实现感知部分），数据来自已验证档案而非仅滚动窗口。 | M5 交付物：history | UI_UX_DESIGN.md；docs/M2_DESIGN.md / M3 archive | M5-T-10、M5-T-21 | 浏览器截图与档案一致性测试输出 |
| M5-AC-25 | 沙盒设置（sandbox settings）：可在界面内查看/配置经批准的沙盒修正项（默认等规则），设置可持久化并在导出/导入后保留；任何改变规则的设置都显式记录，不静默影响标准规则。 | M5 交付物：sandbox settings | GAME_DESIGN.md；DECISIONS.md D25；ROADMAP M5 vertical slice | M5-T-06、M5-T-09、M5-T-20 | 设置往返记录、标准默认回归测试输出 |
| M5-AC-26 | 响应式 UI：桌面与 390×844 移动布局均可完成主要循环，无水平溢出，键盘焦点可见，重要事件中断与取消推进行为明确。 | M5 交付物：responsive UI；门槛：mobile validation | UI_UX_DESIGN.md；TESTING.md Browser 行 | M5-T-10、M5-T-11、M5-T-21 | 桌面 + mobile 截图；浏览器 smoke（计划 `npm run smoke:m5`） |
| M5-AC-27 | 冻结契约与决定不变：D01–D31 与已冻结的 M0–M4 验证器/schema/预算/迁移与验收边界未被修改；新增 D32 仅按总监决定记录 512/128 容量与已批准的 M5 版本升级/M4→M5 迁移；无批准的数字被覆盖或被当成已批准。 | ROADMAP 总则；TESTING.md 发布门槛 | DECISIONS.md（D01–D31、D32）；DATA_SCHEMA.md；docs/M4_TEST_PLAN.md | M5-T-01、M5-T-02、M5-T-04 | `npm run check` 输出、docs:check 输出、diff/独立审查记录 |

## 测试矩阵（Test matrix）

下列命令已对照当前 `package.json` 核对。标注“**planned**”的命令当前不存在，必须由对应 M5 实现卡添加后在测试输出中记录实际命令与结果，不得在添加前声称可运行或已通过。每一行在最终验收记录中必须填为 **passed**、**not applicable（附原因）** 或 **unverified**；不得留空或以“假定通过”代替。

| ID | 范围与预期 | 规格来源 | 命令/证据 | 记录状态 |
|---|---|---|---|---|
| M5-T-01 | 全量仓库检查通过：`npm run check` 依次执行 `docs:check`、`typecheck`、`lint`、`test`（Vitest `--maxWorkers=1`）、`build`、`smoke:headless`、`smoke:m4`。M5 实现卡若需持续门禁，应在完件时记录实际脚本清单。 | TESTING.md 发布门槛；package.json | `npm run check` | 通过（2026-12-16 记录：最终 `npm run check` exit 0，含 F1 修复后的 `smoke:m4`） |
| M5-T-02 | 文档检查通过：无重复 Markdown、无断链、33 条决定行（D01–D31 不变 + D32 + D33）、README 中的 npm script 均存在。注意 `tools/check-docs.ts` 只校验 README 中的 `npm run` 名称，不校验本计划中文本；因此计划内命令须人工对照 `package.json`。 | tools/check-docs.ts；TESTING.md；DECISIONS.md D32 | `npm run docs:check` | 通过 |
| M5-T-03 | Unit：RNG、时钟、成本、权限、继承、效果与 M5 新增内容/规则单元测试通过。聚焦测试用 `npx vitest run <file-or-pattern> --maxWorkers=1` 逐个记录；不得用单个示例代替属性覆盖。 | TESTING.md Unit 行 | `npx vitest run tests/unit --maxWorkers=1`（M5 新增文件以 `<file-or-pattern>` 运行）；或 `npm run test` | 通过 |
| M5-T-04 | Integration：活动完成、资源预留、死亡清理、继承、合约、训练/旅行/战斗/教学全流程；M5 三代链路跨模块整合，月份/revision 与前后状态有记录。 | TESTING.md Integration 行 | `npx vitest run tests/integration --maxWorkers=1`；新增 M5 集成测试按 `<file-or-pattern>` 运行 | 通过 |
| M5-T-05 | Determinism：相同版本/内容/种子/命令产生相同 canonical hash 与事件序列；save/resume 等于不中断运行；M5 命令与 M5 内容下同样成立。 | TESTING.md Determinism 行 | `npx vitest run tests/integration/determinism.test.ts tests/integration/m2Determinism.test.ts --maxWorkers=1`（及 M5 新增确定性套件） | 通过 |
| M5-T-06 | Property tests（fast-check）：唯一 ID、祖先无环、所有权唯一、资源守恒、有效引用；M5 新内容、血脉/职业/技术/沙盒设置与容量边界（D32 的 512 总记录 / 128 在世及 M5 契约重算上限）全部有生成属性；已确认缺陷的修复先 RED 属性再修复。 | TESTING.md Property tests 行；TESTING.md Defect workflow；DECISIONS.md D32 | `npx vitest run <m5-property-test-files> --maxWorkers=1`；记录生成种子与失败保留例 | 通过 |
| M5-T-07 | NPC：不同信念/目标产生有意义选择；被拒绝动作给出可读原因；决定性证据（goal/action/拒绝原因码）可查；M5 不得以示例轨迹代替多样性。 | TESTING.md NPC 行 | 既有回归：`npx vitest run tests/integration/m1Simulation.test.ts --maxWorkers=1`（含 `[M1-ENG-02]`、`[M1-NPC-01]`）；M5 新增 NPC 测试文件由实现卡命名并用 `<file-or-pattern>` 运行 + 浏览器动作说明截图 | 通过（既有回归 + 可读原因；无新增独立 NPC 测试文件） |
| M5-T-08 | Combat：回合有界、反制、撤退、无重复奖励；M4 回归保持不变；M5 玩家战斗与“避免冲突”路径均覆盖。 | TESTING.md Combat 行；docs/M4_TEST_PLAN.md | `npx vitest run tests/unit/combat tests/integration/m4Engine.test.ts --maxWorkers=1`（实际目录以仓库为准） | 通过（引擎/单元/集成；M4 浏览器 smoke 见 T-15） |
| M5-T-09 | Persistence：中断写、损坏导入、迁移、缺失 mod、分支/世界隔离；M5 存档重开与导出往返见下节 M5-P 系列。缺失 mod 因 mod 系统延期（M8/M9）应记为 not applicable 并附对该原因，不得记为通过。 | TESTING.md Persistence 行；PERSISTENCE.md | `npx vitest run tests/persistence --maxWorkers=1` + 浏览器 save/reload/reopen 证据 | 通过（缺失 mod 不适用） |
| M5-T-10 | Browser：桌面/移动（390×844）、键盘、缓存后离线（若未被 M5 实现或设备支持，记 unverified/not applicable + 理由）、时间推进取消；无页面错误与水平溢出。 | TESTING.md Browser 行；UI_UX_DESIGN.md | `npm run smoke:browser`；M5 浏览器流程由计划 `npm run smoke:m5` 覆盖（见 M5-T-11） | 通过（自动化 Chromium；取消/离线/非 Chromium 部分未验证） |
| M5-T-11 | **planned** 命令 `npm run smoke:m5`（尚未存在于 `package.json`；由 M5 浏览器 smoke 实现卡添加；添加前不可运行）：生产构建下 fresh world → 玩家循环（训练/旅行/合约/战斗或避免/关系/教学/老化/继承）→ save/reload/reopen，桌面与 390×844 移动视口，截图，断言无水平溢出、键盘可访问。 | M5 门槛；TESTING.md Browser 行 | **planned — 由 M5 browser-smoke 实现卡添加，当前不存在**；证据截图存于 `artifacts/m5-playtest-<YYYY-MM-DD>/` | 通过 |
| M5-T-12 | 生产构建成功，无类型错误；记录构建输出与已知 chunk 警告（M4 已有非阻塞大 main chunk 警告，须记录而不是当作失败或忽略）。 | TESTING.md 发布门槛；TESTING.md | `npm run build` | 通过（已记录 chunk 警告） |
| M5-T-13 | M0 headless smoke：确定性、归档往返、保存/读取与恢复回归通过。 | TESTING.md；docs/M0_TEST_PLAN.md | `npm run smoke:headless` | 通过 |
| M5-T-14 | M0–M3 浏览器 smoke 回归通过（正常入口、保存/导入、多标签锁、键盘检查、死亡暂停与恢复、确定性重开）。 | docs/M2_TEST_PLAN.md；docs/M3_TEST_PLAN.md | `npm run smoke:browser` | 通过 |
| M5-T-15 | M4 浏览器 smoke 回归通过（fresh create→travel→duel、重载恢复、自然 2v2、导入 duel/3v3）；M4 验收边界（自然 fresh-world 3v3 未证明、1,169/1,200 包络未证明）不被 M5 重新声明为已证明。 | TESTING.md 发布门槛；docs/M4_TEST_PLAN.md | `npm run smoke:m4` | 通过（2026-12-16 记录：F1 修复后 `smoke:m4` 在 `npm run check` 中通过；2026-12-16 M5-91R F7：`chooseByKeyboard` `selectOption` 回退仅限 darwin，非 macOS 保留严格键盘断言） |
| M5-T-16 | Long-run harness：M5 适用 `TESTING.md` 的 **150-year generational** 层级；使用多个固定种子，报告分布而非只报平均值（出生/死亡、家族存续、财富、技能、活动多样性、权力、历史增长、错误；区分有效崩溃与不变量违反）；任何稳定性结论不得基于单个种子。 | TESTING.md Long-run harness | 由 M5 实现卡提供可复现运行（脚本或测试名以实现卡为准）；结果存 `artifacts/m5-playtest-<YYYY-MM-DD>/` | 通过（2026-12-16 记录：F2 修复后 3 种子各 1800 月完成，完整历史校验通过，exit 0） |
| M5-T-17 | Performance：测量 tick latency percentiles（p50/p95 等）与 generation time、内存、存储大小、主机/设备与运行时；200 ms 月 tick 暂定目标已被 DECISIONS.md D33 取代（以 M5 实测基线为准，优化推迟到下一里程碑）；30 s 史前目标仍为暂定。**当前仓库没有 M5 性能基线脚本**（仅有 `baseline:m1`、`baseline:m2`）；若需新脚本，由 M5 性能基线实现卡添加并命名（例如计划中的 `npm run baseline:m5`，当前不存在），不得把 `baseline:m1`/`baseline:m2` 冒充 M5 基线。 | TESTING.md Performance 行；OPEN_QUESTIONS.md 性能目标；docs/M3_TEST_PLAN.md 性能证据 | 现有相关：`npm run baseline:m1`、`npm run baseline:m2`（仅 M1/M2 基线）；M5 脚本为 planned，由实现卡提供 | 通过（D33：以 M5 实测基线取代 200 ms 暂定目标；tick 优化推迟到下一里程碑并作为残留风险记录） |
| M5-T-18 | Playability：人工战役证据与总监反馈，不得只靠通过测试；`docs/M5_PLAYTEST.md` 记录步骤、预期/实际、截图与已知缺口。 | TESTING.md Playability 行；docs/M2_PLAYTEST.md 先例 | 人工/可见浏览器流程 + `docs/M5_PLAYTEST.md`（由最终验收/试玩卡产出） | 2026-12-17 更新：自动化 headed `smoke:m5` + 独立 reviewer 真实浏览器 QA 已通过（2026-12-17，head `7da24b6`）；人工/总监本人试玩未发生，按 2026-12-16 委托由 architect checkpoint 审查裁决。两项 QA 限制已披露（其中仅一项仍未满足：Chromium/CDP 非 Firefox/Camoufox；`computer_use` 桌面窗口截图原锁屏未取得，已由补测 2026-12-17 06:46 HST 的 `cua-desktop-window-app.png` 满足 item 12）与次要观察（重复传记空闲提示；移动历史第 4 列裁切/内部横向滚动；移动仪表盘原始内容哈希/版本/seed；教学显示 `剩余 12/12 个月` 但一次推进即完成；UI 不显示合约发行方；部分 PNG 为页面中部/重复）。证据：`artifacts/m5-qa-2026-12-17/headed-smoke/SUMMARY.md`、`artifacts/m5-qa-2026-12-17/reviewer-browser/qa-report.md`、`docs/M5_PLAYTEST.md` “Checkpoint 门 ①/② 证据（2026-12-17，head 7da24b6 / 证据 commit b140788）”节。历史（2026-12-16）：原状态为未验证（人工/总监试玩验收待定；2026-12-16 总监指令要求 ① headed `smoke:m5` ② reviewer 真实浏览器 QA ③ Claude 重跑，当时均待定；自动化证据 ≠ 人工/总监验收）；当时 ① ② 均待定，③ Claude 重跑与 architect checkpoint PR 审查仍待完成。 |
| M5-T-19 | 三代战役证据按协议产出：至少三个战役种子各三代，逐代字段齐全，固定种子可复现，并与自动化证据区分。 | ROADMAP M5 门槛；本文件三代战役协议 | 协议执行记录（人工或 headed 自动化）+ 原始产物目录 | 自动化引擎 harness 已产出（第 1 代浏览器截图）；2026-12-16 总监指令：F2/F3 不记为总监接受缺口，① headed `smoke:m5` ② reviewer 真实浏览器 UI QA（含经 UI 到达弟子继承第 1→2 代）③ Claude 重跑完成前最终门禁待定。2026-12-17 更新：① headed `smoke:m5` PASS（19/19 步、525/525 断言、0 失败、0 pageErrors、`observed.environment.headless: false`、世界 `world_be595bbdd948`、seed `m5-campaign-1`、F1 创世合约 `contract_f733e09f90f1` 月 0/rev 1 接受、纯 UI 继承至弟子 `马遥` 死亡月 16、`stagedImportUsed: false`、`createBirthUsed: false`）与 ② reviewer 真实浏览器 UI QA（卡 `t_34375a38`，主世界 `world_be595bbdd948` 功能 PASS：创世合约 → 训练/旅行/教学弟子马遥 → 避免冲突+切磋 → 沙盒 2500 → 受控死亡 `CONTROLLED_CHARACTER_DIED` 月 6 → `controlled_character_changed` 第1席位持有者 → 马遥 弟子 → 历史 1083 条/55 页/筛选/传记 → 保存 rev 13 → 刷新/重开保持 → 390×844 无文档水平溢出；两项披露限制，其中仅一项仍未满足：Chromium/CDP 非 Firefox/Camoufox；`computer_use` 桌面窗口截图原锁屏未取得，已由补测 2026-12-17 06:46 HST 的 `cua-desktop-window-app.png` 满足 item 12）已完成；证据 `artifacts/m5-qa-2026-12-17/headed-smoke/SUMMARY.md`、`artifacts/m5-qa-2026-12-17/reviewer-browser/qa-report.md` 与 `docs/M5_PLAYTEST.md` 新节。① ② done；③ Claude 重跑与 architect checkpoint PR 审查仍待完成；2026-12-16 记录中的「最终门禁待定」保留为历史。 |
| M5-T-20 | 缩短场景验证：仅用沙盒设置/种子夹具实现 shortening；记录与标准配置不同的每一项设置；有回归证明标准寿命规则未变；缩短场景种子（提案 `m5-short-1`）至少完成一次可比较流程。 | ROADMAP M5 vertical slice | `npx vitest run <m5-lifespan-regression> --maxWorkers=1` + 缩短场景记录；实现卡定义设置名 | 通过 |
| M5-T-21 | 历史视图与沙盒设置浏览器流程：通过正常入口打开历史、筛选/浏览事件与档案，修改并持久化一项沙盒设置，重开与导入后仍存在；桌面与 390×844 移动视口均无水平溢出。 | M5 交付物 history / sandbox settings / responsive UI | 计划 `npm run smoke:m5`（planned）或 headed 证据；截图 `<world-id>-NN-<step>-desktop.png` / `-mobile-390x844.png` | 通过 |
| M5-T-22 | 世界内容验收：具名 NPC 数（60–100，D32：按在世具名角色计数且在 128 在世上限内）、家族数、定居点数、血脉数、技术数、初始职业数在批准范围内；六定居点为既有冻结内容；全部 ID 唯一、引用有效。 | ROADMAP M5 vertical slice；DECISIONS.md D32；其余提案数值待批准 | `npx vitest run <m5-content-tests> --maxWorkers=1` + 内容 hash/清单输出 | 通过 |
| M5-T-23 | 家族领导权变更与继承：在至少一次战役中观察到首领变更（死亡或继任），领导权进入状态与历史；不要求建村。 | ROADMAP M5 vertical slice | 逐代记录 + 浏览器历史/家族视图截图 | 通过 |

补充：`TESTING.md` 的 **Combat** 与 **Long run** 行已分别在 M5-T-08/T-16 覆盖；**Combat** 不因 M5 新增“避免冲突”而免除既有 M4 回归。当前存在的 `baseline:m1`、`baseline:m2`、`report:m1:npc` 不得被记录为 M5 性能或 M5 分布证据；如 M5 复用其模式，实现卡应明确新增脚本名与保存路径。

## 持久化 / 导出 / 导入 / 存档恢复检查

本系列为 M5 必须明确的场景与预期结果；实现或测试文件由 M5 持久化/集成实现卡提供并命名。证据须记录命令、输出、种子、worldId、月份与 revision。

| ID | 场景 | 预期结果 | 规格来源 |
|---|---|---|---|
| M5-P-01 | IndexedDB 保存 → 刷新页面 → 打开同一 `worldId` | 月份、revision、事件历史、健康与伤势、进行中合约（含托管与截止月）、关系/导师/学生、家族与领导权状态全部保持；canonical state hash 与保存时一致；无页面错误。 | PERSISTENCE.md；TESTING.md Persistence |
| M5-P-02 | 中断写入（在提交中注入失败/关闭页面）→ 重启校验 | 保留上一有效恢复检查点；不覆盖损坏源；使用原子恢复/隔离（quarantine）并保留被替换副本；不存在部分提交的 revision、事件或命令幂等记录。 | PERSISTENCE.md 提交协议；TESTING.md |
| M5-P-03 | 损坏/篡改导入包（改 checksum、截断、改版本、非法引用） | 明确拒绝（如 `IMPORT_INVALID_STATE` / 版本不兼容类别），不静默重置，不改写现有存档；源包保持可读并可导出。 | PERSISTENCE.md；docs/M2_TEST_PLAN.md / M3/M4 先例 |
| M5-P-04 | 导出 UTF-8 字节数 > 8,388,608 | 明确拒绝（`EXPORT_TOO_LARGE` 或既有等价错误），不产生部分输出、不压缩、不改写源存档；边界取 8,388,608 接受与 8,388,609 拒绝。 | PERSISTENCE.md；DATA_SCHEMA.md |
| M5-P-05 | M4（以及更早 M0/M1/M2/M3）存档迁移到 M5（**强制项**；M5 engine/schema/content-pack 版本升级与 M4→M5 迁移已按 D32 批准为常规流程，沿用 M3→M4 先例） | 源验证器按冻结版本验证（含 M3/M4 原有 256/64 边界）；源记录/历史/身份保持字节不变；目标保留完整可用历史、floor 与 unavailable 计数、源身份与迁移标记；迁移后的 M5 状态通过 M5 严格验证器；相同源快照幂等，源变化冲突且不写入；M0→…→M5、M1→…→M5、M2→M3→M4→M5、M3→M5 链均须有 fixture。 | PERSISTENCE.md；DECISIONS.md D32；docs/M3_TEST_PLAN.md / M4_TEST_PLAN.md 迁移先例 |
| M5-P-06 | 导出 → 导入到全新存储分区 → 重开同一 `worldId` | 月份、revision、事件历史、健康/伤势、进行中合约、关系、家族/领导权、沙盒设置、人物与档案一致；canonical hash 相同；无重复事件或重复奖励。 | PERSISTENCE.md；TESTING.md Determinism/Persistence |
| M5-P-07 | 世界/时间线隔离 | 两个不同世界互不影响存档与读取；同一世界的第二标签页只读并拒绝写入/导入（沿用既有 Web Locks 行为）；完整历史分支/fork 属 M8，若 M5 未实现分支，分支项记 not applicable + 原因，仅验证多世界隔离与单写锁。 | PERSISTENCE.md；docs/M2_PLAYTEST.md；ROADMAP M8 |
| M5-P-08 | M5 schema 往返（**强制项**；M5 版本升级已按 D32 批准为常规流程） | 保存→重开、导出→导入、M4→M5 迁移后均通过 M5 严格验证；计数器、预算计数、事件 ID、格式边界与 D32 重算后的容量/预算上限由完整历史重建比对；旧版冻结的 M2/M3/M4 读取器继续拒绝 M5 及更新格式。 | DATA_SCHEMA.md；DECISIONS.md D32；docs/M4_TEST_PLAN.md 先例 |
| M5-P-09 | 缺失 mod | 当前不适用：mod 加载器/声明式规则不在 M5（M8/M9 延期）；记录 not applicable + 该原因，不得记为通过。 | ROADMAP Deferred scope / M8–M9；TESTING.md Persistence |
| M5-P-10 | 缩短场景的沙盒设置往返 | 沙盒设置（例如缩短场景所用具体字段）保存、重开、导出、导入后保持；标准默认配置的寿命规则回归测试通过，证明标准规则未被修改。 | ROADMAP M5 vertical slice；DECISIONS.md D25；GAME_DESIGN.md |

## 三代战役协议（Three-generation campaign protocol）

本节定义 M5 验收卡的执行协议；最终证据由里程碑验收/试玩卡产出，本计划只定义协议。协议中所有**具体数值/种子/设置名**在总监接受前都是提案，实现卡须把实际生效的命令、事件、schema 与设置名冻结在对应契约文档中。

### 固定种子（提案，待接受）

| 种子 | 用途 | 状态 |
|---|---|---|
| `m5-campaign-1` | 完整三代战役，标准寿命/标准规则 | 协议提案，待总监接受 |
| `m5-campaign-2` | 完整三代战役，不同世界/内容选择 | 协议提案，待总监接受 |
| `m5-campaign-3` | 完整三代战役，不同世界/内容选择 | 协议提案，待总监接受 |
| `m5-short-1` | 缩短测试场景（仅沙盒设置/种子夹具），寿命规则不得改变 | 协议提案，待总监接受 |

种子字符串遵循既有世界种子校验（非空、1–128 code units、固定记录），且种子值一旦用于产生验收证据就不得更改；不同种子必须产生可观察的不同历史（见下节）。

### 每代记录字段

每一代（每种子 × 每代，以及缩短场景）必须记录：

- `seed`、`worldId`、最新 `revision` 与 `monthIndex`（检查点处）
- `generation` 序号（1、2、3）
- 玩家角色 `characterId` / 名称、`birthMonthIndex`、死亡或退休 `monthIndex`、年龄
- `profession`、`bloodline`、已掌握/已学技术及掌握等级
- 关系、导师、学生（含关系维度变化前后值）
- 合约：accepted / completed / failed（含 reason、结算结果）
- 战斗：fought 或 avoided，遭遇结果、伤势与恢复（如发生）
- 家族成员、家族领导权变更（`clanId`、旧/新首领、变更月份与事件）
- 继承：`succession` 事件与所用合格继承人规则；无继承人时观察者回退
- 检查点月份/revision 与截图文件名（桌面与移动）
- 未执行/未覆盖项目（`not exercised`）与原因（如某动作无法在正常 UI 路径触达，须如实记录为未验证）

### 证据布局与人工/自动分离

- 自动化和 headed 浏览器原始产物：`artifacts/m5-playtest-<YYYY-MM-DD>/`
- 截图命名：`<world-id>-NN-<step>-desktop.png` 与 `<world-id>-NN-<step>-mobile-390x844.png`（`NN` 为两位步骤号；沿用 `artifacts/m4-playtest-<date>/` 的扁平目录形状）
- 人类可读战役报告：`docs/M5_PLAYTEST.md`（先例 [docs/M2_PLAYTEST.md](M2_PLAYTEST.md)），由最终里程碑验收/试玩卡产出，不在本计划卡中创建或预先声称存在
- 自动化 headed 浏览器证据与人工/总监验收证据必须分节记录（`STATUS.md` 先例）：自动化通过不等于人工试玩通过，总监验收是独立环节

### 不同历史比较

至少比较三个战役种子（以及种子内三代）的下列内容，并在 `docs/M5_PLAYTEST.md` 中给出差异表：

- 代际 lifespan（出生/死亡月份、死亡原因）
- 事件历史关键条目（教学、训练、旅行、合约、战斗/避免、继承、领导权变更）
- 死亡与存活名单、家族成员与家族存续
- 家族领导权变更次数与路径
- 合约接受/完成/失败结果与结算数量
- 关系/导师/学生图的边集变化
- 继承路径（谁继承谁、继承时年龄、所用合格规则）
- 各检查点 canonical hash 与 revision（用于确认可复现而非相同）

### 缩短测试场景

- 缩短场景只能通过经批准的沙盒设置与固定种子夹具实现（例如由实现卡定义的沙盒时间/寿命调整设置）；不得为了测试而修改标准寿命规则、默认死亡率或生产内容常量。
- 必须记录：相对于标准配置修改了哪些设置（名称、原值、缩短值、批准来源）；使用的种子（提案 `m5-short-1`）；完成流程的月份/revision；哪些动作被覆盖、哪些未覆盖。
- 必须有一条回归测试证明标准/默认配置下的寿命与死亡规则与 M5 实现前保持等价（`M5-T-20`、`M5-P-10`）。
- 缩短场景不替代完整标准场景；`M5-AC-01` 的三代战役仍使用标准规则。

### 手动三代战役步骤协议

人工试玩者或受控 headed 自动化按以下步骤执行，并在 `docs/M5_PLAYTEST.md` 记录每步预期/实际/结果（构建、浏览器/版本、commit SHA、存储分区、种子、起始月份必须记录）：

1. 从正常应用入口（生产构建）使用全新存储分区，输入战役种子，创建世界；记录 `worldId`、初始月份、revision 与内容清单（具名 NPC、家族、定居点、血脉、技术、初始职业）。
2. 检查个人/角色信息与可用动作；确认禁用动作显示可读原因；切换桌面与 390×844 视口检查无水平溢出（各存截图）。
3. 第 1 代：执行训练（train）；执行旅行（travel）到目标定居点；接受并推进/完成合约（accept a contract）；执行一次战斗（fight）或明确选择避免冲突（avoid conflict）并记录原因；建立一个关系（build relationships）；执行一次教学（teach knowledge）；记录每月/关键节点 month、revision、事件与状态变化。
4. 推进时间直至第 1 代角色老化（ages）并死亡，确认继承（succeeds to an eligible character）按合格继承人规则发生并记录继承人；若同时发生家族领导权变更（clan leadership changes），记录旧/新首领与事件；不要求建村。
5. 第 2 代重复步骤 3 的关键动作（至少训练、合约、战斗或避免、关系、教学），推进至死亡/继承并记录检查点。
6. 第 3 代重复步骤 3 的关键动作，推进至完成该代可记录的生命阶段；确认三代角色 ID/姓名不同且继承链完整。
7. 每代中至少执行：保存 → 刷新 → 重新打开同一世界，核对月份、revision、历史、健康/伤势、进行中合约、关系、家族/领导权；执行一次导出 → 导入全新存储 → 重开并核对一致性（可每代一次或跨代一次，报告须说明）。
8. 检查历史视图（history view）可见客观事件与人物记录；打开沙盒设置并验证至少一项设置可配置、持久化且与标准默认的差异被明确标注（如 M5 实现该设置；否则记录未验证）。
9. 在 390×844 移动视口重复至少一条完整的玩家动作路径与保存/重开路径；记录无水平溢出与键盘/焦点可用性截图。
10. 结束：汇总逐代记录表、截图清单、未覆盖项、已知缺陷（含严重度）与可复现命令，提交独立审查者与总监验收。自动化 headed 运行（计划 `npm run smoke:m5`）只作为自动化证据，不能替代人工/总监反馈。

## 发布门槛（Release gate）

按 `TESTING.md`，M5 发布必须满足：

1. 所有本计划范围内的验收标准（`M5-AC-01`–`M5-AC-27`）逐项有 **passed** 证据，或经总监明确接受的**记录缺口**（单独记录，不计为通过测试）；
2. 独立审查通过（审查者不是 M5 实现者）；审查者核对本计划与实现契约一致性、命令真实存在、无伪造脚本、无越界改动；
3. critical/high 缺陷已解决，或由总监明确接受并记录；
4. 全部 M0–M4 回归测试通过（`npm run check` 输出记录：`docs:check`、`typecheck`、`lint`、Vitest、`build`、`smoke:headless`、`smoke:m4`；以及适用的 `smoke:browser`、M5 浏览器 smoke）；
5. 存档恢复已验证（`M5-P-01`–`M5-P-10`；not applicable 项须有原因并经审查确认）；
6. 文档更新：`STATUS.md`、`CHANGELOG.md`、`docs/M5_PLAYTEST.md` 记录实际结果与缺口；本计划若在执行中补记真实结果，须保留原始命令与日期；冻结契约文档（`DATA_SCHEMA.md`、`DECISIONS.md`、`OPEN_QUESTIONS.md` 等）只在经批准时更新；
7. 提供可运行的构建与测试说明（包含所有新增 `npm` 脚本；计划中的 `npm run smoke:m5`、M5 性能脚本等在实际添加前不得写入已存在命令列表）；
8. 报告跳过的测试与原因；`passed` / `not applicable + 原因` / `unverified` 三态逐行记录；
9. 总监批准 M5 后下一阶段才开始；M5 验收不自动开始 M6。

性能目标在基线测量前保持暂定（`TESTING.md`）；`smoke:m4` 保持为既有发布门槛的一部分，M5 发布另须其自身浏览器 smoke（添加后）。M5 的 `npm run check` 实际组成以实现卡修改后的 `package.json` 为准；若实现卡加入新脚本但未纳入 `check`，须在验收记录中单独列出并运行。

## 规格边界检查

| 规格探针类别 | 状态 | 处理与验收来源 |
|---|---|---|
| 边界值 | resolved | D32 决定的 M5 容量边界（512 总记录 / 128 在世）与其余提案数值范围（4 家族、6 定居点、4 血脉、15–20 技术、4 初始职业；60–100 具名 NPC 已由 D32 定为在世具名角色）的上下界与一超边界由 `M5-T-06`、`M5-T-22` 覆盖；M5 契约须在 `DATA_SCHEMA.md` 冻结按 512/128 重算的派生边界（见“已记录的总监决定”表）；既有 M3/M4 数值边界由回归保持；未批准数值不进入实现验收（`M5-AC-27`）。 |
| 相邻集合 | resolved | 相邻数量、家族/招牌/职业枚举的相邻合法值、同代继承候选与家族领导权相邻候选人由 `M5-T-06`、`M5-T-22`、`M5-T-23` 覆盖。 |
| 空/退化输入 | resolved | 空世界种子、无合格继承人、无可用合约/无对手、缩短场景边界月份、零 NPC 内容夹具（仅验证负例，非生产内容）由 `M5-T-06`、`M5-T-19`、`M5-T-20`、`M5-AC-19` 覆盖。 |
| 编码 | dismissed | 玩家输入限于 ID、数值、封闭枚举与已批准种子字符串；不接收任意脚本或自由文本命令，UI 字符串按既有本地化验证；显示/历史内容由本地化键渲染。不新增编码面。 |
| 顺序/稳定性 | resolved | 种子→生成顺序、同值候选与继承排序、事件顺序、跨代记录顺序与差异比较由 `M5-T-05`、`M5-T-06`、`M5-T-19`、`M5-T-21` 覆盖。 |
| 精度/溢出 | resolved | 月索引/年龄/属性/资源沿用整数与既有上限；M5 新数值（含 D32 的 512/128 及重算派生上限）须经 M5 契约冻结；导出 8 MiB 字节边界由 `M5-P-04` 覆盖。 |
| 幂等性 | resolved | 保存重试、导入重复、命令重试、继承/领导权变更不得重复写入或重复奖励；由 `M5-T-04`、`M5-P-01`、`M5-P-06`、`M5-P-08` 覆盖。 |
| 并发/副作用顺序 | resolved | 多标签单写锁、导入与写入冲突、中断写恢复、时间推进取消与恢复由 `M5-T-10`、`M5-P-02`、`M5-P-07` 覆盖；分支并发属 M8，不在此处声称。 |
| 仅有示例的性质 | dismissed | 单条示例轨迹/单个种子不作为规范或稳定性证据；必须多 seeds 分布比较（`M5-T-16`、`M5-AC-21`）与属性测试（`M5-T-06`）。 |
| 变体覆盖 | resolved | 标准场景与缩短场景、三个战役种子、桌面与 390×844、fight 与 avoid、有/无合格继承人、历史/沙盒设置是否实现分别由 `M5-T-16`、`M5-T-19`、`M5-T-20`、`M5-T-21`、`M5-AC-01`–`M5-AC-26` 覆盖。 |
| 相似术语 | resolved | “具名 NPC vs 聚合人口”“家族 vs 定居点/办公室”“血脉 vs 普通遗传”“训练 vs 教学”“避免冲突 vs 战斗撤退”“缩短场景 vs 标准规则”“历史视图 vs 状态滚动窗口”分别在 `M5-AC-05`、`M5-AC-06`、`M5-AC-08`、`M5-AC-11`/`M5-AC-17`、`M5-AC-15`、`M5-AC-22`、`M5-AC-24` 中区分，验收记录不得混用。 |

## 已记录的总监决定（D32、D33 与 M5 版本升级）

以下为 2026-12-14 HST 总监决定的 `D32` 与 2026-12-15 HST 总监决定的 `D33`，已记录为 [DECISIONS.md](../DECISIONS.md) `D32` 与 `D33`；它们属于已批准规则，不再是待决提案或假设。D01–D31 保持不变，D33 不改变 D01–D32。

- **容量选项 A（D32）**：M5 最大容量为 **128 名在世角色 / 512 条角色记录**（原 M3/M4 为 64 / 256；M3 为 schema 5、M4 为 schema 6）。ROADMAP 的 **60–100 名具名 NPC 按在世具名角色计数**，位于 128 在世上限内。M0–M4 冻结验证器保持其原有 256/64 推导边界不变；512/128 只适用于新的 M5 契约。
- **M5 版本升级与迁移（D32）**：M5 的 engine/schema/content-pack 版本升级与 M4→M5 迁移已按常规流程批准（沿用 M3→M4 先例）。确切的版本号、事件格式、字段与迁移记录由 M5 契约卡先在 [DATA_SCHEMA.md](../DATA_SCHEMA.md) 中定义并冻结，再开始实现；`M5-P-05` 与 `M5-P-08` 为强制验收行，冻结的 M2/M3/M4 读取器继续拒绝更新格式。
- **性能重定基线（D33，2026-12-15 HST）**：暂定的 200 ms 月 tick 目标被 M5 实测基线取代——72 名具名角色的月 tick p50 1007.22 ms / p95 1697.71 ms / p99 1700.27 ms；128 在世高负载 p50 1279.39 ms；生成 p50 58.27 ms。月 tick 优化推迟到下一里程碑，并作为残留风险记录在 M5 PR 证据中；D01–D32 与其他目标不变。

### 128 在世 / 512 总记录下须在 M5 契约中重算的派生边界

下表旧值均已在当前仓库（commit `90c6be2`）核对。M5 契约卡必须在实现前把重算值冻结在 `DATA_SCHEMA.md`（及必要的事件预算章节）；冻结的 M0–M4 验证器与预算不随之改变。重算值为按既有公式代入 512/128 的算术结果，最终取值以 M5 契约为准。

| 旧边界 | 来源 | 在 512 总记录 / 128 在世下的状态 |
|---|---|---|
| 256 条角色记录（`M3_MAX_CHARACTER_RECORDS=256`）；`characters` / `parentage` / `clanMemberships` 各 `.max(256)` | `src/simulation/core/types.ts`（21、30、768、1199、1202）；`DATA_SCHEMA.md` M3 schema 5 | 不再成立 — M5 契约须冻结 512（`parentage`、`clanMemberships` 同步重算为 512） |
| 64 名在世角色（`M3_MAX_LIVING_CHARACTERS=64`） | `src/simulation/core/types.ts`（22、1298）；`DATA_SCHEMA.md` M3 schema 5；`docs/M3_TEST_PLAN.md` | 不再成立 — M5 契约须冻结 128；60–100 名具名 NPC 按在世具名角色计数 |
| 办公室成员 `.max(256×6)=1,536` | `src/simulation/core/types.ts`（769） | 不再成立 — 按 512 重算为 512×6=3,072，M5 契约冻结 |
| `completedTeachings` 上限 256×255=65,280 | `src/simulation/core/types.ts`（23、853、1206） | 不再成立 — 按 512 重算为 512×511=261,632（M2 冻结 992=32×31 不变） |
| `MAX_MEMORIES` 上限 16,384=256×64 | `src/simulation/core/types.ts`（31、851、1204） | 不再成立 — 按 512 重算为 512×64=32,768；每角色 64 条上限是否保留由 M5 契约冻结 |
| goals 上限 8,704（`64×(8+32)+192×32`）；M2/M3 测试对照 1,280（`32×(8+32)`） | `src/simulation/core/types.ts`（846、1200）；`docs/M3_TEST_PLAN.md`（M3-BASE-01、M3-CORE-07） | 不再成立 — 按 512/128 重算为 `128×40+384×32=17,408`（M2 冻结 1,280 不变） |
| activities 上限 64（M3）；M2 为 32 | `src/simulation/core/types.ts`（847、1201）；`docs/M3_TEST_PLAN.md` | 不再成立 — M3/M5 按 128 在世重算为 128；M2 冻结 32 不变 |
| inherited-pipeline 322（`10p+4(64-2p)+2`，p=32） | `docs/M3_TEST_PLAN.md`（M3-BASE-01、M3-CORE-07）；`DATA_SCHEMA.md` M3/M4 预算 | 不再成立 — 按 L=128 同一公式重算，p=64 时为 642；月 0 初始化上限 256→512，月 0 包络 576→832 |
| M3 月事件上限 1,000（`currentMonthEventCount` 0..1,000）与 960 普通月包络；M4 月窗口/上限 1,200（`currentMonthEventCount` 0..1,200）、1,169 遭遇包络、1,152 无遭遇包络、1,174 独立类上限和 | `DATA_SCHEMA.md` M3/M4 预算与类上限；`src/simulation/core/types.ts`（1222）；`COMBAT_DESIGN.md` | 不再成立 — 上述包络含 322 继承管线项及按在世人数推导的项（如 `health_monthly` 64、`captivity` 128=64 逃脱+64 释放）；按 128 在世重算后（仅继承管线项即 +320，`health_monthly` 可能为 128、`captivity` 可能为 256）M3 960 与 M4 1,169/1,152/1,174 及 1,000/1,200 硬上限均须在 M5 契约中重新推导并冻结 |
| `currentMonthBirthCount` 0..32（`MAX_BIRTHS_PER_MONTH=32`）；64 个事件命令执行、48 个活跃合约、64 个委托 | `src/simulation/core/types.ts`（24、1223、1224）；`DATA_SCHEMA.md` M3/M4 | 非直接由 256/64 推导的独立常量；但出生/初始化/预算包络在 128/512 下与上表一并由 M5 契约明确是否调整并冻结 |

## 提案假设（需人工判断）

下列项目是尚未决定或仍需总监判断的提案/设计问题，不是已批准规则；D32 与已批准的 M5 版本升级/迁移（见上节及 `DECISIONS.md` D32）不在此列。实现卡不得把未批准项当作批准事实，总监决定后应记录在相应契约文档（`OPEN_QUESTIONS.md` 或新增的 M5 设计/契约文档）再实现。

- `[assumption][judgment]` **ROADMAP M5 数值提案（D32 未覆盖部分）**：60–100 名具名 NPC 已由 D32 解决为在世具名角色（见“已记录的总监决定”）；四个家族、四条血脉、15–20 门技术、四个初始职业及缩短场景参数仍来自 `ROADMAP.md` 的 “Proposed …” 句，是待总监批准的提案。六定居点/八省是 M3 已冻结内容（非新提案），须保留。上述未批准数值在总监批准前只能作为待批准范围；验收不得把未批准数字当作既定规则。
- `[assumption][judgment]` **家族领导权变更的机制**（谁可成为首领、何时继任、是否产生事件/界面、死亡或退休触发）在 M5 未定义具体规则；本计划只验收“可观察到领导权变更且不需要建村”，具体规则须由总监批准的 M5 设计卡定义。
- `[assumption][judgment]` **“避免冲突”的路径**：本计划不定义具体命令/UI 形式（可能是拒绝发起遭遇、撤退或其它经批准路径）；实现卡须在契约中定义并经总监确认何谓“avoid conflict”，验收记录须给出实际路径与禁用/可选原因。
- `[assumption][judgment]` **缩短测试场景的沙盒设置与参数**：本计划只要求“仅通过沙盒设置/种子夹具且不改变标准寿命规则”；具体设置名、范围、默认值与缩短参数未定义。需在设计卡中定义并冻结，附标准寿命回归。
- `[assumption][judgment]` **沙盒设置范围与默认等规则**：`DECISIONS.md` D25 与 `GAME_DESIGN.md` 要求默认等规则、沙盒修正与玩家专属作弊分离且干预需记录；M5 的具体设置项、持久化方式与 UI 形式未定义，须由设计卡冻结。
- `[assumption][judgment]` **历史视图范围**：M5 交付物包含 history，但搜索/筛选、人物传记、客观 vs 感知历史的展示范围与本地化字符串未定义；只验收“从已验证档案可浏览/查询客观历史与人物记录，且不把滚动窗口当完整历史”，范围细节待总监确认。
- `[assumption][judgment]` **种子提案**：`m5-campaign-1`、`m5-campaign-2`、`m5-campaign-3`、`m5-short-1` 是协议提案；总监接受后才成为固定验收集；更改会导致历史比较证据需重跑并在报告中记录。
- `[assumption][judgment]` **命令与脚本提案**：`npm run smoke:m5` 与 M5 性能基线脚本（如建议的 `npm run baseline:m5`）当前不存在，必须由对应 M5 实现卡添加后才可运行；验收记录只能引用实际添加后的命令。现有 `npm run check` 不包含 `smoke:m5`，实现卡若需要持续门禁应明确是否将其纳入 `check`。
- `[assumption][judgment]` **性能目标**：2026-12-15 HST 总监已记录决定 D33——200 ms 月 tick 暂定目标已被 M5 实测基线取代，月 tick 优化推迟到下一里程碑并作为残留风险记录在 M5 PR 证据中；30 s 史前目标仍为暂定。`TESTING.md`/`OPEN_QUESTIONS.md` 中的 200 ms 月 tick 与 30 s 史前目标仍未基线化；M5 性能行只要求可复现的 tick latency percentiles、generation time、内存、存储与设备/运行时细节，并以多种子分布报告；是否设立 M5 硬性能门由总监决定。
- `[assumption][judgment]` **离线、非 Chromium、屏幕阅读器与其它设备缺口**：移动、非 Chromium、缓存后离线与屏幕阅读器缺口是 M1 验收时总监已接受的历史缺口（`ROADMAP.md` M1 行）；自然 fresh-world 3v3 与 1,169/1,200 包络可达性是 M4 验收时明确未证明的项（`ROADMAP.md` M4 行）。M5 新增的 390×844 移动验证不等同于关闭所有设备/浏览器/离线/无障碍缺口；任何仍未测试的项须记为 unverified 并在发布门槛中作为记录缺口由总监明确接受。
- `[assumption][judgment]` **缺少 M5 验收证据前不声称完成**：本计划中的全部 M5 行为均为待实现/待验证；本文件不包含 M5 代码、实现路径或通过结论。

## 2026-12-16 HST 验收执行记录（M5-90）

本节为 M5-90 验收执行后补记的真实结果，不改写上文的验收标准、范围、发布门槛、提案假设、冻结边界或决定。**本节记录最终整合提交 `e548068` 的完整重跑结果，取代首次尝试（`c57b2ea`，基线 `1a78696`）与第二次尝试（`b41c89c`，`docsInventory` fixture 32→33 阻塞）的记录；各阻塞项已由总监决定并通过 F1–F5 与 D33 解决（见文末“前两次尝试阻塞项与处置”）。** 证据目录：`artifacts/m5-playtest-2026-12-16/`；报告：`docs/M5_PLAYTEST.md`；环境：Node v26.12.1、macOS arm64 Apple M4、Playwright-core 1.65.1 + Google Chrome for Testing 159.0.8154.107（headless，经 `CHROME_PATH` 指定；主机无系统 Chrome/Edge）。被测代码基线 commit `e548068`（`wt/t_c7eecd41`，含已审查合并的 M5-22 `1a78696`、F1 `c36aa10`、F2 `f9e322e`、F3 `ad31473`、F4 `cd7cfd7`、D33 `4d67b71`、F5 `e548068`）。**自动化证据 ≠ 人工/总监验收；总监尚未接受 M5。**

### 命令与结果摘要

- `CHROME_PATH=".../Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run check` → **通过（exit 0）**：`docs:check` 通过（37 Markdown 文件 / 33 条决定 / 本地链接 / README 脚本）；`typecheck` 通过；`lint` 通过；`test` 通过（99 文件 / 1153 测试，日志见 `m5-full-check-final.log`）；`build` 通过（146 模块；已知非阻塞 chunk 警告 `index-C_bLx5T4.js` 957.25 kB >500 kB 已记录）；`smoke:headless` 通过；`smoke:m4` 经 F1 修复后通过（fresh create→travel→duel、reload/reopen、natural 2v2、导入 duel/3v3）。日志：`m5-full-check-final.log`（最终通过）。
- `CHROME_PATH=".../Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run smoke:m5` → **通过（exit 0）**；17/17 步、506/506 断言、0 失败、`pageErrors: 0`；worldId `world_be595bbdd948`，顶层摘要第 16 月 / revision 25，步骤 17 第一标签页推进 25→26 而第二标签页保持 25；32 张桌面+390×844 截图；起始职业选择 `shinobi-m5:profession-4`（学者）显示并持久化。日志：`m5-smoke-m5.log`。
- `CHROME_PATH=".../Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run smoke:browser` → **通过（exit 0）**，墙钟 12.6 s，`M2 browser smoke PASS`（含取消推进、Web Locks 只读、双上下文确定性）。日志：`m5-smoke-browser-regression.log`。
- `npm run baseline:m5 -- --output artifacts/m5-playtest-2026-12-16/m5-performance-baseline.json` → **通过（exit 0）**，墙钟 70.39 s，`measuredHead` `e548068...`；生成 p50 56.27 ms（min 53.16 / max 96.36）；36 tick 样本 p50 1026.74 ms / p95 1723.91 ms / p99 1726.76 ms / max 1726.76 ms（种子 p50 983.03 / 1015.81 / 1026.74）；128 在世高负载 p50 1225.52 ms / p95 1645.22 ms；heap 基线 27,537,560 / 峰值 117,301,872 / 结束 57,421,656 B、RSS 峰值 269,385,728 B；state/events/portable 与设备运行时均记录；`invariantFailures=0`。**D33**：200 ms 月 tick 暂定目标已被实测基线取代（D33 记录值：p50 1007.22 / p95 1697.71 / p99 1700.27 ms；128 高负载 p50 1279.39 ms；生成 p50 58.27 ms；本次在最终提交单独测得上述数值并一并记录），优化推迟到下一里程碑并作为残留风险。JSON/日志：`m5-performance-baseline.json` / `.log`。
- `npm run report:m5:longrun -- --seeds m5-campaign-1,m5-campaign-2,m5-campaign-3 --months 1800 --output artifacts/m5-playtest-2026-12-16/m5-longrun-150y.json` → **通过（exit 0）**；墙钟 10605.9 s（2h 56m 46s）；5400 月 = 3×150 年；completed 3/3；invariant/command 错误 0。JSON/日志：`m5-longrun-150y.json` / `.log`。
- `npx vitest run tests/unit/m5Sandbox.test.ts --maxWorkers=1 --reporter=verbose` → **19/19 通过**（含 3 条冻结 M2 默认规则回归 + `default settings identity` 属性；日志 `m5-default-lifespan-regression.log`）。
- 三代战役 harness（`artifacts/m5-playtest-2026-12-16/campaign-harness.mts`，真实 M5 引擎 + archive tracker；标准 `lifespanScaleBp=10000`；`m5-short-1` 经真实 `set_sandbox_settings` 使用 2500；第 1 代起始职业分别选择 `profession-1/2/3/4`，第 2/3 代继承人为 null）在 `e548068` 上完整重跑：`m5-campaign-1`、`m5-campaign-2`、`m5-campaign-3`、`m5-short-1` 均完成 3 代记录与逐代继承（记录 `campaign-<seed>.json` / `.md` / `.log`，对比 `campaign-comparison-summary.json`；详见 `docs/M5_PLAYTEST.md` 第 4 节）。
- 浏览器检查点截图脚本（`campaign-browser-shots.mts`）→ **通过（exit 0）**：`m5-campaign-2`（`world_571803f39536`）、`m5-campaign-3`（`world_2a2917986756`）、`m5-short-1`（`world_8efec3a50872`）共 38 张桌面/390×844 截图，0 页面错误，全部无水平溢出；摘要 `campaign-browser-shots-summary.json`。
- `npm run docs:check`（最终）→ **通过（37 个 Markdown 文件 / 33 条决定 / 本地链接 / README 脚本）**；日志 `m5-docs-check-final.log`。

### 验收标准记录（`M5-AC-01`–`M5-AC-27`）

| ID | 记录 | 证据/说明 |
|---|---|---|
| M5-AC-01 | 自动化证据已产出；2026-12-17 更新：① headed `smoke:m5` PASS 与 ② reviewer 真实浏览器 UI QA 功能 PASS（两项披露限制，其中仅一项仍未满足：非 Firefox/Camoufox 跨引擎覆盖；桌面窗口截图已由补测 2026-12-17 06:46 HST 的 `cua-desktop-window-app.png` 满足 item 12）已完成，③ Claude 重跑与 architect checkpoint PR 审查仍待完成；人工/总监本人试玩未发生，按 2026-12-16 委托由 architect checkpoint 审查裁决（2026-12-16 记录：当时最终门禁待定；F2/F3 按总监指令不记为总监接受的缺口；人工/总监当时待定） | 三个标准种子各 3 代真实引擎记录 + 每代死亡/继承；`campaign-*.json`；`docs/M5_PLAYTEST.md` 第 3–4 节；浏览器证据为自动化 Chromium，非人工。2026-12-16 M5-91F1-C：纯 UI 缩寿沙盒复测完成第 1 次继承（第 1 代 → 弟子 马遥），无 staged import/`create_birth`，继承后继承人可操作；标准寿命三代 harness 证据沿用既有提交（未在修复后重跑）；三代纯 UI 仍受 F2/F3 限制（见 `docs/M5_PLAYTEST.md` 第 11 节）。2026-12-16 总监指令（PR #5 comment `issuecomment-7794473608`）：F2/F3 不记为总监接受缺口；修复/新 head 推送且 CI 通过后需完成 ① headed `smoke:m5`（`M5_HEADLESS=0` + `CHROME_PATH=.../Google Chrome for Testing`）、② reviewer 真实浏览器 UI QA（含经 UI 到达弟子继承第 1→2 代与 390×844 移动截图，提交 `artifacts/m5-qa-<date>/` 并写入 PR 正文）、③ 新 SHA 上重跑 Claude 计划试玩审查；合并前 ①②③ 全部 PASS，PR #5 保持 OPEN/未合并。**当时 ①②③ 待定，自动化证据 ≠ 人工/总监验收**（见 `docs/M5_PLAYTEST.md` 第 12 节）。2026-12-17 更新：门 ① head `7da24b6` 19/19 步、525/525 断言、`observed.environment.headless: false`、纯 UI 继承至弟子马遥（死亡月 16）；门 ② 卡 `t_34375a38` 功能 PASS（主世界创世合约 → 教学/弟子马遥 → 沙盒 2500 → 受控死亡 → 继承 → 历史 1083 条/55 页/筛选/传记 → 保存/刷新/重开 → 390×844 无文档水平溢出；两项限制：其中仅一项仍未满足（Chromium/CDP 非 Firefox/Camoufox）；`computer_use` 桌面窗口截图原锁屏未取得，已由补测 2026-12-17 06:46 HST 的 `cua-desktop-window-app.png` 满足 item 12）；证据 `artifacts/m5-qa-2026-12-17/headed-smoke/SUMMARY.md`、`artifacts/m5-qa-2026-12-17/reviewer-browser/qa-report.md` 与 `docs/M5_PLAYTEST.md` “Checkpoint 门 ①/② 证据”节；③ 与 architect checkpoint PR 审查仍待完成。 |
| M5-AC-02 | 通过（自动化） | `m5-campaign-1/2/3` 三个固定种子均完成 3 代并产出可比较记录与差异表；`campaign-comparison-summary.json`。 |
| M5-AC-03 | 通过（自动化） | `smoke:m5` 步骤 3/14/15（保存→刷新→重开、导出 2,161,286 B→全新分区导入→重开一致）；harness 第 1 代真实 `M5EngineService`+IndexedDB 保存/重开/导出/全新存储导入/重开 11 项对照（状态 hash/月/revision/受控/关系/导师/健康/合约/家族首领/沙盒/事件序号）全部保持；日志/JSON 见上。 |
| M5-AC-04 | 通过（自动化，headless Chromium） | `smoke:m5` 桌面 1280×900 与 390×844 断言无水平溢出、关键控件在视口内、`:focus-visible` 轮廓、禁用原因；38 张额外截图均断言 `scrollWidth <= innerWidth`；非物理触屏/非 Chromium 未验证。2026-12-16 M5-91R F4（`54a31d955ec909bcd37fb763988ef373353af68a`）：取景刷新后 390×844 与桌面截图实际显示历史结果表、人物传记、战斗面板、合约选择器与教学+家族面板（见 `docs/M5_PLAYTEST.md` 第 12.3 节 F4）；步骤 07 单帧无法同时容纳关系/师徒列表 + 教学 + 家族（布局观察，已披露）。 |
| M5-AC-05 | 通过 | 内容测试（72 名在世具名角色 = 6 冻结 M3 持有者 + 66 M5 模板；D32 边界）在全量 Vitest 中通过；`smoke:m5` 与浏览器截图显示“在世具名角色：72”。 |
| M5-AC-06 | 通过 | 4 家族×18 活跃成员内容测试通过；战役逐代记录与截图显示 4 家族与首领；不破坏 M3 两家族初始夹具（M3 回归通过）。 |
| M5-AC-07 | 通过 | 6 定居点、P1–P8/S1–S6、initialPopulation 1,000 内容/回归测试通过；`smoke:m5` 旅行到河畔渡口、训练场；浏览器计数“定居点：6”。 |
| M5-AC-08 | 通过（内容/规则）；受控血脉为 null | 4 血脉内容/引用/直接表达与继承规则测试通过；M2 遗传算法回归通过（全量 Vitest）；受控角色为冻结 M3 持有者，`bloodlineId=null`，逐代记录如实记录；战斗/属性无血脉副作用。 |
| M5-AC-09 | 通过 | 15 门技术通过冻结 M4 可执行子集校验；负例（切割/穿刺、非法目标/反制等）原子拒绝测试在全量 Vitest 中通过。 |
| M5-AC-10 | **通过**（F3） | 正常入口创建 M5 世界提供起始职业选择：默认“无（默认）”+ 4 个冻结职业（忍者/教师/匠人/学者）；受控角色 `professionId` 按选择写入并在面板显示“职业 学者”，保存/刷新/重开与导出导入后保持（`smoke:m5` 步骤 1–3/14/15，506 断言）；`campaign-browser-shots` 分别选择教师/匠人/学者并显示；三代 harness 第 1 代分别选择忍者/教师/匠人/学者（4 个职业全部覆盖，第 2/3 代继承人为 null，见报告第 4、7.2 节）；4 职业选择、默认/absent/null 字节等价、非法值原子拒绝由 `tests/unit/m5Profession.test.ts`、`tests/integration/m5Profession.test.ts`、`tests/workers/m5Client.test.ts`、`tests/app/m5Ui.test.ts` 覆盖（全量 Vitest 通过）。 |
| M5-AC-11 | 通过 | harness 每代 `start_training`（体术，1 月完成，XP 增加，事件记录）；`smoke:m5` 步骤 2–3 移动训练与忙碌禁用原因；浏览器截图 `*-02-campaign-training-*`。 |
| M5-AC-12 | 通过 | harness 每代 `start_free_travel` 至河畔渡口并到达；`smoke:m5` 步骤 4；浏览器截图 `*-03-campaign-travel-*`。 |
| M5-AC-13 | 通过（F1，无 staging） | 2026-12-16 M5-91R F1（`6b43a8a03082e6174ee84968115ce2b02ab39d82`，base `ea645d1`）：全新创建的 M5 世界在创建时由最低 `officeId` 的非受控在世官职 NPC 发行 1 份 `reach_province` 创世合约（奖励 1 货币、从发行方定居点账户托管、期限第 12 月、经现有 `contract_created`/`public_command` 月 0 预算内入档；迁移 M3/M4 世界不受影响）；`smoke:m5` 步骤 8–9 在无导入、无 `create_contract` staging、无发行方改写的新鲜世界上经正常契约面板接受（`contractId: contract_f733e09f90f1`，`source: fresh-world-genesis-offer`，`stagedImport: false`，`stagedIssuerRewrite: false`，`acceptedMonth: 0`，`acceptedRevision: 1`；F1 分支 `6b43a8a` 上的日志 `artifacts/m5-playtest-2026-12-16/m5-smoke-m5.log`：19/19 步、524/524 断言、0 失败、0 pageErrors；截图 `world_be595bbdd948-08-fresh-contract-offer-*`、`09-contract-accepted-*`）；属性测试 `tests/integration/m5GenesisOffer.test.ts`「property: a normally created world holds one NPC-issued open contract the controlled actor can accept」（fast-check seed 20261216，25 runs；基线 RED counterexample `["!", null]`，`expected [] to have a length of 1 but got +0`）；接受→行程→完成结算、到期退款一次、托管/货币守恒与确定性/迁移世界 parity 由 `tests/integration/m5GenesisOffer.test.ts`/`m5Engine.test.ts` 覆盖；战役 harness 第 1 代接受创世合约（`stagedIssuer: false`，无 staging），第 2/3 代及第 1 代额外完成合约仍为真实 `create_contract`（发行方归属按条披露；持续性 NPC 发约属后续范围）；最终整合 head `dd385eb`（含合并提交 `9500403` 的 F1–F8，`dd385eb` 恢复测试辅助函数并重生成证据）上重跑 `npm run smoke:m5`：19/19 步、525/525 断言、0 失败、0 pageErrors、36 截图，`world_be595bbdd948`，`contract_f733e09f90f1`，月 0 rev 1；断言数比 F1 分支 `6b43a8a` 多 1（524→525），来自 F8 本地化后步骤 8 新增的「合约选择器选项使用本地化标签」断言（`fresh contract selector option uses a localized label`）；合并 head 日志 `artifacts/m5-playtest-2026-12-16/m5-smoke-m5.log` @ `dd385eb`（`tools/m5-browser-smoke.mts` 与 `9500403` 相同）。详见 `docs/M5_PLAYTEST.md` 第 12.3 节 F1。 |
| M5-AC-14 | 通过 | `smoke:m5` 步骤 6 战斗（8 事件、伤势、生命值）；harness 每代 `start_combat` 切磋（轮次/结果/伤势/健康前后）；M4 引擎/单元/集成回归在全量 Vitest 通过；`smoke:m4` 经 F1 修复后在 `npm run check` 中通过（见 M5-T-15），不改变 M4 已接受边界。 |
| M5-AC-15 | 通过 | harness 每代 `avoid_conflict`（记录对手/省份事件）；`smoke:m5` 步骤 5 避免冲突按钮与事件；战斗禁用/可用原因在 UI 测试与 smoke 断言；截图 `*-05-avoid-conflict` / `*-04-campaign-avoid-conflict-*`。 |
| M5-AC-16 | 通过 | 教学完成后关系边（信任 50/义务 25、爱意 25 等）在 harness 逐代记录前后变化，`smoke:m5` 步骤 7 断言角色面板关系/导师；M2 教育回归通过。 |
| M5-AC-17 | 通过 | harness 每代教师教学完成：`completedTeachings`、`mentorLinks`（teacherOf）与关系值；`smoke:m5` 步骤 7 自然教学到完成。教学记忆由全量 Vitest 的 M2 教育回归覆盖（战役快照未单列 `state.memories`，见报告第 7 节）。 |
| M5-AC-18 | 通过 | 标准种子真实推进月份至自然死亡（年龄/死亡原因记录）；默认 `lifespanScaleBp=10000` 冻结 M2 回归 3 条 + 属性通过；缩短仅在 `m5-short-1` 经沙盒设置 2500。 |
| M5-AC-19 | 通过 | 每代受控死亡触发 `controlled_character_changed`（reason=succession），继承人为真实 `create_birth` 子女，按冻结 M2 排序（descendant tier 0）；记录继承人 ID/姓名/继承时年龄；每种子链至第 4 位受控角色。2026-12-16 M5-91F1-C：月度/战斗死亡路径统一复用 `selectPoliticsSuccessionHeir`；`controlled_character_changed` 在 `character_died` 之后、`legacy_focus_changed` 之前恰好一次；检查器与「继承与控制」面板显示有序候选（descendant/blood/social/disciple 层级、`wouldInherit`、无继承人原因）；纯 UI 复测弟子马遥继承；属性测试 `tests/unit/m5Succession.test.ts`（32/24 runs，seed 20261217/20261218）+ worker/UI/smoke 步骤 18–19（见 `docs/M5_PLAYTEST.md` 第 11 节）。 |
| M5-AC-20 | 通过 | 每种子三代受控角色 ID/姓名不同（第1席位持有者 → 凌风 → 何夕，随后严霜）；继承 1→2、2→3 及 3→4 均发生并记录。 |
| M5-AC-21 | 通过 | `docs/M5_PLAYTEST.md` 第 4 节跨三种子差异表（寿命、死亡、领导权、合约、战斗/避免、关系/教学、继承路径、检查点哈希）与 `campaign-comparison-summary.json`。 |
| M5-AC-22 | 通过 | `m5-short-1` 仅通过真实 `set_sandbox_settings` 将 `lifespanScaleBp` 10000→2500（批准来源 D25 + M5-11 沙盒契约）；默认规则回归输出 `m5-default-lifespan-regression.log`（19/19，含 3 条默认等价回归）；标准规则未修改。 |
| M5-AC-23 | 通过 | `smoke:m5` 观察到第一忍者集团 第1席位持有者→凌风（继任）与青岚一族空缺/继任（第 15–16 月）；三个标准种子 harness 各记录多次 `clan_leader_changed`（含受控家族继任与 NPC 家族变化）；无建村。 |
| M5-AC-24 | 通过 | `smoke:m5` 步骤 10–11 完整档案历史浏览/分页/筛选/人物传记与计数核对；额外截图覆盖 m5-campaign-2/3 与 m5-short-1 历史视图；明确区分客观历史（当前 M5 无感知历史实现，UI 有说明）。2026-12-16 M5-91R F4（`54a31d955ec909bcd37fb763988ef373353af68a`）取景刷新后，390×844 与桌面截图实际显示历史结果表（step 10 row 535 匹配 1 条、档案共 911 条；step 16 rows #1088…#1081；campaign c2 752 / c3 753 / s 81 条）与人物传记（step 11 第1席位持有者、manual 05 白羽、step 16 已加载传记 33 条），见 `docs/M5_PLAYTEST.md` 第 12.3 节 F4。 |
| M5-AC-25 | 通过 | `smoke:m5` 步骤 12 沙盒 10000→2500 非标准标注/审计事件；保存/重开/导出导入后保持；`m5-short-1` 浏览器截图显示 2500 非标准；标准默认 10000 视图截图；默认等规则回归通过。 |
| M5-AC-26 | 通过（自动化视口） | 桌面 1280×900 与 390×844 布局/无溢出/焦点可见/44px 目标在 `smoke:m5` 与额外截图脚本中验证；死亡暂停/继承/恢复按钮测试；同世界第二标签页只读/单写锁由 `smoke:m5` 步骤 17 与 `tests/app/m5Lock.test.ts` 验证；取消推进在真实服务 fake-DOM 测试与 M2 浏览器回归中验证，M5 真实浏览器未点击取消（见报告第 7.2 节）。2026-12-16 M5-91R F8（`0369a48cf55873d76e66141990f1dce6a640838b`）：列表序号 gutter `padding-left` 1.1rem→2.25rem（live 390×844 DOM 36px、无水平溢出、1./2./3. 与 11./12. 完整可见）；原始标识符本地化（`lifespanScaleBp`→寿命倍率、`set_sandbox_settings`→沙盒设置命令、contract/cmd/world 原始 id 从可见文本移除并保留 `data-*` 属性、`返回 M2`→返回主菜单）；新世界 `world_upgraded targetOrigin=new` 渲染 世界创建（真实迁移保留 世界升级 + 来源世界已迁移）；`ageMonths < 12` 六个玩家动作禁用并显示 `m5.reason.infant`（属性测试 `tests/unit/m5InfantAvailability.property.test.ts`，fast-check seed 20261216，300 runs 0..120，RED counterexample `[0]`；引擎层无婴儿拒绝为按卡有意，残留待后续批准）；重复下带判定为无头 Chromium 截图采集伪影、非 CSS 重叠（无需 CSS 修复，根因留 F4/orchestrator）。详见报告第 12.3 节 F8。 |
| M5-AC-27 | 通过 | 本卡 diff 仅 `artifacts/m5-playtest-2026-12-16/**`（新）、`docs/M5_PLAYTEST.md`、`STATUS.md`、`CHANGELOG.md`、`docs/M5_TEST_PLAN.md`（记录结果）；无 `src/tests/tools/package.json/DECISIONS/ROADMAP/TESTING/M4_TEST_PLAN` 或既有工件（`artifacts/m5-playtest-2026-12-15/` 未修改）修改；`docs:check` 37 md / 33 条决定通过；全量 M0–M4 回归在 `npm run check` 中通过（含经 F1 修复的 `smoke:m4`）。2026-12-16 M5-91R：D33 已由总监确认（PR #5 comment `issuecomment-7794473608`；`DECISIONS.md` 未修改、仍为 33 条决定、D01–D33 文本不变）；F7 判定收紧：`tools/m4-browser-smoke.mts` `chooseByKeyboard` 的 `selectOption` 回退仅限 `darwin`，非 macOS 保留严格键盘断言（`6d3bb4a957c520db3fb23d987497bdf476eb5cd3`，仅该文件 +8/−4）；F6 docs 卡未修改 `DECISIONS.md`/`DATA_SCHEMA.md`/`OPEN_QUESTIONS.md`/`ROADMAP.md`/`TESTING.md`，`docs:check` 37 md / 33 decisions 通过（F1 分支按批准记录对 `OPEN_QUESTIONS.md` M3 范围与 `DATA_SCHEMA.md` 一句的修改属批准记录，由该分支携带并在整合时进入）。详见报告第 12 节。 |

### 测试矩阵记录（`M5-T-01`–`M5-T-23`）

| ID | 记录状态（2026-12-16 重跑） |
|---|---|
| M5-T-01 | **通过**：`npm run check` exit 0：`docs:check`（37 md / 33 决定）、`typecheck`、`lint`、`test`（99 文件 / 1153 测试）、`build`（146 模块，已知 chunk 警告记录）、`smoke:headless`、`smoke:m4`（经 F1 修复）全部通过。日志 `m5-full-check-final.log`。2026-12-16 M5-91R 各修复分支：仅 F1 重新通过完整 `npm run check`（exit 0，102 文件 / 1183 测试）；F4 运行 docs:check、typecheck、lint、build、`smoke:m5`（523/523）、headed `playtest.mts`、`campaign-browser-shots.mts`、`vitest m5BrowserSmoke`（1 文件 / 2 测试），未运行全量 `npm test`/`npm run check`；F5 运行 `npm test`（102 文件 / 1180 测试）及 docs:check/typecheck/lint/`smoke:m5`，未运行 `npm run check`；F7 运行 `npm test`（101 文件 / 1176 测试）及 `smoke:m4`（darwin）、docs:check/typecheck/lint，未运行 `npm run check`；F8 评审者运行 `npm test`（102 文件 / 1182 测试）、build、`smoke:m5`，未运行 `npm run check`；最终整合 head `dd385eb`（合并提交 `9500403` 后由 `dd385eb` 恢复 `tests/app/m5Ui.test.ts` 的 `issueContractForAcceptance` 辅助函数）的完整 `npm run check`（`CHROME_PATH=... npm run check`）已运行（墙钟 500 s）：`docs:check`（37 md / 33 决定）、`typecheck`、`lint`、`test`（104 文件 / 1193 测试，480.50 s）、`build`、`smoke:headless` 全部通过；`smoke:m4` 失败（exit 1，`Created M4 world id was not visible`，`tools/m4-browser-smoke.mts:240`）：F8 的共享动态短语本地化把 `world_… · month … · revision …` 改为「世界存档…」，M4 摘要不再显示 `world_` id；本卡规则禁止修改 F8 干净合并行为、冻结 M0–M4 文件或 `tools/m4-browser-smoke.mts`，该回归待后续修复（`npm run smoke:m5` 已在 `dd385eb` 单独通过）。 |
| M5-T-02 | 通过：最终 `npm run docs:check` 通过（37 个 Markdown 文件 / 33 条决定 / 本地链接 / README 脚本）；日志 `m5-docs-check-final.log`。2026-12-16 M5-91R：D33 已由总监确认（PR #5 comment `issuecomment-7794473608`），决定行仍为 33；本 docs 卡 `npm run docs:check` 通过（37 md / 33 decisions），未增删 `docs/` 下 Markdown 文件。 |
| M5-T-03 | 通过：全量 Vitest 99 文件 / 1153 测试通过（含 M5 单元/属性/契约/沙盒/内容/职业/行为/领导权/锁/长历史测试与 M0–M4 回归）；`m5-default-lifespan-regression.log`（19/19）；`m5-full-check-final.log`。 |
| M5-T-04 | 通过（引擎/集成）：全量 Vitest 含 `tests/integration/m5Engine.test.ts`、`m5Profession.test.ts`、`m5Determinism.test.ts` 与 M2/M3/M4 集成回归；三代 harness 记录训练/旅行/合约/教学/战斗/避免/继承跨模块链路与状态哈希。 |
| M5-T-05 | 通过：全量 Vitest 含 `tests/integration/determinism.test.ts`、`m2Determinism.test.ts`、`m5Determinism.test.ts`（相同版本/内容/种子命令 canonical hash；M5 确定性）；`smoke:browser` 双上下文确定性 PASS；harness 记录起点/检查点 canonical hash（`campaign-*.json`）。 |
| M5-T-06 | 通过：全量 Vitest 含 fast-check 属性测试（`m5Actions`、`m5ClanLeadership`、`m5Sandbox`、`m5SharedContract`、`m5Types`、`m5Budget`、`m5Content`、`m5State`、`m5Archive/Migration/Store/LongHistory` 等生成的唯一 ID/无环/所有权/守恒/引用/容量/历史属性）；日志 `m5-full-check-final.log`。2026-12-16 M5-91R 新增/更新属性：`tests/integration/m5GenesisOffer.test.ts`（F1：新世界含 1 份可接受 NPC 创世合约，seed 20261216，25 runs）、`tests/app/m5CharacterNames.test.ts`（F5：重名标签总唯一/确定性/roster 顺序无关，seed 20261216，200 runs）、`tests/unit/m5InfantAvailability.property.test.ts`（F8：0..120 月龄，<12 六动作被 `m5.reason.infant` 阻止，seed 20261216，300 runs）；F4 截图取景与 F7 OS/工具怪癖不适用属性测试（理由见 `docs/M5_PLAYTEST.md` 第 12.3 节 F4/F7）。 |
| M5-T-07 | 通过（既有回归 + 原因可读）：全量 Vitest 含 `m1Simulation` NPC 回归与 M5 UI 禁用原因/拒绝码测试；`smoke:m5` 断言忙碌训练/不可接受合约的禁用原因与事件流。M5 未新增独立 NPC 信念/目标多样性测试文件（复用既有 NPC 行为与 M5 动作/拒绝码覆盖）。 |
| M5-T-08 | 通过（引擎/单元/集成）：全量 Vitest 含 M4 combat 回归、`m5Engine` 战斗/俘获/避免测试；harness 三代 `start_combat` 切磋结果/伤势/健康；M5 浏览器战斗由 `smoke:m5` 步骤 6 覆盖；`smoke:m4` 经 F1 修复通过（见 M5-T-15）。 |
| M5-T-09 | 通过（缺失 mod 不适用）：全量 Vitest `tests/persistence`（M5 archive/migration/store/long-history 与 M4 回归）通过；`smoke:m5` 保存/刷新/重开与导出/全新分区导入/重开通过；缺失 mod 负载器属 M8/M9 延期，记为不适用（非通过）。 |
| M5-T-10 | 通过（自动化 Chromium，headless）：`smoke:m5` 桌面/390×844 无水平溢出、关键控件视口内、`:focus-visible`、时间推进死亡暂停/继承人恢复、同世界第二标签页只读、0 页面错误；`smoke:browser` M0–M3 回归；取消推进在 M5 fake-DOM 测试与 M2 浏览器回归中验证，M5 浏览器未点击取消；缓存离线/non-Chromium/屏幕阅读器未验证；38 张额外截图 0 错误。 |
| M5-T-11 | 通过：`npm run smoke:m5` exit 0，17/17 步，506/506 断言，0 失败，0 `pageErrors`；worldId `world_be595bbdd948` 月 16 revision 25（步骤 17 第一标签页 25→26、第二标签页保持 25）；32 张桌面/390×844 截图；起始职业学者；Chrome for Testing 159 via `CHROME_PATH`（headless）；staged 条件披露；日志 `m5-smoke-m5.log`。2026-12-16 M5-91R：F1 分支（`6b43a8a03082e6174ee84968115ce2b02ab39d82`）`smoke:m5` exit 0，19/19 步、**524/524 断言**、0 失败、0 `pageErrors`、36 张截图；步骤 8–9 在正常新建世界无 staging 接受创世 NPC 合约（`contract_f733e09f90f1`，`source: fresh-world-genesis-offer`，`stagedImport: false`，`stagedIssuerRewrite: false`，月 0 rev 1），日志 `artifacts/m5-playtest-2026-12-16/m5-smoke-m5.log`，截图 `08-fresh-contract-offer-*` / `09-contract-accepted-*`。F4 分支（`54a31d955ec909bcd37fb763988ef373353af68a`）`smoke:m5` exit 0，19/19 步、**523/523 断言**、0 失败、0 `pageErrors`，固定步骤 PNG 取景刷新（历史结果表/人物传记/战斗面板/合约选择器/教学+家族；评审者独立重跑一致）。F5/F8 分支 `smoke:m5` 通过（F8：523/523，0 page/console 错误）。最终整合 head 的合并计数与 08/09 重取待整合卡 `t_ff9af35a`。 |
| M5-T-12 | 通过：`npm run build` 146 模块；已知非阻塞 chunk 警告 `index-C_bLx5T4.js` 957.25 kB（gzip 249.04 kB）>500 kB 已记录；类型检查无诊断。 |
| M5-T-13 | 通过：`npm run smoke:headless` 四项 PASS（确定性与哈希、归档往返、保存/读取、恢复隔离/重装），`M0 headless smoke PASS`。 |
| M5-T-14 | 通过：`npm run smoke:browser` exit 0，`M2 browser smoke PASS`（正常入口、保存/导入、多标签锁只读、键盘、死亡暂停/继续、取消推进、双上下文确定性）；日志 `m5-smoke-browser-regression.log`。 |
| M5-T-15 | **通过**（F1）：`npm run smoke:m4` 经 `tools/m4-browser-smoke.mts` 修复后在 `npm run check` 中通过（fresh create→travel/duel、reload/reopen、natural 2v2、导入 duel/3v3；M4 原有断言保留）；M4 已接受边界（自然 fresh-world 3v3、1,169/1,200 包络）未被重新声明为已证明。日志 `m5-full-check-final.log`；首次失败日志保留在旧证据目录 `artifacts/m5-playtest-2026-12-15/` 供审计。2026-12-16 M5-91R F7（`6d3bb4a957c520db3fb23d987497bdf476eb5cd3`，仅 `tools/m4-browser-smoke.mts` +8/−4）：`chooseByKeyboard` 的 `selectOption` 回退仅限 `darwin`，非 macOS 保留严格键盘断言（失败即抛平台命名错误）；本机 darwin `CHROME_PATH=... npm run smoke:m4` exit 0（`M4 browser smoke PASS` 六条 PASS 行；评审者独立重跑一致）；非 darwin 路径本机未执行，由 ubuntu-latest CI 的 `npm run check` → `smoke:m4` 在推送后覆盖。 |
| M5-T-16 | 通过：`npm run report:m5:longrun -- --seeds m5-campaign-1,m5-campaign-2,m5-campaign-3 --months 1800 --output artifacts/m5-playtest-2026-12-16/m5-longrun-150y.json` exit 0，墙钟 10605.9 s（2h 56m 46s）；completed 3/3；5400 月 = 3×150 年；invariant/command 错误 0；分布写入 `m5-longrun-150y.json` 与 `m5-longrun-150y.log`。 |
| M5-T-17 | 通过（D33）：`npm run baseline:m5 -- --output .../m5-performance-baseline.json` exit 0，70.39 s；生成 p50 56.27 ms（min 53.16 / max 96.36）；36 tick 样本 p50 1026.74 ms / p95 1723.91 ms / p99 1726.76 ms / max 1726.76 ms；128 在世高负载 p50 1225.52 ms / p95 1645.22 ms；heap/RSS 峰值、state/events/portable 字节、Node v26.12.1/darwin arm64/Apple M4 x10 均记录；`invariantFailures=0`。**D33 已由 2026-12-15 HST 总监决定记录**：暂定 200 ms 月 tick 目标被 M5 实测基线取代（D33 记录值 p50 1007.22 / p95 1697.71 / p99 1700.27 ms；128 高负载 p50 1279.39 ms；生成 p50 58.27 ms），本次在最终提交单独测得上述数值并记录，tick 优化推迟到下一里程碑并作为残留风险记录在 M5 PR 证据。2026-12-16 总监已确认 D33（PR #5 comment `issuecomment-7794473608`；`DECISIONS.md` 未改）。 |
| M5-T-18 | 2026-12-17 更新：自动化 headed `smoke:m5` + 独立 reviewer 真实浏览器 QA 已通过（2026-12-17，head `7da24b6`）；人工/总监本人试玩未发生，按 2026-12-16 委托由 architect checkpoint 审查裁决（非人工试玩；不声称 Firefox/Camoufox 覆盖；桌面窗口截图由补测 2026-12-17 06:46 HST 的 `cua-desktop-window-app.png` 提供，原锁屏 `cua-*` PNG 仅为历史）。两项 QA 限制已披露（其中仅一项仍未满足：Chromium/CDP 非 Firefox/Camoufox；`computer_use` 桌面窗口截图原锁屏未取得，已由补测 2026-12-17 06:46 HST 的 `cua-desktop-window-app.png` 满足 item 12）与次要观察（重复传记空闲提示 `m5View.ts:382/1968/2014`；移动历史第 4 列裁切/内部横向滚动；移动仪表盘暴露原始内容哈希/版本/seed；教学显示 `剩余 12/12 个月` 但一次推进即完成，可能为 `goal_reached` 路径；UI 不显示合约发行方；部分 PNG 为页面中部/重复）。证据：`artifacts/m5-qa-2026-12-17/headed-smoke/SUMMARY.md`（+36 PNG）、`artifacts/m5-qa-2026-12-17/reviewer-browser/qa-report.md`（+38 PNG、2 快照 JSON）、`docs/M5_PLAYTEST.md` “Checkpoint 门 ①/② 证据（2026-12-17，head 7da24b6 / 证据 commit b140788）”节。历史（2026-12-16 记录）：原状态为未验证（人工/总监待定）：已产出 `docs/M5_PLAYTEST.md` 自动化证据与步骤预期/实际、截图与未覆盖项；人工战役证据与总监反馈尚未发生，不声称通过。2026-12-16 M5-91R 总监指令（PR #5 comment `issuecomment-7794473608`）：F2/F3 不记为总监接受缺口；修复/新 head 推送且 CI 通过后需完成 ① headed `smoke:m5`（`M5_HEADLESS=0` + `CHROME_PATH=.../Google Chrome for Testing`）、② reviewer 真实浏览器 UI QA（含经 UI 到达弟子继承第 1→2 代与 390×844 移动截图，提交 `artifacts/m5-qa-<date>/` 并写入 PR 正文）、③ 新 SHA 上重跑 Claude 计划试玩审查；合并前 ①②③ 全部 PASS，PR #5 保持 OPEN/未合并。**当时 ①②③ 均待定；F1/F4/F5/F7/F8 修复证据均为自动化/脚本证据，自动化证据 ≠ 人工/总监验收**（见 `docs/M5_PLAYTEST.md` 第 12 节）；现 ③ Claude 重跑与 architect checkpoint PR 审查仍待完成。 |
| M5-T-19 | 2026-12-17 更新：① headed `smoke:m5` PASS（19/19 步、525/525 断言、0 失败、0 pageErrors、`observed.environment.headless: false`、世界 `world_be595bbdd948`、seed `m5-campaign-1`、F1 创世合约 `contract_f733e09f90f1` 月 0/rev 1 接受、纯 UI 继承至弟子 `马遥` 死亡月 16、`stagedImportUsed: false`、`createBirthUsed: false`；`artifacts/m5-qa-2026-12-17/headed-smoke/SUMMARY.md` + 36 PNG）与 ② reviewer 真实浏览器 UI QA（卡 `t_34375a38`，主世界 `world_be595bbdd948` 功能 PASS：创世合约 → 训练/旅行/教学弟子马遥 → 避免冲突+切磋 → 沙盒 2500 → 受控死亡 `CONTROLLED_CHARACTER_DIED` 月 6 → `controlled_character_changed` 第1席位持有者 → 马遥 弟子 → 历史 1083 条/55 页/筛选/传记 → 保存 rev 13 → 刷新/重开保持 → 390×844 无文档水平溢出；两项披露限制，其中仅一项仍未满足：Chromium/CDP 非 Firefox/Camoufox；`computer_use` 桌面窗口截图原锁屏未取得，已由补测 2026-12-17 06:46 HST 的 `cua-desktop-window-app.png` 满足 item 12；`artifacts/m5-qa-2026-12-17/reviewer-browser/qa-report.md` + 38 PNG + 2 快照 JSON）已完成，见 `docs/M5_PLAYTEST.md` 新节；① ② done，③ Claude 重跑与 architect checkpoint PR 审查仍待完成。历史（2026-12-16 记录）：自动化引擎 harness 已产出（浏览器截图覆盖第 1 代）；最终门禁待定（F2/F3 按 2026-12-16 总监指令不记为总监接受缺口）：三个固定种子各 3 代、逐代字段（角色/出生死亡/职业/血脉/技术/关系/导师学生/合约/战斗/避免/旅行/领导权/继承/检查点/未覆盖）写入 `campaign-<seed>.json` 与 `.md`；受控链含每代继承至下一位不同角色；`docs/M5_PLAYTEST.md` 第 4 节差异表；在 `e548068` 上完整重跑（起始职业分别选择 4 个职业）。2026-12-16 M5-91R：F2（三代证据非人工/headed）与 F3（经 UI 继承未证明）按总监指令需 ① headed `smoke:m5` ② reviewer 真实浏览器 UI QA（含经 UI 到达弟子继承第 1→2 代与 390×844 移动截图）③ 新 SHA 上重跑 Claude 试玩审查；当时待定，不声称 PASS；F1 已修复无 staging 纯 UI 接受创世 NPC 合约（`docs/M5_PLAYTEST.md` 第 12.3 节）。 |
| M5-T-20 | 通过：`m5-short-1` 经真实 `set_sandbox_settings` 使用 `lifespanScaleBp=2500`（标准 10000）；`npx vitest run tests/unit/m5Sandbox.test.ts --maxWorkers=1 --reporter=verbose` 19/19 通过（含 3 条默认规则回归）；缩短场景记录见 `campaign-m5-short-1.json` 与报告第 5 节。 |
| M5-T-21 | 通过：`smoke:m5` 步骤 10–12（历史浏览/筛选/分页/传记、沙盒 10000→2500、非标准标注、持久化、重开与导入后一致、桌面+390×844 无溢出）；额外截图覆盖 m5-campaign-2/3 历史与标准沙盒、m5-short-1 非标准 2500 沙盒与历史；历史 752/753/81 条、不可用 0 条。 |
| M5-T-22 | 通过：内容测试（`tests/unit/m5Content.test.ts` 等）在全量 Vitest 中通过；72 在世具名角色（D32 计数）/4 家族/6 定居点/4 血脉/15 技术/4 职业；ID 唯一、引用有效、负例原子拒绝；`smoke:m5` 与浏览器截图显示相同计数；manifest/hash 测试固定。 |
| M5-T-23 | 通过：`smoke:m5` 观察到第一忍者集团 第1席位持有者→凌风（继任）与青岚一族变化（第 15–16 月）；三个标准种子各记录多条 `clan_leader_changed`（含受控家族继任与 NPC 家族继任/空缺）与月份/旧新首领；不要求建村。 |

### 持久化记录（`M5-P-01`–`M5-P-10`）

| ID | 记录 | 证据/说明 |
|---|---|---|
| M5-P-01 | 通过（自动化） | `smoke:m5` 步骤 3/14 保存→刷新→重开保持摘要/面板/健康/合约/关系/家族/沙盒/档案/事件流各项；harness 第 1 代真实 `M5EngineService`+IndexedDB 保存/读取/重开保持 11 项（含 canonical hash）。 |
| M5-P-02 | 通过（测试） | 全量 Vitest `tests/persistence/m5Store.test.ts` 覆盖检查点/隔离（quarantine）恢复、不覆盖损坏源、无部分提交 revision；日志 `m5-full-check-final.log`。 |
| M5-P-03 | 通过（测试） | 全量 Vitest `tests/persistence/m5Archive.test.ts`/`m5Store.test.ts` 覆盖 checksum 不符、截断 JSON、版本不符、非法引用等原子拒绝且不写现有存档。 |
| M5-P-04 | 通过（测试） | 持久化测试覆盖 8,388,608 B 接受与 8,388,609 B 拒绝（`EXPORT_TOO_LARGE`/等价）、无部分输出；战役后期完整历史超过 8 MiB 时按设计不可便携导出（未在浏览器执行后期导出，报告第 7.2 节说明）。2026-12-16 M5-91R：完整历史导出在战役约第 70–100 月后超过 8 MiB（PR 自身数字）仍为已披露缺口，等待总监决定；拒绝设计测试通过不等于玩家可在战役早期持续导出（见 `docs/M5_PLAYTEST.md` 第 12.1 节）。 |
| M5-P-05 | 通过（测试） | 全量 Vitest `tests/persistence/m5Migration.test.ts`/`m5Store.test.ts` 覆盖 M4→M5、M3→M5、M2→M5、M1→M5、M0→M5 链、源字节/历史/身份保留、幂等与源变化冲突且不写入、冻结读取器继续拒绝新格式；日志 `m5-full-check-final.log`。 |
| M5-P-06 | 通过（自动化） | `smoke:m5` 步骤 15 导出（2,161,286 B）→全新存储分区导入→重开一致；harness 第 1 代导出（字节与 sha256 记录）→全新 fake IndexedDB 存储导入→重开 11 项对照一致。 |
| M5-P-07 | **通过**（F4） | `smoke:m5` 步骤 17（真实 Web Locks）：同一世界第二标签页为只读（`data-lock=locked`、只读原因、写入/推进/保存/导入控件禁用并拒绝导入，revision 25→25），第一标签页保持 lock owner 并推进 revision 25→26；`tests/app/m5Lock.test.ts` 覆盖 Web Locks 不可用只读、不同世界独立锁、释放/重新取得、命令/保存/导入守卫；`smoke:browser` 验证 M2/M3 既有入口；分支/fork 属 M8（不适用）。 |
| M5-P-08 | 通过（测试） | 全量 Vitest 覆盖 M5 严格验证、计数器/预算/事件 ID/格式边界/容量由完整历史重建比对，以及冻结 M2/M3/M4 读取器拒绝 schema 7 / v5；第 1 代与逐代结束 `validateM5HistoryAgainstState` 通过（`campaign-*.json`）；150 年 3 种子最终完整历史校验经 F2 修复后通过（见 M5-T-16）。 |
| M5-P-09 | 不适用（原因） | 缺失 mod 在当前 M5 不适用：mod 加载器/声明式规则属 M8/M9 延期范围，不计为通过。 |
| M5-P-10 | 通过 | `smoke:m5` 步骤 12 沙盒 10000→2500、刷新/导入后保持；harness 往返含 `sandbox` 对照（`m5-short-1` 为 2500）；默认规则回归 19/19 通过（日志 `m5-default-lifespan-regression.log`）。 |

### 前两次尝试阻塞项与处置（已解决）

- `M5-T-01` / `M5-T-15`：首次尝试在 macOS 上失败于 `tools/m4-browser-smoke.mts` 键盘选择（`Keyboard selection failed for m4-mode: hostile`）。F1（`c36aa10`，仅该工具文件）增加受守卫的 `selectOption` 回退并保留原键盘路径/选项唯一性/焦点/`inputValue()` 断言；重跑 `npm run check` 通过。
- M5-AC-10：首次尝试未实现起始职业选择。F3（`ad31473`）实现正常入口选择 4 个初始职业（默认无、字节等价）；重跑 `smoke:m5` 选择并持久化学者，单元/集成/UI 测试覆盖 4 职业。
- M5-P-07：首次尝试未接入 M5 单写锁。F4（`cd7cfd7`）接入既有 `createWorldLock`/`navigator.locks`；重跑 `smoke:m5` 步骤 17 与 `tests/app/m5Lock.test.ts` 通过。
- `M5-T-16`：首次尝试 150 年 3 种子均完成 1800 月但最终 `validateM5HistoryAgainstState` 在约 30.5–30.8 万事件抛出 `Maximum call stack size exceeded`（exit 1）。F2（`f9e322e`）将 `m5Archive.ts` 的最大月扫描改为迭代；重跑 exit 0，3/3 `completed`，0 invariant/command 错误。
- 性能暂定目标：D33（`4d67b71`）记录总监决定，200 ms 月 tick 暂定目标被 M5 实测基线取代，优化推迟到下一里程碑并作为残留风险。`docs/M5_TEST_PLAN.md` 的 M5-T-02 33 条决定与 D33 节已由该卡更新，本记录不修改验收标准/范围/门槛文本。
- 第二次尝试在 `b41c89c` 上发现 `npx vitest run tests/tools/docsInventory.test.ts` 确定性失败（fixture 32 条决定 vs `tools/check-docs.ts` 33 条）。F5 `e548068`（单文件 `tests/tools/docsInventory.test.ts`，+2/−2）更新 fixture 与断言为 33；最终 `npm run check` 通过。

**当前无未解决阻塞项。** 人工/总监本人试玩（M5-T-18）未发生；2026-12-17 更新：门 ① headed `smoke:m5` = PASS 与门 ② 独立 reviewer 真实浏览器 UI QA = 功能 PASS（两项披露限制，其中仅一项仍未满足：非 Firefox/Camoufox 跨引擎覆盖；桌面窗口截图已由补测 2026-12-17 06:46 HST 的 `cua-desktop-window-app.png` 满足 item 12）已完成，门 ③ Claude 重跑与 architect checkpoint PR 审查仍待完成；检查点接受按 2026-12-16 委托由 architect checkpoint 审查裁决，总监只接收已完成产品（见 `docs/M5_PLAYTEST.md` 新节）。本节不声称总监接受 M5。

### 2026-12-16 F1 修复补充记录（M5-91F1-C）

- 目标：修复 `docs/M5_PLAYTEST.md` 第 11 节记录的 F1（纯 UI 自然世界受控角色死亡后无继承人进入观察者模式），按已批准契约让后代 > 血亲 > 社会子女 > 弟子（`completedTeachings`）继承；不新增出生控件、不改寿命/死亡/教学/内容规则。
- 根因（真实复现，基线 `327b2dc`）：(b) 弟子同期死亡重叠 + 引擎 focus/事件顺序与 `applyDeath` 静默清空缺陷 + 检查器/UI 仅显示子女；`docs/M5_PLAYTEST.md` §11.1 记录事件 ID/状态。
- 修复：`rankPoliticsSuccessionHeirs` + `selectPoliticsSuccessionHeir` 统一排序；月度/战斗死亡路径同月写入 controlled/focus，事件顺序 `character_died` → `controlled_character_changed` → `legacy_focus_changed`；`character_inspector.succession.successors`；`m5-successor-ranking` UI 行与新本地化键；`afterCharacterDied` 可选默认关闭 focus 覆盖保持 M2/M3/M4 frozen streams 不变。
- 属性测试：`tests/unit/m5Succession.test.ts`（月度独立 oracle 32 runs seed 20261217，覆盖 disciples-only/descendants/blood/social/mixed/no-heir/同月排除/已故排除计数均 >0；战斗 focus 24 runs seed 20261218；确定性；F1 与无继承人聚焦回归）；先红后绿：基线 stash `src` 后运行 7 failed/1 passed（仅确定性测试在基线即通过），修复后通过。另加 `politicsMonthly.test.ts` 有序候选导出、worker inspector/roster 切换、`m5Ui.test.ts` 标签/首选/无继承人原因测试。
- 证据：`npm run smoke:m5`（19/19 步、523/523 断言、0 失败、0 pageErrors、36 截图，日志 `m5-smoke-m5.log`）步骤 18–19 纯 UI（教学选择马遥 → `m5-successor-ranking` 弟子/首选 → 自然死亡 `CONTROLLED_CHARACTER_DIED` → 马遥受控、事件/面板刷新、继承人训练）；`artifacts/m5-manual-playtest-2026-12-16/` headed 复测（第 5 月教学/继承顺位，第 6 月受控死亡 → 马遥受控，历史 1,078 条，20 张桌面/390×844 截图，`errors=[]`）；精确聚焦 Vitest 12 文件 / 115 通过（202.44 s）；`npm run check` exit 0（docs:check 37 md/33 decisions、typecheck、lint、Vitest 101 文件 / 1176 测试 470.91 s、build 146 模块、smoke:headless、smoke:m4 全部通过，记录在 `docs/M5_PLAYTEST.md` §11.3 与交接元数据）。
- 未修复缺口（out of scope）：F2 界面逐月推进成本（本次 1.6/2.9/4.3/5.9/7.5/9.1 s，仍随档案增长）；F3 纯 UI 契约不可创建/接受。缩寿 UI 复测仅到第 2 代（1 次继承）；战斗路径受控角色死亡在冻结 M4 命令面不可触发，已在 `docs/M5_PLAYTEST.md` §11.7 披露。人工/总监验收当时仍待定（2026-12-17 更新：人工试玩未发生，checkpoint 接受按 2026-12-16 委托由 architect 审查裁决，见文末）。

### 2026-12-16 M5-91R：Claude PR 试玩审查（changes requested @ 327b2dc）处置记录

本节追加记录 M5-91R 对 Claude PR #5 试玩审查（`artifacts/pr-playtest/PR-5-327b2dc5e10a/REPORT.md`）F1–F8 的修复提交、2026-12-16 总监指令与 M5-T-18 状态；不改写上文验收标准、范围、门槛、提案假设或冻结边界。完整证据行、可见字符串与命令输出见 `docs/M5_PLAYTEST.md` 第 12 节；**全部仍为自动化/脚本证据，人工/总监试玩验收尚未发生，M5-T-18 仍为未验证，M5 尚未被接受。**（2026-12-17 更新：门 ① headed `smoke:m5` = PASS、门 ② 独立 reviewer 真实浏览器 UI QA = 功能 PASS（两项披露限制，其中仅一项仍未满足：非 Firefox/Camoufox 跨引擎覆盖；桌面窗口截图已由补测满足 item 12）已完成；门 ③ Claude 重跑与 architect checkpoint PR 审查仍待完成；人工/总监本人试玩未发生，按 2026-12-16 委托由 architect checkpoint 审查裁决；M5-T-18 状态见文末与 `docs/M5_PLAYTEST.md` 新节。）

- **总监指令（2026-12-16，Manager 在 PR #5 comment `issuecomment-7794473608` 转达）**：D33 已由总监确认（`DECISIONS.md` 不修改，仍为 33 条决定）；F7 判定收紧（`tools/m4-browser-smoke.mts` `chooseByKeyboard` `selectOption` 回退仅限 `darwin`，非 macOS 保留严格键盘断言；PR 正文披露由 Manager 负责）；F2/F3 不记为总监接受的缺口——修复/新 head 推送且 CI 通过后需 ① Manager headed `smoke:m5`（`M5_HEADLESS=0` + `CHROME_PATH=.../Google Chrome for Testing`）、② reviewer 真实浏览器 UI QA（Camoufox `browser_exec` + `computer_use`，实际经 UI 到达弟子继承第 1→2 代并补 390×844 移动截图，提交 `artifacts/m5-qa-<date>/` 并写入 PR 正文）、③ 新 SHA 上重跑 Claude 计划试玩审查；合并前 ①②③ 全部 PASS，PR #5 保持 OPEN/未合并（2026-12-16 时 ①②③ 均待定；2026-12-17 更新：① ② 已完成，③ 与 architect checkpoint PR 审查仍待完成）；完整历史导出在战役约第 70–100 月后超过 8 MiB 仍为已披露缺口，等待总监决定。

| Finding | 修复卡/评审 | 提交（分支，base `ea645d1`） | 处置与精确证据摘要 |
|---|---|---|---|
| F1 High | `t_66d1f5d3` / `t_f9f1c3a7`（approved）；设计卡 `t_202fa9ba`（`ad95db2`，architect 批准） | `6b43a8a03082e6174ee84968115ce2b02ab39d82` `wt/t_66d1f5d3` | 新世界创建时由非受控官职 NPC 发行 1 份 `reach_province` 创世合约；`smoke:m5` 步骤 8–9 在正常新建世界无导入/无 staging/无发行方改写接受（`contract_f733e09f90f1`，`source: fresh-world-genesis-offer`，`stagedImport: false`，`stagedIssuerRewrite: false`，月 0 rev 1）；`smoke:m5` exit 0（19/19 步、524/524 断言、0 pageErrors、36 截图，日志 `artifacts/m5-playtest-2026-12-16/m5-smoke-m5.log`）；属性测试 `tests/integration/m5GenesisOffer.test.ts`（seed 20261216，25 runs；基线 RED counterexample `["!", null]`，`expected [] to have a length of 1 but got +0`）；定向 Vitest 9 文件/162 测试；`npm run check` exit 0（102 文件/1183 测试）。 |
| F2 High | —（未修复；按总监指令补证） | — | 不记为总监接受缺口；2026-12-17 更新：① headed `smoke:m5` = PASS（head `7da24b6`，19/19 步、525/525 断言、0 失败、0 pageErrors、`headless: false`）与 ② reviewer 真实浏览器 UI QA = 功能 PASS（卡 `t_34375a38`；两项披露限制：其中仅一项仍未满足（Chromium/CDP 非 Firefox/Camoufox）；`computer_use` 桌面窗口截图原锁屏未取得，已由补测 2026-12-17 06:46 HST 的 `cua-desktop-window-app.png` 满足 item 12）已完成；③ Claude 重跑与 architect checkpoint PR 审查仍待完成。自动化引擎 harness 证据保留但不等于人工试玩（2026-12-16 记录中的「均待定」保留为历史）。 |
| F3 Medium | —（未修复；按总监指令补证） | — | 不记为总监接受缺口；② 需 reviewer 真实浏览器经 UI 到达弟子继承第 1→2 代；2026-12-17 更新：卡 `t_34375a38` 经真实 UI 完成（月 6 受控死亡 `CONTROLLED_CHARACTER_DIED` → `controlled_character_changed` 第1席位持有者 → 弟子 马遥，纯 UI 无 staging/`create_birth`；功能 PASS（两项披露限制，其中仅一项仍未满足：非 Firefox/Camoufox 跨引擎覆盖；桌面窗口截图已由补测 2026-12-17 06:46 HST 的 `cua-desktop-window-app.png` 满足 item 12）；证据 `artifacts/m5-qa-2026-12-17/reviewer-browser/qa-report.md` 与 `docs/M5_PLAYTEST.md` 新节）；③ 与 architect checkpoint PR 审查仍待完成。 |
| F4 Medium | `t_c1dd7c72` / `t_7484eb8b`（approved） | `54a31d955ec909bcd37fb763988ef373353af68a` `wt/t_c1dd7c72` | 取景修复（`CaptureFocus` 仅步骤 6/7/8/9/10/11/16；步骤 8/9 语义与 18/19 不变），50 张 PNG 与日志刷新；390×844 实际显示历史表（step 10 row 535 匹配 1 条/档案 911；step 16 rows #1088…#1081；c2 752 / c3 753 / s 81）、传记（step 11 / manual 05 白羽 / step 16）、战斗面板（smoke 06 / manual 04 / c2/c3 05）、合约选择器（08/09）、教学+家族（07 / manual 03）；`smoke:m5` exit 0（19/19 步、523/523 断言、0 pageErrors）；headed `playtest.mts` exit 0（`errors=[]`，44 JSONL 行）；`campaign-browser-shots.mts` exit 0（16/16/6 张，0 错误）；`m5BrowserSmoke` 2/2；§6 引用已更新。未重拍：无套件跳过；manual 无合约交互故合约仅 smoke 08/09；short 无战斗故战役战斗仅 c2/c3；15 张未列步骤 PNG 未逐张 OCR。 |
| F5 Medium | `t_571f19cf` / `t_79f6c540`（approved） | `2514f6077e122314425fe6fe7968783b3c11f8fc` `wt/t_571f19cf` | 共享 roster-aware `m5CharacterName`/`m5CharacterNameById`；同名基础名加 `characterId` 最短唯一后缀（≥6 字符）：`凌风（30f576）`/`凌风（ca7c47）`；唯一名不变；所有 M5 角色名渲染点统一走 helper；属性测试 `tests/app/m5CharacterNames.test.ts`（seed 20261216，200 runs；基线 3/3 失败 counterexample `['  ', '! ', '" ']` → 2 标签/3 记录）；真实 `m5View` UI 回归 `tests/app/m5HistoryUi.test.ts`；`smoke:m5` 观察到 `凌风（70c345）`；定向 6 文件/56 测试；`npm test` 102 文件/1180 测试。 |
| F6 Medium | —（Manager 负责 PR 正文） | — | PR 正文仍描述旧 head `78df208`；Manager 负责更新与披露 F7 改动及 ①②③ 证据；本卡不改 PR 正文，不声称其已更新。 |
| F7 Medium | `t_7d15a56c` / `t_5599aab5`（approved） | `6d3bb4a957c520db3fb23d987497bdf476eb5cd3` `wt/t_7d15a56c` | 仅 `tools/m4-browser-smoke.mts`（+8/−4）：`chooseByKeyboard` 失败分支先 `assert(process.platform === 'darwin', ...)` 再 `selectOption`；非 darwin 抛错，darwin 原行为不变；`smoke:m4`（darwin）exit 0（六条 M4 PASS 行，含 natural 2v2 `m4-natural-squad-ui-1797480711093`）；`npm test` 101 文件/1176 测试；属性测试不适用（OS/原生 `<select>` 自动化工具怪癖）；非 darwin 严格路径本地未执行，由 ubuntu-latest CI 覆盖；PR 正文披露待 Manager。 |
| F8 Low–Med | `t_19c07ec0` / `t_fa6b6bf3`（approved） | `0369a48cf55873d76e66141990f1dce6a640838b` `wt/t_19c07ec0` | ① CSS `padding-left` 1.1rem→2.25rem（live 390×844 DOM 36px、无溢出、1./2./3. 与 11./12. 可见）；② 原始标识符本地化（`lifespanScaleBp`→寿命倍率、`set_sandbox_settings`→沙盒设置命令、contract/cmd/world 原始 id 从可见文本移除并保留 `data-*`、`返回 M2`→返回主菜单）；③ 新世界 `world_upgraded targetOrigin=new` → 世界创建（真实迁移保留 世界升级 + 来源世界已迁移）；④ Orchestrator 决定 `ageMonths < 12` 六动作禁用 + `m5.reason.infant`，属性测试 `tests/unit/m5InfantAvailability.property.test.ts`（seed 20261216，300 runs，0..120；RED counterexample `[0]`），引擎层无婴儿拒绝为有意（残留）；⑤ 重复下带为无头 Chromium 采集伪影（PNG 字节一致重复带 vs live 0 定位元素/无重复），非 CSS 重叠，根因留 F4/orchestrator。定向 5 文件/64 测试、tests/app 12 文件/144 测试、`npm test`（评审者 102 文件/1182 测试）、`smoke:m5` 523/523 通过。 |

**当前仍待完成/未验证（2026-12-17 更新）**：门 ① headed `smoke:m5` 已完成 = PASS（2026-12-17，head `7da24b6`，19/19 步、525/525 断言、0 失败、0 pageErrors、`observed.environment.headless: false`；证据 `artifacts/m5-qa-2026-12-17/headed-smoke/SUMMARY.md` + 36 张 PNG）；门 ② 独立 reviewer 真实浏览器 UI QA（卡 `t_34375a38`）已完成 = 功能 PASS，附两项已披露工具限制（其中仅一项仍未满足：Chromium/CDP 非 Firefox/Camoufox；`computer_use` 桌面窗口截图原锁屏未取得，已由补测 2026-12-17 06:46 HST 的 `cua-desktop-window-app.png` 满足 item 12；原锁屏 `cua-*` PNG 仅为历史）与次要观察（证据 `artifacts/m5-qa-2026-12-17/reviewer-browser/qa-report.md` + 38 张 PNG + 2 快照 JSON；详见 `docs/M5_PLAYTEST.md` “Checkpoint 门 ①/② 证据（2026-12-17，head 7da24b6 / 证据 commit b140788）”节）；门 ③ Claude 审查重跑与 architect checkpoint PR 审查仍待完成；人工/总监本人试玩（M5-T-18）未发生、未声称发生，按 2026-12-16 委托由 architect checkpoint 审查裁决（总监只接收已完成产品）；完整历史导出 >8 MiB 缺口仍开放等待决定；最终整合 head 的合并、CI 与 08/09 重取由整合卡 `t_ff9af35a` 负责；F1 步骤 8/9 截图取景缺口与 F1/F4 `tools/m5-browser-smoke.mts` 合并冲突需整合时解决；`smoke:m5` 最终合并计数以整合重跑为准。上文 2026-12-16 记录中的「待定」均为当时状态，保留为历史。
