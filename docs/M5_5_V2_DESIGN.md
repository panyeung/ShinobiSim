# M5.5 v2 机械层设计决议（M5.5-A）

状态：架构决议（architect，2026-12-17，基线 `f3300af`）。范围：层 1 边界、层 2 静态分析、层 3 运行时验证。
本文件是 M5.5-B 拆 coder 卡的唯一依据；不改任何代码、配置、测试、`DECISIONS.md`。**不加 D 行**（`tools/check-docs.ts` 与 `tests/tools/docsInventory.test.ts` 的 33 不动）。
不新增 npm 依赖；全部方案只用已装的 `eslint` 10.16、`typescript` 5.9.3、`vitest` 5.1.2、`fast-check` 4.11、`tsx`。

下文所有「已验证」都指我在本 worktree（`npm ci --offline` 装好依赖）实际跑过：
- 规则骨架：用 `ESLint` 类对真实仓库跑 `eslint . `（合并后的配置），并对 ~65 条正反例片段逐条核对命中数，0 不符；
- 现有仓库只被新规则命中 5 处（4 处 `src/simulation` 对 `persistence/m3Store` 的 type import + 1 处 `Math.random`），见 §1、§2；
- 死代码扫描脚本原型（TypeScript API）、变异补丁锚点（19 条逐条在源文件里唯一匹配）、golden 运行耗时（逐月实测）。
原型放在我的 scratch 目录，未提交；coder 照下面的代码块实现即可。

## 0. 决议一览

| # | 决议 |
|---|---|
| 1 | 导入边界用内置 `no-restricted-imports`（patterns），不写自定义 rule。层级：`simulation` < `persistence` < `workers` < `app`；`src` 不得 import `tools`/`tests`。`tools/**`、`tests/**` 豁免（集成消费者，见 §1.3）。现有 5 处违规：4 处 type-only 靠搬类型修，1 处 `createM4World` 值 import 做单文件限名豁免并记债 |
| 2 | 禁 `Math.random`：`src/**`、`tools/**`、`tests/**` 全禁（仅 `tests/integration/determinism.test.ts` 豁免，因其要替换它）；4 条 AST 选择器覆盖直接、`['random']`、`globalThis.Math`、别名/解构。唯一现有违规 `tests/integration/m3EngineService.test.ts:18` 改计数器 |
| 3 | 禁绕过 seed：`src/simulation/**` 禁 `Date`/`performance`/`crypto`/定时器；`RngStreams.fromSeed` 只许 `state.ts`、`m5WorldCreation.ts`；RNG 原语 `splitmix64Next`/`fnv1a64`/`seedTextToUint64` 只许 `rng.ts`。其余 `src` 的 `Date.now()`/`new Date()` 只许 7 个「时钟 owner」文件 |
| 4 | 禁直接改存档结构：三条 AST 可判定规则——（a）`app`/`workers` 只能按白名单名字 import 存档/迁移模块；（b）`simulation`/`workers`/`app` 不得对信封字段（`checksum`/`formatVersion`/`schemaVersion`…）赋值/自增/`delete`；（c）`workers`/`app` 不得原地改 `.events` |
| 5 | 死代码：确认 orchestrator 提案（`tools/dead-code-check.mts` + 纯库 + allowlist，挂进 `lint`）。口径=**值导出**零引用才算死；类型导出只报告。基线 16 个死值导出（其中 8 个来自 re-export 行），本里程碑清理或进 allowlist |
| 6 | 类型收紧：本轮**零**生产类型改动（仅为边界搬一个 type）。唯一实质候选（角色 `status`↔`deathMonthIndex`）延后并给理由；加 `tests/unit/typeContracts.test.ts` 编译期穷尽性断言保护已有的判别联合 |
| 7 | 每条规则的正反例已验证，见 §7，规则测试 `tests/tools/lintRules.test.ts` 直接照抄 |
| 8 | Golden run：三个场景。`public-24m`（公共命令 bot，24 个月，含一次自然传代）和 `lineage-staged`（三代传代，沿用既有 staging）进 `npm test`；`natural-3gen`（自然三代）只走 CLI，reviewer 在里程碑闸门跑。快照 `tests/fixtures/golden-run-*.json`，CLI `npm run golden:run` |
| 9 | 存档兼容：先列已覆盖项，补 12 个缺口（C-01…C-12），其中 4 个属性测试；新增 3 个 fixture，只能由仓库内冻结的真实 writer 生成 |
| 10 | 变异测试：确认提案并修正——19 条 curated 变异、门槛 0.8、`tools/mutation-lib.ts` 纯函数 + `tools/mutation-run.mts`、script 名 `mutation:report`、不进 `check`。预跑 17 条：杀 11、活 6（真实测试缺口），同卡须补杀手测试后达标 |
| 11 | 明确不做：TLA+/Lean（M9 后或确需证明某条关键规则时再议）；类型感知 lint；覆盖率门槛 |

## 1. 导入边界（层 1）

### 1.1 已核实事实（grep，`src/**`）

- `src/simulation/**` → `app`/`workers`：**0 处**。
- `src/simulation/**` → `persistence`：**5 处**
  - type-only 4 处，都是 `M3ArchivedContractFacts`：`src/simulation/contracts/index.ts:1`、`src/simulation/core/engine.ts:42`、`src/simulation/core/m4Engine.ts:76`、`src/simulation/core/m5Engine.ts:110`；
  - 值 import 1 处：`src/simulation/core/m5WorldCreation.ts:6` `import { createM4World } from '../../persistence/m4Migration'`（`createM4World` 依赖 `src/persistence/m4Archive.ts` 的 `computeM4MigrationId` 等，无法就地搬到 simulation）。
- `src/persistence/**` → `app`/`workers`：0 处。persistence → simulation 大量存在（`core/hash`、`core/types`…），方向正确。
- `src/workers/**` → `app`：0 处。`src/app/**` → `workers`/`persistence`/`simulation`：既成方向。
- `src/app/main.ts:51,56,232` 有动态 `import()`（懒加载 worker 客户端与 UI），不受下文规则影响；`src/simulation`、`src/persistence` 无动态 import。

### 1.2 允许/禁止矩阵（行=importer，列=被 import）

| importer \ target | `simulation` | `persistence` | `workers` | `app` | `tools`/`tests` |
|---|---|---|---|---|---|
| `src/simulation/**` | 允许 | **禁止**（债：`m5WorldCreation.ts` 仅 `createM4World`） | 禁止 | 禁止 | 禁止 |
| `src/persistence/**` | 允许 | 允许 | 禁止 | 禁止 | 禁止 |
| `src/workers/**` | 允许 | 允许；存档/迁移模块只许白名单名字（§4a） | 允许 | 禁止 | 禁止 |
| `src/app/**` | 允许 | 同 workers | 允许 | 允许 | 禁止 |

### 1.3 实现与范围

- 内置 `no-restricted-imports` 的 `patterns`（`group` + `message`），不写自定义 rule。理由：零依赖、flat config 内一处可读、对 `import type` 与 `export … from` 同样生效（已验证）。
- 作用范围：`src/**` 必管。`tools/**`、`tests/**` **豁免分层规则**——它们是跨层集成消费者（`tests/persistence/**` 需要 `createM4World`、各代 validator 与篡改构造；`tools/m5-harness.ts` 需要 `M5RunArchiveTracker` 对接 archive 与 engine），强行分层只会逼出大量豁免。它们仍受 §2 的随机性规则。
- 必须同时记住的 flat config 陷阱：**同一条规则在后面的块里再次设置会整体替换前面的选项，不是合并**。所以骨架里每个文件对每条规则只落在一个块，豁免用互斥的 `ignores`（见 §3 骨架）。
- 动态 `import()`：`src/simulation`、`src/persistence` 用 `ImportExpression` 选择器整体禁止（当前 0 处），因为 patterns 只管静态 import；`src/app`、`src/workers` 不禁（`main.ts` 合法懒加载）。`require`：仓库是 ESM，不处理。

### 1.4 现有违规清单与最小修法

| 违规 | 修法 | 行为/哈希影响 |
|---|---|---|
| `contracts/index.ts:1`、`engine.ts:42`、`m4Engine.ts:76`、`m5Engine.ts:110`（`M3ArchivedContractFacts`） | 新建 `src/simulation/contracts/archiveFacts.ts`，把 `interface M3ArchivedContractFacts`（现 `src/persistence/m3Store.ts:139-143`，字段 `headRevision`/`terminalSettlement`/`deliveryReceipt`，引用 `AnyWorldEvent`）原样移入；`m3Store.ts` 改为 `import type { M3ArchivedContractFacts } from '../simulation/contracts/archiveFacts'` 并 `export type { M3ArchivedContractFacts } from '../simulation/contracts/archiveFacts'`（保持 `workers`/`tools`/`tests` 现有 import 路径不变）；4 个 simulation 文件改指向新文件 | 纯类型，编译后消失，哈希/行为不变 |
| `m5WorldCreation.ts:6`（`createM4World` 值 import） | **本轮不搬**，用单文件限名豁免：配置里该文件的 persistence 规则带 `allowImportNames: ['createM4World']`（骨架已写）。债务：M6 起把 M4 世界引导（`createM4World` + `buildState`/`buildUpgradeMarker`）抽到 simulation 或让 `createM5World` 接收注入的 M4 引导，届时删豁免 | 无 |

不搬 `createM4World` 的理由：它与 `migrateM3WorldToM4` 共用一堆私有 helper 且依赖 `m4Archive.ts`（持久层）；搬迁会动 M4/M5 世界创建的哈希路径，M5.5 是基建里程碑，风险与收益不成比例。豁免是**限名**的——换成别的名字 import 立刻报错。

## 2. 禁 `Math.random`

- 规则名：`v2/no-math-random`（消息前缀 `[v2/no-math-random]`），经 `no-restricted-syntax` 实现。
- 范围：`src/**`（全部子目录）、`tools/**/*.{ts,mts,mjs}`、`tests/**/*.ts`。唯一豁免文件：`tests/integration/determinism.test.ts`（守卫测试必须给 `Math.random` 赋值来证明引擎不调用它）。
- 现状：`src/**`、`tools/**` 当前 0 处；`tests/integration/m3EngineService.test.ts:18` 用 `Math.random()` 生成 IndexedDB 名——改成模块内计数器 `let dbCounter = 0; … \`m3-worker-${++dbCounter}\``（fake-indexeddb 同进程内唯一即可），不引入任何随机源。
- 匹配模式（4 条 selector，均已验证；`bareMath` 是兜底：任何不作为 `Math.<prop>` 的对象出现的 `Math` 标识符）：

```text
MemberExpression[object.name='Math'][property.name='random']      Math.random()
MemberExpression[object.name='Math'][property.value='random']     Math['random']()
MemberExpression[object.property.name='Math']                     globalThis.Math.random / window.Math / self.Math
Identifier[name='Math']:not(MemberExpression[object.name='Math'] > Identifier.object)
                                                                  const { random } = Math / const M = Math / f(Math) / Reflect.get(Math,'random')
```

- 刻意的限制：`Math.floor`/`Math.max` 等正常调用不受影响（已验证 `Math.floor(2.5) + Math.max(1, 2)` 0 命中）；`typeof Math`、类型位置的 `Date` 标注不命中（已验证 `const e: Date` 0 命中）。**未覆盖**：`eval`、`Function('return Math')()`、`import('node:...')` 取随机源——这类对抗性写法不是规则目标，靠 reviewer 与 golden/determinism 测试兜底。

## 3. 禁绕过 seed（时间/随机源）

规则名与范围（均为 `no-restricted-syntax` / `no-restricted-imports`，骨架见下）：

| 规则 | 范围 | 禁止 |
|---|---|---|
| `v2/sim-no-wallclock` | `src/simulation/**` | `Date`（`new Date()`、`Date()`、`Date.*`）、别名 `const D = Date`、`globalThis.Date/performance/crypto`、`setTimeout/setInterval/setImmediate/requestAnimationFrame/queueMicrotask` |
| `v2/no-entropy` | `src/**`（全部） | `performance.*`、`crypto.*`（含 `getRandomValues`、`randomUUID`）、经 `globalThis` 取得的同名对象 |
| `v2/clock-owner` | `src/persistence/**`、`src/workers/**`、`src/app/**` | `Date.now()`、零参 `new Date()`、`Date()`；**时钟 owner 文件豁免**（下表） |
| `v2/no-seed-bypass` | `src/**` | `RngStreams.fromSeed(`（只许 `src/simulation/core/state.ts`、`src/simulation/core/m5WorldCreation.ts` 两个世界创建点，现状 `state.ts:45`、`m5WorldCreation.ts:113`）；import `splitmix64Next`/`fnv1a64`/`seedTextToUint64`（只许 `src/simulation/core/rng.ts` 内部；`tests/**`、`tools/**` 不受限） |

现有时钟 owner 豁免清单（grep 结果，7 个文件，全部是「可注入 `now`」的默认值或 UI 侧 id）：
- `src/persistence/store.ts:818`、`m3Store.ts:671`、`m4Store.ts:164`、`m5Store.ts:332`：`this.now = options.now ?? (() => Date.now())`；
- `src/app/main.ts:30`（注入给 store 的 `now`）、`src/app/diagnosticApp.ts:245`（同模式）、`src/app/m4Playtest.ts:610`（UI 生成命令 id，引擎重放以 commandLog 为准，不影响确定性——记为已接受）。

约定：这 7 个文件之外的 `src/**` 不得直接取墙钟，必须经 `options.now`/参数传入。新增 owner 文件需要 architect 在卡里批准并改 `CLOCK_OWNER_FILES`。`src/simulation/**` 零豁免（当前 0 处）。

## 4. 禁直接改存档结构

存档结构的 owner 是 `src/persistence/**`（`archive.ts`、`m4Archive.ts`、`m5Archive.ts`、各代 `*Migration.ts`/`*Store.ts`）。外围（`simulation`/`workers`/`app`）只能经公共面读写。三条 AST 可判定规则：

**4a `v2/archive-internals`（`src/workers/**`、`src/app/**`）**：从 10 个存档/迁移模块（`archive`、`m4Archive`、`m5Archive`、`m3Source`、`m3Migration`、`m4Migration`、`m5Migration`、`migration`、`legacyM0`、`legacyM1`）import 时，只许下列名字——其余（`create*DurableHeader*`、`*Checksum`、`validate*ArchiveState`、`compute*MigrationId`、各 `*_FORMAT_VERSION` 常量等）一律报错：
`ArchiveError`、`MAX_ARCHIVE_BYTES`、`SAVE_FORMAT`、`createPortableArchive`、`parsePortableArchive`、`serializePortableArchive`、`createM5PortableArchive`、`serializeM5PortableArchive`、`parseM5PortableArchive`、`M5PortableArchive`、`M5PortableArchiveContents`、`migrateM0ArchiveToM5`、`migrateM1ArchiveToM5`、`migrateM2SourceToM5`、`M5MigrationResult`、`parseM2PortableSource`、`createM4World`、`migrateM3WorldToM4`。
这是今天 `src/workers/m4EngineService.ts`、`m5EngineService.ts`、`src/app/diagnosticApp.ts` 实际用到的全集（已验证现有代码 0 违规）。命名空间 import（`import * as a from '…/m5Archive'`）也被禁止（已验证）。store 模块（`store`、`m3Store`…`m5Store`、`worldLock`、`persistentStorage`）不在受限组，仍可自由使用。

**4b `v2/archive-envelope-write`（`src/simulation/**`、`src/workers/**`、`src/app/**`）**：不得对信封字段赋值、自增或 `delete`。字段名集合：
`checksum|formatVersion|saveFormat|eventFormatVersion|schemaVersion|engineVersion|savedAtEpochMs|migrationId|contentHash|archiveFloorSequence|legacyEventsUnavailable`。
刻意**不含** `revision`、`eventSequence`、`worldId`——引擎自己的 draft 合法地改 `draft.revision += 1`（`src/simulation/core/m5Engine.ts:2218`、`engine.ts:144` 等），UI 的 `dataset.worldId = …` 是 DOM 属性。现有代码 0 违规（grep 与 eslint 双证）。

**4c `v2/archive-events-write`（`src/workers/**`、`src/app/**`）**：不得对 `.events` 就地改动（`push/splice/pop/shift/unshift/sort/reverse/fill/copyWithin`）或写 `.events[i]`/`.events.x`。只有引擎（`src/simulation/core/*Engine.ts`）可以追加历史。

已知限制（写进 reviewer 清单，不假装已覆盖）：规则是句法层面的——`Object.assign(archive, { checksum })`、经 `Reflect.set`、经 `any` 取别名后调用 `structuredClone` 再改都不会命中；`M5WorldState` 目前是 `z.infer` 的可变类型，把存档类型做成 `Readonly`/`DeepReadonly` 会动 172 处 `as unknown as`，延后（见 §6）。静态规则与 §9 的存档兼容/损坏导入测试、§8 golden 哈希互为补强，不是替代。

### 4.1 规则代码骨架（已验证，coder 直接落地为 `eslint.rules.js`）

在仓库根新建 `eslint.rules.js`，`eslint.config.js` 改两处：`import { v2Rules } from './eslint.rules.js';`，TS 块的 `files` 改为 `['**/*.{ts,mts}']`（我验证过：现有 7 个 `tools/*.mts` 在加入项目规则后 0 报错），并在 `tseslint.config(...)` 最后追加 `...v2Rules`。

```js
// Layer-2 static rules (M5.5). Built-in ESLint rules only: no local plugin, no new dependency.
// Every message starts with a stable code so tests/tools/lintRules.test.ts can assert by code.
const m = (code, text) => `[${code}] ${text}`;

// ---------- syntax selectors (no-restricted-syntax) ----------
const bareMath = "Identifier[name='Math']:not(MemberExpression[object.name='Math'] > Identifier.object)";
const RANDOM = [
  { selector: "MemberExpression[object.name='Math'][property.name='random']", message: m('v2/no-math-random', 'Math.random is forbidden; draw from RngStreams (src/simulation/core/rng.ts).') },
  { selector: "MemberExpression[object.name='Math'][property.value='random']", message: m('v2/no-math-random', "Math['random'] is forbidden.") },
  { selector: "MemberExpression[object.property.name='Math']", message: m('v2/no-math-random', 'Use Math directly, not through globalThis/window/self.') },
  { selector: bareMath, message: m('v2/no-math-random', 'Do not alias, destructure or pass Math around; call Math.<fn>() directly.') },
];
const SIM_TIME = [
  { selector: "NewExpression[callee.name='Date']", message: m('v2/sim-no-wallclock', 'Date is forbidden in src/simulation; time is the world clock.') },
  { selector: "CallExpression[callee.name='Date']", message: m('v2/sim-no-wallclock', 'Date() is forbidden in src/simulation.') },
  { selector: "MemberExpression[object.name='Date']", message: m('v2/sim-no-wallclock', 'Date.* is forbidden in src/simulation.') },
  { selector: 'VariableDeclarator[init.name=/^(Date|performance|crypto)$/]', message: m('v2/sim-no-wallclock', 'Do not alias Date/performance/crypto.') },
  { selector: 'MemberExpression[object.name=/^(globalThis|window|self)$/][property.name=/^(Date|performance|crypto)$/]', message: m('v2/sim-no-wallclock', 'Do not reach Date/performance/crypto through a global object.') },
  { selector: 'CallExpression[callee.name=/^(setTimeout|setInterval|setImmediate|requestAnimationFrame|queueMicrotask)$/]', message: m('v2/sim-no-wallclock', 'Timers are forbidden in src/simulation.') },
];
const ENTROPY = [
  { selector: "MemberExpression[object.name='performance']", message: m('v2/no-entropy', 'performance.* is forbidden in src.') },
  { selector: "MemberExpression[object.name='crypto']", message: m('v2/no-entropy', 'crypto.* is forbidden in src; hash with src/simulation/core/hash.ts.') },
  { selector: 'MemberExpression[object.property.name=/^(performance|crypto)$/]', message: m('v2/no-entropy', 'Do not reach performance/crypto through a global object.') },
];
const WALL_CLOCK = [
  { selector: "MemberExpression[object.name='Date'][property.name='now']", message: m('v2/clock-owner', 'Date.now() only in the clock-owner files; inject a `now` option instead.') },
  { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: m('v2/clock-owner', 'new Date() only in the clock-owner files; inject a `now` option instead.') },
  { selector: "CallExpression[callee.name='Date']", message: m('v2/clock-owner', 'Date() only in the clock-owner files.') },
];
const SEED = [
  { selector: "CallExpression[callee.object.name='RngStreams'][callee.property.name='fromSeed']", message: m('v2/no-seed-bypass', 'RngStreams.fromSeed only in world creation (src/simulation/core/state.ts, m5WorldCreation.ts); everything else resumes from state.rng via fromSnapshot.') },
];
const DYNAMIC_IMPORT = [
  { selector: 'ImportExpression', message: m('v2/layer', 'Dynamic import() is forbidden in src/simulation and src/persistence; layer rules are static.') },
];
const ENVELOPE = /^(checksum|formatVersion|saveFormat|eventFormatVersion|schemaVersion|engineVersion|savedAtEpochMs|migrationId|contentHash|archiveFloorSequence|legacyEventsUnavailable)$/.source;
const ENVELOPE_WRITE = [
  { selector: `AssignmentExpression[left.type='MemberExpression'][left.property.name=/${ENVELOPE}/]`, message: m('v2/archive-envelope-write', 'Persisted envelope fields are written only inside src/persistence.') },
  { selector: `UpdateExpression[argument.type='MemberExpression'][argument.property.name=/${ENVELOPE}/]`, message: m('v2/archive-envelope-write', 'Persisted envelope fields are written only inside src/persistence.') },
  { selector: `UnaryExpression[operator='delete'][argument.property.name=/${ENVELOPE}/]`, message: m('v2/archive-envelope-write', 'Persisted envelope fields are never deleted outside src/persistence.') },
];
const EVENTS_WRITE = [
  { selector: "CallExpression[callee.property.name=/^(push|splice|pop|shift|unshift|sort|reverse|fill|copyWithin)$/][callee.object.property.name='events']", message: m('v2/archive-events-write', 'History `.events` is append-only inside the engine; no in-place mutation in src/app or src/workers.') },
  { selector: "AssignmentExpression[left.type='MemberExpression'][left.object.property.name='events']", message: m('v2/archive-events-write', 'Do not write into `.events[...]` outside the engine.') },
];

// ---------- import patterns (no-restricted-imports) ----------
const ban = (group, message, extra = {}) => ({ group, message, ...extra });
const NOT_APP = ban(['**/app', '**/app/**'], m('v2/layer', 'Only src/app may import src/app.'));
const NOT_WORKERS = ban(['**/workers', '**/workers/**'], m('v2/layer', 'src/simulation and src/persistence must not import src/workers.'));
const NOT_PERSISTENCE = ban(['**/persistence', '**/persistence/**'], m('v2/layer', 'src/simulation must not import src/persistence (engine first, storage second).'));
const NOT_TOOLS = ban(['**/tools/**', '**/tests/**'], m('v2/layer', 'src must not import tools or tests.'));
const NOT_RNG_INTERNALS = ban(['**/rng'], m('v2/no-seed-bypass', 'RNG primitives (splitmix64Next, fnv1a64, seedTextToUint64) are private to src/simulation/core/rng.ts; use RngStreams.'), { importNames: ['splitmix64Next', 'fnv1a64', 'seedTextToUint64'] });
const ARCHIVE_MODULES = [
  '**/persistence/archive', '**/persistence/m4Archive', '**/persistence/m5Archive', '**/persistence/m3Source',
  '**/persistence/m3Migration', '**/persistence/m4Migration', '**/persistence/m5Migration',
  '**/persistence/migration', '**/persistence/legacyM0', '**/persistence/legacyM1',
];
const ARCHIVE_PUBLIC_NAMES = [
  'ArchiveError', 'MAX_ARCHIVE_BYTES', 'SAVE_FORMAT',
  'createPortableArchive', 'parsePortableArchive', 'serializePortableArchive',
  'createM5PortableArchive', 'serializeM5PortableArchive', 'parseM5PortableArchive',
  'M5PortableArchive', 'M5PortableArchiveContents',
  'migrateM0ArchiveToM5', 'migrateM1ArchiveToM5', 'migrateM2SourceToM5', 'M5MigrationResult',
  'parseM2PortableSource', 'createM4World', 'migrateM3WorldToM4',
];
const ARCHIVE_INTERNALS = ban(ARCHIVE_MODULES, m('v2/archive-internals', 'Archive/migration internals belong to src/persistence; import only the public surface.'), { allowImportNames: ARCHIVE_PUBLIC_NAMES });

const imports = (patterns) => ({ 'no-restricted-imports': ['error', { patterns }] });
const syntax = (...lists) => ({ 'no-restricted-syntax': ['error', ...lists.flat()] });

export const CLOCK_OWNER_FILES = [
  'src/persistence/{store,m3Store,m4Store,m5Store}.ts',
  'src/app/{main,diagnosticApp,m4Playtest}.ts',
];

// NOTE: flat config REPLACES (does not merge) a rule's options when a later block sets the same rule,
// so every file is covered by exactly one block per rule; exemptions are disjoint `ignores`.
export const v2Rules = [
  { files: ['src/simulation/**/*.{ts,mts}'], ignores: ['src/simulation/core/m5WorldCreation.ts', 'src/simulation/core/state.ts', 'src/simulation/core/rng.ts'],
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_PERSISTENCE, NOT_TOOLS, NOT_RNG_INTERNALS]), ...syntax(RANDOM, SIM_TIME, ENTROPY, ENVELOPE_WRITE, SEED, DYNAMIC_IMPORT) } },
  // world-creation owners: may call RngStreams.fromSeed
  { files: ['src/simulation/core/state.ts'],
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_PERSISTENCE, NOT_TOOLS, NOT_RNG_INTERNALS]), ...syntax(RANDOM, SIM_TIME, ENTROPY, ENVELOPE_WRITE, DYNAMIC_IMPORT) } },
  { files: ['src/simulation/core/m5WorldCreation.ts'],
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_TOOLS, NOT_RNG_INTERNALS, ban(['**/persistence/**'], m('v2/layer', 'Debt: only createM4World may still come from src/persistence (see docs/M5_5_V2_DESIGN.md).'), { allowImportNames: ['createM4World'] })]), ...syntax(RANDOM, SIM_TIME, ENTROPY, ENVELOPE_WRITE, DYNAMIC_IMPORT) } },
  // the RNG module itself: the only place the primitives may live
  { files: ['src/simulation/core/rng.ts'],
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_PERSISTENCE, NOT_TOOLS]), ...syntax(RANDOM, SIM_TIME, ENTROPY, ENVELOPE_WRITE, DYNAMIC_IMPORT) } },
  { files: ['src/persistence/**/*.{ts,mts}'], ignores: CLOCK_OWNER_FILES,
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_TOOLS, NOT_RNG_INTERNALS]), ...syntax(RANDOM, ENTROPY, WALL_CLOCK, SEED, DYNAMIC_IMPORT) } },
  { files: ['src/workers/**/*.{ts,mts}'],
    rules: { ...imports([NOT_APP, NOT_TOOLS, NOT_RNG_INTERNALS, ARCHIVE_INTERNALS]), ...syntax(RANDOM, ENTROPY, WALL_CLOCK, ENVELOPE_WRITE, EVENTS_WRITE, SEED) } },
  { files: ['src/app/**/*.{ts,mts}'], ignores: CLOCK_OWNER_FILES,
    rules: { ...imports([NOT_TOOLS, NOT_RNG_INTERNALS, ARCHIVE_INTERNALS]), ...syntax(RANDOM, ENTROPY, WALL_CLOCK, ENVELOPE_WRITE, EVENTS_WRITE, SEED) } },
  // clock-owner files: only the wall-clock rule is lifted
  { files: CLOCK_OWNER_FILES.filter((f) => f.startsWith('src/persistence')),
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_TOOLS, NOT_RNG_INTERNALS]), ...syntax(RANDOM, ENTROPY, SEED, DYNAMIC_IMPORT) } },
  { files: CLOCK_OWNER_FILES.filter((f) => f.startsWith('src/app')),
    rules: { ...imports([NOT_TOOLS, NOT_RNG_INTERNALS, ARCHIVE_INTERNALS]), ...syntax(RANDOM, ENTROPY, ENVELOPE_WRITE, EVENTS_WRITE, SEED) } },
  { files: ['tools/**/*.{ts,mts,mjs}', 'tests/**/*.ts'], ignores: ['tests/integration/determinism.test.ts'],
    rules: syntax(RANDOM) },
];
```

用本骨架 + 现有 `eslint.config.js` 对当前仓库跑 `eslint . `，**只**命中 §1.4 与 §2 列出的 5 处（4 + 1），搬类型与改计数器后 `npm run lint` 应为 0。

## 5. 死代码检测

确认 orchestrator 提案，并修正口径：

- 文件：`tools/dead-code-lib.ts`（纯函数，吃 `ts.Program`，便于测试）、`tools/dead-code-check.mts`（CLI：建 Program → 调库 → 打印 → 退出码）、`tools/dead-code-allowlist.json`、`tests/tools/deadCode.test.ts`。
- 接线：`package.json` 的 `lint` 改为 `eslint . && tsx tools/dead-code-check.mts`。`check`、CI、`manifest` 里的 `lint` 项自然带上它；该脚本独立可跑：`npx tsx tools/dead-code-check.mts`。
- 实现：`ts.createProgram`（`tsconfig.json` 的 compilerOptions，根文件 = `src`、`tests`、`tools` 下全部 `.ts/.mts`）；我的原型 ~1.5 s 跑完 1201 个导出。**只用 TypeScript API，不加依赖。**

**判定口径**（逐条）：
1. 只检 `src/**` 的导出；`src/app/main.ts`、`src/workers/*Worker.ts` 是入口，整体豁免。
2. 一个导出「被使用」当：任一 `src/tests/tools` 文件按名字 import 它（`import { x }`、`import { x as y }`、`export { x } from`）；或存在对其模块的命名空间 import / 动态 `import()` / `import('…')` 类型引用——此时该模块**所有**导出算已用（保守）；或经 `export *`/`export { x } from` 链：当且仅当中间模块的同名导出被使用时，沿链把使用传到源模块（迭代到不动点）。
3. **值导出**（function/class/const/enum/let，或解析后为值的 re-export）：外部零引用且文件内零引用 ⇒ **死**，失败。外部零引用但文件内有引用 ⇒ 「多余 export」，只打印 warning，不失败（基线 254 个，大多是 schema/常量，清理是卫生不是正确性）。
4. **type-only 导出**（interface/type alias，或解析后只有类型含义的 re-export）：只统计并打印数量，不失败（基线 50 个，如 `src/simulation/combat/index.ts` 的一批 `Combat*` 类型、`types.ts:65-67` 的 `WorldId`/`EventId`）。理由：类型导出是公共 API 面，不产生运行时代码，误杀成本高于收益。
5. allowlist 条目 `{ "file": "src/…", "name": "…", "reason": "…" }`，缺 `reason` 或空串 ⇒ 失败；allowlist 里的条目若**不再是死导出** ⇒ 失败（防止名单只增不减）。
6. 输出格式固定：`DEAD file:line name [value]`，末行 `dead-code: <N> dead, <M> allowlisted, <K> redundant-export warnings, <T> type-only unused (info)`。

**现有代码初判**（原型扫描，基线 `f3300af`）：1201 个导出；320 个外部零引用；其中 254 个仅文件内使用；**66 个完全零引用，50 个是类型、16 个是值**。16 个死值导出：

```text
src/persistence/archive.ts:208        archiveChecksum
src/persistence/store.ts:1508         checksumOf
src/simulation/core/m5Types.ts:110    M5_MAX_COMMAND_RESULT_EVENTS
src/simulation/core/m5Types.ts:117    M5_SHORT_SCENARIO_SEED
src/simulation/core/m5Types.ts:756    M5_TECHNIQUE_EXECUTABLE_DAMAGE_TYPES
src/simulation/core/m5Types.ts:757    M5_TECHNIQUE_EXECUTABLE_TARGET_RULES
src/simulation/core/m5State.ts:25     m5WorldStateObjectSchema   (re-export 行)
src/simulation/core/m5Content.ts:47   M5_CONTENT_PACK_ID, M5_CONTENT_VERSION (re-export 行)
src/simulation/core/m5Budget.ts:47    M5_MAX_MONTHLY_CONTRACT_EVENTS   (re-export 行；常量本体在 m5Types.ts)
src/simulation/core/m5Budget.ts:49    M5_MAX_PUBLIC_COMMAND_EVENTS     (re-export 行)
src/persistence/m5Archive.ts:57       M5_PORTABLE_OUTER_FORMAT_VERSION_FROZEN
src/persistence/m3Source.ts:349       MAX_ARCHIVE_BYTES, HASH_VERSION (re-export 行)
src/persistence/m3Store.ts:1364       MAX_ARCHIVE_BYTES (re-export 行)
src/app/m5App.ts:304                  m5AvailabilityForActor
```

处置（本里程碑一次做完，**不是**全部进 allowlist）：
- 函数/re-export 行（`archiveChecksum`、`checksumOf`、`m5AvailabilityForActor`、re-export 行）：**删除**。纯删未被引用的导出，无运行时影响；`npm run check` 兜底。
- 冻结契约常量（`M5_MAX_*`、`M5_TECHNIQUE_EXECUTABLE_*`、`M5_SHORT_SCENARIO_SEED`、`M5_PORTABLE_OUTER_FORMAT_VERSION_FROZEN`）：若文档（`DATA_SCHEMA.md`、`PERSISTENCE.md`、`docs/M5_TEST_PLAN.md`）引用其名字则**进 allowlist**并写理由「冻结契约常量，文档引用」；否则删除。coder 以 `rg <名字> *.md docs/` 为准，不凭印象。
- 清理不得改变任何哈希：用 `npm run check`（含 golden 与确定性测试）证明。

## 6. 类型收紧

核验方法：读 `src/simulation/core/{types,m4State,m5Types,m5Commands,m5State}.ts`、`src/persistence/m5Store.ts`、`src/workers/m5Protocol.ts` 的状态类型，逐个找「类型允许、运行时规则禁止」的组合。

| # | 位置 | 现状类型 | 非法状态（类型可构造） | 运行时守卫 | 决议 |
|---|---|---|---|---|---|
| T-1 | `src/simulation/core/types.ts:631-633`（`characterObjectSchema`，被 `m4State.ts:72`、`m5Types.ts:599` 通过 `.extend` 继承） | `status: 'living'｜'deceased'`，`deathMonthIndex: number｜null`，`deathCause: 'age'｜null` | `{status:'living', deathMonthIndex:5}`、`{status:'deceased', deathMonthIndex:null}`、已故但 `goalIds` 非空 | `src/simulation/core/invariants.ts:237`（`(status==='living') !== (deathMonthIndex===null)`）、`types.ts:648-657`（已故不得有目标） | **延后**。收紧为判别联合要把 `z.object` 改成 `z.discriminatedUnion` 并改写两处 `.extend`、172 处 `as unknown as` 中涉及 `Character` 的部分，输出类型变动会外溢；M5.5 约束是「零哈希/零行为变化」，无法在基建里程碑里证明。运行时已有 `invariants.ts:237` 守住该组合，本轮不新增测试 |
| T-2 | `src/simulation/core/types.ts:65-67` | `WorldId`、`EventId` 品牌类型已导出但零引用（§5 的 type-only 死导出） | 字符串 id 可互相误传 | — | **延后**；品牌化全仓 id 是跨里程碑重构，不是 M5.5 |
| T-3 | `src/persistence/m5Store.ts:118-122` `M5LoadResult` | 已是按 `status` 判别的联合 | 无 | — | **无需改动** |
| T-4 | `src/simulation/core/m5Commands.ts:214-218` `M5CommandResult` | 已是按 `status` 判别的联合，`superRefine` 另外要求 interrupted 的 `eventId` 指向恰一个 `character_died` | 无（类型层） | `m5Commands.ts:196-210` | **无需改动** |
| T-5 | `src/workers/m5Protocol.ts:445-447` `M5WorkerResponse` | 已按 `ok` 判别 | 无 | — | **无需改动** |
| T-6 | `src/persistence/m3Store.ts:139-143` `M3ArchivedContractFacts` | `terminalSettlement`、`deliveryReceipt` 各自 nullable | 两者独立（交付先于结案是合法顺序） | — | **无需改动**（只因 §1.4 搬位置） |

**本轮做**：
1. 唯一改动是 §1.4 的 type 搬迁（`M3ArchivedContractFacts` 换文件，编译后消失）。
2. 新增 `tests/unit/typeContracts.test.ts`：用 `vitest` 的 `expectTypeOf` 与 `satisfies never` 穷尽性写法，把 T-3/T-4/T-5 已经正确的判别联合锁住（例如对 `M5CommandResult['status']`、`M5LoadResult['status']`、`M5WorkerResponse['ok']` 的 `switch` 穷尽、`Extract<…>` 分支存在）。`tsc --noEmit` 编译期检查，运行时仅占位断言；零运行时代码改动。

硬约束：不得改变运行时行为/哈希。T-1 若将来要做，必须单开 architect+coder 卡，并先写好覆盖死亡/继承路径的 golden 与属性测试再动类型。

## 7. 规则测试（正反例，reviewer 与 `tests/tools/lintRules.test.ts` 照抄）

测试方式（已验证可行）：`new ESLint({ overrideConfigFile: 'eslint.config.js', cwd: process.cwd() })`，对每个用例 `lintText(code, { filePath })`，**只统计消息文本含 `[v2/` 的条目**（其余 recommended 规则的消息与本测试无关），断言条数。`filePath` 不必真实存在。

下表每行：`filePath ｜ code ｜ 期望 v2 命中数`。0 = 反例（合法），≥1 = 必须报错。命中数是我对骨架实测的精确值（例如 `globalThis.Math.random()` 命中 2 条，因为 `MemberExpression[object.property.name='Math']` 与 `Math` 标识符兜底各命中一次）；测试断言「0 用 `=== 0`，正数用 `> 0`」即可，不强求精确数。

```text
# --- v2/no-math-random ---
src/simulation/core/x.ts   ｜ const x = Math.random();                      ｜ 1
src/simulation/core/x.ts   ｜ const x = Math['random']();                   ｜ 1
src/simulation/core/x.ts   ｜ const x = globalThis.Math.random();           ｜ 2
src/simulation/core/x.ts   ｜ const { random } = Math;                       ｜ 1
src/simulation/core/x.ts   ｜ const M = Math; M.random();                    ｜ 1
src/simulation/core/x.ts   ｜ f(Math);                                       ｜ 1
src/simulation/core/x.ts   ｜ const y = Math.floor(2.5) + Math.max(1, 2);    ｜ 0
tools/x.mts                ｜ const r = Math.random();                       ｜ 1
tests/unit/x.test.ts       ｜ const r = Math.random();                       ｜ 1
tests/integration/determinism.test.ts ｜ Math.random = () => 1;              ｜ 0   (唯一豁免)

# --- v2/sim-no-wallclock + v2/no-entropy ---
src/simulation/core/x.ts   ｜ const t = Date.now();                          ｜ 1
src/simulation/core/x.ts   ｜ const t = new Date(5);                         ｜ 1
src/simulation/core/x.ts   ｜ const t = performance.now();                   ｜ 1
src/simulation/core/x.ts   ｜ crypto.getRandomValues(new Uint8Array(4));     ｜ 1
src/simulation/core/x.ts   ｜ globalThis.crypto.randomUUID();                ｜ 2
src/simulation/core/x.ts   ｜ setTimeout(() => 1, 0);                        ｜ 1
src/simulation/core/x.ts   ｜ const D = Date;                                ｜ 1
src/simulation/core/x.ts   ｜ const e: Date = null as never;                 ｜ 0   (类型位置不算)
tools/x.mts                ｜ const s = performance.now(); const d = Date.now(); ｜ 0   (工具允许计时)

# --- v2/clock-owner ---
src/persistence/x.ts       ｜ const t = Date.now();                          ｜ 1
src/persistence/m5Store.ts ｜ const t = Date.now(); const d = new Date();    ｜ 0   (owner)
src/persistence/m5Store.ts ｜ const t = Math.random();                       ｜ 1   (owner 只免墙钟)
src/app/main.ts            ｜ const a = Date.now();                          ｜ 0
src/app/x.ts               ｜ el.dataset.worldId = id; const a = Date.now(); ｜ 1   (只有 Date.now 命中)

# --- v2/no-seed-bypass ---
src/simulation/core/engine.ts          ｜ const r = RngStreams.fromSeed('x', ['a']);  ｜ 1
src/simulation/core/state.ts           ｜ const r = RngStreams.fromSeed('x', ['a']);  ｜ 0
src/simulation/core/m5WorldCreation.ts ｜ const r = RngStreams.fromSeed('x', ['a']);  ｜ 0
src/simulation/core/m5Engine.ts        ｜ const r = RngStreams.fromSnapshot(s);       ｜ 0
src/workers/x.ts                       ｜ const r = RngStreams.fromSeed('x', ['a']);  ｜ 1
src/simulation/core/m5Engine.ts        ｜ import { splitmix64Next } from './rng';     ｜ 1
src/simulation/combat/resolver.ts      ｜ import { fnv1a64 } from '../core/rng';      ｜ 1
src/simulation/core/m5Engine.ts        ｜ import { RngStreams } from './rng';         ｜ 0
src/persistence/legacyM0.ts            ｜ import { RNG_ALGORITHM, rngSnapshotSchema } from '../simulation/core/rng'; ｜ 0
tests/unit/rng.test.ts                 ｜ import { splitmix64Next } from '../../src/simulation/core/rng'; ｜ 0 (无 v2 命中；tests 不受 import 限制)

# --- v2/layer ---
src/simulation/core/x.ts   ｜ import { openM5SaveStore } from '../../persistence/m5Store';  ｜ 1
src/simulation/core/x.ts   ｜ import type { A } from '../../persistence/m3Store';           ｜ 1
src/simulation/core/x.ts   ｜ export { A } from '../../workers/m5Protocol';                 ｜ 1
src/simulation/core/x.ts   ｜ import { A } from '../../app/view';                           ｜ 1
src/simulation/core/x.ts   ｜ import { A } from '../../../tools/foo';                       ｜ 1
src/simulation/core/x.ts   ｜ import { z } from 'zod'; import { a } from './rng'; import { b } from '../economy/x'; ｜ 0
src/simulation/core/x.ts   ｜ const m = await import('./y');                                ｜ 1
src/simulation/core/m5WorldCreation.ts ｜ import { createM4World } from '../../persistence/m4Migration';        ｜ 0
src/simulation/core/m5WorldCreation.ts ｜ import { migrateM3WorldToM4 } from '../../persistence/m4Migration';   ｜ 1
src/persistence/x.ts       ｜ import { A } from '../workers/m5Protocol';                    ｜ 1
src/persistence/x.ts       ｜ import { A } from '../app/view';                              ｜ 1
src/persistence/x.ts       ｜ import { A } from '../simulation/core/hash'; import { b } from './archive'; ｜ 0
src/persistence/x.ts       ｜ const m = await import('./y');                                ｜ 1
src/workers/x.ts           ｜ import { A } from '../app/view';                              ｜ 1
src/app/main.ts            ｜ const m = await import('../workers/m5EngineClient');          ｜ 0

# --- v2/archive-internals ---
src/workers/x.ts  ｜ import { createM5DurableHeaderV4 } from '../persistence/m5Archive';              ｜ 1
src/workers/x.ts  ｜ import { SAVE_FORMAT, ArchiveError } from '../persistence/archive';              ｜ 0
src/workers/x.ts  ｜ import * as arch from '../persistence/m5Archive';                                ｜ 1
src/workers/x.ts  ｜ import { openM5SaveStore } from '../persistence/m5Store';                        ｜ 0
src/app/x.ts      ｜ import { validateM5ArchiveState } from '../persistence/m5Archive';               ｜ 1
src/app/x.ts      ｜ import { createPortableArchive, parsePortableArchive } from '../persistence/archive'; ｜ 0
src/app/x.ts      ｜ import { A } from '../simulation/core/ids';                                      ｜ 0

# --- v2/archive-envelope-write / v2/archive-events-write ---
src/workers/x.ts  ｜ state.checksum = "x";                 ｜ 1
src/workers/x.ts  ｜ delete archive.checksum;              ｜ 1
src/workers/x.ts  ｜ state.schemaVersion++;                ｜ 1
src/workers/x.ts  ｜ state.events.push(e);                 ｜ 1
src/workers/x.ts  ｜ state.events[3] = e;                  ｜ 1
src/workers/x.ts  ｜ const next = [...state.events, e];    ｜ 0
```

另加一条总体回归：测试读取真实仓库（`lintFiles(['src', 'tools', 'tests'])`）后断言 `[v2/` 命中数为 0——这就是 `npm run lint` 的语义，写成测试是为了让 reviewer 在 `vitest` 里也能看到规则被执行。

## 8. Golden run（固定种子 bot）

### 8.1 实测事实（决定场景取舍）

- 引擎逐月很贵：`tools/m5-long-run-report.ts` 24 个月 37 s（~1.5 s/月，档案累计 4026 事件）；vitest 内连续推进 400 个月用时 740 s（月均 1.3 s 起、1.9 s 终）。**三代自然传代不可能进 `npm test`。**
- 种子 `m5-golden-1` 用 `set_sandbox_settings` `lifespanScaleBp = 1000`（`M5_LIFESPAN_SCALE_BP_MIN`，`src/simulation/core/m5Types.ts:114`）时，受控角色在 **第 23 个月**自然死亡。没有继承人时 `controlledCharacterId` 变为 `null`（无人可控）——所以 bot 必须在死前造出继承人（`create_birth`）。
- 既有三代测试 `tests/integration/m5Engine.test.ts:1515-1560`（`runLineage`）用 staging（`forceMortality` 直接改 `state.rng` 的 `character.life.<id>` 流、`fastForwardToMonth(100)` 重置时钟与账本）把三代压到 7 s，但 staging 绕过了公共命令流。
- 现有 `tests/integration/m5Determinism.test.ts` 只比较「同一输入跑两次相等」，**没有钉死任何绝对哈希**。golden run 的新价值=钉死绝对值，使任何无意的规则/数值/序列化改动都会立刻变红。

### 8.2 三个场景

| 场景 id | 种子 | 内容 | 位置 | 预算 |
|---|---|---|---|---|
| `public-24m` | `m5-golden-1` | 只用公共命令的 bot，24 个月，含一次**自然**传代 | `npm test` | ≤ 90 s（测试超时 180 s） |
| `lineage-staged` | `m5-golden-lineage-1` | 沿用 `runLineage` 的 staging，三次传代 | `npm test` | ≤ 30 s |
| `natural-3gen` | `m5-golden-natural-1` | 公共命令 bot，自然三代传代，上限 400 个月 | 只走 CLI | 预计 8–15 min，不进 `check`/CI |

`public-24m` 的 bot 脚本（命令 id 用固定串 `cmd-golden-NN`，**不得**用 `Math.random`、时间或外部输入）：
1. `createFreshM5World('m5-golden-1', createM5ContentRegistry())`（来自 `tools/m5-harness.ts`），记 checkpoint `genesis`；
2. `set_sandbox_settings`：`lifespanScaleBp: 1000`；
3. `create_birth`：受控角色为生物学父/母，模板取 `m5Content(registry).characterTemplates()[0]`，地点取其 `initialLocationIds[0]`（与 `tools/m5-long-run-report.ts:572-590` 同写法）→ 继承人；
4. `start_training`：`skillId: 'ninjutsu'`；推进 1 个月；
5. `start_free_travel`：`destinationProvinceId: 'shinobi-m1:location-river-crossing'`（同 `tests/integration/m5Determinism.test.ts` 的 `scriptedReplay`）；推进 2 个月；
6. 若世界里有 NPC 发布的 open 契约（F1 决议，`src/simulation/core/m5WorldCreation.ts` 创世时种一条 `reach_province`），按 `compareStableIds` 取第一条：`accept_contract`；成功则 `start_travel`（均为 `m4Commands.ts:204-217` 的公共命令）；任何命令结果（`applied`/`rejected`+code）都**记入快照**并断言一致——命令是否被规则拒绝本身也是被钉的行为；
7. 推进到 `clock.monthIndex === 24`（每月 `advanceM5Month({ interruptionPolicy: 'none' })`），在第 6、12、18、24 月各记一个 checkpoint。
`M5RunArchiveTracker`（`tools/m5-harness.ts:228`）提供 `currentArchive`/`nextArchive`，所有场景都用它构造 `archive` 参数，**不要**再复制一份 `currentArchive`。若最终脚本下受控角色的死亡月不在 ≤ 23，则改用种子 `m5-golden-2…9` 中第一个满足的并在快照里记 `seed`；理由写进测试注释。

`lineage-staged`：照抄 `tests/integration/m5Engine.test.ts:1515-1560` 的 `fastForwardBase` + `runLineage`（含 `forceMortality`、`fastForwardToMonth`），把辅助函数放进 `tools/golden-run-lib.ts`（`tests/integration/m5Engine.test.ts` 保持不动，这是已接受的重复）。**明确标注为 staging**：它证明「规则在传代边界上的绝对结果不漂移」，不证明自然流程。

`natural-3gen`：每个 `month % 12 === 0`，若受控角色没有存活的子嗣，发一次 `create_birth`（与长跑报告 `chooseBirthParents` 同逻辑）；推进直到受控链长度 = 4（三代传代）或 `monthIndex = 400`。自然三代约 150–250 个月（实测首代死于第 23 个月，后代寿命尺度相同），按 1.3–1.9 s/月 ≈ 4–12 min。**待定**：若 400 个月内达不到三代，选项（A）把门槛降为「达到的代数」（报告写实），（B）换种子。推荐 A，并在快照里写 `generationsReached`。

### 8.3 断言与快照

快照路径：`tests/fixtures/golden-run-<scenario>.json`（3 个文件）。结构（所有场景同形）：

```json
{
  "schema": "golden-run/1",
  "scenario": "public-24m",
  "seed": "m5-golden-1",
  "engineVersion": "<M5_ENGINE_VERSION>",
  "contentHash": "<registry.manifest().hash>",
  "hashVersion": "<HASH_VERSION>",
  "lifespanScaleBp": 1000,
  "commands": [{ "commandId": "cmd-golden-01", "kind": "set_sandbox_settings", "status": "applied", "code": null }],
  "checkpoints": [{ "label": "genesis", "monthIndex": 0, "revision": 0, "hash": "sha256:…" }],
  "final": {
    "monthIndex": 24, "revision": 0, "eventSequence": 0, "hash": "sha256:…",
    "livingCharacters": 0, "deceasedCharacters": 0,
    "eventCount": 0, "eventTypeCounts": { "character_died": 1 },
    "controlledChain": ["character_…", "character_…"]
  }
}
```

断言 = 现场重算的对象与快照 `toEqual`；`hash` 一律 `hashM5WorldState`（`src/simulation/core/m5State.ts`）。每个 checkpoint 之外，每次**最终**状态再过一遍 `createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID).safeParse` 与 `checkM5WorldInvariants`（不信任引擎自检）。失败消息必须打印第一处差异的 `label` 与两边哈希，以及固定一句话：「若规则变更是有意的，用 `npm run golden:run -- --update` 重生成快照，并在 PR 说明里引用对应的 D 行/决议」。

### 8.4 文件与命令

- `tools/golden-run-lib.ts`：`runGoldenScenario(id): GoldenSnapshot`（纯，无 IO；不得 import `node:fs`）、`diffSnapshots(a, b)`。
- `tools/golden-run.mts`：CLI。`npm run golden:run -- --scenario <public-24m|lineage-staged|natural-3gen|all> [--check|--update] [--out <path>]`。默认 `--check`；`all` 不含 `natural-3gen`，需显式 `--include-natural`。`--update` 才写文件；`--check` 绝不写。结束打印中文结果表（场景｜种子｜最终哈希｜耗时｜PASS/FAIL），任一 FAIL 退出码 1。
- `tests/integration/golden-run.test.ts`：只跑 `public-24m` 与 `lineage-staged`，读 fixture 比对；**不**调用 `--update` 逻辑；带 `{ timeout: 180_000 }`。
- `package.json`：新增 `"golden:run": "tsx tools/golden-run.mts"`。**不**把 CLI 放进 `check`；golden **测试**自动随 `npm test`（因而随 `check` 与 CI）运行。
- reviewer 在里程碑闸门额外跑：`npm run golden:run -- --scenario all --include-natural --check`，把输出贴进验证记录（natural 慢，允许后台跑）。
- golden 不是属性测试；golden 的价值是「精确钉死」，属性测试（determinism、规则不变式）另有覆盖。

## 9. 存档兼容

### 9.1 版本链与 fixture 现状

存档代：M0 → M1 → M2（portable source）→ M3（schema 5）→ M4（schema 6）→ M5（schema 7，durable header v4、portable history v4）。`src/persistence/m5Migration.ts` 提供 `migrateM0ArchiveToM5`、`migrateM1ArchiveToM5`、`migrateM2SourceToM5`、`migrateM3WorldToM5`、`migrateM4WorldToM5`；现存 fixtures 只有 `tests/fixtures/m0-v1-save.json`、`m1-v2-save.json`，其余各代在测试里用仓库内**冻结 writer**（`createM3PortableArchive`、`createM4PortableArchive`、`createM4World`）现场生成。

### 9.2 已覆盖（文件 + 测试名）

| 类别 | 已有 |
|---|---|
| 旧档→最新 | `tests/persistence/m5Migration.test.ts`：`migrates a schema-6 M4 world…`、`migrates a schema-5 M3 world directly…`、`migrates the M2->M3->M4->M5 chain preserving mixed-format source bytes`、`migrates the M1 fixture chain…`、`migrates the M0 fixture chain…`、`is idempotent for an identical source…`、`changes migration identity when the same source world head advances`、`rejects invalid sources, malformed histories and incompatible content atomically` |
| 存储层迁移 | `tests/persistence/m5Store.test.ts`：`migrates a stored M4 world atomically…`、`migrates portable M4 archives…`、`rejects a changed stored/portable M4 source snapshot…`、`property: a changed source snapshot conflicts without target or source writes`、`migrates a stored M3 world…`、`migrates a portable M3 archive…` |
| 损坏导入 | `tests/persistence/m5Archive.test.ts`：`rejects tampered header and history checksums`、`rejects resealed metadata and counter mismatches`、`rejects a missing world_upgraded marker…`、`rejects a duplicate v5 world_upgraded marker…`、`rejects unknown fields and wrong frozen versions`、`rejects tampered, truncated and version-changed portable imports`、`rejects unresolved causal references and duplicate event sequences`、`rejects illegal state projection references…`、`frozen M2, M3 and M4 readers reject an M5 portable archive`、8 MiB 上下界两条；`tests/persistence/m5LongHistory.test.ts`：`keeps strict rejection across generated small-history tampering`（属性）；`m5Store.test.ts`：`rejects corrupt imports without touching existing saves` |
| 中断写入 | `m5Store.test.ts`：`rolls back an interrupted write and keeps the previous checkpoint and head intact`（`failObjectStoreWrites(factory, 'm5Worlds', …)`）、`recovers a damaged head from the checkpoint, quarantines…`、`reports corruption without overwriting damaged data…`、`rejects stale expected-revision saves…`；`tests/persistence/worldLock.test.ts` 与 `tests/app/m5Lock.test.ts` 覆盖锁 |

### 9.3 缺口矩阵（每条的类型 + 位置）

新增文件均在 `tests/persistence/`，名 `m5Compat*.test.ts`；`npm test` 自动收。fixture 只能由**冻结 writer 经仓库内脚本**生成，不得手写 JSON。

| id | 类别 | 缺口 | 测试类型 | 落点 |
|---|---|---|---|---|
| C-01 | 旧档加载 | 5 条迁移链（M0 fixture、M1 fixture、M2 source、M3、M4）→ M5 的**绝对**结果未钉：当前只断言「能迁、可重放、幂等」，迁移输出哪天悄悄变了没人知道 | 回归（钉死哈希） | `m5CompatMigrationPins.test.ts` + `tests/fixtures/compat-expected.json`：每条链的 `hashM5WorldState`、`migrationId`、事件数。首次值由当前代码生成（真实路径），此后任何变化必须附 architect 决议 |
| C-02 | 旧档加载 | M3/M4/M5 的**冻结字节**档：写一次、提交，之后 writer 怎么改，旧字节必须仍可读 | 回归 | 新增 fixtures：`tests/fixtures/m3-portable-archive.json`、`m4-portable-archive.json`、`m5-portable-archive.json`，由 `tools/gen-compat-fixtures.mts`（一次性、入库、可复现）用 `createM3/4/5PortableArchive` 对固定种子 `compat-m3-1`/`compat-m4-1`/`compat-m5-1` 推进 3 个月后序列化；`compat-expected.json` 同时钉文件 sha256；测试：解析 → 迁到 M5 → 钉哈希。m5 fixture 是面向 M6 的前向兼容 canary |
| C-03 | 旧档加载 | M5 往返：`parseM5PortableArchive(serializeM5PortableArchive(create(state)))` 对任意种子/月数保持状态与哈希 | **属性**（`fc.assert`，种子 `20261217`，`numRuns: 4`，种子∈`fc.stringMatching(/^compat-[a-z0-9]{1,8}$/)`，月数∈[0,2]；创世与推进很慢，故 runs 小） | `m5CompatRoundTrip.test.ts` |
| C-04 | 迁移 | `migrateM4WorldToM5` 对任意种子：确定性、幂等、**不修改入参**（`structuredClone` 前后 `toEqual`） | **属性**（`numRuns: 4`） | `m5CompatMigrationProps.test.ts` |
| C-05 | 迁移 | 把已是 M5 的世界当 M4 输入迁移 → 干净的 `ArchiveError`，不抛别的异常 | 回归 | 同上 |
| C-06 | 迁移 | 迁移链相邻对：M3→M4（`migrateM3WorldToM4`）与 M4→M5 各自输出能被**各自代**的 validator 接受（`validateM4ArchiveState`/`validateM5ArchiveState`） | 回归 | `m5CompatMigrationPins.test.ts` |
| C-07 | 损坏导入 | **核心属性**：对一份有效 M5 portable archive 文本施加任意单点破坏（在偏移 k 截断、删除某个 JSON key、翻转一个字符、数字+1、把某事件 `type` 换成未知串），`parseM5PortableArchive` 要么抛 `ArchiveError`，要么返回哈希与原状态一致（仅空白变化）——**绝不**抛其他类型错误，**绝不**返回不同的合法状态 | **属性**（基础档在 `beforeAll` 里只生成一次；`numRuns: 60`，`seed: 20261217`；失败的反例固定为单独回归用例） | `m5CompatCorruption.test.ts` |
| C-08 | 损坏导入 | 「未知事件类型」与「缺必填字段」在**校验和合法**的前提下仍被拒：用 `createM5PortableHistoryV4`/`m5PortableHistoryChecksum` 重新封口，使只有事件内容非法 | 回归（各 ≥ 2 例：未知 `type`、缺 `payload` 必填字段、`sequence` 倒序） | `m5CompatCorruption.test.ts` |
| C-09 | 损坏导入 | `installPortableArchive(text)` 对 C-07 生成的每类坏文本：库内原始记录逐字节不变（复用 `readM5Raw`） | 回归（取 C-07 的 5 类破坏各 1 例） | `m5CompatCorruption.test.ts` |
| C-10 | 中断写入 | 在**每个**写点注入失败：`save` 的 `m5Checkpoints` 写、恢复路径的 `quarantine` 写、`installPortableArchive`、`migrateStored*`；失败后原始库内容逐字节等于失败前，且 `loadM5` 返回上一个 `loaded` 版本 | 回归，**表驱动** `store ∈ {m5Worlds, m5Checkpoints, m5Quarantine} × op ∈ {save, install, migrate}`；`failObjectStoreWrites` 加 `failOnNth` 参数（测试内 helper） | `m5CompatInterrupted.test.ts` |
| C-11 | 中断写入 | 同 C-10，把失败时机作为变量：`failOnNth ∈ {1,2,3}` | **属性**（`fc.constantFrom` 组合；`numRuns` 取全组合数，即穷尽） | 同上 |
| C-12 | 中断写入 | 失败后**同一会话**再次 `save` 成功（不被半途状态卡死），revision 正确递增 | 回归 | 同上 |

不需要新增的：锁丢失（`worldLock` 与 `m5Lock` 已覆盖）、原生 IndexedDB 事务中途断电（`fake-indexeddb` 无法模拟，且事务原子性是平台语义；在 reviewer 清单里写明「未验证：真实浏览器掉电」）。
所有「属性」均需 reviewer 检查生成器不空洞：C-07 的破坏算子必须真的各被抽到（测试里用 `fc.statistics` 或计数器断言 5 类各 ≥ 1 次）。

## 10. 变异测试

确认 orchestrator 提案，修正点：门槛分母剔除 `error`、`error` 一律使闸门失败；超时算 `killed`（标注原因）；补「先验基线」「离线可恢复」两条安全机制。

- 文件：`tools/mutation-lib.ts`（纯函数）、`tools/mutation-catalog.ts`（数据：`export const MUTANTS: readonly Mutant[]`，便于 review）、`tools/mutation-run.mts`（CLI，唯一有 IO 的文件）、`tests/tools/mutationLib.test.ts`。
- script：`"mutation:report": "tsx tools/mutation-run.mts --out artifacts/m5.5-mutation --min-killed-rate 0.8"`。**不进 `check`、不进 CI**；由 reviewer/集成卡在里程碑闸门跑。预计 19 条 × 6–60 s ≈ 8–15 min。
- `Mutant` 类型：`{ id: string; file: string; find: string; replace: string; tests: readonly string[]; note: string }`。
- 清单原则：①只改**规则代码**（`src/simulation/**`），一条一个语义缺陷（边界、符号、常量、判定反转）；②锚点 `find` 必须在目标文件中**恰好出现一次**，否则状态 `error`；③`replace !== find`；④每条必须是**非等价**变异（改后行为应当可观测）；⑤`tests` 只列最小的能杀它的文件，禁止 `tests/` 全量；⑥逐条人工预期「应被杀」，存活的变异就是发现——记入报告，不删除、不调弱断言。

### 10.1 Curated 变异表（19 条；锚点均已验证唯一，备选测试为建议，coder 实测后定稿）

| id | 文件 | find → replace（节选） | 建议 tests |
|---|---|---|---|
| MUT-01 | `src/simulation/core/rng.ts` | `const nextState = (state + GOLDEN_GAMMA) & MASK_64;` → 加 `+ 1n` | `tests/unit/rng.test.ts` |
| MUT-02 | `rng.ts` | `if (candidate < cutoff) return candidate % maxExclusive;` → `(candidate + 1) % maxExclusive` | `tests/unit/rng.test.ts` |
| MUT-03 | `rng.ts` | `(seedUint64 ^ fnv1a64(streamName)) & MASK_64` → `+` 代替 `^` | `tests/unit/rng.test.ts`、`tests/integration/golden-run.test.ts` |
| MUT-04 | `src/simulation/core/clock.ts` | `month: (monthIndex % MONTHS_PER_YEAR) + 1,` → 去掉 `+ 1` | `tests/unit/clock.test.ts` |
| MUT-05 | `src/simulation/core/ids.ts` | `return left < right ? -1 : left > right ? 1 : 0;` → 符号反转 | `tests/unit/ids.test.ts` |
| MUT-06 | `ids.ts` | `sha256Hex(material).slice(0, 12)` → `slice(0, 11)` | `tests/unit/ids.test.ts`、`tests/integration/golden-run.test.ts` |
| MUT-07 | `src/simulation/core/hash.ts` | `Object.is(value, -0) ? '0'` → `'-0'` | `tests/unit/hash.test.ts` |
| MUT-08 | `src/simulation/core/m5Engine.ts` | `if (command.expectedRevision !== state.revision) {` → `>` | `tests/integration/m5Determinism.test.ts` |
| MUT-09 | `m5Engine.ts` | `return existing.fingerprint === fingerprint` → `!==` | `tests/integration/m5Determinism.test.ts` |
| MUT-10 | `src/simulation/core/m5Budget.ts` | `if (nextClassCount > classCap) {` → `classCap + 1` | `tests/unit/m5Budget.test.ts` |
| MUT-11 | `m5Budget.ts` | `if (count > M5_MAX_MONTHLY_CONTRACT_EVENTS) return reject` → `+ 1` | `tests/unit/m5Budget.test.ts` |
| MUT-12 | `src/simulation/sandbox/m5Sandbox.ts` | `return m5ScaledMortalityBands(bands, validated.settings.lifespanScaleBp);` → `+ 1` | `tests/unit/m5Sandbox.test.ts` |
| MUT-13 | `src/simulation/health/health.ts` | `Math.min(1000, state.vitality + 50)` → `+ 51` | `tests/unit/health/health.test.ts`、`golden-run.test.ts` |
| MUT-14 | `health.ts` | `level: Math.max(i.level, incoming.level)` → `Math.min` | `tests/unit/health/health.test.ts` |
| MUT-15 | `src/simulation/politics/succession.ts` | `consider(learnerId, 'disciple', 0);` → `'blood'` | `tests/unit/m5Succession.test.ts` |
| MUT-16 | `succession.ts` | `if (characterById.get(characterId)?.status !== 'living') return false;` → `===` | `tests/unit/m5Succession.test.ts` |
| MUT-17 | `src/simulation/combat/resolver.ts` | `const hit = roll < hitBP;` → `>` | `tests/unit/combat/resolver.test.ts`、`tests/unit/combat/resolver.properties.test.ts` |
| MUT-18 | `resolver.ts` | `target.vitality = Math.max(0, target.vitality - damage);` → `- damage - 1` | 同 MUT-17 |
| MUT-19 | `src/simulation/economy/index.ts` | `if (!input.historyComplete) return fail('BUDGET_HISTORY_INCOMPLETE');`（连同下一行）→ `if (false) …` | `tests/unit/economy/economyOperations.test.ts` |

### 10.1.1 预跑结果（我对 17 条不依赖 golden 的变异实跑，基线 `f3300af`，逐条原地打补丁→scoped vitest `--bail=1`→还原，`git status` 确认已还原）

| 结果 | 变异 |
|---|---|
| 被杀（11） | MUT-01、04、06、10、12、14、15、16、17、18、19 |
| **存活（6，真实测试缺口）** | MUT-02（`rng.nextInt` 只有范围/分布断言，没有参考值）、MUT-03（流种子 `^`→`+`：`tests/unit/rng.test.ts` 无法发现；预期由 golden 钉死杀掉）、MUT-05（`compareStableIds` 符号反转：`tests/unit/ids.test.ts` 完全没有测它——我手动复现并确认 4 个测试仍全绿）、MUT-07（`canonicalJson(-0)`：`tests/unit/hash.test.ts` 无 `-0` 用例）、MUT-11（契约月事件上限边界 +1：`tests/unit/m5Budget.test.ts` 只测了远超上限）、MUT-13（`recoverHealth` 活力 +50→+51：无参考值断言） |
| 未预跑（2） | MUT-08、MUT-09（依赖 `tests/integration/m5Determinism.test.ts`，耗时 > 1 min，留给卡内实测） |

结论：现状 killed 11 / (11+6) = 0.647，**低于 0.8 门槛**。这是设计内的：变异测试的产物不只是报告，**存活变异必须回流成测试**（Poteto「纠正即下沉」）。L3-mutation 卡的验收 = 同卡补齐下列杀手测试后重跑达到 ≥ 0.8（目标 ≥ 17/19 ≈ 0.89）：
- MUT-02：`tests/unit/rng.test.ts` 加属性——对任意种子串与上界 `n`，`nextInt(s, n)` 等于测试内按「拒绝采样」公式用 `nextUint64` 重算的值（参考模型）；
- MUT-05：`tests/unit/ids.test.ts` 加属性——`compareStableIds(a, b)` 的符号 = UTF-16 码元序比较的符号，且反对称、传递；
- MUT-07：`tests/unit/hash.test.ts` 加回归 `canonicalJson(-0) === '0'` 与 `hashCanonical(-0) === hashCanonical(0)`；
- MUT-11：`tests/unit/m5Budget.test.ts` 加边界——恰好 `M5_MAX_MONTHLY_CONTRACT_EVENTS` 条被接受、`+1` 条被拒绝；
- MUT-13：`tests/unit/health/health.test.ts` 加属性——`recoverHealth` 后 `vitality === min(1000, 前值 + 50)`、`energy === min(1000, 前值 + 100)`；
- MUT-03（与 MUT-06、13 的二次杀伤）：由 `tests/integration/golden-run.test.ts` 兜底，不另写。
这几条测试按「属性测试标准」写，生成器必须真能到达失败类（reviewer 用上面那条变异当反例验证：补测前后同一变异从 survived 变 killed 才算数）。

### 10.2 执行流程（`tools/mutation-run.mts`）

1. 参数：`--out <dir>`（默认 `artifacts/m5.5-mutation`）、`--min-killed-rate <0..1>`（默认 `0.8`）、`--only <id,id>`、`--list`。
2. 前置：工作树必须干净——对每个变异的 `file` 要求 `git status --porcelain -- <file>` 为空，否则整个运行以 `error` 退出（防止还原时覆盖未提交的改动）。
3. **基线**：对每组去重后的 `tests` 先在**未变异**源码上跑一遍，必须全绿，否则该组全部变异记 `error`（原因 `baseline-red`）。
4. 每条变异：读原文 → `applyMutation`（锚点恰一次）→ 写文件 → `spawnSync('npx', ['vitest', 'run', ...tests, '--maxWorkers=1', '--bail=1'])`，超时 240 s → `finally` 写回原文并校验 sha256 与原文相同，否则整个运行 `error` 退出。进程信号（SIGINT/SIGTERM）也走同一还原函数。
5. 分类 `classify({ exitCode, timedOut, spawnError })`：`exitCode === 0` → `survived`；`exitCode !== 0` → `killed`；`timedOut` → `killed`（`reason: 'timeout'`）；`spawnError` 或还原失败或锚点不唯一 → `error`。
6. 汇总 `killedRate = killed / (killed + survived)`；`gate`：`error > 0` **或** `killedRate < min` 则退出码 1。
7. 输出：`<out>/report.json` + `<out>/report.md`（中文表）。

`report.json` 字段：`schema: "mutation-report/1"`、`head`（`git rev-parse HEAD`）、`dirty: boolean`、`minKilledRate`、`counts: { total, killed, survived, error }`、`killedRate`、`gatePass`、`durationMs`、`generatedAt`（ISO，工具允许取时间）、`mutants[]`：`{ id, file, line, find, replace, tests, status: 'killed'|'survived'|'error', reason: string|null, durationMs, failedTests: string[≤3] }`（`mutants` 按 `id` 升序，`line` 为 `find` 起始行号）。
`report.md`：标题、`head`/`killedRate`/门槛一行；中文表 `ID｜文件:行｜变异｜结果｜耗时｜失败用例`；存活变异单独成节「存活（需 reviewer 判断是否补测试）」。

### 10.3 runner 测试清单（`tests/tools/mutationLib.test.ts`，纯函数，不起 vitest 子进程）

- `applyMutation(source, { find, replace })` → `{ ok: true, text } | { ok: false, reason: 'NOT_FOUND'|'AMBIGUOUS'|'NOOP' }`：正例（唯一出现、跨行锚点）、反例（0 次、2 次、`find === replace`）。
- **属性**：唯一锚点时 `applyMutation` 后再把 `replace` 换回 `find` 得到原文（`fc.string` 构造 prefix/suffix，保证 `find` 不在其中重复）；`NOT_FOUND`/`AMBIGUOUS` 绝不返回 `text`。
- `classify`：对任意整数 `exitCode`、布尔 `timedOut/spawnError` 全函数（属性），且 `exitCode===0 && !timedOut && !spawnError ⇔ survived`。
- `summarize`/`gate`（属性）：`killed + survived + error === total`；`killedRate ∈ [0,1]`；`minKilledRate` 单调——门槛提高时 `gatePass` 只会由真变假；`error>0` 恒不通过；全 `killed` 恒通过。
- 合成必杀/必活：用内存里的一个 `add(a,b)` 源文件与「期望 `add(1,2)===3`」的 `exec` 假实现——变异 `a + b → a - b` 被判 `killed`；变异 `a + b → b + a`（等价）被判 `survived`。
- 还原：注入的 `exec` 抛异常时，`runMutations`（带可注入的 `readFile/writeFile/exec`）仍把文件写回原文（`try/finally`），并且最终返回 `error`。
- `renderMarkdown(report)` 包含全部 `id`，对含 `|`、换行的 `find/replace` 做转义；属性：任意字符串不抛异常、输出表格行数 = 变异数 + 表头。
- `validateCatalog(MUTANTS)`：`id` 唯一、`find !== replace`、`tests` 非空且匹配 `/^tests\/.+\.test\.ts$/`、`file` 以 `src/` 开头、数量 ≥ 12。**另有一个文件系统测试**：对真实 `MUTANTS` 逐条读文件断言 `find` 恰出现一次（无子进程，< 1 s）——锚点漂移会被 `npm test` 立刻发现。

## 11. 明确不做

- TLA+ / Lean：本轮延后，不占工期（M9 后或确需证明某条关键规则时再议）。
- 类型感知 lint（`parserOptions.project`、`switch-exhaustiveness-check`）：把 `eslint .` 从 ~3 s 拉到分钟级，且对 172 处 `as unknown as` 的仓库会产生大量噪音；`typeContracts.test.ts` 与 `tsc --noEmit` 已覆盖穷尽性。
- 覆盖率门槛、`stryker`/任何新 npm 依赖。
- 新 D 行、`DECISIONS.md`、`check-docs.ts` 的 33：不动。

## 12. 给 M5.5-B 的拆卡建议

| 卡 | 类型 | 文件（所有权） | 验证 |
|---|---|---|---|
| L2-lint：边界 + 随机/seed/存档规则 | 规则 | `eslint.config.js`、`eslint.rules.js`、`src/simulation/contracts/archiveFacts.ts`（新）、`src/persistence/m3Store.ts`、`src/simulation/{contracts/index,core/engine,core/m4Engine,core/m5Engine}.ts`（仅 import 行）、`tests/integration/m3EngineService.test.ts:18`、`tests/tools/lintRules.test.ts`（新）、`tests/unit/typeContracts.test.ts`（新） | §7 全表；`npm run lint` 0 报错；`npm run check` 哈希不变 |
| L2-dead：死代码 | 规则 | `tools/dead-code-{lib.ts,check.mts}`、`tools/dead-code-allowlist.json`、`tests/tools/deadCode.test.ts`、`package.json`（**仅** `lint` 脚本）、§5 清单里的 16 处删除/allowlist | 脚本正反例（合成 Program：已用/死/re-export 链/命名空间 import/allowlist 缺理由/过期条目）+ `npm run check` |
| L3-golden | 规则+数值 | `tools/golden-run-{lib.ts,.mts}`、`tests/integration/golden-run.test.ts`、`tests/fixtures/golden-run-*.json`、`package.json`（**仅** `golden:run`） | 先失败后通过（先造错误快照看红）、自然三代 CLI 一次实测数据 |
| L3-compat | 存档 | `tests/persistence/m5Compat*.test.ts`、`tests/fixtures/{m3,m4,m5}-portable-archive.json`、`tests/fixtures/compat-expected.json`、`tools/gen-compat-fixtures.mts` | §9.3 全表；属性测试生成器非空洞（统计断言） |
| L3-mutation | 规则 | `tools/mutation-{lib.ts,catalog.ts,run.mts}`、`tests/tools/mutationLib.test.ts`、`package.json`（**仅** `mutation:report`） | §10.3；`npm run mutation:report` 实跑一次，报告附卡 |
| 集成卡 | — | 合并三处 `package.json`；`npm run check`；`npm run mutation:report`；`npm run golden:run -- --scenario all --include-natural`；`evidence:manifest m5.5` → `gate:merge m5.5 <PR>` | reviewer 独立跑上面全部并贴原始输出 |

`package.json` 是三张卡的碰撞点（`lint`、`golden:run`、`mutation:report` 各改一行）；约定每卡只改自己的那一行，集成卡取并集（与 orchestrator 的 per-card script ownership 一致）。`eslint.config.js` 只由 L2-lint 改。
热点：`tools/m5-harness.ts` 被 golden 复用但**不改**；若 golden 需要新导出，只加导出，不改现有函数签名。

## 13. 未验证与风险（诚实清单）

- 规则骨架在 node 26.12.1（本机）与 eslint 10.16 下验证；CI 是 node 22，`ESLint` 类与 `no-restricted-*` 的行为不依赖 node 版本，但**未**在 node 22 上跑过。
- `allowImportNames`、`importNames` 对**类型导入**按名字同样限制（已验证 `import type`）；TypeScript `import x = require()` 与 `export =` 不在范围。
- golden 的 `public-24m` 脚本第 6 步（契约接受/出发）我只确认了命令存在与 payload 形状，没有端到端跑通；coder 需以规则拒绝为准记录实际结果（见 §8.2）。该场景实测耗时只确认到「月均 1.3–1.9 s」，24 个月约 35–45 s；若 CI 机明显慢，降月数而不是删钉死项。
- 变异表 19 条里 MUT-08/09/03/06/13 的「建议 tests」中，含 golden/m5Determinism 的几条要等 golden 卡落地后才能真实验证；MUT-01…MUT-19 的 `find` 锚点唯一性已验证，**杀伤结果**见 §10.1 末尾的预跑表（只含不依赖 golden 的 16 条）。
- 本设计不处理：真实浏览器掉电式中断写入、跨标签页并发写（`worldLock` 已有测试）、Firefox/Safari 差异。
