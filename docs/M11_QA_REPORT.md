# M11 全验收 QA 报告（Q2 原件落盘 · A01–A21 / B01–B26 / M10 §4 十四行）

Date: **2026-12-30（HST）** · Card: `t_a666db74`（逻辑 `M11-E2`，coder）· 父卡 `t_a2bbf35a`（逻辑 `M11-Q2`，reviewer）
配套原件目录：`artifacts/m11/e8ef2a374fc257eaef71472d809d55fc20685b9d/`（下称 `ART/`）；[Q2 REPORT.md](../artifacts/m11/e8ef2a374fc257eaef71472d809d55fc20685b9d/q2/REPORT.md)、[evidence-manifest.h2.json](../artifacts/m11/e8ef2a374fc257eaef71472d809d55fc20685b9d/q2/evidence-manifest.h2.json)、[manifest.md](../artifacts/m11/e8ef2a374fc257eaef71472d809d55fc20685b9d/q2/manifest.md)、[report.json](../artifacts/m11/e8ef2a374fc257eaef71472d809d55fc20685b9d/q2/report.json)

口径（[M11_TEST_PLAN.md](M11_TEST_PLAN.md) §1 / §6）：终态只用 `passed` / `not applicable（原因）` / `unverified（缺项）`；整行合取，子项未测不写 `passed`。**本报告只是把 Q2 在 H2 上的真实原件逐项落盘，不是 checkpoint PASS，不代替 A21（KG 实时 gate）、architect checkpoint、master-reviewer 与 Manager 签收。** Q2 终态 `overall = "failed"`：`npm run evidence:manifest -- m11` 15 项 14 pass / 1 fail（`smoke:m10` exit 1），另发现 M9 月 24 秘境页 `MYSTERY_INVALID_DTO` 真实产品缺陷（§3）。`A19` 按 Q2 原件记 `failed`，未改写成 `passed` 或 `unverified`；Q2 失败原件（`smoke-m10.log`、`m10-rerun/report.json`、`mystery-m24-defect.log`）原样保留。

## 0. 元数据与 H/E/N 映射

| 符号 | 值 | 说明 |
|---|---|---|
| **H1** | `75ef811e5399c3096d6ea48b28c89d0eb9deb6f1` | Q1 第一波实测 head；E1 已固化于 `artifacts/m11/75ef811e…/q1/**`，本卡未动 |
| **H2（measuredHead）** | `e8ef2a374fc257eaef71472d809d55fc20685b9d` | Q2 全量实测 head（`wt/m11-integration`，T2-INT merge）；本卡原样落盘，**未改写 measuredHead** |
| **E** | `eb5f2410aedc9709c2b6dc28b15f7fa8f1523c92` | 本卡证据提交 sha（`ART/**` + 本文件，见 §7.2） |
| **N** | 待 KP/KG 回填 | 最终 PR 承载 head；运行面差分由 KP/KG 核对（§7.3） |

- 本卡工作目录 `/Users/panyeung/Projects/ShinobiSim/.worktrees/t_a666db74`，分支 `wt/t_a666db74`；开工时工作树干净，原 HEAD `acfc3490529c231c0d5fb7117d936a6e8261c821`（planner 计划提交，是 `wt/m11-integration` 的祖先），按 `git merge --ff-only wt/m11-integration` 到达 exact base **`e8ef2a374fc257eaef71472d809d55fc20685b9d`**（等价于卡面 `git reset --hard wt/m11-integration`；后者被单查询终端危险命令护栏拦截，已在卡评论记录偏离与实测 HEAD）。
- 冻结基线：`1b1db0ef80e93dee51e702632feb3ddccfdacf6d`。`~/.hermes/PAUSE` 不存在。
- Q2 实测环境（原件）：Mac mini / Apple M4 / 24 GB / macOS 27.2.1 (`26B131`)；Brave Browser `159.1.101.67`（`/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`，页面 UA `HeadlessChrome/159.0.0.0`，`hardwareConcurrency=10`，`devicePixelRatio=1`）；Node `v26.15.1`；真浏览器 → 真 worker → 真 IndexedDB（`vite preview` 生产构建）。
- Q2 关键命令（原件 `ART/q2/REPORT.md`）：`npm run evidence:manifest -- m11`（干净 detached 副本，`evidence-manifest.h2.json.head == H2`、`dirty: false`）；`npx vitest run tests/app tests/unit/m9Contract.test.ts tests/ui tests/workers/ui*.test.ts tests/tools/m11Ledger.test.ts --maxWorkers=1`；`CHROME_PATH=Brave npm run smoke:m11 -- --out ART/q2`；独立 headed `--headed --only B01,B02,B03,B04,B05,B06,B07,B08,B09,B10,B21,B22,B23 --out ART/q2-headed`。

## 1. 工件落盘清单与逐字节校验

Q2 原件位置为 `.worktrees/m11-int/artifacts/m11/e8ef2a374fc257eaef71472d809d55fc20685b9d/{q2,q2-headed}/**`（Q2 未提交、未跟踪）。本卡用 `rsync -a` 逐字节拷入本分支同名路径 `ART/`，保留源布局（`q2/`、`q2-headed/` 与 Q2 `report.json.outDir` 一致），并 `diff -r` 核对源与目标 **BYTE_IDENTICAL**。

共 **323 个文件 / 42 MiB**：273 PNG、26 JSON、20 LOG、4 Markdown。

| 位置 | 文件数 | 内容 |
|---|---:|---|
| `ART/q2/`（顶层） | 13 | `REPORT.md`、`report.json`、`evidence-manifest.h2.json`、`manifest.md`、`build-graph.json`、`mystery-m24-defect.log`、b08/b10/m10 存读样本（`*.shinobi-ui.json`）、`bad-mod-package.json`、`m9-custom-scenario.package.json` |
| `ART/q2/logs/` | 16 | `docs-check.log`、`typecheck.log`、`lint.log`、`test.log`、`build.log`、`smoke-{headless,m4,m5,m6,m7,m8,m9,m10,m11,browser}.log`、`m10-rerun-and-scoped-vitest.log` |
| `ART/q2/screenshots/` | 133 | smoke:m11 全矩阵 B01–B26 截图 |
| `ART/q2/m10-rerun/` | 2 + 68 | `report.json`、`manifest.md`、`screenshots/` 68 张（`smoke:m10` 独立复跑原件，含场景 04 FAIL） |
| `ART/q2/perf/` | 14 | `perf-browser.json`、`perf-browser-m9-standard.json`、`long-advance-120s.json`、`perf-probe-*.log`、`long-advance-120s.log`、8 个导出样本 `*.shinobi-ui.json` |
| `ART/q2-headed/` | 5 + 72 | `report.json`、`manifest.md`、3 个存档样本、`screenshots/` 72 张（独立 headed 自然主线 13 场景） |

- `.gitignore` 含 `*.log`：本目录 20 个日志文件按卡面要求（`logs/` 是 Q2 必交原件；`.gitignore` 注释亦写 artifacts/ 证据含 logs）以 `git add -f` 入库，内容零改动。
- 历史失败原件原样保留：`ART/q2/logs/smoke-m10.log`（`smoke:m10 PASS 13 FAIL 1`）、`ART/q2/m10-rerun/report.json`（`M10_RERUN_EXIT=1`，场景 04 另一断言 FAIL）、`ART/q2/mystery-m24-defect.log`（`MYSTERY_INVALID_DTO`）、`ART/q2/perf/perf-browser.json` 内 M9 早先探针 ERROR 记录（`ms: -1`，最终数值另见 `perf-browser-m9-standard.json`）。
- 本卡未改 `H2` 上任何产品/工具/测试/配置/历史证据；改动仅 `ART/**` 与新文件 `docs/M11_QA_REPORT.md`（§7.2、§12）。

## 2. `npm run evidence:manifest -- m11` 十五项（Q2 原件）

原件 `ART/q2/evidence-manifest.h2.json`：`milestone: "m11"`、`head: "e8ef2a374fc257eaef71472d809d55fc20685b9d"`（== H2）、`dirty: false`、`node: "v26.15.1"`、`generatedAt: 2026-12-31T03:25:54.126Z`、`finishedAt: 2026-12-31T04:39:39.993Z`。

| check | exit | status | 原始日志 |
|---|---:|---|---|
| `docs:check` | 0 | pass | `ART/q2/logs/docs-check.log`（`docs:check passed (61 Markdown files, 60 decisions, local links, README scripts)`） |
| `typecheck` | 0 | pass | `ART/q2/logs/typecheck.log` |
| `lint` | 0 | pass | `ART/q2/logs/lint.log`（`dead-code: 0 dead, 1 allowlisted, 1124 redundant-export warnings, 71 type-only unused (info)`） |
| `test` | 0 | pass | `ART/q2/logs/test.log`（`Test Files 355 passed (355)` / `Tests 4546 passed (4546)` / `Duration 2902.79s`） |
| `build` | 0 | pass | `ART/q2/logs/build.log`（`✓ built in 639ms`） |
| `smoke:headless` | 0 | pass | `ART/q2/logs/smoke-headless.log`（`M0 headless smoke PASS`） |
| `smoke:m4` | 0 | pass | `ART/q2/logs/smoke-m4.log`（`M4 browser smoke PASS`） |
| `smoke:m5` | 0 | pass | `ART/q2/logs/smoke-m5.log` |
| `smoke:m6` | 0 | pass | `ART/q2/logs/smoke-m6.log` |
| `smoke:m7` | 0 | pass | `ART/q2/logs/smoke-m7.log` |
| `smoke:m8` | 0 | pass | `ART/q2/logs/smoke-m8.log` |
| `smoke:m9` | 0 | pass | `ART/q2/logs/smoke-m9.log` |
| **`smoke:m10`** | **1** | **fail** | `ART/q2/logs/smoke-m10.log`（`smoke:m10 PASS 13 FAIL 1`；场景 04 FAIL） |
| `smoke:m11` | 0 | pass | `ART/q2/logs/smoke-m11.log`（`smoke:m11 PASS 26 FAIL 0`） |
| `smoke:browser` | 0 | pass | `ART/q2/logs/smoke-browser.log`（`M2 browser smoke PASS`） |

汇总：**14 pass / 1 fail（`smoke:m10`），manifest 运行 exit 1**。定向单测 `ART/q2/logs/m10-rerun-and-scoped-vitest.log`：`Test Files 91 passed (91)` / `Tests 1100 passed (1100)` / `SCOPED_VITEST_EXIT=0`（同一日志前段含 `smoke:m10` 复跑失败原件 `M10_RERUN_EXIT=1`）。

## 3. 失败与缺陷原件（阻塞项，均原样保留）

### 3.1 阻塞 1 — A19 / `smoke:m10` 场景 04 驱动竞态（`exit 1`）

- 首轮原件：`ART/q2/logs/smoke-m10.log`（`FAIL: 04 04 人物列表显示中文人物信息`，原文显示页面仍在「正在读取…」骨架态）；汇总 `smoke:m10 PASS 13 FAIL 1`。
- 独立复跑原件：`ART/q2/logs/m10-rerun-and-scoped-vitest.log`（`M10_RERUN_EXIT=1`）+ `ART/q2/m10-rerun/report.json`（`summary = {pass: 13, fail: 1, total: 14, notApplicableChecks: 14}`；场景 04 `11/12`，失败断言 `04 搜索无匹配显示可清筛选的空态（不是错误）`）。
- Q2 定位（`ART/q2/REPORT.md` §1.1，本卡未改代码或断言）：`tools/m10-browser-smoke.mts:2572-2597` 等待 `a.ui-person-link` 只要求 `links > 0`，而人物页固定渲染「人物传记入口」的 `PersonLink`（`src/ui/pages/people.tsx:539-541,582-612`），导致骨架态/空态边界非原子断言；两次独立失败命中同场景 04 的不同断言。属 smoke 驱动竞态，阻断 `evidence:manifest -- m11` 第 13 项。

### 3.2 阻塞 2 — M9 标准第 24 月秘境页 `MYSTERY_INVALID_DTO`（Q2 新发现真实产品缺陷）

原件 `ART/q2/mystery-m24-defect.log`（两轮一致）：M9 标准自然推进到第 24 月打开 `#/game/mystery`，页面显示「秘境资料无法显示 / 突破资料无效，已拒绝显示。未改动任何数据。」技术信息 `MYSTERY_INVALID_DTO`，`CONTROLS []`。Q2 定位校验点 `src/ui/pages/mystery.tsx:605-625` `isBreakthroughDto` / `validateMysteryDto`。影响：M9 第 24/48 月一次命令与一次预检性能采样无法取得（§9）、B14 长局秘境路径未覆盖、M9 长局秘境命令不可用。本卡未改代码。

## 4. A01–A21 自动化门逐项

> 来源口径：§4 的 A 行是受控自动化门（`evidence:manifest` / 单测 / build / lint），不属于 `natural` / `sandbox` / `staged` / `fault-injection` 玩法来源，故「来源」列写 `automated（…）`；只有 A19 实际运行到 `smoke:m10`（含 natural/staged/fault-injection 场景）。B 行（§5）与 M10 行（§6）按 `M11_TEST_PLAN` 来源标注。
> 路径前缀 `ART/` = `artifacts/m11/e8ef2a374fc257eaef71472d809d55fc20685b9d/`。A 行终态照 `ART/q2/REPORT.md` §5 与 Q2 卡 handoff `a_rows` 原样落盘。

| ID | 来源 | 终态 | 证据路径 |
|---|---|---|---|
| A01 | automated（`docs:check` + 单测） | passed | `ART/q2/evidence-manifest.h2.json`（`docs:check` exit 0）；`ART/q2/logs/docs-check.log`（`61 Markdown files, 60 decisions`）；`ART/q2/logs/test.log`（355 文件含 `tests/tools/docsInventory.test.ts`） |
| A02 | automated（`m9Contract.test.ts` + 冻结面 diff） | passed | `ART/q2/logs/m10-rerun-and-scoped-vitest.log`（`tests/unit/m9Contract.test.ts`；91 文件/1100 用例 exit 0）；`ART/q2/logs/test.log`；`ART/q2/REPORT.md` §3；本报告 §8 只读复核 |
| A03 | automated（`tests/ui/intents.test.ts`） | passed | `ART/q2/logs/m10-rerun-and-scoped-vitest.log`（含 `tests/ui/intents.test.ts`；exit 0）；`ART/q2/logs/test.log` |
| A04 | automated（`tests/ui/m6Adapter.test.ts`、`m9Intents.test.ts`） | passed | 同上定向 vitest 日志（exit 0）；`ART/q2/logs/test.log` |
| A05 | automated（`tests/ui/intentParity.test.ts`、`adapterParity.test.ts`） | passed | 同上定向 vitest 日志（exit 0）；`ART/q2/logs/test.log` |
| A06 | automated（`tests/workers/uiPreflight.property.test.ts`，fast-check） | passed | 同上定向 vitest 日志（exit 0）；`ART/q2/logs/test.log` |
| A07 | automated（`tests/workers/uiOdds.property.test.ts`，fast-check） | passed | 同上定向 vitest 日志（exit 0）；`ART/q2/logs/test.log` |
| A08 | automated（`tests/workers/uiM6Sidecar.test.ts`） | passed | 同上定向 vitest 日志（exit 0）；`ART/q2/logs/test.log` |
| A09 | automated（`tests/workers/uiReadEngines.test.ts`、`uiReadQueries.test.ts`、`uiReadProtocol.test.ts`） | passed | 同上定向 vitest 日志（exit 0）；`ART/q2/logs/test.log` |
| A10 | automated（`tests/workers/uiEngineTransport.test.ts`，假时钟） | passed | 同上定向 vitest 日志（exit 0）；`ART/q2/logs/test.log` |
| A11 | automated（`tests/ui/session.test.ts`）+ 浏览器 B24/B09 | passed | 同上定向 vitest 日志（exit 0）；`ART/q2/report.json` 场景 B24、B09 |
| A12 | automated（`tests/ui/router.test.ts`） | passed | 同上定向 vitest 日志（exit 0）；`ART/q2/logs/test.log` |
| A13 | automated（`tests/ui/portable.test.ts`） | passed | 同上定向 vitest 日志（exit 0）；`ART/q2/logs/test.log` |
| A14 | automated（`tests/ui/routes.test.ts`） | passed | 同上定向 vitest 日志（exit 0）；`ART/q2/logs/test.log` |
| A15 | automated（`tests/tools/lintRules.test.ts` + lint） | passed | 同上定向 vitest 日志（exit 0）；`ART/q2/logs/lint.log`（exit 0） |
| A16 | automated（`tests/app` 34 文件 + 冻结面） | passed | `ART/q2/logs/m10-rerun-and-scoped-vitest.log`（命令含 `tests/app`；exit 0）；`ART/q2/logs/test.log`；`tests/app` 34 文件；§8 冻结 diff 空 |
| A17 | automated（build + 依赖图） | passed（附注：首屏静态闭包无 adapter/three/旧 view 可执行代码；`preload-helper` 含 `coderOwner` 元数据字符串表，非静态代码导入） | `ART/q2/build-graph.json`（`firstScreenStaticGzipBytes: 200416`、`staticClosure` 7 项、`forbiddenHits` 2 条均为字符串表，见 §9）；`ART/q2/logs/build.log`；`ART/q2/REPORT.md` §7 |
| A18 | automated（`tests/tools/m11Ledger.test.ts`） | passed | 同上定向 vitest 日志（exit 0）；`ART/q2/manifest.md`（`ledger: 30 intents (27 ordinary + 3 developer), 12 manage ops, 9 session behaviours`） |
| **A19** | automated（`evidence:manifest -- m11` 15 项；含 `smoke:m10` 旧 smoke） | **failed**（`smoke:m10` exit 1，`PASS 13 FAIL 1`；其余 14 项 pass） | `ART/q2/evidence-manifest.h2.json`（`smoke:m10` `exitCode: 1` / `status: "fail"`）；`ART/q2/logs/smoke-m10.log`；`ART/q2/m10-rerun/report.json`；`ART/q2/logs/m10-rerun-and-scoped-vitest.log`（`M10_RERUN_EXIT=1`）；§3.1 |
| A20 | automated（真浏览器 `smoke:m11` B01–B26 + headed） | passed | `ART/q2/report.json`（`summary: total 26 / passed 26 / failed 0`）；`ART/q2/manifest.md`；`ART/q2/logs/smoke-m11.log`（`smoke:m11 PASS 26 FAIL 0`）；`ART/q2/screenshots/`（133 PNG）；`ART/q2-headed/report.json`（13/13，`PASS 13 FAIL 0`） |
| A21 | 实时合并门（Q2 未运行） | not applicable（留待 KG 实时 gate；当前 15 项 14/15，本卡不填假结果） | 无（本卡与 Q2 均不写 `gate:merge` 结果；由 KG 在最终 PR head 上运行 `npm run gate:merge -- m11 <PR>`，15 项） |

## 5. B01–B26 真浏览器矩阵逐项（`smoke:m11` @ H2）

原件：`ART/q2/report.json`（`summary = {total: 26, passed: 26, failed: 0, failures: []}`，全场景 `driverStatus: "implemented"`）、`ART/q2/manifest.md`、`ART/q2/logs/smoke-m11.log`、`ART/q2/screenshots/`（133 张）；独立 headed 复跑 `ART/q2-headed/report.json`（选中 13 场景全部 `pass`，72 张截图）。共同断言 A（M10 §3）随每个截图点执行，无新豁免。视口：1280×900、390×844 全跑；768×1024 跑 B01/B03/B08/B12。

| ID | 场景 | 来源 | 终态 | 证据路径（断言/截图） |
|---|---|---|---|---|
| B01 | 新建生涯与天下，选职业 | natural | passed | `ART/q2/report.json` B01（8/8；3 视口）；`ART/q2/screenshots/b01-*`（6） |
| B02 | 修行一次并推进到完成 | natural | passed | `ART/q2/report.json` B02（9/9）；`b02-*`（6） |
| B03 | 地图选目的地并旅行到达 | natural | passed | `ART/q2/report.json` B03（12/12；3 视口）；`b03-*`（6） |
| B04 | 接受合约并到终态 | natural | passed | `ART/q2/report.json` B04（10/10）；`b04-*`（4） |
| B05 | 发合约再撤销；转移资源 | natural | passed | `ART/q2/report.json` B05（16/16）；`b05-*`（6） |
| B06 | 第 0 月看交锋；之后切磋一次 | natural | passed | `ART/q2/report.json` B06（11/11）；`b06-*`（4） |
| B07 | 小队交锋 | natural, staged（3v3 允许 staged） | passed | `ART/q2/report.json` B07（8/8）；`b07-*`（4） |
| B08 | 保存 → 刷新 → 继续 → 导出 → 新 profile 导入 | natural | passed | `ART/q2/report.json` B08（14/14；3 视口）；`b08-*`（12） |
| B09 | 主角死亡 | sandbox, staged | passed | `ART/q2/report.json` B09（12/12）；`b09-*`（4） |
| B10 | 传授；俘虏的逃脱与释放 | natural, staged | passed（传授与释放走 natural 路径；逃脱成功路径为 staged 俘虏样本，见 §10） | `ART/q2/report.json` B10（21/21）；`b10-*`（4） |
| B11 | 授权与撤销 | natural | passed | `ART/q2/report.json` B11（11/11）；`b11-*`（4） |
| B12 | 建机构、研究、建村 | natural | passed（研究成功子路径未触达，Q2 列 unverified；断言为机构建立成功 + 研究禁用原因 + 建村不可用原因，见 §10） | `ART/q2/report.json` B12（10/10；3 视口）；`b12-*`（9） |
| B13 | 宣战到议和 | natural, staged | passed | `ART/q2/report.json` B13（10/10）；`b13-*`（4） |
| B14 | 标准世界起点月选人并探索遗迹 | natural | passed（仅第 0 月自然路径；第 24 月长局秘境 `MYSTERY_INVALID_DTO` 另记缺陷 §3.2） | `ART/q2/report.json` B14（12/12）；`b14-*`（4） |
| B15 | 其余六种秘境操作 | natural, staged | passed | `ART/q2/report.json` B15（12/12）；`b15-*`（4） |
| B16 | 历史起点新建，中途取消，再完成一次 | natural（60 月） | passed | `ART/q2/report.json` B16（21/21；含 M10-02/03/06/07/08）；`b16-*`（4） |
| B17 | 快照与分支全流程 | natural | passed | `ART/q2/report.json` B17（7/7）；`b17-*`（4） |
| B18 | Legends 六类 | natural | passed | `ART/q2/report.json` B18（7/7）；`b18-*`（4） |
| B19 | 模组：坏包拒绝、安装、场景新建、推进、存读 | staged（固定 M9 fixture） | passed | `ART/q2/report.json` B19（4/4）；`b19-*`（4） |
| B20 | 缺模组的新 profile 导入，再装包重试 | staged（固定 M9 fixture） | passed | `ART/q2/report.json` B20（8/8）；`b20-*`（4） |
| B21 | 在每种玩法打开对方专属页 | natural | passed | `ART/q2/report.json` B21（17/17；含 M10-01）；`b21-*`（4） |
| B22 | 传记、编年史筛选翻页、情报、风物志 | natural | passed | `ART/q2/report.json` B22（19/19；含 M10-04/05）；`b22-*`（8） |
| B23 | 开发者页：出生、焦点、寿命 | natural | passed | `ART/q2/report.json` B23（22/22；含 M10-09/10/11）；`b23-*`（4） |
| B24 | 长推进 | natural | passed | `ART/q2/report.json` B24（6/6）；`b24-*`（4）；长推进 >120 s 原件 `ART/q2/perf/long-advance-120s.json`（§9.3） |
| B25 | 两标签页锁；换引擎；worker 崩溃；块加载失败 | fault-injection | passed | `ART/q2/report.json` B25（22/22；含 M10-13/14/11）；`b25-*`（8） |
| B26 | M6 导出超限 | staged | passed（staged 注入 9/9；自然标准寿命三代与 >8 MiB 超限注入 unverified，见 §10） | `ART/q2/report.json` B26（9/9）；`b26-*`（4） |

## 6. M10 §4 十四行逐项（`smoke:m11` 直接语义断言，不改 `smoke:m10`）

口径：下列断言全部在 `ART/q2/report.json` 的 smoke:m11 场景内、断言名以 `M10-NN` 前缀直接断言且 `ok: true`；`M10-02/03/06/07/08` 使用 D64 原生导出证据（非浏览器只读侧通道）。`ART/q2/m10-rerun/report.json` 是 `smoke:m10` 的复跑失败原件（场景 04 FAIL），保留但**不**用来填写本表。终态照 Q2 卡 handoff `m10_14_rows` 与 `ART/q2/REPORT.md` §6 原样落盘。

| M10 行 | M11 必补（M10 §4 摘要） | 来源（`smoke:m11` 场景） | 终态 | 证据路径与断言 |
|---|---|---|---|---|
| M10-01 | 四会话页无会话直达回开始页并给原因；存档页不被弹回 | natural（B21） | passed（继承 T2-R + 本轮重跑） | `ART/q2/report.json` B21：`M10-01` ×5 断言 ok（home/people/map/legacy 会话页 + 存档页）；`b21-*`（4） |
| M10-02 | 原生 state hash / 历史校验和：创建 | natural（B16）；D64 原生导出证据 | passed（D64 原生导出证据） | `ART/q2/report.json` B16：`M10-02` ×2（新建可选；创建导出解出原生 schema/state hash/历史校验和/事件数）；`b16-*`（4） |
| M10-03 | 推进 | natural（B16）；D64 原生导出证据 | passed（D64 原生导出证据） | B16：`M10-03` ×1（推进 1 月后原生 state hash 与历史校验和按引擎变化） |
| M10-04 | 人物字段与 worker 投影一致；关闭后焦点回原链接 | natural（B22） | passed | B22：`M10-04` ×2（字段逐项一致；返回列表后焦点断言原名「返回人物列表后焦点落页面标题（G4；M11 路由页设计无原链接回焦）」）；`b22-*`（8） |
| M10-05 | 按人物筛选、翻页、与 worker 一致 | natural（B22） | passed | B22：`M10-05` ×3（翻页不重不漏与 worker 总数一致；按人物筛选；筛选后翻页一致） |
| M10-06 | 保存后重开 | natural（B16）；D64 原生导出证据 | passed（D64 原生导出证据） | B16：`M10-06` ×2（标准世界保存成功；刷新→继续后三值逐项相等） |
| M10-07 | 导入前后逐项比对 | natural（B16）；D64 原生导出证据 | passed（D64 原生导出证据） | B16：`M10-07` ×2（导入预检确认框；导入前后 state hash/历史校验和/事件数逐项相等） |
| M10-08 | 拒绝导入后逐项比对 | natural（B16）；D64 原生导出证据 | passed（D64 原生导出证据） | B16：`M10-08` ×2（损坏导入被拒绝并给原因；拒绝后三值不变/零写入） |
| M10-09 | 触控关闭「更多」 | natural（B23） | passed | B23：`M10-09` ×2（触控打开「更多」面板并可点关闭；触控点击关闭后立即关闭） |
| M10-10 | 进入旧入口前统一 worker 已停、锁已放 | natural（B23） | passed | B23：`M10-10` ×3（进入前存在活动会话；legacy 导航 hold 时 worker 已停；锁已放——新标签可写打开同一世界） |
| M10-11 | 对话框读屏名称 | natural（B23）+ fault-injection（B25） | passed | B23：`M10-11` ×3（「更多」面板读屏名；IntentDialog `aria-labelledby`；旧版入口确认框读屏名）；B25：`M10-11` ×1（移除列表项确认框读屏名） |
| M10-12 | 引擎给出的真实暂停原因 | sandbox, staged（B09） | passed | B09：`M10-12` ×1（死亡暂停带引擎原因）；`b09-*`（4） |
| M10-13 | 旧标签页迟到响应不覆盖新档 | fault-injection（B25） | passed | B25：`M10-13` ×3（旧标签保持只读且写入口禁用；刷新后读到新档；活动后新档证据不变）；`b25-*`（8） |
| M10-14 | 目录读取失败后重试恢复；移除列表项取消/成功/失败 | fault-injection（B25） | **unverified**（成功移除路径；取消保留 / 失败保留原因 / 重载恢复 / 数量不变已验证） | B25：`M10-14` ×7 断言 ok（目录失败三段错误与重试按钮；旧列表保留且新建可用；重试恢复且开发者偏好不变；打开失败后列表项保留并出现移除控件；移除取消后条目保留；移除失败保留并给原因——worker 故障后 `DATA_UNKNOWN` 闸门；移除失败后刷新目录仍可读且条数不变）。Q2 说明：fault-injection 后 `DATA_UNKNOWN` 闸门阻止同 SPA 继续写目录，故**成功移除路径未触达**，不写 passed |

## 7. H/E/N 映射、运行面差分与待核项

### 7.1 映射表（PLAN §8 规则）

| 符号 | 值 | 说明 |
|---|---|---|
| H1 | `75ef811e5399c3096d6ea48b28c89d0eb9deb6f1` | Q1 实测；E1 证据提交 `06d11c5`（`artifacts/m11/75ef811e…/q1/**`，本卡未动） |
| **H2** | `e8ef2a374fc257eaef71472d809d55fc20685b9d` | Q2 measuredHead；全部 A/B/M10 原件均绑定此 head（`evidence-manifest.h2.json.head == H2`） |
| **E** | `eb5f2410aedc9709c2b6dc28b15f7fa8f1523c92` | 本卡证据提交（`artifacts/m11/e8ef2a37…/**` 323 文件 + `docs/M11_QA_REPORT.md`）；见 §7.2 |
| **N** | **待 KP/KG 回填** | 最终 PR 承载 head（KP 开 `M11:` PR → GP → KG → …）；本卡不预填 |

### 7.2 E2 自身差分（H2 → E）

- 只有证据/文档改动：新增 `artifacts/m11/e8ef2a374fc257eaef71472d809d55fc20685b9d/{q2,q2-headed}/**`（323 文件，与 Q2 源 `diff -r` 逐字节一致）与新文件 `docs/M11_QA_REPORT.md`（本文件；E 回填只改本文件 §0/§7/§12 的占位字段；此后另有仅改本文件 §9 的 docs-only 提交——A17 首屏静态闭包按 `build-graph.json` 实测补记，未改 Q2 原件）。`ART/**` 自 E 提交起零改动（`git diff --name-only E HEAD -- artifacts/m11/e8ef2a374fc257eaef71472d809d55fc20685b9d` 为空，0 行）。
- `git diff --name-only H2 <E> -- src tools tests package.json package-lock.json eslint.rules.js tsconfig.json vitest.config.ts .github` 应为空（§12 实测）。因此从可运行面看 E 与 H2 等价；**不声称整树相同**（多出证据文件）。

### 7.3 N 的待核项（KP/KG 执行）

1. 运行面差分：`git diff H2 N -- src tools tests package.json package-lock.json eslint.rules.js tsconfig.json vitest.config.ts .github` 必须为空，并补查实际配置清单（PLAN §8）。若非空（例如修 `smoke:m10` 驱动竞态或 M9 秘境 DTO 缺陷产生新产品/工具提交），**不得沿用 H2 的绿覆盖新代码**：保留 H2 全部原件（含失败件），按 PLAN §8 开新 H3 delta/Q2 证据链。
2. 最终闸门用 **N 上 CI producer** 生成的 `npm run evidence:manifest -- m11`（15 项）与 `npm run gate:merge -- m11 <PR>`（实时 GREEN）；本目录本地 `evidence-manifest.h2.json` 绑定 H2，**不得手改 head 冒充 N**。
3. 本卡未解决 Q2 两个阻塞（§3）：A19 `smoke:m10` 14/15（待驱动修复链 → 新 H3 全量重跑）以及 M9 月 24 秘境 `MYSTERY_INVALID_DTO` 产品缺陷；在它们解决前 15 项门不会 GREEN，A21 不能填。

## 8. 冻结面复核（E2 只读重跑于 H2 树，2026-12-30 HST）

命令与实测：

- `git diff --name-only 1b1db0ef80e93dee51e702632feb3ddccfdacf6d e8ef2a374fc257eaef71472d809d55fc20685b9d -- tests/fixtures tests/app` → **空**（34 个旧 app 测试与全部 fixtures/golden/compat 零改动）。
- `git diff --name-only 1b1db0ef80e93dee51e702632feb3ddccfdacf6d e8ef2a374fc257eaef71472d809d55fc20685b9d -- src/persistence src/simulation` → 仅 `src/simulation/core/m9Engine.ts`、`src/simulation/supernatural/ruins.ts`（`--stat`：`m9Engine.ts | 197 ++++…`，`ruins.ts | 2 +-`，2 files changed, 189 insertions(+), 10 deletions(-)）。
- `git diff 1b1db0e H2 -- src/simulation/supernatural/ruins.ts` → 仅 1 行 `-function thresholdsFor(` → `+export function thresholdsFor(`（D58 允许）。
- `m9Engine.ts` 的 diff 结论照 Q2 原件 `ART/q2/REPORT.md` §3：10 行为守卫构造提取为 `m9EventBudgetGuardInput` 纯函数并复用；新增为 D58/D61/D61-e 授权的 additive 导出（`m9PreflightOdds` / `M9PreflightOdds` / `M9PreflightOddsResult` / `M9PreflightOddsOutcome` / `m9ExecutionBudgetFloor`），命令/查询/协议/存档表零变化。Q2 未另存独立 `freeze-diff.log`（见 §11）。

## 9. 构建图与性能记录（Q2 原件，E2 未重跑）

- **A17 构建图**：`ART/q2/build-graph.json`（`kind: q2-build-graph-check`，`generatedAt: 2026-12-31T05:03:11.870Z`）：首屏静态闭包 `staticClosure` / `staticRoots` = **7 个 JS 块**，`staticFirstScreen: true` 的 gzip 合计 `firstScreenStaticGzipBytes = 200416`：`main-rMNn35b8.js` 85,263 B gzip、`preload-helper-DTh-0zg5.js` 82,508 B、`m5Budget-DVID5BVd.js` 15,040 B、`m6Content-Dv8-aWGb.js` 8,443 B、`m7Content-BbMLZrLp.js` 3,596 B、`m5State-DYuWH4LH.js` 2,798 B、`m4Content-CQyE609o.js` 2,768 B（7 项合计恰为 200,416 B）。`main-CXaRbKKW.css`（4,670 B gzip）与 `m4Content` 的 CSS 不在 `staticFirstScreen` 集合内（`staticFirstScreen: false`）。附注：Q2 `ART/q2/REPORT.md` §7 文字写「6 个 JS 块」并单列 CSS 4,670 B，漏记 `m4Content-CQyE609o.js`（2,768 B gzip，计入 200,416 B 总数）——原件文字不改，此处按 `build-graph.json` 实测条目补记。`forbiddenHits` 2 条均落在 `assets/preload-helper-DTh-0zg5.js` 的 `coderOwner` 资产所有权字符串表（`src/workers/m7EngineClient.ts`、`src/app/m7View.ts` 等文件名/标签字符串），不是静态代码导入（§4 A17 附注）。
- **块计数不一致（如实两记，未改原件）**：Q2 `ART/q2/REPORT.md` §7 文字写「全部 76 个块的 raw/gzip 见 `q2/build-graph.json`」；实测 `ART/q2/build-graph.json.chunks` = **69 项**，`ART/q2/logs/build.log` 的 `dist/assets` 条目同为 **69**（55 JS + 14 CSS）。关键懒加载块：`uiM9EngineWorker-J44LGteH.js` 1,327.63 kB raw（298,952 B gzip）、`uiM6EngineWorker-DDwiOkTl.js` 909.39 kB raw（210,486 B gzip）、`legacy-DSU9SG8P.js` 660.07 kB raw（164,634 B gzip）。
- **真实浏览器性能**（`ART/q2/perf/perf-browser.json` 的 `m6-career`、`ART/q2/perf/perf-browser-m9-standard.json`；方法 `methodology`：playwright-core → 真 Brave → `vite preview` → 真 worker + IndexedDB，浏览器 `performance.now()`，非 Node）：

| 玩法 | 月 | 单月推进 ms | 一次预检 ms | 一次命令 ms | 视图读取 ms | 导出 raw / gzip（ms） |
|---|---:|---:|---:|---:|---:|---|
| M6 career | 1 | 1350 | 665 | 1463 | 371 | 767,778 / 89,013（439） |
| M6 career | 12 | 5811 | 2678 | 7891 | 1980 | 2,965,454 / 319,804（2729） |
| M6 career | 24 | 10667 | 4105 | 8705 | 2485 | 4,231,146 / 454,835（3133） |
| M6 career | 48 | 26255 | 10392 | 27189 | 9031 | 6,744,274 / 721,345（9034） |
| M9 standard | 1 | 1245 | 486 | 1087 | 413 | 77,340 / 57,407（564） |
| M9 standard | 12 | 3808 | 1264 | 3741 | 406 | 271,544 / 196,686（2951） |
| M9 standard | 24 | 5075 | unverified（`MYSTERY_INVALID_DTO`） | unverified（同上） | 413 | 383,912 / 277,426（4307） |
| M9 standard | 48 | 7638 | unverified（`MYSTERY_INVALID_DTO`） | unverified（同上） | 391 | 600,524 / 431,662（6513） |

  `perf-browser.json` 的 `m9-standard` 段是早先探针的历史原件（月 1/12/24/48 的预检与命令均 `ms: -1`，note 为 `locator` 超时 ERROR），保留不改；最终 M9 数值取 `perf-browser-m9-standard.json`（上表）。M9 月 1/12 的命令/预检为 `mystery.ruin.explore-confirm`；月 24/48 因 §3.2 缺陷如实 `unverified`，不外推。
- **长推进 >120 s**（`ART/q2/perf/long-advance-120s.json`，`head == H2`）：t=0 s 取消可用；20 s `已完成 11/60`；40 s `16/60`；60 s `21/60`；80 s `25/60`；100 s `29/60`；121 s `32/60`；126 s 点击取消后 `afterCancelMonth: "34"`、`afterCancelNotice: "已取消推进；已提交月份保留。"`、`afterCancelCommitted: "已提交 34 个月"`。B24 自然主线 6/6 断言（`ART/q2/report.json`）。
- 设备/版本：见 §0；不设新硬预算，D33 与 M9 性能门不变；以上数值只报告，交 architect 裁定。

## 10. 明确未验证 / 范围外（不写成 passed）

与 Q2 handoff `unverified` 与 `ART/q2/REPORT.md` §9 一致，原样保留：

- **A21**：留待 KG 实时 `gate:merge -- m11 <PR>`（15 项）；当前 14/15，本卡不填假结果。
- **A19 / `smoke:m10`**：`failed`（场景 04 驱动竞态，§3.1），需驱动修复后新 H3 重跑；不在本卡修。
- **M9 标准第 24/48 月一次命令与一次预检**：`unverified`（`MYSTERY_INVALID_DTO` 缺陷，§3.2）；长局秘境命令阻断。
- **B26 自然标准寿命三代**与 **>8 MiB 超限注入**：`unverified`（Q2 仅 staged 注入 9/9）。
- **M10-14 成功移除路径**：`unverified`（`DATA_UNKNOWN` 闸门阻止同 SPA 继续写目录；取消保留/失败保留原因/重载恢复/数量不变已验证）。
- **B12 研究成功子路径**（及建村成功路径未由 Q2 断言覆盖，断言仅机构建立成功 + 研究禁用原因 + 建村不可用原因）：`unverified`/未触达。
- **B10 逃脱成功路径**：仅 `staged` 来源（非 natural）。
- **B14 长局秘境路径**（第 24 月）：未覆盖（§3.2）。
- **环境/能力范围外**（M11_TEST_PLAN §6）：Safari、Firefox、读屏软件、真机触控、离线与低内存峰值；390×844 是桌面浏览器视口模拟，**不写成真机测试**。
- **70 张 M10 旧截图未逐张目视复核**；Q2 headed 仅人眼抽查 `b01-world-created-1280x900.png` 与 `b01-world-created-390x844.png`（非阻塞观感：桌面侧栏「天下」出现两次、390 底部固定导航与滚动内容下边距偏紧）。
- 历史 M6–M10 未验证缺项按原报告原文继承，未因本轮新壳测试绿而追溯改 `passed`。
- 本卡（E2）**未跑完整 `npm run check`**、未重跑 Q2 的 manifest/smoke/性能（卡面明确不跑）。

## 11. 落盘缺项说明（按 Q2 实际产物，缺的写明，不补造）

- `ART/q2/evidence-manifest.h2.json`、`manifest.md`、`report.json`、`REPORT.md`、`logs/`、`screenshots/`、`perf/`、`build-graph.json`、`mystery-m24-defect.log` 齐全；`ART/q2-headed/` 只有 `report.json`、`manifest.md`、3 个存档样本、`screenshots/`（72），**无独立 `manifest.json` 与 `logs/`**（Q2 原件如此）。
- `ART/q2/m10-rerun/` 只有 `report.json`、`manifest.md`、`screenshots/`（68），无独立日志（复跑日志在 `ART/q2/logs/m10-rerun-and-scoped-vitest.log`）。
- Q2 未产出独立的 `freeze-diff.log`：冻结面结论只在 `ART/q2/REPORT.md` §3 与 `evidence-manifest.h2.json` 层；本报告 §8 在 H2 树上只读复核补记。
- Q2 `REPORT.md` §1.1 提到的首轮 `smoke:m10` 报告位于 Q2 scratch 干净副本 `artifacts/m11/m10-stage1/smoke/report.json`（未拷入 `ART/q2/`），本目录保留首轮原文日志 `ART/q2/logs/smoke-m10.log` 与复跑 `ART/q2/m10-rerun/report.json`。
- `ART/q2/REPORT.md` §8 提到的 perf 探针 scratch 日志不在本目录；目录内保留 `ART/q2/perf/perf-probe-m6-career.log`、`perf-probe-m9-standard.log`、`long-advance-120s.log` 与 8 个导出样本。
- Q2 的 68 张 `m10-rerun` 截图随本目录落盘；M10 阶段 1 的 70 张旧截图（`artifacts/m10-stage1/…`）不在 Q2 产物内，本卡未复制、未补造。
- `ART/q2/REPORT.md` §7「76 个块」与 `build-graph.json.chunks`/`build.log` 实测 69 项的不一致见 §9；原件未改。
- 20 个 `*.log` 被 `.gitignore` 忽略，已用 `git add -f` 入库（未改内容）。

## 12. 本卡自身验证命令与结果

| 命令 | 结果 |
|---|---|
| `git status --porcelain` / `git merge-base --is-ancestor HEAD wt/m11-integration` / `git merge --ff-only wt/m11-integration` | 工作树干净、祖先 OK；HEAD = `e8ef2a374fc257eaef71472d809d55fc20685b9d`（exact base；`git reset --hard` 被护栏拦截后的等价路径） |
| `rsync -a <Q2 源> ART/ && diff -r <Q2 源> ART/` | `BYTE_IDENTICAL`；323 文件 / 42M |
| `npm run docs:check` | exit 0：`docs:check passed (62 Markdown files, 60 decisions, local links, README scripts)`（含新增本文件；Q2 在 H2 上为 61 个 Markdown 文件） |
| `git diff --name-only wt/m11-integration...HEAD` / `git diff --stat wt/m11-integration...HEAD` | `--name-only` 324 行，全部在 owns（`artifacts/m11/e8ef2a374fc257eaef71472d809d55fc20685b9d/**` 323 + `docs/M11_QA_REPORT.md` 1）；`--stat` = `324 files changed, 37710 insertions(+)` |
| `git diff --name-only H2 HEAD -- src tools tests package.json package-lock.json eslint.rules.js tsconfig.json vitest.config.ts .github` | 空（0 行） |

> **归档注记（architect 裁定 `t_d0e5b7de`，2026-12-31）**：`ART/q2/manifest.json` 已改名 `ART/q2/evidence-manifest.h2.json`，内容字节与 sha256 不变（`b4072c27…`）。原因：`artifacts/m11/` 是 CI `evidence-manifest-m11` 上传路径，main 版 `tools/merge-gate.mts` 递归要求 artifact 内恰好 1 个 `manifest.json`；此文件是 H2 本地 `evidence:manifest` 原件，不是 CI producer 输出，不作最终闸门输入。里程碑证据目录禁止再放名为 `manifest.json` 的文件；本文件 `head=H2` 不得手改。
