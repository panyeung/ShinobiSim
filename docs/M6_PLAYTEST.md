# M6 里程碑验收试玩报告（自动化验收证据）

日期：2026-12-18 HST
证据目录：[`artifacts/m6-playtest-2026-12-18/`](../artifacts/m6-playtest-2026-12-18/)
被测集成头：commit `438deda580876626c5783c5159bf02f63c5409eb`（分支 `wt/t_82574c28`；在 `origin/main`@`303db85` 上依次机械合并 `wt/t_735deeb0`（C11 机械层，含 C1–C10 实现链）、`wt/t_4b9a8ae3`（C12 场景与基线）、`wt/t_a8e15bf6`（C14 浏览器冒烟 + C13 UI + C9 存档等）、`wt/t_f24a1f3e`（C15 性能优化），并合入 `wt/t_02a83e03`（M6-A 设计文档 + M6-C0 docs-sync + 两条 architect ruling 文档）——该分支是 `docs/M6_TEST_PLAN.md` 与 `docs/M6_DESIGN.md` 的唯一来源，卡片的四个依赖分支未包含它，合并无冲突、只改文档/计数/生成器常量，未改 `src/**`）
本轮 M6-C16-FIX 复核头：集成分支 `wt/t_669789e4` @ `aae6ae2`（工作树 `wt/t_8b5a7836`）。在集成头重跑 `npm run check`（`logs/full-check.log` 已覆盖为本次真实输出）与 `npm run smoke:m6`（`logs/smoke-m6.log` + `smoke-m6/` 22 张 PNG 已刷新），下文计数、哈希、耗时均取自该次运行；`logs/full-check-final.log` 保留为 C16（`438deda`）历史日志。
类型：**自动化验收证据**（真实引擎 harness + 真实 Chromium 无头浏览器自动化）。**本报告不是人工试玩，也不构成总监/architect 接受。** M6 检查点接受由 **architect checkpoint PR 审查 + v2 机械门禁（`npm run evidence:manifest -- m6` → PR CI 全绿 → `npm run gate:merge -- m6 <PR>` = `GATE GREEN`）** 决定（2026-12-16 委托、2026-12-17 v2 硬规则 3）。**历史记录（C16 当时）**：`M6-T-25`/`M6-AC-25` 曾记为 `unverified`（由预建独立 reviewer 子卡 `t_d6e935a8` 执行、本卡未执行）、`M6-T-28` 曾记为未运行。**当前状态**：`M6-T-25`/`M6-AC-25` 的真实浏览器 QA 已由该独立 reviewer 子卡执行，见 [`M6_QA_REPORT.md`](M6_QA_REPORT.md)（仅 HeadlessChrome 158 / CDP、`1280×900` 与 `390×844` 视口模拟；`computer_use` GUI 桌面窗口子项在该 QA 报告 §1/§6 记为未执行、按后续补测小卡单独跟踪，本文件不将其写成 MET；人工/总监试玩仍未发生 = `unverified`）。`M6-T-28` 的机械合并闸门现改为 CI 产出：PR CI 用 `npm run evidence:manifest` 生成并上传 `evidence-manifest-<m>` artifact，`npm run gate:merge -- m6 <PR>` 下载并校验 run/head/conclusion/success；结果见 PR 正文结果表，本文件不手写通过行，architect 只读重跑为准。

## 1. 环境、构建、存储与种子

| 项目 | 值 |
|---|---|
| 主机/运行时 | Node `v26.12.1`（Hermes 内置）；`darwin arm64`；Apple M4（10 逻辑核）；内存 25,769,803,776 B（约 24 GiB）；macOS 27.2.0 |
| 浏览器 | Playwright-core `1.65.1` + **Google Chrome for Testing 158.0.0.0**（`/Users/panyeung/.hermes/tools/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`，经 `CHROME_PATH` 指定）；**headless**；`smoke:m6` 实测 UA `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36`；非 Chromium/Firefox/Safari、非物理触屏、非屏幕阅读器、缓存后离线未覆盖 |
| 构建 | Vite `8.4.0` 生产构建，**156 模块**；已知非阻塞 chunk 警告：入口 `index-CIZPCv0m.js` 1,016.47 kB（gzip 265.80 kB）、`m6EngineWorker-BCH00vID.js` 882.24 kB、`m5Worker--ohkJBYK.js` 658.22 kB 等 >500 kB（`logs/full-check.log`，集成头 `aae6ae2` 构建） |
| 依赖 | `node_modules` 由 `npm ci --offline --ignore-scripts` 安装（148 包，未新增依赖，`package-lock.json` 未改） |
| 版本/存储契约 | engine `0.8.0`、schema `8`、event format `6`、pack `shinobi-m6@1.0.0`、durable/portable history `5`、outer `1`、IndexedDB `shinobi-chronicles-m6` v1；容量 512/128；由 `tests/unit/m6SharedContract.test.ts` 与全量 Vitest 验证（见 §4/§5） |
| 起始状态 | 正常入口新建 `m6-campaign-1`：月 0、revision 0、2 国、6 定居点、6 办公室、12 项知识（4 已知）、6 蓝图；72 名在世具名角色由 M5 冻结内容继承 |
| 固定种子 | 性能：`m5-perf-1..3`、`m6-campaign-1`；场景 S-A：`m6-campaign-1..3`；S-B：`m6-war-1..3`；S-C：`m6-short-1..3`（沙盒 `lifespanScaleBp=2500`）+ `m6-know-1..3`；S-D：`m6-campaign-1`、`m6-found-1`；golden：`m6-golden-1`、`m6-golden-staged-war-1`、`m6-golden-natural-1`；smoke：`m6-campaign-1` / `m5-campaign-1` |

## 2. 执行命令与真实结果

C16 原始命令在 `/Users/panyeung/Projects/ShinobiSim/.worktrees/t_82574c28`、干净树（`438deda`）或仅含本卡新证据文件时执行；M6-C16-FIX 复核命令在 `/Users/panyeung/Projects/ShinobiSim/.worktrees/t_8b5a7836`（`aae6ae2` + 本卡文档提交 `bfb23d2`，树干净）执行；日志落 `artifacts/m6-playtest-2026-12-18/logs/`。注：为让场景/变异/基线工具在测量时 `measuredWorktreeClean=true`，场景与基线输出先写到 coder scratch 目录再原样复制进证据目录（JSON `metadata.command` 中的 `--output` 因而显示 scratch 路径；未改任何报告内容）。

### 2.1 `npm run check`（完整项目检查）— **passed（exit 0）**

命令（`CHROME_PATH=<Chrome for Testing>`；日志 [`logs/full-check.log`](../artifacts/m6-playtest-2026-12-18/logs/full-check.log)）：

```
CHROME_PATH="/Users/panyeung/.hermes/tools/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run check
```

集成头 `aae6ae2` + 本卡文档修正（工作树 `wt/t_8b5a7836`，commit `bfb23d2`，树干净）真实结果（`logs/full-check.log` 已由 M6-C16-FIX 覆盖为本次完整输出）：

- `npm run docs:check`：**passed**（`docs:check passed (42 Markdown files, 35 decisions, local links, README scripts)`）。
- `npm run typecheck`：**passed**（`tsc --noEmit` 无诊断）。
- `npm run lint`：**passed**（`eslint .` 无诊断；`dead-code: 0 dead, 1 allowlisted (m5Types.ts:110 with its existing allowlist entry), 376 redundant-export warnings, 50 type-only unused (info)`）。
- `npm run test`（Vitest `--maxWorkers=1`）：**passed**，`Test Files 159 passed (159)` / `Tests 1796 passed (1796)`，Duration `1067.07s`（约 17.8 分钟）。相对 C16（`438deda`）基线，集成头新增 1 个测试文件 `tests/workers/m6ImportChain.test.ts`（C10-FU2）与 23 个测试（C1-FIX/C7-FIX/C10-FU2/C12-FIX/C13-FIX 等）。
- `npm run build`：**passed**，156 模块；已知非阻塞 chunk 警告如上节。
- `npm run smoke:headless`：**passed**（`M0 headless smoke PASS`）。
- `npm run smoke:m4`：**passed**（`M4 fresh create -> NPC contract travel -> duel PASS`、`M4 create -> travel -> combat -> reload -> reopen PASS`、`M4 fresh create -> five travel contracts -> natural 2v2 squad PASS`、`M4 hostile duel UI PASS`、`M4 hostile squad UI PASS`、`M4 imported portable squad -> reload -> reopen PASS`、`M4 browser smoke PASS`；运行产生的 3 张未跟踪 M4 截图已删除以保持树干净）。
- exit 0（日志末 `CHECK_EXIT:0`）。

C16 在 `438deda` 的两次历史 check 记录与日志 `logs/full-check-final.log` 保留为历史；本次 M6-C16-FIX 只跑一次集成头复核，见 §2.9。

### 2.2 `npm run smoke:m6`（M6 浏览器 smoke，M6-T-24）— **passed（exit 0）**

命令（日志 [`logs/smoke-m6.log`](../artifacts/m6-playtest-2026-12-18/logs/smoke-m6.log)）：

```
CHROME_PATH="/Users/panyeung/.hermes/tools/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run smoke:m6
```

真实结果：**11/11 步骤 PASS；断言 472/472 通过（较 C16 新增 3 个 `m6-cancel-advance` 未推进 disabled + zh-CN 原因审计点：fresh civilization / 白和平后 / 重开后），0 失败；`pageErrors=0`；`stagedImportUsed=false`**（全自然流程，未导入暂存存档）。worldId `world_9209f7956ffe`（seed `m6-campaign-1`），start 月 0 / revision 0，结束 **月 10 / revision 18**，checksum `sha256:02b95f9a88060ee727d13c3089a105bf4d602041e9f75c53b788ab44a6aca5d3`（保存前/重开后一致）；导出字节 1,905,063 (<8 MiB)。引擎：`chromium (playwright-core, Chrome for Testing)`，UA 见 §1；`observed.environment.headless: true`。

- 步骤：01 `fresh-civilization` → 02 `training-workshop`（月 0 训练 + 建工坊）→ 03 `institution-academy`（月 1 建学院）→ 04 `research-started`（**玩家触发** `start_research`，`trigger=player`，`projectId=project_000001`，`knowledgeId=shinobi-m6:knowledge-05`，`scholarIds=[character_547e8e680321, character_6170382337a0]`，序列 246 / 月 1）→ 05 `travel`（到河畔渡口 `shinobi-m1:location-river-crossing` P2；旅行下拉框含 P7 但引擎只接受 `reach_location` 目的地，P7 可选不可达，见 §7.5）→ 06 `village-founded`（月 3 经 UI 建村 `shinobi-m6:settlement-v1`，父 `shinobi-m3:settlement-s1`，总督 `character_1774428ae4cb` 苏晴，200 迁移人口、12 currency + 12 food；UI 人口和 6000、导出人口和 6000；revision 9）→ 07 `knowledge-invented`（月 8 突破，灌溉 `knowledge-05` 载体 2 人；导出档案核对 `project_000001` 链 `research_started`→`knowledge_invented`）→ 08 `war-declared`（月 8 向 `nation_000002` 宣战，`war_000001`，revision 18）→ 09 `war-campaign`（月 9 战役 score 1 / 伤亡 A 10 D 30；月 10 score 2 / 伤亡 A 9 D 30；UI 累计 月9 `食物 8、材料 2、伤亡 40`、月10 `食物 14、材料 4、伤亡 79`；合法性 6650/6150→6900/5900）→ 10 `peace-truce`（白和平 `white_peace`，休战至月 22；休战期内宣战按钮禁用并显示 zh-CN 原因「休战期内不能宣战」；累计成本 foodA 7/matsA 2/foodD 7/matsD 2/casualtiesA 19/casualtiesD 60，`populationSum 5921 + casualtiesTotal 79 = 6000`，currency 144）→ 11 `save-reload-reopen`（保存 revision 18→刷新→localStorage 预填 worldId 重开：月 10 / revision 18、civics 与 hash 保持，历史表 200 行渲染窗口、8 行定居点）。
- 每步桌面 `1280×900` + 移动 `390×844` 截图，共 22 张，落 [`artifacts/m6-playtest-2026-12-18/smoke-m6/`](../artifacts/m6-playtest-2026-12-18/smoke-m6/)（M6-C16-FIX 在集成头重跑后 22 张字节已变化——C13-FIX 改变取消推进按钮 disabled 态——并随本次刷新提交；`screenshots.sha256` 已由 `npx tsx tools/screenshot-hash-manifest.mts --root artifacts/m6-playtest-2026-12-18 --include smoke-m5 --include smoke-m6 --write` 重生成（58 行，`shasum -a 256 -c` 58/58 OK），并由 `tests/tools/screenshotsManifest.test.ts` 锁住，见 §6/§7.11）。断言含无水平溢出（390<=390 / 1280<=1280）、关键控件在视口内、`:focus-visible` 轮廓、禁用动作 zh-CN 原因与 `aria-describedby` 审计（重开后 7 个制度禁用原因 + 研究/宣战/建村禁用原因 + 3 个 `m6-cancel-advance` 未推进禁用原因均读取到中文可读原因）。
- `observed.unverified` 如实记录：非 Chromium/触屏/屏幕阅读器/离线缓存未覆盖；历史表只渲染最新 200 条（`research_started` 月 1 行在当月页面断言、`knowledge_invented` 月 8 行在当月断言，整链另由导出档案核对）；战争/和平全自然（未导入暂存，导入文件控件只断言存在/标签/可访问性，未实际选文件）；建村在河畔渡口 P2——旅行下拉框列出 `shinobi-m3:province-p7=第7省`（及第4–第8省），选中 P7 后旅行按钮启用，点击后引擎拒绝 `LOCATION_NOT_ALLOWED`（状态栏「操作被拒绝：该地点不可用（LOCATION_NOT_ALLOWED）」），即 P7 可选但不可达；根因 `src/app/m6App.ts:264-276` 的可用性检查未校验 `reach_location` 目标模板（引擎在 `src/simulation/actions/m5Actions.ts:389-396` 才拒绝），该 UX 缺陷属既有 C13 代码、不在本卡范围（实测见 `docs/M6_QA_REPORT.md` §2 步骤 5 与 §5 F2）。

### 2.3 `npm run smoke:m5`（M5 入口回归，M6-T-18）— **passed（exit 0）**

命令（日志 [`logs/smoke-m5.log`](../artifacts/m6-playtest-2026-12-18/logs/smoke-m5.log)）：

```
CHROME_PATH="/Users/panyeung/.hermes/tools/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run smoke:m5
```

真实结果：**19/19 步 PASS；断言 525/525 通过，0 失败；`pageErrors=0`**；worldId `world_be595bbdd948`（seed `m5-campaign-1`），月 6 / revision 14；M5 正常入口仍可达（非 not applicable）。覆盖：正常入口/起始职业学者、创世 NPC 合约无 staging 接受（F1）、纯 UI 弟子继承步骤 18–19（`stagedImportUsed=false`、`createBirthUsed=false`）、历史浏览/筛选/传记、沙盒 `lifespanScaleBp` 10000→2500、保存/刷新/重开、导出→新分区导入→重开、同世界第二标签页只读（Web Locks）。步骤 13 的标准继承人仍依赖同源便携存档导入补 `create_birth`（M5 UI 无出生控件，已披露）。36 张桌面/390×844 PNG 落 [`artifacts/m6-playtest-2026-12-18/smoke-m5/`](../artifacts/m6-playtest-2026-12-18/smoke-m5/)（工具默认写 `artifacts/m5-playtest-2026-12-18/`，因本卡允许新建目录仅为 `artifacts/m6-playtest-2026-12-18/**`，运行后原样移动到该子目录）。

### 2.4 `npm run smoke:browser`（M0–M3 回归）— **passed（exit 0）**

命令（日志 [`logs/smoke-browser.log`](../artifacts/m6-playtest-2026-12-18/logs/smoke-browser.log)）：

```
CHROME_PATH=".../chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run smoke:browser
```

真实结果：exit 0，`M2 browser smoke PASS`：`world_00e405ddef8b` 创建（键盘）、推进 revision 12（Ctrl+Enter）、保存/导出 68,609 B、忙碌禁用、取消推进（完成 60 个月中的 4 个月，revision 16）与控件复位、导出导入新分区恢复 hash 一致、加载第二存档、第二标签页只读、无 Web Locks 时只读、M2 家族/焦点/教学/键盘检查器、死亡暂停与继续、`M2-DET-02 dual-context determinism`（`world_4f798f316e71` hash `sha256:907ff13a…f96e612`）。

### 2.5 `npm run report:m6:scenarios`（固定种子场景 CLI 报告，M6-T-19/20/21/22）— **passed（exit 0，四门全 PASSED）**

实际命令（日志 [`logs/scenarios.log`](../artifacts/m6-playtest-2026-12-18/logs/scenarios.log)；报告文件内 `metadata.command` 为 `npm run report:m6:scenarios --`）：

```
npm run report:m6:scenarios -- --output /Users/panyeung/.hermes/profiles/coder/cache/scratch/m6-c16/scenarios
```

墙钟 `wallRuntimeMs = 1,551,491 ms`（25 分 51.5 秒）；`measuredHead = 438deda…`；`measuredWorktreeClean = true`；`engineVersion = 0.8.0`、`contentPack = shinobi-m6@1.0.0`；四份报告原样复制到 [`artifacts/m6-playtest-2026-12-18/scenarios/`](../artifacts/m6-playtest-2026-12-18/scenarios/)（未修改既有 `artifacts/m6-scenarios/**`；同种子结果与 C12 报告逐行一致，仅 tick 耗时不同）。各场景 `invariant problems = 0`、`protocol compliant = true`（seeds frozen true; months match true）。

#### S-A `emergence`（M6-AC-01，**自然**：无玩家命令，仅 `advance`；3 种子各 120 月）— **PASSED**

证据：[`scenarios/emergence/report.md`](../artifacts/m6-playtest-2026-12-18/scenarios/emergence/report.md) / [`report.json`](../artifacts/m6-playtest-2026-12-18/scenarios/emergence/report.json)

- 3/3 种子 completed（120/120 月）；canonical hash：`m6-campaign-1` `sha256:25ca7b61…0375`、`m6-campaign-2` `sha256:60585c75…21fc8`、`m6-campaign-3` `sha256:e2382ebd…24113`；3/3 互异。
- 国家变化：3 个种子均有（≥2 门槛满足）；9/9 条 `settlement_nation_changed` 均为关闭枚举 `founding` 且可追溯（c1 月 4/8/35/106 → 新村庄 v1/v2/v3/v4；c2 月 27/57 → v1/v2；c3 月 1/16/57 → v1/v2/v3）；3/3 种子均有 ≥1 次 `institution_founded`(emergence)（首个制度月 2/5/1；制度 any/emergence = 23/23、17/17、22/22）；NPC 建村 4/2/3；currency 144；`Σpop + casualties = 6000 + 0`；settlements 10/8/9；账号/办公室 10/8/9。

#### S-B `war`（M6-AC-07/08/09，**暂存**：`m6-war-1..3`，至多 48 月、战争 ≤24 月）— **PASSED**

证据：[`scenarios/war/report.md`](../artifacts/m6-playtest-2026-12-18/scenarios/war/report.md) / [`report.json`](../artifacts/m6-playtest-2026-12-18/scenarios/war/report.json)

- 3/3 种子宣战且结束；结局：**victory / victory / white_peace**（均属允许结局）；战争时长 **17 / 2 / 1 月**（max 17 ≤ 24）；每种子 1 场战争（`war_000001`），休战阻止同对再宣战（`WAR_TRUCE_ACTIVE` ×3）。
- 暂存种子角色（`report.md` `## Seed roles`）：`staging` 分别 `player_declares`（`m6-war-1`）、`npc_declares`（`m6-war-2`）、`npc_declares_then_propose_peace`（`m6-war-3`；role 标签 `npc_declares_then_player_propose_peace`）；各已完成月数 **17/17/14**（上限 48 月）。
- 军需/伤亡/守恒核对：**44/44** side-month 行可核对；**48/48** 月人口核对一致；3 种子 currency = 144,144,144；`pop + casualties = 6000`（`m6-war-1` 5371+629、`m6-war-2` 5881+119、`m6-war-3` 5920+80）；hash 分别 `sha256:287ad570bc5240214519c2f591840bfa0b2ddc33a733c4976fbf7985d507e502`、`sha256:bfa19447072aba239c18fc93c1483d9edd4ef9d9b43aa1342558469df0d02dc4`、`sha256:5229ea6a7d2e7539c8b62ea30457906f08e271cc12969811c446ebeecb02b272`。settlements **7/7/7**。

#### S-C `knowledge`（M6-AC-10/11/12，**自然 + 暂存分开**）— **PASSED**

证据：[`scenarios/knowledge/report.md`](../artifacts/m6-playtest-2026-12-18/scenarios/knowledge/report.md) / [`report.json`](../artifacts/m6-playtest-2026-12-18/scenarios/knowledge/report.json)

- **自然** `m6-short-1..3`（沙盒 `lifespanScaleBp=2500`，无玩家命令，96/96 月）：hash `sha256:075a156c…7ac` / `sha256:5b6bfb28…bea` / `sha256:bf86eb1b…478`；均出现研究发明（如 05@8/7/8、06@11/12/20…）、制度 7/5/6 个、currency 144、pop 6000 + casualties 0；自然 `knowledge_lost` 共 **32 条**（分布报告，协议**不要求**自然必然失传，不得写成暂存）；可见失传后再次发明（自然种子中仅 short-2 出现 `05:reinvention@17` 与 `05:reinvention@31`；short-3 月 8 为 `05:research@8`，是研究首发明而非再发明；全部 5 次再发明 = 自然 short-2 的 2 次 + 暂存 know-1 `05@4`、know-2 `05@8`、know-3 `05@5`）。
- **暂存** `m6-know-1..3`（36/36 月）：hash `sha256:5e562f51…ea2` / `sha256:3a928f71…7ec` / `sha256:288d0be9…dfa`；失传事件 3 条且原因明确：`m6-know-1` `05:carriers_dead@1`、`m6-know-2` `05:archive_dissolved@2`、`m6-know-3` `05:carriers_dead@1`（档案馆解散夹具的失传出现在下一个 M6-2 判定月、非解散当月）；3/3 失传后账本产出加成消失核对通过。
- 合计：**39** 次 research 发明全部可回溯到 `research_started` 与材料 `consumption` 账本；**5** 次 `reinvention`（origin `reinvention`）；传播由属性测试与场景覆盖（见 §4 M6-T-06/T-21）。
- **M6-C16-FIX 集成头复核**（`aae6ae2`，scratch 输出）：`npm run report:m6:scenarios -- --scenario knowledge` exit 0，gate `M6-AC-10/11/12` 仍 PASSED；39 次 research 发明 / 5 次 reinvention / 32 条自然失传 / 3 条暂存失传、6 个种子 hash 与已提交 `scenarios/knowledge/report.{md,json}` 逐项一致（仅 tick 耗时不同：本次机器负载高，p50≈1.99 s/月），故未刷新已提交的场景报告。

#### S-D `village`（M6-AC-04，**自然玩家 + 暂存 NPC 分开**）— **PASSED**

证据：[`scenarios/village/report.md`](../artifacts/m6-playtest-2026-12-18/scenarios/village/report.md) / [`report.json`](../artifacts/m6-playtest-2026-12-18/scenarios/village/report.json)

- **玩家路径（自然）** `m6-campaign-1`（2/24 月，hash `sha256:6ea4bdf9…0ba`）：1 次玩家建村（`villages player/NPC = 1/0`）；**暂存 NPC** `m6-found-1`（19/24 月，hash `sha256:a55d04c9…ee8`）：1 次 NPC 建村（0/1）。
- 两路径：总督均非办公室持有者（2/2）；7/7 定居点与 7/7 办公室；currency 144；pop 6000。UI 建村路径另由 `smoke:m6` 步骤 06 覆盖（见 §2.2）。CLI 工具不驱动 UI 路径（report.json 记录 `uiPathCoveredByCli` 不适用；由 smoke:m6 覆盖）。

### 2.6 `npm run mutation:report:m6`（M6 变异目录）— **passed（exit 0）**

命令（日志 [`logs/mutation.log`](../artifacts/m6-playtest-2026-12-18/logs/mutation.log)；报告副本 [`mutation/report.md`](../artifacts/m6-playtest-2026-12-18/mutation/report.md) / [`report.json`](../artifacts/m6-playtest-2026-12-18/mutation/report.json)）：

```
npm run mutation:report:m6
```

真实结果：**total=8, killed=8, survived=0, error=0, killedRate=1.000（8/8）≥0.8 → GATE PASS**；`dirty=false`；`head=438deda580876626c5783c5159bf02f63c5409eb`；耗时 5.0 s（baseline 三测试文件绿）。8 条 MUT-20..27 全部被对应击杀用例杀死（军需不扣、赔款重复入账、战役胜负符号反、休战检查被删、失传条件取反、档案馆不阻止失传、建村人口不守恒、每省上限 off-by-one）。工具按 `package.json` 默认写 `artifacts/m6-mutation/report.*`（C11 证据、其 head 为 `9972952`），本卡为不改他人证据在复制报告后将原目录还原到 HEAD（`git checkout -- artifacts/m6-mutation`）。

### 2.7 `npm run golden:run`（golden 快照）— **passed（exit 0）**

命令（日志 [`logs/golden.log`](../artifacts/m6-playtest-2026-12-18/logs/golden.log)）：

```
npm run golden:run
```

真实结果（5/5 PASS）：

| 场景 | 种子 | 最终 hash | 耗时 | 结果 |
|---|---|---|---|---|
| public-24m（M5） | m5-golden-1 | `sha256:33441a2f655c3a1e1d9a9c9faa44a20a08c00f2c8c462dd5949dd2ebf97415ae` | 37.8s | PASS |
| lineage-staged（M5） | m5-golden-lineage-1 | `sha256:1f648e808fd430a576ac7ed4f91d86dd10eb0f78989cc8a20b13e02954ec6c64` | 2.7s | PASS |
| m6-public-24m | m6-golden-1 | `sha256:2b72d75e7ac330c1de7fe896e9c2746e0ff325604add1abb20d7de3afaad3980` | 25.5s | PASS |
| m6-staged-war-36m | m6-golden-staged-war-1 | `sha256:24f48dd1c135477446de43374323ab188e618dcb0a8c950532651cffc78d79d8` | 38.1s | PASS |
| m6-natural-emergence-120m | m6-golden-natural-1 | `sha256:8efa6fdb2d89d6f6ae403581c1920ac08d92657faba09b0d1f9d1ec6bb4334e5` | 123.3s | PASS |

M5 三份 golden 快照（`golden-run-public-24m.json`、`golden-run-lineage-staged.json`、`golden-run-natural-3gen.json`）对 `origin/main`@`303db85` 字节无 diff；`tests/integration/golden-run.test.ts` 在全量 `npm test` 中通过；`m6-public-24m` 哈希与 C8/C15 相同。

### 2.8 `npm run baseline:m5` 与 `npm run baseline:m6`（同机同日性能基线与 D33 门槛，M6-AC-22/M6-T-23）— **当前结论见下（after2）；C16 数值为历史**

**当前权威（C15-FIX after2，调用作用域实现；`artifacts/m6-performance/report.md` §1/§4/§5 + [`m5-baseline-after2.json`](../artifacts/m6-performance/m5-baseline-after2.json) / [`m6-baseline-after2.json`](../artifacts/m6-performance/m6-baseline-after2.json)）**：M5 p50 = **1079.71 ms**（36 样本），M6 p50 = **1034.55 ms**（12 样本，12/12 月，`archiveValidated=true`，`invariantFailures=0`），比值 **0.958× ≤ 1.5× → passed**（硬失败线 2.0× 未触及）。剖析（after2）：`advanceM6Month` 子树 1706.16 ms（`parse` 891.15 / `safeParse` 569.11 / `structuredClone` 10.26 = 0.60%）。M6 p50 仍低于 M5 基线，已按 D33 如实披露；architect 已在 checkpoint 裁定接受「以当前 0.958× 通过既有门槛，不重定 D33，不新增 D 行」，`DECISIONS.md` 未改。**下文表与日志为 C16 历史基线**（`artifacts/m6-playtest-2026-12-18/baselines/*.json`、`logs/baseline-*.log`），产生于已被 C15 审查拒绝（CHANGES REQUESTED）的 module-level 校验跳过实现，**不可作为当前实现证据**；C15 旧记（历史）M6 551.09 ms vs M5 1013.25 ms = 0.544× 同样仅留档（`artifacts/m6-performance/report.md` §1/§4 的 `m6-baseline-after.json` / `m5-baseline-after.json`）。

C16 历史命令与产物（JSON：[`baselines/m5-performance-baseline.json`](../artifacts/m6-playtest-2026-12-18/baselines/m5-performance-baseline.json)、[`baselines/m6-performance-baseline.json`](../artifacts/m6-playtest-2026-12-18/baselines/m6-performance-baseline.json)；日志 [`logs/baseline-m5.log`](../artifacts/m6-playtest-2026-12-18/logs/baseline-m5.log)、[`logs/baseline-m6.log`](../artifacts/m6-playtest-2026-12-18/logs/baseline-m6.log)）：

```
npm run baseline:m5 -- --seeds m5-perf-1,m5-perf-2,m5-perf-3 --months 12 --high-load-seed m5-perf-1 --high-load-months 6 --warmup-months 1 --output <scratch>/m6-c16/m5-performance-baseline.json
npm run baseline:m6 -- --seeds m6-campaign-1 --months 12 --warmup-months 0 --m5-baseline <scratch>/m6-c16/m5-performance-baseline.json --output <scratch>/m6-c16/m6-performance-baseline.json
```

C16 历史真实结果（两命令均 exit 0、`measuredHead=438deda…`、`measuredWorktreeClean=true`、`invariantFailures=0`，`node v26.12.1 darwin arm64 Apple M4 x10`）：

| 指标 | M5 基线（C16 历史） | M6 基线（C16 历史） |
|---|---:|---:|
| 种子/月数 | `m5-perf-1,2,3` × 12（warmup 1） | `m6-campaign-1` × 12（warmup 0） |
| tick 样本 | 36 | 12（12/12 月） |
| tick **p50** | **972.51 ms**（种子 972.51 / 966.75 / 957.12） | **527.71 ms** |
| tick p95 / p99 / max | 1626.98 / 1635.79 / 1635.79 ms | 997.09 / 997.09 / 997.09 ms |
| 高负载（128 在世，6 月）p50 / p95 | 1228.42 / 1654.58 ms | 不适用（本卡未运行） |
| 生成时间 p50（min/max） | 58.80 ms（56.52 / 101.27） | 113.89 ms（单种子） |
| JS 堆峰值 / RSS 峰值 | 118,830,096 / 269,090,816 B | 83,314,680 / 230,621,184 B |
| state / events 字节 | 1,139,833 / 957,927 B（seed1） | 1,229,971 / 914,871 B |
| 进程 wall | 69,470.93 ms | 16,268 ms（`archiveValidated=true`） |
| 高负载 state / events / portable | 1,265,479 / 1,057,226 / 2,323,684 B | 不适用 |
| portable（seed1） | 2,098,739 B（exported） | 工具记录 `portableArchiveBytes: null` / `unavailable_m6_archive_not_in_branch`（C12 脚本文字早于 C9 合并；其 `archiveValidationMethod` 为严格 M6 world-state/history schema 校验，`archiveValidated=true`，导出便携包验证另由 `tests/persistence/m6Persistence.test.ts` 与 `smoke:m6` 1,905,063 B 覆盖） |

- **D33 门槛结论（当前 = after2 0.958×）**：M6 p50 1034.55 ms / M5 p50 1079.71 ms = **0.958× ≤ 1.5× → passed**（硬失败线 2.0× 未触及），引 `artifacts/m6-performance/report.md` §1/§4/§5 与 `m5-baseline-after2.json` / `m6-baseline-after2.json`。**M6 p50 仍低于 M5 基线（0.958×）按 D33 如实披露**；architect 已在 checkpoint 裁定接受「以当前 0.958× 通过既有门槛，不重定 D33，不新增 D 行」，`DECISIONS.md` 未改。高负载 M5 已测；M6 高负载不在 D33 门槛定义（门槛只要求 civics 活跃 M6 月 tick 对 M5 基线），未运行。**历史（仅留档，不作当前证据）**：C16 独立复跑的 `527.71 / 972.51 = 0.5426×` 与 C15 的 `551.09 / 1013.25 = 0.544×` 均产生于被 C15 审查拒绝（CHANGES REQUESTED）的 module-level 校验跳过实现；当前实现已回退为每顶层调用完整校验，当前权威值以 after2 0.958× 为准。

### 2.9 最终树复核与历史日志 — **passed（exit 0）**

- 本次 M6-C16-FIX 复核（集成头 `aae6ae2`，commit `bfb23d2`，树干净）见 §2.1，完整日志即 `logs/full-check.log`（末行 `CHECK_EXIT:0`；`smoke:m4` 产生的 3 张未跟踪 M4 截图已清理）。
- C16 在 `438deda` 上的两次历史 check（`logs/full-check-final.log` 为当时最终树复核，`logs/full-check.log` 原为当时首跑）保留为历史证据；本报告当前计数/哈希/耗时统一以 §2.1 的集成头复核结果为准。

## 3. 验收项目记录（`M6-AC-01`–`M6-AC-26`）

状态取值仅 `passed` / `not applicable` / `unverified`；全为自动化/CLI/无头 Chromium 证据（reviewer 真浏览器 QA 与人工验收另计，见 §7）。

| ID | 状态 | 记录与证据 |
|---|---|---|
| M6-AC-01 | **passed**（自动化 CLI，自然） | S-A emergence：3/3 种子 120 月完成、3 种子国家变化（9 条 founding 均在关闭枚举且可追溯）、3/3 有 emergence 制度、hash 互异、0 invariant；见 §2.5 与 `scenarios/emergence/report.md`。 |
| M6-AC-02 | **passed**（自动化） | 6 蓝图/角色槽补缺/upkeep/产出加成/declining/dissolved 迁移由 `tests/unit/civics/institutions*.test.ts`、`tests/integration/m6Property.test.ts`、mutation MUT-20..27 与 S-A 场景（制度 23/17/22 个，0 invariant）覆盖；含于 `npm test`（159 文件 / 1796 测试全过）。 |
| M6-AC-03 | **passed**（自动化 Chromium + 单元） | `smoke:m6` 步骤 02–03 经 UI 建工坊/学院；禁用原因断言见 `tests/app/m6Ui.test.ts`（成本不足/无权限/已存在/未解锁 `BLUEPRINT_LOCKED` 等 zh-CN 原因）与 smoke 重开后 7 个禁用原因审计；截图 `smoke-m6/*-02-*`、`*-03-*`。 |
| M6-AC-04 | **passed**（暂存 + 自然 + UI） | S-D village gate PASSED（玩家路径与 NPC 暂存路径，成本 12 currency+12 food、200 迁移、总督非持有者、7/7 定居点与办公室、currency 144、pop 6000）；属性 `tests/unit/civics/villages.property.test.ts`；UI 路径 `smoke:m6` 步骤 06（v1、苏晴、200 人、12/12、Σpop 6000、revision 9）。 |
| M6-AC-05 | **passed**（自动化） | `tests/unit/m6Content.test.ts` 与内容/registry 哈希断言；M3/M4/M5 冻结 ID 与初始经济不变；`m3/m4/m5-portable-archive.json`、M5 golden 快照对 `origin/main` 字节无 diff（§2.7）。 |
| M6-AC-06 | **passed**（自动化） | `tests/unit/civics/nations*.test.ts`、`m6Property.test.ts`（每个定居点恰属一国、国都∈成员、统治者=家族首领、合法性限幅）；`smoke:m6` 国家区显示 2 国与统治者/合法性；`m6Ui.test.ts` 查询检查器。 |
| M6-AC-07 | **passed**（自动化） | `tests/unit/civics/war.test.ts`（宣战条件与封闭拒绝码 `NOT_NATION_RULER`/`NATION_AT_WAR`/`WAR_TRUCE_ACTIVE`/`NATIONS_NOT_ADJACENT`/`INSUFFICIENT_STOCK`）；S-B war 3 种子宣战；`smoke:m6` 步骤 08/10 宣战与休战禁用原因「休战期内不能宣战」。 |
| M6-AC-08 | **passed**（暂存场景 + 测试） | S-B war：44/44 side-month 军需/伤亡逐月行、48/48 人口核对、`war_ended.cost` 含累计成本、currency 每月 144、`Σpop+casualties=6000`；`smoke:m6` 步骤 09–10 UI 累计 8/2/40→14/4/79 与 `pop 5921+casualties 79=6000`、currency 144。 |
| M6-AC-09 | **passed**（暂存 + 测试 + UI） | S-B 结局 victory/victory/white_peace、时长 17/2/1≤24、休战阻止再宣战（3/3 `WAR_TRUCE_ACTIVE`）；`tests/unit/civics/war.test.ts` 覆盖 victory/white_peace/exhaustion/collapse/annexed 与赔款转移；`smoke:m6` 白和平（休战至月 22）。 |
| M6-AC-10 | **passed**（场景 + 测试 + UI） | S-C 39 次 `research` 发明均可回溯 `research_started` + 材料 `consumption`；`smoke:m6` 步骤 04 玩家触发 `start_research`（`trigger=player`，project_000001）→ 步骤 07 月 8 突破 `knowledge_invented`，导出档案核对链；`tests/unit/civics/knowledge*.test.ts`。 |
| M6-AC-11 | **passed**（暂存 + 测试） | S-C 暂存 3 次失传（`carriers_dead`/`archive_dissolved`/`carriers_dead`）与 3/3 失传后加成消失、5 次 `reinvention`；`tests/unit/civics/knowledge.archiveLinks.property.test.ts`、`monthly.archiveDissolve.property.test.ts`、`knowledge.archiveRequiredUnlock.property.test.ts`（档案馆解散/衰落当月月末清链、次月判定）与 mutation MUT-24/25。 |
| M6-AC-12 | **passed**（属性测试） | 传播（教学完成 + 学院每 6 月传承、每项每月 ≤1 条、载体 ≤8）由 `tests/unit/civics/knowledge.property.test.ts`、`monthly.researchHost.property.test.ts` 与 `tests/integration/m6Property.test.ts` 覆盖（全量 `npm test` 通过）；S-A/S-C 中知识传播/发明持续发生且 0 invariant。 |
| M6-AC-13 | **passed**（场景 + 测试） | S-A/S-B/S-C/S-D 全部 `invariant problems=0`（含账本月上限 540/月 0 256）；`tests/unit/m6SharedContract.test.ts`/`m6Budget.test.ts` 与 `m6Property.test.ts` 重算/断言账本上限与新村账户、制度加成/upkeep、研究/军需消耗、赔款转移。 |
| M6-AC-14 | **passed**（契约/预算测试） | `tests/unit/m6SharedContract.test.ts`（冻结版本/容量/18 事件严格 schema/拒绝未知预算类与错配来源）、`tests/unit/m6Budget.test.ts`（2,050 月上限、838 月 0 包络、42 迁移、540 账本、1,230,000、342）；全量 Vitest 通过。 |
| M6-AC-15 | **passed**（测试 + UI smoke） | `tests/persistence/m6Persistence.test.ts` [M6-P-01] 往返/canonical hash；`smoke:m6` 步骤 11 保存→刷新→重开（revision 18、月 10、hash `sha256:02b95f9a…a5d3` 前后一致，civics 保持）；导出 1,905,063 B。 |
| M6-AC-16 | **passed**（测试） | `tests/tools/m6CompatFixtures.test.ts`（M0–M4 链 hash→M6 pin、m5 fixture→M6 pin、m6 canary 由 M6 读取器接受、冻结 M5 读取器以 `IMPORT_INCOMPATIBLE` 拒绝）；`tests/persistence/m6Persistence.test.ts` [M6-P-05] 链式迁移与幂等/冲突不写；`m6-portable-archive.json` 由真实 M6 writer 生成（4,018,256 B）。 |
| M6-AC-17 | **passed**（测试 + golden） | `tests/integration/m6Determinism.test.ts`（同种子同 hash/事件流、save/resume 等价、M5 前缀对照 ≥4 月逐字节相同）；`tests/integration/m5Determinism.test.ts` 回归；`golden:run` 5/5 PASS 且 `m6-public-24m` hash 与历史一致（§2.7）。 |
| M6-AC-18 | **passed**（自动化 Chromium 视口） | `smoke:m6` 11 步 × 桌面 1280×900 + 390×844 共 22 张截图，断言无文档水平溢出、关键控件在视口内、`:focus-visible` 轮廓、禁用原因可读、历史页渲染 18 类事件（`tests/app/m6Ui.test.ts` 同断言）；`tests/app/m6Responsive.test.ts` 全量通过。**视口模拟，非物理触屏/非 Firefox/Safari；真实 reviewer QA 见 §7。** |
| M6-AC-19 | **passed**（测试 + smoke） | `tests/app/m6Localization.test.ts`（18 事件/18 M6 拒绝码/蓝图/12 知识/编号国家名 zh-CN、无原始 ID，含 fast-check）；`tests/app/m6Ui.test.ts` 历史页 18 类 zh-CN；`smoke:m6` 断言中文标题/原因/历史文本无原始 ID。 |
| M6-AC-20 | **passed**（机械层） | `npm run check` 两次 exit 0（§2.1/§2.9）；冻结 M0–M5 验证器/迁移/测试未改；`m3/m4/m5` fixture 与 M5 golden 字节不变；`DECISIONS.md` 35 条（D34/D35 由 docs-sync 合入），`docs:check` 35 decisions 通过。 |
| M6-AC-21 | **passed**（测试） | `tests/unit/m6SharedContract.test.ts`/`m6State`/`m6Property.test.ts` 冻结 512/128、定居点 ≤10、办公室 ≤10、国家 ≤8、制度 ≤30；S-A 场景最大 settlements 10/offices 10。 |
| M6-AC-22 | **passed**（同机同日基线，当前 after2） | 当前权威：`artifacts/m6-performance/report.md` §1/§4/§5 与 `m5-baseline-after2.json` / `m6-baseline-after2.json`：M5 p50 1079.71 ms（36 样本）vs M6 p50 1034.55 ms（12 样本，12/12 月，`archiveValidated=true`，`invariantFailures=0`）= **0.958× ≤1.5× passed**（硬失败线 2.0× 未触及）；剖析（after2）：`advanceM6Month` 子树 1706.16 ms（parse 891.15 / safeParse 569.11 / structuredClone 10.26 = 0.60%）。M6 p50 仍低于 M5 基线按 D33 如实披露；architect 已在 checkpoint 裁定接受当前 0.958×、不重定 D33、不新增 D 行（`DECISIONS.md` 未改）。历史 C16 的 972.51 vs 527.71 = 0.54× 产生于被拒的 module-level 实现，仅留档（§2.8）。 |
| M6-AC-23 | **passed**（机械层） | `npm run lint` exit 0（civics 导入边界/时钟 owner/死代码检查）；`mutation:report:m6` 8/8 killed、rate 1.000 ≥0.8、error=0（§2.6）；compat fixtures 与 golden 扩展测试通过（§2.7、§4）；`tests/tools/lintRules.test.ts` 全量通过。 |
| M6-AC-24 | **passed**（≥3 种子分布） | S-A 3 种子×120 月；S-B 3 暂存种子；S-C 自然 3 种子 + 暂存 3 种子；S-D 玩家 1 种子 + NPC 暂存 1 种子；报告逐种子列出生/制度首月/国家变化/战争时长与伤亡/突破与失传数、0 有效崩溃/0 invariant 违反（§2.5）。 |
| M6-AC-25 | **passed**（真实浏览器 QA 见 [`M6_QA_REPORT.md`](M6_QA_REPORT.md)） | 独立 reviewer 子卡 `t_d6e935a8` 的真实浏览器 QA 已执行：[`docs/M6_QA_REPORT.md`](M6_QA_REPORT.md) + `artifacts/m6-playtest-2026-12-18/reviewer-browser/`（23 张 PNG + `screenshots.sha256` + 暂存夹具），引擎 HeadlessChrome 158 / CDP，`1280×900` 与 `390×844` 视口模拟。限制：仅 HeadlessChrome/CDP；GUI 桌面窗口（`computer_use`）子项在该 QA 报告 §1/§6 记为未执行、作为后续补测单独跟踪（本文件不写成 MET）；人工/总监试玩仍未发生 = `unverified`。 |
| M6-AC-26 | **passed**（已披露缺口） | 本报告 §7 与最终交接 `gaps` 明确列示：8 MiB 全历史导出缺口（R2，未修复）、自然战争/失传稀少由暂存夹具保证（R6）、M4 自然 3v3/1,169/1,200 包络、M1 移动/非 Chromium/离线/屏幕阅读器、M5 全历史导出缺口；未被写成通过。 |

## 4. 测试矩阵记录（`M6-T-01`–`M6-T-28`）

| ID | 状态 | 记录与证据 |
|---|---|---|
| M6-T-01 | **passed** | `npm run check` exit 0（集成头 `aae6ae2`：159 文件 / 1796 测试，1067.07 s；docs:check 42 md/35 decisions；build 156 模块；smoke:headless PASS；smoke:m4 PASS）；`logs/full-check.log`（历史 `logs/full-check-final.log` 见 §2.9）。 |
| M6-T-02 | **passed** | `npm run docs:check` exit 0：0 重复 Markdown、0 断链、35 条决定、README scripts 齐全（集成头 42 Markdown files）；见 §2.1 日志。 |
| M6-T-03 | **passed** | `tests/unit/civics/**` 与 `tests/unit/m6Content.test.ts` 含于全量 `npm test`（159 文件 / 1796 测试通过）；未单独重复运行聚焦子集。 |
| M6-T-04 | **passed** | `tests/integration/m6*.test.ts`（m6Engine/m6Commands/m6Determinism/m6GoldenReconcile/m6InstitutionRejection/m6Property）含于全量 `npm test` 通过。 |
| M6-T-05 | **passed** | `tests/integration/m6Determinism.test.ts` 与 `m5Determinism.test.ts` 含于全量 `npm test`；golden `m6-public-24m` hash `sha256:2b72d75e…3980` PASS。 |
| M6-T-06 | **passed** | `tests/unit/civics/**` 属性（institutions、villages、knowledge、monthly、war/nation 分布）与 `tests/integration/m6Property.test.ts` I-01..I-12 含于全量 `npm test` 通过；四场景 0 invariant。 |
| M6-T-07 | **passed** | `tests/unit/m6SharedContract.test.ts`、`tests/unit/m6Budget.test.ts` 含于全量 `npm test` 通过（18 结算类/月上限/预算守卫）。 |
| M6-T-08 | **passed** | `tests/unit/m6Content.test.ts` 含于全量 `npm test` 通过；冻结 m3/m4/m5 内容哈希/fixtures 字节不变。 |
| M6-T-09 | **passed** | `npm run lint` exit 0（eslint 无诊断；dead-code 0 dead/1 allowlisted）；`tests/tools/lintRules.test.ts` 含于全量 `npm test` 通过。 |
| M6-T-10 | **passed** | 实际 `npm run mutation:report:m6` exit 0：8 条、killed 8、survived 0、error 0、killedRate 1.000、dirty=false、head `438deda`；证据 `mutation/report.md`（见 §2.6）。 |
| M6-T-11 | **passed** | 实际 `npm run golden:run` exit 0：5/5 PASS（哈希见 §2.7）；M5 三份快照字节不变；`golden-run.test.ts` 含于全量 `npm test`。 |
| M6-T-12 | **passed** | `tests/tools/m6CompatFixtures.test.ts` 与 `tests/persistence/m5Compat*.test.ts` 含于全量 `npm test`；m3/m4/m5 fixture 字节不变（`git diff 303db85 HEAD` 空）；`m6-portable-archive.json` canary 被 M6 接受、被 M5 拒绝。 |
| M6-T-13 | **passed** | `tests/persistence/**`（含 `m6Persistence.test.ts` 往返/损坏/中断写/迁移/隔离/8 MiB 边界）含于全量 `npm test` 通过；缺失 mod 记 not applicable（M6-P-09）。 |
| M6-T-14 | **passed** | `tests/workers/m6Client.test.ts`、`m6EngineService.test.ts`、`m6Property.test.ts` 含于全量 `npm test` 通过。 |
| M6-T-15 | **passed** | `tests/app/m6Ui/m6Actions/m6ActionsProperty/m6Entry/m6Localization/m6Responsive.test.ts` 含于全量 `npm test` 通过；`smoke:m6` 472/472 断言。 |
| M6-T-16 | **passed** | 实际 `npm run smoke:browser` exit 0，`M2 browser smoke PASS`（含取消推进/导入/第二标签页只读/无 Web Locks 只读/双上下文确定性）；`logs/smoke-browser.log`（§2.4）。 |
| M6-T-17 | **passed** | `npm run check` 内 `smoke:m4` exit 0（六条 M4 PASS 行；M4 未证明项未被重新声明）；`logs/full-check.log`。 |
| M6-T-18 | **passed** | 实际 `npm run smoke:m5` exit 0：19/19 步、525/525 断言、0 失败、pageErrors=0；M5 入口仍可达（非 not applicable）；`logs/smoke-m5.log` + `smoke-m5/` 36 PNG（§2.3）。 |
| M6-T-19 | **passed** | 实际 `npm run report:m6:scenarios -- --output <scratch>/m6-c16/scenarios` exit 0：S-A emergence gate `M6-AC-01` PASSED（3×120 月、0 invariant）；`scenarios/emergence/report.md` / `report.json`。 |
| M6-T-20 | **passed** | 同次运行 S-B war gate `M6-AC-07/08/09` PASSED：3 暂存种子（`staging` = `player_declares` / `npc_declares` / `npc_declares_then_propose_peace`，完成月 17/17/14）、结局 victory/victory/white_peace、战争时长 17/2/1≤24、44/44 与 48/48 核对、休战阻止再宣战；`scenarios/war/report.md` / `report.json`。 |
| M6-T-21 | **passed** | 同次运行 S-C knowledge gate `M6-AC-10/11/12` PASSED：自然 3×96 月 + 暂存 3×36 月，39 发明可回溯、3 暂存失传及原因、3/3 加成消失、5 再发明；自然 32 失传仅为分布；集成头 `aae6ae2` 复核一致（§2.5）；`scenarios/knowledge/report.md` / `report.json`。 |
| M6-T-22 | **passed** | 同次运行 S-D village gate `M6-AC-04` PASSED（玩家路径 m6-campaign-1 + NPC 暂存 m6-found-1；7/7、currency 144、pop 6000、总督非持有者）；UI 路径 `smoke:m6` 步骤 06；`scenarios/village/report.md` / `report.json`。 |
| M6-T-23 | **passed**（当前 after2） | 当前权威：`artifacts/m6-performance/report.md` §1/§4/§5 与 `m5-baseline-after2.json` / `m6-baseline-after2.json`，同机同日 M5 p50 1079.71 ms（36 样本）vs M6 p50 1034.55 ms（12 样本，12/12 月，`archiveValidated=true`，`invariantFailures=0`）= 0.958× ≤1.5× passed（硬失败线 2.0× 未触及）；剖析 after2 `advanceM6Month` 子树 1706.16 ms（parse 891.15 / safeParse 569.11 / structuredClone 10.26 = 0.60%）；见 §2.8（C16 972.51 vs 527.71 = 0.54× 为历史）。 |
| M6-T-24 | **passed** | 实际 `npm run smoke:m6` exit 0：11/11 步、472/472 断言、pageErrors=0、stagedImportUsed=false、22 PNG；`logs/smoke-m6.log` + `smoke-m6/`（§2.2）。 |
| M6-T-25 | **passed**（真实浏览器 QA 见 [`M6_QA_REPORT.md`](M6_QA_REPORT.md)） | 独立 reviewer 子卡 `t_d6e935a8` 已执行真实浏览器 QA（[`docs/M6_QA_REPORT.md`](M6_QA_REPORT.md)，`artifacts/m6-playtest-2026-12-18/reviewer-browser/` 23 张 PNG + `screenshots.sha256` + 暂存夹具）；仅 HeadlessChrome 158/CDP、`1280×900` 与 `390×844` 视口模拟；`computer_use` GUI 桌面窗口子项在该 QA 报告 §1/§6 记为未执行、单独补测跟踪（不写成 MET）；人工/总监试玩仍未发生 = `unverified`（§7.4/§9）。 |
| M6-T-26 | **passed** | `npm run check` 内 `npm run build` exit 0，156 模块；已知非阻塞 chunk 警告（入口 `index-CIZPCv0m.js` 1,016.47 kB、`m6EngineWorker-BCH00vID.js` 882.24 kB、`m5Worker--ohkJBYK.js` 658.22 kB）已记录（§1、§2.1）。 |
| M6-T-27 | **passed** | `npm run check` 内 `npm run smoke:headless` exit 0，`M0 headless smoke PASS`；`logs/full-check.log`。 |
| M6-T-28 | **unverified**（本文件不手写通过行） | 证据由机械闸门脚本产出：PR CI 用 `npm run evidence:manifest` 生成并上传 `evidence-manifest-<m>` artifact → `npm run gate:merge -- m6 <PR>` 下载并校验 run/head/conclusion/success → 结果见 PR 正文结果表；本文件不手写通过行；architect 只读重跑为准。 |

## 5. 持久化 / 迁移 / 导出记录（`M6-P-01`–`M6-P-11`，含版本拒绝矩阵）

C9 存档测试文件（全部含于 2026-12-18 全量 `npm test`：**159 文件 / 1796 测试全部通过**（集成头 `aae6ae2`），`logs/full-check.log`；本卡不重复造存档证据）：`tests/persistence/m6Persistence.test.ts`（[M6-P-01]..[M6-P-11]）、`tests/persistence/m5Compat*.test.ts`（M5 既有回归）、`tests/tools/m6CompatFixtures.test.ts`（M6-T-12/AC-16 pin 链与 canary）、`tests/unit/m6SharedContract.test.ts`（版本常量/512-128 容量/预算）。

| ID | 状态 | 记录与证据 |
|---|---|---|
| M6-P-01 | **passed** | `tests/persistence/m6Persistence.test.ts` `[M6-P-01]` 保存/读取/重开与 export/import 往返保持月/revision/事件/全部 civics/sandbox/canonical hash，含 fast-check 种子属性；`smoke:m6` 步骤 11 真浏览器保存→刷新→重开（月 10/rev 18/hash 一致，`saveReopen.checksumBeforeReload == checksumAfterReopen`）。 |
| M6-P-02 | **passed** | `m6Persistence.test.ts` `[M6-P-02]` 中断写：保存原子失败、保留上一检查点/头/经济/civics、可重试；损坏头隔离恢复；迁移中断无部分 M6 写、M5 源未动。 |
| M6-P-03 | **passed** | `m6Persistence.test.ts` `[M6-P-03]` checksum/截断/版本/civics 非法引用/守恒失败/篡改标记与生成单点损坏属性：明确拒绝、不改写现有存档。 |
| M6-P-04 | **passed** | `m6Persistence.test.ts` `[M6-P-04/M6-P-11]`：8,388,608 B UTF-8 接受、8,388,609 B 拒绝 `EXPORT_TOO_LARGE`（无部分输出/无压缩/源不变）；`tests/app/m6Actions.test.ts` 覆盖 UI 导出/导入与本地化失败。**8 MiB 全历史导出缺口（R2）未修复，见 §7。** |
| M6-P-05 | **passed** | `m6Persistence.test.ts` `[M6-P-05]`：M5→M6（fresh 与迁移型 M5）、M4/M3/M2/M1/M0 经冻结迁移器链到 M6；源字节/历史/身份保留、v6 标记唯一、civics 初始状态一致、≤42 迁移事件、幂等与源变化冲突不写；`m6CompatFixtures.test.ts` 钉住 hash 链。 |
| M6-P-06 | **passed** | `m6Persistence.test.ts` `[M6-P-06]` 导出→全新分区导入→重开状态/civics/sandbox/hash 一致、无重复事件；`tests/app/m6Actions.test.ts`（真实引擎 + 本地化导入失败）与 `smoke:m6` 导出 1,905,063 B。**浏览器 `smoke:m6` 未实际点击导入文件（`stagedImportUsed=false`，只断言导入控件存在/标签/可访问性），已披露。** |
| M6-P-07 | **passed**（隔离/单写锁）；分支/fork **not applicable**（M8） | `m6Persistence.test.ts` `[M6-P-07]` 两世界互不影响、每世界锁只读；`smoke:m5` 步骤 17 同世界第二标签页只读（`logs/smoke-m5.log`）；分支/fork 属 M8，not applicable（原因：M8 范围）。 |
| M6-P-08 | **passed** | 版本拒绝矩阵：`m6Persistence.test.ts` `[M6-P-08]`（冻结 M2/M3/M4/M5 读取器与验证器拒绝 M6 状态/事件/头/便携包；M6 读取器拒绝 M5 状态、更低版本、更高格式、缺失/多余 v6 标记）+ `m6CompatFixtures.test.ts`（冻结 M5 读取器拒绝 m6 canary `IMPORT_INCOMPATIBLE`）；含于全量 `npm test`（159 文件 / 1796 测试通过）。 |
| M6-P-09 | **not applicable** | 缺失 mod：mod 加载器属 M9 延期范围，本轮无 mod 机制；不记通过（原因已列）。 |
| M6-P-10 | **passed** | `m6Persistence.test.ts` `[M6-P-10]` 沙盒 `lifespanScaleBp` 保存/重开/导出导入保持且默认规则不变；`m5Sandbox` 默认回归含于全量 `npm test`；`smoke:m5` 步骤 12 走真实 `set_sandbox_settings` 10000→2500。 |
| M6-P-11 | **passed**（披露缺口） | 导出可行月数内 round-trip 由 `[M6-P-01]/[M6-P-06]` 与 `smoke:m6`（1,905,063 B）覆盖；超限 UI 拒绝原因由 `[M6-P-04]`/`m6Actions` 覆盖；全历史导出 >8 MiB 缺口按 R2 在 §7 与交接 gaps 明示**不修复**（PR 正文缺口由集成卡列示）。 |

## 6. 截图清单（桌面 1280×900 + 移动 390×844）

- M6（`smoke:m6`，world `world_9209f7956ffe`，seed `m6-campaign-1`，月 10/rev 18，11 步 × 2 视口 = **22 张**，落 [`artifacts/m6-playtest-2026-12-18/smoke-m6/`](../artifacts/m6-playtest-2026-12-18/smoke-m6/)，M6-C16-FIX 集成头重跑已刷新 22 张）：`01-fresh-civilization`、`02-training-workshop`、`03-institution-academy`、`04-research-started`、`05-travel`、`06-village-founded`、`07-knowledge-invented`、`08-war-declared`、`09-war-campaign`、`10-peace-truce`、`11-save-reload-reopen`（各 `-desktop.png` / `-mobile-390x844.png`）。
- M5 回归（`smoke:m5`，world `world_be595bbdd948`，seed `m5-campaign-1`，月 6/rev 14，18 步 × 2 视口 = **36 张**，落 [`artifacts/m6-playtest-2026-12-18/smoke-m5/`](../artifacts/m6-playtest-2026-12-18/smoke-m5/)）：步骤 01、08、09、02–07、10–16、18–19（各 `-desktop.png` / `-mobile-390x844.png`）。
- 合计 **58 张 PNG**；`file` 验证全部为 1280×900 或 390×844；SHA-256 清单：[`screenshots.sha256`](../artifacts/m6-playtest-2026-12-18/screenshots.sha256) 已用 `npx tsx tools/screenshot-hash-manifest.mts --root artifacts/m6-playtest-2026-12-18 --include smoke-m5 --include smoke-m6 --write` 重生成（58 行：36 `smoke-m5/` + 22 `smoke-m6/`；`shasum -a 256 -c screenshots.sha256` 实测 58/58 OK），并由 `tests/tools/screenshotsManifest.test.ts` 锁住（清单与当前 PNG 字节不一致即 `npm test` 红）。历史：C16 `438deda` 的旧清单与 M6-C16-FIX 后曾出现的 22 FAILED / 36 OK 记录保留于 §7.11。
- 独立真实浏览器 QA 见 [`M6_QA_REPORT.md`](M6_QA_REPORT.md)（已执行；仅 HeadlessChrome/CDP 与视口模拟，`computer_use` 桌面窗口子项未执行，人工/总监试玩仍未发生）；本卡（C16 自动化证据）未做人工目视/人工试玩，不声称人工验收；本卡在真实无头 Chromium 中对每步断言无水平溢出、控件视口内、焦点可见轮廓与禁用原因可读（472/472；M5 525/525）。已知限制：无头 Chromium 视口模拟，非物理触屏、非 Firefox/Safari、非屏幕阅读器、非缓存离线；历史表仅渲染最新 200 条（见 §2.2）。

## 7. 已知缺口、残余风险与未验证项

1. **8 MiB 全历史导出缺口（设计 R2，M6 不修复）**：M5 已披露约第 70–100 月后全历史便携导出超 8 MiB；M6 事件更多只会更早出现。测试验证 8,388,608 接受/8,388,609 拒绝 `EXPORT_TOO_LARGE`（无部分输出/无压缩/源不变）与 UI 本地化失败，但**不修复缺口**，不记为通过（M6-AC-26 已披露；`smoke:m6` 导出在可行月数内 1,905,063 B）。
2. **自然战争/失传稀少（设计 R6）**：S-A 自然 3 种子无战争、无失传（`wars declared 0`、`lost none`）；S-B 战争 3 种子与 S-C 暂存失传 3 种子由**暂存夹具**保证（报告中 `evidence kind`/per-seed 已标 `staged`，与自然分开）；S-C 另有自然 `m6-short` 32 条失传（仅作分布，不作为暂存替代）。不得写成自然保证。
3. **M6 之前已披露但未被 M6 关闭的缺口**：M4 自然 fresh-world 3v3 与 1,169/1,200 包络可达性；M1 移动/非 Chromium/缓存后离线/屏幕阅读器；M5 全历史导出缺口。M6 新增桌面/390×844 验证不关闭它们。
4. **浏览器覆盖**：全部浏览器证据为 **headless Chromium 158（Chrome for Testing via `CHROME_PATH`）**；Firefox/Safari、物理触屏、屏幕阅读器、缓存后离线未验证；`390×844` 为视口模拟。历史（C16 报告当时）：真实 reviewer 浏览器 QA 与 390×844 真浏览器复跑由子卡 `t_d6e935a8` 执行、本报告当时记为未发生/不声称 M6-T-25/M6-AC-25 通过。当前：该独立 reviewer 的真实浏览器 QA 已执行，见 [`M6_QA_REPORT.md`](M6_QA_REPORT.md)（HeadlessChrome 158/CDP，`1280×900` 与 `390×844` 视口模拟）；其 §1/§6 将 GUI 桌面窗口（`computer_use`）子项记为未执行、按后续补测单独跟踪；人工/总监试玩仍未发生 = `unverified`。
5. **`smoke:m6` 披露限制**：历史表只渲染最新 200 条（`research_started` 月 1 与 `knowledge_invented` 月 8 各在当月页面断言，整链另由导出档案核对）；导入文件控件只断言存在/标签/可访问性，未实际选文件（`stagedImportUsed=false`）；建村在河畔渡口 P2——旅行下拉框列出 P7（`shinobi-m3:province-p7=第7省`）且选中后按钮启用，但点击被引擎以 `LOCATION_NOT_ALLOWED` 拒绝（引擎只接受 `reach_location` 目的地的目标模板；`src/app/m6App.ts:264-276` 的可用性检查未校验该模板，`src/simulation/actions/m5Actions.ts:389-396` 才拒绝），故 P7 可选不可达、测试计划示例中的 P7 未按字面执行；该 UX 缺陷属既有 C13 代码、不在本卡范围（`docs/M6_QA_REPORT.md` §5 F2）；`smoke:m6` 未做导出→新分区导入浏览器动作（由 `tests/persistence/m6Persistence.test.ts` 与 `tests/app/m6Actions.test.ts` 覆盖）。
6. **性能/D33**：当前权威（after2，`artifacts/m6-performance/report.md` §1/§4/§5 与 `m5-baseline-after2.json` / `m6-baseline-after2.json`）为 M5 p50 1079.71 ms（36 样本）vs M6 p50 1034.55 ms（12 样本，12/12 月，`archiveValidated=true`，`invariantFailures=0`）= **0.958× ≤ 1.5× passed**（硬失败线 2.0× 未触及）；剖析（after2）：`advanceM6Month` 子树 1706.16 ms（parse 891.15 / safeParse 569.11 / structuredClone 10.26 = 0.60%）。M6 p50 仍低于 M5 基线按 D33 如实披露；architect 已在 checkpoint 裁定接受当前 0.958×、不重定 D33、不新增 D 行（`DECISIONS.md` 未改）。历史 C16 的 M6 p50 527.71 ms vs M5 972.51 ms = **0.54×**（与 C15 的 module-level 0.544×）产生于被 C15 审查拒绝的校验跳过实现，仅留档、不可作当前证据。M6 高负载（128 在世）未运行（不在 D33 门槛定义内）。`baseline:m6` 工具 JSON 的 `portableArchiveBytes: null` / `unavailable_m6_archive_not_in_branch` 为该脚本文本早于 C9 合并所致（工具在 `tools/**`）；真实 M6 portable 归档验证由 C9 测试与 `smoke:m6` 导出覆盖。
7. **机械闸门（历史 vs 当前）**：历史（C16 当时）曾记为「机械闸门未跑」——`npm run evidence:manifest -- m6` 与 `npm run gate:merge -- m6 <PR>` 属集成/orchestrator 卡、本卡禁碰 `artifacts/m6/**`、M6-T-28 曾记 `unverified`。当前：机械闸门改为 CI 产出——PR CI 用 `npm run evidence:manifest` 生成并上传 `evidence-manifest-<m>` artifact，`npm run gate:merge -- m6 <PR>` 下载并校验 run/head/conclusion/success；结果见 PR 正文结果表，本文件不手写通过行；architect 只读重跑为准。
8. **人工/总监验收**：人工/总监试玩未发生、未声称发生；自动化/CLI/无头 Chromium 证据 ≠ 人工验收；M6 检查点接受由 architect checkpoint PR 审查 + 机械闸门全绿决定。
9. **场景输出路径**：为在干净树测量 `measuredWorktreeClean=true`，场景与基线输出先写 coder scratch（`/Users/panyeung/.hermes/profiles/coder/cache/scratch/m6-c16/`）后原样复制到证据目录；JSON 内 `metadata.command` 的 `--output` 因而显示 scratch 路径，报告内容未改。`artifacts/m6-scenarios/**` 与 `artifacts/m6-mutation/**`（C12/C11 既有证据）未被本卡修改；`smoke-m5` 生成目录由 `artifacts/m5-playtest-2026-12-18/` 原样移动到 `artifacts/m6-playtest-2026-12-18/smoke-m5/`。
10. **文档合并说明**：`wt/t_02a83e03`（M6 设计文档 + C0 docs-sync）不在卡片列出的四个依赖分支中，但 `docs/M6_TEST_PLAN.md` 与 `docs/M6_DESIGN.md` 仅存于该分支；本卡以无冲突机械合并引入它（并带入 D34/D35 与 33→35 计数），否则无法完成卡片要求的「改 `docs/M6_TEST_PLAN.md`」。合并后 `docs/M6_DESIGN.md`/`DECISIONS.md` 未被本卡手改。
11. **证据刷新与本卡范围**：**历史（M6-C16-FIX）**：该项曾只改文档表述与证据一致性，未改 `src/**`、`tests/**`、`tools/**`、`package.json`、`DECISIONS.md`、`docs/M6_QA_REPORT.md`、`docs/M6_DESIGN.md`；`logs/full-check.log` 与 `logs/smoke-m6.log` 已覆写为集成头 `aae6ae2` 上的真实输出，`logs/full-check-final.log` 保留为 C16 历史日志；`smoke-m6/` 22 张 PNG 因 C13-FIX 改变取消推进按钮 disabled 态而字节变化并已刷新；当时 `screenshots.sha256`（C16 `438deda` 的 58 张清单）不在允许文件内未同步，故其 `smoke-m6/` 22 行过期（`sha256sum -c` 实测 22 FAILED / 36 OK，`smoke-m5/` 36 行仍匹配），且 `docs/M6_QA_REPORT.md:69` 关于「58 张 sha256 与 artifacts 一致」的表述对应 `438deda` 当时的 C16 提交、reviewer 原样保留；知识场景在集成头复跑结果与已提交 `scenarios/knowledge/` 逐项一致（仅 tick 耗时不同），按卡要求不刷新场景报告。**当前（M6-EVIDENCE-SYNC）**：`artifacts/m6-playtest-2026-12-18/screenshots.sha256` 已用 `npx tsx tools/screenshot-hash-manifest.mts --root artifacts/m6-playtest-2026-12-18 --include smoke-m5 --include smoke-m6 --write` 重生成（58 行：36 `smoke-m5/` + 22 `smoke-m6/`；写前/写后仅 `smoke-m6/` 22 行哈希变化，行数仍 58；`shasum -a 256 -c screenshots.sha256` 实测 58/58 OK、0 FAILED）；`reviewer-browser/screenshots.sha256`（23 行）与生成器 `--root artifacts/m6-playtest-2026-12-18/reviewer-browser --include .` 输出逐字节相同（diff 无差异）；`tests/tools/screenshotsManifest.test.ts` 锁住两份清单与当前 PNG 字节（任何人重跑 smoke 改了 PNG 而未刷新清单，`npm test` 会红）。刷新命令：`npx tsx tools/screenshot-hash-manifest.mts --root artifacts/m6-playtest-2026-12-18 --include smoke-m5 --include smoke-m6 --write`（默认不加 `--write` 时清单打到 stdout）。本文件对当前性能（after2 0.958×）、战争场景（44/44、48/48）、QA/T-25/T-28 状态的历史/当前区分均按所引已提交文件同步；C16-only 历史说明保留如上。

## 8. 复现与证据索引

- 证据目录：[`artifacts/m6-playtest-2026-12-18/`](../artifacts/m6-playtest-2026-12-18/)
  - 日志：[`logs/full-check.log`](../artifacts/m6-playtest-2026-12-18/logs/full-check.log)（M6-C16-FIX 集成头 `aae6ae2` 复核，覆盖 C16 首跑）、[`logs/full-check-final.log`](../artifacts/m6-playtest-2026-12-18/logs/full-check-final.log)（C16 `438deda` 历史最终树复核）、[`logs/smoke-m6.log`](../artifacts/m6-playtest-2026-12-18/logs/smoke-m6.log)、[`logs/smoke-m5.log`](../artifacts/m6-playtest-2026-12-18/logs/smoke-m5.log)、[`logs/smoke-browser.log`](../artifacts/m6-playtest-2026-12-18/logs/smoke-browser.log)、[`logs/mutation.log`](../artifacts/m6-playtest-2026-12-18/logs/mutation.log)、[`logs/scenarios.log`](../artifacts/m6-playtest-2026-12-18/logs/scenarios.log)、[`logs/golden.log`](../artifacts/m6-playtest-2026-12-18/logs/golden.log)、[`logs/baseline-m5.log`](../artifacts/m6-playtest-2026-12-18/logs/baseline-m5.log)、[`logs/baseline-m6.log`](../artifacts/m6-playtest-2026-12-18/logs/baseline-m6.log)
  - 场景报告：[`scenarios/emergence/report.md`](../artifacts/m6-playtest-2026-12-18/scenarios/emergence/report.md)、[`scenarios/war/report.md`](../artifacts/m6-playtest-2026-12-18/scenarios/war/report.md)、[`scenarios/knowledge/report.md`](../artifacts/m6-playtest-2026-12-18/scenarios/knowledge/report.md)、[`scenarios/village/report.md`](../artifacts/m6-playtest-2026-12-18/scenarios/village/report.md)（各附 `report.json`）
  - 变异报告副本：[`mutation/report.md`](../artifacts/m6-playtest-2026-12-18/mutation/report.md)、[`mutation/report.json`](../artifacts/m6-playtest-2026-12-18/mutation/report.json)（C11 既有目录 `artifacts/m6-mutation/` 未改）
  - 基线 JSON：[`baselines/m5-performance-baseline.json`](../artifacts/m6-playtest-2026-12-18/baselines/m5-performance-baseline.json)、[`baselines/m6-performance-baseline.json`](../artifacts/m6-playtest-2026-12-18/baselines/m6-performance-baseline.json)
  - 截图：[`smoke-m6/`](../artifacts/m6-playtest-2026-12-18/smoke-m6/)、[`smoke-m5/`](../artifacts/m6-playtest-2026-12-18/smoke-m5/)、[`screenshots.sha256`](../artifacts/m6-playtest-2026-12-18/screenshots.sha256)（`tools/screenshot-hash-manifest.mts` 生成，58 行，58/58 OK；由 `tests/tools/screenshotsManifest.test.ts` 锁住）
- 设计/计划：[`M6_DESIGN.md`](M6_DESIGN.md)、[`M6_TEST_PLAN.md`](M6_TEST_PLAN.md)、[`M5_PLAYTEST.md`](M5_PLAYTEST.md)（报告结构沿用）、[`../ROADMAP.md`](../ROADMAP.md)、[`../TESTING.md`](../TESTING.md)。
- 既有 M6 证据（本卡未改）：[`artifacts/m6-scenarios/`](../artifacts/m6-scenarios/)、[`artifacts/m6-mutation/`](../artifacts/m6-mutation/)、[`artifacts/m6-performance/report.md`](../artifacts/m6-performance/report.md)。
