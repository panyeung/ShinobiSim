# M11 实现计划与卡 DAG

状态：**planned / 未实现、未验收**。本卡 `t_bf14a7d7` 只提交本文；下游 `t_63193b67` 按本文建卡，不由 planner 建卡。依据：[设计](M11_DESIGN.md)、[测试计划](M11_TEST_PLAN.md)，冲突升级 architect，不由实现者改 D 行。

## 1. 基线、范围与禁区

- 设计分支 `wt/m11-design` = `515238de731f95016a291b23ee579fcd0b098614`；本计划从该提交切 `wt/m11-plan`。核对时本地 `main`、`origin/main` = `1b1db0ef80e93dee51e702632feb3ddccfdacf6d`，未 fetch，不声称远端实时状态。
- orchestrator 从已审计划分支创建 `wt/m11-integration` 与 `.worktrees/m11-int`。实现卡从**最新 INT HEAD**开 worktree；P0 例外，从最新 `origin/main` 开维护分支。P0 合 main 后同步回 INT。
- **目标**：M11 取代 M10 stage 2 的玩家部分；新默认入口能完成 M6 新建→修行→旅行→合约→交锋→存读。默认预选仍为 M9「标准与传承」；M6「生涯与天下」兼有 `career-combat`、`civilization` 两标签。没有新 M5 入口，不转换世界引擎。
- **IN**：设计 §3.1/§3.3 全部玩家页面、27 普通 intent + 3 开发者 intent、M9 管理操作、共用读取、G1–G5。实现范围严格按设计 §5–§7。
- **OUT**：规则/数值/RNG/预算/事件/schema/持久层改动、统一全命令引擎、F-02 修复、编辑器 F41–F42、诊断页/LOG/旧档迁移、删旧 UI/旧入口/旧测试/旧 smoke、新运行时依赖、云/音频/外部资产。X1 只剖析，不优化。
- **全局 forbidden（每张卡复制）**：owns 以外所有路径；尤其 `src/persistence/**`、`src/content/**`、`tests/fixtures/**`、`tests/app/**`、`.github/workflows/**`、旧 `src/app/*View*`/入口、旧 `tools/*browser-smoke*`。仅本文明确列出的 D58 引擎/worker 增量、D59 helper **类型**放宽及指定工具测试例外可写。禁止迁 helper、跨引擎 state cast、降低断言/numRuns/新增 skip、手改证据为绿。
- `docs/HANDOFF.md` 本仓库无此文件；本次在 Projects 与 architect scratch 未找到参考副本。设计 §2.4 已记录参考仓库 `955a28f` 的来源及「旧线停用」说法过时；不把它变成 main 约束。ROADMAP 仍写 M10 未开始，DECISIONS 仍 55 行，由 C0 同步，不能当成 M11 未获设计授权。

## 2. 建卡与验证约定（正文表格的展开规则）

### 2.1 公共验收命令

下列缩写是**命令模板**，建卡时把测试清单逐字展开，不向 worker 留占位符：

- `V(files)`：`npx vitest run <files> --maxWorkers=1 && npm run typecheck && npm run lint`。
- `F(files)`：先 `V(files)`，再 `npm run check`。完整检查包含 docs/typecheck/lint/test/build/headless/m4，**不包含** m5–m11 和 browser smoke，不能拿 check 代替 manifest。
- `D`：`npm run docs:check`。
- 每张代码卡及其独立审查必跑 `tests/ui/contract.test.ts`、`tests/ui/intents.test.ts`（C1 新增后），再加表中测试；P0/C0 不依赖 C1，不跑尚未存在文件。
- `INT-F`：审查后的单合并队列 `--no-ff` 合入，核查 owns/冲突；运行 `npm run typecheck && npm run lint && npm test && npm run check`。本次未授权“收尾加速模式”，不省略每个实现 INT 的 full check。证据-only INT 只核验 artifact 哈希、docs 和运行面零 diff。
- 运行前确认 Node ≥22.12、`npm ci`，浏览器 smoke 用仓库 `tools/chrome-path.mjs`（本机可显式设置 `CHROME_PATH`，CI 不硬编码 macOS 路径）。不得改 lockfile 或安装新运行时依赖。
- 根检出有 `.worktrees/`，`docs:check` 会误扫；在卡 worktree/干净 `git archive` 副本运行。记录精确 SHA、命令、退出码、seed、环境、耗时、日志；不以“预计绿”交卡。

### 2.2 卡后缀模板：每个 ID 都是独立卡

**实现集合 S** = `P0,C0,C1,W1,W2,A1,A2,U1,U2,U3,U4,U5,U6,U7,U8,T1,T2`。每项建主卡（assignee=`coder`）、`<ID>-R`、`<ID>-INT`；另按下述建重大审查/维护/证据/终审卡。合计 **20 个工作包**（S 的17项 + Q1/Q2/X1），按本文模板展开 **74 张卡**：51张主卡/R/INT、3张边界M、5张P0发布/保护/门/终审/二审、Q1/Q2两张、E1/E2各三张、最终发布链六张、X1一张；不含已有设计/计划/拆卡卡及未来FIX/ESC。逻辑 ID 不是数据库 task id，orchestrator 建完回填真实映射到卡评论，不伪造 `t_...`。

| ID / 标题 | assignee | parents | owns / forbidden | 验收 / review / INT |
|---|---|---|---|---|
| `<ID>-R` / 独立审查 `<ID>` | reviewer | `<ID>` | repo 写白名单为空；只读主卡 diff/日志，可产 scratch QA 工件；禁止改源码、测试、文档 | 独立运行主卡 V/F/D，核查属性红→绿及本卡判据；批准才完成；不重复下游 Q1/Q2 的全浏览器矩阵；无需 INT |
| `C1-M`,`W1-M`,`W2-M` / 重大边界二审 | master-reviewer | 对应 `-R` | repo 写白名单为空；禁止实现与自审 | 只读精确 head、D58/D59 与冻结契约，核查 F 真实结果；GO/CONCERNS 才放行，NO-GO 修卡；无需 INT |
| `<ID>-INT` / 合入 `<ID>` | orchestrator | 对应 `-R`；C1/W1/W2 改挂对应 `-M`；P0 见 §3 | 不编辑产品；仅合并已审提交到 INT；forbidden=未审提交、解冲突猜规则、main（P0 例外） | INT-F；产新 HEAD、merge SHA、命令输出；后续 code_dep 一律挂此卡而非 coder done；不另审 merge-only 树 |

有预建审查 child 时 coder `kanban_complete` 释放 child，不再同卡 request_review。审查失败走修复→独立审查→INT，不绕过失败卡。所有 worker 的 body 写 `lane`、展开 owns/forbidden/命令、上游精确 INT HEAD 和 D56–D60 摘要。coder ≤3、全局 ≤5，沿用既定并发限制。

**同文件排期不是 parent**：单文件/模块一张在途。C1→W1→W2、A1→A2 中的共享文件按真实依赖交接；U 卡不得再碰这些文件。style 用页面独立 CSS，不写 `style.css`。T1→T2 独占 package/脚本白名单；不让每张页面卡修改脚本表。发现未列接缝先评论 hotspot，orchestrator 指定唯一 owner 或升级，不越 owns。

## 3. 先行维护（不挡住独立实现）

### P0 · 预登记 m11（流程边界，独立 main 维护 PR）

- assignee `coder`，code_dep 无；独立 review 是，INT 是（特殊 main→INT 同步）；`F`。
- owns：`tools/v2-gate.ts`、`TESTING.md`、`tests/tools/gateV2.test.ts`、`gateV2Cli.test.ts`、`ciMilestone.test.ts`、`ciWorkflow.test.ts`、`evidenceManifest.test.ts`、`evidenceManifestCli.test.ts`、`mergeGate.test.ts`、`mergeGateCli.test.ts`（后八个均在 `tests/tools/`）。禁止 package、workflow、nightly、产品代码和 C0 计数文件。
- 判据：`requiredCheckIds('m11')` 精确为 m10 的十四项加 `smoke:m11`，共十五项；加中文 label；未知 milestone 仍拒绝，模拟 main 缺 m11 行必须拒绝，producer 缺脚本必须拒绝；m10 集合不变。
- 命令：`F(tests/tools/gateV2.test.ts tests/tools/gateV2Cli.test.ts tests/tools/ciMilestone.test.ts tests/tools/ciWorkflow.test.ts tests/tools/evidenceManifest.test.ts tests/tools/evidenceManifestCli.test.ts tests/tools/mergeGate.test.ts tests/tools/mergeGateCli.test.ts)`；再 `npm run evidence:manifest -- m10`，维护 PR `npm run gate:merge -- m10 <P0_PR>`。P0 **不加** `smoke:m11` npm 键，不能要求在 P0 上跑 m11 manifest 成功。
- 主链：`P0 → P0-R → P0-P → P0-G → P0-V → P0-K → P0-M → P0-INT`。
  - `P0-P`（orchestrator，parent=P0-R）：发布已审分支，标题 `M10: gate maintenance — pre-register m11`、base=`main`；记录维护 PR/head/CI，启动同 head nightly；不编辑产品、不代写批准。
  - `P0-G`（architect，只读，parent=P0-P）：审保护路径与精确 head；Manager 独立履行保护范围授权。二者均不得由 planner/coder/orchestrator代写批准。
  - `P0-V`（orchestrator，parent=P0-G）：取得十四项 producer manifest、同 head CI/nightly/保护授权，再运行 `npm run gate:merge -- m10 <P0_PR>`，必须实时 GREEN；无 repo 编辑。
  - `P0-K`（architect，只读，parent=P0-V）：复核维护 PR 的十四项 manifest、同 head CI/nightly 与实时 m10 gate GREEN 后 checkpoint；不让 checkpoint 兼代保护范围预审。
  - `P0-M`（master-reviewer，只读，parent=P0-K）：绑定维护 PR 同一 head 二审；NO-GO 不合。
  - `P0-INT`（orchestrator，parent=P0-M）：实时重跑 m10 gate、核对 head 未变后合维护 PR，观察 main CI，更新 origin/main 并 merge 回 m11 INT，核查 m11 注册及负例仍在，跑 INT-F。写出维护 merge/main/INT SHA。若未齐证据或授权则停，不制造通过。
- P0-G/K/M owns 为空、forbidden 为所有 repo 编辑；命令为只读 diff/PR/CI/artifact 复核及上列 gate，独立 review 已由其角色体现，不需另建 R/INT。P0 的 PR 发布/CI等待由 orchestrator 操作，不把 GitHub 写职责派给 architect。

### C0 · D56–D60 与文档计数

- assignee `coder`，code_dep 无；review/INT 是；`F(tests/tools/docsInventory.test.ts)`。
- owns：`DECISIONS.md`、`ROADMAP.md`、`STATUS.md`、`OPEN_QUESTIONS.md`、`docs/M10_UI_UNIFY.md`、`tools/check-docs.ts`、`tests/tools/docsInventory.test.ts`。
- 逐字抄设计 §4 五行，D01–D55 不改；checker、成功输出和测试 fixture/断言统一 55→60；旧日志不改。同步设计 §11 的 M10 已交付、M11 未实现、M12 仅候选、统一世界/F-02/性能 backlog。
- 禁止在 docs 中声称 M11 passed、改设计决定或改 gate。保护计数路径的授权由正常保护范围链处理。C1 不以 C0 为 parent。

## 4. 契约、worker、adapter 卡

| ID / lane / 标题 | code_dep（建卡父卡） | owns 白名单 | 验收与命令 |
|---|---|---|---|
| C1 / contract / 冻结 intent、DTO 与端口 | 无 | `src/ui/model.ts`,`intents.ts`,`domains.ts`,`routes.ts`,`route-policy.ts`,`adapters/port.ts`；`eslint.rules.js`；D59 的 `src/app/{localization,m5App,m5History,m6App,m6Localization,m7App,m7Localization,m8App,m8Localization,m9App,m9Localization}.ts` **仅必要结构类型放宽**；`tests/ui/{contract,intents,routes}.test.ts`、`tests/tools/lintRules.test.ts`；下段限定编译接线路径 | A03/A14/A15。按设计 §5.2 冻结四方法、create union、advance progress/outcome、PreflightResult/odds、领域目标/actions、ManageOp；能力表与两引擎非推进命令机器集合比对（出生共享，不能按两边命令相加误算 intent）。F 上述测试 |
| W1 / worker / 公共传输、M6 侧车与预检 | C1-INT | `src/workers/uiEngineTransport.ts`,`uiReadProtocol.ts`,`uiReadQueries.ts`,`uiM6EngineClient.ts`,`uiM6EngineService.ts`,`uiM6EngineWorker.ts`,`uiM9EngineClient.ts`,`uiM9EngineService.ts`,`uiM9EngineWorker.ts`,`m6EngineService.ts`；`tests/workers/uiEngineTransport.test.ts`,`uiM6*.test.ts`,`uiRead*.test.ts`,`uiM9EngineClient.test.ts`,`uiPreflight.property.test.ts` | A06(M6)/A08–A10；M6 readPresentationSource 同队列同步快照、完整存储历史，world 无 events/commandLog；公共投影对 M9 逐字段不变；M6 预检零写/零 RNG 副作用；假时钟属性先复现固定总 120s 缺陷，再证明有效进度续时、静默超时/崩溃/错误通道仍 unknown。F(tests/workers/uiEngineTransport.test.ts tests/workers/uiM6*.test.ts tests/workers/uiRead*.test.ts tests/workers/uiM9EngineClient.test.ts tests/workers/uiPreflight.property.test.ts) |
| W2 / worker / M9 预检、同源 odds | W1-INT | `src/workers/m9EngineService.ts`,`uiM9EngineClient.ts`,`uiM9EngineService.ts`,`uiM9EngineWorker.ts`；`src/simulation/core/m9Engine.ts` **仅增量 odds 导出**、`src/simulation/supernatural/ruins.ts` **仅导出 thresholdsFor**；`tests/workers/uiPreflight.property.test.ts`,`uiOdds.property.test.ts`,`uiM9EngineClient.test.ts` | A02/A06/A07；共享 W1 测试在 W1 合入后接手。M9 preflight 同归档上下文调用纯引擎；满持有者仅固定 caution，不泄露 roll；遗迹/异兽/逃脱/灵域 odds 同源，不给交锋胜率。F(tests/workers/uiPreflight.property.test.ts tests/workers/uiOdds.property.test.ts tests/workers/uiM9EngineClient.test.ts tests/unit/m9Contract.test.ts) |
| A1 / adapter / 单会话 router 与 M6 可玩通路 | W1-INT | `src/ui/adapters/router.ts`,`m6.ts`,`m6Domains.ts`,`portable.ts`,`labels.ts`；`src/ui/intentActions.ts`,`actions.ts`,`main.tsx`,`bootstrap.ts`,`shell.tsx`,`routes.ts`；`src/ui/parts/intent-dialog.tsx`,`intent-dialog.css`；`tests/ui/{router,m6Adapter,intentActions,intentParity,portable,session,reads,adapterParity,bootstrap,routes,parts}.test.ts` | A04/A05(M6)/A11–A14/A17；router 只活一个 client，懒载两 adapter；M6 所有领域 DTO/intent 可用；actor/id/revision 只在 adapter 建；写串行、读/preflight 过期检查且零全局写；G2/G3、8MiB、m5 零写拒绝；懒页加载态/失败重试；共用确认组件只吃 DTO/intent。F 上列测试（会话/可携带写边界，不能只跑普通 UI 门） |
| A2 / adapter / M9 intents、领域读取与管理 | A1-INT、W2-INT | `src/ui/adapters/m9.ts`,`m9Domains.ts`,`m9Management.ts`；`tests/ui/{m9Intents,m9Management,intentParity,adapter,adapterParity}.test.ts` | A04/A05(M9)/A11/A12/A13；全部 M9 普通/开发者 intent、全领域 DTO、历史/场景互斥、十二类管理写（快照3/分支4/模组5）、无会话模组管理；换分支 epoch/锁/目录经 A1 生命周期，恢复新分支不倒写；16MiB/固定模组/取消历史新建；F 上列测试 |

**C1 可独立合入的编译接缝**：新增 required 方法会打破现有 `createUiActions`、M9 port 和大量测试替身；不准交一个 typecheck 红的“仅声明提交”。C1 额外仅可在 `src/ui/actions.ts`、`src/ui/adapters/m9.ts` 做新成员的明确未实现/零调用拒绝接线，以及在 `tests/ui/*.test.ts` 更新受影响的 port/actions mock 形状、新 create 输入和 advance 结果 fixture；不削弱旧断言、不提前实现页面/worker。记录精确 changed_files；这些跨测试文件的授权**只限编译适配**。A1/A2 接手实现，Q2 不许遗留占位成功/未实现分支。C1 类型/DTO/能力表冻结后，后续需要更改签名应 ESC architect，不让各 U 卡发明第二份契约。

**文件交接**：C1 的 routes 为路由表/类型/能力说明，不强行加载不存在页面；A1 接手 routes/shell 的动态加载与重试、统一各页装配。C1 的 actions/m9 编译 glue 在 A1/A2 接手前不得出现另一在途 owner。D59 的 helper 放宽必须无运行时 diff。W1/W2 禁止改原 `m6Protocol.ts`/`m9Protocol.ts` 命令、query、operation 表；M9 四旧读投影不许因“支持 M6”改变字段。

## 5. 页面卡（所有主卡 assignee=coder、独立 R、INT 是）

除表中列出的文件，页面卡只新增本页同名 `.css`；不得写 routes/actions/adapter/model/共享 parts/style。引用 A1 的共用 intent 确认组件；确认前预检、显示成本/理由/odds，执行仍带 revision 校验。不自行重算可用性/概率。每页正常、空或禁用、错误、进行中、确认焦点五状态必须有语义断言；读页不适用状态必须解释。

| ID / lane / 标题 | code_dep | owns（`src/ui/pages/` + `tests/ui/`） | 判据与定向测试 |
|---|---|---|---|
| U1 / core-pages / 开局、近况、人物与存档 | A1-INT | 页面 `menu,new,home,people,person,chronicle,saves` 的 `.tsx`/`.css`；测试 `menu,new,home,people,person,chronicle,saves,downloadHandler` 的 `.test.ts` | 两种玩法/职业与能力说明，默认 M9；M6 第一波全闭环、进度/死亡暂停、技能关系/传记分类、完整编年史筛选；8/16MiB 提示与 M6 最近导出体积。V 对应八个测试 |
| U2 / career-pages / 地图、修行与合约 | A1-INT | 页面 `map,skills,contracts` 的 `.tsx`/`.css`；测试 `map,skills,contracts` 的 `.test.ts` | B02–B05/B10(传授)：SVG 八省与键盘等价列表同步；自由/合约旅行；职业/修行/100XP 传授；发接撤转与账目；M9 只读、禁因明确。V 对应三个测试 |
| U3 / combat-page / 交锋与俘虏 | A1-INT | 页面 `combat.tsx`,`combat.css`；测试 `combat.test.ts` | B06/B07/B10(逃脱释放)；第0月禁因、活动中对手提示、队伍不重叠/人数、条件命令/目标、切磋/敌对/回避/逃脱/释放；交锋无虚构胜率；M9 引导确认另开。V(tests/ui/combat.test.ts) |
| U4 / civic-pages / 家族与天下 | A1-INT | 页面 `family,nations` 的 `.tsx`/`.css`；测试 `family,nations` 的 `.test.ts` | B11–B13；谱系文字等价、继承顺位/授权到期、建村/机构/研究、宣战二次确认/议和；战争不混交锋；拒绝保留表单、M9 只读。V 对应两个测试 |
| U5 / mystery-page / 秘境七操作 | A2-INT | 页面 `mystery.tsx`,`mystery.css`；测试 `mystery.test.ts` | B14/B15；六类资料/七操作，预览概率先于确认；M9 不可旅行，提示起点月选当地人物；封存文物不可得如实说明；M6 不静默换世界。V(tests/ui/mystery.test.ts) |
| U6 / legacy-page / 传承、Legends、快照分支 | A2-INT | 页面 `legacy.tsx`,`legacy.css`；测试 `legacy.test.ts` | B14(选人)/B16–B18；起点窗、Legends 六类分页/详情/缺档、4/4 上限、恢复新分支、主线/有子分支禁删、删除影响确认；不显示原始 ID。V(tests/ui/legacy.test.ts) |
| U7 / mod-share-pages / 模组场景与分享 | A2-INT | 页面 `mods,share` 的 `.tsx`/`.css`；测试 `mods,share` 的 `.test.ts` | B19/B20；坏包/安装/启停/删/导出/校验/场景新建；被固定时点击前禁用，成功清旧错误；无会话可管理，M6 会话说明回开始页；分享仅文件，调用既有 actions，不复制存档逻辑。V 对应两个测试 |
| U8 / reference-dev-pages / 情报风物志与开发者 | A1-INT、A2-INT | 页面 `intel,lore,developer` 的 `.tsx`/`.css`；测试 `intel,lore,developer` 的 `.test.ts` | B22/B23；客观情报风物志；M6 出生/焦点/寿命、M9 出生；影响提示、关闭 dev 即隐藏，editor 指向 dev 旧工具；不混入编辑器。V 对应三个测试 |

U8 确实需要 A2 的 M9 出生；不让 coder先用不存在接口送审。U1–U4 的主测只要求 A1/M6 通路；A2 已合入后由 T2/Q2 补跑其 M9 读取/历史场景组合，不另给 U1–U4 挂 A2 假依赖。U5 不以 U6 为 parent：选人可以由 B14 驱动既有 intent；浏览器矩阵 T2 才依赖两页。

## 6. Smoke、台账与证据卡

### T1 · 可增量 smoke 基架及第一波场景

- assignee `coder`；code_dep=`C1-INT`；review/INT 是；流程/工具边界跑 full check。
- owns：`tools/m11-browser-smoke.mts`、`tools/m11-smoke/**`、`package.json` **仅新键** `smoke:m11`、`tests/tools/m11BrowserSmoke.test.ts`、`m11Ledger.test.ts`、`m6BrowserSmoke.test.ts`、`m7GoldenRun.test.ts`（后三者均在 `tests/tools/`）。禁止改 `tools/m10-browser-smoke.mts` 及任何旧 smoke 实现。
- 精确脚本：`"smoke:m11": "npm run build && tsx tools/m11-browser-smoke.mts"`。CLI 定为 `--only B01,B02,...`、`--out <dir>`、`--headed`；未知/重复场景失败，全跑不能静默跳过缺页。第一波 B01–B09 驱动函数和全部场景 ID/来源/viewport 注册先落地；编译不要求页面已存在，运行 Q1 必须等页面 INT。
- 台账单源 `tools/m11-smoke/action-ledger.ts`，每个 intent/ManageOp 映射 profile、route、control（稳定语义/测试定位名）、unitCase、browserCase；清单与 C1 类型/能力表集合机检，漏/重/孤项拒绝。管理 op 不是 intent，不混计30；新建/推进/存读/目录等额外会话行为也列明，不虚增引擎动作数。
- T1 的 ledger 结构测试可先验证声明及第一波引用；未来用例尚未实现须显式 planned，不能伪称全覆盖。T2 加最终“引用真实用例/控件存在”校验，最终不接受 dangling/planned。不得通过把必跑测试 skip 来保早期全套绿。
- 脚本白名单一次改成旧基线值不变 + 仅允许精确新键值；未知/缺失/改值仍失败，不删旧断言。
- `F(tests/tools/m11BrowserSmoke.test.ts tests/tools/m11Ledger.test.ts tests/tools/m6BrowserSmoke.test.ts tests/tools/m7GoldenRun.test.ts)`。真实第一波运行归 Q1，不给 T1 强挂 U 卡。

### T2 · 补齐全矩阵、M10 遗留与台账终检

- assignee `coder`；code_dep=`T1-INT`、`U1-INT`…`U8-INT`（实际消费全部控件和用例）；review/INT 是；同 T1 工具目录及 `tests/tools/m11BrowserSmoke.test.ts`、`m11Ledger.test.ts`，不再碰 package/旧白名单。
- 落实 B10–B26、两种玩法、五状态及 M10 测试计划 §4 的十四行直接语义断言；B01–B26 注册与实际 handler 一一对应，最终 ledger 中所有引用存在，不能只测非空字符串。
- 只读测试通道取原生 state hash/history checksum/event count，不把技术 ID 加到普通 UI。若现有侧车缺通道，停手交 W owner/architect 裁定，不让工具卡偷偷扩 D58 或 mock worker。
- `F(tests/tools/m11BrowserSmoke.test.ts tests/tools/m11Ledger.test.ts)`；`npm run smoke:m11 -- --out artifacts/m11/<H>/smoke`（先取实际 `git rev-parse HEAD` 替换 H）。保留 staged、fault 与 natural 各自结果；B26 可 unverified 不意味着工具本身失败被改写为 pass。

### X1 · 推进剖析（旁路，不挡实现或 checkpoint）

- assignee `reviewer`；parents 无；repo 写 owns 为空，不需独立 R/INT。基线浏览器/Node 分开；scratch 驱动只读测量真实引擎/worker、CPU/存储耗时/历史长度/体积，产 `artifacts/m11-perf/` 风格的可下载附件（不要求 reviewer 提交）。
- 命令：`npm run build`、`npm run preview -- --host 127.0.0.1`，scratch 浏览器驱动的确切调用/seed/浏览器版本随附件交回。不得在 repo 新增剖析工具或改持久层；若测量无法完成如实报 partial/unverified，不阻塞产品链。优化建议只交 architect。

### Q1 · 第一波自然可玩验收

- assignee `reviewer`；parents=`U1-INT,U2-INT,U3-INT,T1-INT`。只读 repo；生成 scratch 工件/附件，无产品 INT，无另建审查。Q1 不依赖 U4/A2/T2/C0/P0，不挡第二波编码。
- 真浏览器→真 worker→真 IndexedDB；命令 `npm run smoke:m11 -- --only B01,B02,B03,B04,B05,B06,B07,B08,B09 --out artifacts/m11/<H1>/q1`，并一次 headed 自然流程复核；桌面/390、指定平板点、焦点/键盘/44px/溢出等见 §7。
- 只有 B01–B06、B08 均 natural passed 才通过；B07 的3v3可 staged，B09 可 sandbox/staged，不能补 Q1 natural 主线。失败先修再收 Q2；Q1 失败不阻断第二波编码。产 report/manifest/截图、失败原件、H1 与来源标签。

### E1 · 固化 Q1 工件

- assignee `coder`，parent=`Q1`；owns=`artifacts/m11/<H1>/**`，forbidden=产品/测试/工具及其它 head 工件；只拷真实附件/脚本输出，禁止改事实、补造截图或提交 QA 驱动。验收 `D`、工件清单/哈希与 Q1 相等；不跑 full。
- `E1-R`（reviewer，parent=E1，只读，核验完整性/D）→`E1-INT`（orchestrator，parent=E1-R，仅合证据、运行面零 diff/D）。

### Q2 · 全矩阵、冻结面与性能验收

- assignee `reviewer`；parents=**所有产品/机械/文档实现 INT**：`P0-INT,C0-INT,C1-INT,W1-INT,W2-INT,A1-INT,A2-INT,U1-INT…U8-INT,T1-INT,T2-INT`，以及 `Q1`。不依赖 X1 或 E1-INT，证据搬运不是代码依赖。
- 固定 H2（最新 INT），在干净检出跑 `npm run evidence:manifest -- m11`（十五项），`npx vitest run tests/app tests/unit/m9Contract.test.ts tests/ui tests/workers/ui*.test.ts tests/tools/m11Ledger.test.ts --maxWorkers=1`；核查 `git diff --name-only 1b1db0e -- tests/fixtures tests/app` 为空，D58 以外引擎/持久层 diff 为零。Q2 是全量最终验证，不因某页定向绿而省。
- `npm run smoke:m11 -- --out artifacts/m11/<H2>/q2` 全矩阵 + 独立 headed 试玩；三代可 sandbox 但标来源。记录两种玩法第1/12/24/48月单月推进/一次命令/一次预检/视图读取、导出体积、全部块 gzip、设备浏览器版本；长推进自然总时长>120s仍更新且可取消。Node 数据不替代浏览器。
- A01–A20 和 Q1 必须 passed；A21 留待 KG；B01–B25 全有终态，未覆盖子项不能整行 passed，N/A 写原因、unverified 列缺项交 architect/Manager处置，不自行豁免。B26/自然标准寿命三代可 unverified。继承所有未覆盖的 M6–M10 历史缺项。
- 产 QA 附件，不编辑 repo。只读构建图核验首屏静态块无任一 adapter/three/旧 view，报告 gzip，不擅设新硬预算。

### E2 · 全验收工件与 QA 报告

- assignee `coder`，parent=`Q2`；owns=`artifacts/m11/<H2>/**`、`docs/M11_QA_REPORT.md`。禁止改产品、工具、测试、历史失败工件。按 Q2 原件落盘，A/B 与 M10 十四行逐项来源/终态/路径，明确 H/E/N 未验证与证据差分。
- `D` + 工件/哈希核对；`E2-R`（reviewer，parent=E2，只读审报告/原件/D）→`E2-INT`（orchestrator，parent=E2-R，仅合已审文档证据、运行面零 diff/D）。

## 7. 测试覆盖、属性与真实性

| 验收集合 | 实现 owner / 最终取证 |
|---|---|
| A01 | C0 / Q2 |
| A02、A16、A19 | W2 冻结面 + 所有卡禁止回归 / Q2 manifest、旧 app 测试 |
| A03、A14、A15 | C1，A1 懒加载与重试 / Q2 |
| A04、A05 | A1/A2 / Q2，M6、M9 各≥2 seed |
| A06–A10 | W1/W2 / Q2 |
| A11–A13、A17 | A1/A2 + U1，构建图 / Q1、Q2 |
| A18、A20 | T1/T2 / Q2 |
| A21 | KG 的实时 gate，不能由 Q2 填假结果 |
| B01–B09 | U1/U2/U3 + A1 / Q1，Q2复核 |
| B10–B13 | U2/U3/U4 / Q2 |
| B14–B20 | U5/U6/U7 + A2 / Q2 |
| B21–B26、M10十四行 | 全页 + A1/A2 + T2 / Q2 |

- fast-check：能力集合缺/多/重；同种子 intent 序列 UI vs direct 的 state hash/history checksum/event bytes；任意次 preflight/read 后状态、历史、RNG、存储及后续结果不变；满持有者固定 caution 无 roll 泄露；odds 区间与实际 rollBP 同源；完整历史分页不重不漏/并发不撕裂；换世界/引擎/分支后迟到成功和失败均 stale；能力外 intent 零 worker 调用。对120s bug/其它确认缺陷先红后绿；枚举/特殊键显式生成，不能用随机字符串空过边界。
- 浏览器：1280×900、390×844 跑全 B 矩阵，768×1024 加 B01/B03/B08/B12；每截图点应用 M10 §3 共同断言A，不新增豁免；各页五状态语义、键盘和确认焦点必测。390是桌面模拟，不写真机。
- 保持同一 browser context 完成多步保存/继续；导入比较另开干净 profile。不得直接写库、mock worker 作为验收。staged 用导入构造档/公开开发者入口，来源标注；fault-injection 单列，不能顶替 natural。
- Safari/Firefox/读屏软件/真机触控/离线/低内存均不在本次验收，持续 unverified；自然三代、B26 若未跑也明确。传授、逃脱、释放成功路径不能引用设计的仅拒绝探针算过。

## 8. H/E/N、保护范围与 checkpoint 卡

每卡 repo 写 whitelist 为空（除 merge-only 及工具生成工件），无产品 INT 或额外 R；这是一条**证据/授权流程链**，不是阻挡实现的 code_dep。

| ID / 标题 | assignee | parents | 验收、owns 与禁区 |
|---|---|---|---|
| KP / 发布最终候选 | orchestrator | E1-INT、E2-INT | 只合已审证据、发布 `M11:` PR；确认 P0 在 main、INT 带同登记；记录 H1/H2/E1/E2/N、CI与nightly同N；不得编辑代码或代贴批准。若生成新工件需要提交，交证据 coder/R/INT，不自己手写 manifest |
| GP / 保护范围预审 | architect | KP | 只读 PR exact N/保护路径/测试完整性，作保护范围裁定；Manager独立授权；不是 checkpoint PASS，禁止把“先有 gate GREEN 才准做保护范围预审”造成循环 |
| KG / 十五项门与精确 head 校验 | orchestrator | GP | 精确 N 的 CI manifest 十五项全绿、nightly 五任务同N且新鲜；`npm run gate:merge -- m11 <PR>` 实时 GREEN；取审批事实，不写审批；记录run id/head/artifact、PAUSE状态、gate原文；无写 owns |
| K / architect checkpoint | architect | KG | 只读 diff、D56–D60、QA/截图/ledger、A01–A21、B终态、未验证、H/E/N；结论 PASS 才完成，失败修复重取证，不许弱化设计 |
| M / Codex 第二意见 | master-reviewer | K | 只读绑定同 N 的完整证据/冻接口/风险；GO或CONCERNS才放行，NO-GO修复；不替代architect或gate |
| SHIP / 合并与交付 | orchestrator | M | 再取PR exact N，实时重跑m11 gate，确认审批/CI/nightly仍同N，按匹配head合并；观察main push CI/nightly、build可运行与成品预览，报告main SHA/工件/已知缺项；Manager最终签收。任一红/换head停止，不自动宣称交付 |

**H/E/N规则**：H=实际测量的产品提交（Q1=H1，Q2=H2）；E=提交对应原始工件的证据提交；N=最终PR承载head。报告不改写 measuredHead。E1/E2/KP 合入后检查 `git diff H2 N -- src tools tests package.json package-lock.json eslint.rules.js tsconfig.json vitest.config.ts .github` 运行面零差异并补查实际配置清单；证据/doc-only才可解释为运行面等价，不能称整树相同。差异非零或 smoke/测试工具变更：保留旧失败/通过原件，开新 H3 的 delta/Q2 证据链，必要时全重跑，不沿用 H2 的绿盖新代码。

Q2 本地 manifest 绑定 H2，不能手改 head 当N。最终闸门使用 **N 上 CI producer** 生成的 manifest（`npm run evidence:manifest -- m11`），原有 H2 结果仍保留。若本地复核N，产物放 scratch/CI附件，不循环提交 manifest→换head→再伪造精确绑定。nightly 按项目规则五任务不增新 m11 任务，本次要求同N；过期/失败重跑，不能借旧 main 绿冒充本次同head证据。

P0 与 M11 均触保护白名单：需 architect 和 Manager **各自**的独立PR评论及实时gate；本文不含批准行。所有后续换head都重新核查精确绑定的审查/批准，K/M后改动必须重走受影响证据与终审，不把最后一次commit当自动豁免。

## 9. 可执行依赖图与调度

下列箭头省略每卡的 R/M/INT，真正建 parent 时用 §2 后缀模板：

```text
P0 → R → P → G → V → K → M → P0-INT ────────────────────────┐
C0 → R → INT ──────────────────────────────────────────────┤
C1 → R → M → INT → W1 → R → M → INT ┬→ W2 → R → M → INT ┐  │
                                    └→ A1 → R → INT ─────┴→ A2 → R → INT
C1-INT → T1 → R → INT                       │                 │
A1-INT → U1,U2,U3,U4                        │                 └→ U5,U6,U7
A1-INT + A2-INT → U8                        │
U1/U2/U3/T1-INT → Q1 → E1 → R → INT         │
T1-INT + U1…U8-INT → T2 → R → INT           │
所有实现INT + Q1 → Q2 → E2 → R → INT ───────┴→ KP → GP → KG → K → M → SHIP
E1-INT ────────────────────────────────────────┘
X1（独立旁路）
```

- 真关键链：C1边界→W1→A1（与W2并行）→A2→M9页面→T2→Q2→证据/精确head门→K→M→SHIP。P0独立跑，必须赶在 KP 之前落 main，不能等到 M11 PR 已开才修。
- 起跑并行：P0/C0/C1（最多3 coder），X1只读；C1合入后 W1 与 T1；W1合入后 W2 与 A1；A1合入后 U1/U2/U3 优先，U4不假挂Q1；A2后 U5/U6/U7/U8可排并行。模块/文件锁和cap由单合并队列调度，不增加偏好parent。
- Q1不通过先修第一波再接受Q2，但不挡第二波编码；Q2必须等全部实现INT，不能只挂最后一张T2。X1不进最终硬依赖。
- orchestrator 建完用现有 DAG 只读检查脚本核对无环/假串行/最长链，逐卡 readback parents/assignee/workspace，输出真实卡数与逻辑ID映射。coder显式worktree，review继承父worktree，INT显式`.worktrees/m11-int`；P0-INT另有main维护权限，禁止混入M11产品。

## 10. 风险、停止条件与待确认

- G1/G2/G3 是先修安全线；无进度计时器能解决误判，不解决O(n²)。X1或Q2确认浏览器慢只报事实，优化需architect另裁；不得顺手改save/校验器或放宽8MiB。
- 预检开销约一次命令，只在确认框打开/稳定输入后做，不遍历列表逐项预检；超时/失败不能假定未落盘。没有同源odds就禁用并解释。
- UI跨卡接缝可能暴露设计未定字段/只读测试通道；若必须超出D58增量或改C1冻结契约，**停对应卡并ESC architect**。同文件冲突停手报hotspot，不在INT猜解冲突；其它无关lane可继续。
- 冻结fixture/旧app测试有diff、m9命令查询操作数变、旧smoke变、natural被staged顶替、必跑测试红、gate不GREEN、head变化、缺真实CI/权限：禁止ship。回滚只由orchestrator/Manager走已定main-red/revert流程；实现者不动main、不删失败证据。
- Manager待确认仅是**后续**统一全命令引擎里程碑的范围/预算，以及M12候选先后；不阻塞已定M11。浏览器未覆盖/历史缺项不升级通过，最终签收如实列明。本文没有替Manager承诺新里程碑。
