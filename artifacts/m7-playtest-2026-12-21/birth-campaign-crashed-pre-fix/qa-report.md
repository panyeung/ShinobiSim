# M7-BIRTH-S3 reviewer 真浏览器 QA 报告（2026-12-21）

## 结论（先说结果）

**AC-29 / T-32 同世界三世代 campaign：BLOCKED（未通过）** —— 只在同一新世界走到第 1 代受控 + 第 1 次公开生育（第 2 代角色已出生），推进到**第 264 月**后浏览器 renderer 崩溃；随后用公开 `m7-load` 重新加载该已保存世界同样 renderer 崩溃（`Target crashed`）。因此**两次继任、3 个互异受控 characterId、第 2 次生育、终局导出均未能完成**，不得伪造。

**步骤 8 受控角色突破 / wear：UNVERIFIED** —— 在可达的第 0 月状态下，受控角色无可公开获取的路径前提（同省 creature 的 `goals=[]`，初代所在隐叶村遗迹只有 sealing 类文物，M7 公开 UI 无迁徙控件），且未推进到任何 `breakthrough_achieved`。

同时记录一个**产品缺陷候选**：M7 存档每次非同 HEAD 保存都会向 `m7Checkpoints` 写入一份**完整存档快照**（`src/persistence/m7Store.ts:395-408`），而引擎在 `advance` 内**逐月**调用 `store.save`（`src/workers/m7EngineService.ts` 推进循环）。本 QA 在 264 月时 Playwright profile 的 IndexedDB 达 **454 MB**，renderer 在推进与重载时崩溃，属于无上限检查点增长 / 缺少保留策略。

## 环境与真实性

| 项 | 实测值 |
|---|---|
| 构建 head | `584d9006e5549e106281b9ca56480199c6394579`（`git rev-parse HEAD`，分支 `wt/m7-birth-s1`） |
| 构建 | `npm run build` → exit 0，`✓ built in 369ms`（chunk >500 kB 警告，非阻塞） |
| 预览 | `npx vite preview --port 45991 --strictPort --bypass-lock`，`http://127.0.0.1:45991/` HTTP 200 |
| 真浏览器 | Playwright `chromium.launchPersistentContext(Brave, headless)`，实际 UA `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`；持久化 profile 保证 IndexedDB 跨调用存活 |
| 视口 | 桌面 1280×900；移动 390×844（`deviceScaleFactor=1`） |
| 种子 / 世界 | `m7-campaign-1`，`worldId=world_4a16646016ea`（公开 `m7-create` 全新创建，非导入） |
| 操作边界 | **全部经公开 UI**：`m7-seed`/`m7-create`/`m7-birth-template`/`m7-birth-location`/`m7-birth`/`m7-export`/`m7-save`/`m7-advance-months`/`m7-advance`/`m7-load`。未用 devtools 改 IndexedDB/state，未 staged import，未导入夹具，未改规则/源码/测试/配置/文档，未提交/push。 |

**驱动方式偏差（如实披露）**：原计划用 browser 工具的 CDP daemon；该会话在 12 月段推进时反复断连（`WebSocket closed: no close frame received or sent`，页面回到 `about:blank`），故改用同一台机器上的 Playwright 驱动真实 Brave HeadlessChrome。两者都是真浏览器公开 UI；UA 已按实测记录（159 而非此前 browser 工具的 158）。

## 逐步结果（三态，不留空）

### 步骤 1 — 建新世界：passed
- 新世界 `world_4a16646016ea`，seed `m7-campaign-1`，month 0 / revision 0。
- 初代受控 `character_9bcf416e130b`，显示名「第1席位持有者」，`templateId=shinobi-m3:character-holder-s1`，`birthMonthIndex=-264`，`status=living`，location `shinobi-m1:location-hidden-leaf`。
- 导出：`export-gen1-initial-m0-r0.json`，247,075 bytes，sha256 `cf34fdff…4f6969`。
- 截图（目视确认为真实应用内容，非空白/锁屏/about:blank）：`gen1-initial-top-desktop-1280x900.png`、`gen1-initial-top-mobile-390x844.png`（顶部可见世界摘要、受控角色、推进、子嗣控件；桌面可见「生育子嗣」按钮与两个下拉）。390×844 无横向溢出。

### 步骤 2 — 第 1 次公开生育：passed
- 公开控件选择 `m7-birth-template=shinobi-m1:character-ren`、`m7-birth-location=shinobi-m1:location-river-crossing`，点击 `m7-birth`。
- month 0 / revision 0 → 1；子代 `character_4bf247f05c87`（显示名「莲」），`birthMonthIndex=0`，living。
- `state.events` 含 `character_born` → `parentage_established` → `character_initialized`（template `shinobi-m1:character-ren`）；`parentage=[{childId: character_4bf247f05c87, biologicalParentIds:[character_9bcf416e130b], socialParentIds:[], establishedMonthIndex:0}]`。
- 导出：`export-gen1-after-birth-m0-r1.json`，252,611 bytes，sha256 `e83390c9…db974`；随后公开 `m7-save` 保存。
- 截图：`gen1-after-birth-top-desktop-1280x900.png`、`gen1-after-birth-top-mobile-390x844.png`。

### 步骤 3–6 — 两次继任 / 第 2 次生育 / 终局核验：blocked
- 用 `m7-advance-months` 选项 **12**（从未用 60 月段）连续推进 **22 段**：`0→12→24→…→252→264`，每段后公开 `m7-save`，逐段记 `logs/advance-segments.jsonl`（含 from/to month、revision、受控显示名、`m7-character-select` option value、耗时、UA）。
- 累计推进计算耗时 **4,887,726 ms**（约 81.5 分钟）；单段从 38.2 s 增至 382.7 s（存档体积增长导致）。
- 到 month 264 时受控仍为第 1 代 `character_9bcf416e130b`（显示名「第1席位持有者」，DOM option value 与状态一致）；**没有任何 `character_died` / `controlled_character_changed`**。
- 第 23 段（264→276）renderer 崩溃：`DRIVER_ERROR page.waitForFunction: Target crashed`（`logs/gen1-advance-runner.log`，02:36:29）。之后公开 `m7-load` 重新加载 `world_4a16646016ea` 也在 `waitView` 处 `Target crashed`。
- 因世界不可加载，无法截图/导出继任瞬间，无法执行第 2 次生育，无法核验 gen3 parentage —— 全部记为 **blocked**，不作推测。

### 步骤 7 — 逐代附加断点
| 世代 | 受控 characterId | 状态 | 文物 / pact / awakened |
|---|---|---|---|
| gen1 | `character_9bcf416e130b` | passed（第 0/1 月导出核验） | 4 件文物均 `holder=null`（在遗迹），受控无持有物 → decedent held none（截至可达月）；pacts `[]`；`awakened=[]`（`m7-campaign-1` 初代未觉醒）。knowledge-12 存在，遗迹/领域状态见导出。 |
| gen2 | 出生 `character_4bf247f05c87`（未成为受控） | unverified | 继任未发生，无死亡月可查；未成为受控故 pact/awakened 断点不适用。 |
| gen3 | 未出生 | unverified | — |

escalationTotalBP 三项构成：可达的 0/1 月快照中受控无文物、无 pact、未 awakened，故构成均为 0（≤2,200 / awakened ≤2,800）；更高月份未导出，不声称上限值。键盘可达性：桌面 Tab 抽检到 `m7-birth` 等新控件（经公开 UI 焦点序列确认）。

### 步骤 8 — 受控突破 / wear 60 / wear 120：unverified
- 第 0/1 月公开状态下：`state.supernatural.creatures[*].goals=[]`（无 `seek_pact`，故无 `beast_bond` 路径）；受控位于 `shinobi-m1:location-hidden-leaf`，同省遗迹 only `初刃石冢`（sealing 能力，非 insight）；insight 文物 `灰烬冠冕`/`封印卷宗匣` 分别在 `province-p5`/`province-p8`，M7 公开 UI 无迁徙控件，无法让受控前往。
- `awakened=[]`（初代），但推到第 264 月的世界不可导出，无法确认后续 NPC 是否占满 6 个终身名额。
- 未观察到任何 `breakthrough_achieved` / `breakthrough_weakened` / `breakthrough_ended`，故 wear 0/60/120 全部 **unverified**，不借用 NPC 突破或 S-A 场景结果。

## 关键证据与缺陷线索

- `logs/advance-segments.jsonl`：22 段逐段 month/revision/受控/耗时/UA（所有 option value 均为 `character_9bcf416e130b`）。
- `logs/gen1-advance-runner.log`：完整驱动日志，含 02:36:29 的 `Target crashed` 与随后 `open` 失败记录。
- `logs/exports.jsonl`：两次公开导出的文件名、字节、sha256。
- `logs/environment.json`：UA / head / seed / 引擎 / app URL。
- 产品缺陷候选定位：`src/persistence/m7Store.ts:395-408`（每次非同 HEAD 保存写完整快照到 `m7Checkpoints`，无裁剪）；`src/workers/m7EngineService.ts` 推进循环逐月 `store.save`；实测 IndexedDB 454 MB 后 renderer 崩溃。建议开 coder 卡做检查点保留策略 + 属性测试，本 reviewer 卡只读不改。

## 未验证 / 残留风险

- AC-29 三世代、两次继任、第 3 代 characterId、终局 parentage：**blocked（世界不可加载）**。
- 步骤 8 全部：**unverified（无公开可达路径前提 / 世界不可导出）**。
- 真实性边界：headless Chromium（Brave 159）单引擎；未做 Firefox/Safari/真实触屏；`computer_use` 桌面窗口未使用（无锁屏问题需要绕过，主证据为浏览器工具/Playwright 截图）。
- 全程未提交、未改受跟踪文件；只写仓库外证据目录。
