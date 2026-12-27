# M10 阶段 1 最终验证证据报告（exact head）

- **卡**：`t_1905b3ce`（M10-C7，coder；owns：`artifacts/m10-stage1/**`、`docs/M10_QA_REPORT.md`、`docs/M10_PLAYTEST.md`、`docs/M10_TEST_PLAN.md` 仅追加）
- **measuredHead**：`a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4`（= 开工时 `wt/m10-integration` HEAD；本卡所有命令均在此 head 上执行）
- **分支 / worktree**：`wt/t_1905b3ce` @ `/Users/panyeung/Projects/ShinobiSim/.worktrees/t_1905b3ce`
- **base**：`a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4`（`wt/m10-integration`；`git rev-parse HEAD` 记录，全程未再移动；`git status --porcelain` 干净后开跑）
- **执行日期（UTC）**：2026-12-27（UTC 05:26 → 07:19；本地 HST 2026-12-26 19:26 → 21:19）
- **证据目录**：`artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/`
- **产物**：`report.json`（`smoke:m10` 机器报告原名）、`manifest.json`（与 `report.json` 逐字节相同的副本，证据包约定名）、`manifest.md`（工具逐场景/逐截图清单）、`logs/`（每条命令原始输出 + 时间/退出码）、`screenshots/`（70 PNG）、本文件
- **范围声明**：本卡只产出产物与文档；**未改任何产品代码/测试/工具/配置**（本卡 diff 仅 `artifacts/m10-stage1/**` + 3 个 docs 文件）。

## 1. 环境

| 项 | 实测值 |
|---|---|
| OS / 主机 | macOS 27.2.1（Build 26B131），Darwin 27.2.0 arm64，Apple M4，24 GiB RAM（25,769,803,776 B） |
| Node / npm | Node `v26.15.1`，npm `12.2.2` |
| 浏览器 | Brave（Chromium-family）`/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`（文件存在，54096 B），经 `playwright-core 1.65.1` CDP 驱动，headless |
| CHROME_PATH | 交互 shell 环境变量**未设置**（`env \| grep CHROME_PATH` = 0）；`smoke:m4` 因此失败（见 §2 attempt1）。随后为 check 重跑与 smokes **显式导出** `CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"`；`m10-browser-smoke.mts` 默认路径亦解析到同一 Brave 路径（`report.json.browserPath` 记录） |
| 视口 | 1280×900（desktop）、390×844（mobile）全部截图点；768×1024（tablet）覆盖 01/03/05/07/09；`report.json` 计数 desktop 29 / mobile 30 / tablet 11 = 70 |
| 种子 | `m10-ui-standard-1`（`report.json.seed`） |
| engine / scope / branch | 玩法引擎 `m9`（能力标签「标准与传承」，D52 阶段 1 唯一开放档）；世界作用域实测 `m9/world_cad2917aadfc/main`（场景 11 开发者页「世界作用域」原文）；分支 `main`（默认分支） |
| 预览方式 | `smoke:m10` 每次启动本机 `vite preview --host 127.0.0.1 --port <freePort> --strictPort --bypass-lock`（端口由脚本临时申请）；`npm run build` 产出 `dist/`（`index.html` 新壳入口 / `legacy.html` 旧入口） |
| 未验证环境 | 非 Chromium（Safari/Firefox）、读屏软件、离线缓存/SW、真机触摸与低内存峰值（见 §6） |

## 2. 逐命令记录（UTC，exit，摘要行）

原始输出见 `logs/<name>.log`；时间/退出码见 `logs/commands.tsv`（含 attempt1 记录另见 `logs/commands-attempt1.tsv`）。

| # | 命令 | 开始 UTC | 结束 UTC | exit | 摘要（原始输出原文） |
|---|---|---|---|---|---|
| 0 | `npx vitest run tests/tools/gateV2.test.ts --maxWorkers=1`（闸门实测） | — | — | 0 | `Test Files 1 passed (1)` / `Tests 45 passed (45)`；`grep -n "'m10'" tools/v2-gate.ts` → `108: ['m10', Object.freeze(['smoke:m5','smoke:m6','smoke:m7','smoke:m8','smoke:m9','smoke:m10','smoke:browser'])]`；`requiredCheckIds('m10')` = 14 项（含 `smoke:m10`） |
| 1a | `npm run check`（**attempt 1，未设 CHROME_PATH**） | 2026-12-27T05:26:17Z | 2026-12-27T06:14:22Z | **1** | `docs:check passed (56 Markdown files, 55 decisions, local links, README scripts)`；typecheck 无输出；lint `dead-code: 0 dead, 1 allowlisted, 774 redundant-export warnings, 63 type-only unused (info)`；`Test Files 326 passed (326)` / `Tests 4022 passed (4022)` / `Duration 2832.62s`；build 成功；`M0 headless smoke PASS`；**失败于 `smoke:m4`**：`Error: Chrome or Edge was not found; set CHROME_PATH to its executable.`（环境变量缺失，非产品缺陷）。日志：`logs/check-attempt1-no-CHROME_PATH.log` |
| 1b | `CHROME_PATH=... npm run check`（**attempt 2，正式证据**） | 2026-12-27T06:14:41Z | 2026-12-27T07:02:47Z | **0** | `docs:check passed (56 Markdown files, 55 decisions, local links, README scripts)`；typecheck 无输出；lint `dead-code: 0 dead, 1 allowlisted, 774 redundant-export warnings, 63 type-only unused (info)`；`Test Files 326 passed (326)` / `Tests 4022 passed (4022)` / `Duration 2819.34s (tests 99%, import 1%)`；build `✓ built in 659ms`；`PASS determinism seed=m0-headless-smoke revision=24 …` / `PASS archive round-trip bytes=4222 revision=24` / `PASS save/load world=world_e5747f635f54 revision=24` / `PASS recovery revision=24 quarantined=true reinstalled=24` / `M0 headless smoke PASS`；`smoke:m4`：`M4 fresh create -> NPC contract travel -> duel PASS`、`M4 create -> travel -> combat -> reload -> reopen PASS`、`M4 fresh create -> five travel contracts -> natural 2v2 squad PASS (m4-natural-squad-ui-1798354959291)`、`M4 hostile duel UI PASS`、`M4 hostile squad UI PASS`、`M4 imported portable squad -> reload -> reopen PASS`、`M4 browser smoke PASS (fresh duel and natural 2v2; staged portable duel/3v3 fixtures; imported 3v3 reopened)`。日志：`logs/check.log` |
| 2 | `npx vitest run tests/tools/docsInventory.test.ts tests/tools/m10BrowserSmoke.test.ts tests/unit/m9Contract.test.ts tests/workers/uiReadQueries.test.ts tests/workers/uiReadProperty.test.ts tests/ui tests/persistence/uiCatalog.test.ts tests/app --maxWorkers=1` | 2026-12-27T07:02:58Z | 2026-12-27T07:04:21Z | **0** | `Test Files 64 passed (64)` / `Tests 648 passed (648)` / `Duration 82.18s`（逐文件断言见 `logs/targeted-vitest.json`；`tests/app` 34 文件 310 用例全部 `passed`）。日志：`logs/targeted-vitest.log` |
| 2b | 同上 + `--reporter=json --outputFile=logs/targeted-vitest.json` | 2026-12-27T07:04:31Z | 2026-12-27T07:05:54Z | **0** | `numTotalTestSuites 186`、`numTotalTests 648`、`numPassedTests 648`、`numFailedTests 0`、`testResults` 64 条全部 `passed`。日志：`logs/targeted-vitest-json.log`，JSON：`logs/targeted-vitest.json` |
| 3 | `npm run smoke:m5`（env `CHROME_PATH`） | 2026-12-27T07:06:14Z | 2026-12-27T07:09:06Z | **0** | 汇总 `"total": 525, "passed": 525, "failed": 0`（含 `PASS pure-UI heir performs a training action after succession`、`PASS no browser page or console errors across desktop/mobile flow`）。日志：`logs/smoke-m5.log` |
| 4 | `npm run smoke:m6`（env `CHROME_PATH`） | 2026-12-27T07:09:06Z | 2026-12-27T07:10:16Z | **0** | `"total": 478, "passed": 478, "failed": 0`，`"steps": 11`，`PASS generated smoke summary passes its own contract validation`。日志：`logs/smoke-m6.log` |
| 5 | `npm run smoke:m7`（env `CHROME_PATH`） | 2026-12-27T07:10:16Z | 2026-12-27T07:13:00Z | **0** | `"total": 566, "passed": 566, "failed": 0`，`"steps": 13`。日志：`logs/smoke-m7.log` |
| 6 | `npm run smoke:m8`（env `CHROME_PATH`） | 2026-12-27T07:13:00Z | 2026-12-27T07:16:33Z | **0** | `"total": 764, "passed": 764, "failed": 0`，`"steps": 14`。日志：`logs/smoke-m8.log` |
| 7 | `npm run smoke:m9`（env `CHROME_PATH`） | 2026-12-27T07:16:33Z | 2026-12-27T07:17:14Z | **0** | `"total": 348, "passed": 348, "failed": 0`，`"steps": 11`；`PASS stagedImportUsed stays false: every step used real UI paths`；走 `legacy.html` 旧入口（C6B 迁移后首次真跑）。日志：`logs/smoke-m9.log` |
| 8 | `npm run smoke:browser`（env `CHROME_PATH`） | 2026-12-27T07:17:14Z | 2026-12-27T07:17:38Z | **0** | 15 条 `PASS` 行（含 `PASS second tab remains read-only for the active timeline`、`PASS missing Web Locks support stays read-only`、`PASS M2 focused-death pause and explicit resume`、`PASS M2-DET-02 dual-context determinism …`）+ `M2 browser smoke PASS`。日志：`logs/smoke-browser.log` |
| 9 | `npm run smoke:m10 -- --out artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4`（env `CHROME_PATH`） | 2026-12-27T07:17:38Z | 2026-12-27T07:19:26Z | **0** | 汇总行原文：`smoke:m10 PASS 14 FAIL 0`；`report.json.summary = {"pass": 14, "fail": 0, "total": 14, "notApplicableChecks": 14}`；断言 249/249 `ok:true`；详见 §4/§5。日志：`logs/smoke-m10.log` |

说明：`smoke:m5`–`smoke:m9`、`smoke:browser` 与 `smoke:m10` 各自都会先跑 `npm run build`（脚本定义即如此），上述退出码为整条 npm script 的退出码。

### 2.1 冻结 / 旧资产核对

| 检查 | 命令 | 结果 |
|---|---|---|
| 冻结路径 diff 必须为空 | `git diff --name-only 57fd593..HEAD -- tests/fixtures src/simulation src/workers/m9Protocol.ts tests/app docs/M9_DESIGN.md` | **空**（exit 0；`logs/frozen-diff.log` 0 字节） |
| 旧 app 测试数必须 34 | `git ls-files 'tests/app/*' \| wc -l` | **34** |
| 全量改动清单 | `git diff --name-only 57fd593..HEAD \| sort` | 114 个文件（`logs/changed-files.log`；下方 §7 全量列出） |
| diffstat | `git diff --stat 57fd593..HEAD` | `114 files changed, 31268 insertions(+), 40 deletions(-)` |

## 3. `report.json` / `manifest.json` / `manifest.md` 的关系

- `smoke:m10` 工具按 C6A 实现写出 `<out>/report.json`（机器可读，含每场景/每步骤/每断言/每截图对象，`kind: "m10-browser-smoke-report"`）与 `<out>/manifest.md`（逐场景/逐截图人读清单）。
- 本证据包按测试计划 §1 工件清单同时保留 `manifest.json`：它是工具输出 `report.json` 的**逐字节副本**（两者 sha256 同为 `f6f6fc120ed60154c0444d9342d55edc8e112d2ff90a1d69c352770e217ad8ce`，683702 B），未修改任何字段、未重新生成；`report.json` 为工具原始文件名，`manifest.json` 为证据包约定名，二者内容相同。`manifest.md` 为配套人读 manifest。
- 工具报告复算字段自校验：`buildM10Report` 断言 `notApplicableChecks` 汇总与逐截图一致（14 = 场景 10 两张 `legacy-open` 截图各 7 项 N/A）。

## 4. `smoke:m10` 断言与截图结果

- 汇总：`smoke:m10 PASS 14 FAIL 0`；断言总数 249，全部 `ok:true`；步骤 54；截图 70 张（desktop 29 / mobile 30 / tablet 11）；N/A 检查 14（仅场景 10 `legacy-open` 的两张截图，按 D55 / architect 裁定 `t_41b5c416` 评论 #889，单列、不计入 PASS）。
- `report.json.generatedAt = 2026-12-27T07:19:26.929Z`；`browserPath = /Applications/Brave Browser.app/Contents/MacOS/Brave Browser`。

| 编号 | 场景 | 入口/标签 | 结果 | 步骤 | 断言 ok/total | 截图数 | 断言 N/A | console/pageerror/unhandled |
|---|---|---|---|---|---|---|---|---|
| 01 | 首次开始 | default / default-entry | PASS | 1 | 12/12 | 3 | 0 | 0/0/0 |
| 02 | 新建 | default / default-entry | PASS | 4 | 13/13 | 6 | 0 | 0/0/0 |
| 03 | 推进 | default / default-entry | PASS | 4 | 19/19 | 9 | 0 | 0/0/0 |
| 04 | 人物 | default / default-entry | PASS | 5 | 18/18 | 6 | 0 | 0/0/0 |
| 05 | 正常事件 | default / default-entry | PASS | 2 | 16/16 | 6 | 0 | 0/0/0 |
| 06 | 保存与继续 | default / default-entry | PASS | 4 | 19/19 | 6 | 0 | 0/0/0 |
| 07 | 新格式往返 | default / default-entry | PASS | 4 | 15/15 | 6 | 0 | 0/0/0 |
| 08 | 导入拒绝 | default / default-entry | PASS | 6 | 19/19 | 2 | 0 | 0/0/0 |
| 09 | 设置与开发者 | default / default-entry | PASS | 4 | 27/27 | 8 | 0 | 0/0/0 |
| 10 | legacy 生命周期 | default / default-entry | PASS | 4 | 15/15 | 4 | **14** | 0/0/0 |
| 11 | 模态键盘 | default / default-entry | PASS | 3 | 11/11 | 2 | 0 | 0/0/0 |
| 12 | 长推进取消或中断 | default / default-entry, staged | PASS | 3 | 18/18 | 4 | 0 | 0/**1**/0（staged worker 中断，白名单 `m10 staged interruption fault-injection`） |
| 13 | 锁竞争 | dedicated / fixture | PASS | 3 | 19/19 | 2 | 0 | 0/0/0 |
| 14 | 存储与渲染错误 | dedicated / fault-injection | PASS | 7 | 28/28 | 6 | 0 | 0/**1**/0（render 故障注入，白名单 `fault-injection` / `injected`） |

场景 10 `legacy-open`（实测 `pathname=/legacy.html`）两张截图（1280×900、390×844）的共同断言 A 七项（overflow / tap-targets / disabled-reasons / visible-text / focus-visible / state-text / contrast）标 `not applicable`，原因原文：`D55 旧入口原样保留：仅场景 10 legacy-open 实际位于 /legacy.html 时七项新壳 presentation 检查不适用（architect 裁定 t_41b5c416 评论 #889）；实测值与失败元素照常保留，console/pageerror/unhandled 与生命周期仍阻断，不计入 PASS`；第 8 项 `console-errors` 不豁免（实测 0/0/0）。原始按新壳阈值的失败观测保留未改（`ok:false` + `applicable:false`）：`tap-targets`（checked=57，过小如 `input#seed` 420×33、`创建世界` 75.92×35、`input#months` 65.78×33；mobile 同类）、`disabled-reasons`（「推进」「继续暂停的推进」「取消」等缺 `aria-describedby`）、`focus-visible`（轮廓 1px 不可见）；每张 `legacy-open` 截图 `applicableOk=true`、`counts={passed:1, failed:0, notApplicable:7}`。`legacy-confirm` 与返回默认入口段仍为完整 A（8/8 适用通过）。
- 共同断言 A 适用项量化：overflow 0 条失败；tap-targets 68 个适用检查最小 44×44（逐截图最小宽 44–116 px）；对比度 48 采样最小 5.64:1（required 4.5）；applicable 检查失败数 0。

## 5. 截图清单（70 张，`screenshots/`）

| 场景 | 状态 × 视口（文件名 = `s1-<编号>-<state>-<w>x<h>.png`） |
|---|---|
| 01 | `menu-empty` × 1280x900 / 390x844 / 768x1024（3） |
| 02 | `new-invalid` / `new-ready` / `create-busy` × 1280x900 / 390x844（6） |
| 03 | `home-before` / `advance-busy` / `home-after` × 1280x900 / 390x844 / 768x1024（9） |
| 04 | `people` / `person-open` / `people-empty` × 1280x900 / 390x844（6） |
| 05 | `chronicle` / `chronicle-empty` × 1280x900 / 390x844 / 768x1024（6） |
| 06 | `saved` / `menu-continue` / `reloaded` × 1280x900 / 390x844（6） |
| 07 | `import-preview` / `import-done` × 1280x900 / 390x844 / 768x1024（6） |
| 08 | `import-error` × 1280x900 / 390x844（2） |
| 09 | `settings-off` / `developer-on` × 1280x900 / 390x844 / 768x1024 + `more-open` × 390x844 / 768x1024（8） |
| 10 | `legacy-confirm` × 1280x900 / 390x844 + `legacy-open` × 1280x900 / 390x844（4） |
| 11 | `dialog-focused` × 1280x900 / 390x844（2） |
| 12 | `advance-cancelled` / `advance-interrupted` × 1280x900 / 390x844（4） |
| 13 | `lock-conflict` × 1280x900 / 390x844（2） |
| 14 | `catalog-warning` / `save-error` / `render-error` × 1280x900 / 390x844（6） |

合计 70 张（= `ls screenshots | wc -l`），命名符合测试计划 §3 `s1-<编号>-<state>-<width>x<height>.png`。

## 6. 缺口与未验证（不声称关闭）

- 真浏览器矩阵工具 `tools/m10-browser-smoke.mts` 所录断言全部通过，但它对测试计划 §3「必需语义断言」列的**逐项实现粒度**存在若干未直接断言/由单测覆盖的子项（如 01 四会话页 hash 回 menu、03 与直连 M9 一致性、04 投影逐项一致与关闭焦点回链接、05 按人物筛选/翻页、06/07 刷新与导入后原生 hash/checksum/events 相等、10 确认前等待任务结束 close/release、11 读屏 label、12 真实 pauseReason、13 旧 tab 迟到响应、14 catalog 重试恢复与移除列表项确认框）。详见 `docs/M10_QA_REPORT.md` §3 覆盖对照列；本卡 owns 不含 `tools/**`，只报不改。
- Safari/Firefox 与读屏软件、离线缓存/Service Worker、真实手机触摸与低内存峰值、长档（多月/大历史）渲染性能与加载时间/gzip 预算未验证（与 `report.json.unverified` 一致）。
- 场景 12 的受控中断为 staged（强制终止工作线程），不是 natural 死亡/自然中断；场景 13 为 fixture（两真 tab）；场景 14 为 fault-injection（注入 catalog 读失败/保存配额失败/worker 崩溃/页面渲染错误），不用于自然可玩证据、不声称真实磁盘耗尽。
- 场景 10 `legacy-open` 为旧 UI（`/legacy.html`）；按 D55/裁定 `t_41b5c416` 其新壳 presentation 检查标 N/A，**不表示旧 UI 达到新壳标准**。
- 三代 playtest（同世界三代/历史起点）在阶段 1 新 UI 不适用（阶段 2 F34 覆盖；阶段 1 仅从 0 月标准世界开始），未伪造。
- 本卡执行环境无 `vision_analyze` 类图像目视工具：70 张截图由工具脚本生成并全部由共同断言 A 量化检查，但**未做人眼/视觉模型逐张目视复核**（缺口如实记录）。
- 首屏 gzip 软预算：静态入口（`main` 158.68 kB / gzip 48.37 kB + `preload-helper` 2.40 / 1.15）与 CSS（20.19 / 3.74）在 120 KiB / 30 KiB 软预算内；但 `src/ui/main.tsx:175` 在 boot 时动态 `import('./adapters/m9')`，按其依赖映射（`m9` 20.42 + `m9Protocol` 93.21 + `m9WorldCreation` 102.40 + `m4Content` 2.78 + `pathfinding` 8.89 + `m7Content` 3.59 + `m8State` 5.18 ≈ **236.47 kB gzip**）若计入首屏则超出 120 KiB 软预算——与 C2B 遗留风险一致；设计 §7 声明的硬门（阶段 1 首屏无编辑器/three/legacy view chunk 依赖）已核：`dist/index.html` 只引用 `main-C-KNuOuB.js` / `preload-helper-DRvfxHwN.js` / `main-Dv2yvZBV.css`，`main` 的 `__vite__mapDeps` 不含 `legacy*`/`three`/`m9View`/`m9Editor`。
- `npm run check` attempt 1 因环境未设 `CHROME_PATH` 在 `smoke:m4` 失败；attempt 2 设置后全绿。两次日志均保留（`check-attempt1-no-CHROME_PATH.log` / `check.log`），未把失败写成通过。
- `smoke:m4..m9` 运行时按其脚本默认输出目录写出的散落产物（`artifacts/m4..m9-playtest-*`）不在本卡 owns，已在运行后清理，未提交；本证据包只保留 `artifacts/m10-stage1/**` 下的原始日志。

## 7. 全量改动清单（`git diff --name-only 57fd593..HEAD | sort`，114 个）

```
DECISIONS.md
OPEN_QUESTIONS.md
ROADMAP.md
STATUS.md
docs/M10_TEST_PLAN.md
docs/M10_UI_UNIFY.md
eslint.config.js
eslint.rules.js
index.html
legacy.html
package-lock.json
package.json
src/persistence/uiCatalog.ts
src/ui/actions.ts
src/ui/adapters/catalog.ts
src/ui/adapters/labels.ts
src/ui/adapters/m9.ts
src/ui/adapters/port.ts
src/ui/adapters/portable.ts
src/ui/bootstrap.ts
src/ui/main.tsx
src/ui/model.ts
src/ui/pages/chronicle.css
src/ui/pages/chronicle.tsx
src/ui/pages/developer.tsx
src/ui/pages/home.css
src/ui/pages/home.tsx
src/ui/pages/menu.tsx
src/ui/pages/new.tsx
src/ui/pages/people.css
src/ui/pages/people.tsx
src/ui/pages/person.css
src/ui/pages/person.tsx
src/ui/pages/saves.tsx
src/ui/pages/settings.tsx
src/ui/parts/button.tsx
src/ui/parts/card.tsx
src/ui/parts/dialog.tsx
src/ui/parts/empty.tsx
src/ui/parts/error-panel.tsx
src/ui/parts/field.tsx
src/ui/parts/meter.tsx
src/ui/parts/notice.tsx
src/ui/parts/person-link.tsx
src/ui/parts/progress.tsx
src/ui/parts/shared.tsx
src/ui/parts/tabs.tsx
src/ui/route-policy.ts
src/ui/routes.ts
src/ui/shell.tsx
src/ui/store.ts
src/ui/style.css
src/ui/tokens.css
src/ui/useStore.ts
src/workers/m9EngineService.ts
src/workers/uiM9EngineClient.ts
src/workers/uiM9EngineService.ts
src/workers/uiM9EngineWorker.ts
src/workers/uiReadProtocol.ts
src/workers/uiReadQueries.ts
tests/persistence/uiCatalog.test.ts
tests/tools/ciMilestone.test.ts
tests/tools/ciWorkflow.test.ts
tests/tools/docsInventory.test.ts
tests/tools/evidenceManifest.test.ts
tests/tools/evidenceManifestCli.test.ts
tests/tools/gateV2.test.ts
tests/tools/gateV2Cli.test.ts
tests/tools/lintRules.test.ts
tests/tools/m10BrowserSmoke.test.ts
tests/tools/m6BrowserSmoke.test.ts
tests/tools/mergeGate.test.ts
tests/tools/mergeGateCli.test.ts
tests/ui/adapter.test.ts
tests/ui/adapterParity.test.ts
tests/ui/bootstrap.test.ts
tests/ui/catalogActions.test.ts
tests/ui/chronicle.test.ts
tests/ui/contract.test.ts
tests/ui/developer.test.ts
tests/ui/downloadHandler.test.ts
tests/ui/errors.test.ts
tests/ui/focusContrast.test.ts
tests/ui/home.test.ts
tests/ui/menu.test.ts
tests/ui/moreSheet.test.ts
tests/ui/new.test.ts
tests/ui/parts.test.ts
tests/ui/people.test.ts
tests/ui/person.test.ts
tests/ui/portable.test.ts
tests/ui/reads.test.ts
tests/ui/routes.test.ts
tests/ui/saves.test.ts
tests/ui/session.test.ts
tests/ui/settings.test.ts
tests/ui/touchTargets.test.ts
tests/workers/uiM9EngineClient.test.ts
tests/workers/uiReadProperty.test.ts
tests/workers/uiReadProtocol.test.ts
tests/workers/uiReadQueries.test.ts
tests/workers/uiReadSource.test.ts
tools/browser-smoke.mjs
tools/check-docs.ts
tools/m10-browser-smoke.mts
tools/m4-browser-smoke.mts
tools/m5-browser-smoke.mts
tools/m6-browser-smoke.mts
tools/m7-browser-smoke.mts
tools/m8-browser-smoke.mts
tools/m9-browser-smoke.mts
tools/v2-gate.ts
tsconfig.json
vite.config.ts
```

`git diff --stat 57fd593..HEAD` 末行：`114 files changed, 31268 insertions(+), 40 deletions(-)`。

## 8. 证据目录树

见 `logs/`（16 文件：`check.log`、`check-attempt1-no-CHROME_PATH.log`、`commands.tsv`、`commands-attempt1.tsv`、`frozen-diff.log`、`changed-files.log`、`targeted-vitest.log`、`targeted-vitest-json.log`、`targeted-vitest.json`、`smoke-m5.log`、`smoke-m6.log`、`smoke-m7.log`、`smoke-m8.log`、`smoke-m9.log`、`smoke-browser.log`、`smoke-m10.log`）、`screenshots/`（70 PNG）、`report.json`、`manifest.md`、`REPORT.md`。
