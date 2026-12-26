# M8-MAINT-PERF-C1 — M5–M8 archive union 版本成功快路径证据摘要

- 卡：`t_4b04cc58`（lane `m8-maint-perf`）
- 分支：`wt/t_4b04cc58`；base `main` = `f254e5bb95bec4b6d2143f928528d2770925728e`
- 实现提交：`abb76dfdc32c3c09d4cecb4487e6d3fd8c79d495`（证据文件随后单独提交，不改源码）
- 裁定：architect 卡 `t_6b6e184b` 评论 #616（「成功快路径 + 原 union 失败兜底」；不批准 B/C）
- 本波不提高任何 timeout/预算；不改 `tools/**`、`package.json`/config/workflow、`m4Types.ts`、`types.ts`、fixture。

## 改动

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/simulation/core/versionedEventUnion.ts` | 新增 | 小型纯解析组合辅助器（zod 公共 API：`z.unknown().transform` + `safeParse` + `superRefine` + `ctx.addIssue`；不读 `_def`/`_zod`/`_parse`）。安全分派谓词：非 null 非数组 object、`Object.getPrototypeOf` 为 `Object.prototype` 或 `null`、`Object.getOwnPropertyDescriptor(event,'eventFormatVersion')` 存在且为数据属性（无 get/set）、`typeof value === 'number'` 且 `=== eventFormatVersion`。命中 → 先 `emitted.safeParse`，成功直接返回；失败或未命中 → `original.safeParse` 并原样转发 issues（保留原 union 的 aborting/non-aborting 形状：单条 `invalid_union` 结果按中止转发，单分支检查 issue 补 `continue: true`）。另在 `original` 上挂无副作用 `superRefine` 捕获其 partial payload，使失败事件在外层 object/array/superRefine（如状态验证器）中看到与原 union 相同的部分值（单分支存活时为该分支解析值，中止 `invalid_union` 时为原始输入）。 |
| `src/simulation/core/m5Types.ts` | 改 | 仅 `m5ArchiveEventSchema` 组合改调辅助器（`original = z.union([m4ArchiveEventSchema, m5EmittedEventSchema])`, `emitted = m5EmittedEventSchema`, `eventFormatVersion = 5`） |
| `src/simulation/core/m6Types.ts` | 改 | 同上（`original` 仍含 `m5ArchiveEventSchema`，`emitted = m6EmittedEventSchema`, version 6） |
| `src/simulation/core/m7Types.ts` | 改 | 同上（version 7） |
| `src/simulation/core/m8Types.ts` | 改 | 同上（version 8）；导出名 `m5ArchiveEventSchema`…`m8ArchiveEventSchema` 与 `z.infer` 类型不变 |
| `tests/unit/versionedEventUnion.test.ts` | 新增 | 旧组合公式 oracle（从 `m3ArchiveEventSchema`/`m4ArchiveEventSchema` + 未改 `m5Emitted…m8Emitted` 重建 `old5..old8`，不从新实现生成 expected）；M5–M8 全部专用 + bridge 合法 fixture（从现有单测与 `tests/fixtures/m4..m8-portable-archive.json` 复制）；版本 0–9/缺/未知/错类型矩阵；额外键/缺字段/错 payload/预算/refinement；混合历史尾；重叠候选反证；逐层 fast-check 差分性质（定向变异 + `fc.jsonValue()`，非空转计数器）；辅助器谓词表与路由性质 |
| `tests/unit/m8WorldCreation.test.ts` | 改 | 仅把原 `numRuns:2`（月份随机 0/60）拆为显式 0 月、60 月两个 fast-check 用例；各保留 seed 字符串维度、`numRuns: 2`、`timeout: 1_000_000`、hash/origin/monthIndex/revision 断言；其它断言/timeout 未动 |
| `docs/M8_DESIGN.md` | 改 | 仅在 §2.2 第 107 行验证器分工条款后追加一句受控实现例外 + `t_6b6e184b` 评论 #616 引用；不改规则/菜单/R3 |
| `DECISIONS.md` | 改 | 末尾新增 `## Maintenance notes` 一条纯文字 note（冻结实现例外、理由、禁止项、验收链接）；无新增 `| D.. |` 行（仍 45），D01–D45 未改 |

未改动：`m4Types.ts`、`types.ts`、任何 engine/state/refiner/worldCreation 产品代码、迁移器/读取器/内容、版本常量、schema 字段/默认/strict/strip/transform/refinement、golden/compat fixture、workflow/gate/package/config、任何测试预算。

## 红 → 绿证据

| 阶段 | 结果 | 证据文件 |
|---|---|---|
| 旧组合公式 oracle 在未改 `f254e5b` 上（不含新 helper 引用的差分集合） | 11 passed（等价性在旧实现上本应绿，如实记录） | `old-oracle-unmodified-green.txt` |
| TDD 首红：完整测试引用尚未存在的 `versionedEventUnion` | 1 failed suite / 0 tests（Cannot find module） | `tdd-red-missing-helper.txt` |
| mutation 1：快路径失败时自造 emitted issues、不回退 original | 8 failed / 8 passed（红） | `red-mutation/mutation-1-fabricated-fastpath-issues.txt` |
| mutation 2：谓词放宽（数组/类实例/继承/getter/字符串版本 `==`） | 1 failed / 15 passed（红） | `red-mutation/mutation-2-relaxed-predicate.txt` |
| mutation 3：m6 archive 漏掉下层版本分支（`z.never()` 替换 `m5ArchiveEventSchema`） | 10 failed / 6 passed（红） | `red-mutation/mutation-3-dropped-lower-version-branch.txt` |
| mutation 4：失败时丢弃原 union 的 partial payload（总是返回原始输入） | 1 failed / 15 passed（红） | `red-mutation/mutation-4-dropped-partial-payload.txt` |
| 恢复正确实现后新增差分/属性测试 | 16 passed（绿） | `versionedEventUnion-green.txt` |

调试中另抓到两次真实差异并已回归覆盖：
1. 经 transform 转发 final issues 丢失 `continue` 标记，使外层 union 的 aborted 规则改变（`m6 world_upgraded format 4` 由单条 custom 变成嵌套 `invalid_union`）。已按原 union 的 aborting/non-aborting 结果形状恢复，并加显式回归用例 `preserves the original union aborting/mixed branch issue shape inside enclosing unions`。
2. 首次完整 `npm run check` 中 `tests/persistence/m6Persistence.test.ts` 的 `M6-P-03` 随机删键 property 暴露：失败分支的 partial payload 被 transform 的 `z.NEVER` 替换，导致外层状态验证器读 `event.sequence` 为 `undefined` 并抛出普通 Error（而非 ArchiveError）；改为捕获原 union 的 partial payload 返回后该测试与既有持久化测试恢复通过。新增 `matches the oracle partial payload inside an enclosing array/object superRefine` 与逐层 fast-check 嵌套探针（mutation 4 可捕获）。

## 旧/新实测（同一 driver、同 seed/REGISTRY/N、同一机器与 Node、单进程单 worker）

- driver：`artifacts/m8-maint-perf-2026-12-24/scratch/measure-m8-maint.mts`（scratch，不提交）
- 固定输入：`seed = 'm8-maint-perf-2026-12-24'`，`REGISTRY = createM8ContentRegistry()`
- 机器：Apple M4，`hw.ncpu=10`，Darwin 27.2.0 arm64，Node `v26.15.1`，TZ 未设（解析 `Pacific/Honolulu`）
- 旧对照在改任何源码前的干净 `f254e5b` 上跑；新值在最终实现提交 `abb76df` 上跑
- 每 N 事件窗口：`events.length = 2119`（`archiveFloorSequence=1`）；`eventSequence` 旧新逐 N 相等

| N | commit | hashM8WorldState（final） | eventSequence | createMs | 对比旧 |
|---|---|---|---|---:|---|
| 60 | `f254e5b`（旧） | `sha256:2eedd795d3f7e0ffeba44615ff7a1486d26d35dd36c747623ee68719b923c231` | 10031 | 125 605.896 | — |
| 60 | `abb76df`（新） | `sha256:2eedd795d3f7e0ffeba44615ff7a1486d26d35dd36c747623ee68719b923c231` | 10031 | 35 761.318 | 3.51× 快；hash 相等 |
| 120 | `f254e5b`（旧） | `sha256:a4425a62d48d2f641bd8beb4683854619e9c341d7b4ffce6cac35269da838860` | 19965 | 247 991.178 | — |
| 120 | `abb76df`（新） | `sha256:a4425a62d48d2f641bd8beb4683854619e9c341d7b4ffce6cac35269da838860` | 19965 | 75 598.537 | 3.28× 快；hash 相等 |
| 240 | `f254e5b`（旧） | `sha256:f837ade772006b17091d0df1420b3ea1b4d2e806ea2e6355c4d738efd7589dca` | 39886 | 427 227.496 | — |
| 240 | `abb76df`（新） | `sha256:f837ade772006b17091d0df1420b3ea1b4d2e806ea2e6355c4d738efd7589dca` | 39886 | 156 242.436 | 2.73× 快；hash 相等 |

完整日志：`n-old-f254e5b-N{60,120,240}.txt`、`n-new-abb76df-N{60,120,240}.txt`。
无墙钟速度断言（测试里没有任何时间阈值）。

## 验证命令与结果

| 检查 | 命令 | 结果 | 证据 |
|---|---|---|---|
| 类型检查 | `npm run typecheck` | exit 0 | `typecheck-after.txt` |
| lint（eslint + dead-code） | `npm run lint` | exit 0（0 dead, 1 allowlisted） | `lint-after.txt` |
| docs 检查 | `npm run docs:check` | exit 0（50 md, 45 decisions） | `docs-check.txt` |
| 定向 12 文件 | `npx vitest run tests/unit/versionedEventUnion.test.ts tests/unit/m5Types.test.ts tests/unit/m5SharedContract.test.ts tests/unit/m6SharedContract.test.ts tests/unit/m7Contract.test.ts tests/unit/m8Contract.test.ts tests/unit/m8State.test.ts tests/unit/m8StateLegacy.test.ts tests/unit/m8WorldCreation.test.ts tests/integration/m8HistoricalStart.test.ts tests/persistence/m8Migration.test.ts tests/workers/m8EngineService.test.ts --maxWorkers=1` | exit 0；12 files, 172 tests passed；duration 1306.47s | `targeted-tests.txt` |
| historical-start 单跑 | `npx vitest run tests/integration/m8HistoricalStart.test.ts --maxWorkers=1` | exit 0；4 tests passed；duration 71.53s（旧 nightly baseline 480s 对照） | `historical-start-after.txt` |
| M8 浏览器 smoke | `CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run smoke:m8` | exit 0；14 steps / 28 screenshots / 0 page errors；3m43.8s | `smoke-m8.txt` |
| 完整 check | `CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run check` | exit 0；251 test files / 2942 tests passed；headless smoke PASS；M4 browser smoke PASS；45m26.6s | `check.txt` |

## 未验证 / 缺口

- N=240 **真实浏览器** worker 创建 + 进度/取消可用证据（含实际浏览器/机器）不在本 coder 卡：按卡与 architect §4 分工由 reviewer QA 子卡写 `artifacts/m8-maint-perf-2026-12-24/browser/`，随后证据同步卡提交。Node 时间不能当浏览器通过；R3「>15 分钟回 architect 缩菜单」本次决定保留菜单并优化，不缩菜单；若浏览器 N=240 仍 >900s，回 architect 单独裁定，不宣称 R3 关闭。
- 本机实测期间共享主机上可能有其它 worktree 的测试进程（未受本卡控制）；新旧 driver 均按同机单进程顺序执行并在各自日志记录日期/commit。
- `npm run mutation:report:m8` 按卡不在本卡跑（由 ship 卡在最终 PR head 上跑）。
- 第一次完整 `npm run check` 未设置 `CHROME_PATH` 时，251 个测试文件 / 2942 个测试全绿，但末尾 `smoke:m4` 报 `Chrome or Edge was not found; set CHROME_PATH to its executable.`（`check-run1-no-chrome-path.txt`）；按本机约定设置 `CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"` 后重跑，全链路 exit 0（`check.txt`）。
- `smoke:m8` / `smoke:m4` 脚本在各自 `artifacts/m8-playtest-2026-12-24/smoke-m8/`、`artifacts/m4-playtest-2026-12-07/` 下生成的截图不属于本卡 owns 路径，未提交并已清理；本卡仅提交 `artifacts/m8-maint-perf-2026-12-24/`。
- 差分范围为 JSON/plain data（非 getter/proxy 等任意 JS 对象等价）；helper 只保证所给四层 `z.union([lower, emitted])` 组合（含 Zod union 的 aborting 合并语义与失败时 partial payload）。
