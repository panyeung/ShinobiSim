# M7-C16 独立 Reviewer 真浏览器 QA 报告

- 任务：`t_f2d58def`（reviewer / QA，`opencode-2/hy4-flash`），审查 C16 交付 `t_82427337` @ `e3ed2af1f50631596f8553840dc1009d257b28ab`（base `a49d2b6`，工作树干净）。
- QA 日期：2026-12-20（HST）。被测应用：seed `m7-campaign-1`，世界 ID `world_4a16646016ea`（与 smoke:m7 确定性一致）。
- 构建/服务：`npx vite build --outDir <scratch>/dist-qa`（vite 8.4.0，base `./`，200+ 模块），`npx vite preview --outDir <scratch>/dist-qa --port 4199 --strictPort`，`curl` = `HTTP=200`，`<title>忍者编年史</title>`。
- **引擎/UA（如实记录）**：本机 CDP 守护进程，HeadlessChrome，`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36`。非 Firefox/WebKit；触屏、读屏未覆盖。

> **2026-12-20 汇入与更正说明（卡 `t_b6cf1e90`，base `4bf5ed14957b25df55679b7cda039898a4e21762`）：** 本报告 C16 原文保留（历史日志与 UNVERIFIED 行不抹）。依据 architect checkpoint `t_4abfcb73` 评论 #403（PR #8 @ `4bf5ed1` = **FAIL**）与 recovery 卡 `t_cafb2c3b`：① 步骤 9 行（`QA:33`）原把「导出→导入新分区往返」说成 `smoke:m7` 已覆盖，与事实不符（`smoke:m7` 未在浏览器选导入文件，`stagedImportUsed=false`；见 `docs/M7_PLAYTEST.md:56,267`）——已更正并标注「原文（历史）」；② 步骤 11 行（`QA:35`）原把「S-A 5×120 月自然场景」与单测当作三世代覆盖证据，实为 generation 0、受控角色未更替，**不是**三世代证据——已更正并标注「原文（历史）」。真实浏览器补测（步骤 4/5/7/8/9/11）由独立 reviewer 只读补测卡 `t_97f3ae60` 于 2026-12-20 执行，证据原样汇入 [`artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/`](../artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/)，三态与截图清单见本文件 **§七**。

## 一、截图清单（均经 `vision_analyze` 确认是应用内容）

| 文件（相对 `artifacts/m7-playtest-2026-12-19/reviewer-browser/`） | 步骤 | 视口 | 确认内容 |
|---|---|---|---|
| `world_4a16646016ea-01-fresh-supernatural-desktop.png` | 1 新世界 | 1280×900 | 标题、月0/修订0、受控角色、超自然页就绪；6 区块在 DOM |
| `world_4a16646016ea-01-fresh-supernatural-mobile-390x844.png` | 1 移动端 | 390×844 | 无横向溢出（scrollWidth=390≤clientWidth=390） |
| `world_4a16646016ea-03-ruin-explored-desktop.png` | 3 探索遗迹 | 1280×900 | 月0/修5，初刃石冢 4/6，护盾反噬/获得遗物/发现传说 |
| `world_4a16646016ea-04-artifact-provenance-desktop.png` | 4 文物 provenance | 1280×900 | 初族之刃被赠予韦雪，provenance 两条链 |
| `world_4a16646016ea-05-confront-creature-desktop.png` | 6 应对生物 | 1280×900 | 月0/修7，灰狐遭遇撕咬得手、生命 450、目标/记忆 |
| `world_4a16646016ea-06-pact-formed-broken-desktop.png` | 5 契约 | 1280×900 | 月12/修20，NPC 自主守护结界（石猿/什一税/400BP） |
| `world_4a16646016ea-09-save-reload-reopen-desktop.png` | 9 保存/刷新/重开 | 1280×900 | 刷新后重开恢复月0/修订0 |
| `world_4a16646016ea-10-mobile-390x844-keyboard.png` | 10 移动+键盘 | 390×844 | 窄视口适配，无裁切 |

## 二、手动/QA 战役步骤（docs/M7_TEST_PLAN.md 1–12）逐项预期/实际/结果

| 步骤 | 预期 | 实际（真浏览器） | 结果 |
|---|---|---|---|
| 1 新世界+超自然页签 | 4 遗迹/4 生物/4 初始文物/0 pact/4 领域 sealed/0 awakened | 全部符合：4 遗迹（未被发现/完好/0-6）、4 文物（各由遗迹持有，provenance「记录：无→遗迹」）、4 生物活跃、契约 0、4 领域 sealed、0 awakened | PASS |
| 2 禁用原因 zh-CN | 受控角色不在省份=可读中文、无原始 ID/key | 「受控角色不在遗迹所在省份」「庇护者当前不可缔结契约」「灵界尚未开放」均为中文；未见原始 `m7-*` ID 或 i18n key 泄漏 | PASS |
| 3 探索遗迹 cautious/bold | 掷点→事件、文物 provenance 变化、赠送 | 掷点序列 9653(护盾反噬,生命750)、1912(获得遗物→初族之刃归持有者)、5960/6557/6734/5811(发现传说)；谨慎/粗鲁切换生效；文物 provenance 随赠予从「无→第1席位持有者」增至「赠予 第1席位持有者→韦雪」，持有者变韦雪 | PASS |
| 4 破盾/领域 open | 继续探索→护盾破、领域 gate_opened | 6/6 探索上限内护盾仍「完好」；本次自然掷点未落入 open 分支，故 UI 未出现 open/sealed→开放。破盾路径由 smoke:m7 与 S-D 暂存场景覆盖，本卡如实记为**自然流程未达**（非缺陷，掷点分布） | UNVERIFIED（自动证据已覆盖；见残留） |
| 5 pact 缔结/毁约与违约停效 | 缔结→什一税/加成、毁约→失效 | 自然推进至第12月，NPC 自主生成守护结界（庇护者石猿/伙伴第5席位持有者/扣款第5聚落/什一税食物1/授予400BP/期限1-13月/违约0/3）；玩家「缔结契约」按钮禁用（庇护者当前不可缔结契约，缺 debit authority）。玩家侧 offer_pact/break_pact 完整链由 S-C 暂存 + 单测覆盖 | PASS（NPC 侧）/ UNVERIFIED（玩家侧，暂存覆盖） |
| 6 confront 生物 | 遭遇→drive_off/slay 或失败扣生命 | 灰狐遭遇，玩家应对/驱离失败「撕咬得手」生命 750→450（−300，符合 design），生物目标锁定初刃石冢守卫、记忆「被袭击」 | PASS |
| 7 enter_realm 扣 materials 4 / 试炼被困/退出还原 | 领域开放后进入扣材料、试炼/被困原因、退出还原 | 4 领域均 sealed（护盾未破，见步骤4），「进入灵界」按钮禁用并给出中文原因，无法进入。领域完整链由 S-D 暂存 + realm 单元测试覆盖 | UNVERIFIED（暂存覆盖） |
| 8 awakened/escalation 构成显示 | 觉醒者出现、escalation 构成可见 | 推进至第12月未自然出现 awakened；再推进 60 月时浏览器 CDP 会话中断（about:blank），未在本卡直接观察到觉醒 UI。自然觉醒由 S-A 场景报告（awakened 6/6/6/6/6、max escalation 1000≤2800）与 breakthrough 场景（132月）覆盖 | UNVERIFIED（CDP 会话中断；场景报告覆盖） |
| 9 save→刷新→重开 与 导出→导入新分区→重开 | 保存/重开恢复一致，导出导入往返一致 | 点击保存→「已保存 M7 世界，修订版0」；刷新后「打开 M7 世界」恢复到第0月/修订0，状态一致。**更正（`t_b6cf1e90`，依据 `t_97f3ae60`；本行 C16 原文（历史）：「导出→导入新分区往返由 smoke:m7 覆盖（导出 3,693,658 B、重开 checksum sha256:de0c2fb7… 前后相等、stagedImportUsed=false）；本卡因 CDP 会话中断未重复导出导入」）**：`smoke:m7` 并未在浏览器实际选导入文件——`docs/M7_PLAYTEST.md:56,267` 写明 `stagedImportUsed=false`，只断言控件存在/标签/可访问性，其导出与 checksum 只证明保存→刷新→重开。浏览器真实导出→全新分区→实际选文件导入→重开由补测卡 `t_97f3ae60` 于 2026-12-20 执行并 **passed**：导出 `world_4a16646016ea.json` 3,690,416 B、sha256 `e344f70a5a80e78728293d42a1709568807b6ca9af1f4cb29a0fba004e4998c8`（第 30 月 / 修订版 40）→ 全新 browser context（先用不同 seed 的临时世界 `m7-fresh-partition-throwaway` / `world_6f5afabf3e62` 以避开同 worldId 的 `SAVE_CONFLICT`）→ 点公开 `导入存档` 后用 `m7-import-file` 文件控件实际选择该文件 → 「已导入 M7 世界，修订版 40。」→ state 逐字节相同、事件 2119→2119 无重复 sequence、5 件文物 provenance、再导出 sha 一致；截图 `supplement-world_4a16646016ea-09-save-reload-reopen-{desktop,mobile-390x844}.png` 与 `-09-imported-fresh-partition-reopen-{desktop,mobile-390x844}.png`（详见本文件 §七与 [`reviewer-qa-supplement/screenshots/`](../artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/screenshots/)） | PASS（save/reload/reopen，C16）；export/import：C16 未执行；2026-12-20 补测 `t_97f3ae60` **passed** |
| 10 390×844 重复关键步骤 + Tab 键盘 | 移动端无横向溢出、键盘可达 | 移动 390×844：scrollWidth=390≤clientWidth=390，无裁切（截图确认）；Tab 焦点链：返回主菜单→1/12/60个月→推进→保存→导出存档→导入存档→input，键盘可达 | PASS |
| 11 三世代 campaign（文物跨代继承/pact 换伙伴/awakened 不继承/knowledge-12 影响） | 跨代继承等 | 本卡真浏览器推进至第12月，未自然进入第二代（无死亡/继任触发）。**更正（`t_b6cf1e90`；本行 C16 原文（历史）：「三世代链由 S-A 自然场景（5×120月）与 m7Persistence/m7CreaturePactPriority 单测覆盖」）**：S-A（5 种子×120 月）明确是 **generation 0**、受控角色未更替（`docs/M7_PLAYTEST.md:78,202,252`），**不是**三世代证据；单测/属性测试只证明跨代继承规则，不是同世界三世代 campaign。补测 `t_97f3ae60` 步骤 11 实测：导入恢复同世界 `world_4a16646016ea` 从第 30 月公开推进至第 120 月（13 段），受控角色始终「第1席位持有者」、死亡/继任/控制转移事件 **0**、M7 视图无 sandbox/lifespan/succession/inherit UI、无 pageerror → 经公开 UI 无法达成三个不同受控角色世代，诚实记 **blocked**（能力缺失/未达，非产品断言失败）；逐代字段见本文件 §7.4 | C16 原文（历史）`UNVERIFIED（本卡未达；自动证据覆盖）`；**2026-12-20 补测 `t_97f3ae60`：`blocked`** |
| 12 报告总结/无原始 ID 泄漏 | 汇总可读、无泄漏 | 各步骤 UI 无原始 `m7-*` ID 或 i18n key 泄漏（步骤2），无 undefined/null 占位符（smoke:m7 566/566 含此断言） | PASS |

## 三、证据真实性 / 三态审查（只读）

- 范围：C16 提交 `e3ed2af` 的 net diff（`a49d2b6..HEAD`）仅 `docs/M7_PLAYTEST.md`、`docs/M7_TEST_PLAN.md`（仅证据列追加 C16 状态）及新增 `artifacts/m7-playtest-2026-12-19/**`；无 `artifacts/m7/manifest.*`（C16 不产出，符合卡），无其它路径。`git status --porcelain --untracked-files=all` 开工为空。
- 三态表完整：M7-AC-01..30（30 行）、M7-T-01..34（34 行）、M7-P-01..12（12 行）均无空状态单元格；T-25/T-32/AC-29 标 unverified（本卡真浏览器 QA 后给出本报告），T-28 不写通过行。
- 日志数字与报告一致（已核对 committed logs）：full-check exit 0（211 文件/2499 测试、1504.58s）、smoke:m7 566/566（13 步、pageErrors=0、stagedImportUsed=false）、mutation m7/m6 8/8 1.000、base 18/19 0.947 全 gate PASS、baseline m7 0.693×≤1.5× passed、golden 7/7 PASS、五场景 passed、docs:check 最终 45 md/39 decisions exit 0。
- 未发现把未跑写成通过；已知缺口（R1–R11、M6 GUI NOT MET 重列、8 MiB、无人工试玩、非 Chromium/触屏/读屏、worker now=0、能力枚举仅 insight）如实披露。

## 四、关键命令复跑（本卡独立执行）

- `CHROME_PATH=/Applications/Brave Browser.app/.../Brave Browser npm run check`：后台复跑中（scratch log `check-rerun.log`），本卡收尾时仍在 test/baseline 阶段，未取到最终 exit 行 → **未验证完成**，以 C16 提交的 `full-check.log`（exit 0）为准，待后台结束后补记。
- `npx vite build`（隔离 outDir）：exit 0，200+ 模块；preview `HTTP=200`。
- 真浏览器 QA（上表 1–12）：步骤 1/2/3/4/5/6/9/10/12 直接观察；步骤 7/8/11 未在本卡自然达，引用自动证据；无 page/console error 迹象（会话中断除外）。

## 五、能力类未达（capability blocker）

- **M6 桌面窗口 `computer_use` 截图：NOT MET**。本机 GUI 锁屏（`CGSSessionScreenIsLocked=true`，2026-12-20 实测），`computer_use capture(app='screen')` 仅返回锁屏壁纸（Golden Gate Bridge），无应用窗口/可交互元素。按 skill「Reviewer is also the QA hand」，锁屏下不得声称 MET，保留历史记录；解锁后应在独立补测卡补拍并翻为 MET。
- 浏览器 CDP 会话在长月份推进（>12 月）中出现 `no close frame received or sent` 并重置为 about:blank，属 harness 不稳定；本卡未重复导出导入、60 月觉醒观察与三世代链，相关项按 UNVERIFIED + 自动证据覆盖处理。

## 六、结论

- 真浏览器 QA 可观察步骤（1/2/3/5-NPC/6/9-save/10/12）全部 PASS，截图经 vision 确认是应用内容；无 critical/high 缺陷。
- 未达项（4 自然破盾、5 玩家 pact、7 领域、8 觉醒、11 三世代）均因自然掷点分布/CDP 会话中断未在本卡直接触发，自动证据（smoke:m7 566/566、S-A..S-E 场景、单测/属性测试）已覆盖相应不变量；如实记 UNVERIFIED，不写通过行。**更正（`t_b6cf1e90`，2026-12-20）**：自动证据（S-A 5×120 月场景、暂存夹具、单测/属性测试）覆盖的是规则不变量，**不能**当作三世代 campaign 或浏览器导出/导入往返的证据（S-A 仅 generation 0、`smoke:m7` 未选导入文件，见 #403 与下一页 §七）。真实浏览器路径已由补测卡 `t_97f3ae60` 实测：步骤 4/5/7/8/9 **passed**，步骤 11 三世代 **blocked**，总体 **PARTIAL**；本节 C16 原结论仅作为历史记录保留。
- 桌面 `computer_use` 因锁屏 NOT MET（capability，非产品缺陷），按 skill 保留历史待解锁补测。
- 本卡只读审查 + 真浏览器 QA：**APPROVE（functional PASS，带上述披露 caveat）**。审阅意见随 `kanban_complete` 提交；后台 `npm run check` 最终结果在收到后补记于本卡评论。

## 七、Checkpoint FAIL recovery 补测（2026-12-20，卡 `t_97f3ae60`；汇入卡 `t_b6cf1e90`）

**缘由**：architect checkpoint `t_4abfcb73` 评论 #403 对 PR #8 @ `4bf5ed14957b25df55679b7cda039898a4e21762` 判 **FAIL**（独立重跑 `gate:merge -- m7 8` = `GATE GREEN` exit 0，但证据一致性未过：三世代/浏览器导入覆盖声明不实、M7 必需 QA 未闭环）；recovery 卡 `t_cafb2c3b` 路由 reviewer 只读补测卡 `t_97f3ae60`。**本节全部数字取自 `t_97f3ae60` 的真实补测报告与附件，未手写「通过」行；被更正的原 C16 陈述保留并标注「原文（历史）」。**

### 7.1 补测环境、种子与证据位置

- 卡：`t_97f3ae60`（reviewer，只读，模型 `opencode-2/hy4-flash`），完成 2026-12-20（HST）。
- 被测构建：worktree `/Users/panyeung/Projects/ShinobiSim/.worktrees/t_c836f3f2` @ `4bf5ed14957b25df55679b7cda039898a4e21762`（开工 `git rev-parse HEAD` 实测一致）；`npx vite build --outDir <scratch>/dist-qa` → `npx vite preview --outDir <scratch>/dist-qa --host 127.0.0.1 --port 4199 --strictPort --bypass-lock`（`curl` HTTP 200 + `<title>忍者编年史</title>`）；未覆盖 worktree 内 `dist/`，未改任何已跟踪文件，未提交/push。
- 浏览器引擎/UA：**headless** Chromium 系（Brave 可执行文件经 `playwright-core` 驱动），UA `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`；Node `v26.12.1` / darwin arm64。**非** Firefox/Safari/物理触屏/读屏/离线证据，不声称覆盖。
- 存储分区与种子：标准分区 seed `m7-campaign-1`、worldId `world_4a16646016ea`（第 0 月 / 修订版 0 → 第 30 月 / 修订版 40）；步骤 9 导入用**全新 browser context**（隔离 localStorage + IndexedDB），导入前先用**不同 seed** 的临时世界 `m7-fresh-partition-throwaway` / `world_6f5afabf3e62` 以避开同 worldId 的 `SAVE_CONFLICT`。
- 导出来源：`world_4a16646016ea.json`，**3,690,416 字节**，sha256 `e344f70a5a80e78728293d42a1709568807b6ca9af1f4cb29a0fba004e4998c8`；`logs/export-reimported-world_4a16646016ea.json` 与主导出逐字节相同（同 sha256）；`logs/export-step5-world_4a16646016ea.json` sha256 `967a998efa37f887d89462bd7e027190204f070c04c34792c0fe0002e06cfa3e`（步骤 5 中途导出）。
- `stagedImportUsed=false`：步骤 8 走自然路线；步骤 9 导入的是本轮自己真实导出的存档（**未**用 `tests/fixtures/m7-portable-archive.json` 暂存包）。所有操作只经公开 UI / 公开导入控件，未用 devtools 注入 IndexedDB/storage。
- 证据目录（本卡从 `/Users/panyeung/Projects/ShinobiSim/artifacts/m7-qa-supplement-2026-12-20/` **原样**拷入，内容未改）：[`artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/`](../artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/) `qa-report.md`、`screenshots/`（**18 PNG**）、`logs/`（`driver-fatal.log`、两份导出副本）、主导出副本、`sha256.txt`（本卡实跑 `shasum -a 256` 生成）。
- 结构化逐段 JSON 日志（`qa-live.json`、`step11-lite.json`、`driver.stdout.log` 等）留在 reviewer scratch，按 `TESTING.md` Artifacts policy 不提交；驱动脚本 `.mts` 同样未提交。

### 7.2 三态结论表（补测 `t_97f3ae60`，world `world_4a16646016ea`，seed `m7-campaign-1`）

| 步骤 | 预期 | 实际（补测实测） | 三态 |
|---|---|---|---|
| 4 破盾 / 领域开放 | 探索至 `open`，护盾 `完好→已破`，事件 `ruin_opened`/`realm_gate_opened` | 第 1 月 `cautious` 探索 6 次：第 4 次护盾破（掷点 1912 掉落遗物；第 4 次 `已开启/已破`），探索计数 6/6；事件「遗迹开启：初刃石冢 的封印在 隐叶村 被 第1席位持有者 打破」「灵界门扉开启：余烬之护 的门扉在 隐叶村 开启」；余烬之护 `状态：开放`；修订版 7 | **passed** |
| 5 玩家侧 offer_pact / break_pact | 玩家 UI 缔结 `spirit_covenant`，核对 cost/tithe/期限/BP；推进后账本 `consumption`、契约授予进 escalation；毁约后授予下降、`pact_ended` | 公开表单选 `灵约` + 庇护者初刃石冢 + 第1聚落 → `缔结契约`：契约 2、每月什一税 `材料 2`、期限 第5→第17月（12 月）、缔结来源玩家、授予加成 400 BP；推进至第 6 月账本 `consumption` **37** 条；escalation 由 `1000 BP（文物 600 + 契约 400）` 降为 `600 BP（文物 600 + 契约 0）`；玩家 `毁约` → 「契约结束：契约 2 结束：违约破裂（第 6 月）」；修订版 16 | **passed** |
| 7 灵界 enter / trial / trapped / leave | `enter_realm` 扣材料 4；推进见 `realm_trial_resolved`/`realm_trapped`；被困月 `leave_realm` 报 zh-CN `REALM_TRAPPED` 原因；退出后位置还原、计数清零 | 第 1 月进入余烬之护（访客第1席位持有者）；第 2 月试炼通过 1/3、第 3 月失败 1/3；第 4 月 `受困剩余：1 月`，离开按钮禁用原因「受困于灵界，暂时无法离开」，事件「灵界受困：第1席位持有者 被困于 余烬之护：1 月」；受困清除后 `离开灵界` →「离开灵界：第1席位持有者 离开 余烬之护（主动退出）」；退出后访客复位、试炼计数归零；修订版 13 | **passed** |
| 8 觉醒 / bounded escalation（**自然**） | 推进至 `breakthrough_achieved`，可见路径/磨损/有效加成，`escalationTotalBP` 构成可读且 ≤ 2,800 | **自然路线（未用暂存导入）**：第 30 月自然出现 `突破 1 · 第5席位持有者 · 兽魂共鸣`（觉醒月份 第19月、磨损 11/60 月、有效加成 600 BP，全世觉醒记录 1 条 / 上限 6）；`升级值构成` 两行：`第1席位 600/2200（awakened 0 + 文物 600 + 契约 0）`、`第5席位 600/2800（awakened 600 + 文物 0 + 契约 0）`，分项和=总计且分别 ≤ 2200/2800；规则行「觉醒者 ≤2800 BP；其他角色 ≤2200 BP」；修订版 40 | **passed（自然；见 7.6 子项限制）** |
| 9a 保存→刷新→重开 | revision / supernatural / hash 一致 | 第 30 月修订版 40 保存→刷新→公开 `读取存档` 重开；导出 sha256 与字节完全一致（`e344f70a…98c8` / 3,690,416 B）；存档含 schema 9 / engine 0.9.0 / 5 件文物 provenance | **passed** |
| 9b 导出→全新分区→真实文件导入→重开 | 浏览器真实选文件；记录导出字节数/文件名/hash；新分区无重复事件，supernatural provenance 与 hash 一致 | 点公开 `导出存档` 下载 `world_4a16646016ea.json`（3,690,416 B，sha 同上）→ 全新 browser context → 点 `导入存档` 后用 `m7-import-file` 文件控件**实际选择该文件** → 状态「已导入 M7 世界，修订版 40。」；导入后 worldId/month/revision 一致，state 逐字节相同，事件 2119→2119 且无重复 sequence，5 件文物 provenance 各 ≥1 条；再导出 sha 一致 | **passed** |
| 11 同世界真三代 | 同一 worldId 连续 3 个不同受控角色 ID，真实继任并逐代截图 | 同世界（导入恢复 `world_4a16646016ea`）经公开「推进」从第 30 月逐段推进到**第 120 月**（13 段：42/54/66/78/90/102/114/115/116/117/118/119/120）；每段 `受控角色：第1席位持有者` **未变**，历史表无 death/succession/control_transferred 事件（0）；`data-testid` 扫描确认 M7 视图无 `sandbox`/`lifespan`/`succession`/`inherit`/`heir`/`resume` 控件（只有 `m7-character-select`）；console/pageError 0 条；公开 UI 无法触发受控角色死亡与继任 | **blocked**（能力缺失/未达，非产品断言失败；见 7.4） |

**总体裁决（`t_97f3ae60`）**：**PARTIAL**（非 FAIL）——步骤 4、5（玩家侧）、7、8、9 有真浏览器实测通过记录；步骤 11 同世界真三代在公开 UI 下无法达成，记 `blocked` 并保留 13 段推进记录、能力扫描、截图与驱动超时原文；未发现产品缺陷需另开 coder 修复卡；`stagedImportUsed=false`；`workspace head` 与要求一致且工作树干净。

### 7.3 逐步结构化实测（seed / worldId / month / revision / hash）

- **步骤 4**（world `world_4a16646016ea`，第 1 月 / 修订版 7）：6 次 `cautious` 探索，掷点 9653（反噬）、1912（遗物）、5960（传说）、第 4 次破盾、第 5/6 次续探；护盾 `完好 → 已破`，探索计数 `0/6 → 6/6`；领域页余烬之护 `状态：开放`，`门扉遗迹：初刃石冢`。
- **步骤 5**（第 5→6 月 / 修订版 16）：契约 2，`灵约（庇护者：初刃石冢）`，伙伴第1席位持有者，扣款第1聚落，什一税材料 2/月，期限 12 月（第 5→17 月），来源玩家，授予 400 BP；导出存档 `consumption` 37 条；推进后 escalation 有效契约授予 400→0；毁约 →「契约结束：契约 2 结束：违约破裂（第 6 月）」。
- **步骤 7**（第 1→5 月 / 修订版 13）：进入前 `enter_realm` 可用；进入后 `enter_realm` 禁用原因「受控角色正在灵界中」，`访客：第1席位持有者`；试炼进度 `0/3 → 1/3（通过）→ 1/3 通过 + 1/3 失败`；第 4 月 `受困剩余：1 月`、离开禁用原因「受困于灵界，暂时无法离开」；受困清除后退出「离开灵界（主动退出）」；退出后访客复位、试炼计数归零、探索按钮恢复。
- **步骤 8**（第 30 月 / 修订版 40）：seed `m7-campaign-1` 新世界自然推进至 30 月，NPC 第5席位持有者觉醒（`兽魂共鸣`）；`wear 11/60`，有效加成 600 BP；全世觉醒记录 1 条（上限 6）；escalation 两行构成可读、分项和=总计、分别 ≤ 上限。
- **步骤 9**（第 30 月 / 修订版 40）：导出 `world_4a16646016ea.json` 3,690,416 B，sha256 `e344f70a…98c8`；首次用相同 seed 建临时世界时出现 `SAVE_CONFLICT`（同 worldId 冲突，**测试分区准备方式**说明，非产品缺陷），改用不同 seed 的临时世界 `m7-fresh-partition-throwaway` / `world_6f5afabf3e62` 后导入成功；导入后 provenance 5 件文物（`shinobi-m7:artifact-ward-mask`、`ash-crown`、`blade-of-first-clan`、`sealed-scroll-case`、`founder-seal`）各 1 条。
- **步骤 11**：见 7.4。
- **键盘 / 视口**（补测实测）：每对截图 `document.documentElement.scrollWidth == clientWidth`（桌面 1280/1280，移动 390/390），**无横向溢出**。入口页 Tab 8 次焦点序：`seed → create → months → choose-import → character-inspector → m3-seed → m3-world-id → m3-create`。M7 视图 Tab 24 次焦点序：`m7-advance-months → m7-advance → m7-save → m7-export → m7-import → m7-import-file → m7-export-output → m7-ruin-approach ×4 → m7-artifact-recipient ×3 → m7-artifact-gift → m7-artifact-recipient ×2 → m7-creature-approach ×4 → m7-creature-confront → m7-pact-break → m7-pact-kind`；超自然入口与 6 分区控件均可通过 Tab 到达。

### 7.4 三世代 campaign 实测块（同世界 `world_4a16646016ea`，`t_97f3ae60` 步骤 11）

- **方法**：全新 context → 公开 `导入存档` 把本轮真实导出的 `world_4a16646016ea.json` 恢复到第 30 月 / 修订版 40 → 公开 `推进` 控件逐段推进（先 12 月段，末段 1 月），每段落盘 `受控角色` 与历史死亡/继任事件。
- **逐段结果（13 段）**：月 42 / 54 / 66 / 78 / 90 / 102 / 114 / 115 / 116 / 117 / 118 / 119 / 120 → `受控角色：第1席位持有者`（全部相同）；每段死亡/继任/控制转移事件数 **0**。
- **能力扫描**：`data-testid` 中 `sandbox` = `[]`、`succession/inherit/heir/resume` = `[]`、`character-select` = `['m7-character-select']` —— 本 M7 构建无 `lifespanScaleBp` 沙盒设置 UI，也无「继承与控制」面板；无 pageerror、无 console.error（0 条）。
- **逐代实测量表**：

| 世代（同世界 `world_4a16646016ea`） | 受控角色（姓名 / ID） | 继任月 | watched 文物 `inherited`/`lost` | pact 换伙伴 | awakened 不继承 | 最大 escalationTotalBP | 截图（`reviewer-qa-supplement/screenshots/`） |
|---|---|---|---|---|---|---|---|
| 第 1 代 | 「第1席位持有者」；**角色 ID 补测未记录 → UNVERIFIED** | 无（推进至月 120 未发生继任） | **UNVERIFIED**（无死亡/继任 → 无 `inherited`/`lost` 事件） | **UNVERIFIED**（无继任新伙伴） | **UNVERIFIED**（无子代继任） | 第 30 月：第1席位 `600/2200`（awakened 0 + 文物 600 + 契约 0）、第5席位 `600/2800`（awakened 600）；30→120 月推进段未记录 escalation 数值 → 该段 UNVERIFIED | `supplement-world_4a16646016ea-11-month30-start-{desktop,mobile-390x844}.png`、`-11-month120-end-{desktop,mobile-390x844}.png`（第120月角色检查器仍「第1席位持有者」，契约 69，历史表序号 20293） |
| 第 2 代 | **blocked**（未产生） | **blocked** | **blocked** | **blocked** | **blocked** | **blocked** | —（无第2代画面） |
| 第 3 代 | **blocked**（未产生） | **blocked** | **blocked** | **blocked** | **blocked** | **blocked** | —（无第3代画面） |

- **结论**：标准寿命下同世界推进到第 120 月未发生受控角色死亡/继任，公开 UI 没有缩短寿命或安排继承人的控件（无 `sandbox`/`lifespanScaleBp`、无 `succession`/`inherit` 面板），因此**三个不同受控角色世代无法经公开 UI 达成**，诚实记 `blocked`（能力缺失/未达，不是断言失败）。**未**把 S-A 5×120 月 generation 0 自动化报告、任何场景报告或暂存导入包称作三世代证据。
- 引擎/UA：headless Chromium（Brave via playwright-core），`HeadlessChrome/159.0.0.0`；桌面 1280×900 + 390×844 各覆盖月 30 与月 120。
- 两次额外驱动尝试与真实错误（保留）：① `step11-driver.mts` 在第 120 月导出时 `page.waitForEvent('download')` 240 s 超时（世界事件量已很大），进程退出码 1；② `step11-lite.mts` 的 60 月单段 `waitForFunction` 300 s 超时，退出码 1。随后改为 12 月段 + 600 s 单段超时 + 逐段落盘 + 不导出，成功完成推进。均为驱动层超时，不是产品 bug。

### 7.5 补测截图清单（18 张，9 组桌面 1280×900 + 390×844；全部经 reviewer `vision_analyze` 目视确认是应用内容）

目录：[`artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/screenshots/`](../artifacts/m7-playtest-2026-12-20/reviewer-qa-supplement/screenshots/)（sha256 见同目录上一级 `sha256.txt`）。

| 文件 | 视口 | 目视确认结论（reviewer） |
|---|---|---|
| `supplement-world_4a16646016ea-04-ward-break-open-desktop.png` | 1280×900 | 真实遗迹面板，`初刃石冢 状态：已开启 / 封印护盾：已破`，另见契约面板 |
| `supplement-world_4a16646016ea-04-ward-break-open-mobile-390x844.png` | 390×844 | 真实遗迹面板，破盾文本可读，无横向裁切 |
| `supplement-world_4a16646016ea-05-player-pact-formed-broken-desktop.png` | 1280×900 | 真实契约面板，`契约 1`、什一税/期限/授予、破约按钮状态 |
| `supplement-world_4a16646016ea-05-player-pact-formed-broken-mobile-390x844.png` | 390×844 | 同上移动版，无横向裁切 |
| `supplement-world_4a16646016ea-07-realm-entered-exited-desktop.png` | 1280×900 | 真实灵界面板；`进入灵界` 禁用原因 `受控角色正在灵界中`，退出按钮原因 `受控角色不是该灵界的访客` |
| `supplement-world_4a16646016ea-07-realm-entered-exited-mobile-390x844.png` | 390×844 | 同上移动版，无横向裁切 |
| `supplement-world_4a16646016ea-07-realm-trapped-realmTrapped-desktop.png` | 1280×900 | 真实灵界面板，受困/离开原因文本可见 |
| `supplement-world_4a16646016ea-07-realm-trapped-realmTrapped-mobile-390x844.png` | 390×844 | 同上移动版，无横向裁切 |
| `supplement-world_4a16646016ea-08-awakened-escalation-desktop.png` | 1280×900 | 真实突破/升级值面板，`磨损 11/60`、`有效加成 600 BP`、两行 escalation 构成与上限提示 |
| `supplement-world_4a16646016ea-08-awakened-escalation-mobile-390x844.png` | 390×844 | 同上移动版（裁剪放大确认），文本软换行、无横向裁切 |
| `supplement-world_4a16646016ea-09-save-reload-reopen-desktop.png` | 1280×900 | `M7 世界存档 · 第 30 月 · 修订版 40`，导出 JSON 可见 |
| `supplement-world_4a16646016ea-09-save-reload-reopen-mobile-390x844.png` | 390×844 | 同上移动版，无横向裁切 |
| `supplement-world_4a16646016ea-09-imported-fresh-partition-reopen-desktop.png` | 1280×900 | 全新分区导入后 `第 30 月 · 修订版 40`，导出 JSON 可见 |
| `supplement-world_4a16646016ea-09-imported-fresh-partition-reopen-mobile-390x844.png` | 390×844 | 同上移动版，无横向裁切 |
| `supplement-world_4a16646016ea-11-month30-start-desktop.png` | 1280×900 | 角色检查器 `第1席位持有者`（持有初族之刃/非觉醒者/契约 13），历史表；无继承/沙盒 UI |
| `supplement-world_4a16646016ea-11-month30-start-mobile-390x844.png` | 390×844 | 同上移动版；页面级无横向溢出，历史表列内长文本被裁（UI 明示聚焦后方向键横向滚动） |
| `supplement-world_4a16646016ea-11-month120-end-desktop.png` | 1280×900 | 第120月角色检查器仍 `第1席位持有者`（契约 69），历史表序号 20293；无继承/沙盒 UI |
| `supplement-world_4a16646016ea-11-month120-end-mobile-390x844.png` | 390×844 | 同上移动版；页面级无横向溢出，历史表列内长文本被裁（UI 明示可滚动） |

说明：① 步骤 7 截图聚焦「灵界」分区顶部，被完整拍到的领域是列表靠前条目；余烬之护的受困/访客/试炼计数由同刻结构化记录固定，截图目视确认的是「真实灵界面板且非空白」。② 原补测报告「桌面 / 390×844 / 键盘」小节句内写「共 14 张」，与同报告截图清单表及证据文件小节的 **18 张**不符——以实际文件数 **18** 为准（`ls screenshots/*.png | wc -l` = 18），汇入时原报告原样保留未改。③ `09-save-reload-reopen` 与 `09-imported-fresh-partition-reopen` 两对 PNG 的 sha256 各自**相同**（桌面 `070423e4…`、移动 `aae37ed4…`，见 `sha256.txt`）：两处在相同月/修订版下画面一致；导入是否生效以步骤 9b 的导入成功文案、state 逐字节比较与事件序列为准，不以截图差异为准。

### 7.6 缺陷与未覆盖项（补测 `t_97f3ae60`）

- **产品缺陷**：未发现需要另开 coder 修复卡的产品缺陷（`defects: []`；步骤 11 是能力缺失/未达 `blocked`，不是断言失败）。
- **步骤 8 子项未单独走到**：自然觉醒记录属 **NPC 第5席位持有者**，不是受控角色；受控角色持 `insight` 文物或活跃 `beast_bond` 触发的 `breakthrough_achieved` **未单独验证** → UNVERIFIED（不冒充自然门全达，`stagedImportUsed=false`）。
- **步骤 11**：同世界真三代 `blocked`；**未**用 S-A、自动化场景报告或暂存导入替代。
- **原 C16 缺口保留（未关闭）**：人工/总监试玩未发生 = unverified；M6 GUI 桌面窗口 `computer_use` = **NOT MET**（GUI 锁定，Q0 未开）；非 Chromium / 物理触屏 / 读屏 / 离线未覆盖；R3 8 MiB 全历史导出缺口未修；R9 / nightly = **NOT_APPLICABLE**（首引入 N/A ≠ PASS）；`M7-T-28` 机械闸门在新 head 上需重跑（checkpoint `t_4abfcb73` 独立重跑 @ `4bf5ed1` 为 `GATE GREEN`，但 checkpoint 本身 = FAIL，未合并，master-reviewer 二审未进行）。
- **补测次要观察（非产品 bug）**：首次同 seed 建临时世界做导入触发 `SAVE_CONFLICT`（同 worldId 覆盖语义正常，测试分区准备方式需换 seed）；两次驱动层超时（见 7.4）已保留；原报告截图计数句内「14」笔误（见 7.5）。

## 八、2026-12-21 M7-BIRTH 同世界三世代真浏览器 campaign（卡 `t_c595d4b5`）

**来源与落盘**：reviewer 真浏览器 QA 卡 `t_c595d4b5`（只读）完成于 2026-12-21（HST；其 `qa-report.md` 标题日期 `2026-12-22` 为 reviewer 原文，目录日期为 2026-12-21）；证据由 coder 证据同步卡 `t_57162584` **原样递归拷贝**入 [`artifacts/m7-playtest-2026-12-21/birth-campaign/`](../artifacts/m7-playtest-2026-12-21/birth-campaign/)（源目录 `artifacts/m7-qa-birth-rerun-2026-12-21/`，**55 文件 ≈4.5 MB**：26 PNG、`qa-report.md`、`sha256.txt`（54 条）、`logs/` 23 文件、`downloads/` 2 文件、2 份早期导出 json；无 `.ts`/`.mts`）。历史崩溃那次（旧头 `584d900`）原样拷贝入 [`artifacts/m7-playtest-2026-12-21/birth-campaign-crashed-pre-fix/`](../artifacts/m7-playtest-2026-12-21/birth-campaign-crashed-pre-fix/)（源 `artifacts/m7-qa-birth-2026-12-21/`，**17 文件 ≈1.3 MB**：8 PNG、`qa-report.md`、`sha256.txt`（16 条）、`logs/` 6 文件、`downloads/` 1 文件）。拷贝后 `diff -r` 对两源目录均为空；`shasum -a 256 -c sha256.txt` 两份均全 OK（54 / 16 条）。**本节全部数字与三态结论照抄 `birth-campaign/qa-report.md`，不新写「通过」行。**

### 8.1 环境与边界（实测）

- 构建头：`d1d55dbdc6fefe318020c62f3ee3a82331d79b09`（分支 `wt/m7-birth-fix`；含 S1 `create_birth` + 子嗣 UI + D40，以及 S1b `m7Store` 检查点保留上限修复）。
- 浏览器：Playwright `chromium.launchPersistentContext` + 本机 Brave（headless），UA `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`。
- 视口：桌面 **1280×900**、移动 **390×844**（`deviceScaleFactor=1`）；**全部 26 张 PNG 均经 `vision_analyze` 逐张目视确认**为真实应用内容。
- 种子 `m7-campaign-1`；公开 `m7-create` 新建世界 `world_4a16646016ea`；全部操作只经公开 UI（`m7-create`/`m7-load`/`m7-save`/`m7-export`/`m7-advance-months`(12)/`m7-advance`/`m7-birth`/`m7-character-select` 及各 section 控件），未用 devtools 改 IndexedDB/state，未 staged import，未导入夹具；`stagedImportUsed=false`。

### 8.2 三态结论（照抄 `qa-report.md`「结论（三态）」）

| 项 | 结论 |
|---|---|
| AC-29 / T-32 同世界三世代 campaign（两次继任、3 个互异受控 characterId） | **PASSED** |
| 第 1 次生育 / 第 2 次生育（公开 UI） | **PASSED** |
| 检查点修复回归（不再 renderer crash / 存储有界） | **PASSED（有观测证据）** |
| 逐代文物 / pact / awakened / escalation（公开可达范围） | **PASSED / N-A（逐项见 8.4）** |
| 步骤 8 受控角色突破 / wear 60 / wear 120 | **UNVERIFIED-BLOCKED：该种子经公开 UI 无可达前提**（见 8.5） |
| 继任/终局公开导出（sha256） | **BLOCKED：产品 `EXPORT_TOO_LARGE`（>8 MiB）**，非伪造、非跳过；早期导出成功（见 8.6） |

### 8.3 三世代记录（`world_4a16646016ea`，seed `m7-campaign-1`）

| 世代 | 受控 characterId | 显示名 / templateId / birthMonthIndex | 成为受控方式 | 前任死亡月 / cause | 本代 escalationTotalBP 及三项构成 | 文物 | pact | awakened 不继承 | 截图 |
|---|---|---|---|---|---|---|---|---|---|
| gen1 | `character_9bcf416e130b` | 第1席位持有者 / `shinobi-m3:character-holder-s1` / -264 | 初始受控（`m7-create` 后 `politics.controlledCharacterId`） | — | 0 BP / 2200（awakened 0 + 文物 0 + 有效契约 0） | 无持有文物（4 件全在遗迹） | 无活跃契约 | gen1 不在 awakened 名单 | `gen1-initial-top-desktop-1280x900.png`、`gen1-initial-top-mobile-390x844.png` |
| gen2 | `character_4bf247f05c87` | 莲 / `shinobi-m1:character-ren` / 0 | 第 1 次继任，月 **697**；公开历史 seq `93566`「受控角色变更：第1席位持有者 → 莲」；家族首领 seq `93567`「（继任）」 | 697 / 年迈（`character_died` seq `93565`） | 0 BP / 2200（0+0+0，见 `logs/probe-gen1-succession.txt`） | 4 件全由遗迹持有，无可继承/丢失 | 死亡时「当前没有活跃契约」；`pact_ended` 于 147–689 多段出现（仅历史类型，无 payload） | gen2 不在 awakened 名单（6 条均 NPC） | `gen1-succession-desktop-1280x900.png`、`gen1-succession-mobile-390x844.png`、`gen1-succession-character-desktop-1280x900.png`、`gen1-succession-character-mobile-390x844.png` |
| gen3 | `character_a2e6ba543e07` | 樱 / `shinobi-m1:character-sakura`（公开出生控件选定）/ 697 | 第 2 次继任，月 **868**；公开历史 seq `95712`「受控角色变更：莲 → 樱」；家族首领 seq `95713`；国君 seq `95717` | 868 / 年迈（`character_died` seq `95711`） | 0 BP / 2200（0+0+0，见 `logs/probe-terminal-summary.json`） | 4 件全由遗迹持有，无可继承/丢失 | 死亡时「当前没有活跃契约」 | gen3 不在 awakened 名单 | `gen2-succession-desktop-1280x900.png`、`gen2-succession-mobile-390x844.png`、`gen2-succession-character-desktop-1280x900.png`、`gen2-succession-character-mobile-390x844.png` |

- 三个 characterId 互异，`m7-character-select` DOM option value 逐代交叉核对（697 月 `character_4bf247f05c87`、868 月 `character_a2e6ba543e07`；`logs/successions.jsonl`、`logs/probe-*.txt`）。
- 两次公开 `m7-birth`：第 1 次月 0（模板 `shinobi-m1:character-ren`、地点 `shinobi-m1:location-river-crossing`，revision 0→1，子代 `character_4bf247f05c87` 莲，`birthMonthIndex` 0，事件 `character_born` → `parentage_established` → `character_initialized`）；第 2 次月 697（模板 `shinobi-m1:character-sakura`、地点 `shinobi-m1:location-hidden-leaf`，revision 698→699，子代 `character_a2e6ba543e07` 樱；公开历史 seq `93578/93579/93580`）。
- 共 **72 段** 12 月推进 `0→868` 月，累计计算 **37,012,536 ms ≈ 10.28 h**（单段最短 38,315 ms、最长 762,505 ms、均值 514,063 ms；逐段 month/revision/controlledId/耗时见 `logs/advance-segments.jsonl`）；gen1/gen2 死因均「年迈」。
- 早期两份导出成功：`export-gen1-initial-m0-r0.json` 247,075 B、sha256 `cf34fdff…4f6969`；`export-gen1-after-birth-m0-r1.json` 252,611 B、sha256 `e83390c9…db974`（`sha256.txt` 校验）。
- 键盘可达性：gen2 时 `Tab` 10 次聚焦 `m7-birth`（`logs/keyboard.jsonl`、`keyboard-m7-birth-focused-desktop-1280x900.png`、`keyboard-m7-birth-focused-mobile-390x844.png`）。

### 8.4 逐代附加断点（三态，照抄 `qa-report.md` §4）

| 断点 | gen1 | gen2 | gen3 |
|---|---|---|---|
| watched artifactId 死亡月 inherited/lost + holder/provenance | **N-A**：初代无持有文物（4 件 holder 均为遗迹） | **N-A**：死亡月 4 件仍全由遗迹持有 | **N-A**：同上（868 月终局探针） |
| pact：`pact_ended(partner_died)` / 新代公开 `offer_pact` | 月 697 无活跃契约；`pact_ended` 在 147–689 多段出现（仅历史类型）；无可供归因的 payload | 月 868 无活跃契约；继承期未缔结新契约 | 终局「当前没有活跃契约」；未成功缔结新契约 |
| awakened 不继承 | gen1 无觉醒记录 | 6 条觉醒记录全属 NPC（第5席位持有者/奚远/韦雪/施远/萧然/韩松），gen2 `character_4bf247f05c87` 无记录 | gen3 `character_a2e6ba543e07` 无记录（终局探针「是否觉醒者：否」） |
| knowledge-12 | **N-A**：公开 UI 无可观察入口 | N-A | N-A |
| 遗迹 depleted/collapsed、领域状态 | 4 遗迹均「未被发现 / 封印完好 / 探索 0/6 / 侵蚀 0/120」；4 灵界门扉均「封闭」 | 同（697 月探针） | 同（868 月终局探针） |
| escalationTotalBP 三项构成 | 0 / 2200（0+0+0） | 0 / 2200（0+0+0） | 0 / 2200（0+0+0） |

### 8.5 步骤 8：受控角色突破 / wear 60 / wear 120 — **UNVERIFIED-BLOCKED**

照抄 `qa-report.md` §5：**该种子经公开 UI 无可达前提**，不借用 NPC 突破、不 staged import、不换种子。公开 `m7-breakthroughs` 面板显示全世 **6 条**觉醒记录全部为 NPC 且在第 80 月前占满（规则：每角色终身 1 次、全世最多 6 条；突破 1 第5席位持有者 第 29 月 → 第 149 月「寿终衰减」结束、突破 2 奚远 第 36 → 156 月、突破 3 韦雪 第 42 → 162 月、突破 4 施远 第 46 → 166 月、突破 5 萧然 第 53 → 173 月、突破 6 韩松 第 80 → 200 月；全部 wear 120/60、0 BP、aged），证明 **wear 60→加成 0、wear 120→ended(aged)** 机制在引擎中确实运行，但全部落在 NPC 身上，**不能冒充受控角色证据**。受控角色终局公开探针：樱「持有文物：无；是否觉醒者：否；是否灵界访客：否；是否契约伙伴：否」；4 件文物（含 2 件 `insight` 能力：`灰烬王冠`/`封印卷轴匣`）holder 全程为遗迹，公开 `transfer_artifact` 不可达；公开面板「庇护者当前不可缔结契约」，无可缔结 `beast_bond` pact（`final-breakthrough-desktop-1280x900.png`、`final-breakthrough-mobile-390x844.png`、`final-escalation-desktop-1280x900.png`、`final-escalation-mobile-390x844.png`、`logs/probe-terminal-summary.json`）。因此受控 `breakthrough_achieved`（`payload.characterId === controlledCharacterId`）在 seed `m7-campaign-1` 下经公开命令**无可达路径**，wear 0/60/120 的受控断点无法观测，如实记 **UNVERIFIED-BLOCKED**。

### 8.6 继任/终局公开导出 — **BLOCKED：`EXPORT_TOO_LARGE`**（设计 R3 缺口实测，保留）

月 697 首次继任、月 697 第 2 次生育、月 868 第 2 次继任及终局，公开 `m7-export` 均返回原文：**`导出 M7 世界失败：导出内容超过大小上限（EXPORT_TOO_LARGE）`**（红色 EXPORT_TOO_LARGE 错误提示见 [月 868 第 2 次继任移动端截图](../artifacts/m7-playtest-2026-12-21/birth-campaign/gen2-succession-mobile-390x844.png)，该图直接证明月 868 拒绝状态，月 697 及其他导出点以原始日志为据；记录见 `logs/export-failures.jsonl`、`logs/export-rejections.jsonl`）。这是产品既有 8 MiB 上限（`src/persistence/archive.ts:30` `MAX_ARCHIVE_BYTES = 8 * 1024 * 1024`，`src/persistence/m7Archive.ts:1666-1671` `serializeM7PortableArchive` 抛出 `EXPORT_TOO_LARGE`）；本卡只读、不修。上述继任/第 2 次生育/终局导出点因此**没有 sha256 导出存档**（`logs/successions.jsonl` 的 `exportRejected:true`、`export:null` 是如实记录）；早期两份导出成功（见 8.3）。**对应设计 R3 缺口，如实保留、不声称修复。**

### 8.7 检查点修复回归（S1b，卡 `t_ffce056b`）— **PASSED（有观测证据）**

- 旧头 `584d900`（`birth-campaign-crashed-pre-fix/qa-report.md`）：月 264 时 IndexedDB 达 **454 MB**，renderer `Target crashed`。
> **历史原文（M7-MAINT-F2 已更正，不再作为当前结论）：** 新头 `d1d55db`：跨 868 月**零 renderer crash**；存储观测（`birth-campaign/logs/storage.jsonl`）：月 0 54,541 B → 月 ~68 4,582,590 → 月 159 8,697,952 → 月 303 15,023,813 → 月 533 23,482,698 → 月 665 26,274,672 → 月 793（峰值）**27,293,375 B** → 月 868 回落 **25,912,650 B**；`usedJSHeapSize` 全程 ~17–18 MB。

> **更正（M7-MAINT-F2）：** 新头 `d1d55db` 的本次 campaign 跨 868 月零 renderer crash。`birth-campaign/logs/storage.jsonl` 的 18 个已记录样本中，`performance.memory.usedJSHeapSize` 的观测范围为 **17,056,953–25,696,888 B**（最小值：`segment-12`；最大值：末条 `capture-final-escalation`），不是“全程 ~17–18 MB”。上述范围仅为离散样本最小值与最大值，不代表采样间隔内的连续内存范围，单次 campaign 不证明 JS 堆或存储在无限期运行中永久有界。IndexedDB 存储的已记录样本峰值为 **27,293,375 B**，月 868 的 `segment-72` 样本为 **25,912,650 B**；这些是存储观测，不是 JS 堆值，也不是产品容量上限。检查点修复的既有回归结论保留（旧头月 264 崩溃与本次新头零 renderer crash 的对照，另有 `tests/persistence/m7Persistence.test.ts` 的 `[M7-P-02]` 裁剪、交错保存及恢复属性测试），但不据此推导永久内存界限。原始日志未改写；历史原文及更正同时保留。
- 单段耗时 38 s 起增长到 ~763 s 后趋稳（末 12 段 745–763 s），未再现旧头「单段 382 s 后崩溃」的无限增长曲线。

### 8.8 未验证 / 残留缺口（照抄保留）

- 步骤 8 受控角色突破 / wear 60 / wear 120 = **UNVERIFIED-BLOCKED**（8.5）。
- 继任/终局公开导出 = **BLOCKED `EXPORT_TOO_LARGE`**（8.6；R3 8 MiB 产品上限，未修复）。
- 人工/总监试玩 = **unverified**（未发生）。
- M6 GUI 桌面窗口 `computer_use` = **NOT MET**（本机 GUI 锁定，Q0 补测卡未开）。
- 非 Chromium（Firefox/Safari）、物理触屏、屏幕阅读器、离线未覆盖；`stagedImportUsed=false`。
- 证据索引（相对路径）：[`birth-campaign/qa-report.md`](../artifacts/m7-playtest-2026-12-21/birth-campaign/qa-report.md)、[`birth-campaign/sha256.txt`](../artifacts/m7-playtest-2026-12-21/birth-campaign/sha256.txt)、[`birth-campaign/logs/advance-segments.jsonl`](../artifacts/m7-playtest-2026-12-21/birth-campaign/logs/advance-segments.jsonl)、[`birth-campaign/logs/storage.jsonl`](../artifacts/m7-playtest-2026-12-21/birth-campaign/logs/storage.jsonl)、[`birth-campaign/logs/successions.jsonl`](../artifacts/m7-playtest-2026-12-21/birth-campaign/logs/successions.jsonl)、[`birth-campaign/logs/export-failures.jsonl`](../artifacts/m7-playtest-2026-12-21/birth-campaign/logs/export-failures.jsonl)、[`birth-campaign/logs/probe-terminal-summary.json`](../artifacts/m7-playtest-2026-12-21/birth-campaign/logs/probe-terminal-summary.json)、[`birth-campaign-crashed-pre-fix/qa-report.md`](../artifacts/m7-playtest-2026-12-21/birth-campaign-crashed-pre-fix/qa-report.md)。
