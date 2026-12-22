# M7 里程碑验收试玩报告（自动化验收证据）

日期：2026-12-19 23:06 HST – 2026-12-20 00:47 HST（跨午夜；命令时间戳全部见 `artifacts/m7-playtest-2026-12-19/logs/*.log`）
证据目录：[`artifacts/m7-playtest-2026-12-19/`](../artifacts/m7-playtest-2026-12-19/)
被测集成头：commit `a49d2b62e9ff9f785c300a1a263763d93cdd84eb`（分支 `wt/t_82427337`；场景/基线/变异测量开始时 `git status --porcelain --untracked-files=no` 为空，见 §2）
集成头来源：`wt/t_82427337` 依次机械合并 `wt/t_7a81e246`（C15 smoke:m7，`0a9fb06`）、`wt/t_d2eafd59`（C12 机械层，已含于 C15 祖先）、`wt/t_a5b33b0f`（C13 场景与性能基线，`81fa355`）、`wt/m7-integration`（`ccc740c`，带入 C14/C11/C10/C9/P0–P3 等与 D1/D2 修复 `4ce6dd2`/`cb61d12`），并合入 C16 阻塞修复：staged-ruin golden 重生成（`80a7f68` → merge `8b2ca90`）与 ESC-D `wt/t_0e5e7c87`（architect 裁定 B，fix `16a877c` → merge `a49d2b6`）。
类型：**自动化验收证据**（真实 M7 引擎 harness + 真实无头 Chromium 浏览器自动化）。**本报告不是人工试玩，也不构成总监/architect 接受。** M7 检查点接受由 **architect checkpoint PASS + 机械闸门 `gate:merge` = `GATE GREEN` + `master-reviewer` GO/CONCERNS** 三条件同时满足决定（见 `docs/M7_TEST_PLAN.md`「发布门槛」）。本卡（C16，coder）不写 `docs/M7_QA_REPORT.md`（预建 reviewer 子卡 `t_f2d58def` 写）、不生成 `artifacts/m7/manifest.json|md`（C17 集成卡脚本生成）。`M7-T-25`/`M7-T-32` 的真实 reviewer 浏览器 QA 在本卡完成时**尚未执行**（子卡 `t_f2d58def` 依赖本卡完成），本文件记为 `unverified`；C14 与 U2 的既有 reviewer-browser 证据保留在 [`reviewer-browser/`](../artifacts/m7-playtest-2026-12-19/reviewer-browser/)。

**2026-12-20 状态更新（卡 `t_b6cf1e90`，PR #8 head `4bf5ed1`；依据 architect checkpoint `t_4abfcb73` 评论 #403 = FAIL、reviewer 子卡 `t_f2d58def`、补测 `t_97f3ae60`、recovery `t_cafb2c3b`）：** 上段「reviewer 真浏览器 QA 尚未执行」是 C16 提交时（集成头 `a49d2b6`）的历史状态，保留不删。**当前事实**：子卡 `t_f2d58def` 已执行并产出 `docs/M7_QA_REPORT.md`（APPROVE，functional PASS 带 caveat）；architect checkpoint `t_4abfcb73` @ `4bf5ed1` = **FAIL**（#403：三世代/浏览器导入覆盖声明不实、M7 必需 QA 未闭环）；补测卡 `t_97f3ae60`（reviewer 只读真浏览器）2026-12-20 实测：步骤 4 破盾 / 5 玩家侧 pact / 7 灵界 / 8 自然觉醒 / 9 真实导出→全新分区选文件导入→重开 = **passed**，步骤 11 同世界真三代 = **blocked**（公开 UI 无死亡/继任触发），总体 **PARTIAL**，未发现需另开 coder 修复卡的产品缺陷；证据已汇入 [`artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/`](../artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/) 与本文 §9（`docs/M7_QA_REPORT.md` §七）。**保留缺口**：人工/总监试玩未发生 = unverified；M6 GUI 桌面窗口 `computer_use` = **NOT MET**（Q0 未开）；非 Chromium/触屏/读屏/离线未覆盖；R3 8 MiB 缺口未修；R9/nightly = **NOT_APPLICABLE**（首引入 N/A ≠ PASS）；未合并，master-reviewer 二审未进行。

## 1. 环境、构建、存储与种子

| 项目 | 值 |
|---|---|
| 主机/运行时 | Node `v26.12.1`、npm `12.2.2`；`darwin arm64`；Apple M4（10 逻辑核）；内存 25,769,803,776 B（约 24 GiB）；macOS 27.2.1；host `Mac.lan`；本地运行（`CI` 未设） |
| 浏览器 | Playwright-core `1.65.1` + **Brave**（`/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`，经 `CHROME_PATH` 指定；本机未装 Chrome/Edge）；**headless**；`smoke:m7`/`smoke:m6` 实测 UA `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`；非 Firefox/Safari、非物理触屏、非屏幕阅读器、缓存后离线未覆盖 |
| 构建 | Vite `8.4.0` 生产构建，**166 模块**；已知非阻塞 chunk 警告（>500 kB）：`m7EngineWorker-BF-FXiu-.js` 1,002.55 kB、`m6EngineWorker-CbhFb3HG.js` 882.33 kB、`m5Worker-BuLaRjIi.js` 658.31 kB、入口 `index-DQs1evP3.js` 1,074.58 kB（gzip 281.07 kB）（`logs/full-check.log`） |
| 依赖 | 未新增 npm 依赖；`package.json`/`package-lock.json` 未改；`node_modules` 为本 worktree 指向主仓库 `node_modules` 的 gitignored 软链 |
| 版本/存储契约 | engine `0.9.0`、schema `9`、event format `7`、content pack `shinobi-m7@1.0.0`（contentHash `sha256:15cc53a07e94a1c605429128393abcc85c0c919be51f244fc6197c3a16cf813d`）、durable/portable history `6`、outer `1`、IndexedDB `shinobi-chronicles-m7` v1；由 `tests/unit/m7Contract.test.ts`、`m7State.test.ts` 与全量 Vitest 验证 |
| 起始状态 | 正常入口新建 `m7-campaign-1`：月 0、revision 0；4 处遗迹、4 件初始文物（4 处遗迹各 1）、4 只生物、0 个活跃 pact、4 个领域 `sealed`、0 条 awakened（`smoke:m7` 步骤 01 断言） |
| 固定种子 | S-A：`m7-campaign-1..5`（门种子 1..3）；S-B：`m7-ruin-1..3`；S-C：`m7-pact-1..3`；S-D：`m7-realm-1..3`；S-E：`m7-awaken-1..3`；golden：`m5-golden-1`、`m5-golden-lineage-1`、`m6-golden-1`、`m6-golden-staged-war-1`、`m6-golden-natural-1`、`m7-golden-public-1`、`m7-golden-staged-ruin-1`；基线：`m6-campaign-1`、`m7-campaign-1`；smoke：`m7-campaign-1` / `m6-campaign-1` / `m5-campaign-1` |

## 2. 执行命令与真实结果

所有命令在 worktree `/Users/panyeung/Projects/ShinobiSim/.worktrees/t_82427337`（集成头 `a49d2b6`）执行；日志原样落 [`artifacts/m7-playtest-2026-12-19/logs/`](../artifacts/m7-playtest-2026-12-19/logs/)。为让场景/基线/变异报告记录 `dirty=false` / `measuredWorktreeClean=true`，测量前把已收集的未跟踪证据目录临时移到 coder scratch、把工作树恢复到干净头；场景/基线/变异输出先写 coder scratch（`/Users/panyeung/.hermes/profiles/coder/cache/scratch/m7-c16/`）再原样复制进证据目录（JSON `metadata.command` 的 `--output` 因而显示 scratch 路径；报告内容未改）。测量结束后把本轮 `smoke:m7` 重新生成的 26 张 PNG（其中 25 张因 D1/D2 合并后引擎行为变化而字节与 C15 提交版本不同）与证据文件放回并提交。

### 2.1 `npm run check`（完整项目检查）— **passed（exit 0）**

命令（日志 [`logs/full-check.log`](../artifacts/m7-playtest-2026-12-19/logs/full-check.log)）：

```
CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run check
```

真实结果（`START=2026-12-19 23:10:40 HST`，`CHECK_EXIT=0`，`END=2026-12-19 23:36:32 HST`，墙钟约 25.9 分钟）：

- `npm run docs:check`：**passed**（`docs:check passed (44 Markdown files, 39 decisions, local links, README scripts)`；加入本报告后最终树为 `45 Markdown files, 39 decisions`，见 §2.8）。
- `npm run typecheck`：**passed**（`tsc --noEmit` 无诊断）。
- `npm run lint`：**passed**（`eslint .` 无诊断；`dead-code: 0 dead, 1 allowlisted, 503 redundant-export warnings, 51 type-only unused (info)`）。
- `npm run test`（Vitest `--maxWorkers=1`）：**passed**，`Test Files 211 passed (211)` / `Tests 2499 passed (2499)`，`Duration 1504.58s`（约 25.1 分钟；含 M7 新增的独立/集成/属性/持久化/worker/UI/工具/性能测试）。
- `npm run build`：**passed**，166 模块；已知非阻塞 chunk 警告见 §1。
- `npm run smoke:headless`：**passed**（`M0 headless smoke PASS`）。
- `npm run smoke:m4`：**passed**（六条 M4 PASS 行含 `M4 browser smoke PASS (fresh duel and natural 2v2; staged portable duel/3v3 fixtures; imported 3v3 reopened)`；其产生的 3 张未跟踪 M4 截图已移到 scratch 以保持树干净）。
- exit 0。

### 2.2 `npm run smoke:m7`（M7 浏览器冒烟，M7-T-26）— **passed（exit 0）**

命令（日志 [`logs/smoke-m7.log`](../artifacts/m7-playtest-2026-12-19/logs/smoke-m7.log)）：

```
CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run smoke:m7
```

真实结果（2026-12-19 23:06 HST 启动，耗时 **244 s**；`observed.finishedAt=2026-12-20T09:10:34.630Z`）：**13/13 步 PASS；断言 566/566 通过，0 失败；`pageErrors=0`；`stagedImportUsed=false`**（全自然 fresh `m7-campaign-1` 流程，未导入暂存存档）。worldId `world_4a16646016ea`，起始月 0 / revision 0，结束 **月 30 / revision 43**；engine `chromium (playwright-core, installed Chromium-family binary)`，UA `HeadlessChrome/159.0.0.0`（Brave）。

- 步骤（13）：01 `fresh-supernatural` → 02 `advance-guard-month` → 03 `ruin-explored`（6 次探索 outcomes `ward_strike, loot, lore, open, lore, lore`，rolls `9653, 1912, 5960, 6557, 6734, 5811`，ruin `ruin_417963ea14ad`）→ 04 `artifact-provenance`（artifact `artifact_4e71c998db52`）→ 05 `confront-creature`（creature `creature_7ec48b6bd128`；遭遇文本「灰狐 与 第1席位持有者 遭遇（玩家应对/驱离）：被驱离，生命 750」，目标「游荡 至第 4 月」，记忆「第 1 月 · 被驱离」）→ 06 `pact-formed-broken`（pact `pact_000002`、`pact_000003`）→ 07 `realm-entered`（realm `realm_fba8f3bb76a8`）→ 08 `realm-trapped`（被困月 `leave_realm` 禁用并显示 zh-CN 原因）→ 09 `realm-exit` → 10 `pact-tithe-shortfall` → 11 `ledger-export`（月 6：checksum `sha256:43d2c51f…0626`、1,268,028 B、revision 19、1,116 事件、65 账本条目；人口 6000 / 伤亡 0 / currency 144；s1 materials 月 6 账本 `production:1` + `consumption:-1`）→ 12 `awakened-escalation`（首个觉醒记录月 30：`breakthrough_000001`「第5席位持有者 · 兽魂共鸣」，觉醒月 19，wear 11/60，有效加成 600 BP；escalation 行：第1席位持有者 600/2200 = awakened 0 + 文物 600 + pact 0；第5席位持有者 600/2800 = awakened 600）→ 13 `save-reload-reopen`（保存 revision 43 → 刷新 → 重开：月 30 / revision 43，`checksumBeforeReload == checksumAfterReopen == sha256:de0c2fb77f00cf52f04d741638ea8d95020450cab15ff04c83166230151649f7`，导出 3,693,658 B，state 1,401,273 B，reopened snapshot 21,945 B）。
- 每步桌面 `1280×900` + 移动 `390×844` 截图共 **26 张**，落 `artifacts/m7-playtest-2026-12-19/c15-*.png`（文件名 `c15-<worldId>-NN-<slug>-desktop.png` / `-mobile-390x844.png`，本轮于集成头重新生成）。断言含无水平溢出（390≤390 / 1280≤1280）、控件在视口内、`:focus-visible` 轮廓、禁用动作 zh-CN 原因与 `aria-describedby` 审计、重开后无原始 ID/`undefined`/`null` 泄漏。
- `observed.unverified`（脚本内如实记录）：非 Chromium/触屏/读屏/离线未覆盖；隐藏导入文件控件只断言存在/标签/可访问性，未实际选文件（`stagedImportUsed=false`）；awakened/escalation 区观测的是自然世界产生的首条突破记录（NPC 知识载体），受控角色持护盾文物，故受控角色 escalation 行显示文物 BP 而非 awakened 加成；文物转移、beast_bond/guardian_ward/forbidden_bargain pact、领域三试炼隐藏文物、遗迹坍塌与 wear-60/120 突破转换由单测/集成测试与 reviewer QA 覆盖，不在本冒烟内。

### 2.3 闸门回归冒烟 `smoke:browser` / `smoke:m5` / `smoke:m6`（M7-T-16 / M7-T-18）— **均 passed（exit 0）**

- `npm run smoke:browser`（日志 [`logs/smoke-browser.log`](../artifacts/m7-playtest-2026-12-19/logs/smoke-browser.log)）：exit 0，19 s；`M2 browser smoke PASS`（推进/取消/保存/导出 68,609 B/导入新分区 hash 恢复/加载/第二标签页只读/无 Web Locks 只读/M2 家族焦点教学键盘检查器/死亡暂停继续/`M2-DET-02 dual-context determinism world=world_4f798f316e71`）。
- `CHROME_PATH=".../Brave Browser" npm run smoke:m5`（日志 [`logs/smoke-m5.log`](../artifacts/m7-playtest-2026-12-19/logs/smoke-m5.log)）：exit 0，**278 s**；**19/19 步、断言 525/525、0 失败、`pageErrors=0`**；world `world_be595bbdd948`（seed `m5-campaign-1`），月 6 / revision 14；**36 张**桌面/390×844 PNG。步骤 13 标准继承人仍依赖同源便携存档导入补 `create_birth`（脚本内 `unverified` 如实记录，M5 既有披露）；工具默认写 `artifacts/m5-playtest-2026-12-20/`（运行日期 2026-12-20），本卡允许范围仅为 `artifacts/m7-playtest-<date>/**`，故原样移动到 `artifacts/m7-playtest-2026-12-19/smoke-m5/`（日志内相对路径仍为原默认目录，沿用 M6 先例）。
- `CHROME_PATH=".../Brave Browser" npm run smoke:m6`（日志 [`logs/smoke-m6.log`](../artifacts/m7-playtest-2026-12-19/logs/smoke-m6.log)）：exit 0，**94 s**；**11/11 步、断言 478/478、0 失败、`pageErrors=0`、`stagedImportUsed=false`**；world `world_9209f7956ffe`（seed `m6-campaign-1`），月 10 / revision 18；**22 张** PNG（落 `artifacts/m7-playtest-2026-12-19/smoke-m6/smoke-m6/`，原因同上）。P7 旅行目的地现为禁用 + zh-CN 原因（U1/U2 修复后行为）。

### 2.4 `npm run report:m7:scenarios`（固定种子场景 CLI，S-A..S-E，M7-T-14/19/20/21/22/23/30）— **五场景全 passed（exit 0，五门全 passed）**

各场景单独执行（`--output` 指向 coder scratch，再原样复制到 [`scenarios/`](../artifacts/m7-playtest-2026-12-19/scenarios/)）；每份报告 `measuredHead = a49d2b62…`、`dirty = false`、`invariant problems = 0`、`protocol compliant = true`（seeds frozen、months match）、engine `0.9.0` / schema `9` / format `7` / `shinobi-m7@1.0.0`。

| 场景 | 命令 | 证据类型 | 耗时 | 结果 | 证据 |
|---|---|---|---|---|---|
| S-A `natural-emergence`（M7-T-19） | `npm run report:m7:scenarios -- --scenario natural-emergence --output <scratch>/scenarios-run` | **自然**（无玩家命令，仅 `advance`，5 种子 × 120 月） | 1350 s（22.5 分钟，预算 30 分钟） | **passed**（门 M7-AC-05 passed，11/11 检查） | [`scenarios/natural-emergence/report.md`](../artifacts/m7-playtest-2026-12-19/scenarios/natural-emergence/report.md) / `report.json`；日志 `logs/scenarios-natural-emergence.log` |
| S-B `ruins`（M7-T-20） | `-- --scenario ruins` | **暂存**（`m7-ruin-1..3`，≤24 月） | 5 s | **passed**（报告门标签 `M7-AC-17` passed，9/9 检查；实质对应 AC-09/03/02，标签错配已披露） | [`scenarios/ruins/report.md`](../artifacts/m7-playtest-2026-12-19/scenarios/ruins/report.md) / `report.json`；日志 `logs/scenarios-ruins.log` |
| S-C `pact`（M7-T-21） | `-- --scenario pact` | **暂存**（`m7-pact-1..3`，≤36 月） | 47 s | **passed**（门 `M7-AC-07/12` passed，9/9 检查） | [`scenarios/pact/report.md`](../artifacts/m7-playtest-2026-12-19/scenarios/pact/report.md) / `report.json`；日志 `logs/scenarios-pact.log` |
| S-D `realm`（M7-T-22） | `-- --scenario realm` | **暂存**（`m7-realm-1..3`，≤24 月） | 32 s | **passed**（报告门标签 `M7-AC-10` passed，10/10 检查；实质对应 AC-08/13，标签错配已披露） | [`scenarios/realm/report.md`](../artifacts/m7-playtest-2026-12-19/scenarios/realm/report.md) / `report.json`；日志 `logs/scenarios-realm.log` |
| S-E `breakthrough`（M7-T-23） | `-- --scenario breakthrough` | **暂存**（`m7-awaken-1..3`，≤132 月） | 329 s | **passed**（门 `M7-AC-14` passed，10/10 检查） | [`scenarios/breakthrough/report.md`](../artifacts/m7-playtest-2026-12-19/scenarios/breakthrough/report.md) / `report.json`；日志 `logs/scenarios-breakthrough.log` |

#### S-A `natural-emergence`（**自然**）— **PASSED**

- 门 `M7-AC-05` 11/11：`seeds-completed-without-invariant-violations`（5/5，0 invariant）、`gate-seeds-two-with-goal-change-and-encounter`（3/3 门种子有 `creature_goal_changed` 且 ≥1 `creature_encounter_resolved`）、`gate-seeds-every-goal-change`（3/3）、`gate-seeds-npc-pact`（3/3 有 NPC `pact_formed`）、`creatures-always-four`（5 种子均 4–4）、`escalation-within-bounds`（max escalationTotalBP **1000** ≤2800；无 pre-decay awakened 记录者 max 400 ≤2200）、`awakened-lifetime-at-most-six`（5 种子各 **6**，上限 6）、`conservation-currency-144-and-population-6000`（5/5：currency 144、`Σpop+casualties=6000`）、`month-event-and-ledger-caps`（max events/月 204–209、max ledger/月 35–52）、`canonical-hashes-distinct`（5/5 互异）、`awakened-generation-increases-explained`（0 unexplained；S-A 受控角色 120 月未更替，仅 generation 0，世代跨代数据不在本场景）。
- 逐种子（`report.json .distribution.perSeed`）：

| 种子 | 最终 hash（前 16 位） | goal changes | encounters | NPC pacts | max escalationBP | max non-awakened BP | awakened | max events/月 | max ledger/月 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `m7-campaign-1` | `sha256:1141da8081f59695…` | 26 | 16 | 26 | 600 | 400 | 6 | 207 | 43 |
| `m7-campaign-2` | `sha256:5284f1429a2e8782…` | 32 | 41 | 32 | 1000 | 400 | 6 | 204 | 43 |
| `m7-campaign-3` | `sha256:3e9b4bff8bef254f…` | 14 | 25 | 8 | 1000 | 400 | 6 | 207 | 38 |
| `m7-campaign-4` | `sha256:bb3ad746bc52528b…` | 27 | 22 | 25 | 1000 | 400 | 6 | 209 | 52 |
| `m7-campaign-5` | `sha256:424b9c32c786c996…` | 26 | 13 | 38 | 600 | 400 | 6 | 207 | 35 |

- 事件分布（5 种子合计）：`creatureGoalChanged 125`、`creatureEncounterResolved 117`、`creatureDied 0`、`pactFormed 129`（全部 `pactFormedNpc 129`，玩家 0）、`pactTitheShortfall 300`、`pactBreached 300`、`pactEnded 122`、`breakthroughAchieved 30`、`breakthroughWeakened 23`、`breakthroughEnded 0`；`ruinExplored 0`、`artifactRecorded 0`、`artifactDestroyed 0`、`realmTrialResolved 0`（自然 120 月无玩家命令时遗迹探索/领域试炼不发生——自然分布如实披露，不写成暂存证据）。
- awakened 记录：30 条（每种子 6），首次觉醒月 **29 / 24 / 21 / 18 / 32**（种子 1..5 首条），路径以 `path-forbidden-insight`、`path-beast-bond` 为主（`path-spirit-awakening` 自然未出现，由 S-E 覆盖）；同一世界内各条 `status=active`、`effectiveTierBonusBP` 仅 wear<60 者为 600，其余 0。

#### S-B `ruins`（**暂存**）— **PASSED**（报告门标签 `M7-AC-17`；实质覆盖 M7-AC-09/03/02）

- 9/9 检查：3/3 种子 0 invariant；72 次 applied 探索覆盖四 outcome（`loot, lore, open, ward_strike`）；72/72 阈值与 cautious/bold + guard 感知预期一致；`cautious=36, bold=36`；`guarded=18, unguarded=54, wardBrokenRows=27, sealedRows=45`；27 条 `ward_strike` 全部 vitality −250（下限 1）；6 条 loot 行均 `artifactInstancesForBlueprint==1` 且 relic 清空；12/12 第 7 次探索被 `RUIN_EXPLORATION_LIMIT` 拒绝；`collapse` episode（`m7-ruin-3`，staged erosionMonths=119 + 1 月）产生 `ruin_collapsed`（`destroyedArtifactIds: []`）+ `artifact_destroyed`（`reason: ruin_collapsed`），`heldArtifactId=null`、`remainingRelicBlueprintId=null`、`artifactHolder.kind=none`、provenance 末条 destroyed。
- 种子角色（`report.md` `Seed roles`）：`m7-ruin-1`/`m7-ruin-2` 0 月（4 个遗迹 × 6 次探索 episode），`m7-ruin-3` 1 月（collapse）。

#### S-C `pact`（**暂存**）— **PASSED**（门 `M7-AC-07/12`）

- 9/9 检查：3/3 种子 0 invariant；`m7-pact-1` 足额税至期限 fulfilled（fulfilledMonth=24，24/24 月税，24 条月度账本 `consumption` 与 food tithe −2 对账）；`m7-pact-2` 短缺原子（3 月内 0 条 tithe 账本、无部分扣款）→ 违约计数 → 连续 3 次 `pact_ended(broken)`，第一次违约起授予停效（`pactGrantBP` 逐月跟踪）；`m7-pact-3` `break_pact`（`pact_breached` + `pact_ended`）与伙伴死亡（`partner_died`，无违约）各一次；NPC 自主缔结（`m7-pact-3`：month 1、`pact_000001`、`beast_bond`、`trigger=npc`、partner `character_d9655aa38996`、settlement `shinobi-m3:settlement-s1`、tithe food 2、term 24）通过。

#### S-D `realm`（**暂存**）— **PASSED**（报告门标签 `M7-AC-10`；实质覆盖 M7-AC-08/13）

- 10/10 检查：3/3 种子 0 invariant；2 次 `enter_realm` 均扣 materials 4 且账本 −4 `consumption`；3 次 `passed` 试炼赠隐藏文物恰一次（`blessing events=1, trialPasses=3, recorded=1`）；被困月 `leave_realm` 被 `REALM_TRAPPED` 拒绝且状态不变，`trapMonths` 归零后退出；封存领域 `REALM_SEALED` 拒绝；`monthsInside` 到 12 强制 `timeout` 退出；3 次 `failed` 触发 `ejected` 退出（逐次 trial outcomes 记录）；单访客隔离（18 个访客在场月度观测，每领域 max visitors = 1，I-07 审计通过）；4 次退出全部还原到 gate 省；时间预算 `m7-realm-1: 16/24`、`realm-2: 1/24`、`realm-3: 6/24`。

#### S-E `breakthrough`（**暂存**）— **PASSED**（门 `M7-AC-14`）

- 10/10 检查：3/3 种子 0 invariant；三路径均正例（`path-beast-bond`、`path-forbidden-insight`、`path-spirit-awakening`，8 次成就）；wear 边界 `wear59 effective=600 / wear60=0 / wear120=aged`；死亡月 `breakthrough_ended(deceased)`（month 4，`breakthrough_000001`、角色 `character_97342cbc7d80`，同月 `pact_ended(partner_died)`）；lifetime 上限 6 且第 7 条不可能（achievementsAfterCap=0）；同月 2 候选仅 1 次成就；每月 ≤1（0 违规）；`max escalationTotalBP 1000 ≤2800`、非觉醒 400 ≤2200；时间预算 `m7-awaken-1: 129/132`、`awaken-2: 4/132`、`awaken-3: 19/132`。

#### 材质说明与披露（S-A..S-E）

- S-B..S-E 为**暂存夹具**边界覆盖，报告内 `evidenceKind=staged` 且逐种子 `setupNotes` 列出暂存构造（角色/遗迹/领域/伙伴），**不能替代 S-A 自然硬门**，也不用于填补自然门计数；S-A `evidenceKind=natural`。二者在本节与 `report.md` 分开标注。
- 报告门标签与测试计划 AC 归属不一致：`ruins` 报告打印 `Gate M7-AC-17`（实质覆盖 AC-09/03/02），`realm` 报告打印 `Gate M7-AC-10`（实质覆盖 AC-08/13）。这是 C13 工具 `SCENARIO_GATE` 常量的既有标签（C13 reviewer 已作非阻塞观察记录），本卡不改 `tools/**`；门检查本身实质且全部通过，按实质覆盖映射 AC，留 C17/architect 证据审查。
- **T-24 披露**：S-B 报告覆盖 `artifact_recorded`(origin `ruin_loot`) 与 `artifact_destroyed`(ruin_collapsed)，S-D 报告覆盖 `artifact_recorded`(origin `realm_blessing`，恰一次)；`artifact_moved` 的 `inherited`/`gifted`/`lost` 三类**未出现在 S-B..S-E 暂存场景报告中**，由单测/属性测试与 canary 夹具覆盖：`tests/unit/supernatural/artifacts.test.ts`（`gift moves…`、`a lost artifact has holder none…`、`inherits to a living heir and loses when no heir exists`、`property: every record/gift/destroy/death sequence keeps chain, uniqueness, cap and terminal invariants`）、`tests/integration/m7Commands.test.ts`（`transfer_artifact` gift 事件）、`tests/integration/m7Engine.test.ts`（死亡月清理）、`tests/integration/m7Property.test.ts`（I-16 月末无悬挂引用），以及 `tests/fixtures/m7-portable-archive.json`（8 条 `origin:initial` + 1 条 `origin:ruin_loot` + 1 条 `artifact_moved reason:gifted`）。未把缺失的场景行写成已覆盖。

### 2.5 变异测试（M7-T-27）— **三个目录均 passed（exit 0，`gatePass=true`，`dirty=false`，`head=a49d2b6`）**

在干净树（无未跟踪证据）上重跑，报告副本落 [`mutation/`](../artifacts/m7-playtest-2026-12-19/mutation/)；工具默认目录 `artifacts/m7-mutation`（新目录）已移到 scratch，`artifacts/m6-mutation` 与 `artifacts/m5.5-mutation` 为既有 C11/C12 证据，运行后已 `git checkout` 还原，本卡未改它们。

| 目录 | 命令 | 真实结果 | 日志/报告 |
|---|---|---|---|
| M7（MUT-28..35） | `npm run mutation:report:m7` | `total=8 killed=8 survived=0 error=0 killedRate=1.000 (8/8) min=0.8 gate=PASS duration=9.5s`（MUT-28..35 全 killed） | `logs/mutation-m7.log`；[`mutation/m7/report.md`](../artifacts/m7-playtest-2026-12-19/mutation/m7/report.md) / `report.json` |
| M6 回归（MUT-20..27） | `npm run mutation:report:m6` | `total=8 killed=8 survived=0 error=0 killedRate=1.000 (8/8) gate=PASS duration=4.9s` | `logs/mutation-m6.log`；`mutation/m6/report.*` |
| base 回归（MUT-01..19） | `npm run mutation:report` | `total=19 killed=18 survived=1 error=0 killedRate=0.947 (18/19) gate=PASS duration=102.3s`；唯一存活 `MUT-08`（`src/simulation/core/m5Engine.ts:963`，既有基线存活，无回归） | `logs/mutation-base.log`；`mutation/base/report.*` |

### 2.6 性能基线 `baseline:m6` + `baseline:m7`（同机同日对照，D33，M7-AC-28 / M7-T-23）— **passed（均为 exit 0，`measuredWorktreeClean=true`，`invariantFailures=0`）**

命令（均 2026-12-20 HST 同机同日、干净树，JSON 落 [`baselines/`](../artifacts/m7-playtest-2026-12-19/baselines/)；日志 `logs/baseline-m6.log`、`logs/baseline-m7.log`）：

```
npm run baseline:m6 -- --seeds m6-campaign-1 --months 12 --warmup-months 0 --output <scratch>/baseline-run/m6-performance-baseline.json
npm run baseline:m7 -- --seeds m7-campaign-1 --months 12 --warmup-months 0 --m6-baseline <scratch>/baseline-run/m6-performance-baseline.json --output <scratch>/baseline-run/m7-performance-baseline.json
```

| 指标 | M6 基线（`m6-campaign-1` × 12，warmup 0，21 s） | M7 基线（`m7-campaign-1` × 12，warmup 0，18 s） |
|---|---:|---:|
| tick 样本 | 12（12/12 月） | 12（12/12 月） |
| tick **p50** | **890.55 ms** | **617.48 ms** |
| tick p95 / p99 / max | 1807.42 / 1807.42 / 1807.42 ms | 1141.65 / 1141.65 / 1141.65 ms |
| tick min | 174.64 ms | 186.49 ms |
| 生成时间 p50 | 109.26 ms | 160.57 ms |
| JS 堆峰值 / RSS 峰值 | 78,660,152 / 229,965,824 B | 104,349,200 / 254,787,584 B |
| state / events 字节 | 1,229,971 / 914,871 B（`archiveEventCount 2081`, 滚动窗口 2050, ledger 90） | 1,239,954 / 926,159 B（`archiveEventCount 2081`, 滚动窗口 2081, ledger 69） |
| `archiveValidated` / `invariantFailures` | `true` / 0 | `true` / 0 |
| fixture | engine `0.8.0` schema 8 format 6 `shinobi-m6@1.0.0`；6 定居点 / 2 国 / 12 知识(4 已知) / 6 蓝图 | engine `0.9.0` schema 9 format 7 `shinobi-m7@1.0.0`；4 遗迹 / 8 文物 / 4 生物 / 4 领域 / 4 pact 规则 / 3 路径；预检 `ruin_explored` applied；覆盖 `exploration=true, pact=true, realmTrial=true, awakened=true`（计数：ruinExplored 1、artifactRecorded 4、activePactsAtStart 1、pactEvents 2、pactEnded 1、realmTrialResolved 4、realmTrapped 1、realmExited 1、realmVisitorMonths 5、awakenedActiveAtStart 1） |
| D33 对照 | M5 p50 1061.66 ms（已提交 `artifacts/m6-scenarios/baseline/m5-performance-baseline.json`）→ 0.84× passed | M6 890.55 ms vs M7 617.48 ms = **0.693×**（≤1.5× 通过；>2.0× 失败线未触及）→ `verdict: passed` |

- CPU 剖析结论沿用 C13 已提交产物 [`artifacts/m7-scenarios/baseline/cpu-profile-conclusion.md`](../artifacts/m7-scenarios/baseline/cpu-profile-conclusion.md)：`zod_schema_validation` 71.9%、`hash_canonical` 4.77%、`structured_clone_gc` 2.7%；C13 未做有界优化（`src/**` 不在 C13 范围、D33 已通过），本卡未重跑 CPU 剖析。`portableArchiveBytes: null` / `unavailable_m7_archive_not_in_branch` 为脚本既有文字，真实便携包验证由 `m7Persistence.test.ts`、`m7CompatFixtures.test.ts` 与 `smoke:m7`（3,693,658 B 导出）覆盖。
- D33 如实披露：M7 p50 低于 M6 p50（0.693×），与 C13 已披露结论一致（M6 基线本机约 890–937 ms；D33 只要求 ≤1.5× 通过，不重定基线、不新增 D 行）。

### 2.7 `npm run golden:run`（M7-T-11 / M7-T-05）— **passed（exit 0，7/7 PASS）**

命令（日志 [`logs/golden.log`](../artifacts/m7-playtest-2026-12-19/logs/golden.log)，`2026-12-20 00:27:28` 启动，`GOLDEN_EXIT=0`，`ELAPSED=519s`）：

```
npm run golden:run
```

| 场景 | 种子 | 最终 hash | 耗时 | 结果 |
|---|---|---|---|---|
| public-24m（M5） | `m5-golden-1` | `sha256:33441a2f655c3a1e1d9a9c9faa44a20a08c00f2c8c462dd5949dd2ebf97415ae` | 37.2 s | PASS |
| lineage-staged（M5） | `m5-golden-lineage-1` | `sha256:1f648e808fd430a576ac7ed4f91d86dd10eb0f78989cc8a20b13e02954ec6c64` | 2.7 s | PASS |
| m6-public-24m | `m6-golden-1` | `sha256:2b72d75e7ac330c1de7fe896e9c2746e0ff325604add1abb20d7de3afaad3980` | 43.8 s | PASS |
| m6-staged-war-36m | `m6-golden-staged-war-1` | `sha256:24f48dd1c135477446de43374323ab188e618dcb0a8c950532651cffc78d79d8` | 66.1 s | PASS |
| m6-natural-emergence-120m | `m6-golden-natural-1` | `sha256:8efa6fdb2d89d6f6ae403581c1920ac08d92657faba09b0d1f9d1ec6bb4334e5` | 231.8 s | PASS |
| m7-public-24m | `m7-golden-public-1` | `sha256:7a1f0570cc7070c9aba99000b7f54303ddb43f22bf7b673219391ade67cb64f5` | 67.5 s | PASS |
| m7-staged-ruin-24m | `m7-golden-staged-ruin-1` | `sha256:fac18d2d552d295daf5cd3b098b64571ead9d19a711360a83274e3d59ede0241` | 70.3 s | PASS |

- 两份 M7 快照哈希与已提交 fixture 一致（`tests/fixtures/golden-run-m7-public-24m.json` = D1/D2 后 `7a1f0570…cb64f5`；`golden-run-m7-staged-ruin-24m.json` = 重生成后 `fac18d2d…0241`，`finalRevision 57`、`finalEventCount 2119`）。
- M5/M6 六份 golden 快照 + `m6-portable-archive.json` 对 `origin/main` 无 diff（`git diff --stat origin/main -- tests/fixtures/...` 空）；`tests/fixtures/compat-expected.json` 仅追加 `hashM7WorldState` 与新 `m7-portable-archive.json` 条目，旧 `hashM5/Z6` 值未变（C12 独立复核）。
- `tests/tools/m7GoldenRun.test.ts` 的契约已按 architect 裁定 B 更新：public 侧实际成功命令为 `explore_ruin / offer_pact / transfer_artifact / break_pact` 四个 + `enter_realm:rejected:INSUFFICIENT_STOCK`×22 / `CHARACTER_UNAVAILABLE`×1 正断言；realm 成功覆盖由 `tests/integration/m7Commands.test.ts` + `tests/unit/supernatural/realms.property.test.ts` + S-D 报告承担。

### 2.8 最终文档检查 — **passed（exit 0）**

```
npm run docs:check
```

最终树（含本报告与 `docs/M7_TEST_PLAN.md` 状态回填）真实输出：`docs:check passed (45 Markdown files, 39 decisions, local links, README scripts)`；日志 `logs/docs-check-final.log`。`npm run check` 内的 docs:check 运行于写入本报告前（44 Markdown files，39 decisions，见 §2.1）。

## 3. 验收项目记录（`M7-AC-01`–`M7-AC-30`）

状态取值仅 `passed` / `not applicable`（附原因）/ `unverified`；全为自动化/CLI/无头 Chromium 证据（reviewer 真浏览器 QA 与人工验收另计，见 §7）。

| ID | 状态 | 记录与证据 |
|---|---|---|
| M7-AC-01 | **passed**（自动化） | 文物 provenance 完整与跨存档：`tests/unit/supernatural/artifacts.test.ts`（含 `property: every record/gift/destroy/death sequence keeps chain, uniqueness, cap and terminal invariants`）、`tests/integration/m7Property.test.ts`、`tests/integration/m7Engine.test.ts`、`tests/persistence/m7Persistence.test.ts` `[M7-P-01]`/`[M7-P-06]`（round-trip 后 `supernatural` 与 `hashM7WorldState` 一致，含 fast-check 种子属性）；`smoke:m7` 步骤 13 保存→刷新→重开 revision 43 与 checksum `sha256:de0c2fb7…` 一致；S-B 坍塌 provenance 末条 destroyed、S-D 隐藏文物 recorded。 |
| M7-AC-02 | **passed**（自动化；含披露） | 出现/转移可追溯：`artifact_recorded.origin` 三值由 `m7Content`/S-B(`ruin_loot`)/S-D(`realm_blessing`)/初始 4 件（4 处遗迹）与 canary `m7-portable-archive.json`（8 initial + 1 ruin_loot）核对；`artifact_destroyed` 仅 ruin_collapsed（S-B collapse episode）；`artifact_moved` 三 reason 由 `artifacts.test.ts`（gift/lost/inherit 与属性）、`m7Commands.test.ts`（gift）、`m7Engine.test.ts`（死亡月清理）、`m7Property.test.ts` 覆盖。**披露**：S-B..S-E 报告未含 `inherited/gifted/lost` 转移场景行（见 §2.4 材质说明）。 |
| M7-AC-03 | **passed**（暂存场景 + 属性 + golden） | S-B ruins 9/9 通过（4 遗迹、探索 ≤6、第 7 次 `RUIN_EXPLORATION_LIMIT`、loot 每蓝图 ≤1 实例、collapse 清 `remainingRelicBlueprintId` + `artifact_destroyed`、阈值/守卫/bold 右移、ward_strike −250）；`tests/unit/supernatural/ruins.test.ts`；`m7-public-24m` / `m7-staged-ruin-24m` golden PASS。 |
| M7-AC-04 | **passed**（属性 + 测试 + S-E） | 死亡月清理：`artifacts.test.ts`（`inherits to a living heir and loses when no heir exists`、`treats a dead, unknown or self heir as no heir (lost)`）、`tests/integration/m7Engine.test.ts`（`cleans artifacts, pacts, awakened records, realm visitors and hunt goals on the death month`）、`m7Property.test.ts`（`cleans every M7 attachment in the death month and leaves no dangling reference (I-16)`）；S-E `death-month-deceased-ending`（month 4 同月清理 pact/breakthrough）；S-A 0 invariant。 |
| M7-AC-05 | **passed**（S-A **自然**硬门） | S-A `report.md` 门 `M7-AC-05` passed，11/11 检查：3/3 门种子有 `creature_goal_changed` + ≥1 `creature_encounter_resolved`，每个种子 ≥1 次目标切换，3/3 有 NPC `pact_formed`，4 只生物恒为 4（5 种子 4–4）。详见 §2.4。 |
| M7-AC-06 | **passed**（自动化） | 生物生命周期/交互边界：`tests/unit/supernatural/creatures.test.ts`、`creatures.property.test.ts`（含 encounter 仅对活体同省非领域内 `hunt` 目标）、`tests/integration/m7Commands.test.ts`（`resolves slay success, drive_off success and mauled failures in one event each`，`creature_died` 仅来自 slay）、`tests/unit/m7State.test.ts` I-08 负例（死体无 goals/obligations）；S-A 事件分布 `creatureDied 0`（自然无玩家 confront）、`creatureEncounterResolved 117` 不变量 0。**披露**：S-B 报告不含 confront 场景（S-A 自然玩家 confront 不发生），由上述测试覆盖。 |
| M7-AC-07 | **passed**（暂存场景 S-C + 自然 S-A + 属性） | S-C 门 `M7-AC-07/12` passed 9/9（fulfilled 24 月、账本合计 = Σtithe、短缺原子且 3 次违约 broken、首次违约起停效、`break_pact`/`partner_died` 两终态、NPC 自主缔结）；S-A 自然 `pactFormed 129`（全 npc）、`pactTitheShortfall 300`、`pactBreached 300`、`pactEnded 122`；`pacts.test.ts`、`m7PactTithe.test.ts`、`m7Property.test.ts`、`m7CreaturePactPriority.test.ts`。 |
| M7-AC-08 | **passed**（暂存场景 S-D + 属性 + 持久化） | S-D 报告 10/10（单访客隔离 18 观测 + I-07 审计、访客位置 = `realmLocationId`、monthsInside 递增、陷阱月 `REALM_TRAPPED`、12 月 `timeout`、3 失败 `ejected`、退出还原 gate 省、wardBroken 才 open、3 次试炼隐藏文物至多一次）；`realms.property.test.ts`（`any realm holding a visitor rejects every new entry with REALM_OCCUPIED`、isolation flags 属性、`entry followed by leave round-trips…`）；`m7MonthCore.test.ts`（realm-location visitor 排除空闲决策/合约/goal）；`m7Persistence.test.ts` `[M7-P-12]`。**披露**：S-D 报告门标签为 `M7-AC-10`（实质 AC-08/13）。 |
| M7-AC-09 | **passed**（暂停 S-B + 命令矩阵 + 属性） | S-B 9/9（阈值对应含 bold 右移 500、守卫 +1,000、封顶 9,000；四 outcome；ward_strike 恰 −250；第 7 次拒绝）；`tests/unit/supernatural/ruins.test.ts`；`tests/integration/m7Commands.test.ts`（全部拒绝码：`RUIN_*`、`NOT_AT_RUIN_PROVINCE`、`CHARACTER_UNAVAILABLE`、`INVALID_APPROACH`；每命令 ≤3 事件）。**披露**：S-B 门标签为 `M7-AC-17`。 |
| M7-AC-10 | **passed**（自动化） | `tests/unit/m7Content.test.ts`（8 蓝图 band 300/600 与 5 能力枚举冻结）；`tests/unit/supernatural/artifacts.test.ts`（每在世角色 intact ≤3）；`tests/integration/m7Commands.test.ts`（`transfer_artifact` 仅 holder 本人、目标在世/非领域内/持有 ≤2；`income`/拒绝码）；`tests/unit/m7State.test.ts` I-05 负例；band/capability 仅来自内容。 |
| M7-AC-11 | **passed**（自动化 + D39 回归） | `tests/unit/supernatural/creatures.test.ts`、`creatures.property.test.ts`（4 物种栖地/mightBP 由 `m7Content.test.ts`；goalKind 封闭；confront 公式夹取 1,000..9,000；失败 vitality −300；drive_off 记忆 driven_off + 3 月冷却）；`tests/integration/m7Commands.test.ts`；D39 回归 4 条（`creatures.property.test.ts` 三条 + `m7CreaturePactPriority.test.ts` 两条，含 seek_pact 优先于 hunt 且不抽 RNG、目标保持、构造证据拒绝）。 |
| M7-AC-12 | **passed**（自动化 + S-C） | `tests/unit/supernatural/pacts.test.ts`（4 类 patron/kind、期限 24/12/12/6、税 food 2 / materials 2 / food 1 / materials 3、授予 400 仅 breachCount===0）；`m7Commands.test.ts`（`offer_pact`/`break_pact` 全部拒绝码、strict 拒绝多余 `termMonths`）；S-C 报告逐条通过。 |
| M7-AC-13 | **passed**（自动化 + S-D） | `tests/unit/supernatural/realms.test.ts`、`realms.property.test.ts`（4 领域与 gate 遗迹绑定；入口扣 materials 4 及 `NO_DEBIT_AUTHORITY`/`INSUFFICIENT_STOCK`；试炼/陷阱 BP 旋钮；隐藏文物 2 领域各至多一次、其余 2 领域 `hiddenRelicBlueprintId === null`）；S-D 报告；`m7Commands.test.ts`。 |
| M7-AC-14 | **passed**（属性 + S-E） | S-E 门 `M7-AC-14` passed 10/10（三路径正例 8 成就；全月 ≤1；每角色 ≤1；lifetime ≤6 且第 7 条不可能；同月 2 候选只 1 次成就）；`breakthroughs.test.ts`、`breakthroughs.property.test.ts`、`power.property.test.ts`（`gives a fresh character zero escalation regardless of an awakened parent`）覆盖资格/不可继承。 |
| M7-AC-15 | **passed**（属性 + S-A 分布 + S-E） | `power.property.test.ts`（`flags a 4th held artifact or a 2nd active partner pact past the per-character limits`、上界属性）、`m7Property.test.ts`、`m7State.test.ts` I-11（2800/2200 边界正反例）；S-A 分布 max escalationTotalBP 1000 ≤2800、非觉醒 400 ≤2200（5 种子）；S-E 同。 |
| M7-AC-16 | **passed**（属性 + S-E） | S-E `wear-60-and-120`（wear59 600 / wear60 0 / wear120 aged）、`death-month-deceased-ending`；`breakthroughs.test.ts`/`property.test.ts`（ended 不可回 active；wear 59/60/119/120 边界；ended 后 ≤2200）；S-A 自然 `breakthroughWeakened 23`。 |
| M7-AC-17 | **passed**（S-A **自然**分布，5 种子×120 月） | [`scenarios/natural-emergence/report.md`](../artifacts/m7-playtest-2026-12-19/scenarios/natural-emergence/report.md)：每世界 max escalation 与 awakened 出现月/计数（6/6/6/6/6，披露实际值）、世代切片（S-A 仅 generation 0，`generationUnexplainedIncreases 0`）、遗迹探索/掉落/生物遭遇/死亡/pact 形成/违约/结束分布、守恒 144/6000、事件/账本上限、5 hash 互异、0 invariant。自然无遗迹探索/无 creatureDied 如实披露；暂存夹具不填补自然门计数。 |
| M7-AC-18 | **passed**（自动化 + golden） | `tests/integration/m7MonthCore.test.ts`（`keeps the M5-and-earlier and M6 civics event streams identical to the frozen M6 engine for a dynamic prefix >= 4 months`、realm-bound 排除）、`tests/integration/m7Determinism.test.ts`、`m7Property.test.ts`（`M7MonthFailure` 整月原子拒绝）；`golden:run` 7/7 PASS（§2.7）。 |
| M7-AC-19 | **passed**（预算/契约测试） | `tests/unit/m7Budget.test.ts`（重算整表、24 类、月 0 530/850、独立类 2087/2119、2082/2065、迁移 55、账本 548/256/1096、1,271,400；守卫拒绝未知类/错配来源）、`tests/unit/m7Contract.test.ts`、`m7State.test.ts`；全量 Vitest 通过。 |
| M7-AC-20 | **passed**（状态/属性测试） | `tests/unit/m7State.test.ts`（`supernatural` strict 拒绝未知键；I-01..I-16 每条负例被拒且原因命中 + 属性）、`tests/integration/m7Property.test.ts`（任意合法命令/推进序列后不变量成立）、`m7Contract.test.ts`（512/128 容量不变、M7 新数组不计角色记录）；5 场景 0 invariant。 |
| M7-AC-21 | **passed**（持久化测试 + 浏览器 round-trip） | `tests/persistence/m7Persistence.test.ts` `[M7-P-01]..[M7-P-04]`、`[M7-P-06]`（保存/重开、中断写、损坏导入、8,388,608/8,388,609 边界、导出→新分区导入）；`smoke:m7` 步骤 13（保存→刷新→重开月 30/rev 43/checksum 一致，导出 3,693,658 B）。**2026-12-20 补测（`t_97f3ae60`，汇入 `t_b6cf1e90`）：真实浏览器导出→全新分区→实际选文件导入→重开 passed** — 导出 `world_4a16646016ea.json` 3,690,416 B / sha256 `e344f70a5a80e78728293d42a1709568807b6ca9af1f4cb29a0fba004e4998c8`（第 30 月/修订版 40）→ 全新 browser context（不同 seed 临时世界 `world_6f5afabf3e62` 避开 `SAVE_CONFLICT`）→ 公开 `m7-import-file` 控件实际选文件导入 → 重开后 state 逐字节相同、事件 2119→2119 无重复 sequence、5 件文物 provenance；截图 `artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/screenshots/supplement-world_4a16646016ea-09-{save-reload-reopen,imported-fresh-partition-reopen}-{desktop,mobile-390x844}.png`（1280×900 / 390×844）。原披露保留：`smoke:m7` 未点导入控件（`stagedImportUsed=false`）。**8 MiB 全历史导出缺口未修复**（见 §7）。 |
| M7-AC-22 | **passed**（迁移/版本测试） | `m7Persistence.test.ts` `[M7-P-05]`/`[M7-P-08]`（M0..M6→M7 链、源字节保留、v7 标记唯一、12 初始事件、≤55 事件、幂等/冲突、冻结 M0–M6 读取器拒 M7、M7 拒 ≤8/更高格式）；`tests/tools/m7CompatFixtures.test.ts`（M0–M6 链 pin `hashM7WorldState`、M6 canary→M7 且冻结 M6 拒绝、M7 canary 被 M7 接受/被冻结读取器拒绝）；`compat-expected.json` 仅追加新字段（§2.7）。 |
| M7-AC-23 | **passed**（确定性 + golden） | `tests/integration/m7Determinism.test.ts`（同种子同命令同 hash/事件/状态；save/resume 等价；advance 命令与 `advanceM7Month` 等价）；`m7MonthCore.test.ts`（`keeps all six existing M5/M6 golden snapshot files byte-for-byte unchanged`）；`golden:run` 7/7（§2.7）；S-A 5 hash 互异。 |
| M7-AC-24 | **passed**（自动化） | `tests/integration/m7Commands.test.ts`（7 命令 strict payload/权限/封闭拒绝码）；`tests/workers/m7Client.test.ts`（6 只读查询 shape）；`tests/app/m7Ui.test.ts`（查询输出含 escalation 构成）；`tests/app/m7Localization.test.ts`（23 事件/全部 M7 拒绝码/遗迹/文物/生物/pact/领域/路径/能力 zh-CN、无原始 ID，含 fast-check）；`smoke:m7` 无原始 ID/本地化键泄漏断言。 |
| M7-AC-25 | **passed**（自动化无头 Chromium + 既有 C14 reviewer QA；C16 原文（历史）「真实 QA 子卡待跑」→ 2026-12-20 补测 4/5/7/8/9 passed、11 blocked，见记录列） | `tests/app/m7Ui.test.ts`（6 分区渲染、禁用原因、布局断言）、`m7Actions.test.ts`、`m7Entry.test.ts`；`smoke:m7` 13 步 × 桌面 1280×900 + 390×844 共 26 张（无水平溢出、控件视口内、`:focus-visible`、禁用原因 zh-CN + `aria-describedby`、历史 23 新事件本地化）；既有 reviewer 真浏览器 QA：[`reviewer-browser/c14-qa-report.md`](../artifacts/m7-playtest-2026-12-19/reviewer-browser/c14-qa-report.md)（6 分区、20 禁用动作 aria-describedby、键盘 Tab/焦点环、创造世界+探索闭环、无原始 ID；仅 HeadlessChrome 158/CDP 视口模拟）。**披露（C16 原文历史）**：完整 12 步 QA 战役与三世代 campaign 由子卡 `t_f2d58def` 执行（本卡完成时 unverified）；非 Chromium/触屏/读屏未覆盖；`computer_use` 桌面窗口 NOT MET（§7）。**2026-12-20 更新（`t_b6cf1e90`）**：子卡 `t_f2d58def` 已执行产出 `docs/M7_QA_REPORT.md`；checkpoint `t_4abfcb73` = FAIL；补测 `t_97f3ae60` 真浏览器实测步骤 4/5/7/8/9 passed、步骤 11 三世代 blocked（总体 PARTIAL）；补测 18 张桌面 1280×900 + 390×844 截图、`scrollWidth == clientWidth` 与键盘 Tab 链见 `docs/M7_QA_REPORT.md` §七 / 本文 §9；`computer_use` 桌面窗口仍 NOT MET（Q0 未开）。 |
| M7-AC-26 | **passed**（`smoke:m7`） | `npm run smoke:m7` exit 0：13/13 步、566/566 断言、0 FAIL、26 PNG、`pageErrors=0`、`stagedImportUsed=false`、world `world_4a16646016ea` 月 30/rev 43（§2.2）。 |
| M7-AC-27 | **passed**（C16 可验证部分）；v3 真 PR 闸门走通 = **unverified**（属 C17 集成卡） | lint 边界（`npm run lint` 0 dead/1 allowlisted + `tests/tools/lintRules.test.ts` 正反例）、`mutation:report:m7` 8/8 1.000、golden 7/7、compat fixtures 扩展、D36–D39 已记录且 `docs:check` 39 decisions、P0–P3 工具与 workflow 文件及属性/CLI 测试含于全量 `npm test`（211 文件/2499 测试）；**真实 PR 走 gate v2（`GATE GREEN`/保护白名单双评论/nightly/post-merge main CI）未在本卡发生**（C17，见 M7-T-28）。 |
| M7-AC-28 | **passed**（同机同日基线） | M6 p50 890.55 ms vs M7 p50 617.48 ms = **0.693× ≤1.5× passed**（硬失败线 2.0× 未触及）；报告含 p50/p95/p99、12 样本、设备/运行时、内存、存储字节、`archiveValidated=true`、`invariantFailures=0`、M7 覆盖 4/4 true（§2.6）；CPU 剖析结论沿用 C13 已提交文件（zod 71.9%）。 |
| M7-AC-29 | **unverified**（不写通过行：三世代 blocked、人工/总监试玩未发生） | 本卡为自动化验收证据，不替代 reviewer 真浏览器 QA。**C16 原文（历史）**：「`docs/M7_QA_REPORT.md` 由预建独立 reviewer 子卡 `t_f2d58def` 写入（本卡完成时尚未运行）。既有 `reviewer-browser/` 只有 C14/U2 的局部 QA（`c14-qa-report.md`、`u2-qa-report.md`），不含完整 12 步与三世代 campaign。」**2026-12-20 事实状态（`t_b6cf1e90`）**：子卡 `t_f2d58def` 已执行（`docs/M7_QA_REPORT.md`：APPROVE，functional PASS 带 caveat）；architect checkpoint `t_4abfcb73` @ `4bf5ed1` = **FAIL**（#403）；补测 `t_97f3ae60` 真浏览器实测：步骤 4 破盾 passed、步骤 5 玩家侧 pact passed、步骤 7 灵界 passed、步骤 8 自然觉醒 passed（NPC 第5席位，受控角色子项 UNVERIFIED）、步骤 9 真实导出→全新分区实际选文件导入→重开 passed、步骤 11 同世界真三代 **blocked**（公开 UI 无法触发受控角色死亡/继任），总体 **PARTIAL**（`docs/M7_QA_REPORT.md` §七、本文 §9、[`artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/`](../artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/) 18 PNG）。**M6 GUI 桌面窗口 `computer_use` 子项仍 NOT MET 重列**（当前 GUI 锁定，Q0 未开）；人工/总监试玩 = unverified；非 Chromium/触屏/屏幕阅读器/离线未覆盖；R3 8 MiB 缺口未修；R9/nightly = NOT_APPLICABLE（首引入 N/A ≠ PASS）。 |
| M7-AC-30 | **passed**（已披露缺口，不计为通过） | 本报告 §7 逐项列示 R1–R11 现状、M6 GUI NOT MET 重列、8 MiB 导出缺口、自然场景较少（S-A 无遗迹探索/无 creatureDied；暂存夹具仅边界覆盖）、无人工/总监试玩、非 Chromium/触屏/读屏、worker now=0、能力枚举仅 `insight` 被机制消费；未写成通过；PR 正文「已知缺口」由 C17 集成卡列示。 |

## 4. 测试矩阵记录（`M7-T-01`–`M7-T-34`）

| ID | 状态 | 记录与证据 |
|---|---|---|
| M7-T-01 | **passed** | `npm run check` exit 0（§2.1：211 文件 / 2499 测试，1504.58 s；docs:check 44 md/39 decisions；typecheck；lint；build 166 模块；smoke:headless PASS；smoke:m4 PASS）；`logs/full-check.log`。 |
| M7-T-02 | **passed** | `npm run docs:check` exit 0：0 重复 Markdown、0 断链、39 条决定、README scripts 齐全；`check` 内 44 Markdown files，最终树 45 Markdown files（§2.8）。 |
| M7-T-03 | **passed** | `tests/unit/supernatural/` 11 文件（artifacts/breakthroughs(.property)/creatures(.property)/pacts/power(.property)/realms(.property)/ruins，约 226 个用例入口）含于全量 `npm test`（211 文件/2499 测试全过）；未单独重复运行聚焦子集。D39 回归四条均在全量套件内。 |
| M7-T-04 | **passed** | `tests/unit/m7Contract.test.ts`、`m7Budget.test.ts`、`m7State.test.ts`、`m7Content.test.ts`、`m7WorldCreation.test.ts` 含于全量 `npm test` 通过。 |
| M7-T-05 | **passed** | `tests/integration/m7Determinism.test.ts`、`m7MonthCore.test.ts`、`m6Determinism.test.ts` 含于全量 `npm test` 通过；M5/M6 六份 golden 字节不变（§2.7）。 |
| M7-T-06 | **passed** | `tests/integration/m7Property.test.ts` + `tests/unit/supernatural/*.property.test.ts` 含于全量 `npm test` 通过（I-01..I-16 负例 + 属性、块级属性、D39 回归）；五场景 0 invariant。 |
| M7-T-07 | **passed** | `tests/unit/m7Budget.test.ts` 含于全量 `npm test` 通过（§3 AC-19）。 |
| M7-T-08 | **passed** | `tests/integration/m7Commands.test.ts` 含于全量 `npm test` 通过（7 命令拒绝码/权限/strict/幂等）。 |
| M7-T-09 | **passed** | `tests/integration/m7Engine.test.ts`、`m7CreaturePactPriority.test.ts`、`m7GoldenPublic24m.test.ts` 含于全量 `npm test` 通过。 |
| M7-T-10 | **passed** | `npm run lint` exit 0（eslint 无诊断；dead-code 0 dead / 1 allowlisted）；`tests/tools/lintRules.test.ts`（supernatural 导入边界、SEED 仅 3 文件、时钟 owner 含 `m7Store.ts`/`m7App.ts`、ARCHIVE m6+m7 正反例）含于全量 `npm test` 通过。 |
| M7-T-11 | **passed** | `npm run golden:run` exit 0：7/7 PASS（哈希见 §2.7）；`tests/tools/m7GoldenRun.test.ts`、`tests/integration/m7GoldenPublic24m.test.ts`、`golden-run.test.ts` 含于全量 `npm test` 通过。 |
| M7-T-12 | **passed** | `tests/tools/m7CompatFixtures.test.ts` 含于全量 `npm test` 通过（M0–M6 链 pin、M6 canary→M7、M7 canary 被冻结读取器拒）；`tests/persistence/m7Persistence.test.ts` `[M7-P-05]` 覆盖。 |
| M7-T-13 | **passed** | `tests/persistence/m7Persistence.test.ts` 含于全量 `npm test` 通过（中断写/损坏导入/迁移/世界与领域隔离/8 MiB/领域访客往返）。 |
| M7-T-14 | **passed** | S-A（自然 5×120）与 S-E（暂存 3×132）新跑均 passed（§2.4）；数值门与分布见 S-A/S-E 报告。 |
| M7-T-15 | **passed** | `tests/app/m7Ui.test.ts`、`m7Actions.test.ts`、`m7Entry.test.ts`、`m7Localization.test.ts` 含于全量 `npm test` 通过。 |
| M7-T-16 | **passed** | `CHROME_PATH=".../Brave Browser" npm run smoke:browser` exit 0：`M2 browser smoke PASS`（19 s；§2.3）。 |
| M7-T-17 | **passed** | `npm run check` 内 `smoke:m4` exit 0（六条 M4 PASS 行；§2.1）。 |
| M7-T-18 | **passed** | `smoke:m5` exit 0（19/19 步、525/525 断言、36 PNG、`pageErrors=0`，278 s）；`smoke:m6` exit 0（11/11 步、478/478 断言、22 PNG、`pageErrors=0`、`stagedImportUsed=false`，94 s）；输出目录移动与日志路径披露见 §2.3。 |
| M7-T-19 | **passed** | S-A `natural-emergence`（**自然**）：门 `M7-AC-05` passed 11/11；`scenarios/natural-emergence/report.md|json`。 |
| M7-T-20 | **passed** | S-B `ruins`（暂存）：报告门 passed 9/9；`scenarios/ruins/report.md|json`。报告标签/AC 错配披露见 §2.4。 |
| M7-T-21 | **passed** | S-C `pact`（暂存）：门 `M7-AC-07/12` passed 9/9；`scenarios/pact/report.md|json`。 |
| M7-T-22 | **passed** | S-D `realm`（暂存）：报告门 passed 10/10；`scenarios/realm/report.md|json`。标签/AC 错配披露见 §2.4。 |
| M7-T-23 | **passed** | S-E `breakthrough`（暂存）passed 10/10；`baseline:m6` 与 `baseline:m7` 同机同日、干净树：890.55 ms vs 617.48 ms = **0.693× passed**，报告含 p50/p95/p99、样本 12、设备/运行时、内存、存储、`archiveValidated=true`、`invariantFailures=0`、覆盖 4/4；CPU 剖析结论沿用 C13 `cpu-profile-conclusion.md`（§2.6）。 |
| M7-T-24 | **passed**（含披露） | S-B 覆盖 `artifact_recorded`(ruin_loot)/`artifact_destroyed`(ruin_collapsed)；S-D 覆盖 `artifact_recorded`(realm_blessing 恰一次)；`inherited`/`gifted`/`lost` 三类 `artifact_moved` 由 `artifacts.test.ts`（含属性）、`m7Commands.test.ts`、`m7Engine.test.ts`、`m7Property.test.ts` 与 `m7-portable-archive.json`（1 gifted + 1 ruin_loot）覆盖，**未出现在 S-B..S-E 暂存场景报告**（§2.4 披露）。 |
| M7-T-25 | **unverified** | 真实 reviewer 浏览器 QA：预建独立子卡 `t_f2d58def` 已执行并写 `docs/M7_QA_REPORT.md`（C16 原文（历史）：「本卡完成时尚未运行」）；既有 C14/U2 局部 QA 见 `reviewer-browser/`。**2026-12-20 补测 `t_97f3ae60`（只读真浏览器，headless Chromium/Brave，UA `HeadlessChrome/159.0.0.0`）**：步骤 4/5/7/8/9 passed、步骤 11 同世界真三代 blocked，总体 PARTIAL；checkpoint `t_4abfcb73` = FAIL；证据 `artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/`（18 PNG、`qa-report.md`、`sha256.txt`）与 `docs/M7_QA_REPORT.md` §七。人工/总监试玩未发生 = unverified；`computer_use` 桌面窗口 GUI 锁定 NOT MET（Q0 未开）；非 Chromium/触屏/读屏/离线未覆盖（§7/§9）。 |
| M7-T-26 | **passed** | `npm run smoke:m7` exit 0：13/13 步、566/566 断言、0 FAIL、26 PNG、`pageErrors=0`、`stagedImportUsed=false`（§2.2）。 |
| M7-T-27 | **passed** | `mutation:report:m7` 8/8 killed rate 1.000 gate PASS（9.5 s）；`mutation:report:m6` 8/8 rate 1.000 gate PASS（4.9 s）；`mutation:report` base 18/19 rate 0.947 gate PASS（102.3 s，唯一存活 MUT-08 为既有基线）；三份报告 `head=a49d2b6 dirty=false`（§2.5）。 |
| M7-T-28 | **unverified**（本文件不写通过行） | 机械合并闸门证据由 C17 集成卡/PR CI 产出：`npm run evidence:manifest -- m7 --include smoke:m5 --include smoke:m6 --include smoke:m7 --include smoke:browser` 生成并上传 artifact → `npm run gate:merge -- m7 <PR号>` 输出 `GATE GREEN` 且 exit 0 → architect 只读重跑为准；本卡不写通过行。 |
| M7-T-29 | **passed**（工具与测试）；真实 GitHub Actions `workflow_dispatch` 干跑 = **unverified**（C17/CI） | P0–P3 已落地并合入（`tools/evidence-manifest.mts`、`v2-gate.ts`/`merge-gate.mts`、`nightly-gate.ts`、`main-revert.ts`/`main-red-watch.ts`；`.github/workflows/ci.yml`、`nightly.yml`、`main-revert.yml`）；`tests/tools/{evidenceManifest*,gateV2*,mergeGate*,ciWorkflow,ciMilestone,nightly*,mainRevert*}` 含于全量 `npm test`（211 文件/2499 测试）通过；真实 CI/nightly 运行日志不在本卡证据范围。 |
| M7-T-30 | **passed**（含披露） | S-A `evidenceKind=natural` 与 S-B..S-E `evidenceKind=staged` 在报告与本文件分开标注；S-A 硬门独立通过；暂存夹具 `setupNotes` 记录构造与选种；自然分布不足（遗迹探索 0、creatureDied 0、realmTrial 0）如实披露，未用暂存填补自然门计数。 |
| M7-T-31 | **passed** | M7-AC-30 缺口逐项核对（§7）；M0–M6 回归与冻结边界：`npm run check` exit 0 + M5/M6 golden 六份字节不变 + `compat-expected.json` 旧值不变；D36–D39 已记录且 `docs:check` 39 decisions；diff 范围核对见 §8。 |
| M7-T-32 | **unverified / blocked**（三世代实测未达） | 三世代 campaign 属 reviewer 真浏览器 QA 步骤 11（子卡 `t_f2d58def` 已执行并出报告；C16 原文（历史）：「本卡完成时尚未执行」）。**2026-12-20 补测 `t_97f3ae60` 实测**：导入恢复同世界 `world_4a16646016ea`，从第 30 月经公开「推进」到第 120 月（13 段），受控角色始终「第1席位持有者」、死亡/继任/控制转移事件 **0**，M7 视图无 sandbox/lifespan/succession/inherit UI、无 pageerror → 三个不同受控角色世代无法经公开 UI 达成，记 **blocked**（能力缺失/未达，非断言失败）；S-A 自然 120 月仅 generation 0，不构成三世代证据；逐代字段（文物 inherited/lost、pact 换伙伴、awakened 不继承、最大 escalation）见本文 §9 与 `docs/M7_QA_REPORT.md` §7.4；人工/总监试玩未发生 = unverified。 |
| M7-T-33 | **passed** | `npm run check` 内 `npm run build` exit 0：166 模块；已知非阻塞 chunk 警告已记录（§1、§2.1）。 |
| M7-T-34 | **passed** | `npm run check` 内 `npm run smoke:headless` exit 0：`M0 headless smoke PASS`（§2.1）。 |

## 5. 持久化 / 迁移 / 导出记录（`M7-P-01`–`M7-P-12`）

`tests/persistence/m7Persistence.test.ts` 全部用例含于全量 `npm test`（211 文件 / 2499 测试通过，§2.1）；`tests/tools/m7CompatFixtures.test.ts`、`tests/app/m7Actions.test.ts`、`tests/workers/m7*` 同；`smoke:m7` 步骤 11/13 提供真浏览器 round-trip 证据。证据布局按 M6 先例；not applicable 附原因。

| ID | 状态 | 记录与证据 |
|---|---|---|
| M7-P-01 | **passed** | `m7Persistence.test.ts` `[M7-P-01]`（保存/重开/列出全部 schema-9 字段；export/import 往返保持月/revision/事件/`supernatural`/civics/sandbox/`hashM7WorldState`；fast-check 种子属性）；`smoke:m7` 步骤 13 真浏览器保存→刷新→重开（月 30/rev 43/checksum `sha256:de0c2fb7…` 前后一致）。领域内访客存档由 `[M7-P-12]` 覆盖。 |
| M7-P-02 | **passed** | `[M7-P-02]` 保存原子失败保留上一 head/civics/economy/supernatural 可重试；损坏头隔离恢复/不覆盖不可恢复头；迁移中断无部分写且源不变。 |
| M7-P-03 | **passed** | `[M7-P-03]` checksum/截断/版本/非法引用/守恒/双领域访客/同月双成就/`escalation` 超 2,800 或 2,200/双 `artifact_recorded` 等全部明确拒绝且现有存档字节不变。 |
| M7-P-04 | **passed** | `[M7-P-04/M7-P-11]` 8,388,608 B 接受、8,388,609 B 拒绝 `EXPORT_TOO_LARGE`（无部分输出、无压缩、源不变）。**8 MiB 全历史导出缺口未修复**（§7）。 |
| M7-P-05 | **passed** | `[M7-P-05]` M6→M7 与 M0..M5 链迁至 schema 9：源字节/历史/身份保留、v7 标记唯一（source `0.8.0`/8）、12 条初始 `supernatural` 事件、迁移 ≤55 事件、幂等与冲突不写、M6 `civics` 保留；`m7CompatFixtures.test.ts` pin 每条链 `hashM7WorldState`。 |
| M7-P-06 | **passed**（含披露） | `[M7-P-06]` 导出→全新分区导入→重开 hash/`supernatural`/civics/sandbox 一致、无重复事件；`smoke:m7` 步骤 11 导出 1,268,028 B（月 6）与步骤 13 导出 3,693,658 B；**`smoke:m7` 未在浏览器点击导入文件控件（`stagedImportUsed=false`，只断言控件存在/标签/可访问性）**。**2026-12-20 浏览器补测（`t_97f3ae60`，汇入 `t_b6cf1e90`）：** 真实浏览器导出→全新分区→实际选文件导入→重开 **passed**：`world_4a16646016ea.json` 3,690,416 B / sha256 `e344f70a5a80e78728293d42a1709568807b6ca9af1f4cb29a0fba004e4998c8`（第 30 月/修订版 40；再导出 sha 一致）；全新 browser context + 不同 seed 临时世界 `world_6f5afabf3e62`（避开同 worldId `SAVE_CONFLICT`）；`m7-import-file` 实际选文件后「已导入 M7 世界，修订版 40。」，state 逐字节相同、事件 2119→2119 无重复、5 件文物 provenance；截图 `supplement-world_4a16646016ea-09-save-reload-reopen-{desktop,mobile-390x844}.png` 与 `-09-imported-fresh-partition-reopen-{desktop,mobile-390x844}.png`（1280×900 / 390×844；见 `artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/`）。原披露保留：`smoke:m7` 未点导入控件。 |
| M7-P-07 | **passed**（隔离/单写锁）；分支/fork **not applicable** | `[M7-P-07]` 两世界同分区互不影响、每世界锁只读（第二标签页）；领域隔离由 `realms.property.test.ts` isolation 属性 + S-D 单访客隔离覆盖；分支/fork 属 M8，not applicable（原因：M8 范围）。 |
| M7-P-08 | **passed** | `[M7-P-08]` 冻结 M0–M6 读取器/验证器拒绝 M7 状态/事件/头/便携包；M7 读取器拒 schema ≤8、更低版本、更高格式、缺/多 v7 标记；`m7CompatFixtures.test.ts`：M6 canary 迁到 M7 被冻结 M6 拒绝；`m7-portable-archive.json` 被 M7 接受、被冻结 M6 拒绝。 |
| M7-P-09 | **not applicable** | 缺失 mod：mod 加载器属 M9 延期范围，本轮无 mod 机制；不记通过。 |
| M7-P-10 | **passed** | `[M7-P-10]` M5 沙盒 `lifespanScaleBp` 保存/重开/导出导入保持且默认不变；`smoke:m5`（回归）步骤 12 真实 `set_sandbox_settings` 10000→2500。 |
| M7-P-11 | **passed**（披露缺口） | 导出可行月数内 round-trip 由 `[M7-P-01]/[M7-P-06]` 与 `smoke:m7`（3,693,658 B 于月 30）覆盖；超限 UI 拒绝原因由 `[M7-P-04]`/`m7Actions` 覆盖；**M7 新增 23 类事件使 >8 MiB 更早出现，按 R3 披露不修复**（§7）。 |
| M7-P-12 | **passed** | `[M7-P-12]` 领域内访客保存/重开保持访客身份、`monthsInside`/`trapMonths`/`trialPasses`/`fails`、`locationId = realmLocationId`；导出/导入同样保持；`m7MonthCore.test.ts` isRealmBound 排除空闲决策/合约候选。 |

## 6. 截图清单

- **M7 冒烟**（`smoke:m7`，world `world_4a16646016ea`，seed `m7-campaign-1`，月 30/rev 43，13 步 × 2 视口 = **26 张**，落 [`artifacts/m7-playtest-2026-12-19/`](../artifacts/m7-playtest-2026-12-19/)，本轮于集成头 `a49d2b6` 重新生成并提交）：`c15-world_4a16646016ea-01-fresh-supernatural`、`02-advance-guard-month`、`03-ruin-explored`、`04-artifact-provenance`、`05-confront-creature`、`06-pact-formed-broken`、`07-realm-entered`、`08-realm-trapped`、`09-realm-exit`、`10-pact-tithe-shortfall`、`11-ledger-export`、`12-awakened-escalation`、`13-save-reload-reopen`（各 `-desktop.png` / `-mobile-390x844.png`；文件名沿用 C15 工具前缀 `c15-`）。
- **M6 回归**（`smoke:m6`，world `world_9209f7956ffe`，月 10/rev 18，11 步 × 2 = **22 张**，原样移动到 [`smoke-m6/smoke-m6/`](../artifacts/m7-playtest-2026-12-19/smoke-m6/smoke-m6/)）：11 步各 `-desktop.png` / `-mobile-390x844.png`。
- **M5 回归**（`smoke:m5`，world `world_be595bbdd948`，月 6/rev 14，18 步 × 2 = **36 张**，原样移动到 [`smoke-m5/`](../artifacts/m7-playtest-2026-12-19/smoke-m5/)）：步骤 01–16、18–19 各 `-desktop.png` / `-mobile-390x844.png`。
- **既有 reviewer-browser**（非 C16 产生，保留）：[`reviewer-browser/`](../artifacts/m7-playtest-2026-12-19/reviewer-browser/) 11 张 PNG + 2 报告（C14：`c14-desktop-1280x900.png`、`c14-mobile-390x844.png`、`c14-keyboard-focus.png`、`c14-qa-report.md`；U2：8 张含入口预填/导入/重开/移动键盘焦点、`u2-qa-report.md`）；另 `artifacts/m7-playtest-2026-12-18/reviewer-browser/` 为 U1 既有 QA。
- 合计本轮新增/刷新 **84 张 PNG**（26 + 22 + 36）；`smoke:m4` 在 `check` 内产生的 3 张未跟踪 M4 截图已移到 scratch，树保持干净。M7 截图清单未生成 `screenshots.sha256`（M6 的清单由 `tests/tools/screenshotsManifest.test.ts` 锁定，本卡未触碰 `artifacts/m6-playtest-2026-12-18/**`）。
- 独立真实浏览器 QA 见 `docs/M7_QA_REPORT.md`（子卡 `t_f2d58def` 执行；本卡未写）；本卡为自动化/无头 Chromium 证据，未做人工目视试玩验收。
- **2026-12-20 补测截图（`t_97f3ae60`，汇入 `t_b6cf1e90`；本节 C16 原文保留）**：[`artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/screenshots/`](../artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/screenshots/) **18 张**（9 组桌面 1280×900 + 390×844：步骤 4 / 5 / 7（进入退出）/ 7（受困）/ 8 / 9（保存重开）/ 9（导入重开）/ 11（月 30）/ 11（月 120））；校验清单 `reviewer-qa-supplement/sha256.txt`。全部经 reviewer `vision_analyze` 目视确认为应用内容；`09-save-reload-reopen` 与 `09-imported-fresh-partition-reopen` 两对 PNG 的 sha256 各自相同（画面一致）。逐 PNG 的视口与目视结论见 `docs/M7_QA_REPORT.md` §7.5。

## 7. 已知缺口、残余风险与未验证项

1. **M6 GUI 桌面窗口 `computer_use` 子项仍 NOT MET（重列，设计 R10）**：当前主机 GUI 锁定（`CGSSessionScreenIsLocked=true`，2026-12-18 实测），Q0 单项补测卡未开；本卡不声称 MET。解锁后按 skill「Reviewer is also the QA hand」走 Q0 补测并把新 PNG 放入独立证据目录。
2. **8 MiB 全历史导出缺口（设计 R3，未修复）**：M7 新增 23 类事件使超限更早出现；本卡只验证 8,388,608 接受/8,388,609 拒绝 `EXPORT_TOO_LARGE`（无部分输出/无压缩/源不变）与 UI 本地化拒绝，`smoke:m7` 在月 30 导出 3,693,658 B（可行月数内），**不修复缺口、不计为通过**。
3. **真实 reviewer 浏览器 QA 与三世代 campaign（M7-T-25 / M7-T-32 / AC-29）= unverified（三世代 blocked）**：C16 原文（历史）：「预建独立 reviewer 子卡 `t_f2d58def` 依赖本卡完成后运行并写 `docs/M7_QA_REPORT.md`；既有 `reviewer-browser/` 只含 C14/U2 局部 QA。**人工/总监试玩未发生 = unverified**。」**2026-12-20 事实（`t_b6cf1e90`）**：子卡 `t_f2d58def` 已执行并出报告（APPROVE，带 caveat）；architect checkpoint `t_4abfcb73` @ `4bf5ed1` = FAIL（#403）；补测 `t_97f3ae60` 真浏览器实测步骤 4/5/7/8/9 **passed**、步骤 11 同世界真三代 **blocked**（公开 UI 无死亡/继任触发）、总体 **PARTIAL**；证据 `artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/`（18 PNG）。**人工/总监试玩未发生 = unverified**；M6 GUI 桌面窗口 `computer_use` 仍 NOT MET（Q0 未开）；R3 8 MiB 缺口未修；R9/nightly = NOT_APPLICABLE（首引入 N/A ≠ PASS）；未合并，master-reviewer 二审未进行。
4. **浏览器覆盖**：全部浏览器证据为 **headless Chromium-family（Brave via `CHROME_PATH`，UA HeadlessChrome/159.0.0.0，playwright-core）**；既有 C14/U2 reviewer 为 HeadlessChrome 158/CDP。Firefox/Safari、物理触屏、屏幕阅读器、缓存后离线未验证；`390×844` 为视口模拟。`computer_use` 桌面窗口见第 1 条。
5. **R1 monthCore 等价性**：`tests/integration/m7MonthCore.test.ts` 前缀对照（≥4 月、M5 及更早事件逐字节一致、M6 类事件序列一致）含于全量 `npm test` 通过，R1 风险按 C2/C9 实现与测试关闭（未在本卡重跑聚焦子集）。
6. **R2 领域内访客 `locationId` 容忍性**：`m7MonthCore.test.ts`（`advances a month with a realm-location visitor and keeps them out of idle decisions, contracts and goals`）、`realms.property.test.ts` isolation 属性、`[M7-P-12]` 与 S-D 单访客隔离通过；未见冻结代码拒绝。
7. **R4 自然场景稀少**：S-A 自然 120 月 5 种子 `ruinExplored 0`、`artifactRecorded 0`、`creatureDied 0`、`realmTrialResolved 0`（自然门不要求）；NPC 自主 pact（129）与生物遭遇（117）/目标切换（125）自然发生并通过硬门；暂存夹具 S-B..S-E 是边界覆盖，**不能替代 S-A 自然硬门、不填补自然门计数**。暂存报告的 gate 标签与 AC 归属错配（ruins→`M7-AC-17`、realm→`M7-AC-10`）已披露，门检查实质通过。
8. **R6 能力枚举**：`M7_ARTIFACT_CAPABILITIES` 5 项中仅 `insight` 被机制消费（`path-spirit-awakening` 前置），其余 4 项仅内容/UI/未来扩展，**不是**已生效数值 buff。
9. **R9 / v3 单账号 GitHub**：P0–P3 工具与 workflow 文件已落地并由全量测试覆盖；真实 `workflow_dispatch`/nightly/post-merge main CI 运行日志不在本卡范围（C17/CI）；无 PAT secret 时自动 revert 退化为 workflow 失败 + 本地指引 + PAUSE（fallback 已披露）。
10. **机械合并闸门（M7-T-28 / C17）**：本卡不生成 `artifacts/m7/manifest.*`、不运行 `gate:merge`；`GATE GREEN`、保护白名单双评论、nightly 新鲜度、post-merge main CI 均由 C17 集成卡与 PR CI 产出，architect 只读重跑为准。C16 分支已触及受保护白名单（`tools/**`、`tests/**`、`package.json`、`eslint.rules.js`、golden fixtures 与 docs 检查相关），合并 PR 仍需 `architect: change-approved` + `manager: gate-change-approved`。
11. **T-24 场景层缺口（披露）**：`inherited`/`gifted`/`lost` `artifact_moved` 未出现在 S-B..S-E 报告（由单测/属性测试与 `m7-portable-archive.json` 1 条 gifted 覆盖）；S-B/S-D/S-E 仅覆盖 loot / realm_blessing / destroyed。
12. **沿用 M6 已披露但未关闭的缺口**（M7 不声称关闭）：worker now=0（原文见 `docs/M7_TEST_PLAN.md`「必须保留的回归与冻结边界」）；M4 自然 fresh-world 3v3 与 1,169/1,200 包络可达性；M1 移动/离线/屏幕阅读器缺口；`smoke:m5` 步骤 13 标准继承人仍依赖同源便携存档补 `create_birth`；`smoke:m5`/`smoke:m6` 输出目录因运行日期为 2026-12-20 而移动到 `artifacts/m7-playtest-2026-12-19/`（日志内相对路径保持原默认目录）。
13. **`smoke:m7` 披露限制**：只走自然 fresh-seed UI 命令（`stagedImportUsed=false`；隐藏导入控件只断言存在/标签/可访问性，未实际选文件）；awakened/escalation 区观测自然产生的首条突破记录（NPC 知识载体），受控角色持护盾文物，故其 escalation 行显示文物 BP 而非 awakened 加成；文物转移、beast_bond/guardian_ward/forbidden_bargain pact、领域三试炼隐藏文物、遗迹坍塌与 wear-60/120 转换由单测/集成测试与 reviewer QA 覆盖；历史表只渲染最新 200 条。
14. **场景/基线输出路径与干净树**：场景、基线、变异报告为 `dirty=false` / `measuredWorktreeClean=true`，输出先写 coder scratch 再原样复制；JSON `metadata.command` 显示 scratch `--output` 路径。`artifacts/m7-scenarios/**`、`artifacts/m6-mutation/**`、`artifacts/m5.5-mutation/**` 既有证据未被本卡修改（后者运行后被 `git checkout` 还原）；`artifacts/m7-mutation/` 新目录已移到 scratch（报告副本在 `mutation/m7/`）。
15. **性能/D33**：M7 p50 617.48 ms vs 同机同日 M6 p50 890.55 ms = 0.693× ≤1.5× passed；M7 低于 M6 按 D33 如实披露（不重定基线、不新增 D 行）；CPU 剖析未在本卡重跑，沿用 C13 `zod_schema_validation 71.9%` 结论；M6 基线工具 JSON 的 `portableArchiveBytes: null` 为脚本既有文字，真实便携验证由持久化/兼容测试与 `smoke:m7` 覆盖。
16. **本卡范围**：只新增 `docs/M7_PLAYTEST.md`、`artifacts/m7-playtest-2026-12-19/**`，只改 `docs/M7_TEST_PLAN.md` 状态/证据列与披露注记；未改 `src/**`、`tests/**`、`tools/**`、`package.json`、`DECISIONS.md`、其它 docs、`docs/M7_QA_REPORT.md`、`artifacts/m7/manifest.*`。

## 8. 复现与证据索引

- 证据目录：[`artifacts/m7-playtest-2026-12-19/`](../artifacts/m7-playtest-2026-12-19/)
  - 日志（17 个）：[`logs/full-check.log`](../artifacts/m7-playtest-2026-12-19/logs/full-check.log)、[`logs/smoke-m7.log`](../artifacts/m7-playtest-2026-12-19/logs/smoke-m7.log)、[`logs/smoke-browser.log`](../artifacts/m7-playtest-2026-12-19/logs/smoke-browser.log)、[`logs/smoke-m5.log`](../artifacts/m7-playtest-2026-12-19/logs/smoke-m5.log)、[`logs/smoke-m6.log`](../artifacts/m7-playtest-2026-12-19/logs/smoke-m6.log)、[`logs/scenarios-natural-emergence.log`](../artifacts/m7-playtest-2026-12-19/logs/scenarios-natural-emergence.log)、[`logs/scenarios-ruins.log`](../artifacts/m7-playtest-2026-12-19/logs/scenarios-ruins.log)、[`logs/scenarios-pact.log`](../artifacts/m7-playtest-2026-12-19/logs/scenarios-pact.log)、[`logs/scenarios-realm.log`](../artifacts/m7-playtest-2026-12-19/logs/scenarios-realm.log)、[`logs/scenarios-breakthrough.log`](../artifacts/m7-playtest-2026-12-19/logs/scenarios-breakthrough.log)、[`logs/mutation-m7.log`](../artifacts/m7-playtest-2026-12-19/logs/mutation-m7.log)、[`logs/mutation-m6.log`](../artifacts/m7-playtest-2026-12-19/logs/mutation-m6.log)、[`logs/mutation-base.log`](../artifacts/m7-playtest-2026-12-19/logs/mutation-base.log)、[`logs/baseline-m6.log`](../artifacts/m7-playtest-2026-12-19/logs/baseline-m6.log)、[`logs/baseline-m7.log`](../artifacts/m7-playtest-2026-12-19/logs/baseline-m7.log)、[`logs/golden.log`](../artifacts/m7-playtest-2026-12-19/logs/golden.log)、[`logs/docs-check-final.log`](../artifacts/m7-playtest-2026-12-19/logs/docs-check-final.log)
  - 场景报告（5 × `report.md|json`）：[`scenarios/natural-emergence/`](../artifacts/m7-playtest-2026-12-19/scenarios/natural-emergence/report.md)、[`scenarios/ruins/`](../artifacts/m7-playtest-2026-12-19/scenarios/ruins/report.md)、[`scenarios/pact/`](../artifacts/m7-playtest-2026-12-19/scenarios/pact/report.md)、[`scenarios/realm/`](../artifacts/m7-playtest-2026-12-19/scenarios/realm/report.md)、[`scenarios/breakthrough/`](../artifacts/m7-playtest-2026-12-19/scenarios/breakthrough/report.md)
  - 变异报告副本：[`mutation/m7/report.md`](../artifacts/m7-playtest-2026-12-19/mutation/m7/report.md)、[`mutation/m6/report.md`](../artifacts/m7-playtest-2026-12-19/mutation/m6/report.md)、[`mutation/base/report.md`](../artifacts/m7-playtest-2026-12-19/mutation/base/report.md)（各附 `report.json`）
  - 基线 JSON：[`baselines/m6-performance-baseline.json`](../artifacts/m7-playtest-2026-12-19/baselines/m6-performance-baseline.json)、[`baselines/m7-performance-baseline.json`](../artifacts/m7-playtest-2026-12-19/baselines/m7-performance-baseline.json)
  - 截图：`c15-*.png` 26 张（M7 smoke）、[`smoke-m6/smoke-m6/`](../artifacts/m7-playtest-2026-12-19/smoke-m6/smoke-m6/) 22 张、[`smoke-m5/`](../artifacts/m7-playtest-2026-12-19/smoke-m5/) 36 张、[`reviewer-browser/`](../artifacts/m7-playtest-2026-12-19/reviewer-browser/) 11 张 + 2 报告（既有）
- 规格/计划：[`M7_TEST_PLAN.md`](M7_TEST_PLAN.md)、[`M7_DESIGN.md`](M7_DESIGN.md)、[`../ROADMAP.md`](../ROADMAP.md)、[`../TESTING.md`](../TESTING.md)
- 既有 M7 证据（本卡未改）：[`artifacts/m7-scenarios/`](../artifacts/m7-scenarios/)、[`artifacts/m7-playtest-2026-12-18/reviewer-browser/`](../artifacts/m7-playtest-2026-12-18/reviewer-browser/)

## 9. 2026-12-20 checkpoint 状态快照与补测汇入（卡 `t_b6cf1e90`）

本节由证据汇入卡 `t_b6cf1e90`（base `4bf5ed14957b25df55679b7cda039898a4e21762`）追加；**不改动 §1–§8 的 C16 历史记录与日志**，只追加 dated 状态快照、补测证据索引与三世代实测块。全部数字取自 reviewer 补测卡 `t_97f3ae60` 的报告/附件与 architect checkpoint `t_4abfcb73` 评论 #403，未手写「通过」行。

### 9.1 Checkpoint 状态快照（2026-12-20）

| 项 | 事实状态（2026-12-20） |
|---|---|
| PR / head | PR #8 @ `4bf5ed14957b25df55679b7cda039898a4e21762`（base main `ca1fcc8f292e2c1d28d9c8870f15104e8aedd376`）；**未合并** |
| 机械闸门（architect 独立重跑） | `npm run gate:merge -- m7 8` = **`GATE GREEN`** exit 0；`manifest source: CI run 50689716775 artifact evidence-manifest-m7`；bootstrap pre-v2 tools；nightly 首引入 **`NOT_APPLICABLE (not PASS)`**（不是成功 nightly） |
| architect checkpoint `t_4abfcb73`（#403） | **FAIL** — 阻塞 findings：① 三世代证据过度表述（HIGH）；② 浏览器 export/import 证据引用不实（HIGH）；③ M7 必需 QA 未闭环（MEDIUM/release-blocking）。不授权合并，不开 M8、master-reviewer 未进行 |
| C16 reviewer QA 子卡 `t_f2d58def`（已执行） | `docs/M7_QA_REPORT.md`：APPROVE（functional PASS 带 caveat）；C16 时 4/5 玩家侧/7/8/11 等为 UNVERIFIED |
| 补测卡 `t_97f3ae60`（2026-12-20，reviewer 只读真浏览器） | 总体 **PARTIAL**：步骤 4 破盾 **passed**、5 玩家侧 offer/break pact **passed**、7 灵界 **passed**、8 自然觉醒 **passed**（NPC 第5席位；受控角色子项 UNVERIFIED）、9 保存重开 + 真实导出→全新分区实际选文件导入→重开 **passed**、11 同世界真三代 **blocked**；`stagedImportUsed=false`；`defects: []`；18 张截图全部经 `vision_analyze` 目视确认为应用内容；桌面 1280×900 与 390×844 页面级 `scrollWidth == clientWidth` |
| 证据汇入 `t_b6cf1e90`（本卡）+ 独立 review `t_0cbd66bb` | 证据原样拷入 [`artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/`](../artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/)；QA:33 / QA:35 不实陈述已更正并保留「原文（历史）」；本文件与 `docs/M7_QA_REPORT.md`、`docs/M7_TEST_PLAN.md`、`docs/M7_DESIGN.md` §8 已同步 |
| 保留缺口（不计 PASS） | 人工/总监试玩未发生 = unverified；M6 GUI 桌面窗口 `computer_use` = **NOT MET**（GUI 锁定，Q0 未开）；非 Chromium/物理触屏/读屏/离线未覆盖；R3 8 MiB 全历史导出缺口未修；R9/nightly = NOT_APPLICABLE（首引入 N/A ≠ PASS）；新 head 需一次 push → exact-head CI manifest → 保护授权 → gate → 新 architect checkpoint（PASS 后才 master-reviewer） |
| 后续门（未做） | 合并、通知 assistant、开 M8 均未执行；`master-reviewer` 二审未进行 |

### 9.2 三世代 campaign 实测块（同世界 `world_4a16646016ea`，`t_97f3ae60` 步骤 11）

- **方法**：全新 context → 公开 `导入存档` 恢复本轮真实导出的 `world_4a16646016ea.json`（第 30 月 / 修订版 40，3,690,416 B，sha256 `e344f70a5a80e78728293d42a1709568807b6ca9af1f4cb29a0fba004e4998c8`）→ 公开 `推进` 逐段推进（13 段：月 42 / 54 / 66 / 78 / 90 / 102 / 114 / 115 / 116 / 117 / 118 / 119 / 120），每段落盘受控角色与历史死亡/继任事件。
- **实测**：13 段全部 `受控角色：第1席位持有者`（未变）；死亡/继任/控制转移事件数 **0**；`data-testid` 扫描 `sandbox` = `[]`、`succession/inherit/heir/resume` = `[]`、`character-select` = `['m7-character-select']`（无 `lifespanScaleBp` 沙盒 UI、无继承与控制面板）；console/pageError 0 条。见 `docs/M7_QA_REPORT.md` §7.4（逐代实测量表）。
- **引擎/UA**：headless Chromium（Brave via playwright-core），UA `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`；1280×900 与 390×844。
- **截图**：`reviewer-qa-supplement/screenshots/supplement-world_4a16646016ea-11-month30-start-{desktop,mobile-390x844}.png`、`-11-month120-end-{desktop,mobile-390x844}.png`。
- **逐代结果**：第 1 代（`worldId world_4a16646016ea`，受控角色姓名「第1席位持有者」，**角色 ID 补测未记录 = UNVERIFIED**；继任月 = 无；watched 文物 `inherited`/`lost` = UNVERIFIED；pact 换伙伴 = UNVERIFIED；awakened 不继承 = UNVERIFIED；第 30 月 escalation：第1席位 `600/2200`、第5席位 `600/2800`，30→120 月段未记录数值 = UNVERIFIED）；第 2 代 = **blocked**（未产生）；第 3 代 = **blocked**（未产生）。
- **结论**：标准寿命下同世界推进到第 120 月无受控角色死亡/继任，公开 UI 无缩短寿命或安排继承人的控件 → **同世界真三代 blocked**（能力缺失/未达，非断言失败）。**不得**用 S-A（5×120 月，仅 generation 0）、自动化场景报告或暂存导入替代。

### 9.3 补测证据索引（`t_97f3ae60`，汇入本卡）

- 目录：[`artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/`](../artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/)
  - `qa-report.md`（reviewer 补测报告，原样；内含 18 PNG 清单与逐 PNG 目视结论）
  - `screenshots/*.png` **18 张**（9 组桌面 1280×900 + 390×844）
  - `export-world_4a16646016ea.json`（3,690,416 B）、`logs/export-reimported-world_4a16646016ea.json`（与主导出逐字节相同）、`logs/export-step5-world_4a16646016ea.json`、`logs/driver-fatal.log`
  - `sha256.txt`（本卡实跑 `shasum -a 256` 生成；含以上全部文件）
- 原始产物位置（未入库）：`/Users/panyeung/Projects/ShinobiSim/artifacts/m7-qa-supplement-2026-12-20/`（与汇入目录逐字节一致，除新增的 `sha256.txt`）。驱动脚本 `.mts` 与 scratch JSON 留在 reviewer scratch，按 `TESTING.md` Artifacts policy 不提交。
- 报告见 [`docs/M7_QA_REPORT.md`](M7_QA_REPORT.md) §七；测试计划状态见 [`docs/M7_TEST_PLAN.md`](M7_TEST_PLAN.md)。

## 10. 2026-12-21 M7-BIRTH 同世界三世代 campaign（真浏览器，卡 `t_c595d4b5`；证据同步卡 `t_57162584`）

本节由证据同步卡 `t_57162584` 追加；**不改动 §1–§9 历史记录**。全部数字与三态结论照抄 reviewer 真浏览器 QA 卡 `t_c595d4b5` 的 `qa-report.md`，不新写「通过」行。上游：S1（`t_5670f5e2`，公开 `create_birth` + 子嗣 UI + D40）@ `584d900` → S1b 检查点保留上限修复（`t_ffce056b`）@ `d1d55db`。

### 10.1 证据目录（原样拷贝，未改内容）

- 本次（成功）证据：[`artifacts/m7-playtest-2026-12-21/birth-campaign/`](../artifacts/m7-playtest-2026-12-21/birth-campaign/) ← 源 `/Users/panyeung/Projects/ShinobiSim/artifacts/m7-qa-birth-rerun-2026-12-21/`；**55 文件 ≈4.5 MB**：26 PNG、`qa-report.md`、`sha256.txt`（54 条）、`logs/` 23 文件、`downloads/` 2 文件、2 份早期导出 json；无 `.ts`/`.mts`。
- 历史崩溃那次：[`artifacts/m7-playtest-2026-12-21/birth-campaign-crashed-pre-fix/`](../artifacts/m7-playtest-2026-12-21/birth-campaign-crashed-pre-fix/) ← 源 `artifacts/m7-qa-birth-2026-12-21/`；**17 文件 ≈1.3 MB**：8 PNG、`qa-report.md`、`sha256.txt`（16 条）、`logs/` 6 文件、`downloads/` 1 文件。
- 校验：`diff -r` 对两源目录均空；两份 `shasum -a 256 -c sha256.txt` 全 OK（54 / 16 条）。`qa-report.md` 标题日期 `2026-12-22` 为 reviewer 原文，目录日期 2026-12-21。

### 10.2 环境与边界

- 构建头：`d1d55dbdc6fefe318020c62f3ee3a82331d79b09`（分支 `wt/m7-birth-fix`）。
- 浏览器：Playwright `chromium.launchPersistentContext` + 本机 Brave，UA `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`。
- 视口：桌面 1280×900 + 移动 390×844；**26 张 PNG 全部经 `vision_analyze` 目视确认**。
- 种子 `m7-campaign-1`；world `world_4a16646016ea`；全部操作只经公开 UI（无 devtools 改 IndexedDB、无 staged import、无夹具导入）；`stagedImportUsed=false`。

### 10.3 三态结论表（照抄 `qa-report.md`）

| 项 | 三态 / 结论 | 记录与证据 |
|---|---|---|
| AC-29 / T-32 同世界三世代 campaign（两次继任、3 个互异受控 characterId） | **PASSED** | 3 个互异 characterId `character_9bcf416e130b`（gen1）→ `character_4bf247f05c87`（莲，第 1 次继任月 **697**，gen2）→ `character_a2e6ba543e07`（樱，第 2 次继任月 **868**，gen3）；72 段 12 月推进 0→868 月；gen1/gen2 死因均「年迈」；`birth-campaign/qa-report.md` §2、`logs/advance-segments.jsonl`、`logs/successions.jsonl` |
| 第 1 次 / 第 2 次生育（公开 `m7-birth`） | **PASSED** | 月 0 生莲（`shinobi-m1:character-ren`，`shinobi-m1:location-river-crossing`，rev 0→1）；月 697 生樱（`shinobi-m1:character-sakura`，rev 698→699）；早期导出 `export-gen1-after-birth-m0-r1.json` 252,611 B sha256 `e83390c9…db974` |
| 检查点修复回归（S1b，`t_ffce056b`） | **PASSED（有观测证据）** | 旧头 `584d900` 月 264 崩溃 / IndexedDB 454 MB；新头 `d1d55db` 跨 868 月零 renderer crash，IndexedDB 峰值 **27,293,375 B**（月 ~793）、月 868 回落 **25,912,650 B**；单段耗时 38 s→~763 s 后趋稳；`logs/storage.jsonl`、历史目录 `birth-campaign-crashed-pre-fix/qa-report.md` |
| 逐代文物 / pact / awakened / escalation（公开可达范围） | **PASSED / N-A（逐项见 §10.4）** | 见 §10.4 |
| 步骤 8 受控角色突破 / wear 60 / wear 120 | **UNVERIFIED-BLOCKED** | 该种子全世 6 条 awakened 名额在月 80 前全被 NPC 占满；受控无 `insight` 文物且公开 `transfer_artifact` 不可达；无可缔结 `beast_bond` pact；NPC 侧 wear 60→0 BP / wear 120→ended(aged) 面板观测到但不冒充受控证据；不做 staged import、不换种子；`final-breakthrough-*.png`、`final-escalation-*.png`、`logs/probe-terminal-summary.json` |
| 继任/终局公开导出（sha256） | **BLOCKED：`EXPORT_TOO_LARGE`** | 月 697/868 导出被拒（8 MiB 产品上限，`src/persistence/archive.ts:30` / `m7Archive.ts:1666-1671`），横幅见 `export-rejection-status-*.png`；早期两份导出成功：`export-gen1-initial-m0-r0.json` 247,075 B sha256 `cf34fdff…4f6969`、`export-gen1-after-birth-m0-r1.json` 252,611 B sha256 `e83390c9…db974`；对应设计 R3，如实保留 |

### 10.4 逐代附加断点（三态）与三世代实测块

- **三世代记录**：gen1 `character_9bcf416e130b`（第1席位持有者，初始受控）→ gen2 `character_4bf247f05c87`（莲，月 697 继任；公开历史 seq 93566「受控角色变更：第1席位持有者 → 莲」、家族首领 seq 93567）→ gen3 `character_a2e6ba543e07`（樱，月 868 继任；seq 95712「受控角色变更：莲 → 樱」、家族首领 95713、国君 95717）；gen2/gen3 死亡分别 seq 93565 / 95711，cause 均「年迈」；escalationTotalBP 各代 0 / 2200（0+0+0）；键盘 gen2 `Tab` 10 次聚焦 `m7-birth`（`logs/keyboard.jsonl`、`keyboard-m7-birth-focused-*.png`）。
- **逐代附加断点三态**：
  - watched 文物死亡月 `inherited`/`lost` + holder/provenance：gen1/gen2/gen3 均 **N-A**（初代无持有文物；4 件 holder 全程为遗迹，provenance 末条「无 → 遗迹」；697/868 月探针确认）。
  - pact 换伙伴 / `pact_ended(partner_died)`：**无活跃契约**（月 697/868 死亡时无；`pact_ended` 于 147–689 多段出现，仅历史类型、无 payload、无可归因；继承期未缔结新契约）。
  - awakened 不继承：**有事实** — 6 条觉醒记录全属 NPC（第5席位持有者/奚远/韦雪/施远/萧然/韩松），gen2 `character_4bf247f05c87` / gen3 `character_a2e6ba543e07` 均无记录（终局探针「是否觉醒者：否」）。
  - knowledge-12：**N-A**（公开 UI 无可观察入口）。
  - 遗迹/领域长期状态：4 遗迹均「未被发现 / 封印完好 / 探索 0/6 / 侵蚀 0/120」、4 灵界门扉均「封闭」（697/868 月探针同）。
  - escalationTotalBP 三项构成：各代 0 / 2200（0+0+0）。
  - 桌面 + 移动截图：已留（26 PNG，全部 vision_analyze 确认）。键盘可达性：gen2 已录。
- **结论**：同世界三世代 campaign 达成（两次公开生育、两次受控继任、3 个互异 characterId）；逐代附加断点按公开可达范围记 PASSED / N-A，不升级为 passed；步骤 8 与终局导出缺口见 §10.3。

### 10.5 未验证 / 残留缺口（保留）

- 步骤 8 受控突破 / wear 60 / wear 120 = **UNVERIFIED-BLOCKED**（§10.3）。
- 继任/终局公开导出 = **BLOCKED `EXPORT_TOO_LARGE`**（R3 8 MiB 产品上限，未修复；不声称修复）。
- 人工/总监试玩未发生 = **unverified**。
- M6 GUI `computer_use` 桌面窗口 = **NOT MET**（GUI 锁定，Q0 未开）。
- 非 Chromium（Firefox/Safari）、物理触屏、屏幕阅读器、离线未覆盖；`stagedImportUsed=false`。
- 证据索引：[`birth-campaign/qa-report.md`](../artifacts/m7-playtest-2026-12-21/birth-campaign/qa-report.md)、[`birth-campaign/sha256.txt`](../artifacts/m7-playtest-2026-12-21/birth-campaign/sha256.txt)、[`birth-campaign/logs/advance-segments.jsonl`](../artifacts/m7-playtest-2026-12-21/birth-campaign/logs/advance-segments.jsonl)、[`birth-campaign/logs/storage.jsonl`](../artifacts/m7-playtest-2026-12-21/birth-campaign/logs/storage.jsonl)、[`birth-campaign/logs/successions.jsonl`](../artifacts/m7-playtest-2026-12-21/birth-campaign/logs/successions.jsonl)、[`birth-campaign/logs/export-failures.jsonl`](../artifacts/m7-playtest-2026-12-21/birth-campaign/logs/export-failures.jsonl)、[`birth-campaign-crashed-pre-fix/qa-report.md`](../artifacts/m7-playtest-2026-12-21/birth-campaign-crashed-pre-fix/qa-report.md)；报告见 [`docs/M7_QA_REPORT.md`](M7_QA_REPORT.md) §八。
