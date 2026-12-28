# M10 stage-1 delta evidence report (head 0a8cf9ab = H3)

Date (UTC): 2026-12-28 · Card: `t_a35ba83e` (M10-C7-DELTA-R3, coder) · Branch: `wt/t_a35ba83e`

- **H** = `0a8cf9aba11094acf31b059be245cbd368c823db`（被测代码 head H3 = `wt/m10-integration` head，`Merge M10-SMOKE-FIX-14`；父提交 `eeed397c…` + `eea45a4f…`；已 push）
- **E** = `1e1c6e134e47aab73a8c9565721b58b81f66b986`（证据提交 sha；`git diff --name-status H3 E` 见 `docs/M10_QA_REPORT.md` §9.1；本文件随后回填该 sha，回填提交仅改本文档文字）
- **N** = 待 M10-C7-DELTA-INT 回填（PR #23 合入后的 `wt/m10-integration` head）
- 证据目录：`artifacts/m10-stage1-delta/0a8cf9ab/`
- 旧失败证据目录 `artifacts/m10-stage1-delta/fdc146a5/`（R1，旧 H：场景 02 时序竞态 FAIL 1）与 `artifacts/m10-stage1-delta/eeed397c/`（R2，H2：场景 14 时序竞态 FAIL 1）**原样保留未动**（本分支在 H3 之上携带 R1/R2 旧证据与回填提交，不改写其原件）。
- 原阶段 1 证据 `artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/` **未动**。

## 环境

见 [logs/env.txt](logs/env.txt)：macOS 27.2.1 (26B131) / Darwin 27.2.0 arm64，Node v26.15.1，npm 12.2.2，`CHROME_PATH=/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`，`node_modules` 为指向主仓库的软链。`git rev-parse HEAD` = `abe55977b5a153380184b185d94165cf6cee0f6a`（本卡分支在 H3 之上携带 R1/R2 旧证据与回填 4 个提交；`git diff --name-status H3 HEAD` 只含 `artifacts/m10-stage1-delta/**`（A）与 `docs/M10_QA_REPORT.md`（M），`git diff --name-only H3 HEAD -- src tests tools public vite.config.ts package.json .github DECISIONS.md TESTING.md` 为空，见 env.txt 的 `diff_H3_to_HEAD_code_paths:` 空段）。运行前 `git status --porcelain` 为空。

## 命令与真实退出码

原始时间与命令见 [logs/commands.tsv](logs/commands.tsv)。

| name | start (UTC) | end (UTC) | exit | command |
|---|---|---|---|---|
| check | 2026-12-28T00:33:19Z | 2026-12-28T01:21:15Z | **0** | `CHROME_PATH="…Brave Browser" npm run check` |
| smoke:m10 | 2026-12-28T01:21:32Z | 2026-12-28T01:23:20Z | **0** | `CHROME_PATH="…Brave Browser" npm run smoke:m10 -- --out artifacts/m10-stage1-delta/0a8cf9ab/smoke` |
| docs:check | 见 `logs/commands.tsv` | 见 `logs/commands.tsv` | **0** | `npm run docs:check`（本卡 docs/证据写好之后运行） |

- `check` 关键行（[logs/check.log](logs/check.log)，exit 0）：`docs:check passed (58 Markdown files, 55 decisions, local links, README scripts)`；`Test Files  326 passed (326)`；`Tests  4042 passed (4042)`；`Duration  2810.60s (tests 99%, import 1%)`；`dead-code: 0 dead, 1 allowlisted, 774 redundant-export warnings, 63 type-only unused (info)`；`✓ built in 589ms`；`M0 headless smoke PASS`；`M4 browser smoke PASS (fresh duel and natural 2v2; staged portable duel/3v3 fixtures; imported 3v3 reopened)`。
- `smoke:m10`（[logs/smoke-m10.log](logs/smoke-m10.log)）**exit 0**，全量执行 **14 个场景**（无 `--only`），汇总行原文 `smoke:m10 PASS 14 FAIL 0`；`report.json.summary = {pass:14, fail:0, total:14, notApplicableChecks:14}`；断言 **249/249 `ok:true`**（每场景 12/13/19/18/16/19/15/19/27/15/11/18/19/28，与 a9a6ea74 同数）。报告 [smoke/report.json](smoke/report.json)，`smoke/manifest.json` 为其逐字节副本，[smoke/manifest.md](smoke/manifest.md)。截图 70 张于 `smoke/screenshots/`（未人工改图）。
- 场景 14 断言 `14 渲染错误清除后菜单恢复可用` 本次 **PASS**（H3 的 M10-SMOKE-FIX-14 有界轮询生效）；场景 02 断言 `02 空 seed 时创建禁用并显示可见原因（aria-describedby）` 亦 **PASS**（H2 的 M10-SMOKE-FIX-02 修复保持）。
- 场景 10 `legacy-open` 的 14 项 N/A 子检查保持 `notApplicableChecks=14`（D55 / 裁定 `t_41b5c416` #889），未升级为 passed。

## 旧失败记录保留

- `artifacts/m10-stage1-delta/fdc146a5/`（R1，旧 H `fdc146a5`）：`check` exit 0（Tests 4036）、`smoke:m10` exit 1（`smoke:m10 PASS 13 FAIL 1`，场景 02 时序竞态，66 张截图）——原件原样保留。
- `artifacts/m10-stage1-delta/eeed397c/`（R2，H2 `eeed397c`）：`check` exit 0（Tests 4039）、`smoke:m10` exit 1（`smoke:m10 PASS 13 FAIL 1`，场景 14 时序竞态，70 张截图）——原件原样保留。
- 本轮未修改/删除上述两目录与 `artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/`。
