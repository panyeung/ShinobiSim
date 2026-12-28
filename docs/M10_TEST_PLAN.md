# M10 UI 统一 · 验收测试计划

状态：**planned / 未实现，非通过报告**。依据 [M10_UI_UNIFY.md](M10_UI_UNIFY.md)（D51–D55）。本设计卡只跑文档校验；下列运行门全部待实现与独立 reviewer 执行。既有 M9 最终测试/性能/GUI 缺口不被此计划自动关闭。

## 1. 执行与证据契约

每次记录 measuredHead、evidenceHead、分支、UTC时间、OS/Node/npm/浏览器版本、CHROME_PATH、视口、种子、玩法engine、scope/branch（技术manifest可含ID）、操作、断言、真实结果、退出码、截图相对路径与文件摘要。只允许 `passed` / `not applicable（具体原因）` / `unverified（缺项）` 三终态；计划编写阶段为planned。整行合取，子项未测不能算passed。无可用浏览器或存储访问就报阻塞，不伪造截图/console日志。

真浏览器通过 Playwright **playwright-core** 使用已安装 Chromium/Brave；本机约定 `CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"`，路径是否存在由执行卡核实。Node模拟/fixture只证明逻辑，不替代真实浏览器→worker→IndexedDB。正常闭环不得 route.fulfill mock worker 或直接往DB塞成功结果。可受控模拟 quota/error/延迟专测恢复，但须标 fault-injection，不用于自然可玩证据。

工件：`artifacts/m10-stage1/<measuredHead>/`、`artifacts/m10-stage2/<measuredHead>/`，含 manifest.json、manifest.md、REPORT.md、命令原始日志、断言结果、screenshots/。manifest逐截图列前置/步骤/断言/真实结果，不只截图数。日志/截图不后期改字。提交GitHub证据包，PR正文链接可读截图；本地绝对路径不代替GitHub证据。换head重跑受影响项并保留旧原件；最终证据head仅加证据时清晰说明代码tree等价，不借别的未合分支结果。

## 2. 阶段1自动化门

新测试文件名为实施目标，当前尚不存在，不把下列新命令报成已跑。

| ID | 判据 | 责任/命令与工件 | 状态 |
|---|---|---|---|
| S1-01 | 文档断链/重复/D计数/README脚本绿；D51–55同步不改D01–50 | C0 `npm run docs:check`、`npx vitest run tests/tools/docsInventory.test.ts --maxWorkers=1` | planned |
| S1-02 | 冻结引擎/M9契约不回归；未改golden/compat字节、命令/op/query表不变 | C1/C3/最终：`npx vitest run tests/unit/m9Contract.test.ts --maxWorkers=1`；最终 `npm run check`，`git diff --name-only 57fd593` | planned |
| S1-03 | UI read零副作用、完整history而非rolling window，稳定排序、页边界/空/死者/过滤/缺档；旧query仍十一 | tests/workers/uiReadQueries.test.ts + uiReadProperty.test.ts；fast-check read前后state hash/event/RNG/storage计数一致 | planned |
| S1-04 | 单会话/单写、双击只有一命令、写互斥、epoch抑制旧响应、错误三种数据状态、cancel保留已提交月、dispose释放；目录写互斥（`removeCatalogEntry` 遇 `activeWrite` 立即 `SESSION_BUSY/unchanged`、零 port、不覆盖 running）与迟到/乱序 `refreshCatalog` 失效（最新读取序号+epoch+目录失效代号，迟到读零 store/notice） | tests/ui/session.test.ts / adapter.test.ts / catalogActions.test.ts（含 fast-check 属性）；fake client定向故障+真worker浏览器交叉核对 | planned |
| S1-05 | 每个新UI动作的原生命令参数与旧helper一致；相同seed/command序列的UI路径与直连M9 state hash/history checksum/event bytes相同 | tests/ui/adapterParity.test.ts，至少seed `m10-ui-standard-1`/`m10-ui-standard-2`，0/1/3月，命令id固定 | planned |
| S1-06 | 新envelope严格格式/engine/version/字段/base64/大小；拒绝裸旧档，不调迁移；往返哈希及事件一致 | tests/ui/portable.test.ts；真实exporter/native importer；空白/截断/篡改/未知字段/超限等fast-check；16MiB/64MiB原界不放宽 | planned |
| S1-07 | catalog只新档、继续排序/孤儿条目/空态/登记失败不删已存世界；prefs失败不阻断；不扫/删旧库；`removeCatalogEntry` 仅删 metadata（成功/失败/port throw/epoch stale/不触引擎与 dispose）、`refreshCatalog` 读失败保留旧列表且恢复只清自身 `CATALOG_READ_FAILED` notice | tests/persistence/uiCatalog.test.ts（fake-indexeddb）；tests/ui/catalogActions.test.ts（门面/恢复/竞态+fast-check）；浏览器禁存储/配额注入独立行 | planned |
| S1-08 | 多入口build/worker相对路径有效；默认首屏不含legacy/three/editor；记录所有gzip块与软预算偏差 | `npm run build` + 构建依赖清单；legacy烟测仍走legacy.html；不改旧smoke语义 | planned |
| S1-09 | 页面/组件错误边界不影响菜单，异步错误不落未处理promise；route/实体无效安全回退；无会话路由矩阵仅 home/people/person/chronicle 回 menu（menu/new/saves/settings 无会话可达），developer 受开关守卫，`guardRoute`/`resolveHashRoute`/`actions.navigate` 结果一致且幂等 | tests/ui/routes.test.ts（矩阵+有效 hash fast-check）/ errors.test.ts / bootstrap.test.ts / session.test.ts + browser故障页 | planned |
| S1-10 | developer默认关闭，直接hash不可越guard；原LOG不混正常事件；开legacy先关闭统一worker/锁；目录刷新/重试不关闭 developer（`refreshCatalog` 不改 developer/prefs/session，只有 bootstrap 专用 `init` 按冷启动重置） | tests/ui/developer.test.ts / bootstrap.test.ts / catalogActions.test.ts + S1浏览器09/10 | planned |
| S1-11 | 34个旧app测试均保留、无skip/削弱；新的测试名单可审计 | `npx vitest run tests/app --maxWorkers=1`；完整check的测试文件/用例数原始输出 | planned |
| S1-12 | lint/typecheck/完整check与旧smoke保持绿；新增smoke:m10真实执行 | `npm run typecheck`、`npm run lint`、`npm run check`、`npm run smoke:m9`、`npm run smoke:m10`（新）；最终按注册gate补其余历史smoke | planned |
| S1-13 | exact-head机械门绿后才终审，保护路径双授权，不以手写报告代替 | C6注册审查后 `npm run gate:merge -- m10 <PR>`；architect只读重跑；master-reviewer与Manager链 | planned |
| S1-14 | UiActions 三读门面（`readPeople/readPerson/readChronicle`）：参数校验拒绝不钳制、空页/null/死者透传、无会话 `NOT_OPENED` 且 port 调用 0、只读/无锁可读、零 store 通知与写 API 调用 0、端口三种 dataStatus 原样与 throw→`UI_UNEXPECTED/unknown`、并发读互不串写、换世界/同世界重开/dispose/revision 更新时 late 成功与失败均 `STALE`、developer 三与脱敏与 pending toggle→`STALE`；纯 view-model（`homeView`/`peopleView`/`personView`/`chronicleView`）与局部状态、阶段2接入文案 | `npx vitest run tests/ui/contract.test.ts tests/ui/reads.test.ts --maxWorkers=1`（补丁卡已交付，含 fast-check 输入不变/写调用 0 与会话转换后 late 均 STALE 两条属性）；页面与 view-model 用例目标 `tests/ui/{home,people,person,chronicle}.test.ts`（C5） | planned（三读门面测试已随补丁卡 `t_2833f189` 交付；页面/view-model 与浏览器 04/05/09/13/14 待 C5/C7） |

三读门面 `tests/ui/reads.test.ts` 已由补丁卡 `t_2833f189` 交付并跑通定向 vitest（含两条 fast-check 属性：生成的 query/读序列不改输入对象且写调用数为 0；任意会话转换后 late 读结果均为 `STALE` 且不触碰 store）。阶段 1 字段受限（`PersonDetailDto` 不含普通玩家技能/关系摘要、`DashboardDto` 不含普通目标摘要）在页面文案中明写「阶段2接入」，浏览器 04/05 场景在 C7 核对不出现伪造空值或从 developer 数据偷投影。

目录门面 `tests/ui/catalogActions.test.ts` 与无会话路由统一矩阵（`tests/ui/routes.test.ts`、`tests/ui/bootstrap.test.ts`、`tests/ui/contract.test.ts`、`tests/ui/session.test.ts`）已由补丁卡 `t_365e377c` 交付并跑通定向 vitest，含 fast-check 属性：remove 失败永不改 catalog、成功只删目标 key 且保序；任意 remove/refresh 序列永不触达引擎方法或 dispose；迟到/乱序 refresh 永不改 store/notice；有效 hash × 会话 kind × developer 矩阵幂等且与真实 `createUiActions.navigate`、`resolveHashRoute` 一致。本行状态仍为 planned：浏览器真实可达性（01/09/14）与页面接线由 C4/C7 验证。

C1读source getter必须在 mutationTail 已排空后同一同步片段拿到 state/history/scope，结构化拷贝且无共享可变引用；读请求的scope/revision不匹配拒绝或返回显式stale，不能拼半个月。测试读与advance/save/load交错、恢复checkpoint后完整history、未载世界、另一分支、UI request格式损坏。M9原client/worker回归仍走原入口。

## 3. 阶段1 Playwright 矩阵（真实截图+语义断言）

尺寸：**1280×900、390×844** 全部必需；**768×1024** 覆盖01/03/05/07/09。截图文件模式 `s1-<编号>-<state>-<width>x<height>.png`。每次在独立浏览器profile，不误删用户真实库；种子 `m10-ui-standard-1`（第二种子用于parity，不要求截图完全相同）。

所有截图点共同断言 A：document.scrollWidth≤clientWidth；交互目标bounding box宽高≥44（隐藏/不可见元素不计，可见文字链接本身也需触控区域）；按钮disabled/aria-disabled有可见原因且关联；visible text无内部ID/英文错误码（技术details未展开不计；不能简单用全英文正则误杀用户seed）；console/pageerror/unhandledrejection为0（故障注入预期错单列白名单）；焦点可见；状态有文字非仅色；前景对比测量达设计标准。截图之外输出A每项数值/失败元素，不只人工一句「响应式OK」。

**共同断言 A 的适用范围（architect 裁定 `t_41b5c416` 评论 #889，D55 旧入口保留）**：所有新壳截图点（含场景 10 `legacy-confirm` 与返回默认入口段）继续执行完整 A。**仅**当 `(场景=10, state=legacy-open, 实测 pathname=/legacy.html)` 时，A 的七项新壳 presentation 检查（`overflow`、`tap-targets`、`disabled-reasons`、`visible-text`、`focus-visible`、`state-text`、`contrast`）标 **not applicable** 并记录非空原因（D55 旧 UI 原样保留，不要求旧 UI 达新壳无障碍标准）；原始实测值、失败元素与按新壳阈值算出的观测结果全部保留，**不得把失败观测改写成 ok=true / PASS**，不删截图点、不静默跳过。第八项 `console-errors`（console / pageerror / unhandledrejection 及非白名单错误）**不豁免**；导航失败、页面未加载、采样/截图异常不得 catch 转 N/A。场景 10 整体不豁免（生命周期语义断言照常执行）。N/A 单列计数、不计入 PASS 分子，`report.json` 与 `manifest.md` 逐项显示适用性/原因/观测值；汇总行 `smoke:m10 PASS n FAIL m` 格式不变。其它场景/状态/意外 URL 一律不适用本裁定，不做「页面像 legacy」兜底。

| 编号/场景 | 真前置与操作 | 必需语义断言 | 截图点 |
|---|---|---|---|
| 01 首次开始 | 新 profile、**未创建世界**访问默认入口 → 直接进设置（无会话可达）→ 开/关 developer | 无旧诊断/LOG；新建/继续禁因/导入/设置可达；四会话页直接 hash 回 menu 并给原因，`saves`/`settings` 不被弹回 menu；无档为空态非错误 | menu-empty（3尺寸） |
| 02 新建 | 点新世界、填名称/seed、故意清seed后恢复、创建 | 空seed禁因；pending立即可见；完成才入世界；schema/原生hash在技术工件 | new-invalid、new-ready、create-busy（2尺寸） |
| 03 推进 | 新世界记month/revision→过一月 | busy无重复写；worker确认month+1、数据变更与直连一致；事件中文，无raw LOG | home-before、advance-busy、home-after（3尺寸） |
| 04 人物 | 列表筛选→打开首个人物→关闭；搜索无匹配 | 人名/年龄/职业/健康与投影一致；关闭焦点回链接；无结果可清筛选 | people、person-open、people-empty（2尺寸） |
| 05 正常事件 | 进编年史/筛月份/人物→翻页→清筛选 | 真事件存在且与worker一致；无匹配不报错；档案缺前缀提示；未混调试LOG | chronicle、chronicle-empty（3尺寸） |
| 06 保存与继续 | 点击保存→回menu→刷新→继续 | 保存ack后显示成功；刷新后hash/history与保存点一致；继续选本UI最新档 | saved、menu-continue、reloaded（2尺寸） |
| 07 新格式往返 | 导出下载文件；用全新profile选文件→预检→确认 | 外壳uiFormat1/engine=m9；确认前零写；导入后原生hash/checksum/events相等；source branch变main规则明确 | import-preview、import-done（3尺寸） |
| 08 导入拒绝 | 截断JSON/未知版本/旧裸档/篡改payload；保留当前世界 | 错误三段完整；未替换session、原档hash与库记录不变；输入可重选 | import-error（2尺寸；其他变体日志可共截图） |
| 09 设置与开发者 | 新 profile、**未创建世界**无会话进 settings → 开 developer → 导航 developer → 关；冷启动；手机更多开关 | 默认隐藏诊断；无会话可进设置且开 dev 后可进 developer；直接 hash 不能绕过开关；冷启动重置关；菜单展开可键盘/触控关闭 | settings-off、developer-on、more-open（3尺寸） |
| 10 legacy生命周期 | 有统一会话时点开发者旧工具→取消→再确认进入 | 取消留会话；确认等待任务结束且close/release；legacy能用，退出不自动转同档。`legacy-open` 实际位于 `/legacy.html` 时七项新壳 presentation 检查按上段裁定标 not applicable（实测值与失败元素保留，console/pageerror/unhandledrejection 与生命周期仍阻断）；`legacy-confirm` 与返回新壳段仍完整 A | legacy-confirm、legacy-open（2尺寸） |
| 11 模态键盘 | import/退出确认，Tab/ShiftTab/Esc/确认/关闭后 | 焦点圈定、Esc不提交、回触发器；不存在触发器则合理落点；读屏label存在 | dialog-focused（2尺寸） |
| 12 长推进取消/中断 | 12月或更多，进度后取消；另测真实受控死亡/中断fixture | 已提交月保留，cancel不是回滚；真实pauseReason、恢复不重复；fixture不得称natural | advance-cancelled、advance-interrupted（2尺寸） |
| 13 锁竞争 | 两真tab打开同一引擎/世界/branch | 第二tab读模式，所有写禁因；第一关闭后可重试，旧tab迟到响应不覆盖新档 | lock-conflict（2尺寸） |
| 14 存储与渲染错误 | 单独profile注入catalog fail/quota fail/worker crash/页渲染错误；catalog 读失败→重试恢复（旧列表保留、developer 不变、仅清 `CATALOG_READ_FAILED`）；移除列表项确认框取消/确认成功/失败保留 | 已存/未变/unknown区别，输入保留，菜单可用；目录读取失败用 `CATALOG_READ_FAILED` 且重试走 `refreshCatalog` 不清 dev/unknown；移除取消不删、成功标「未删除世界」、失败保留条目；worker未知禁止续写；不是伪造「数据安全」 | catalog-warning、save-error、render-error（2尺寸；各独立日志） |

至少01–11必须从默认入口自然可达；12的死亡/13/14可专用场景但明确fixture/fault-injection。不能因没有死亡自然发生而伪造结果，保留natural与staged标签。14不会要求声称真实磁盘耗尽，用可复现实验注入限于故障路径。

最小交付闭环：**新游戏→一月→人物/正常事件→保存→刷新继续→导出→新profile导入→开发者切换**。任何一步未证实，阶段1不PASS。阶段2页不在阶段1完成率里虚填not applicable；记录「阶段2待实现」。

## 4. 阶段2矩阵与回归

全部阶段2页面，均在1280×900与390×844截图。通用A断言照用；每个页面至少 normal、empty或disabled、error（可故障注入，输入保持）、pending、关键确认/焦点状态。错误截图可共用组件但每页不同错误行为仍要语义测试，不只拍一个通用ErrorPanel。

| 域 | 映射/子操作必须断言 | 真浏览器证据场景 |
|---|---|---|
| profiles | D52三玩法与能力标签、无跨代引擎强转、M5/M6存读/新envelope往返、不可支持项禁因 | 各新建、各存读、试图从M9交锋→只允许另新档，不静默换档 |
| 地图 | F08/F09/F16/F27；地图/列表同选择，路线/地点/旅行前后 | 八省聚落可键盘选、无WebGL回退，M5/M6原生旅行命令相同 |
| 职业/修行/合约 | F10/F11/F15–17；四职业、训练/教学、到达/交付创建接受取消/期限/资金/转移 | 逐子操作直连parity；M9只读不发非法命令 |
| 交锋/小队 | F13/F14/F16；盟敌候选/条件命令/败逃俘护/切磋敌对/回避/逃脱/释放/伤势恢复 | 3v3有fixture则标staged；自然可达性单列；所有风险预览同源，不捏造胜率 |
| 家族/天下 | F12/F19/F23–27；谱系/继任/权限/委托撤销/建村/机构/研究/宣战议和/供给 | M6领袖/非领袖，死亡后清引用由既有引擎保证，UI不显示旧选项可执行 |
| 秘境 | F28–33；六tab及全部七操作、贡赋、封门、受困、概率/衰减 | M9原生命令+状态前后对照，先预览再确认，不以模拟战斗替M4 |
| 传承 | F34–37；五历史起点菜单/进度取消/选人窗口；六类Legends分页/缺档；快照CRUD/restore新branch；分支create/rename/open/delete | 恢复不倒写源档、主branch/有子拒删、同world分支锁隔离；改名label规则 |
| Mod/场景 | F39/F40；validate/install/list/toggle/export/remove/依赖冲突/pin；场景新建、规则/trait/meter显示 | 固定M9包→24月→trait/meter/事件效果→存读→新分区缺mod拒绝→装包成功；保留原包bytes/hash |
| 编辑器/沙盒 | F41/F42所有嵌套字段增删/比较/否定/引用/费用/效果/文本/能力、预览/校验/导出 | UI导出包经同源validator；12月sandbox固定seed、store写计数0；冻结内容只读；离开确认 |
| 分享与开发者 | F03–07/F18/F33/F38；全部格式/大小/缺依赖/冲突，原LOG/focus/出生/教学/沙盒寿命与技术资料 | 普通与D DOM严格区分；关闭D不改变simulation；新host接管后再删旧 |
| 情报/风物志/传记 | F21/F37/F42；来源/客观/未知、分类/传记时间线/内容只读 | 不发明belief/myth，缺档明确；全部内部ID折叠 |

完成F01–F42的台账：每个子操作有route/adapter/profile、case、日志、截图（适用）、结果；确无普通入口的标D或D54排除原因，不能空白。旧34测试按设计§8在单独cleanup卡逐项替代，删除前新覆盖先绿。cleanup后再完整check+全部smoke，重新拍受影响入口/开发者证据。

## 5. 验收与残余限制

- 每阶段机械门green后，architect只读重跑gate，对diff stat/文件清单/决策边界/证据一致性/截图作checkpoint PASS或FAIL；master-reviewer二审，然后Manager成品签收。设计批准不代表任一阶段PASS。
- 需观察：初始JS/CSS gzip、worker块、加载时间、1月/12月进度、catalog/native写入结果与长档分页；记录真实数值与环境，不把软预算换成未经授权硬失败门。旧D33与M9性能门不改。
- Safari/Firefox/屏幕阅读器/离线缓存/真实手机触摸/低内存峰值本设计未验证；若只执行Chromium桌面模拟390，报告必须这样写。不得把viewport截图说成真机测试。
- M6/M7/M8/M9历史unverified按原文保留，不因新壳测试绿而追溯改passed。

## 阶段 1 实测结果（a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4，2026-12-27 UTC）

实测卡 `t_1905b3ce`（M10-C7）；measuredHead `a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4`；证据目录 `artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/`（[REPORT.md](../artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/REPORT.md)、[report.json](../artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/report.json)、[manifest.md](../artifacts/m10-stage1/a9a6ea745e71c594d54b6344f2fb2a0bbb93d1e4/manifest.md)、`logs/`、`screenshots/` 70 PNG）。逐项判据与覆盖缺口见 [M10_QA_REPORT.md](M10_QA_REPORT.md)，实测记录见 [M10_PLAYTEST.md](M10_PLAYTEST.md)。**本节只追加阶段 1 终态，不改上文 planned 表格/判据，也不关闭阶段 2 或 M6–M9 历史 unverified。**

三态汇总（整行合取，子项未测不计 passed）：§2 S1-01..S1-14 = 13 passed / 1 unverified（S1-13）/ 0 not applicable；§3 14 场景（矩阵实跑 `smoke:m10 PASS 14 FAIL 0`，断言 249/249，截图 70，N/A 子检查 14）= 14 passed（另 14 场景 20 项 §3 措辞子断言未直接断言，单列 unverified，见 QA_REPORT §4）；三代 playtest = not applicable（阶段 2 F34 覆盖）。

| ID | 阶段 1 终态 | 证据（measuredHead 上的真实命令） |
|---|---|---|
| S1-01 | passed | `npm run docs:check`（check.log：`56 Markdown files, 55 decisions, local links, README scripts`）；`docsInventory.test.ts` passed |
| S1-02 | passed | `m9Contract.test.ts` passed；`npm run check` exit 0；冻结 diff 空（tests/fixtures、src/simulation、src/workers/m9Protocol.ts、tests/app、docs/M9_DESIGN.md） |
| S1-03 | passed | `uiReadQueries.test.ts`、`uiReadProperty.test.ts` passed |
| S1-04 | passed | `session.test.ts`、`adapter.test.ts`、`catalogActions.test.ts` passed；浏览器场景 12/13/14 |
| S1-05 | passed | `adapterParity.test.ts` passed（seed m10-ui-standard-1/2，0/1/3 月） |
| S1-06 | passed（单测层；浏览器仅外壳/零写/4 类拒绝，见 QA_REPORT §4） | `portable.test.ts` passed；场景 07/08 |
| S1-07 | passed（单测层；浏览器仅 catalog 读失败/配额，见 QA_REPORT §4） | `uiCatalog.test.ts`、`catalogActions.test.ts` passed；场景 14 |
| S1-08 | passed（软预算偏差：boot 动态 adapter 块 ≈236.47 kB gzip） | build 输出：index.html 仅 main 48.37 kB gzip + preload-helper 1.15 + CSS 3.74；legacy.html → legacy-Cv7sAOSp.js 217.36 kB gzip；`smoke:m9` 走 legacy.html 348/348 |
| S1-09 | passed | `routes.test.ts`、`errors.test.ts`、`bootstrap.test.ts`、`session.test.ts` passed；场景 14 render-error、场景 09 |
| S1-10 | passed | `developer.test.ts`、`bootstrap.test.ts`、`catalogActions.test.ts` passed；场景 09/10 |
| S1-11 | passed | `tests/app` 34 文件 310 用例 passed；冻结 diff 空（无 skip/削弱）；全量 326 文件 4022 用例 |
| S1-12 | passed | check exit 0；smoke:m5 525/525、m6 478/478、m7 566/566、m8 764/764、m9 348/348、browser 15 PASS、m10 `PASS 14 FAIL 0` |
| S1-13 | **unverified** | 缺项：本卡无 PR，未运行 `npm run gate:merge -- m10 <PR>`；architect 只读重跑 / master-reviewer / Manager 属 C8，未发生 |
| S1-14 | passed | `contract.test.ts`、`reads.test.ts`、`home.test.ts`、`people.test.ts`、`person.test.ts`、`chronicle.test.ts` passed；场景 04/05/09/13/14；详情含「阶段2接入」文案 |

| 编号/场景 | 阶段 1 终态 | 截图（`screenshots/` 下） |
|---|---|---|
| 01 首次开始 | passed | `s1-01-menu-empty-{1280x900,390x844,768x1024}.png` |
| 02 新建 | passed | `s1-02-{new-invalid,new-ready,create-busy}-{1280x900,390x844}.png` |
| 03 推进 | passed | `s1-03-{home-before,advance-busy,home-after}-{1280x900,390x844,768x1024}.png` |
| 04 人物 | passed | `s1-04-{people,person-open,people-empty}-{1280x900,390x844}.png` |
| 05 正常事件 | passed | `s1-05-{chronicle,chronicle-empty}-{1280x900,390x844,768x1024}.png` |
| 06 保存与继续 | passed | `s1-06-{saved,menu-continue,reloaded}-{1280x900,390x844}.png` |
| 07 新格式往返 | passed | `s1-07-{import-preview,import-done}-{1280x900,390x844,768x1024}.png` |
| 08 导入拒绝 | passed | `s1-08-import-error-{1280x900,390x844}.png` |
| 09 设置与开发者 | passed | `s1-09-{settings-off,developer-on}-{1280x900,390x844,768x1024}.png`、`s1-09-more-open-{390x844,768x1024}.png` |
| 10 legacy 生命周期 | passed（`legacy-open` 七项新壳 presentation 检查 ×2 截图 = 14 项 **not applicable**，D55 / 裁定 `t_41b5c416` #889；不表示旧 UI 达标） | `s1-10-legacy-confirm-{1280x900,390x844}.png`、`s1-10-legacy-open-{1280x900,390x844}.png` |
| 11 模态键盘 | passed | `s1-11-dialog-focused-{1280x900,390x844}.png` |
| 12 长推进取消或中断 | passed（中断段 **staged**，非 natural） | `s1-12-{advance-cancelled,advance-interrupted}-{1280x900,390x844}.png` |
| 13 锁竞争 | passed（**fixture**） | `s1-13-lock-conflict-{1280x900,390x844}.png` |
| 14 存储与渲染错误 | passed（**fault-injection**） | `s1-14-{catalog-warning,save-error,render-error}-{1280x900,390x844}.png` |

三代 playtest（M7 里程碑契约项）：**not applicable（阶段 2 F34 覆盖）**——阶段 1 新 UI 只从 0 月标准世界开始（`docs/M10_UI_UNIFY.md` §5.2 new 行 / D52），历史起点与三代传承属阶段 2；未伪造 staged 三代。

保留缺口（不写 passed）：S1-13（C8 闸门/终审未发生）；§3 措辞子断言 14 场景 20 项未由矩阵直接断言（详见 QA_REPORT §4；本卡 owns 不含 tools，只报不改）；首屏 boot 动态 adapter 块 gzip 软预算偏差；Safari/Firefox/读屏/离线/真机触控/低内存/长档性能未验证；`npm run check` 首次因未设 `CHROME_PATH` 在 `smoke:m4` 失败 exit 1（环境原因，带 `CHROME_PATH` 重跑 exit 0；原件归档未改写）。
