# M11 · 可玩的统一 UI：设计决议

状态：**设计已定，未实现、未试玩**。architect / `t_cf216b73` / 2026-12-28。基线 `origin/main` @ `1b1db0e`（M10 阶段 1 已合并，PR #23）。验收见 [M11 测试计划](M11_TEST_PLAN.md)。实现计划由下游 planner 写入 `docs/M11_PLAN.md`；本文定范围、边界、契约和验收门，不定卡号。

## 1. 结论

**M11 = M10 阶段 2 的玩家部分**：让默认入口从「能看、能推月」变成「能玩」。不开新玩法，不改规则。

| 问题 | 裁定 |
|---|---|
| 先收口 UI 还是转新玩法 | 先收口 UI。新入口目前没有任何玩家行动：`UiPort` 的写操作只有创建、推进、取消、保存、导入和目录登记（`src/ui/adapters/port.ts`） |
| 与 M10 阶段 2 的关系 | M11 取代 ROADMAP 的「M10 stage 2」行；[M10 设计](M10_UI_UNIFY.md) §5–§9 仍是页面与映射依据，本文冲突处以本文为准 |
| 开几种世界 | 两种，不是 D52 的三种：**生涯与天下（M6 引擎）**、**标准与传承（M9 引擎）**。新 UI 不开 M5 |
| 旧界面清理 | 不在 M11。旧入口、旧测试、旧 smoke 全部保留 |
| 编辑器 | 不在 M11，继续用旧入口 |
| 最小可玩交付 | 生涯与天下：新建 → 修行 → 旅行 → 合约 → 交锋 → 保存续玩（第一波，§8） |

## 2. 依据

### 2.1 源码事实

- 新 UI 13 个阶段 2 路由只有登记，访问即退回开始页（`src/ui/routes.ts` 的 `phase: 2`）。
- **M6 引擎执行 M5 的全部命令**。`M6_COMMAND_KINDS` 是 M5 的 18 种加 5 种，`executeM6Command` 对每种都有分支（`src/simulation/core/m6Engine.ts:2481-3561`）。旧 M6 界面只露出其中一部分，所以看起来像缺功能。
- M9 引擎只执行 10 种：推进、七个秘境操作、出生、选起点人物（`m9Engine.ts` 的 `M9_ENGINE_COMMAND_KINDS`），D40 有意如此。
- 旧 M9 界面没有秘境操作按钮（`m9View.ts` 不引用 `m7App`，也没有任何 `client.command` 调用）。M11 会第一次在 M9 世界里给出这些按钮。
- ESLint 禁止 `src/ui/**`（含 adapters）引用 `src/app` 和 `src/simulation`（`eslint.rules.js`）。M10 设计 §3.1 说 adapter 可复用旧纯 helper，与现行 lint 不符；D59 解决。
- 旧 smoke 全部走旧入口：`m4`–`m9` 与 `browser-smoke.mjs` 都打开 `legacy.html`。它们是合并门的必跑项，删旧界面会同时拆掉门。

### 2.2 只读探针（不是产品证据）

在本机 Node v26.15.1 加 fake-indexeddb 上，直接驱动 `M6EngineService` / `M9EngineService`。脚本在 architect 的 scratch 目录，不入库。

| 探针 | 结果 |
|---|---|
| 同一个 M6 世界，第 0 月 | 沙盒设置、资源转移、发合约、撤合约、授权、撤授权、切焦点、回避、接合约均 `applied` |
| 同一个 M6 世界，其后 | 修行、自由旅行 `applied`；第 2 月敌对交锋在 3 个种子上均 `applied` |
| M6 第 0 月交锋 | 3 个种子均被拒 `MONTH_EVENT_BUDGET_EXCEEDED`；第 2 月可行 |
| 同地空闲对手 | 3 个种子的第 1–6 月里，双数月 9 人、单数月 0 人 |
| 传授、逃脱、释放 | 只走到前置条件拒绝，**成功路径未验证** |
| M9 修行、旅行 | 拒绝 `INVALID_COMMAND` |
| M9 遗迹探索 | `applied`；该种子四处遗迹所在省都有在世人物 |

推进耗时（种子 `m11-scale-1`，每月平均毫秒）：

| 推进到第几月 | 1 | 6 | 12 | 24 | 36 | 48 |
|---|---:|---:|---:|---:|---:|---:|
| M6 | 361 | 1317 | 3257 | 4971 | 6382 | 7795 |
| M5 | 340 | 1449 | 3541 | 5174 | 6504 | 7871 |
| M9 | 402 | 1351 | 3257 | 5128 | 6670 | 未测 |

耗时随历史增长，三代引擎接近，所以选 M6 而不选 M5 没有性能代价。`m6Store.save` 每次重新校验整段历史和旧档头，这很可能是主因，**但没有做剖析**。M6 导出在第 48 月为 5,018,125 字符，按最近一年的增速，约第 90 月会超过 8 MiB 导出上限。

### 2.3 M10 阶段 1 留下、M11 必须先修的缺口

| 编号 | 缺口 | 证据 |
|---|---|---|
| G1 | UI 客户端对整个推进只有一个固定 120 秒计时器，进度消息不续时；到时后会话标为无法确认，客户端不再可用。按上表，第 36 月之后一次推 12 个月已接近此限 | `uiM9EngineClient.ts` `callM9`、`UI_M9_CLIENT_DEFAULT_TIMEOUT_MS`；浏览器内未复现 |
| G2 | 推进时 adapter 不传进度回调，界面拿不到已完成月数 | `adapters/m9.ts` `advance` |
| G3 | 新 UI 推进用 `interruptionPolicy: 'none'`，主角死亡不暂停；旧界面用 `important-events` | `adapters/m9.ts:444`、`m9App.ts` `buildM9AdvanceCommand` |
| G4 | 启动即加载 M9 adapter，相关块约 236 kB gzip，超出 120 KiB 软预算 | [M10 QA 报告](M10_QA_REPORT.md) S1-08 |
| G5 | M10 §4 有 14 行浏览器断言没有直接验证 | 同上 §4；M11 逐条收口，见测试计划 §4 |

### 2.4 任务卡点名但主干没有的文档

`docs/HANDOFF.md`、`docs/DESIGN_AUDIT.md`、`docs/REBUILD.md` 不在 `main`，也不在本仓库任何分支。我在参考仓库 ShinobiSim-Claude（本地副本 @ `955a28f`）找到并读了它们。

- HANDOFF 写「旧线已停用，不要并回 main」。**此说已过时**：之后 Controller 决定以旧线 M9 为 `main` 的最终树（`57fd593`）。不采用。
- REBUILD 描述另一套引擎，不适用于本仓库。
- DESIGN_AUDIT 审的是旧线代码。F-01（M7 起玩家不能做日常行动）与 F-02（遗迹初始文物拿不到）经本卡重读源码，在当前主干仍成立：`ruins.ts` 中 `heldArtifactId` 只在坍塌时清空。F-04 等其余条目未复核。

## 3. 范围

### 3.1 IN

1. 两种玩法的新建、存读、导入导出、单写者锁。
2. 生涯与天下：地图与旅行、修行与传授、合约与资源、交锋与俘虏、家族与授权、天下（建村、机构、研究、战争）。
3. 标准与传承：秘境七操作、历史起点与选人、Legends、快照与分支、模组安装管理、场景新建、规则展示。
4. 共用：人物技能与关系、传记、编年史完整筛选、情报、风物志、分享。
5. 开发者页接管三种调试写操作：出生、切焦点、寿命沙盒。
6. G1–G5。

### 3.2 OUT

| 不做 | 去向 |
|---|---|
| 编辑器与 12 月沙盒试跑（F41、F42） | 旧入口保留；列为 M12 候选 |
| 删除旧界面、旧入口、旧测试或改旧 smoke | M12 候选；进入条件见 §9 |
| M1–M4 诊断页、原始 LOG、旧档迁移（F04–F07 余项） | 旧入口保留 |
| 一个世界拥有全部命令 | 需要新引擎里程碑，由 Manager 定范围和预算 |
| 修 F-02、觉醒名额、数值、AI、事件、预算 | 属规则改动，另立里程碑；M11 只如实显示 |
| 改持久层性能 | 先剖析（§8 的 X1），结果回 architect 裁定 |
| M5 世界的新 UI 入口 | 不做；M6 已覆盖 |
| 云、账号、音频、外部图片字体、新运行时依赖 | 不做 |

### 3.3 功能族覆盖

编号沿用 M10 设计 §7。

| 功能族 | M11 落点 |
|---|---|
| F01–F03 | 新建、存档、推进：两种玩法 |
| F08、F09 | 地图：M6 可旅行，M9 只读 |
| F10、F11 | 合约与账目：M6 可写，M9 只读 |
| F12、F19 | 家族与授权：M6 可写，M9 只读 |
| F13、F14 | 交锋与俘虏：M6 |
| F15–F17、F27 | 职业、修行、传授、旅行：M6 可写，M9 只读 |
| F20–F22 | 编年史、传记、锁与暂停：两种玩法 |
| F23–F26 | 天下：M6 可写，M9 只读 |
| F28–F32 | 秘境：M9 |
| F34–F40 | 历史起点、快照、分支、Legends、分享、模组、场景、规则：M9 |
| F06（出生、焦点、教学）、F18、F33 | 开发者页；教学按普通功能进「修行」 |
| F04、F05 与 F07 余项、F41、F42 | 旧入口，见 §3.2 |

## 4. 决策 D56–D61（待同步 DECISIONS）

以下五行由 C0 卡逐字写入 `DECISIONS.md` 表末；本卡不改该表和计数。

| ID | Topic | Choice | Binding direction |
|---|---|---|---|
| D56 | M11 scope | A | M11 completes the player-facing part of M10 stage 2 and replaces the ROADMAP "M10 stage 2" row. It delivers every ordinary player action of the offered engines in the unified UI, plus three developer-only actions, with no simulation-rule, numeric, RNG, event, budget, schema or persistence change. The visual editor (F41-F42), M1-M4 diagnostics, raw logs, legacy migration and removal of legacy views stay out; the legacy entry, its tests and its smokes remain unchanged. A single world with all commands remains a separate engine-integration milestone owned by the Manager. D01-D55 otherwise unchanged. |
| D57 | Two player profiles | A | Amends D52: the unified UI offers exactly two profiles. Career and civilization play share one M6 world, because the M6 engine executes all M5 commands plus its five civic commands; standard, history and mod play uses M9. The unified UI does not create, load or import M5 worlds; M5 stays in the legacy entry. An M6 session carries both existing labels career-combat and civilization, and an M9 session carries standard-legacy. Standard and history remains the preselected profile in M11. No world changes engine, and a missing capability is explained with a separately confirmed new-world flow. D52 otherwise unchanged. |
| D58 | Intents, preflight and view reads | A | Pages send typed intents without command ids, actor ids or revisions; adapters build native commands. Before a confirmed action the worker may run the same pure engine command on the loaded state and discard the result, returning only acceptance or the rejection code, plus odds from engine-owned formulas; it never returns a rolled outcome, reports a roll-dependent rejection only as a fixed caution, and never writes state, history, RNG or storage. Allowed worker and engine additions are limited to: M6EngineService readPresentationSource and preflight, M9EngineService preflight, one additive odds export in m9Engine.ts, exporting thresholdsFor from ruins.ts, and additive ui.read.v1 kinds and engine scope. Existing command, query, protocol and archive tables stay frozen. |
| D59 | Reuse of legacy pure helpers | A | Only src/ui/adapters may import an explicit allowlist of DOM-free src/app modules: localization, m5App, m5History, m6App, m6Localization, m7App, m7Localization, m8App, m8Localization, m9App and m9Localization. Views, main, diagnosticApp, m4Playtest, mapRenderer and m9Editor stay banned. Parameter types in those helpers may be widened structurally with no runtime change; adapters never cast one engine state to another. Files are not moved in M11. src/simulation stays banned in all of src/ui. |
| D60 | M11 evidence and gate | A | requiredCheckIds('m11') is the fourteen m10 checks plus smoke:m11, fifteen in total, pre-registered on main by a separate M10-titled maintenance PR. smoke:m10 stays unchanged and green. A machine-checked action ledger maps every intent and management operation to a profile, route, control, unit case and browser case; missing, duplicate or orphan entries fail. Staged, sandbox and fault-injected evidence is labelled and never replaces natural evidence. Legacy removal requires a later reviewed milestone. |
| D61 | Worker preflight wire and scope | A | Amends D58's preflight output additively without a ui.read.v1 version bump: the worker preflight value is unified to the required fields {revision, status:'allowed' or 'rejected', code:string or null, caution:WireCaution or null, odds:WireOdds}. WireCaution = 'ARTIFACT_HOLDER_CAP' is a closed set that may only be extended, never changed. WireOdds has the same four kinds verbatim as C1 PreflightOdds ({kind:'none'}, {kind:'chance',chanceBP}, {kind:'outcomes',outcomes:[{outcome,chanceBP}]}, {kind:'multi-step'}). The wire carries no label and no Chinese caution text; the adapter maps them per D59's DOM-free helper into OddsOutcome.label and one fixed caution sentence. A rejection always carries caution:null and odds:{kind:'none'}. validatePreflight is fail-closed: kind whitelist, integer chanceBP in 0..10000, non-empty outcomes with unique ids, and only allowed may carry non-none odds. When same-source odds cannot be computed the worker throws instead of returning none. A full holder returns status:'allowed' with caution:'ARTIFACT_HOLDER_CAP', decided directly from the state (countIntactArtifacts >= maxHeldPerCharacter) and never inferred from whether the engine returned ARTIFACT_HOLDER_CAP; that engine rejection code always maps to allowed/code:null in worker preflight while other rejection codes pass through unchanged. Realm entry is allowed; outcomes use realm_trapped = trapBP and realm_trial_passed = trialBP+1, two separate conditional probabilities per month while not trapped, not multiplied and not normalized, with values from REALM_RULES. Ruin exploration outcomes are fixed order loot, lore, open, ward_strike, zero probabilities kept and always summing to 10000, computed by the engine's actual mapping. confront_creature gives chance (creatureConfrontSuccessBP); attempt_escape gives chance from the preflight event's payload.chanceBP discarding rollBP; start_combat gives multi-step; all other commands give none. W2 owns is extended to src/workers/{m6EngineService,uiM6EngineService,uiM6EngineClient,uiReadQueries,uiEngineTransport}.ts and the preflight assertions in tests/workers/uiM6Sidecar.test.ts; the M6 protocol tables and D58's frozen existing command, query, protocol and archive tables stand, with this row authorizing only additive preflight return fields. D61-e (amends D61): the preflight allowed/rejected conclusion comes from state only, never from RNG. For explore_ruin, before applying the D61-d mapping the worker first runs a roll-independent deterministic budget floor check: state plus history plus exactly one synthesized public_command/ordinary_command emission are fed to the existing checkM9EventBudget (one event is the minimum event count of any successful exploration, and the check is monotone in event count, so a failed floor rejects every roll). A failed floor returns rejected / code=<that budget code> / caution:null / odds:{kind:'none'}, whether or not the holder is full. Full holder × exhausted budget is fixed to rejected / PUBLIC_COMMAND_BUDGET_EXCEEDED / caution:null / odds:{kind:'none'}, rejecting allowed + caution:'ARTIFACT_HOLDER_CAP'. When the floor passes, the D61-d mapping is unchanged (engine ARTIFACT_HOLDER_CAP still maps to allowed + caution:'ARTIFACT_HOLDER_CAP' + outcomes). Ordering rules: (a) first match wins, in the order deterministic command schema/argument/precondition-state rejections (the engine's existing plan preconditions, e.g. RUIN_NOT_FOUND) → deterministic budget rejection (the floor check) → roll-related D61-d mapping; (b) a deterministic state rejection always outranks roll-related mapping and may never be mapped to allowed; (c) when one state hits several deterministic conditions, the engine's original order stands (no reordering, no rejection-code changes) and preflight returns the engine's first rejection code; (d) full holder × exhausted budget returns the fixed rejected above. Ownership: src/simulation/core/m9Engine.ts may add and only add one pure function export, m9ExecutionBudgetFloor(state: M9WorldState, commandId: string, archive: M9ArchiveBudgetContext): M9BudgetFailure or null (no RNG, no writes, no state clone); a missing or invalid commandId does not trigger this check. |
| D62 | Additive read-only app exports (amends D59) | A | Amends D59: `src/app/m6App.ts` may gain additive, pure, read-only exports that expose existing content or simulation results to `src/ui/adapters`. They may not add or restate rules or change existing exports. M11 adds exactly four: blueprint slots and required knowledge, knowledge research cost and prerequisites, office-scoped permission ids, and the succession ranking. |

**否决的方案**

- *按 D52 做三种玩法*：M5 与 M6 重复，多一套 worker、adapter、存档和测试矩阵，玩家还要在「能打仗」和「能交锋」之间二选一。
- *把日常命令加进 M9*：玩家体验最好，但要改冻结引擎、预算和 D40，属于新引擎里程碑，不能夹在 UI 里程碑里。
- *M11 直接做引擎整合*：默认入口会继续没有玩法，而且页面最终仍要做。本设计的页面只认 intent 和 DTO，以后换引擎时可以复用。
- *在 UI 重写可用性判断*：会产生第二套规则。改用同一引擎预检。
- *把旧 helper 搬到新目录*：涉及大量文件与旧测试路径，对玩家没有收益；清理里程碑再做。
- *同时删旧界面*：会拆掉 7 个必跑 smoke 的载体。

## 5. 架构

```
pages ──intent / DTO──> actions ──> router ──> adapters/m6 ──> uiM6 worker ──> M6EngineService
                                        └────> adapters/m9 ──> uiM9 worker ──> M9EngineService
```

### 5.1 路由与会话

- 新增 `src/ui/adapters/router.ts`，实现 `UiPort`，同一时刻只持有一个引擎 adapter。换世界时先释放旧 client 和锁，再开新的。
- `main.tsx` 改为加载 router。目录与外壳解析随 router 加载；M6、M9 adapter 按需动态加载（G4）。
- `EngineId` 与 `CapabilityLabel` 类型不变。收到 `m5` 的目录项或文件时返回 `UNSUPPORTED_ENGINE`，零写入，提示改用旧入口。
- M6 没有分支，`branchId` 固定 `main`，锁键 `${worldId}:main`。旧 M6、M9 界面**不取锁**，新旧标签页同开时由存储层的 `expectedPreviousRevision` 兜底；冲突显示为「未写入，请重新打开」。

### 5.2 端口契约（C1 冻结）

在现有 `UiPort` 上增加四个方法，其余签名除下述两处外不变：

```ts
execute(scope, intent: UiIntent): Promise<PortResult<IntentOutcome>>
preflight(scope, intent: UiIntent): Promise<PortResult<PreflightResult>>
readDomain<K extends DomainKind>(scope | null, query: DomainQuery<K>): Promise<PortResult<DomainDto<K>>>
manage(scope | null, op: ManageOp): Promise<PortResult<ManageOutcome>>
```

- `createWorld` 的输入改为按引擎区分的联合：M6 为名称、种子、职业；M9 为名称、种子、职业、历史起点**或**场景。历史起点与场景互斥（D49）。
- `advance` 的结果增加 `outcome`（`completed` / `cancelled` / `interrupted`）、已完成月数和暂停原因；进度经回调进入 `operation.progress`。两种引擎都用 `important-events`（G3）。
- `IntentOutcome` 含新 revision、近况和本次产生的叙事事件。
- `PreflightResult = { revision, allowed, reason, caution, odds }`。`caution` 是固定提醒，可为空（§7 第 4 条）。`odds` 为 `none`（确定）、`chance`（单一成功率）、`outcomes`（各结果概率）或 `multi-step`（多步模拟，不给胜率）。
- `UiActions` 对应增加 `execute`、`preflight`、`readDomain`、`manage`。前者和 `manage` 的写操作走现有串行写生命周期；预检和读取沿用 M10 三读门面的过期检查，不改全局状态。
- 新逻辑放 `src/ui/intentActions.ts`，由 `actions.ts` 注入现有的串行写函数。`actions.ts` 已有 1708 行，不再往里堆。

### 5.3 intent 与管理操作

`src/ui/intents.ts` 只含类型和一张能力表。普通动作 27 种，开发者动作 3 种，与引擎的非推进命令一一对应（M6 22 种、M9 9 种；出生两边都有）。

| 页面 | M6 intent | M9 intent |
|---|---|---|
| 地图 | `start_free_travel`、`start_travel`（合约行程） | — |
| 修行 | `start_training`、`start_teaching` | — |
| 合约 | `create_contract`、`accept_contract`、`cancel_contract`、`transfer_resources` | — |
| 交锋 | `start_combat`、`avoid_conflict`、`attempt_escape`、`release_captive` | — |
| 家族 | `set_delegation`、`revoke_delegation` | — |
| 天下 | `found_village`、`found_institution`、`start_research`、`declare_war`、`propose_peace` | — |
| 秘境 | — | `explore_ruin`、`confront_creature`、`offer_pact`、`break_pact`、`transfer_artifact`、`enter_realm`、`leave_realm` |
| 传承 | — | `select_start_character` |
| 开发者 | `create_birth`、`set_focus`、`set_sandbox_settings` | `create_birth` |

`ManageOp`（仅 M9）：快照的建、删、恢复；分支的建、改名、删、打开；模组的安装、启停、删除、导出。校验模组是只读，走 `readDomain`。恢复快照和打开分支会换作用域：epoch 加一、换锁、登记目录。恢复总是开新分支，不倒写源分支（D43）。

模组操作可以在没有会话时进行；当前是 M6 会话时，页面说明原因并提供返回开始页。

### 5.4 worker 侧

- 新增 `uiM6EngineWorker/Service/Client`，结构照 `uiM9*`。两个 client 的公共传输部分抽成 `uiEngineTransport.ts`，`uiM9EngineClient` 的导出面不变。
- **G1**：超时改为「多久没有动静」。每条进度消息重置计时，默认仍为 120 秒；真正无响应时仍按无法确认处理。
- `M6EngineService.readPresentationSource()` 与 M9 同义：等写队列排空，再同步取 state 与完整 history。M6 的完整历史须来自存储，`state.events` 只是保留窗口。
- `preflight(command)` 等写队列排空后，用与 `executeNow` 相同的归档上下文调用同一个纯引擎函数，丢弃结果，只返回接受或拒绝码。正式执行仍带 `expectedRevision` 重新校验。
- `ui.read.v1` 增加引擎 `m6` 和读取种类 `world`。`world` 一次返回同一 revision 的状态与原生查询行，不含 `events` 和 `commandLog`。协议只在同版本的页面与 worker 之间使用，不落盘，因此不升版本。
- 现有 `dashboard`、`people`、`person`、`chronicle` 投影改为接受两种引擎的公共字段；对 M9 的输出必须逐字段不变。
- M9 世界显示文明数据时，worker 内可沿用 `m8Queries.ts` 已有的单点窄化做法调用 M6 查询，并以测试证明结果只依赖公共切片。adapter 不得做这种转换。

### 5.5 概率来源

| 动作 | 显示 | 来源 |
|---|---|---|
| 遗迹探索 | 各结果概率（outcome id 固定顺序：loot、lore、open、ward_strike，零概率保留） | `thresholdsFor` 导出，经 `m9Engine.ts` 新增的 odds 导出，按引擎实际映射（含 lootable / wardBroken 分支的合并）计算，四条和 = `rollScaleBP`=10000，与引擎共用规则常量 |
| 对抗异兽 | 成功率 | 已导出的 `creatureConfrontSuccessBP`，同上 |
| 逃脱 | 成功率 | 预检事件 `captive_escape_succeeded` / `captive_escape_failed` 的 `payload.chanceBP`；丢 `rollBP` 与整个 outcome；找不到事件则 worker 抛错 fail-closed |
| 进入灵域 | 入场确定（`allowed`）；`realm_trapped` / `realm_trial_passed` 为每月、未受困时的两条分列条件概率 | 引擎 `REALM_RULES`（`trapBP` / `trialBP+1`），同上；不相乘不归一 |
| 交锋 | 多步模拟，不给胜率 | — |
| 其他 | 确定，不显示概率 | — |

拿不到同源概率时，动作禁用并说明原因，不在 UI 里估算。

### 5.6 投影与代码体积

- adapter 取 `world` 视图并按作用域与 revision 缓存，用 D59 允许的 helper 生成中文 DTO。组件拿不到原生状态。
- 每个领域 DTO 带可选目标和 `actions: { kind, enabled, reason }[]`。列表级禁用原因用现有 helper；没有现成 helper 的动作先可点，由确认框打开时的预检给结论。
- `src/ui/pages/` 现为静态全量加载。阶段 1 的 9 页保持静态，新增页改用懒加载；每页有加载态，块加载失败时显示错误并可重试。

## 6. 页面

共同状态、390px、44px、焦点和三段错误沿用 M10 §5.2 与 §6。以下只写 M11 新增要求。

| 页 | M6 | M9 | 必须说清的事 |
|---|---|---|---|
| 新建 | 名称、种子、职业 | 再加历史起点或场景 | 两种玩法各能做什么、不能做什么；默认仍是标准与传承 |
| 近况 | 行动入口、进行中活动剩余月数 | 秘境入口 | 主角死亡暂停、继任或旁观 |
| 地图 | SVG 八省、路线、旅行 | 同图只读 | 图旁必有等价列表；不加载 three.js |
| 修行 | 职业、技能、修行、传授 | 只读 | 进行中不可再开；传授需 100 经验 |
| 合约 | 发、接、撤、转移、账目 | 只读 | 成本与期限在确认前；无权限的原因 |
| 交锋 | 对手、盟友、目标、条件命令、回避、逃脱、释放 | 说明并引导另开世界 | 第 0 月不能交锋；对手修行中时提示推进后再看 |
| 家族 | 亲属、继承顺位、授权 | 只读 | 谱系配文字列表 |
| 天下 | 国家、聚落、机构、研究、战争 | 只读 | 宣战二次确认；战争不等于交锋 |
| 秘境 | 说明并引导另开世界 | 六类与七操作 | 人物须在当地，M9 不能旅行，应在起点月选人；遗迹封存文物目前无法取得，不得暗示能拿到 |
| 传承 | 说明 | 起点人物、Legends、快照、分支 | 上限 4 分支、4 快照；删除确认写明影响 |
| 模组与场景 | 说明 | 安装、启停、删除、导出、场景新建 | 被世界固定时在点击前显示原因；新的成功清掉旧的校验错误（M9 QA D2、D4） |
| 人物、传记、编年史 | 技能、关系、分类传记 | 再加特质、计量、规则史 | 去掉全部「阶段2接入」文案；缺档如实说明 |
| 情报、风物志 | 只读 | 只读 | 只列客观资料，不发明信念系统 |
| 存档与分享 | 文件上限 8 MiB | 文件上限 16 MiB | M6 显示最近导出体积；超限前提醒，超限后说明本地存档仍可用 |
| 开发者 | 出生、焦点、寿命沙盒 | 出生 | 标明会影响本局；其余工具仍在旧入口 |

`editor` 路由保留登记，原因改为「请在开发者页打开旧工具」。

## 7. 不变式

实现与测试都以此为准。

1. 同一引擎、种子和 intent 序列，UI 路径与直接调用引擎的状态哈希、历史校验和、事件字节相同。
2. 任意次数的预检和读取不改变状态、历史、RNG 和存储，也不改变之后的执行结果。
3. 预检返回值不含掷骰结果，也不能从中推出。
4. 同一 revision 下，预检与立即执行对「接受或拒绝码」的结论一致。唯一例外：遗迹探索的 `ARTIFACT_HOLDER_CAP` 只在掷出遗物时才拒绝。预算未耗尽且持有已满时，预检一律返回同一条固定提醒，不随掷骰变化。同一状态命中多个拒绝条件时，预检按引擎既有顺序返回首个拒绝码；确定性预算拒绝优先于 `ARTIFACT_HOLDER_CAP` 的提醒映射（持有已满且当月公共命令预算耗尽 ⇒ rejected / PUBLIC_COMMAND_BUDGET_EXCEEDED）。
5. odds 与引擎判定同源：对生成的世界，引擎的实际结果落在预览给出的区间内；事件带 `rollBP` 时逐值比对。
6. 会话只有一个引擎；换世界后，迟到的成功或失败都不落入新会话。
7. 能力表之外的 intent 在 adapter 就被拒绝，不发往 worker。
8. M9 的 10 命令、11 查询、26 操作、golden 与 compat 字节不变。
9. 能力表、intent 类型与两引擎可执行命令集合一致，机器比对。

## 8. 实施分波与依赖

供 planner 拆卡。parent 只写真代码依赖，同文件冲突交合并队列。

| 代号 | 内容 | 主要 owns | 真依赖 |
|---|---|---|---|
| P0 | m11 预登记（独立维护 PR，§10） | `tools/v2-gate.ts`、相关 `tests/tools`、`TESTING.md` | 无 |
| C0 | 文档与计数同步（§11） | `DECISIONS.md` 等 | 无 |
| C1 | 契约：model、port、intents、领域 DTO、能力表、路由表、lint 白名单、helper 类型放宽 | `src/ui/{model,intents,domains,routes,route-policy}.ts`、`adapters/port.ts`、`eslint.rules.js`、契约测试 | 无 |
| W1 | 传输抽取、超时、读协议、M6 侧车与预检 | `uiEngineTransport.ts`、`uiRead*`、`uiM6*`、`m6EngineService.ts` | C1 |
| W2 | M9 预检与 odds | `m9EngineService.ts`、`m9Engine.ts`、`ruins.ts`、`uiM9*` | W1 |
| A1 | router、M6 adapter、外壳与 intent 动作 | `adapters/{router,m6,portable,labels}.ts`、`intentActions.ts`、`actions.ts`、`main.tsx` | W1 |
| A2 | M9 adapter 扩展与管理操作 | `adapters/m9*.ts` | A1、W2 |
| U1 | 新建、近况、人物、编年史、存档改造 | 对应页面 | A1 |
| U2 | 地图、修行、合约 | 对应页面 | A1 |
| U3 | 交锋 | 对应页面 | A1 |
| U4 | 家族、天下 | 对应页面 | A1 |
| U5 | 秘境 | 对应页面 | A2 |
| U6 | 传承 | 对应页面 | A2 |
| U7 | 模组与场景、分享 | 对应页面 | A2 |
| U8 | 情报、风物志、开发者 | 对应页面 | A1（M9 出生另需 A2） |
| T1 | `smoke:m11` 与动作台账检查 | `tools/m11-browser-smoke.mts`、`tools/m11-smoke/`、`package.json` | C1；各场景随页面补齐 |
| X1 | 推进耗时剖析，只出数据 | `artifacts/m11-perf/` | 无 |
| Q1 | 第一波可玩验收 | 证据目录 | U1、U2、U3、T1 |
| Q2 | 全矩阵验收 | 证据目录、QA 报告 | 全部实现卡的合入 |
| K | checkpoint：gate → architect → master-reviewer → Manager | PR | Q2、P0 |

- **第一波**：C1、W1、A1、U1–U3、Q1。Q1 不过，先修再继续验收后面的页；第二波的编码不必等待。
- C1、W1、W2 改契约或 worker，跑完整 `npm run check`，并由 master-reviewer 看重大变更。
- 冲突热点：`actions.ts`、`style.css`、`package.json`、`tests/tools/m6BrowserSmoke.test.ts` 的脚本白名单。页面样式各自建文件，不加进 `style.css`。
- X1 不阻塞任何卡。若在真实浏览器里确认慢，优化方案回 architect 裁定，不得在 M11 卡内顺手改持久层。

## 9. 后续里程碑候选（不在本次授权内）

1. **引擎整合**：一个世界拥有全部命令，并处理 F-02、觉醒名额。对玩家价值最大，是新引擎、新 schema，需 Manager 定预算。
2. **清理**：迁编辑器和诊断工具，删旧界面。进入条件：M11 台账全绿；34 个旧 app 测试逐个有替代；7 个旧 smoke 有改接方案；合并门的必跑项变更单独审批。

若 1 先做，2 的工作量会变，建议先定 1。

## 10. gate 预登记（独立维护卡 P0）

现状：`origin/main` 的 `MILESTONE_EXTRA_CHECK_IDS` 只到 `m10`。不先登记，`M11:` 标题的 PR 会在 CI 解析里程碑时失败，`gate:merge` 也会拒绝。

- PR 标题用已登记的里程碑：`M10: gate maintenance — pre-register m11`，base 为 `origin/main`。
- 增加 `m11` 行：m10 的 7 个附加项加 `smoke:m11`，连同 7 个基础项共 15；`CHECK_LABELS['smoke:m11'] = 'M11 浏览器冒烟'`。
- 同步 `gateV2`、`gateV2Cli`、`ciMilestone`、`ciWorkflow`、`evidenceManifest`、`evidenceManifestCli`、`mergeGate`、`mergeGateCli` 测试与 `TESTING.md`。「拒绝未知里程碑」的负例保留，把 `m11` 加入已知集合，并补 `m11` 缺行时被拒的用例。
- 不加 `package.json` 的 `smoke:m11`（属 T1），不改 workflow、nightly 任务和 m10 口径。
- 该 PR 自身按 m10 的 14 项过门，并需 architect 与 Manager 两条批准评论。必须在 M11 PR 之前合入，再同步到集成分支。

## 11. C0 同步清单

1. §4 五行逐字写入 `DECISIONS.md` 表末；表外「validates exactly 55 table rows」改为 60，并加 M11 同步说明。D01–D55 原文不动，D52 的修订由 D57 表达。
2. `tools/check-docs.ts` 与 `tests/tools/docsInventory.test.ts` 的计数 55 改 60；历史日志和报告里的 55 不改。
3. `ROADMAP.md`：M10 stage 1 标为已合并（PR #23，`1b1db0e`）；M10 stage 2 行由 M11 行取代；M12 只写候选，不写承诺。
4. `STATUS.md` 追加 M11 启动记录，写明未实现。
5. `OPEN_QUESTIONS.md`：更新「Unified world」行，加入 F-02 和推进耗时两条 backlog。
6. `docs/M10_UI_UNIFY.md` 顶部加一行指向本文，正文不改。

## 12. 风险与未验证

| 风险 | 处理 |
|---|---|
| 长局变慢。Node 探针中 M6 第 48 月约 8 秒一个月，浏览器数值未知 | G1、G2 先修；X1 出数据；Q2 报告真实耗时，不写成通过门 |
| M6 约第 90 月后可能无法导出 | 提前提醒；不放宽上限 |
| 两种世界仍不能合一，玩家可能失望 | 新建页和帮助直说；§9 候选 1 |
| 预检成本与一次命令相当 | 只在确认框打开或表单稳定后触发，不对列表逐项预检 |
| 新增 odds 导出与引擎漂移 | 不变式 5 的属性测试 |
| `smoke:m8` 曾在 PR #23 的一次 CI（run 52195121496）失败，之后的 head 通过 | 不放宽断言；再次出现时单独开修复卡 |

**未验证**：本文全部界面与流程；M6 侧车、预检和 odds 的实现；传授、逃脱、释放的成功路径；真实浏览器中的耗时与内存；懒加载后的体积；Safari、Firefox、读屏软件和真机触控。

**权限**：架构、契约和 D 行由 architect 定；预算、新里程碑和最终签收归 Manager。实现中若需要 D58 清单之外的引擎、worker 或持久层改动，停手并升级 architect。
