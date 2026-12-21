# M7 reviewer 真浏览器补测报告（QA supplement）

- 日期：2026-12-20（HST）
- 卡：`t_97f3ae60`（PR #8 checkpoint FAIL recovery；reviewer 只读）
- 被测 worktree / 构建 head：`/Users/panyeung/Projects/ShinobiSim/.worktrees/t_c836f3f2` @ `4bf5ed14957b25df55679b7cda039898a4e21762`（开工 `git rev-parse HEAD` 实测一致）
- 构建与预览：`npx vite build --outDir <scratch>/dist-qa` → `npx vite preview --outDir <scratch>/dist-qa --host 127.0.0.1 --port 4199 --strictPort --bypass-lock`；`curl` HTTP 200 + `<title>忍者编年史</title>`。未覆盖 worktree 内 `dist/`，未改任何已跟踪文件。
- 浏览器：Brave 可执行文件 `playwright-core` 驱动、**headless**、Chromium 系；UA `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`。Node `v26.12.1` / darwin arm64。**非** Firefox / Safari / 触屏 / 读屏 / 离线证据，不声称覆盖。
- 存储分区：标准分区（seed `m7-campaign-1`，worldId `world_4a16646016ea`）；步骤 9 的导入用**全新 browser context**（隔离 localStorage + IndexedDB），导入前用**不同 seed** 的临时世界 `m7-fresh-partition-throwaway` / `world_6f5afabf3e62` 以避免同一 worldId 的 `SAVE_CONFLICT`。
- 世界跨度：起 `第 0 月 / 修订版 0` → 末 `第 30 月 / 修订版 40`；导出 sha256 `e344f70a5a80e78728293d42a1709568807b6ca9af1f4cb29a0fba004e4998c8`，字节 `3,690,416`，文件名 `world_4a16646016ea.json`。
- 所有操作**只经公开 UI / 公开导入控件**；未用 devtools 注入 IndexedDB/storage，未改规则/源码/测试/配置/文档，未提交/push。
- `stagedImportUsed=false`：步骤 8 走自然路线；步骤 9 导入的是本轮自己导出的存档（非仓库暂存包），属真实往返。

## 三态结论表

| 步骤 | 预期 | 实际（实测） | 结果 |
|---|---|---|---|
| 4 破盾 / G1 | 探索至 `open`，护盾 `完好→已破`，事件 `ruin_opened`/`realm_gate_opened` | 第 1 月 `cautious` 探索 6 次：第 4 次护盾破（掷点 1912 掉落遗物；第 4 次 `已开启/已破`），6/6；`遗迹开启：初刃石冢 的封印在 隐叶村 被 第1席位持有者 打破`；`灵界门扉开启：余烬之护 的门扉在 隐叶村 开启`；余烬之护 `状态：开放`。修订版 7 | **passed** |
| 5 玩家侧 offer/break pact | 玩家 UI 缔结 `spirit_covenant`，核对 cost/tithe/期限/BP，推进后账本 `consumption`、契约授予进 escalation；玩家毁约后授予下降、`pact_ended` | 公开表单选 `灵约` + 庇护者初刃石冢 + 第1聚落，玩家 `缔结契约`：契约 2 `每月什一税：材料 2`、`期限 第5→第17月（12月）`、`缔结来源：玩家`、`授予加成：400 BP`。推进到第 6 月账本 `consumption` 37 条；escalation 由 `1000 BP（文物 600 + 契约 400）` 降为 `600 BP（文物 600 + 契约 0）`。玩家 `毁约` → `契约结束：契约 2 结束：违约破裂（第 6 月）`。修订版 16 | **passed** |
| 7 灵界 enter/trial/trapped/leave | `enter_realm` 扣材料 4，推进见 `realm_trial_resolved`/`realm_trapped`，被困月 `leave_realm` 报 zh-CN `REALM_TRAPPED` 原因，退出后位置还原、计数清零 | 第 1 月进入余烬之护（访客第1席位持有者）；第 2 月试炼通过 1/3、第 3 月失败 1/3、第 4 月 `受困剩余：1 月`，离开按钮禁用且原因 `受困于灵界，暂时无法离开`，事件 `灵界受困：第1席位持有者 被困于 余烬之护：1 月`；受困清除后玩家 `离开灵界` → `离开灵界：第1席位持有者 离开 余烬之护（主动退出）`。修订版 13 | **passed** |
| 8 觉醒 /  bounded escalation | 推进至 `breakthrough_achieved`，可见路径/磨损/有效加成，`escalationTotalBP` 构成可读且 ≤ 2,800 | 第 30 月自然出现 `突破 1 · 第5席位持有者 · 兽魂共鸣`（`觉醒月份 第19月`、`磨损 11/60 月`、`有效加成 600 BP`）；`升级值构成` 两行：`第1席位 600/2200（awakened 0 + 文物 600 + 契约 0）`、`第5席位 600/2800（awakened 600 + 文物 0 + 契约 0）`，分项和=总计且分别 ≤ 2200/2800。规则行 `觉醒者 ≤2800 BP；其他角色 ≤2200 BP`。未用暂存导入 | **passed**（自然；见下方限制） |
| 9a 保存→刷新→重开 | revision/supernatural/hash 一致 | 第30月修订版40 保存→刷新→公开 `读取存档` 重开；导出 sha256 与字节完全一致（`e344f70a…8c8` / 3,690,416），存档含 schema 9 / engine 0.9.0 / 5 件文物 provenance | **passed** |
| 9b 导出→全新分区→真实文件导入→重开 | 在浏览器真实选文件，导出字节数/文件名/hash 记录；新分区无重复事件，supernatural provenance 与 hash 一致 | 点公开 `导出存档` 下载 `world_4a16646016ea.json`（3,690,416 B，sha 同上）→ 全新 browser context → 点 `导入存档` 后用 `m7-import-file` 文件控件**实际选择该文件** → 状态 `已导入 M7 世界，修订版 40。`；导入后 worldId/month/revision 一致，state 逐字节相同，事件 2119→2119 且无重复 sequence，5 件文物 provenance 各 ≥1 条；再导出 sha 一致 | **passed** |
| 11 同世界真三代 | 同一 worldId 连续 3 个不同受控角色 ID，真实继任并逐代截图 | 同世界（导入恢复 `world_4a16646016ea`）经公开「推进」从第 30 月逐段推进到**第 120 月**（13 段：42/54/66/78/90/102/114/115…120，逐段落盘）；每一段 `受控角色：第1席位持有者` **未变**，历史表中无 death/succession/control_transferred 事件；`data-testid` 扫描确认 M7 视图无 `sandbox`/`lifespan`/`succession`/`inherit`/`heir`/`resume` 控件，仅有 `m7-character-select`；无 console/pageError（0 条）。公开 UI 无法触发受控角色死亡与继任，因此无法得到 3 个不同受控角色世代 | **blocked**（详见步骤 11 专节） |

## 每步结构化细节

### 步骤 4（world `world_4a16646016ea`，第 1 月 / 修订版 7）
6 次 `cautious` 探索（掷点 9653 反噬 / 1912 遗物 / 5960 传说 / 第 4 次破盾 / 第 5、6 次续探）。护盾状态逐步 `完好 → 已破`，探索计数 `0/6 → 6/6`。领域页余烬之护 `状态：开放`，`门扉遗迹：初刃石冢`。

### 步骤 5（第 5→6 月 / 修订版 16）
- 契约：`契约 2`，`灵约（庇护者：初刃石冢）`，伙伴第1席位持有者，扣款第1聚落，什一税材料 2/月，期限 12 月，来源玩家，授予 400 BP。
- 账本：导出存档中 `consumption` 37 条；推进一步后 escalation `有效契约授予` 400→0。
- 毁约：`契约结束：契约 2 结束：违约破裂（第 6 月）`。

### 步骤 7（第 1→5 月 / 修订版 13）
- 进入前 `enter_realm` 可用（原因空）；进入后 `enter_realm` 禁用原因 `受控角色正在灵界中`；`访客：第1席位持有者`。
- 试炼进度 `0/3 → 1/3（通过）→ 1/3 失败 1/3`；第 4 月 `受困剩余：1 月`，离开禁用原因 `受困于灵界，暂时无法离开`。
- 受困清除后退出，`离开灵界（主动退出）`；退出后该领域访客复位、试炼计数归零，探索按钮恢复（受控角色不再在灵界）。

### 步骤 8（第 30 月 / 修订版 40）
自然路线：seed `m7-campaign-1` 新世界推进到 30 月，NPC 第5席位持有者觉醒（`兽魂共鸣`）。`wear 11/60`，加成效 600 BP；全世觉醒记录 1 条（上限 6）。escalation 两行构成均可读、分项和=总计、分别 ≤ 上限。

### 步骤 9（第 30 月 / 修订版 40）
- 导出文件名 `world_4a16646016ea.json`，3,690,416 字节，sha256 `e344f70a5a80e78728293d42a1709568807b6ca9af1f4cb29a0fba004e4998c8`。
- 新分区导入：`SAVE_CONFLICT` 首次出现于用相同 seed 建临时世界时（同 worldId 冲突）；改用不同 seed 的临时世界后导入成功。此为**测试分区准备方式**说明，非产品缺陷（导入的同 id 世界覆盖语义正确）。
- 导入后 provenance：`shinobi-m7:artifact-ward-mask`、`ash-crown`、`blade-of-first-clan`、`sealed-scroll-case`、`founder-seal` 各 1 条 provenance 记录。

## 桌面 / 390×844 / 键盘

- 截图对（每步桌面 + 390×844 各一张，共 14 张，见下方清单）：每对 `document.documentElement.scrollWidth == clientWidth`（桌面 1280/1280，移动 390/390），**无横向溢出**。
- 键盘焦点顺序（入口页 Tab 8 次）：`seed → create → months → choose-import → character-inspector → m3-seed → m3-world-id → m3-create`。
- 键盘焦点顺序（M7 视图 Tab 24 次）：`m7-advance-months → m7-advance → m7-save → m7-export → m7-import → m7-import-file → m7-export-output → m7-ruin-approach ×4 → m7-artifact-recipient ×3 → m7-artifact-gift → m7-artifact-recipient ×2 → m7-creature-approach ×4 → m7-creature-confront → m7-pact-break → m7-pact-kind`。超自然入口与 6 分区控件均可通过 Tab 到达。

## 截图清单（全部经 `vision_analyze` 目视确认是应用内容，非空白/锁屏/about:blank）

目录：`/Users/panyeung/Projects/ShinobiSim/artifacts/m7-qa-supplement-2026-12-20/screenshots/`

| 文件 | 视口 | 目视确认 |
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

说明：步骤 7 截图聚焦「灵界」分区顶部，被完整拍到的领域是列表靠前的条目；余烬之护的 `受困剩余：1 月` / 访客 / 试炼计数由同刻 DOM 结构化记录（`qa-report` 与上表）固定，截图目视确认的是「真实灵界面板且非空白」。

## 未覆盖 / 残留 / 缺陷

- 步骤 8 的自然觉醒记录属于 NPC 第5席位持有者，不是受控角色；**受控角色持 insight 文物或活跃 beast_bond 触发的 `breakthrough_achieved` 未单独走到**，记为未验证子项（不冒充自然门已全达）。
- 步骤 11 见下方专节；若结论为 blocked，则「同世界真实三代」仍为未达，不能用 S-A 5×120 月 generation 0、自动化场景报告或暂存导入替代。
- 本轮为 headless Chromium；桌面窗口（computer_use）、Firefox/Safari、真实触屏、读屏、离线均**未覆盖**，与 M6 既有披露一致，不声称已补。
- `tests/fixtures/m7-portable-archive.json` 暂存路线本轮**未使用**（`stagedImportUsed=false`）；步骤 9 的导入源是本轮真实导出的存档。
- 截图中的存档 JSON 在 UI 里为软换行/截断显示，`vision_analyze` 对位数的质疑来自截屏裁切；实际存档文件的 sha256/checksum 由脚本对完整文本计算并逐字节比对（见步骤 9）。

## 步骤 11 专节（同世界真实三代 — blocked）

- 方法：全新 context → 用公开 `导入存档` 控件把本轮真实导出的 `world_4a16646016ea.json` 恢复到第 30 月/修订版 40 → 用公开 `推进` 控件逐段推进（先 12 月段，末段 1 月），每段把 `受控角色`、历史死亡/继任事件写入 scratch JSON（逐段落盘，防超时丢证）。
- 逐段结果（受控角色全部相同）：月 42 / 54 / 66 / 78 / 90 / 102 / 114 / 115 / 116 / 117 / 118 / 119 / 120 → `受控角色：第1席位持有者`；每段死亡/继任/控制转移事件数 **0**。
- 能力扫描：`data-testid` 中 `sandbox` = `[]`、`succession/inherit/heir/resume` = `[]`、`character-select` = `['m7-character-select']`。即本 M7 构建没有 `lifespanScaleBp` 沙盒设置 UI，也没有「继承与控制」面板。
- 副作用：无 pageerror、无 console.error（0 条）。
- 结论：标准寿命下同世界推进到 120 月未发生受控角色死亡/继任，公开 UI 没有缩短寿命或安排继承人的控件，因此**三个不同受控角色世代无法经公开 UI 达成**，诚实记 `blocked`。**未**把 S-A 5×120 月 generation 0 自动化报告、任何场景报告或暂存导入包称作三世代证据；未发现产品缺陷（这是能力缺失/未达，不是断言失败）。
- 两次额外尝试及其真实错误（保留）：① 首次 `step11-driver.mts` 在第 120 月导出时 `page.waitForEvent('download')` 240 s 超时（世界事件量已很大），进程退出码 1；② `step11-lite.mts` 的 60 月单段 `waitForFunction` 300 s 超时，退出码 1。随后改为 12 月段 + 600 s 单段超时 + 逐段落盘 + 不导出，成功完成上述推进。这些是驱动层超时，不是产品 bug。
- 逐代字段（文物/pact/awakened/最大 escalation）因无继任事件发生而**不适用**，不伪造。

## 总体裁决

**PARTIAL**（非 FAIL）：本卡要求的步骤 4、5（玩家侧 offer/break）、7、8、9（真实导出→全新分区真实文件导入→重开）在真浏览器有实测通过记录；步骤 11 同世界真三代在公开 UI 下无法达成，记 `blocked` 并保留 13 段推进记录、能力扫描、截图与驱动超时原文。未发现产品缺陷需要另开 coder 修复卡；`stagedImportUsed=false`，`workspace head` 与要求一致且工作树干净。

## 证据文件

- 报告：`/Users/panyeung/Projects/ShinobiSim/artifacts/m7-qa-supplement-2026-12-20/qa-report.md`
- 截图：同目录 `screenshots/*.png`（18 张，9 组桌面 + 390×844）
- 导出副本：`export-world_4a16646016ea.json`、`logs/export-reimported-world_4a16646016ea.json`、`logs/export-step5-world_4a16646016ea.json`
- 结构化日志：scratch `qa-live.json`、`step11-lite.json`（逐段落盘）、`driver.stdout.log`、`step11-lite2.log`、`import-probe` 输出（SAVE_CONFLICT 诊断）
