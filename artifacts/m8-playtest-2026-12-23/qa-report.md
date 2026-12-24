# M8-C11 真浏览器 QA / Playtest 逐步证据（qa-report.md）

- 日期（本地 HST）：`2026-12-23`（UTC `2026-12-24`）
- 构建 HEAD：`67179354c2f07cd48162f8219ba34740678862a9`（`6717935`）；`npm run build` 通过，`dist/assets/index-DU6JQThl.js`，`<title>忍者编年史</title>`
- 服务：`npx vite preview --host 127.0.0.1 --port 4196 --strictPort --bypass-lock`
- 实际引擎/UA：Brave Chromium-family headless（`/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`），`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`；Playwright-core 1.65.1 CDP。`computer_use` 桌面窗口后端不可用（`cua-driver session setup failed`），故 M6 GUI 桌面窗口仍为 **NOT MET**。
- 存储分区：4 个互不相交的全新 `browser.newContext()`（无共享 IndexedDB）；未直接写入 IndexedDB，`stagedImportUsed=false`；全程真实 UI 文件输入 `m8-import-file` 与真实下载。
- 种子：`m8-campaign-1`；主世界 `world_7675bb5e97d2`。
- 结果：14 步中步骤 1–12 全 MET，步骤 13 `not applicable（无 floor>1 样本）`，步骤 14 汇总；64 条真实浏览器断言全 PASS，`pageErrors=0`，外部网络请求 `0`。另发现一个**高严重度 zh-CN 事件类型本地化缺陷**（见「已知缺陷」），功能门 G1/G3 不受影响，但时间线叙事可读性受阻。

## 断言与步骤表

| 步骤 | 预期 | 实际（真实浏览器） | 结果 |
|---|---|---|---|
| 1 | 历史起点菜单 0/5/10/15/20 年 zh-CN；选 5 年观察逐月进度、取消一次无残留；重建 5 年前史世界；桌面 1280×900 + 390×844 | 菜单精确 `0 年（新世界，0 月）` / `5 年（60 月）` / `10 年（120 月）` / `15 年（180 月）` / `20 年（240 月）`；进度 `正在创建历史起点：1/60 个月（修订版 1，第 1 月）`；取消 `已取消创建：完成 4/60 个月，未留下任何世界。`，存储列表空；重建 `60/60 sha256:7c6f12afd4e5e700d0098bed69aa3a20b9bce2990555d9e84b34b2a6710eab18` | MET |
| 2 | 起始月 `clock.monthIndex===60`；选非当前受控在世角色；1 条 `historical_start_selected` 中文事件；再次打开禁用且 `aria-describedby` 可读 | `受控角色：曹雪`；事件 `#9943 · 第 60 月 · 选定起点角色`（仅 1 条）；原因 `历史选择窗口已关闭（非起始月、已选择过、迁移世界或分支世界）` | MET |
| 3 | 推进 3 月；选择入口仍禁用；Legends 入口可见 | `63/64 sha256:5775f70d4307610f79d01a97c4cdac82e3d31bf0170fc45b7c8317d8e723fe78`，禁用原因同上，`LEGENDS（传奇）` 可见 | MET |
| 4 | 4 个快照；第 5 个拒 `SNAPSHOT_LIMIT` 中文原因；删 1 个 | `检查点一…检查点四` 均 `第 63 月 · 修订版 64 · 1969-12-31 14:00`；第 5 个 `快照数量已达上限（每分支最多 4 个）`；删 `检查点四` 后余 3 | MET |
| 5 | `restoreSnapshot('检查点一','回滚分支')`；分支列表主线+新分支（来源/fork 月）；月/revision/哈希等于快照 | `回滚分支 · 来源：分支「主线」 · 分叉于第 63 月 · 第 63 月 · 修订版 64`；`63/64 sha256:5775f70d4307610f79d01a97c4cdac82e3d31bf0170fc45b7c8317d8e723fe78` | MET |
| 6 | G1 分支隔离：派生分支推进 3 月；主线月/revision/哈希未变；两分支历史各自 fork 后事件 | 派生 `66/67 sha256:ddc3bafd0be8f66d611adffc7c81f865f332473c07550f3b9fef59ba435fb5b4`，主线仍 `63/64 sha256:5775f70d4307610f79d01a97c4cdac82e3d31bf0170fc45b7c8317d8e723fe78`；派生 `#10931/#10930/#10929 · 第 66 月`，主线 `#10428/#10427/#10426 · 第 63 月` | MET（事件描述见缺陷 D1） |
| 7 | 第三分支 + 第 4 派生后第 5 个拒 `BRANCH_LIMIT`；改名；删叶子；中间有子分支拒删 | `分支数量已达上限（每世界含主线最多 4 个）`；`该分支仍有子分支，不能删除`；叶子删后余 `["主线","并行分支改名","回滚分支"]` 无残留 | MET |
| 8 | G3 Legends 6 类计数、floor=1 无缺口、person/event/place 列表+详情、时间线顺序、关联链接、翻页 `lastPage`、键盘 Tab | 6 类 `["人物：72 条","家族：4 条","地点：20 条","技法：12 条","器物：4 条","事件：47 条"]`；无历史缺口提示；person 2 页 `第 2 / 2 页（共 72 条） / 已是最后一页`；event `第 1 / 1 页（共 47 条）`；place `第 1 / 1 页（共 20 条）`；详情时间线均有序；关联链接可打开；Tab 可达 `m8-legends-kind / m8-legends-entry / m8-legends-timeline-link` | MET（`truncated` 提示在月 63 不适用，因 event=47<200；见步骤 11） |
| 9 | 导出 gzip；文件名/字节/sha256 界面与下载一致；无 `EXPORT_TOO_LARGE`；明文 fallback 记录 | `主线-m63-r64.shinobi.gz`，`539161 字节`，`sha256:8afcbc7c9a298ae3cb2990094998019341f87a87ae3974799ab16df06e6fb892`，gzip magic `1f 8b`，界面与下载文件字节/sha 一致；状态 `已导出便携存档（539161 字节）。`；界面仅 gzip，无明文 v2 切换 | MET |
| 10 | 全新分区导入 `.shinobi.gz`；重复导入不覆盖；M7 v1 明文迁移；截断文件拒 | 分区 2 初始空；导入 `63/64 sha256:5775f70d4307610f79d01a97c4cdac82e3d31bf0170fc45b7c8317d8e723fe78`、分支归一 `当前分支：主线`；重复 `导入失败：该世界已存在，不会覆盖（WORLD_ALREADY_EXISTS）`；`tests/fixtures/m7-portable-archive.json` 迁移为 `36/56 主线 sha256:65657be756fc6345ee0755e7f0ca0d6bdd240cfd36a3dfd90f3665a975c5a303`（与 `compat-expected.json` 一致）；1000 字节截断文件 `导入失败：导入的归档已损坏或被截断（IMPORT_INVALID_ARCHIVE）`，仍 2 世界 | MET |
| 11 | M8-T-32 月 868：分区 3 导入 → 核验/ legends → 界面导出 ≤16 MiB → 分区 4 导入 → 重开；`pageErrors=0`、无外部请求；scale-868 证据 | 分区 3 导入耗时 `134300 ms`，`868/868 sha256:fcaedce93b15bb1a4272e055041f1e4f85019d9f8599fd04666edcc208811b17`，与发布报告哈希一致；Legends 6 类含 `事件：200 条`、`仅显示最早的 200 条`、`第 1 / 4 页（共 200 条）`；界面导出 `主线-m868-r868.shinobi.gz 3561684 字节 sha256:542740244cdd7469a563205fc6ba6cf4b16e9a9ec6032c3cb9f9c90428d67a8b`（≤16 MiB，无 `EXPORT_TOO_LARGE`；与 C10 文件差 1 字节为 gzip 元数据，状态哈希一致）；分区 4 重导入 `135632 ms`，重开同哈希同 Legends 计数；`pageErrors=0`、`externalRequests=0` | MET |
| 12 | 390×844 重复步骤 2/4/5/8/9；键盘 Tab 走完时间线 6 分区与 Legends；无水平溢出 | 五个检查点 `scrollWidth===clientWidth===390`；Tab 顺序覆盖 `m8-advance-months / m8-advance / m8-recent-events / m8-new-seed / m8-new-historical-start / m8-create-world / m8-stored-refresh / m8-stored-open / m8-select-candidate / m8-snapshot-label / m8-snapshot-create / m8-snapshot-delete / m8-restore-label / m8-branch-rename-input / m8-branch-rename / m8-branch-switch / m8-branch-delete / m8-branch-label / m8-branch-from / m8-legends-kind / m8-legends-entry / m8-legends-timeline-link / m8-export / m8-import / m8-import-file / m8-back` | MET |
| 13 | 历史缺口（floor>1 样本）披露 | 仓库 `tests/fixtures/*portable-archive.json` 全部 `archiveFloorSequence=1, legacyEventsUnavailable=0`；reviewer 只读边界下无法通过 UI 构造 floor>1（`stagedImportUsed=false`） | not applicable（无 floor>1 样本；由 M8-T-21 人工样本覆盖） |
| 14 | 汇总、截图目视、未覆盖与缺陷 | 39 张独立捕获 PNG（目录内共 47 个 PNG 文件，其中 8 张月 868 截图复制到 `scale-868/`）全部经 `vision_analyze` 目视核对（其中 1 张超时后用半幅裁切复核，1 张需对照 DOM 值纠正 OCR 误读）；三份报告草稿落地证据目录 | MET |

## 截图清单与目视结论

所有截图均保存于 `artifacts/m8-playtest-2026-12-23/`，月 868 截图副本及 JSON/日志/sha256 清单位于 `artifacts/m8-playtest-2026-12-23/scale-868/`。全部 `vision_analyze` 目视结论：**可见真实应用 zh-CN 内容，非锁屏/空白；390×844 无水平裁切，仅正常纵向滚动裁切**。个别视觉细节见下：

- `m8-campaign-1-01-menu-desktop.png`、`-mobile-390x844.png`：菜单显示 `5 年 (60 月)`（下拉收起态；完整 0/5/10/15/20 选项由 DOM 断言确认）；页面纵向滚动，无水平裁切。
- `m8-campaign-1-01-progress-desktop.png`（`2/60`）、`-mobile-390x844.png`（`3/60`）：逐月进度与「取消创建」可见；进度消息自动换行。
- `m8-campaign-1-01-cancelled-desktop.png`：`已取消创建：完成 4/60 个月，未留下任何世界。`、`尚无已存储的 M8 世界。`。
- `world_7675bb5e97d2-01-historical-start-created-desktop.png` / `-mobile-390x844.png`：`第 60 月 · 修订版 60`，哈希完整；所有可见最近事件均为 `未知事件`（缺陷 D1）。
- `world_7675bb5e97d2-02-start-character-selected-desktop.png` / `-mobile-390x844.png`：`当前受控角色：曹雪`、`已选择起点角色：曹雪`、禁用原因可读。
- `world_7675bb5e97d2-03-advance-3-desktop.png`：`已推进 3 个月。`，`63/64`；最近事件均 `未知事件`；Legends 入口在下方卡片，不在首屏裁切内（DOM 断言可见性通过）。
- `world_7675bb5e97d2-04-snapshot-limit-desktop.png` / `-mobile-390x844.png`：`快照数量已达上限（每分支最多 4 个）`，前三行 `检查点一/二/三` 可见，第四行在纵向折叠下方。
- `world_7675bb5e97d2-05-snapshot-restored-desktop.png` / `-mobile-390x844.png`：`回滚分支 · 来源：分支「主线」 · 分叉于第 63 月 · 第 63 月 · 修订版 64`；主线 `分叉于第 无 月` 文案生硬（D3）；左侧已存储列表仍显示 `第 60 月 · 修订版 60` 为创建时缓存值，非分支当前头。
- `world_7675bb5e97d2-06-branch-main-unchanged-desktop.png` / `-mobile-390x844.png`：主线 `63/64`、派生 `66/67`，G1 隔离视觉一致。
- `world_7675bb5e97d2-06-branch-rollback-advanced-desktop.png`：`66/67 sha256:ddc3bafd…435fb5b4`，`#10931–#10925 · 第 66 月 · 未知事件`。
- `world_7675bb5e97d2-07-branch-limit-desktop.png` / `-mobile-390x844.png`、`-07-middle-branch-delete-rejected-desktop.png`：分支卡显示 3 行与主线删除保护；上限/拒删中文原因位于页顶 `m8-status`，不在滚动后的分支卡裁切框内（由 DOM 断言记录原文）。
- `world_7675bb5e97d2-08-legends-person-list-desktop.png` / `-mobile-390x844.png`、`-08-legends-last-page-desktop.png`、`-08-legends-event-list-desktop.png`：6 类计数、72 人 2 页、事件 47 条；人物起始月出现 `第 -478 月起` 等负值，与 `最早月：0` 并存（疑为月 0 前出生，UI 未解释，D4）；事件列表出现两条完全相同的 `生物目击 · 事件 · 第 0 月起 · 1 条事件`（D5）；Legends 说明 `完整目标归档` 疑为 object archive 误译（D3）。
- `world_7675bb5e97d2-09-export-gzip-desktop.png` / `-mobile-390x844.png`：导出文件名/539161 字节/sha256 与下载文件一致；长 sha256 在桌面折行导致目视 OCR 误判缺字符，DOM 文本与 `shasum` 均为完整 64 hex。
- `world_7675bb5e97d2-10-import-success-desktop.png` / `-mobile-390x844.png`、`-10-duplicate-rejected-desktop.png`、`-10-corrupt-rejected-desktop.png`、`-10-m7-migration-success-desktop.png`：成功导入/重复拒/截断拒三项中文原因与存储行数均可见；M7 v1 迁移后 `第 36 月 · 修订版 56`、`#6133 · 世界升级` 与 3 条 M7 事件本地化正常，3 条冻结 M1–M6 事件为 `未知事件`（D1 根因佐证）。
- `scale-868/scale-868-11-imported-world-desktop.png` / `-mobile-390x844.png`、`-11-legends-list-desktop.png` / `-mobile-390x844.png`、`-11-ui-export-desktop.png` / `-mobile-390x844.png`、`-11-reopened-roundtrip-desktop.png` / `-mobile-390x844.png`：月 868/修订版 868、`sha256:fcaedce9…08811b17`、`仅显示最早的 200 条`、`第 1 / 4 页（共 200 条）`、导出 `主线-m868-r868.shinobi.gz 3561684 字节 sha256:54274024…d67a8b`、重开一致；`受控角色：无` 导致推进按钮禁用（`没有在世的受控角色`），与发布报告月 868 无受控角色一致；所有最近事件均 `未知事件`（D1）。

## 已知缺陷（按严重度）

- **D1（HIGH，阻塞 zh-CN 时间线可读性）**：`src/app/m8Localization.ts:384-390` `localizeM8EventType` 仅放行 `M7_EVENT_TYPES` + `historical_start_selected` + `world_upgraded`，其它冻结类型直接返回 `m8.event.unknown`（`未知事件`）。M8 引擎通过继承的月结逻辑持续产生 `goal_selected / activity_started / activity_completed / skill_progressed / goal_cycle_completed / settlement_month_settled / month_advanced` 等 M1–M6 事件（月 63 导出最后 300 条中 297 条属此类；月 868 最近 7 条全部此类），因此真实 UI「最近事件（历史记录）」几乎全部显示 `未知事件`。对照 M7 的 `localizeM7EventType`（`src/app/m7Localization.ts:529-535`）会委托 `localizeM6EventType` → `localizeEventType`，故 M7 UI 能正确显示这些类型；M8 截断了冻结链。修复方向：让 `localizeM8EventType` 对非 M8 独有类型委托 `localizeM7EventType`，并补中文事件类型单测/属性测试。
- **D2（LOW）**：`src/app/m8View.ts` 分支行对初始主线渲染 `分叉于第 无 月`，模板把 `null` 插入数字位置；建议改为 `无分叉月份`。
- **D3（LOW）**：Legends 说明 `完整目标归档`（疑 `object archive` 误译）与 `头序列` 生硬；快照恢复分支的输入提示误用 `快照名称不能为空，且不超过 40 个字符`（应为分支名称）。
- **D4（LOW，需产品确认）**：人物列表 `第 -478 月起` 等负起始月与总览 `最早月：0` 并存，UI 未解释月 0 前出生口径；`137 条事件` 与 `事件：47 条` 的统计口径差异也未说明。
- **D5（LOW）**：Legends 事件列表可出现多条相同 `生物目击 · 事件 · 第 0 月起 · 1 条事件` 行，无区分信息。
- **D6（INFO）**：M8 导出文件 sha256 在桌面视口长行折行，目视易误读；DOM 与下载文件字节/sha256 一致。C10 与 reviewer UI 导出的月 868 gzip 文件差 1 字节（gzip 元数据时间戳/文件名），状态哈希与事件内容一致。

## 可复现命令

```bash
cd /Users/panyeung/Projects/ShinobiSim/.worktrees/m8-int
git rev-parse --short HEAD                 # 6717935
npm run build
npx vite preview --host 127.0.0.1 --port 4196 --strictPort --bypass-lock
node /Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m8-playtest-driver.mjs A
node /Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m8-playtest-driver.mjs B
node /Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m8-playtest-driver.mjs C
# 月 868 输入文件来自 C10：
# /Users/panyeung/Projects/ShinobiSim/.worktrees/t_6efc7da2/artifacts/m8-scenarios/export-scale-868/主线-m868-r868.shinobi.gz
```

## 缺口与未验证（不得写 MET）

- M6 GUI 桌面窗口 `computer_use`：**NOT MET**（本机 `computer_use backend unavailable: cua-driver session setup failed`；未用锁屏图冒充）。
- M7 步骤 8 受控突破/wear：**UNVERIFIED-BLOCKED**（沿用 M7 缺口，未在 M8 关闭）。
- 历史缺口 floor>1 浏览器披露：**not applicable**（无 floor>1 样本；由 M8-T-21 人工样本覆盖）。
- 非 Chromium / 触屏 / 读屏 / 离线、CompressionStream 非本机浏览器、浏览器内从月 0 推进至 868、R12 运维项、R13 observer 路径、R4 存储膨胀、人工/总监试玩：**UNVERIFIED**。
- `npm run check`、`smoke:m8`、M0–M7 全量回归未在本次 QA 重跑（本卡范围为真实浏览器 QA；相关自动化证据见 `artifacts/m8/manifest.md` 与 C8/C10 审查卡）。
