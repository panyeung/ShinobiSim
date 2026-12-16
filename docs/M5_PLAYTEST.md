# M5 里程碑验收试玩报告

日期：2026-12-15 HST
证据目录：[`artifacts/m5-playtest-2026-12-15/`](../artifacts/m5-playtest-2026-12-15/)
被测代码基线：commit `1a78696`（`wt/t_90d50c40`，已批准的 M5-22 浏览器 smoke；完整 M5 实现链见 `git log --oneline main..wt/t_c7eecd41`）
证据分支：`wt/t_c7eecd41`（本报告的最终证据提交见该分支 HEAD / 完成交接）
类型：**自动化验收证据**（真实引擎 harness + 真实 Chromium 浏览器自动化）。**人工/总监试玩验收尚未发生，总监尚未接受 M5**（见“人工/总监试玩验收（待定）”节）。本报告不声称任何人工或总监接受。

## 1. 环境、构建、存储与种子

| 项目 | 值 |
|---|---|
| 主机/运行时 | Node `v26.12.1`；`darwin`/`arm64`；Apple M4（10 逻辑核）；24 GiB 内存；macOS 27.2.0 |
| 浏览器 | 主机未安装系统 Chrome/Edge。使用 Playwright-core `1.65.1` + **Google Chrome for Testing 159.0.8154.107**（macOS arm64，下载至 coder scratch 目录后经 `CHROME_PATH` 指定）；`headless` 模式（`M5_HEADLESS` 默认）。M4 smoke 失败另用 Brave Browser 与同一 Chrome for Testing 复现（见第 3 节） |
| 构建 | `npm run build`：Vite 8.4.0 生产构建，146 个模块；`dist/`。已知非阻塞警告：入口 chunk `index-T8Jo0vXT.js` 927.53 kB（gzip 242.96 kB）超过 500 kB；`m5Worker` 653.26 kB、`m5View` 80.59 kB 等分包已记录 |
| 存储分区 | 浏览器流程各用全新 Playwright storage context（`context` 隔离 IndexedDB）；数据库名 `shinobi-chronicles-m5`（对象存储 `m5Worlds` / `m5Checkpoints` / `m5Quarantine`）。引擎 harness 的第 1 代保存/重开/导出/导入往返使用真实 `M5EngineService` + `openM5SaveStore`，底层为内存 `fake-indexeddb` 实例 |
| 起始状态 | 所有种子从正常入口创建：初始月 `第 0 月`、revision `0`、72 名在世具名角色、4 家族、6 定居点、4 血脉、15 技术、4 初始职业 |
| 固定种子 | `m5-campaign-1` → `world_be595bbdd948`；`m5-campaign-2` → `world_571803f39536`；`m5-campaign-3` → `world_2a2917986756`；`m5-short-1` → `world_8efec3a50872`（均为正常入口创建；worldId 由版本/内容/种子确定性派生） |

## 2. 执行命令与真实结果

所有命令均在 `/Users/panyeung/Projects/ShinobiSim/.worktrees/t_c7eecd41` 下执行；完整日志保存在证据目录。

### 2.1 `npm run check`（完整项目检查）— **未通过：`smoke:m4` 在 macOS Chromium 键盘选择处失败**

执行命令（记录在 `m5-full-check.log`）：

```
CHROME_PATH="/Users/panyeung/.hermes/profiles/coder/cache/scratch/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run check
```

真实结果（墙钟 6:02）：

- `npm run docs:check`：**通过**（运行时为 36 个 Markdown 文件、32 条决定、本地链接与 README 脚本均通过；加入本报告后最终为 37 个 Markdown 文件，见 2.6）。
- `npm run typecheck`：**通过**（`tsc --noEmit`，无诊断）。
- `npm run lint`：**通过**（`eslint .`，无诊断）。
- `npm run test`（Vitest `--maxWorkers=1`）：**通过**，`95 test files passed (95)` / `1130 tests passed (1130)`，耗时 331.36s。
- `npm run build`：**通过**，146 模块；出现已知 `Some chunks are larger than 500 kB` 警告（`index-T8Jo0vXT.js` 927.53 kB），已记录而非忽略。
- `npm run smoke:headless`：**通过**（确定性 hash、归档往返、保存/读取、恢复四项 PASS，`M0 headless smoke PASS`）。
- 文档写入后在同一文档集合上重跑 `CHROME_PATH=... npm run check`（日志 `m5-full-check-final.log`；其后仅补入本段说明、`campaign-comparison-summary.json` 与强制提交的日志文件，未再改源码/测试）：`docs:check` 37 md / 32 decisions 通过，`typecheck`/`lint`/Vitest 95 文件 1130 测试/`build`/`smoke:headless` 通过，`smoke:m4` 仍在同一 `Keyboard selection failed for m4-mode: hostile` 处失败（完整 check 仍未通过）。
- `npm run smoke:m4`：**失败**：

```
M4 fresh create -> NPC contract travel -> duel PASS
M4 create -> travel -> combat -> reload -> reopen PASS
M4 fresh create -> five travel contracts -> natural 2v2 squad PASS (...)
Error: Keyboard selection failed for m4-mode: hostile
    at chooseByKeyboard (tools/m4-browser-smoke.mts:105:3)
    at async importFixture (tools/m4-browser-smoke.mts:155:3)
```

复现与根因（证据日志：`m5-smoke-m4-failure-chrome-for-testing.log`；同一失败在 Brave headless、Brave headed `M4_HEADLESS=0` 亦复现）：`tools/m4-browser-smoke.mts` 的 `chooseByKeyboard` 对聚焦的 `<select>` 依次发送 `Home`、`ArrowDown`、`Enter`。macOS Chromium（Chrome for Testing 159 与 Brave 均如此，headless 与 headed 均如此）在 select 关闭状态下不响应方向键改变选项，因此 `inputValue()` 仍为 `sparring`。同一脚本的浏览器 smoke 在 M4 验收时于 Windows Edge 通过；`src/app/**` 未改动，`smoke:browser`（M0–M3）与 `smoke:m5` 均通过。`tools/**` 属于本卡冻结边界，未在本卡修改。因此**完整 `npm run check` 在本机 fail，验收标准“Full `npm run check` passes on the final commit”未满足**，作为阻塞项上报（见第 8 节）。

### 2.2 `npm run smoke:m5`（M5 浏览器 smoke）— **通过**

执行命令（日志 `m5-smoke-m5.log`）：

```
CHROME_PATH="/Users/panyeung/.hermes/profiles/coder/cache/scratch/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run smoke:m5
```

真实结果（exit 0，墙钟 6:26）：

- 生产构建完成，已知 chunk 警告同上。
- 16/16 步骤 PASS；断言 **466/466 通过，0 失败**；浏览器 `pageErrors: 0`。
- worldId `world_be595bbdd948`（seed `m5-campaign-1`）；起始月 `第 0 月` revision 0；最终 `第 16 月` revision 25。
- 覆盖：正常入口创建（72/4/6/4/15/4 内容清单）→ 移动 390×844 训练并保存/刷新/重开 → 自由旅行/到达 → 避免冲突 → 切磋战斗（8 条事件、伤势、生命值）→ 自然教学（玩家为教师，体术 105 XP，完成教学/导师链接/关系）→ 经正常 UI 导入 staged 存档（真实 `create_contract` + `create_birth` 命令补上 NPC 发行方合约与继承人，披露于 `staging`）→ 接受合约→历史视图浏览/筛选/分页+人物传记→沙盒设置 `lifespanScaleBp` 10000→2500（非标准标注、审计事件）→ 死亡/继承（第 16 月，`CONTROLLED_CHARACTER_DIED`，第1席位持有者→凌风，观察到第一忍者集团家族领导权继任）→ 保存/重载/重开保持→导出（2,161,244 字节）→ 全新存储分区导入→重开一致→移动视口完整动作与历史/传记操作/无水平溢出/键盘焦点可见性。
- 32 张截图已写入证据目录（`world_be595bbdd948-01..16-desktop.png` / `-mobile-390x844.png`；M5-22 已提交的同一批文件名/状态；本卡重跑时生成的文件与已提交版本像素略有差异，已恢复已提交原件以遵守“不修改既有工件”的边界；重跑日志证明脚本仍通过）。
- 已披露限制：合约接受/继承依赖 staged 便携存档（UI 无 create_contract/create_birth 控件）；smoke 使用缩短寿命 2500 设置，标准寿命死亡不在该 smoke 中；非 Chromium、物理触屏、屏幕阅读器、缓存离线未覆盖；移动为 390×844 视口调整，无触屏/移动 UA 模拟。

### 2.3 `npm run smoke:browser`（M0–M3 浏览器回归，额外核对）— **通过**

执行命令（日志 `m5-smoke-browser-regression.log`）：

```
CHROME_PATH=".../Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run smoke:browser
```

真实结果：exit 0，墙钟 0:19.8；`M2 browser smoke PASS`。包含创建/推进/保存/导出/取消推进（`已取消：完成 60 个月中的 5 个月`）/取消后控件复位/新分区导入恢复/同世界第二标签页只读/缺少 Web Locks 时只读/M2 家族、焦点、教学、死亡暂停与继续/双上下文确定性。注意：Web Locks 只读行为仅在 M2/M3 既有入口验证，M5 视图未接入（见 7 节 M5-P-07）。

### 2.4 `npm run baseline:m5`（性能基线）— **通过（但远高于 200 ms 暂定目标）**

执行命令（JSON `m5-performance-baseline.json`，日志 `m5-performance-baseline.log`，墙钟 72.36 s，measuredHead `1a78696...`、工作树 clean）：

```
npm run baseline:m5 -- --output artifacts/m5-playtest-2026-12-15/m5-performance-baseline.json
```

真实结果要点：

- 固定种子 `m5-perf-1,2,3`，12 个月，warmup 1；72 名在世具名角色（4 家族、66 个生产模板）。世界生成时间 p50 = 58.27 ms（min 55.44 / max 98.22）。
- 36 个 tick 样本（每种子 12 月）：**p50 = 1007.22 ms，p95/p99/max = 1697.71 / 1700.27 / 1700.27 ms**；种子 `m5-perf-1/2/3` 各自 p50 ≈ 992.82 / 1007.22 / 1005.90 ms。
- 高负载场景（128 在世、56 次真实 create_birth、6 个月）：p50 = 1279.39 ms，p95 = 1723.31 ms。
- 内存：heapUsed 基线 34,627,400 B、峰值 111,154,808 B、结束时 61,842,912 B；RSS 峰值 274,284,544 B。
- 存储：state ≈ 1,139,459 B、events ≈ 955,635 B、便携档案 2,096,073 B（72 人物/12 月）；高负载 state 1,264,840 B / events 1,054,470 B / portable 2,320,289 B。
- `invariantFailures = 0`。设备/运行时：`node=v26.12.1 darwin arm64 Apple M4 x10`。
- **发现（非本卡可修）**：实测月 tick p50 ≈ 1.0 s、p95 ≈ 1.7 s，远高于 `M5_TEST_PLAN` 引用的 200 ms 暂定目标；该目标仍为暂定、待总监决定。基线运行与 150 年长跑并行执行，主机负载略影响绝对值，但命令与 JSON 已记录环境。

### 2.5 `npm run report:m5:longrun`（150 年三代分布长跑）— 运行结束但**失败（exit 1）**：三个种子均完成 1800/1800 月推进且 `commandErrors=0`，但最终完整历史校验（`validateM5LongRunArchive` → `validateM5HistoryAgainstState`，约 30.5–30.8 万条事件）各抛出 1 个 `archive_validation` invariant error：`Maximum call stack size exceeded`；`status=error`、`completed=0`（墙钟 11358.4 s）

执行命令（JSON `m5-longrun-150y.json`，日志 `m5-longrun-150y.log`）：

```
npm run report:m5:longrun -- --seeds m5-campaign-1,m5-campaign-2,m5-campaign-3 --months 1800 --output artifacts/m5-playtest-2026-12-15/m5-longrun-150y.json
```

真实结果（命令 exit 1；墙钟 11358.4 s；measuredHead `1a78696`；measuredWorktreeClean=false；种子 m5-campaign-1, m5-campaign-2, m5-campaign-3；每种子请求 1800 月 = 150 年；每 12 月注入 1 名真实 `create_birth` 测试出生以维持人口；确定性=true；运行时 v26.12.1/darwin/arm64）：

| 种子 | worldId | 状态（完成月/请求月） | 出生 | 死亡（年龄/战斗） | 寿命分布（月）min/p50/p90/max & 直方图 | 在世/记录 | 生物最大深度/受控代数/受控继任/空缺 | 家族存活 | 家族首领变更（继任/空缺） | 完整历史事件/字节 | 月 tick p50/p95（ms） | invariant/command 错误 | 最终 hash |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `m5-campaign-1` | `world_be595bbdd948` | error（1800/1800） | 150 | 147（147/0） | 147 样本; min 721.0 / p50 877.0 / p90 978.0 / max 1014.0; under_60y:0, 60_to_70y:35, 70_to_80y:78, 80_to_90y:34, 90y_and_over:0 | 75/222 | 4/4/3/0 | 1/4 | 34（3/31） | 305842/134988762 | 1818.8/2403.5（1800 样本） | 1/0 | `sha256:561e870510c7445e0ff3b918c40fd0ac00756b03255dc2ec8b934ae6c9bf2840` |
  - `m5-campaign-1` 错误：context=archive_validation month=1800 command=none → M5 long-run invariant violation for seed m5-campaign-1: Maximum call stack size exceeded
| `m5-campaign-2` | `world_571803f39536` | error（1800/1800） | 150 | 148（148/0） | 148 样本; min 721.0 / p50 870.0 / p90 984.0 / max 1029.0; under_60y:0, 60_to_70y:37, 70_to_80y:81, 80_to_90y:30, 90y_and_over:0 | 74/222 | 4/4/3/0 | 1/4 | 26（3/23） | 304929/134551611 | 2155.5/2249.2（1800 样本） | 1/0 | `sha256:28bcc0ee5c9fb70a643f82b18148e736704fda64aa8015771958d1aa4d436a4b` |
  - `m5-campaign-2` 错误：context=archive_validation month=1800 command=none → M5 long-run invariant violation for seed m5-campaign-2: Maximum call stack size exceeded
| `m5-campaign-3` | `world_2a2917986756` | error（1800/1800） | 150 | 150（150/0） | 150 样本; min 720.0 / p50 880.0 / p90 974.0 / max 1065.0; under_60y:0, 60_to_70y:40, 70_to_80y:75, 80_to_90y:35, 90y_and_over:0 | 72/222 | 5/5/4/0 | 1/4 | 23（4/19） | 307873/135920049 | 1673.0/1782.0（1800 样本） | 1/0 | `sha256:7f28c24691d594f85a4c4312b7b00d649482a21de588df432cf5b610acba2501` |
  - `m5-campaign-3` 错误：context=archive_validation month=1800 command=none → M5 long-run invariant violation for seed m5-campaign-3: Maximum call stack size exceeded

注：三个种子均 `status=error`，原因同为月末完整历史校验（约 30.5–30.8 万事件）抛出 `Maximum call stack size exceeded`，并非月份推进或命令失败（`commandErrors=0`）。因此本次 150 年长跑**不算通过**；上表分布/检查点/tick 仅作为已采集的观测并附带该缺陷。修复位于 `tools/m5-long-run-report.ts` / 归档完整历史校验层（本卡冻结范围外），已作为阻塞项上报。

跨种子分布：出生 p50 150.0（150..150）；死亡 p50 148.0（147..150）；存活家族 p50 1.0；历史事件 p50 305842.0；历史字节 p50 134988762.0；受控继任 p50 3.0；首领变更 p50 26.0；有效坍缩种子 [无]；invariant 失败种子 [m5-campaign-1, m5-campaign-2, m5-campaign-3]；command 失败种子 [无]

### 2.6 默认寿命规则回归与文档检查

- 默认规则回归（日志 `m5-default-lifespan-regression.log`）：

```
npx vitest run tests/unit/m5Sandbox.test.ts --maxWorkers=1 --reporter=verbose
```

结果：**19/19 通过**；其中 3 条默认回归测试明确通过：`keeps the frozen M2 mortalityBands baseline content unchanged`、`matches frozen M2 mortalityHazardBP for every age 0..1500 at lifespanScaleBp 10000`、`pins the approved M2 band boundaries at the default scale`；另有 4 条属性测试（含 `default settings identity for random age and rules`）。证明标准规则（默认 `lifespanScaleBp=10000`）与 M5 实现前冻结 M2 规则等价、未被缩短场景改写。

- 最终文档检查（日志 `m5-docs-check-final.log`）：`npm run docs:check` → 通过（docs:check passed (37 Markdown files, 32 decisions, local links, README scripts)；exit 0）

### 2.7 三代战役 harness 与浏览器截图命令

```
./node_modules/.bin/tsx artifacts/m5-playtest-2026-12-15/campaign-harness.mts --seed m5-campaign-1 --mode standard --out artifacts/m5-playtest-2026-12-15 --progress <scratch>/campaign-progress --max-generations 3
./node_modules/.bin/tsx artifacts/m5-playtest-2026-12-15/campaign-harness.mts --seed m5-campaign-2 --mode standard --out artifacts/m5-playtest-2026-12-15 --progress <scratch>/campaign-progress --max-generations 3
./node_modules/.bin/tsx artifacts/m5-playtest-2026-12-15/campaign-harness.mts --seed m5-campaign-3 --mode standard --out artifacts/m5-playtest-2026-12-15 --progress <scratch>/campaign-progress --max-generations 3
./node_modules/.bin/tsx artifacts/m5-playtest-2026-12-15/campaign-harness.mts --seed m5-short-1 --mode short --out artifacts/m5-playtest-2026-12-15 --progress <scratch>/campaign-progress --max-generations 3
CHROME_PATH=".../Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" ./node_modules/.bin/tsx artifacts/m5-playtest-2026-12-15/campaign-browser-shots.mts
```

四个 harness 进程与长跑并行执行；输出 `campaign-<seed>.json`、`campaign-<seed>.md`；浏览器截图脚本输出 `campaign-browser-shots-summary.json` 及 38 张 PNG。四个 harness 的真实运行时间与结果见第 4、5 节。

## 3. 自动化浏览器证据（与人工/总监验收分离）

本节只记录自动化 Chromium（headless，Chrome for Testing 159，Playwright-core）与真实引擎 harness 的证据。**这些不是人工试玩，也不是总监验收。**

### 3.1 三代战役协议步骤：预期 vs 实际

| 协议步骤 | 预期 | 实际（自动化） | 结果 |
|---|---|---|---|
| 1 正常入口创建种子世界 | worldId、月 0、revision 0、72/4/6/4/15/4 | `smoke:m5`（m5-campaign-1）与 `campaign-browser-shots`（m5-campaign-2/3、m5-short-1）均从正常入口创建，worldId 与预期一致，初始 `第 0 月`/rev 0，内容计数 72/4/6/4/15/4；harness 从真实 `createM5World` 同种子生成同一 worldId | PASS（自动化） |
| 2 角色/可用动作/禁用原因/桌面+390×844 无溢出 | 可读禁用原因、无水平溢出、关键控件可见 | `smoke:m5` 断言忙碌训练禁用原因、接受合约禁用原因、390×844 控件在视口内、无水平溢出；38 张额外浏览器截图脚本对每张图执行 `scrollWidth <= innerWidth` 断言（0 失败），`campaign-browser-shots-summary.json` 记录每步观察 | PASS（自动化） |
| 3 第 1 代：训练、旅行、合约、战斗或避免、关系、教学 | 每动作有事件/月/rev 记录 | `smoke:m5` 浏览器完成全部动作（含自然教学到完成与导师/关系）；harness 在 m5-campaign-1/2/3 与 m5-short-1 的每一代执行真实 `start_training`、`start_free_travel`、`avoid_conflict`、`start_combat`（切磋）、`create_contract`+`accept_contract`、`start_teaching`，记录事件、月、revision、结算、伤势与关系前后值 | PASS（自动化；合约发行方归属为 staged） |
| 4 第 1 代老化死亡→继承；若家族领导权变更则记录 | 死亡与按规则继承、领导权变更事件 | 三个标准种子第 1 代在标准寿命下于第 628–743 月左右自然死亡（年龄 892–1007 月），触发 `controlled_character_changed`（reason=succession）与第一忍者集团 `clan_leader_changed`；`smoke:m5`（缩短场景）在第 16 月观察到受控死亡与继任（第1席位持有者→凌风） | PASS（自动化；第 1 代标准死亡来自 harness，非浏览器） |
| 5 第 2 代重复关键动作、死亡/继承、检查点 | 与第 1 代同字段 | harness 第 2 代完成训练/教学/避免/战斗/合约/旅行并自然死亡/继承（见第 4 节） | PASS（自动化；非浏览器） |
| 6 第 3 代重复关键动作至可记录生命阶段；三代 ID/姓名不同 | 三代不同角色与完整继承链 | harness 第 3 代完成动作并自然死亡/继承至第 4 位受控角色；每种子三代受控角色 ID/姓名不同（第1席位持有者 → 凌风/何夕/严霜 等，详见第 4 节） | PASS（自动化；非浏览器） |
| 7 每代/跨代保存→刷新→重开；导出→全新存储→重开 | 状态/历史/健康/合约/关系/家族/沙盒一致 | `smoke:m5` 步骤 3/14/15：保存→刷新→重开与导出(2,161,244 B)→全新分区导入→重开一致；harness 第 1 代早期检查点经真实 `M5EngineService`/IndexedDB 完成保存→读取→重开与导出→全新存储导入→重开，11 项对照（hash/月/rev/受控/关系/导师/健康/合约/家族首领/沙盒/事件序号）全部保持（见第 4 节） | PASS（自动化） |
| 8 历史视图与沙盒设置；设置可配置/持久化并显式标注 | 历史可从完整档案浏览；沙盒变更审计且非标准标注 | `smoke:m5` 步骤 10–12：历史 1,000+ 档案事件分页/筛选/传记、完整档案标注；沙盒 10000→2500、非标准标签“标准规则未被改写”、审计事件与事件流记录，并在重开/导出导入后保持。另 38 张截图覆盖 m5-campaign-2/3 历史视图与标准 10000 沙盒、m5-short-1 非标准 2500 沙盒与历史。 | PASS（自动化） |
| 9 390×844 重复完整动作与保存/重开；无溢出、键盘/焦点 | 移动视口可完成一条完整动作与保存路径 | `smoke:m5` 步骤 2/3/16 在 390×844 完成移动训练、保存/刷新/重开、历史/传记操作，断言控件在 390px 内、`:focus-visible` 2px+ 轮廓、无水平溢出；截图含 `-mobile-390x844.png` | PASS（自动化；视口模拟，非物理触屏） |
| 10 汇总报告、截图、未覆盖项、缺陷与命令；提交审查/总监 | 报告与证据齐备，区分人工/总监 | 本报告 + 证据目录 + 分支提交；明确标注人工/总监验收待定（第 9 节） | 证据已产出；人工/总监验收待定 |

### 3.2 截图清单（桌面 1280×900 与移动 390×844，命名 `<world-id>-NN-<step>-desktop.png` / `-mobile-390x844.png`）

- `world_be595bbdd948`（seed `m5-campaign-1`，`smoke:m5`，缩短寿命 2500 的自动化浏览器流程）32 张：`01-fresh-world`、`02-training-mobile`、`03-mobile-save-reopen`、`04-travel`、`05-avoid-conflict`、`06-combat`、`07-teaching-relationships-clan`、`08-staged-contract-import`、`09-contract-accepted`、`10-history-browse-filter`、`11-history-biography`、`12-sandbox-settings`、`13-death-succession`、`14-save-reload-reopen`、`15-export-import-reopen`、`16-mobile-verification`（各 desktop + mobile-390x844）。
- `world_571803f39536`（seed `m5-campaign-2`）16 张：`01-campaign-fresh-world`、`02-campaign-training`、`03-campaign-travel`、`04-campaign-avoid-conflict`、`05-campaign-combat`、`06-campaign-save-reload-reopen`、`07-campaign-history`、`08-campaign-sandbox-standard`（各 desktop + mobile-390x844）。
- `world_2a2917986756`（seed `m5-campaign-3`）16 张：步骤同上（`01..08`）。
- `world_8efec3a50872`（seed `m5-short-1`）6 张：`01-campaign-fresh-world`、`02-campaign-sandbox-2500`、`03-campaign-history`（各 desktop + mobile-390x844）。
- 全部 70 张截图均位于证据目录；`smoke:m5` 写入 32 张（其与 M5-22 已提交截图同名同状态；已恢复已提交原件以遵守不修改既有工件边界），额外脚本写入 38 张。截图是真实页面截图，未重绘。

浏览器观察（`campaign-browser-shots-summary.json`）：m5-campaign-2 训练后体术 92 点、m5-campaign-3 训练后体术 109 点（同种子训练随机 XP 差异），战斗分别“目标达成”并各有 1 次躯干伤势，保存→刷新→重开保留 `第 4 月`/rev 8，历史档案分别 752 / 753 条且“不可用 0 条”，标准沙盒 10000 标记“（标准）”；m5-short-1 沙盒 10000→2500 且标签“（非标准：已改动寿命缩放，标准规则未被改写）”，历史 81 条。所有会话 `errors: []`。

## 4. 三代战役证据（真实 M5 引擎 harness，标准寿命规则）

四个战役由 `campaign-harness.mts` 以真实 M5 引擎原语（`createM5World`、`executeM5Command`、`advanceM5Month` + `M5RunArchiveTracker`，与 `tools/m5-long-run-report.ts` 相同原语）驱动；每个种子独立进程：

- 继承人通过真实 `create_birth` 命令创建（UI 无此控件；模板按代选择 `shinobi-m5:character-01/17/41` 以产生不同姓名），继承沿用冻结 M2 排序 `selectPoliticsSuccessionHeir`（亲生子女 tier 0）。
- 合约：先执行真实 `create_contract`，随后把该合约与 `contract_created` 事件的 `issuerCharacterId` 改到另一名在世角色（staged），以便受控角色以非发行方身份执行真实 `accept_contract`；这是公共命令面仅能由受控角色发起的限制，已在每条记录 `stagedIssuer` 披露。
- 每代动作：训练体术→创建继承人→以教师身份完成教学（导师链接/关系变化）→avoid_conflict→sparring 战斗（`start_combat`）→一份目标为当前所在地的合约（接受即完成+结算）与一份远目标合约（受控死亡时失败 `recipient_death` 并结算）→自由旅行→推进真实月份（`interruptionPolicy: 'important-events'`）直到受控角色按标准寿命自然死亡并继承。
- 每代结束运行 `checkM5WorldInvariants` 与 `validateM5HistoryAgainstState`（完整历史严格校验）；第 1 代早期检查点额外执行真实 `M5EngineService` + `openM5SaveStore` 保存/读取/重开/导出/全新存储导入/重开对照。
- 标准寿命规则未作任何修改（`lifespanScaleBp=10000`）。

<!-- CAMPAIGN-SECTIONS-BEGIN -->
### 种子 `m5-campaign-1`（worldId `world_be595bbdd948`，标准寿命 lifespanScaleBp=10000）

- 记录文件：[`campaign-m5-campaign-1.json`](../artifacts/m5-playtest-2026-12-15/campaign-m5-campaign-1.json)、[`campaign-m5-campaign-1.md`](../artifacts/m5-playtest-2026-12-15/campaign-m5-campaign-1.md)
- 内容清单：{"namedNpcs":72,"clans":4,"settlements":6,"bloodlines":4,"techniques":15,"professions":4}
- 起始检查点：month 0，revision 0，hash `sha256:3bde37551aa8b762c908279e6ce78c518a0a375d4f43ef4aff61ea47dcc45633`
- 受控角色链：第1代 character_3686696e884b → 第2代 character_10d6b8ca7c47 → 第3代 character_194afb5c685c → 第4代 character_35b81a32704d
- 最终状态：month 1388，revision 1418，hash `sha256:b7c5eeee381643e8bac266c814b10e45b63e79b058161eb281d169fcd4c98f66`，在世 1/75，完整历史事件 94835，历史字节 43787331
- 运行时：推进 1388 月；引擎 tick 合计 3136022 ms；墙钟 3443809 ms
- 取值校验：checkM5WorldInvariants=通过；validateM5HistoryAgainstState=通过

| 代 | 玩家角色（ID/名称/template） | 起点（月/rev/hash） | 终点（月/rev/hash） | 死亡（月/年龄/原因） | 继承（规则/继承人） | 训练/教学 | 避免冲突 | 战斗 | 合约 | 旅行 | 家族领导权变更 | 保存/导出往返 | 档案校验 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 第1席位持有者（character_3686696e884b，shinobi-m3:character-holder-s1，出生月 -264） | 0/0/`3bde37551aa8` | 628/638/`b51bc8959b15` | 第 628 月 · 年龄 892 月（约 74.33 岁）· 原因 age | 第1席位持有者 → 凌风（character_10d6b8ca7c47，继承时年龄 627 月，succession） | 体术 → 凌风，4 月完成=true | avoid_conflict 成功（邹沉） | sparring vs 凌风，outcome=objective_failed，轮次=4，伤势事件=2 | g1-contract-complete: accept=true → completed+settled；g1-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 19 | 通过（1389259 字节，sha256 86134e5de0e2…） | 通过 |
| 2 | 凌风（character_10d6b8ca7c47，shinobi-m5:character-01，出生月 1） | 628/638/`b51bc8959b15` | 872/892/`1c29afb224b8` | 第 872 月 · 年龄 871 月（约 72.58 岁）· 原因 age | 凌风 → 何夕（character_194afb5c685c，继承时年龄 243 月，succession） | 体术 → 何夕，4 月完成=true | avoid_conflict 成功（凌风） | sparring vs 何夕，outcome=objective_failed，轮次=4，伤势事件=2 | g2-contract-complete: accept=true → completed+settled；g2-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 15 | 本代未运行 | 通过 |
| 3 | 何夕（character_194afb5c685c，shinobi-m5:character-17，出生月 629） | 872/892/`1c29afb224b8` | 1388/1418/`b7c5eeee3816` | 第 1388 月 · 年龄 759 月（约 63.25 岁）· 原因 age | 何夕 → 严霜（character_35b81a32704d，继承时年龄 515 月，succession） | 体术 → 严霜，4 月完成=true | avoid_conflict 成功（严霜） | sparring vs 严霜，outcome=objective_succeeded，轮次=6，伤势事件=2 | g3-contract-complete: accept=true → completed+settled；g3-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 2 | 本代未运行 | 通过 |

- 第 1 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 1 代检查点：generation-1-start:month=0,rev=0,hash=3bde37551aa8；generation-1-after-training:month=1,rev=2,hash=a27d641f7b4b；generation-1-after-teaching:month=5,rev=8,hash=d4d30f5b271c；generation-1-after-combat:month=5,rev=10,hash=48068bb13ea9；generation-1-after-contracts:month=5,rev=14,hash=c81ae9660a8f；generation-1-after-travel:month=7,rev=17,hash=9948858d908f；generation-1-end:month=628,rev=638,hash=b51bc8959b15；generation-1-succession:month=628,rev=638,hash=b51bc8959b15
- 第 1 代截图：`world_be595bbdd948-01-fresh-world-desktop.png`、`world_be595bbdd948-01-fresh-world-mobile-390x844.png`、`world_be595bbdd948-02-training-mobile-desktop.png`、`world_be595bbdd948-02-training-mobile-mobile-390x844.png`、`world_be595bbdd948-03-mobile-save-reopen-desktop.png`、`world_be595bbdd948-03-mobile-save-reopen-mobile-390x844.png`、`world_be595bbdd948-04-travel-desktop.png`、`world_be595bbdd948-04-travel-mobile-390x844.png`、`world_be595bbdd948-05-avoid-conflict-desktop.png`、`world_be595bbdd948-05-avoid-conflict-mobile-390x844.png`、`world_be595bbdd948-06-combat-desktop.png`、`world_be595bbdd948-06-combat-mobile-390x844.png`、`world_be595bbdd948-07-teaching-relationships-clan-desktop.png`、`world_be595bbdd948-07-teaching-relationships-clan-mobile-390x844.png`、`world_be595bbdd948-08-staged-contract-import-desktop.png`、`world_be595bbdd948-08-staged-contract-import-mobile-390x844.png`、`world_be595bbdd948-09-contract-accepted-desktop.png`、`world_be595bbdd948-09-contract-accepted-mobile-390x844.png`、`world_be595bbdd948-10-history-browse-filter-desktop.png`、`world_be595bbdd948-10-history-browse-filter-mobile-390x844.png`、`world_be595bbdd948-11-history-biography-desktop.png`、`world_be595bbdd948-11-history-biography-mobile-390x844.png`、`world_be595bbdd948-12-sandbox-settings-desktop.png`、`world_be595bbdd948-12-sandbox-settings-mobile-390x844.png`、`world_be595bbdd948-13-death-succession-desktop.png`、`world_be595bbdd948-13-death-succession-mobile-390x844.png`、`world_be595bbdd948-14-save-reload-reopen-desktop.png`、`world_be595bbdd948-14-save-reload-reopen-mobile-390x844.png`、`world_be595bbdd948-15-export-import-reopen-desktop.png`、`world_be595bbdd948-15-export-import-reopen-mobile-390x844.png`、`world_be595bbdd948-16-mobile-verification-desktop.png`、`world_be595bbdd948-16-mobile-verification-mobile-390x844.png`。第 1 代有浏览器截屏（独立浏览器会话，同 seed/worldId；smoke:m5 为缩短寿命浏览器流程，其余为引擎 harness 状态记录）。
- 第 1 代未覆盖/说明：profession selection/acquisition: controlled character is the frozen M3 holder template (professionId null); no M5 command or UI control assigns or changes a character profession；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character
- 第 2 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 2 代检查点：generation-2-start:month=628,rev=638,hash=b51bc8959b15；generation-2-after-training:month=629,rev=640,hash=3cd29bc59132；generation-2-after-teaching:month=633,rev=646,hash=5d8496a1fe39；generation-2-after-combat:month=633,rev=648,hash=3d7ad426dd6e；generation-2-after-contracts:month=633,rev=652,hash=02bc954475b5；generation-2-after-travel:month=635,rev=655,hash=29cc35a24ae0；generation-2-end:month=872,rev=892,hash=1c29afb224b8；generation-2-succession:month=872,rev=892,hash=1c29afb224b8
- 第 2 代截图：无（见说明）。浏览器截图覆盖种子第 1 代早期检查点（同一 seed 的独立浏览器会话，世界 ID 相同但状态与引擎 harness 战役不共享）；第 2/3 代状态由引擎 harness 记录（月份/revision/hash 见检查点），未在浏览器中重放，原因：M5 UI 没有 create_birth/create_contract 控件，且第 2/3 代完整历史档案超过 8 MiB 便携导出/导入上限（M5-P-04）；死亡/继承界面证据见 smoke:m5 的 13-death-succession 截图。
- 第 2 代未覆盖/说明：profession selection/acquisition: controlled character is the frozen M3 holder template (professionId null); no M5 command or UI control assigns or changes a character profession；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character；save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)
- 第 3 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 3 代检查点：generation-3-start:month=872,rev=892,hash=1c29afb224b8；generation-3-after-training:month=873,rev=894,hash=3151c0a8daf5；generation-3-after-teaching:month=877,rev=900,hash=f67f6e04a8fe；generation-3-after-combat:month=877,rev=902,hash=95bbd571b629；generation-3-after-contracts:month=877,rev=906,hash=d13ad74e1140；generation-3-after-travel:month=879,rev=909,hash=0143351c836e；generation-3-end:month=1388,rev=1418,hash=b7c5eeee3816；generation-3-succession:month=1388,rev=1418,hash=b7c5eeee3816
- 第 3 代截图：无（见说明）。浏览器截图覆盖种子第 1 代早期检查点（同一 seed 的独立浏览器会话，世界 ID 相同但状态与引擎 harness 战役不共享）；第 2/3 代状态由引擎 harness 记录（月份/revision/hash 见检查点），未在浏览器中重放，原因：M5 UI 没有 create_birth/create_contract 控件，且第 2/3 代完整历史档案超过 8 MiB 便携导出/导入上限（M5-P-04）；死亡/继承界面证据见 smoke:m5 的 13-death-succession 截图。
- 第 3 代未覆盖/说明：profession selection/acquisition: controlled character is the frozen M3 holder template (professionId null); no M5 command or UI control assigns or changes a character profession；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character；save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)
- 家族领导权变更事件总数（该种子全历史）：34
- 受控角色担任首领家族的继任事件：第628月 第一忍者集团 第1席位持有者→凌风（succession）；第872月 第一忍者集团 凌风→何夕（succession）；第1388月 第一忍者集团 何夕→严霜（succession）

### 种子 `m5-campaign-2`（worldId `world_571803f39536`，标准寿命 lifespanScaleBp=10000）

- 记录文件：[`campaign-m5-campaign-2.json`](../artifacts/m5-playtest-2026-12-15/campaign-m5-campaign-2.json)、[`campaign-m5-campaign-2.md`](../artifacts/m5-playtest-2026-12-15/campaign-m5-campaign-2.md)
- 内容清单：{"namedNpcs":72,"clans":4,"settlements":6,"bloodlines":4,"techniques":15,"professions":4}
- 起始检查点：month 0，revision 0，hash `sha256:01797d65530550a58eac8bc3d49629adf2b7757717e3858441889ec6eb165228`
- 受控角色链：第1代 character_6a83729a3572 → 第2代 character_3fb89701a778 → 第3代 character_137696421d7e → 第4代 character_739a305b3772
- 最终状态：month 1622，revision 1653，hash `sha256:ac2990422c9af6538183182c5992b54177b333f3ff48db4e2d9be87a74f124d0`，在世 1/75，完整历史事件 95210，历史字节 44520294
- 运行时：推进 1622 月；引擎 tick 合计 3730450 ms；墙钟 4042006 ms
- 取值校验：checkM5WorldInvariants=通过；validateM5HistoryAgainstState=通过

| 代 | 玩家角色（ID/名称/template） | 起点（月/rev/hash） | 终点（月/rev/hash） | 死亡（月/年龄/原因） | 继承（规则/继承人） | 训练/教学 | 避免冲突 | 战斗 | 合约 | 旅行 | 家族领导权变更 | 保存/导出往返 | 档案校验 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 第1席位持有者（character_6a83729a3572，shinobi-m3:character-holder-s1，出生月 -264） | 0/0/`01797d655305` | 743/754/`dd6f1ad904e3` | 第 743 月 · 年龄 1007 月（约 83.92 岁）· 原因 age | 第1席位持有者 → 凌风（character_3fb89701a778，继承时年龄 741 月，succession） | 体术 → 凌风，4 月完成=true | avoid_conflict 成功（凌风） | sparring vs 凌风，outcome=objective_succeeded，轮次=4，伤势事件=2 | g1-contract-complete: accept=true → completed+settled；g1-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 23 | 通过（1543879 字节，sha256 2868faabb284…） | 通过 |
| 2 | 凌风（character_3fb89701a778，shinobi-m5:character-01，出生月 2） | 743/754/`dd6f1ad904e3` | 854/875/`d23d718045f8` | 第 854 月 · 年龄 852 月（约 71 岁）· 原因 age | 凌风 → 何夕（character_137696421d7e，继承时年龄 110 月，succession） | 体术 → 何夕，4 月完成=true | avoid_conflict 成功（何夕） | sparring vs 何夕，outcome=objective_failed，轮次=4，伤势事件=2 | g2-contract-complete: accept=true → completed+settled；g2-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 3 | 本代未运行 | 通过 |
| 3 | 何夕（character_137696421d7e，shinobi-m5:character-17，出生月 744） | 854/875/`d23d718045f8` | 1622/1653/`ac2990422c9a` | 第 1622 月 · 年龄 878 月（约 73.17 岁）· 原因 age | 何夕 → 严霜（character_739a305b3772，继承时年龄 698 月，succession） | 体术 → 严霜，4 月完成=true | avoid_conflict 成功（严霜） | sparring vs 严霜，outcome=objective_succeeded，轮次=4，伤势事件=2 | g3-contract-complete: accept=true → completed+settled；g3-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 2 | 本代未运行 | 通过 |

- 第 1 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 1 代检查点：generation-1-start:month=0,rev=0,hash=01797d655305；generation-1-after-training:month=2,rev=4,hash=6d19821a446f；generation-1-after-teaching:month=6,rev=10,hash=63cc8cff2426；generation-1-after-combat:month=6,rev=12,hash=772671b0cb0e；generation-1-after-contracts:month=6,rev=16,hash=ae8e42be1fe1；generation-1-after-travel:month=8,rev=19,hash=a1cd03e19ce6；generation-1-end:month=743,rev=754,hash=dd6f1ad904e3；generation-1-succession:month=743,rev=754,hash=dd6f1ad904e3
- 第 1 代截图：`world_571803f39536-01-campaign-fresh-world-desktop.png`、`world_571803f39536-01-campaign-fresh-world-mobile-390x844.png`、`world_571803f39536-02-campaign-training-desktop.png`、`world_571803f39536-02-campaign-training-mobile-390x844.png`、`world_571803f39536-03-campaign-travel-desktop.png`、`world_571803f39536-03-campaign-travel-mobile-390x844.png`、`world_571803f39536-04-campaign-avoid-conflict-desktop.png`、`world_571803f39536-04-campaign-avoid-conflict-mobile-390x844.png`、`world_571803f39536-05-campaign-combat-desktop.png`、`world_571803f39536-05-campaign-combat-mobile-390x844.png`、`world_571803f39536-06-campaign-save-reload-reopen-desktop.png`、`world_571803f39536-06-campaign-save-reload-reopen-mobile-390x844.png`、`world_571803f39536-07-campaign-history-desktop.png`、`world_571803f39536-07-campaign-history-mobile-390x844.png`、`world_571803f39536-08-campaign-sandbox-standard-desktop.png`、`world_571803f39536-08-campaign-sandbox-standard-mobile-390x844.png`。第 1 代有浏览器截屏（独立浏览器会话，同 seed/worldId；smoke:m5 为缩短寿命浏览器流程，其余为引擎 harness 状态记录）。
- 第 1 代未覆盖/说明：profession selection/acquisition: controlled character is the frozen M3 holder template (professionId null); no M5 command or UI control assigns or changes a character profession；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character
- 第 2 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 2 代检查点：generation-2-start:month=743,rev=754,hash=dd6f1ad904e3；generation-2-after-training:month=744,rev=756,hash=39b78d7b0898；generation-2-after-teaching:month=748,rev=762,hash=04ff3c347fe9；generation-2-after-combat:month=748,rev=764,hash=5c7e41301f1c；generation-2-after-contracts:month=748,rev=768,hash=9421b45ab932；generation-2-after-travel:month=750,rev=771,hash=272a19a537b6；generation-2-end:month=854,rev=875,hash=d23d718045f8；generation-2-succession:month=854,rev=875,hash=d23d718045f8
- 第 2 代截图：无（见说明）。浏览器截图覆盖种子第 1 代早期检查点（同一 seed 的独立浏览器会话，世界 ID 相同但状态与引擎 harness 战役不共享）；第 2/3 代状态由引擎 harness 记录（月份/revision/hash 见检查点），未在浏览器中重放，原因：M5 UI 没有 create_birth/create_contract 控件，且第 2/3 代完整历史档案超过 8 MiB 便携导出/导入上限（M5-P-04）；死亡/继承界面证据见 smoke:m5 的 13-death-succession 截图。
- 第 2 代未覆盖/说明：profession selection/acquisition: controlled character is the frozen M3 holder template (professionId null); no M5 command or UI control assigns or changes a character profession；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character；save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)
- 第 3 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 3 代检查点：generation-3-start:month=854,rev=875,hash=d23d718045f8；generation-3-after-training:month=855,rev=877,hash=6f168432231b；generation-3-after-teaching:month=928,rev=952,hash=4fb974e073ec；generation-3-after-combat:month=928,rev=954,hash=31fa3c642909；generation-3-after-contracts:month=928,rev=958,hash=9550af4ea164；generation-3-after-travel:month=930,rev=961,hash=b21bf47db4ce；generation-3-end:month=1622,rev=1653,hash=ac2990422c9a；generation-3-succession:month=1622,rev=1653,hash=ac2990422c9a
- 第 3 代截图：无（见说明）。浏览器截图覆盖种子第 1 代早期检查点（同一 seed 的独立浏览器会话，世界 ID 相同但状态与引擎 harness 战役不共享）；第 2/3 代状态由引擎 harness 记录（月份/revision/hash 见检查点），未在浏览器中重放，原因：M5 UI 没有 create_birth/create_contract 控件，且第 2/3 代完整历史档案超过 8 MiB 便携导出/导入上限（M5-P-04）；死亡/继承界面证据见 smoke:m5 的 13-death-succession 截图。
- 第 3 代未覆盖/说明：profession selection/acquisition: controlled character is the frozen M3 holder template (professionId null); no M5 command or UI control assigns or changes a character profession；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character；save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)
- 家族领导权变更事件总数（该种子全历史）：26
- 受控角色担任首领家族的继任事件：第743月 第一忍者集团 第1席位持有者→凌风（succession）；第854月 第一忍者集团 凌风→何夕（succession）；第1622月 第一忍者集团 何夕→严霜（succession）

### 种子 `m5-campaign-3`（worldId `world_2a2917986756`，标准寿命 lifespanScaleBp=10000）

- 记录文件：[`campaign-m5-campaign-3.json`](../artifacts/m5-playtest-2026-12-15/campaign-m5-campaign-3.json)、[`campaign-m5-campaign-3.md`](../artifacts/m5-playtest-2026-12-15/campaign-m5-campaign-3.md)
- 内容清单：{"namedNpcs":72,"clans":4,"settlements":6,"bloodlines":4,"techniques":15,"professions":4}
- 起始检查点：month 0，revision 0，hash `sha256:89614b417b869c2b08dc6b760bdc581d98a0e0ceb9e942947e8517d8f753e5cf`
- 受控角色链：第1代 character_8031d2bc2f06 → 第2代 character_632138bdadaf → 第3代 character_b20e09bdcdaa → 第4代 character_8c5545af5c93
- 最终状态：month 1656，revision 1686，hash `sha256:238dd6b91e3882c4817f2ae2639b3300b7a91937ee7494d2e63e6d833578a164`，在世 1/75，完整历史事件 95998，历史字节 44941877
- 运行时：推进 1656 月；引擎 tick 合计 3710692 ms；墙钟 4012708 ms
- 取值校验：checkM5WorldInvariants=通过；validateM5HistoryAgainstState=通过

| 代 | 玩家角色（ID/名称/template） | 起点（月/rev/hash） | 终点（月/rev/hash） | 死亡（月/年龄/原因） | 继承（规则/继承人） | 训练/教学 | 避免冲突 | 战斗 | 合约 | 旅行 | 家族领导权变更 | 保存/导出往返 | 档案校验 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 第1席位持有者（character_8031d2bc2f06，shinobi-m3:character-holder-s1，出生月 -264） | 0/0/`89614b417b86` | 689/699/`0ec1be9c19cb` | 第 689 月 · 年龄 953 月（约 79.42 岁）· 原因 age | 第1席位持有者 → 凌风（character_632138bdadaf，继承时年龄 688 月，succession） | 体术 → 凌风，3 月完成=true | avoid_conflict 成功（严霜） | sparring vs 严霜，outcome=objective_succeeded，轮次=4，伤势事件=2 | g1-contract-complete: accept=true → completed+settled；g1-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 19 | 通过（1227675 字节，sha256 24da8d9ecd6c…） | 通过 |
| 2 | 凌风（character_632138bdadaf，shinobi-m5:character-01，出生月 1） | 689/699/`0ec1be9c19cb` | 863/883/`387d493a28ea` | 第 863 月 · 年龄 862 月（约 71.83 岁）· 原因 age | 凌风 → 何夕（character_b20e09bdcdaa，继承时年龄 173 月，succession） | 体术 → 何夕，3 月完成=true | avoid_conflict 成功（凌风） | sparring vs 何夕，outcome=objective_succeeded，轮次=5，伤势事件=2 | g2-contract-complete: accept=true → completed+settled；g2-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 3 | 本代未运行 | 通过 |
| 3 | 何夕（character_b20e09bdcdaa，shinobi-m5:character-17，出生月 690） | 863/883/`387d493a28ea` | 1656/1686/`238dd6b91e38` | 第 1656 月 · 年龄 966 月（约 80.5 岁）· 原因 age | 何夕 → 严霜（character_8c5545af5c93，继承时年龄 786 月，succession） | 体术 → 严霜，3 月完成=true | avoid_conflict 成功（严霜） | sparring vs 严霜，outcome=objective_failed，轮次=4，伤势事件=2 | g3-contract-complete: accept=true → completed+settled；g3-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 2 | 本代未运行 | 通过 |

- 第 1 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 1 代检查点：generation-1-start:month=0,rev=0,hash=89614b417b86；generation-1-after-training:month=1,rev=2,hash=3d72e7827d69；generation-1-after-teaching:month=4,rev=7,hash=05cc98d21e8b；generation-1-after-combat:month=4,rev=9,hash=6884c49f3fd2；generation-1-after-contracts:month=4,rev=13,hash=37eae9bd187b；generation-1-after-travel:month=6,rev=16,hash=300925eb0cd4；generation-1-end:month=689,rev=699,hash=0ec1be9c19cb；generation-1-succession:month=689,rev=699,hash=0ec1be9c19cb
- 第 1 代截图：`world_2a2917986756-01-campaign-fresh-world-desktop.png`、`world_2a2917986756-01-campaign-fresh-world-mobile-390x844.png`、`world_2a2917986756-02-campaign-training-desktop.png`、`world_2a2917986756-02-campaign-training-mobile-390x844.png`、`world_2a2917986756-03-campaign-travel-desktop.png`、`world_2a2917986756-03-campaign-travel-mobile-390x844.png`、`world_2a2917986756-04-campaign-avoid-conflict-desktop.png`、`world_2a2917986756-04-campaign-avoid-conflict-mobile-390x844.png`、`world_2a2917986756-05-campaign-combat-desktop.png`、`world_2a2917986756-05-campaign-combat-mobile-390x844.png`、`world_2a2917986756-06-campaign-save-reload-reopen-desktop.png`、`world_2a2917986756-06-campaign-save-reload-reopen-mobile-390x844.png`、`world_2a2917986756-07-campaign-history-desktop.png`、`world_2a2917986756-07-campaign-history-mobile-390x844.png`、`world_2a2917986756-08-campaign-sandbox-standard-desktop.png`、`world_2a2917986756-08-campaign-sandbox-standard-mobile-390x844.png`。第 1 代有浏览器截屏（独立浏览器会话，同 seed/worldId；smoke:m5 为缩短寿命浏览器流程，其余为引擎 harness 状态记录）。
- 第 1 代未覆盖/说明：profession selection/acquisition: controlled character is the frozen M3 holder template (professionId null); no M5 command or UI control assigns or changes a character profession；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character
- 第 2 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 2 代检查点：generation-2-start:month=689,rev=699,hash=0ec1be9c19cb；generation-2-after-training:month=690,rev=701,hash=6efc72238d32；generation-2-after-teaching:month=693,rev=706,hash=290fe2134b8d；generation-2-after-combat:month=693,rev=708,hash=832c5b29642c；generation-2-after-contracts:month=693,rev=712,hash=d6f169fcb593；generation-2-after-travel:month=695,rev=715,hash=38438bcb6917；generation-2-end:month=863,rev=883,hash=387d493a28ea；generation-2-succession:month=863,rev=883,hash=387d493a28ea
- 第 2 代截图：无（见说明）。浏览器截图覆盖种子第 1 代早期检查点（同一 seed 的独立浏览器会话，世界 ID 相同但状态与引擎 harness 战役不共享）；第 2/3 代状态由引擎 harness 记录（月份/revision/hash 见检查点），未在浏览器中重放，原因：M5 UI 没有 create_birth/create_contract 控件，且第 2/3 代完整历史档案超过 8 MiB 便携导出/导入上限（M5-P-04）；死亡/继承界面证据见 smoke:m5 的 13-death-succession 截图。
- 第 2 代未覆盖/说明：profession selection/acquisition: controlled character is the frozen M3 holder template (professionId null); no M5 command or UI control assigns or changes a character profession；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character；save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)
- 第 3 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 3 代检查点：generation-3-start:month=863,rev=883,hash=387d493a28ea；generation-3-after-training:month=864,rev=885,hash=d544125e3bbf；generation-3-after-teaching:month=873,rev=896,hash=98a5af744cbf；generation-3-after-combat:month=873,rev=898,hash=568bd3cf1a96；generation-3-after-contracts:month=873,rev=902,hash=fbe1cff4a70e；generation-3-after-travel:month=875,rev=905,hash=6787d84d64dc；generation-3-end:month=1656,rev=1686,hash=238dd6b91e38；generation-3-succession:month=1656,rev=1686,hash=238dd6b91e38
- 第 3 代截图：无（见说明）。浏览器截图覆盖种子第 1 代早期检查点（同一 seed 的独立浏览器会话，世界 ID 相同但状态与引擎 harness 战役不共享）；第 2/3 代状态由引擎 harness 记录（月份/revision/hash 见检查点），未在浏览器中重放，原因：M5 UI 没有 create_birth/create_contract 控件，且第 2/3 代完整历史档案超过 8 MiB 便携导出/导入上限（M5-P-04）；死亡/继承界面证据见 smoke:m5 的 13-death-succession 截图。
- 第 3 代未覆盖/说明：profession selection/acquisition: controlled character is the frozen M3 holder template (professionId null); no M5 command or UI control assigns or changes a character profession；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character；save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)
- 家族领导权变更事件总数（该种子全历史）：22
- 受控角色担任首领家族的继任事件：第689月 第一忍者集团 第1席位持有者→凌风（succession）；第863月 第一忍者集团 凌风→何夕（succession）；第1656月 第一忍者集团 何夕→严霜（succession）

### 种子 `m5-short-1`（worldId `world_8efec3a50872`，缩短场景 lifespanScaleBp=2500）

- 记录文件：[`campaign-m5-short-1.json`](../artifacts/m5-playtest-2026-12-15/campaign-m5-short-1.json)、[`campaign-m5-short-1.md`](../artifacts/m5-playtest-2026-12-15/campaign-m5-short-1.md)
- 内容清单：{"namedNpcs":72,"clans":4,"settlements":6,"bloodlines":4,"techniques":15,"professions":4}
- 起始检查点：month 0，revision 1，hash `sha256:50b0747365c1ca3887b948b789d90f92bcc38373768ea80bce0399d30754c1a2`
- 受控角色链：第1代 character_5cd3e9220752 → 第2代 character_d45969b4ad96 → 第3代 character_e601e0235940 → 第4代 character_1394c4031604
- 最终状态：month 455，revision 480，hash `sha256:db24c78d4501ffaf81412f119b6d51a68384d6a7c702a9f04abf6164d0ae72e8`，在世 1/75，完整历史事件 6783，历史字节 4010896
- 运行时：推进 455 月；引擎 tick 合计 1075275 ms；墙钟 1179213 ms
- 取值校验：checkM5WorldInvariants=通过；validateM5HistoryAgainstState=通过

| 代 | 玩家角色（ID/名称/template） | 起点（月/rev/hash） | 终点（月/rev/hash） | 死亡（月/年龄/原因） | 继承（规则/继承人） | 训练/教学 | 避免冲突 | 战斗 | 合约 | 旅行 | 家族领导权变更 | 保存/导出往返 | 档案校验 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 第1席位持有者（character_5cd3e9220752，shinobi-m3:character-holder-s1，出生月 -264） | 0/1/`50b0747365c1` | 6/11/`12e06375f647` | 第 6 月 · 年龄 270 月（约 22.5 岁）· 原因 age | 第1席位持有者 → 凌风（character_d45969b4ad96，继承时年龄 4 月，succession） | 体术 → 凌风，4 月完成=true | 未执行 | 未执行（NO_COLOCATED_IDLE_OPPONENT） |  | 未执行 | 3 | 通过（1087568 字节，sha256 0685062c711e…） | 通过 |
| 2 | 凌风（character_d45969b4ad96，shinobi-m5:character-01，出生月 2） | 6/11/`12e06375f647` | 260/275/`344e201d4c03` | 第 260 月 · 年龄 258 月（约 21.5 岁）· 原因 age | 凌风 → 何夕（character_e601e0235940，继承时年龄 78 月，succession） | 体术 → 何夕，4 月完成=true | avoid_conflict 成功（何夕） | sparring vs 何夕，outcome=objective_failed，轮次=5，伤势事件=2 | g2-contract-complete: accept=true → completed+settled；g2-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 13 | 本代未运行 | 通过 |
| 3 | 何夕（character_e601e0235940，shinobi-m5:character-17，出生月 182） | 260/275/`344e201d4c03` | 455/480/`db24c78d4501` | 第 455 月 · 年龄 273 月（约 22.75 岁）· 原因 age | 何夕 → 严霜（character_1394c4031604，继承时年龄 93 月，succession） | 体术 → 严霜，4 月完成=true | avoid_conflict 成功（严霜） | sparring vs 严霜，outcome=objective_failed，轮次=5，伤势事件=2 | g3-contract-complete: accept=true → completed+settled；g3-contract-fail-at-death: accept=true → failed+settled | → 河畔渡口，到达=true，2 月 | 2 | 本代未运行 | 通过 |

- 第 1 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 1 代检查点：generation-1-start:month=0,rev=1,hash=50b0747365c1；generation-1-after-training:month=2,rev=5,hash=36918ca89f61；generation-1-after-combat:month=6,rev=11,hash=12e06375f647；generation-1-after-contracts:month=6,rev=11,hash=12e06375f647；generation-1-after-teaching:month=6,rev=11,hash=12e06375f647；generation-1-after-travel:month=6,rev=11,hash=12e06375f647；generation-1-end:month=6,rev=11,hash=12e06375f647；generation-1-succession:month=6,rev=11,hash=12e06375f647
- 第 1 代截图：`world_8efec3a50872-01-campaign-fresh-world-desktop.png`、`world_8efec3a50872-01-campaign-fresh-world-mobile-390x844.png`、`world_8efec3a50872-02-campaign-sandbox-2500-desktop.png`、`world_8efec3a50872-02-campaign-sandbox-2500-mobile-390x844.png`、`world_8efec3a50872-03-campaign-history-desktop.png`、`world_8efec3a50872-03-campaign-history-mobile-390x844.png`。第 1 代有浏览器截屏（独立浏览器会话，同 seed/worldId；smoke:m5 为缩短寿命浏览器流程，其余为引擎 harness 状态记录）。
- 第 1 代未覆盖/说明：avoid_conflict not exercised: no co-located opponent was available；combat not exercised: no idle co-located opponent became available；contracts not exercised in generation 1: controlled character died before contract actions；travel not exercised in generation 1: CONTROLLED_DIED；profession selection/acquisition: controlled character is the frozen M3 holder template (professionId null); no M5 command or UI control assigns or changes a character profession；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character
- 第 2 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 2 代检查点：generation-2-start:month=6,rev=11,hash=12e06375f647；generation-2-after-training:month=7,rev=13,hash=2d6204ac0a5f；generation-2-after-teaching:month=186,rev=194,hash=bb03e47ac70a；generation-2-after-combat:month=186,rev=196,hash=ad9f129fda37；generation-2-after-contracts:month=186,rev=200,hash=c5bdaf5297ce；generation-2-after-travel:month=188,rev=203,hash=32b32ceaaf9e；generation-2-end:month=260,rev=275,hash=344e201d4c03；generation-2-succession:month=260,rev=275,hash=344e201d4c03
- 第 2 代截图：无（见说明）。浏览器截图覆盖种子第 1 代早期检查点（同一 seed 的独立浏览器会话，世界 ID 相同但状态与引擎 harness 战役不共享）；第 2/3 代状态由引擎 harness 记录（月份/revision/hash 见检查点），未在浏览器中重放，原因：M5 UI 没有 create_birth/create_contract 控件，且第 2/3 代完整历史档案超过 8 MiB 便携导出/导入上限（M5-P-04）；死亡/继承界面证据见 smoke:m5 的 13-death-succession 截图。
- 第 2 代未覆盖/说明：profession selection/acquisition: controlled character is the frozen M3 holder template (professionId null); no M5 command or UI control assigns or changes a character profession；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character；save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)
- 第 3 代职业/血脉：职业=无（null）；血脉=无（null）
- 第 3 代检查点：generation-3-start:month=260,rev=275,hash=344e201d4c03；generation-3-after-training:month=261,rev=277,hash=689e4ab97127；generation-3-after-teaching:month=366,rev=384,hash=8e53758fefbd；generation-3-after-combat:month=366,rev=386,hash=0508e4e91b8f；generation-3-after-contracts:month=366,rev=390,hash=fd9ac3d8b6fd；generation-3-after-travel:month=368,rev=393,hash=f09107ab7a95；generation-3-end:month=455,rev=480,hash=db24c78d4501；generation-3-succession:month=455,rev=480,hash=db24c78d4501
- 第 3 代截图：无（见说明）。浏览器截图覆盖种子第 1 代早期检查点（同一 seed 的独立浏览器会话，世界 ID 相同但状态与引擎 harness 战役不共享）；第 2/3 代状态由引擎 harness 记录（月份/revision/hash 见检查点），未在浏览器中重放，原因：M5 UI 没有 create_birth/create_contract 控件，且第 2/3 代完整历史档案超过 8 MiB 便携导出/导入上限（M5-P-04）；死亡/继承界面证据见 smoke:m5 的 13-death-succession 截图。
- 第 3 代未覆盖/说明：profession selection/acquisition: controlled character is the frozen M3 holder template (professionId null); no M5 command or UI control assigns or changes a character profession；NPC-issued contract via a public command: issuer attribution was staged on the contract and contract_created event after the real create_contract command because the public command surface only acts as the controlled character；save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)
- 家族领导权变更事件总数（该种子全历史）：16
- 受控角色担任首领家族的继任事件：第6月 第一忍者集团 第1席位持有者→凌风（succession）；第260月 第一忍者集团 凌风→何夕（succession）；第455月 第一忍者集团 何夕→严霜（succession）

## 跨种子不同历史比较

| 比较项 | `m5-campaign-1` | `m5-campaign-2` | `m5-campaign-3` |
|---|---|---|---|
| 起点（月/rev/hash） | 0/0/`3bde37551aa8` | 0/0/`01797d655305` | 0/0/`89614b417b86` |
| 第 1 代（角色 · 出生月 · 死亡月/年龄/原因） | 第1席位持有者 character_3686696e884b · 生-264 · 死628/892月/age | 第1席位持有者 character_6a83729a3572 · 生-264 · 死743/1007月/age | 第1席位持有者 character_8031d2bc2f06 · 生-264 · 死689/953月/age |
| 第 2 代（角色 · 出生月 · 继承月/年龄 · 死亡月/年龄） | 凌风 character_10d6b8ca7c47 · 生1 · 继628/243 · 死872/871月 | 凌风 character_3fb89701a778 · 生2 · 继743/110 · 死854/852月 | 凌风 character_632138bdadaf · 生1 · 继689/173 · 死863/862月 |
| 第 3 代（角色 · 出生月 · 继承月/年龄 · 死亡或阶段） | 何夕 character_194afb5c685c · 生629 · 继872 · 死1388/759月 | 何夕 character_137696421d7e · 生744 · 继854 · 死1622/878月 | 何夕 character_b20e09bdcdaa · 生690 · 继863 · 死1656/966月 |
| 受控链 | character_3686696e884b → character_10d6b8ca7c47 → character_194afb5c685c → character_35b81a32704d | character_6a83729a3572 → character_3fb89701a778 → character_137696421d7e → character_739a305b3772 | character_8031d2bc2f06 → character_632138bdadaf → character_b20e09bdcdaa → character_8c5545af5c93 |
| 最终继承后的受控角色 | 严霜（character_35b81a32704d） | 严霜（character_739a305b3772） | 严霜（character_8c5545af5c93） |
| 最终（月/rev/hash/在世/历史事件数/字节） | 1388/1418/`b7c5eeee3816`/1/94835/43787331 | 1622/1653/`ac2990422c9a`/1/95210/44520294 | 1656/1686/`238dd6b91e38`/1/95998/44941877 |
| 全历史死亡数与死因分布 | 74（{"age":74}） | 74（{"age":74}） | 74（{"age":74}） |
| 家族领导权变更次数 | 34 | 26 | 22 |
| 受控家族（第一忍者集团）首领继任路径 | 628:第1席位持有者→凌风；872:凌风→何夕；1388:何夕→严霜 | 743:第1席位持有者→凌风；854:凌风→何夕；1622:何夕→严霜 | 689:第1席位持有者→凌风；863:凌风→何夕；1656:何夕→严霜 |
| 合约终态事件数（含 NPC） | 12 | 12 | 12 |
| 受控角色合约结果（逐代） | completed,failed(recipient_death)；completed,failed(recipient_death)；completed,failed(recipient_death) | completed,failed(recipient_death)；completed,failed(recipient_death)；completed,failed(recipient_death) | completed,failed(recipient_death)；completed,failed(recipient_death)；completed,failed(recipient_death) |
| 战斗结果与伤势事件（逐代） | objective_failed/4回合/2伤；objective_failed/4回合/2伤；objective_succeeded/6回合/2伤 | objective_succeeded/4回合/2伤；objective_failed/4回合/2伤；objective_succeeded/4回合/2伤 | objective_succeeded/4回合/2伤；objective_succeeded/5回合/2伤；objective_failed/4回合/2伤 |
| 教学完成/导师链接/关系边（最终） | 教学完成 是/是/是；导师链接 3；完成教学 3；关系边 6 | 教学完成 是/是/是；导师链接 3；完成教学 3；关系边 6 | 教学完成 是/是/是；导师链接 3；完成教学 3；关系边 6 |
| 家族存续（最终在世活跃成员数） | 第一忍者集团:1，第二忍者集团:0，青岚一族:0，赤羽一族:0 | 第一忍者集团:1，第二忍者集团:0，青岚一族:0，赤羽一族:0 | 第一忍者集团:1，第二忍者集团:0，青岚一族:0，赤羽一族:0 |
| 检查点哈希（逐代起点/终点） | 3bde37551aa8→b51bc8959b15；b51bc8959b15→1c29afb224b8；1c29afb224b8→b7c5eeee3816 | 01797d655305→dd6f1ad904e3；dd6f1ad904e3→d23d718045f8；d23d718045f8→ac2990422c9a | 89614b417b86→0ec1be9c19cb；0ec1be9c19cb→387d493a28ea；387d493a28ea→238dd6b91e38 |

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

缩短场景执行结果（`campaign-m5-short-1.json` / `.md`）：

- 模式：short；起点月 0、revision 0，创建后经真实 `set_sandbox_settings` 变为 revision 1（沙盒 2500）；最终 month 455、revision 480、hash `sha256:db24c78d4501ffaf81412f119b6d51a68384d6a7c702a9f04abf6164d0ae72e8`；受控链与逐代记录见第 4 节对应小节。
- 覆盖动作：训练（第 1 代为达到教师 100 XP 阈值做了额外训练月，第 2 代正式训练 1 月）、真实 `create_birth`、教学、avoid_conflict、sparring 战斗、两份合约（完成 + 死亡失败结算）、自由旅行、真实老化死亡、受控继承（三代受控角色 ID/姓名不同：第1席位持有者 → 凌风 → 何夕 → 严霜）、家族领导权变更、保存/读取/重开/导出/全新存储导入/重开往返（第 1 代早期检查点，沙盒设置包含在 11 项对照中）、完整历史校验（最终在世 1/75 条角色记录；最终 6,783 事件 / 4,010,896 字节）。
- **第 1 代未覆盖**：第 1 代在完成教学的同一月（第 6 月、年龄 270 月）自然死亡；死亡保护跳过了该代后续 avoid_conflict、start_combat、合约与旅行（JSON `notExercised` 与占位拒绝码已记录；未被计入通过）。avoid_conflict、战斗、两份合约与旅行由第 2、3 代覆盖（见上表）。
- 未覆盖/差异：由于缩短规则下新生儿需满 180 月才可成为父母，第 2、3 代在继承后等待至 180 月再创建下一代（真实推进月份，`parentAgeWaitMonths` 记录）；缩短场景不替代标准场景（标准场景为 `m5-campaign-1/2/3`）；第 2/3 代状态未在浏览器重放（原因同第 4 节截图说明）；`m5-short-1` 的浏览器截图仅截取第 0 月新建/沙盒设置/历史视图（未在浏览器中等到死亡，避免无继承人观察者回退）。
- 默认寿命规则回归输出证明标准配置未改（见上）；`smoke:m5` 另在 `m5-campaign-1` 上演示了 2500 缩短设置的死亡/继承界面流程（与标准场景分开，不替代标准验收）。

## 6. 历史视图、沙盒设置与家族领导权证据

- 历史视图：`smoke:m5` 步骤 10–11 从完整档案加载（非仅滚动窗口）、最新优先分页、事件类型筛选（`conflict_avoided` 仅返回避免冲突事件）、人物传记（出生/死亡/亲子/关系/训练教学/合约/战斗/家族领导权/继承/档案计数核对）；截图 `world_be595bbdd948-10-history-browse-filter-*`、`-11-history-biography-*`。`m5-campaign-2/3` 与 `m5-short-1` 的浏览器截图分别显示完整档案页（752/753/81 条、不可用 0 条）。
- 沙盒设置：`smoke:m5` 步骤 12（10000→2500，非标准标注、审计事件、事件流）与 `m5-short-1` 浏览器截图；默认 10000 视图见 `world_571803f39536/2a2917986756-08-campaign-sandbox-standard-*`；刷新/导出导入后保持由 smoke 步骤 14/15 与 harness 往返（11 项含 `sandbox`）验证。
- 家族领导权变更（M5-AC-23）：`smoke:m5` 观察到第一忍者集团 `第1席位持有者 → 凌风（继任）` 与青岚一族 `朱槿 → 无（空缺）`、`无 → 尤溪（空缺）`（第 15–16 月，见 `m5-smoke-m5.log` 的 `death.leadershipHistory`）；三个标准种子 harness 家族领导权变更事件数：m5-campaign-1:34 / m5-campaign-2:26 / m5-campaign-3:22 条 `clan_leader_changed`（含受控家族继承 `第一忍者集团` 的继任与 NPC 家族首领死亡导致的继任/空缺）；事件与月份、旧/新首领 ID/名称见各 `campaign-*.json`。不需建村。

## 7. 未验证项与已知缺陷（含严重度）

严重度：**高** = 阻碍验收/缺失的验收项；**中** = 证据覆盖有限或需要 staged 条件；**低** = 观察项/文档/体验。

1. **高 — 完整 `npm run check` 在本机失败于 `smoke:m4`**（`tools/m4-browser-smoke.mts` `chooseByKeyboard`，macOS Chromium 键盘 select 行为）。`docs:check`/`typecheck`/`lint`/Vitest（95 文件 1130 测试）/`build`/`smoke:headless` 全部通过；仅 `smoke:m4` 在 `m4-mode: hostile` 键盘选择处失败（Brave/Chrome for Testing、headless/headed 均复现）。修复需修改本卡冻结的 `tools/**` 或更换/提供兼容浏览器；作为阻塞项上报（见第 8 节）。因此 `M5-T-01` 记录为失败/未通过，`M5-T-15` 未验证；M4 浏览器回归未在同一组合下完成（`smoke:browser` M0–M3 回归通过，M4 引擎/单元/集成回归在全量 Vitest 中通过）。
2. **高 — M5-AC-10 职业选择/获得未实现**：世界内容含 4 个初始职业（`shinobi-m5:profession-1..4`）且 66 个 M5 模板携带 `professionId`，但受控角色是冻结 M3 持有者模板（`shinobi-m3:character-holder-s1`，`professionId=null`、`bloodlineId=null`），且 M5 无任何命令/UI 让玩家选择或获得起始职业；契约规定新生 `professionId` 为 null 且无职业进阶规则。逐代记录如实记为“职业=无（null）”；本卡未修改源码，作为验收缺口上报。
3. **高 — M5-P-07 第二标签页只读/单写锁未在 M5 接入**：M5 视图/服务未使用既有 `createWorldLock`/`navigator.locks`（M2/M3 正常入口有，`smoke:browser` 验证通过；`smoke:m5` 未覆盖多标签）。多世界隔离（不同 worldId 存储/读取互不影响）由持久化测试与服务往返覆盖；分支/fork 属 M8（N/A）。同一世界第二标签页只读/拒绝写入/导入在 M5 未实现/未验证。
4. **中 — 继承人与合约接受依赖 staged 条件**：M5 UI 无 `create_birth`/`create_contract` 控件；战役 harness 用真实 `create_birth` 创建继承人，合约接受在真实 `create_contract` 后把发行方归属移到另一在世角色（`stagedIssuer` 记录），`smoke:m5` 用同源便携存档导入完成。真实公共命令面本身不支持 NPC 发行方创建合约；未验证无 staging 的纯 UI 合约接受/继承路径。
5. **中 — 第 2/3 代战役状态未在浏览器重放截图**：标准三代战役在真实引擎 harness 中完成并记录月份/revision/hash/事件；浏览器截图仅覆盖各 seed 第 1 代早期检查点（`m5-campaign-1` 另含缩短场景死亡/继承截图）。完整历史在约第 70–100 月后超过 8 MiB 便携导出/导入上限（M5-P-04 设计拒绝），且 UI 无 birth/contract 控件，无法把后期状态经正常 UI 导入浏览器。
6. **中 — 性能**：实测月 tick p50 ≈ 1.0–2.3 s（72–128 在世、真实历史增长），远高于 `M5_TEST_PLAN`/`OPEN_QUESTIONS` 的 200 ms 暂定目标；`baseline:m5` 与 `report:m5:longrun` 记录真实分布。是否设硬性性能门由总监决定。
7. **中 — 浏览器/设备覆盖**：所有浏览器证据为 headless Chromium（Chrome for Testing 159；主机无系统 Chrome/Edge，需 `CHROME_PATH`）。Firefox/Safari、物理触屏、屏幕阅读器、缓存后离线未验证（M1 已接受的历史缺口未被 M5 关闭）；键盘验证为 `:focus-visible` 外观 + 关键控件定位，不是完整 Tab 遍历；`smoke:m5` 移动为 390×844 视口切换，无触屏/移动 UA 模拟。
8. **中 — 取消推进未在真实浏览器执行**：M5 UI 有取消按钮并在真实服务的 fake-DOM 测试中覆盖取消/恢复（`tests/app/m5Ui.test.ts`），`smoke:browser` 覆盖 M2 取消；`smoke:m5` 未点击取消按钮（重要事件中断/死亡暂停已覆盖）。worker/client 取消由 `tests/workers` 覆盖。
9. **低 — 新鲜世界历史含 bootstrap 迁移行**：正常入口新建世界的完整档案开头包含私有 M4 bootstrap 前缀（两条 `world_upgraded` 迁移标记，来源世界为 bootstrap 派生 ID），历史视图/事件流显示为“世界升级 · 来源世界 … 已迁移”，为 M5-16 已披露的冻结约定，不影响功能；记录为观察项。
10. **低 — 受控血脉为 null**：受控角色为冻结 M3 持有者（无血脉），单亲 `create_birth` 继承人血脉继承为 null（4 条血脉存在于世界内容与 NPC 模板中；继承规则契约测试通过）。逐代记录如实记录。
11. **低 — 教学记忆未在战役 JSON 单独计数**：战役记录包含完成教学、导师/学生链接与关系边前后值；教学产生的记忆由全量 Vitest 的 M2 教育回归测试覆盖，战役快照未列 `state.memories`。
12. **低 — 既有 M4 验收边界未被重新声明**：自然 fresh-world 3v3、1,169/1,200 事件包络可证明性仍未证明（M4 已接受缺口），M5 证据不改变该状态。
13. **高 — 150 年多-seed 长跑在最终完整历史校验失败**：`npm run report:m5:longrun` 三个种子均完成 1800/1800 月推进且 `commandErrors=0`，但在最终 `validateM5LongRunArchive` → `validateM5HistoryAgainstState`（约 30.5–30.8 万条事件）各抛出 1 个 `archive_validation` invariant error：`Maximum call stack size exceeded`；`status=error`、`completed=0`、退出码 1（墙钟 ≈3h09m）。分布/检查点/tick 结果已写入 `m5-longrun-150y.json` 与日志，但**长跑不计为通过**。缺陷位于完整历史校验/长跑工具层（`tools/m5-long-run-report.ts` / `src/persistence/m5Archive.ts` 调用链），超出本卡冻结边界，已作为阻塞项上报。

## 8. 阻塞项与上报

按 M5-90 卡要求，验收过程中发现以下需总监/编排决定的问题（不在本卡修源码/工具）：

1. **`npm run check` 在 macOS 上因冻结的 `smoke:m4` 键盘选择失败**（高）：`tools/m4-browser-smoke.mts` `chooseByKeyboard` 在当前 macOS Chromium 无法用 Home/ArrowDown/Enter 改变 `<select>`。需要修复工具（例如支持 `selectOption` 或 macOS 兼容键盘路径）并授予 `tools/**` 修改范围，或由总监明确接受该环境未验证缺口；否则 `M5-T-01` 不能记为 passed。
2. **M5-AC-10 职业选择缺失**（高）：需要契约/实现卡决定是否新增起始职业选择/赋予路径，或由总监记录为接受缺口。
3. **M5-P-07 M5 多标签单写锁未接入**（高）：需要决定是否在 M5 UI/服务接入既有 `worldLock` 或记录为接受缺口。
4. **`npm run report:m5:longrun` 150 年全量运行在最终完整历史校验失败**（高）：三个种子均完成 1800 月、`commandErrors=0`，但 `validateM5HistoryAgainstState` 在约 30.5–30.8 万事件上 `Maximum call stack size exceeded`（exit 1、`status=error`、`completed=0`）。需要修复长跑工具/完整历史校验层（`tools/m5-long-run-report.ts` / `src/persistence/m5Archive.ts`，超出本卡冻结边界）或由总监决定处置；在此之前 `M5-T-16` 不能计为通过、长跑观测仅作为带缺陷的记录。

## 9. 人工/总监试玩验收（待定）

**状态：待定 — 总监尚未接受 M5，未进行人工试玩验收。**

- 本文件与证据目录记录的是自动化引擎 harness 与自动化 Chromium 浏览器的结果，不能替代 `TESTING.md` Playability 行要求的人工战役证据与总监反馈。
- 总监人工试玩建议按 `docs/M5_TEST_PLAN.md`“手动三代战役步骤协议”第 1–10 步复核，重点核对：真实可见浏览器中的三代标准寿命运行（含非 staged 的 UI 合约/继承限制）、390×844 移动交互、历史视图/沙盒设置、导出导入、以及上述高严重度缺口（`npm run check` / AC-10 / M5-P-07）的处置。
- 自动化通过与总监接受是分开的环节；本报告不构成 M5 接受，也不启动 M6。

## 10. 复现与证据索引

- 证据目录：`artifacts/m5-playtest-2026-12-15/`
  - 检查/回归日志：`m5-full-check.log`、`m5-full-check-final.log`、`m5-smoke-m5.log`、`m5-smoke-m4-failure-chrome-for-testing.log`、`m5-smoke-browser-regression.log`、`m5-default-lifespan-regression.log`、`m5-docs-check-final.log`
  - 性能/长跑：`m5-performance-baseline.json` + `.log`、`m5-longrun-150y.json` + `.log`
  - 战役记录：`campaign-m5-campaign-1/2/3.json` + `.md`、`campaign-m5-short-1.json` + `.md`、`campaign-comparison-summary.json`、`campaign-browser-shots-summary.json`
  - 复现脚本：`campaign-harness.mts`、`campaign-browser-shots.mts`
  - 截图：70 张 `<world-id>-NN-<step>-desktop.png` / `-mobile-390x844.png`
- 计划与门槛：`docs/M5_TEST_PLAN.md`（2026-12-15 记录结果节）、`STATUS.md`、`CHANGELOG.md`。
