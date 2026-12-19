# M6 真实浏览器 QA 报告（M6-T-25 / M6-AC-25，独立 reviewer）

日期：2026-12-18 HST
被测提交：`wt/t_82574c28` @ `f4fb2f4d0786afe2bfc5192837a0c8419dfde44a`（C16 验收证据提交，树干净；`dist/` 由 `npm run build` 从该 HEAD 重建）
QA 证据目录：[`artifacts/m6-playtest-2026-12-18/reviewer-browser/`](../artifacts/m6-playtest-2026-12-18/reviewer-browser/)（23 张截图 + `screenshots.sha256` + 夹具存档 `staged-knowledge-loss.json`；驱动脚本 `reviewer-browser/gen_staged_loss.mts` 是 reviewer scratch，按 artifacts 入库规则不入库，本分支已删除）
本报告由 reviewer 子卡 `t_d6e935a8` 产出；**只写** QA 证据与报告，未修改任何 `src/**`、`tests/**`、`tools/**`、`package.json` 或其它文档。

## 1. 引擎、UA、视口与限制

| 项目 | 实际值 |
|---|---|
| 浏览器引擎 | Chromium `158.0.8127.88`（**HeadlessChrome**，`Browser.getVersion` product `Chrome/158.0.8127.88`，`navigator.userAgentData.brands` = `Not.A/Brand 24`、`Chromium 158`） |
| 真实 UA | `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36` |
| 采集方式 | 浏览器工具自带 CDP 截图（`capture_screenshot`，视口级）；**未使用** `computer_use` 桌面窗口截图（未验证 GUI 是否解锁；本报告不声称桌面窗口截图） |
| 桌面视口 | `1280×900`（`Emulation.setDeviceMetricsOverride`，DPR 1，`mobile=false`） |
| 移动视口 | `390×844`（同通道视口模拟，`mobile=true`，`ontouchstart in window === false`） |
| 服务 | 生产构建 `dist/`：`npx vite preview --port 4391 --strictPort --bypass-lock`；`curl http://127.0.0.1:4391/` → **200** |
| 世界/种子 | `world_9209f7956ffe`（种子 `m6-campaign-1`，fresh 创建，干净 IndexedDB/localStorage；与 `smoke:m6` 同 worldId）；暂存失传夹具另见 §4 步骤 7 |
| 未覆盖 | Firefox/Safari、物理触屏、屏幕阅读器、缓存后离线、真实 GUI 桌面窗口；`8 MiB` 全历史导出超限（本世界 12 个月导出 2,192,478 B，远低于上限）；人工/总监试玩未发生 |

## 2. 逐步记录（测试计划「手动/QA 战役步骤」1–10）

| 步 | 预期 | 实际 | 结果 |
|---|---|---|---|
| 1 | 创建世界；打开文明页签；2 国、统治者=家族首领、合法性 6000、0 制度、12 知识（4 已知）、6 定居点；桌面+390×844 截图 | 创建 `world_9209f7956ffe`（月 0 / 修订版 0）。国家：第一国（统治者 第1席位持有者，首都 第1聚落，成员 1–3，**合法性 6000/10000**，和平）、第二国（第4席位持有者，首都 第4聚落，成员 4–6，6000/10000，和平）；制度 0（S1 可建，S2–S6 禁用原因「需要该定居点的职权」）；知识 12 行、**4 已知**（灌溉未知）；定居点 6 行各 1000 人（合计 6000）；角色检查器显示受控角色 第1席位持有者（国家统治者：是（第一国））。桌面与 390×844 均 `scrollWidth-clientWidth=0` | **PASS**（截图 01） |
| 2 | 禁用动作 zh-CN 原因（如无权限、成本不足） | 观察到 zh-CN 原因：S2–S6 建制度「需要该定居点的职权」、起研「尚无运行中的学院」、建村「受控角色不在目标省份」、休战期宣战「休战期内不能宣战」（步 6 后）、起研技能不足「学者技能经验不足（至少 60）」（首轮未训练时实测，见 §5 备注）、研究槽位占用「研究槽位已被占用」。按钮均有 `aria-describedby` 指向原因文本 | **PASS**（截图 02） |
| 3 | 以 S1 办公室持有者建 workshop 与 academy，记录成本/upkeep/角色补缺；推进观察产出 | 月 0 建 工坊（修订版 1）：`工坊（运行中）· 管家：严霜 · 月维护：食物 1、材料 0`；月 1 建 学院（修订版 4）：`学院（运行中）· 学者一：第1席位持有者；学者二：褚炎 · 月维护：食物 1、材料 0`；历史 `制度建立：学院 于 第1聚落 建立（成本：食物 8、材料 4）`、角色指派事件（学者一/学者二）；月 3 学院（制度 3）由 NPC 建 冶炼 研究项目，证实 upkeep/产出进入账本 | **PASS**（截图 03） |
| 4 | 以 academy 学者起研 → 突破；历史核对 `research_started`→`knowledge_invented`；知识页载体/状态 | 月 1（训练 taijutsu 后）`开始研究` 按钮启用；玩家点击后事件序列 **246**「研究开始：灌溉 开始研究（制度 2，学者：第1席位持有者、褚炎）」（与 `smoke:m6` 的 246 一致）；逐月推进至 **月 8** 突破：历史「知识发明：灌溉 经研究发明（发明者：第1席位持有者，载体 2 人）」，知识页 `灌溉 已知 载体 2 未存档`；研究项目 `制度 2 → 灌溉：0/48 点`，点击后按钮禁用「研究槽位已被占用」。月 8 时月 1 的 `research_started` 行已滚出 200 行历史窗口（与 C16 报告 §2.2/§7.5 披露一致） | **PASS**（截图 04-research-started / 04-knowledge-invented） |
| 5 | 旅行到 P7，经 UI 建村（选总督），核对定居点页与账本转移、`Σpop` 不变 | **P7 实测**：旅行下拉框**列出** 隐叶村、河畔渡口、训练场、第4–第8省（含 `shinobi-m3:province-p7=第7省`）；选中 P7 后「旅行」按钮**启用**，点击后引擎拒绝：状态栏「操作被拒绝：该地点不可用（LOCATION_NOT_ALLOWED）」（见发现 F2）。改选河畔渡口 P2：月 10 到达（旅行「受控角色已在目的地」），建村启用；成本显示「建村成本：货币 12、食物 12、人口 200」；总督下拉 17 个合格人名（严霜…，无原始 ID；苏晴因已任第 2 新村总督不在候选）；建村后 9 个定居点、第 3 新村 200 人属第一国、父 第1聚落 由 1000→800，合计仍 **6000**；历史「新村建立：第 3 新村 建立（父定居点：第1聚落，总督：严霜，迁入 200 人，转移货币 12、食物 12）」 | **PASS（P7 不可达，与披露一致；控件列出 P7 属 UX 缺陷 F2）**（截图 05-travel-controls / 05-travel-p7-selected / 05-village-founded） |
| 6 | 宣战 → 推进观察成本/伤亡/合法性 → 白和平 → 休战阻止再宣战（`stagedImportUsed` 记录） | **`stagedImportUsed=false`**（本步全自然 UI 命令）。月 10 宣战（修订版 17）：「战争爆发：第一国 对 第二国 宣战（战争 1，原因：玩家）」，战争行 `每月军需：每方食物 4、材料 1`，两国 `交战中`。月 11（战役 1）：`战况：1`、累计 `食物 6、材料 2、伤亡 40`、合法性 6750/6250；月 12（战役 2）：`战况：2`、累计 `食物 9、材料 3、伤亡 78`、合法性 7000/5800，历史含「军需短缺：战争 1：第二国 军需短缺（食物是、材料否）」。白和平后：战争列表「当前没有战争。」，历史「战争结束：战争 1 结束：白和平，胜方 无，转移 无，赔款 0，休战至第 24 月，累计食物 9、材料 3、伤亡 78」，两国 `休战至第 24 月`，宣战禁用且原因「休战期内不能宣战」 | **PASS**（截图 06-war-declared / 06-war-campaign / 06-peace-truce） |
| 7 | 暂存失传：观察 `knowledge_lost` 与效果消失；再研究并再发明 | 仓库无现成可导入的暂存失传存档；本 reviewer 以 `tools/m6-scenario-report.mts` S-C 夹具逻辑复制出一份**暂存**存档（seed `m6-know-1`，world `world_a0c46f1e58df`，载体单高龄 1 人 expected death month 1；含 S1 的 粮仓/工坊/学院，受控角色=学者一、skills.taijutsu=600 xp，月 0 状态），存档 `reviewer-browser/staged-knowledge-loss.json`（230,279 B，经 `createM6PortableArchive` 严格校验；生成该夹具的驱动脚本 `reviewer-browser/gen_staged_loss.mts` 是 reviewer scratch、按 artifacts 入库规则不入库（本分支已删除），夹具与截图保留），经真实导入文件控件导入。导入后知识页 `灌溉 已知 载体 1`。推进到 **月 1**：历史「知识失传：灌溉 失传（载体全部死亡）」，知识页 `灌溉 已失传 载体 0`。同月 NPC 学者自动起研（历史「研究开始：灌溉 开始研究（制度 3，学者：第3席位持有者、第1席位持有者）」，故玩家按钮为「研究槽位已被占用」）；推进到 **月 4**：历史「知识发明：灌溉 重新发明（发明者：宋川，载体 2 人）」，知识页 `灌溉 已知 载体 2`（**origin=reinvention 再发明**）。**未覆盖**：失传后账本加成消失无法在 UI 目视（仅 S-C 报告核对）；本次再研究由 NPC 学者在同月自动发起，非玩家点击 | **PASS（暂存夹具为 reviewer 构造，非仓库现存证据）**（截图 07-staged-imported / 07-knowledge-lost / 07-reinvented） |
| 8 | 保存→刷新→重开，核对 revision/civics/hash；导出→导入新分区→重开 | 保存提示「已保存 M6 世界，修订版 20。」；刷新后入口预填 `world_9209f7956ffe`，「打开 M6 世界」→ 月 12 / 修订版 20；国家（含休战至第 24 月）、9 定居点、知识（9 已知，含 灌溉 载体 3 已存档）、制度行、历史 200 行、休战禁用原因与保存前**逐项一致**。导出：`已导出 M6 世界存档（2192478 字节）`，checksum `sha256:abaed9ed…bcf1`（state.revision 20 / month 12）。清空 origin 存储后以一次性种子 `m6-campaign-2` 创建临时世界（`world_ca3a893b5f33`），用隐藏导入文件控件导入该导出：`已导入 M6 世界，修订版 20。` → 月 12 / 修订版 20、9 定居点、国家与休战、历史与白和平事件一致；再次刷新后按 `world_9209f7956ffe` 打开仍为月 12 / 修订版 20（导入世界持久化）。**观察 F3**：导入后 `localStorage['shinobi:m6-world']` 仍指向临时世界，刷新后入口预填的是临时世界而非刚导入的世界 | **PASS（附 F3 观察）**（截图 08-saved / 08-save-reload-reopen / 08-export-output / 08-imported-new-partition / 08-imported-reload-reopen） |
| 9 | 390×844 重复 3、6 关键步骤；Tab 键盘走完文明页签；无水平溢出 | 390×844：`scrollWidth-clientWidth=0`（页面与 `body`）。键盘：连续 110 次 Tab 共 24 个不同停靠点（推进/取消推进、6 个制度蓝图与可用的建立按钮、知识滚动区、学院/知识选择、研究开始、目标国、建村父/省/总督、角色选择、旅行目的地/旅行、训练技能/训练、保存/导出/导入与隐藏导入文件、历史滚动区、返回；禁用控件按预期跳过），**全部停靠点计算 outline 均为 `solid 3px`**，全程无水平溢出，滚动区有 zh-CN aria-label。移动视口重复关键步骤：S1 建 粮仓（修订版 21，`粮仓（运行中）· 管家：凌风`）；一次推进 12 个月到月 24（休战到期，宣战恢复启用）；移动端宣战（战争 2，`战况：0`、`交战中`）；移动端白和平（休战至第 36 月，宣战禁用「休战期内不能宣战」） | **PASS**（截图 09-mobile-reopened / 09-mobile-institution-founded / 09-mobile-war-declared，均 390×844） |
| 10 | 汇总 | 本报告 + 23 张截图 + `screenshots.sha256` + 暂存夹具与生成脚本 | — |

## 3. 截图清单（`artifacts/m6-playtest-2026-12-18/reviewer-browser/`，共 23 张）

| 文件 | 视口 | 内容 |
|---|---|---|
| `world_9209f7956ffe-01-fresh-civilization-desktop.png` / `-mobile-390x844.png` | 1280×900 / 390×844 | 新世界文明页：国家/战争/定居点/推进 |
| `world_9209f7956ffe-02-disabled-reasons-desktop.png` | 1280×900 | 制度区禁用原因（需要该定居点的职权） |
| `world_9209f7956ffe-03-institutions-workshop-academy-desktop.png` | 1280×900 | 月 1：工坊+学院（角色/月维护） |
| `world_9209f7956ffe-04-research-started-desktop.png` | 1280×900 | 玩家起研 灌溉 0/48 |
| `world_9209f7956ffe-04-knowledge-invented-desktop.png` | 1280×900 | 月 8 突破：灌溉 已知 载体 2 |
| `world_9209f7956ffe-05-travel-controls-desktop.png` | 1280×900 | 旅行控件（含 P4–P8 选项） |
| `world_9209f7956ffe-05-travel-p7-selected-desktop.png` | 1280×900 | 选中第7省，旅行按钮启用（随后被引擎拒绝） |
| `world_9209f7956ffe-05-village-founded-desktop.png` | 1280×900 | 第 3 新村 建立（200 人，Σpop 6000） |
| `world_9209f7956ffe-06-war-declared-desktop.png` | 1280×900 | 月 10 玩家宣战（战争 1） |
| `world_9209f7956ffe-06-war-campaign-desktop.png` | 1280×900 | 月 12 战役 2：战况 2、累计 食物 9、材料 3、伤亡 78 |
| `world_9209f7956ffe-06-peace-truce-desktop.png` | 1280×900 | 白和平 + 休战至第 24 月 + 宣战禁用原因 |
| `world_9209f7956ffe-08-saved-desktop.png` | 1280×900 | 已保存 修订版 20 |
| `world_9209f7956ffe-08-save-reload-reopen-desktop.png` | 1280×900 | 刷新后重开：月 12 / 修订版 20 |
| `world_9209f7956ffe-08-export-output-desktop.png` | 1280×900 | 导出 2,192,478 字节 |
| `world_9209f7956ffe-08-imported-new-partition-desktop.png` | 1280×900 | 新分区导入：月 12 / 修订版 20 |
| `world_9209f7956ffe-08-imported-reload-reopen-desktop.png` | 1280×900 | 导入世界刷新后按 worldId 重开 |
| `world_9209f7956ffe-09-mobile-reopened-mobile-390x844.png` | 390×844 | 移动视口重开文明页 |
| `world_9209f7956ffe-09-mobile-institution-founded-mobile-390x844.png` | 390×844 | 移动端 S1 建粮仓 |
| `world_9209f7956ffe-09-mobile-war-declared-mobile-390x844.png` | 390×844 | 移动端月 24 宣战（战争 2） |
| `world_a0c46f1e58df-07-staged-imported-desktop.png` | 1280×900 | 暂存失传夹具导入（灌溉 已知 载体 1） |
| `world_a0c46f1e58df-07-knowledge-lost-desktop.png` | 1280×900 | 月 1 知识失传（载体全部死亡） |
| `world_a0c46f1e58df-07-reinvented-desktop.png` | 1280×900 | 月 4 灌溉 重新发明（灌溉 已知 载体 2） |

SHA-256 清单：`reviewer-browser/screenshots.sha256`（23 行）。已用 `file` 核对全部为 1280×900 或 390×844；已用 `vision_analyze` 目视核对 01（桌面+移动）、06-war-campaign、07-reinvented，均为真实应用内容（非空白/锁屏）。

## 4. 独立复核 C16 交付（只读）

- 范围：`git show --name-status f4fb2f4` 恰为 `docs/M6_PLAYTEST.md`（新增）、`docs/M6_TEST_PLAN.md`（修改）、`artifacts/m6-playtest-2026-12-18/**`（新增，61 文件）；`artifacts/m6/manifest.*` 无新增；`smoke:m6/*.png` 未出现在该提交（沿用 C14 已提交 22 张，blob 与 `30085d5` 一致）。
- 三态：`M6-PLAYTEST.md` 含 26 AC（25 passed / 1 unverified）、28 T（26 passed / 2 unverified）、11 P（10 passed / 1 not applicable）无空行；`M6_TEST_PLAN.md` 28 行状态列无「待执行」。
- 数字核对：check 158 文件/1773 测试/1010.05 s 与 955.53 s、smoke:m6 469/469 与月 10/rev 18、smoke:m5 525/525 与月 6/rev 14、四场景哈希与计数（S-A 3×120、S-B victory/victory/white_peace 17/2/1、S-C 39 发明/32 自然失传/3 暂存失传/5 再发明、S-D 7/7）、变异 8/8、golden 5/5 哈希、基线 p50 972.51 vs 527.71（0.54×）与种子 972.51/966.75/957.12、内存与存储字节、58 张截图 sha256 均与 `artifacts/` 真实文件一致；`sha256sum -c screenshots.sha256` 58/58 OK。
- 独立复跑（reviewer 在 `f4fb2f4` 干净树上）：`npm run check` exit 0（docs:check 41 md/35 decisions、158 文件/1773 测试 951.52 s、build 156 模块、smoke:headless PASS、smoke:m4 PASS）；`npm run smoke:m6` exit 0（11/11、469/469、pageErrors 0、`stagedImportUsed=false`、world_9209f7956ffe、月 10/rev 18）；`npm run smoke:m5` exit 0（19/19、525/525、pageErrors 0、world_be595bbdd948、月 6/rev 14）；`npm run report:m6:scenarios -- --scenario village` exit 0（gate M6-AC-04 PASSED）；`npm run mutation:report:m6` exit 0（8/8 killed、survived 0、error 0、rate 1.000）；`npm run baseline:m6 -- --seeds m6-campaign-1 --months 2 --m5-baseline artifacts/m6-playtest-2026-12-18/baselines/m5-performance-baseline.json` exit 0（M5 p50 972.51 vs M6 183.01 ms，0.19× passed、`archiveValidated=true`、invariantFailures 0）。
- **两处与真实证据文件不符的文档表述**（要求 C16 修订，见 §5 F1/F2）：`docs/M6_PLAYTEST.md:107` 与 `docs/M6_PLAYTEST.md:57`。

## 5. 缺陷与发现（按严重度）

| ID | 严重度 | 位置 | 描述 | 违反条款 / 影响 |
|---|---|---|---|---|
| F1 | **low（验收证据准确性，需修订）** | `docs/M6_PLAYTEST.md:107` | 写「可见失传后再次发明（如 short-2 的 05:reinvention@17/31、**short-3 的 05:reinvention@8** 等）」。真实 `artifacts/m6-playtest-2026-12-18/scenarios/knowledge/report.md`（m6-short-3）为 `05:research@8`（无任何 reinvention）；`report.json` 的 `inventionTraces` 对 m6-short-3 全为 `origin=research`。自然场景里 `reinvention` 只出现在 `m6-short-2`（`05:reinvention@17`、`05:reinvention@31`） | 测试计划「记录确切…结果」与「自然/暂存分开标注」；C16 卡「每个数字/种子与真实文件一致，不符 = 要求修改」 |
| F2 | **low（验收证据准确性 + 产品 UX，需修订文档）** | `docs/M6_PLAYTEST.md:57`；根因 `src/app/m6App.ts:264-276`、`src/simulation/actions/m5Actions.ts:389-396` | 报告写「建村在河畔渡口 P2（**旅行控件未提供 P7**）」，但实测旅行下拉框**列出** `shinobi-m3:province-p7=第7省`（及第4–第8省）；选中 P7 后按钮启用，点击被引擎拒绝 `LOCATION_NOT_ALLOWED`（历史未写入，状态栏 `操作被拒绝：该地点不可用（LOCATION_NOT_ALLOWED）`）。根因：`m6TravelAvailability` 仅校验 `PROVINCE_SET` 与「已在目的地」，未校验 `reach_location` 目标模板/路线图（引擎在 `m5Actions.ts:395` 才拒绝）。C16 表述应改为「P7 可选但被引擎拒绝（不可达）」。该 UX 缺陷属 C13 UI 既有代码，不在 C16 允许文件内 | C16 卡「报告真实性与…与真实文件一致」；QA 步骤 5（旅行到 P7） |
| F3 | low（UX，观察项，不在 C16 范围） | `src/app/main.ts:49,490`（`localStorage['shinobi:m6-world']`）与 `src/app/m6View.ts` 导入流程 | 在新分区导入 M6 存档后不更新「上次世界」指针：刷新后入口预填的仍是之前创建的一次性世界，需要手动输入 worldId 才能重开导入的世界（导入世界本身已持久化，按 worldId 打开正常）。M6-P-06/AC-15 状态一致性不受影响 | 仅 UX；建议后续小卡处理 |
| F4 | low（既有文案，不在 C16 范围） | `index.html:11` | 页面 `<title>` 固定为「忍者编年史 — M0 诊断」，M6 文明页激活时仍显示「M0 诊断」 | 既有标题文案；建议后续统一 |
| F5 | info（既有格式，不在 C16 范围） | `docs/M6_TEST_PLAN.md:92`（M6-T-28 行） | 范围列含未转义 `|`（`artifacts/m6/manifest.json|md`），该行表格多出一列；C16 之前即存在（`HEAD^` 同样），非 C16 引入 | 文档渲染；可在下次改该行时转义 |

无 critical/high 缺陷。C16 报告的三态、披露缺口与数字均与文件一致，唯 F1/F2 两处表述需按真实证据更正。

## 6. 未覆盖项与残余风险

1. 仅 **HeadlessChrome 158**（CDP）与视口模拟；Firefox/Safari、物理触屏、屏幕阅读器、缓存后离线、真实 GUI 桌面窗口（`computer_use`）未覆盖。
2. **8 MiB 全历史导出**未在浏览器触发（月 12 导出 2,192,478 B）；已知 R2 缺口仍由测试与披露承担。
3. 步骤 7 的暂存失传夹具由 reviewer 复制 S-C 逻辑构造（驱动脚本 `reviewer-browser/gen_staged_loss.mts` 是 reviewer scratch、按 artifacts 入库规则不入库（本分支已删除），夹具存档 `reviewer-browser/staged-knowledge-loss.json` 与截图保留）；失传后账本加成消失无法在 UI 目视，依赖 S-C 场景报告；再研究由 NPC 学者自动发起而非玩家点击。
4. `M6-T-28` 机械闸门（`evidence:manifest` / `gate:merge`）属 orchestrator/集成，本卡未运行。
5. 人工/总监试玩未发生；本报告仅为独立 reviewer 真实浏览器 QA，不替代 architect checkpoint 审查或总监验收。
6. QA 过程中首轮因月 0 未启动训练导致 `start_research` 因「学者技能经验不足（至少 60）」禁用（符合规则），已清空存储重开并按计划补做训练后完成全程；历史中未训练的残留未混入最终证据。

> **后续补充（2026-12-18，M6-EVIDENCE-SYNC）**：本报告 §4 与 §5 中的 C16 期数字（check 158 文件 / 1773 测试、基线 p50 972.51 vs 527.71 ms = 0.54×、smoke:m6 469/469 等）是 **QA 运行当时（`f4fb2f4`/C16）的真实记录**，原文保留不改；其中 972.51 / 527.71 的 0.54× 产生于已被 C15 审查拒绝（CHANGES REQUESTED）的 module-level 校验跳过实现，后续 C15-FIX 已回退为每顶层调用完整校验，**当前性能权威为 after2 0.958×**（M5 p50 1079.71 ms（36 样本）vs M6 p50 1034.55 ms（12 样本，12/12 月，`archiveValidated=true`，`invariantFailures=0`）；见 [`artifacts/m6-performance/report.md`](../artifacts/m6-performance/report.md) §1/§4/§5 与 `m5-baseline-after2.json` / `m6-baseline-after2.json`）。§4 关于「58 张截图 sha256 均与 `artifacts/` 真实文件一致；`sha256sum -c screenshots.sha256` 58/58 OK」的表述已按当前事实重新对应：本次 M6-EVIDENCE-SYNC 用 `npx tsx tools/screenshot-hash-manifest.mts --root artifacts/m6-playtest-2026-12-18 --include smoke-m5 --include smoke-m6 --write` 重生成 `screenshots.sha256`（58 行），在证据目录实测 `shasum -a 256 -c screenshots.sha256` → **58 OK / 0 FAILED**（C16 当时核对的是 `438deda` 的清单；其后 M6-C16-FIX 刷新 22 张 `smoke-m6/` PNG 致旧清单 22 行过期，本次已刷新并由 `tests/tools/screenshotsManifest.test.ts` 锁住）；`reviewer-browser/screenshots.sha256`（23 行）与生成器输出逐字节一致（diff 无差异）。§3 的 `vision_analyze` 目视记录（第 63 行）原文保留，本次未重做目视核对。

## 7. 可复现命令

```bash
cd /Users/panyeung/Projects/ShinobiSim/.worktrees/t_82574c28
CHROME_PATH="/Users/panyeung/.hermes/tools/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run check
npm run smoke:m6 && npm run smoke:m5
npm run report:m6:scenarios -- --scenario village --output <scratch>/reviewer-scenarios
npm run mutation:report:m6 && git checkout -- artifacts/m6-mutation
npm run baseline:m6 -- --seeds m6-campaign-1 --months 2 --m5-baseline artifacts/m6-playtest-2026-12-18/baselines/m5-performance-baseline.json --output <scratch>/reviewer-m6-baseline.json
npm run build && npx vite preview --port 4391 --strictPort --bypass-lock   # http://127.0.0.1:4391/ -> 200
# 暂存失传夹具（reviewer 构造）：驱动脚本未入库，夹具见 artifacts/m6-playtest-2026-12-18/reviewer-browser/staged-knowledge-loss.json
```

## 补测（2026-12-18，Lane 3 GUI 桌面窗口）

> 本块由 reviewer 独立补测子卡 `t_5fd31956` 追加；上文（§1 第 14/19 行、§6 第 87 行等）关于「未使用 `computer_use`、真实 GUI 桌面窗口未覆盖」的记录**原文保留为历史**，不改写。

- **被测 head**：`wt/t_669789e4` @ `2f394002a2c53e862225ca68c312a8b8883f1bea`（`git rev-parse HEAD` 核对一致）。
- **执行时间**：2026-12-18 19:26:46–19:28:20 HST。
- **方法**：先查 GUI 锁屏状态，再按结果走卡面分支。未进入分支 A（未构建、未起 preview、无 GUI 窗口可截图），按分支 B 落 capability blocker 证据。
- **锁屏检查命令与原始输出**：`ioreg -n Root -d1 -a | grep -A3 CGSSessionScreenIsLocked` → `<key>CGSSessionScreenIsLocked</key>` / `<true/>` / `<key>CGSSessionScreenLockedTime</key>` / `<integer>1797656244</integer>`（锁屏在本次开工前已存在）。佐证：`pmset -g assertions` 中 `PreventUserIdleDisplaySleep 0`、`UserIsActive 1`（仅 HID 鼠标计数）。
- **尝试动作与结果**：`open -a Safari` → exit 0 但无可见浏览器窗口；前台进程 = `Hermes Agent`；`computer_use(capture, mode=som)` → 1440×24 空白细条、0 元素；`computer_use(capture, app=screen, mode=vision)` → 1456×819 **仅壁纸**（金门大桥日落）、无应用窗口/菜单栏/Dock/登录控件；`computer_use(list_windows)` → 仅 2 个 Hermes Agent 窗口，**无 Safari/浏览器窗口**。
- **引擎 / UA / 视口 / head**：桌面窗口路线**无法取得**（无任何可见应用窗口）；本卡不把既往 HeadlessChrome/CDP 视口模拟数据冒充为 GUI 桌面窗口证据。
- **落盘证据 PNG**（非应用内容截图，而是锁屏环境证据）：`artifacts/m6-playtest-2026-12-18/gui-window-locked-2f39400-2026-12-18.png`，`1456×819` RGBA，sha256 `dd7cf43457b7b0d4b949d85b55d227b43ffba7ef360a4dbdd57dcaad3891a2b1`。放证据根目录而非 `reviewer-browser/`：`tests/tools/screenshotsManifest.test.ts:72-73` 硬锁该目录 manifest 为 23 条，本卡无权改 `tests/**`。`reviewer-browser/screenshots.sha256` 仍 23 行，生成器对拍 diff 无差异。
- **vision_analyze 结论**：全屏抓图仅含壁纸照片，无应用窗口/标题栏/菜单栏/文本/Dock/密码框/登录控件；不是带应用内容的应用窗口，与壁纸-only 桌面或锁屏一致（缺少登录控件，单凭截图不足以单独证明锁屏，故以 `ioreg` 原始输出 + 驱动退化捕获共同判定）。
- **子项状态 = 环境失败 capability blocker（未 MET）**。GUI 会话锁屏，`computer_use` 无法取得可见应用窗口；**不声称此子项 MET，也不自评 M6 整体通过**。
- **证据说明文件**：[`artifacts/m6-playtest-2026-12-18/reviewer-browser/gui-window-supplement-2026-12-18.md`](../artifacts/m6-playtest-2026-12-18/reviewer-browser/gui-window-supplement-2026-12-18.md)（含全部原始命令输出、尝试动作、sha256、尺寸与复测条件）。
- **复测条件**：Controller 解锁 GUI（确认 `ioreg ... CGSSessionScreenIsLocked` 返回 `<false/>`）后重跑一张同范围 reviewer 小卡；在 head `2f39400` 构建 + `vite preview`（必要时 `--bypass-lock`），`curl` 200，真实可见窗口进入 M6 文明页签，`computer_use` 桌面窗口截图 + `vision_analyze` 确认应用内容，再把 PNG/sha256/尺寸写回本报告并将子项标为 MET（补测）。新增 PNG 到 `reviewer-browser/` 时须由允许改 `tests/**` 的卡同步 `screenshotsManifest.test.ts` 的 23 条硬锁，否则 `npm run check` 变红。
