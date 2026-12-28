# M10 阶段 1 QA 报告（自动化门 + 真浏览器矩阵三态终态）

Date: **2026-12-27（UTC）** · Card: `t_1905b3ce`（M10-C7，coder）· measuredHead: `a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4`（分支 `wt/t_1905b3ce`；base = `wt/m10-integration` @ 同 sha）· 证据目录：`artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/`
配套：`docs/M10_PLAYTEST.md`（实测记录）、`docs/M10_TEST_PLAN.md` 追加节「阶段 1 实测结果」、证据包 [REPORT.md](../artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/REPORT.md)、[report.json](../artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/report.json)（`manifest.json` 为其逐字节副本）、[manifest.md](../artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/manifest.md)、`logs/`、`screenshots/`。

口径：三态只允许 `passed` / `not applicable（原因）` / `unverified（缺项）`；整行合取，子项未测不算 `passed`；本报告只记录 measuredHead 上真实执行的命令与证据，**不宣称 checkpoint PASS**，不代替 C8 的 `gate:merge` / architect 只读重跑 / master-reviewer / Manager 签收，不追溯关闭 M6–M9 历史 unverified，也不把上游规划/测试数当作本次通过。日志与截图未后期改字；`npm run check` 首次因环境未设 `CHROME_PATH` 在 `smoke:m4` 失败的原件同样保留（见 §8）。

## 1. 三态汇总

| 范围 | passed | not applicable | unverified |
|---|---|---|---|
| §2 自动化门 S1-01..S1-14（14 行） | 13 | 0 | 1（S1-13：C8 PR 闸门/终审链未在本卡运行） |
| §3 真浏览器矩阵 14 场景（行级，矩阵实跑） | 14 | 0 行（场景 10 `legacy-open` 内 14 个**子检查** N/A，单列不计入 passed） | 0 行（但 §4 列出 14 场景中 20 项「§3 措辞子断言」未由矩阵直接断言，**单列为 unverified 子项、不写成 passed**） |
| 三代 playtest（M7 契约项，新 UI） | 0 | 1（阶段 2 F34 覆盖） | 0 |

- `npm run check`（带 `CHROME_PATH`）exit 0：`Test Files 326 passed (326)` / `Tests 4022 passed (4022)` / `Duration 2819.34s`；docs:check `56 Markdown files, 55 decisions, local links, README scripts`；lint `dead-code: 0 dead, 1 allowlisted, 774 redundant-export warnings, 63 type-only unused (info)`；build 成功；`M0 headless smoke PASS`；`M4 browser smoke PASS (...)`。
- `smoke:m5` 525/525、`smoke:m6` 478/478、`smoke:m7` 566/566、`smoke:m8` 764/764、`smoke:m9` 348/348、`smoke:browser` 15 PASS + `M2 browser smoke PASS`、`smoke:m10` 汇总行 `smoke:m10 PASS 14 FAIL 0`，全部 exit 0（时间与原始输出见 [REPORT.md](../artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/REPORT.md) §2）。
- `smoke:m10` 断言 249/249 `ok:true`；截图 70 张；N/A 子检查 14（仅场景 10 `legacy-open` 的两张截图，D55 / architect 裁定 `t_41b5c416` 评论 #889）。
- 冻结/旧资产：`git diff --name-only 57fd593..HEAD -- tests/fixtures src/simulation src/workers/m9Protocol.ts tests/app docs/M9_DESIGN.md` 为空；`git ls-files 'tests/app/*' | wc -l` = 34。

## 2. §2 自动化门 S1-01..S1-14

| ID | 判据（摘要） | 三态终态 | 证据（均在 measuredHead `a9a6ea7…`） |
|---|---|---|---|
| S1-01 | 文档断链/重复/D 计数/README 脚本绿；D51–55 同步不改 D01–50 | **passed** | `logs/check.log:5`：`docs:check passed (56 Markdown files, 55 decisions, local links, README scripts)`；`logs/targeted-vitest.json`：`tools/docsInventory.test.ts` = `passed`；C0 同步后的 DECISIONS 55 行由 docs:check 计数断言 |
| S1-02 | 冻结引擎/M9 契约不回归；未改 golden/compat 字节、命令/op/query 表不变 | **passed** | `logs/targeted-vitest.json`：`unit/m9Contract.test.ts` = `passed`（属于 64 文件/648 用例全过）；`logs/check.log` 326 文件/4022 用例全过；`logs/frozen-diff.log` 0 字节（`tests/fixtures`、`src/simulation`、`src/workers/m9Protocol.ts`、`tests/app`、`docs/M9_DESIGN.md` 无 diff） |
| S1-03 | UI read 零副作用、完整 history、稳定排序、页边界/空/死者/过滤/缺档；旧 query 仍十一 | **passed** | `logs/targeted-vitest.json`：`workers/uiReadQueries.test.ts`、`workers/uiReadProperty.test.ts` = `passed`（属性测试在检查全量中同样通过，`logs/check.log:806-809`） |
| S1-04 | 单会话/单写、双击一命令、写互斥、epoch 抑制、三种数据状态、cancel 保留已提交月、dispose、目录写互斥与迟到 refresh 失效 | **passed** | `logs/targeted-vitest.json`：`ui/session.test.ts`、`ui/adapter.test.ts`、`ui/catalogActions.test.ts` = `passed`；真浏览器交叉：`report.json` 场景 12（取消保留已提交月、受控中断后数据状态无法确认禁止续写、重载恢复）、13（两真 tab 只读锁与关闭后重试）、14（worker 崩溃 → 数据状态无法确认 → 禁止续写 → 重载恢复） |
| S1-05 | 新 UI 动作原生命令参数与旧 helper 一致；相同 seed/命令序列 UI 路径与直连 M9 state hash/history checksum/event bytes 相同（≥2 seed，0/1/3 月） | **passed** | `logs/targeted-vitest.json`：`ui/adapterParity.test.ts` = `passed`（测试源码 `SEEDS = ['m10-ui-standard-1','m10-ui-standard-2']`、`MONTHS = [0,1,3]`） |
| S1-06 | 新 envelope 严格格式/engine/version/字段/base64/大小；拒绝裸旧档不调迁移；往返哈希及事件一致；fast-check；16MiB/64MiB 原界不放宽 | **passed（单测层）**；真浏览器场景 07/08 仅验证外壳字段、确认前零写、月/修订一致与 4 类拒绝（见 §4 覆盖缺口） | `logs/targeted-vitest.json`：`ui/portable.test.ts` = `passed`；`report.json` 场景 07：导出外壳 `{"format":"shinobi-ui-save","formatVersion":1,"engine":"m9","payloadEncoding":"base64","label":"往返回存档","sourceBranchLabel":"主线"}`，新 profile 预检（47.1 KiB / 48249 字节，来源分支主线），确认前无会话；场景 08 四变体（截断 JSON / 未知版本 / 旧裸档 / 篡改 payload）均拒绝 |
| S1-07 | catalog 只新档、继续排序/孤儿/空态/登记失败不删世界；prefs 失败不阻断；不扫旧库；`removeCatalogEntry` 仅删 metadata；`refreshCatalog` 失败保留旧列表并恢复只清自身 notice | **passed（单测层）**；浏览器仅覆盖 catalog 读失败/配额部分（移除确认框与重试恢复见 §4） | `logs/targeted-vitest.json`：`persistence/uiCatalog.test.ts`、`ui/catalogActions.test.ts` = `passed`；`report.json` 场景 14 catalog-fault：错误面板原文「读取存档列表失败…未写入、未改变任何数据…技术信息 CATALOG_READ_FAILED」且「创建世界仍可用」；quota 注入「保存失败三段错误 + 保留输入」 |
| S1-08 | 多入口 build/worker 相对路径有效；默认首屏不含 legacy/three/editor；记录所有 gzip 块与软预算偏差 | **passed**（软预算偏差见下） | `logs/check.log` build：`dist/index.html 0.81 kB` 只引用 `main-C-KNuOuB.js`（158.68 kB / gzip 48.37 kB）、`preload-helper-DRvfxHwN.js`（2.40 / 1.15）、`main-Dv2yvZBV.css`（20.19 / 3.74）；`dist/legacy.html 0.90 kB` 引用 `legacy-Cv7sAOSp.js`（829.57 / 217.36）；`main` 的依赖映射不含 `legacy*`/`three`/`m9View`/`m9Editor`；`smoke:m9` 仍走 `legacy.html` 348/348。**偏差**：静态入口 + CSS 在 120 KiB / 30 KiB 软预算内，但 `src/ui/main.tsx:175` boot 时动态 `import('./adapters/m9')`，其依赖块 gzip 合 ≈236.47 kB，若计入首屏超 120 KiB 软预算（与 C2B 遗留风险一致，非本卡硬门失败） |
| S1-09 | 页面/组件错误边界不影响菜单，异步错误不落未处理 promise；route/实体无效安全回退；无会话路由矩阵一致且幂等 | **passed** | `logs/targeted-vitest.json`：`ui/routes.test.ts`、`ui/errors.test.ts`、`ui/bootstrap.test.ts`、`ui/session.test.ts` = `passed`；`report.json` 场景 14 render-error：错误边界捕获 + 三段信息 + 清除后菜单恢复；场景 09：「无会话时从开始页可进入设置（hash 保持 #/game/settings）」「直接 hash 不能绕过开发者 guard（回到设置并给出原因）」 |
| S1-10 | developer 默认关闭，直接 hash 不可越 guard；原 LOG 不混正常事件；开 legacy 先关统一 worker/锁；目录刷新/重试不关 developer | **passed** | `logs/targeted-vitest.json`：`ui/developer.test.ts`、`ui/bootstrap.test.ts`、`ui/catalogActions.test.ts` = `passed`；`report.json` 场景 09（默认关 role=switch aria-checked=false、「已关闭」、导航无开发者入口、冷启动重置关、开 dev 显示风险说明后出现入口、开发者页可进）与 10（有会话时 legacy 确认、取消留会话、确认进 `/legacy.html`、退出不自动转同档、新档仍登记） |
| S1-11 | 34 个旧 app 测试均保留、无 skip/削弱；新测试名单可审计 | **passed** | `logs/targeted-vitest.json`：`tests/app` 34 文件全部 `passed`，共 310 用例；`logs/frozen-diff.log` 空（`tests/app` 相对 57fd593 无改动）；`git ls-files 'tests/app/*'` = 34；全量 326 文件/4022 用例见 `logs/check.log` |
| S1-12 | lint/typecheck/完整 check 与旧 smoke 保持绿；新增 smoke:m10 真实执行 | **passed** | `logs/check.log`（typecheck/lint/test/build/smoke:headless/smoke:m4 全绿，exit 0）；`logs/smoke-m5.log` 525/525、`smoke-m6.log` 478/478、`smoke-m7.log` 566/566、`smoke-m8.log` 764/764、`smoke-m9.log` 348/348、`smoke-browser.log` 15 PASS、`smoke-m10.log` `smoke:m10 PASS 14 FAIL 0`（均 exit 0） |
| S1-13 | exact-head 机械门绿后才终审，保护路径双授权，不以手写报告代替 | **unverified（缺项：本卡无 PR，未运行 `npm run gate:merge -- m10 <PR>`；architect 只读重跑、master-reviewer 与 Manager 签收链属 C8 checkpoint，尚未发生；本报告不代替它们）** | 本卡未运行 gate:merge；C6B 已登记 `requiredCheckIds('m10')` 14 项（本卡实测 45/45 gateV2 测试 + 直接 import 输出） |
| S1-14 | 三读门面 + view-model + 阶段 2 接入文案；浏览器 04/05/09/13/14 | **passed（单测层 + 浏览器场景 04/05/09/13/14 全过；页面内「阶段2接入」原文出现）** | `logs/targeted-vitest.json`：`ui/contract.test.ts`、`ui/reads.test.ts`、`ui/home.test.ts`、`ui/people.test.ts`、`ui/person.test.ts`、`ui/chronicle.test.ts` = `passed`；`report.json` 场景 04/05/09/13/14 = PASS；场景 04 详情原文含 `技能摘要：阶段2接入`、`关系摘要：阶段2接入`（未伪造普通玩家数据） |

## 3. §3 真浏览器矩阵（14 场景）

截图路径均为相对仓库根：`artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/screenshots/`（下称 `screenshots/`）。

| 编号/场景 | 三态终态 | 矩阵实测（[report.json](../artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/report.json)；`manifest.md` 逐项） | 截图 | 备注 |
|---|---|---|---|---|
| 01 首次开始 | **passed** | PASS；步骤 1；断言 12/12；console/pageerror/unhandled 0/0/0 | `screenshots/s1-01-menu-empty-{1280x900,390x844,768x1024}.png`（3） | 默认入口无旧诊断/LOG、空档空态非错误、继续禁因、新建/导入/设置可达；覆盖缺口见 §4 |
| 02 新建 | **passed** | PASS；步骤 4；断言 13/13；0/0/0 | `screenshots/s1-02-{new-invalid,new-ready,create-busy}-{1280x900,390x844}.png`（6） | 空 seed 禁因（`aria-describedby=new-create-reason`）→ 恢复可创建 → pending 可见 → 完成才入世界（第 0 月 · 修订 0） |
| 03 推进 | **passed** | PASS；步骤 4；断言 19/19；0/0/0 | `screenshots/s1-03-{home-before,advance-busy,home-after}-{1280x900,390x844,768x1024}.png`（9） | 第 0 月 → 第 1 月（修订 1）；busy 期间三推进控件 disabled；12 月后 `month=13 / revision=13` |
| 04 人物 | **passed** | PASS；步骤 5；断言 18/18；0/0/0 | `screenshots/s1-04-{people,person-open,people-empty}-{1280x900,390x844}.png`（6） | 列表显示中文人物信息（如 严霜 · 在世 · 年龄 23 岁 · 地点 隐叶村 · 职业 忍者 · 健康 体力 1000·精力 1000·伤势 0）；打开 `#/game/person/character_fc3a7dbed951`；空态可清筛选；详情含「阶段2接入」文案 |
| 05 正常事件 | **passed** | PASS；步骤 2；断言 16/16；0/0/0 | `screenshots/s1-05-{chronicle,chronicle-empty}-{1280x900,390x844,768x1024}.png`（6） | 编年史 rows=25 真实事件行、中文且未混调试 LOG；无匹配空态 + 重置筛选取回 rows=25；筛选栏可见「档案覆盖：自第 1 月起可查；未记录缺档范围。可查档案起点：第 1 月」 |
| 06 保存与继续 | **passed** | PASS；步骤 4；断言 19/19；0/0/0 | `screenshots/s1-06-{saved,menu-continue,reloaded}-{1280x900,390x844}.png`（6） | 保存 ack 成功 → 回开始页登记条目 → 刷新后继续回到第 1 月 · 修订 1（与保存点一致） |
| 07 新格式往返 | **passed** | PASS；步骤 4；断言 15/15；0/0/0 | `screenshots/s1-07-{import-preview,import-done}-{1280x900,390x844,768x1024}.png`（6） | 真实下载 64487 字节 `.shinobi-ui.json`；外壳 `format=shinobi-ui-save / formatVersion=1 / engine=m9 / base64`；全新 profile 预检（47.1 KiB、来源分支主线），确认前仍无会话；确认后导入第 1 月 · 修订 1 |
| 08 导入拒绝 | **passed** | PASS；步骤 6；断言 19/19；0/0/0 | `screenshots/s1-08-import-error-{1280x900,390x844}.png`（2） | 截断 JSON / 未知版本 / 旧裸档 / 篡改 payload 四变体：预检拒绝 + 三段错误 + 未替换会话/月修订不变 + 登记列表不变 + 输入可重选 |
| 09 设置与开发者 | **passed** | PASS；步骤 4；断言 27/27；0/0/0 | `screenshots/s1-09-{settings-off,developer-on}-{1280x900,390x844,768x1024}.png` + `s1-09-more-open-{390x844,768x1024}.png`（8） | 无会话可进设置（hash `#/game/settings`）；dev 默认关（role=switch aria-checked=false、「已关闭」、导航无入口）；直接 hash 被 guard 回设置并给原因；开启后出现入口与风险说明；冷启动重置关；手机「更多」sheet 可打开、Esc 关闭并回焦 |
| 10 legacy 生命周期 | **passed**（含 14 项 N/A 子检查） | PASS；步骤 4；断言 15/15；console/pageerror/unhandled 0/0/0；`notApplicableChecks=14` | `screenshots/s1-10-legacy-confirm-{1280x900,390x844}.png`、`s1-10-legacy-open-{1280x900,390x844}.png`（4） | 取消留会话（月/修订不变，仍在 `#/game/developer`）；确认进 `/legacy.html` 且旧 UI 可用（标题/文本实测）；退出回默认入口不自动转同档、新档条目仍在。`legacy-open` 实测 `pathname=/legacy.html` → 七项新壳 presentation 检查 ×2 截图 = 14 项 **not applicable（D55/裁定 t_41b5c416 #889；原始观测与失败元素保留，不计入 PASS）**：实测 `ok:false` 项 5 个（`tap-targets` 过小如 `input#seed` 420×33 / `创建世界` 75.92×35、`disabled-reasons` 缺 `aria-describedby`、`focus-visible` 1px 轮廓），均 `applicable:false`，`counts={passed:1, failed:0, notApplicable:7}`、`applicableOk=true`；第 8 项 console-errors 不豁免（0/0/0）；`legacy-confirm` 完整 A 8/8。**不表示旧 UI 达新壳标准** |
| 11 模态键盘 | **passed** | PASS；步骤 3；断言 11/11；0/0/0 | `screenshots/s1-11-dialog-focused-{1280x900,390x844}.png`（2） | 焦点进对话框首个安全操作（取消）；Tab/Shift+Tab 圈定在对话框内回绕；Esc 关闭不提交且仍在 `#/game/developer`，焦点回触发按钮 `developer-legacy-open` |
| 12 长推进取消或中断 | **passed**（staged） | PASS；步骤 3；断言 18/18；console/pageerror/unhandled **0/1/0**（白名单 `m10 staged interruption fault-injection`） | `screenshots/s1-12-{advance-cancelled,advance-interrupted}-{1280x900,390x844}.png`（4） | 120 月长推进后取消：`month=1 committed=0`，提示「已取消推进；已提交月份保留。」（非回滚/非清零）；中断段为 **staged** 强制终止 worker 的受控 fixture（三段错误 + 数据状态无法确认 + 禁止续写 + 重载重开恢复可读、不重复提交月数），**不称为 natural 死亡/中断** |
| 13 锁竞争 | **passed**（fixture） | PASS；步骤 3；断言 19/19；0/0/0 | `screenshots/s1-13-lock-conflict-{1280x900,390x844}.png`（2） | 两真 tab 共享同一 profile/世界：第二 tab 只读（推进/保存禁用并带可见原因、存档页显示只读说明且仍可导出备份）；关闭第一 tab 后重载可继续、重试恢复写、月数未变、无旧档覆盖 |
| 14 存储与渲染错误 | **passed**（fault-injection） | PASS；步骤 7；断言 28/28；console/pageerror/unhandled 0/1/0（白名单 `fault-injection` / `injected`） | `screenshots/s1-14-{catalog-warning,save-error,render-error}-{1280x900,390x844}.png`（6） | 独立 profile 注入：catalog 读失败（错误面板 `CATALOG_READ_FAILED`，非空态，创建世界仍可用）；保存配额失败（三段错误「数据未改变」+ 保留输入）；worker 崩溃（数据状态无法确认、禁止续写、重载恢复）；页面渲染错误（错误边界 + 三段信息 + 清除后菜单恢复）。**fault-injection 不用于自然可玩证据，不声称真实磁盘耗尽** |

场景 01–11 均从默认入口 `/`（新壳）自然可达；场景 12 标 `staged`、13 标 `fixture`、14 标 `fault-injection`（`report.json.tags`）。

## 4. §3 必需语义断言覆盖对照（未直接断言的子项：unverified，不计入 passed）

`smoke:m10` 的 14 个场景实跑并全部通过其录制断言（249/249），但按测试计划 §1「整行合取，子项未测不能算 passed」逐字比对 §3「必需语义断言」列，下列子项**未由真浏览器矩阵直接断言**，单列 unverified（不写成 passed；本卡 owns 不含 `tools/**`，只报不改）：

| 场景 | 未直接断言的 §3 子项 | 本轮已有证据 / 覆盖去向 |
|---|---|---|
| 01 | 四会话页直接 hash 回 menu 并给原因；`saves` 无会话不被弹回 menu | 仅单测矩阵：`tests/ui/routes.test.ts`、`bootstrap.test.ts`、`contract.test.ts`（已 passed）；浏览器仅验证设置无会话可达与 dev guard |
| 02 | schema / 原生 state hash 记录于技术工件 | `report.json` 场景 02 仅记录「第 0 月 · 修订 0」，无 schema/native hash 字段 |
| 03 | 数据变更与直连 M9 一致（浏览器内） | 仅单测 `tests/ui/adapterParity.test.ts`（seed × 0/1/3 月 state hash 等；已 passed）；浏览器只验证 month+1/revision+1 与中文摘要 |
| 04 | 人物字段与 worker 投影逐项一致（浏览器内独立比较）；关闭人物后焦点回到原链接 | 页面文本含姓名/年龄/地点/职业/健康（来自读投影）；焦点断言实测落 `H1`（`{"tag":"H1","inList":false,"isPersonLink":false}`），非原链接 |
| 05 | 按人物筛选；翻页；事件数据与 worker 一致 | 浏览器只跑月份筛选（第 9999 月）造成空态并重置；「档案覆盖…可查档案起点」文字出现但未被断言 |
| 06 | 刷新后 hash / history 与保存点一致 | 仅断言月/修订一致（`saved=第 1 月 · 修订 1 reloaded=第 1 月 · 修订 1`） |
| 07 | 导入后原生 hash / checksum / events 相等；source branch 变 main 规则明确 | 仅断言月/修订一致与预检显示来源分支=主线 |
| 08 | 原档 hash 与库记录逐哈希不变 | 行为面已断言未替换会话（月/修订不变）+ 登记列表不变 + 输入可重选；未比较存储字节/原生哈希 |
| 09 | 触控点击关闭「更多」sheet | 已断言可键盘关闭（Esc）+ 回焦与对话框可关闭性；未点击关闭按钮单独断言 |
| 10 | 确认进入 legacy 前「等待任务结束并 close/release 统一 worker/锁」 | 已断言进入前有统一会话、取消留会话、确认后 legacy 可用、退出不自动转同档；释放时序未单列断言 |
| 11 | 对话框读屏 label（aria）存在 | 已断言焦点圈定/Esc 不提交/回触发器；读屏属性未断言 |
| 12 | 真实 pauseReason（模拟层受控死亡/中断原因） | 中断段为 staged 强制终止 worker（`WORKER_FAILED` + 数据状态无法确认），无模拟层 pauseReason |
| 13 | 旧 tab 迟到响应不覆盖新档 | 仅单测 `tests/ui/session.test.ts` 等覆盖；矩阵只验证两真 tab 只读锁与关闭后重试 |
| 14 | catalog 读失败后的重试恢复（旧列表保留、developer 不变、仅清 `CATALOG_READ_FAILED`）；移除列表项确认框（取消/确认成功/失败保留） | 仅单测 `tests/ui/catalogActions.test.ts`、`menu.test.ts`、`saves.test.ts` 覆盖；浏览器只验证错误面板、新建仍可用、配额、崩溃、渲染错误 |

## 5. 三代 playtest（M7 里程碑契约项，新 UI）

- 状态：**not applicable（阶段 2 F34 覆盖）**。
- 原因：阶段 1 新 UI 只允许从 0 月标准世界开始（`docs/M10_UI_UNIFY.md` §5.2 `new` 行：「阶段1固定month0/标准；2历史创建进度可取消」；D52 阶段 1 仅开放「标准与传承」档）；历史起点（60/120/180/240 月）、年代与三代传承在 F34 属阶段 2（§5.2 `new` 行与 §9 P2-4 卡）。本轮未在新 UI 构造历史起点或同世界三代；`smoke:m10` 场景 12 的受控中断为 staged worker 故障 fixture，**不是**自然死亡/继任，未冒充 natural。未执行额外 1 小时自然推进（阶段 1 无历史起点/年代控制，M7 既有结论为标准寿命下公开 UI 无死亡/继任触发）。M7 的 `docs/M7_PLAYTEST.md` 历史 unverified 不因本轮而关闭。

## 6. 最小交付闭环（测试计划 §3）

**新游戏**（02）→ **一月**（03）→ **人物 / 正常事件**（04 / 05）→ **保存**（06）→ **刷新继续**（06）→ **导出**（07）→ **新 profile 导入**（07）→ **开发者切换**（09）：每一步都有真浏览器断言与截图（动作层面 passed）。逐项「与直连/原生哈希/翻页等」子断言缺口见 §4，不计为 passed。

## 7. 未验证 / N/A 汇总

- **not applicable**：场景 10 `legacy-open` 七项新壳 presentation 检查 ×2 截图 = 14 项子检查（D55 / 裁定 `t_41b5c416` #889，不计入 PASS）；三代 playtest（阶段 2 F34）。
- **unverified（行级）**：S1-13（`gate:merge -- m10 <PR>`、architect 只读重跑、master-reviewer、Manager 链属 C8）。
- **unverified（§3 子断言）**：§4 表 14 行所列子项。
- **unverified（环境/能力）**（与 `report.json.unverified` 一致）：Safari / Firefox 与读屏软件；离线缓存与 Service Worker；真实手机触摸与低内存峰值（390×844 为桌面视口模拟）；长档（多月/大历史）渲染性能与加载时间 / worker 体积 / gzip 预算未在矩阵断言；首屏动态 adapter 块 gzip 软预算偏差（§2 S1-08）；70 张截图未做人眼/视觉模型逐张目视复核（本卡运行环境无该工具；仅由共同断言 A 量化断言）。

## 8. 环境与命令

| 项 | 值 |
|---|---|
| measuredHead | `a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4` |
| UTC 窗口 | 2026-12-27 05:26 → 07:19（首次 check attempt1 05:26:17–06:14:22 exit 1；正式 check 06:14:41–07:02:47 exit 0；smokes 07:06–07:19） |
| OS / Node / npm | macOS 27.2.1（26B131）/ Darwin 27.2.0 arm64 / Apple M4 / 24 GiB；Node `v26.15.1`；npm `12.2.2` |
| 浏览器 | Brave `/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`，`playwright-core 1.65.1`，headless |
| 视口 / 种子 | 1280×900、390×844、768×1024（01/03/05/07/09）；seed `m10-ui-standard-1` |
| 命令清单 | 见 [REPORT.md](../artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/REPORT.md) §2（每条含 UTC 起止、exit、摘要原文；原始输出 `logs/`） |
| 失败原件 | `logs/check-attempt1-no-CHROME_PATH.log`：`smoke:m4` 报 `Chrome or Edge was not found; set CHROME_PATH to its executable.`（环境变量未设）；带 `CHROME_PATH` 重跑 attempt2 全绿，未把失败写成 passed |

## 9. Delta 重跑（M10-C7-DELTA-R3）

Date: **2026-12-28（UTC）** · Card: `t_a35ba83e`（M10-C7-DELTA-R3，coder）· 当前证据目录：`artifacts/m10-stage1-delta/0a8cf9ab/`（[REPORT.md](../artifacts/m10-stage1-delta/0a8cf9ab/REPORT.md)、[logs/env.txt](../artifacts/m10-stage1-delta/0a8cf9ab/logs/env.txt)、[logs/commands.tsv](../artifacts/m10-stage1-delta/0a8cf9ab/logs/commands.tsv)、[smoke/report.json](../artifacts/m10-stage1-delta/0a8cf9ab/smoke/report.json)、[smoke/manifest.md](../artifacts/m10-stage1-delta/0a8cf9ab/smoke/manifest.md)、`smoke/screenshots/`）

本节不改变上文 §1–§8 在 measuredHead `a9a6ea74…` 上的记录；它记录新代码 head（H3）上的 delta 重跑。旧失败证据目录 `artifacts/m10-stage1-delta/fdc146a5/`（旧 H）与 `artifacts/m10-stage1-delta/eeed397c/`（H2）**原样保留未动**（见 §9.4）。

### 9.1 H / E / N 映射（H = H3）

| 符号 | 值 | 说明 |
|---|---|---|
| **H** | `0a8cf9aba11094acf31b059be245cbd368c823db` | 被测代码 head（**H3** = `wt/m10-integration` head，`Merge M10-SMOKE-FIX-14`；父提交 `eeed397c…` + `eea45a4f…`；已 push） |
| **E** | `1e1c6e134e47aab73a8c9565721b58b81f66b986` | 本卡证据提交 sha（= `git rev-parse HEAD` after the evidence commit；随后仅有一次回填提交把本 sha 写入本行/证据 `REPORT.md`，不改证据原件） |
| **N** | **待 M10-C7-DELTA-INT 回填** | PR #23 合入后 `wt/m10-integration` 的最终承载 head |

沿革（H → H2 → H3）：R1 首次执行的被测 head 是旧 H = `fdc146a5a0318eaff4cdd3166cecaf1eb2a99ecb`，该轮 `smoke:m10` 为 `PASS 13 FAIL 1`（场景 02「空 seed 时创建禁用并显示可见原因（aria-describedby）」时序竞态，证据留在 `artifacts/m10-stage1-delta/fdc146a5/`）；M10-SMOKE-FIX-02（coder `t_adc1765d` → reviewer `t_73c5821b` APPROVE → INT `t_256bf830`，reviewed_commit `274bba9315542f2e330322758056cf4175552ebb`）`--no-ff` 合入得 H2 = `eeed397c…`，R2 在 H2 重跑，`smoke:m10` 仍 `PASS 13 FAIL 1`（场景 14「渲染错误清除后菜单恢复可用」时序竞态，证据留在 `artifacts/m10-stage1-delta/eeed397c/`）。随后 M10-SMOKE-FIX-14（coder `t_63935109` → reviewer `t_7ab353b5` APPROVE → INT `t_97fdb5a5`，reviewed_commit `eea45a4fe0307f7a50dec801af77ef14647817b5`）`--no-ff` 合入 `wt/m10-integration`，得新 head **H3 = `0a8cf9aba11094acf31b059be245cbd368c823db`**（已 push，ls-remote 回读一致）。本卡 `t_a35ba83e` 以 H3 重跑 delta 证据（新目录 `artifacts/m10-stage1-delta/0a8cf9ab/`），旧 H/H2 失败原件原样保留；本节 H/E/N 以 H3 为准。

`git diff --name-status eeed397cdeafd241fd995c096c649321f44649e6 0a8cf9aba11094acf31b059be245cbd368c823db` 实测（H3 相对 H2 恰 2 个工具/测试文件，场景 14 等待策略修复）：

```text
M	tests/tools/m10BrowserSmoke.test.ts
M	tools/m10-browser-smoke.mts
```

同一区间 `git diff --name-only eeed397cdeafd241fd995c096c649321f44649e6 0a8cf9aba11094acf31b059be245cbd368c823db -- src public vite.config.ts package.json` 输出为**空**（无 `src/**` 产品/构建/依赖改动）。

从 H3 到 E 只有证据/文档文件变化：`git diff --name-status H3 E` 实测共 235 行 = 234 个 `A` + 1 个 `M`，全在 `artifacts/m10-stage1-delta/**` 与 `docs/M10_QA_REPORT.md` 之内 —— 其中本轮（R3）新增 `artifacts/m10-stage1-delta/0a8cf9ab/**` 80 个 `A` + `docs/M10_QA_REPORT.md` `M`（下列清单），另将 R1/R2 旧证据目录 `artifacts/m10-stage1-delta/fdc146a5/**`（74 个 `A`）与 `artifacts/m10-stage1-delta/eeed397c/**`（80 个 `A`）在 H3 之上原样重放（旧目录逐字节未改：`git diff --name-status fbe718a502a8bd1ec60d3204cb98d3b00f816c6d -- artifacts/m10-stage1-delta/fdc146a5 artifacts/m10-stage1-delta/eeed397c` 为空，`fbe718a` = R2 分支末提交）。

本轮（R3）新增证据/文档文件清单（80 个 `A` + 1 个 `M`）：

```text
A	artifacts/m10-stage1-delta/0a8cf9ab/REPORT.md
A	artifacts/m10-stage1-delta/0a8cf9ab/logs/check.log
A	artifacts/m10-stage1-delta/0a8cf9ab/logs/check.log.cmd
A	artifacts/m10-stage1-delta/0a8cf9ab/logs/commands.tsv
A	artifacts/m10-stage1-delta/0a8cf9ab/logs/env.txt
A	artifacts/m10-stage1-delta/0a8cf9ab/logs/smoke-m10.log
A	artifacts/m10-stage1-delta/0a8cf9ab/logs/smoke-m10.log.cmd
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/manifest.json
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/manifest.md
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/report.json
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-01-menu-empty-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-01-menu-empty-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-01-menu-empty-768x1024.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-02-create-busy-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-02-create-busy-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-02-new-invalid-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-02-new-invalid-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-02-new-ready-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-02-new-ready-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-03-advance-busy-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-03-advance-busy-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-03-advance-busy-768x1024.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-03-home-after-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-03-home-after-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-03-home-after-768x1024.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-03-home-before-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-03-home-before-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-03-home-before-768x1024.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-04-people-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-04-people-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-04-people-empty-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-04-people-empty-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-04-person-open-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-04-person-open-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-05-chronicle-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-05-chronicle-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-05-chronicle-768x1024.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-05-chronicle-empty-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-05-chronicle-empty-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-05-chronicle-empty-768x1024.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-06-menu-continue-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-06-menu-continue-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-06-reloaded-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-06-reloaded-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-06-saved-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-06-saved-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-07-import-done-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-07-import-done-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-07-import-done-768x1024.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-07-import-preview-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-07-import-preview-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-07-import-preview-768x1024.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-08-import-error-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-08-import-error-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-09-developer-on-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-09-developer-on-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-09-developer-on-768x1024.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-09-more-open-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-09-more-open-768x1024.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-09-settings-off-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-09-settings-off-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-09-settings-off-768x1024.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-10-legacy-confirm-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-10-legacy-confirm-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-10-legacy-open-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-10-legacy-open-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-11-dialog-focused-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-11-dialog-focused-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-12-advance-cancelled-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-12-advance-cancelled-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-12-advance-interrupted-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-12-advance-interrupted-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-13-lock-conflict-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-13-lock-conflict-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-14-catalog-warning-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-14-catalog-warning-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-14-render-error-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-14-render-error-390x844.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-14-save-error-1280x900.png
A	artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/s1-14-save-error-390x844.png
M	docs/M10_QA_REPORT.md
```

其中没有 `src/**`、`public/**`、`vite.config.ts`、`package.json`、`tests/**`、`tools/**`、`.github/**`、`DECISIONS.md`、`docs/M10_PLAYTEST.md`、`docs/M10_TEST_PLAN.md`、`TESTING.md`。因此被测代码树 == 最终承载 head 的代码树（除非 M10-C7-DELTA-INT 卡另有说明；N 仍待 INT 回填）。

运行时的分支 HEAD 是 `abe55977b5a153380184b185d94165cf6cee0f6a`（在 H3 之上携带 R1/R2 旧证据 + 回填 4 个历史提交）：`git diff --name-status H3 abe5597` 只含 `artifacts/m10-stage1-delta/fdc146a5/**`、`artifacts/m10-stage1-delta/eeed397c/**`（A）与 `docs/M10_QA_REPORT.md`（M）；`git diff --name-only H3 abe5597 -- src tests tools public vite.config.ts package.json .github DECISIONS.md TESTING.md` 为空（`logs/env.txt` 的 `diff_H3_to_HEAD_code_paths:` 段为空），故实测运行面就是 H3 的代码树。

### 9.1.1 历史轮次（R1 旧 H / R2 H2）记录保留

以下为 R1（旧 H `fdc146a5`）与 R2（H2 `eeed397c`）轮次在本分支保留的历史映射与 diff 原件，未改写。

`git diff --name-status fdc146a5a0318eaff4cdd3166cecaf1eb2a99ecb eeed397cdeafd241fd995c096c649321f44649e6` 实测（H2 相对旧 H 恰 2 个工具/测试文件）：

```text
M	tests/tools/m10BrowserSmoke.test.ts
M	tools/m10-browser-smoke.mts
```

同一区间 `git diff --name-only fdc146a5a0318eaff4cdd3166cecaf1eb2a99ecb eeed397cdeafd241fd995c096c649321f44649e6 -- src public vite.config.ts package.json` 输出为**空**（无 `src/**` 产品/构建/依赖改动）。

R2 轮从 H2 到其证据提交 `17db6a2` 只有证据/文档文件变化：`git diff --name-status eeed397c 17db6a2`（实测，含 R1 旧证据 `fdc146a5/**` 的重放 + R2 证据 `eeed397c/**` + `docs/M10_QA_REPORT.md`）：

```text
A	artifacts/m10-stage1-delta/eeed397c/REPORT.md
A	artifacts/m10-stage1-delta/eeed397c/logs/check.log
A	artifacts/m10-stage1-delta/eeed397c/logs/check.log.cmd
A	artifacts/m10-stage1-delta/eeed397c/logs/commands.tsv
A	artifacts/m10-stage1-delta/eeed397c/logs/env.txt
A	artifacts/m10-stage1-delta/eeed397c/logs/smoke-m10.log
A	artifacts/m10-stage1-delta/eeed397c/logs/smoke-m10.log.cmd
A	artifacts/m10-stage1-delta/eeed397c/smoke/manifest.json
A	artifacts/m10-stage1-delta/eeed397c/smoke/manifest.md
A	artifacts/m10-stage1-delta/eeed397c/smoke/report.json
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-01-menu-empty-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-01-menu-empty-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-01-menu-empty-768x1024.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-02-create-busy-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-02-create-busy-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-02-new-invalid-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-02-new-invalid-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-02-new-ready-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-02-new-ready-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-03-advance-busy-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-03-advance-busy-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-03-advance-busy-768x1024.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-03-home-after-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-03-home-after-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-03-home-after-768x1024.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-03-home-before-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-03-home-before-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-03-home-before-768x1024.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-04-people-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-04-people-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-04-people-empty-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-04-people-empty-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-04-person-open-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-04-person-open-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-05-chronicle-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-05-chronicle-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-05-chronicle-768x1024.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-05-chronicle-empty-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-05-chronicle-empty-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-05-chronicle-empty-768x1024.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-06-menu-continue-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-06-menu-continue-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-06-reloaded-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-06-reloaded-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-06-saved-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-06-saved-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-07-import-done-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-07-import-done-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-07-import-done-768x1024.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-07-import-preview-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-07-import-preview-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-07-import-preview-768x1024.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-08-import-error-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-08-import-error-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-09-developer-on-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-09-developer-on-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-09-developer-on-768x1024.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-09-more-open-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-09-more-open-768x1024.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-09-settings-off-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-09-settings-off-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-09-settings-off-768x1024.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-10-legacy-confirm-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-10-legacy-confirm-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-10-legacy-open-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-10-legacy-open-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-11-dialog-focused-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-11-dialog-focused-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-12-advance-cancelled-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-12-advance-cancelled-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-12-advance-interrupted-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-12-advance-interrupted-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-13-lock-conflict-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-13-lock-conflict-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-14-catalog-warning-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-14-catalog-warning-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-14-render-error-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-14-render-error-390x844.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-14-save-error-1280x900.png
A	artifacts/m10-stage1-delta/eeed397c/smoke/screenshots/s1-14-save-error-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/REPORT.md
A	artifacts/m10-stage1-delta/fdc146a5/logs/check.log
A	artifacts/m10-stage1-delta/fdc146a5/logs/commands.tsv
A	artifacts/m10-stage1-delta/fdc146a5/logs/env.txt
A	artifacts/m10-stage1-delta/fdc146a5/logs/smoke-m10.log
A	artifacts/m10-stage1-delta/fdc146a5/smoke/manifest.json
A	artifacts/m10-stage1-delta/fdc146a5/smoke/manifest.md
A	artifacts/m10-stage1-delta/fdc146a5/smoke/report.json
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-01-menu-empty-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-01-menu-empty-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-01-menu-empty-768x1024.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-02-failed-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-02-failed-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-03-advance-busy-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-03-advance-busy-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-03-advance-busy-768x1024.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-03-home-after-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-03-home-after-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-03-home-after-768x1024.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-03-home-before-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-03-home-before-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-03-home-before-768x1024.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-04-people-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-04-people-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-04-people-empty-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-04-people-empty-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-04-person-open-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-04-person-open-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-05-chronicle-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-05-chronicle-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-05-chronicle-768x1024.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-05-chronicle-empty-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-05-chronicle-empty-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-05-chronicle-empty-768x1024.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-06-menu-continue-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-06-menu-continue-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-06-reloaded-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-06-reloaded-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-06-saved-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-06-saved-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-07-import-done-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-07-import-done-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-07-import-done-768x1024.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-07-import-preview-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-07-import-preview-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-07-import-preview-768x1024.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-08-import-error-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-08-import-error-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-09-developer-on-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-09-developer-on-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-09-developer-on-768x1024.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-09-more-open-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-09-more-open-768x1024.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-09-settings-off-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-09-settings-off-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-09-settings-off-768x1024.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-10-legacy-confirm-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-10-legacy-confirm-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-10-legacy-open-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-10-legacy-open-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-11-dialog-focused-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-11-dialog-focused-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-12-advance-cancelled-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-12-advance-cancelled-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-12-advance-interrupted-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-12-advance-interrupted-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-13-lock-conflict-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-13-lock-conflict-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-14-catalog-warning-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-14-catalog-warning-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-14-render-error-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-14-render-error-390x844.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-14-save-error-1280x900.png
A	artifacts/m10-stage1-delta/fdc146a5/smoke/screenshots/s1-14-save-error-390x844.png
M	docs/M10_QA_REPORT.md
```

其中没有 `src/**`、`public/**`、`vite.config.ts`、`package.json`、`tests/**`、`tools/**`、`.github/**`、`DECISIONS.md`、`docs/M10_PLAYTEST.md`、`docs/M10_TEST_PLAN.md`、`TESTING.md`。R2 轮运行时分支 HEAD 是 `4144aeae7703b0daccffec32e270757a6241e7ae`（在 H2 之上携带旧 H 证据 + 回填两次提交）：`git diff --name-status H2 4144aea` 只含 `artifacts/m10-stage1-delta/fdc146a5/**`（A）与 `docs/M10_QA_REPORT.md`（M）；`git diff --name-only H2 4144aea -- src tests tools public vite.config.ts package.json .github DECISIONS.md` 为空（其 `logs/env.txt` 的 `diff_H2_to_HEAD_code_paths:` 段为空），故 R2 实测运行面就是 H2 的代码树。

### 9.2 a9a6ea74 → H3 的代码/测试/工具 delta（runnable-face 等价）

`git diff --name-status a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4 0a8cf9aba11094acf31b059be245cbd368c823db` 实测，排除 `artifacts/**` 与 `docs/**`，为 **12 个文件**（与 R2 在 H2 实测的清单相同；卡面背景写「恰好 14 个」为计数误差）：

- Q2/Q3 + smoke 修复（4 个）：`tools/chrome-path.d.mts`、`tools/chrome-path.mjs`、`tools/m10-browser-smoke.mts`、`tests/tools/m10BrowserSmoke.test.ts`
- m9/m10 登记同步（8 个）：`tools/v2-gate.ts`、`tests/tools/gateV2.test.ts`、`tests/tools/ciMilestone.test.ts`、`tests/tools/evidenceManifest.test.ts`、`tests/tools/evidenceManifestCli.test.ts`、`tests/tools/mergeGate.test.ts`、`tests/tools/mergeGateCli.test.ts`、`TESTING.md`
- 同区间另有证据/文档：`docs/M10_QA_REPORT.md`、`docs/M10_PLAYTEST.md`、`docs/M10_TEST_PLAN.md`（docs 路径不计入上述 12 个）、`artifacts/m10-stage1/a9a6ea74…/**`。`package.json` 的 `smoke:m10` 脚本在 a9a6ea74 之前已存在，不在本 delta 内。

**runnable-face 等价依据**：`git diff --name-only a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4 0a8cf9aba11094acf31b059be245cbd368c823db -- src public vite.config.ts package.json` 实测输出为**空**（无产品代码 / 构建配置 / 依赖变更）。12 个文件全部只影响工具、测试或文档：

- `tools/chrome-path.{mjs,d.mts}`：共享浏览器候选路径解析（`findBrowser(env, pathExists)`）与导出签名，仅影响 smoke 工具如何定位浏览器。
- `tools/m10-browser-smoke.mts`：smoke 工具的等待/断言（场景 05 编年史事件 settle 轮询、场景 02 空 seed 创建按钮重读轮询、场景 14 渲染错误清除后菜单恢复的有界轮询 100ms×≤50，以及等待 helper；断言谓词不变）。
- `tests/tools/*`：工具与闸门测试（m10 smoke 等待策略与场景 14 属性测试、gate/evidence/merge 登记同步测试）。
- `tools/v2-gate.ts`：里程碑登记表（m9/m10 行与 label）。
- `TESTING.md`：文档。

H2 → H3（`git diff --name-status eeed397c 0a8cf9ab`）也只触及 `tools/m10-browser-smoke.mts` 与 `tests/tools/m10BrowserSmoke.test.ts` 两个文件（无 `src/**`）。故本次 delta 不改变 `src/**` 产品运行时行为。

### 9.3 真实运行结果（H3，PASS 14 FAIL 0）

[logs/commands.tsv](../artifacts/m10-stage1-delta/0a8cf9ab/logs/commands.tsv)（UTC 起止 + exit），完整原始输出在同目录 `logs/`（`check.log` 935 行、`smoke-m10.log` 406 行）：

| name | start (UTC) | end (UTC) | exit | command |
|---|---|---|---|---|
| check | 2026-12-28T00:33:19Z | 2026-12-28T01:21:15Z | **0** | `CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run check` |
| smoke:m10 | 2026-12-28T01:21:32Z | 2026-12-28T01:23:20Z | **0** | `CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run smoke:m10 -- --out artifacts/m10-stage1-delta/0a8cf9ab/smoke` |
| docs:check | 见 `logs/commands.tsv` | 见 `logs/commands.tsv` | **0** | `npm run docs:check`（本卡 docs/证据写成后运行；回填提交后在最终文本上再跑一次，同样 exit 0） |

- `check`（[logs/check.log](../artifacts/m10-stage1-delta/0a8cf9ab/logs/check.log)）exit 0，关键行原文：`docs:check passed (58 Markdown files, 55 decisions, local links, README scripts)`；`Test Files  326 passed (326)`；`Tests  4042 passed (4042)`；`Duration  2810.60s (tests 99%, import 1%)`；`dead-code: 0 dead, 1 allowlisted, 774 redundant-export warnings, 63 type-only unused (info)`；`✓ built in 589ms`；`M0 headless smoke PASS`；`M4 browser smoke PASS (fresh duel and natural 2v2; staged portable duel/3v3 fixtures; imported 3v3 reopened)`。与 a9a6ea74 的差异：Markdown 58 vs 56（证据包 `REPORT.md`/`manifest.md` 已进树）；Tests 4042 vs 4022（delta 内 `tests/tools/*` 新增用例，含 SMOKE-FIX-02 与 SMOKE-FIX-14 的等待策略/属性测试；H2 上为 4039、旧 H 上为 4036）；文件数同为 326；`check` 脚本本身未改。
- `smoke:m10`（[logs/smoke-m10.log](../artifacts/m10-stage1-delta/0a8cf9ab/logs/smoke-m10.log)）**exit 0**，正式全量执行全部 **14 个场景**（未用 `--only`），汇总行原文 `smoke:m10 PASS 14 FAIL 0`；`report.json.summary = {pass:14, fail:0, total:14, notApplicableChecks:14}`（[smoke/report.json](../artifacts/m10-stage1-delta/0a8cf9ab/smoke/report.json)、`smoke/manifest.json` 为其逐字节副本、[smoke/manifest.md](../artifacts/m10-stage1-delta/0a8cf9ab/smoke/manifest.md)）。断言合计 249 条、**249/249 `ok:true`**（每场景 12/13/19/18/16/19/15/19/27/15/11/18/19/28，与 a9a6ea74 同数）。
- 场景 14 断言 `14 渲染错误清除后菜单恢复可用`（`restoredMenu.includes('冒烟世界')`）本次 **PASS**（H3 的 M10-SMOKE-FIX-14 有界轮询生效）；场景 02 断言 `02 空 seed 时创建禁用并显示可见原因（aria-describedby）` 亦 **PASS**（H2 的 M10-SMOKE-FIX-02 修复保持）。其余 01–13 全 PASS。
- 截图 70 张（与 a9a6ea74 同数），路径均为相对仓库根：`artifacts/m10-stage1-delta/0a8cf9ab/smoke/screenshots/`。场景 14 覆盖 `s1-14-catalog-warning-{1280x900,390x844}.png`、`s1-14-save-error-{1280x900,390x844}.png`、`s1-14-render-error-{1280x900,390x844}.png`；场景 02 覆盖 `s1-02-{new-invalid,new-ready,create-busy}-{1280x900,390x844}.png`（6 张）。图未人工修改。
- 场景 10 `legacy-open` 的 14 项 N/A 子检查保持 `notApplicableChecks=14`（D55 / 裁定 `t_41b5c416` #889），未升级为 passed。

### 9.4 旧 H2（eeed397c）与旧 H（fdc146a5）失败记录保留说明

两轮失败原件均**原样保留、未删除、未改写**（`git diff --name-status H3 HEAD -- artifacts/m10-stage1-delta/fdc146a5 artifacts/m10-stage1-delta/eeed397c artifacts/m10-stage1/` 为空已核对）。

- **H2 = `eeed397c…`（R2，证据 `artifacts/m10-stage1-delta/eeed397c/`）**：`check` exit 0（`Test Files  326 passed (326)`、`Tests  4039 passed (4039)`、`Duration  2821.21s`）；`smoke:m10` **exit 1**，汇总行原文 `smoke:m10 PASS 13 FAIL 1`，`report.json.summary = {pass:13, fail:1, total:14, notApplicableChecks:14}`，14 场景全跑、断言 248/249 `ok:true`。失败场景：**14 存储与渲染错误**（`fault-injection`），断言 `14 渲染错误清除后菜单恢复可用` FAIL（场景 14 断言 27/28、步骤 7/7、`result:"fail"`）。该断言当时在 `tools/m10-browser-smoke.mts:3319` 为 `restoredMenu.includes('冒烟世界')`，即清除 render-error 注入后重载并等落地页后立即读取 `document.body.innerText`；实测正文为「还没有已登记的存档，请先新建或导入世界。」（catalog 条目尚未加载完成时读取）。原文见 R2 [logs/smoke-m10.log:400](../artifacts/m10-stage1-delta/eeed397c/logs/smoke-m10.log)。诊断性 `--only 14` 单跑一次通过（exit 0，输出留 scratch，未写入正式证据目录）；判定为 smoke 工具缺少等待/轮询的时序竞态，不是 `src/**` 产品回归；该轮未改 `tools/**`，保留 FAIL 1。随后 M10-SMOKE-FIX-14 合入 H3（见 §9.1 沿革）。该目录 70 张截图与全部日志/报告保留未改。
- **旧 H = `fdc146a5…`（R1，证据 `artifacts/m10-stage1-delta/fdc146a5/`）**：`check` exit 0（`Tests 4036 passed`）、`smoke:m10` **exit 1**（`PASS 13 FAIL 1`，场景 02 空 seed 断言时序竞态，66 张截图），其原始日志/报告/截图原样保留，不因 H2/H3 重跑而删除或改写。

### 9.5 未升级项与待终审

本轮 H3 delta 重跑**不**把以下任一项升级为 passed：S1-13（仍 unverified：C8 PR 闸门/architect 只读重跑/master-reviewer/Manager 未发生）、§3 的 20 项措辞子断言（仍 unverified 子项，见 §4）、三代 playtest（仍 not applicable，阶段 2 F34 覆盖）。H3 上 `smoke:m10` 正式证据为 PASS 14 FAIL 0（249/249 断言、`notApplicableChecks=14` 仍为 N/A 不计 passed）；旧 R1/R2 的 FAIL 1 记录保留不改、不覆盖为通过。阶段 1 验收内容仍待终审；本卡不写批准行、不代表 checkpoint PASS。原证据 `artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/` 保持完全未动。
