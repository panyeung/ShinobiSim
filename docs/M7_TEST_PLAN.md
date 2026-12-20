# M7 验收测试计划

Status：**M7 设计与本计划由 architect 于 2026-12-18 记录（卡 `t_9adaa072`，基线 main `ca1fcc8`，M6 已合并 PR #7）；2026-12-16 总监委托下 architect 记录即批准，不等总监。本文件是验收计划，不是实现，也不是验收证据。** 设计依据见 [M7_DESIGN.md](M7_DESIGN.md)；阶段范围见 [ROADMAP.md](../ROADMAP.md)；项目状态见 [STATUS.md](../STATUS.md)。结构沿用 [M6_TEST_PLAN.md](M6_TEST_PLAN.md)，机械层按 [M5_5_V2_DESIGN.md](M5_5_V2_DESIGN.md)，v3 流程按 skill `kanban-dev-pipeline` 的「Hermes 开发流程 v2」「v3 定稿增补（2026-12-18）」「Checkpoint 二审」。

M7 验收门（`ROADMAP.md` M7 行原文）：

> Persistent provenance and autonomous supernatural actors; bounded power escalation

范围行（同一行）：Ruins, artifacts, creatures, contracts, spiritual realms and rare breakthroughs。**注意命名**：本计划与设计、代码、UI 一律把 M7 超自然「contracts」写作 **pacts**（`pactId`/`pact_*`）；M3 的经济合约仍叫 contracts（`contractId`）。验收记录不得混用。

独立审查者不得是 M7 实现者（`TESTING.md`、D31）。记录确切 commit、环境、命令、种子、结果、工件与已知限制。每个测试行最终必须是 **passed**、**not applicable（附原因）** 或 **unverified**。本文件撰写时 M7 实现尚未开始：下表「状态」列一律为 `planned`（设计时原文）；凡命令列带 **[新]** 的脚本/键在 `package.json` 里尚不存在，由所列 owner 卡添加（M6 的设计计划同样在实现前无这些脚本，实现后由 C 卡回填真实结果——M7 由 C16 验收卡与 C17 集成卡在验收时回填，**本卡不手写通过行**）。

## 必须保留的回归与冻结边界

- M0–M6 的全部单元、集成、属性、确定性、持久化、worker、应用/浏览器回归继续运行并保持绿：当前 `tests/**/*.test.ts` 共 162 个文件（architect 2026-12-18 @ `ca1fcc8` 实际统计 `find tests -name '*.test.ts' | wc -l`）；M7 只增不删，既有断言不得为通过 M7 而削弱或跳过；`npm run check`（`docs:check`→`typecheck`→`lint`→`test`→`build`→`smoke:headless`→`smoke:m4`，`package.json:37`）每张卡与里程碑底线。
- 冻结契约不变：M2 schema 4、M3 schema 5、M4 schema 6、M5 schema 7（engine `0.7.0`、event format `5`、content pack `shinobi-m5@1.0.0`、durable/portable `4`）、**M6 schema 8**（engine `0.8.0`、event format `6`、content pack `shinobi-m6@1.0.0`、durable/portable `5`、outer `1`、IndexedDB `shinobi-chronicles-m6`）及其各自独立验证器、迁移器、读取器、`m5Engine.ts`/`m6Engine.ts`、`m6Types.ts`/`m6State.ts`/`m6Content.ts`；M7 不改写它们，冻结读取器必须拒绝 M7 格式（M7-P-08）。D01–D35 不变，新增 D36、D37、D38、D39（设计 §8）；512/128 容量（D32）不变；currency 总量 144 与 `Σ population + casualtiesTotal = 6,000` 不变；S1–S6/P1–P8 冻结 ID 与初始经济不变。
- M5.5/M6 机械层继续生效：层边界 lint、`Math.random`/时钟/seed 绕过禁令、死代码检查、M5 三份与 M6 三份 golden（共 6 份快照：`golden-run-public-24m`、`-lineage-staged`、`-natural-3gen`、`-m6-public-24m`、`-m6-staged-war-36m`、`-m6-natural-emergence-120m`，字节不变）、`m3/m4/m5/m6` 兼容 fixture、`mutation:report`（base）与 `mutation:report:m6`（MUT-20..27，杀率门槛 0.8）、`evidence:manifest`、`gate:merge`、PAUSE 开关。
- M6 已披露但未关闭的缺口不得被 M7 声称关闭：M6 GUI 桌面窗口 `computer_use` 子项仍 NOT MET（锁屏 capability blocker，解锁后走 Q0 单项补测卡）；8 MiB 全历史导出缺口（设计 R3）；自然场景 NPC 战争/失传稀少（暂存夹具保证）；无人工/总监试玩；非 Chromium/触屏/离线/屏幕阅读器；worker now=0；M4 自然 fresh-world 3v3 与 1,169/1,200 包络可达性；M1 移动/离线/屏幕阅读器缺口。

## M7 范围与非目标

范围：设计 §1.1 逐项（4 处遗迹、8 个唯一文物蓝图与 provenance、4 只 AI-only 生物、4 类 pact 与什一税/违约、4 个灵界（单访客隔离）、3 条稀有突破路径与有界 escalation；7 条公共命令、6 个查询、24 类月度预算、23 个新事件类型、schema 9 / engine `0.9.0` / format 7；R1 的 `monthCore` 提升；v3 流程 P0–P3 与 M7 机械层）。

非目标（不得因本计划被实现或验收）：永生/不老/不死、indefinite transcendence、advanced realms、多访客/独立 tick 时间线；生物可玩/繁衍/驯服骑乘/生物间战斗/调用 M4 战术 resolver 的生物战/疫病；文物锻造、复制、伪造、鉴定、新增装备栏或属性重算公式；M3 经济合约语义改动；任何 currency 新增来源或销毁；新资源、大规模战争、外交联盟、制造链、贸易价格；修复 8 MiB 导出；M8（历史起点/快照/分支/Legends Mode/分享）与 M9（声明式规则/mod 管理器/可视化编辑器/total conversions）全部内容。`knowledge-12` 只被 `path-forbidden-insight` 只读消费，不给它加经济/制度效果。

## 验收项目（Acceptance criteria）

门槛列：G1 = Persistent provenance，G2 = Autonomous supernatural actors，G3 = Bounded power escalation，R = ROADMAP M7 范围行条款，B = 里程碑通用要求（TESTING.md/D31）。

| ID | 验收标准 | 门槛 | 规格来源 | 测试行 | 证据 |
|---|---|---|---|---|---|
| M7-AC-01 | 文物 provenance 完整且跨存档保持：任意命令/推进序列后每 `artifactId` 唯一、holder 唯一、provenance 首条 `kind==='recorded'` 且 `fromRef={kind:'none'}`、相邻条 `toRef === 下一条.fromRef`、holder === 末条 `toRef`、同蓝图绝不出现第二实例；保存→刷新→重开与导出→导入后 provenance 与 `hashM7WorldState` 逐字节一致。 | G1 | 设计 §1.2、§3.3、I-04 | M7-T-06、M7-P-01、M7-P-06 | 属性测试 + 持久化 round-trip 输出 |
| M7-AC-02 | 每次文物出现/转移可追溯：`artifact_recorded.origin ∈ {initial, ruin_loot, realm_blessing}` 且来源与内容表一致（初始 4 件在 4 处遗迹、掉落 2 件只在各自遗迹、馈赠 2 件只在各自领域）；`artifact_moved.reason ∈ {inherited, gifted, lost}` 且可追溯（`inherited`/`lost` 源在当月死亡名单）；`artifact_destroyed` 仅发生在遗迹坍塌。 | G1 | 设计 §3.3、§6.1 | M7-T-06、M7-T-24、M7-T-30 | 属性测试 + 场景 S-B/S-E 报告 |
| M7-AC-03 | 遗迹与遗物守恒：恰 4 处遗迹（省互异、与种子一一对应）；每处探索计数 ≤6；每蓝图掉落 ≤1；坍塌后 `remainingRelicBlueprintId === null` 且其持有文物 destroyed；`open` 且 120 月未探索坍塌；`depleted` 条件成立。 | G1, R | 设计 §3.2、I-03 | M7-T-06、M7-T-19、M7-T-30 | 属性测试 + 场景 S-B 报告 |
| M7-AC-04 | 死亡月清理：持有文物的角色死亡后同月完成继承（M5 继任排序口径）或无继承人时 `artifact_moved(lost)` + holder `none`；月末不存在 holder 为已故角色的文物；`destroyed` 不可复活；`lost` 后 M7 无再获取路径。 | G1, B | 设计 §3.3、§5.3、I-04/I-16 | M7-T-06、M7-T-09、M7-T-30 | 属性测试（任意序列末态 I-16） |
| M7-AC-05 | 生物自主行动：无玩家命令的 120 月场景中每月 M7-2 执行；3 个门种子中 ≥2 个出现 `creature_goal_changed` 与至少 1 次 `creature_encounter_resolved`（`hunt` 同省活人），每个种子 ≥1 次目标切换；4 条生物记录数恒为 4。 | G2 | 设计 §1.2、§3.4 | M7-T-19、M7-T-06 | S-A 报告（`artifacts/m7-scenarios/natural-emergence/`）+ 属性测试 |
| M7-AC-06 | 生物生命周期与交互边界：`creature_died` 仅来自 `confront_creature` 的 `slay` 成功；死体无 goals/obligations；`speciesId` 可灭绝且不复生；遭遇只改 `vitality`（`max(1, −300)`）与目标/记忆；不改 M4 resolver、不改属性/技能/人口/账本。 | G2, R | 设计 §3.4、I-08 | M7-T-06、M7-T-11、M7-T-30 | 属性测试 + 场景 S-B |
| M7-AC-07 | Pacts 是关系不是免费力量：每个活跃 pact 有 1≤titheAmount≤4 的 food/materials 税且伙伴当月具 `account.spend` 权限；每月足额税产生对应 `consumption` 账本（Σ 等于各 pact tithe 之和），余额不足不做部分扣款而是短缺/违约；违约即 `breachCount+1` 且授予停效；3 次违约、到期、伙伴死亡三终态正确并移出 `pacts[]`；每角色 ≤1、每生物 ≤2、每 patron ≤2；NPC 可自主缔结（S-A 3 门种子 ≥1 次 `pact_formed` trigger npc）。 | G2, R | 设计 §3.5、I-06、I-11/I-12 | M7-T-06、M7-T-12、M7-T-21、M7-T-30 | 属性测试 + 场景 S-C 报告 |
| M7-AC-08 | 灵界隔离与时间：全域至多 1 访客；访客 `locationId === realm.realmLocationId` 且无活跃活动/未结合约；不存在第二个角色处于 realm location；无合约/活动/goal 引用 realm location；`monthsInside` 随世界月 +1；陷阱期 `leave_realm` 以 `REALM_TRAPPED` 拒绝；≤12 月 `timeout`、3 次失败 `ejected`、访客死亡 `visitor_died` 强制退出并还原 gate 省；`wardBroken` 才 `open`；3 次试炼成功赠隐藏文物至多一次（每领域）。 | G2, R | 设计 §3.6、I-07 | M7-T-06、M7-T-13、M7-T-22、M7-P-01 | 属性测试 + 场景 S-D 报告 |
| M7-AC-09 | 遗迹命令：`explore_ruin` 的权限/前提/拒绝码（`RUIN_*`、`NOT_AT_RUIN_PROVINCE`、`CHARACTER_UNAVAILABLE`、`INVALID_APPROACH`）封闭；阈值结算符合 §3.2（loot/lore/open/ward_strike 与 `bold` 右移 500）；`ward_strike` 恰扣 250；每命令 ≤3 事件。 | R | 设计 §3.2、§5.1 | M7-T-08、M7-T-06、M7-T-19 | 单元属性 + 命令矩阵测试 |
| M7-AC-10 | 文物规则：8 蓝图 band/capability 内容值固定（300/600、5 能力枚举）；每在世角色 intact 文物 ≤3；`transfer_artifact` 仅当前 holder 本人可为，目标在世/非领域内/持有 ≤2；band/capability 不来自实例字段。 | R, G3 | 设计 §3.3、§5.1、I-05 | M7-T-08、M7-T-06 | 单元属性 + 命令矩阵 |
| M7-AC-11 | 生物规则：4 物种栖地/`mightBP` 与 `m7_init` 落位；5 种 goalKind 封闭与目标匹配；`confront_creature` 成功率公式与夹取（1,000..9,000）；失败 vitality −300 且生物 `hunt` 目标锁定 actor；成功 `drive_off` 记忆 `driven_off` + 3 月冷却。 | R | 设计 §3.4、§5.1 | M7-T-08、M7-T-11、M7-T-06 | 单元属性 + 命令矩阵 + D39 回归：`tests/unit/supernatural/creatures.property.test.ts`「selects guard > hoard > seek_pact > hunt > wander with lowest stable ids and no order dependence」「selects seek_pact over an available hunt target without drawing RNG, while cooldown only blocks hunt」、`tests/unit/supernatural/creatures.test.ts`「prefers seek_pact over hunt when a pact candidate exists even though a hunt target is available」「keeps an unexpired seek_pact target even after candidates vanish and a ruin or hunt target appears」、`tests/integration/m7CreaturePactPriority.test.ts`「M7-2 itself selects seek_pact and M7-3 forms a creature-patron NPC pact in the same month through the real engine month」「rejects seek_pact when pact eligibility gates fail even though a hunt target exists (constructed monthly evidence)」 |
| M7-AC-12 | Pacts 规则：4 类 patron/kind 匹配、期限 24/12/12/6、税 food 2 / materials 2 / food 1 / materials 3、授予 400 仅 `breachCount===0`；`offer_pact`/`break_pact` 全部拒绝码（`PACT_*`、`PATRON_UNAVAILABLE`、`NO_DEBIT_AUTHORITY`、`NOT_PACT_PARTNER`、`CHARACTER_UNAVAILABLE`）；`offer_pact` 无 `termMonths` 字段（strict 拒绝多余键）。 | R | 设计 §3.5、§5.1 | M7-T-08、M7-T-12、M7-T-06 | 单元属性 + 命令矩阵 |
| M7-AC-13 | 灵界规则：4 领域与 gate 遗迹绑定；入口扣 materials 4（`consumption`，无权限 `NO_DEBIT_AUTHORITY`、不足 `INSUFFICIENT_STOCK`）；`trialPasses`/`fails`/`trapMonths` 抽取规则与 `M7_REALM_TRIAL_BP`/`M7_REALM_TRAP_BP` 旋钮；隐藏文物 2 个领域各至多一次；其余 2 领域 `hiddenRelicBlueprintId === null`。 | R | 设计 §3.6、§5.1 | M7-T-08、M7-T-13、M7-T-22 | 单元属性 + S-D 报告 |
| M7-AC-14 | 稀有突破率与资格：3 路径前置精确（`path-spirit-awakening` 持 intact `insight` 文物；`path-beast-bond` 活跃 `beast_bond` pact 伙伴；`path-forbidden-insight` `knowledge-12` status `known` 且角色是其载体）；全月全局 `breakthrough_achieved` ≤1；`awakened[]` lifetime ≤6、每角色 ≤1；不可继承（子代初态无记录）。 | G3 | 设计 §3.7、§1.2、I-09/I-10 | M7-T-06、M7-T-14、M7-T-23 | 属性测试 + S-E 报告 |
| M7-AC-15 | 派生升级上界：任意序列后每在世角色 `escalationTotalBP ≤ 2,800`、无 `active && wearMonths<60` awakened 记录者 `≤ 2,200`；公式只由 awakened 有效加成 + intact 持有文物 band + 有效 pact 授予构成；每角色文物 ≤3、活跃 pact ≤1。 | G3 | 设计 §3.7、§4.2 I-11、D38 | M7-T-06、M7-T-14、M7-T-23 | 属性测试 + 分布报告 |
| M7-AC-16 | 衰减与寿命：`breakthrough_weakened` 在 `wearMonths === 60`（`effectiveTierBonusBP` 变 0）；`breakthrough_ended(aged)` 在 `wearMonths ≥ 120`；死亡月 `breakthrough_ended(deceased)`；`ended` 不可回到 `active`、不可再觉醒；ended 后该角色 escalation ≤ 2,200。 | G3 | 设计 §3.7、I-09/I-10 | M7-T-06、M7-T-14、M7-T-23 | 属性测试 + S-E 报告 |
| M7-AC-17 | 多种子有界分布：5 种子 × 120 月自然场景报告每世界最大 `escalationTotalBP`、awakened 出现月与计数（≤6，且披露实际值）、按世代统计不呈单调上升（若上升须有 ended/死亡解释行）；同时报告遗迹探索/掉落、生物遭遇/死亡、pact 形成/违约/结束分布；与 M6 基线无关计数器（population/currency/知识）保持守恒。 | G3, B | 设计 §1.2、§11 | M7-T-19、M7-T-14 | `artifacts/m7-scenarios/natural-emergence/report.md` |
| M7-AC-18 | 阶段顺序与前缀一致：M5 冻结阶段与 M6 civics 阶段原样（同一调用）；`monthCore` 的 M7/M6 前缀对照（同种子 M6 世界与 M7 世界，滤 M7/M6 类后 M5 及更早事件逐字节一致、M6 类事件序列一致，动态月数 ≥4）；M7 阶段追加在 M6 civics 之后、计数前；`M7MonthFailure` 整月原子拒绝（状态不可变）。 | B | 设计 §2.4、§5.2 | M7-T-05、M7-T-06 | `tests/integration/m7MonthCore.test.ts` 输出 |
| M7-AC-19 | 预算与包络：月 0 初始化 530 事件 / 包络 850；月包络 2,082（遭遇）/2,065（无遭遇）；月硬上限 2,119；独立类上界总和 2,087；迁移 ≤55；账本月 548 / 月 0 256 / 尾巴 1,096；24 类 `currentMonthBudgetCounts`；预算守卫拒绝未知类与错配来源；advance 结果上限 1,271,400；每事件 ≤4,096 字节。 | B | 设计 §6.2、I-13/I-14 | M7-T-07 | `tests/unit/m7Budget.test.ts`、`m7SharedContract`（如 C1 采用） |
| M7-AC-20 | 状态 schema 与不变量：`supernatural` strict 拒绝未知键；I-01..I-16 每条有负例被拒（原因命中）与「任意合法命令/推进序列后成立」的 fast-check 属性；容量 D32 512/128 不变、M7 新数组不计入角色记录。 | B | 设计 §4.1–§4.2 | M7-T-06、M7-T-09 | `tests/unit/m7State.test.ts`、`tests/integration/m7Property.test.ts` |
| M7-AC-21 | 持久化四类：保存→刷新→重开、导出→导入新分区→重开保持 `supernatural` 与 hash 且无重复事件；中断写入保留上一有效检查点、无半更新；损坏/篡改导入明确拒绝（含双访客、同月 2 achievement、escalation 超界、pact currency 税、悬挂引用）；8 MiB 边界 8,388,608/8,388,609 不变。 | B | PERSISTENCE.md、设计 §2.1 | M7-T-13、M7-P-01–M7-P-04、M7-P-06 | `tests/persistence/m7*.test.ts` + 浏览器 round-trip |
| M7-AC-22 | 迁移与版本拒绝：M6→M7 与 M0…M6→M7 链都迁到 M7；源字节保留；v7 标记唯一（source `0.8.0`/8）；12 条 `supernatural` 初始事件 = `createInitialSupernatural`；迁移 ≤55 事件；冻结 M0–M6 读取器拒 M7；M7 读取器拒 schema ≤8 与更高格式；`m6-portable-archive.json` 迁移成功；新 `m7-portable-archive.json` canary 被 M7 接受、被 M6 拒绝；`compat-expected.json` 加 `hashM7WorldState` 且旧 hash 值不变。 | B | 设计 §2.2–§2.3 | M7-T-12、M7-P-05、M7-P-08 | fixture 链测试 + `tests/tools/m7CompatFixtures.test.ts` |
| M7-AC-23 | 确定性：同版本/内容/种子/命令 → 同 `hashM7WorldState` 与事件序列；save/resume 等价于不中断；M7 新流不扰动 M0–M6 流（M5/M6 golden 6 份快照字节不变；同种子 M6 与 M7 世界在首次 M7 抽取前 base 流状态相同）。 | B | TESTING.md、设计 §4.3 | M7-T-05、M7-T-11 | 确定性套件 + golden 快照 |
| M7-AC-24 | 命令/查询/本地化：7 条公共命令 strict payload、权限与封闭拒绝码；6 个查询输出完整（含 escalation 构成）；每个 M7 事件类型、拒绝码、遗迹/文物/生物/pact/领域/路径/能力名都有 zh-CN 键；界面不暴露原始 ID。 | B | 设计 §5.1、§5.4、§5.5 | M7-T-08、M7-T-15、M7-T-25 | `tests/app/m7Localization.test.ts` + 查询快照 |
| M7-AC-25 | 响应式 UI：桌面与 390×844 的「超自然」6 分区无文档水平溢出、键盘可达、禁用动作显示 zh-CN 原因（aria-describedby）、历史页显示 23 个新事件类型。 | R, B | UI_UX_DESIGN.md、设计 §5.5 | M7-T-15、M7-T-25、M7-T-26 | 桌面 + mobile 截图 |
| M7-AC-26 | 浏览器冒烟：生产构建 `smoke:m7` 完成 fresh `m7-campaign-1` 全流程（探索→文物→生物→pact→灵界→突破→save/reload/reopen），记录 `stagedImportUsed`，桌面 + 390×844 截图，断言无水平溢出、键盘可达。 | B | 设计 §5.5、§5.1 | M7-T-26 | `npm run smoke:m7` 输出 + `artifacts/m7-playtest-<date>/` |
| M7-AC-27 | 机械层与 v3：lint 边界（supernatural 块、SEED 豁免 `m7WorldCreation.ts`、时钟 owner `m7Store.ts`/`m7App.ts`、ARCHIVE 白名单扩 m6+m7）；变异目录 `m7` MUT-28..35 杀率 ≥0.8（`mutation:report:m7`）；golden `m7-public-24m` 进 `npm test` + ≥1 CLI 场景；`m6/m7-portable-archive.json` 与 compat 扩展；v3 流程 P0–P3 落地并被真 PR 走通（gate v2 `GATE GREEN`、保护白名单/测试完整性、nightly 新鲜度、post-merge main CI 与 revert/PAUSE fallback）；D36–D39 已记录且 `docs:check` 39 行。 | B | 设计 §7、§8 | M7-T-09、M7-T-10、M7-T-11、M7-T-27、M7-T-28、M7-T-29、M7-T-31 | lint / 变异 / golden / gate 输出 |
| M7-AC-28 | 性能 D33：同机同日 `baseline:m6` 与 `baseline:m7` 对照，M7 月 tick p50 ≤ 1.5 × M6 p50 通过、> 2.0 × 失败；报告 p50/p95/p99、样本数、设备/运行时、内存、存储字节、`archiveValidated`、invariant failures=0；剖析结论按 C13 卡记录。 | B | D33、设计 §10 | M7-T-23 | `npm run baseline:m6`、`npm run baseline:m7` 输出 |
| M7-AC-29 | 真实浏览器 playtest：reviewer 在真实浏览器完成三个门的 UI 路径与三世代 campaign，保存桌面 + 390×844 + 键盘截图；M6 GUI 桌面窗口子项未解锁则重列为 NOT MET；人工/总监试玩未发生则记为 unverified，由 architect checkpoint 审查裁决。 | G1, G2, G3 | TESTING.md Playability | M7-T-25、M7-T-32 | `docs/M7_PLAYTEST.md`、`docs/M7_QA_REPORT.md`、`artifacts/m7-playtest-<YYYY-MM-DD>/` |
| M7-AC-30 | 披露缺口：R1 monthCore 等价性验证结果、R2 realm `locationId` 容忍性、R3 8 MiB 全历史导出、R4 自然场景稀少（暂存夹具是边界覆盖，不能代替 S-A 自然硬门/不能填补自然门计数）、R6 能力枚举仅 `insight` 被机制消费、R9 无 PAT 时自动 revert 退化为指引、R10 M6 GUI NOT MET 重列、自然场景/多代分布如实披露；全部列入 PR 正文「已知缺口」，不计为通过。 | B | 设计 §10 | M7-T-19、M7-T-21、M7-T-22、M7-T-23、M7-T-31、M7-T-32 | PR 正文「已知缺口」 |

## 测试矩阵（Test matrix）

命令列已对照 `package.json:11-38`（2026-12-18 @ `ca1fcc8`）：现有键 = `docs:check`、`typecheck`、`lint`、`test`、`build`、`smoke:headless`、`smoke:browser`、`smoke:m4`、`smoke:m5`、`smoke:m6`、`evidence:manifest`、`gate:merge`、`golden:run`、`mutation:report`、`mutation:report:m6`、`baseline:m1|m2|m5|m6`、`report:m1:npc`、`report:m5:longrun`、`report:m6:scenarios`、`check`。**尚无 `smoke:m7`、`mutation:report:m7`、`baseline:m7`、`report:m7:scenarios`**，标 **[新]** 的由 owner 卡添加（设计 §9）。状态列一律 `planned`；C16/C17 验收时回填真实结果与证据路径（passed / not applicable + 原因 / unverified）。

| ID | 范围与预期 | 规格来源 | 命令/证据 | 状态 |
|---|---|---|---|---|
| M7-T-01 | 全量检查通过：`npm run check`。 | TESTING.md | `npm run check` | planned — 每张 C 卡与里程碑底线；设计时当前 162 个测试文件 |
| M7-T-02 | 文档检查通过：无重复 Markdown、无断链、39 条决定行（D01–D35 不变 + D36 + D37 + D38 + D39）、README npm script 均存在。 | D36–D39、设计 §8 | `npm run docs:check` | planned — C0 落地后 `docs:check passed (…, 39 decisions, …)` |
| M7-T-03 | 单元（纯规则）：`tests/unit/supernatural/` 下遗迹/文物/生物/pact/领域/突破与 power 各模块单元与属性测试；D39 回归：`tests/unit/supernatural/creatures.property.test.ts`「selects guard > hoard > seek_pact > hunt > wander with lowest stable ids and no order dependence」「selects seek_pact over an available hunt target without drawing RNG, while cooldown only blocks hunt」「is invariant to input creature, ruin, character and realm order for the monthly stage」、`tests/unit/supernatural/creatures.test.ts`「prefers seek_pact over hunt when a pact candidate exists even though a hunt target is available」「keeps an unexpired seek_pact target even after candidates vanish and a ruin or hunt target appears」、`tests/integration/m7CreaturePactPriority.test.ts`「M7-2 itself selects seek_pact and M7-3 forms a creature-patron NPC pact in the same month through the real engine month」 | 设计 §9 C4–C8 | `npx vitest run tests/unit/supernatural --maxWorkers=1` | planned — [新] 文件由 C4–C8 创建 |
| M7-T-04 | 契约/内容/预算：`m7Contract.test.ts`（常量/流名/事件表/拒绝码/owner 清单）、`m7Budget.test.ts`（重算 §6.2 全表）、`m7State.test.ts`（正反例 I-01..I-16）、`m7Content.test.ts`（4 遗迹/8 文物/4 生物/4 pact 规则/4 领域/3 路径与哈希，冻结 M3–M6 内容哈希不变）。 | 设计 §2、§3、§4、§6.2 | `npx vitest run tests/unit/m7Contract.test.ts tests/unit/m7Budget.test.ts tests/unit/m7State.test.ts tests/unit/m7Content.test.ts --maxWorkers=1` | planned — C1/C3 创建 |
| M7-T-05 | 确定性与前缀：同种子同命令同 hash；save/resume 等价；`m7MonthCore` 前缀对照（同种子 M6/M7 世界，M6 事件序列一致且动态月数 ≥4）；M7 新流不改变 M5/M6 golden 快照字节。 | TESTING.md Determinism、设计 §2.4、§4.3 | `npx vitest run tests/integration/m7Determinism.test.ts tests/integration/m7MonthCore.test.ts tests/integration/m6Determinism.test.ts --maxWorkers=1` | planned — C2/C9 创建 |
| M7-T-06 | 属性（fast-check）：I-01..I-16 全部以「任意合法命令/推进序列后成立」覆盖；块级属性（遗迹阈值/文物链/生物目标与遭遇/pact 税与授予/领域隔离/突破 wear 与 escalation 上界/无悬挂引用）；生成器须真实到达失败类（reviewer 检查非空洞、断言未削弱、记录反例为回归）；D39 回归：`tests/unit/supernatural/creatures.property.test.ts`「selects guard > hoard > seek_pact > hunt > wander with lowest stable ids and no order dependence」「selects seek_pact over an available hunt target without drawing RNG, while cooldown only blocks hunt」「is invariant to input creature, ruin, character and realm order for the monthly stage」、`tests/integration/m7CreaturePactPriority.test.ts`「rejects seek_pact when pact eligibility gates fail even though a hunt target exists (constructed monthly evidence)」 | TESTING.md Property、设计 §4.2、§9 | `npx vitest run tests/integration/m7Property.test.ts tests/unit/supernatural --maxWorkers=1` | planned — C9/C4–C8 |
| M7-T-07 | 预算算术：月 0 530/850、2,087/2,119、2,082/2,065、55、548/256/1,096、1,271,400、24 类；预算守卫拒绝未知类与错配来源；命令上限 `M7_COMMAND_EVENT_CAPS` 与月类上限算术一致。 | 设计 §6.2、I-13/I-14 | `npx vitest run tests/unit/m7Budget.test.ts --maxWorkers=1` | planned — C1 |
| M7-T-08 | 命令矩阵：7 条命令的权限/前提/拒绝码（§5.1），strict payload（`offer_pact` 拒绝多余 `termMonths` 等）；拒绝不改状态不产生事件；`commandLog` 幂等。 | 设计 §5.1 | `npx vitest run tests/integration/m7Commands.test.ts --maxWorkers=1` | planned — C9 |
| M7-T-09 | 引擎集成：月度阶段 M7-1..M7-5 顺序与交互；`M7MonthFailure` 原子拒绝；I-16 月末无悬挂引用（含死亡月清理）；`createM7World`/`upgradeM6StateToM7` 的 `supernatural` 初始一致。 | 设计 §5.2、§5.3 | `npx vitest run tests/integration/m7Engine.test.ts --maxWorkers=1` | planned — C9 |
| M7-T-10 | lint 边界与规则测试：`supernatural/**` 不得 import `core/m*Engine*`/`core/m7*`/persistence/workers/app；SEED 仅 `state.ts`/`m5WorldCreation.ts`/`m7WorldCreation.ts`；时钟 owner 含 `m7Store.ts`/`m7App.ts`；`ARCHIVE_INTERNALS` 白名单含 m6/m7 公开名；正反例进 `tests/tools/lintRules.test.ts`；死代码检查通过。 | M5_5_V2_DESIGN.md、设计 §2.5、§7 | `npm run lint`；`npx vitest run tests/tools/lintRules.test.ts --maxWorkers=1` | planned — C12 |
| M7-T-11 | golden run：`m7-public-24m` 进 `npm test`；≥1 个 CLI 场景（`m7-natural-emergence-120m` 或 `m7-staged-ruin-24m`，C12 二选一并冻结种子与哈希）；M5/M6 六份 golden 快照字节不变。D1/D2 后 `m7-public-24m` public 侧实际成功的命令是 `explore_ruin` / `offer_pact` / `transfer_artifact` / `break_pact` 四个，并正向回归 D1 后的资源/资格拒绝（`enter_realm:rejected:INSUFFICIENT_STOCK` ×22、`enter_realm:rejected:CHARACTER_UNAVAILABLE` ×1）；realm 成功责任 = T-13 的 `tests/integration/m7Commands.test.ts` + 属性的 `tests/unit/supernatural/realms.property.test.ts` + T-22/S-D 报告，`m7-staged-ruin-24m` 不是 realm 成功 owner。 | M5_5_V2_DESIGN.md、设计 §7 | `npm run golden:run`；`npx vitest run tests/integration/golden-run.test.ts --maxWorkers=1` | planned — C12 |
| M7-T-12 | 存档兼容：`m3/m4/m5/m6-portable-archive.json` 全部迁到 M7 且 `compat-expected.json` 的 `hashM7WorldState` 吻合；`m7-portable-archive.json` 由真实 M7 writer 生成（月≥36，含 1 探索/1 转移文物/1 pact/1 awakened）并作 M8 canary。 | 设计 §2.3 | `npx vitest run tests/tools/m7CompatFixtures.test.ts tests/persistence/m7*.test.ts --maxWorkers=1` | planned — C10/C12 |
| M7-T-13 | 持久化：中断写、损坏导入、迁移、世界/领域隔离、8 MiB 边界、领域内访客保存/重载/导出往返（见 M7-P）。 | PERSISTENCE.md、设计 §3.6 | `npx vitest run tests/persistence --maxWorkers=1` | planned — C10 |
| M7-T-14 | 数值门与分布：S-A 5 种子自然 120 月判定「Autonomous supernatural actors」（AC-05）与「Bounded power escalation」分布（AC-14..AC-17）；S-E 暂存突破夹具保证 3 路径、60/120 衰减与死亡结束的出现。 | 设计 §1.2、§3.7 | `npm run report:m7:scenarios -- --scenario natural-emergence`；`-- --scenario breakthrough` | planned — [新] C13 |
| M7-T-15 | UI 单元与本地化：6 分区渲染、禁用原因、23 事件 zh-CN、拒绝码/名称 zh-CN、无原始 ID、桌面/移动布局断言、escalationTotalBP 构成显示。 | 设计 §5.4、§5.5 | `npx vitest run tests/app/m7*.test.ts --maxWorkers=1` | planned — C14 |
| M7-T-16 | M0–M3 浏览器 smoke 回归。 | docs/M2_TEST_PLAN.md、M3_TEST_PLAN.md | `npm run smoke:browser` | planned — 闸门时运行 |
| M7-T-17 | M4 浏览器 smoke 回归；M4 未证明项不被重新声明。 | M4_TEST_PLAN.md | `npm run smoke:m4` | planned — 在 `npm run check` 内 |
| M7-T-18 | M5 与 M6 浏览器 smoke 回归：闸门时各运行一次；若 M7 入口取代旧入口使其不可达，须在 C14/C15 卡决定更新 smoke 或记 not applicable + 原因，不得静默跳过。 | M5_TEST_PLAN.md、M6_TEST_PLAN.md | `npm run smoke:m5`；`npm run smoke:m6` | planned — 闸门时运行 |
| M7-T-19 | 自然涌现场景（M7-AC-05/17、M7-AC-01/03 的自然部分）：见 S-A。 | 设计 §1.2、§3.2、§3.4、§3.7 | `npm run report:m7:scenarios -- --scenario natural-emergence` | planned — [新] C13 |
| M7-T-20 | 遗迹场景（M7-AC-09/03）：见 S-B。 | 设计 §3.2 | `npm run report:m7:scenarios -- --scenario ruins` | planned — [新] C13 |
| M7-T-21 | Pact 场景（M7-AC-07/12）：见 S-C。 | 设计 §3.5 | `npm run report:m7:scenarios -- --scenario pact` | planned — [新] C13 |
| M7-T-22 | 灵界场景（M7-AC-08/13）：见 S-D。 | 设计 §3.6 | `npm run report:m7:scenarios -- --scenario realm` | planned — [新] C13 |
| M7-T-23 | 突破与有界场景（M7-AC-14/15/16/17、28）：见 S-E；性能 `baseline:m6` 与 `baseline:m7` 同机同日报告（p50/p95/p99、样本数、设备/运行时、内存、存储字节、`archiveValidated`、invariant failures；剖析结论）。 | D33、设计 §3.7、§10 | `npm run report:m7:scenarios -- --scenario breakthrough`；`npm run baseline:m6`；`npm run baseline:m7` | planned — [新] `baseline:m7` C13 |
| M7-T-24 | 文物 provenance 场景：S-B/S-D/S-E 中的 `artifact_recorded`/`artifact_moved`/`artifact_destroyed` 链核对（含继承、赠予、lost、destroyed 四类转移路径各至少 1 次出现；自然场景缺失由暂存夹具保证并披露）。 | 设计 §1.2、§3.3 | S-B/S-C/S-D/S-E 报告 + 链核对表 | planned — C13 |
| M7-T-25 | reviewer 真实浏览器 QA：按 §「手动/QA 战役步骤」逐步记录，记录实际引擎/UA；`computer_use` 桌面窗口截图需解锁 GUI，否则记缺口并走补测小卡（Q0），不得声称 MET。 | v2 Reviewer QA | `docs/M7_PLAYTEST.md`、`docs/M7_QA_REPORT.md` | planned — C16 |
| M7-T-26 | `npm run smoke:m7`：生产构建 fresh `m7-campaign-1` → 超自然页签 → 探索遗迹（含拒绝原因）→ 观察文物与 provenance → confront 生物/遭遇 → 缔结与毁约 pact（账本核对）→ 进入/退出灵界（含被困拒绝一次或暂存）→ 观察 awakened/escalation 显示 → save/reload/reopen → 桌面 + 390×844 截图，断言无水平溢出、键盘可达；输出标 `stagedImportUsed`。 | 设计 §5.5 | `npm run smoke:m7`；截图 `artifacts/m7-playtest-<date>/` | planned — [新] C15 |
| M7-T-27 | 变异测试 M7 目录 8 条（MUT-28..35），杀率 ≥0.8，报告 `artifacts/m7-mutation/`；base 与 m6 目录回归不被破坏。 | M5_5_V2_DESIGN.md、设计 §7 | `npm run mutation:report:m7`；`npm run mutation:report`；`npm run mutation:report:m6` | planned — [新] C12 |
| M7-T-28 | 机械合并闸门（v3）：PR CI 用 `npm run evidence:manifest -- <m>` 生成并上传 `evidence-manifest-<m>` artifact（`--include smoke:m5 --include smoke:m6 --include smoke:m7 --include smoke:browser`；producer 去重；`requiredCheckIds('m7')` 11 项）→ `npm run gate:merge -- m7 <PR号>` 下载并校验 run/head/conclusion/success、protected whitelist 双评论、测试完整性，输出 `GATE GREEN` exit 0；architect 只读重跑一次并以其输出为准；PAUSE 不存在。 | skill v3、设计 §7 | 同左 | planned — 本文件不写通过行 |
| M7-T-29 | v3 流程工具链（P0–P3）：manifest fail-closed（P0）；gate v2 可信 `tools` 来源/保护白名单/测试完整性/`m7` 登记（P1）；nightly full-gate 与新鲜度（P2）；post-merge main CI 与 revert/PAUSE fallback（P3）；各有先红后绿属性测试与一次干跑证据。 | 设计 §7 | `npx vitest run tests/tools/mergeGate.test.ts tests/tools/evidenceManifest.test.ts tests/tools/ciWorkflow.test.ts tests/tools/gateV2*.test.ts --maxWorkers=1`；workflow_dispatch 日志 | planned — P0–P3 |
| M7-T-30 | 暂存夹具场景（S-B/S-C/S-D/S-E）是边界覆盖，不能代替 S-A 自然硬门（S-A 固定种子/月数/统计门槛与 §1.2 门判据不变；暂存夹具不能填补自然门计数）：自然出现不足项按边界覆盖暂存并如实披露自然分布，二者在报告里分开标注，暂存不得写成自然证据。 | 设计 §10 R4、§4.3 自然可达性原则 | `--scenario ruins|pact|realm|breakthrough` 报告 | planned — C13 |
| M7-T-31 | 披露缺口核对与回归清单：M7-AC-30 全部缺口逐项核对、M0–M6 回归与冻结边界、D36–D39 已记录、`docs:check` 39 行。 | 设计 §10、§8 | diff 范围核对 + `npm run check` | planned — C16/C17 |
| M7-T-32 | 三世代 campaign：同一世界（`m7-campaign-1`）连续三代受控角色更替中，watched 文物跨代继承、pact 跨代更替、awakened 不继承、可再生/不可再生项核对；桌面 + 390×844 截图；人工/总监试玩未发生则记 unverified。 | TESTING.md Playability、D29 | `docs/M7_PLAYTEST.md` §campaign；`artifacts/m7-playtest-<date>/` | planned — C16 |
| M7-T-33 | 生产构建与已知 chunk 警告记录。 | TESTING.md | `npm run build` | planned — 在 `npm run check` 内 |
| M7-T-34 | M0 headless smoke 回归。 | docs/M0_TEST_PLAN.md | `npm run smoke:headless` | planned — 在 `npm run check` 内 |

## 持久化 / 迁移 / 导出检查（M7-P）

证据须记录命令、输出、种子、worldId、月份与 revision。与 M6 先例一致；not applicable 必须附原因并经审查确认。

| ID | 场景 | 预期结果 | 规格来源 |
|---|---|---|---|
| M7-P-01 | IndexedDB 保存 → 刷新 → 重开同一 `worldId`（含至少 1 文物转移、1 活跃 pact、1 awakened；再测一例访客正在灵界内） | 月份、revision、事件历史、`supernatural` 全部字段（ruins/artifacts+provenance/creatures/pacts/realms/awakened/计数器）与 `hashM7WorldState` 与保存时一致；访客 `realmLocationId` 往返保持；无页面错误。 | PERSISTENCE.md |
| M7-P-02 | 中断写入（提交中注入失败/关闭页面）→ 重启校验 | 保留上一有效检查点；不覆盖损坏源；无部分提交的 revision/事件/幂等记录；`civics`、`economy`、`supernatural` 无半更新。 | PERSISTENCE.md 提交协议 |
| M7-P-03 | 损坏/篡改导入（改 checksum、截断、改版本、非法引用、双领域访客、同月 2 `breakthrough_achieved`、`escalationTotalBP` 超 2,800/2,200、pact 以 currency 计税、provenance 断链、`artifact_recorded` 对已存在蓝图） | 明确拒绝，不静默重置，不改写现有存档。 | M6-P-03 先例、设计 §4.2 |
| M7-P-04 | 导出 UTF-8 字节 8,388,608 接受 / 8,388,609 拒绝 | `EXPORT_TOO_LARGE`，无部分输出，不压缩，不改写源。 | PERSISTENCE.md |
| M7-P-05 | M6→M7 迁移（强制）及 M5→M7、M4→M7、M3→M7、M2→M7、M1→M7、M0→M7 链 | 源按冻结验证器验证，源字节/历史/身份保持；目标保留完整历史、floor、unavailable 计数、`sourceHistoryDigest`、v7 标记唯一（`0.8.0`/8）；`supernatural` 初始 = `createInitialSupernatural`（4+4+4 事件）；迁移事件 ≤55；相同源快照幂等，源变化冲突且不写入；M6 的 `civics` 完整保留。 | 设计 §2.2 |
| M7-P-06 | 导出 → 导入全新分区 → 重开 | 状态、`civics`、`supernatural`（含 provenance 链）、沙盒设置、档案、hash 一致，无重复事件或重复奖励（不再发一次初始 artifact/ruin/creature、不重复成就）。 | M6-P-06 先例 |
| M7-P-07 | 世界/时间线隔离 | 两个世界互不影响；同世界第二标签页只读（Web Locks）；分支/fork 属 M8，记 not applicable + 原因；**领域隔离**（M7 新）：访客所在领域内状态不泄漏到第二世界的另一角色；跨世界无共享 id。 | ROADMAP M8、设计 §3.6 |
| M7-P-08 | 版本拒绝矩阵 | 冻结 M0–M6 读取器与验证器拒绝 M7 状态/事件/头/便携包；M7 读取器拒绝 schema ≤8 状态、更低版本与更高格式；缺失/多余 v7 标记拒绝；`m7-portable-archive.json` 被 M6 拒绝、被 M7 接受。 | D36、设计 §2.1–§2.2 |
| M7-P-09 | 缺失 mod | not applicable：mod 加载器属 M9；记原因，不记通过。 | ROADMAP M9 |
| M7-P-10 | 沙盒设置往返（沿用 M5 `lifespanScaleBp`） | 保存/重开/导出/导入后保持；M7 不新增设置项；短寿命场景可用。 | M5-P-10、D25 |
| M7-P-11 | 8 MiB 披露 | 在导出可行月数内完成 round-trip；超限时 UI 显示拒绝原因；PR 正文列示全历史导出缺口（不声称修复）；M7 事件更多使缺口更早出现须如实披露。 | 设计 R3 |
| M7-P-12 | 领域内访客存档专项 | 访客在灵界内存档 → 重开：仍为访客、`monthsInside`/`trapMonths`/`trialPasses`/`fails` 保持、`locationId` 为 `realmLocationId`、`isRealmBound` 仍排除其出空闲决策/合约候选；导出/导入同样保持。 | 设计 §3.6、§2.4 |

## 固定种子场景协议

时长按现实估算（**未验证**）：M5 实测月 tick p50 ≈1.0 s（D33），M6 按 1.0–1.6 s/月预算；M7 假设 1.2–1.8 × 于 M6 ⇒ ~1.5–2.9 s/月。全部 CLI 场景合计预算约 45–60 分钟，仅在 C13/C16 与闸门时运行，不进 `npm test`（`npm test` 内只有 `m7-public-24m` golden 与有界属性测试，新增 ≤ +180 s，需 C9 合并后实测；⚠ 若超预算回 architect）。每个场景输出 JSON + Markdown 到 `artifacts/m7-scenarios/<scenario>/`，每月断言 I-01..I-16，任何不变量违反都是失败而非「有效崩溃」。

| 场景 | 种子 | 月数 | 操作者 | 断言 | 预算（未验证） |
|---|---|---|---|---|---|
| S-A `natural-emergence`（M7-T-19） | 门种子 `m7-campaign-1`、`m7-campaign-2`、`m7-campaign-3`（新世界，标准寿命）；分布种子 `m7-campaign-4`、`m7-campaign-5`（同配置，仅分布报告） | 各 120 | 无玩家命令，仅 `advance`；受控角色死亡时按 M5 继承规则自动 | M7-AC-05 硬门（3 门种子 ≥2 出现 `creature_goal_changed`+≥1 `creature_encounter_resolved`，每个 ≥1 次目标切换；3 门种子 ≥1 次 `pact_formed`(npc)）；生物记录恒 4；5 种子报告：每世界最大 `escalationTotalBP`（≤2,800）、`awakened` 出现月与计数（≤6，披露实际值）、按世代切分不单调上升（例外须解释行）、遗迹探索/掉落、生物遭遇/死亡、pact 形成/违约/结束分布、`Σpop+casualties=6000`、currency 144、每月事件/账本不超上界、各种子 hash 互异、0 invariant problems；自然出现不足按硬门 (a)(b) 脚本判定并在 PR 如实列计数 | 5 种子 × 120 月；约 15–35 min（未验证） |
| S-B `ruins`（M7-T-20） | 暂存：`m7-ruin-1`、`m7-ruin-2`、`m7-ruin-3` | 各 ≤24 | 暂存状态由 `tools/m7-scenario-report.mts` 在新世界上经严格 schema 校验的状态构造（角色置于遗迹省、wardBroken 前后、无守卫/有 `guard` 生物两种）；玩家 `explore_ruin`（cautious 与 bold 各覆盖）直至 loot/lore/open/ward_strike 四 outcome 都出现；一例推进 120 月校验 `ruin_collapsed` + `artifact_destroyed`；一例第 7 次探索被 `RUIN_EXPLORATION_LIMIT` 拒绝 | 四 outcome 与阈值对应（含 `bold` 右移 500、守卫 +1,000、封顶 9,000）；`ward_strike` vitality 恰 −250；掉落蓝图每蓝图 ≤1 实例；explorationCount 限；坍塌后无持有物/待掉落；`artifact_destroyed` 末条 provenance | ≤5 min |
| S-C `pact`（M7-T-21） | 暂存：`m7-pact-1`、`m7-pact-2`、`m7-pact-3`（另含一例由玩家 `offer_pact`，一例 NPC 自主形成） | 各 ≤36 | 暂存构造伙伴具 `account.spend`、生物 `seek_pact`、遗迹 `wardBroken`、领域 `open` 的最小合法状态；种子 1：`beast_bond` 足额税 → 期限 fulfilled；种子 2：税账户抽空 → `pact_tithe_shortfall` + `pact_breached` → 连续 3 次 → `pact_ended(broken)`，授予在第一次违约后即停效；种子 3：`break_pact`（partner_break）与伙伴死亡（`partner_died`）各一次 | M7-AC-07/12：足额月账本 `consumption` 合计 = Σ tithe；短缺月无部分扣款且账本 0 条；授予 = 400 仅 `breachCount===0`（`escalationTotalBP` 逐月核对）；终态移出 `pacts[]` 且义务清理；`pact_ended` reason 枚举正确；每角色 ≤1、每生物 ≤2 | ≤6 min |
| S-D `realm`（M7-T-22） | 暂存：`m7-realm-1`、`m7-realm-2`、`m7-realm-3` | 各 ≤24 | 暂存构造 `wardBroken` 的 gate 遗迹与可付 `materials 4` 的 actor；种子 1：`enter_realm` → 试炼至 3 次 `passed`（BPD 调参优先种子使 `passed` 可达；说明选种过程）→ `blessing` + 隐藏文物仅一次；种子 2：被 `trapped` 月 `leave_realm` 拒 `REALM_TRAPPED`，`trapMonths` 归零后退出；种子 3：`monthsInside` 至 12 强制 `timeout`，另一例 3 次 `failed` `ejected` | M7-AC-08/13：全域 1 访客；访客不出现在空闲决策/合约候选/到达判定；进入月 `consumption` materials 4 账本；退出恢复 gate 省；隐藏文物至多一次（`artifact_recorded` origin `realm_blessing`）；封存领域未破盾时 `REALM_SEALED` | ≤6 min |
| S-E `breakthrough`（M7-T-23） | 暂存：`m7-awaken-1`、`m7-awaken-2`、`m7-awaken-3` | 各 ≤132（覆盖 120 月衰减） | 暂存分别构造三条路径前置的候选：1 持 `insight` 文物；2 活跃 `beast_bond` pact 伙伴；3 `knowledge-12` known 且为载体；推进至 `breakthrough_achieved`（种子选至命中；报告记录选种）；继续推进至 `wearMonths === 60`（`breakthrough_weakened`、有效 tier 0）与 `≥120`（`breakthrough_ended(aged)`）；另一小例：active 期间角色死亡 → 死亡月 `breakthrough_ended(deceased)`；再一例验证第 7 条 lifetime 记录不可能（`awakened.length` 上限 6）且同月 2 候选只出 1 次成就 | M7-AC-14/15/16：路径资格精确；每月 ≤1；每角色 ≤1；lifetime ≤6；`escalationTotalBP` 公式与上界 2,800/2,200；wear 60/120 边界逐月核对；ended 后不可回 active；子代出生无 awakened 记录 | ≤8 min（120 月×3） |

规则：
- 种子字符串固定记录，验收后不得更改；暂存夹具的选种过程（哪些种子触发目标 outcome）须记录在场景报告中，种子选定后冻结；暂存场景与自然场景在报告中分开标注，暂存不得被写成自然证据；暂存夹具是边界覆盖，不能代替 S-A 自然硬门，不能填补自然门计数。
- 调参只许动设计 §3 标「T」的旋钮（`M7_REALM_TRAP_BP`、`M7_REALM_TRIAL_BP`、`M7_BREAKTHROUGH_BASE_BP`、`M7_CREATURE_MAUL_BP`、`M7_CREATURE_GOAL_MONTHS`）；任何一次调整附同种子的前后分布表并保留旧报告；调参不能让 M7-AC-05/17 达标时升级给 architect，不得悄悄改门槛。
- 测试环境（主机、Node 版本、CPU/内存、是否 CI）须记录在报告头。

## 手动/QA 战役步骤（M7-T-25 / M7-T-32，reviewer 真实浏览器）

记录构建 commit、浏览器引擎/UA、存储分区、种子、起始月份。标准路径用生产构建（`npm run build && npm run preview`），新存储分区，种子 `m7-campaign-1`：

1. 创建世界；打开「超自然」页签；确认 4 处遗迹（省与状态）、4 只生物（栖地/目标）、4 件初始文物在 4 处遗迹（provenance 首条 `recorded`）、0 个活跃 pact、4 个领域 `sealed`、0 条 awakened；桌面与 390×844 各截图。
2. 检查禁用动作的 zh-CN 原因（例如 `NOT_AT_RUIN_PROVINCE`、`REALM_SEALED`、`NO_DEBIT_AUTHORITY` 的 UI 文案）。
3. （门 G1）以受控角色旅行到一遗迹省，`explore_ruin`（cautious 然后 bold）：记录 outcome、事件历史 `ruin_explored`（+`ruin_opened` 若破盾）、文物页 provenance 链变化（`artifact_recorded` 后 holder 变化）；对一件文物执行赠送（`transfer_artifact`），核对 provenance 多一条 `gifted` 且 CPU/hash 不变于保存前（保存后一致）。
4. 继续探索至 `open`（破盾）：核对 `realm_gate_opened` 与领域页状态变 `open`。
5. （门 G2）`offer_pact` 缔结一个 `beast_bond` 或 `spirit_covenant`：记录 cost/tithe，推进月份核对账本 `consumption` 与生物记忆 `pacted`、`listPacts` 字段；再 `break_pact` 看违约停效（escalationTotalBP 构成下降）与 `pact_ended`。
6. confront 一只同省生物（drive_off 或 slay）：核对 `creature_encounter_resolved`/`creature_died`、vitality 变化、生物记忆/目标；观察自然月度 `creature_goal_changed`（可推进几个月）。
7. `enter_realm`（扣 materials 4）：推进月份观察 `realm_trial_resolved`/`realm_trapped`，被困时点 `leave_realm` 看到 `REALM_TRAPPED` 原因；退出并核对位置还原 gate 省；核对领域页计数清零。
8. （门 G3）持 `insight` 文物（或缔结 `beast_bond`）后推进直至 `breakthrough_achieved`（或按 S-E 暂存状态载入，`stagedImportUsed` 必须记录）：突破页显示路径、wear、有效加成；推进/观测到 `weakened`/`ended` 的显示；escalationTotalBP 构成可读且不超 2,800。
9. 保存 → 刷新 → 重开，核对 revision、`supernatural` 与 hash；导出 → 导入新分区 → 重开。
10. 390×844 重复 3、5、7、8 的关键步骤；键盘 Tab 走完超自然页签与 6 分区；记录无水平溢出。
11. **三世代 campaign（M7-T-32）**：在同一世界连续三代受控角色中，观察并记录：持有文物跨代继承（`artifact_moved inherited` 或 `lost`）、pact 换伙伴（旧 `partner_died`/新缔结）、awakened 不继承、`knowledge-12` 失传/再发明对 `path-forbidden-insight` 的影响（暂存可得时）、领域完好与遗迹 `depleted`/`collapsed` 的长期变化；记录各代最大 escalationTotalBP 与 generation 视图。
12. 汇总：逐步预期/实际/结果、截图清单、未覆盖项、已知缺陷与严重度、可复现命令。自动化 `smoke:m7` 只作为自动化证据，不替代 reviewer QA；`computer_use` 桌面窗口截图受锁屏限制时按 v2 skill 走补测小卡（Q0）并在报告里保留 NOT MET 记录，不得声称 MET。

证据布局：截图 `artifacts/m7-playtest-<YYYY-MM-DD>/<world-id>-NN-<step>-desktop.png` / `-mobile-390x844.png`；报告 `docs/M7_PLAYTEST.md` 与 `docs/M7_QA_REPORT.md`（由 C16 产出，不在本计划卡创建）；脚本产物 `artifacts/m7/manifest.{json,md}` 只能由 `evidence:manifest` 生成；M6 GUI 补测若发生，证据放独立目录 `artifacts/m6-gui-<date>/`（不覆盖 M6 既有报告，补测块追加在 `docs/M6_QA_REPORT.md`）。

## 发布门槛（Release gate，v3）

1. `M7-AC-01`–`M7-AC-30` 每项有 **passed** 证据，或 architect 记录的披露缺口（单独列示，不计为通过）。
2. 独立 reviewer 通过（非实现者）；reviewer 核对命令真实存在、manifest 与 PR head 一致、截图与报告一致，不重写或伪造证据文件。
3. critical/high 缺陷已解决，或 architect 记录接受。
4. 全部 M0–M6 回归 + `npm run check` 通过；`smoke:browser`、`smoke:m5`、`smoke:m6`、`smoke:m7` 在闸门时各运行一次并记录。
5. 存档恢复已验证（`M7-P-01`–`M7-P-12`；not applicable 项附原因并经审查确认）。
6. 文档更新：`STATUS.md`、`CHANGELOG.md`、`docs/M7_PLAYTEST.md`、`docs/M7_QA_REPORT.md`、`DATA_SCHEMA.md` 的 M7 段、`DECISIONS.md` D36/D37/D38（C0 卡）、`ROADMAP.md` M7 行；契约先行 checklist：C1 契约已先合、`tests/unit/m7Contract.test.ts` 在每张 C 卡跑过、本里程碑 ESC/FIX 卡数量与原因分类。
7. **机械合并闸门（v3）**：PR CI 用 `npm run evidence:manifest` 生成并上传 `evidence-manifest-m7` artifact → `npm run gate:merge -- m7 <PR号>` 从 `main` 取整套 `tools/` 校验「PAUSE 不存在 / manifest head == PR head / manifest 必跑 11 项全过且 exitCode-status 一致 / PR CI 全绿 / 保护白名单未被无授权触及 / 测试完整性未降级 / nightly golden+mutation 结果有效且新鲜」输出 `GATE GREEN` 且 exit 0；**architect 只读重跑一次并以重跑输出为准**。nightly 结果缺失自动 `workflow_dispatch` 并等待（带超时，超时 RED）；过期 RED 重跑；`main` CI 跑 `evidence:manifest -- <m>`（`<m>` 从 merge commit subject 解析，解析不到 RED 并报 Manager）；`main` 红 → revert PR（PAT/App；无 secret 时 workflow 明确失败 + Manager 本地 revert 指引）+ `touch ~/.hermes/PAUSE` + 报 Manager。
8. **architect checkpoint 终审 PASS**（仅在 GATE GREEN 后进入，只看证据包：manifest.json/md、截图、报告、diff stat、是否触及决策记录/边界文件）。
9. **master-reviewer 二审**（Codex `openai-codex/gpt-6.1-sol`，只读、跨 vendor，在 architect PASS + GATE GREEN + PAUSE 不存在之后、合并之前）：`GO` 或 `CONCERNS (non-blocking)` 放行（CONCERNS 每条自动开跟进卡）；`NO-GO` 或**无 verdict（卡 blocked/超时/模型不可用）视为未过、不合并**；30 分钟无结论 → block ship 卡并报 Manager。
10. 三条件同时满足（architect PASS **且** `GATE GREEN` **且** master-reviewer GO/CONCERNS）且 `~/.hermes/PAUSE` 不存在 → orchestrator 用 `gh pr merge --merge --subject "M7: … (#N)"` 合并（不打 tag），通知 assistant，并立即开 M8。
11. 跳过的测试与原因逐行披露；`passed` / `not applicable + 原因` / `unverified` 三态不留空。

## 提案假设：哪些数字已冻结

- **本轮 architect 冻结（2026-12-16 委托下记录即批准，不再待总监；2026-12-18 v3）**：设计 §3 全部规模/内容/预算/上界数字与常量；§2.1 版本串；§6.1 事件表、§5.1 命令与拒绝码、§5.2 阶段顺序；§3.3 文物唯一性按「每蓝图 1 实例」构造；D36–D38 原文；`monthCore` 的 R1 决议与注入边界；场景协议种子名与月数；性能门槛 1.5×/2.0×；拆卡与热点；v3 流程 P0–P3 的行为边界（具体阈值/命令由 P2/P3 卡冻结并写 `TESTING.md`）。
- **可调旋钮（仅这些，须附同种子前后分布报告并保留旧报告）**：`M7_REALM_TRAP_BP`、`M7_REALM_TRIAL_BP`、`M7_BREAKTHROUGH_BASE_BP`、`M7_CREATURE_MAUL_BP`、`M7_CREATURE_GOAL_MONTHS`。其余常数改动必须回到 architect 卡/设计文档更新。
- **未验证（不得在 PR 里写成事实）**：R1 monthCore 提升与 M6 事件流等价（C2 第一步）；R2 冻结代码是否容忍非省 `locationId`（C1/C2）；M7 月 tick 实测与场景时长（C13 实测）；`npm test` 时长增量对 CI 90 分钟上限的余量（C9/C13 实测）；M7 面板复用既有只读视图的可行性（C14 第一步）；自然场景中 NPC 自主 pact 与生物遭遇的出现频率（S-A 分布报告）；解锁 GUI 前 M6 `computer_use` 桌面窗口补测（Q0 / 重列 NOT MET）；单账号 GitHub 上 PAT/App 是否可用于自动 revert（P3；无 secret 时 fallback）。

## 规格边界检查

| 探针 | 状态 | 处理 |
|---|---|---|
| 边界值 | resolved | 每角色文物 3/4、每角色 pact 1/2、每生物 pact 2/3、每 patron 2/3、活跃 pact 8/9、探索计数 6/7、探索阈值 `rollBP = L−1 / L / O−1 / O`、守卫有效 ward 9,000 封顶、物资税 1..4、期 24、违约 3、awakened lifetime 6/7、同月成就 1/2、wear 59/60/119/120、escalation 2,200/2,201 与 2,800/2,801、领域停留 12/13、陷阱 0/1/2、试炼 3 次、失败 3/4、入口材料 3/4，由 M7-T-06/T-07/T-08 覆盖。 |
| 相邻集合 | resolved | 候选省组互不相交、生物目标并列按稳定 ID 最小、继承继承人按 M5 排序、遗迹 `loot/lore/open/ward_strike` 相邻区间、`bold` 阈值夹取（9_500/9_900）、`confront` 成功带夹取（1,000/9,000），由 M7-T-06/T-08/T-11 覆盖。 |
| 空/退化输入 | resolved | 无继承人文物、无同省活体（生物停 `wander`）、无 `account.spend`（`NO_DEBIT_AUTHORITY`）、无定居点省份（`REALM_GATE_AHEAD`）、遗迹已坍塌/耗尽、pact 税账户余额 0、`knowledge-12` 失传、访客死亡、第 7 条 awakened 资格、4 只全死（灭绝），由 M7-T-06 与 S-B..S-E 覆盖。 |
| 编码 | dismissed | 命令只含 ID 与封闭枚举；显示走本地化键；不新增文本协议/存储格式（除版本号与 schema 9）。 |
| 顺序/稳定性 | resolved | 阶段顺序 M7-1..M7-5、稳定 ID 排序、RNG 流隔离与流名单源、同月同类事件顺序、`phase × 稳定 ID` 顺序，由 M7-T-05/T-06/T-09 覆盖。 |
| 精度/溢出 | resolved | 整数 BP、`max(1, vitality − …)` 下界、`clamp` 夹取、账户/人口上限沿用 M6、序列计数器 ≤1e9，由 M7-T-06/T-07 覆盖。 |
| 幂等性 | resolved | 命令重试、保存重试、导入重复不重复创建文物/不重复发 achievement/不重复赠隐藏文物，由 M7-T-08、M7-P-01/06 覆盖。 |
| 并发/副作用顺序 | resolved | 多标签单写锁、中断写、取消推进、领域访客与冻结阶段的排除顺序，由 M7-P-02/07/12、M7-T-09/T-14（worker）覆盖。 |
| 仅有示例的性质 | resolved | 每规则块有属性测试与生成器到达失败类的证据；场景用 ≥3（门）/5（分布）种子；不用单例。 |
| 变体覆盖 | resolved | 新世界 vs 迁移世界、标准寿命 vs 短寿命沙盒（S-A 可选）、玩家 vs NPC 触发、cautious vs bold、guard 生物 vs 无守卫、桌面 vs 390×844、领域内 vs 领域外存档、无 PAT fallback 均有场景或测试行。 |
| 相似术语 | resolved | 「pact（超自然契约）vs contract（M3 经济合约）」「ruin 遗迹 vs realm 灵界 vs realmLocationId」「awakened 突破 vs M6 知识发明与突破概率」「artifact provenance vs M2/M3 契约历史」「escalation band BP vs 角色属性/技能 XP」「creature memory vs 角色 memory」「`artifact_recorded` vs `artifact_moved` vs `artifact_destroyed`」在 M7-AC-01/02、06、07、08、12、14、15 中区分，验收记录不得混用。 |
