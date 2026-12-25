# M8 独立 reviewer QA 报告（M8-AC-16 / M8-T-25 / M8-T-32 / M8-AC-17）

> 本文件为将来 `docs/M8_QA_REPORT.md` 的正文草稿（C11b 逐字复制）。完整逐步记录见 [M8_PLAYTEST.md](M8_PLAYTEST.md)，原始断言/截图/目视结论见 [qa-report.md](../artifacts/m8-playtest-2026-12-23/qa-report.md)。

## 结论摘要

- **功能门（G1 分支隔离、G2 快照/分支上限、G3 Legends + 分享往返）与月 868 规模闭环：MET**。14 步中步骤 1–12 与 14 MET、步骤 13 `not applicable（无 floor>1 样本）`；64/64 真实浏览器断言 PASS，`pageErrors=0`，外部网络请求 `0`，39 张独立捕获 PNG（目录内 47 个 PNG 文件，8 张月 868 截图复制到 `scale-868/`）全部 `vision_analyze` 目视核对。
- **阻塞缺陷 D1（HIGH）**：M8 时间线「最近事件（历史记录）」中几乎所有常规月结事件被本地化为 `未知事件`（`src/app/m8Localization.ts:384-390` 截断冻结 M1–M6 事件类型委托链）。功能与存档不受影响，但 zh-CN 事件叙事不可读；需要 coder 修复 + 独立复审后才可视为完整通过。（已闭环：见下 `D1 修复闭环（补测，2026-12-24）`）
- 严格口径：浏览器 QA 路径全绿，但**不因本卡宣称整个 M8 里程碑可合并**；按 v3 闸门仍需 `gate:merge GATE GREEN`、architect PASS、master-reviewer GO/CONCERNS，且 D1 需单独修复闭环。

## 构建与运行环境

| 项 | 值 |
|---|---|
| 构建 HEAD | `67179354c2f07cd48162f8219ba34740678862a9`（`6717935`），受跟踪文件 `git status --short` 空 |
| 构建/预览 | `npm run build` PASS（`dist/assets/index-DU6JQThl.js`）；`npx vite preview --host 127.0.0.1 --port 4196 --strictPort --bypass-lock` |
| 引擎/UA | Brave Chromium-family headless，`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`（Playwright-core 1.65.1 CDP） |
| 存储分区 | 4 个互不相交全新 `browser.newContext()`；真实 UI 文件输入与下载，`stagedImportUsed=false` |
| 种子 / 主世界 | `m8-campaign-1` / `world_7675bb5e97d2` |

## 逐项判定（MET / NOT MET / UNVERIFIED / N/A）

| ID | 验收项 | 判定 | 证据 |
|---|---|---|---|
| 步骤 1 | 0/5/10/15/20 年菜单、逐月进度、取消无残留、重建 60 月 | **MET** | [菜单](../artifacts/m8-playtest-2026-12-23/m8-campaign-1-01-menu-desktop.png)、[进度](../artifacts/m8-playtest-2026-12-23/m8-campaign-1-01-progress-desktop.png)、[取消](../artifacts/m8-playtest-2026-12-23/m8-campaign-1-01-cancelled-desktop.png) |
| 步骤 2 | 起始月 60、唯一 `historical_start_selected`、再次禁用 zh-CN 原因 | **MET** | [选角](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-02-start-character-selected-desktop.png) |
| 步骤 3 | 推进 3 月、选择保持禁用、Legends 入口可见 | **MET** | [推进](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-03-advance-3-desktop.png) |
| 步骤 4 | 4 快照上限、第 5 拒 `SNAPSHOT_LIMIT`、删 1 | **MET** | [上限](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-04-snapshot-limit-desktop.png) |
| 步骤 5 | 恢复快照为新分支，月/revision/哈希回快照值 | **MET** | [恢复](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-05-snapshot-restored-desktop.png) |
| 步骤 6 | G1 分支隔离（派生推进、主线不变、历史分离） | **MET**（事件文案见 D1） | [派生](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-06-branch-rollback-advanced-desktop.png)、[主线不变](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-06-branch-main-unchanged-desktop.png) |
| 步骤 7 | 分支上限、改名、删叶、中间分支拒删 | **MET** | [上限](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-07-branch-limit-desktop.png)、[中间拒删](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-07-middle-branch-delete-rejected-desktop.png) |
| 步骤 8 | G3 Legends 6 类、无历史缺口、列表/详情/翻页/Tab | **MET**（小世界 event=47 无 `truncated`，由步骤 11 覆盖） | [人物列表](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-08-legends-person-list-desktop.png)、[事件列表](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-08-legends-event-list-desktop.png) |
| 步骤 9 | gzip 导出、文件名/字节/sha256 一致、无 `EXPORT_TOO_LARGE` | **MET** | [导出](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-09-export-gzip-desktop.png) |
| 步骤 10 | 新分区导入、重复不覆盖、M7 v1 迁移、损坏拒 | **MET** | [成功](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-10-import-success-desktop.png)、[重复拒](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-10-duplicate-rejected-desktop.png)、[M7 v1 迁移](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-10-m7-migration-success-desktop.png)、[损坏拒](../artifacts/m8-playtest-2026-12-23/world_7675bb5e97d2-10-corrupt-rejected-desktop.png) |
| 步骤 11 / M8-T-32 / M8-AC-07 / M8-P-11 | 月 868 导入 → Legends → 真实 UI 导出 → 二次全新分区导入 → 重开 | **MET** | [scale-868 证据](../artifacts/m8-playtest-2026-12-23/scale-868/) |
| 步骤 12 | 390×844 关键界面、键盘 Tab、无水平溢出 | **MET** | 5 处 `scrollWidth===clientWidth===390`；26 个 Tab 可达 `data-testid` |
| 步骤 13 | 历史缺口（floor>1）浏览器披露 | **not applicable** | 无 floor>1 样本，由 M8-T-21 人工样本覆盖 |
| 步骤 14 | 汇总与 `vision_analyze` 目视 | **MET** | 39 张独立捕获 PNG 目视（目录内共 47 个 PNG 文件，8 张为 `scale-868/` 副本） |
| M6 GUI 桌面窗口 `computer_use` | 真实可见桌面窗口截图 | **NOT MET** | `computer_use backend unavailable: cua-driver session setup failed`，未用锁屏图冒充；解锁后走 Q0 补测小卡 |
| M7 步骤 8 受控突破/wear | 受控角色突破与 wear 60/120 | **UNVERIFIED-BLOCKED** | 沿用 M7 缺口 `t_26e26675` Q1=A，未关闭 |
| 人工 / 总监试玩、非 Chromium / 触屏 / 读屏 / 离线 | 覆盖 | **UNVERIFIED** | 未发生 |

## gzip 差异归因勘误（实施日期 2026-12-24，F3 / `t_9f38fc8d` 评论 #607）

> **本节为当前有效解释**：覆盖本文件「月 868 规模往返（M8-T-32）专节」的「分区 3 UI 导出」旧句与「已知缺陷（按严重度）」的 `INFO | 导出展示` 旧句，并覆盖历史 [artifacts/m8-playtest-2026-12-23/qa-report.md](../artifacts/m8-playtest-2026-12-23/qa-report.md) 的步骤 11 与 D6 旧归因。上述旧句、全部原始数字与历史工件按原样保留为 2026-12-23 当时报送记录，未改写。

此前“1字节差为gzip元数据（时间戳/文件名）”的归因不准确。UI与C10文件压缩大小分别3561684/3561685 B；解压JSON分别45950299/45950311 B，exportedAtEpochMs分别0/1700000000000。删除此字段后其余解析JSON内容一致；两者实测gzip头相同。不能声称差异仅由gzip头/文件名导致，也不据此断言压缩大小差的唯一成因。状态、history checksum及完整事件内容一致，D45合同结论不变。原始工件、数字与旧解释保留为历史。

注意：上述「内容一致」指删除 `exportedAtEpochMs` 后其余**解析 JSON 内容**一致，**并非**原始解压字节完全相同（解压后大小分别 45,950,299 B 与 45,950,311 B，差 12 B，与 13 位时间值 `1700000000000` 对 1 位 `0` 的长度差相符）。

- UI 导出（QA 原件）：`artifacts/m8-playtest-2026-12-23/scale-868/主线-m868-r868.shinobi.gz`，3,561,684 B，`sha256:542740244cdd7469a563205fc6ba6cf4b16e9a9ec6032c3cb9f9c90428d67a8b`
- C10 导出（F1 归档）：`artifacts/m8-scenarios/export-scale-868/主线-m868-r868.shinobi.gz`，3,561,685 B，`sha256:3029d68baf3fe7f99e3337f4b62586200e9b486731336f393fa0fa20c5d94251`；归档说明见 [artifacts/m8/c10-archive/README.md](../artifacts/m8/c10-archive/README.md)
- 两者 `gzip -t` exit 0；实测 gzip 头均 `1f 8b 08 00 00 00 00 00 00 13`（FLG=0、MTIME=0、无文件名字段）；state checksum 均 `sha256:fcaedce93b15bb1a4272e055041f1e4f85019d9f8599fd04666edcc208811b17`，history checksum 均 `sha256:5f732777fe1894f115f0f5da44cd8dac364690b5d501a943bba166b5bf7f0881`。

可复核命令（在仓库根目录执行）：

```bash
U="artifacts/m8-playtest-2026-12-23/scale-868/主线-m868-r868.shinobi.gz"
C="artifacts/m8-scenarios/export-scale-868/主线-m868-r868.shinobi.gz"
wc -c "$U" "$C"
shasum -a 256 "$U" "$C"
gzip -t "$U" && gzip -t "$C"
gzip -dc "$U" | wc -c; gzip -dc "$C" | wc -c
gzip -dc "$U" | jq '.exportedAtEpochMs'; gzip -dc "$C" | jq '.exportedAtEpochMs'
diff -q <(gzip -dc "$U" | jq -c 'del(.exportedAtEpochMs)') <(gzip -dc "$C" | jq -c 'del(.exportedAtEpochMs)')
```

## 月 868 规模往返（M8-T-32）专节

| 指标 | 值 |
|---|---|
| C10 输入文件 | `主线-m868-r868.shinobi.gz`，`3561685 B`，`sha256:3029d68baf3fe7f99e3337f4b62586200e9b486731336f393fa0fa20c5d94251` |
| 分区 3 UI 导入耗时 | `134300 ms` |
| 导入后月/revision/hash | `868 / 868 / sha256:fcaedce93b15bb1a4272e055041f1e4f85019d9f8599fd04666edcc208811b17`（与 `export-scale-868/report.json` `months.hash` 一致） |
| Legends 总览/列表 | 6 类计数与 C10 报告一致，`人物：72 条 / 家族：4 条 / 地点：22 条 / 技法：12 条 / 器物：4 条 / 事件：200 条`；`仅显示最早的 200 条`；`第 1 / 4 页（共 200 条）` |
| 分区 3 UI 导出 | `主线-m868-r868.shinobi.gz`，`3561684 B`（≤16 MiB），`sha256:542740244cdd7469a563205fc6ba6cf4b16e9a9ec6032c3cb9f9c90428d67a8b`，无 `EXPORT_TOO_LARGE`；与 C10 文件差 1 字节为 gzip 元数据，状态哈希一致 |
| 分区 4 重导入耗时 | `135632 ms` |
| 重开核对 | `868 / 868 / sha256:fcaedce93b15bb1a4272e055041f1e4f85019d9f8599fd04666edcc208811b17`，Legends 计数与分区 3 完全一致 |
| 错误与网络 | `pageErrors=0`，外部网络请求 `0` |
| 证据文件 | `../artifacts/m8-playtest-2026-12-23/scale-868/`（8 PNG + `scale-868-result.json` + `sha256-manifest.txt` + `sha256-manifest-all.txt` + 导出 `.shinobi.gz`） |

## 已知缺陷（按严重度）

| 级别 | 位置 | 现象与影响 |
|---|---|---|
| **HIGH（阻塞 zh-CN 时间线可读性）** | `src/app/m8Localization.ts:384-390` | `localizeM8EventType` 只放行 `M7_EVENT_TYPES` + `historical_start_selected` + `world_upgraded`，其它冻结 M1–M6 类型直接返回 `未知事件`。M8 引擎月结持续生成 `goal_selected / activity_started / activity_completed / skill_progressed / goal_cycle_completed / settlement_month_settled / month_advanced` 等事件（月 63 导出最后 300 条中 297 条；月 868 最近 7 条全部），使「最近事件（历史记录）」几乎全为 `未知事件`。M7 的 `localizeM7EventType`（`src/app/m7Localization.ts:529-535`）会委托冻结链，故 M8 是本地化回归。应委托 `localizeM7EventType` 并补事件类型单测/属性测试。 → **已修复并独立复验（2026-12-24）**：`fc29d4b`（coder `t_0ee47cab`）+ 独立 reviewer `t_bc9dd8a9` APPROVE；见 `D1 修复闭环（补测，2026-12-24）` |
| LOW | `src/app/m8View.ts`（分支行） | 初始主线渲染 `分叉于第 无 月`；建议 `无分叉月份`。 |
| LOW | `src/app/m8View.ts` / `src/app/m8Localization.ts` | Legends 说明 `完整目标归档`（疑 object archive 误译）、`头序列` 生硬；恢复快照分支输入误用 `快照名称不能为空…` 提示。 |
| LOW | Legends 人物列表 | `第 -478 月起` 等负起始月与 `最早月：0` 并存且未解释；`137 条事件` 与 `事件：47 条` 统计口径未说明。 |
| LOW | Legends 事件列表 | 可见相同 `生物目击 · 事件 · 第 0 月起 · 1 条事件` 重复行，无区分信息。 |
| INFO | 导出展示 | 长 sha256 在桌面视口折行，目视易误读；DOM 与下载文件一致。UI 导出与 C10 月 868 文件差 1 字节（gzip 元数据），状态哈希一致。 |

## D1 修复闭环（补测，2026-12-24）

本节为 2026-12-24 补测回填；上方 2026-12-23 原文、已知缺陷表与实测数字全部保留为历史记录，未改写。

1. **根因与修法**：`src/app/m8Localization.ts`（commit `fc29d4b`，coder `t_0ee47cab`；合入 `wt/m8-integration` 的 merge `2a2acc0`）——`localizeM8EventType` 仅对 `historical_start_selected` 返回 M8 标签，其余一切事件类型委托 `localizeM7EventType`（经 M6/M5 冻结链），仅当结果等于 `localizeM7Text('m7.event.unknown')` 哨兵时返回 `localizeM8Text('m8.event.unknown')`；删除不再使用的 `KNOWN_FROZEN_EVENT_TYPES` 与 `M7_EVENT_TYPES` import。`tests/app/m8Localization.test.ts` 先红后绿：红跑 `3 failed | 11 passed`（回归 `goal_selected`；属性 seed `-1976906113` 反例 `["month_advanced"]`、seed `409133345` 反例 `["injury_recovered"]`，均 pin 进 `fc.assert`），修后 14/14 通过（任意字符串委托属性 + 冻结 M1–M7 事件目录 CJK 标签属性 + 回归用例；既有 11 条断言未改）。
2. **独立复验**（reviewer `t_bc9dd8a9`，独立只读，verdict APPROVE）：真浏览器 Brave headless（Chromium-family，playwright-core 1.65.1 CDP），UA `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`；构建 head `fc29d4b`；`npm run build` + `vite preview` 后新建 60 月历史起点世界并推进 3 月至第 63 月（`M8 世界存档 · 第 63 月 · 修订版 63`），「最近事件（历史记录）」10 行全 zh-CN（`#10423..#10414` 交替「活动开始」「目标选择」），未知事件 0、`pageErrors=0`、外部网络请求 `0`；桌面 1280×900、移动 390×844 与元素裁切（1006×257）三张 PNG 经 `vision_analyze` 目视确认，无水平溢出。该复验仍披露：未覆盖 `computer_use` 桌面窗口与非 Chromium 浏览器。
3. **证据路径**：`artifacts/m8-playtest-2026-12-24/`（reviewer 补测原件逐字复制，文件名不变）：
   - `m8-d1-recent-events-desktop.png` — 185389 B，sha256 `63cf54d1068b615c340a7ac69ecd3aacda4a9069f20daa995ebed53bc323d6a6`
   - `m8-d1-recent-events-element-desktop.png` — 31353 B，sha256 `0c31569fd668271fe2bb3e017692fbcd21dabbe91b1619de738d1c993fa09da2`
   - `m8-d1-recent-events-mobile-390x844.png` — 78282 B，sha256 `319429349c6e061320090acb1625ba8c2826e005f6cb45b519d6df54fe89a60e`
   - `qa-result.json` — 1216 B，sha256 `d99763f1084f7c95f0be6e56904afbcc8918238d0cdc98d15cf6f380a3269163`
   - `NOTES.txt` — 来源、构建 head、UA、步骤与断言说明。
4. **历史保留**：2026-12-23 报告仍是历史记录；D1 之外的 LOW/INFO 条目（`m8View.ts`「分叉于第 无 月」、Legends「完整目标归档」/「头序列」、恢复快照提示误用、Legends 负起始月/统计口径、事件列表重复行、长 sha256 折行等）**未修**，照旧披露。

## 缺口与风险披露（M8-AC-17 / 设计 §13 R1–R14）

- **R1**：月 868 规模只在 Node `m8-export-scale` 与浏览器「导入→界面导出→新分区导入→重开」闭环验证；未声称浏览器内从月 0 推进 868 月（M7 QA 实测 ≈10.28 h）。
- **R2**：`CompressionStream` 在 Firefox/Safari 与本机 Node 22 未实测；非 Chromium 未覆盖。
- **R3**：历史起点 N=240 前史耗时在浏览器 worker 未实测（本次只实测 N=60，约 80 s）。
- **R4**：存储膨胀（每分支 head + 3 checkpoint + ≤4 快照均为完整记录）风险保留；UI 显示浏览器存储估算。
- **R5–R8**：`m8Engine.ts` 克隆债务、Legends 868 软延迟（C10 实测 overview 215.6 ms / list 176.2 ms / entry 165.1 ms < 5000 ms）、事件格式 8/schema 10 边界、导入归一 `main` 不恢复多分支——沿用设计披露。
- **R9**：M6 GUI 桌面窗口 `computer_use` **NOT MET**（本次 `cua-driver session setup failed`）。
- **R10**：M7 步骤 8 受控突破/wear **UNVERIFIED-BLOCKED**。
- **R11**：无人工/总监试玩；非 Chromium/触屏/读屏/离线、worker `now=0`（本次快照时间显示 `1969-12-31 14:00` 即 epoch 0 本地时间）、M4 自然 3v3、M1 移动/离线/读屏、`M7_ARTIFACT_CAPABILITIES`、18 个 `usedJSHeapSize` 样本——沿用披露，不声称关闭。
- **R12–R14**：v3 流程运维项、observer 路径 UI 引导、单账号 GitHub 限制——沿用披露，不在本卡验证范围。

## 复现命令与未重跑范围

```bash
cd /Users/panyeung/Projects/ShinobiSim/.worktrees/m8-int
git rev-parse --short HEAD && npm run build
npx vite preview --host 127.0.0.1 --port 4196 --strictPort --bypass-lock
node /Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m8-playtest-driver.mjs A
node /Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m8-playtest-driver.mjs B
node /Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m8-playtest-driver.mjs C
```

本次未重跑 `npm run check`、`smoke:m8`、M0–M7 全量回归（本卡为真实浏览器 QA；脚本证据由 `artifacts/m8/manifest.{json,md}` 与 C8/C10 审查卡提供）。所有证据文件位于未跟踪的 `artifacts/m8-playtest-2026-12-23/`，受跟踪文件未改动。
