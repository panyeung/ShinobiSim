# Game design v1.0

> 分支 `claude/rebuild-game` 重写了实现。这份文档描述的是设计或旧实现，与新代码不同之处见 [重做说明](docs/REBUILD.md)。

## Vision
Live one life within a civilization that does not revolve around you. Continue through a legacy character when the current life ends. There is no mandatory final boss or scripted historical destination. Original setting, names, art and lore; inspiration is not permission to copy protected content.

## Core loop
Inspect personal situation and known world → choose goals, activities or orders → advance time → resolve actions and NPC decisions → inspect consequences → adapt. Training, travel, employment, missions, family, research and politics compete for time and resources. Routine activity can be delegated; critical decisions interrupt advancement. Manual, assisted and observer modes share the same rules.

## World and eras
Fixed geography supports dynamic settlements, territories, clans and states. Warring Clans is default; village founding, national consolidation, war, peace and collapse emerge from conditions rather than a fixed calendar. Civilians produce resources and hire ninja organizations; contracts arise from actual needs. Population outside named characters is aggregated. See WORLD_GENERATION and SIMULATION_RULES.

## Character life
Create a random birth, balanced custom character, unrestricted sandbox character, select a living NPC or observe. Childhood can be simulated or skipped using the same world rules. Aptitude, learned skills, health, knowledge, relationships and authority are distinct. Classless careers include warrior, healer, researcher, teacher, artisan and administrator. Institutions issue qualifications; competence alone does not grant rank. Practice, instruction, resources and age affect growth with diminishing returns.

## Power and knowledge
Combine hereditary, martial, elemental, spiritual, forbidden and scholarly paths. These are descriptive paths, not classes. Separate innate potential, current ability, mastery and social rank. Soft ceilings, costs, counters, aging and knowledge loss prevent automatic generational inflation. Rare breakthroughs may change possibilities, but later generations need not be stronger. Techniques consist of validated components and have provenance, prerequisites, costs and mastery. NPCs invent, teach, steal, forget and rediscover knowledge. Research requires time, materials and expertise; failed experiments have consequences.

## Family and legacy
Children inherit probabilistic traits, not complete skills or personalities. Education and social environment shape values. Preserve genetic, intellectual, material, political and historical legacies separately. Eligible successors include descendants, relatives, adopted heirs and disciples; they already exist and retain their own lives. Property and offices transfer according to institutional rules, not automatically with player control. In M2, succession transfers focus to an eligible heir. If no eligible heir exists, the world returns to observer mode. Voluntary retirement rules remain open.

## Society and authority
Players command only what their current role permits. A leader appoints officers, sets policy and issues orders; autonomous subordinates may refuse, fail or reinterpret orders. Clans and institutions possess membership, purpose, governance, doctrine, resources, offices and succession rules. They can reform, split, merge and dissolve. Civilian governments and ninja organizations may coexist, ally, integrate or compete. War has objectives and costs; peace is possible without annihilation.

## Combat and health
Duels, squads and eventually armies use shared underlying rules at different resolutions. Conditional orders, preparation, terrain, information and counters matter. Defeat may cause retreat, capture, injury or death. Persistent injuries affect abilities; treatment depends on knowledge and access. Aging, disease, psychological trauma, energy-network damage and spiritual conditions develop over time. NPCs and player share mortality rules. No hidden plot armor in default mode.

## Supernatural and equipment
Human society is the initial layer; ruins, artifacts, legendary creatures, spiritual societies and extraordinary transcendence expand later. Creatures have independent goals, memory and obligations. Contracts are relationships, not free powers. Significant artifacts retain maker, ownership and history; ordinary supplies stack. Equipment changes capabilities, not just power scores. Limited modular crafting and knowledge transmission; detailed supply chains deferred.

## Information and narrative
Separate objective facts from beliefs. Rumors, messages, espionage and institutional intelligence have sources, confidence and delays. Omniscience is a UI option, not knowledge granted to the character. Objective history, personal memory, institutional accounts and myths may disagree. Legends Mode links people, families, places, techniques, artifacts and events. Offline narrative templates are authoritative presentation; optional AI prose never changes simulation facts.

## Difficulty and interface
Default equal rules for NPCs and player. Global sandbox modifiers and explicit player-only cheats are separate; interventions are logged. Optional presets and restricted-save modes are later work. Personal dashboard, world map, settlement menus, relationships, role-dependent management, combat preparation and history views adapt to the current character. Desktop and mobile browser support; no 3D requirement.

## Product boundaries
Local-first single player; optional cloud backups, sharing and narration later. Data-driven modding evolves toward visual editors and total conversions. MVP prioritizes three-generation play over scope, visual spectacle or deadlines. See specialized specifications for proposed implementation.

## 核心循环的具体步骤

以上是已批准的愿景。本节写明每一步怎么发生，以及在哪个阶段可用。M9、M10 只有设计，尚未实现。

| 步骤 | 玩家做什么 | 系统做什么 | 阶段 |
|---|---|---|---|
| 1. 开局 | 输入种子，选起点年代，选择或创建角色 | 建立 72 人的世界，按需推进前史，一次性保存 | 现有角色 M8；其他创建方式 M10 |
| 2. 查看 | 看健康、技能、位置、关系、合约和目标 | 只读查询，不推进时间 | M5 起 |
| 3. 选择行动 | 训练、旅行、接约、教学、战斗、探索等 | 显示成本、时长、条件和风险；不可用时说明原因 | M5、M6 可用；M8 未接入；M9 恢复 |
| 4. 提交 | 确认命令 | 校验 → 结算 → 写事件 → 保存；任一步失败则全部不变 | 全部阶段 |
| 5. 推进 | 选 1 至 600 个月 | 每月独立结算并保存；可在月份之间取消 | 全部阶段 |
| 6. 中断 | 处理死亡等重要事件 | 该月先保存，再暂停 | 死亡 M2 起；其他类型 M10 |
| 7. 查看结果 | 看本月事件和变化 | 事件档案只追加 | M2 起 |
| 8. 继承 | 死亡后接管继承人，或进入观察者模式 | 按后代、血亲、社会子女、弟子的顺序选；同层取年长者，再取 ID 小者 | M2 起；自愿退隐 M10 |

每月一个角色同时只有一项活动。训练每次 1 个月；旅行按最短路线逐段推进；教学 12 个月；合约运送 1 至 24 个月；战斗当场结算，每月全世界最多一场。

## 愿景与阶段对照

| 愿景 | 已有 | 缺少部分的设计 |
|---|---|---|
| 创建方式 | 默认角色、历史起点、选择在世角色 | [M10](docs/M10_DESIGN.md) §7 |
| 职业与资格 | 4 种职业名称，无机制效果 | M10 §4 |
| 性格、信念 | 目标评分、五维关系、记忆 | M10 §2、§3 |
| 疾病与医疗 | 伤势、恢复、年龄死亡 | M10 §5 |
| 伴侣与生育 | 手动出生命令、遗传 | M10 §6 |
| 辅助游玩 | 无 | M10 §9 |
| 遗迹、文物、觉醒 | 规则已有，部分内容拿不到 | [M9](docs/M9_DESIGN.md) §4 |
| 规则、编辑器、总转换 | 无 | M9 §5–§9 |
| 间谍、宗教、组织合并与分裂 | 无 | 未排期，见 [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md) |

## 难度与公平

- 玩家与 NPC 使用相同的规则、概率和上限，包括死亡、觉醒和医疗。
- 没有隐藏保护。提高存活率只能通过明示的沙盒设置，使用后有记录。
- 不可替代的资源（觉醒名额、文物）不为玩家预留。
