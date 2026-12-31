# M11-Q2 全矩阵、冻结面与性能验收报告（H2）

- **被测 head（H2）**：`e8ef2a374fc257eaef71472d809d55fc20685b9d`
- **冻结基线**：`1b1db0ef80e93dee51e702632feb3ddccfdacf6d`
- **工作目录**：`/Users/panyeung/Projects/ShinobiSim/.worktrees/m11-int`（只读；全部产出为未跟踪 `artifacts/m11/<H2>/q2/**` 与 scratch）
- **PAUSE**：`~/.hermes/PAUSE` 不存在
- **父链 INT 祖先检查**：18 个关键 INT/merge SHA 全部 `git merge-base --is-ancestor` = OK
- **真浏览器**：`/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`，Brave `159.1.101.67`（页面 UA `HeadlessChrome/159.0.0.0`，`hardwareConcurrency=10`，`devicePixelRatio=1`）；设备 Mac mini / Apple M4 / 24 GB / macOS `27.2.1` (`26B131`)
- **overall**：`failed`（A19 因 `smoke:m10` 场景 04 的驱动竞态连续三次失败，`evidence:manifest -- m11` 14/15、exit 1；A21 留待 KG 实时 gate，本卡不填假结果）

## 1. 干净检出 `npm run evidence:manifest -- m11`（15 项）

干净 detached 副本 `/Users/panyeung/.hermes/profiles/reviewer/cache/scratch/q2-h2-1798687546/tree`，`HEAD=e8ef2a3`、`git status --porcelain --untracked-files=no` 为空；`CHROME_PATH` 指向上述 Brave。原件（未手改）：`manifest.json`、`manifest.md`、`logs/*.log` 已原样拷贝到 `artifacts/m11/e8ef2a374fc257eaef71472d809d55fc20685b9d/q2/`。`manifest.json.head == H2`、`dirty: false`。

| check | exit | status |
|---|---:|---|
| docs:check | 0 | pass (61 Markdown files, 60 decisions) |
| typecheck | 0 | pass |
| lint | 0 | pass (dead-code 0 dead / 1 allowlisted) |
| test | 0 | pass (355 files / 4546 tests, 2903068 ms) |
| build | 0 | pass |
| smoke:headless | 0 | pass |
| smoke:m4 | 0 | pass |
| smoke:m5 | 0 | pass |
| smoke:m6 | 0 | pass |
| smoke:m7 | 0 | pass |
| smoke:m8 | 0 | pass |
| smoke:m9 | 0 | pass |
| **smoke:m10** | **1** | **fail** (`smoke:m10 PASS 13 FAIL 1`) |
| smoke:m11 | 0 | pass (`PASS 26 FAIL 0`, 653211 ms) |
| smoke:browser | 0 | pass |

### 1.1 `smoke:m10` 失败原件与复现（阻塞项）

- 首轮原件：`q2/logs/smoke-m10.log`（`[M10 04] FAIL`），`artifacts/m11/m10-stage1/smoke/report.json`（干净副本）。
- 独立复跑（无并发负载）：`q2/logs/m10-rerun-and-scoped-vitest.log`、`q2/m10-rerun/report.json` → 仍 `smoke:m10 PASS 13 FAIL 1`，`M10_RERUN_EXIT=1`，但失败断言变为同场景 04 的另一条。
- 根因定位（`tools/m10-browser-smoke.mts:2572-2597` + `src/ui/pages/people.tsx:538-546,582-610`）：
  1. 首轮：等待 `a.ui-person-link[href^="#/game/person/"]` 只要求 `links > 0`，而「人物传记入口」卡片始终渲染一个 `PersonLink`（`people.tsx:541`）；因此 `links=1` 时人物列表仍在「正在读取人物列表…」骨架态，随即在 `m10-browser-smoke.mts:2580` 断言中文人物信息失败。
  2. 复跑：`m10-browser-smoke.mts:2594` 空态检查 `state.links === 0` 与 `2597` 再读 `readPersonLinkCount(page) === 0` 分属两次异步读取，空态文案「没有找到符合条件的人物」正确显示但「人物传记入口」的 `PersonLink` 已恢复，导致 `links` 从 0 变 1 而失败。
  3. 结论：产品人物页空态与传记入口正常，缺陷在 `smoke:m10` 驱动把页面固定传记入口链接计入列表链接数并在异步加载/渲染边界上做非原子断言；两次独立失败命中同一场景的不同断言，非单次偶发噪声。未修改代码或断言。

## 2. 定向单测（卡内固定命令）

`npx vitest run tests/app tests/unit/m9Contract.test.ts tests/ui tests/workers/ui*.test.ts tests/tools/m11Ledger.test.ts --maxWorkers=1` → `Test Files 91 passed (91) / Tests 1100 passed (1100)`，`SCOPED_VITEST_EXIT=0`（日志 `q2/logs/m10-rerun-and-scoped-vitest.log`）。

## 3. 冻结面逐行核对

- `git diff --name-only 1b1db0ef80e93dee51e702632feb3ddccfdacf6d e8ef2a374fc257eaef71472d809d55fc20685b9d -- tests/fixtures tests/app` → **空**（34 个旧 app 测试与全部 fixtures/golden/compat 零改动）。
- `-- src/persistence src/simulation` → 仅两文件：
  - `src/simulation/supernatural/ruins.ts`：1 行 `-function thresholdsFor(` → `+export function thresholdsFor(`（D58 允许）。
  - `src/simulation/core/m9Engine.ts`：+189 / -10；10 行为 `finishM9Command` 内 `checkM9EventBudget` 守卫构造提取为 `m9EventBudgetGuardInput` 纯函数并复用；新增均为 additive：`m9PreflightOdds` / `M9PreflightOdds` / `M9PreflightOddsResult` / `M9PreflightOddsOutcome` / `m9ExecutionBudgetFloor`（D58 + D61 + D61-e 授权），命令/查询/协议/存档表零变化。

## 4. 全矩阵真浏览器 smoke:m11（B01–B26）

命令：`CHROME_PATH=Brave npm run smoke:m11 -- --out artifacts/m11/e8ef2a374fc257eaef71472d809d55fc20685b9d/q2` → `smoke:m11 PASS 26 FAIL 0`，`FULL_MATRIX_EXIT=0`，133 张截图（`q2/screenshots/`），报告 `q2/report.json`、清单 `q2/manifest.md`。

| ID | 来源 | 视口 | 断言 | result |
|---|---|---|---|---|
| B01 | natural | 1280×900, 390×844, 768×1024 | 8/8 | pass |
| B02 | natural | 1280×900, 390×844 | 9/9 | pass |
| B03 | natural | 1280×900, 390×844, 768×1024 | 12/12 | pass |
| B04 | natural | 1280×900, 390×844 | 10/10 | pass |
| B05 | natural | 1280×900, 390×844 | 16/16 | pass |
| B06 | natural | 1280×900, 390×844 | 11/11 | pass |
| B07 | natural, staged | 1280×900, 390×844 | 8/8 | pass |
| B08 | natural | 1280×900, 390×844, 768×1024 | 14/14 | pass |
| B09 | sandbox, staged | 1280×900, 390×844 | 12/12 | pass |
| B10 | natural, staged | 1280×900, 390×844 | 21/21 | pass |
| B11 | natural | 1280×900, 390×844 | 11/11 | pass |
| B12 | natural | 1280×900, 390×844, 768×1024 | 10/10 | pass |
| B13 | natural, staged | 1280×900, 390×844 | 10/10 | pass |
| B14 | natural | 1280×900, 390×844 | 12/12 | pass |
| B15 | natural, staged | 1280×900, 390×844 | 12/12 | pass |
| B16 | natural | 1280×900, 390×844 | 21/21 | pass |
| B17 | natural | 1280×900, 390×844 | 7/7 | pass |
| B18 | natural | 1280×900, 390×844 | 7/7 | pass |
| B19 | staged | 1280×900, 390×844 | 4/4 | pass |
| B20 | staged | 1280×900, 390×844 | 8/8 | pass |
| B21 | natural | 1280×900, 390×844 | 17/17 | pass |
| B22 | natural | 1280×900, 390×844 | 19/19 | pass |
| B23 | natural | 1280×900, 390×844 | 22/22 | pass |
| B24 | natural | 1280×900, 390×844 | 6/6 | pass |
| B25 | fault-injection | 1280×900, 390×844 | 22/22 | pass |
| B26 | staged | 1280×900, 390×844 | 9/9 | pass（>8 MiB 超限注入未覆盖，自然三代仍 unverified） |

共同断言 A（M10 §3，无新豁免）随每个截图点执行；同一 browser context 完成多步保存/继续（B08），导入比较另开干净 profile（B08/B20），锁冲突与 worker 崩溃/块加载失败为 fault-injection（B25）。

### 4.1 独立 headed 自然主线试玩

命令：`CHROME_PATH=Brave npm run smoke:m11 -- --headed --only B01,B02,B03,B04,B05,B06,B07,B08,B09,B10,B21,B22,B23 --out artifacts/m11/<H2>/q2-headed` → `smoke:m11 PASS 13 FAIL 0`，`HEADED_EXIT=0`；截图 `q2-headed/screenshots/`。
人眼抽查 `b01-world-created-1280x900.png` 与 `b01-world-created-390x844.png`：无横向溢出、无「尚未接入」占位、无重叠遮挡；仅观察到非阻塞观感项（桌面侧栏「天下」出现两次、390 底部固定导航与滚动内容下边距偏紧）。

## 5. A01–A21 自动化门终态

| ID | 终态 | 依据 |
|---|---|---|
| A01 | passed | manifest `docs:check` exit 0 |
| A02 | passed | 冻结面零 fixtures/app diff + m9Engine/ruins 仅 D58/D61/D61-e additive + `test` 全绿 |
| A03–A08 | passed | `test` 355 文件 4546 用例 + 定向 91 文件 1100 用例全绿（含 fast-check 属性） |
| A09–A15 | passed | 同上；`lint` exit 0；路由/读取/传输/台账测试全绿 |
| A16 | passed | `tests/app` 与 fixtures 冻结面空 diff、`test` exit 0 |
| A17 | passed（附注） | 见 §7 构建图：首屏静态闭包无 adapter/three/旧 view 代码；`preload-helper` 内含所有权元数据字符串表（非代码加载） |
| A18 | passed | `tests/tools/m11Ledger.test.ts` 与 T2 台账终检在 `test` 内全绿 |
| **A19** | **failed** | `smoke:m10` 14/15 失败（§1.1），虽 `npm run check` 等价链与 m4–m9/m11/browser 全绿 |
| A20 | passed | `smoke:m11 PASS 26 FAIL 0`（§4） |
| A21 | not applicable（留待 KG） | 本卡不填实时 `gate:merge -- m11 <PR>` 假结果；15 项目前 14/15，实时门须在 M10-04 驱动修复后重跑 |

## 6. M10 §4 十四行终态与历史未验证继承

Q2 在全矩阵中重跑 T2 的同源驱动（H2 树与已审 `35097e0` 的 M10-01..14 语义断言一致），继承 T2-R（t_077503ee）的逐行结论与 ESC t_2175bd06：
- M10-01..14：在 `q2/report.json` 对应 B01/B03/B04/B05/B07/B08/B10/B12/B16/B20/B22/B23/B25 中均有直接语义断言，状态 `passed（继承+本轮重跑）`；其中 M10-02/03/06/07/08 使用 D64 原生导出证据（非浏览器只读侧通道），M10-14 成功移除路径仍 `unverified`（fault-injection 后 DATA_UNKNOWN 闸门阻止同 SPA 继续写目录；取消保留、失败保留原因、重载恢复与数量不变已验证）。
- 历史 M6–M10 unverified 原样继承：Safari / Firefox / 读屏软件 / 真机触控 / 离线与 Service Worker / 低内存峰值不在本次验收（`unverified`）；390×844 为桌面浏览器视口模拟，不写成真机测试；70 张旧截图未逐张目视复核；长档渲染性能与加载时间由本卡 §8 补测真实浏览器数值。
- B26 自然标准寿命三代、`>8 MiB` 超限注入仍 `unverified`；B10 逃脱为 staged，B12 研究成功路径未触达（均按来源标注）。

## 7. 只读构建图与 A17 各块 gzip

构建图原件：`q2/build-graph.json`（静态 import 闭包来自 `dist/index.html`）。
首屏静态闭包 6 个 JS 块：`main-rMNn35b8.js`（85,263 B gzip）、`preload-helper-DTh-0zg5.js`（82,508 B）、`m5Budget-DVID5BVd.js`（15,040 B）、`m6Content-Dv8-aWGb.js`（8,443 B）、`m7Content-BbMLZrLp.js`（3,596 B）、`m5State-DYuWH4LH.js`（2,798 B）+ `main-CXaRbKKW.css`（4,670 B，modulepreload）；合计 200,416 B gzip（6 JS）。
静态闭包不含任何引擎 adapter / three / 旧界面的可执行代码或静态 import（所有 `*EngineWorker*`、`*View*`、`*App*`、three 相关代码均在懒加载块）；附注：`preload-helper` 因打包 `coderOwner` 资产所有权字符串表而包含 `src/app/m7View.ts`、`src/workers/m7EngineClient.ts` 等文件名字符串（约 82.5 KB gzip），不执行、不加载对应模块。全部 76 个块的 raw/gzip 见 `q2/build-graph.json`。

## 8. 真实浏览器性能记录（测试计划 §5）

方法：`playwright-core` 驱动真 Brave → `vite preview` 生产构建 → 真 worker + 真 IndexedDB；时间在浏览器端 `performance.now()` 计量 UI 交互（非 Node 探针）。原件：`q2/perf/perf-browser.json`、`q2/perf/perf-browser-m9-standard.json`、`q2/perf/long-advance-120s.json`、导出样本 `q2/perf/*.shinobi-ui.json`；日志在 scratch `q2-perf-probe*.log`。

### 8.1 生涯与天下（M6 career）单次测量（ms；导出 bytes / gzip bytes）

| 月 | 单月推进 | 一次预检 | 一次命令 | 视图读取 `#/game/people` | 导出 |
|---:|---:|---:|---:|---:|---|
| 1 | 1350 | 665 | 1463 | 371 | 767,778 / 89,013（439 ms） |
| 12 | 5811 | 2678 | 7891 | 1980 | 2,965,454 / 319,804（2729 ms） |
| 24 | 10667 | 4105 | 8705 | 2485 | 4,231,146 / 454,835（3133 ms） |
| 48 | 26255 | 10392 | 27189 | 9031 | 6,744,274 / 721,345（9034 ms） |

### 8.2 标准与传承（M9 standard）单次测量（ms；导出 bytes / gzip bytes）

| 月 | 单月推进 | 一次预检 | 一次命令 | 视图读取 `#/game/chronicle` | 导出 |
|---:|---:|---:|---:|---:|---|
| 1 | 1245 | 486 | 1087 | 413 | 77,340 / 57,407（564 ms） |
| 12 | 3808 | 1264 | 3741 | 406 | 271,544 / 196,686（2951 ms） |
| 24 | 5075 | unverified（`MYSTERY_INVALID_DTO`） | unverified（同上） | 413 | 383,912 / 277,426（4307 ms） |
| 48 | 7638 | unverified（`MYSTERY_INVALID_DTO`） | unverified（同上） | 391 | 600,524 / 431,662（6513 ms） |

说明：M9 月 1/12 的命令与预检均为 `mystery.ruin.explore-confirm`（选同省遗迹后引擎预检同源概率并确认）；月 24/48 秘境页出现真实产品缺陷 `MYSTERY_INVALID_DTO`（「突破资料无效，已拒绝显示」，§9.1），如实列 `unverified`，不以月 1/12 数字外推。

### 8.3 长推进 >120 s 持续更新与取消

`q2/perf/long-advance-120s.json`（M9 标准，自定义推进 60 月，真实浏览器）：
- t=0 s `已完成 0/60`、取消可用；t=20 s `11/60`；t=40 s `16/60`；t=60 s `21/60`；t=80 s `25/60`；t=100 s `29/60`；t=121 s `33/60` — 证明总时长 >120 s 时界面持续更新且未超时。
- t=126 s 点击「取消推进」，等待结算后显示「已取消推进；已提交月份保留。」、月历第 34 月、`已提交 34 个月` — 证明 >120 s 长推进持续更新且取消可用并保留已提交月份。B24 自然主线 6/6 断言亦通过。

### 8.4 各代码块 gzip 与设备/版本

各块 raw/gzip 见 §7 `q2/build-graph.json`（含全部懒加载 worker/页面块，例如 `uiM9EngineWorker-J44LGteH.js` 298,952 B gzip、`uiM6EngineWorker-DDwiOkTl.js` 210,486 B gzip、`legacy-DSU9SG8P.js` 164,634 B gzip）。
设备与浏览器：Mac mini Apple M4 24 GB，macOS 27.2.1 (`26B131`)；Brave Browser 159.1.101.67（Chromium 159，10 逻辑核，DPR 1）。不设新硬预算，D33 与 M9 性能门不变；本卡仅报告真实浏览器数值，交 architect 裁定。

## 9. 未验证与范围外（如实保留）

- **阻塞 1**：A19 / `smoke:m10` 场景 04 驱动竞态（§1.1），导致 `evidence:manifest -- m11` 14/15；A21 留待 KG。
- **阻塞 2（Q2 新发现，产品缺陷）**：M9 标准到第 24 月打开 `#/game/mystery`，UI 读校验拒绝 breakthrough DTO，页面显示「秘境资料无法显示 / 突破资料无效，已拒绝显示。未改动任何数据。」技术信息 `MYSTERY_INVALID_DTO`，控件列表为空，无法在完成自然长局后进入秘境命令。复核命令：创建 M9 世界 → 起点人物确认 → 4 次推进 4 月至第 24 月 → `#/game/mystery`（原件 `q2/mystery-m24-defect.log`，两轮一致；校验点 `src/ui/pages/mystery.tsx:605-625` `isBreakthroughDto` / `validateMysteryDto`）。影响 M9 月 24/48 命令与预检性能采样，并使全矩阵 B14 未覆盖的长局秘境路径阻断。
- `unverified`：M9 月 24/48 一次命令与一次预检（因上述缺陷）；B26 自然标准寿命三代与 >8 MiB 超限注入；M10-14 成功移除路径；B12 研究成功路径；B10 逃脱为 staged。
- 范围外（本次不验收）：Safari、Firefox、读屏软件、真机触控、离线与低内存、70 张旧截图逐张目视复核；390×844 仅桌面浏览器模拟。
