# M10 · M1–M9 统一 UI 设计决议

> 后续里程碑：[M11 设计](M11_DESIGN.md) 取代本文阶段 2 的玩家部分（D56–D60，见 [M11 设计 §4](M11_DESIGN.md#4-决策-d56d60待同步-decisions)）；本文正文保持 M10 记录不变。

状态：**设计已批准，未实现、未试玩**。architect / t_39b2b798 / 2026-12-26。Controller 已批准 M10 和两阶段范围；本文与 [测试计划](M10_TEST_PLAN.md) 是拆卡依据。基线 `57fd593189f8357b87531f5d8b3c3b9198697c25`；设计分支 `wt/m10-ui-design`。不得 reset/rebase/force-push main。根 checkout 实际仍为 `f254e5b`，origin/main 才是 `57fd593`；本卡从后者另建 worktree，未移动 main。

## 1. 目标、事实与不可跨越的边界

目标：默认入口由里程碑调试大页改成 Preact 11 游戏壳；统一页面语言、交互、存取入口；普通玩家不用看内部 ID 或懂 M 编号。阶段 1 先闭环，阶段 2 覆盖旧线全部功能。**统一 UI 不等于把不同代引擎合成一个超级引擎。**

### 1.1 必须正视的源码事实

- `src/app/main.ts` 有 m2…m9 八个 mode，分别创建/关闭 client、装载不同 view；不是同一世界切页。`index.html` 只有一个 app 容器并加载 main.ts。
- `src/workers/m9EngineClient.ts` 已有 create/load/save/listStored/advance/cancel/command/query、分支/快照、portable、mod 管理接口。
- **M9 不包含 M5/M6 全部操作**：`src/simulation/core/m9Commands.ts` 重用 M8 十命令；`m9Engine.ts` 的 `M9_ENGINE_COMMAND_KINDS` 仅 advance、七个秘境操作、create_birth、select_start_character。`m9Protocol.ts` 只有十一查询，不含 world_summary、character_roster 或 archive_history。D40 明确禁止借 M7 开放旅行/训练/战斗等。
- `m5Commands.ts` 的十八命令涵盖合约/委托/战斗/教学/训练/旅行/沙盒；`m6Commands.ts` 在其上增加机构/建村/研究/宣战/议和。M5、M6、M9 state/schema/库不一样。把 M5 client 强转成 M9 或向 M9 塞 start_combat 会改变契约，不是 UI 适配。
- `m9Queries.ts` 有秘境、Legends 与 rules 纯查询；M9 load/create 已返回完整 state，但 state.events 是保留窗口，不等于完整客观档案。
- `src/app` 现有 **34 个测试文件**（不是 34 个测试用例）。本卡使用 `git ls-files 'tests/app/*'` 核对。
- 参考 clone `ShinobiSim-Claude` @ `a0a835831fedc8503130af37d355f721e96f880a`：package 锁 `preact:11.3.0`；main.tsx 为 GameShell/GROUPS/Guard/Advance，store.ts 导入其 engine/store/mods，parts.tsx 的 useWorld 实例化其 Sim，**这些业务依赖不可搬**。saves.tsx 有 rewind（覆盖过去）等与旧线 D43 不同的语义，禁止照搬。

### 1.2 非目标

不搬 Claude engine/store/model/worker；不改数值、AI、RNG、时间、事件、预算、hash、存档校验或 M9 DSL；不重新生成 golden/compat/fixture；不修 M6/M7/M8/M9 既有 unverified；不加云/账号/网络下载/同步/音乐/音效/外部图片/字体。冻结模块、既有测试和证据归档继续保留。可读 API 扩展限 §4 白名单，额外写命令必须另经 architect 裁定，本设计没有授权。

### 1.3 本卡核验记录

本卡实际执行 `git status --short`、`git branch --show-current`、`git log -1 --oneline`、`git show-ref --verify refs/remotes/origin/main`、`git cat-file -t 57fd593`、`git worktree list`，据此创建 `git worktree add -b wt/m10-ui-design .worktrees/m10-ui-design 57fd593`；原根目录未跟踪工件未删除/移动。参考来源 commit 用 `git -C <reference-clone> log -1 --format='%H'` 核对；其 LICENSE 实读为 MIT。通过 read_file/search_files 实读本文引用的源码/handler/协议/配置，非仅依赖任务描述。文档完成后 `npm run docs:check` 实测 exit 0：`docs:check passed (56 Markdown files, 50 decisions, local links, README scripts)`；`git diff --check` exit 0。没有运行产品测试/浏览器/安装依赖，本文不是产品运行通过记录。

## 2. 决策 D51–D55（本记录即批准）

以下是 C0 应原样落入 DECISIONS 表的五行，**不让 coder 再选方案**。现有 D01–D50 原文不变；D50「最后里程碑」的历史范围由新 D51 明确补充，而非抹去旧证据。

| ID | Topic | Choice | Binding direction |
|---|---|---|---|
| D51 | Unified interface and scope | A | M10 is an approved two-stage UI milestone after M9. Adapt the MIT-licensed reference Preact 11 shell, page grouping and control conventions, not its engine, store, model, assets or audio. Stage 1 delivers menu/create/continue/basic portable transfer/settings, month advance, people, narrative events, saves and developer mode. Stage 2 maps all M1–M9 capabilities. Simulation rules, numerical semantics and frozen M9 contracts remain unchanged. |
| D52 | Capability-tagged sessions | A | One shell owns exactly one active typed session. Standard and mod/history play use M9; career/combat play uses M5 and civilization play uses M6, with explicit player-facing capability labels. Worlds never change engine by navigation and no cross-engine state cast or migration is offered. M3/M4 and M1/M2 diagnostic-specific surfaces remain developer-only unless an existing M5/M6 capability supplies the ordinary page. UI unification does not promise all commands in one world. Missing capabilities explain why and offer a separately confirmed new-world flow, never a silent engine switch. |
| D53 | State and adapter boundary | A | Preact 11.3.0 with existing Vite, hash navigation and one immutable external UI store, without signals/router/Redux dependencies. Pages use typed adapter projections and actions; only adapters talk to worker clients. One write operation at a time, stale-response suppression by session epoch, explicit cancellation and worker acknowledgement govern updates. Core changes are limited to new read-only M9 presentation queries specified by M10 design; frozen command/query protocols and engines stay unchanged. |
| D54 | New UI saves without migration | B | New UI registers only newly created or newly imported UI-envelope saves; it neither scans legacy saves into the menu nor migrates or deletes them. UI portable envelope shinobi-ui-save v1 tags engine and branch and wraps unchanged generation-native portable bytes. Underlying engine databases, archives, limits, pinning, recovery and branch semantics are unchanged. No old-file compatibility promise; malformed or unsupported imports fail closed without partial writes. UI preferences and save catalog are separate metadata, not simulation state. |
| D55 | Presentation, fallback and evidence | A | Native zh-CN narrative UI, indigo/light-paper tokens, system fonts, no raw IDs outside expandable technical details; busy/reason/error/confirmation/focus/390px/44px conventions are mandatory. Keep legacy app through both stages in a separate developer entry and separate execution lifetime. Remove legacy views only by a reviewed cleanup card after full mapping and replacement-test evidence; keep developer functions with new hosts. Each stage requires real-browser screenshots and semantic assertions, independent review, architect checkpoint and master-reviewer before Manager delivery acceptance. |

**Rejected alternatives**：整搬 Claude（规则模型不同）；所有命令扩入 M9（违反 D40/D47/十命令契约）；只套旧 view 的 iframe 当成成品（IA/交互不统一）；阶段 1 一次重写 26k 行（风险大）；新建 m10Engine/复制整套持久层（UI 任务不需）；signals/通用插件总线（增加状态权威/抽象）。

**D52 后果**：开始页高级选项叫「标准与传承」「职业与交锋」「文明与治理」，技术信息才显示 M9/M5/M6。阶段 1 只开放标准与传承。阶段 2 各档标签常驻标题；职业与交锋无秘境/分支/Mod，文明与治理无 M9 分支/Mod，标准与传承不能手动训练/旅行/交锋/宣战。共同月度模拟已有的角色/职业/文明事实可以只读显示，不能伪装成可操作。这个能力差异必须进入帮助、截图及验收，不可以宣传「一个世界全功能」。若未来要求一个世界拥有全部命令，属于新引擎整合里程碑，Manager 定范围/预算，architect 定契约；不阻塞本两阶段 UI。

## 3. 架构与会话状态

### 3.1 目录、构建与依赖

新增 `src/ui/`：

- `main.tsx`：render、全局错误边界；`shell.tsx`：标题/导航/推进/进度；`routes.ts`：显式 route 表、阶段/能力/开发者 guard；`route-policy.ts`：只导出 `actions.ts` 与 `routes.ts` 共享的无会话路由名单 `SESSION_ROUTE_IDS`（home/people/person/chronicle），避免两处守卫漂移。
- `model.ts`：只含 UI DTO、discriminated session union、action state、Route；`store.ts`：快照 + subscribe/getSnapshot/useStore，薄 hooks 接入；`actions.ts`：串行入口与 session epoch。
- `adapters/port.ts`：唯一 UI port；`adapters/m9.ts`（阶段1）、`m5.ts`、`m6.ts`（阶段2）、`catalog.ts`、`portable.ts`、`labels.ts`；adapter 可复用旧 app 纯 helper，不 import 任一旧 DOM view/main/DiagnosticApp。
- `parts/`：Button/Field/Dialog/Notice/Tabs/Card/Empty/ErrorPanel/Progress/PersonLink；`tokens.css`、`style.css`。
- `pages/menu.tsx,new.tsx,home.tsx,people.tsx,person.tsx,chronicle.tsx,saves.tsx,settings.tsx,developer.tsx`（阶段1）；其余按 §5 路由文件（阶段2）；编辑器子目录 `pages/editor/`。
- `src/workers/uiReadProtocol.ts,uiReadQueries.ts,uiM9EngineService.ts,uiM9EngineWorker.ts,uiM9EngineClient.ts`：§4 的**新侧车读接口**；不在冻结 m9Protocol 扩 query 枚举。
- `src/persistence/uiCatalog.ts`：只管新 UI 元数据，不承载引擎状态；`tests/ui/`、`tests/workers/uiRead*.test.ts`、`tests/persistence/uiCatalog.test.ts` 与 `tools/m10-browser-smoke.mts`。

`index.html` 改为 src/ui/main.tsx；增加 `legacy.html` 加载原 src/app/main.ts，Vite 多入口 index/legacy（base './'、ES worker 维持）。旧 src/app/main.ts 和 views 不删除、不嵌进新壳；旧 CSS 仅 legacy 入口加载。tsx 配置 `jsx: react-jsx` / `jsxImportSource: preact`，Vite esbuild 相同，不加 React compatibility alias/plugin。锁 `preact:11.3.0` 并更新 lockfile；这只是实施决议，本卡未安装。测试仍 node + `.test.ts`，组件纯模型/props契约用 node 测试，实际 DOM 用浏览器验证，不假定 Preact 自带 SSR 包；**不为此引入 SSR 或 DOM 测试库**，DOM/focus 行为交 Playwright 真浏览器。

下层不得反向 import `src/ui/**`；UI 页面不得 import simulation engine、store 或 worker 构造器；UI adapter 才可用 client、纯 selector/命名 helper、元数据 persistence。依赖 lint 把旧 app 的上层限制扩展到 ui；新侧车继承 worker 层限制，不能成为绕开冻结入口的后门。

### 3.2 单一状态方案

不用 signals。模仿参考的轻量 subscribe 模式，但重新定义 store，不复制其 State/Game。

- 会话类型：`none` 或 `{kind:'m9'|'m5'|'m6', epoch, scope, capabilities, projection, revision, lock}` 判别联合；每种 session 关联相应 client/result 类型，禁止 `as M9WorldState` 式桥接。
- store 只持不可变的只读 DTO、page/selection、notice、prefs、operation；完整可变世界留 worker。浏览器已有 load 响应可在 adapter 私有缓存用于纯投影，不向组件暴露。
- operation 为 idle / running（id、label、progress、cancelSupported）/ failed（code、dataStatus、nextStep）；pending 一经点击即同步可见。command/advance/create/load/import/save/切分支均串行；只读可并发但按 scope+epoch+revision 键去重。
- 开新会话 epoch++；旧响应不落 store；更换世界先结束进行中任务（真正 cancel 只调用引擎支持的 cancel，等待终态），关闭旧 client/release lock，再打开新 client。组件卸载只取消订阅，不冒充引擎回滚。
- 成功后取权威投影；拒绝不乐观更新；取消推进保留已提交月份；超时/worker 崩溃 dataStatus=unknown，禁继续写并重开档核验。不能显示笼统的「存档未受影响」。
- 单写者锁复用 `createWorldLock`：作用域至少 engine+world+branch（实际锁键须与对应旧 writer 相同，不能另造独立键绕开 legacy）；锁冲突读可看、写全部禁用。API 不可用则不降级成多写者，提示关闭另一标签或换支持浏览器。
- UI prefs（developer=false、motion 按系统、帮助）仅 localStorage `shinobi-ui-prefs-v1`；developer 每次冷启动强制关闭，世界不记录。prefs 失败不阻断游玩，但提示本次有效。
- `UiActions` 的写入口保持串行；另加三条并发只读门面（architect 裁定 A，`t_89c22cf4` 评论 #849）：`readPeople(query: PeoplePageQuery): Promise<PortResult<PeoplePageDto>>`、`readPerson(characterId: string, options: PersonDetailOptions): Promise<PortResult<PersonDetailDto | null>>`、`readChronicle(query: ChroniclePageQuery): Promise<PortResult<ChroniclePageDto>>`。调用时从 store 当前非 none session 捕获 scope/epoch/revision 与 actions epoch，不接受外部 scope；无会话直接返回 `NOT_OPENED/unchanged` 三段错误且不调用 port。三读不进入写生命周期：不走 `runWrite`/`precheckWrite`，不置全局 busy，不改 `operation`/`notices`/`selection`/`session`/`catalog`/`prefs`，不设 `sessionUnknown`，不推进/保存/导航；read-only/unsupported 锁仍可读；沿用 worker 既有 mutationTail 读屏障，不新增「advance 期间一律 BUSY」。成功透传 DTO（`items:[]` 是成功空页，person `ok:true,value:null` 是已不存在，死亡是正常 DTO）；端口失败原样保留 `code/dataStatus/message/nextStep`（含 `unknown`），unexpected throw 捕获为 `UI_UNEXPECTED/unknown` 三段结果且不向页面抛拒绝；await 完成后先验上下文，会话关闭、scope/epoch/revision/actions epoch 变化或 person 的 developer 开关变化即返回 `STALE/unchanged`（late 成功与 late 失败同此）。不新增取消读 API（无 AbortSignal，不调用 `cancelAdvance` 取消读）。门面行为由 `tests/ui/reads.test.ts`（含 fast-check 属性）与 `tests/ui/contract.test.ts` 名册覆盖。
- 目录门面与 `init` 冷启动边界（architect 裁定 A，`t_57b8680d` 评论 #858）：`UiActions` 另加 `removeCatalogEntry(key: string): Promise<PortResult<void>>`（session-free metadata 写，只删列表登记不删世界）与 `refreshCatalog(): Promise<PortResult<void>>`（只读刷新列表）。两者都复用 `PortResult`，成功一律 `{ok:true,value:undefined}`，正常端 port 抛异常均捕获为失败结果而不 reject；不改 `UiPort`/DTO/`PageProps`/`UiSnapshot`。`init()` 仍是 bootstrap 专用（读取 prefs + catalog 并解析初始 hash），直接重复调用会按冷启动重放 prefs 并把 `developer` 置回 false——这是有意保留的启动接口限制，不是重试 API；目录读取失败/重试改用 `refreshCatalog()`，不借机新增 `hydrated` 字段。`init` 的 catalog 读与 `refreshCatalog` 共用同一读取 helper 与 `CATALOG_READ_FAILED` notice 口径。
- 页面加载态、错误态、分页与输入都是**组件局部状态**，不写 URL、不改 Route、不进 `UiSnapshot`；纯 view-model 函数只做投影、不发起读取：`homeView(snapshot)`、`peopleView(snapshot, page: PeoplePageDto | null)`、`personView(snapshot, detail: PersonDetailDto | null | undefined)`、`chronicleView(snapshot, page: ChroniclePageDto | null)`。`null` page 表示尚无可显示投影（不是成功空列表）；person `undefined` 表示没有详情可显示（缺路由 id 可另显原因），`null` 表示已查且不存在；loading/error/筛选另由页面局部状态控制。查询参数非法一律拒绝（不钳制）：`page` 0 起非负整数、`pageSize` 整数 1..50（两个分页页同一默认 25）、`search` ≤128、`characterId`/`type` 非空 ≤64、月份范围沿侧车 parser（含 from ≤ to）。person id 唯一来源是 `snapshot.route.params.characterId`，不改用 selection/受控者；筛选改变回 `page=0`；scope/epoch/实体变化清旧数据，revision 改变重读，同一查询刷新失败可留旧投影并标非最新；组件自己校验 query/请求序号防快速翻页倒序。
- 阶段 1 字段受限（`t_89c22cf4` 评论 #849）：`PersonDetailDto` 不包含普通玩家技能与关系摘要（技能只在 developer 详情内），`DashboardDto` 只有 `controlledActivityLabel`，不包含普通目标摘要。阶段 1 只呈现已有年龄/地点/职业/健康/行动/死亡与 developer 详情；这些普通技能/关系摘要与普通目标摘要明写「阶段2接入」（随阶段 2 的 person/skills/family 投影交付），不得以「没有」式文案暗示不存在，不伪造空值，不从 developer 数据偷投影；本次不增加第四个读端口/DTO。

### 3.3 路由、错误和代码体积

hash 白名单：`#/menu`、`#/new`、`#/game/home`…；可有 entity/tab 参数但所有字符串先校验，失效实体给「对象已不在」而非抛异常。无会话只拦四个会话页（`home`/`people`/`person`/`chronicle`）→ `menu`（原因 `no-session`）；`menu`/`new`/`saves`/`settings` 无会话可达；`developer` 不要求会话但必须 `developer === true`（否则 → `settings`，原因 `developer-only`）。`guardRoute`、bootstrap `resolveHashRoute` 与 actions 的导航守卫共享同一 `SESSION_ROUTE_IDS`（`src/ui/route-policy.ts`），`resolveHashRoute` 统一委托 `guardRoute`。路由不自行 load 世界，刷新先 menu 明确继续。导航历史支持前进后退，失效/未实现 route 显示原因及可达返回。阶段1未接入页不出现在普通导航（保留 route 注册与阶段标签）；主导航四项中的地图/修行展示禁用「阶段2接入」，不用假空页冒充已完成。

全局 Guard 保住菜单/诊断导出，页面 Guard 以 route+epoch 为 key 重置，人物 sheet 独立 Guard。异步动作错误不靠 Guard：actions 捕获分类，错误含发生什么/已变、未变或无法确认/下一步；技术堆栈与码折叠。只有明确持久成功才报保存完成。

主壳/阶段1小页直载；各 adapter 按选择动态 import；地图、交锋、Legends、Mod、编辑器、开发者说明懒加载。绝不从 main.tsx 静态 import m9Editor/旧 main/three。构建报告记录初始 JS/CSS gzip（不含 worker）、每个 worker、每个懒块与总量；首屏 JS 软预算 120 KiB gzip、CSS 30 KiB，超出需说明与拆包检查，不以未经测量的数字宣称通过。硬门：阶段1首屏无编辑器、three、legacy view chunk 依赖；构建 legacy 本身可以含旧依赖。

## 4. 最小 API、投影与存档决议

### 4.1 读 API 清单（不改变冻结公开面）

M9 契约锁 26 op/11 query/owner/hash，**不修改 m9Protocol/m9Types/m9Engine/m9Queries 原件**。新 UI worker service 组合现有 `M9EngineService`：原消息透传给既有 service；带独立 `ui.read.v1` discriminator 的消息在新 service 读取同一已载入世界，纯构造 DTO。不得创建第二个活世界、第二个月引擎。若现有 service 无公开只读当前态访问，唯一授权对 `m9EngineService.ts` 增 `readPresentationSource()`：返回当前 state 与完整 history 的只读拷贝/投影输入，不暴露可写引用、不改变既有方法返回。已实读该 service 的 `state/currentWorldId/currentBranchId/historyEvents/mutationTail` 私有成员、`adopt` 和 `legendsHistory`：现有 historyEvents 才是完整档案源。getter 定为异步：等待读调用时已排队的 mutationTail 完结，在一个同步片段捕获 scope/state/history 并结构化拷贝，回显revision；若scope变动则显式stale，不取另一个世界的数据。不得在等待期间缓存旧state再配新history。**契约卡对恢复语义落测试；这是一处窄 worker 边界例外，不是改冻结 query 表。**

| 新接口/位置 | 缺口/理由 | DTO与限制 | 影响/必测 |
|---|---|---|---|
| `ui.read.v1: dashboard` | 没有 M9 world_summary，避免每次 load 当 query | scope/revision/month、受控人物摘要、健康/行动、人口、最近叙事事件≤50、archiveGap | 新 uiReadQueries；读取前后 state/hash/事件/存储计数完全相同，稳定排序 |
| `ui.read.v1: people` | 没有 M9 roster/inspector | page 0起、pageSize 1..50；姓名/年龄/地点/职业/健康；detail 以 characterId 查，缺失=null；目标/基因/utility 仅 dev DTO | dto 不暴露可写 state；非法参数 fail closed；死亡人物明确状态 |
| `ui.read.v1: chronicle` | state.events 不代表完整档案 | 真实完整 history，月起止/人物/类型过滤、pageSize≤50、total/hasNext、archiveFloor/legacyUnavailable；明示缺档 | 不拼造缺失前缀；分页无重/漏，跨保存/恢复内容一致 |
| `ui.read.v1: world`（阶段2） | 地图/家族/职业/天下/风物志需要当前事实 | 已有 state 的只读命名投影，按页面 section 请求；数据上限沿引擎，不新增规则 | M9显示只读；与直接纯 selector 比较，零副作用 |
| `uiM9EngineClient.read(...)` | typed UI-only transport | requestId+scope+revision 回显；错误只属 UI 协议 | 并发/旧响应/worker失败测试；旧 client/protocol 回归 |
| `adapters/m5,m6`（阶段2） | 已有原生 query 和写命令够用 | 组合原生查询；没有能力不调用其它 client | 每项映射命令字节/参数与原 helper 一致；跨 engine 拒绝 |
| `UiActions.readPeople/readPerson/readChronicle`（C1 `adapters/port.ts` + C3 `actions.ts` 门面；不改 `UiPort`/DTO/worker） | 页面只拿 `PageProps`（`snapshot`+`actions`）且禁止直接 import adapter/worker/actions 实现；侧车读能力必须有门面才能到达页面（`t_89c22cf4` 裁定 A） | 精确签名：`readPeople(query: PeoplePageQuery): Promise<PortResult<PeoplePageDto>>`、`readPerson(characterId: string, options: PersonDetailOptions): Promise<PortResult<PersonDetailDto \| null>>`、`readChronicle(query: ChroniclePageQuery): Promise<PortResult<ChroniclePageDto>>`；query 非法拒绝（不钳制）：page 0 起非负整数、pageSize 整数 1..50（UI 默认 25，两页同一默认值）、search ≤128、characterId/type 非空 ≤64、月份范围沿侧车 parser（含 from ≤ to）；person `options.developer` 实际传给 port 的 developer = `options.developer === true && snapshot.developer === true && snapshot.prefs.developer === true`，开始/完成间 developer 模式变化返回 STALE；不新增取消读 API（无 AbortSignal，不调用 `cancelAdvance` 取消读） | `tests/ui/contract.test.ts` 名册 + `tests/ui/reads.test.ts`（参数校验/空页/null/死者、无会话 `NOT_OPENED` 且 port 调用 0、只读锁可读、零 store 通知/写调用 0、三种 dataStatus 原样与 throw 捕获、并发读、换世界/同世界重开/dispose/revision 更新的 late 成功与失败均 STALE、developer 三与脱敏与 pending toggle、fast-check 属性） |

**阶段 1 字段受限（`t_89c22cf4` 评论 #849）**：`PersonDetailDto` 不包含普通玩家技能与关系摘要（技能只在 `developer` 详情内），`DashboardDto` 只有 `controlledActivityLabel`，不包含普通目标摘要。阶段 1 呈现已有年龄/地点/职业/健康/行动/死亡与 developer 详情；普通技能、关系摘要与普通目标摘要统一标为「阶段2接入」（分别随阶段 2 的 person/skills/family 投影交付），不得以「没有」式文案暗示不存在、不伪造空值、不从 developer 数据偷投影。本次不增加第四个读端口/DTO；`chronicle` 已提供 `total`/`hasNext`/`archiveFloor`/`legacyUnavailable`，足够阶段 1，不承诺缺失前缀完整，也不从 `sequence` 硬推未提供的月份范围。

**不新增**游戏写 API、随机概率公式、统一世界 schema、派生档案持久化。显示命名优先复用 localization/m5History/m6App/m7App/m9App 纯 helper；不为美观改引擎文本。

随机操作需在确认前展示**权威预览**：已有纯 availability/预览函数可复用，若只有内部计算则先开只读预览投影，与实际 resolver 同源，不在 UI 重算。无精确概率模型的整场战斗显示「多步战术模拟，无单一胜率」及已知代价/风险，不捏造百分比；确定性规则选择写「按效用确定」，不叫抽奖。需要确切概率却尚无投影的操作禁用并注明缺口，不能以「随机」二字充当概率验收。相关阶段2卡须完成预览方可通过。

### 4.2 新 UI 存档（新格式不等于重写底层存档）

最小方案是**新元数据目录+新外壳文件**，不改引擎库版本。`shinobi-ui-catalog-v1` IndexedDB v1，store `entries` keyPath `key`：key=`engine/worldId/branchId`，字段 engine、worldId、branchId（无分支代引擎固定 main）、label（1..40）、lastOpenedAt、lastSavedAt、uiFormat=1。仅在新 UI 创建/导入/显式保存成功后注册；不会扫描旧数据库，旧记录不可在普通菜单加载。底层仍各代原库，其记录由原 worker 单独维护。

继续优先本 UI 成功打开时间最新记录（时间只管排序，不进 simulation）；load 失败保留条目+原因，用户可「移除列表项」（仅元数据，不能冒充删除世界）。无条目禁用继续并给原因。阶段1不做世界删除（现 client 无统一 delete API），不搬参考的删除按钮。

`UiActions` 目录门面（architect 裁定 A，`t_57b8680d` 评论 #858；精确签名，复用 `PortResult`，不改 `UiPort`/DTO/`PageProps`/`UiSnapshot`/adapter 错误码）：

- `removeCatalogEntry(key: string): Promise<PortResult<void>>`：session-free metadata 写。非空 string key 校验，不 trim / 不重编码；空串或非 string 返回 `INVALID_INPUT/unchanged` 且零 port 调用；未知本地 key 仍委托 port（底层删除缺失 key 本就幂等）。与写串行互斥（`activeWrite`/`runWrite`），但不原样调用要求 session 的 `precheckWrite`，改用最小目录写前检查：允许 `none`；`sessionUnknown` 拒绝 `DATA_UNKNOWN/unknown`；已有 session 且 lock 非 owned 拒绝 `LOCKED`（read-only，请关闭占用标签页）或 `LOCK_UNAVAILABLE`（不支持单写者锁）；活动会话自己的 key 允许移除（只是忘掉列表定位，不关闭/删除世界，下次显式保存可重新登记）。`activeWrite !== null`（导入/预检/新建/读取开档等写进行中）立即返回 `SESSION_BUSY/unchanged`：不调用 port、不排队、不冒充成功、不覆盖 running 操作、可不多加 notice。只有 port 成功后才不可变 filter `store.catalog` 中对应 key（保留其它项与排序），`operation` 回 `idle` 并显示成功 notice「已移除列表登记，未删除世界」；不附带 `listCatalog`、不改 session/selection/developer/route、不调用任何引擎方法或 `dispose`。port 失败保留 catalog，沿用三段失败 operation+notice，`dataStatus` 按 port 原样保持（目录 adapter 均 `unchanged`），不伪造 `saved`；port throw 保守 `UI_UNEXPECTED/unknown` 并沿既有 unknown 写保护，`refreshCatalog` 不解锁；任务内捕获形成返回值，外层兜底不得吞成成功。epoch 失效后不落 store/notice，返回 `STALE_RESPONSE/unchanged`（message/nextStep 含「目录操作结果已过期，请刷新列表确认；不会删除世界」），不声称原持久写未发生。
- `refreshCatalog(): Promise<PortResult<void>>`：只读刷新，只调用 `port.listCatalog`。成功按现有 `sortCatalog` 替换 `store.catalog`，失败保留旧列表；无 session、只读/无锁、`sessionUnknown` 均可读；不走 `runWrite`/`precheckWrite`、不改 `operation`（尤其不清 unknown 失败）、不清 `sessionUnknown`、不读 prefs、不导航、不改 developer/session/selection；抛异常以读取失败/`unchanged` 表达「本读取未写入，旧列表未更新」，不得设 `sessionUnknown`；刷新成功不代表世界 unknown 已恢复。本动作独立 notice 码 `CATALOG_READ_FAILED`：失败三段文本保留原 port code 于返回结果/技术信息，同码 notice 替换去重；成功只清本码，绝不清目录删除/登记失败、保存 unknown、prefs 等 notice（port.list/register/remove 都可能返回 `CATALOG_UNAVAILABLE`，不能按该码一把清除）。并发三重核对「最新读取序号 + actions epoch + catalog 失效代号」：陈旧请求返回 `STALE_RESPONSE/unchanged` 且零 store/notice 变化；`create`/`continue`/`save`/`confirmImport`/`remove` 开始与结束推进失效代号，`dispose`/`openLegacy` 使在途读失效，`init` 的目录读参与读取序号；若遇 `activeWrite` 先等其结束再捕获代号，等待中 epoch 改变则 stale 不跨会话补读；list 悬挂期有新写开始/结束即失效；重复 refresh 只最新可提交；迟到刷新不复活已移除项、不覆盖导入/保存登记。不新增「dataStatus/ready」store 字段（`dataStatus` 仅失败结果/operation 的 `saved|unchanged|unknown`）。页面目录重试统一改调 `refreshCatalog`（不调 `init`，避免重置 developer）；同名门面由 `tests/ui/catalogActions.test.ts` 属性测试与定向用例覆盖。

新导出单文件 `.shinobi-ui.json`：严格 JSON envelope `{format:'shinobi-ui-save',formatVersion:1,engine:'m9'|'m5'|'m6',label,sourceBranchLabel,payloadEncoding:'base64',payload}`。payload 是对应原生 exporter 产出的字节（M9 gzip/plain，M5/M6 原有文本 UTF-8），原生 header/content pin/history/hash 保持原样；不嵌 UI prefs、锁、派生投影。阶段1 reader 只接受 engine=m9；阶段2读三种，未知格式/字段/版本拒绝。

- 新 UI 不承诺直接导入旧裸档，不调用 migrateStored 或迁移 reader。**旧迁移代码/测试仍保留**；不兼容是 UI 入口策略，不是删除底层兼容契约。
- envelope 文本上限 24 MiB；先 file.size 检查，再 JSON/strict shape/base64 校验，解码 payload 仍受原生文件/解压上限约束（M9 16 MiB/64 MiB；M5/M6 用各自常量），不放宽原界。
- 导入预检→显示 engine/名称/体积/来源分支→确认→原生 import；原生失败零写入，已有 worldId 冲突照原生拒绝。确认前不得替换会话。跨 profile 不进行降级/转换。
- M9 非主分支导出导入仍**落新的 main**（D43），不是保持 branchId；名字只作说明。Mod不内嵌，导入缺依赖给 MOD_MISSING/安装指引，绝不静默标准场景。
- 引擎成功写入但 catalog 写失败：显示「世界已保存，列表登记失败」，给导出/重试登记；不谎称整笔失败、不得删除已提交世界。catalog 不可用时仍可本次游玩+导出，但明确下次不能靠继续定位。
- 保存按钮调用原生 save，月/命令是否自动持久沿原生 service，不增定时 autosave；切走前若 dirty/unknown 提示保存或放弃本次会话，不能声称回滚已提交月份。页面隐藏/卸载不保证异步保存，提醒导出重要档。
- UI import/export round-trip 的等价指标是解析后原生 state hash、history checksum/event bytes；不是 gzip 或外层时间/label 字节相同。

## 5. IA、页面清单与共同交互

### 5.1 导航

桌面左栏三组：自己〔近况/修行/合约/交锋/家族〕；天下〔地图/人物/天下/秘境/情报/编年史/风物志〕；管理〔传承与历史/存档/模组与场景/编辑器/分享与导入/设置〕。主导航顺序固定 **近况·地图·人物·修行**。手机底部四主项+更多，更多为可关闭导航 sheet，不横滑堆按钮。阶段1可达 menu/new/home/people/person/chronicle/saves/settings/developer（最后需开关）；分享基础入口在 menu/saves，独立高级页阶段2。阶段2保留能力不支持项但写明具体能力差异，不能以 disabled 无理由遮掩。

### 5.2 全页共同状态 G（下表每页均适用）

G0 首次 loading 骨架+读屏状态；G1 空态说明数据不存在/尚未发生及唯一下一步（不能把错误当空列表）；G2 错误保留输入与旧投影、标记非最新、三段信息+重试；G3 按钮 pending+可见禁用原因，`aria-describedby`，缺能力/锁/死亡/未满足条件分别解释；G4 页切换关闭菜单、焦点到 h1 `tabindex=-1`，实体关闭回触发器；G5 390px 单列、卡片代替宽表、长名折行、44×44点击、无横滚；G6 不显示 raw ID/英文枚举，技术信息用 details 且默认关闭。表中「焦点」为 G4 之后顺序；所有提交/删除/随机风险共用 §6 Dialog，不另造 confirm。

阶段 1 主循环页（home/people/person/chronicle）的 loading/error/分页/输入全部是**组件局部状态**，不改 URL、Route 或 `UiSnapshot`；纯 view-model 签名：`homeView(snapshot: UiSnapshot)`、`peopleView(snapshot: UiSnapshot, page: PeoplePageDto | null)`、`personView(snapshot: UiSnapshot, detail: PersonDetailDto | null | undefined)`、`chronicleView(snapshot: UiSnapshot, page: ChroniclePageDto | null)`。`null` page 不是成功空列表；person `undefined` = 没有详情可显示（缺路由 id 另显原因），`null` = 已查且不存在；developer 内部字段只在 `snapshot.developer === true` 时显示，关闭开关的当次渲染立即隐藏旧全知内容。页面经 `actions.readPeople/readPerson/readChronicle` 取数，不直接 import adapter/worker/actions 实现；`pageSize` 默认 25、上限 50，非法值拒绝不钳制。阶段 1 的普通技能/关系摘要与普通目标摘要明写「阶段2接入」，不伪造空值、不从 developer 数据偷投影。相应测试：C5 的 `tests/ui/home.test.ts`、`tests/ui/people.test.ts`、`tests/ui/person.test.ts`、`tests/ui/chronicle.test.ts` 断言这些纯 view-model 投影与局部状态文案（三读门面由 `tests/ui/reads.test.ts` 覆盖）。

无会话入口与目录读取约定（`t_57b8680d` 评论 #858）：`menu`/`new`/`saves`/`settings` 无会话可达（设置页可开 developer 后进入 `developer`）；四会话页（home/people/person/chronicle）无会话被守卫回 `menu` 并给原因，`developer` 无开关回 `settings`。无会话时保存/导出按钮禁用并给可见禁因（请先创建、继续或导入世界）；`save()`/`exportSave()` 以 `NOT_OPENED/unchanged` 三段失败拒绝且不调用 port（`exportSave` 返回 `null`）；不伪造成功、不从旧 notice 猜结果。目录读取失败（`listCatalog`）显示错误并保留旧列表/输入，notice 使用独立动作码 `CATALOG_READ_FAILED`（原 port code 保留在技术信息/返回结果），重试调用 `actions.refreshCatalog()`：成功只清 `CATALOG_READ_FAILED`，不关闭 developer、不清 unknown 写保护、不覆盖删除/登记失败的其他 notice；移除列表项成功/失败/取消由 `removeCatalogEntry` 返回结果决定，不额外强制重读，确认框取消不得触发删除。

| route/页 | 阶段/能力 | 控件与数据 | 专属空态/禁用/失败 | 焦点与390px细则 |
|---|---|---|---|---|
| menu 开始 | 1/无会话 | 新世界、继续、导入、设置、已登记档列表 | 无档指向新建；读取失败不能显示无档（`CATALOG_READ_FAILED`，重试 `refreshCatalog`）；条目缺失可移除登记（仅元数据，取消不删除） | 主操作→列表→设置；封面为原创 CSS 无图片 |
| new 新游戏 | 1 M9；2加M5/M6 | 名称、seed、确认；2加玩法/职业/历史起点/场景/模组 | seed空/超128禁创建；阶段1固定month0/标准；2历史创建进度可取消，不留假成功 | 名称→seed→玩法→条件字段→创建；手机全部纵排 |
| home 近况 | 1/共同 | 月历、主角健康/职业/行动摘要（`controlledActivityLabel`；普通目标摘要阶段2接入）、叙事事件、人物链接；1月/12月/更多1..600、取消/暂停原因/恢复 | 无受控者显示旁观与自然继任结果；读失败可存取；未知提交状态禁推进 | 推进组→摘要→事件；进度不盖住手机导航 |
| people / person 人物 | 1/共同 | 搜索/在世筛选/分页、人物sheet（年龄/地点/职业/健康/死亡；技能与关系摘要阶段2接入）；2 rules/传记 | 无结果可清筛选；人物死亡/已不存在非崩溃；dev才看内部目标/基因/效用 | 筛选→结果→页码；sheet全宽、可滚正文、关闭按钮常驻 |
| chronicle 编年史/事件 | 1基础；2完整细分 | 月区间/人物/类型、分页、中文事件、详情；完整archiveGap提示 | 无匹配可重置；缺档显范围，不写「完整历史」 | 筛选可折叠但状态可见；分页不做横宽表 |
| saves 存档 | 1/共同 | 保存、登记列表重开、导入导出、保存/打开时间、存储风险；无会话禁止保存/导出并给禁因 | quota/损坏/锁冲突三段错误；无档引导创建；不支持delete world；目录读取失败 `CATALOG_READ_FAILED` 重试 `refreshCatalog`；移除登记仅元数据 | 保存→列表→传输；每档一张卡，不显ID |
| settings 设置 | 1/共同 | 动效、说明、developer开关、返回菜单（无会话可达） | 偏好写失败写明仅本次；关dev在dev路由回settings | 开关真实label；开dev告知全知/独立档风险 |
| developer 开发者 | 1入口；2新调试页 | 全知标记、M1/M2检查器、LOG、教学/出生、性能/哈希；阶段1链接legacy | 默认不加载；不能访问当前普通会话作越权写；开旧入口前确认保存/关闭新session | 无开关直接路由拒绝；技术长串折行 |
| map 地图/聚落 | 2/共同读、M5/M6写 | 八省/聚落列表、地图选择、相邻路线、资源/人物、旅行入口 | 无路线/已在目的地/灵域受困/缺能力说明；地图失败仍列表可用 | SVG可键盘选；手机地图下列表，不只拖拽/颜色 |
| skills 修行/职业 | 2/共同读、M5/M6写 | 已知/掌握技法、职业资格/进展、训练、教学；M6研究链接 | 无技法/受伤/忙/无师徒/不支持操作各有原因 | tab用方向键；训练字段纵排；教学M2调试版只dev |
| contracts 合约 | 2/M5/M6 | 创建（到达/交付）、接受、取消、资源转移、期限/酬劳/状态 | 无合约解释去创建或等候；权限/资金/地点/到期禁因；拒绝不清表单 | 成本在确认前；每份合约卡，不横滚账本 |
| combat 交锋/小队 | 2/M5/M6 | 冲突回避、切磋/敌对、盟友/对手、目标败逃俘护、条件命令、结果/伤势、逃脱/释放 | 无同地候选引导旅行；无权限/队伍超限/目标不合法禁因；战术无捏造单一胜率 | 多选用带label的checkbox；条件命令纵向卡、不可依赖拖拽 |
| family 家族 | 2/共同读；M5/M6治理 | 亲属/血统/关系、继承人/代际、族长与办公室、委托/撤销 | 无亲属显示未记录；已死/无继承人显示旁观；出生操作仅dev | 谱系旁有等价文字列表；继任事件链接chronicle |
| nations 天下 | 2/共同读、M6写 | 国家/聚落/机构/角色/库存、建村/建机构/研究/宣战/议和、战争供给/损耗 | 无国家/战争不是错误；领袖/资源/冷却/槽位/邻接禁因，拒绝留输入 | 聚落/战争卡；宣战二次确认；不是M4战斗 |
| mystery 秘境 | 2/M9 | 遗迹探索/方式、神器转交/溯源、异兽遭遇、契约缔结/解除、灵域进入/离开、突破衰减 | 无可探索/无遗物/封门/上限/贡赋/受困原因；概率预览同源 | 六tab可换行或select；贡赋风险确认；禁止横滑tab |
| intel 情报 | 2/共同只读 | 已知事实/客观记录入口，未知明确未知；dev全知分开 | 不发明 D16 belief/myth 系统；无情报说明当前只提供客观资料 | 信息来源/月份文字；手机列表 |
| lore 风物志 | 2/内容只读 | 血统/技法/机构/地方/规则定义浏览、来源包名 | 无条目给筛选重置；冻结定义只读 | 分类→列表→详情；原始字段仅技术details |
| legacy 传承与历史 | 2/M9 | 历史起点/起点人物、六类Legends、分页/时间线/缺档、快照创建/删/恢复、分支建/改名/开/删 | 四分支/四快照/名称1..40、主分支不可删/有子不可删；恢复总开新分支不覆盖 | 子tab历史/Legends/分支/快照；确认回焦；手机操作独立行 |
| mods 模组与场景 | 2/M9 | 文件校验/安装、列表、启停/导出/删除、依赖顺序/冲突、pin提示、场景新建 | 无包引导选文件；MOD_IN_USE/MISSING等中文；场景不支持前史 | 先校验报告后安装；权限表纵排；技术哈希折叠 |
| editor 编辑器/沙盒 | 2/M9创作 | scenario/rule/trait/meter/text结构表单、增删/预览/同源校验、12月内存沙盒报告、导出包、只读内容检查器 | 冻结内容不可编辑；缺引用/超限/无效果定位字段；沙盒失败留草稿 | h1→类型→字段→错误汇总→预览；每嵌套项卡片，增删后焦点就近；离开未导出确认 |
| share 分享与导入 | 2/共同，M9高级 | 阶段1传输复用；来源branch/内容依赖清单、压缩/大小/校验说明、文件下载/选择/确认 | 不承诺云码/嵌mod；新分区缺依赖指向mods；格式不符零写 | 文件→预检→确认→结果；不要求剪贴板权限 |

## 6. 设计系统与组件契约

参考 MIT 源码的蓝染/白纸/山吹节奏，保留其许可证及来源记录（clone LICENSE Copyright 2026 Pan Yeung）。移植的是布局、控件行为，不是页面业务 JSX 或素材。禁止复制其 music/sound/images/packs/engine 文案内容库。所有地图形状来自旧线自己的地理数据，图案用原创 CSS/SVG；不增加网络字体。

tokens 固定：背景 `#e6ebee`、纸面 `#f8faf9`、墨 `#18202e`、次墨 `#505c6e`、线 `#c3ccd4`、导航靛 `#1d2f52`、深靛 `#14223d`、重点金 `#edb02e`、危险 `#9c2747`、成功 `#245c49`。危险/成功同时文字+图形。字体正文 system-ui/PingFang SC/Microsoft YaHei/sans-serif；标题 Kaiti SC/STKaiti/serif（本机没有则退回），不依赖 LXGW 下载。正文16px/1.65、辅助≥14px、h1 28px、h2 24px；间距4/8/12/16/24/32，圆角4/8，内容max1120、侧栏176、窄页720；≤767单列，768–1023可双列但导航sheet，≥1024侧栏。所有操作目标min44×44（参考源码部分40/42px，**不得原样照搬**），输入16px防手机缩放。对比实测普通文本≥4.5:1、焦点/非文本≥3:1；未测不能标已满足。

- Button：primary/secondary/quiet/danger；`disabledReason` 必需当disabled；busy label「正在…」，防重复触发，图标不单独表达。原因是常驻文字而非hover tooltip。
- Field：label/hint/error关联id，数值保留用户未提交文本，提交时范围校验；错误汇总可跳字段；不把非法值悄悄夹到有效值。
- Dialog：原生 dialog 或等价ARIA；唯一模态栈、标题/描述、焦点进入首个安全操作/标题、Tab圈定、Esc=取消、关闭归还触发器（消失则下一逻辑按钮）。进行中不可假取消已提交动作；取消是关闭确认，不是撤销引擎。
- Notice/Toast：成功polite、错误alert；失败常驻到处理，不定时消失；非阻塞并不抢焦点；关键失败同时页内状态，不能只闪toast。
- Tabs：role/tablist、aria-selected、方向键/Home/End、关联panel；390px换行或分类select，不产生横滚。
- Card/Empty/ErrorPanel：标题层级一致，空态/错误明确分开；ErrorPanel技术码放details。Progress给completed/total/已提交月份文字、取消是否支持；不伪造百分比。
- PersonLink：显示姓名而非id；缺名为「未记录人物」并能查看说明；同名补年龄/地点，不露短ID。Meter给数字/单位与范围，不仅色条。

## 7. 旧入口→统一 IA 完整能力映射

以下 F01–F42 是功能族台账；斜线中各动作均须测，不能只测一代表项。1/2=阶段；D=仅开发者；M5/M6/M9=实际执行adapter。底层旧档迁移 **保留原件但新UI不提供**，不能当漏功能偷偷删掉。

| 编号 | 旧入口/源码证据 | 旧功能（含子操作） | 新落点/执行者 | 阶段 |
|---|---|---|---|---|
| F01 | main.ts appendM3…M9EntryControls / m9 entry | seed、新建/打开、返回上代、client dispose | menu/new/catalog；技术mode选择仅developer；返回菜单关闭会话 | 1；其它profile2 |
| F02 | view.ts world controls / diagnosticApp | 创建/推进1..600/恢复/取消/进度/中断 | home时间控件（各代原生），M1/M2原版在D | 1/D |
| F03 | diagnosticApp save/load/export/import | 保存/最新档/兼容与恢复/文件导入导出 | saves/menu新envelope；旧工具仅D独立档 | 1/D |
| F04 | main.ts migrateStored controls / diagnosticApp migration | M0…M9旧档迁移、冲突/损坏提示 | 新UI不提供；legacy独立入口保持，禁止新UI调用 | D保留 |
| F05 | view.ts summary/roster/inspector | revision/hash/content/seed/ticks、全知名单/目标/utility/基因 | developer/技术details；people只正常人物投影 | 1/D |
| F06 | view.ts M2 scenario controls | focus/clear observer、显式出生/模板/地点、教学师生技法 | developer；非developer无调试按钮；M9正常控制人物仅起点选择 | 1D旧入口，2D新host |
| F07 | view.ts recent events/activity log | 原始LOG/诊断事件/错误状态 | developer/log；正常叙事事件home/chronicle区别呈现 | 1 |
| F08 | view.ts mapRenderer / M3 query m3_map | 八省地形/边界/聚落/列表回退/选取/缩放、位置详情 | map（自身世界投影，不用别代引擎state强转） | 2 |
| F09 | view.ts M3 travel controls | 路线/相邻目的地/start_travel | map/旅行 M5/M6；M3独有诊断D | 2 |
| F10 | view.ts contract controls / m5App builders | 到达/资源交付合约创建、接受、取消、期限/保证金 | contracts M5/M6 | 2 |
| F11 | view.ts economy/account controls | 账户/资源余额与流水、转移资源 | contracts/账目与map聚落 M5/M6 | 2 |
| F12 | view.ts authority/delegation | 办公室权限、授予/撤销委托、期限/有效性 | family/治理 M5/M6；无权限原因 | 2 |
| F13 | m4Playtest buildM4CombatCommand / m5View fight | arena、切磋/敌对、盟友/对手、条件/阈值/动作/技法、败逃俘护 | combat/准备、小队、命令 M5/M6；M4独立测试D | 2 |
| F14 | m4Playtest buildM4CaptivityCommand | 逃脱、释放、囚禁/伤势/战斗结果、月恢复 | combat/俘虏与结果 M5/M6；M9仅现有事实 | 2 |
| F15 | m5View actions / m5App | 四职业选择与显示、技能/目标/健康/伤势、已知/掌握 | new/职业，home/person/skills；M5/M6写，M9读 | 2（基础读1） |
| F16 | m5View train/travel/accept/avoid | 训练、自由旅行、接受合约、回避冲突 | skills/map/contracts/combat M5/M6 | 2 |
| F17 | m5View teach | 教学候选/技能/条件、师生进展 | skills/传授 M5/M6；M2版仅D | 2 |
| F18 | m5View sandbox | 寿命比例设置、范围/标准提醒、最近变更记录 | developer/沙盒 M5/M6（操作仍原生规则） | 2D |
| F19 | m5View clan/leadership | 家族/血统/亲属/领导权、继任、死亡/旁观 | family；home继任提示；chronicle | 2（摘要1） |
| F20 | m5History / m5View history | 完整档案开关、类型/人物/月起止筛选、重置、新/旧页、缺前缀 | chronicle（各代档案，不把窗口冒充完整） | 1基础/2完整 |
| F21 | m5View biography categories | 人物传记、亲属/关系/训练/合约/战斗/家族/继任分类、类别计数 | person/传记→chronicle过滤 | 2 |
| F22 | m5View worldLock/pausedAdvance | 单写者锁、读模式、暂停理由/恢复、重复命令 | 全局session/home/saves，所有写入口同门 | 1 |
| F23 | m6View / m6App list_* | 国家/聚落/机构/知识/研究/战争列表、人物检查器 | nations/skills/person；M6原生，M9当前事实只读 | 2 |
| F24 | m6View buildM6Found* | 建村（父聚落/省/总督）、建机构（蓝图/维护） | nations M6 | 2 |
| F25 | m6View buildM6StartResearch* | 学院/知识选择、研究槽/进展/发现/流传/失传 | skills/研究→nations M6 | 2 |
| F26 | m6View buildM6DeclareWar/ProposePeace | 宣战/议和、相邻/休战/领袖/供给/人口损耗 | nations/战争 M6，非M4战斗 | 2 |
| F27 | m6View buildM6Training/FreeTravel | 训练技能、旅行目的地、检查器 | skills/map/person M6 | 2 |
| F28 | m7View/m7App listRuins + explore | 遗迹列表、探索方式/门槛/风险/坍塌 | mystery/遗迹 M9 | 2 |
| F29 | m7View transferArtifact / provenance | 神器状态/持有/制造/溯源、转交候选 | mystery/神器 M9 | 2 |
| F30 | m7View confrontCreature | 异兽状态/目标/记忆/遭遇方式/战果 | mystery/异兽 M9 | 2 |
| F31 | m7View offer/breakPact | 契约种类/庇护者/聚落、贡赋/短缺/解除 | mystery/契约 M9，区别经济合约 | 2 |
| F32 | m7View enter/leaveRealm / breakthroughs | 门/进入/离开/试炼/受困、突破路径/衰减/上限 | mystery/灵域与突破 M9 | 2 |
| F33 | m7View createBirth / generations | 模板/地点/显式出生、代际验证 | developer/出生 M9；普通family读谱系与继任，不开放按钮 | 2D |
| F34 | m8View create/select_start_character | 0/60/120/180/240月历史起点、进度/取消、开始月人物选择/关闭窗口 | new/年代与legacy/起点 M9，真实前史不快进模拟 | 2 |
| F35 | m8View snapshot methods | 命名快照创建/列表/删除/恢复成新分支、数量与名称限制 | legacy/快照 M9 | 2 |
| F36 | m8View branch methods | 从head/快照建分支、列表/改名/切换/删、主线/有子限制/锁 | legacy/分支 M9 | 2 |
| F37 | m8App legends / m8View | 六类概览/分页/详情时间线、缺档/截断提示 | legacy/Legends M9（客观，不加神话模拟） | 2 |
| F38 | m8View storage estimate/export/import | 存储占用、gzip/plain分享、进度/取消/坏档/冲突 | saves基础1；share高级2；native payload封新壳 | 1/2 |
| F39 | m9App fetchExtensions / m9View mod controls | validate/install/list/toggle/export/remove、错误/依赖/pin | mods M9 | 2 |
| F40 | m9View scenarios / rules | 场景列表/新建、rules_overview/character_rules、中文rule_fired史 | mods/new、person/rules、chronicle M9 | 2 |
| F41 | m9Editor / m9View editor controllers | scenario/rule/trait/meter/text增删编辑；触发器/条件/否定/比较/引用/权重/费用/效果/能力；预览/校验/导出 | editor结构化表单，沿用纯draft/packager，不编辑冻结内容 | 2 |
| F42 | m9Editor runM9EditorSandbox / readonly inspectors | 固定seed12月内存沙盒/报告、只读character/bloodline/technique/event/institution/world检查器 | editor/试运行；lore/只读内容；内部诊断D | 2 |

核对方式：实读上述 view 的 imports/handler、`client.*` 调用与对应 app test 文件；`search_files` 检索 client调用、build*Command、data-action、makeButton、history分类；由F表反向匹配。实施契约卡要把每个 F 的子动作变成测试case和route/adapter capability表，新增 handler 必须关联F或申请新增映射。**完成标准不是42行都挂一个链接，而是所有子操作有可达控件或明确D/不兼容策略。**

## 8. 旧测试保留、迁移与回退

阶段1 **34文件全保留运行**，不因默认入口变化删/skip/source-string松绑。旧入口smoke仍走legacy.html（工具owner统一改URL，不改断言）；新增smoke:m10独立测试默认入口。以下逐名台账的“替代”均是阶段2独立清理卡的前置，不是当下删除许可。

| 现有 tests/app 文件（均.test.ts） | 保留/最终处理 | 新覆盖 |
|---|---|---|
| diagnosticApp | 保留逻辑；旧DOM部分最后退役 | developer/session/errors |
| localization | 纯命名保留 | labels/no-id |
| m3Entry | legacy入口保留至清理 | menu/sessionDispose |
| m3MapRenderer | 保留独立renderer或随替代删除 | map keyboard/listFallback |
| m3Ui | 保留到清理 | map/contracts/family |
| m4Playtest | 命令builder保留；DOM清理 | combat/conditionalOrders |
| m4SummaryWorldId | 保留到清理 | session scope |
| m5CharacterNames | 纯函数保留 | labels |
| m5Gate | 纯门禁保留 | capabilities |
| m5HistoryUi | 保留到清理 | chronicle/biography |
| m5Localization | 保留 | labels/errors |
| m5Lock | 保留 | session/lock |
| m5Responsive | 旧CSS清理时替代 | m10 browser390 |
| m5Ui | 保留到清理 | home/skills/contracts/combat |
| m6Actions | 纯builder保留 | adapter m6 mapping |
| m6ActionsProperty | 属性保留 | direct-client parity |
| m6Entry | 保留到清理 | menu profile |
| m6Localization | 保留 | labels |
| m6Responsive | 清理时替代 | nations390 |
| m6Ui | 保留到清理 | nations/skills |
| m6WorldSelectionProperty | 属性保留 | stale epoch/scope |
| m7Actions | 纯builder保留 | adapter m9 mystery |
| m7Entry | 保留到清理 | menu profile |
| m7Localization | 保留 | labels |
| m7Ui | 保留到清理 | mystery |
| m8Actions | 纯builder保留 | branches/snapshots |
| m8Entry | 保留到清理 | menu/new historical |
| m8Localization | 保留 | legacy/share |
| m8Ui | 保留到清理 | legacy histories |
| m9App | 纯函数保留 | mods/rules adapter |
| m9Editor | 纯draft/validator保留 | editor UI browser |
| m9Entry | 保留到清理 | menu standard |
| m9Localization | 保留 | labels/errors |
| m9Ui | 保留到清理 | mods/editor/rules |

阶段1、阶段2验收前均保留legacy.html，不保证新envelope可在legacy直接导入，不提供同档回退承诺。开发者入口全页导航前先关闭统一session，不能新旧worker并存；新tab可能仍出现旧tab，依靠同一原生锁拒绝多写。阶段2完整通过后才开cleanup：先把D功能迁入新的独立dev host、把依赖旧helper提为纯模块并保持测试，再删旧view/legacy入口及仅测旧DOM的文件，替代台账与新旧测试计数附PR；不能整目录删除。回滚阶段1用revert UI入口/构建提交恢复旧入口，新目录元数据不删；旧库原件不改。回滚不迁移新档，不改main历史。

## 9. 两阶段实施卡规格（交 orchestrator，当前只开阶段1）

**旧 UI 边界澄清（architect 裁定 `t_41b5c416` 评论 #889；D55 既有边界，不新增 D 行）**：`legacy.html` 旧入口与旧 `src/app` UI 在阶段 1/2 验收前原样保留，**不表示旧 UI 已达到新壳 D55 的 presentation 标准**。阶段 1 浏览器矩阵仅对场景 10 `legacy-open` 且实测 `pathname=/legacy.html` 的共同断言 A 七项新壳 presentation 检查（overflow / 44px 触控 / disabled 原因、可见文本、焦点可见、状态文字、对比度）标 `not applicable` 并记录原因；原始实测值、失败元素与按新壳阈值的观测结果照常保留且不得改写为通过。`console`/`pageerror`/`unhandledrejection` 不豁免；场景 10 的 `legacy-confirm`、返回新壳截图点及全部生命周期语义断言仍执行完整 A/语义验收。N/A 单列计数、不计入 PASS 分子。详见 [测试计划 §3](M10_TEST_PLAN.md) 与 [DECISIONS.md](../DECISIONS.md) 表外裁定引用（D01–D55 表文与 55 计数不变，文档状态仍 planned）。

每卡必须独立reviewer→INT单合并队列。公共类型先合，owns不重叠最多3 lane、全局5；parent只写 code_dep，file_note不造假串行。下表编号不是已创建卡ID。

| 卡 | owns / forbidden | code_dep | 交付/检查 |
|---|---|---|---|
| C0 文档同步 | DECISIONS/ROADMAP/STATUS/OPEN_QUESTIONS、tools/check-docs.ts、tests/tools/docsInventory.test.ts；禁产品代码 | 本设计 | §10五行与计数50→55，docs:check + docsInventory；保护路径需评论 |
| C1 契约/侧车读边界 | src/ui/model.ts、adapters/port.ts、uiReadProtocol.ts、新tests/ui/contract；只许m9EngineService增加只读source getter；禁m9Engine/m9Protocol/m9Types及旧tests | 设计 | 明确DTO/prefs/catalog/envelope结构、capability union；getter当前态/完整history/恢复语义实读，fast-check零副作用；m9Contract回归；边界卡full check |
| C2 壳/设计系统/构建 | package/lock/tsconfig/vite、index/legacy.html、src/ui/main/shell/routes/parts/tokens/style；禁adapter业务/engine | C1 | Preact锁版本、三态错误/焦点/44px/响应式、lazy注册；构建+typecheck/lint+contract；此卡独占配置 |
| C3 读worker/adapter/目录/文件 | 新uiReadQueries/uiM9*、uiCatalog、adapters/m9/catalog/portable/labels、store/actions；禁C2与原生存档/engine/fixtures | C1 | 真worker read + import/export/目录失败恢复/epoch/locks；fast-check parity；定向与m9Contract，持久/worker边界full check |
| C4 开始/存取/设置 | pages/menu/new/saves/settings/developer与定向tests/ui；禁store/actions/model与C5页 | C2,C3 | 新建/继续/文件导入导出/偏好/legacy跳转；所有G状态；typecheck/lint+定向vitest+m9Contract+docs:check |
| C5 主循环页 | pages/home/people/person/chronicle与定向tests/ui；禁共享壳/store与C4页 | C2,C3 | 推月/取消/暂停、正常事件与人详情、经 `actions.readPeople/readPerson/readChronicle` 取数、局部状态与纯 view-model（homeView/peopleView/personView/chronicleView），scope正确；阶段1字段受限处写「阶段2接入」；同C4检查 |
| C6 工具与机械门 | tools/m10-browser-smoke.mts、对应tests/tools、必要script/gate注册；禁产品代码与旧断言削弱 | C2（构建与route） | 提供测试计划矩阵可执行脚本；新增smoke:m10；配置文件合并队列独占。M10 gate登记精确名单/CI方式先审，非本卡自动授权workflow变更 |
| C7 阶段1真QA/最终验证 | artifacts/m10-stage1、M10_TEST_PLAN结果、QA_REPORT；reviewer只读 | C4,C5,C6及各自INT（含C0–3） | 完整check+M9回归+smoke:m10、真实桌面/390截图与manifest，禁止mock worker；所有必需项有终态 |
| C8 阶段1checkpoint链 | PR证据与卡评论，不写产品 | C7 | gate:merge实际green→architect PASS→master-reviewer→Manager交付；不删旧view，不立即拆阶段2直到此阶段通过 |

**三读门面补丁（`t_89c22cf4` 评论 #849，裁定 A）**：C5 开工前以单张原子补丁合入 C1 `src/ui/adapters/port.ts`（`UiActions` 增加三读签名并把顶部「Every action serial」注释改为「写串行、读并发」）、C3 `src/ui/actions.ts`（scope/epoch/revision/actions epoch 捕获与完成时有效性检查、query 校验、developer 三与、端口失败原样、`UI_UNEXPECTED/unknown` 捕获）、`tests/ui/contract.test.ts` 名册与新增 `tests/ui/reads.test.ts`（含 fast-check 属性：生成的 query/读序列不改输入且写调用数 0；任意会话转换后 late 成功与失败均为 STALE 且不触碰 store）。不新增 D 行；决策计数保持 55。

阶段2模板（不是本次立即dispatch）：

| 卡 | owns | code_dep/验收 |
|---|---|---|
| P2-1 profile接入 | adapters/m5,m6、capability注册、profile新建/portable分派；model只契约owner改 | 阶段1验收；原生命令参数parity/存档往返，先契约后页面 |
| P2-2 地图/修行/职业/合约/交锋 | pages/map,skills,contracts,combat + tests | P2-1；F08–17，概率/条件/俘虏/3v3按钮全映射，不能以staged声称natural |
| P2-3 家族/天下/情报/风物志 | pages/family,nations,intel,lore + tests | P2-1；F12,F19,F23–27，继任/权限/建村/研究/战争 |
| P2-4 秘境/传承 | pages/mystery,legacy，new历史起点（同new文件合并队列独占） | 阶段1；F28–37，六类Legends/分支锁与恢复不覆写 |
| P2-5 Mod/规则/编辑器 | pages/mods,editor、person规则panel；可提纯m9Editor helper不改语义 | 阶段1；F39–42，fixture安装→场景→24月→规则效果→导出；内存沙盒零写 |
| P2-6 分享/开发者完整接管 | pages/share/developer、dev host、旧helper迁纯模块 | P2-1及所用域已合；F03–07,F18,F33,F38；不加裸档迁移 |
| P2-7 全矩阵QA | artifacts/m10-stage2、结果账本 | 所有P2 INT；42功能族全部子操作证据，完整引擎/M9契约绿 |
| P2-8 清理 | 精确逐文件旧view/仅DOM测试/legacy入口，纯函数另存 | P2-7及独立审查同意；34文件台账替代先绿，D功能不得消失 |
| P2-9 最终验证/审查 | 最终exact-head证据 | P2-8 INT；full check+全部smoke/gate→architect→master→Manager |

普通卡定向vitest+typecheck+lint；改文档加docs:check；契约/worker/持久/机械边界仍full check，不在设计卡擅自免除。INT最终全量验证覆盖所有lane，不能某lane未合先跑。M10标签/requiredCheckIds在当前工具是否已支持 **未验证且不假定**：C6先读工具与保护测试，增m10基于现有基七+历史smoke+m10，不改m9口径；若需预登记维护PR，按现有预登记规则单独走，不借M9已知运维缺口省门。

## 10. 文档同步、风险、权限与未验证

本设计卡不写产品代码或工具实现。为了 `docs:check` 仍能在只有文档的分支通过，**五个D记录在本文批准并在DECISIONS待同步段引用，现有表仍50行**；C0一次原子同步：

1. 上述D51–55进DECISIONS表，待同步段改成已落表说明；纠正旧「所有变更需director」为已委托architect、Manager最终交付；保留历史process原文但加现行流程优先说明。
2. tools/check-docs.ts length/set count/error/output四处50→55；tests/tools/docsInventory.test.ts fixture/expected两处同步；DECISIONS process计数说明50→55。**历史M9日志/验收输出的50不改**。Markdown数动态，不硬编码；本次新增两文档由checker实数输出。
3. ROADMAP补M10两阶段并链接本文/测试计划（本卡已补）；STATUS追加M10设计批准、未实现；OPEN_QUESTIONS增加统一世界全部命令的未来里程碑backlog（非本M10阻塞），不重开M9 Mods。
4. 对受保护tools/tests修改，C0需独立reviewer和PR `architect: change-approved` / `manager: gate-change-approved` 按现有规则，**本设计不是预先给任意head绿灯**。

主要风险：D52玩法能力差异可能与玩家「一档全功能」预期不同，必须明示；侧车读history若没拿到完整档案会误导；base64放大/文件内存峰值；新旧入口锁名不一致；late response覆盖新会话；metadata登记与原生写入非一事务；前史耗时与取消恢复；CSS/字体跨平台；先前M9性能债；旧smoke入口迁移；34测试源码字符串耦合；gate预登记。对应测试见测试计划，不降低冻结门。

**UNVERIFIED（不是OPEN设计选择）**：Preact安装/构建/JSX兼容、侧车getter实际实现正确性、实际gzip体积、浏览器焦点/触屏/对比、Safari/Firefox/屏幕阅读器/缓存后离线、低内存base64峰值、历史长档渲染性能、本设计的全部用户流程。本文没有声称这些通过。实施发现必须改变规则/冻结契约才可继续，停止并升architect，不自行扩十命令。

**权限**：层1架构/DTO/新增D由architect记录决定；层2适配规则coder在冻结语义内实现；层3验证reviewer独立跑。Controller已批准M10，Manager仍管预算/新增里程碑/最终成品签收；checkpoint仅在机械绿后architect记录PASS授权合并，再master-reviewer第二意见与Manager交付，不等待Director重新设计投票。本卡只设计，不等于checkpoint PASS。
