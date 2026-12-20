# M7-C16 独立 Reviewer 真浏览器 QA 报告

- 任务：`t_f2d58def`（reviewer / QA，`opencode-2/hy4-flash`），审查 C16 交付 `t_82427337` @ `e3ed2af1f50631596f8553840dc1009d257b28ab`（base `a49d2b6`，工作树干净）。
- QA 日期：2026-12-20（HST）。被测应用：seed `m7-campaign-1`，世界 ID `world_4a16646016ea`（与 smoke:m7 确定性一致）。
- 构建/服务：`npx vite build --outDir <scratch>/dist-qa`（vite 8.4.0，base `./`，200+ 模块），`npx vite preview --outDir <scratch>/dist-qa --port 4199 --strictPort`，`curl` = `HTTP=200`，`<title>忍者编年史</title>`。
- **引擎/UA（如实记录）**：本机 CDP 守护进程，HeadlessChrome，`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36`。非 Firefox/WebKit；触屏、读屏未覆盖。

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
| 9 save→刷新→重开 与 导出→导入新分区→重开 | 保存/重开恢复一致，导出导入往返一致 | 点击保存→「已保存 M7 世界，修订版0」；刷新后「打开 M7 世界」恢复到第0月/修订0，状态一致。导出→导入新分区往返由 smoke:m7 覆盖（导出 3,693,658 B、重开 checksum sha256:de0c2fb7… 前后相等、stagedImportUsed=false）；本卡因 CDP 会话中断未重复导出导入 | PASS（save/reload/reopen）/ 引用 smoke（export/import） |
| 10 390×844 重复关键步骤 + Tab 键盘 | 移动端无横向溢出、键盘可达 | 移动 390×844：scrollWidth=390≤clientWidth=390，无裁切（截图确认）；Tab 焦点链：返回主菜单→1/12/60个月→推进→保存→导出存档→导入存档→input，键盘可达 | PASS |
| 11 三世代 campaign（文物跨代继承/pact 换伙伴/awakened 不继承/knowledge-12 影响） | 跨代继承等 | 本卡真浏览器推进至第12月，未自然进入第二代（无死亡/继任触发），三世代链由 S-A 自然场景（5×120月）与 m7Persistence/m7CreaturePactPriority 单测覆盖 | UNVERIFIED（本卡未达；自动证据覆盖） |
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
- 未达项（4 自然破盾、5 玩家 pact、7 领域、8 觉醒、11 三世代）均因自然掷点分布/CDP 会话中断未在本卡直接触发，自动证据（smoke:m7 566/566、S-A..S-E 场景、单测/属性测试）已覆盖相应不变量；如实记 UNVERIFIED，不写通过行。
- 桌面 `computer_use` 因锁屏 NOT MET（capability，非产品缺陷），按 skill 保留历史待解锁补测。
- 本卡只读审查 + 真浏览器 QA：**APPROVE（functional PASS，带上述披露 caveat）**。审阅意见随 `kanban_complete` 提交；后台 `npm run check` 最终结果在收到后补记于本卡评论。
