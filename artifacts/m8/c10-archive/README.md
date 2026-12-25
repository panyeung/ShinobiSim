# M8 C10 原件归档说明（`artifacts/m8/c10-archive`）

**这是归档说明（provenance index），不是 manifest，也不是新的认证报告。**
它只记录 C10（M8 场景 / 性能 baseline / 月 868 导出规模）原件从 reviewer 本机 scratch 目录逐字节复制进仓库后的落点、字节数、sha256 与原始 provenance 字段。它不替代任何 `artifacts/<里程碑>/manifest.json` / gate 证据，不改变 M8 checkpoint 结论，不新增 D 行，也不构成 M8 之后的任何新 PASS（性能、浏览器导入或引擎行为均未在本归档中重测）。

- 归档日期：2026-12-24
- 归档基线 head：`f254e5bb95bec4b6d2143f928528d2770925728e`（`main`，M8 PR #9 已合并）
- 裁定依据：architect 裁定 `t_f65bf5e0` 评论 #605（原件逐字节归档 + 独立 provenance；不重测、不重写 M8 历史）
- 源目录 `S`（reviewer 本机 scratch，已失效的绝对路径）：`/Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m8c10-rerun`
- 浏览器 QA 另一份再导出：`artifacts/m8-playtest-2026-12-23/scale-868/` 的 `3,561,684 B` / `sha256:542740244cdd7469a563205fc6ba6cf4b16e9a9ec6032c3cb9f9c90428d67a8b` 是另一次 UI 再导出，**不能**与本归档的 CLI 原件 `3,561,685 B` / `3029d68b…` 混用

**字节保真规则：** 下列每个归档文件都是 `cp` 自原件的逐字节副本（逐文件 `cmp` exit 0）；原件内的绝对 scratch 路径、head、Node 版本、dirty 标记、数值与状态**一律未修改**。原件里失效的 `S` 绝对路径由本 README 映射成仓库相对路径，仅作说明，不落在原件字节里。完整 sha256 清单见 [`SHA256SUMS`](SHA256SUMS)（由 `shasum -a 256` 对归档文件实际生成，`shasum -a 256 -c` 通过）。

## 逐文件清单（场景报告 / baseline / 日志）

表中的「head 字段」逐字取自原件的 `environment.head`（场景报告与 scale 报告）或 `measuredHead`（baseline）；`clean` 取 `environment.worktreeClean` 或 `measuredWorktreeClean`。原件缺字段记「缺」，不推断。

### 场景报告（4 个场景，各 report.json + report.md）

| 源（`S` 下相对路径） | 归档相对路径 | 字节 | sha256 | head 字段 | clean | 时间戳（原件字段） | Node | 命令（原件记录） |
|---|---|---|---|---|---|---|---|---|
| `scenarios/historical-240m/report.json` | [`../../m8-scenarios/historical-240m/report.json`](../../m8-scenarios/historical-240m/report.json) | 4863 | `94b47cced8f673c502448e9a5f1e7614c1c698a501158a5d6ec1dcd95d14d666` | `ba41e0789f8c35d7bd7d67814e3922775fe6fe17` | `true` | 2026-12-24T00:30:25.467Z | v26.12.1 | `npm run report:m8:scenarios -- --scenario historical-240m --output-dir <S>/scenarios` |
| `scenarios/historical-240m/report.md` | [`../../m8-scenarios/historical-240m/report.md`](../../m8-scenarios/historical-240m/report.md) | 3884 | `3bb9bc4c671b54c3b7d9ba8ac2ea0f13474b663dd957c33fbc31809a3e94840b` | （同报告） | — | — | — | — |
| `scenarios/historical-240m/world-cache.json.gz` | [`../../m8-scenarios/historical-240m/world-cache.json.gz`](../../m8-scenarios/historical-240m/world-cache.json.gz) | 1704865 | `282b418dded948bef0ec2ad632f6b15f2e027996bc7ca601fc3ed48396fe8fce` | （无 head 字段） | — | — | — | 场景运行缓存；解压 20,653,211 B，顶层键 `events`/`finalHash`/`seed`/`state`（seed `m8-historical-1`，…finalHash `sha256:b458c0df…`） |
| `scenarios/branch-isolation/report.json` | [`../../m8-scenarios/branch-isolation/report.json`](../../m8-scenarios/branch-isolation/report.json) | 5120 | `c6a653d58124bbbad7eb9aeaa815b588d4ddbaef9c5ce09592c7e322ee902981` | `ba41e0789f8c35d7bd7d67814e3922775fe6fe17` | `true` | 2026-12-24T00:42:09.388Z | v26.12.1 | `npm run report:m8:scenarios -- --scenario branch-isolation --output-dir <S>/scenarios` |
| `scenarios/branch-isolation/report.md` | [`../../m8-scenarios/branch-isolation/report.md`](../../m8-scenarios/branch-isolation/report.md) | 4103 | `c914a626f394f58bbbe915286f5721e7e52ec3ddc3ffaa2349b6176a625125b8` | （同报告） | — | — | — | — |
| `scenarios/legends/report.json` | [`../../m8-scenarios/legends/report.json`](../../m8-scenarios/legends/report.json) | 8214 | `ed14ee50a202310b6470ef58e17278f48cf5ecede827306e23181fb6beaa6e8c` | `ba41e0789f8c35d7bd7d67814e3922775fe6fe17` | `true` | 2026-12-24T00:47:26.003Z | v26.12.1 | `npm run report:m8:scenarios -- --scenario legends --output-dir <S>/scenarios` |
| `scenarios/legends/report.md` | [`../../m8-scenarios/legends/report.md`](../../m8-scenarios/legends/report.md) | 6948 | `09f9940d39d45bd7b643348fe7900d7d8b8a06cbdb0157726f1f58b623a99bb3` | （同报告） | — | — | — | — |
| `scenarios/migrate-m7/report.json` | [`../../m8-scenarios/migrate-m7/report.json`](../../m8-scenarios/migrate-m7/report.json) | 5158 | `3ef83d418c7cbb16d3c087ee8f8a2c054df6499c6cb7f12e8b0881547791ead7` | `ba41e0789f8c35d7bd7d67814e3922775fe6fe17` | `true` | 2026-12-24T00:48:44.628Z | v26.12.1 | `npm run report:m8:scenarios -- --scenario migrate-m7 --output-dir <S>/scenarios` |
| `scenarios/migrate-m7/report.md` | [`../../m8-scenarios/migrate-m7/report.md`](../../m8-scenarios/migrate-m7/report.md) | 4058 | `e211dcdeb9149361b29690cd43e79b5074158eed49867aaba307f19d8703755b` | （同报告） | — | — | — | — |

四份 `report.json` 原件记录：`status: passed`、`invariantFailures: []`（逐场景 `wallRuntimeMs`：historical-240m 703568.90、branch-isolation 316160.99、legends 78285.60、migrate-m7 161853.14）。**这是原件自报字段，不是本次归档重跑的结果。**
Legends 报告内的 `historyGap` 样本明确为 `constructed-sample`（从 24m 确定性存档构造的缺前缀样本，`archiveFloorSequence=2`、`legacyEventsUnavailable=1`），**不是**自然发生的历史缺口证据。

### 性能 baseline（同机同日，双方 Node v26.12.1）

| 源（`S` 下相对路径） | 归档相对路径 | 字节 | sha256 | head 字段 | clean | 时间戳（原件字段） | Node | 命令（原件记录） |
|---|---|---|---|---|---|---|---|---|
| `baseline/m7-performance-baseline.json` | [`../baseline/m7-performance-baseline.json`](../baseline/m7-performance-baseline.json) | 7035 | `3a673ec3417583d2b00c92d8e2891b42b2676df46a7ea1100a40d0084afe3301` | `measuredHead = ba41e0789f8c35d7bd7d67814e3922775fe6fe17` | `measuredWorktreeClean = true` | 2026-12-24T00:51:46.065Z | v26.12.1（`runtime.node`，与 m8 baseline 相同 `darwin 27.2.0 arm64` / Apple M4 ×10 / Mac.lan） | `npm run baseline:m7 -- --seeds m7-campaign-1 --months 12 --warmup-months 0 --m6-baseline artifacts/m7-scenarios/baseline/m6-performance-baseline.json --output <S>/baseline/m7-performance-baseline.json` |
| `baseline/m8-performance-baseline.json` | [`../baseline/m8-performance-baseline.json`](../baseline/m8-performance-baseline.json) | 7521 | `a6e775ca12455cd5daf29b1607bb69b42c9335cc1d02b50a3b391d3b03d9966a` | `measuredHead = ba41e0789f8c35d7bd7d67814e3922775fe6fe17` | `measuredWorktreeClean = true` | 2026-12-24T01:00:36.234Z | v26.12.1（`runtime.node`） | `npm run baseline:m8 -- --seeds m8-baseline-1 --months 12 --warmup-months 0 --m7-baseline <S>/baseline/m7-performance-baseline.json --output <S>/baseline/m8-performance-baseline.json` |

### 运行日志（`artifacts/m8/c10-archive/logs/` 恰 8 个文件）

| 源（`S` 下） | 归档相对路径 | 字节 | sha256 | 内容 |
|---|---|---|---|---|
| `baseline-m7.log` | [`logs/baseline-m7.log`](logs/baseline-m7.log) | 8164 | `c0bcbea1b7ddb200075c05e4db0286273ccd20b22e7e33146f9ace71a2dac498` | `baseline:m7` 运行日志（含 `--output <S>/...` 与比较行） |
| `baseline-m8.log` | [`logs/baseline-m8.log`](logs/baseline-m8.log) | 9523 | `21cb122db0478bed1c041d2276b90add3e2e7ecfa5d4a4d2e3cd8cc89c03e3b2` | `baseline:m8` 运行日志 |
| `scenario-historical.log` | [`logs/scenario-historical.log`](logs/scenario-historical.log) | 5360 | `07aebc445e20e24480fa9d3e96d5ba4353eda3c5f30e2eb66d19c1d46dc5055c` | historical-240m 场景运行日志 |
| `scenario-branch.log` | [`logs/scenario-branch.log`](logs/scenario-branch.log) | 5621 | `983b0b5a723ae373cb1c289dc394e72a2f36d05edd3d147be47db6ecefdfffaa` | branch-isolation 场景运行日志 |
| `scenario-legends.log` | [`logs/scenario-legends.log`](logs/scenario-legends.log) | 8679 | `f033c7a7fd3c9a409210e70d90a47c43b182e2934c9dcfabf7091f36eddeeab6` | legends 场景运行日志 |
| `scenario-migrate.log` | [`logs/scenario-migrate.log`](logs/scenario-migrate.log) | 5635 | `03e890e4d983d9c6f7c796bceedb9040ec08ecdc924b1d15d17dfab0038ab131` | migrate-m7 场景运行日志 |
| `export-scale.log` | [`logs/export-scale.log`](logs/export-scale.log) | 5591 | `e6b3f1eaef021267f279711ad1def8afca355b48e244f69a1fd7484912f57e04` | 最终 `m8:export-scale`（v2 重跑）日志 |
| `exits.txt` | [`logs/exits.txt`](logs/exits.txt) | 1009 | `af30795becdf9f239c20554f32c45560892c13f197ba081ad8564b18bb698333` | 运行器退出码时间线（见下） |

日志保留原始 stderr/npm notice 与 `S` 绝对路径，逐字节未改。按裁定**不复制** `run.sh`、`check.log`、`check-v2.log` 及 driver 脚本。

## 月 868 规模导出：两份 scale 报告的关系

仓库里同时归档两份 `export-scale-868` 报告，**它们不是同一次运行，不能互相替代**：

1. **最终 rerun（clean，canonical）**：[`export-scale-868/report.json`](../../m8-scenarios/export-scale-868/report.json) / [`report.md`](../../m8-scenarios/export-scale-868/report.md) / [`主线-m868-r868.shinobi.gz`](../../m8-scenarios/export-scale-868/主线-m868-r868.shinobi.gz)
   - 源：`S/export-scale-868/`
   - `environment.head = ba41e0789f8c35d7bd7d67814e3922775fe6fe17`，`worktreeClean = true`，`environment.node = v26.15.1`，`timestamp = 2026-12-24T01:01:19.099Z`
   - 命令：`npm run m8:export-scale -- --output-dir <S>/export-scale-868`（原跑 `export-scale` exit 127，随后 `export-scale-v2` exit 0，见 `logs/exits.txt`）
   - 报告字段：`monthsAdvanced=868`、`finalMonthIndex=868`、`finalRevision=868`、`fullHistoryEvents=92927`、`retainedStateEvents=2119`、`eventSequence=92927`、`lastEventId=evt_001zpb`、`lastEventSequence=92927`、`hash=sha256:fcaedce93b15bb1a4272e055041f1e4f85019d9f8599fd04666edcc208811b17`
   - 导出文件：`主线-m868-r868.shinobi.gz`，**3,561,685 B** ≤ 16,777,216 B；`documentBytes = 45,950,311` ≤ 67,108,864 B；`sha256 = 3029d68baf3fe7f99e3337f4b62586200e9b486731336f393fa0fa20c5d94251`；`gzipMagic = true`
   - `roundTrip`：stateHashBefore = stateHashAfter、`eventsDeepEqual=true`、`stateDeepEqual=true`、`noDuplicateSequences=true`、`noDuplicateIds=true`、`contiguous=true`
   - 月 697 抽查：`exported=true`、`fileBytes=3514793`、`sha256=af9bd6b41a67f22056ef7554c895a79cee561453b656c6a674855c23aa36817c`、`encodeMs=315.657…`，无 `EXPORT_TOO_LARGE`
   - 耗时（原件字段）：`encodeMs=368.93645799998194`、`decodeMs=184.31658299989067`、`parseMs=25907.200875000097`（softTargets `importMs=26091.517457999988`）、Legends 868 `overviewMs=158.25` / `listMs=191.55` / `entryMs=162.41`、`wallRuntimeMs=1448421.63`
   - gzip 解压内容顶层键为 `objectiveHistory`（**不是** `history`），共 45,950,311 B；本仓库只存 gzip，**不存**解压后的 45 MB 文档
   - Node 版本：**v26.15.1**（与其余 C10 原件不同，见「Node 版本差异」）

2. **M8 baseline 实际引用的先前 dirty 报告（baseline-source）**：[`export-scale-868/baseline-source/report.json`](../../m8-scenarios/export-scale-868/baseline-source/report.json) / [`report.md`](../../m8-scenarios/export-scale-868/baseline-source/report.md)
   - 源：`.worktrees/t_6efc7da2/artifacts/m8-scenarios/export-scale-868/`（不是 `S`，也不是 rerun）
   - 该报告是 `artifacts/m8/baseline/m8-performance-baseline.json` 的 `featureTimings.exportScale.sourcePath` 实际指向的那一份（原件 `sourcePath = /Users/panyeung/Projects/ShinobiSim/.worktrees/t_6efc7da2/artifacts/m8-scenarios/export-scale-868/report.json`）
   - `environment.head = a61ebb2dca98f19f307025ce2ab72dd947623aeb`、`worktreeClean = false`、`environment.node = v26.12.1`、`timestamp = 2026-12-23T22:39:32.115Z`、命令 `npm run m8:export-scale --`
   - 数值与耗时和最终 rerun 不同（`wallRuntimeMs=1407931.97`、`encodeMs=277.54…`、`decodeMs=194.13…`、`parseMs=24557.998…`），但 `fileBytes / sha256 / documentBytes / 事件数 / 末事件` 与最终 rerun 相同
   - **其 gzip sha256 与最终 rerun 恰相同**（`3029d68baf3fe7f99e3337f4b62586200e9b486731336f393fa0fa20c5d94251`，3,561,685 B），因此**不复制第二份 gzip**；sidecar 指向 canonical gzip：[`../../m8-scenarios/export-scale-868/主线-m868-r868.shinobi.gz`](../../m8-scenarios/export-scale-868/主线-m868-r868.shinobi.gz)（sha256 `3029d68b…`）
   - 该 dirty 工作树的精确状态无法事后恢复，**不声称**它对应任何 clean commit；也不把它的耗时挂到 `ba41e078…` 上

### scale 归档原件逐文件表（`export-scale-868` 恰 5 个文件）

| 源（`S` 下相对路径，例外注明） | 归档相对路径 | 字节 | sha256 | head 字段 | clean | 时间戳（原件字段） | Node | 命令（原件记录） | 备注 |
|---|---|---|---|---|---|---|---|---|---|
| `export-scale-868/report.json` | [`../../m8-scenarios/export-scale-868/report.json`](../../m8-scenarios/export-scale-868/report.json) | 5052 | `60b568026d62341855505ede46f60116b7e7e79fc67631571894ba6fc384fc36` | `ba41e0789f8c35d7bd7d67814e3922775fe6fe17` | `true` | 2026-12-24T01:01:19.099Z | v26.15.1 | `npm run m8:export-scale -- --output-dir <S>/export-scale-868` | 最终 rerun（clean, canonical） |
| `export-scale-868/report.md` | [`../../m8-scenarios/export-scale-868/report.md`](../../m8-scenarios/export-scale-868/report.md) | 2944 | `735a5558d720274231737c6be065fe3a9c65b366ed89954c63e8d810ed938c73` | （同报告） | — | — | — | — | 最终 rerun 的 Markdown 报告 |
| `export-scale-868/主线-m868-r868.shinobi.gz` | [`../../m8-scenarios/export-scale-868/主线-m868-r868.shinobi.gz`](../../m8-scenarios/export-scale-868/主线-m868-r868.shinobi.gz) | 3561685 | `3029d68baf3fe7f99e3337f4b62586200e9b486731336f393fa0fa20c5d94251` | （无 head 字段） | — | — | — | — | 仅此一份 gzip；baseline-source sidecar 共用（sha256 相同），**不复制第二份** |
| `.worktrees/t_6efc7da2/artifacts/m8-scenarios/export-scale-868/report.json`（非 `S`） | [`../../m8-scenarios/export-scale-868/baseline-source/report.json`](../../m8-scenarios/export-scale-868/baseline-source/report.json) | 4840 | `20d2d11a5ebcfa33dfeaa3cdfe32b62a7d6d5bbc6005244d860b2f19996ef1e7` | `a61ebb2dca98f19f307025ce2ab72dd947623aeb` | `false` | 2026-12-23T22:39:32.115Z | v26.12.1 | `npm run m8:export-scale --` | 先前 dirty 报告（M8 baseline 的 `sourcePath` 实际引用） |
| `.worktrees/t_6efc7da2/artifacts/m8-scenarios/export-scale-868/report.md`（非 `S`） | [`../../m8-scenarios/export-scale-868/baseline-source/report.md`](../../m8-scenarios/export-scale-868/baseline-source/report.md) | 2804 | `79870bf45a47ad8bfd164f7a389780428d68d7c75351ea6a3806f380b858359b` | （同报告） | — | — | — | — | 先前 dirty 报告的 Markdown 版 |

表中 5 行由 `stat -f %z` 与 `shasum -a 256` 对实际归档文件复核，且与 [`SHA256SUMS`](SHA256SUMS) 一致；`baseline-source/report.json` 仍为 `worktreeClean = false`，不把它挂到任何 clean commit 上。

## `exits.txt` 记录的失败与重跑

`logs/exits.txt` 逐字节保留运行器时间线：`export-scale` 与后续 `check` 原跑均为 **exit=127**（`secs=0`，命令未找到类失败），随后 `export-scale-v2` exit=0（2026-12-24T01:01:18Z→01:25:27Z）、`check-v2` exit=0（→02:37:36Z）。`ALL_DONE_V2` 表示重跑完成。原跑失败的 `check.log` 未归档（按裁定不复制）；本 README 不把 exit 127 说成通过。

## Node 版本差异（逐文件保留，不统一改写）

| 原件 | Node |
|---|---|
| 4 个场景 `report.json` | v26.12.1 |
| `baseline/m7-performance-baseline.json`（`runtime.node`） | v26.12.1 |
| `baseline/m8-performance-baseline.json`（`runtime.node`） | v26.12.1 |
| [`export-scale-868/baseline-source/report.json`](../../m8-scenarios/export-scale-868/baseline-source/report.json) | v26.12.1 |
| [`export-scale-868/report.json`](../../m8-scenarios/export-scale-868/report.json)（最终 rerun 原件） | **v26.15.1** |

因此不能把全部 C10 写成同一 Node；D33 的 baseline 对比双方均 v26.12.1（同机同日比较有效），而最终 scale 原件是 v26.15.1。原件 `environment` / `runtime` 字段未修改。

## D33 复算命令与样本范围

baseline 双方记录同机（Mac.lan / Apple M4 ×10 / darwin 27.2.0 arm64）、同 UTC 日（2026-12-24）、同 Node v26.12.1、**各 12 个 tick 样本**（`tickLatencyMs.count = 12`，`months = 12`，`warmupMonths = 0`；m7 `seeds = ["m7-campaign-1"]`，m8 `seeds = ["m8-baseline-1"]`，注意两者为不同 seed）。从仓库根复算：

```sh
jq -s '.[1].tickLatencyMs.p50 / .[0].tickLatencyMs.p50' \
  artifacts/m8/baseline/m7-performance-baseline.json \
  artifacts/m8/baseline/m8-performance-baseline.json
# => 1.1051529000365015
```

原件 `comparison` 字段：`m7P50Ms=653.2099160000002`、`m8P50Ms=721.8968329999998`、`ratio=1.1051529000365015`、`thresholdPassRatio=1.5`、`thresholdFailRatio=2`、`verdict=passed`。这是**有界历史样本**（单 seed、12 tick、有界机器状态），不是多 seed 统计，也不是 M9/当前 head 的性能认证。`archiveValidationMethod` 与 `invariantFailures: []` 随原件保留（本归档未重新校验）。

## 真实覆盖与未覆盖项

**本归档实际覆盖（可复核的归档事实）：**
- 24 个原件文件逐字节复制入仓，逐文件 `cmp` 与 `SHA256SUMS` 校验通过；JSON `jq -e .` 有效；两个 gzip `gzip -t` 通过；scale 解压文档字节数 45,950,311 B 与报告一致（`gzip -dc … | wc -c`）
- 4 份场景报告原件字段 `status=passed`、`invariantFailures=[]`、`environment.head=ba41e078…`、`worktreeClean=true` 被原样保留
- 月 868 导出原件记录：文件 3,561,685 B / sha256 `3029d68b…` / 文档 45,950,311 B / 事件 92,927 / 末事件 `evt_001zpb` @ 92927 / state hash `sha256:fcaedce9…` / 月 697 抽查 exported=true / 往返深等一致
- D33 历史样本比值 1.1051529000365015（≤1.5 门槛，原件 verdict passed）可按上式复算
- 两份 scale 报告（rerun clean vs baseline 引用 dirty）及 Node 差异、exit 127→v2 exit 0 已如实记录

**本归档未覆盖 / 未验证（明确不是 PASS）：**
- **未重跑**任何引擎、场景、`m8:export-scale`、baseline 或 archive validator；不改变 M8 checkpoint 结论与 M8 PR #9 记录
- **不**构成浏览器导入/再导出/新分区重开的新证据（浏览器 QA 见 `docs/M8_QA_REPORT.md`、`docs/M8_PLAYTEST.md`、`artifacts/m8-playtest-2026-12-23/`；其导出文件与本次 CLI 导出字节数不同，不可混用）
- 工具 `decode+parse` 耗时（≈26 s）不是浏览器新分区导入耗时，二者不互换
- `baseline-source/report.json` 是 `worktreeClean=false` 的先前 dirty 报告；dirty 树精确状态不可恢复
- 未把解压后的 45 MB 文档入库（仅存 gzip，经批准 ~5.3 MB 二进制入库：scale gzip 3,561,685 B + world-cache 1,704,865 B）
- 未归档 `run.sh`、`check.log`、`check-v2.log` 与 driver（按裁定排除）
- 未重跑 `git diff --quiet ba41e078… f254e5bb… -- tools/m8-*.ts src/simulation src/persistence` 的等价性检查（architect 裁定中已跑 exit=0；仅证明这些路径字节一致，不扩大为全仓库等价）
- 本文件是归档说明，**不是** `artifacts/m8/manifest.json`，不用于 `gate:merge`

## 完整性校验

```sh
shasum -a 256 -c artifacts/m8/c10-archive/SHA256SUMS
```

`SHA256SUMS` 覆盖上述 24 个归档原件（相对仓库根路径），本身由 `shasum -a 256` 实际产生、不手填。
