# M4 战斗设计

> 分支 `claude/rebuild-game` 重写了实现。这份文档描述的是设计或旧实现，与新代码不同之处见 [重做说明](docs/REBUILD.md)。

状态：2026-12-05 M4 开发已获授权；共享契约已由 OpenCode2 独立复核通过并冻结。下列规则是实现契约，不代表已实现行为。实际 producer 组合、持久化往返、性能/平衡与浏览器试玩仍属实现验收。M3 已获总监验收；历史验收范围见 `docs/M3_TEST_PLAN.md`。

## 目标与范围

M4 在已验收的 M3 世界中提供可复现的单挑和小队战斗、条件式命令、持久伤势、恢复、撤退、俘获和死亡。单方最多 3 人，战斗最多 8 回合。复用 TypeScript、Zod、内容注册表和确定性随机流，不增加运行时依赖。

M4 不做军队、战争宣告、自动外交、开放式地形网格、玩家编写脚本、自动技术发明或超自然能力。遭遇只由明确命令开始，不因角色相遇自动开战。M3 世界、经济、合约、权限和存档兼容规则继续有效。

## R1：遭遇入口、资格与权限

新增 `start_combat` 公共命令。调用者必须是当前受控且在世角色，并列在己方队伍中。每方 1–3 人；所有参与者必须同省、在世、未被俘、生命值大于 0、没有进行中的活动；双方名单互斥。空队、重复 ID、同人双边、第四名队员、死者、失能者、俘虏、异省或忙碌角色拒绝，且不改变世界、随机流、档案、revision、预算计数或命令结果。

每个世界月最多一场已提交遭遇。完整验证档案重建 `currentMonthCombatEncounterCount`，引擎在遭遇事务中原子增加它。相同 commandId 重试沿用现有幂等结果；不同命令并发争用只允许一笔提交。战斗最多 8 回合，不保存半场战斗，不推进日历。

`mode` 为 `sparring` 或 `hostile`；目标为 `defeat`、`escape`、`capture` 或 `protect`，并严格使用互斥联合类型。生命值为0表示失能但仍在世，只有显式 `character_died` 才表示死亡。`defeat` 的指定敌方全员死亡、失能或被俘时成功；己方全员死亡、失能或被俘且尚未成功时失败。`escape` 指定一名己方角色，竞技场必须配置至少一个出口；该角色在死亡、失能或被俘前成功执行有出口的 `retreat` 时成功，若先死亡、失能或被俘则失败。成功撤退的地图落点仍是遭遇省份，因为地图只记录省份位置；角色退出遭遇且不能继续行动。`capture` 指定一名敌方目标；该目标被 `restrain` 俘获时成功，目标先死亡或己方全员死亡、失能或被俘时失败。`protect` 指定一名己方保护对象；该角色死亡或被俘时立即失败；否则敌方全员死亡、失能或被俘时成功。每个动作及其死亡/释放级联完整结算后检查终态；保护对象死亡/被俘优先判失败，其余目标先判成功再判失败。终态 `outcome` 严格为 `objective_succeeded`、`objective_failed` 或 `stalemate`；第八回合结束仍未成功或失败则为 `stalemate`。撤退只允许用于合法的 `escape` 目标。`sparring` 不接受 `capture` 目标，不能产生俘获或死亡；`hostile` 可以产生重伤、俘获和死亡。

受控角色可由玩家指挥；己方其他角色默认使用注册表 NPC 策略。玩家要覆盖任何队友策略，必须持有战斗省份的 `combat.command:<provinceId>` 权限。M4 从办公室的 `settlementId` 经版本化内容中的聚落→省映射派生省份权限，不在办公室状态重复存储省份：P1–P6 分别由 S1–S6 的办公室持有；P7–P8 没有办公室映射，不能下达队友覆盖命令。此权限由其办公室授予、可委托，但只可委托该办公室实际拥有的权限子集。M4 版本化权限 schema 使用 `account.spend:<settlementId>`、`contract.issue:<settlementId>`、`combat.command:<provinceId>`；办公室可持有三项权限，单条委托仍最多两项，M2/M3 schema 与限制保持冻结。M4 的委托验证器允许 combat 省份权限，且只接受从该办公室聚落映射出的省份。P7/P8 的遭遇仍允许玩家指挥受控角色；对队友的覆盖命令因无对应办公室授权而以 `OFFICE_PERMISSION_DENIED` 原子拒绝。敌方名单是一次明确挑战，不授予敌方日常控制权。

`start_combat` 必须提供 `interruptionPolicy: 'none' | 'important-events'`，提交结果遵循该 M3 暂停策略。参战资格要求角色没有活动，包括合约绑定旅行；因此战斗死亡不会附带绑定旅行中断级联。

## R2：回合、距离与动作

竞技场必须声明 `initialDistance`（`close`、`middle` 或 `far`）；初始内容统一使用 `middle`。无格子的距离模型为交战双方角色对之间的三段距离，每一对在开场都从竞技场初始距离开始。`advance` 只把动作角色与所选目标之间的距离向 `close` 移动一段；其他角色对距离不变。攻击可达性按该角色对距离与技术的允许距离检查。

每回合按敏捷从高到低行动，同值按稳定角色 ID 升序；每名可行动角色每回合最多一个动作。凡本场曾被俘的角色（包括已获释者）立即永久退出本场，不可再作为任何动作的行动者或目标，也不进入默认目标选择；其 ID 仍保留在 `capturedCharacterIds`。基础动作是 `advance`、`strike`、`guard`、`feint`、`restrain`、`assist`、`retreat` 和 `finish`。`restrain` 只对 `hostile` 中仍在世、从未在本场被俘且失能的敌方可用；合法时必定成功且不掷随机数，设置 `captivity`、发一条 `combat_capture_created`，目标立即退出本场行动名单。每名角色每场遭遇最多被俘一次；两队合计最多六名参战者，因此每场最多六条捕获事件。`guard` 不需目标或能量；本回合承受的下一次攻击使用 R4 的75点防守减伤，未被攻击则在回合结束失效。`feint` 对本场未暴露的有效敌方目标必定成功、不造成伤害或消耗随机数；目标从该动作后至回合结束满足 `target_exposed` 条件，不额外改变命中率或伤害。`assist` 仅能指定己方在世、从未在本场被俘且生命值为0的队友；行动者须有至少100能量，支付100能量并将队友生命值设为1。该队友可在尚未轮到自己的本回合行动，但不会获得额外行动。`finish` 仅能指定 `hostile` 中仍在世、从未在本场被俘、生命值为0的敌方；合法时必定杀死目标，不掷随机数并触发同一原子 M3 死亡事务；`sparring` 中不可用。其余技术只由已校验数据定义，包含距离、能量成本、技能 ID、命中修正、伤害类型、伤区、目标限制及可反制动作；禁止可执行代码。

生命值与能量均为整数 0–1000，存于 `HealthState`，不覆写角色基础属性。每月健康阶段恢复 50 生命值和 100 能量，封顶 1000；遭遇开场不补满。生命值为 0 表示失能但仍在世，不会自动死亡。

M4 v1 的可执行内容子集仅绑定 `hostile_living`、`hostile_incapacitated`、`blunt` 和空 `counterTechniqueIds`。schema 仍保留其他枚举值，但当前绑定器会拒绝目标规则 `ally_incapacitated`/`self`/`none`、`cutting`/`piercing` 及非空反制列表；这些值须先在后续 R2/R4 契约中定义可执行语义并通过独立测试，不能作为已支持技术发布。

## R3：条件式命令

每名角色至多8条有序规则，最后一条必须是无条件 `guard` 后备动作。每回合执行第一条条件成立且动作可用的规则；不可用动作跳过并继续。条件为自身能量低于阈值、自身生命值低于阈值、仍在世且未被俘的友方失能、目标暴露、竞技场出口开放、无条件。能量和生命值原值0–1000映射到基点 `floor(value × 10)`；阈值为0–10000基点，比较严格小于，等于阈值不成立。成功 `feint` 使目标从动作完成后至本回合结束暴露，随后清除。所有命令和策略均为封闭 schema 数据，不是脚本。

动作只取 R2 枚举。目标无效、距离不足、能量不足、目标不再暴露或状态不符时，跳过该规则。最后一条后备动作必须是 `guard`，不需目标、能量或其他状态条件，对任何可行动角色始终可用。玩家给受控角色命令；NPC 用确定性内容策略。不得临时生成未配置动作。

## R4：命中、伤害与确定性

命中使用有效敏捷、有效专注、竞技场和动作修正；伤害使用有效力量、技能熟练度和防守减伤。属性基点为 0–10000。

```text
命中基点 = clamp(1500, 9500,
  6500 + floor((攻击者敏捷 - 防守者敏捷) / 4)
       + floor((攻击者专注 - 防守者专注) / 8)
       + 场地修正 + 动作修正)

伤害 = clamp(50, 250,
  200 + floor(攻击者力量 / 100)
     + floor(技能熟练度基点 / 100) - 防守减伤)
```

技能基点来自该技术内容记录的 `skillId`；角色没有该技能时 `xp=0`。复用 `calculateMasteryBP(xp)`：`floor(10000*xp/(xp+1000))`，`xp` 必须是非负安全整数，结果范围 `0..9999`。不增加第二套熟练度换算。防守减伤为 75，其他动作减伤为 0。战斗动作只消费命名随机流 `combat.actions`，按回合、行动先后序、稳定角色 ID 的顺序消费，且只对实际发生的随机判定掷骰；逃脱只消费 `captivity.escape`，按月度健康阶段角色稳定 ID 顺序消费，只有存在有效看守时掷骰，玩家与 NPC 共用该流，零看守不消费随机数。相同版本、内容哈希、种子、命令和档案必须产生相同事件和状态哈希；不得读取墙钟、区域设置或不稳定枚举顺序。

规则未指定目标时，选当前可达、仍在本场且从未被俘、生命值最低的敌人，再按稳定角色 ID 破同值。第八回合末未达目标为平局，不补发胜利、不自动处死或俘获角色。

## R5：伤势、恢复、俘获与死亡

M4 `HealthState` 为每名角色记录：`vitality`、`energy`（各为整数0–1000）；最多四条按伤区唯一的伤势（`area` 为四个伤区之一、`level` 为整数1–3、`remainingRecoveryMonths` 为整数1–8）；可空的 `captivity`（非空 `captorCharacterId`、非负 `capturedMonthIndex`）；以及可空的 `lastEscapeAttemptMonthIndex` 和 `lastCaptivityExitMonthIndex`。所有非空月索引必须不大于当前月。这两个时间戳在角色脱离俘获后仍保留；M3→M4 初值均为null，存档从v3/v4事件重建。M4 schema 校验数值范围、伤区唯一性、所有 captor 引用和被俘角色仍在世；活动俘获中的 captor 与 captive ID 不同，captor 必须在世且未被俘。创建俘获时要求双方同省，该事实由 `combat_capture_created` 的 captor/captive 参与者、payload `provinceId`、遭遇省份及当时位置共同校验；此后看守无需留在原省。俘虏不能充当 captor；captor 可看守多名俘虏。captor 死亡或被俘时立即释放其全部俘虏。死亡清理将死者生命值、能量设为0，并清除俘获和当前伤势；生命值为0的在世角色可保留伤势。

生命值为0表示失能，不代表死亡；死亡只由 M2 年龄死亡或合法 `finish` 触发。合法 `finish` 在 hostile 中必定成功并产生 `character_died`（cause=`combat`），M2 年龄死亡仍用 cause=`age`。战斗中死亡立即影响遭遇终态和目标可选集合；其俘虏在暂存状态中立即释放并记录事件；其余 M3 跨切片死亡清理在遭遇终态时批量执行一次，按角色 ID 稳定排序处理所有战死者，并在批次完成后只确定一次最终受控角色/焦点，因此该遭遇至多一条 `legacy_focus_changed` 和一条 `controlled_character_changed`。批次内仍为每名死者执行：合同失败/退款、继承、委托撤销、办公室填补、受控角色转移及俘虏释放；共享 M3 事件预算按原类累计，不因触发源是战斗而免计。

若死亡发生于 `start_combat`，`important-events` 策略在整笔命令提交后立即返回中断；`none` 继续。命令开始时受控角色死亡的原因码与 `character_died` 事件 ID 优先；否则若命令开始时焦点角色死亡，沿用焦点死亡中断；无关 NPC 死亡不暂停。月结死亡仍按 M3 规则在已提交完整月份后中断。

每名角色每场遭遇最多新增一处伤势：该角色本场累计生命伤害 250、500、750 分别对应等级 1、2、3；不足 250 不新增。伤区取造成其最大单次伤害的技术所声明伤区，平手取先发生动作。伤势按角色与伤区唯一；合并时等级和剩余恢复月数分别取较大值。每个伤区映射一个有效属性：头部→专注，躯干/手臂→力量，腿部→敏捷；惩罚为等级 1/2/3 对应 500/1000/2000 基点，各伤区对有效属性的惩罚相加并在 0 处封底。角色切片中的基础属性永不改写；健康查询派生 `effectiveAttribute = max(0, baseAttribute - matchingPenalty)`，没有健康记录时惩罚为零。

等级1/2/3的恢复期为2/4/8个完整月。健康阶段只处理阶段开始时在世角色；每名有伤势变化的角色至多发一条 `injury_recovered`，将每处伤势的剩余月数减1。降至0的伤势从状态删除，事件以该伤区的0值记录删除；其余记录新剩余月数。该阶段之后死亡的角色保留此前事件，但死亡清理删除所有当前伤势，死者不再产生恢复事件。治疗术、材料消耗和永久残疾不在首发范围。`sparring` 新增伤势最高为等级1。

俘获角色仍在世，但不能旅行、参加战斗或选择普通活动；M3活动/旅行入口和NPC决策都检查 `captivity`。严格命令 `attempt_escape` 的payload只有 `captiveCharacterId`，命令 envelope 的 `actorId` 必须等于该俘虏；玩家命令使用公开执行额度，发一条 `captivity` 类逃脱结果。NPC在健康阶段之后、年龄死亡之前尝试逃脱，不占公开额度。两者共用门闩：每角色每月最多一次结果，尝试时写 `lastEscapeAttemptMonthIndex`，该值在释放后保留。严格命令 `release_captive` 的payload只有 `captiveCharacterId`，一次最多一人；envelope `actorId` 必须是当前受控在世角色，与俘虏当前位于同一省，并且是记录中的captor或持有该省 `combat.command`。它发一条 `captive_released`（reason=`authorized_command`），占一个公开额度且每命令最多一条captivity事件；未知、异省、重复终态或无权调用原子拒绝。只有存在看守时才进行随机逃脱；0名有效看守时立即成功，`attemptKind`仍记录实际来源（player或npc），`chanceBP=10000`、`rollBP=null`；一名看守时概率为 `clamp(500,9000,5000+floor((俘虏有效敏捷-看守有效敏捷)/2)-1000)` 基点，并记录对应roll。属性基点合法范围0–10000，故不封顶公式最大为9000。成功逃脱、命令释放、captor死亡/被俘释放均写 `lastCaptivityExitMonthIndex`。每月退出俘获的角色不能在当月再次被俘。唯一看守是记录中的captor；其存活、未失能且未被俘时有效看守数为1，否则为0。captor死亡或被俘时，在同一原子事务中为其每名俘虏各发一条释放事件并清除俘获；死亡captor仍作为非空事件参与者引用。

## R6：状态所有权与月度接入

| 数据或操作 | 所有者 | 写入入口 |
|---|---|---|
| 遭遇、回合轨迹和终态 | `src/simulation/combat/` | `start_combat` 纯解析器，只返回操作与事件 |
| 生命值、能量、伤势、俘获 | `src/simulation/health/` | 战斗操作、逃脱/释放命令及月度健康阶段 |
| 技术、场地、NPC 策略 | 已验证内容注册表 | 只读版本化内容 |
| 权限、预算、死亡协调与提交 | `src/simulation/core/engine.ts` | 唯一跨切片协调者和提交者 |
| UI | `src/app/` | 通过 worker 的强类型命令与查询，不直接改状态 |

月结保留M3顺序；合同阶段之后、年龄死亡之前运行健康恢复，再按角色ID升序运行NPC俘虏逃脱；随后运行年龄死亡、M3死亡/办公室清理及M2 NPC决策。健康阶段只对阶段开始时仍在世的角色恢复。受控俘虏不自动行动。成功逃脱、命令释放或死亡/被俘引发的释放均写 `lastCaptivityExitMonthIndex`；失败逃脱不退出俘获。逃脱失败后若该月另有战斗导致captor死亡或被俘，俘虏仍释放；单角色每月最多一条逃脱结果与一条释放事件，退出后当月不可再被俘。普通月结不自动发起NPC战斗。健康切片只能写自身数据并返回事件/操作；engine统一提交跨切片死亡与暂停结果。

## R7：版本、事件 schema 与持久化

提案版本为 engine `0.6.0`、world schema `6`、事件格式 `4`、便携外层格式 `1`、耐久头格式 `3`、便携历史格式 `3`。M2 schema 4 和 M3 schema 5 的验证器保持冻结：只接受它们原先接受的事件格式与 death cause，不接受 v4 或 cause=`combat`。M4 的 schema 6 在同一历史中接受原样保留的 v3 记录及 `world_upgraded` 之后的 v4 记录；v4 记录不得出现在升级标记之前。

v4 事件目录：`world_upgraded`（migration 类）、`combat_encounter_started`、`combat_round_resolved`、`combat_injury_applied`、`combat_capture_created`、`combat_encounter_resolved`（combat 类）、`injury_recovered`（health_monthly 类）、`captive_escape_succeeded`、`captive_escape_failed`、`captive_released`（captivity 类），以及 v4 `character_died`。M4 历史在升级标记之前保留完整的冻结 M3 archive-event union（format-less、1、2、3），以冻结的 M3 validator 校验且不改写；标记之后使用 M4 v4 union。M4 新发出的原 M3 variants 沿用 M3 payload 与 budget class，但用版本化严格 schema；v4 `delegation_granted.permissions` 和 `delegation_revoked.permissions` 使用 M4 权限联合 `account.spend:<settlementId> | contract.issue:<settlementId> | combat.command:<provinceId>`，排序、去重且最多两项。M2/M3 v3 payload 验证器保持原样。严格公共 v4 envelope 为：`eventFormatVersion=4`、稳定序列 `id/sequence`、`monthIndex`、`type`、按 M3 canonical EntityRef 顺序排列的最多32个 `participants`、最多64个 `causalRefs`（不收紧M3上限）、`visibility`、budget class（M3原类加 `combat`、`captivity`、`health_monthly`）、可空 `commandExecutionId` 和严格 `payload`；canonical UTF-8 编码完整事件上限4096 bytes。M4 upgrade 后所有新事件使用 v4 envelope；格式4的 `character_died.cause` 与角色 `deathCause` 为 `age | combat`；所有新事件 ID 仍用既有序列 ID 生成，`encounterId=deriveStableId('encounter', commandId)`，ID形状为 `encounter_` 加12位小写十六进制摘要。冻结 M3 archive prefix 与 v4 suffix 的执行 ID共同参与本月 execution counter 重建。

每个M4目标（包括 `createM4World`）都在完整可用M3 archive-event prefix之后追加且只追加一个 `world_upgraded` 标记，该标记是首个v4事件。状态、耐久header和便携history共同保存其正整数 `worldUpgradedSequence`；完整history必须恰有一个匹配该序号及 `worldUpgradedEventId` 的marker，且marker前不得有v4事件。滚动状态事件窗口只验证窗口内序号与边界关系，不因marker已被窗口淘汰而拒绝；耐久和便携完整history仍须验证marker。fresh目标使用origin `new`；迁移目标使用 `migrated:<64 lowercase hex migrationId>`。fresh目标的source字段来自私有M3 bootstrap的可用archive范围，migrationId按相同公式计算但不进入origin。

| v4 event type | 严格 payload fields | participants | budget class |
|---|---|---|---|
| `world_upgraded` | `sourceWorldId`, `sourceEngineVersion`, `sourceSchemaVersion`, `sourceArchiveFloorSequence`, `sourceLegacyEventsUnavailable`, `sourceHistoryDigest`, `targetEngineVersion`, `targetSchemaVersion`, `targetOrigin`, `targetContentVersion`, `targetContentHash`, `migrationId` | 空 | `migration` |
| `combat_encounter_started` | `encounterId`, `provinceId`, `arenaId`, `mode`, `objectiveKind`, `objectiveCharacterId`（defeat为null，其余为命令指定目标）, `allyIds`, `opponentIds`, `initialDistance` | 所有战斗角色及 province，若目标ID非空，目标须已在participants中且不重复 | `combat` |
| `combat_round_resolved` | `encounterId`, `roundIndex` (1–8), `actions` (1–6条，含 `actorId`, nullable `targetId`, `actionId`, nullable `techniqueId`, nullable `hit`, `damage` (0–250), `energyAfter` (0–1000), nullable `targetVitalityAfter`（仅assist时有值，其余为null）, nullable `distanceAfter`（仅advance非空，等于行动者与目标的新距离；其他动作均为null）) | 本回合行动者和目标 | `combat` |
| `combat_injury_applied` | `encounterId`, `characterId`, `area`, `level`, `recoveryMonths`, `cumulativeDamage` | 受伤角色 | `combat` |
| `combat_capture_created` | `encounterId`, `provinceId`, `captorCharacterId`, `captiveCharacterId`, `capturedMonthIndex` | province、captor 与 captive | `combat` |
| `combat_encounter_resolved` | `encounterId`, `roundCount` (1–8), `outcome` (`objective_succeeded`/`objective_failed`/`stalemate`), `objectiveKind`, `objectiveCharacterId`（defeat为null）, `escapedCharacterIds`, `capturedCharacterIds`, `deadCharacterIds` | 全部参战角色 | `combat` |
| `injury_recovered` | `characterId`, `changes` (1–4条按area排序的 `{area, remainingRecoveryMonths}`；值为0表示本次恢复后移除此伤势，否则保存新值1–7) | 受伤角色 | `health_monthly` |
| `captive_escape_succeeded` / `captive_escape_failed` | `captiveCharacterId`, non-null `captorCharacterId`, `attemptKind` (`player`/`npc`), `chanceBP`（0–10000）, nullable `rollBP`（有看守时0–9999；无看守时null）, `attemptMonthIndex`（等于envelope monthIndex；无看守时chance为10000且roll为null） | captive与记录captor | `captivity` |
| `captive_released` | `captiveCharacterId`, non-null `captorCharacterId`, `reason` (`captor_died`/`captor_captured`/`authorized_command`), `releaseMonthIndex`（等于envelope monthIndex） | captive与记录captor；captor可已死亡但必须是已知角色 | `captivity` |
| v4 `character_died` | 既有 M3 payload 字段；`cause` 为 `age` 或 `combat` | deceased character 及既有因果参与者 | `inherited_pipeline` |

`combat_encounter_started` 与 `combat_encounter_resolved` 都记录 `objectiveKind` 和 `objectiveCharacterId`；defeat的ID为null，其余必须是命令指定目标，导入时两事件的目标必须相同。`escapedCharacterIds`仅含成功撤退的指定逃脱者；`capturedCharacterIds`是本场至少被俘一次的角色稳定ID去重列表，即使其后获释也保留，获释者本场不回归、不行动、不进入任何后续动作的行动者/目标集合；`deadCharacterIds`仅含本场死亡者，三个列表按稳定ID排序且互斥。捕获事件的 `provinceId` 必须等于对应 `combat_encounter_started.provinceId`，且在捕获发生时双方角色都位于该省；`capturedMonthIndex`、逃脱事件的 `attemptMonthIndex`、释放事件的 `releaseMonthIndex` 都必须等于各自envelope的 `monthIndex`，任何重建状态中的月索引不得晚于当前月。`captive_escape_*` 与 `captive_released` 均要求非空captor ID；活动俘获中的captor必须已知、在世且未被俘，历史逃脱/释放事件中的captor可已死亡但必须能解析到历史角色。其参与者列表必须包含与payload相同的captive和captor。`actions.damage` 为整数0–250，`energyAfter` 为0–1000；`chanceBP` 为0–10000，有看守时 `rollBP` 为0–9999，无看守时 `chanceBP=10000` 且 `rollBP=null`。历史中原样复制的 M3 v3 事件继续按冻结的 M3 schema 校验；M4 新发出的 v4 office/delegation、contract、economy 和其他旧 variant 使用 M4 版本化 schema，并保留 M3 payload 及原预算类，除 delegation_granted.permissions 按 v4 权限联合扩展外不改字段。战斗触发不会改变共享事件的原类。

M4 `WorldState` 增加 per-character `HealthState` 和 `currentMonthCombatEncounterCount: 0 | 1`；月份推进时归零，并由完整可用档案当前月的遭遇事件重建。M4 专用 `M4_MAX_EVENTS=1200`、`M4_MONTH_EVENT_CAP=1200`；M2/M3 `MAX_EVENTS`、月上限和 schema 4/5 验证器保持原规则。M4 schema 6 的 `currentMonthEventCount` 与滚动事件窗口上限为 1200。M4 版本化 archive header/history 为 3，包含 schema/engine/content 版本、目标 world identity/origin、sourceWorldId、源 archive floor/unavailable count/digest、迁移身份、预算计数及健康/俘获状态；`world_upgraded` 是可用 M3 archive prefix 后首条 v4 记录，其 payload 固定包含 source/target engine 与 schema 版本、源历史可用范围摘要与边界、目标内容版本/哈希及迁移 ID。M3→M4 迁移不改源字节；sourceHistoryDigest 精确定义为 canonical hash `{archiveFloorSequence,legacyEventsUnavailable,events:[floor..head]}`，不宣称包含 floor 前不可用历史，也不从缺失事件推断状态；相同可用源输入幂等、源摘要变化冲突。

M4 档案适配器不得复用 M3 的 producer 推断：对每个 `commandExecutionId` 按整组事件识别 producer source；含 `combat_encounter_started` 的组计一个公开命令执行额度，按 `combat_command` 的266条保守整笔 source 上限校验，同时组内每个事件仍按自身 `budgetClass` 累计。玩家 `attempt_escape`/`release_captive` 占公开命令执行额度，但事件 class 为 `captivity`；NPC 逃脱与恢复属于月度 producer。所有 `contract_monthly` 事件（包括战斗死亡级联）必须带可重建的 `contractId`，不因触发源而改类或丢失关联。M4 必须从 v3 与 v4 事件共同重建执行 ID、producer source、预算类和遭遇数；M3 分类器保持不变。

新 M4 内容包必须将技术、八个 P1–P8 竞技场（初始距离middle、出口开放、场地修正0）、NPC 策略与省级办公室权限映射纳入 M4 `content.hash`，但不改变 M2/M3 pack hash；版本或内容变化必须改变目标 world identity。M4 新世界通过 `createM4World` 私有协调 M3 bootstrap 与 M4 upgrade 生成 schema 6；M3 intermediate state 不向命令/UI/持久层暴露。M3 bootstrap 使用包含M4 pack的registry，故其临时事件/角色ID随M4内容确定；最终 M4 worldId 使用 `[engineVersion,schemaVersion,content.hash,seed,origin]` 的既定派生式。创建器以 `origin='new'` 计算 M4 worldId；已存在 M3 世界升级以 `origin='migrated:<migrationId>'` 计算，sourceWorldId与可用源摘要/边界写入 header/marker。upgrade marker 后按迁移规则补齐 M4 HealthState：在世角色生命值/能量均为1000、无伤势/俘获、两个俘获时间戳均为null；死者生命值为0、能量为0，无伤势/俘获且两个时间戳均为null。已有 M3 世界升级保留原角色/历史实体 ID；M2 必须按 M2→M3→M4 迁移，不猜测 M2 办公室、氏族或战斗状态。便携导入继续校验引用、checksum 和 8 MiB 限制，超限明确拒绝。

## R8：事件与命令预算提案

M4 普通月硬上限为 1200；事件状态滚动窗口和 `currentMonthEventCount` 同为 1200。schema 6 的命令与月结使用独立的 M4 预算守卫和事件目录，M3 的 `m3Budget` 常量、类表及 5 事件命令限制保持不变。M4 复用 M3 的 64 个事件命令执行额度（每个已提交月份含一次 advance）。在 63 个非 advance 命令槽中，至多一个 `start_combat`，其余 62 个普通命令各最多 5 条普通公开事件。战斗命令及逃脱/释放命令仍占用一个执行槽；NPC 逃脱与月结恢复不占公开命令槽。所有 M4 类与整月总量均从完整验证档案按模拟月累计。

| 预算类 | 月上限 | 来源与边界 |
|---|---:|---|
| `inherited_pipeline` | 322 | M3 继承月管线；战斗死亡事件与其 focus/继承相关事件从同月剩余额度扣除，不重复增加此上限。 |
| `economy_monthly` | 6 | M3 六个聚落月结摘要。 |
| `contract_monthly` | 240 | M3 合约月度上限；战斗死亡导致的失败/结算事件从同月剩余额度扣除，最多按 48×2=96 条清理事件计。 |
| `politics_monthly` | 77 | M3 政治月上限；死亡导致的委托、办公室与受控角色事件从同月剩余额度扣除，不重复增加此上限。 |
| `public_command` | 315 | M3 原类上限。无遭遇时最多使用 63 个非 advance 槽 × 5；有一场遭遇时留一个槽给战斗命令，其他公开命令最多 62×5=310。 |
| `combat` | 22 | 每月唯一遭遇：开场 1、最多 8 回合、最多 6 条新伤势、最多 6 条新俘获、终态 1。 |
| `captivity` | 128 | 每角色每月最多一条逃脱结果和一条释放；64 名角色 × 2 是保守上限。释放后当月禁止再次被俘，逃脱尝试时间戳跨释放保留。 |
| `health_monthly` | 64 | 每名在世角色每月最多一条合并恢复事件。 |
| **独立类上限合计** | **1174** | `322 + 6 + 240 + 77 + 315 + 22 + 128 + 64 = 1174`；公开命令 315 与战斗 22 的各自最大值不能同月同时达到。 |

遭遇月的保守类预算包络为 1169：`322 + 6 + 240 + 77 + 310 + 22 + 128 + 64 = 1169`，低于 1200 硬上限 31；无遭遇时各类上限的算术包络为 1152。此为按类上限相加的安全预算上界，不宣称所有峰值能在一个合法世界状态中同时达到；独立审查须用真实 producer 和合法状态证明实际组合不超过此界，并报告实际最大值。独立类上限合计1174，因此合法月份不能达到1200；1200是额外防线及历史窗口/schema ceiling，1200/1201仅作预算守卫和计数schema的隔离边界测试，不构造声称有效的1200事件世界状态。不得把1174独立类上限之和误称为可达包。M3 的 960 已包含 322/77/240；战斗触发事件占这些类的同月额度，禁止重复相加。对模拟月 M，月结 producer 在 advance 进入 M 时运行并提交；随后在 M 执行的公开战斗命令只能使用其剩余类额度，额度耗尽时整笔原子拒绝。战斗命令不可能先于“进入 M 的月结”再在同一 M 执行一个 advance；从 M 推进到 M+1 会开始新的月预算。所有计数从完整档案按模拟月累计；未列入 event/class/source 矩阵的事件一律拒绝。若战斗级联占用 inherited 7、contract 96、politics 77，这三类的静态剩余额度分别为315/144/0；该数值说明类上限扣减，不表示可按“战斗后再推进同月”执行。

`start_combat` 的保守整笔事件上限为266：22 combat + 7 inherited（最多6次死亡与1次焦点变化）+ 77 politics + 96 contracts + 64 captivity releases；任一共享类额度不足则整笔拒绝。R1 要求所有参战者没有进行中活动，因此战斗死亡不会产生 bound-travel `activity_interrupted`，96=48份合同各失败+结算两条。测试应使用266作为级联上界，不以260作为必须可达的界：最多58名既有俘虏以及本场最多6名新俘获者都可能在同一遭遇级联中释放，合计不超过64。战斗死亡的 M3 清理按本场死亡批次执行，焦点/受控角色至多变化一次。`captivity` 月上限128由每角色每月最多一条逃脱结果和一条释放推得；退出后当月不得再次被俘，逃脱时间戳在释放后保留，故同一角色不会因“释放后再被俘”重复贡献事件。64名角色各两条是保守类界，不宣称可达。每个事件仍分别占用 inherited/politics/contracts/captivity 类及公开命令执行额度。

M4 月总上限、事件窗口、命令执行列表、逐类计数、遭遇计数与 v3/v4 archive 重建必须在同一提交和存档验证中一致。月 0、M2→M3 和 M3→M4 迁移另用各自格式/预算门，不把 M4 普通月类上限套到源历史。

## R9：禁止事项、评审假设与门槛

- 不自动启动战争，不生成不可见对手或队友，不绕过角色权限。
- 不用自由脚本定义技术或策略，不给受控角色隐藏战斗优势。
- 俘虏不能旅行、参加战斗或选普通活动；生命值为 0 不等于死亡。
- 1169 是保守预算包络；须用生成分布与真实事件目录验证合法状态的实际最大 producer 组合不超过该界，且不得截断档案或静默丢事件。

首版采用的判断假设（`judgment`）：普通月结不自动发起 NPC 战斗（M4-INT-01）；玩家与 NPC 使用相同数值，任何后续差异须以多种子报告支持；技术和策略保持封闭数据 schema（M4-ORDER-01）。这三项不阻止实现。平衡只在试玩证据显示问题时调整，不改变本冻结 schema；数值变更须记录分布与回归结果。

本文件定义 M4 战斗契约。当前实现与验收状态统一见 [STATUS.md](STATUS.md) 和 [M4 测试计划](docs/M4_TEST_PLAN.md)。
