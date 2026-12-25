# Simulation rules

> 分支 `claude/rebuild-game` 重写了实现。这份文档描述的是设计或旧实现，与新代码不同之处见 [重做说明](docs/REBUILD.md)。

This file is an index, not a second implementation spec. Current behavior and
machine-checkable invariants belong in source, schemas and tests. Milestone
contracts and their evidence are in [M0](docs/M0.md), [M1](docs/M1_DESIGN.md),
[M2](docs/M2_DESIGN.md), [M3](docs/M3_DESIGN.md), [M4 combat](COMBAT_DESIGN.md)
and [data schema](DATA_SCHEMA.md).

## Design principles

Legitimate extinction, defeat and collapse are not automatically defects.
Balance should be judged across reproducible seed distributions; numeric rates
remain provisional unless an approved decision says otherwise. Do not grant a
hidden protagonist advantage by default.

Later milestones: [M6](docs/M6_DESIGN.md), [M7](docs/M7_DESIGN.md),
[M8](docs/M8_DESIGN.md); designed but not implemented:
[M9](docs/M9_DESIGN.md), [M10](docs/M10_DESIGN.md).

## 每月结算顺序（M8）

任何一步失败，整月不生效，状态与存档都停在上个月。实现见 `src/simulation/core/monthCore.ts`。

| 步 | 内容 |
|---:|---|
| 1 | 校验当前状态 |
| 2 | 月份加一，更新年龄，写 `month_advanced` |
| 3 | 推进训练、教学和旅行；处理到达 |
| 4 | 健康恢复：生命 +50，能量 +100，上限 1,000；伤势剩余月数 −1 |
| 5 | NPC 俘虏逃脱 |
| 6 | 定居点生产与消耗 |
| 7 | 合约完成与过期 |
| 8 | NPC 接受合约，可立即交付的当场交付 |
| 9 | 年龄死亡；结算死者的合约、俘虏和继承 |
| 10 | 家族首领更替；清理死者健康记录 |
| 11 | 办公室与控制权 |
| 12 | 空闲 NPC 决策 |
| 13 | M6：制度经济 → 知识 → 制度 → 村庄 → 国家 → 战争 |
| 14 | M7：遗迹 → 生物 → 契约 → 灵界 → 觉醒 |
| 15 | 整理事件与档案，完整校验 |
| 16 | 提交；受控角色死亡优先于焦点角色死亡触发暂停 |

M9 在第 14 步之后加入规则与剧本。M10 的插入点见其设计 §10。

## 统一计算规则

- 只用整数。除法向下取整；概率用万分比，抽取为 `nextInt(10000) < 概率`。
- 每个系统用自己的命名随机流，一个系统多抽一次不影响其他系统。
- 遍历一律按稳定 ID，不依赖插入顺序。
- 资源只能转移、生产或消耗并记账；余额不为负；货币总量恒为 144。
- 规则函数不读时钟、不联网、不访问存储。
