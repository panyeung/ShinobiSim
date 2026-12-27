# M10 阶段 1 真浏览器矩阵 manifest

- 生成时间（UTC）：2026-12-27T22:58:30.506Z
- 种子：`m10-ui-standard-1`
- 浏览器：`/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`
- 输出目录：`/Users/panyeung/Projects/ShinobiSim/.worktrees/t_deed5a73/artifacts/m10-stage1-delta/eeed397c/smoke`
- 汇总：`smoke:m10 PASS 13 FAIL 1`
- 不适用检查（N/A，单列、不计入 PASS）：14
- N/A 范围：仅场景 10 legacy-open 实际位于 `/legacy.html` 的七项新壳 presentation 检查（D55 旧入口原样保留；architect 裁定 `t_41b5c416` 评论 #889）。原始实测值、失败元素与按新壳阈值算出的观测结果照常保留，console/pageerror/unhandled 与生命周期仍阻断。

| 编号 | 场景 | 入口 | 标签 | 结果 | 步骤 | 断言 (pass/total) | 截图 | N/A 检查 | console/pageerror/unhandled |
|---|---|---|---|---|---|---|---|---|---|
| 01 | 首次开始 | default | default-entry | PASS | 1 | 12/12 | 3 | 0 | 0/0/0 |
| 02 | 新建 | default | default-entry | PASS | 4 | 13/13 | 6 | 0 | 0/0/0 |
| 03 | 推进 | default | default-entry | PASS | 4 | 19/19 | 9 | 0 | 0/0/0 |
| 04 | 人物 | default | default-entry | PASS | 5 | 18/18 | 6 | 0 | 0/0/0 |
| 05 | 正常事件 | default | default-entry | PASS | 2 | 16/16 | 6 | 0 | 0/0/0 |
| 06 | 保存与继续 | default | default-entry | PASS | 4 | 19/19 | 6 | 0 | 0/0/0 |
| 07 | 新格式往返 | default | default-entry | PASS | 4 | 15/15 | 6 | 0 | 0/0/0 |
| 08 | 导入拒绝 | default | default-entry | PASS | 6 | 19/19 | 2 | 0 | 0/0/0 |
| 09 | 设置与开发者 | default | default-entry | PASS | 4 | 27/27 | 8 | 0 | 0/0/0 |
| 10 | legacy 生命周期 | default | default-entry | PASS | 4 | 15/15 | 4 | 14 | 0/0/0 |
| 11 | 模态键盘 | default | default-entry | PASS | 3 | 11/11 | 2 | 0 | 0/0/0 |
| 12 | 长推进取消或中断 | default | default-entry, staged | PASS | 3 | 18/18 | 4 | 0 | 0/1/0 |
| 13 | 锁竞争 | dedicated | fixture | PASS | 3 | 19/19 | 2 | 0 | 0/0/0 |
| 14 | 存储与渲染错误 | dedicated | fault-injection | FAIL | 7 | 27/28 | 6 | 0 | 0/1/0 |

## 01 首次开始 — PASS

- 标签：default-entry；入口：default
- 视口：1280x900, 390x844, 768x1024

步骤：
- PASS 01 首次打开默认入口：空档空态、新建/导入/设置可用

| 状态 | 视口 | 截图（相对 out） | 适用通过/适用 | N/A | 溢出 | 最小点击 | 对比度最小 | console/pageerror/unhandled |
|---|---|---|---|---|---|---|---|---|
| menu-empty | 1280x900 | `screenshots/s1-01-menu-empty-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 68x44 | 6.47:1 | 0/0/0 |
| menu-empty | 390x844 | `screenshots/s1-01-menu-empty-390x844.png` | 8/8 | 0 | 390<=390 OK | 68x44 | 6.47:1 | 0/0/0 |
| menu-empty | 768x1024 | `screenshots/s1-01-menu-empty-768x1024.png` | 8/8 | 0 | 768<=768 OK | 68x44 | 6.47:1 | 0/0/0 |

## 02 新建 — PASS

- 标签：default-entry；入口：default
- 视口：1280x900, 390x844

步骤：
- PASS 02 清空 seed → 创建禁用并显示原因
- PASS 02 恢复 seed（m10-ui-standard-1）→ 创建可用
- PASS 02 点击创建世界，pending 可见
- PASS 02 创建完成后进入世界 — 第 0 月 · 修订 0

| 状态 | 视口 | 截图（相对 out） | 适用通过/适用 | N/A | 溢出 | 最小点击 | 对比度最小 | console/pageerror/unhandled |
|---|---|---|---|---|---|---|---|---|
| new-invalid | 1280x900 | `screenshots/s1-02-new-invalid-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 100x44 | 6.47:1 | 0/0/0 |
| new-invalid | 390x844 | `screenshots/s1-02-new-invalid-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 6.47:1 | 0/0/0 |
| new-ready | 1280x900 | `screenshots/s1-02-new-ready-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 100x44 | 6.47:1 | 0/0/0 |
| new-ready | 390x844 | `screenshots/s1-02-new-ready-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 6.47:1 | 0/0/0 |
| create-busy | 1280x900 | `screenshots/s1-02-create-busy-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 100x44 | 6.47:1 | 0/0/0 |
| create-busy | 390x844 | `screenshots/s1-02-create-busy-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 6.47:1 | 0/0/0 |

## 03 推进 — PASS

- 标签：default-entry；入口：default
- 视口：1280x900, 390x844, 768x1024

步骤：
- PASS 03 从默认入口新建世界（seed=m10-ui-standard-1） — 第 0 月 · 修订 0
- PASS 03 记录新世界 month/revision — 第 0 月 · 修订 0
- PASS 03 推进一月完成 — 第 1 月 · 修订 1
- PASS 03 推进 1 个月以上时 busy 帧已捕获 — 进度进行中（范围未知，不显示百分比）已提交 1 个月支持取消取消推进

| 状态 | 视口 | 截图（相对 out） | 适用通过/适用 | N/A | 溢出 | 最小点击 | 对比度最小 | console/pageerror/unhandled |
|---|---|---|---|---|---|---|---|---|
| home-before | 1280x900 | `screenshots/s1-03-home-before-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 81.33x44 | 6.47:1 | 0/0/0 |
| home-before | 390x844 | `screenshots/s1-03-home-before-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 6.47:1 | 0/0/0 |
| home-before | 768x1024 | `screenshots/s1-03-home-before-768x1024.png` | 8/8 | 0 | 768<=768 OK | 81.33x44 | 6.47:1 | 0/0/0 |
| advance-busy | 1280x900 | `screenshots/s1-03-advance-busy-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 81.33x44 | 6.47:1 | 0/0/0 |
| advance-busy | 390x844 | `screenshots/s1-03-advance-busy-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 6.47:1 | 0/0/0 |
| advance-busy | 768x1024 | `screenshots/s1-03-advance-busy-768x1024.png` | 8/8 | 0 | 768<=768 OK | 81.33x44 | 6.47:1 | 0/0/0 |
| home-after | 1280x900 | `screenshots/s1-03-home-after-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 81.33x44 | 6.47:1 | 0/0/0 |
| home-after | 390x844 | `screenshots/s1-03-home-after-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 6.47:1 | 0/0/0 |
| home-after | 768x1024 | `screenshots/s1-03-home-after-768x1024.png` | 8/8 | 0 | 768<=768 OK | 81.33x44 | 6.47:1 | 0/0/0 |

## 04 人物 — PASS

- 标签：default-entry；入口：default
- 视口：1280x900, 390x844

步骤：
- PASS 04 从默认入口新建世界（seed=m10-ui-standard-1） — 第 0 月 · 修订 0
- PASS 04 推进 1 个月 — month 0 → 1
- PASS 04 打开人物列表 — links=25
- PASS 04 打开第一个人物详情 — #/game/person/character_fc3a7dbed951
- PASS 04 关闭人物详情返回列表 — {"tag":"H1","inList":false,"isPersonLink":false}

| 状态 | 视口 | 截图（相对 out） | 适用通过/适用 | N/A | 溢出 | 最小点击 | 对比度最小 | console/pageerror/unhandled |
|---|---|---|---|---|---|---|---|---|
| people | 1280x900 | `screenshots/s1-04-people-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 44x44 | 6.47:1 | 0/0/0 |
| people | 390x844 | `screenshots/s1-04-people-390x844.png` | 8/8 | 0 | 390<=390 OK | 44x44 | 6.47:1 | 0/0/0 |
| people-empty | 1280x900 | `screenshots/s1-04-people-empty-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 81.33x44 | 5.64:1 | 0/0/0 |
| people-empty | 390x844 | `screenshots/s1-04-people-empty-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 5.64:1 | 0/0/0 |
| person-open | 1280x900 | `screenshots/s1-04-person-open-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 56x44 | 6.47:1 | 0/0/0 |
| person-open | 390x844 | `screenshots/s1-04-person-open-390x844.png` | 8/8 | 0 | 390<=390 OK | 56x44 | 6.47:1 | 0/0/0 |

## 05 正常事件 — PASS

- 标签：default-entry；入口：default
- 视口：1280x900, 390x844, 768x1024

步骤：
- PASS 05 从默认入口新建世界（seed=m10-ui-standard-1） — 第 0 月 · 修订 0
- PASS 05 打开编年史并确认事件存在 — rows=25

| 状态 | 视口 | 截图（相对 out） | 适用通过/适用 | N/A | 溢出 | 最小点击 | 对比度最小 | console/pageerror/unhandled |
|---|---|---|---|---|---|---|---|---|
| chronicle | 1280x900 | `screenshots/s1-05-chronicle-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 81.33x44 | 5.64:1 | 0/0/0 |
| chronicle | 390x844 | `screenshots/s1-05-chronicle-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 5.64:1 | 0/0/0 |
| chronicle | 768x1024 | `screenshots/s1-05-chronicle-768x1024.png` | 8/8 | 0 | 768<=768 OK | 81.33x44 | 5.64:1 | 0/0/0 |
| chronicle-empty | 1280x900 | `screenshots/s1-05-chronicle-empty-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 81.33x44 | 5.64:1 | 0/0/0 |
| chronicle-empty | 390x844 | `screenshots/s1-05-chronicle-empty-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 5.64:1 | 0/0/0 |
| chronicle-empty | 768x1024 | `screenshots/s1-05-chronicle-empty-768x1024.png` | 8/8 | 0 | 768<=768 OK | 81.33x44 | 5.64:1 | 0/0/0 |

## 06 保存与继续 — PASS

- 标签：default-entry；入口：default
- 视口：1280x900, 390x844

步骤：
- PASS 06 从默认入口新建世界（seed=m10-ui-standard-1） — 第 0 月 · 修订 0
- PASS 06 推进 1 个月 — month 0 → 1
- PASS 06 保存世界「冒烟存档一」并收到成功提示
- PASS 06 刷新后继续世界，月/修订与保存点一致 — 第 1 月 · 修订 1

| 状态 | 视口 | 截图（相对 out） | 适用通过/适用 | N/A | 溢出 | 最小点击 | 对比度最小 | console/pageerror/unhandled |
|---|---|---|---|---|---|---|---|---|
| saved | 1280x900 | `screenshots/s1-06-saved-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 81.33x44 | 6.47:1 | 0/0/0 |
| saved | 390x844 | `screenshots/s1-06-saved-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 6.47:1 | 0/0/0 |
| menu-continue | 1280x900 | `screenshots/s1-06-menu-continue-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 68x44 | 6.47:1 | 0/0/0 |
| menu-continue | 390x844 | `screenshots/s1-06-menu-continue-390x844.png` | 8/8 | 0 | 390<=390 OK | 68x44 | 6.47:1 | 0/0/0 |
| reloaded | 1280x900 | `screenshots/s1-06-reloaded-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 81.33x44 | 6.47:1 | 0/0/0 |
| reloaded | 390x844 | `screenshots/s1-06-reloaded-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 6.47:1 | 0/0/0 |

## 07 新格式往返 — PASS

- 标签：default-entry；入口：default
- 视口：1280x900, 390x844, 768x1024

步骤：
- PASS 07 从默认入口新建世界（seed=m10-ui-standard-1） — 第 0 月 · 修订 0
- PASS 07 推进 1 个月 — month 0 → 1
- PASS 07 导出存档文件并解析外壳 — 64487 字节
- PASS 07 全新 profile 导入世界成功 — 第 1 月 · 修订 1

| 状态 | 视口 | 截图（相对 out） | 适用通过/适用 | N/A | 溢出 | 最小点击 | 对比度最小 | console/pageerror/unhandled |
|---|---|---|---|---|---|---|---|---|
| import-preview | 1280x900 | `screenshots/s1-07-import-preview-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 68x44 | 6.47:1 | 0/0/0 |
| import-preview | 390x844 | `screenshots/s1-07-import-preview-390x844.png` | 8/8 | 0 | 390<=390 OK | 68x44 | 6.47:1 | 0/0/0 |
| import-preview | 768x1024 | `screenshots/s1-07-import-preview-768x1024.png` | 8/8 | 0 | 768<=768 OK | 68x44 | 6.47:1 | 0/0/0 |
| import-done | 1280x900 | `screenshots/s1-07-import-done-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 81.33x44 | 6.47:1 | 0/0/0 |
| import-done | 390x844 | `screenshots/s1-07-import-done-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 6.47:1 | 0/0/0 |
| import-done | 768x1024 | `screenshots/s1-07-import-done-768x1024.png` | 8/8 | 0 | 768<=768 OK | 81.33x44 | 6.47:1 | 0/0/0 |

## 08 导入拒绝 — PASS

- 标签：default-entry；入口：default
- 视口：1280x900, 390x844

步骤：
- PASS 08 从默认入口新建世界（seed=m10-ui-standard-1） — 第 0 月 · 修订 0
- PASS 08 推进 1 个月 — month 0 → 1
- PASS 08 拒绝变体：截断 JSON — 预检拒绝
- PASS 08 拒绝变体：未知版本 — 预检拒绝
- PASS 08 拒绝变体：旧裸档 — 预检拒绝
- PASS 08 拒绝变体：篡改 payload — 预检拒绝

| 状态 | 视口 | 截图（相对 out） | 适用通过/适用 | N/A | 溢出 | 最小点击 | 对比度最小 | console/pageerror/unhandled |
|---|---|---|---|---|---|---|---|---|
| import-error | 1280x900 | `screenshots/s1-08-import-error-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 68x44 | 6.47:1 | 0/0/0 |
| import-error | 390x844 | `screenshots/s1-08-import-error-390x844.png` | 8/8 | 0 | 390<=390 OK | 68x44 | 6.47:1 | 0/0/0 |

## 09 设置与开发者 — PASS

- 标签：default-entry；入口：default
- 视口：1280x900, 390x844, 768x1024

步骤：
- PASS 09 设置页默认开发者关闭
- PASS 09 开启开发者模式（默认关 → 开）
- PASS 09 导航到开发者页面
- PASS 09 手机更多 sheet 打开

| 状态 | 视口 | 截图（相对 out） | 适用通过/适用 | N/A | 溢出 | 最小点击 | 对比度最小 | console/pageerror/unhandled |
|---|---|---|---|---|---|---|---|---|
| settings-off | 1280x900 | `screenshots/s1-09-settings-off-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 100x44 | 6.47:1 | 0/0/0 |
| settings-off | 390x844 | `screenshots/s1-09-settings-off-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 6.47:1 | 0/0/0 |
| settings-off | 768x1024 | `screenshots/s1-09-settings-off-768x1024.png` | 8/8 | 0 | 768<=768 OK | 100x44 | 6.47:1 | 0/0/0 |
| developer-on | 1280x900 | `screenshots/s1-09-developer-on-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 81.33x44 | 6.47:1 | 0/0/0 |
| developer-on | 390x844 | `screenshots/s1-09-developer-on-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 6.47:1 | 0/0/0 |
| developer-on | 768x1024 | `screenshots/s1-09-developer-on-768x1024.png` | 8/8 | 0 | 768<=768 OK | 81.33x44 | 6.47:1 | 0/0/0 |
| more-open | 390x844 | `screenshots/s1-09-more-open-390x844.png` | 8/8 | 0 | 390<=390 OK | 68x44 | 6.47:1 | 0/0/0 |
| more-open | 768x1024 | `screenshots/s1-09-more-open-768x1024.png` | 8/8 | 0 | 768<=768 OK | 68x44 | 6.47:1 | 0/0/0 |

## 10 legacy 生命周期 — PASS

- 标签：default-entry；入口：default
- 视口：1280x900, 390x844
- 不适用检查（not applicable，单列、不计入 PASS）：14 项（D55 旧入口保留；原始观测值与阈值判定照常保留）

步骤：
- PASS 10 从默认入口新建世界（seed=m10-ui-standard-1） — 第 0 月 · 修订 0
- PASS 10 取消 legacy 确认：会话保留
- PASS 10 确认进入 legacy 独立入口
- PASS 10 退出 legacy 后回默认入口：不自动转同档

| 状态 | 视口 | 截图（相对 out） | 适用通过/适用 | N/A | 溢出 | 最小点击 | 对比度最小 | console/pageerror/unhandled |
|---|---|---|---|---|---|---|---|---|
| legacy-confirm | 1280x900 | `screenshots/s1-10-legacy-confirm-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 68x44 | 6.47:1 | 0/0/0 |
| legacy-confirm | 390x844 | `screenshots/s1-10-legacy-confirm-390x844.png` | 8/8 | 0 | 390<=390 OK | 68x44 | 6.47:1 | 0/0/0 |
| legacy-open | 1280x900 | `screenshots/s1-10-legacy-open-1280x900.png` | 1/1 | 7 | 1280<=1280 OK | 50.97x19 | 6.37:1 | 0/0/0 |
| legacy-open | 390x844 | `screenshots/s1-10-legacy-open-390x844.png` | 1/1 | 7 | 390<=390 OK | 50.97x19 | 6.37:1 | 0/0/0 |

#### legacy-open 1280x900 逐项检查适用性（pathname=/legacy.html）

| 检查 | 适用性 | 观测 ok | 观测值/原因 |
|---|---|---|---|
| overflow | not applicable | true | scrollWidth=1280 clientWidth=1280 — 原因：D55 旧入口原样保留：仅场景 10 legacy-open 实际位于 /legacy.html 时七项新壳 presentation 检查不适用（architect 裁定 t_41b5c416 评论 #889）；实测值与失败元素照常保留，console/pageerror/unhandled 与生命周期仍阻断，不计入 PASS |
| tap-targets | not applicable | false | checked=57 过小=[{"label":"input#seed","width":420,"height":33},{"label":"创建世界","width":75.92,"height":35},{"label":"input#months","width":65.78,"height":33},{"label":"推进","width":50.97,"height":35},{"label":"继续暂停的推进","width":50.97,"height":35},{"label":"取消","width":50.97,"height":35}] — 原因：D55 旧入口原样保留：仅场景 10 legacy-open 实际位于 /legacy.html 时七项新壳 presentation 检查不适用（architect 裁定 t_41b5c416 评论 #889）；实测值与失败元素照常保留，console/pageerror/unhandled 与生命周期仍阻断，不计入 PASS |
| disabled-reasons | not applicable | false | [{"label":"推进","problem":"缺少 aria-describedby 关联"},{"label":"继续暂停的推进","problem":"缺少 aria-describedby 关联"},{"label":"取消","problem":"缺少 aria-describedby 关联"},{"label":"保存","problem":"缺少 aria-describedby 关联"},{"label":"导出","problem":"缺少 aria-describedby 关联"},{"label":"加载最新存档","problem":"缺少 aria-describedby 关联"}] — 原因：D55 旧入口原样保留：仅场景 10 legacy-open 实际位于 /legacy.html 时七项新壳 presentation 检查不适用（architect 裁定 t_41b5c416 评论 #889）；实测值与失败元素照常保留，console/pageerror/unhandled 与生命周期仍阻断，不计入 PASS |
| visible-text | not applicable | true | 无内部 ID / 英文错误码 / 本地化键泄漏 — 原因：D55 旧入口原样保留：仅场景 10 legacy-open 实际位于 /legacy.html 时七项新壳 presentation 检查不适用（architect 裁定 t_41b5c416 评论 #889）；实测值与失败元素照常保留，console/pageerror/unhandled 与生命周期仍阻断，不计入 PASS |
| console-errors | applicable | true | consoleErrors=0 pageErrors=0 unhandledRejections=0 unexpected=0 |
| focus-visible | not applicable | false | 选择角色以查看目标调试信息。: 焦点轮廓不可见（style=auto, width=1px） — 原因：D55 旧入口原样保留：仅场景 10 legacy-open 实际位于 /legacy.html 时七项新壳 presentation 检查不适用（architect 裁定 t_41b5c416 评论 #889）；实测值与失败元素照常保留，console/pageerror/unhandled 与生命周期仍阻断，不计入 PASS |
| state-text | not applicable | true | checked=9（全部有文字说明） — 原因：D55 旧入口原样保留：仅场景 10 legacy-open 实际位于 /legacy.html 时七项新壳 presentation 检查不适用（architect 裁定 t_41b5c416 评论 #889）；实测值与失败元素照常保留，console/pageerror/unhandled 与生命周期仍阻断，不计入 PASS |
| contrast | not applicable | true | checked=60 minRatio=6.37 (需 ≥4.5:1) — 原因：D55 旧入口原样保留：仅场景 10 legacy-open 实际位于 /legacy.html 时七项新壳 presentation 检查不适用（architect 裁定 t_41b5c416 评论 #889）；实测值与失败元素照常保留，console/pageerror/unhandled 与生命周期仍阻断，不计入 PASS |

#### legacy-open 390x844 逐项检查适用性（pathname=/legacy.html）

| 检查 | 适用性 | 观测 ok | 观测值/原因 |
|---|---|---|---|
| overflow | not applicable | true | scrollWidth=390 clientWidth=390 — 原因：D55 旧入口原样保留：仅场景 10 legacy-open 实际位于 /legacy.html 时七项新壳 presentation 检查不适用（architect 裁定 t_41b5c416 评论 #889）；实测值与失败元素照常保留，console/pageerror/unhandled 与生命周期仍阻断，不计入 PASS |
| tap-targets | not applicable | false | checked=57 过小=[{"label":"input#seed","width":278.75,"height":33},{"label":"创建世界","width":75.92,"height":35},{"label":"input#months","width":65.78,"height":33},{"label":"推进","width":50.97,"height":35},{"label":"继续暂停的推进","width":50.97,"height":35},{"label":"取消","width":50.97,"height":35}] — 原因：D55 旧入口原样保留：仅场景 10 legacy-open 实际位于 /legacy.html 时七项新壳 presentation 检查不适用（architect 裁定 t_41b5c416 评论 #889）；实测值与失败元素照常保留，console/pageerror/unhandled 与生命周期仍阻断，不计入 PASS |
| disabled-reasons | not applicable | false | [{"label":"推进","problem":"缺少 aria-describedby 关联"},{"label":"继续暂停的推进","problem":"缺少 aria-describedby 关联"},{"label":"取消","problem":"缺少 aria-describedby 关联"},{"label":"保存","problem":"缺少 aria-describedby 关联"},{"label":"导出","problem":"缺少 aria-describedby 关联"},{"label":"加载最新存档","problem":"缺少 aria-describedby 关联"}] — 原因：D55 旧入口原样保留：仅场景 10 legacy-open 实际位于 /legacy.html 时七项新壳 presentation 检查不适用（architect 裁定 t_41b5c416 评论 #889）；实测值与失败元素照常保留，console/pageerror/unhandled 与生命周期仍阻断，不计入 PASS |
| visible-text | not applicable | true | 无内部 ID / 英文错误码 / 本地化键泄漏 — 原因：D55 旧入口原样保留：仅场景 10 legacy-open 实际位于 /legacy.html 时七项新壳 presentation 检查不适用（architect 裁定 t_41b5c416 评论 #889）；实测值与失败元素照常保留，console/pageerror/unhandled 与生命周期仍阻断，不计入 PASS |
| console-errors | applicable | true | consoleErrors=0 pageErrors=0 unhandledRejections=0 unexpected=0 |
| focus-visible | not applicable | true | samples=5 focusVisible=5 bestRatio=10.02 — 原因：D55 旧入口原样保留：仅场景 10 legacy-open 实际位于 /legacy.html 时七项新壳 presentation 检查不适用（architect 裁定 t_41b5c416 评论 #889）；实测值与失败元素照常保留，console/pageerror/unhandled 与生命周期仍阻断，不计入 PASS |
| state-text | not applicable | true | checked=9（全部有文字说明） — 原因：D55 旧入口原样保留：仅场景 10 legacy-open 实际位于 /legacy.html 时七项新壳 presentation 检查不适用（architect 裁定 t_41b5c416 评论 #889）；实测值与失败元素照常保留，console/pageerror/unhandled 与生命周期仍阻断，不计入 PASS |
| contrast | not applicable | true | checked=60 minRatio=6.37 (需 ≥4.5:1) — 原因：D55 旧入口原样保留：仅场景 10 legacy-open 实际位于 /legacy.html 时七项新壳 presentation 检查不适用（architect 裁定 t_41b5c416 评论 #889）；实测值与失败元素照常保留，console/pageerror/unhandled 与生命周期仍阻断，不计入 PASS |

## 11 模态键盘 — PASS

- 标签：default-entry；入口：default
- 视口：1280x900, 390x844

步骤：
- PASS 11 从默认入口新建世界（seed=m10-ui-standard-1） — 第 0 月 · 修订 0
- PASS 11 模态键盘：Tab/Shift+Tab 圈定
- PASS 11 Esc 关闭且焦点回触发器

| 状态 | 视口 | 截图（相对 out） | 适用通过/适用 | N/A | 溢出 | 最小点击 | 对比度最小 | console/pageerror/unhandled |
|---|---|---|---|---|---|---|---|---|
| dialog-focused | 1280x900 | `screenshots/s1-11-dialog-focused-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 68x44 | 6.47:1 | 0/0/0 |
| dialog-focused | 390x844 | `screenshots/s1-11-dialog-focused-390x844.png` | 8/8 | 0 | 390<=390 OK | 68x44 | 6.47:1 | 0/0/0 |

## 12 长推进取消或中断 — PASS

- 标签：default-entry, staged；入口：default
- 视口：1280x900, 390x844
- 预期错误白名单（fault-injection）：`m10 staged interruption fault-injection`

步骤：
- PASS 12 从默认入口新建世界（seed=m10-ui-standard-1） — 第 0 月 · 修订 0
- PASS 12 取消长推进：已提交月保留 — month=1 committed=0
- PASS 12（staged）受控中断：非 natural 死亡 fixture，强制终止工作线程

| 状态 | 视口 | 截图（相对 out） | 适用通过/适用 | N/A | 溢出 | 最小点击 | 对比度最小 | console/pageerror/unhandled |
|---|---|---|---|---|---|---|---|---|
| advance-cancelled | 1280x900 | `screenshots/s1-12-advance-cancelled-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 81.33x44 | 6.47:1 | 0/0/0 |
| advance-cancelled | 390x844 | `screenshots/s1-12-advance-cancelled-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 6.47:1 | 0/0/0 |
| advance-interrupted | 1280x900 | `screenshots/s1-12-advance-interrupted-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 68x44 | 6.47:1 | 0/1/0 |
| advance-interrupted | 390x844 | `screenshots/s1-12-advance-interrupted-390x844.png` | 8/8 | 0 | 390<=390 OK | 68x44 | 6.47:1 | 0/1/0 |

## 13 锁竞争 — PASS

- 标签：fixture；入口：dedicated
- 视口：1280x900, 390x844

步骤：
- PASS 13 tabA 从默认入口新建世界（seed=m10-ui-standard-1） — 第 0 月 · 修订 0
- PASS 13 两个真 tab：第二 tab 只读、写全禁因
- PASS 13 第一标签关闭后第二标签重试恢复写权限

| 状态 | 视口 | 截图（相对 out） | 适用通过/适用 | N/A | 溢出 | 最小点击 | 对比度最小 | console/pageerror/unhandled |
|---|---|---|---|---|---|---|---|---|
| lock-conflict | 1280x900 | `screenshots/s1-13-lock-conflict-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 81.33x44 | 6.47:1 | 0/0/0 |
| lock-conflict | 390x844 | `screenshots/s1-13-lock-conflict-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 6.47:1 | 0/0/0 |

## 14 存储与渲染错误 — FAIL

- 标签：fault-injection；入口：dedicated
- 视口：1280x900, 390x844
- 失败原因：14 渲染错误清除后菜单恢复可用 — 跳到主要内容 忍者编年史 尚无打开的会话 自己 近况 天下 人物 编年史 管理 存档 设置 开始 忍者编年史 标准与传承 · 阶段 1 · 统一界面 开始 新建世界 继续 还没有已登记的存档，请先新建或导入世界。 选择 .shinobi-ui.json 存档文件后先预检；预检只读取信息，确认前不会替换当前会话。 导入存档文件 预检导入 请先选择 .shino
- 预期错误白名单（fault-injection）：`fault-injection`, `injected`

步骤：
- PASS 14（fault-injection）catalog 读取失败
- PASS 14 quota 从默认入口新建世界（seed=m10-ui-standard-1） — 第 0 月 · 修订 0
- PASS 14（fault-injection）保存配额失败
- PASS 14 crash 从默认入口新建世界（seed=m10-ui-standard-1） — 第 0 月 · 修订 0
- PASS 14（fault-injection）worker 崩溃 → 禁止续写 → 重载恢复
- PASS 14 render 从默认入口新建世界（seed=m10-ui-standard-1） — 第 0 月 · 修订 0
- PASS 14（fault-injection）页面渲染错误被错误边界捕获

| 状态 | 视口 | 截图（相对 out） | 适用通过/适用 | N/A | 溢出 | 最小点击 | 对比度最小 | console/pageerror/unhandled |
|---|---|---|---|---|---|---|---|---|
| catalog-warning | 1280x900 | `screenshots/s1-14-catalog-warning-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 68x44 | 6.47:1 | 0/0/0 |
| catalog-warning | 390x844 | `screenshots/s1-14-catalog-warning-390x844.png` | 8/8 | 0 | 390<=390 OK | 68x44 | 6.47:1 | 0/0/0 |
| save-error | 1280x900 | `screenshots/s1-14-save-error-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 68x44 | 6.47:1 | 0/0/0 |
| save-error | 390x844 | `screenshots/s1-14-save-error-390x844.png` | 8/8 | 0 | 390<=390 OK | 68x44 | 6.47:1 | 0/0/0 |
| render-error | 1280x900 | `screenshots/s1-14-render-error-1280x900.png` | 8/8 | 0 | 1280<=1280 OK | 116x44 | 6.47:1 | 0/1/0 |
| render-error | 390x844 | `screenshots/s1-14-render-error-390x844.png` | 8/8 | 0 | 390<=390 OK | 78x44 | 6.47:1 | 0/1/0 |

失败断言：
- 14 渲染错误清除后菜单恢复可用 — 跳到主要内容 忍者编年史 尚无打开的会话 自己 近况 天下 人物 编年史 管理 存档 设置 开始 忍者编年史 标准与传承 · 阶段 1 · 统一界面 开始 新建世界 继续 还没有已登记的存档，请先新建或导入世界。 选择 .shinobi-ui.json 存档文件后先预检；预检只读取信息，确认前不会替换当前会话。 导入存档文件 预检导入 请先选择 .shino

## 未验证 (unverified)

- Safari / Firefox 与读屏软件未验证：本工具仅使用 playwright-core 驱动本机 Chromium/Brave。
- 离线缓存与 Service Worker 未验证。
- 真实手机触摸与低内存峰值未验证：390×844 仅为桌面 Chromium 视口模拟，不是真机测试。
- 长档（多月/大历史）渲染性能与加载时间、worker 体积、gzip 预算未在矩阵内断言。
- 场景 12 的死亡/中断为受控 staged fixture，不称为 natural；自然死亡未出现时不伪造。
- 场景 13 的“旧标签页迟到响应不覆盖新档”由 tests/ui/session.test.ts 等单测覆盖，本矩阵只验证两真 tab 的只读锁与关闭后重试。
- 场景 14 为 fault-injection（独立 profile 注入 catalog 读失败 / 保存配额失败 / worker 崩溃 / 页面渲染错误），不用于自然可玩证据，不声称真实磁盘耗尽。
