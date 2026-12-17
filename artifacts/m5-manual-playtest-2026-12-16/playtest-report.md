# M5 浏览器手动试玩记录（真实 UI，headed Chrome）— F1 修复复测（F4 截图取景刷新）

日期：2026-12-16 HST（复测日志时间 2026-12-17T04:24–04:25Z）。
类型：**真实 Chrome for Testing headed 浏览器复测**，只通过 M5 界面控件操作；不是引擎 harness，也不是人工/总监接受结论。
驱动脚本：`playtest.mts`（本目录）；日志 `playtest-steps.jsonl`；摘要 `playtest-summary.json`；20 张截图（10 个步骤 × desktop 1280×900 + mobile 390×844）。

基线：原试玩在 `wt/t_c7eecd41` HEAD `327b2dc` 上发现 F1（第 16 月受控角色死亡后进入观察者模式，无继承人）。F1 修复分支 `wt/t_f25d9303`（基线 `327b2dc` + F1 改动）完成修复复测后，本次 F4 截图取景刷新在分支 `wt/t_c1dd7c72`（基线 `ea645d1`；提交见交接元数据）上 `npm run build`，经 `vite preview`（`http://127.0.0.1:4183/`；4173 被旧进程占用）提供页面，使用主机现有 Chrome for Testing 158.0.8127.88（macOS arm64，`CHROME_PATH=/Users/panyeung/.hermes/tools/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`）以 headed 模式重跑。

## 1. 结果总览（修复后真实复测）

| 项目 | 结果 |
|---|---|
| 世界创建 | 种子 `m5-campaign-1`，职业 `学者`，worldId `world_be595bbdd948`，第 0 月 / rev 0 |
| 内容清单 | 在世具名角色 72、家族 4、定居点 6、血脉 4、技术 15、初始职业 4 |
| 训练 | 体术训练到 105 点（第 3 月完成，事件「训练开始 / 技能进展 / 活动完成」） |
| 教学 | 第 4 月以教师身份开始教 UI 候选中选出的 **马遥**（`character_598e37c5b4e2`，体术），第 5 月完成；面板「师徒关系 教授：马遥 / 已教授：马遥」、关系「与 马遥：信任 50、义务 25」；第 5 月角色面板已显示「继承顺位：1. 马遥（弟子，首选继承人）」 |
| 旅行 | 第 0 月 开始前往 河畔渡口，第 2 月到达 |
| 避免冲突 / 切磋战斗 | 第 5 月避免与 许宁 冲突；第 5 月提交切磋战斗结算 9 条事件（含受控者躯干受伤） |
| 契约 | 仍为「当前没有可接受的契约。」——纯 UI 无创建/接受契约控件（F3 未修复，属 out of scope） |
| 历史视图 | 修复前档案 904 条；修复后受控死亡后档案 1,078 条，分页正常；人物传记 白羽 加载 12 条档案事件 |
| 保存/刷新/重开 | 第 5 月保存 rev 10 → 刷新 → 入口预填 worldId → 重开得到 第 5 月 / rev 10 / 第1席位持有者，一致 |
| 沙盒设置 | 第 5 月 lifespanScaleBp 10000 → 2500：标注「非标准：已改动寿命缩放，标准规则未被改写」，审计记录写入 |
| 继承顺位（死亡前） | `m5-successor-ranking` = 「继承顺位：1. 马遥（弟子，首选继承人）」；`m5-character-content` 含「弟子」层级标签与「首选继承人」 |
| 死亡与继承 | 第 6 月推进 1 个月即暂停：`CONTROLLED_CHARACTER_DIED`，已完成 1/1 月（`cmd_6944d84749c0`）；受控角色 第1席位持有者 去世（年迈）；事件 `#1070 角色死亡` 后 `#1071 受控角色变更 · 控制角色变更：第1席位持有者 → 马遥`；**新受控角色 = 马遥**（无刷新、无导入、无 `create_birth`） |
| 继承后状态 | `m5-summary-controlled`、`m5-character-name` 均为 马遥；`m5-successor-ranking` 更新为「暂无合格继承人：在世后代、血亲、社会子女与已完成教学的弟子中无人可继承。」；修订版保存为 rev 13 |
| 继承人行动 | 马遥 执行「训练 体术」→ 状态「成功：已开始训练：体术。」，活动「训练 体术剩余 1/1 个月，进度 0」；总结仍为 马遥 / 第 6 月 / rev 13 |
| 响应式 | 10 个步骤在 1280×900 与 390×844 均无水平溢出；`errors=[]`，0 pageerror / console.error |
| 截图取景 | 03/04/05 分别在截图前滚动到 `m5-teach-mode`、`m5-fight-reason` 底部、`m5-history-biography`（桌面/移动均显示教学+家族、战斗控件、`人物：白羽`）；08/09/10 维持 F1 复测取景（`m5-successor-ranking`、`m5-events` 顶部、`m5-character-activity`） |
| 继承证据截图（已滚动定位） | 08 滚动到 `m5-successor-ranking`：桌面/移动画面均显示「继承与控制」与「继承顺位：1. 马遥（弟子，首选继承人）」；09 滚动到 `m5-events` 顶部：显示 `#1070 角色死亡 · 第1席位持有者` 与 `#1071 受控角色变更 · 控制角色变更：第1席位持有者 → 马遥`；10 滚动到 `m5-character-activity`：显示「当前活动 训练 体术 剩余 1/1 个月，进度 0」 |

## 2. F1 根因与修复

- **根因（Step 0 复现，基线 327b2dc）**：分类为 **(b) 同期死亡重叠 + 引擎/界面缺陷**。原默认教学候选人 苏晴（`character_1f4c426d57e8`）在第 6 月完成教学，但缩寿设置后第 7 月即死亡；受控角色第 16 月死亡时唯一弟子已故、无父母/子女/血亲，`selectPoliticsSuccessionHeir` 返回 null → `controlled_character_changed {previousCharacterId: character_3686696e884b, nextCharacterId: null, reason:'succession'}`，状态进入观察者模式。此外基线中 `applyDeath` 会静默清空战斗死亡时的 focus/controlled；月度路径先发 `legacy_focus_changed` 后发 `controlled_character_changed`；角色面板/检查器只暴露并显示 `children`，界面看不到在世弟子为继承人；纯 UI 无出生入口。
- **修复（本卡）**：复用冻结 M2/M3 排序 `selectPoliticsSuccessionHeir`（descendant > blood > social > disciple；新增 `rankPoliticsSuccessionHeirs` 有序候选导出）；月度与战斗死亡路径统一在死亡级联中确定继承人并在同一提交月份同步 `politics.controlledCharacterId` 与 focus；`controlled_character_changed` 在 `character_died` 之后、`legacy_focus_changed` 之前恰好一次；无继承人时 `nextCharacterId: null` + focus reason `no_eligible_heir`；`character_inspector.succession.successors` 给出含弟子的排序候选与 `wouldInherit`；「继承与控制」面板新增 `m5-successor-ranking` 行（层级标签 后代/血亲/社会子女/弟子、首选继承人与明确无继承人原因）。未添加出生控件、未改寿命/死亡/教学/内容规则。
- **真实运行说明**：默认第一候选人苏晴在缩寿后会于受控死亡前去世；本轮在正常 UI 教学中从候选列表选择 **马遥**（界面显示「马遥（在世）」），该弟子在受控死亡时仍存活并真实继承——未伪造状态、未导入 staged 存档、未调用 `create_birth`。第 5 月同日已记录马遥受伤（躯干）但存活。

## 3. F2 / F3 现状（out of scope，未修复）

### F2（可用性/性能）界面逐月推进成本仍随档案增长
本次单次 UI「推进 1 个月」实测墙钟（含界面刷新与落盘）：

| 推进到的月份 | 本次耗时 |
|---|---|
| 第 1 月 | 1.7 s |
| 第 2 月 | 3.0 s |
| 第 3 月 | 4.4 s |
| 第 4 月 | 6.2 s |
| 第 5 月 | 7.5 s |
| 第 6 月（死亡暂停） | 9.4 s |

与原试玩（第 1 月 1.5 s、第 2 月 2.8 s、第 3 月 4.1 s、第 5 月 7.2 s、第 15 月 17.4 s）同量级且趋势不变：`M5EngineService.advanceNow` 每月仍执行完整状态 + 全历史落盘。F2 未修复；标准寿命三代手动战役仍受此类耗时影响（本卡仅记录，不修）。

### F3（观察）纯 UI 契约仍不可用
列表仍为「当前没有可接受的契约。」；M5 UI 仍无创建契约控件，M5-AC-13 仍只能经导入 staged 存档验证。本卡未修复，属 out of scope。

## 4. 截图清单（20 张）

- `world_be595bbdd948-01-fresh-world-{desktop,mobile-390x844}.png`
- `world_be595bbdd948-02-training-{desktop,mobile-390x844}.png`
- `world_be595bbdd948-03-teaching-relationships-clan-{desktop,mobile-390x844}.png`（截图前滚动到 `m5-teach-mode` 上方：显示教学控件与「家族与领导权」）
- `world_be595bbdd948-04-combat-{desktop,mobile-390x844}.png`（截图前滚动到 `m5-fight-reason` 底部：显示战斗面板控件）
- `world_be595bbdd948-05-history-biography-{desktop,mobile-390x844}.png`（截图前滚动到 `m5-history-biography`：显示「人物：白羽」）
- `world_be595bbdd948-06-save-reload-reopen-{desktop,mobile-390x844}.png`
- `world_be595bbdd948-07-sandbox-settings-{desktop,mobile-390x844}.png`
- `world_be595bbdd948-08-succession-ranking-before-death-{desktop,mobile-390x844}.png`（截图前滚动到 `m5-successor-ranking`）
- `world_be595bbdd948-09-death-succession-{desktop,mobile-390x844}.png`（截图前滚动到 `m5-events` 顶部）
- `world_be595bbdd948-10-heir-action-after-succession-{desktop,mobile-390x844}.png`（截图前滚动到 `m5-character-activity`）

## 5. 未验证 / 限制

- 缩寿沙盒仅验证了第 1 次继承（第 1 代 → 弟子马遥）；新受控角色马遥当前无合格继承人（继承顺位显示暂无合格继承人）。未在该次运行中继续到第 2、3 代。
- 标准寿命（10000）三代战役未在本次浏览器复测中重跑；沿用已提交的真实引擎 harness 证据（`artifacts/m5-playtest-2026-12-16/campaign-m5-campaign-{1,2,3}.json`，每种子 3 次继承）——本次未重跑该 harness。
- 移动端为 390×844 视口切换（同一桌面 Chrome），未测物理触屏、移动 UA、非 Chromium。
- 契约创建/接受、导入/导出未在本次纯 UI 流程中覆盖（F3）；敌对战斗模式未覆盖。
- 每步耗时为单次观测，没有重复取样（F2 仅作现状记录）。
