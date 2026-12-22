# M7-BIRTH-S3-RERUN reviewer 真浏览器 QA 报告（2026-12-22）

任务 `t_c595d4b5`；只读 reviewer；证据目录 `/Users/panyeung/Projects/ShinobiSim/artifacts/m7-qa-birth-rerun-2026-12-21/`。
依据 architect 裁定 `t_4aabcb6d` 评论 #428（RULING B / D40）。上游：S1 `584d900` → S1b 检查点裁剪修复 `d1d55db`。

## 结论（三态）

| 项 | 结论 |
|---|---|
| AC-29 / T-32 同世界三世代 campaign（两次继任、3 个互异受控 characterId） | **PASSED** |
| 第 1 次生育 / 第 2 次生育（公开 UI） | **PASSED** |
| 检查点修复回归（不再 renderer crash / 存储有界） | **PASSED（有观测证据）** |
| 逐代文物 / pact / awakened / escalation（公开可达范围） | **PASSED / N-A（逐项见 §4）** |
| 步骤 8 受控角色突破 / wear 60 / wear 120 | **UNVERIFIED-BLOCKED：该种子经公开 UI 无可达前提**（证据见 §5） |
| 继任/终局公开导出（sha256） | **BLOCKED：产品 EXPORT_TOO_LARGE（>8 MiB）**，非伪造、非跳过；早期导出成功 |

## 1 环境与边界（实测）

- 构建头：`git rev-parse HEAD` = `d1d55dbdc6fefe318020c62f3ee3a82331d79b09`，分支 `wt/m7-birth-fix`；开工与收尾 `git status --porcelain --untracked-files=all` 均为**空**。
- `npm run build` exit 0，`✓ built in 363ms`（仅 chunk >500 kB 警告）；`npx vite preview --port 46011 --strictPort --bypass-lock`；`curl` HTTP 200。
- 浏览器：Playwright `chromium.launchPersistentContext` 驱动本机 Brave 可执行文件；UA `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`（同引擎 HeadlessChrome）。采用 Playwright 而非旧 CDP daemon，因历史卡已记录 CDP `WebSocket closed` / `about:blank` 断连。
- 视口：桌面 **1280×900**、移动 **390×844**（deviceScaleFactor 1）。**全部 26 张 PNG 均经 `vision_analyze` 逐张目视确认**为真实应用内容（非锁屏/空白/about:blank）。390×844 页面级无横向溢出（`scrollW == clientW == 390`，逐张目视一致）；唯一例外是角色检查器的历史表本身按设计可横向滚动（提示文案「聚焦后可使用左右方向键横向滚动」），长事件文本在 390px 裁切需表内滚动，属预期行为而非布局缺陷（`gen1-succession-character-mobile-390x844.png`、`gen2-succession-character-mobile-390x844.png`）。
- 种子 `m7-campaign-1` 固定；全新持久化分区 + 公开 `m7-create` 创建世界 `world_4a16646016ea`（worldId 由种子确定性派生，故与历史同 ID；初始导出 sha256 与历史全新开局一致 `cf34fdff…4f6969`，证明未复用旧存档/未导入夹具）。
- 操作边界：**全部经公开 UI**：`m7-create`/`m7-load`/`m7-save`/`m7-export`/`m7-advance-months`(12)/`m7-advance`/`m7-birth`/`m7-character-select` 及各 section 的选择器与按钮。未用 devtools 改 IndexedDB/state，未 staged import，未导入夹具，未改规则/源码/测试/配置/文档，未提交/push。driver 脚本只在仓库外 scratch。
- 推进严格只用 `m7-advance-months` 选项 **12**（未用 60）；全程同一世界、同一种子、同一构建头。

## 2 AC-29 / T-32 三世代记录表

| 世代 | 受控 characterId（DOM `m7-character-select` option value） | 显示名 / templateId / birthMonthIndex | 成为受控方式 | 前任死亡月 / cause | 本代 escalationTotalBP 及三项构成 | 文物 | pact | awakened 不继承 | 截图 |
|---|---|---|---|---|---|---|---|---|---|
| gen1 | `character_9bcf416e130b` | 第1席位持有者 / `shinobi-m3:character-holder-s1` / -264 | 初始受控（`m7-create` 后 `politics.controlledCharacterId`，见 `export-gen1-initial-m0-r0.json`） | — | 0 BP / 2200（awakened 0 + 文物 0 + 有效契约 0） | 无持有文物（4 件全在遗迹，见初始导出） | 无活跃契约 | gen1 不在 awakened 名单 | `gen1-initial-top-desktop-1280x900.png`、`gen1-initial-top-mobile-390x844.png` |
| gen2 | `character_4bf247f05c87` | 莲 / `shinobi-m1:character-ren` / 0 | 第 1 次继任，月 **697**；公开历史 seq `93566`「受控角色变更：第1席位持有者 → 莲」；家族首领 seq `93567`「（继任）」；次月公开导出因 EXPORT_TOO_LARGE 不可得，eventId 原文未取到 | 697 / 年迈（`character_died` seq `93565`） | 0 BP / 2200（0+0+0，见 `logs/probe-gen1-succession.txt`） | 前代死亡月无文物可继承（探针：4 件全由遗迹持有） | 死亡时「当前没有活跃契约」；`pact_ended` 于 147–689 多段出现（仅历史类型，无 payload，因导出上限） | gen2 不在 awakened 名单（6 条均 NPC） | `gen1-succession-desktop-1280x900.png`、`gen1-succession-mobile-390x844.png`、`gen1-succession-character-*.png` |
| gen3 | `character_a2e6ba543e07` | 樱 / `shinobi-m1:character-sakura`（公开出生控件选定）/ 697 | 第 2 次继任，月 **868**；公开历史 seq `95712`「受控角色变更：莲 → 樱」；家族首领 seq `95713`（继任）；国君 seq `95717` 莲→樱 | 868 / 年迈（`character_died` seq `95711`） | 0 BP / 2200（0+0+0，见 `logs/probe-terminal-summary.json`） | 前代死亡月无文物可继承（终局探针：4 件全由遗迹持有） | 死亡时「当前没有活跃契约」 | gen3 不在 awakened 名单 | `gen2-succession-desktop-1280x900.png`、`gen2-succession-mobile-390x844.png`、`gen2-succession-character-*.png` |

三个 characterId 互异，`m7-character-select` DOM option value 已逐代交叉核对：697 月 `character_4bf247f05c87`、868 月 `character_a2e6ba543e07`（`logs/successions.jsonl`、`logs/probe-*.txt`）。
`parentage`：gen1→gen2 见 `export-gen1-after-birth-m0-r1.json`（`parentage` 中 biological parent `character_9bcf416e130b`）；gen2→gen3 见 697 月公开历史 seq `93579`「亲属关系建立」+ `93578`「角色诞生：樱 出生」+ `93580`「角色初始化」。该 revision 因 8 MiB 导出上限无法取得原始 payload，已如实披露。

### 生育（公开 UI）
- 第 1 次：月 0，模板 `shinobi-m1:character-ren`，地点 `shinobi-m1:location-river-crossing`，revision 0→1；子代 `character_4bf247f05c87`（莲，birthMonthIndex 0）。`export-gen1-after-birth-m0-r1.json` 252,611 bytes，sha256 `e83390c9…db974`。事件序列 `character_born` → `parentage_established` → `character_initialized`。
- 第 2 次：月 697，模板 `shinobi-m1:character-sakura`，地点 `shinobi-m1:location-hidden-leaf`（模板默认），revision 698→699；子代 `character_a2e6ba543e07`（樱）。公开历史 seq `93578/93579/93580`；导出因 EXPORT_TOO_LARGE 不可得。

## 3 推进与存储（修复回归观测）

- 共 **72** 段 12 月推进（含 2 段因继任中断），从月 0 到 868；累计计算 **37,012,536 ms ≈ 10.28 h**；单段最短 38,315 ms、最长 762,505 ms、均值 514,063 ms。**逐段 month/revision/controlledId/耗时**见 `logs/advance-segments.jsonl`；每 6 段显式 `m7-save`（引擎本身逐月 save），防止中断丢状态。
- 旧头 `584d900` 在月 264 因 `m7Checkpoints` 无上限膨胀到 **454 MB** 触发 `Target crashed`；本次新头 `d1d55db` 跨过同一月数**零崩溃**，存储观测（`logs/storage.jsonl`）：
  - 月 0：54,541 B → 月 ~68：4,582,590 → 月 159：8,697,952 → 月 303：15,023,813 → 月 533：23,482,698 → 月 665：26,274,672 → 月 793（峰值）：**27,293,375 B** → 月 868：**25,912,650 B**（开始下降）。
> **历史原文（M7-MAINT-F2 已更正，不再作为当前结论）：** 结论：修复生效，检查点保留上限把存储压在 ~27 MB（旧头的 1/17），并在后期随滚动事件窗口出现回落；`performance.memory.usedJSHeapSize` 全程 ~17–18 MB，无失控增长。

> **更正（M7-MAINT-F2）：** `logs/storage.jsonl` 的 18 个已记录样本中，`performance.memory.usedJSHeapSize` 的观测范围为 **17,056,953–25,696,888 B**；最小值位于 `segment-12`，最大值位于末条 `capture-final-escalation`。原“全程 ~17–18 MB，无失控增长”的描述不准确，本更正取代该描述。上述范围仅为本次 campaign 的离散样本最小值与最大值，不代表采样间隔内的连续内存范围，单次 campaign 不证明 JS 堆或存储在无限期运行中永久有界。IndexedDB 存储的已记录样本峰值为 **27,293,375 B**，月 868 的 `segment-72` 样本为 **25,912,650 B**；这些是存储观测，不是 JS 堆值，也不是产品容量上限。检查点修复的既有回归结论保留（旧头月 264 崩溃、本次新头跨 868 月零 renderer crash；另有 `tests/persistence/m7Persistence.test.ts` 的 `[M7-P-02]` 属性测试覆盖最新三个检查点的裁剪、交错保存及恢复），但不据此推导永久内存界限。原始日志未改写。
- 单次推进耗时从 38 s 增长到 ~763 s 后**趋稳**（末 12 段稳定在 745–763 s），未再现旧头「单段 382 s 后崩溃」的无限增长曲线。

## 4 逐代附加断点（三态）

| 断点 | gen1 | gen2 | gen3 |
|---|---|---|---|
| watched artifactId 死亡月 inherited/lost + holder/provenance | **N-A**：初代无持有文物（初始导出 4 件 holder 均为遗迹，provenance 末条「无 → 遗迹」） | **N-A**：死亡月 4 件仍全由遗迹持有，无可继承/丢失（697 月探针） | **N-A**：同上（868 月终局探针） |
| pact：`pact_ended(partner_died)` / 新代公开 offer_pact | 月 697 无活跃契约；`pact_ended` 在 147–689 多段出现（仅历史类型）；无可供归因的 payload | 月 868 无活跃契约；继承期未缔结新契约 | 终局「当前没有活跃契约」；未成功缔结新契约 |
| awakened 不继承 | gen1 无觉醒记录 | 6 条觉醒记录全部属于 NPC（第5席位持有者/奚远/韦雪/施远/萧然/韩松），gen2 `character_4bf247f05c87` 无记录 | gen3 `character_a2e6ba543e07` 无记录（终局探针「是否觉醒者：否」） |
| knowledge-12 | **N-A**：公开 UI 无可观察入口 | N-A | N-A |
| 遗迹 depleted/collapsed、领域状态 | 4 遗迹均「未被发现 / 封印完好 / 探索 0/6 / 侵蚀 0/120」；4 灵界门扉均「封闭」 | 同（697 月探针） | 同（868 月终局探针） |
| escalationTotalBP 三项构成 | 0 / 2200（0+0+0） | 0 / 2200（0+0+0） | 0 / 2200（0+0+0） |
| 桌面 + 移动截图 | 已留 | 已留 | 已留 |
| 键盘可达性 | — | `Tab` 10 次聚焦 `m7-birth`（`logs/keyboard.jsonl`，`keyboard-m7-birth-focused-*.png`） | — |

## 5 步骤 8：受控角色突破 / wear 60 / wear 120

**结论：UNVERIFIED / BLOCKED（该种子经公开 UI 无可达前提）**，不借用 NPC 突破、不 staged import、不换种子。

- 公开 `m7-breakthroughs` 面板（`final-breakthrough-desktop-1280x900.png` / `final-breakthrough-mobile-390x844.png`、`logs/probe-terminal-summary.json`）显示：全世 **6 条**觉醒记录，全是 NPC：
  - 突破1 第5席位持有者·兽魂共鸣：觉醒第 29 月，磨损 **120/60 月**，有效 0 BP，第 149 月「寿终衰减」结束；
  - 突破2 奚远·禁忌洞见：第 36 月，120/60，0 BP，第 156 月结束；
  - 突破3 韦雪：第 42 月 → 第 162 月；突破4 施远：第 46 月 → 第 166 月；突破5 萧然：第 53 月 → 第 173 月；突破6 韩松：第 80 月 → 第 200 月（全部 wear 120/60，0 BP，aged）。
  - 这证明 **wear 60→加成 0、wear 120→ended(aged)** 的机制在引擎中确实运行，但**全部落在 NPC 身上**，不能冒充受控角色证据。
- 规则明示「每角色终身 1 次觉醒、**全世最多 6 条**觉醒记录；觉醒者 ≤2800 BP，其他 ≤2200 BP」。6 条已被 NPC 在第 80 月前占满 → 受控 gen2/gen3 即使后续取得前提也无名额。
- 受控角色公开状态（终局探针 character pane）：樱「持有文物：**无**；是否觉醒者：**否**；是否灵界访客：**否**；是否契约伙伴：**否**」。4 件文物（含 2 件 `洞见` 能力：`灰烬王冠`/`封印卷轴匣`）全程 holder 均为遗迹（provenance 末条「无 → 遗迹」），且「受控角色未持有该完整文物」「赠予对象没有可选对象」，公开 `transfer_artifact` 不可达；`beast_bond` 类 pact 公开面板显示「庇护者当前不可缔结契约」，终局「当前没有活跃契约」。
- 因此受控角色 `breakthrough_achieved`（`payload.characterId === controlledCharacterId`）在 seed `m7-campaign-1` 下经公开命令**无可达路径**，wear 0/60/120 的受控断点无法观测。已尝试月数 0→868（全程推进 + 每代公开 UI 查询），证据同上。

## 6 公开导出上限（残留缺口，非本卡缺陷）

- 月 697 首次继任、月 697 第 2 次生育、月 868 第 2 次继任及终局，公开 `m7-export` 均返回原文：**`导出 M7 世界失败：导出内容超过大小上限（EXPORT_TOO_LARGE）`**（红色横幅见 `gen1-succession-*.png`、`gen2-succession-desktop-1280x900.png`；记录见 `logs/export-failures.jsonl`、`logs/export-rejections.jsonl`）。
- 因此三次继任/终局**没有 sha256 导出存档**；`logs/successions.jsonl` 的 `exportRejected:true`、`export:null` 是如实记录，不是遗漏。早期两份导出成功：`export-gen1-initial-m0-r0.json`（247,075 B，sha256 `cf34fdff…4f6969`）、`export-gen1-after-birth-m0-r1.json`（252,611 B，sha256 `e83390c9…db974`）。
- 这是产品既有 8 MiB 上限（`src/persistence/archive.ts:30` `MAX_ARCHIVE_BYTES = 8 * 1024 * 1024`，由 `src/persistence/m7Archive.ts:1666-1671` `serializeM7PortableArchive` 抛出 `EXPORT_TOO_LARGE`），本卡只读、不修。S4 证据同步时应保留此缺口原文。

## 7 证据文件

- 主报告：`qa-report.md`；校验清单：`sha256.txt`（`shasum -a 256 -c sha256.txt` 自检通过）。
- 导出：`export-gen1-initial-m0-r0.json`、`export-gen1-after-birth-m0-r1.json`；后期导出拒绝记录在 logs。
- 截图（**26 张**，均目视确认）：`gen1-initial-top-*`、`gen1-after-birth-after-birth-*`、`gen1-succession-*`、`gen1-succession-character-*`、`gen2-after-birth-after-birth-*`、`gen2-succession-*`、`gen2-succession-character-*`、`final-breakthrough-*`、`final-escalation-*`、`export-gen1-succession-status-*`、`export-rejection-status-*`、`export-terminal-final-status-*`、`keyboard-m7-birth-focused-*`。
- 日志：`logs/advance-segments.jsonl`（72 段）、`logs/notable-events.jsonl`、`logs/storage.jsonl`、`logs/successions.jsonl`、`logs/exports.jsonl`、`logs/export-failures.jsonl`、`logs/export-rejections.jsonl`、`logs/keyboard.jsonl`、`logs/probe-gen1-succession.txt`、`logs/probe-gen2-after-birth.txt`、`logs/probe-gen2-birth-ui-probe.json`、`logs/probe-terminal.txt`、`logs/probe-terminal-summary.json`、`logs/gen1-advance-runner.log`、`logs/gen2-advance-runner.log`、`logs/advance-batches.log`、`logs/init-run.log`、`logs/birth-gen2-run.log`。
- 全程未改仓库受跟踪文件；`dist/` 由 `npm run build` 生成但 `.gitignore` 忽略，开工/收尾 `git status` 均为空。
