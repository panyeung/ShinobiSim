# M9 独立 Reviewer QA 报告（C11 / 真浏览器）

Date: **2026-12-25** · Card: `t_4779a9ff` · HEAD: `3b2f4bc48144513276fab0ecc9b0dd2db3f0adfd`（分支 `wt/m9-integration`） · 证据目录：`artifacts/m9-playtest-2026-12-25/`（未提交）
对应三态盖账：`docs/M9_PLAYTEST.md`。本文件是独立 reviewer 的只读 QA 记录，不改源码/测试/工具/配置，不宣称 M9 最终验收通过。

## 1. 浏览器引擎、UA 与执行方式

- 引擎：Brave Chromium-family headless，经 `playwright-core 1.65.1` CDP 驱动（`/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`）；UA：`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`（reviewer playtest 与 `smoke:m9` 一致）。
- 构建与预览：`npm run build` → `npx vite preview --host 127.0.0.1 --port 4217 --strictPort --bypass-lock`（4199 已占用），`http://127.0.0.1:4217/`；Node `v26.15.1`，macOS Darwin 27.2.0 / Apple M4 / 24 GiB。
- 结果：`npm run smoke:m9` `339/339 passed / 0 failed`、`stagedImportUsed=false`、`externalRequests=0`（`smoke-m9.log`）；独立 scratch playtest `45/45 passed / 0 failed`、`stagedImportUsed=false`、`pageErrors=[]`、`externalRequests=[]`（`playtest.json`）。驱动脚本置于 scratch，不入证据目录（`artifacts/**/*.mts` 被 .gitignore 忽略）。
- 工具边界：`browser_exec` 被批准策略阻断（单次 Hermes 查询未获用户批准），`computer_use` 后端 `cua-driver session setup failed`，故桌面窗口 GUI 子项 **NOT MET**（未用其它工具冒充）。

## 2. 截图清单与 `vision_analyze` 目视核对

全部 **49 张 PNG**（27 张 reviewer 主截图 + 22 张 `smoke:m9` 截图）均逐张调用 `vision_analyze` 核对；下表按证据组列出目视结论。凡视觉 OCR 对折行/裁切中文或 64 位哈希的误读（如 `MOD_IN_USE`→`MOD_PINNED`/`PIN_REJECTED`、`gzip`→`gz1p`、62/63 位哈希、重复标题），均以 `playtest.json` / `smoke-m9.log` 的真实字符串为准并在此注明。

### 2.1 Reviewer 主截图（27 张，目录 `artifacts/m9-playtest-2026-12-25/`）

| 文件 | 目视结论 |
|---|---|
| `m9-01-initial-desktop.png` / `-mobile-390x844.png` | 初始 0 mod、仅标准场景、`扩展页签已就绪。`；无 busy、无水平溢出；移动端长句折行生硬（INFO） |
| `m9-02-invalid-reject-desktop.png` | `校验未通过：模组包不是有效的 JSON（MOD_INVALID_JSON）`，mod 仍 0；错误缺少文件名/行列定位（LOW） |
| `m9-03-import-desktop.png` / `-mobile-390x844.png` | `已导入模组「修行包」`、`修行包 v1.0.0 · 总转换 · 已启用`、6,177 B；旧 `MOD_INVALID_JSON` 红色结果残留与成功导入并存（LOW）；移动端无水平溢出 |
| `m9-04-world-created-desktop.png` / `-mobile-390x844.png` | `已创建场景世界（第 0 月，修订版 0）`、场景 `翡翠修行`、闭包 `修行包`；同上残留校验错与 INFO 视觉说明；移动端无水平溢出 |
| `m9-05-advance-desktop.png` / `-mobile-390x844.png` | `已推进 12 个月并保存。`，第 12 月/修订版 12、状态哈希 64 位；**无 `正在处理其他操作` busy 残留**；移动端无水平溢出 |
| `m9-05-rule-history-desktop.png` | 规则摘要 `翡翠修行 · 基础规则：排除 · 规则 1 条 · 特质定义 2 个 · 计量定义 1 个`、`灵气突破：已触发 6 / 上限 6 次`；规则历史 6 条 `第 1/2 月 · 灵气突破 · 姓名 · 选择「未命名选择」· 得分 8800`（LOW） |
| `m9-06-inspector-desktop.png` / `-mobile-390x844.png` | `查看角色` 下拉；`特质：该角色没有规则特质。`、`计量：灵气：3（范围 0–10，初始 3）`；无水平溢出；说明文案含 `character_rules`（INFO） |
| `m9-07-keyboard-tab-desktop.png` | `世界种子` 输入框亮绿色焦点轮廓 + 文本选中蓝高亮；键盘 Tab 54 个控件 id |
| `m9-08-reopen-desktop.png` / `-mobile-390x844.png` | `已打开世界（第 12 月，修订版 12）`，哈希/闭包一致；无 busy；移动端无水平溢出 |
| `m9-09-export-desktop.png` | `已导出 主线-m12-r12.shinobi.gz (196328 字节，gzip 压缩，sha256 3fc4b82ff4b5dffd...)`；`停用/删除` 视觉仍可点击（LOW） |
| `m9-10-fresh-missing-mod-desktop.png` | `导入失败：世界固定的模组缺失，无法加载（MOD_MISSING）`，0 mod / 0 世界；无 busy |
| `m9-10-fresh-imported-desktop.png` / `-mobile-390x844.png` | `已打开世界（第 12 月，修订版 12）`，闭包 `修行包`、哈希一致；无 `正在处理其他操作` 残留；移动端无水平溢出 |
| `m9-11-pin-rejected-desktop.png` / `-mobile-390x844.png` | `模组操作失败：该模组仍被已存世界引用（已固定），无法停用或删除（MOD_IN_USE）`；mod 仍 `已启用`；移动端无水平溢出 |
| `m9-12-editor-desktop.png` / `-mobile-390x844.png` | 编辑器表单（场景/特质/计量）与角色检查器并列；移动端无水平溢出 |
| `m9-12-editor-preview-desktop.png` | 预览 11 行 zh-CN；校验 `校验通过：包摘要 b8f88a4570e1154b… · 内容摘要 3505ae79bdc5ec79… · 场景 编辑器场景`；沙盒月 1/2 输出可见 |
| `m9-12-editor-sandbox-desktop.png` | 12 月逐月行 + `沙盒 12 个月没有特质或计量变化。 | 合计规则触发 6 次 | 最终：第 12 月 · 修订版 12 · 哈希 sha256:cc24901f…1d6f752` + 导出 5,666 B（视觉 OCR 将折行哈希误计为 62 位；`playtest.json` 原文为完整 64 位 `…cbc1d6f752`） |
| `m9-12-editor-reimport-desktop.png` | `已导入模组「编辑器草稿」`；校验行显示 `未命名模组（0.1.0）`（LOW，与已装卡名称 `编辑器草稿` 不一致；`包摘要` 因折行被 OCR 读作 `包要`） |
| `m9-13-missing-mod-desktop.png` | devtools 删除 `m9Mods` 记录后 `打开世界失败：世界固定的模组缺失，无法加载（MOD_MISSING）`，仅剩 `编辑器草稿` mod；定向构造模拟，非自然路径 |

### 2.2 `smoke:m9` 截图（22 张，目录 `artifacts/m9-playtest-2026-12-25/smoke-m9/`）

11 步 × (desktop + mobile-390x844)：`extensions-m9-01-extensions-tab-initial`、`extensions-m9-02-mod-validate-reject`、`extensions-m9-03-mod-imported`、`world_a2a6ca481a1d-04-scenario-world-created`、`-05-advance-3-months`、`-06-character-rules-inspector`、`-07-save-refresh-reopen`、`-08-export-import-fresh-partition`、`-09-pin-disable-rejected`、`-10-editor-preview-validate`、`-11-editor-sandbox-export`。逐张目视：三步初始/拒绝/导入、场景创建、3 月推进 6 条规则历史、角色检查器、保存重开、导出导入、pin 拒绝、编辑器预览校验、沙盒导出全部渲染正常；所有移动端无水平溢出（个别截图上下裁切及折行文字为视口截取特性）；顶部状态条部分裁切、被 pin mod 的 `停用/删除` 无视觉禁用样式（LOW）；OCR 将 `MOD_IN_USE` 误读为 `MOD_PINNED`/`PIN_REJECTED`、将 `gzip` 误读为 `gz1p`，以 `smoke-m9.log:940-941` 的实际 zh-CN 文案为准。89/89 视觉断言（339/339 总断言）与日志一致。

## 3. 缺陷清单（严重度排序）

| # | 严重度 | 位置 / 证据 | 描述与影响 |
|---|---|---|---|
| D1 | **LOW** | 全部 6 条规则历史与角色检查器截图；`tests/fixtures/m9-custom-scenario.package.json` `.text`（8 条，无 choice label 键）；`docs/M9_DESIGN.md` §7.3 | 规则历史每条显示 `选择「未命名选择」`，fixture 未提供 `choice.awaken/defer.label` 本地化文本，导致用户看到占位文本。功能与确定性不受影响，但 zh-CN 可玩体验受损。建议补 2 条 choice label 文本键（属 C11b/内容 owner 而非本只读卡）。 |
| D2 | **LOW** | `m9-03-import-desktop.png`、`m9-03-import-mobile-390x844.png`、`m9-04-world-created-*.png` | 先校验损坏包产生 `MOD_INVALID_JSON` 后，成功导入合法包并建世界，旧红色校验失败提示仍常驻页面，与当前 `已导入模组「修行包」` 成功状态矛盾；缺少清除/覆盖该结果的机制。 |
| D3 | **LOW** | `m9-12-editor-reimport-desktop.png`、`playtest.json` 最后一条；`src/app/m9Localization.ts:70` | 编辑器导出包含 `m9-editor-draft:name.label = 编辑器草稿`，重新校验时显示 `校验通过：未命名模组（0.1.0）…`，而安装后卡片显示 `编辑器草稿`；校验路径未解析包内显示名，回退 `m9.mods.reason.unknown`（视觉上易误认为校验/安装不一致）。 |
| D4 | **LOW** | `m9-09-export-desktop.png`、`smoke-m9/*-09-pin-disable-rejected-desktop.png` | 被世界 pin 的 mod 行 `停用`/`删除` 无视觉禁用样式或 pin 徽章，仅在点击后由后端以 `MOD_IN_USE` 拒绝；功能正确但 affordance 弱。 |
| D5 | **INFO** | `m9-05-rule-history-desktop.png`、`m9-06-inspector-desktop.png`、`m9-02-invalid-reject-desktop.png` 等 | UI 说明/状态包含技术字符串 `character_rules`、`zh-CN`、`shinobi-mod v1`、`m9-editor-draft`、状态哈希、`MOD_*` 错误码；无实体定义 ID 或 worldId 泄漏，但与「不显示原始标识符」的严格表述有张力；错误提示未给文件名/行列。 |
| D6 | **INFO** | 移动端截图 03/04/05 与 smoke mobile 组 | 长中文行出现词内折行（如 `可导/入`、`不/能`、`检查/器`）、缩进不统一、顶部/底部视口裁切；`scrollWidth <= clientWidth` 每步断言均通过，无水平溢出。 |
| D7 | **INFO** | `playtest.json`、`m9-12-editor-sandbox-desktop.png`、`smoke-m9/*-11-editor-sandbox-export-desktop.png` | 自然 fixture 与编辑器沙盒 12 月共触发 6 次规则，但 trait 获得/移除与 meter 变化均为 0；确定性地选择了无效果的 `defer`/`智缓` 分支。**trait/meter 写入值的真实 UI 展示未在本卡自然路径覆盖**；机械层效果与属性测试未在 C11 重跑。 |

无 critical / high / medium 缺陷确认；D1–D4 均为 LOW，留待 C11b/内容或 UI owner 决定是否修复。

## 4. 未能验证项与最小补测步骤

| 项 | 状态 | 原因 / 最小补测步骤 |
|---|---|---|
| `computer_use` 桌面窗口 | **NOT MET** | `cua-driver session setup failed`，且本机 GUI 未解锁；解锁 GUI 后按当前 head 开 Q0 单项补测卡，只补桌面窗口 screenshot，不混写进本卡通过结论。M6 遗留 `computer_use` NOT MET 照实重列。 |
| 人工/总监试玩 | **unverified** | 未发生；Director/assistant 在最终签收时按 `docs/M9_TEST_PLAN.md` §QA 战役步骤人工走一遍 |
| 完整拒绝矩阵/清洗/PNG/上限/依赖拓扑/override | **unverified** | 本卡只在真实浏览器验证 `MOD_INVALID_JSON`、`MOD_MISSING`、`MOD_IN_USE`、`MOD_RULE_INVALID` 四条；补测：在 HEAD 跑 `npx vitest run tests/unit/m9Package.test.ts tests/unit/m9ModResolution.test.ts tests/unit/rules/validate.test.ts --maxWorkers=1` 与 `npm run m9:package-check` |
| trait/meter 写入值 UI 展示 | **unverified** | 确定性评分下自然路径全选无效果分支；补测：构造强制 `awaken` 胜出的独立测试包或按 `tests/unit/rules/effects.test.ts` 验证机械写入并在 UI 中观察 |
| 兼容/迁移/冻结读取器拒绝/golden/变异/性能/闸门/PR CI | **unverified** | 属 C10/C12/FINAL-VERIFY 范围；补测：按 `M9_TEST_PLAN.md` M9-T-01/06/07/21/30–35 与 M9-P-02/07/08/16/19 逐行在原脚本名下运行并绑定最终 PR head |
| 非 Chromium（Firefox/Safari）、物理触屏、读屏、离线、worker `now=0` | **unverified** | 本机/工具未覆盖；按 M8 披露继续列为已知缺口，M9 不声称关闭 |

## 5. 设计 §12 R1–R14 与遗留缺口重列（不声称关闭）

1. R1 CI `test` 时长（M8 ≈3h / 6h cap）未测。
2. R2 新 lint 块未在 C11 重跑。
3. R3 编辑器主线程沙盒 12 月耗时未单独计时（浏览器内完成，未测 p95 / 5 s 软目标）。
4. R4 `m9Mods` 16 × ≤1 MiB base64 存储体积未测。
5. R5 声明式 DSL 表达力限制（15 谓词 / 3 效果）保留。
6. R6 总转换不能替换冻结 M0–M8 内容与引擎机制（设计边界，本卡未越界）。
7. R7 无活跃定义迁移路径，仅以 `MOD_IN_USE`/`MOD_MISSING` 拒绝（本卡实证两条）。
8. R8 文本清洗与 PNG IHDR-only 校验限制未在 C11 重跑。
9. R9 `rule_fired` 事件与 `eventSequence`；本卡观察 6 条 `rule_fired`，24 月 golden 为 2151 事件（fixture 只读，未在本卡重跑 golden）。
10. R10 代码/表/仓库增长未测。
11. R11 重列：M6 `computer_use` NOT MET；M7 步骤 8 UNVERIFIED-BLOCKED（`t_26e26675` Q1=A）；M8 R12 运维项（`tools/main-red-watch.ts` 未注册 orchestrator cron、`[REDACTED] secret` 未配置；C11 未核验已注册/已配置）；M8 LOW/INFO UI 文案；非 Chromium/物理触屏/读屏/离线/人工试玩；worker `now=0`；`usedJSHeapSize` 18 离散样本（17,056,953–25,696,888 B）。
12. R12 M8-MAINT F1/F2/F3 证据在 M9 分支的合入状态由 C12/执行卡核对，本卡不改动 F2 的保守底账（37 passed / 1 N-A / 29 unverified）。
13. R13 `M9_LEGENDS_EVENT_TYPES` 含 `rule_fired` 可能挤占 Legends 200 条上限，未测。
14. R14 单账号 GitHub 限制、`M9:` PR 标题解析、`[REDACTED]` CI 限制；无 PR CI 原件。

另重列 `docs/M9_TEST_PLAN.md` §遗留缺口 1–15 全部条目，M9 不因本卡把它们计为通过。

## 6. 最终整合终态指向（2026-12-26，卡 t_52e837d9 M9-B3-LEDGER，base head 9f59b60a3d5c721e7112c71b8633d4c3c31a8d9c）

- 本文件 §1–§5 是 C11 时点（head `3b2f4bc48144513276fab0ecc9b0dd2db3f0adfd`）的独立 reviewer 披露原文，**保留不改写**；§4「trait/meter 写入值 UI 展示 **unverified**」即 C11 时点的真实状态。
- 修复后 head `9f59b60` 的真实浏览器证据（`t_f69f5074`；`artifacts/m9-playtest-2026-12-26-trait/`，位于 `.worktrees/m9-int` 未提交）显示：seed `m9-custom-scenario-1` × 24 月，范青 新增 zh-CN 特质「觉醒印记」、灵气 3 → 0（期望=实测）、第 1 月触发 5 次（上限 6）、1280×900 与 390×844 before/after 截图 7 张，pageErrors/consoleErrors/externalRequests 均 0；报告 `artifacts/m9-scenarios/custom-scenario-24m/report.json` 同修复后为 passed（12/12 checks、`fixtureTraitAdded=true`、`fixtureMeterUpdated=true`）。
- 最终逐行三态与原件映射见 `docs/M9_TEST_PLAN.md`「最终终态补记与证据索引 @ 9f59b60…」与 `docs/M9_PLAYTEST.md` §7。按整行合取口径：AC-19 与 T-36 最终记 `unverified`（已验证删改后的 trait/meter 子项与 C11 playtest，但 `computer_use` 桌面窗口 NOT MET、人工/总监试玩未发生、full 三条门 playtest 未在 base/final head 重跑），原 C11 的 passed 记录保留在 `docs/M9_PLAYTEST.md` §3/§4 历史，不回写本文件旧披露。

## 7. 最终 head 全量验证指向（2026-12-26，卡 `t_ac90c97d` M9-B3-LEDGER-FINAL，head `68a879304d68ef50721595cf4c7d289f65823b08`）

> **历史保留声明**：本文件 §1–§6（C11 时点 @3b2f4bc 的独立 reviewer 披露原文）逐字保留、不删除、不改写；本 §7 只追加最终 exact head 全量验证后的现状指向，不改写任何旧披露，不宣称最终签收（归 Director/assistant）。

- **绑定与证据源**：bound head `68a879304d68ef50721595cf4c7d289f65823b08`；证据源 `t_469641ff`（M9-REVERIFY）评论 #816；原始日志归档 `artifacts/m9-final-verify/68a879304d68ef50721595cf4c7d289f65823b08/`（17 个 `.log` + 5 个 mutation report `.json` + `README.txt`，sha256 与 #816 一致）；归档卡 `t_ac90c97d` 只做证据入库与账本回填，未重跑长命令。**自有分支等价验证（手工清单，Manager 2026-12-25 批准，评论 #790）；无 PR CI、无 m9 evidence:manifest、不写 GATE GREEN。**
- **最终 head 真实结果（全部 exit 0）**：`npm run check`（docs:check 54 md/50 decisions、typecheck、lint dead-code 0 dead、**Test Files 295 / Tests 3638 passed**、Duration 2742.29s、build、smoke:headless PASS、smoke:m4 PASS；总 2811s）；`smoke:m9` **348 passed / 0 failed**（steps 11、screenshots 22、pageErrors 0、stagedImportUsed=false、afterCreate `sha256:8d7fafe1…`、afterAdvance(month 3, rev 3) `sha256:a058fb83…`、totalFires 5）；`smoke:browser` 15 PASS/0 FAIL；`smoke:m5` 525/0、`:m6` 478/0、`:m7` 566/0、`:m8` 764/0；`report:m9:scenarios` 5 场景全 passed、invariantFailures=0（custom-scenario-24m 12/12、`fixtureTraitAdded=true`、`fixtureMeterUpdated=true`、`traits=5`、`meters=5`）；`golden:run` 11/11 PASS；D33 配对 ratio 1.016956（≤1.5×）/ verdict `passed` / comparisonProvisional=false / archiveValidated=true / invariantFailures=[] / 12-of-12 / rejection=null / measuredHead 68a8793；mutation `:m9` 12/12、`:m6` 8/8、`:m7` 8/8、`:m8` 10/10、base 18/19（唯一 survivor MUT-08 `m5Engine.ts:963`，与已入库基线一致、非回归）；`docs:check` 54 md/50 decisions。逐项原件与归档日志见 `docs/M9_TEST_PLAN.md`「最终 head 全量验证 @ 68a8793」小节与 `docs/M9_PLAYTEST.md` §8。
- **本文件 §4/§6 两处旧披露的现状**：① §4「trait/meter 写入值 UI 展示 unverified」在当时（@3b2f4bc）为真；修复后 @9f59b60 的真实浏览器证据（`artifacts/m9-playtest-2026-12-26-trait/`，53 文件，t_f69f5074）现**已入库跟踪**（7 张 before/after PNG、`manifest.json`/`manifest.md`、`smoke-m9.log`、`smoke-m9/` 43 文件；范青 新增 zh-CN「觉醒印记」、灵气 3→0、第 1 月触发 5 次、得分 8788），该子项已实测覆盖。② §6「证据目录位于 .worktrees/m9-int 未提交」已由本卡入库为仓库内长期原件（`*.log` 以 `git add -f` 入库）。但 **AC-19 与 T-36 仍按整行合取记 `unverified`**：最终 head 上真浏览器 reviewer three-gate playtest 未重走、`computer_use` 桌面窗口 **NOT MET**（`cua-driver session setup failed`）、人工/总监试玩未发生（unverified）。
- **保留未验证项**：非 Chromium（Firefox/Safari）、物理触屏、屏幕阅读器、离线；12 月 rule-stress 世界浏览器实跑；worker `now=0`；`usedJSHeapSize` 离散样本；M6 遗留 `computer_use` NOT MET；M7 步骤 8 UNVERIFIED-BLOCKED；M8 R12 运维项；D1–D6 LOW/INFO UI 文案（保留披露，未关闭）。
- **披露**：5 份 mutation report `dirty=true`（`tools/mutation-run.mts:165-167` 用含 untracked 的 `git status --porcelain`；tracked tree 全程干净、被跑代码 == head）；`report:m9:scenarios` 的 `worktreeClean=false` 同理（仓库内已入库报告为 9f59b60/17676ed 链版本，68a8793 重生成输出与 5 场景全 passed 记录在归档日志 `m9-reverify-report-m9-scenarios.log`）。
- 最终三态计数（@68a8793，80 行）：AC 16 passed / 4 unverified；T 35 / 5；P 13 / 7（合计 64 passed / 16 unverified / 0 N/A）；逐行原件与保持 unverified 的原因见 `docs/M9_TEST_PLAN.md` 最终 head 小节。历史链：`m9-performance-baseline.json`（2.886459× failed @607d2a7）与 `m9-performance-baseline-b1-p1.json`（1.0967704× @771f5c8）原路径原字节保留，不引用未落库数字「3.4426×」。
