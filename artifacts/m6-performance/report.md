# M6-C15 性能 · 先剖析后有界优化（D33 / M6-T-23 / M6-AC-22）

日期：2026-12-18 HST
分支：`wt/t_f24a1f3e`（worktree `.worktrees/t_f24a1f3e`，基础 `origin/main`@`303db85` + 合并 `wt/t_5ce921b3`（C8 引擎）与 `wt/t_4b9a8ae3`（C12 基线工具））
设备/运行时：node `v26.12.1`（Hermes 内置）、`darwin arm64`、`Apple M4` ×10、内存 25.77 GB；所有测量同机同日同会话。
证据均在本目录：`profiles/`（真实 V8 `.cpuprofile`）、`profile-summary*.json`（剖析聚合）、`profile-run*.json`、`m5-baseline*.json`、`m6-baseline-{before,after}.json`；剖析脚本 `analyze-cpu-profile.mjs`（可直接复跑）。

## 1. 结论摘要

- **剖析（实测，不是推测）**：按设计 §11 的候选在 `tools/m6-performance-baseline.ts` 上用 `node --cpu-prof` 剖析 civics 活跃的 `m6-campaign-1` 世界（4 个月，4 个月 tick 样本 + 1 次生成 + 最终档案校验，共 3664.39 ms / 579 个采样点）。设计猜测**部分证实、部分推翻**：
  - **证实**：两次全量严格 schema 校验是月 tick 的绝对大头——在 `advanceM6Month` 的 1441.4 ms 自身耗时中，月末 `schema.parse(draft)` = 777.3 ms（53.9%）、月初 `schema.safeParse(state)` = 463.7 ms（32.2%），合计 **1241.0 ms = 86.1%**；zod 库自身采样 2832.19 ms（占全程 77.29%）。实际模拟流水线（`progressM1Activities` 68.3 ms、`runM1IdleDecisions` 59.2 ms、`runM6CivicsMonthly` 16.6 ms 等）只占小头。
  - **推翻**：`structuredClone(state)` 在 4 个月 tick 内仅 **3.1 ms（0.2%）**，不是瓶颈。
  - 另：`tools/m6-harness.ts` 的 `checkM6WorldInvariants` 在 4 个月运行中耗时 1079.1 ms（含最终档案校验），**不计入引擎月 tick 计时**，不在本卡优化范围。
- **有界优化（已做）**：在 `src/simulation/core/m6Engine.ts` 增加模块内 `WeakMap`（对象身份 + 校验时 `office→province` overlay 键），记录「本引擎上一调用刚在月末通过严格 `schema.parse` 的状态」；下一次调用若收到**同一对象且同一 overlay 键**，跳过重复的月初全量 `schema.safeParse`。其他任何状态（新一轮创建、克隆、导入、序列化恢复、外部传入）仍走完整月初严格校验；被就地篡改的引擎产出对象仍会在提交前被月末严格 `schema.parse(draft)` 拒绝。不删除/放宽任何校验、不改 `m6State.ts` schema 语义、不改 M5 文件、不改 `m6Types/m6Budget/m6Commands/m6Content/civics`。
- **门槛判定**：同机同日（本目录四份基线 JSON）M6 月 tick **p50 = 551.09 ms** vs M5 **p50 = 1013.25 ms（优化后同日复测；优化前同日 M5 为 1011.48 ms）** → 比值 **0.544× ≤ 1.5× = 通过（passed）**。优化前同日对照为 922.39 / 1011.48 = 0.912×（已通过）。
- **D33 披露**：M6 p50 低于 M5 基线（0.54×）。按 D33 与卡约定如实报告；是否由 architect 追加 D 行重定基线由 architect 决定，**本卡未改 `DECISIONS.md`**。
- **不变量**：`npm run golden:run` 中 `m6-public-24m` 哈希保持 `sha256:2b72d75e7ac330c1de7fe896e9c2746e0ff325604add1abb20d7de3afaad3980`，M5 两份 golden 哈希也不变；`tests/integration/golden-run.test.ts` 与 `tests/performance/m6*.test.ts` 全过；`npm run check` exit 0。

## 2. 剖析证据（优化前）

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
    | `structuredClone(state)` | 3.1 | 0.2% |
    | 其余（content/registry/rng 等） | < 30 合计 | < 2% |
  - 说明：剖析是采样式估计，单函数绝对毫秒有约 ±10% 运行间噪声；表中「月末 parse / 月初 safeParse / structuredClone」的相对关系与量级在两个运行间一致。
  - 设计原文引用的 `m5Engine.ts:2306-2308 / :2314 / :2855` 是 M5 流水线对应点；M6 引擎在同构流水线的 `advanceM6Month` 中做同样两次全量严格校验（本分支行号见 §3）。

## 3. 有界优化（做了什么、为何安全）

文件：`src/simulation/core/m6Engine.ts`（仅此一处生产代码；`m6State.ts` 未改）。

- 新增 `engineValidatedStateOverlays: WeakMap<M6WorldState, string>`（m6Engine.ts:328）与 `officeProvinceOverlayKey(...)`（m6Engine.ts:330）：值是校验时传给 `createM6WorldStateSchema` 的 `office→province` overlay 的规范化键。
- `advanceM6Month`（m6Engine.ts:3947-3950）：月初校验仅当 `engineValidatedStateOverlays.get(state) !== overlayKey` 时执行 `schema.safeParse(state)`；经过一次成功 `schema.parse(draft)` 后记录 `set(draft, overlayKey)`（m6Engine.ts:4682-4683，中断返回路径之前）。
- `executeM6Command`（m6Engine.ts:2360-2363）：同样只在未命中缓存时执行月初严格校验；两个成功出口（`advance` 分支 m6Engine.ts:2431-2435、普通命令 m6Engine.ts:3865-3869）在月末 `schema.parse(draft)` 成功后记录。
- 等价性依据：引擎从不原地修改已提交状态对象（`readonly` API；每月/每命令都在 `structuredClone` 后的 `draft` 上工作，失败不提交）；overlay 键相同才跳过，overlay 变化（如未来办公室集合变化）会自动回到完整校验。
- 校验语义未削弱：
  - 非引擎产出的状态（新世界、克隆、存档导入/恢复、测试里构造的贴片状态）不在 WeakMap 中，**月初完整严格校验照跑**（原行为）。
  - 引擎产出对象若被就地篡改（超出 `readonly` 契约的误用），月初检查可能跳过，但**月末严格 `schema.parse(draft)` 仍会在任何提交前拒绝**（状态返回 `rejected` / `INVARIANT_VIOLATION`，输入对象不被引擎修改）；新增的 5 个篡改回归测试覆盖该路径。
  - 月末全量严格校验保留不动——这是契约语义，不能删。
- M5 文件零改动；`m6State.ts`、`m6Types.ts`、`m6Budget.ts`、`m6Commands.ts`、`m6Content.ts`、`src/simulation/civics/**` 零改动。
- 新增测试：`tests/performance/m6AdvanceValidation.test.ts`
  - fast-check 属性：同一种子下，连续推进时「引擎返回的同一对象（可走跳过路径）」与「`structuredClone` 后的新对象（必走完整月初校验）」得到完全相同的状态哈希与月份（3 个生成种子）。
  - 5 个就地篡改回归（货币账户 +1、`casualtiesTotal +1`、丢弃末尾事件、未知家族首领引用、丢弃末尾角色记录）：篡改使哈希变化（非空证据），下一 `advanceM6Month` 必须 `rejected` / `INVARIANT_VIOLATION`，输入对象不变。
  - 边界：该文件在 `npm test` 内运行约 4.5 s（实测）、仅 3+5 个有界用例，无长跑。

## 4. 优化前后基线对照（同机同日）

命令：

```
npm run baseline:m5 -- --seeds m5-perf-1,m5-perf-2,m5-perf-3 --months 12 \
  --high-load-seed m5-perf-1 --high-load-months 6 --warmup-months 1 \
  --output artifacts/m6-performance/m5-baseline.json            # 及 m5-baseline-after.json
npm run baseline:m6 -- --seeds m6-campaign-1 --months 12 --warmup-months 0 \
  --m5-baseline artifacts/m6-performance/m5-baseline.json \
  --output artifacts/m6-performance/m6-baseline-before.json     # 及 m6-baseline-after.json
```

| 指标 | M5 基线（优化前同日） | M5 基线（优化后同日复测） | M6 优化前 | M6 优化后 |
|---|---:|---:|---:|---:|
| head（measuredHead） | `2713465` | `6408d5d` | `eb0b90c` | `63d4f9a` |
| measuredWorktreeClean | true | true | true | true |
| 月 tick 样本数 | 36（3 种子×12 月，warmup 1） | 36 | 12（`m6-campaign-1`，12/12 月） | 12 |
| tick p50 (ms) | 1011.48 | 1013.25 | 922.39 | **551.09** |
| tick p95 (ms) | 1685.20 | 1701.52 | 1847.57 | **1029.91** |
| tick p99 (ms) | 1691.75 | 1701.56 | 1847.57 | **1029.91** |
| tick max (ms) | 1691.75 | 1701.56 | 1847.57 | **1029.91** |
| 生成时间 p50 (ms) | 61.27 | 61.49 | 114.89 | 120.69 |
| 进程 wall (ms) | 70941.52 | 72720.77 | 21270 | 16804 |
| JS 堆峰值 (B) | 113,933,384 | 130,021,208 | 98,441,344 | 84,338,256 |
| RSS 峰值 (B) | 276,381,696 | 269,729,792 | 231,407,616 | 230,965,248 |
| state JSON (B) | 1,139,833（seed1） | 同左 | 1,229,971 | 1,229,971 |
| events JSON (B) | 957,927（seed1） | 同左 | 914,871 | 914,871 |
| 高负载（128 在世）p50 (ms) | 1245.04（6 样本） | 1283.73（6 样本） | 不适用 | 不适用 |
| 运行时/设备 | node v26.12.1 darwin arm64 Apple M4 ×10 | 同左 | 同左 | 同左 |

- M5 两次同日复测 p50 相差 +0.17%（1011.48 → 1013.25），说明环境噪声小。
- **优化收益（M6）**：p50 922.39 → 551.09 ms（**−40.25%**），p95/p99 1847.57 → 1029.91 ms（**−44.26%**）；进程 wall 21.27 s → 16.80 s（−21.0%）。第 1 月（188.10 vs 179.96 ms）几乎不变（新世界尚未进入缓存，仍做月初完整校验），第 2–12 月为收益来源（逐月：月 2 219.59 vs 303.15、月 6 551.09 vs 922.39、月 10 886.74 vs 1545.54、月 12 1029.91 vs 1847.57 ms）。
- **D33 门槛比值**：
  - 优化前：922.39 / 1011.48 = **0.912×**（≤1.5× 通过）
  - 优化后：551.09 / 1013.25 = **0.544×**（≤1.5× 通过；对优化前同日 M5 为 0.545×）
  - 判定：**通过**；且 M6 p50 低于 M5 基线，按 D33 如实上报（由 architect 决定是否追加 D 行重定基线，本卡不改 `DECISIONS.md`）。
- 优化后 4 个月剖析复测（`profile-run-after.json` / `profile-summary-after.json` / `profiles/CPU.20261218.042435.55083.0.001.cpuprofile`，head `23a5838`）：4 月 tick `tickDurationsMs = [191.48, 222.79, 289.04, 411.12]` ms（p50 295.72 → 222.79 ms）；`advanceM6Month` 子树内 `schema.safeParse(state)` 从 463.7 ms（4 次，每月）降到 **30.7 ms（仅第 1 月新世界 1 次）**；月 tick 实测合计从 1496.2 ms 降到 1114.4 ms。`profile-run*.json` 的 `comparison` 字段（0.28× / 0.21×）只是 4 个月样本对照 12 个月 M5 基线，**不作为门槛证据**，门槛只取上表 12 个月基线。

## 5. 验证命令与结果

| 命令 | exit | 关键输出 |
|---|---:|---|
| `node --cpu-prof --cpu-prof-dir artifacts/m6-performance/profiles --import tsx tools/m6-performance-baseline.ts --seeds m6-campaign-1 --months 4 --output artifacts/m6-performance/profile-run.json` | 0 | 4/4 月，p50 295.72 ms，archiveValidated=true，invariantFailures=0；生成 `.cpuprofile`（579 样本 / 3664.39 ms） |
| `npm run baseline:m5`（见 §4 参数，输出 `m5-baseline.json` / `m5-baseline-after.json`） | 0 | p50 1011.48 / 1013.25 ms；36 样本；invariantFailures=0 |
| `npm run baseline:m6`（见 §4 参数，输出 before/after） | 0 | before p50 922.39 ms（0.91×，passed）；after p50 551.09 ms（0.54×，passed）；12/12 月，archiveValidated=true，invariantFailures=0 |
| 优化后 `node --cpu-prof ... --output artifacts/m6-performance/profile-run-after.json` | 0 | p50 222.79 ms；月初 `safeParse` 子树 30.7 ms（仅第 1 月） |
| `npx vitest run tests/performance/m6AdvanceValidation.test.ts --maxWorkers=1` | 0 | 1 file / 6 tests passed（4.5 s） |
| `npx vitest run tests/integration/golden-run.test.ts tests/performance/m6*.test.ts --maxWorkers=1` | 0 | 4 files / 36 tests passed（78.7 s）；golden 含 `m6-public-24m` 哈希校验通过 |
| `npm run golden:run` | 0 | `public-24m` sha256 `33441a2f…15ae` PASS；`lineage-staged` `1f648e80…6c64` PASS；`m6-public-24m` `2b72d75e…3980` PASS（与 C8/C12 相同） |
| `npm run typecheck` | 0 | tsc --noEmit 干净 |
| `npm run lint` | 0 | eslint 干净；dead-code 0 dead, 1 allowlisted（与基线同） |
| `npm run check`（`CHROME_PATH` 指向本机 Brave） | 0 | `CHECK_EXIT=0`；docs:check passed（38 Markdown files, 33 decisions）；typecheck/lint 干净；Test Files 146 passed (146)，Tests 1634 passed (1634)，Duration 820.79 s；build ok；`smoke:headless` PASS（M0 hash `sha256:45c71fd2…99c7`）；`smoke:m4` PASS |

## 6. 残余风险与未验证项

- 优化正确性依赖「已提交状态对象不被就地修改」的引擎 API 契约（类型为 readonly）。若调用方擅自就地篡改引擎返回对象：月初校验会被跳过，但月末严格 `schema.parse(draft)` 仍会在提交前拒绝（新增篡改回归覆盖 5 类）；拒绝码同为 `INVARIANT_VIOLATION`，但错误消息格式从月初 `formatIssues` 变为月末 Zod 错误消息（仅影响越界误用，不影响合法调用）。
- 若未来某引擎路径返回未经月末 `schema.parse` 的对象，则不会进入 WeakMap，行为退回「每次都校验」（安全但无收益）；当前三个成功出口都记录。
- 剖析与基线均为单机（Apple M4 / node v26.12.1）同日样本；4 个月剖析仅 4 个月 tick 样本（579/568 采样点），函数绝对耗时约有 ±10% 运行间噪声，结论按量级与占比解读。门槛判定使用 12 个月基线各 12 个 M6 样本、36 个 M5 样本；未做多机器/多架构测量。
- M6 月 tick 仍随历史增长（月末全量严格 `schema.parse(draft)` 保留，是契约要求）；`tools/m6-harness.ts` 的每月 `checkM6WorldInvariants` 不在引擎 tick 计时内、也因文件范围未优化。
- 未改 `m6State.ts`：本优化不需要改 schema 调用点语义；若后续要优化月末校验本身（例如避免 zod 结果对象分配）会触碰 schema 语义风险，本卡未做。
- `npm run check` 的 smoke 依赖本机 Chromium（`CHROME_PATH`）与浏览器可用性；最终结果见交接元数据。
