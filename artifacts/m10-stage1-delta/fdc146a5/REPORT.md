# M10 stage-1 delta evidence report (head fdc146a5)

Date (UTC): 2026-12-27 · Card: `t_deed5a73` (M10-C7-DELTA, coder) · Branch: `wt/t_deed5a73`

- **H** = `fdc146a5a0318eaff4cdd3166cecaf1eb2a99ecb` (被测代码 head = S)
- **E** = `d0c655e8b59289e8c7aba4920048292c495a2e64`（证据提交 sha；`git diff --name-status H E` 见 `docs/M10_QA_REPORT.md` §9；本文件随后回填该 sha，回填提交仅改本文档文字）
- **N** = 待 M10-C7-DELTA-INT 回填（PR #23 合入后的 `wt/m10-integration` head）
- 证据目录：`artifacts/m10-stage1-delta/fdc146a5/`

## 环境

见 [logs/env.txt](logs/env.txt)：macOS 27.2.1 (26B131) / Darwin 27.2.0 arm64，Node v26.15.1，npm 12.2.2，`CHROME_PATH=/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`。运行前 `git status --porcelain` 为空，`git rev-parse HEAD` = H。

## 命令与真实退出码

原始时间与命令见 [logs/commands.tsv](logs/commands.tsv)。

| name | start (UTC) | end (UTC) | exit | command |
|---|---|---|---|---|
| check | 2026-12-27T19:42:50Z | 2026-12-27T20:31:32Z | 0 | `CHROME_PATH="…Brave Browser" npm run check` |
| smoke:m10 | 2026-12-27T20:31:32Z | 2026-12-27T20:33:19Z | **1** | `CHROME_PATH="…Brave Browser" npm run smoke:m10 -- --out artifacts/m10-stage1-delta/fdc146a5/smoke` |

- `check` 关键行（[logs/check.log](logs/check.log)）：`docs:check passed (58 Markdown files, 55 decisions, local links, README scripts)`；`Test Files 326 passed (326)`；`Tests 4036 passed (4036)`；`Duration 2849.76s`；`dead-code: 0 dead, 1 allowlisted, 774 redundant-export warnings, 63 type-only unused (info)`；`✓ built in 777ms`；`M0 headless smoke PASS`；`M4 browser smoke PASS (...)`。
- `smoke:m10` 失败原文（[logs/smoke-m10.log](logs/smoke-m10.log:78)）：
  `FAIL: 02 02 空 seed 时创建禁用并显示可见原因（aria-describedby） — {"found":true,"text":"创建世界","disabled":false,"describedByIds":[],"reasonText":"","ariaBusy":false}`
  汇总行：`smoke:m10 PASS 13 FAIL 1`。报告 [smoke/report.json](smoke/report.json)（`summary = {pass:13, fail:1, total:14, notApplicableChecks:14}`；`smoke/manifest.json` 为其逐字节副本）、[smoke/manifest.md](smoke/manifest.md)。截图 66 张（`smoke/screenshots/`），因场景 02 断言失败提前终止，比 a9a6ea74 的 70 张少 4 张（该场景正常路径 6 张 vs 失败截图 2 张）。

## 失败如实记录

本轮正式证据在 H 上失败一次，未修改日志、未重跑到绿并丢弃失败记录。失败场景 02：`#new-seed` 清空后立即读取 `#new-create`，得到 `disabled:false`、`describedByIds:[]`、`reasonText:""`。该场景函数在 `a9a6ea74..H` 之间未修改；诊断性只跑 `--only 02` 一次通过（未写入本目录）。处置见 `docs/M10_QA_REPORT.md` §9 与卡评论（`kanban_block(kind="needs_input")`）。
