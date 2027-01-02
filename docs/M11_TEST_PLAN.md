# M11 可玩的统一 UI · 验收测试计划

状态：**planned / 未实现，不是通过报告**。依据 [M11 设计](M11_DESIGN.md)（D56–D60）。标 **[新]** 的脚本和测试文件目前不存在。

## 1. 证据规则

- 沿用 [M10 测试计划](M10_TEST_PLAN.md) §1：终态只有 `passed`、`not applicable（原因）`、`unverified（缺项）`；一行里有子项没测，就不能写 `passed`。
- 每条证据标来源：`natural`（普通界面自然走到）、`sandbox`（调过寿命）、`staged`（导入构造档或用开发者操作铺垫）、`fault-injection`。后三种不能顶替 `natural`。
- 必须是真浏览器 → 真 worker → 真 IndexedDB。不得 mock worker，不得直接写库。
- 工件放 `artifacts/m11/<measuredHead>/`：`report.json`、`manifest.md`、`REPORT.md`、`logs/`、`screenshots/`。记录被测 head、证据提交和最终承载 head 的对应关系；失败原件保留。
- 失败后重跑通过，两次都要记录。

## 2. 自动化门

| ID | 判据 | 验证 | 状态 |
|---|---|---|---|
| A01 | 文档、链接、决策计数 60 | `npm run docs:check`；`tests/tools/docsInventory.test.ts` | planned |
| A02 | 冻结面不变：M9 的 10 命令、11 查询、26 操作；全部 golden 与 compat 字节 | `tests/unit/m9Contract.test.ts`；`git diff --name-only 1b1db0e -- tests/fixtures` 为空；引擎与持久层 diff 只含 D58 清单 | planned |
| A03 | 能力表与两引擎可执行命令集合一致；多、缺、重复都失败 | `tests/ui/intents.test.ts` [新] | planned |
| A04 | 每个 intent 的原生命令与旧 helper 或 schema 一致；能力外 intent 零 worker 调用 | `tests/ui/m6Adapter.test.ts`、`m9Intents.test.ts` [新] | planned |
| A05 | UI 路径与直接调用引擎：状态哈希、历史校验和、事件字节相同；两种引擎各至少 2 个种子 | `tests/ui/intentParity.test.ts` [新]；原 `adapterParity` 按 G3 更新推进策略 | planned |
| A06 | 预检零副作用；与立即执行的结论一致；不含掷骰结果；持有已满时提醒固定 | `tests/workers/uiPreflight.property.test.ts` [新]，fast-check | planned |
| A07 | odds 与引擎判定同源，覆盖遗迹、异兽、逃脱、灵域 | `tests/workers/uiOdds.property.test.ts` [新] | planned |
| A08 | M6 侧车：完整历史而非保留窗口；分页不重不漏；与推进、保存、读取交错时不撕裂 | `tests/workers/uiM6*.test.ts` [新] | planned |
| A09 | M9 原有四种读取的输出逐字段不变 | 现有 `uiRead*` 测试不削弱，另加对照用例 | planned |
| A10 | 超时按无动静计算：持续有进度时不超时；真正无响应时仍判无法确认 | `tests/workers/uiEngineTransport.test.ts` [新]，假时钟；先红后绿 | planned |
| A11 | 推进进度到达界面；主角死亡暂停并给出原因；取消保留已提交月 | `tests/ui/session.test.ts` 扩充 | planned |
| A12 | 换引擎、换世界、换分支：旧 client 与锁释放，迟到结果不落入新会话；同时最多一个引擎 | `tests/ui/router.test.ts` [新]，含属性测试 | planned |
| A13 | M6 外壳往返；`m5` 文件与目录项拒绝且零写入；8 MiB 与 16 MiB 原界不放宽 | `tests/ui/portable.test.ts` 扩充 | planned |
| A14 | 路由：会话要求、能力说明、`editor` 的去向；懒加载失败可重试 | `tests/ui/routes.test.ts` 扩充 | planned |
| A15 | lint：adapter 只能引用白名单模块；页面与 actions 仍全禁；白名单外的旧模块被拒 | `tests/tools/lintRules.test.ts` 扩充 | planned |
| A16 | 34 个旧 app 测试文件都在，无 skip，断言不削弱 | `npx vitest run tests/app --maxWorkers=1`；`git diff 1b1db0e -- tests/app` 为空 | planned |
| A17 | 首屏静态块不含任一引擎 adapter、three、旧界面；报告各块 gzip | `npm run build` 与依赖清单 | planned |
| A18 | 动作台账：每个 intent 与管理操作都有玩法、路由、控件、单测用例、浏览器用例 | `tests/tools/m11Ledger.test.ts` [新] | planned |
| A19 | 完整检查与全部旧 smoke 绿，`smoke:m10` 不改 | `npm run check`；`smoke:m5` 至 `smoke:m10`、`smoke:browser` | planned |
| A20 | 新 smoke 绿 | `npm run smoke:m11` [新] | planned |
| A21 | 合并门 | `npm run gate:merge -- m11 <PR>`，15 项 | planned |

## 3. 真浏览器场景

尺寸 1280×900 与 390×844 全跑；768×1024 加跑 B01、B03、B08、B12。每个截图点执行 M10 §3 的共同断言 A，不设新的豁免。新增页面各至少有正常、空或禁用、错误、进行中、确认焦点五种状态的语义断言。

### 3.1 第一波：生涯与天下可玩（Q1）

| 编号 | 操作 | 必须断言 | 来源 |
|---|---|---|---|
| B01 | 新建生涯与天下，选职业 | 两种玩法差异可见；引擎为 M6；职业生效 | natural |
| B02 | 修行一次并推进到完成 | 确认前显示用时；进行中禁止再开；经验与引擎一致 | natural |
| B03 | 地图选目的地并旅行到达 | 地图与列表选择同步；键盘可完成；到达后地点改变 | natural |
| B04 | 接受合约并到终态 | 期限、酬劳、保证金与引擎一致；完成或失败如实显示 | natural |
| B05 | 发合约再撤销；转移资源 | 账目前后守恒；无权限时有原因 | natural |
| B06 | 第 0 月看交锋；之后切磋一次 | 第 0 月禁因可读；交锋后结果与伤势一致；不出现胜率 | natural |
| B07 | 小队交锋 | 盟友与对手不重叠；超限有原因 | 3v3 允许 staged |
| B08 | 保存 → 刷新 → 继续 → 导出 → 新 profile 导入 | 状态哈希、历史校验和、事件数逐项相等 | natural |
| B09 | 主角死亡 | 推进暂停；显示继任者或旁观；之后可继续 | sandbox 或 staged |

**Q1 通过条件**：B01–B06 与 B08 全部 `natural` 且 `passed`，中途不借助开发者操作。

### 3.2 第二波

| 编号 | 操作 | 必须断言 | 来源 |
|---|---|---|---|
| B10 | 传授；俘虏的逃脱与释放 | 三个成功路径各至少一次；逃脱率与引擎事件一致 | natural 优先，否则 staged |
| B11 | 授权与撤销 | 权限变化与到期如实显示 | natural |
| B12 | 建机构、研究、建村 | 成本、槽位、条件与引擎一致；拒绝时保留输入 | natural 优先 |
| B13 | 宣战到议和 | 二次确认；休战期禁因；人口与物资变化一致 | staged 可 |
| B14 | 标准世界起点月选人并探索遗迹 | 选人后窗口关闭；概率先于确认；不暗示能取得封存文物 | natural |
| B15 | 其余六种秘境操作 | 每种至少一次成功和一次有原因的禁用 | natural 优先，否则 staged |
| B16 | 历史起点新建，中途取消，再完成一次 | 逐月进度；取消后无残留；完成后 Legends 可读 | natural，60 月 |
| B17 | 快照与分支全流程 | 恢复开新分支，源分支不变；主线与有子分支拒删；上限有原因 | natural |
| B18 | Legends 六类 | 分页、详情、缺档说明；无原始编号 | natural |
| B19 | 模组：坏包拒绝、安装、场景新建、推进、存读 | 被固定时点击前即禁用；旧错误被清除；规则触发可见 | 固定 M9 fixture |
| B20 | 缺模组的新 profile 导入，再装包重试 | 先拒绝且零写入，装包后成功 | 固定 M9 fixture |
| B21 | 在每种玩法打开对方专属页 | 说明缺什么；只能经确认另开世界；不静默换引擎 | natural |
| B22 | 传记、编年史筛选翻页、情报、风物志 | 翻页不重不漏；内容与 worker 一致 | natural |
| B23 | 开发者页：出生、焦点、寿命 | 默认隐藏；开启后有影响提示；关闭后立即隐藏 | natural |
| B24 | 长推进 | 进度逐月更新；总时长超过 120 秒仍不误判超时；取消保留已提交月 | natural |
| B25 | 两标签页锁；换引擎；worker 崩溃；块加载失败 | 只读标签禁写；旧响应不落入；三段错误正确 | fault-injection |
| B26 | M6 导出超限 | 超限前提醒；拒绝后本地存档仍可读写 | staged |

三代传承：在 B09 基础上完成至少三任主角。允许 sandbox，并必须这样标注；标准寿命下的自然三代若未跑，写 `unverified`。

## 4. 收口 M10 遗留断言

M10 QA 报告 §4 的 14 行，由 `smoke:m11` 在标准与传承世界直接断言，不改 `smoke:m10`：

| M10 场景 | M11 必补 |
|---|---|
| 01 | 四个会话页直接输入地址时回开始页并给原因；存档页不被弹回 |
| 02、03、06、07、08 | 原生状态哈希与历史校验和：创建、推进、保存后重开、导入前后、拒绝导入后逐项比对 |
| 04 | 人物字段与 worker 投影一致；关闭后焦点回原链接 |
| 05 | 按人物筛选、翻页、与 worker 一致 |
| 09、11 | 触控关闭「更多」；对话框的读屏名称 |
| 10 | 进入旧入口前，统一 worker 已停、锁已放 |
| 12 | 引擎给出的真实暂停原因 |
| 13 | 旧标签页的迟到响应不覆盖新档 |
| 14 | 目录读取失败后重试恢复；移除列表项的取消、成功、失败 |

哈希经只读测试通道取得，不为测试在普通界面显示技术编号。

## 5. 性能记录

不设新的硬门，D33 与 M9 性能门不变。Q2 须报告真实浏览器数值：两种玩法在第 1、12、24、48 月的单月推进、一次命令、一次预检、读取视图的耗时，导出体积，各代码块 gzip，设备与版本。X1 的剖析另存 `artifacts/m11-perf/`，结论交 architect 裁定。

不得把 Node 探针数写成浏览器结果。

## 6. 合并条件

1. P0 预登记已在 `origin/main`。
2. A01–A21 与 B01–B25 均有终态；A01–A20、Q1 必须 `passed`。A21 由 checkpoint 卡取得。
3. B26 与自然三代可为 `unverified`，但须写明缺项。
4. 独立 reviewer 通过；CI 与 nightly 绑定同一 head；gate 全绿。
5. architect checkpoint PASS → master-reviewer 二审 → Manager 签收。

M6–M10 历史 `unverified` 只有在本计划逐条覆盖时才可更新，其余原样保留。Safari、Firefox、读屏软件、真机触控、离线与低内存不在本次验收内，报告须写明未验证；390×844 是桌面浏览器模拟，不写成真机测试。
