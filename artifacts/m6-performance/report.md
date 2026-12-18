# M6-C15 性能 · 先剖析后有界优化（D33 / M6-T-23 / M6-AC-22）

日期：2026-12-18 HST
分支：`wt/t_a1ab99f4`（worktree `.worktrees/t_a1ab99f4`，基线 `wt/t_82574c28`@`6e17bb4`；代码提交 `2726814`；另有基线既有 lint 修复 `75a5e07`，见 §6）
设备/运行时：node `v26.12.1`（Hermes 内置）、`darwin arm64`、`Apple M4` ×10、内存 25.77 GB；所有测量同机同日同会话。
证据均在本目录：
- `profiles/`（真实 V8 `.cpuprofile`，3 份：优化前、模块级实现 after（历史）、调用作用域实现 after2）
- `profile-summary*.json`（剖析聚合）、`profile-run*.json`（4 个月剖析运行）
- `m5-baseline*.json`、`m6-baseline-{before,after,after2}.json`（12 个月基线）
- `analyze-cpu-profile.mjs`（可直接复跑）

## 1. 结论摘要

- **剖析（实测，不是推测；优化前）**：按设计 §11 的候选在 `tools/m6-performance-baseline.ts` 上用 `node --cpu-prof` 剖析 civics 活跃的 `m6-campaign-1` 世界（4 个月，4 个月 tick 样本 + 1 次生成 + 最终档案校验，共 3664.39 ms / 579 个采样点）。设计猜测**部分证实、部分推翻**：
  - **证实**：两次全量严格 schema 校验是月 tick 的绝对大头——在 `advanceM6Month` 的 1441.4 ms 自身耗时中，月末 `schema.parse(draft)` = 777.3 ms（53.9%）、月初 `schema.safeParse(state)` = 463.7 ms（32.2%），合计 **1241.0 ms = 86.1%**；zod 库自身采样 2832.19 ms（占全程 77.29%）。实际模拟流水线（`progressM1Activities` 68.3 ms、`runM1IdleDecisions` 59.2 ms、`runM6CivicsMonthly` 16.6 ms 等）只占小头。
  - **推翻**：`structuredClone(state)` **不在** `advanceM6Month` 子树内（0 样本）；全程唯一 `structuredClone` 节点为 **3.08 ms（0.08%）**，调用链是 `upgradeM5StateToM6 ← createM6World`（世界生成路径），不属于月 tick。结论「`structuredClone` 不是瓶颈」仍成立，但此前报告把它记在 `advanceM6Month` 子树是误归因，已在本版修正。
  - 另：`tools/m6-harness.ts` 的 `checkM6WorldInvariants` 在 4 个月运行中耗时 1079.1 ms（含最终档案校验），**不计入引擎月 tick 计时**，不在本卡优化范围。
- **有界优化（当前实现：调用作用域，符合设计 §11 原文「同一次 advance 内」）**：`src/simulation/core/m6Engine.ts` 不存在任何跨顶层调用存活的模块级校验缓存。只有 `executeM6Command` 的 `kind === 'advance'` 逐月循环内新建一个局部 `WeakMap<M6WorldState, string>`（键为对象身份 + 校验时 `office→province` overlay 键）；循环入口以命令入口已完成完整严格校验的输入 state 作为种子，第 2..N 月对同一次调用内上一月引擎产出且已通过月末严格 `schema.parse` 的 draft 跳过重复的月初 `schema.safeParse`。顶层 `advanceM6Month` 与顶层 `executeM6Command` 入口**每次都做完整月初/入口严格校验**，不读取/写入任何跨调用缓存；其他命令路径不再写缓存。语义与「优化前」一致，不削弱任何校验。
- **门槛判定（本轮重测，当前调用作用域实现，同机同日）**：M6 月 tick **p50 = 1034.55 ms** vs M5 **p50 = 1079.71 ms** → 比值 **0.958× ≤ 1.5× = 通过（passed）**（`m6-baseline-after2.json` / `m5-baseline-after2.json`）。历史 `m6-baseline-after.json` 的 551.09 ms 属于已被审查否决的**模块级跨调用缓存实现**，保留作历史证据，**不代表当前实现**。当前实现下 p50 回升的原因是：`tools/m6-performance-baseline.ts` / `tools/m6-harness.ts` 的 `driveM6Months` 逐月调用顶层 `advanceM6Month`，按 §11 收窄后的语义每次都是顶层调用、必须完整校验；调用作用域跳过只在单次多月 `executeM6Command('advance', months>1)` 内生效（`tests/performance/m6AdvanceValidation.test.ts` 以金丝雀证明 3 个月命令内仅命令入口 1 次 `safeParse`）。
- **D33 披露**：当前实现 M6 p50 仍略低于 M5 基线（0.958×）。按 D33 与卡约定如实报告；是否由 architect 追加 D 行重定基线由 architect 决定，**本卡未改 `DECISIONS.md`**。
- **不变量**：`npm run golden:run` 五个哈希与 `6e17bb4` 完全一致：`public-24m` `sha256:33441a2f…15ae`、`lineage-staged` `sha256:1f648e80…6c64`、`m6-public-24m` `sha256:2b72d75e…3980`、`m6-staged-war-36m` `sha256:24f48dd1…d79d8`、`m6-natural-emergence-120m` `sha256:8efa6fdb…34e5`，全部 PASS；`tests/integration/m6*.test.ts` 与 `tests/integration/golden-run.test.ts` 全过；`npm run check` exit 0。

## 2. 剖析证据

### 2.1 优化前（`profiles/CPU.20261218.041315.52481.0.001.cpuprofile`）

命令（卡指定，`--help` 已先确认参数）：

```
node --cpu-prof --cpu-prof-dir artifacts/m6-performance/profiles --import tsx \
  tools/m6-performance-baseline.ts --seeds m6-campaign-1 --months 4 \
  --output artifacts/m6-performance/profile-run.json
```

- 真实样本：`wallRuntimeMs = 3511`；`.cpuprofile` 采样 579 个样本 / 3664.39 ms（含进程启动与 tsx 转译，不只 tick）；被测数据为 1 个种子 × 4 个月（月 tick 实测 `tickDurationsMs = [177.72, 295.72, 420.93, 601.85]` ms，p50=295.72，storage state=583,118 B / events=337,769 B）；JS 堆峰值 75,345,864 B、RSS 峰值 222,232,576 B。
- 聚合（`artifacts/m6-performance/profile-summary.json`，脚本 `analyze-cpu-profile.mjs`）：
  - 按来源类别 self 时间：zod 2832.19 ms（77.29%）、unknown 526.34 ms（14.36%）、engine-core 166.51 ms（4.54%）、node-internal 60.68 ms（1.66%）、civics 16.58 ms（0.45%）、tools 12.19 ms（0.33%）。
  - `advanceM6Month` 子树 inclusive = 1441.4 ms（4 个月 tick 实测合计 1496.2 ms）；其直接子树：
    | 子调用 | inclusive ms | 占 `advanceM6Month` |
    |---|---|---:|---:|
    | 月末 `schema.parse(draft)`（zod classic `_parse`） | 777.3 | 53.9% |
    | 月初 `schema.safeParse(state)` | 463.7 | 32.2% |
    | `progressM1Activities` | 68.3 | 4.7% |
    | `runM1IdleDecisions` | 59.2 | 4.1% |
    | `runM6CivicsMonthly` | 16.6 | 1.2% |
    | **`structuredClone`（`advanceM6Month` 子树内）** | **0 样本** | **0%** |
    | 其余（content/registry/rng 等） | < 30 合计 | < 2% |
  - `structuredClone` 的唯一采样节点 3.08 ms 位于 `upgradeM5StateToM6 ← createM6World`（世界生成路径），不在 `advanceM6Month` 子树。
  - 说明：剖析是采样式估计，单函数绝对毫秒有约 ±10% 运行间噪声；表中除 `structuredClone` 外沿用同一剖析文件 `CPU.20261218.041315` 的聚合值。设计原文引用的 `m5Engine.ts:2306-2308 / :2314 / :2855` 是 M5 流水线对应点；M6 引擎在同构流水线的 `advanceM6Month` 中做同样两次全量严格校验。

### 2.2 历史 after（模块级实现，已否决，仅留档）

`profile-run-after.json` / `profile-summary-after.json` / `profiles/CPU.20261218.042435.55083.0.001.cpuprofile` 是 C15 原实现（模块级 `engineValidatedStateOverlays`）的剖析证据，保持不变仅作历史记录：4 月 tick `tickDurationsMs = [191.48, 222.79, 289.04, 411.12]` ms（p50 222.79），`advanceM6Month` 子树 1120.55 ms，其中 `safeParse` 30.72 ms（仅第 1 月）、`parse` 871.74 ms、`structuredClone` 0 样本。该实现允许跨顶层调用跳过月初校验，违反设计 §11 范围，已被本卡替换。

### 2.3 当前 after2（调用作用域实现）

命令：

```
node --cpu-prof --cpu-prof-dir artifacts/m6-performance/profiles --import tsx \
  tools/m6-performance-baseline.ts --seeds m6-campaign-1 --months 4 \
  --output <scratch>/c15fix/profile-run-after2.json
```

- 产物：`profile-run-after2.json`、`profile-summary-after2.json`、`profiles/CPU.20261218.084259.97867.0.001.cpuprofile`（head `2726814`，clean=true）。
- 样本：817 个采样点 / 4318.93 ms；4 月 tick `tickDurationsMs = [215.79, 340.20, 497.00, 702.05]` ms（p50=340.20，受运行间噪声影响，门槛只取 12 个月基线）；`advanceM6Month` 子树 inclusive = 1706.16 ms。
- 直接子树：月末 `schema.parse(draft)`（`_parse`）891.15 ms，月初 `schema.safeParse(state)` 569.11 ms（4 个月各 1 次），`progressM1Activities` 94.01 ms，`runM1IdleDecisions` 81.84 ms，`structuredClone` 10.26 ms（占 `advanceM6Month` 子树 0.60%，仍非瓶颈），`runM6CivicsMonthly` 11.25 ms，其余小项 <20 ms。
- 与历史 after 的差异符合预期：基线剖析工具使用顶层逐月 `advanceM6Month`，每轮都是独立顶层调用，按收窄后的语义完整执行月初严格校验；不再出现模块级跨调用缓存造成的 `safeParse` 降至 1 次的现象。

## 3. 有界优化（做了什么、为何安全）

文件：`src/simulation/core/m6Engine.ts`（仅此一处生产代码；`m6State.ts` 未改）。

- 删除模块级 `engineValidatedStateOverlays`；改为类型 `ScopedValidatedStateOverlays = WeakMap<M6WorldState, string>`（m6Engine.ts:328）。缓存只在 `executeM6Command` 的 advance 分支内创建并随调用结束丢弃。
- `executeM6Command` 入口（m6Engine.ts:2359-2366）：无条件执行 `schema.safeParse(state)`，不再查询任何跨调用缓存。
- `executeM6Command` 的 `kind === 'advance'` 循环（m6Engine.ts:2377-2383, 2404-2408）：新建局部 `WeakMap`，以入口刚完整校验过的 `state` 及对应 overlay 键入种；循环内逐月调用内部函数 `advanceM6MonthInternal(..., validatedStateOverlays)`。入口与其它命令分支在成功后不再写入任何模块级缓存（旧 :2435、:3869 删除）。
- `advanceM6MonthInternal`（m6Engine.ts:3911-3953）：仅当 `validatedStateOverlays?.get(state) !== overlayKey` 时执行 `schema.safeParse(state)`；月末 `schema.parse(draft)` 成功后仅在本次作用域 map 中记录 `draft`（m6Engine.ts:4683-4684）。
- 导出入口 `advanceM6Month`（m6Engine.ts:4716-4722）固定以 `null` 调用内部函数：任何顶层调用都完整执行月初严格 `schema.safeParse`，即使传入的正是上次引擎返回的对象。
- 语义边界（真实描述，不再声称「提交前总会拒绝」）：
  - 顶层 `advanceM6Month` / 顶层 `executeM6Command` 每次都对传入 state 做完整严格校验；上次调用返回的对象被就地篡改（`currentMonthBirthCount`、`currentMonthCommandExecutionIds`、`currentMonthEventCount` 等重算字段，或任何其它字段）会在下一次顶层调用的月初/入口校验被 `rejected` / `INVARIANT_VIOLATION`，输入对象不被引擎修改。
  - 单次顶层 `executeM6Command('advance', months=N)` 内，第 2..N 月对同一次调用内上一月引擎产出、且刚刚通过月末 `schema.parse(draft)` 的精确对象跳过月初 `safeParse`；这是同步循环内部，调用方没有机会在月与月之间注入就地修改。该跳过以 overlay 键防未来办公室集合变化。
  - `advanceM6Month` 单月顶层调用（基线/场景工具常用路径）不走跳过；跳过只对同一次顶层多月 advance 命令有效（设计 §11 范围）。
- 等价性测试（`tests/performance/m6AdvanceValidation.test.ts`，14 tests，无 skip/弱化）：
  - fast-check 属性：引擎产出状态与 `structuredClone` 后新对象下一次推进结果哈希/月份一致。
  - fast-check 属性（本轮新增，先红后绿）：生成种子 × 重算字段 × 篡改值，在顶层 `advanceM6Month` 下全部 `rejected` / `INVARIANT_VIOLATION` 且状态哈希不变。
  - 金丝雀 + 等价：spy `createM6WorldStateSchema` 统计，3 个月顶层 `executeM6Command` advance 仅入口 `safeParse` 1 次、月末 `parse` 3 次 + 命令提交 1 次，且去掉命令日志条目后状态与逐月顶层全量解析路径深度相等、哈希一致。
  - 3 个重算字段就地篡改回归（`currentMonthBirthCount=7`、`currentMonthCommandExecutionIds=['bogus-id']`、`currentMonthEventCount=1`）：顶层 `advanceM6Month` 均 rejected 且状态不变；修前全部 `applied`（红证据见交接）。
  - 3 个同字段篡改回归：顶层 `executeM6Command` 入口同样 rejected 且状态不变。
  - 保留原 5 个就地篡改回归（货币账户、casualtiesTotal、丢事件、未知首领、丢角色）。
- M5 文件零改动；`m6State.ts`、`m6Types.ts`、`m6Budget.ts`、`m6Commands.ts`、`m6Content.ts`、`src/simulation/civics/**` 零改动。

## 4. 优化前后基线对照（同机同日）

本轮当前实现重测命令（输出写 scratch 后逐字复制到 `artifacts/m6-performance/`，未手改 JSON）：

```
npm run baseline:m5 -- --seeds m5-perf-1,m5-perf-2,m5-perf-3 --months 12 \
  --high-load-seed m5-perf-1 --high-load-months 6 --warmup-months 1 \
  --output <scratch>/c15fix/m5-baseline-after2.json
npm run baseline:m6 -- --seeds m6-campaign-1 --months 12 --warmup-months 0 \
  --m5-baseline <scratch>/c15fix/m5-baseline-after2.json \
  --output <scratch>/c15fix/m6-baseline-after2.json
```

| 指标 | M5 本轮 after2 | M6 本轮 after2（当前实现） | 历史：M5 after（模块级） | 历史：M6 after（模块级） |
|---|---:|---:|---:|---:|
| 文件 | `m5-baseline-after2.json` | `m6-baseline-after2.json` | `m5-baseline-after.json` | `m6-baseline-after.json` |
| measuredHead | `2726814` | `2726814` | `6408d5d` | `63d4f9a` |
| measuredWorktreeClean | true | true | true | true |
| 月 tick 样本数 | 36（3 种子×12 月，warmup 1） | 12（`m6-campaign-1`，12/12 月） | 36 | 12 |
| tick p50 (ms) | 1079.71 | **1034.55** | 1013.25 | 551.09 |
| tick p95 (ms) | 1787.41 | **2068.56** | 1701.52 | 1029.91 |
| tick p99 (ms) | 1798.07 | **2068.56** | 1701.56 | 1029.91 |
| tick max (ms) | 1798.07 | **2068.56** | 1701.56 | 1029.91 |
| 生成时间 p50 (ms) | 67.08 | 129.13 | 61.49 | 120.69 |
| 进程 wall (ms) | 76357.99 | 23684 | 72720.77 | 16804 |
| JS 堆峰值 (B) | 119,138,696 | 81,055,840 | 130,021,208 | 84,338,256 |
| RSS 峰值 (B) | 287,244,288 | 233,275,392 | 269,729,792 | 230,965,248 |
| state JSON (B) | 1,139,833（seed1） | 1,229,971 | 1,139,833 | 1,229,971 |
| events JSON (B) | 957,927（seed1） | 914,871 | 957,927 | 914,871 |
| 高负载（128 在世）p50 (ms) | 1341.83（6 样本） | 不适用 | 1283.73（6 样本） | 不适用 |
| 运行时/设备 | node v26.12.1 darwin arm64 Apple M4 ×10 | 同左 | 同左 | 同左 |

- **本轮 D33 门槛比值**：1034.55 / 1079.71 = **0.958× ≤ 1.5× → 通过（passed）**；`comparison.verdict = "passed"`，`archiveValidated = true`，`invariantFailures = 0`，12/12 月完成。
- **历史 module-level after**：551.09 / 1013.25 = 0.544×（已被 C15 审查 CHANGES REQUESTED，仅留档，不作为当前实现证据）。
- **D33 披露**：当前实现 M6 p50 仍低于 M5 基线（0.958×），按 D33 如实上报；是否追加 D 行重定基线由 architect 决定，本卡未改 `DECISIONS.md`。
- 本轮 `m6-baseline-after2.json` 的 `m5BaselineSource` 指向同机同日 `m5-baseline-after2.json`（scratch 路径随 JSON 原样保留；文件已逐字复制到本目录）。未重跑优化前 `m6-baseline-before.json`（历史证据保持原样）。
- 未单独重测单次多月 `executeM6Command('advance', months=12)` 的墙钟时间：卡指定的基线工具只走逐月顶层 `advanceM6Month`，不覆盖调用作用域跳过路径；该路径的正确性与跳过生效由 §3 的 3 个月命令金丝雀测试证明，单次多月命令的性能收益未量化（见 §6）。

## 5. 验证命令与结果

| 命令 | exit | 关键输出 |
|---|---:|---|
| `npx vitest run tests/performance/m6AdvanceValidation.test.ts --maxWorkers=1`（修前红） | 1 | 14 tests / **8 failed**；3 个重算字段篡改 + 属性篡改 + 3 个命令入口篡改均为 `expected 'applied' to be 'rejected'`；金丝雀 2 safeParse vs 1 |
| `npx vitest run tests/performance/m6AdvanceValidation.test.ts --maxWorkers=1`（修后） | 0 | 1 file / 14 tests passed（10.44 s） |
| `npx vitest run tests/performance/m6AdvanceValidation.test.ts tests/performance/m6Baseline.test.ts --maxWorkers=1` | 0 | 2 files / 20 tests passed（14.85 s） |
| `npx vitest run tests/integration/m6*.test.ts tests/integration/golden-run.test.ts --maxWorkers=1` | 0 | 7 files / 32 tests passed（199.40 s） |
| `npm run golden:run` | 0 | 5 个场景全部 PASS（耗时 42.6/3.0/49.5/81.5/281.5 s，共约 9.4 min）：`public-24m` `33441a2f…15ae`、`lineage-staged` `1f648e80…6c64`、`m6-public-24m` `2b72d75e…3980`、`m6-staged-war-36m` `24f48dd1…d79d8`、`m6-natural-emergence-120m` `8efa6fdb…34e5`（五哈希与 `6e17bb4` 一致） |
| `npm run typecheck` | 0 | tsc --noEmit 干净 |
| `npm run lint` | 0 | eslint 干净；dead-code 0 dead, 1 allowlisted（需基线既有 lint 修复 `75a5e07`，见 §6） |
| `CHROME_PATH=... npm run check` | 0 | `docs:check` passed（42 Markdown files, 35 decisions）；typecheck/lint 干净；Test Files **158 passed (158)**，Tests **1781 passed (1781)**，Duration **1286.27 s**；build ok；`smoke:headless` PASS（M0 hash `sha256:45c71fd2…99c7`）；`smoke:m4` PASS（6 条场景）；已删除生成的 3 张未跟踪 m4 PNG |
| `node artifacts/m6-performance/analyze-cpu-profile.mjs artifacts/m6-performance/profiles/CPU.20261218.084259.97867.0.001.cpuprofile artifacts/m6-performance/profile-summary-after2.json` | 0 | 817 样本 / 4318.93 ms；`advanceM6Month` 子树 1706.16 ms（`parse` 891.15 / `safeParse` 569.11 / `structuredClone` 10.26） |
| `npm run baseline:m5 ... --output .../m5-baseline-after2.json` | 0 | p50 1079.71 ms；36 样本；high-load p50 1341.83；invariantFailures=0 |
| `npm run baseline:m6 ... --m5-baseline .../m5-baseline-after2.json --output .../m6-baseline-after2.json` | 0 | p50 1034.55 ms；12/12 月；ratio 0.958× passed；archiveValidated=true；invariantFailures=0 |

## 6. 残余风险与未验证项

- 校验跳过严格限定在单次顶层 `executeM6Command('advance')` 循环内部；顶层 `advanceM6Month` / 命令入口每次都完整严格校验，因此不存在跨调用缓存。若未来在该同步循环内引入 `await`/回调或允许外部代码插入月间状态，必须重新审查该不变式。
- 基线工具 `tools/m6-performance-baseline.ts` / `tools/m6-harness.ts` 逐月调用顶层 `advanceM6Month`，因此 D33 门槛数字反映的是**每次顶层调用都完整校验**的当前实现；单次多月 `executeM6Command('advance', months=N)` 的性能收益未由基线脚本量化（该脚本与本卡允许修改范围未包含它）。
- 剖析与基线均为单机（Apple M4 / node v26.12.1）同日样本；4 个月剖析仅 4 个月 tick 样本（817/568/579 采样点），函数绝对耗时约有 ±10% 运行间噪声，结论按量级与占比解读。门槛使用 12 个月基线各 12 个 M6 样本、36 个 M5 样本；未做多机器/多架构测量。
- 历史证据 `profiles/CPU.20261218.042435...`、`profile-run-after.json`、`profile-summary-after.json`、`m6-baseline-after.json`、`m5-baseline-after.json`、`m6-baseline-before.json`、`m5-baseline.json` 均未改写，仅按上文标注归属（模块级实现 / 优化前）。
- `artifacts/m6-playtest-2026-12-18/baselines/m5-performance-baseline.json` 与 `m6-performance-baseline.json` 是 C16 独立复跑的不同名历史产物（`docs/M6_PLAYTEST.md` 引用其数字），不是本目录 `m5-baseline*.json` / `m6-baseline-*.json` 的同名副本，因此未改写，以免与未改的文档引用不一致；本轮新基线以 `m5-baseline-after2.json` / `m6-baseline-after2.json` 为准。
- 基线既有 lint 失败：本卡基线 `6e17bb4` 中 `artifacts/m6-playtest-2026-12-18/reviewer-browser/gen_staged_loss.mts` 有 4 个 eslint 错误（1 未使用 import + 3 `any`），导致 `npm run lint` / `npm run check` 在基线即失败。为满足本卡验证，cherry-pick 了同一仓库中已修复该问题的提交 `wt/t_5448e5a1`@`1d33418`（本分支 `75a5e07`，仅改该 reviewer scratch 文件），除此之外未改允许范围外文件。
- `npm run check` 的 smoke 依赖本机 Chromium（`CHROME_PATH`）与浏览器可用性；最终结果见 §5 与交接元数据。
- M6 月 tick 仍随历史增长（月末全量严格 `schema.parse(draft)` 保留，是契约要求）；`tools/m6-harness.ts` 的每月 `checkM6WorldInvariants` 不在引擎 tick 计时内、也因文件范围未优化。
- 未改 `m6State.ts`：本优化不需要改 schema 调用点语义；若后续要优化月末校验本身（例如避免 zod 结果对象分配）会触碰 schema 语义风险，本卡未做。
