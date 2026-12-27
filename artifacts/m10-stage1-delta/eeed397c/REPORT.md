# M10 stage-1 delta evidence report (head eeed397c = H2)

Date (UTC): 2026-12-27 · Card: `t_deed5a73` (M10-C7-DELTA, coder) · Branch: `wt/t_deed5a73`

- **H** = `eeed397cdeafd241fd995c096c649321f44649e6`（被测代码 head H2 = `wt/m10-integration` head，`Merge M10-SMOKE-FIX-02`；父提交 `fdc146a5…` + `274bba9…`）
- **E** = `17db6a29e07edf5a1892f674497faec6982cb344`（证据提交 sha；`git diff --name-status H2 E` 见 `docs/M10_QA_REPORT.md` §9.1；本文件随后回填该 sha，回填提交仅改本文档文字）
- **N** = 待 M10-C7-DELTA-INT 回填（PR #23 合入后的 `wt/m10-integration` head）
- 证据目录：`artifacts/m10-stage1-delta/eeed397c/`
- 旧 head `fdc146a5` 的失败证据目录 `artifacts/m10-stage1-delta/fdc146a5/` **原样保留未动**（其中 `smoke:m10 PASS 13 FAIL 1`，场景 02 时序竞态；该竞态已由 M10-SMOKE-FIX-02 合入 H2 修复）。

## 环境

见 [logs/env.txt](logs/env.txt)：macOS 27.2.1 (26B131) / Darwin 27.2.0 arm64，Node v26.15.1，npm 12.2.2，`CHROME_PATH=/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`。`git rev-parse HEAD` = `4144aea…`（本卡分支在 H2 之上携带旧 H 证据 + 回填两提交；`git diff --name-status H2 HEAD` 只含 `artifacts/m10-stage1-delta/fdc146a5/**` 与 `docs/M10_QA_REPORT.md`，代码/测试/工具/构建文件与 H2 逐字节相同，见 env.txt 的 `diff_H2_to_HEAD_code_paths:` 空段）。运行前 `git status --porcelain` 仅含 3 张既存未跟踪 m4 png 与本次新建证据目录。

## 命令与真实退出码

原始时间与命令见 [logs/commands.tsv](logs/commands.tsv)。

| name | start (UTC) | end (UTC) | exit | command |
|---|---|---|---|---|
| check | 2026-12-27T22:01:52Z | 2026-12-27T22:50:00Z | 0 | `CHROME_PATH="…Brave Browser" npm run check` |
| smoke:m10 | 2026-12-27T22:56:43Z | 2026-12-27T22:58:30Z | **1** | `CHROME_PATH="…Brave Browser" npm run smoke:m10 -- --out artifacts/m10-stage1-delta/eeed397c/smoke` |

- `check` 关键行（[logs/check.log](logs/check.log)）：`docs:check passed (58 Markdown files, 55 decisions, local links, README scripts)`；`Test Files 326 passed (326)`；`Tests 4039 passed (4039)`；`Duration 2821.21s (tests 99%, import 1%)`；`dead-code: 0 dead, 1 allowlisted, 774 redundant-export warnings, 63 type-only unused (info)`；`✓ built in 610ms`；`M0 headless smoke PASS`；`M4 browser smoke PASS (fresh duel and natural 2v2; staged portable duel/3v3 fixtures; imported 3v3 reopened)`。
- `smoke:m10` **exit 1**，汇总行原文 `smoke:m10 PASS 13 FAIL 1`；报告 [smoke/report.json](smoke/report.json)（`summary = {pass:13, fail:1, total:14, notApplicableChecks:14}`；`smoke/manifest.json` 为 `report.json` 的逐字节副本，与 a9a6ea74 证据目录同构）、[smoke/manifest.md](smoke/manifest.md)。执行全部 **14 个场景**；断言合计 249 条，248 条 `ok:true`，1 条 FAIL。截图 70 张（`smoke/screenshots/`，与 a9a6ea74 同为 70 张，未改图）。

## 失败如实记录

本轮正式证据在 H2 上失败一次（未修改日志、未重跑到绿并丢弃失败记录）：

- 场景 **14 存储与渲染错误**（`fault-injection`），断言 `14 渲染错误清除后菜单恢复可用`（`tools/m10-browser-smoke.mts:3319`，`restoredMenu.includes('冒烟世界')`）FAIL；场景 14 断言 27/28、步骤 7/7 全 ok、`result:"fail"`。
- 失败原文（[logs/smoke-m10.log:400](logs/smoke-m10.log)）：详情文本为清除注入后重载的菜单页，正文显示「还没有已登记的存档，请先新建或导入世界。」——即 catalog 条目（「冒烟世界」）尚未加载完成时即读取了 `document.body.innerText`。
- 该断言与场景 14 代码在 `a9a6ea74` 已存在（`git show a9a6ea74:tools/m10-browser-smoke.mts:3100` 同一断言），delta 未修改场景 14（`fdc146a5..H2` 只改场景 02 与其等待 helper；`a9a6ea74..H2` 对 `tools/m10-browser-smoke.mts` 的改动只涉及等待 helper、场景 05、场景 02）。
- 诊断性只跑 `--only 14` 一次通过（exit 0，`smoke:m10 PASS 1 FAIL 0`；输出写在 scratch，未写入/替换本目录）。判定为 smoke 工具在该断言处缺少等待/轮询的时序竞态（同场景 02 在 fdc146a5 上暴露的同类问题），不是 `src/**` 产品回归；本卡 owns 不含 `tools/**`，未改工具代码。

## 其余 13 场景

01–13 全部 PASS（断言 12/13/19/18/16/19/15/19/27/15/11/18/19）；场景 10 `legacy-open` 的 14 项 N/A 子检查保持 `notApplicableChecks=14`（D55 / 裁定 `t_41b5c416` #889），未升级为 passed。
