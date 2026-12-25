# Autonomous NPC architecture

> 分支 `claude/rebuild-game` 重写了实现。这份文档描述的是设计或旧实现，与新代码不同之处见 [重做说明](docs/REBUILD.md)。

The current M1 prototype uses AI-controlled characters with versioned goals,
one active training/travel activity, fixed-point hierarchical utility
selection and a bounded decision history. Temperament, learned values, needs,
beliefs, relationships, faction policy and multi-step plans remain deferred.
The observer inspector is explicitly debug/omniscient and does not represent
character knowledge.

## Decision cycle
M1 order is calendar/age update, existing activity and open-goal progress,
then decisions only for characters idle at month start. Training offers one
one-month action per feasible skill goal; travel offers the deterministic
shortest route per feasible location goal. Infeasible goals are omitted and
persist reason codes. Goal utility factors are progress, urgency, feasibility
and continuity with versioned integer weights `4500, 1500, 2500, 1500`.
Action utility factors are goal fit, expected progress, duration cost and
feasibility with weights `5000, 2500, 1000, 1500`. Apply the 500-point
previous-goal deadband before seeded tie-breaking; a continuously feasible
goal at 120 wait months receives starvation priority. Exact formulas and event
order are specified in `docs/M1_DESIGN.md`.

## Activities and plans
Activity fields: actor, kind, target, start, remaining duration, reserved resources, interruption policy, progress and outcome. Plans contain bounded steps with prerequisites; failure releases reservations and triggers replan. Examples: train to qualify, travel to teacher, seek employment, recover from injury, protect family, research technique. NPC may abandon an order if infeasible or conflicting with survival or values; record reason and consequences.

## Psychology and knowledge
Temperament changes slowly; values evolve through education and experiences; emotional states decay. Relationships are directed and multidimensional (trust, affection, fear, obligation, rivalry proposed). Memory records perceived event, participants, salience, confidence and time; consolidate low-salience memories without deleting significant facts from objective archive. Beliefs can be wrong. No omniscient NPC targeting.

## Scheduling
Critical NPCs monthly/event-driven; active NPCs scheduled; distant minor characters quarterly/annual aggregate where valid; deceased never act. Promote relevant NPCs on proximity, kinship, leadership or major events. Tier changes preserve health, commitments, resources and history. Player automation invokes same engine with explicit preferences.

## Inspector
M1 inspector shows age, location, open goals, activity, stored decision-time
factors/scores, selected IDs, tie evidence and recent decisions. It is marked
DEBUG / OMNISCIENT and exposes objective state. Injury interruption and
belief-driven choices remain future tests; M1 covers feasibility, starvation,
goal cycles, travel/training progression, replay and seeded multi-run
distributions. Evidence and limits are listed in `docs/M1_TEST_PLAN.md`.

## 决策的完整步骤（M8 现状）

每月在合约、死亡、继承和政治结算之后执行一次。

1. 取本月初空闲、仍在世、不受玩家控制、不在灵界的角色，按稳定 ID 升序。当月刚完成活动的角色下个月才决策。
2. 列出未完成目标。不可行的跳过，并记录原因码。
3. 计算目标因子，均为 0 到 10,000 的整数：
   - 进度 `min(10000, floor(10000 × 当前 / 目标))`；
   - 紧迫 `min(10000, floor(10000 × 等待月数 / 24))`；
   - 可行性 10,000；
   - 连续性：是上次目标则为 10,000，否则为 0。
4. 目标分是四个因子按 4,500、1,500、2,500、1,500 的加权平均。
5. 有目标已等待 ≥120 个月时，直接选等待最久的，跳过第 6 步。
6. 否则取最高分。若上次目标的分数与最高分相差不超过 500，保留上次目标。仍有并列，用随机流 `character.ai` 抽取。
7. 为选中的目标列出动作，计算目标契合 10,000、预期进展、时长代价 `10000 − min(10000, floor(10000 × 月数 / 12))` 和可行性，按 5,000、2,500、1,000、1,500 加权，取最高。
8. 开始活动，写 `goal_selected` 与 `activity_started`，保留最近 32 条决策 ID。
9. M3 起 NPC 不再自行开始旅行；M8 沿用。M10 求医等动作会重新放开受限旅行。

合约接受、机构补缺、研究、建村、宣战、契约和觉醒由各自的月度阶段决定，不走上面的评分。规则见 M3、M6、M7 设计。

## 后续扩展

- M9：NPC 遇到带选项的模组规则时，在可执行选项中选权重最大的，见 [M9 设计](docs/M9_DESIGN.md) §7.5。
- M10：性格修正、休息、求医、教学、信念，见 [M10 设计](docs/M10_DESIGN.md) §2、§3。
- 多步计划、按距离降低更新频率：未排期。当前上限是 128 名在世角色，全部每月更新；只有在提高人数上限时才需要分级调度。
