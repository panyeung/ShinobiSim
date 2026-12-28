# M10 阶段 1 真浏览器 Playtest 实测记录

Date: **2026-12-27（UTC）** · Card: `t_1905b3ce`（M10-C7，coder）· measuredHead: `a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4`（分支 `wt/t_1905b3ce`；base `wt/m10-integration` @ 同 sha）
证据目录：`artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/`（`report.json`、`manifest.md`、`REPORT.md`、`logs/`、`screenshots/` 70 PNG）。三态终态见 [M10_QA_REPORT.md](M10_QA_REPORT.md)，计划追加节见 [M10_TEST_PLAN.md](M10_TEST_PLAN.md)。

本文件是**实测记录**：只写本轮在 measuredHead 上真实观察到的东西。矩阵工具 `tools/m10-browser-smoke.mts` 的 14 场景 249 条断言全部 `ok:true`、汇总行 `smoke:m10 PASS 14 FAIL 0`；但「工具断言全过」不等于「§3 每条措辞子断言都被直接断言」，未直接断言的子项在 §6 与 [M10_QA_REPORT.md](M10_QA_REPORT.md) §4 单列，不混写成 passed。

## 1. 环境与可复现命令

| 项 | 实测值 |
|---|---|
| 主机 / OS | macOS 27.2.1（Build 26B131），Darwin 27.2.0 arm64，Apple M4，24 GiB RAM |
| Node / npm | `v26.15.1` / `12.2.2` |
| 浏览器 | Brave `/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`，经 `playwright-core 1.65.1` CDP 驱动，headless |
| CHROME_PATH | 初始 shell 未设置（`smoke:m4` 因此失败一次，见 §2）；随后所有浏览器命令显式 `CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"` |
| 视口 | 1280×900、390×844（全部截图点）；768×1024（01/03/05/07/09） |
| 种子 | `m10-ui-standard-1` |
| engine / scope / branch | 玩法 `m9`（能力标签「标准与传承」）；实测世界作用域 `m9/world_cad2917aadfc/main`；分支 `main` |
| 预览 / 构建 | 每次 `npm run smoke:m10` 内置 `npm run build`（`tsc --noEmit` + `vite build`，`✓ built in 659ms` 量级）并临时起 `vite preview --host 127.0.0.1 --port <freePort> --strictPort --bypass-lock`；默认入口 `/`（新壳），旧入口 `legacy.html` 保留 |
| 复现命令（按本轮顺序） | `CHROME_PATH=/Applications/Brave\ Browser.app/Contents/MacOS/Brave\ Browser npm run check` → `npx vitest run tests/tools/docsInventory.test.ts tests/tools/m10BrowserSmoke.test.ts tests/unit/m9Contract.test.ts tests/workers/uiReadQueries.test.ts tests/workers/uiReadProperty.test.ts tests/ui tests/persistence/uiCatalog.test.ts tests/app --maxWorkers=1` → `CHROME_PATH=… npm run smoke:m5` / `smoke:m6` / `smoke:m7` / `smoke:m8` / `smoke:m9` / `smoke:browser` / `smoke:m10 -- --out artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4` |
| 原始输出 | `logs/check.log`、`logs/smoke-m5.log` … `logs/smoke-m10.log`、`logs/commands.tsv`（UTC 起止 + exit）；摘要见 [REPORT.md](../artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/REPORT.md) §2 |

## 2. 程序（实际执行顺序与真实结果）

1. 复位到 `wt/m10-integration` 最新 HEAD `a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4`（`git reset --hard` 被本环境审批拦截，改用 `git merge --ff-only <sha>`，结果同一 HEAD；worktree 干净）。
2. 闸门实测：`npx vitest run tests/tools/gateV2.test.ts --maxWorkers=1` → `Test Files 1 passed (1)` / `Tests 45 passed (45)`；`grep -n "'m10'" tools/v2-gate.ts` 与直接 `import('./tools/v2-gate.ts').requiredCheckIds('m10')` → 14 项：`docs:check,typecheck,lint,test,build,smoke:headless,smoke:m4,smoke:m5,smoke:m6,smoke:m7,smoke:m8,smoke:m9,smoke:m10,smoke:browser`。
3. 冻结核对：`git diff --name-only 57fd593..HEAD -- tests/fixtures src/simulation src/workers/m9Protocol.ts tests/app docs/M9_DESIGN.md` → **空**；`git ls-files 'tests/app/*' | wc -l` → **34**；`git diff --name-only 57fd593..HEAD` → 114 文件；`git diff --stat 57fd593..HEAD` → `114 files changed, 31268 insertions(+), 40 deletions(-)`。
4. `npm run check` **第一次（未设 CHROME_PATH）**：docs:check / typecheck / lint / test（326 文件 4022 用例 2832.62s）/ build / smoke:headless 均通过，**最后 `smoke:m4` 失败**：`Error: Chrome or Edge was not found; set CHROME_PATH to its executable.` exit 1。判定为环境问题（测试计划 §1 本机约定 `CHROME_PATH=Brave`），原件存 `logs/check-attempt1-no-CHROME_PATH.log`，未改成通过。
5. `CHROME_PATH=… npm run check` **第二次**：exit 0。docs:check `56 Markdown files, 55 decisions, local links, README scripts`；tests `326 passed (326)` / `4022 passed (4022)` / `2819.34s`；build `✓ built in 659ms`；`M0 headless smoke PASS`；`smoke:m4` 六条 PASS（自然 2v2 小队 UI 到 `m4-natural-squad-ui-1798354959291`）。
6. 定向 vitest（64 文件）：`Test Files 64 passed (64)` / `Tests 648 passed (648)`（`--reporter=json` 逐文件结果 `logs/targeted-vitest.json`；`tests/app` 34 文件 310 用例全过）。
7. `smoke:m5` exit 0（525/525）；`smoke:m6` exit 0（478/478，11 步）；`smoke:m7` exit 0（566/566，13 步）；`smoke:m8` exit 0（764/764，14 步）；`smoke:m9` exit 0（348/348，11 步）；`smoke:browser` exit 0（15 条 PASS + `M2 browser smoke PASS`）。
8. `npm run smoke:m10 -- --out artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4`：exit 0，`smoke:m10 PASS 14 FAIL 0`，`report.json.summary = {pass:14, fail:0, total:14, notApplicableChecks:14}`；生成 70 张截图与 `report.json`/`manifest.md`。
9. `smoke:m4..m9` 运行写出的默认目录产物（`artifacts/m4..m9-playtest-*`）不在本卡 owns，运行后清理，未提交（日志保留在 `logs/`）。

## 3. 逐步实测（14 场景真实观察）

截图路径相对仓库根：`artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/screenshots/`。

| 场景 | 真实操作与页面观察（report.json 原文摘要） | 断言 | 截图 |
|---|---|---|---|
| 01 首次开始 | 默认入口标题「开始」；无档空态「还没有已登记的存档，请先新建或导入世界。」非错误；继续按钮禁用并带可见原因；新建世界可用；导入文件控件存在；设置入口指向设置页；无旧诊断/LOG | 12/12 | `s1-01-menu-empty-{1280x900,390x844,768x1024}.png` |
| 02 新建 | 清空 seed → 创建禁用，`aria-describedby="new-create-reason"` 文案「请填写世界种子（1..128 个字符）。」→ 恢复 `m10-ui-standard-1` 可创建 → 点击后 pending「正在创建世界，请稍候…」可见、按钮 disabled → 完成后进入「第 0 月 · 修订 0」 | 13/13 | `s1-02-{new-invalid,new-ready,create-busy}-{1280x900,390x844}.png` |
| 03 推进 | 新世界第 0 月 · 修订 0；推 1 月后「第 1 月 · 修订 1」；busy 期间三推进控件 `disabled:true`（无重复写入口）；再推进到 12 个月后「第 13 月 · 修订 13」；近况含中文月历/摘要/事件文字 | 19/19 | `s1-03-{home-before,advance-busy,home-after}-{1280x900,390x844,768x1024}.png` |
| 04 人物 | 人物列表 25 条；首条「严霜 · 在世 · 年龄 23 岁 · 地点 隐叶村 · 职业 忍者 · 健康 体力 1000 · 精力 1000 · 伤势 0」；打开详情路由 `#/game/person/character_fc3a7dbed951`，含「技能摘要：阶段2接入」「关系摘要：阶段2接入」；关掉后焦点不在 body（实测落 `H1`，非原链接）；搜索无匹配显示可清筛选空态；清筛选恢复 | 18/18 | `s1-04-{people,person-open,people-empty}-{1280x900,390x844}.png` |
| 05 正常事件 | 编年史 `rows=25` 真实事件行（如「第 0 月 · 角色初始化」），中文且未混调试 LOG；筛选栏显示「档案覆盖：自第 1 月起可查；未记录缺档范围。可查档案起点：第 1 月」；筛到无匹配（第 9999 月）为空态非错误，提供「重置筛选」，重置后 `rows=25` | 16/16 | `s1-05-{chronicle,chronicle-empty}-{1280x900,390x844,768x1024}.png` |
| 06 保存与继续 | 第 1 月 · 修订 1 时保存「冒烟存档一」→ 「保存 ack 成功」提示；回开始页出现该存档卡片与继续按钮；刷新后登记仍显示、继续可用；继续回到「第 1 月 · 修订 1」（与保存点一致） | 19/19 | `s1-06-{saved,menu-continue,reloaded}-{1280x900,390x844}.png` |
| 07 新格式往返 | 存档页导出触发真实浏览器下载（.shinobi-ui.json，64487 字节）；外壳 `{"format":"shinobi-ui-save","formatVersion":1,"engine":"m9","payloadEncoding":"base64","label":"往返回存档","sourceBranchLabel":"主线"}`；全新 profile 开始页预检显示「能力 标准与传承 / 名称 往返回存档 / 体积 47.1 KiB（48249 字节）/ 来源分支 主线」，确认前仍无会话、仍在开始页；确认导入后「第 1 月 · 修订 1」与导出点一致 | 15/15 | `s1-07-{import-preview,import-done}-{1280x900,390x844,768x1024}.png` |
| 08 导入拒绝 | 四变体（截断 JSON / 未知版本 / 旧裸档 / 篡改 payload）预检均拒绝并显示三段错误；每变体：未替换会话、世界仍为「第 1 月 · 修订 1」、登记列表未变、文件输入可重选 | 19/19 | `s1-08-import-error-{1280x900,390x844}.png` |
| 09 设置与开发者 | 无会话从开始页进入设置（`hash=#/game/settings`）；developer `role=switch aria-checked=false`、文字「已关闭」；导航无开发者入口；直接 `hash=#/game/developer` 被 guard 退回设置并显示「开发者模式未开启，已返回设置」；开启后文字「已开启」+ 全知/独立档风险说明 + 出现入口；进入开发者页见「当前地址 #/game/developer / 世界作用域 m9/world_cad2917aadfc/main / 当前修订 0」；冷启动后重置为关闭；手机「更多」sheet 可开、含菜单项、Esc 关闭且焦点回「更多」 | 27/27 | `s1-09-{settings-off,developer-on}-{1280x900,390x844,768x1024}.png`、`s1-09-more-open-{390x844,768x1024}.png` |
| 10 legacy 生命周期 | 有统一会话（第 0 月 · 修订 0）点旧版入口 → 确认对话框「结束会话并打开旧版」；取消 → 仍 `#/game/developer`，月/修订不变（会话保留）；确认 → 进入 `/legacy.html` 旧 UI，标题「忍者编年史」、可见「M1 自主角色模拟 · 调试/全知视角」及控件；回默认入口 → 无会话、不自动打开、新档「冒烟世界」仍在开始页登记 | 15/15（另 14 项 N/A 子检查） | `s1-10-legacy-confirm-{1280x900,390x844}.png`、`s1-10-legacy-open-{1280x900,390x844}.png` |
| 11 模态键盘 | 对话框打开后焦点在首个安全操作「取消」；Tab/Shift+Tab 焦点序列在「结束会话并打开旧版」↔「取消」间回绕（6/4 次采样）；Esc 关闭且未提交（仍 `#/game/developer`、`dialogOpen=false`、`triggerFocused=true`、`activeId=developer-legacy-open`） | 11/11 | `s1-11-dialog-focused-{1280x900,390x844}.png` |
| 12 长推进取消或中断 | 120 月长推进：出现进度、点取消 → 提示「已取消推进；已提交月份保留。」、`start=0 committed=0 finalMonth=1 total=120`（不是回滚/清零）；**staged** 段强制终止工作线程 → 三段错误「推进月份失败：…Uncaught Error: m10 staged interruption fault-injection: worker crash；数据状态无法确认」+ 技术信息 `WORKER_FAILED`，推进按钮禁用并带原因，月数不再前进；重载后世界「第 1 月 · 修订 1」恢复可读、可继续推进（恢复后第 2 月 · 修订 2 不重复提交） | 18/18 | `s1-12-{advance-cancelled,advance-interrupted}-{1280x900,390x844}.png` |
| 13 锁竞争 | tabA 新建世界并打开；tabB（同 profile/同世界）打开为只读：显示只读模式提示，推进按钮禁用并关联可见原因，存档页保存按钮禁用带原因、仍可导出备份；关闭 tabA 后 tabB 重载——继续可用、重试后重新打开世界（月数未变、无旧档覆盖）、恢复写权限、只读提示消失 | 19/19 | `s1-13-lock-conflict-{1280x900,390x844}.png` |
| 14 存储与渲染错误 | **fault-injection** 独立 profile：① catalog 读取失败 → 错误面板「读取存档列表失败…未写入、未改变任何数据…技术信息 CATALOG_READ_FAILED」、新建世界仍可用（非空态）；② 保存配额失败 → 三段错误「数据未改变…修正后重试即可」+ 输入保留（「配额故障存档」）；③ worker 崩溃 → 「数据状态无法确认…请先导出或重载核验」、禁止续写、重载重开恢复可读且月数不重复；④ 页面渲染错误 → 错误边界捕获 + 三段信息，清除后菜单恢复可用 | 28/28 | `s1-14-{catalog-warning,save-error,render-error}-{1280x900,390x844}.png` |

共同断言 A（每个截图点）：全部截图的适用项均通过——`document.scrollWidth <= clientWidth`（1280≤1280 / 390≤390 / 768≤768，0 条失败）、可见交互目标 44px（68 个适用 tap 检查最小 44×44，逐截图最小宽度范围 44–116 px）、disabled 原因可见且 `aria-describedby` 关联、可见文本无内部 ID/英文错误码（`<details>` 折叠技术信息不计）、焦点可见、状态以文字表达、前景对比度 48 个采样最小 5.64:1（`p.ui-pagination-text: 第 1 页 / 共 1 页（共 0 人）`，required 4.5，全部达标）。异常计数：场景 12 的 1 条 pageerror 与场景 14 的 1 条 pageerror 为白名单内故障注入（`m10 staged interruption fault-injection`；`fault-injection`/`injected`），其余场景 0/0/0。**唯一 N/A**：场景 10 `legacy-open` 实测 `/legacy.html` → 七项新壳 presentation 检查 ×2 截图 = 14 项 `not applicable`（D55 / 裁定 `t_41b5c416` #889；不计入 PASS；console-errors 不豁免，实测 0/0/0）。其**原始按新壳阈值的失败观测保留未改**（`ok:false` + `applicable:false`）：`tap-targets`（checked=57，过小如 `input#seed` 420×33、`创建世界` 75.92×35、`input#months` 65.78×33；mobile 同类）、`disabled-reasons`（「推进」「继续暂停的推进」「取消」等缺 `aria-describedby`）、`focus-visible`（`选择角色以查看目标调试信息。` 轮廓 1px 不可见）；每张 `legacy-open` 截图 `applicableOk=true`、`counts={passed:1, failed:0, notApplicable:7}`——**不表示旧 UI 达到新壳标准**。

## 4. 最小交付闭环

新游戏（02）→ 一月（03）→ 人物（04）/ 正常事件（05）→ 保存（06）→ 刷新继续（06）→ 导出（07）→ 新 profile 导入（07）→ 开发者切换（09）：八步均在真浏览器中实际完成并有断言与截图；刷新/导入后的一致性只到月/修订层面（原生 hash/history 未在浏览器比较，见 §6）。

## 5. 三代 playtest

阶段 1 新 UI 仅从 0 月标准世界开始（设计 §5.2 new 行 / D52），历史起点与三代传承属阶段 2 F34 → 在新 UI 为 **not applicable（阶段 2 F34 覆盖）**，未伪造。`smoke:m10` 场景 12 的受控中断是 staged worker 故障 fixture，不是自然死亡/继任。

## 6. 缺口（未验证，不写「全绿」）

1. **§3 措辞子断言未直接断言**（详见 [M10_QA_REPORT.md](M10_QA_REPORT.md) §4，共 14 场景 20 项）：01 四会话页 hash 回 menu 与 saves 不被弹回；02 schema/native hash 工件；03 浏览器内与直连 M9 一致性；04 投影逐项一致与关闭焦点回链接（实测落 H1）；05 按人物筛选/翻页/与 worker 一致；06 刷新后 hash/history 比较；07 导入后原生 hash/checksum/events 相等与来源分支变 main 规则；08 原档哈希逐字节比较；09 触控关闭 sheet；10 确认前等待任务结束并 close/release；11 对话框读屏 label；12 模拟层真实 `pauseReason`；13 旧 tab 迟到响应不覆盖新档（单测 `tests/ui/session.test.ts` 覆盖）；14 catalog 读失败重试恢复与移除列表项确认框（单测 `catalogActions.test.ts` / `menu.test.ts` / `saves.test.ts` 覆盖）。本卡 owns 不含 `tools/**`，只报不改。
2. **能力/环境**：Safari/Firefox/读屏软件、离线缓存/SW、真机触摸与低内存峰值（390×844 为桌面视口模拟）、长档渲染性能与加载时间/gzip 预算均未验证。
3. **首屏 gzip 软预算**：静态入口 main 48.37 kB gzip + preload-helper 1.15 + CSS 3.74 在预算内；但 `src/ui/main.tsx:175` boot 时动态 `import('./adapters/m9')` 的依赖块合计约 236.47 kB gzip，若计入首屏超 120 KiB 软预算（非本卡硬门；硬门「首屏无 legacy/three/editor」已通过）。
4. **截图目视**：70 张截图由脚本生成并全部经共同断言 A 量化检查，但本卡执行环境无 `vision_analyze` 类图像工具，**未做逐张目视复核**。
5. **`npm run check` 首次失败**：未设 `CHROME_PATH` 导致 `smoke:m4` 找不到浏览器（exit 1）；带该环境变量重跑 exit 0。原件与重跑日志并存。
6. **C8 未发生**：`gate:merge` / architect 只读重跑 / master-reviewer / Manager 签收不在 C7 范围（S1-13 unverified）。
