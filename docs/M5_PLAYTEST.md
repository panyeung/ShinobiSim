# M5 里程碑验收试玩报告

日期：2026-12-16 HST
证据目录：[`artifacts/m5-playtest-2026-12-16/`](../artifacts/m5-playtest-2026-12-16/)
被测代码基线：commit `e548068`（`wt/t_c7eecd41`；包含已审查合并的 M5-22 `1a78696`、M5-90F1 `c36aa10`、M5-90F2 `f9e322e`、M5-90F3 `ad31473`、M5-90F4 `cd7cfd7`、M5-90D33 `4d67b71` 与 M5-90F5 `e548068` docsInventory 32→33 修复；完整 M5 实现链见 `git log --oneline main..wt/t_c7eecd41`）
证据分支：`wt/t_c7eecd41`（最终证据提交见该分支 HEAD；交接元数据记录 commit SHA）
类型：**自动化验收证据**（真实引擎 harness + 真实 Chromium 浏览器自动化）与独立 reviewer 真实浏览器 UI QA 证据。**本报告不是人工试玩；人工试玩（M5-T-18）未发生，也未声称发生。** M5 检查点接受由 **architect checkpoint PR 审查 + v2 机械门禁** 决定（2026-12-17 过渡期：手工 `npm run check` + `gh pr checks` 全绿，标注「手工」；`gate:merge` 脚本尚未落地）；总监只接收已完成产品（2026-12-16 委托）。本报告不声称任何人工或总监接受。

历史：首次验收尝试（commit `c57b2ea`，基线 `1a78696`）上报的阻塞项经 4 张修复卡与 D33 记录卡解决并合并到 `b41c89c`（F1 `c36aa10`、F2 `f9e322e`、F3 `ad31473`、F4 `cd7cfd7`、D33 `4d67b71`）；第二次尝试在 `b41c89c` 上发现 `tests/tools/docsInventory.test.ts` fixture 仍断言 32 条决定（`tools/check-docs.ts` 在 D33 后要求 33 条），由 M5-90F5 `e548068` 修复（单文件 `tests/tools/docsInventory.test.ts` +2/−2）并整合到 `e548068`。**本报告与证据目录为在 `e548068` 上的完整重跑结果，取代前两次尝试记录；旧目录 `artifacts/m5-playtest-2026-12-15/` 保留为历史审计，不修改。**

## Checkpoint 门 ①/② 证据（2026-12-17，head 7da24b6 / 证据 commit b140788）

本节记录 M5 检查点门 ①（headed `smoke:m5`）与门 ②（独立 reviewer 真实浏览器 UI QA）的完成证据；被测 PR #5 head `7da24b68b5d1f62d511224f25bdd743276f6c590`（CI run 50035811351 绿），证据提交为本地 `wt/t_c7eecd41` 的 `b140788`（2026-12-17 HST）。**本节不是人工试玩，也不声称任何人工或总监接受。**

### 门 ① — headed `smoke:m5`：PASS

- 命令与主机（`artifacts/m5-qa-2026-12-17/headed-smoke/SUMMARY.md`）：`M5_HEADLESS=0 CHROME_PATH="$HOME/.hermes/tools/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run smoke:m5`，在 `.worktrees/t_c7eecd41`、macOS arm64（darwin）、Node v26.12.1、head `7da24b6` 上执行；`observed.environment.headless: false`（真实 headed 窗口）。
- 结果：exit 0 · **19/19 步 · 525/525 断言 · 0 失败 · 0 pageErrors**。
- 世界：`world_be595bbdd948`（seed `m5-campaign-1`），起始职业 `shinobi-m5:profession-4` 学者。
- F1 创世合约：`contract_f733e09f90f1`，source `fresh-world-genesis-offer`，`stagedImport: false`，`stagedIssuerRewrite: false`，接受于月 0 / revision 1。
- 纯 UI 继承（F1）：`第1席位持有者` → 弟子 `马遥`（被教学者 `character_598e37c5b4e2`），继承顺位 `继承顺位：1. 马遥（弟子，首选继承人）`，死亡月 16，`stagedImportUsed: false`，`createBirthUsed: false`。
- 证据路径：`artifacts/m5-qa-2026-12-17/headed-smoke/SUMMARY.md` + 该目录 36 张 PNG（桌面 1280×900 + 移动 390×844）。说明：`SUMMARY.md` 引用的完整日志 `m5-headed-smoke.log` 未包含在证据 commit `b140788` 的该目录中（该目录只提交了 `SUMMARY.md` 与 36 张 PNG）；本节只引用 `SUMMARY.md` 实际记录的值。

### 门 ② — 独立 reviewer 真实浏览器 UI QA（卡 `t_34375a38`）：功能 PASS，补测后仅剩一项工具限制未满足（非 Firefox 跨引擎覆盖）

- 结论（`artifacts/m5-qa-2026-12-17/reviewer-browser/qa-report.md`）：**功能 UI QA 门 PASS** — 所有要求的流程项均经真实浏览器真实 UI 驱动并通过；两项证据子项原因环境限制未满足：引擎子项（非 Firefox/Camoufox）仍未满足（非产品缺陷），桌面窗口截图子项已由补测（卡 `t_23ebf065`，2026-12-17 06:46 HST）满足。
- 主世界 `world_be595bbdd948`（seed `m5-campaign-1`，起始职业 忍者）上经真实 UI 完成：全新世界 → F1 创世 NPC 发行的 `reach_province` 合约 `contract_f733e09f90f1` 无 staging 列出并接受（月 0、rev 1；只读 IndexedDB 核对发行方为 NPC `character_76bc350ac3ba` / office `shinobi-m3:office-authority-s2`）→ 训练体术 105（月 1）→ 旅行 河畔渡口（月 3）→ 教学 → 弟子 马遥（月 5、rev 11）→ 避免冲突（许宁）+ 切磋战斗 → 沙盒 `lifespanScaleBp` 10000→2500 且非标准标注（rev 12）→ 推进 12 月暂停于 `CONTROLLED_CHARACTER_DIED`（月 6，`controlled_character_changed` 第1席位持有者 → 马遥 弟子，rev 13）→ 历史 1083 条事件 / 55 页 / 筛选 `conflict_avoided` 1 条 / 人物传记 → 保存 rev 13 → 刷新 → 重开（月 6、rev 13、马遥、沙盒 2500、历史 1083 保持）→ 390×844 移动屏（仪表盘、动作/训练、合约面板、战斗面板、历史表、传记、辅助世界 `world_571803f39536` 的创世合约选择器），所查屏幕均 `scrollWidth 375 <= clientWidth 375`（文档无水平溢出）。
- **限制 (a) — 引擎**：`browser_exec` 在此主机为 **CDP / HeadlessChrome 158.0.0.0** 守护进程，**不是** Firefox/Camoufox → **无跨引擎（非 Chromium）覆盖**；全部 `world_*` 截图来自 Chromium/CDP。
- **限制 (b) — 桌面窗口截图**：**已由补测（卡 `t_23ebf065`，2026-12-17 06:46 HST，屏幕解锁后）满足**：`computer_use` 定向截取真实 Safari 窗口 `pid=52273, window_id=9528`（`http://127.0.0.1:4175/#m5-entry-heading`），`cua-desktop-window-app.png` 1456×819 px、sha256 `32697d8e463013322811d56b0e991fda43cf0cce272769f9922809f933cbbb5b`，经 `vision_analyze` 核对显示 Safari 浏览器窗口与应用 M5 入口卡（seed `m5-campaign-1`）；原锁屏 PNG 3 张（`cua-desktop-locked-screen.png`、`cua-chrome-window-proxy-138x144.png`、`cua-safari-window-proxy-131x157.png`）保留为历史，**不是**可用应用截图。补测未做加载后/创建后的可选 `computer_use` 仪表盘截图（输入动作被 single-query approval guard 拒绝，窗口未置前）；补测未驱动应用，全部功能结论仍来自原 `browser_exec` 会话。
- 另记录于 `qa-report.md`：主流程完成**之后** `browser_exec` 丢弃标签页 / 丢失 IndexedDB（所有主流程截图与快照已在重置前保存）。
- 次要观察（仅记录，未在本卡修复）：重复的传记空闲提示（`m5View.ts:382/1968/2014`，`m5.history.bioIdle` 同时用于状态行与传记占位）；移动历史表第 4 列在右缘裁切并带内部横向滚动（文档无溢出）；移动仪表盘暴露原始内容哈希/版本/seed；教学显示 `剩余 12/12 个月` 却在一次推进后即完成（可能为 `goal_reached` 路径，已标记待查）；UI 不显示合约发行方；部分证据 PNG 为页面中部/滚动中或重复（`06a-avoid-result` 与 `06a-avoid-offer`、`06b-combat-result` 与 `06b-combat-panel` 字节一致，`01-fresh-world`/`10-reopened-world` 为中部取景；详见 `qa-report.md` Issues 4–6）。另：历史第 1 页只显示 3 行而标签为 1/55 属页大小 20 的预期分页（1083 = 54×20 + 3），非缺陷。
- **未声称**：无人工试玩（M5-T-18）、无 Firefox 覆盖；标准寿命三代 / `create_birth` / 导出导入（smoke 步骤 15）/ 同世界第二标签页只读锁（smoke 步骤 17）未在本轮 QA 中执行；本轮只运行了 `npm run build`，未独立重跑 CI/测试套件。
- 证据路径：`artifacts/m5-qa-2026-12-17/reviewer-browser/qa-report.md` + 38 张 PNG（34 张 `world_*` + 4 张 `cua-*`：3 张原锁屏历史 + `cua-desktop-window-app.png`）+ 2 个快照 JSON（`snapshot-before-reload.json`、`snapshot-after-reopen.json`）。

### 治理与 M5-T-18 / M5-T-19 关系

- 治理（2026-12-16 总监委托 + 2026-12-17 v2，取代早先的「总监试玩门」表述）：所有游戏设计决定归 `architect`；一个检查点 = 一个里程碑，里程碑 PR 在 **architect checkpoint PR 审查 PASS + 机械门禁全绿** 后合并（v2 2026-12-17：`gate:merge` 必须打印 `GATE GREEN`；脚本尚未落地，过渡期 = 手工 `npm run check` + `gh pr checks` 全绿，并标注「手工」）。因此 M5 检查点接受由 **architect checkpoint PR 审查**（加 v2 机械门禁）决定，不由总监试玩决定；**总监只接收已完成产品**。Claude `pr-playtest-review` 为参考输入，不是阻塞门禁。
- 与 M5-T-18：人工试玩未发生、未声称发生；本轮自动化 headed 运行与独立 reviewer 真实浏览器 QA 均不能替代人工试玩，M5 的接受按 2026-12-16 委托由 architect checkpoint 审查裁决。
- 与 M5-T-19：三个固定种子各三代 harness 证据（第 4 节）保持；门 ①（headed `smoke:m5` PASS）与门 ②（独立 reviewer 经真实 UI 完成弟子继承与 390×844 移动屏的功能 PASS；补测后仅剩一项披露限制未满足：非 Firefox 跨引擎覆盖）已完成；门 ③ Claude 重跑与 architect checkpoint PR 审查仍待完成。

## 1. 环境、构建、存储与种子

| 项目 | 值 |
|---|---|
| 主机/运行时 | Node `v26.12.1`；`darwin`/`arm64`；Apple M4（10 逻辑核）；24 GiB 内存；macOS 27.2.0 |
| 浏览器 | 主机未安装系统 Chrome/Edge。使用 Playwright-core `1.65.1` + **Google Chrome for Testing 159.0.8154.107**（macOS arm64，位于 coder scratch 目录，经 `CHROME_PATH` 指定）；`headless` 模式（`M5_HEADLESS` 默认）。`smoke:m4` 的 macOS `<select>` 键盘路径由 F1 修复后在本机通过 |
| 构建 | `npm run build`：Vite 8.4.0 生产构建，146 个模块；`dist/`。已知非阻塞警告：入口 chunk `index-C_bLx5T4.js` 957.25 kB（gzip 249.04 kB）超过 500 kB；`m5Worker` 653.66 kB、`m5View` 82.18 kB 等分包已记录 |
| 依赖 | `node_modules` 为指向相邻 worktree `../t_90d50c40/node_modules` 的未跟踪符号链接（未提交；`package-lock.json` 未改动） |
| 存储分区 | 浏览器流程各用全新 Playwright storage context（`context` 隔离 IndexedDB）；数据库名 `shinobi-chronicles-m5`（对象存储 `m5Worlds` / `m5Checkpoints` / `m5Quarantine`）。引擎 harness 的第 1 代保存/重开/导出/导入往返使用真实 `M5EngineService` + `openM5SaveStore`，底层为内存 `fake-indexeddb` 实例 |
| 起始状态 | 所有种子从正常入口创建：初始月 `第 0 月`、revision `0`、72 名在世具名角色、4 家族、6 定居点、4 血脉、15 技术、4 初始职业；起始职业选择器默认“无（默认）”，可选 4 个初始职业 |
| 固定种子 | `m5-campaign-1` → `world_be595bbdd948`；`m5-campaign-2` → `world_571803f39536`；`m5-campaign-3` → `world_2a2917986756`；`m5-short-1` → `world_8efec3a50872`（均为正常入口创建；worldId 由版本/内容/种子确定性派生） |

## 2. 执行命令与真实结果

所有命令均在 `/Users/panyeung/Projects/ShinobiSim/.worktrees/t_c7eecd41` 下执行；完整日志保存在证据目录。

### 2.1 `npm run check`（完整项目检查）— **通过（exit 0）**

执行命令（日志 `m5-full-check-final.log`）：

```
CHROME_PATH="/Users/panyeung/.hermes/profiles/coder/cache/scratch/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run check
```

真实结果（墙钟 7:02.31 total）：

- `npm run docs:check`：**通过**（docs:check passed (37 Markdown files, 33 decisions, local links, README scripts)）。
- `npm run typecheck`：**通过**（`tsc --noEmit`，无诊断）。
- `npm run lint`：**通过**（`eslint .`，无诊断）。
- `npm run test`（Vitest `--maxWorkers=1`）：**通过**，`99 test files passed (99)` / `1153 tests passed (1153)`，耗时 391.83s。
- `npm run build`：**通过**，146 模块；出现已知非阻塞 `Some chunks are larger than 500 kB` 警告（`index-C_bLx5T4.js` 957.25 kB；`m5Worker-4kxhNXvt.js` 653.66 kB），已记录而非隐藏。
- `npm run smoke:headless`：**通过**（确定性 hash、归档往返、保存/读取、恢复四项 PASS，`M0 headless smoke PASS`）。
- `npm run smoke:m4`：**通过**（经 F1 修复的 `tools/m4-browser-smoke.mts`，保留原断言）：
  ```
  M4 fresh create -> NPC contract travel -> duel PASS
  M4 create -> travel -> combat -> reload -> reopen PASS
  M4 fresh create -> five travel contracts -> natural 2v2 squad PASS (m4-natural-squad-ui-1797450038228)
  M4 hostile duel UI PASS
  M4 hostile squad UI PASS
  M4 imported portable squad -> reload -> reopen PASS
  M4 browser smoke PASS (fresh duel and natural 2v2; staged portable duel/3v3 fixtures; imported 3v3 reopened)
  ```
- 完整 `npm run check` exit 0（最终树复跑日志 `m5-full-check-final.log`；首次最终树运行日志 `m5-full-check.log` 同为 exit 0）。

### 2.2 `npm run smoke:m5`（M5 浏览器 smoke）— **通过**

执行命令（日志 `m5-smoke-m5.log`）：

```
CHROME_PATH="/Users/panyeung/.hermes/profiles/coder/cache/scratch/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run smoke:m5
```

真实结果（exit 0，墙钟 5:14.8）：

- 生产构建完成，已知 chunk 警告同上。
- **17/17 步骤 PASS；断言 506/506 通过，0 失败；`pageErrors: 0`**。
- 世界 `world_be595bbdd948`（seed `m5-campaign-1`）；起始月 `第 0 月` revision 0；顶层摘要记录 `第 16 月` revision 25；新增步骤 17（同世界第二标签页只读）中第一标签页推进 revision 25→26，第二标签页保持 revision 25 且写入/导入均被拒绝。
- 覆盖：正常入口起始职业选择（`shinobi-m5:profession-4` 学者；受控角色显示职业、保存/刷新/重开后保持）→ 72/4/6/4/15/4 内容清单 → 移动 390×844 训练并保存/刷新/重开 → 自由旅行/到达 → 避免冲突 → 切磋战斗（8 条事件、伤势、生命值）→ 自然教学（玩家为教师，体术 105 XP，完成教学/导师链接/关系）→ 经正常 UI 导入 staged 存档（真实 `create_contract` + `create_birth` 命令补上 NPC 发行方合约与继承人，披露于 `staging`）→ 接受合约→历史视图浏览/筛选/分页+人物传记→沙盒设置 `lifespanScaleBp` 10000→2500（非标准标注、审计事件）→ 死亡/继承（第 16 月，`CONTROLLED_CHARACTER_DIED`，第1席位持有者→凌风；观察到第一忍者集团继任与青岚一族空缺/继任事件）→ 保存/重载/重开保持→导出（2,161,286 字节）→ 全新存储分区导入→重开一致→移动视口完整动作与历史/传记操作/无水平溢出/键盘焦点可见性 → 同世界第二标签页只读/单写锁（M5-P-07）。
- 32 张截图已写入新日期证据目录（`world_be595bbdd948-01..16-desktop.png` / `-mobile-390x844.png`，各步骤两张；第 17 步无新增截图）。本次在最终提交 `e548068` 上重新生成真实截图（0 页面错误，写入本目录新文件，未修改既有 `artifacts/m5-playtest-2026-12-15/`；观察值见 `m5-smoke-m5.log` 的 `M5_SMOKE_SUMMARY_JSON`）。
- 已披露限制：合约接受/继承依赖 staged 便携存档（UI 无 `create_contract`/`create_birth` 控件）；smoke 使用缩短寿命 2500 设置，标准寿命死亡不在该 smoke 中；非 Chromium、物理触屏、屏幕阅读器、缓存离线未覆盖；移动为 390×844 视口切换，无触屏/移动 UA 模拟。

### 2.3 `npm run smoke:browser`（M0–M3 浏览器回归，额外核对）— **通过**

执行命令（日志 `m5-smoke-browser-regression.log`）：

```
CHROME_PATH=".../Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run smoke:browser
```

真实结果：exit 0；`M2 browser smoke PASS`。包含创建/推进/保存/导出/取消推进/取消后控件复位/新分区导入恢复/同世界第二标签页只读/缺少 Web Locks 时只读/M2 家族、焦点、教学、死亡暂停与继续/双上下文确定性。M5 入口的同类 Web Locks 行为由 F4 接入并在 `smoke:m5` 步骤 17 及 `tests/app/m5Lock.test.ts` 验证（见第 6 节）。

### 2.4 `npm run baseline:m5`（性能基线）— **通过（D33 已重定基线）**

执行命令（JSON `m5-performance-baseline.json`，日志 `m5-performance-baseline.log`，墙钟 70.39 s，`measuredHead` `e548068...`）：

```
npm run baseline:m5 -- --output artifacts/m5-playtest-2026-12-16/m5-performance-baseline.json
```

真实结果要点：

- 固定种子 `m5-perf-1,2,3`，12 个月，warmup 1；72 名在世具名角色（4 家族、66 个生产模板）。世界生成时间 p50 = 56.27 ms（min 53.16 / max 96.36）。
- 36 个 tick 样本（每种子 12 月）：**p50 = 1026.74 ms，p95/p99/max = 1723.91 / 1726.76 / 1726.76 ms**；种子 `m5-perf-1/2/3` 各自 p50 = 983.03 / 1015.81 / 1026.74 ms。
- 高负载场景（128 在世、56 次真实 `create_birth`、6 个月）：p50 = 1225.52 ms，p95 = 1645.22 ms。
- 内存：heapUsed 基线 27,537,560 B、峰值 117,301,872 B、结束时 57,421,656 B；RSS 峰值 269,385,728 B。
- 存储：state ≈ 1,139,459 B、events ≈ 955,635 B、便携档案 2,096,073 B（72 人物/12 月，seed m5-perf-1）；高负载 state 1,264,840 B / events 1,054,470 B / portable 2,320,289 B。
- `invariantFailures = 0`。设备/运行时：`node=v26.12.1 darwin arm64 Apple M4 x10`。
- 命令在最终提交 `e548068` 上单独运行（无其它重型 harness 并行）；`measuredWorktreeClean=false` 因同一工作树正写入/存在本次新增证据与文档（HEAD 未变，仍为 `e548068`）。
- **D33（2026-12-15 HST 总监决定，已记录 `DECISIONS.md`）**：暂定的 200 ms 月 tick 目标已被 M5 实测基线取代（D33 记录值：72 名具名角色月 tick p50 1007.22 ms / p95 1697.71 ms / p99 1700.27 ms；128 在世高负载 p50 1279.39 ms；生成 p50 58.27 ms）。本次在最终提交上测得上述真实数值（与 D33 记录值同量级，均高于旧 200 ms 暂定值）；月 tick 优化推迟到下一里程碑，并作为**残留风险**记录在 M5 PR 证据中，不是通过门禁失败。

### 2.5 `npm run report:m5:longrun`（150 年三代分布长跑）— 通过（exit 0）

执行命令（JSON `m5-longrun-150y.json`，日志 `m5-longrun-150y.log`）：

```
npm run report:m5:longrun -- --seeds m5-campaign-1,m5-campaign-2,m5-campaign-3 --months 1800 --output artifacts/m5-playtest-2026-12-16/m5-longrun-150y.json
```

真实结果（命令 exit 0；墙钟 10605.9 s（2h 56m 46s）；measuredHead `e548068`；measuredWorktreeClean=false；种子 m5-campaign-1, m5-campaign-2, m5-campaign-3；每种子请求 1800 月 = 150 年；每 12 月注入 1 名真实 `create_birth` 测试出生以维持人口；确定性=true；运行时 v26.12.1/darwin/arm64）：

| 种子 | worldId | 状态（完成月/请求月） | 出生 | 死亡（年龄/战斗） | 寿命分布（月）min/p50/p90/max & 直方图 | 在世/记录 | 生物最大深度/受控代数/受控继任/空缺 | 家族存活 | 家族首领变更（继任/空缺） | 完整历史事件/字节 | 月 tick p50/p95（ms） | invariant/command 错误 | 最终 hash |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `m5-campaign-1` | `world_be595bbdd948` | completed（1800/1800） | 150 | 147（147/0） | 147 样本; min 721.0 / p50 877.0 / p90 978.0 / max 1014.0; under_60y:0, 60_to_70y:35, 70_to_80y:78, 80_to_90y:34, 90y_and_over:0 | 75/222 | 4/4/3/0 | 1/4 | 34（3/31） | 305842/134988762 | 1888.8/2110.4（1800 样本） | 0/0 | `sha256:561e870510c7445e0ff3b918c40fd0ac00756b03255dc2ec8b934ae6c9bf2840` |
| `m5-campaign-2` | `world_571803f39536` | completed（1800/1800） | 150 | 148（148/0） | 148 样本; min 721.0 / p50 870.0 / p90 984.0 / max 1029.0; under_60y:0, 60_to_70y:37, 70_to_80y:81, 80_to_90y:30, 90y_and_over:0 | 74/222 | 4/4/3/0 | 1/4 | 26（3/23） | 304929/134551611 | 1668.7/1696.3（1800 样本） | 0/0 | `sha256:28bcc0ee5c9fb70a643f82b18148e736704fda64aa8015771958d1aa4d436a4b` |
| `m5-campaign-3` | `world_2a2917986756` | completed（1800/1800） | 150 | 150（150/0） | 150 样本; min 720.0 / p50 880.0 / p90 974.0 / max 1065.0; under_60y:0, 60_to_70y:40, 70_to_80y:75, 80_to_90y:35, 90y_and_over:0 | 72/222 | 5/5/4/0 | 1/4 | 23（4/19） | 307873/135920049 | 1664.0/1693.8（1800 样本） | 0/0 | `sha256:7f28c24691d594f85a4c4312b7b00d649482a21de588df432cf5b610acba2501` |

三个固定种子均在真实引擎上完成 1800/1800 月（每种子 150 年），最终完整历史校验（`validateM5LongRunArchive` → `validateM5HistoryAgainstState`，约 30.5–30.8 万条事件）通过；F2 修复前在此处抛出的 `Maximum call stack size exceeded` 未再出现；`commandErrors=0`、`invariantErrors=0`、`status=completed`，exit 0。

跨种子分布：出生 p50 150.0（150..150）；死亡 p50 148.0（147..150）；存活家族 p50 1.0；历史事件 p50 305842.0；历史字节 p50 134988762.0；受控继任 p50 3.0；首领变更 p50 26.0；有效坍缩种子 [无]；invariant 失败种子 [无]；command 失败种子 [无]

### 2.6 默认寿命规则回归与文档检查

- 默认规则回归（日志 `m5-default-lifespan-regression.log`）：

```
npx vitest run tests/unit/m5Sandbox.test.ts --maxWorkers=1 --reporter=verbose
```

结果：**19/19 通过**；其中 3 条默认回归测试明确通过：`keeps the frozen M2 mortalityBands baseline content unchanged`、`matches frozen M2 mortalityHazardBP for every age 0..1500 at lifespanScaleBp 10000`、`pins the approved M2 band boundaries at the default scale`；另有 4 条属性测试（含 `default settings identity for random age and rules`）。证明标准规则（默认 `lifespanScaleBp=10000`）与 M5 实现前冻结 M2 规则等价、未被缩短场景改写。

- 最终文档检查（日志 `m5-docs-check-final.log`）：`npm run docs:check` → 通过（docs:check passed (37 Markdown files, 33 decisions, local links, README scripts)；exit 0）

### 2.7 三代战役 harness 与浏览器截图命令

```
./node_modules/.bin/tsx artifacts/m5-playtest-2026-12-16/campaign-harness.mts --seed m5-campaign-1 --mode standard --profession shinobi-m5:profession-1 --out artifacts/m5-playtest-2026-12-16 --progress <scratch>/campaign-progress-1216 --max-generations 3
./node_modules/.bin/tsx artifacts/m5-playtest-2026-12-16/campaign-harness.mts --seed m5-campaign-2 --mode standard --profession shinobi-m5:profession-2 --out artifacts/m5-playtest-2026-12-16 --progress <scratch>/campaign-progress-1216 --max-generations 3
./node_modules/.bin/tsx artifacts/m5-playtest-2026-12-16/campaign-harness.mts --seed m5-campaign-3 --mode standard --profession shinobi-m5:profession-3 --out artifacts/m5-playtest-2026-12-16 --progress <scratch>/campaign-progress-1216 --max-generations 3
./node_modules/.bin/tsx artifacts/m5-playtest-2026-12-16/campaign-harness.mts --seed m5-short-1 --mode short --profession shinobi-m5:profession-4 --out artifacts/m5-playtest-2026-12-16 --progress <scratch>/campaign-progress-1216 --max-generations 3
CHROME_PATH=".../Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" ./node_modules/.bin/tsx artifacts/m5-playtest-2026-12-16/campaign-browser-shots.mts
```

四个 harness 进程与长跑并行执行（结果见第 4、5 节）；输出 `campaign-<seed>.json`、`campaign-<seed>.md` 及 `campaign-<seed>.log`。浏览器截图脚本 exit 0（墙钟 86.5 s，0 页面错误），输出 `campaign-browser-shots-summary.json` 及 38 张 PNG。

## 3. 自动化浏览器证据（与人工/总监验收分离）

本节只记录自动化 Chromium（headless，Chrome for Testing 159，Playwright-core）与真实引擎 harness 的证据。**这些不是人工试玩，也不是总监验收。**

### 3.1 三代战役协议步骤：预期 vs 实际

| 协议步骤 | 预期 | 实际（自动化） | 结果 |
|---|---|---|---|
| 1 正常入口创建种子世界 | worldId、月 0、revision 0、72/4/6/4/15/4 | 浏览器流程均从正常入口创建：`smoke:m5`（m5-campaign-1，选择起始职业学者 `profession-4`）与 `campaign-browser-shots`（m5-campaign-2 教师 `profession-2` / m5-campaign-3 匠人 `profession-3` / m5-short-1 学者 `profession-4`），worldId 与预期一致，初始 `第 0 月`/rev 0，内容计数 72/4/6/4/15/4，界面显示所选职业；harness 从真实 `createM5World` 同种子生成同一 worldId，并分别以 `profession-1/2/3/4` 选择起始职业（与浏览器为同一 create 契约的独立会话；同种子 worldId 相同但状态不共享） | PASS（自动化） |
| 2 角色/可用动作/禁用原因/桌面+390×844 无溢出 | 可读禁用原因、无水平溢出、关键控件可见 | `smoke:m5` 断言起始职业选择器在桌面/390×844 可见且焦点轮廓可见、忙碌训练禁用原因、接受合约禁用原因、390×844 控件在视口内、无水平溢出；38 张额外浏览器截图脚本对每张图执行 `scrollWidth <= innerWidth` 断言（0 失败），`campaign-browser-shots-summary.json` 记录每步观察 | PASS（自动化） |
| 3 第 1 代：训练、旅行、合约、战斗或避免、关系、教学 | 每动作有事件/月/rev 记录 | `smoke:m5` 浏览器完成全部动作（含自然教学到完成与导师/关系、起始职业学者）；harness 在 m5-campaign-1/2/3 与 m5-short-1 的每一代执行真实 `start_training`、`start_free_travel`、`avoid_conflict`、`start_combat`（切磋）、`create_contract`+`accept_contract`、`start_teaching`，记录事件、月、revision、结算、伤势与关系前后值 | PASS（自动化；合约发行方归属为 staged） |
| 4 第 1 代老化死亡→继承；若家族领导权变更则记录 | 死亡与按规则继承、领导权变更事件 | 三个标准种子第 1 代在标准寿命下于第 628–743 月自然死亡（年龄 892–1007 月），触发 `controlled_character_changed`（reason=succession）与第一忍者集团 `clan_leader_changed`；`smoke:m5`（缩短场景）在第 16 月观察到受控死亡与继任（第1席位持有者→凌风） | PASS（自动化；第 1 代标准死亡来自 harness，非浏览器） |
| 5 第 2 代重复关键动作、死亡/继承、检查点 | 与第 1 代同字段 | harness 第 2 代完成训练/教学/避免/战斗/合约/旅行并自然死亡/继承（见第 4 节） | PASS（自动化；非浏览器） |
| 6 第 3 代重复关键动作至可记录生命阶段；三代 ID/姓名不同 | 三代不同角色与完整继承链 | harness 第 3 代完成动作并自然死亡/继承至第 4 位受控角色；每种子三代受控角色 ID/姓名不同（第1席位持有者 → 凌风/何夕/严霜 等，详见第 4 节） | PASS（自动化；非浏览器） |
| 7 每代/跨代保存→刷新→重开；导出→全新存储→重开 | 状态/历史/健康/合约/关系/家族/沙盒一致 | `smoke:m5` 步骤 3/14/15：保存→刷新→重开与导出(2,161,286 B)→全新分区导入→重开一致；harness 第 1 代早期检查点经真实 `M5EngineService`/IndexedDB 完成保存→读取→重开与导出→全新存储导入→重开，11 项对照（hash/月/rev/受控/关系/导师/健康/合约/家族首领/沙盒/事件序号）全部保持（见第 4 节） | PASS（自动化） |
| 8 历史视图与沙盒设置；设置可配置/持久化并显式标注 | 历史可从完整档案浏览；沙盒变更审计且非标准标注 | `smoke:m5` 步骤 10–12：历史 1,000+ 档案事件分页/筛选/传记、完整档案标注；沙盒 10000→2500、非标准标签“标准规则未被改写”、审计事件与事件流记录，并在重开/导出导入后保持。另 38 张截图覆盖 m5-campaign-2/3 历史视图与标准 10000 沙盒、m5-short-1 非标准 2500 沙盒与历史。 | PASS（自动化） |
| 9 390×844 重复完整动作与保存/重开；无溢出、键盘/焦点 | 移动视口可完成一条完整动作与保存路径 | `smoke:m5` 步骤 2/3/16 在 390×844 完成移动训练、保存/刷新/重开、历史/传记操作，断言控件在 390px 内、`:focus-visible` 2px+ 轮廓、无水平溢出；截图含 `-mobile-390x844.png` | PASS（自动化；视口模拟，非物理触屏） |
| 补充（M5-P-07）同世界第二标签页只读/单写锁 | 第二标签页只读并拒绝写入/导入；第一标签页保持可用 | `smoke:m5` 步骤 17：第二标签页 `data-lock=locked`、只读原因、写/推进/保存/导入按钮禁用并拒绝导入；第一标签页推进 revision 25→26，第二标签页仍 25 且保持只读；`tests/app/m5Lock.test.ts` 覆盖 Web Locks 不可用只读、不同世界独立、释放/重取 | PASS（自动化） |
| 10 汇总报告、截图、未覆盖项、缺陷与命令；提交审查/总监 | 报告与证据齐备，区分人工/总监 | 本报告 + 证据目录 + 分支提交；明确标注人工/总监验收待定（第 9 节） | 证据已产出；人工/总监验收待定 |

### 3.2 截图清单（桌面 1280×900 与移动 390×844，命名 `<world-id>-NN-<step>-desktop.png` / `-mobile-390x844.png`）

- `world_be595bbdd948`（seed `m5-campaign-1`，`smoke:m5`，缩短寿命 2500 的自动化浏览器流程）32 张：`01-fresh-world`、`02-training-mobile`、`03-mobile-save-reopen`、`04-travel`、`05-avoid-conflict`、`06-combat`、`07-teaching-relationships-clan`、`08-staged-contract-import`、`09-contract-accepted`、`10-history-browse-filter`、`11-history-biography`、`12-sandbox-settings`、`13-death-succession`、`14-save-reload-reopen`、`15-export-import-reopen`、`16-mobile-verification`（各 desktop + mobile-390x844）。
- `world_571803f39536`（seed `m5-campaign-2`）16 张：`01-campaign-fresh-world`、`02-campaign-training`、`03-campaign-travel`、`04-campaign-avoid-conflict`、`05-campaign-combat`、`06-campaign-save-reload-reopen`、`07-campaign-history`、`08-campaign-sandbox-standard`（各 desktop + mobile-390x844）。
- `world_2a2917986756`（seed `m5-campaign-3`）16 张：步骤同上（`01..08`）。
- `world_8efec3a50872`（seed `m5-short-1`）6 张：`01-campaign-fresh-world`、`02-campaign-sandbox-2500`、`03-campaign-history`（各 desktop + mobile-390x844）。
- 全部 70 张截图（`smoke:m5` 32 张 + `campaign-browser-shots` 38 张）均为本次在最终提交 `e548068` 上重新生成的真实页面截图（0 错误，未重绘），写入新日期证据目录 `artifacts/m5-playtest-2026-12-16/`；未修改既有 `artifacts/m5-playtest-2026-12-15/`。已知低严重度观察（沿用 M5-22 审查记录）：截图为当前滚动位置的视口截图，个别步骤名与画面区块不完全对应（如 `12-sandbox-settings-desktop` 显示传记/档案区，`07-teaching-relationships-clan-desktop` 显示概览上部）；断言与日志为主要证据。

浏览器观察（`campaign-browser-shots-summary.json`）：m5-campaign-2 起始职业显示“教师”、训练后体术 92 点；m5-campaign-3 起始职业显示“匠人”、训练后体术 109 点（同种子训练随机 XP 差异）；两者战斗均“目标达成”并各有 1 次躯干伤势，保存→刷新→重开保留 `第 4 月`/rev 8，历史档案分别 752 / 753 条且“不可用 0 条”，标准沙盒 10000 标记“（标准）”；m5-short-1 起始职业显示“学者”、沙盒 10000→2500 且标签“（非标准：已改动寿命缩放，标准规则未被改写）”，历史 81 条。所有会话 `errors: []`。

## 4. 三代战役证据（真实 M5 引擎 harness，标准寿命规则）

四个战役由 `campaign-harness.mts` 以真实 M5 引擎原语（`createM5World`、`executeM5Command`、`advanceM5Month` + `M5RunArchiveTracker`，与 `tools/m5-long-run-report.ts` 相同原语）驱动；每个种子独立进程，在 `e548068` 上完整重跑（四个 harness 与 150 年长跑并行执行）：

- 继承人通过真实 `create_birth` 命令创建（UI 无此控件；模板按代选择 `shinobi-m5:character-01/17/41` 以产生不同姓名），继承沿用冻结 M2 排序 `selectPoliticsSuccessionHeir`（亲生子女 tier 0）。
- 合约：先执行真实 `create_contract`，随后把该合约与 `contract_created` 事件的 `issuerCharacterId` 改到另一名在世角色（staged），以便受控角色以非发行方身份执行真实 `accept_contract`；这是公共命令面仅能由受控角色发起的限制，已在每条记录 `stagedIssuer` 披露。
- 每代动作：训练体术→创建继承人→以教师身份完成教学（导师链接/关系变化）→avoid_conflict→sparring 战斗（`start_combat`）→一份目标为当前所在地的合约（接受即完成+结算）与一份远目标合约（受控死亡时失败 `recipient_death` 并结算）→自由旅行→推进真实月份（`interruptionPolicy: 'important-events'`）直到受控角色按标准寿命自然死亡并继承。
- 每代结束运行 `checkM5WorldInvariants` 与 `validateM5HistoryAgainstState`（完整历史严格校验）；第 1 代早期检查点额外执行真实 `M5EngineService` + `openM5SaveStore` 保存/读取/重开/导出/全新存储导入/重开对照。
- 标准寿命规则未作任何修改（`lifespanScaleBp=10000`）。起始职业通过真实 `createM5World` 起始职业选项选择（M5-AC-10）：`m5-campaign-1` → `shinobi-m5:profession-1`（忍者）、`m5-campaign-2` → `profession-2`（教师）、`m5-campaign-3` → `profession-3`（匠人）、`m5-short-1` → `profession-4`（学者）；第 2/3 代继承人为真实 `create_birth` 子女，按冻结契约 `professionId` 为 null。各记录 `notExercised` 如实说明。

<!-- CAMPAIGN-SECTIONS-BEGIN -->
### 种子 `m5-campaign-1`（worldId `world_be595bbdd948`，标准寿命 lifespanScaleBp=10000）

- 记录文件：[`campaign-m5-campaign-1.json`](../artifacts/m5-playtest-2026-12-16/campaign-m5-campaign-1.json)、[`campaign-m5-campaign-1.md`](../artifacts/m5-playtest-2026-12-16/campaign-m5-campaign-1.md)
- 内容清单：{"namedNpcs":72,"clans":4,"settlements":6,"bloodlines":4,"techniques":15,"professions":4}
- 起始检查点：month 0，revision 0，hash `sha256:85db77bf68f8ee863f49dab8bfd185e83fea72993dd50a1e7bef68f5d28858ff`
- 受控角色链：第1代 character_3686696e884b → 第2代 character_10d6b8ca7c47 → 第3代 character_194afb5c685c → 第4代 character_35b81a32704d
- 最终状态：month 1388，revision 1418，hash `sha256:411ef71f1e618c823f2092d17885812c095524638c3182784d99e8c1df81b249`，在世 1/75，完整历史事件 94835，历史字节 43787352
- 运行时：推进 1388 月；引擎 tick 合计 2934470 ms；墙钟 3221270 ms
- 取值校验：checkM5WorldInvariants=通过；validateM5HistoryAgainstState=通过

| 代 | 玩家角色（ID/名称/template） | 起点（月/rev/hash） | 终点（月/rev/hash） | 死亡（月/年龄/原因） | 继承（规则/继承人） | 训练/教学 | 避免冲突 | 战斗 | 合约 | 旅行 | 家族领导权变更 | 保存/导出往返 | 档案校验 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 第1席位持有者（character_3686696e884b，shinobi-m3:character-holder-s1，出生月 -264） | 0/0/`85db77bf68f8` | 628/638/`a89037e47520` | 第 628 月 · 年龄 892 月（约 74.33 岁）· 原因 age | 第1席位持有者 → 凌风（character_10d6b8ca7c47，继承时年龄 627 月，succession） | 体术 → 凌风，4 月完成=true | avoid_conflict 成功（邹沉） | sparring vs 凌风，outcome=objective_failed，轮次=4，伤势事件=2 | g1-contract-complete: accept=true → completed+settled；g1-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 19 | 通过（1389322 字节，sha256 8aade0140937…） | 通过 |
| 2 | 凌风（character_10d6b8ca7c47，shinobi-m5:character-01，出生月 1） | 628/638/`a89037e47520` | 872/892/`00009171f721` | 第 872 月 · 年龄 871 月（约 72.58 岁）· 原因 age | 凌风 → 何夕（character_194afb5c685c，继承时年龄 243 月，succession） | 体术 → 何夕，4 月完成=true | avoid_conflict 成功（凌风） | sparring vs 何夕，outcome=objective_failed，轮次=4，伤势事件=2 | g2-contract-complete: accept=true → completed+settled；g2-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 15 | 本代未运行 | 通过 |
| 3 | 何夕（character_194afb5c685c，shinobi-m5:character-17，出生月 629） | 872/892/`00009171f721` | 1388/1418/`411ef71f1e61` | 第 1388 月 · 年龄 759 月（约 63.25 岁）· 原因 age | 何夕 → 严霜（character_35b81a32704d，继承时年龄 515 月，succession） | 体术 → 严霜，4 月完成=true | avoid_conflict 成功（严霜） | sparring vs 严霜，outcome=objective_succeeded，轮次=6，伤势事件=2 | g3-contract-complete: accept=true → completed+settled；g3-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 2 | 本代未运行 | 通过 |

- 第 1 代职业/血脉：职业=忍者；血脉=无（null）
- 第 1 代检查点：generation-1-start:month=0,rev=0,hash=85db77bf68f8；generation-1-after-training:month=1,rev=2,hash=cb36f83463dc；generation-1-after-teaching:month=5,rev=8,hash=ada7e6b81057；generation-1-after-combat:month=5,rev=10,hash=9673494ec79a；generation-1-after-contracts:month=5,rev=14,hash=a053b55c0f2a；generation-1-after-travel:month=7,rev=17,hash=b1c74a541172；generation-1-end:month=628,rev=638,hash=a89037e47520；generation-1-succession:month=628,rev=638,hash=a89037e47520
- 第 1 代截图：`world_be595bbdd948-01-fresh-world-desktop.png`、`world_be595bbdd948-01-fresh-world-mobile-390x844.png`、`world_be595bbdd948-02-training-mobile-desktop.png`、`world_be595bbdd948-02-training-mobile-mobile-390x844.png`、`world_be595bbdd948-03-mobile-save-reopen-desktop.png`、`world_be595bbdd948-03-mobile-save-reopen-mobile-390x844.png`、`world_be595bbdd948-04-travel-desktop.png`、`world_be595bbdd948-04-travel-mobile-390x844.png`、`world_be595bbdd948-05-avoid-conflict-desktop.png`、`world_be595bbdd948-05-avoid-conflict-mobile-390x844.png`、`world_be595bbdd948-06-combat-desktop.png`、`world_be595bbdd948-06-combat-mobile-390x844.png`、`world_be595bbdd948-07-teaching-relationships-clan-desktop.png`、`world_be595bbdd948-07-teaching-relationships-clan-mobile-390x844.png`、`world_be595bbdd948-08-staged-contract-import-desktop.png`、`world_be595bbdd948-08-staged-contract-import-mobile-390x844.png`、`world_be595bbdd948-09-contract-accepted-desktop.png`、`world_be595bbdd948-09-contract-accepted-mobile-390x844.png`、`world_be595bbdd948-10-history-browse-filter-desktop.png`、`world_be595bbdd948-10-history-browse-filter-mobile-390x844.png`、`world_be595bbdd948-11-history-biography-desktop.png`、`world_be595bbdd948-11-history-biography-mobile-390x844.png`、`world_be595bbdd948-12-sandbox-settings-desktop.png`、`world_be595bbdd948-12-sandbox-settings-mobile-390x844.png`、`world_be595bbdd948-13-death-succession-desktop.png`、`world_be595bbdd948-13-death-succession-mobile-390x844.png`、`world_be595bbdd948-14-save-reload-reopen-desktop.png`、`world_be595bbdd948-14-save-reload-reopen-mobile-390x844.png`、`world_be595bbdd948-15-export-import-reopen-desktop.png`、`world_be595bbdd948-15-export-import-reopen-mobile-390x844.png`、`world_be595bbdd948-16-mobile-verification-desktop.png`、`world_be595bbdd948-16-mobile-verification-mobile-390x844.png`。第 1 代有浏览器截屏（独立浏览器会话，同 seed/worldId；smoke:m5 为缩短寿命浏览器流程，其余为引擎 harness 状态记录）。
- 第 1 代未覆盖/说明：profession acquisition/progression: generation 1 controlled character was created with selected starting profession shinobi-m5:profession-1 (M5-AC-10); no M5 command or UI assigns or changes a profession after creation (content-only metadata)；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character
- 第 2 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 2 代检查点：generation-2-start:month=628,rev=638,hash=a89037e47520；generation-2-after-training:month=629,rev=640,hash=d0d6a262706b；generation-2-after-teaching:month=633,rev=646,hash=ac2c8c09e64b；generation-2-after-combat:month=633,rev=648,hash=a016b4beef40；generation-2-after-contracts:month=633,rev=652,hash=84c40a66b1fa；generation-2-after-travel:month=635,rev=655,hash=70ae5ad74557；generation-2-end:month=872,rev=892,hash=00009171f721；generation-2-succession:month=872,rev=892,hash=00009171f721
- 第 2 代截图：无（见说明）。浏览器截图覆盖种子第 1 代早期检查点（同一 seed 的独立浏览器会话，世界 ID 相同但状态与引擎 harness 战役不共享）；第 2/3 代状态由引擎 harness 记录（月份/revision/hash 见检查点），未在浏览器中重放，原因：M5 UI 没有 create_birth/create_contract 控件，且第 2/3 代完整历史档案超过 8 MiB 便携导出/导入上限（M5-P-04）；死亡/继承界面证据见 smoke:m5 的 13-death-succession 截图。
- 第 2 代未覆盖/说明：profession selection/acquisition: generation 2 controlled character is an heir born in-world with professionId null (frozen contract: newborn professionId null); no M5 command or UI assigns or changes a profession after creation；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character；save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)
- 第 3 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 3 代检查点：generation-3-start:month=872,rev=892,hash=00009171f721；generation-3-after-training:month=873,rev=894,hash=c49453687b54；generation-3-after-teaching:month=877,rev=900,hash=9e795a5fc4a8；generation-3-after-combat:month=877,rev=902,hash=f89fb218259c；generation-3-after-contracts:month=877,rev=906,hash=230af52e3082；generation-3-after-travel:month=879,rev=909,hash=295a91eb1ee4；generation-3-end:month=1388,rev=1418,hash=411ef71f1e61；generation-3-succession:month=1388,rev=1418,hash=411ef71f1e61
- 第 3 代截图：无（见说明）。浏览器截图覆盖种子第 1 代早期检查点（同一 seed 的独立浏览器会话，世界 ID 相同但状态与引擎 harness 战役不共享）；第 2/3 代状态由引擎 harness 记录（月份/revision/hash 见检查点），未在浏览器中重放，原因：M5 UI 没有 create_birth/create_contract 控件，且第 2/3 代完整历史档案超过 8 MiB 便携导出/导入上限（M5-P-04）；死亡/继承界面证据见 smoke:m5 的 13-death-succession 截图。
- 第 3 代未覆盖/说明：profession selection/acquisition: generation 3 controlled character is an heir born in-world with professionId null (frozen contract: newborn professionId null); no M5 command or UI assigns or changes a profession after creation；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character；save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)
- 家族领导权变更事件总数（该种子全历史）：34
- 受控角色担任首领家族的继任事件：第628月 第一忍者集团 第1席位持有者→凌风（succession）；第872月 第一忍者集团 凌风→何夕（succession）；第1388月 第一忍者集团 何夕→严霜（succession）

### 种子 `m5-campaign-2`（worldId `world_571803f39536`，标准寿命 lifespanScaleBp=10000）

- 记录文件：[`campaign-m5-campaign-2.json`](../artifacts/m5-playtest-2026-12-16/campaign-m5-campaign-2.json)、[`campaign-m5-campaign-2.md`](../artifacts/m5-playtest-2026-12-16/campaign-m5-campaign-2.md)
- 内容清单：{"namedNpcs":72,"clans":4,"settlements":6,"bloodlines":4,"techniques":15,"professions":4}
- 起始检查点：month 0，revision 0，hash `sha256:f79cd2f459d96a985cbee0317ecd9462ff46cf6e5177b77849ab1ce8379f4868`
- 受控角色链：第1代 character_6a83729a3572 → 第2代 character_3fb89701a778 → 第3代 character_137696421d7e → 第4代 character_739a305b3772
- 最终状态：month 1622，revision 1653，hash `sha256:08cc685d51869518eebf1ae2d183cbfcc457bc3934dd17f31d08bf27787e8751`，在世 1/75，完整历史事件 95210，历史字节 44520315
- 运行时：推进 1622 月；引擎 tick 合计 3431822 ms；墙钟 3716459 ms
- 取值校验：checkM5WorldInvariants=通过；validateM5HistoryAgainstState=通过

| 代 | 玩家角色（ID/名称/template） | 起点（月/rev/hash） | 终点（月/rev/hash） | 死亡（月/年龄/原因） | 继承（规则/继承人） | 训练/教学 | 避免冲突 | 战斗 | 合约 | 旅行 | 家族领导权变更 | 保存/导出往返 | 档案校验 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 第1席位持有者（character_6a83729a3572，shinobi-m3:character-holder-s1，出生月 -264） | 0/0/`f79cd2f459d9` | 743/754/`91b2a3a88ba6` | 第 743 月 · 年龄 1007 月（约 83.92 岁）· 原因 age | 第1席位持有者 → 凌风（character_3fb89701a778，继承时年龄 741 月，succession） | 体术 → 凌风，4 月完成=true | avoid_conflict 成功（凌风） | sparring vs 凌风，outcome=objective_succeeded，轮次=4，伤势事件=2 | g1-contract-complete: accept=true → completed+settled；g1-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 23 | 通过（1543942 字节，sha256 decdea9435ee…） | 通过 |
| 2 | 凌风（character_3fb89701a778，shinobi-m5:character-01，出生月 2） | 743/754/`91b2a3a88ba6` | 854/875/`512b1b67ec33` | 第 854 月 · 年龄 852 月（约 71 岁）· 原因 age | 凌风 → 何夕（character_137696421d7e，继承时年龄 110 月，succession） | 体术 → 何夕，4 月完成=true | avoid_conflict 成功（何夕） | sparring vs 何夕，outcome=objective_failed，轮次=4，伤势事件=2 | g2-contract-complete: accept=true → completed+settled；g2-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 3 | 本代未运行 | 通过 |
| 3 | 何夕（character_137696421d7e，shinobi-m5:character-17，出生月 744） | 854/875/`512b1b67ec33` | 1622/1653/`08cc685d5186` | 第 1622 月 · 年龄 878 月（约 73.17 岁）· 原因 age | 何夕 → 严霜（character_739a305b3772，继承时年龄 698 月，succession） | 体术 → 严霜，4 月完成=true | avoid_conflict 成功（严霜） | sparring vs 严霜，outcome=objective_succeeded，轮次=4，伤势事件=2 | g3-contract-complete: accept=true → completed+settled；g3-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 2 | 本代未运行 | 通过 |

- 第 1 代职业/血脉：职业=教师；血脉=无（null）
- 第 1 代检查点：generation-1-start:month=0,rev=0,hash=f79cd2f459d9；generation-1-after-training:month=2,rev=4,hash=90d227d73029；generation-1-after-teaching:month=6,rev=10,hash=edef02b762d2；generation-1-after-combat:month=6,rev=12,hash=fe74f0754a6a；generation-1-after-contracts:month=6,rev=16,hash=c6fee9a56622；generation-1-after-travel:month=8,rev=19,hash=ff7394438ccd；generation-1-end:month=743,rev=754,hash=91b2a3a88ba6；generation-1-succession:month=743,rev=754,hash=91b2a3a88ba6
- 第 1 代截图：`world_571803f39536-01-campaign-fresh-world-desktop.png`、`world_571803f39536-01-campaign-fresh-world-mobile-390x844.png`、`world_571803f39536-02-campaign-training-desktop.png`、`world_571803f39536-02-campaign-training-mobile-390x844.png`、`world_571803f39536-03-campaign-travel-desktop.png`、`world_571803f39536-03-campaign-travel-mobile-390x844.png`、`world_571803f39536-04-campaign-avoid-conflict-desktop.png`、`world_571803f39536-04-campaign-avoid-conflict-mobile-390x844.png`、`world_571803f39536-05-campaign-combat-desktop.png`、`world_571803f39536-05-campaign-combat-mobile-390x844.png`、`world_571803f39536-06-campaign-save-reload-reopen-desktop.png`、`world_571803f39536-06-campaign-save-reload-reopen-mobile-390x844.png`、`world_571803f39536-07-campaign-history-desktop.png`、`world_571803f39536-07-campaign-history-mobile-390x844.png`、`world_571803f39536-08-campaign-sandbox-standard-desktop.png`、`world_571803f39536-08-campaign-sandbox-standard-mobile-390x844.png`。第 1 代有浏览器截屏（独立浏览器会话，同 seed/worldId；smoke:m5 为缩短寿命浏览器流程，其余为引擎 harness 状态记录）。
- 第 1 代未覆盖/说明：profession acquisition/progression: generation 1 controlled character was created with selected starting profession shinobi-m5:profession-2 (M5-AC-10); no M5 command or UI assigns or changes a profession after creation (content-only metadata)；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character
- 第 2 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 2 代检查点：generation-2-start:month=743,rev=754,hash=91b2a3a88ba6；generation-2-after-training:month=744,rev=756,hash=9d3212fbc2f1；generation-2-after-teaching:month=748,rev=762,hash=19b1ee931447；generation-2-after-combat:month=748,rev=764,hash=dd814eab3036；generation-2-after-contracts:month=748,rev=768,hash=18a8c19b51ef；generation-2-after-travel:month=750,rev=771,hash=a447b02cf5f4；generation-2-end:month=854,rev=875,hash=512b1b67ec33；generation-2-succession:month=854,rev=875,hash=512b1b67ec33
- 第 2 代截图：无（见说明）。浏览器截图覆盖种子第 1 代早期检查点（同一 seed 的独立浏览器会话，世界 ID 相同但状态与引擎 harness 战役不共享）；第 2/3 代状态由引擎 harness 记录（月份/revision/hash 见检查点），未在浏览器中重放，原因：M5 UI 没有 create_birth/create_contract 控件，且第 2/3 代完整历史档案超过 8 MiB 便携导出/导入上限（M5-P-04）；死亡/继承界面证据见 smoke:m5 的 13-death-succession 截图。
- 第 2 代未覆盖/说明：profession selection/acquisition: generation 2 controlled character is an heir born in-world with professionId null (frozen contract: newborn professionId null); no M5 command or UI assigns or changes a profession after creation；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character；save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)
- 第 3 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 3 代检查点：generation-3-start:month=854,rev=875,hash=512b1b67ec33；generation-3-after-training:month=855,rev=877,hash=169098f41cac；generation-3-after-teaching:month=928,rev=952,hash=ad225cfa9b02；generation-3-after-combat:month=928,rev=954,hash=844b9a0db8be；generation-3-after-contracts:month=928,rev=958,hash=f21fdbfcfcc1；generation-3-after-travel:month=930,rev=961,hash=7bc34363ff72；generation-3-end:month=1622,rev=1653,hash=08cc685d5186；generation-3-succession:month=1622,rev=1653,hash=08cc685d5186
- 第 3 代截图：无（见说明）。浏览器截图覆盖种子第 1 代早期检查点（同一 seed 的独立浏览器会话，世界 ID 相同但状态与引擎 harness 战役不共享）；第 2/3 代状态由引擎 harness 记录（月份/revision/hash 见检查点），未在浏览器中重放，原因：M5 UI 没有 create_birth/create_contract 控件，且第 2/3 代完整历史档案超过 8 MiB 便携导出/导入上限（M5-P-04）；死亡/继承界面证据见 smoke:m5 的 13-death-succession 截图。
- 第 3 代未覆盖/说明：profession selection/acquisition: generation 3 controlled character is an heir born in-world with professionId null (frozen contract: newborn professionId null); no M5 command or UI assigns or changes a profession after creation；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character；save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)
- 家族领导权变更事件总数（该种子全历史）：26
- 受控角色担任首领家族的继任事件：第743月 第一忍者集团 第1席位持有者→凌风（succession）；第854月 第一忍者集团 凌风→何夕（succession）；第1622月 第一忍者集团 何夕→严霜（succession）

### 种子 `m5-campaign-3`（worldId `world_2a2917986756`，标准寿命 lifespanScaleBp=10000）

- 记录文件：[`campaign-m5-campaign-3.json`](../artifacts/m5-playtest-2026-12-16/campaign-m5-campaign-3.json)、[`campaign-m5-campaign-3.md`](../artifacts/m5-playtest-2026-12-16/campaign-m5-campaign-3.md)
- 内容清单：{"namedNpcs":72,"clans":4,"settlements":6,"bloodlines":4,"techniques":15,"professions":4}
- 起始检查点：month 0，revision 0，hash `sha256:01be36cef886645b96ca38696617a24d7af40ded1f3c6a69b062fcb1baff13b3`
- 受控角色链：第1代 character_8031d2bc2f06 → 第2代 character_632138bdadaf → 第3代 character_b20e09bdcdaa → 第4代 character_8c5545af5c93
- 最终状态：month 1656，revision 1686，hash `sha256:99d014f2c82e2c2018a2b716513acc1cda1f808cddea7b76063cd4496a0185f9`，在世 1/75，完整历史事件 95998，历史字节 44941898
- 运行时：推进 1656 月；引擎 tick 合计 3489408 ms；墙钟 3763405 ms
- 取值校验：checkM5WorldInvariants=通过；validateM5HistoryAgainstState=通过

| 代 | 玩家角色（ID/名称/template） | 起点（月/rev/hash） | 终点（月/rev/hash） | 死亡（月/年龄/原因） | 继承（规则/继承人） | 训练/教学 | 避免冲突 | 战斗 | 合约 | 旅行 | 家族领导权变更 | 保存/导出往返 | 档案校验 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 第1席位持有者（character_8031d2bc2f06，shinobi-m3:character-holder-s1，出生月 -264） | 0/0/`01be36cef886` | 689/699/`53c0c5c218aa` | 第 689 月 · 年龄 953 月（约 79.42 岁）· 原因 age | 第1席位持有者 → 凌风（character_632138bdadaf，继承时年龄 688 月，succession） | 体术 → 凌风，3 月完成=true | avoid_conflict 成功（严霜） | sparring vs 严霜，outcome=objective_succeeded，轮次=4，伤势事件=2 | g1-contract-complete: accept=true → completed+settled；g1-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 19 | 通过（1227738 字节，sha256 8c3e827fdc51…） | 通过 |
| 2 | 凌风（character_632138bdadaf，shinobi-m5:character-01，出生月 1） | 689/699/`53c0c5c218aa` | 863/883/`56b096591647` | 第 863 月 · 年龄 862 月（约 71.83 岁）· 原因 age | 凌风 → 何夕（character_b20e09bdcdaa，继承时年龄 173 月，succession） | 体术 → 何夕，3 月完成=true | avoid_conflict 成功（凌风） | sparring vs 何夕，outcome=objective_succeeded，轮次=5，伤势事件=2 | g2-contract-complete: accept=true → completed+settled；g2-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 3 | 本代未运行 | 通过 |
| 3 | 何夕（character_b20e09bdcdaa，shinobi-m5:character-17，出生月 690） | 863/883/`56b096591647` | 1656/1686/`99d014f2c82e` | 第 1656 月 · 年龄 966 月（约 80.5 岁）· 原因 age | 何夕 → 严霜（character_8c5545af5c93，继承时年龄 786 月，succession） | 体术 → 严霜，3 月完成=true | avoid_conflict 成功（严霜） | sparring vs 严霜，outcome=objective_failed，轮次=4，伤势事件=2 | g3-contract-complete: accept=true → completed+settled；g3-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 2 | 本代未运行 | 通过 |

- 第 1 代职业/血脉：职业=匠人；血脉=无（null）
- 第 1 代检查点：generation-1-start:month=0,rev=0,hash=01be36cef886；generation-1-after-training:month=1,rev=2,hash=9fd6eeb3e01b；generation-1-after-teaching:month=4,rev=7,hash=fc44207a5901；generation-1-after-combat:month=4,rev=9,hash=cf9ad46e8788；generation-1-after-contracts:month=4,rev=13,hash=1643dfc1f47c；generation-1-after-travel:month=6,rev=16,hash=b188563e5b58；generation-1-end:month=689,rev=699,hash=53c0c5c218aa；generation-1-succession:month=689,rev=699,hash=53c0c5c218aa
- 第 1 代截图：`world_2a2917986756-01-campaign-fresh-world-desktop.png`、`world_2a2917986756-01-campaign-fresh-world-mobile-390x844.png`、`world_2a2917986756-02-campaign-training-desktop.png`、`world_2a2917986756-02-campaign-training-mobile-390x844.png`、`world_2a2917986756-03-campaign-travel-desktop.png`、`world_2a2917986756-03-campaign-travel-mobile-390x844.png`、`world_2a2917986756-04-campaign-avoid-conflict-desktop.png`、`world_2a2917986756-04-campaign-avoid-conflict-mobile-390x844.png`、`world_2a2917986756-05-campaign-combat-desktop.png`、`world_2a2917986756-05-campaign-combat-mobile-390x844.png`、`world_2a2917986756-06-campaign-save-reload-reopen-desktop.png`、`world_2a2917986756-06-campaign-save-reload-reopen-mobile-390x844.png`、`world_2a2917986756-07-campaign-history-desktop.png`、`world_2a2917986756-07-campaign-history-mobile-390x844.png`、`world_2a2917986756-08-campaign-sandbox-standard-desktop.png`、`world_2a2917986756-08-campaign-sandbox-standard-mobile-390x844.png`。第 1 代有浏览器截屏（独立浏览器会话，同 seed/worldId；smoke:m5 为缩短寿命浏览器流程，其余为引擎 harness 状态记录）。
- 第 1 代未覆盖/说明：profession acquisition/progression: generation 1 controlled character was created with selected starting profession shinobi-m5:profession-3 (M5-AC-10); no M5 command or UI assigns or changes a profession after creation (content-only metadata)；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character
- 第 2 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 2 代检查点：generation-2-start:month=689,rev=699,hash=53c0c5c218aa；generation-2-after-training:month=690,rev=701,hash=bcc48bdcbcb4；generation-2-after-teaching:month=693,rev=706,hash=41802e375f27；generation-2-after-combat:month=693,rev=708,hash=354468756889；generation-2-after-contracts:month=693,rev=712,hash=6f5ca5249601；generation-2-after-travel:month=695,rev=715,hash=c67b194ba135；generation-2-end:month=863,rev=883,hash=56b096591647；generation-2-succession:month=863,rev=883,hash=56b096591647
- 第 2 代截图：无（见说明）。浏览器截图覆盖种子第 1 代早期检查点（同一 seed 的独立浏览器会话，世界 ID 相同但状态与引擎 harness 战役不共享）；第 2/3 代状态由引擎 harness 记录（月份/revision/hash 见检查点），未在浏览器中重放，原因：M5 UI 没有 create_birth/create_contract 控件，且第 2/3 代完整历史档案超过 8 MiB 便携导出/导入上限（M5-P-04）；死亡/继承界面证据见 smoke:m5 的 13-death-succession 截图。
- 第 2 代未覆盖/说明：profession selection/acquisition: generation 2 controlled character is an heir born in-world with professionId null (frozen contract: newborn professionId null); no M5 command or UI assigns or changes a profession after creation；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character；save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)
- 第 3 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 3 代检查点：generation-3-start:month=863,rev=883,hash=56b096591647；generation-3-after-training:month=864,rev=885,hash=e1cc0f5ca1fe；generation-3-after-teaching:month=873,rev=896,hash=7b0e0fc79144；generation-3-after-combat:month=873,rev=898,hash=631698b9b6f9；generation-3-after-contracts:month=873,rev=902,hash=e535aea39e1f；generation-3-after-travel:month=875,rev=905,hash=46917439257c；generation-3-end:month=1656,rev=1686,hash=99d014f2c82e；generation-3-succession:month=1656,rev=1686,hash=99d014f2c82e
- 第 3 代截图：无（见说明）。浏览器截图覆盖种子第 1 代早期检查点（同一 seed 的独立浏览器会话，世界 ID 相同但状态与引擎 harness 战役不共享）；第 2/3 代状态由引擎 harness 记录（月份/revision/hash 见检查点），未在浏览器中重放，原因：M5 UI 没有 create_birth/create_contract 控件，且第 2/3 代完整历史档案超过 8 MiB 便携导出/导入上限（M5-P-04）；死亡/继承界面证据见 smoke:m5 的 13-death-succession 截图。
- 第 3 代未覆盖/说明：profession selection/acquisition: generation 3 controlled character is an heir born in-world with professionId null (frozen contract: newborn professionId null); no M5 command or UI assigns or changes a profession after creation；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character；save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)
- 家族领导权变更事件总数（该种子全历史）：22
- 受控角色担任首领家族的继任事件：第689月 第一忍者集团 第1席位持有者→凌风（succession）；第863月 第一忍者集团 凌风→何夕（succession）；第1656月 第一忍者集团 何夕→严霜（succession）

### 种子 `m5-short-1`（worldId `world_8efec3a50872`，缩短场景 lifespanScaleBp=2500）

- 记录文件：[`campaign-m5-short-1.json`](../artifacts/m5-playtest-2026-12-16/campaign-m5-short-1.json)、[`campaign-m5-short-1.md`](../artifacts/m5-playtest-2026-12-16/campaign-m5-short-1.md)
- 内容清单：{"namedNpcs":72,"clans":4,"settlements":6,"bloodlines":4,"techniques":15,"professions":4}
- 起始检查点：month 0，revision 1，hash `sha256:f6932a6813eff3a07df453729060fe98cacae7e18306d3020d22ab7896272c4f`
- 受控角色链：第1代 character_5cd3e9220752 → 第2代 character_d45969b4ad96 → 第3代 character_e601e0235940 → 第4代 character_1394c4031604
- 最终状态：month 455，revision 480，hash `sha256:3f6e93a3b0f7c6f50aa8a0499a94188daef5d40cfcc7503792f767c7f8f7669c`，在世 1/75，完整历史事件 6783，历史字节 4010917
- 运行时：推进 455 月；引擎 tick 合计 1083510 ms；墙钟 1191267 ms
- 取值校验：checkM5WorldInvariants=通过；validateM5HistoryAgainstState=通过

| 代 | 玩家角色（ID/名称/template） | 起点（月/rev/hash） | 终点（月/rev/hash） | 死亡（月/年龄/原因） | 继承（规则/继承人） | 训练/教学 | 避免冲突 | 战斗 | 合约 | 旅行 | 家族领导权变更 | 保存/导出往返 | 档案校验 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 第1席位持有者（character_5cd3e9220752，shinobi-m3:character-holder-s1，出生月 -264） | 0/1/`f6932a6813ef` | 6/11/`00df5ef0d2e6` | 第 6 月 · 年龄 270 月（约 22.5 岁）· 原因 age | 第1席位持有者 → 凌风（character_d45969b4ad96，继承时年龄 4 月，succession） | 体术 → 凌风，4 月完成=true | 未执行 | 未执行（NO_COLOCATED_IDLE_OPPONENT） |  | 未执行 | 3 | 通过（1087631 字节，sha256 0f92195b2514…） | 通过 |
| 2 | 凌风（character_d45969b4ad96，shinobi-m5:character-01，出生月 2） | 6/11/`00df5ef0d2e6` | 260/275/`53ad04abba94` | 第 260 月 · 年龄 258 月（约 21.5 岁）· 原因 age | 凌风 → 何夕（character_e601e0235940，继承时年龄 78 月，succession） | 体术 → 何夕，4 月完成=true | avoid_conflict 成功（何夕） | sparring vs 何夕，outcome=objective_failed，轮次=5，伤势事件=2 | g2-contract-complete: accept=true → completed+settled；g2-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 13 | 本代未运行 | 通过 |
| 3 | 何夕（character_e601e0235940，shinobi-m5:character-17，出生月 182） | 260/275/`53ad04abba94` | 455/480/`3f6e93a3b0f7` | 第 455 月 · 年龄 273 月（约 22.75 岁）· 原因 age | 何夕 → 严霜（character_1394c4031604，继承时年龄 93 月，succession） | 体术 → 严霜，4 月完成=true | avoid_conflict 成功（严霜） | sparring vs 严霜，outcome=objective_failed，轮次=5，伤势事件=2 | g3-contract-complete: accept=true → completed+settled；g3-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 2 | 本代未运行 | 通过 |

- 第 1 代职业/血脉：职业=学者；血脉=无（null）
- 第 1 代检查点：generation-1-start:month=0,rev=1,hash=f6932a6813ef；generation-1-after-training:month=2,rev=5,hash=0dd2aab53505；generation-1-after-combat:month=6,rev=11,hash=00df5ef0d2e6；generation-1-after-contracts:month=6,rev=11,hash=00df5ef0d2e6；generation-1-after-teaching:month=6,rev=11,hash=00df5ef0d2e6；generation-1-after-travel:month=6,rev=11,hash=00df5ef0d2e6；generation-1-end:month=6,rev=11,hash=00df5ef0d2e6；generation-1-succession:month=6,rev=11,hash=00df5ef0d2e6
- 第 1 代截图：`world_8efec3a50872-01-campaign-fresh-world-desktop.png`、`world_8efec3a50872-01-campaign-fresh-world-mobile-390x844.png`、`world_8efec3a50872-02-campaign-sandbox-2500-desktop.png`、`world_8efec3a50872-02-campaign-sandbox-2500-mobile-390x844.png`、`world_8efec3a50872-03-campaign-history-desktop.png`、`world_8efec3a50872-03-campaign-history-mobile-390x844.png`。第 1 代有浏览器截屏（独立浏览器会话，同 seed/worldId；smoke:m5 为缩短寿命浏览器流程，其余为引擎 harness 状态记录）。
- 第 1 代未覆盖/说明：avoid_conflict not exercised: no co-located opponent was available；combat not exercised: no idle co-located opponent became available；contracts not exercised in generation 1: controlled character died before contract actions；travel not exercised in generation 1: CONTROLLED_DIED；profession acquisition/progression: generation 1 controlled character was created with selected starting profession shinobi-m5:profession-4 (M5-AC-10); no M5 command or UI assigns or changes a profession after creation (content-only metadata)；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character
- 第 2 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 2 代检查点：generation-2-start:month=6,rev=11,hash=00df5ef0d2e6；generation-2-after-training:month=7,rev=13,hash=57468e9582ed；generation-2-after-teaching:month=186,rev=194,hash=71b08ec1d1d6；generation-2-after-combat:month=186,rev=196,hash=f4a1bd7f6cce；generation-2-after-contracts:month=186,rev=200,hash=d497e6aa7969；generation-2-after-travel:month=188,rev=203,hash=2489de651328；generation-2-end:month=260,rev=275,hash=53ad04abba94；generation-2-succession:month=260,rev=275,hash=53ad04abba94
- 第 2 代截图：无（见说明）。浏览器截图覆盖种子第 1 代早期检查点（同一 seed 的独立浏览器会话，世界 ID 相同但状态与引擎 harness 战役不共享）；第 2/3 代状态由引擎 harness 记录（月份/revision/hash 见检查点），未在浏览器中重放，原因：M5 UI 没有 create_birth/create_contract 控件，且第 2/3 代完整历史档案超过 8 MiB 便携导出/导入上限（M5-P-04）；死亡/继承界面证据见 smoke:m5 的 13-death-succession 截图。
- 第 2 代未覆盖/说明：profession selection/acquisition: generation 2 controlled character is an heir born in-world with professionId null (frozen contract: newborn professionId null); no M5 command or UI assigns or changes a profession after creation；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character；save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)
- 第 3 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 3 代检查点：generation-3-start:month=260,rev=275,hash=53ad04abba94；generation-3-after-training:month=261,rev=277,hash=8cdca531d598；generation-3-after-teaching:month=366,rev=384,hash=e0c6ba612053；generation-3-after-combat:month=366,rev=386,hash=166573dca5f9；generation-3-after-contracts:month=366,rev=390,hash=bdfc6cb9391e；generation-3-after-travel:month=368,rev=393,hash=c36678c5eac0；generation-3-end:month=455,rev=480,hash=3f6e93a3b0f7；generation-3-succession:month=455,rev=480,hash=3f6e93a3b0f7
- 第 3 代截图：无（见说明）。浏览器截图覆盖种子第 1 代早期检查点（同一 seed 的独立浏览器会话，世界 ID 相同但状态与引擎 harness 战役不共享）；第 2/3 代状态由引擎 harness 记录（月份/revision/hash 见检查点），未在浏览器中重放，原因：M5 UI 没有 create_birth/create_contract 控件，且第 2/3 代完整历史档案超过 8 MiB 便携导出/导入上限（M5-P-04）；死亡/继承界面证据见 smoke:m5 的 13-death-succession 截图。
- 第 3 代未覆盖/说明：profession selection/acquisition: generation 3 controlled character is an heir born in-world with professionId null (frozen contract: newborn professionId null); no M5 command or UI assigns or changes a profession after creation；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character；save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)
- 家族领导权变更事件总数（该种子全历史）：16
- 受控角色担任首领家族的继任事件：第6月 第一忍者集团 第1席位持有者→凌风（succession）；第260月 第一忍者集团 凌风→何夕（succession）；第455月 第一忍者集团 何夕→严霜（succession）

## 跨种子不同历史比较

| 比较项 | `m5-campaign-1` | `m5-campaign-2` | `m5-campaign-3` |
|---|---|---|---|
| 起点（月/rev/hash） | 0/0/`85db77bf68f8` | 0/0/`f79cd2f459d9` | 0/0/`01be36cef886` |
| 第 1 代（角色 · 出生月 · 死亡月/年龄/原因） | 第1席位持有者 character_3686696e884b · 生-264 · 死628/892月/age | 第1席位持有者 character_6a83729a3572 · 生-264 · 死743/1007月/age | 第1席位持有者 character_8031d2bc2f06 · 生-264 · 死689/953月/age |
| 第 2 代（角色 · 出生月 · 继承月/年龄 · 死亡月/年龄） | 凌风 character_10d6b8ca7c47 · 生1 · 继628/243 · 死872/871月 | 凌风 character_3fb89701a778 · 生2 · 继743/110 · 死854/852月 | 凌风 character_632138bdadaf · 生1 · 继689/173 · 死863/862月 |
| 第 3 代（角色 · 出生月 · 继承月/年龄 · 死亡或阶段） | 何夕 character_194afb5c685c · 生629 · 继872 · 死1388/759月 | 何夕 character_137696421d7e · 生744 · 继854 · 死1622/878月 | 何夕 character_b20e09bdcdaa · 生690 · 继863 · 死1656/966月 |
| 受控链 | character_3686696e884b → character_10d6b8ca7c47 → character_194afb5c685c → character_35b81a32704d | character_6a83729a3572 → character_3fb89701a778 → character_137696421d7e → character_739a305b3772 | character_8031d2bc2f06 → character_632138bdadaf → character_b20e09bdcdaa → character_8c5545af5c93 |
| 最终继承后的受控角色 | 严霜（character_35b81a32704d） | 严霜（character_739a305b3772） | 严霜（character_8c5545af5c93） |
| 最终（月/rev/hash/在世/历史事件数/字节） | 1388/1418/`411ef71f1e61`/1/94835/43787352 | 1622/1653/`08cc685d5186`/1/95210/44520315 | 1656/1686/`99d014f2c82e`/1/95998/44941898 |
| 全历史死亡数与死因分布 | 74（{"age":74}） | 74（{"age":74}） | 74（{"age":74}） |
| 家族领导权变更次数 | 34 | 26 | 22 |
| 受控家族（第一忍者集团）首领继任路径 | 628:第1席位持有者→凌风；872:凌风→何夕；1388:何夕→严霜 | 743:第1席位持有者→凌风；854:凌风→何夕；1622:何夕→严霜 | 689:第1席位持有者→凌风；863:凌风→何夕；1656:何夕→严霜 |
| 合约终态事件数（含 NPC） | 12 | 12 | 12 |
| 受控角色合约结果（逐代） | completed,failed(recipient_death)；completed,failed(recipient_death)；completed,failed(recipient_death) | completed,failed(recipient_death)；completed,failed(recipient_death)；completed,failed(recipient_death) | completed,failed(recipient_death)；completed,failed(recipient_death)；completed,failed(recipient_death) |
| 战斗结果与伤势事件（逐代） | objective_failed/4回合/2伤；objective_failed/4回合/2伤；objective_succeeded/6回合/2伤 | objective_succeeded/4回合/2伤；objective_failed/4回合/2伤；objective_succeeded/4回合/2伤 | objective_succeeded/4回合/2伤；objective_succeeded/5回合/2伤；objective_failed/4回合/2伤 |
| 教学完成/导师链接/关系边（最终） | 教学完成 是/是/是；导师链接 3；完成教学 3；关系边 6 | 教学完成 是/是/是；导师链接 3；完成教学 3；关系边 6 | 教学完成 是/是/是；导师链接 3；完成教学 3；关系边 6 |
| 家族存续（最终在世活跃成员数） | 第一忍者集团:1，第二忍者集团:0，青岚一族:0，赤羽一族:0 | 第一忍者集团:1，第二忍者集团:0，青岚一族:0，赤羽一族:0 | 第一忍者集团:1，第二忍者集团:0，青岚一族:0，赤羽一族:0 |
| 检查点哈希（逐代起点/终点） | 85db77bf68f8→a89037e47520；a89037e47520→00009171f721；00009171f721→411ef71f1e61 | f79cd2f459d9→91b2a3a88ba6；91b2a3a88ba6→512b1b67ec33；512b1b67ec33→08cc685d5186 | 01be36cef886→53c0c5c218aa；53c0c5c218aa→56b096591647；56b096591647→99d014f2c82e |

<!-- CAMPAIGN-SECTIONS-END -->


## 5. 缩短测试场景 `m5-short-1`

| 项目 | 值 |
|---|---|
| 种子/worldId | `m5-short-1` / `world_8efec3a50872` |
| 设置名 | `sandbox.lifespanScaleBp`（契约字段 `lifespanScaleBp`） |
| 标准值 | `10000`（默认标准寿命规则） |
| 缩短值 | `2500`（`M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP`） |
| 批准来源 | DECISIONS.md `D25`（沙盒设置原则：默认等规则、显式记录干预）+ M5-11 冻结的 `DATA_SCHEMA.md` M5 沙盒契约（`lifespanScaleBp` 1000..10000、默认 10000、阈值按 floor(maxAgeMonthsExclusive × bp / 10000) 缩放、仅经 `set_sandbox_settings` 且必须审计） |
| 变更方式 | 真实命令 `set_sandbox_settings`（actingCharacterId=受控角色，10000→2500）；产生 `sandbox_settings_changed` 事件；标准寿命规则/默认死亡率未被改写 |
| 默认规则回归 | `npx vitest run tests/unit/m5Sandbox.test.ts --maxWorkers=1 --reporter=verbose` → 19/19 通过（含 3 条冻结 M2 默认回归与 `default settings identity` 属性）；日志 `m5-default-lifespan-regression.log` |
| 浏览器界面证据 | `world_8efec3a50872-02-campaign-sandbox-2500-desktop.png` / `-mobile-390x844.png`：显示“2500 基点（非标准：已改动寿命缩放，标准规则未被改写）”、非标准原因与审计变更记录 |

缩短场景执行结果（`campaign-m5-short-1.json` / `.md`，`e548068` 重跑；起始职业 `shinobi-m5:profession-4` 学者）：

- 模式：short；起点月 0、revision 0，创建后经真实 `set_sandbox_settings` 变为 revision 1（沙盒 2500）；最终 month 455、revision 480、hash `sha256:3f6e93a3b0f7c6f50aa8a0499a94188daef5d40cfcc7503792f767c7f8f7669c`；受控链与逐代记录见第 4 节对应小节。
- 覆盖动作：训练（第 1 代为达到教师 100 XP 阈值做了额外训练月，第 2 代正式训练 1 月）、真实 `create_birth`、教学、avoid_conflict、sparring 战斗、两份合约（完成 + 死亡失败结算）、自由旅行、真实老化死亡、受控继承（三代受控角色 ID/姓名不同：第1席位持有者 → 凌风 → 何夕 → 严霜）、家族领导权变更、保存/读取/重开/导出/全新存储导入/重开往返（第 1 代早期检查点，沙盒设置包含在 11 项对照中）、完整历史校验。
- **第 1 代未覆盖**：第 1 代在完成教学的同一月（第 6 月、年龄 270 月）自然死亡；死亡保护跳过了该代后续 avoid_conflict、start_combat、合约与旅行（JSON `notExercised` 与占位拒绝码已记录；未被计入通过）。avoid_conflict、战斗、两份合约与旅行由第 2、3 代覆盖（见上表）。
- 未覆盖/差异：由于缩短规则下新生儿需满 180 月才可成为父母，第 2、3 代在继承后等待至 180 月再创建下一代（真实推进月份，`parentAgeWaitMonths` 记录）；缩短场景不替代标准场景（标准场景为 `m5-campaign-1/2/3`）；第 2/3 代状态未在浏览器重放（原因同第 4 节截图说明）；`m5-short-1` 的浏览器截图仅截取第 0 月新建/沙盒设置/历史视图（未在浏览器中等到死亡，避免无继承人观察者回退）。
- 默认寿命规则回归输出证明标准配置未改（见上）；`smoke:m5` 另在 `m5-campaign-1` 上演示了 2500 缩短设置的死亡/继承界面流程（与标准场景分开，不替代标准验收）。

## 6. 历史视图、沙盒设置、家族领导权与单写锁证据

- 历史视图：`smoke:m5` 步骤 10–11 从完整档案加载（非仅滚动窗口）、最新优先分页、事件类型筛选（`conflict_avoided` 仅返回避免冲突事件）、人物传记（出生/死亡/亲子/关系/训练教学/合约/战斗/家族领导权/继承/档案计数核对）。F4 取景刷新后的截图 `world_be595bbdd948-10-history-browse-filter-{desktop,mobile-390x844}.png`（历史视图（客观档案）/ 档案保留：共 911 条 / 匹配 1 条（档案共 911 条）/ 档案事件表 row 535 第 3 月 避免冲突 · 第1席位持有者 避免了与 许宁 的冲突（河畔渡口）；步骤 10 只筛 `conflict_avoided`，多行未筛选结果表见 `world_be595bbdd948-16-mobile-verification-*` rows #1088…#1081 与战役历史截图）与 `world_be595bbdd948-11-history-biography-{desktop,mobile-390x844}.png`（人物传记 / 人物：第1席位持有者 / 状态：在世 / 出生月份：-264 / 人物档案事件 26 条（完整档案共 911 条）/ 分类计数核对一致）实际显示历史结果表与人物传记；headed 自动化脚本试玩截图 `artifacts/m5-manual-playtest-2026-12-16/world_be595bbdd948-05-history-biography-{desktop,mobile-390x844}.png` 显示人物：白羽 / 状态：在世 / 出生月份：-282 / 人物档案事件 12 条（完整档案共 904 条）/ 分类计数核对：1 条分类 + 11 条其他 = 12 条。`m5-campaign-2/3` 与 `m5-short-1` 的浏览器截图分别显示完整档案页（`world_571803f39536-07-campaign-history-*` 匹配 752 条 rows 752..741、`world_2a2917986756-07-campaign-history-*` 匹配 753 条 rows 753..741、`world_8efec3a50872-03-campaign-history-*` 匹配 81 条 row 81；不可用 0 条，见 `campaign-browser-shots-summary.json`）。详细可见字符串与限制见第 12.3 节 F4。
- 沙盒设置：`smoke:m5` 步骤 12（10000→2500，非标准标注、审计事件、事件流）与 `m5-short-1` 浏览器截图；默认 10000 视图见 `world_571803f39536/2a2917986756-08-campaign-sandbox-standard-*`；刷新/导出导入后保持由 smoke 步骤 14/15 与 harness 往返（11 项含 `sandbox`）验证。
- 家族领导权变更（M5-AC-23）：`smoke:m5` 观察到第一忍者集团 `第1席位持有者 → 凌风（继任）` 与青岚一族 `朱槿 → 无（空缺）`、`无 → 尤溪（空缺）`（第 15–16 月，见 `m5-smoke-m5.log` 的 `death.leadershipHistory`）；三个标准种子 harness 家族领导权变更事件数：m5-campaign-1:34 / m5-campaign-2:26 / m5-campaign-3:22 条 `clan_leader_changed`（含受控家族继承 `第一忍者集团` 的继任与 NPC 家族首领死亡导致的继任/空缺）；事件与月份、旧/新首领 ID/名称见各 `campaign-*.json`。不需建村。
- 同世界第二标签页只读/单写锁（M5-P-07，F4）：`smoke:m5` 步骤 17 在真实浏览器 Web Locks 下验证同世界第二标签页 `data-lock=locked`、只读原因、写入/推进/保存/导入控件禁用并拒绝导入（revision 25→25），第一标签页保持 lock owner 并推进 25→26；`tests/app/m5Lock.test.ts`（全量 Vitest 通过）覆盖 Web Locks 不可用只读、不同世界独立锁、释放与重新取得、命令/保存/导入守卫；分支/fork 属 M8，不适用。
- 起始职业选择（M5-AC-10，F3）：`smoke:m5` 步骤 1 从默认“无（默认）”+ 4 个职业选项中选择 `shinobi-m5:profession-4`（学者），受控角色面板显示“职业 学者”，保存/刷新/重开与导出导入后保持；`campaign-browser-shots` 在 m5-campaign-2 选择教师、m5-campaign-3 选择匠人、m5-short-1 选择学者并显示职业；三代 harness 第 1 代分别选择忍者/教师/匠人/学者（覆盖全部 4 个初始职业），第 2/3 代继承人为 null（冻结契约）。`tests/unit/m5Profession.test.ts`、`tests/integration/m5Profession.test.ts`、`tests/workers/m5Client.test.ts`、`tests/app/m5Ui.test.ts` 覆盖 4 职业、默认 null 字节等价与拒绝非法值（全量 Vitest 通过）。

## 7. 已解决阻塞项、残余未验证项与已知缺陷（含严重度）

严重度：**高** = 阻碍验收/缺失的验收项；**中** = 证据覆盖有限或需要 staged 条件；**低** = 观察项/文档/体验。

### 7.1 前两次尝试阻塞项（均已由合并的修复卡解决，并在 `e548068` 重跑验证）

1. **已解决 — 完整 `npm run check` 失败于 `smoke:m4` 键盘选择**：F1（`c36aa10`，仅 `tools/m4-browser-smoke.mts`）保留原键盘路径、选项唯一性/焦点断言与最终 `inputValue()` 断言，在 macOS Chromium 关闭的 `<select>` 不响应键盘后使用受守卫的 `selectOption` 回退。重跑 `npm run check` 通过，`smoke:m4` 全步骤 PASS（见 2.1）。
2. **已解决 — `report:m5:longrun` 最终完整历史校验栈溢出**：F2（`f9e322e`，`src/persistence/m5Archive.ts` 迭代最大值扫描）修复约 30.5 万事件上 `Maximum call stack size exceeded`。重跑 150 年 3 种子长跑 exit 0，`completed=3/3`，invariant/command 错误 0（见 2.5）。
3. **已解决 — M5-AC-10 起始职业选择缺失**：F3（`ad31473`）在正常入口创建 M5 世界时提供 4 个初始职业选择（默认无、字节等价）；重跑 `smoke:m5` 选择并持久化学者，单元/集成/UI 测试覆盖全部 4 职业（见 2.2、第 6 节）。
4. **已解决 — M5-P-07 M5 多标签单写锁已接入**：F4（`cd7cfd7`）在 M5 正常入口复用 `createWorldLock(navigator.locks)`；重跑 `smoke:m5` 步骤 17 与 `tests/app/m5Lock.test.ts` 验证（见 2.2、第 6 节）。
5. **已决定 — 性能暂定目标**：D33（`4d67b71`，2026-12-15 HST）取消 200 ms 月 tick 暂定目标，以实测基线为准，优化推迟到下一里程碑并作为残留风险记录（见 2.4）。
6. **已解决 — docsInventory fixture 32→33**：第二次尝试在 `b41c89c` 上发现 `npx vitest run tests/tools/docsInventory.test.ts` 确定性失败（`DECISIONS.md: expected 33 unique decision rows, found 32`）；F5 `e548068` 更新 `tests/tools/docsInventory.test.ts` fixture 行数与断言为 33；最终 `npm run check` 通过（见 2.1）。

### 7.2 残余未验证项与已知限制

1. **中 — 继承人创建仍依赖 staged 条件；合约接受已由创世 NPC 合约修复**：M5 UI 仍无 `create_birth` 控件；战役 harness 用真实 `create_birth` 创建继承人，`smoke:m5` 步骤 13 的继承人仍经同源便携存档导入（仅补 `create_birth`，不再创建或改写合约）。合约方面，按已批准的设计（`src/simulation/core/m5GenesisOffer.ts`），正常创建的新 M5 世界在创建时由非受控官职 NPC 发行 1 份 `reach_province` 合约（奖励 1 货币、期限第 12 月、经现有 `contract_created`/`public_command` 入档）；`smoke:m5` 步骤 8–9 在无导入、无发行方改写的新鲜世界上经正常 UI 接受该合约。持续性 NPC 发约仍不在范围内；harness 第 2/3 代及第 1 代额外完成合约仍以真实 `create_contract` 并将发行方归属 staged 到 NPC（逐条披露）。
2. **中 — 第 2/3 代战役状态未在浏览器重放截图**：标准三代战役在真实引擎 harness 中完成并记录月份/revision/hash/事件；浏览器截图仅覆盖各 seed 第 1 代早期检查点（`m5-campaign-1` 另含缩短场景死亡/继承截图）。完整历史在约第 70–100 月后超过 8 MiB 便携导出/导入上限（M5-P-04 设计拒绝），且 UI 无 birth/contract 控件，无法把后期状态经正常 UI 导入浏览器。
3. **中 — 性能残留风险（D33）**：实测月 tick p50 ≈ 0.98–2.3 s（本次基线 72 在世 36 样本 p50 1026.74 ms / p95 1723.91 ms；128 在世高负载 p50 1225.52 ms；150 年长跑历史增长后更高）；D33 已以实测基线取代 200 ms 暂定目标并将优化推迟到下一里程碑。该优化债务作为 M5 PR 的残留风险记录，不是缺陷或门禁失败。
4. **中 — 浏览器/设备覆盖**：所有浏览器证据为 headless Chromium（Chrome for Testing 159；主机无系统 Chrome/Edge，需 `CHROME_PATH`）。Firefox/Safari、物理触屏、屏幕阅读器、缓存后离线未验证（M1 已接受的历史缺口未被 M5 关闭）；键盘验证为 `:focus-visible` 外观 + 定位/聚焦（`locator.focus()`）而非完整 Tab 遍历；`smoke:m5` 移动为 390×844 视口切换，无触屏/移动 UA 模拟。
5. **中 — 取消推进未在真实浏览器执行**：M5 UI 有取消按钮并在真实服务的 fake-DOM 测试中覆盖取消/恢复（`tests/app/m5Ui.test.ts`），`smoke:browser` 覆盖 M2 取消；`smoke:m5` 未点击取消按钮（重要事件中断/死亡暂停已覆盖）。worker/client 取消由 `tests/workers` 覆盖。
6. **低 — 战役记录中的职业/血脉限制**：第 1 代受控角色通过真实起始职业选择设为 `profession-1/2/3/4` 之一（忍者/教师/匠人/学者，4 个职业在 4 个种子中全部覆盖）；第 2/3 代继承人为真实 `create_birth` 子女，按冻结契约 `professionId=null`（M5 无职业进阶/获得命令）。受控角色为冻结 M3 持有者（`bloodlineId=null`），单亲 `create_birth` 继承人血脉继承为 null（4 条血脉存在于世界内容与 NPC 模板中；起始职业选择由 smoke、浏览器截图与 harness 覆盖）。逐代记录如实记录。
7. **低 — 新鲜世界历史含 bootstrap 迁移行**：正常入口新建世界的完整档案开头包含私有 M4 bootstrap 前缀（两条 `world_upgraded` 迁移标记，来源世界为 bootstrap 派生 ID），历史视图/事件流显示为“世界升级 · 来源世界 … 已迁移”，为 M5-16 已披露的冻结约定，不影响功能。
8. **低 — 教学记忆未在战役 JSON 单独计数**：战役记录包含完成教学、导师/学生链接与关系边前后值；教学产生的记忆由全量 Vitest 的 M2 教育回归测试覆盖，战役快照未列 `state.memories`。
9. **低 — 既有 M4 验收边界未被重新声明**：自然 fresh-world 3v3、1,169/1,200 事件包络可证明性仍未证明（M4 已接受缺口），M5 证据不改变该状态。
10. **低 — 截图/工具观察**：见 3.2 的视口截图与步骤名对应说明；`smoke:m5` 中有一处 `mobileHistory` 断言由 M5-22 审查标为结构上恒真（实际操作由内部 `waitForFunction` 验证）；不影响本次通过结论。
11. **中（历史，不影响本次结论）— 前两次尝试**：首次失败日志与第二次 `docsInventory` 失败证据保留在旧目录 `artifacts/m5-playtest-2026-12-15/`（历史，不修改），不代表最终提交；本目录（`2026-12-16`）为 `e548068` 最终重跑结果。

## 8. 阻塞项与上报

**无未解决阻塞项。** 首次与第二次尝试上报的阻塞（`npm run check` / `smoke:m4`、longrun 栈溢出、M5-AC-10、M5-P-07、D33 性能重定基线、`docsInventory` fixture 32→33）已按总监决定由 F1–F5 与 D33 解决并合并；本次在 `e548068` 上重跑全部验证通过（见 7.1 与第 2 节）。无新增需上报的产品缺陷。

## 9. 人工/总监试玩验收（人工试玩未发生）

**当前状态（2026-12-17 更新）：人工试玩（M5-T-18）未发生，也未声称发生；本报告不构成人工或总监接受。** 门 ① headed `smoke:m5` = PASS（2026-12-17，head `7da24b6`，19/19 步、525/525 断言、0 失败、0 pageErrors、`observed.environment.headless: false`）；门 ② 独立 reviewer 真实浏览器 UI QA（卡 `t_34375a38`）= 功能 PASS，附两项已披露工具限制（其中仅一项仍未满足：Chromium/CDP 非 Firefox/Camoufox；`computer_use` 桌面窗口截图原锁屏未取得，已由补测 2026-12-17 06:46 HST 的 `cua-desktop-window-app.png` 满足 item 12）；门 ③ Claude `pr-playtest-review` 重跑与 architect checkpoint PR 审查仍待完成。M5 检查点接受由 **architect checkpoint PR 审查 + v2 机械门禁** 决定（过渡期手工 `npm run check` + `gh pr checks` 全绿，标注「手工」），总监只接收已完成产品（2026-12-16 委托；见“Checkpoint 门 ①/② 证据（2026-12-17，head 7da24b6 / 证据 commit b140788）”节）。

- 本文件与证据目录记录的是自动化引擎 harness、自动化 Chromium 浏览器与独立 reviewer 真实浏览器 QA 的结果，不能替代 `TESTING.md` Playability 行要求的人工战役证据；人工试玩（M5-T-18）未发生，按 2026-12-16 委托由 architect checkpoint 审查裁决。
- 人工复核若进行，建议按 `docs/M5_TEST_PLAN.md`“手动三代战役步骤协议”第 1–10 步复核，重点核对：真实可见浏览器中的三代标准寿命运行（含非 staged 的 UI 合约/继承限制）、390×844 移动交互、起始职业选择、历史视图/沙盒设置、多标签只读锁、导出导入，以及第 7.2 节残余未验证项与 D33 残留性能风险。
- 自动化通过与 architect checkpoint PR 审查通过是分开的环节；本报告不构成 M5 接受，也不启动 M6。
- 2026-12-16 M5-91F1-C 之后的 headed 浏览器复测（见第 11 节）验证了受控角色死亡后弟子继承与面板/事件流刷新；该复测仍为自动化脚本证据，人工/总监验收状态不变（待定）。
- 2026-12-16 M5-91R 状态行：总监指令（经 Manager 在 PR #5 comment `issuecomment-7794473608` 转达）已由本卡记录——确认 D33、F7 收紧判定、F2/F3 不记为总监接受的缺口（需 ① headed `smoke:m5`、② reviewer 真实浏览器 UI QA（含经 UI 到达弟子继承第 1 代→第 2 代与 390×844 移动截图）、③ 新 SHA 上重跑 Claude 计划试玩审查；最终放行前 ①②③ 完成）。**人工/总监试玩验收仍未发生，M5-T-18 仍为未验证；自动化、脚本与 headed/浏览器证据均不等于人工/总监验收，M5 尚未被接受**（F1/F4/F5/F7/F8 修复证据见第 12 节）。
- 2026-12-17 状态更新：门 ① headed `smoke:m5` 已完成 = PASS（head `7da24b6`，19/19 步、525/525 断言、0 失败、0 pageErrors、`headless: false`；证据 `artifacts/m5-qa-2026-12-17/headed-smoke/SUMMARY.md` + 36 张 PNG）；门 ② 独立 reviewer 真实浏览器 UI QA（卡 `t_34375a38`）已完成 = 功能 PASS，附两项披露限制（其中仅一项仍未满足：CDP/Chromium 非 Firefox/Camoufox；`computer_use` 桌面窗口截图原锁屏未取得，已由补测 2026-12-17 06:46 HST 的 `cua-desktop-window-app.png` 满足 item 12）与次要观察（证据 `artifacts/m5-qa-2026-12-17/reviewer-browser/qa-report.md` + 38 张 PNG + 2 个快照 JSON；详见“Checkpoint 门 ①/② 证据”节）；门 ③ Claude 重跑与 architect checkpoint PR 审查仍待完成。人工/总监本人试玩（M5-T-18）未发生、未声称发生；按 2026-12-16 委托，M5 检查点接受由 architect checkpoint PR 审查 + v2 机械门禁决定，总监只接收已完成产品。上文 2026-12-16 记录中的「待定」为当时状态，保留为历史。

## 10. 复现与证据索引

- 证据目录：`artifacts/m5-playtest-2026-12-16/`
  - 检查/回归日志：`m5-full-check-final.log`（最终通过）、`m5-full-check.log`（最终树首次通过）、`m5-smoke-m5.log`、`m5-smoke-browser-regression.log`、`m5-default-lifespan-regression.log`、`m5-docs-check-final.log`
  - 性能/长跑：`m5-performance-baseline.json` + `.log`、`m5-longrun-150y.json` + `.log`
  - 战役记录：`campaign-m5-campaign-1/2/3.json` + `.md`、`campaign-m5-short-1.json` + `.md`、`campaign-comparison-summary.json`、`campaign-browser-shots-summary.json`、`campaign-m5-*.log`
  - 复现脚本：`campaign-harness.mts`、`campaign-browser-shots.mts`
  - 截图：70 张 `<world-id>-NN-<step>-desktop.png` / `-mobile-390x844.png`（本目录新生成，未修改既有 `artifacts/m5-playtest-2026-12-15/`）
- 计划与门槛：`docs/M5_TEST_PLAN.md`（2026-12-16 记录结果节）、`STATUS.md`、`CHANGELOG.md`。
- 历史证据目录（前两次尝试，保留不改）：`artifacts/m5-playtest-2026-12-15/`。

## 11. 2026-12-16 M5-91F1-C：F1 受控角色继承修复与复测证据

**范围与决定**：总监已决定「让弟子/继承人可继承」，本卡实现既有契约（`GAME_DESIGN.md:18`、`docs/M3_DESIGN.md` §`controlled_character_changed`、`DATA_SCHEMA.md:126`、M5-AC-19 / M5-AC-01），未改寿命、死亡、教学或内容规则，未新增出生控件。被测基线 `327b2dc`，分支 `wt/t_f25d9303`（提交 SHA 见交接元数据）。本轮仍是自动化/headed 脚本证据，**人工/总监验收仍待定**。

### 11.1 F1 根因（Step 0 真实复现，基线 `327b2dc`）

- 复现：全新 `m5-campaign-1`（`world_be595bbdd948`，职业 学者），训练→教苏晴（`character_1f4c426d57e8`）第 6 月完成，第 6 月 `set_sandbox_settings lifespanScaleBp 2500`；苏晴在第 7 月去世，受控 `character_3686696e884b` 在第 16 月去世。死亡月事件顺序为 `character_died evt_0001qh/qi` → `controlled_character_changed evt_0001qm {previousCharacterId: character_3686696e884b, nextCharacterId: null, reason: 'succession'}`；`politics.controlledCharacterId = null`、`focusCharacterId = null`、无亲缘记录、`selectPoliticsSuccessionHeir` 返回 null（35 名无关系在世角色）；进入观察者模式。
- 分类：**(b) 同期死亡重叠**（原默认弟子苏晴先于受控角色死亡）**+ 引擎缺陷**（战斗死亡路径 `applyDeath` 静默清空 focus/controlled；月度路径先发 `legacy_focus_changed` 后发 `controlled_character_changed`；focus 未镜像受控继承人）**+ 检查器/UI 缺口**（`succession` 仅返回 `children`，面板只显示「暂无可继承的子女。」，看不到弟子层级；纯 UI 无出生入口）。
- 正路径核对：同一复现中若受控角色在弟子仍存活时死亡（第 7 月强制死亡），原引擎在月度路径已能由 `resolvePoliticsMonth` 把 `controlledCharacterId` 转给苏晴，但事件顺序为 `legacy_focus_changed` 再 `controlled_character_changed`，且 focus 走 M2 的 `selectSuccessor` 而非同一 M3 继承人；`start_combat` 的 `ordersByCharacterId` 仅允许友方（`Orders may only cover allies`），对手无法 `finish` 受控角色；hp=0 的 strike 只钳制不产生 `character_died`。

### 11.2 修复内容

- `src/simulation/politics/succession.ts`：新增 `rankPoliticsSuccessionHeirs` 有序候选导出（同一冻结比较器；tier: descendant > blood > social > disciple；distance → birthMonthIndex → 稳定 ID），`selectPoliticsSuccessionHeir` 返回其首位或 null。
- `src/simulation/core/m5Engine.ts`：月度/战斗死亡路径统一复用 `selectPoliticsSuccessionHeir`，排除同月死亡者（`dyingCharacterIds` / `affectedCharacterIds`）；同一提交月份写入 `politics.controlledCharacterId` 与 focus，`controlled_character_changed` 在 `character_died` 之后、`legacy_focus_changed` 之前恰好一次（budgetClass `politics_monthly`，无新事件类型/无 schema 改动）；`applyDeath` 不再静默清空 focus/controlled；无继承人时 `nextCharacterId: null`、focus reason `no_eligible_heir`。
- `src/simulation/characters/monthly.ts`：`afterCharacterDied` 增加可选、默认关闭的 focus 继承人覆盖返回；M2/M3/M4 调用方不返回对象时完全沿用原 `selectSuccessor`（冻结 streams 不变）。
- `src/workers/m5Protocol.ts` / `m5EngineService.ts`：`character_inspector.succession.successors` 增加有序候选（charId、tier、distance、`wouldInherit` 仅首位为 true），含 `completedTeachings` 弟子（与 mentorLink 是否存在无关）。
- `src/app/m5View.ts` / `localization.ts`：「继承与控制」面板新增 `data-testid="m5-successor-ranking"` 行：`继承顺位：1. 马遥（弟子，首选继承人）` 等，含 后代/血亲/社会子女/弟子 标签，无候选显示「暂无合格继承人：在世后代、血亲、社会子女与已完成教学的弟子中无人可继承。」；保留子女行与 `noChildren`。

### 11.3 测试与真实失败/通过记录

- 新增/更新测试：`tests/unit/m5Succession.test.ts`（月度属性 32 runs seed `20261217`、战斗 focus 属性 24 runs seed `20261218`、确定性、F1 聚焦回归 + 无继承人回归，全部 30 s 超时）；`tests/unit/politics/politicsMonthly.test.ts`（有序候选导出与首位选择）；`tests/workers/m5EngineService.test.ts`（真实教学产生 `completedTeachings` 后检查器 successors 排序/弟子/`wouldInherit` 与受控死亡后 world_summary/roster 切换）；`tests/app/m5Ui.test.ts`（successor ranking 标签/首选/无继承人原因与死亡面板刷新）。
- 先红后绿真实记录（stash `src` 改动回基线 `327b2dc` 后运行：`npx vitest run tests/unit/m5Succession.test.ts tests/unit/politics/politicsMonthly.test.ts tests/workers/m5EngineService.test.ts tests/app/m5Ui.test.ts --maxWorkers=1 -t "exports the full ordered|ordered eligible successors|ranked eligible successors|playtest F1|property:|repeats the same"`，日志在 coder scratch `pre_fix_evidence.log`）：`Test Files 4 failed (4)`、`Tests 7 failed | 1 passed | 39 skipped (47)`，31.74 s：
  - `m5Ui.test.ts`：等待 `m5-successor-ranking`（含首选继承人）超时失败（该字段/UI 在基线不存在）。
  - `m5EngineService.test.ts`：`inspector.succession.successors` 为 `undefined`，期望 3 项（descendant/social/disciple）。
  - `m5Succession.test.ts`：F1 回归 `expected 8 to be greater than 12`（`legacy_focus_changed` 在控制事件之前）；无继承人回归 `expected 8 to be greater than 11`；月度属性在 `["descendants",0,"controlled",0,0]` 失败同序断言；战斗属性在 `["dying-opponent",false,0]` 失败（期望 1 个 focus 事件得 0，基线 `applyDeath` 静默清空）。
  - `politicsMonthly.test.ts`：`rankPoliticsSuccessionHeirs is not a function`（基线未导出）。
  - 已在基线通过的测试明确说明：`repeats the same controlled death deterministically for the same state and seed` 在基线即通过（确定性行为原本成立，本测试保护新增继承路径）；新增断言为新继承/focus/顺序/检查器/UI，不是该确定性断言。
- 修复后精确合并命令：`npx vitest run tests/unit/m5Succession.test.ts tests/unit/politics tests/workers/m5EngineService.test.ts tests/app/m5Ui.test.ts tests/app/m5Localization.test.ts tests/integration/m5Engine.test.ts tests/integration/m5Determinism.test.ts --maxWorkers=1` → **12 个文件 / 115 个测试通过**（202.44 s）。`m5Succession.test.ts` 中所有新增测试均显式设置 30 s 超时（属性 32/24 runs，其他均非默认 5 s）；无近 5 s 默认超时的新增测试。
- `CHROME_PATH=".../Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run check` → **exit 0**：`docs:check` 通过（37 Markdown / 33 decisions / local links / README scripts）；`typecheck` 通过（无诊断）；`lint` 通过（无诊断）；Vitest **101 文件 / 1176 测试全部通过**（470.91 s）；`build` 146 模块通过（既有非阻塞 chunk 警告 `index-UdayNiOV.js` 957.95 kB、`m5Worker-QO-P372h.js` 655.24 kB 已记录）；`smoke:headless` 四项 PASS；`smoke:m4` 全部通过（fresh duel、reload/reopen、natural 2v2、hostile duel/squad、imported 3v3）。

### 11.4 浏览器 smoke 与 headed 手动试玩证据

- `npm run smoke:m5`（扩展步骤 18–19，纯 UI 自然世界，无 staged import / 无 `create_birth`）：
  - 在正常 UI 教学中从候选列表选择 **马遥**（`character_598e37c5b4e2`，`马遥（在世）`），第 5 月完成教学；未削弱既有 staged create_birth 继承人与合约步骤 8–16。
  - 步骤 18：`m5-successor-ranking` 断言含 `弟子`、`首选继承人`、`马遥`；截图前将 `[data-testid="m5-successor-ranking"]` 滚动进视口，桌面/移动画面均显示 `继承与控制` 与 `继承顺位：1. 马遥（弟子，首选继承人）`；截图 `world_be595bbdd948-18-pure-ui-successor-ranking-{desktop,mobile-390x844}.png`。
  - 步骤 19：自然推进至受控死亡（`CONTROLLED_CHARACTER_DIED`）→ 新受控 `马遥`；`m5-character-name` = 马遥；事件流含 `受控角色变更` 与 `控制角色变更：第1席位持有者 → 马遥`；`m5-successor-ranking` 更新为 `暂无合格继承人...`；继承人执行训练动作成功；截图前将 `m5-events` 滚动到顶部，画面显示 `#… 角色死亡`（第1席位持有者）与 `#… 受控角色变更`（控制角色变更：第1席位持有者 → 马遥）；截图 `world_be595bbdd948-19-pure-ui-death-succession-{desktop,mobile-390x844}.png`；0 pageErrors；桌面/手机无水平溢出。
  - `CHROME_PATH="/Users/panyeung/.hermes/tools/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run smoke:m5` → **exit 0，19/19 步、523/523 断言 PASS、0 失败、0 pageErrors**，36 张桌面/390×844 截图；staged 路径摘要 month 6 / revision 15（步骤 17 第一标签页 15→16、第二标签页 15→15），纯 UI 步骤 19 `deathMonth=16`、`stagedImportUsed=false`、`createBirthUsed=false`、`heirAction=train:taijutsu`；完整输出保存在 `artifacts/m5-playtest-2026-12-16/m5-smoke-m5.log`（本次复跑使用主机现有 Chrome for Testing 158.0.8127.88，headless 默认）。
- 复测 headed playtest（`artifacts/m5-manual-playtest-2026-12-16/`，20 张 1280×900 + 390×844 截图，`playtest-steps.jsonl`/`playtest-summary.json`/`playtest-report.md` 已刷新；复测日志时间 2026-12-17T03:35–03:37Z，真实 Chrome for Testing 158.0.8127.88 headed，`http://127.0.0.1:4183/` 为本次 `vite preview` 端口因主机 4173 已被旧进程占用）：
  - 教学完成第 5 月：`inheritLine` 显示 `继承顺位：1. 马遥（弟子，首选继承人）`；第 5 月沙盒 `10000 → 2500`（非标准标注/审计）。
  - 第 6 月推进 1 个月即暂停 `CONTROLLED_CHARACTER_DIED`（已完成 1/1 月，`cmd_6944d84749c0`，rev 12）；事件 `#1070 角色死亡` 后 `#1071 受控角色变更 · 控制角色变更：第1席位持有者 → 马遥`；新受控 = `马遥`（`m5-summary-controlled` 与 `m5-character-name` 一致）。
  - 继承后面板 `m5-successor-ranking` = `暂无合格继承人：在世后代、血亲、社会子女与已完成教学的弟子中无人可继承。`；保存 rev 13；继承人 `马遥` 执行训练（`成功：已开始训练：体术。`，活动 `训练 体术 1/1 月`）；历史视图档案 1,078 条刷新；`errors=[]`。
  - 截图已滚动到对应证据元素：08 滚动 `m5-successor-ranking`（桌面/移动均显示 `继承与控制` 与 `继承顺位：1. 马遥（弟子，首选继承人）`）；09 滚动 `m5-events` 顶部（显示 `#1070 角色死亡` 与 `#1071 受控角色变更`）；10 滚动 `m5-character-activity`（显示 `当前活动 训练 体术 剩余 1/1 个月`）。
  - 说明：默认首选弟子苏晴在缩寿下第 7 月死亡（原 F1 复现），故本次从正常 UI 候选列表选择马遥；马遥在第 5 月战斗记录中有躯干受伤但存活，属真实运行限制，未伪造。

### 11.5 F2 / F3 复测现状（仍为缺口，未修复）

- **F2**（界面逐月推进成本）：本次单次 UI「推进 1 月」耗时：第 1 月 1.6 s、第 2 月 2.9 s、第 3 月 4.3 s、第 4 月 5.9 s、第 5 月 7.5 s、第 6 月（死亡暂停）9.1 s；与旧记录同量级且仍随档案增长（`M5EngineService.advanceNow` 每月完整状态 + 全历史落盘）。F2 未修复，标准寿命三代 UI 耗时风险仍在。
- **F3**（纯 UI 契约）：全新世界契约列表仍为「当前没有可接受的契约。」，无创建控件；M5-AC-13 仍依赖 staged 历史；未修复。

### 11.6 标准寿命 harness 验收声明

- 本卡**未重跑**标准寿命三代 harness；引用已提交真实引擎证据：`artifacts/m5-playtest-2026-12-16/campaign-m5-campaign-1.json` / `-2.json` / `-3.json`（`mode: standard`，`sandboxRecord.standardValue=10000`）每种种子均 3 代/3 次继承（`m5-campaign-1` 第 1→4 位：第1席位持有者→凌风→何夕→严霜，继承月份 628、872、1388；`m5-campaign-2` 743、854、1622；`m5-campaign-3` 689、863、1656），满足「至少 2 次继承」的既有声明；该引用证据来自本卡修复前基线，未在修复后重跑。

### 11.7 本卡限制与残留风险

1. 缩寿沙盒纯 UI 复测仅到第 2 代（第 1 次继承至弟子马遥）；马遥当前无合格继承人（面板显示暂无合格继承人），第 2、3 代未在该浏览器流程到达；标准寿命三代 UI 手动战役未完成（F2 耗时 + 本卡不新增出生控件）。
2. 战斗路径的受控角色死亡无法通过冻结 M4 `start_combat` 命令触发（`ordersByCharacterId` schema 仅允许友方且必须以 guard 结尾；对手自动策略不会 `finish`，strike 仅钳制 vitality=0）。战斗属性测试覆盖了可达的对手死亡/focus 镜像/无控制事件；受控战斗死亡分支按代码与月度路径统一逻辑实现，未能通过真实 combat 命令端到端触发。
3. 新增检查器候选与 UI 行只反映当前状态（"若该角色此刻死亡"），不含跨月预测；`wouldInherit` 仅首位 true。
4. 继承后的职业/血脉字段保持冻结契约（本卡未改）：被继承的 NPC 继承人保留其自身职业/血脉（本次纯 UI 复测中马遥的 `after-death-character` 记录为 `职业 教师`/`血脉 疾风血脉`，见 `playtest-steps.jsonl`）；`professionId=null` 规则仅适用于标准战役证据中由 `create_birth` 出生的新生儿（第 2/3 代继承人为 null），不适用于继承既有 NPC（弟子/亲属）的受控角色。

## 12. 2026-12-16 M5-91R：Claude PR 试玩审查（changes requested @ 327b2dc）的处置与证据

**范围与状态**：本节追加记录对 Claude PR #5 试玩审查（`artifacts/pr-playtest/PR-5-327b2dc5e10a/REPORT.md`，审查 head `327b2dc5e10a9e44de9653c33945b320eed69ce6`，判定 CHANGES REQUESTED）F1–F8 的处置证据、2026-12-16 总监指令与 M5-T-18 状态；不改写第 1–11 节，不改动 `DECISIONS.md`、`DATA_SCHEMA.md`、`OPEN_QUESTIONS.md`、`ROADMAP.md`、`TESTING.md` 或任何验收标准/阈值/范围/冻结边界文本。**本节全部为自动化引擎、headless Chromium 与脚本（含 headed 自动化脚本）证据：人工/总监试玩验收尚未发生，M5-T-18 仍为未验证，自动化证据 ≠ 人工/总监验收，M5 尚未被接受。** 各 F 分支独立基于 `ea645d1` 验证；最终整合 head 的合并后复跑、CI 与合并后的 08/09 截图由整合卡 `t_ff9af35a` 负责，各分支计数（如 524 与 523 断言）不得相加或替代最终整合结果。

### 12.1 总监指令（2026-12-16，Manager 在 PR #5 comment `issuecomment-7794473608` 转达）

- **D33 已由总监确认**：此前外部审查对 D33（`DECISIONS.md` 2026-12-15 HST 记录的性能重定基线：72 具名角色月 tick p50 1007.22 ms / p95 1697.71 ms / p99 1700.27 ms；128 在世高负载 p50 1279.39 ms；生成 p50 58.27 ms）的批准来源疑问已关闭。本卡仅记录确认，不修改 `DECISIONS.md`（决定行仍为 33 条，D01–D33 文本不变）。
- **F7 判定 — 收紧，当前状态不接受**：`tools/m4-browser-smoke.mts` 的 `chooseByKeyboard` `selectOption` 回退仅限 `darwin`；非 macOS（CI/*nix，`npm run smoke:m4` 在 ubuntu-latest）保留严格键盘断言路径（键盘选择失败即报错，不回退）。该改动的 PR 正文披露由 Manager 负责（本卡不修改 PR 正文，也不声称已披露）。
- **F2 / F3 — 不记为总监接受的缺口**：修复/新 head 推送且 CI 通过后补充证据 — ① Manager 运行 headed `smoke:m5`（`M5_HEADLESS=0` + `CHROME_PATH=.../Google Chrome for Testing`）；② reviewer 卡在真实浏览器（Camoufox `browser_exec` + `computer_use`）驱动真实 UI，实际经 UI 到达弟子继承（第 1 代→第 2 代）并补充 390×844 移动截图，提交到 `artifacts/m5-qa-<date>/` 并写入 PR 正文；③ 在新 SHA 上重跑 Claude 计划试玩审查。最终门槛：合并前 ①②③ 全部 PASS；PR #5 保持 OPEN/未合并。**在本 docs 卡完成时 ①②③ 均未完成（待定）；本卡不声称其通过。**（本节 F2/F3 指 Claude 审查报告的 F2「三代证据为 headless/引擎 harness，非人工或 headed 流程」与 F3「经 UI 继承未证明」，与第 11.5 节 M5-91F1-C 卡内部编号的 F2/F3 不同。）
- **未解决的已披露缺口**：完整历史导出在战役约第 70–100 月后超过 8 MiB（PR 自身数字；`M5-P-04` 设计拒绝通过其边界测试）— 仍为等待总监决定的已披露缺口，本次未解决；玩家在战役早期即失去导出/导入能力。

### 12.2 M5-T-18 记录（人工/总监试玩验收）

- **2026-12-16 状态记录 — 未验证（待定）**：人工战役证据与总监反馈尚未发生；2026-12-16 总监指令只确定了后续证据要求（12.1 的 ①②③），不是验收结论。
- 本轮 F1/F4/F5/F7/F8 的修复证据全部为自动化引擎、headless Chromium 或自动化脚本证据（F4 的 headed `playtest.mts` 是脚本驱动真实 headed Chrome，不是人工试玩），不能替代人工战役与总监反馈；自动化证据 ≠ 人工/总监验收，**M5 尚未被接受**。
- 已同步更新 `docs/M5_TEST_PLAN.md` 的 M5-T-18 结果行（测试矩阵与结果表）与本节 §9 状态行；验收标准/门槛文本未改。
- **2026-12-17 状态更新**：门 ① headed `smoke:m5` = PASS（2026-12-17，head `7da24b6`，19/19 步、525/525 断言、0 失败、0 pageErrors、`observed.environment.headless: false`；证据 `artifacts/m5-qa-2026-12-17/headed-smoke/SUMMARY.md` + 36 张 PNG）与门 ② 独立 reviewer 真实浏览器 UI QA（卡 `t_34375a38`）= 功能 PASS（两项披露限制，其中仅一项仍未满足：Chromium/CDP 非 Firefox/Camoufox；`computer_use` 桌面窗口截图原锁屏未取得，已由补测 2026-12-17 06:46 HST 的 `cua-desktop-window-app.png` 满足 item 12；证据 `artifacts/m5-qa-2026-12-17/reviewer-browser/qa-report.md` + 38 张 PNG + 2 个快照 JSON）已完成（见“Checkpoint 门 ①/② 证据”节）；门 ③ Claude 重跑与 architect checkpoint PR 审查仍待完成。人工/总监本人试玩未发生、未声称发生；按 2026-12-16 委托，M5 检查点接受由 architect checkpoint PR 审查 + v2 机械门禁决定，总监只接收已完成产品。上文 2026-12-16 记录保留为历史。

### 12.3 F1–F8 处置与证据

各修复的独立评审均已 `review_outcome: "approved"`（F1 `t_f9f1c3a7`、F4 `t_7484eb8b`、F5 `t_79f6c540`、F7 `t_5599aab5`、F8 `t_fa6b6bf3`）；以下数字与字符串取自各 coder 交接与评审元数据，未改写。

#### F1（High，NPC 发行合约路径；卡 `t_66d1f5d3`，设计卡 `t_202fa9ba`）

- **提交**：`6b43a8a03082e6174ee84968115ce2b02ab39d82`（分支 `wt/t_66d1f5d3`，base `ea645d1`）；设计稿 `artifacts/m5-91r-f1-contract-design.md`（commit `ad95db2`）按 2026-12-16 总监游戏设计授权由 architect 批准（`t_66d1f5d3` 评论 79：一次性创世 NPC 合约；持续性按月 NPC 发约延期，不在本卡）。
- **变更**：新增 `src/simulation/core/m5GenesisOffer.ts`；`m5WorldCreation.ts` 在全新 M5 世界创建时由最低 `officeId` 的非受控在世官职持有者（其定居点省份与受控角色不同且 `findRoute` 时长 ≤ 12 月）发行 1 份 `reach_province` 合约（奖励 1 `shinobi-m3:resource-currency`，从发行方定居点货币账户托管，期限第 12 月），经现有 `contract_created`（`budgetClass: 'public_command'`，月 0 预算内，占 1/64 公共命令执行数）入档；`m5Engine.ts` 提取共享合约参与者构造；`contracts/index.ts` 增加可选 `authorizationMode?: 'public' | 'monthly'`（默认 `'public'`，既有调用方字节等价）；`commandLog` 保持 `[]`；迁移 M3/M4 世界不受影响。新世界开始状态合法变化：发行定居点货币账户 24→23、事件 +1、`currentMonthCommandExecutionIds` 含该 commandId、新世界哈希/golden 变化（`tests/unit/m5State.test.ts`、`tests/persistence/m5Archive.test.ts`、`tests/persistence/m5Store.test.ts`、`tests/persistence/m5LongHistory.test.ts`、`tests/integration/m5Engine.test.ts`、`tests/app/m5Ui.test.ts` 更新；新增 `tests/integration/m5GenesisOffer.test.ts`）。
- **正常 UI 接受、无 staging**：`smoke:m5` 步骤 8/9 在正常入口创建的全新世界（`world_be595bbdd948`，月 0，revision 0→1）上、在任何导出/导入之前经正常契约面板接受。日志 `artifacts/m5-playtest-2026-12-16/m5-smoke-m5.log` 记录 `observed.contract`：`contractId: contract_f733e09f90f1`、`source: fresh-world-genesis-offer`、`stagedImport: false`、`stagedIssuerRewrite: false`、`acceptedMonth: 0`、`acceptedRevision: 1`；`staging.note` 记录步骤 8–9 无导入、无 `create_contract` staging、无发行方改写；`stageHeir` 仅保留真实 `create_birth`（步骤 13 继承人仍经便携存档导入补 `create_birth`，F3）；旧 `08-staged-contract-import-*` 截图删除；步骤顺序为 01、08、09、02…07、10…19（19 步全部执行）。截图：`artifacts/m5-playtest-2026-12-16/world_be595bbdd948-08-fresh-contract-offer-{desktop,mobile-390x844}.png`、`world_be595bbdd948-09-contract-accepted-{desktop,mobile-390x844}.png`。
- **属性测试**：`tests/integration/m5GenesisOffer.test.ts` — `property: a normally created world holds one NPC-issued open contract the controlled actor can accept`（fast-check seed `20261216`，`numRuns 25`）。基线 `ea645d1` 仅加新测试时 RED：`Property failed after 1 tests`，counterexample `["!", null]`，`expect(npcOffers).toHaveLength(1)` → `expected [] to have a length of 1 but got +0`（非空洞：先断言 `world.origin === 'new'` 并通过 schema 校验）；聚焦回归 seed `"a"`、professionId null 同样失败；迁移世界 parity 属性在基线与修复后均通过；评审者独立复现同一 RED 与 GREEN。
- **真实命令与输出**：`CHROME_PATH=... npm run smoke:m5` → **exit 0，19/19 步、524/524 断言通过、0 失败、0 `pageErrors`**、36 张截图；日志 `artifacts/m5-playtest-2026-12-16/m5-smoke-m5.log`（评审者独立重跑得到相同 summary JSON）。定向 Vitest（9 文件：`tests/integration/m5Engine.test.ts`、`m5GenesisOffer.test.ts`、`tests/unit/m5SharedContract.test.ts`、`m5Budget.test.ts`、`tests/unit/contracts`、`tests/persistence/m5Archive.test.ts`、`m5Store.test.ts`、`tests/app/m5Ui.test.ts`、`tests/workers/m5EngineService.test.ts`）→ 9 文件 / 162 测试通过；`CHROME_PATH=... npm run check` → exit 0（`docs:check` 37 md/33 decisions、`typecheck`、`lint`、**102 文件 / 1183 测试**、build、`smoke:headless`、`smoke:m4`）；短跑 harness（`campaign-harness.mts --seed m5-campaign-1 --mode short --max-generations 1 --no-roundtrip`）exit 0（12.8 s）：第 1 代创世合约 `contract_created` 月 0 → `contract_accepted` 月 0 → `contract_failed`+`contract_settled`（`recipient_death`）月 6，`stagedIssuer: false`。
- **已知限制/待整合**：评审者指出提交的 `08-fresh-contract-offer-desktop.png` 取景未框到契约面板（既有 F4 取景缺口）；F4 分支重取景步骤 8/9，但基于未含 F1 的 `ea645d1`（旧 `08-staged-contract-import-*` 名称），两分支在 `tools/m5-browser-smoke.mts` 步骤 8/9 需整合卡手动合并并重取 08/09 截图。创世合约一次性（第 2/3 代无 NPC 发约）；月 0 玩家公共命令执行数 64→63；标准三代 campaign JSON/MD、`campaign-browser-shots`、150 年长跑与性能基线未在 F1 分支重跑（新世界哈希合法变化）；评审者未重跑全量 `npm run check`（读取交接并重跑定向 Vitest、docs:check、typecheck、lint、build、smoke:m5、harness 短跑）。F1 分支已批准的记录性 docs 修改（`OPEN_QUESTIONS.md` M3 范围、`DATA_SCHEMA.md` 创世合约一句、`docs/M5_TEST_PLAN.md` M5-AC-13 行、`docs/M5_PLAYTEST.md` §7.2）由该分支携带并在整合时进入。

#### F4（Medium，390×844 截图覆盖；卡 `t_c1dd7c72`）

- **提交**：`54a31d955ec909bcd37fb763988ef373353af68a`（分支 `wt/t_c1dd7c72`，base `ea645d1`）。变更：`tools/m5-browser-smoke.mts` 增加 `CaptureFocus` `block`/`offsetY` 辅助与 screenshot focus 参数，仅用于步骤 6/7/8/9/10/11/16（步骤 8/9 合约语义、步骤 18/19 调用点未改）；`campaign-browser-shots.mts` 与 `playtest.mts` 在截图前滚动到命名面板；重跑生成并提交 50 张 PNG（30 张固定步骤截图 + 20 张同次运行重生成）及刷新 `m5-smoke-m5.log`、`campaign-browser-shots.log`/`campaign-browser-shots-summary.json`、`playtest-report.md`/`playtest-steps.jsonl`；未改 `src/`、`tests/`、`docs/`、`package*.json`、`tools/m4-browser-smoke.mts`。
- **刷新后 390×844（及桌面）截图实际显示内容**（评审者打开 32 张固定/代表性截图核对，coder 以 macOS Vision OCR 检查 35/50 张；评审者独立重跑后固定步骤 PNG 字节一致）：
  - **历史结果表**：`world_be595bbdd948-10-history-browse-filter-{desktop,mobile-390x844}.png` 显示 历史视图（客观档案）/ 档案保留：共 911 条 / 匹配 1 条（档案共 911 条）/ 档案事件表 row 535 第 3 月 避免冲突 · 第1席位持有者 避免了与 许宁 的冲突（河畔渡口）— 步骤 10 只筛 `conflict_avoided`，故 1 行；多行未筛选结果表见 `world_be595bbdd948-16-mobile-verification-{desktop,mobile-390x844}.png`（档案事件表 rows #1088…#1081/1082，如 1088 第 6 月 活动开始 马遥、1086 职位任命 凌风、1082 角色死亡 窦岩 去世（年迈）、1081 角色死亡 潘岳 去世（年迈））与战役历史截图：`world_571803f39536-07-campaign-history-*`（第 1/38 页 · 匹配 752 条（档案共 752 条）；rows 752 战斗结束 战斗结果：目标达成 / 751 战斗受伤 第1席位持有者 受伤（躯干）/ 745 战斗开始）、`world_2a2917986756-07-campaign-history-*`（第 1/38 页 · 匹配 753 条；rows 753 战斗结束 … / 751 战斗受伤 秦岚 / 746 战斗开始）、`world_8efec3a50872-03-campaign-history-*`（历史视图（客观档案）/ 档案保留：共 81 条 / 第 1/5 页 · 匹配 81 条 / row 81 第 0 月 沙盒设置变更 10000→2500（第1席位持有者））。
  - **人物传记**：`world_be595bbdd948-11-history-biography-{desktop,mobile-390x844}.png`（人物传记 / 人物：第1席位持有者 / 状态：在世 / 出生月份：-264 / 人物档案事件 26 条（完整档案共 911 条）/ 分类计数核对一致）；`artifacts/m5-manual-playtest-2026-12-16/world_be595bbdd948-05-history-biography-{desktop,mobile-390x844}.png`（人物传记 / 人物：白羽 / 状态：在世 / 出生月份：-282 / 人物档案事件 12 条（完整档案共 904 条）/ 分类计数核对：1 条分类 + 11 条其他 = 12 条）；`-16-mobile-verification-*` 另显示 处理成功：已加载 第1席位持有者 的人物传记（档案事件 33 条）及状态/死亡月份（desktop：状态：已故 / 死亡月份：6 / 死亡原因：年迈）。
  - **战斗面板**：`world_be595bbdd948-06-combat-{desktop,mobile-390x844}.png`（模式 切磋 / 目标 击败对手 / 目标角色 / 首条指令条件 始终 / 阈值（基点）4000 / 首条指令动作 攻击 / 开始战斗）；`artifacts/m5-manual-playtest-2026-12-16/world_be595bbdd948-04-combat-{desktop,mobile-390x844}.png`（战斗 / 友方（必须包含受控角色）第1席位持有者 马遥 / 敌方 马遥 / 模式 切磋 / … / 开始战斗）；`world_571803f39536-05-campaign-combat-*` 与 `world_2a2917986756-05-campaign-combat-*` 同样显示完整战斗控件。
  - **合约选择器**：`world_be595bbdd948-08-staged-contract-import-{desktop,mobile-390x844}.png`（任务契约 / contract_9e745ce93a8c · 待接取 · 前往 训练场 · 奖励 货币 ×1 / 可接受契约 selector 含该合约 / 接受契约）；`world_be595bbdd948-09-contract-accepted-{desktop,mobile-390x844}.png`（已接取 / 当前没有可接受的契约。）。注：F4 分支基于未含 F1 的 `ea645d1`，08 仍为旧 staged 名称与合约；F1 分支改为 `08-fresh-contract-offer-*` 并删除旧文件；整合后应以 F1+F4 合并 head 重取的 08/09 为准。
  - **教学/家族**：步骤 07 与 manual 03 显示 教学方式 作为教师 / 教学对象 马遥（在世）/ 教学技能 体术 / 开始教学 + 家族与领导权 / 第一忍者集团 / 当前首领：第1席位持有者 / 成员：18 名活跃，18 名在世。
- **未重拍/限制**：三套都真实重跑（`smoke:m5`、headed `playtest.mts`、`campaign-browser-shots.mts`），无跳过；manual 脚本无合约交互，故合约选择器仅见于 smoke 08/09；short 种子流程按设计无战斗步骤，故战役战斗仅 c2/c3；15 张未列步骤的重生成 PNG 未逐张打开（清单见交接）；步骤 07 单帧无法同时容纳 关系/师徒 列表 + 教学 + 家族（布局观察：mobile relationships top≈1746 / teach≈6071 / clan≈6465；desktop 左列结束≈2670 vs teach≈3260）— 关系文本见传记/步骤 18 截图；非 Chromium（Firefox/Safari）、物理触屏、移动 UA、屏幕阅读器未覆盖；`campaign-browser-shots-summary.json` 的 `browserBinaryNote` 仍写旧 "Chrome for Testing 159 installed in coder scratch directory"（实际 `executablePath` 为 `~/.hermes/tools/chromium-1254/chrome-mac-arm64/...`），为脚本中过时说明字符串（非阻塞，未在本卡修改）。
- **真实命令与输出**：`npm run build` exit 0（146 模块）；`CHROME_PATH=... npm run smoke:m5` → exit 0，19/19 步、**523/523 断言**、0 失败、0 `pageErrors`，日志 `artifacts/m5-playtest-2026-12-16/m5-smoke-m5.log`；`PLAYTEST_URL=http://127.0.0.1:4183/ CHROME_PATH=... ./node_modules/.bin/tsx artifacts/m5-manual-playtest-2026-12-16/playtest.mts` → exit 0（`headless:false`，`errors=[]`，10 步 × 2 视口，`playtest-steps.jsonl` 44 行，日志 2026-12-17T04:24–04:25Z，world `world_be595bbdd948`）；`campaign-browser-shots.mts` → exit 0（PASS；m5-campaign-2 16 张/0 错误、m5-campaign-3 16 张/0 错误、m5-short-1 6 张/0 错误）；`./node_modules/.bin/vitest run tests/tools/m5BrowserSmoke.test.ts --maxWorkers=1` → 1 文件 / 2 测试通过；`docs:check`（37 md/33 decisions）、`typecheck`、`lint` 通过。评审者独立重跑 `docs:check`、`typecheck`、`lint`、`smoke:m5`（523/523）、`campaign-browser-shots.mts`、headed `playtest.mts` 与 `vitest m5BrowserSmoke` 均通过。属性测试不适用理由：截图取景是采集工具的滚动/像素行为，不是产品不变量；回归证据为刷新后经核验的 PNG + smoke 断言全绿。
- **§6 引用更新**：已按本项修正 §6 历史视图截图引用（此前第 1–11 节中的 `10/11` 文件在 `e548068` 基线时并未显示历史表/传记；F4 刷新后才真正显示）。

#### F5（Medium，重名角色消歧；卡 `t_571f19cf`）

- **提交**：`2514f6077e122314425fe6fe7968783b3c11f8fc`（分支 `wt/t_571f19cf`，base `ea645d1`）；仅表现层：`src/app/localization.ts`（新增 `m5.character.nameDisambiguated = '{name}（{code}）'`）、`src/app/m5App.ts`、`src/app/m5View.ts`；新增 `tests/app/m5CharacterNames.test.ts`、扩展 `tests/app/m5HistoryUi.test.ts`。无 `src/simulation`、无 schema/事件负载/模板内容/引擎 `create_birth` 命名改动。
- **消歧方案**：所有 M5 角色名渲染点（摘要受控、角色面板、关系/师徒、子女/继承人、家族首领/成员/领导权历史、战斗/行动/教学选择器、事件流、历史行/参与者、传记）统一经共享 roster-aware `m5CharacterName` / `m5CharacterNameById`（及 `m5ClanLeaderName`）。基础名按原 `localizeContentKey`/`localizeCharacterLabel`；若 roster 中无其他不同 `characterId` 解析为同一基础名则原样返回；否则用 `characterId` 的最短唯一后缀（最少 6 字符，冲突时逐字符延长至完整 ID）装饰：`凌风`（`character_ab7c3d30f576`）→ `凌风（30f576）`，`凌风`（`character_10d6b8ca7c47`）→ `凌风（ca7c47）`；唯一基础名（如 苏晴）不变；确定性、与 roster 顺序无关、同一 roster 下各视图/保存重开一致。
- **属性测试**：`tests/app/m5CharacterNames.test.ts`（fast-check seed `20261216`，`numRuns 200`）：生成 3–7 个唯一 `characterId`（含共享尾部后缀分支），保证至少一组重名与一组唯一 `displayNameKey`；断言不同 ID 标签两两不同、`m5CharacterName(entry, roster) === m5CharacterNameById(roster, id)`、幂等、roster 逆序稳定、唯一基础名不被装饰、`collisionCases > 0` 且 `uniqueCases > 0`；另有聚焦回归固定 `凌风` `30f576`/`ca7c47` 与共享末 6 位后缀延长。RED：基线仅加测试 `npx vitest run tests/app/m5CharacterNames.test.ts --maxWorkers=1` → 3/3 失败，属性 counterexample `['  ', '! ', '" ']` → 3 条不同角色记录只得 2 个不同标签；聚焦回归返回 `凌风` 而非 `凌风（30f576）`/`凌风（ca7c47）`；修复后 3/3 通过；评审者独立在 scratch 复现同一 RED。
- **可见标签/UI 回归**：`tests/app/m5HistoryUi.test.ts`（行约 881–1173）用真实 `m5View` 直接挂载两条 `凌风` 记录（死亡 `character_ab7c3d30f576`、新生 `character_10d6b8ca7c47`），断言事件流、角色面板/事实、家族首领与领导权历史、历史行、参与者按钮、传记均显示 `凌风（30f576）`/`凌风（ca7c47）`。`smoke:m5` 通过（0 `pageErrors`）；staged 继承流中观察到 `凌风（70c345）`（coder 与评审者独立 smoke 均观察到），唯一名 `马遥` 不变。评审者确认所有 M5 角色名渲染点均走共享 helper，仅剩的非角色 `displayNameKey` 为技术名。
- **真实命令与输出**：`npm ci --no-audit --no-fund`（148 包）；定向 `npx vitest run tests/app/m5Ui.test.ts tests/app/m5Localization.test.ts tests/unit/m5Succession.test.ts tests/unit/m5Content.test.ts tests/app/m5CharacterNames.test.ts tests/app/m5HistoryUi.test.ts --maxWorkers=1` → 6 文件 / 56 测试通过；`npm test` → **102 文件 / 1180 测试通过（462.97 s）**；`npm run typecheck`、`docs:check`（37 md/33 decisions）、`lint` 通过；`CHROME_PATH=... npm run smoke:m5` 通过（评审者独立重跑也通过，worktree 未被改动）。
- **披露/未验证**：由于唯一基础名必须保持不装饰而总唯一性必须成立，若之后有同名新角色加入 roster，既有角色的标签会变为装饰名（规则固有；同一 roster 下确定且全视图一致）；两条 `凌风` 并排仅在直接 fixture UI 测试出现，smoke 世界只出现碰撞对中的一条；非 Chromium/触屏/屏幕阅读器未覆盖；评审者未重跑全量 `npm test`（coder 报告绿，评审者跑定向 6 文件 + smoke）。

#### F7（Medium，M4 键盘断言收紧；卡 `t_7d15a56c`）

- **提交**：`6d3bb4a957c520db3fb23d987497bdf476eb5cd3`（分支 `wt/t_7d15a56c`，base `ea645d1`）；仅 `tools/m4-browser-smoke.mts`（+8/−4）。`chooseByKeyboard` 保留焦点/Home/ArrowDown/Enter/选项断言（所有平台）；仅当 `await select.inputValue() !== value` 时，在既有 `selectOption` 回退前增加：
  ``assert(process.platform === 'darwin', `Keyboard selection failed for ${testId}: ${value} on ${process.platform} (selectOption fallback is macOS-only)`)``；非 darwin 平台在此抛错（不回退），darwin 行为与原先一致（`selectOption` + `selectedIndex` 断言 + 尾部 `inputValue` 断言）；注释记录 macOS 限制与总监 2026-12-16 F7 判定（PR #5 comment `issuecomment-7794473608`）。
- **真实输出**：`CHROME_PATH=... npm run smoke:m4`（darwin）→ exit 0：`M4 fresh create -> NPC contract travel -> duel PASS`、`M4 create -> travel -> combat -> reload -> reopen PASS`、`M4 fresh create -> five travel contracts -> natural 2v2 squad PASS (m4-natural-squad-ui-1797480711093)`、`M4 hostile duel UI PASS`、`M4 hostile squad UI PASS`、`M4 imported portable squad -> reload -> reopen PASS`、`M4 browser smoke PASS (fresh duel and natural 2v2; staged portable duel/3v3 fixtures; imported 3v3 reopened)`、`EXIT:0`；评审者独立重跑一致（exit 0，六条 M4 PASS 行）。`npm test` → 101 文件 / 1176 测试通过；`docs:check`（37 md/33 decisions）、`typecheck`、`lint` 通过。
- **披露/未验证**：PR 正文必须披露该 F7 改动（Manager 负责 PR 正文；本卡不改 PR 正文，也不声称 PR 正文已更新）。属性测试不适用理由：这是 OS/浏览器原生 `<select>` 在自动化中的怪癖，属测试工具而非产品不变量。本机为 darwin，非 darwin 的严格键盘失败分支本地未执行；由 ubuntu-latest CI 的 `npm run check` → `npm run smoke:m4` 在推送新 head 后覆盖（`.github/workflows/ci.yml` 行 14、32）。

#### F8（Low–Medium，UI 清理与婴儿动作门；卡 `t_19c07ec0`）

- **提交**：`0369a48cf55873d76e66141990f1dce6a640838b`（分支 `wt/t_19c07ec0`，base `ea645d1`）；改动 `src/app/localization.ts`、`m5App.ts`、`m5View.ts`、`styles.css`，测试 `tests/app/{localization,m5HistoryUi,m5Localization,m5Lock,m5Responsive,m5Ui}.test.ts` 与新增 `tests/unit/m5InfantAvailability.property.test.ts`，以及 `tools/m5-browser-smoke.mts`（仅被迫的标签/选择器 smoke 期望更新；无取景改动）。
- **五项处置**：
  1. **CSS 列表序号被裁切**：`src/app/styles.css` 中 `.m5-list` / `.m5-province-list` / `.m5-event-list` / `.m5-members` 的 `padding-left` 由 `1.1rem` 提高到 `2.25rem`，序号标记完整落在滚动容器内；live 390×844 DOM 测得 36px gutter、0 水平溢出，刷新后 390×844 与 1280×900 截图中 1./2./3. 与 11./12. 完整可见；`tests/app/m5Ui.test.ts` 新增 CSS 回归断言；评审者打开刷新后的 `-11-history-biography-desktop.png` 与 live 390 截图确认。属性测试不适用（CSS 像素尺寸类）；回归为 CSS 断言 + 视觉截图 + smoke 无溢出断言。
  2. **原始标识符**：`lifespanScaleBp` → `寿命倍率`；`set_sandbox_settings` → `沙盒设置命令`；合约列表/选择器/状态/事件/目标行移除原始 contract id（改用 objective/status 标签，保留 `data-contract-id`）；暂停行移除 cmd id；事件迁移/存档列表/来源/导入+打开状态/摘要值移除 world id（保留 `data-world-id`/`data-origin`）；`返回 M2` 与 `Return to M2` → `返回主菜单`（M4/M3 全局 `Return to M2` 同步为 返回主菜单）。`tests/app/m5Localization.test.ts` 新增扫描全部 `M5_UI_TEXT` 键及参数化输出的回归，断言不含 `contract_`、`cmd_`、`world_`、`lifespanScaleBp`、`set_sandbox_settings`、`返回 M2`；评审者 live UI 复核事件流、沙盒面板、合约列表/选择器、暂停行、历史/传记与返回按钮均无这些 token。
  3. **新世界迁移行**：`m5DescribeEvent`/`m5EventTypeLabel` 对 `world_upgraded` 且 payload `targetOrigin === 'new'` 在事件流/传记/历史表渲染为 `世界创建`（无详情）；真实迁移保留 `世界升级` + `来源世界已迁移`（不含原始 `sourceWorldId`）；纯展示，schema/state/history/事件数不变；回归在 `m5Localization.test.ts` 与 `m5Ui.test.ts`；评审者验证全新世界 feed 显示 世界创建、真实迁移保留 世界升级 + 来源世界已迁移。
  4. **婴儿动作门（Orchestrator 决定 `ageMonths < 12` 不能行动；仅 UI/可用性层，无引擎拒绝码/schema 改动）**：`M5_ADULT_AGE_MONTHS = 12`；`m5AvailabilityForActor` 与六个可用性构造器（train、travel、avoid、fight、teach、contract accept）共享 `infantBlocked` 辅助，返回本地化 `m5.reason.infant`，经既有 view `actionGate`/`applyReason` 显示。属性测试 `tests/unit/m5InfantAvailability.property.test.ts`（fast-check seed `20261216`，`numRuns 300`，`ageMonths 0..120`）：`ageMonths < 12` 六个动作全部被 `m5.reason.infant` 阻止，`ageMonths >= 12` 与既有启用参照一致（非空洞）；聚焦回归固定 0/10/11 阻止、12 启用；`tests/app/m5Ui.test.ts` 视图回归验证 10 月龄六个控件禁用并显示婴儿原因。RED 基线：属性失败 counterexample `[0]`，`train at ageMonths=0: expected true to be false`（coder scratch `red-infant.log`）；修复后 2 通过（coder scratch `property2.log`）；评审者独立复现 RED（counterexample age 0）。刷新截图 `-13-death-succession-desktop.png` 显示 0岁1个月 受控角色 训练/旅行禁用及原因。**残留**：引擎命令路径仍接受婴儿受控角色的直接命令（按卡有意不加引擎拒绝；需后续单独批准）；仅 Chromium 验证。
  5. **重复下带发现 — 截图采集伪影，非 CSS 重叠**：像素分析 PR #5 证据显示下带与顶部字节一致：`world_be595bbdd948-04-travel-mobile-390x844.png` 390×844 rows 757..843 == rows 0..86；`-13-death-succession-mobile-390x844.png` 同；`-10-history-browse-filter-desktop.png` 1280×900 rows 819..899 == rows 6..86。live 构建 app 在 1280×900 与 390×844：0 个 computed `position: fixed/sticky/absolute` 元素，0 个重叠兄弟包围盒，滚动/视口调整前后 live 截图无重复带（最大重复连续行 1–3 行）。评审者用 live 浏览器在同视口截图确认无重复，且 smoke PNG（含新重跑）存在字节一致的 87 行上下重复带。结论：无需 CSS 重叠修复；伪影根因留在无头 Chromium/Playwright 截图采集管线，F4 取景调整未覆盖该根因，由 F4/orchestrator 继续跟进。
- **真实命令与输出**：`npm run build` exit 0（146 模块，303ms）；定向 5 文件（`tests/app/m5Ui.test.ts`、`m5Localization.test.ts`、`tests/unit/m5Actions.test.ts`、`tests/app/m5HistoryUi.test.ts`、`tests/unit/m5InfantAvailability.property.test.ts`）→ 64 测试通过；`npx vitest run tests/app --maxWorkers=1` → 12 文件 / 144 测试通过；评审者独立 `npm test` → **102 文件 / 1182 测试通过**；评审者独立 `smoke:m5` → 523/523 断言、0 失败、0 pageErrors（coder 日志 `~/.hermes/profiles/coder/cache/scratch/smoke-m5-final.log`，未提交到仓库）；`docs:check`（37 md/33 decisions）、`typecheck`、`lint` 通过。评审者复核五项全部成立。
- **评审者残留观察（非阻塞）**：历史事件类型筛选选项仍把原始 `world_upgraded` 类型标签写作 `世界升级`，而新世界行渲染 `世界创建`（标签不一致，不是原始标识符）；存档列表不再含可见 world id（仅 `世界存档 · 修订版 N` + `data-world-id`/`data-testid`），两个同 revision 存档文本相同（无原始 id 要求的取舍）；`m5ContractObjectiveLabel` 对 `deliver_resource` 合约仍插入 destinationAccountId（既有、无全新世界 UI 路径、不在禁止 token 内）；无头采集伪影根因未在 F8 修复。

#### F2 / F3 / F6 与导出大小缺口（未在本次修复，状态记录）

- **F2（三代证据非 headed/人工）**：未记为总监接受缺口；按 12.1 的 ①②③ 在修复/新 head 推送且 CI 通过后补证，当前 **待定（pending）**。
- **F3（经 UI 继承未证明）**：未记为总监接受缺口；按 12.1 的 ② 由 reviewer 真实浏览器经 UI 到达弟子继承（第 1 代→第 2 代）补证，当前 **待定（pending）**；F1 已修复纯 UI 接收创世 NPC 合约（步骤 8/9 无 staging），纯 UI 弟子继承的自动化 headed 复测见第 11 节（M5-91F1-C，不是人工验收）。
- **2026-12-17 更新（F2 / F3 的门 ①② 已补证）**：门 ① headed `smoke:m5` = PASS（2026-12-17，head `7da24b6`，19/19 步、525/525 断言、0 失败、0 pageErrors、`observed.environment.headless: false`、世界 `world_be595bbdd948`、F1 创世合约 `contract_f733e09f90f1` 月 0/rev 1 接受、纯 UI 继承至弟子 `马遥` 死亡月 16、`stagedImportUsed: false`、`createBirthUsed: false`）与门 ② 独立 reviewer 真实浏览器 UI QA（卡 `t_34375a38`）= 功能 PASS（主世界真实 UI：创世合约 → 教学/弟子马遥 → 沙盒 2500 → 受控死亡 → `controlled_character_changed` 第1席位持有者 → 马遥 弟子 → 历史 1083 条 → 保存/刷新/重开 → 390×844 无文档水平溢出）已完成；两项工具限制已披露（其中仅一项仍未满足：Chromium/CDP 非 Firefox/Camoufox；`computer_use` 桌面窗口截图原锁屏未取得，已由补测 2026-12-17 06:46 HST 的 `cua-desktop-window-app.png` 满足 item 12）；证据 `artifacts/m5-qa-2026-12-17/headed-smoke/SUMMARY.md`、`artifacts/m5-qa-2026-12-17/reviewer-browser/qa-report.md` 与 `docs/M5_PLAYTEST.md` “Checkpoint 门 ①/② 证据”节。门 ③ Claude 重跑与 architect checkpoint PR 审查仍待完成；人工/总监本人试玩未发生、未声称发生，按 2026-12-16 委托由 architect checkpoint 审查裁决。完整历史导出 >8 MiB 缺口仍开放等待决定；上文 2026-12-16 的「待定」保留为历史。
- **F6（PR 正文与证据描述旧 head `78df208`）**：PR 正文更新由 Manager 负责（含披露 F7 改动与 ①②③ 证据）；本 docs 卡不修改 PR 正文，也不声称其已更新。
- **导出大小缺口**：完整历史导出在战役约第 70–100 月后超过 8 MiB — 已披露缺口，等待总监决定；`M5-P-04` 的 8,388,608 B 拒绝设计测试通过不等于玩家可在战役早期持续导出（见 12.1 最后一项）。

### 12.4 最终整合待办（不在本卡范围，供整合/验收卡跟踪）

- 整合卡 `t_ff9af35a` 合并已批准分支 `wt/t_66d1f5d3`（F1）、`wt/t_c1dd7c72`（F4）、`wt/t_571f19cf`（F5）、`wt/t_7d15a56c`（F7）、`wt/t_19c07ec0`（F8）与本分支 `wt/t_324269d3`（F6 docs）到 `wt/t_c7eecd41` 并解决 F1/F4 在 `tools/m5-browser-smoke.mts` 步骤 8/9 的取景与改名冲突（重取 08/09 截图），在新 head 上重跑 CI、`smoke:m5` 并更新 PR #5 正文与最终计数；本卡未做上述整合，也未 push。
- 最终放行前待完成：12.1 的 ③ Claude 审查重跑（① headed `smoke:m5` 与 ② reviewer 真实浏览器 QA 已于 2026-12-17 完成：① PASS，② 功能 PASS（补测后仅剩一项披露限制未满足：非 Firefox/Camoufox 跨引擎覆盖；桌面窗口截图已由补测满足），见“Checkpoint 门 ①/② 证据”节）；architect checkpoint PR 审查与 v2 机械门禁（过渡期手工 `npm run check` + `gh pr checks` 全绿，标注「手工」）；人工/总监本人试玩（M5-T-18）未发生、未声称发生，checkpoint 接受按 2026-12-16 委托由 architect checkpoint 审查裁决，总监只接收已完成产品。
