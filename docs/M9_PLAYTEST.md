# M9 真浏览器 Playtest 与三态盖账（C11）

Date: **2026-12-25** · Card: `t_4779a9ff`（M9-C11，reviewer 独立只读） · Branch: `wt/m9-integration` · HEAD: `3b2f4bc48144513276fab0ecc9b0dd2db3f0adfd`
本文件与 `docs/M9_QA_REPORT.md`、`artifacts/m9-playtest-2026-12-25/` 均为 **未提交证据**，由下一张 C11b coder 卡逐字提交；reviewer 未改任何源码/测试/工具/配置，未 commit/push。**本文件不宣称 M9 最终验收通过**；最终交付签收归 Director/assistant（计划 §发布门槛、设计 §13）。

## 1. 环境与可复现命令

| 项 | 实测值 |
|---|---|
| 主机 / OS | macOS Darwin 27.2.0、Apple M4、24 GiB RAM（arm64） |
| Node | `v26.15.1` |
| 浏览器引擎 | Brave Chromium-family headless，经 `playwright-core 1.65.1` CDP 驱动（`/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`） |
| UA（playtest 与 smoke 相同） | `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36` |
| 生产构建 | `npm run build` → `artifacts/m9-playtest-2026-12-25/build.log`（`tsc --noEmit` + `vite build`，247 modules，`dist/assets/index-_hVzUb0k.js`、`m9View-BsfTltpB.js`、`m9EngineWorker-DJF4YO5-.js`，chunk >500 kB 已知警告） |
| 预览服务 | `npx vite preview --host 127.0.0.1 --port 4217 --strictPort --bypass-lock`（4199 已被 `node 8992` 占用，故用 4217），URL `http://127.0.0.1:4217/` |
| 自动化冒烟 | `CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run smoke:m9` → `exit 0`，`339/339 passed / 0 failed`，`stagedImportUsed=false`，`externalRequests=0`，`artifacts/m9-playtest-2026-12-25/smoke-m9.log` 与 `smoke-m9/`（22 PNG + 4 导出文件） |
| 独立 reviewer playtest | scratch 脚本（不入库）驱动真实文件输入/下载与 IndexedDB 只读计数；`stagedImportUsed=false`，种子 `m9-campaign-1`，结果 `45/45 passed / 0 failed`，`pageErrors=[]`，`externalRequests=[]`，`artifacts/m9-playtest-2026-12-25/playtest.json`（sha256 `5ad1ee24f454e2ffc479d02562537ecbba5646682e2bf7bf9b5f8a8f66d8c268`） |
| 定向快检（Controller 2026-12-25 15:30 特批口径） | `npm run docs:check` exit 0（`54 Markdown files, 50 decisions, local links, README scripts`）；`npm run typecheck` exit 0；`npm run lint` exit 0（dead-code 0 dead / 1 allowlisted）；`npx vitest run tests/tools/m9BrowserSmoke.test.ts --maxWorkers=1` `13 passed`。完整 `npm run check` 未跑，归 M9-FINAL-VERIFY |
| fixture 包 | `tests/fixtures/m9-custom-scenario.package.json`（6,177 B，sha256 `5d42badbed4e9c50c2d5de8821d57cdb247f143e4be74ae63e9fd92de09cb148`）；导入后 mod 摘要 `fe17f303ea59aecf…` |
| 视口 / 可访问性 | 桌面 `1280×900`、移动 `390×844`；`scrollWidth <= clientWidth` 每步断言；键盘 Tab 记录 54 个焦点 id，可见焦点在 `m9-scenario-seed` |
| 工具限制 | `browser_exec` 被批准策略阻断（单次查询未获用户批准）；`computer_use` 后端 `cua-driver session setup failed` 不可用 → 桌面窗口 GUI 子项 **NOT MET**（如实重列，未冒充）；替代路径为真实 Brave Chromium + Playwright-core CDP |

## 2. QA 战役步骤（M9-T-36）逐步实测

| 步 | 计划动作 | 实测结果（真实 UI） | 结论 / 证据 |
|---|---|---|---|
| 0 | 构建 + 预览 + 新存储分区 | `npm run build` 通过；`preview` 4217；每上下文全新 IndexedDB，无直接写入 `m9Worlds`/`m9Mods`（仅末尾 `MOD_MISSING` 场景按计划通过 devtools/IndexedDB 删除一条 `m9Mods` 记录，已如实标注） | passed · `build.log`、`playtest.json` |
| 1 | 初始状态 | mod 0 条、场景仅标准 1 条、`扩展页签已就绪。`，无 busy | passed · `m9-01-initial-{desktop,mobile-390x844}.png` |
| 2 | 非法包拒绝 | 截断/坏 JSON 包校验返回 `校验未通过：模组包不是有效的 JSON（MOD_INVALID_JSON）`，mod 仍 0 条 | passed · `m9-02-invalid-reject-desktop.png` |
| 3 | 导入成功 | `已导入模组「修行包」`；`名称：修行包 · 版本 1.0.0 · 模式：总转换 · 状态：已启用`，6,177 B，摘要 `fe17f303ea59aecf…`；注意旧 `MOD_INVALID_JSON` 校验提示仍残留在页面（LOW，见 QA 报告） | passed（附 LOW 缺陷）· `m9-03-import-{desktop,mobile-390x844}.png` |
| 4 | 场景列表 | 标准场景 + `翡翠修行`（`总转换 · 基础规则：排除`、`模组闭包：修行包`、`以此场景新建世界`） | passed · `m9-03-import-desktop.png`、`m9-04-world-created-desktop.png` |
| 5 | 新建自定义场景世界 | 种子 `m9-campaign-1`，`已创建场景世界（第 0 月，修订版 0）`，场景 `翡翠修行`，`模组闭包：修行包` | passed · `m9-04-world-created-{desktop,mobile-390x844}.png` |
| 6 | 推进月份与规则历史 | 12 个月推进：`已推进 12 个月并保存。`；`第 12 月 · 修订版 12`；状态哈希 `sha256:205578479604d396a0db2aa2327cf964aea4632f1490399efdef45e9baa17805`。规则历史 6 条 zh-CN `第 1/2 月 · 灵气突破 · 陈锋/吕川/程雪/范青/谢晴 · 选择「未命名选择」· 得分 8800`；摘要 `灵气突破：已触发 6 / 上限 6 次`。6 条均显示「未命名选择」（fixture 未给 choice label，LOW） | passed（附 LOW 缺陷）· `m9-05-advance-{desktop,mobile-390x844}.png`、`m9-05-rule-history-desktop.png` |
| 7 | 角色检查器 trait/meter | `查看角色` 选择后 `特质：该角色没有规则特质。`，`计量：灵气：3（范围 0–10，初始 3）`；无原始定义 ID。**trait/meter 变化未在自然 fixture 路径发生**（确定性评分均选 `defer`，规则触发 6 次但 trait 变化 0、meter 变化 0；见 QA 报告与 §5 限制） | passed（仅只读段；trait/meter 写入值未自然覆盖，机械层由单测/属性覆盖但未在 C11 重跑）· `m9-06-inspector-{desktop,mobile-390x844}.png` |
| 8 | 保存 → 刷新 → 重开 | `已打开世界（第 12 月，修订版 12）`，哈希与步骤 6 一致，pin registry 重建，无页面错误 | passed · `m9-08-reopen-{desktop,mobile-390x844}.png` |
| 9 | gzip 导出 / 新分区导入 | 导出 `主线-m12-r12.shinobi.gz` 196,328 B、`sha256:3fc4b82ff4b5dffd68c8a685567675905abeb0d2a928ed2ce0303cf590793ffc`（魔数 `1f 8b`）。新分区无 mod 直接导入 → `导入失败：世界固定的模组缺失，无法加载（MOD_MISSING）`、世界 0 条；装同包后再导入 → `已导入世界（第 12 月，修订版 12）`、哈希一致 | passed · `m9-09-export-desktop.png`、`m9-10-fresh-missing-mod-desktop.png`、`m9-10-fresh-imported-{desktop,mobile-390x844}.png`、`m9-campaign-1-export.shinobi.gz` |
| 10 | pin 与移除 | 停用/删除被世界 pin 的 `修行包` → `模组操作失败：该模组仍被已存世界引用（已固定），无法停用或删除（MOD_IN_USE）`，mod 保持 `已启用`。**删世界后再删 mod 的 UI 路径未跑**（机械层 M9-P-14 未在本卡重跑） | passed（pin 拒绝子项）/ unverified（删世界后删除子项）· `m9-11-pin-rejected-{desktop,mobile-390x844}.png` |
| 11 | 标准场景回归 | C11 未跑标准场景 30 月 UI 往返；`smoke:m9` 覆盖标准与自定义流程，单测/对等覆盖在其它卡 | unverified（本卡未独立执行标准场景 UI 往返）· `smoke-m9.log` |
| 12 | 编辑器预览/校验/非法权重 | 预览 11 行 zh-CN（`场景：编辑器场景 … 基础规则：排除，模组闭包：编辑器草稿`，特质/计量/规则/选择/上限）；校验 `校验通过：包摘要 b8f88a4570e1154b… · 内容摘要 3505ae79bdc5ec79… · 场景 编辑器场景`；权重改非法 → `校验未通过：规则字段或权重无效（MOD_RULE_INVALID）` | passed · `m9-12-editor-preview-desktop.png`、`m9-12-editor-desktop.png` |
| 13 | 编辑器隔离沙盒 | 12 月逐月输出：月 1 触发 5、月 2 触发 1、月 3–12 为 0；`沙盒 12 个月没有特质或计量变化。 | 合计规则触发 6 次 | 最终：第 12 月 · 修订版 12 · 哈希 sha256:cc24901f435a29d318c75f757411553dbd74c2d46a9e4415a97a37cbc1d6f752`。沙盒前后六 store 计数与摘要逐项相同（`m9Worlds 1 fnv1a:1015a269`、`m9Checkpoints 3 fnv1a:ff11bd4c`、`m9Quarantine 0 fnv1a:741638a5`、`m9Snapshots 0 fnv1a:741638a5`、`m9Branches 1 fnv1a:22091ea1`、`m9Mods 1 fnv1a:4115c75a`）→ 零存储写入 | passed · `m9-12-editor-sandbox-desktop.png`、`playtest.json` |
| 14 | 编辑器导出包再导入 | 下载 `m9-editor-draft-0.1.0.shinobi-mod.json`（5,666 B，文件 sha256 `a6a0d7c37ed561079fa9e8be8f3fbf16cbf1ce3b6b19c60064574428bed9f0e3`，包摘要 `b8f88a4570e1154b…`）；重新校验/导入成功：`校验通过：未命名模组（0.1.0）· 包摘要 b8f88a4570e1154b… · 内容摘要 3505ae79bdc5ec79… · 依赖闭包 1 个模组`、`已导入模组「编辑器草稿」`（校验名称回退 `未命名模组` 为 LOW，见 QA 报告） | passed（附 LOW 缺陷）· `m9-12-editor-reimport-desktop.png`、`m9-editor-exported.shinobi-mod.json` |
| 15 | 响应式 / 键盘 / 网络 / 无原始 ID | 10 张桌面 1280×900 + 9 张移动 390×844 截图已 `vision_analyze` 目视；每步 `scrollWidth <= clientWidth`；键盘 Tab 54 个 M9 控件 id，焦点轮廓见 `m9-scenario-seed`；`pageErrors=[]`、`externalRequests=[]`；无实体定义 ID / worldId 泄漏（技术性文案 `character_rules`、`zh-CN`、`shinobi-mod v1`、`MOD_*`、`m9-editor-draft`、状态哈希仍出现，INFO，见 QA 报告） | passed（附 INFO 披露）· `m9-07-keyboard-tab-desktop.png`、`playtest.json` |
| 16 | `m9Mods` 删除后加载拒绝 | 按计划删除 `m9Mods` 中该世界 pin 的记录（devtools/IndexedDB 定向操作，非自然 UI 路径）后打开该世界 → `打开世界失败：世界固定的模组缺失，无法加载（MOD_MISSING）` | passed · `m9-13-missing-mod-desktop.png` |
| 16b | `computer_use` 桌面窗口 / 人工试玩 | `computer_use` 后端不可用；人工/总监试玩未发生 | **NOT MET / unverified**（在 `M9_QA_REPORT.md` 重列） |

## 3. M9-AC 三态盖账（20 行，整行合取）

口径：本卡（C11）仅产出真浏览器 playtest + `smoke:m9` 证据；机械层/闸门/性能/迁移/兼容由其它 owner 卡与 C12/FINAL-VERIFY 产出，本表未重跑者一律 `unverified` 并写明缺项，不借用上游 prose 升级为 `passed`。

| ID | 状态 | 依据 / 缺项 |
|---|---|---|
| M9-AC-01 | unverified | 版本/契约冻结由 `tests/unit/m9Contract.test.ts` 与层边界静态断言覆盖；C11 未重跑该测试；仅浏览器观察到 schema/UI 行为 |
| M9-AC-02 | unverified | schema 11 形状、I-29..I-33 正反例与 fast-check 属性由单测/属性测试覆盖；C11 未重跑 |
| M9-AC-03 | unverified | DSL 封闭枚举与拒绝码由 `tests/unit/rules/validate.test.ts` 覆盖；浏览器仅实测 `MOD_RULE_INVALID` 一条 |
| M9-AC-04 | unverified | 有界确定性求值、上限与原子拒绝由规则单测/集成属性覆盖；浏览器仅观察 6 次 `rule_fired` 与 0 trait/meter 变化；C11 未重跑机械测试 |
| M9-AC-05 | unverified | NPC 同 AI 选择/score 公式由 `score.test.ts` 与属性测试覆盖；C11 未重跑 |
| M9-AC-06 | unverified | 浏览器实测合法 fixture 安装与非法 JSON 拒绝（`MOD_INVALID_JSON`）；包上限 1,048,576 B、PNG/文本/定义/files 矩阵由 `m9Package.test.ts` / `m9:package-check` 覆盖，C11 未重跑 |
| M9-AC-07 | unverified | 浏览器仅实测非法 JSON 拒绝；清洗、PNG IHDR、解析前深度/键/数组上限由机械测试覆盖，C11 未重跑 |
| M9-AC-08 | unverified | 依赖拓扑/override/环/版本/冲突矩阵由机械测试覆盖；fixture 单包依赖闭包 1 个模组在浏览器可见；C11 未重跑矩阵 |
| M9-AC-09 | unverified | 浏览器实测 pin 拒绝 `MOD_IN_USE`、删 `m9Mods` 后 `MOD_MISSING`、导出包再导入；`installMod` 幂等/异哈希、导出字节一致、删世界后 removeMod 等由机械测试覆盖，C11 未重跑 |
| M9-AC-10 | unverified | 浏览器实测自定义场景 `翡翠修行` 创建、推进 12 月、6 条规则历史、状态哈希、pin 闭包；24 月 golden（`golden-run-m9-custom-scenario-24m.json`，`finalHash sha256:fc6ec5ad…`，6 次触发，2151 事件）、`SCENARIO_*` 拒绝码与 trait/meter 写入由机械层覆盖，C11 未重跑 |
| M9-AC-11 | unverified | 兼容/迁移与冻结读取器拒绝矩阵由 `m9Migration.test.ts` / `m9CompatFixtures.test.ts` / `golden:run` 覆盖；C11 未重跑 |
| M9-AC-12 | unverified | M8↔M9 标准场景对等与确定性由 `m9ReplayParity.test.ts` / `m9Determinism.test.ts` 覆盖；C11 仅观察单次浏览器保存/重开/导出导入哈希一致 |
| M9-AC-13 | unverified | 公共命令/查询/26 op/事件预算全表由机械测试覆盖；C11 未重跑 |
| M9-AC-14 | unverified | 浏览器实测保存→刷新→重开、gzip 导出/新分区导入哈希一致、沙盒零存储写入；中断写入/checkpoint/分支快照/锁由持久层测试覆盖，C11 未重跑 |
| M9-AC-15 | unverified | 浏览器实测响应式 1280×900 / 390×844、键盘 Tab、无水平溢出、zh-CN 规则历史/检查器/摘要、禁用原因 `aria-describedby` 的 DOM 断言与 zh-CN 键齐全的单元断言未由 C11 重跑；且存在「未命名选择」LOW 与技术性文案 INFO（见 QA 报告） |
| M9-AC-16 | passed | `CHROME_PATH=… npm run smoke:m9` exit 0，`339/339 passed / 0 failed`，`stagedImportUsed=false`，11 步全过，`externalRequests=0`，桌面+390×844 截图 22 张；`artifacts/m9-playtest-2026-12-25/smoke-m9.log`、`smoke-m9/`、`build.log` |
| M9-AC-17 | unverified | 机械层/v3 闸门、`mutation:report:m9`、`evidence:manifest -- m9`、`gate:merge -- m9 <PR>`、nightly 与 PR CI 属 C12/FINAL-VERIFY 范围；C11 无 PR CI 原件 |
| M9-AC-18 | unverified | `baseline:m8`/`baseline:m9`/`report:m9:scenarios` 性能与特性计时未跑 |
| M9-AC-19 | passed | 本卡完成真实浏览器 playtest 三条门 UI 路径（安装/拒绝、自定义场景可玩、编辑器预览/校验/沙盒/导出、pin 拒绝）、27 张 reviewer PNG + 22 张 smoke PNG 均已 `vision_analyze` 目视（本文件引用的 27+3 张逐张核对）、记录实际引擎/UA、产出本文件与 `docs/M9_QA_REPORT.md`；`computer_use` 桌面窗口按计划重列 **NOT MET**，人工/总监试玩重列 **unverified**（不计入本行通过内容） |
| M9-AC-20 | unverified | 披露缺口与 M8-MAINT F1/F2/F3 合入状态由 C12/PR 正文与执行卡核对；本卡在 `M9_QA_REPORT.md` 重列 R1–R14 与遗留缺口，但不代替 PR 正文与执行卡证据 |

## 4. M9-T 三态盖账（40 行）

| ID | 状态 | 依据 / 缺项 |
|---|---|---|
| M9-T-01 | unverified | `npm run check` 未跑（Controller 2026-12-25 15:30 特批后移至 M9-FINAL-VERIFY） |
| M9-T-02 | unverified | `npm run docs:check` 未跑；本文件与 QA 报告尚未提交，52 Markdown 计数待 C11b/C12 核对 |
| M9-T-03 | unverified | 契约/内容/预算/状态与 `lintRules.test.ts` 未重跑 |
| M9-T-04 | unverified | `tests/unit/m9Budget.test.ts` 未重跑 |
| M9-T-05 | unverified | `m9State.test.ts` / `m9Legacy.test.ts` 未重跑 |
| M9-T-06 | unverified | fast-check 属性全量未重跑；未独立复核各生成器反例可达性 |
| M9-T-07 | unverified | `m9Determinism` / `m9ReplayParity` / `golden-run` 未重跑 |
| M9-T-08 | unverified | `m9Commands` / `m8Commands` 未重跑 |
| M9-T-09 | unverified | 规则阶段语义单测未重跑 |
| M9-T-10 | unverified | 规则上限与原子拒绝单测未重跑 |
| M9-T-11 | unverified | 世界创建单测/集成未重跑；浏览器仅实测自定义场景创建成功 |
| M9-T-12 | unverified | DSL 正反例矩阵未重跑；浏览器仅实测 `MOD_RULE_INVALID` |
| M9-T-13 | unverified | 包正例与往返单测未重跑；浏览器实测导入/导出包与再导入 |
| M9-T-14 | unverified | 包结构负例矩阵未重跑；浏览器仅实测非法 JSON |
| M9-T-15 | unverified | 包 DSL 负例矩阵未重跑 |
| M9-T-16 | unverified | 依赖拓扑与拒绝矩阵未重跑 |
| M9-T-17 | unverified | Override 矩阵未重跑 |
| M9-T-18 | unverified | 清洗与 PNG/资源边界未重跑 |
| M9-T-19 | unverified | worker op 协议单测未重跑；浏览器端经真实 worker 路径执行 |
| M9-T-20 | unverified | pin/移除单测未重跑；浏览器实测 `MOD_IN_USE` 与 `MOD_MISSING`（含 devtools 删除 `m9Mods` 定向模拟） |
| M9-T-21 | unverified | 迁移/拒绝矩阵未重跑 |
| M9-T-22 | unverified | gzip/明文往返与上限单测未重跑；浏览器实测 gzip 导出与新分区导入 |
| M9-T-23 | unverified | store/分支/快照/checkpoint 单测未重跑；浏览器实测保存→刷新→重开 |
| M9-T-24 | unverified | `rules_overview` / `character_rules` 只读单测未重跑；浏览器目视两者 |
| M9-T-25 | unverified | worker 26 op 协议单测未重跑 |
| M9-T-26 | unverified | 编辑器纯模型单测未重跑；浏览器实测预览/校验/沙盒/导出四动作 |
| M9-T-27 | unverified | `tests/app/m9*.test.ts` 单元与 aria/zh-CN 键断言未重跑；浏览器目视桌面/移动/键盘截图与 `aria-describedby` 禁用原因（hasAttr 存在性见 `playtest.json`） |
| M9-T-28 | unverified | `smoke:browser`/`smoke:m4`..`smoke:m8` 未在 C11 跑（闸门时由 C12/FINAL-VERIFY 记录） |
| M9-T-29 | passed | `npm run smoke:m9` 339/339，`stagedImportUsed=false`，11 步截图 22 张，`pageErrors=0`、`externalRequests=0`；`smoke-m9.log`、`smoke-m9/` |
| M9-T-30 | unverified | `report:m9:scenarios -- --scenario <name>` 未跑（C10 owner） |
| M9-T-31 | unverified | `npm run golden:run` 未在 C11 重跑（上游 C9c `t_a15fadfa` 报告 11 场景通过；按整行合取本卡标 unverified） |
| M9-T-32 | unverified | `mutation:report:m9` 与 base/m6/m7/m8 变异未跑 |
| M9-T-33 | unverified | `evidence:manifest -- m9` / `gate:merge -- m9 <PR>` / PR CI / nightly 无原件（C12） |
| M9-T-34 | unverified | `baseline:m8` / `baseline:m9` / `report:m9:scenarios` 未跑 |
| M9-T-35 | unverified | `m9:package-check` 未跑 |
| M9-T-36 | passed | 本卡 16 步 QA 战役（§2）真实执行、截图逐张 `vision_analyze`、结果 `45/45`；`playtest.json`、`M9_QA_REPORT.md`；`computer_use` NOT MET 如实重列 |
| M9-T-37 | passed | `npm run build` exit 0，已知 chunk >500 kB 警告记录于 `build.log` |
| M9-T-38 | unverified | `npm run smoke:headless` 未在 C11 跑 |
| M9-T-39 | unverified | M8-MAINT F1/F2/F3 执行卡核对属 C12；本卡不改 M8 结论 |
| M9-T-40 | unverified | 冻结 250 测试文件/golden/fixture 字节与冻结模块 diff 核对未在 C11 执行 |

## 5. M9-P 三态盖账（20 行）

| ID | 状态 | 依据 / 缺项 |
|---|---|---|
| M9-P-01 | unverified | 自定义场景世界浏览器保存→刷新→重开哈希一致（`m9-08-reopen-desktop.png`）；标准世界与 ≥1 trait 的自定义世界未覆盖，机械层持久化未重跑 |
| M9-P-02 | unverified | M8→M9 与 M0–M7 链迁移（stored/portable）未跑 |
| M9-P-03 | unverified | 损坏/篡改导入矩阵未跑；仅实测非法 JSON 包校验与 `MOD_MISSING` |
| M9-P-04 | unverified | 中断写入/checkpoint/quarantine 未测 |
| M9-P-05 | unverified | `installMod` 幂等/异哈希、导出字节逐字节一致、未 pin 删除未跑；浏览器实测 pin 拒绝 |
| M9-P-06 | unverified | 浏览器实测自定义世界 gzip 导出→全新分区 `MOD_MISSING`→装包后导入哈希一致；fake-indexeddb、明文 v2 与标准世界路径未跑 |
| M9-P-07 | unverified | 冻结 M0–M8 读取器拒 M9、M9 拒 ≤10/更高格式矩阵未跑 |
| M9-P-08 | unverified | 包 1,048,576 B / PNG 65,536 / 资源 524,288 / M8 便携上限边界未跑 |
| M9-P-09 | unverified | 创建原子性与注入失败/取消未测 |
| M9-P-10 | unverified | `rules` 切片跨存读/导出导入/分支/快照全链未跑；浏览器仅覆盖存读与 gzip 导出导入 |
| M9-P-11 | unverified | 24 月规则事件账本与 32/33 触发上限未跑；浏览器仅 12 月 6 次触发 |
| M9-P-12 | unverified | 浏览器实测编辑器沙盒 12 月六 store 计数/摘要零变化；沙盒最终哈希与同参数 `createM9ScenarioWorld` 内存结果一致性未独立比对 |
| M9-P-13 | unverified | 分支删除清理（带 `rules` 与 mod 世界）未跑 |
| M9-P-14 | unverified | 浏览器实测 pin 后停用/删除拒 `MOD_IN_USE`、删 `m9Mods` 后 `MOD_MISSING`；删世界后可删 mod 与删分支不动 `m9Mods` 未跑 |
| M9-P-15 | unverified | 迁移世界无 mod 分区加载/推进/导出未跑 |
| M9-P-16 | unverified | `m9-portable-archive.json` canary 未跑 |
| M9-P-17 | unverified | 跨进程确定性包校验未跑 |
| M9-P-18 | unverified | 64 规则压力世界导出导入未跑 |
| M9-P-19 | unverified | 旧 10 份 golden 与 M0–M8 兼容 fixture sha256 字节核对未跑 |
| M9-P-20 | unverified | 同 `worldKey` 单写锁与多 `worldKey` 并行锁未测 |

## 6. 统计与限制

- 三态统计：M9-AC `2 passed / 0 N-A / 18 unverified`；M9-T `4 passed / 0 N-A / 36 unverified`；M9-P `0 passed / 0 N-A / 20 unverified`。
- **未满足/未覆盖**：`computer_use` 桌面窗口 NOT MET（`cua-driver session setup failed`）；M6 遗留 `computer_use` NOT MET；M7 步骤 8 UNVERIFIED-BLOCKED；M8 R12 运维项（未注册 cron / secret 未配置，本卡未核验已注册）；非 Chromium（Firefox/Safari）、物理触屏、读屏、离线、人工/总监试玩；worker `now=0` 与 `usedJSHeapSize` 离散样本；完整机械拒绝矩阵、兼容/迁移、性能计时、闸门与 PR CI（详见 `M9_QA_REPORT.md`）。
- **natural vs constructed**：`m9Mods` 记录删除（`m9-13-missing-mod-desktop.png`）是 devtools/IndexedDB 定向构造模拟，不冒充自然 UI 可达路径；自然新分区先导入无 mod 的 `m9-10-fresh-missing-mod-desktop.png` 是真实 UI 路径。
- 上游父卡 `t_a15fadfa`（C9c）曾报告 `golden:run` 11 场景 PASS、`t_2399d539`（C8）曾报告 `smoke:m9` 334/334；本卡在当前 HEAD `3b2f4bc` 上实跑 `smoke:m9` 339/339，未自动继承上游其它行结论。

## 7. 最终整合终态 @ 9f59b60a3d5c721e7112c71b8633d4c3c31a8d9c（2026-12-26，卡 t_52e837d9 M9-B3-LEDGER）

> **历史保留声明**：上文 C11 章节（§1–§6，head `3b2f4bc48144513276fab0ecc9b0dd2db3f0adfd`）及统计原文逐字保留，按当时 head 与当时证据记录，**不追溯改写**；本 §7 是后续修复（B1-P1 性能、B2 fixture+报告门）后的最终整合终态，不覆盖 §1–§6，也不宣称最终交付签收（归 Director/assistant）。

### 7.1 Base 与 head
- base：`wt/m9-integration` = `9f59b60a3d5c721e7112c71b8633d4c3c31a8d9c`（含 B1-P1 合并 `dae66a7` 与 B2 fixture A3 权重修复合并 `9f59b60`；修复链：`t_dd5cbd25`→`t_a82bea5e`→`t_9b7b267a`；`t_eb16b1e0`→`t_08aee4c7`→`t_50d9049b`→`t_f69f5074`）。
- 最终逐行三态与真实原件索引：见 `docs/M9_TEST_PLAN.md`「最终终态补记与证据索引 @ 9f59b60…」。本文件 §3–§5 的 C11 三态表保持原文，不改写。

### 7.2 最终三态总表（整行合取；口径见 M9_TEST_PLAN 补记）

| 表 | passed | unverified | not applicable | 合计 | C11 时点（head 3b2f4bc，原文 §6） |
|---|---|---|---|---|---|
| M9-AC | 2 | 18 | 0 | 20 | 2 passed / 0 N-A / 18 unverified |
| M9-T | 7 | 33 | 0 | 40 | 4 passed / 0 N-A / 36 unverified |
| M9-P | 2 | 18 | 0 | 20 | 0 passed / 0 N-A / 20 unverified |

- 与 C11 时点的差异：
  - **AC**：AC-05 升级 `passed`（`tests/unit/rules/score.test.ts` + `monthly.property.test.ts` 在 9f59b60 实跑 78 tests exit 0；B2 reviewer `t_08aee4c7` @be86b5e 独立 AC-05 oracle 复核）；AC-16 保持 `passed`（9f59b60 smoke:m9 348/348、11/11 步）；**AC-19 按整行合取降为 `unverified`**（原 C11 `passed` 保留于 §3 历史）：trait/meter 写入 UI 子项已由 9f59b60 证据覆盖（见 §7.3），但 `computer_use` 桌面窗口 NOT MET、人工/总监试玩未发生（unverified）、full 三条门 reviewer playtest 未在 base/final head 重跑；其余 17 项待最终 head 原件。
  - **T**：升级 `passed` 的是 T-02（docs:check 9f59b60 实测 54 md/50 decisions）、T-05、T-10（`m9State`/`monthly.test`+`m9Property` 于 dae66a7 10 文件/104 tests 实跑）、T-35（`m9:package-check` 45/45 证据在库 + reviewer 独立重跑 + `m9PackageCheck.test.ts` @9f59b60）、T-39（F1/F2/F3 合入 + SHA256SUMS 24/24 OK + docs:check）；T-29、T-37 保持 `passed`；**T-36 按整行合取降为 `unverified`**（同 AC-19 的 NOT MET/人工试玩/full playtest 缺项）；其余 33 项 `unverified`（缺项逐行见 M9_TEST_PLAN）。
  - **P**：P-16（`m9-portable-archive.json` canary 测试 @9f59b60 pass）与 P-19（旧 10 份 golden、`m8-portable-archive.json(.gz)` 对 f254e5b 字节不变；`compat-expected.json` 仅新增 `hashM9WorldState` 键，@9f59b60 实测）升级 `passed`；其余 18 项 `unverified`。

### 7.3 B2 真实浏览器 trait/meter 证据（修复后 head 9f59b60，trait/meter 子项）
- 证据目录（位于 `.worktrees/m9-int`，**未提交**；B3 卡 owns 外，须由后续卡/INT 入库）：`artifacts/m9-playtest-2026-12-26-trait/`（`manifest.json`/`manifest.md`、7 张 PNG、`smoke-m9.log`、`smoke-m9/` 43 文件）；卡 `t_f69f5074`（2026-12-25 20:06 HST，head 9f59b60，Brave Chromium-family headless / playwright-core 1.65.1）。
- seed `m9-custom-scenario-1` × 24 月，同一角色 `character_270c6faeb6ce` 范青：新增特质 `m9-fixture-cultivation:trait-awakened-mark` → UI 仅显示 zh-CN「觉醒印记」（before `[]` → after `["觉醒印记"]`）；计量 `m9-fixture-cultivation:meter-spiritual-energy` 灵气 3 → 0（期望=实测）；第 1 月触发 5 次（第 2–24 月 0），`ruleFireCounts` 5/6 上限；得分 8788；1280×900 与 390×844 before/after 截图 + 第 1 月规则历史 + 24 月世界/规则面；pageErrors 0 / consoleErrors 0 / externalRequests 0；无水平溢出（`scrollWidth == innerWidth`）；无原始 M9 ID 泄漏。
- 与 report 的关系：UI `hashM9WorldState`（月 0 `sha256:14b6bd36…`、月 12 `sha256:95239372…`、月 24 `sha256:35711672…`）与 `report.json` `finalHash sha256:8d5e02b0…` 因 UI `interruptionPolicy='important-events'` + UI commandId/actorId 与报告 `none` 结构性不同；规则触发计数、zh-CN 特质与灵气 3→0 一致。报告原件 `artifacts/m9-scenarios/custom-scenario-24m/report.json`：status passed、12/12 checks、`fixtureTraitAdded=true`、`fixtureMeterUpdated=true`，由 B2 链工具重生成（reviewer `t_08aee4c7` @be86b5e 独立重算确定性字段全等）。
- **张力解决（对 `docs/M9_QA_REPORT.md:65`）**：C11 时点（head 3b2f4bc）trait/meter 写入 UI 确为 **unverified**（自然 fixture 恒选 defer，D7）；修复后 head 9f59b60 的真实浏览器证据如上，该子项现已实测覆盖。但 AC-19 与 T-36 在最终账本仍按整行合取标 **unverified**（computer_use NOT MET、人工/总监试玩未发生、full 三条门 reviewer playtest 未在 base/final head 重跑）；旧披露原文不改。

### 7.4 性能（D33）实况与原件
- 旧落库 `artifacts/m9-scenarios/baseline/m9-performance-baseline.json`：measuredHead `607d2a7577c96b1c4ac4521374f0f6268037b3fc`，m8 p50 302.735042ms vs m9 873.832292ms，ratio 2.886459，verdict `failed`（保留在库，不得冒充最终）。
- B1-P1 新原件 `artifacts/m9-scenarios/baseline/m9-performance-baseline-b1-p1.json`：measuredHead `771f5c88ce147ab63690c5da700d16f7878bd33e`（已由 `dae66a7` 合入 base），m8 302.735042ms vs m9 332.030833ms，ratio **1.0967704**，verdict **passed**（≤1.5×），12/12 样本、archiveValidated=true、invariantFailures=[]、featureTimings 全；reviewer `t_a82bea5e` APPROVE（独立复跑 ratio 1.0104427 passed @7602dff）。
- 最终账本仍将 M9-AC-18 / M9-T-34 记 **`unverified`**：新原件 measuredHead ≠ base head `9f59b60`，M8 基线 measuredHead `607d2a7`（非最终同 head 同日配对），Manager `t_7893f457` 评论 #790 要求最终 exact head 重测入库（`baseline:m9` verdict 必须 pass）；待 `t_469641ff` M9-REVERIFY。3.4426× 仅来源卡 `t_d4fa452e`/`t_ee72bc72` 线索、未落库、不作原件引用。

### 7.5 机械层 / 闸门口径
- 自有分支 `tools/v2-gate.ts:101-106` 无 m9：无 m9 manifest、无 PR CI、无 `GATE GREEN`；按 Manager `t_7893f457` 评论 #790「自有分支等价验证（手工清单，2026-12-25 批准）」记录，**不写 GATE GREEN、不声称 PR CI**，不改 gate/阈值/AC。最终 exact head 的等价清单（`npm run check`、`smoke:m5..m9`、`smoke:browser`、`mutation:report:m9` + base/m6/m7/m8、`baseline:m9`、`golden:run`、原始日志归档、architect PASS + master-reviewer GO/CONCERNS）归 `t_469641ff`。

### 7.6 FINAL-VERIFY 历史日志归档
- 已逐字节归档至 `artifacts/m9-final-verify-2026-12-25/`：`m9-final-check.log`、`m9-smoke-m9.log`、`m9-smoke-browser.log` + `README.txt`（含 sha256/来源）；来源 `t_d4fa452e`，绑定历史 head `8cc1831`，**非最终 head**，不得当作最终 head 通过证据。`cmp` 与源 scratch 一致；未造日志。
- 注：B2 浏览器证据目录 `artifacts/m9-playtest-2026-12-26-trait/` 位于 `.worktrees/m9-int` 未提交，不在本卡 owns；建议后续卡/INT 入库。

### 7.7 未覆盖项（保留 §6 限制并更新）
- 保留 §6 全部限制：`computer_use` 桌面窗口 **NOT MET**；M6 遗留 `computer_use` NOT MET；M7 步骤 8 UNVERIFIED-BLOCKED；M8 R12 运维项（`tools/main-red-watch.ts` 未注册 cron / `REVERT_PAT` secret 未配置）；非 Chromium（Firefox/Safari）、物理触屏、读屏、离线；人工/总监试玩未发生（unverified）；worker `now=0`；`usedJSHeapSize` 离散样本；M4 自然 fresh-world 3v3 与 1,169/1,200 包络可达性；M1 移动/离线/读屏缺口。
- 最终 head 待补（M9-REVERIFY `t_469641ff` / LEDGER-FINAL）：完整 `npm run check`、`smoke:m5..m8`（及最终 head 的 `smoke:browser`/`smoke:m4`）、`mutation:report:m9` 杀率 ≥0.8 与 base/m6/m7/m8 回归、最终 exact head `baseline:m9` 与同 head 同日 M8/M9 配对、全 11 场景 `golden:run`、五场景 `report:m9:scenarios` 重生成、`m9:package-check` 跨进程完整字段（closure/dependencyOrder/规范化 JSON）、full 三条门 reviewer playtest @最终 head、`evidence:manifest -- m9`/`gate:merge -- m9` 不存在（自有分支按 Manager 等价清单）；69 项 `unverified` 的缺项逐行见 `docs/M9_TEST_PLAN.md`。
- 固定 fixture / 场景报告与 `docs/M9_QA_REPORT.md`/`docs/M9_TEST_PLAN.md` 的 C11 旧原文均保留，不改写。

## 8. 最终 exact-head 全量验证 @ `68a879304d68ef50721595cf4c7d289f65823b08`（2026-12-26，卡 `t_ac90c97d` M9-B3-LEDGER-FINAL）

> **历史保留声明**：上文 §1–§7（C11 原文 @3b2f4bc 与 B3 最终整合 @9f59b60）逐字保留、不删除、不改写；本 §8 只追加最终 exact head `68a8793` 的全量验证终态，不宣称最终交付签收（归 Director/assistant）。
> **口径**：自有分支等价验证（手工清单，Manager 2026-12-25 批准，评论 #790）——**无 PR CI、无 m9 evidence:manifest、不写 GATE GREEN**；不引用未落库数字「3.4426×」。

### 8.1 绑定与原件

- **bound head**：`68a879304d68ef50721595cf4c7d289f65823b08`（`wt/m9-integration`）。
- **证据源**：`t_469641ff` 评论 **#816**；本卡 `t_ac90c97d` 只做证据入库与账本回填，未重跑长命令。
- **原始日志归档（已入库）**：`artifacts/m9-final-verify/68a879304d68ef50721595cf4c7d289f65823b08/`（17 个 `m9-reverify-*.log` + 5 个 `m9-reverify-mutation-{base,m6,m7,m8,m9}-report.json` + `README.txt`；sha256 与 #816 一致；`*.log` 以 `git add -f` 入库；无 `.md`）。
- **判定性原件（已入库）**：`artifacts/m9-scenarios/baseline/{m8,m9}-performance-baseline-b1-final.json`、`artifacts/m{7,8,9}-mutation/report.json`、`artifacts/m9-playtest-2026-12-26-trait/**`（t_f69f5074 的 53 个文件：7 PNG + `manifest.json`/`manifest.md` + `smoke-m9.log` + `smoke-m9/` 43 文件；由 untracked 转为仓库内跟踪，`*.log` 以 `git add -f` 入库）。历史原件 `m9-performance-baseline.json`（2.886459× failed @607d2a7）、`m8-performance-baseline.json`、`m9-performance-baseline-b1-p1.json`（1.0967704× @771f5c8）原路径原字节保留；`m{7,8,9}-mutation/report.md` 未入库。

### 8.2 全量结果 @ `68a8793`（全部 exit 0；逐项原件与归档日志见 `docs/M9_TEST_PLAN.md`「最终 head 全量验证 @ 68a8793」小节）

| 检查 | 结果 | 归档日志 |
|---|---|---|
| `npm run check` | docs:check 54 md/50 decisions；typecheck clean；lint dead-code 0 dead（1 allowlisted, 625 redundant-export warnings, 55 type-only unused info）；**Test Files 295 passed / Tests 3638 passed / Duration 2742.29s**；build ✓ built；smoke:headless PASS；smoke:m4 PASS；总 2811s | `m9-reverify-check.log` |
| `smoke:m9` | **348 passed / 0 failed**；steps 11；screenshots 22；pageErrors 0；externalRequests 0；`stagedImportUsed=false`；afterCreate `sha256:8d7fafe1…`；afterAdvance (month 3, rev 3) `sha256:a058fb83…`；totalFires 5；worldId `world_9fc6bd732ba7` | `m9-reverify-smoke-m9.log` |
| `smoke:browser` | 15 PASS / 0 FAIL | `m9-reverify-smoke-browser.log` |
| `smoke:m5` / `:m6` / `:m7` / `:m8` | 525/0；478/0（11 步/22 截图）；566/0（13 步/26 截图）；764/0（14 步/28 截图） | `m9-reverify-smoke-m5.log` … `-m8.log` |
| `report:m9:scenarios` | 5 场景全 passed、invariantFailures=0；custom-scenario-24m 12/12 且 `fixtureTraitAdded=true`、`fixtureMeterUpdated=true`、`traits=5`、`meters=5` | `m9-reverify-report-m9-scenarios.log` |
| `golden:run` | 11/11 场景 PASS（11 个 final hash 见 `m9-reverify-golden-run.log` 与 M9_TEST_PLAN 小节） | `m9-reverify-golden-run.log` |
| D33 配对 | `m9-performance-baseline-b1-final.json`：m8 p50 299.914958ms / m9 p50 305.000334ms / **ratio 1.016956（≤1.5×）/ verdict `passed` / comparisonProvisional=false / archiveValidated=true / invariantFailures=[] / 12-of-12 / rejection=null / measuredHead 68a8793** | `m9-reverify-baseline-m8.log`、`-m9.log` |
| mutation | `:m9` 12/12 1.000 PASS；`:m6` 8/8 1.000；`:m7` 8/8 1.000；`:m8` 10/10 1.000；base 18/19 = 0.9473684 PASS（唯一 survivor MUT-08 `m5Engine.ts:963`，与已入库基线一致、非回归） | `m9-reverify-mutation-*.log` + 5 份 report.json |
| `docs:check` | `docs:check passed (54 Markdown files, 50 decisions, local links, README scripts)`；本卡复跑同结果 | `m9-reverify-docs-check.log` |

### 8.3 最终三态总表（@ `68a8793`，整行合取；逐行原件与理由见 `docs/M9_TEST_PLAN.md` 最终 head 小节）

| 表 | passed | unverified | not applicable | 合计 | 相对 §7（@9f59b60） |
|---|---|---|---|---|---|
| M9-AC | 16 | 4 | 0 | 20 | +14 passed |
| M9-T | 35 | 5 | 0 | 40 | +28 passed |
| M9-P | 13 | 7 | 0 | 20 | +11 passed |

- 保持 `unverified` 的 16 项：AC-14（M9 每 worldKey 独立锁名）、AC-17（无 m9 gate/PR CI/GATE GREEN）、AC-19（最终 head 真浏览器 reviewer three-gate 未重走；`computer_use` NOT MET；人工/总监试玩未发生）、AC-20（无 PR 正文）；T-06（非空洞复核归最终 reviewer）、T-23（锁）、T-33（gate）、T-36（reviewer QA）、T-40（m5–m8Types 授权例外待 architect 判定）；P-01（自定义场景世界 ≥1 rule_fired/trait/meter 重开）、P-06（标准世界浏览器导出/导入/重开）、P-09（创建中注入失败/取消）、P-15（无 mod 分区加载/推进/导出 + installMod 不改 pin）、P-17（两独立进程 + closure/dependencyOrder/规范化 JSON 比对）、P-18（64 规则压力世界导出/导入往返）、P-20（M9 写锁）。
- **B2 浏览器 trait/meter 证据目录已入库**：`artifacts/m9-playtest-2026-12-26-trait/**`（53 文件，t_f69f5074，@9f59b60）不再是 untracked；本文件 §7.3/§7.6 的「未提交」注记作为历史原文保留，现状以本 §8 为准。
- **披露**：mutation 报告 5 份 `dirty=true`（`tools/mutation-run.mts:165-167` 用含 untracked 的 `git status --porcelain`；tracked tree 全程干净、被跑代码 == head）；`report:m9:scenarios` 的 `worktreeClean=false` 同理（仓库内已入库报告为 9f59b60/17676ed 链版本，68a8793 重生成输出与 5 场景全 passed 记录在归档日志）。
- **未覆盖项（保留 §6/§7.7 全部限制）**：`computer_use` 桌面窗口 NOT MET；人工/总监试玩未发生（unverified）；非 Chromium（Firefox/Safari）、物理触屏、屏幕阅读器、离线；12 月 rule-stress 世界浏览器实跑未做；worker `now=0`；`usedJSHeapSize` 离散样本；M4 自然 fresh-world 3v3 与 1,169/1,200 包络；M7 步骤 8 UNVERIFIED-BLOCKED；M8 R12 运维项；D1–D6 LOW/INFO UI 文案保留披露（D7 的 trait/meter 写入 UI 子项已由 9f59b60 真实浏览器证据覆盖并入库，但 AC-19/T-36 按整行合取仍 unverified）。
- **不写 GATE GREEN、不声称 PR CI、不声称 m9 evidence:manifest、不宣称最终签收**。
