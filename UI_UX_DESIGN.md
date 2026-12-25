# Interface specification

> 分支 `claude/rebuild-game` 重写了实现。这份文档描述的是设计或旧实现，与新代码不同之处见 [重做说明](docs/REBUILD.md)。

M1 currently ships a responsive diagnostic/observer page, not the full
campaign UI. It uses readable typography, a muted palette, original styling,
keyboard-visible focus, reduced-motion behavior and textual status messages.
The inspector is marked DEBUG / OMNISCIENT. Mobile and non-Chromium validation
remain unverified.

| View | Essential behavior |
|---|---|
| Personal dashboard | Health, energy, age, current activity, goals, resources, actionable choices |
| Time controls | Month/year/five years/until event, progress, cancel, pause reasons |
| Map | Provinces, settlements, travel routes, known political overlays, selectable destinations |
| Settlement | Available services, people, contracts, training and travel |
| Family | Directed relationships, genealogy, heirs and succession |
| Techniques | Known versus mastered, prerequisites, research and teaching |
| Combat | Preparation, conditional orders, outcome and injury report |
| Organization | Role-gated policies, officers, treasury and orders |
| Chronicles | Searchable events, biographies, artifacts, objective versus perceived history |
| Campaign manager | Saves, import/export, later checkpoints and branches |
| Debug | NPC inspector, world inspector, simulation metrics; clearly marked sandbox |

M1's current diagnostic page implements world controls, revision/calendar/hash
summary, saved-world compatibility and migration actions, an autonomous
character roster, the objective inspector, event/activity logs, save/export/
import and migration. Disabled migration controls expose a text reason. It
does not yet implement the personal dashboard, map, family, combat, settlement
or campaign loop listed above.

## Interaction rules
Every action displays cost, duration, prerequisites and known risks; unknown facts remain unknown. Disabled actions explain why. Important events interrupt with clear choices; routine events summarize. Mobile uses stacked panels and touch targets; desktop uses map/detail layout. Keyboard navigation, visible focus, contrast, reduced motion and non-color status cues. Loading and failure states never imply committed actions before worker acknowledgement.

## MVP acceptance
Create/select character, train, travel, take contract, fight, recover, inspect family, advance time, succeed to heir and export/import without developer console. Test narrow mobile and desktop layouts. Exact art direction and title require director review.

## 现有页面与操作步骤（M8）

| 任务 | 步骤 | 失败时 |
|---|---|---|
| 新建世界 | 输入种子 → 选起点年代 → 创建 → 看前史进度 → 进入世界 | 显示原因，保留输入；可取消，不留残余 |
| 选起点角色 | 展开名单 → 选择 → 确认 | 已过起始月、已选过或不在主线时禁用并说明 |
| 推进 | 选月数 → 推进 → 看进度 → 查看新事件 | 取消后保留已完成的月份 |
| 快照 | 输入 1 至 40 字名称 → 保存 | 满 4 个时提示先删除 |
| 恢复 | 选快照 → 输入新分支名 → 确认 | 总是创建新分支，不覆盖当前世界 |
| 切换分支 | 选分支 → 打开 | 被其他标签页占用时只读并说明 |
| 查历史 | 选六类之一 → 选条目 → 看时间线 | 档案不完整时明确标注 |
| 分享 | 导出文件；或选择文件 → 校验 → 导入 | 显示具体拒绝原因，不写入部分数据 |

M9 恢复个人、人际、合约、战斗、权限和文明区块，见 [M9 设计](docs/M9_DESIGN.md) §3.5；模组管理器和编辑器见 §8、§9。M10 的家庭、职业、情报和辅助页面见 [M10 设计](docs/M10_DESIGN.md) §12。

## 所有控件的统一规则

1. 点击后立即显示进行中；只有 worker 确认保存后才显示完成。
2. 禁用的控件旁写出第一条未满足的条件，不只变灰。
3. 有随机结果的操作，在确认前显示概率；不可逆的操作需要第二次确认。
4. 错误提示包含：发生了什么、数据是否已改变、下一步可以做什么。
5. 不向玩家显示内部 ID 或英文代码。拒绝码放在可展开的「技术信息」中。
6. 手机宽度 390 像素时单列排列，触控目标至少 44 × 44 像素，页面不横向滚动。
7. 对话框打开时焦点进入，关闭后回到触发按钮；Esc 等于取消。
8. 状态不只用颜色区分。
