import type { M6RejectionCode } from '../simulation/core/m6Commands';
import { M7_ONLY_REJECTION_CODES, type M7RejectionCode } from '../simulation/core/m7Commands';
import type { M7EventType } from '../simulation/core/m7Types';
import type {
  M7ArtifactCapability,
  M7ArtifactHolderKind,
  M7ArtifactStatus,
  M7AwakenedEndReason,
  M7AwakenedStatus,
  M7CreatureGoalKind,
  M7CreatureMemoryKind,
  M7CreatureObligationKind,
  M7CreatureStatus,
  M7PactKind,
  M7PactTrigger,
  M7PatronKind,
  M7ProvenanceKind,
  M7RealmStatus,
  M7RuinStatus,
  M7TitheResourceId,
} from '../simulation/supernatural/types';
import { describeM6Error, localizeM6EventType, localizeM6Rejection, localizeM6Text } from './m6Localization';

type M7OnlyRejectionCode = (typeof M7_ONLY_REJECTION_CODES)[number];

function ownLabel<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/**
 * Every visible M7 presentation string is addressed by one of these keys.
 * M7_UI_TEXT copy lives only here; m7App.ts, m7View.ts and main.ts contain no
 * hard-coded CJK UI text.
 */
export const M7_UI_TEXT = {
  // Entry wiring in main.ts
  'm7.entry.heading': '超自然（M7）',
  'm7.entry.seedLabel': '种子',
  'm7.entry.worldLabel': 'M7 世界 ID',
  'm7.entry.sourceLabel': 'M6 来源世界 ID',
  'm7.entry.create': '创建 M7 世界并打开超自然',
  'm7.entry.open': '打开 M7 世界',
  'm7.entry.migrate': '迁移已存储的 M6 世界',
  'm7.entry.initialStatus': 'M7 超自然层为可选模式：可创建、打开或迁移 M6 世界。',
  'm7.entry.opening': '正在打开超自然页…',
  'm7.entry.unavailable': 'M7 暂不可用：{message}',
  'm7.entry.needWorldId': '请输入已保存的 M7 世界 ID',
  'm7.entry.needSourceId': '请输入已存储的 M6 来源世界 ID',
  'm7.entry.worldUnremembered': '无法写入浏览器本地存储',

  // View header and world/advance controls
  'm7.title': '忍者编年史 M7 · 超自然',
  'm7.subtitle': '超自然层：遗迹、文物、生物、契约、灵界与突破',
  'm7.back': '返回主菜单',
  'm7.section.world': '世界与推进',
  'm7.world.summary': 'M7 世界存档 · 第 {month} 月 · 修订版 {revision}',
  'm7.world.controlled': '受控角色：{name}',
  'm7.advance.monthsLabel': '推进月数',
  'm7.advance.monthsOption': '{months} 个月',
  'm7.advance.start': '推进',
  'm7.advance.cancel': '取消推进',
  'm7.advance.policy': '推进采用重要事件中断策略；受控角色或焦点角色死亡时会暂停。',
  'm7.advance.idle': '尚未开始推进。',
  'm7.advance.pauseControlledDied': '受控角色死亡',
  'm7.advance.pauseFocusedDied': '焦点角色死亡',
  'm7.worldActions.heading': '存档与导入导出',
  'm7.world.save': '保存',
  'm7.world.export': '导出存档',
  'm7.world.import': '导入存档',
  'm7.world.importFileLabel': '选择要导入的 M7 存档文件',
  'm7.world.exportOutputLabel': '导出文本',
  'm7.birth.heading': '子嗣',
  'm7.birth.templateLabel': '子嗣模板',
  'm7.birth.locationLabel': '出生地点',
  'm7.birth.action': '生育子嗣',

  // Section headings
  'm7.section.ruins': '遗迹',
  'm7.section.artifacts': '文物',
  'm7.section.creatures': '生物',
  'm7.section.pacts': '契约（Pacts）',
  'm7.section.realms': '灵界',
  'm7.section.breakthroughs': '突破',
  'm7.section.character': '角色检查器',
  'm7.section.history': '历史记录',

  // Shared fragments
  'm7.text.none': '无',
  'm7.text.yes': '是',
  'm7.text.no': '否',
  'm7.text.listSeparator': '、',
  'm7.text.roleJoiner': '；',
  'm7.error.generic': '操作失败',
  'm7.unknown': '未知',

  // Status and command feedback
  'm7.status.loading': '正在加载 M7 世界…',
  'm7.status.ready': 'M7 超自然页已就绪。',
  'm7.status.loadFailed': '加载世界失败：{message}',
  'm7.status.commandApplied': '操作已提交。',
  'm7.status.commandInterrupted': '操作已提交，但因{reason}暂停。',
  'm7.status.commandDuplicate': '重复命令已返回既有结果。',
  'm7.status.commandRejected': '操作被拒绝：{reason}',
  'm7.status.advanceApplied': '已推进 {months} 个月。',
  'm7.status.advanceInterrupted': '已推进 {months} 个月，因{reason}暂停。',
  'm7.status.advanceCancelled': '已取消：完成 {completed}/{total} 个月。',
  'm7.status.advanceRejected': '推进被拒绝：{reason}',
  'm7.status.advanceProgress': '进度：{completed}/{total} 个月（修订版 {revision}，第 {monthIndex} 月）',
  'm7.status.saved': '已保存 M7 世界，修订版 {revision}。',
  'm7.status.exported': '已导出 M7 世界存档（{bytes} 字节）。',
  'm7.status.imported': '已导入 M7 世界，修订版 {revision}。',
  'm7.status.importedUnremembered': '已打开导入的 M7 世界（修订版 {revision}），但无法记住上次世界：{message}。刷新后请手动输入世界 ID {worldId} 重新打开。',
  'm7.status.importFailed': '导入 M7 世界失败：{message}',
  'm7.status.saveFailed': '保存 M7 世界失败：{message}',
  'm7.status.exportFailed': '导出 M7 世界失败：{message}',

  // Disabled action reasons
  'm7.reason.busy': '正在处理其他操作',
  'm7.reason.busyAdvancing': '正在推进月份',
  'm7.reason.refreshing': '正在刷新数据',
  'm7.reason.cancelNotRunning': '当前没有正在进行的推进。',
  'm7.reason.noActor': '没有在世的受控角色',
  'm7.reason.noWorld': '尚未加载世界',
  'm7.reason.characterUnavailable': '受控角色当前不可行动',
  'm7.reason.actorCaptive': '受控角色被囚禁',
  'm7.reason.actorRealmBound': '受控角色正在灵界中',
  'm7.reason.notAtRuinProvince': '受控角色不在遗迹所在省份',
  'm7.reason.ruinCollapsed': '遗迹已经坍塌',
  'm7.reason.ruinExplorationLimit': '遗迹探索次数已用尽',
  'm7.reason.ruinNotFound': '找不到该遗迹',
  'm7.reason.invalidApproach': '行动方式无效',
  'm7.reason.creatureNotFound': '找不到该生物',
  'm7.reason.creatureDead': '该生物已经死亡',
  'm7.reason.notAtCreatureProvince': '受控角色不在生物栖地省份',
  'm7.reason.artifactNotFound': '找不到该文物',
  'm7.reason.artifactNotHeld': '受控角色未持有该完整文物',
  'm7.reason.recipientUnavailable': '目标角色不可接受赠予',
  'm7.reason.artifactHolderCap': '目标角色文物持有已达上限',
  'm7.reason.noDebitAuthority': '受控角色没有该定居点的支出权限',
  'm7.reason.pactKindMismatch': '契约种类与庇护者不匹配',
  'm7.reason.patronUnavailable': '庇护者当前不可缔结契约',
  'm7.reason.pactPatronLimit': '该庇护者或活跃契约数已达上限',
  'm7.reason.pactPartnerLimit': '受控角色已有活跃契约',
  'm7.reason.pactNotFound': '找不到该契约',
  'm7.reason.notPactPartner': '受控角色不是该契约的伙伴',
  'm7.reason.realmNotFound': '找不到该灵界',
  'm7.reason.realmSealed': '灵界尚未开放',
  'm7.reason.realmOccupied': '灵界已有访客',
  'm7.reason.notAtGateProvince': '受控角色不在灵界门扉所在省份',
  'm7.reason.realmGateAhead': '门扉所在省份没有可扣款的定居点账户',
  'm7.reason.insufficientStock': '资源不足',
  'm7.reason.realmTrapped': '受困于灵界，暂时无法离开',
  'm7.reason.notRealmVisitor': '受控角色不是该灵界的访客',
  'm7.reason.birthTemplateUnavailable': '没有可用的子嗣模板',
  'm7.reason.birthLocationNotAllowed': '该模板不允许在此地点生育',

  // Ruins section
  'm7.ruins.province': '省份：{province}',
  'm7.ruins.status': '状态：{status}',
  'm7.ruins.ward': '封印护盾：{value}',
  'm7.ruins.wardBroken': '已破',
  'm7.ruins.wardIntact': '完好',
  'm7.ruins.exploration': '探索次数：{used}/{max}',
  'm7.ruins.erosion': '侵蚀月数：{months}/{collapse}',
  'm7.ruins.heldArtifact': '持有文物：{artifact}',
  'm7.ruins.remainingRelic': '待掉落遗物：{artifact}',
  'm7.ruins.approachLabel': '探索方式',
  'm7.ruins.explore': '探索遗迹',
  'm7.approach.cautious': '谨慎',
  'm7.approach.bold': '激进',

  // Artifacts section
  'm7.artifacts.status': '状态：{status}',
  'm7.artifacts.holder': '持有者：{holder}',
  'm7.artifacts.band': '强度带：{band} BP',
  'm7.artifacts.capability': '能力：{capability}',
  'm7.artifacts.provenance': '流传记录：',
  'm7.artifacts.provenanceEntry': '第 {month} 月 · {kind}：{from} → {to}',
  'm7.artifacts.provenanceEmpty': '尚无流传记录',
  'm7.artifacts.recipientLabel': '赠予对象',
  'm7.artifacts.recipientNone': '没有可选对象',
  'm7.artifacts.gift': '赠予文物',

  // Creatures section
  'm7.creatures.habitat': '栖地：{province}',
  'm7.creatures.might': '威压：{might} BP',
  'm7.creatures.status': '状态：{status}',
  'm7.creatures.goals': '当前目标：{goals}',
  'm7.creatures.goalEntry': '{kind}（{target}）',
  'm7.creatures.goalEntryNoTarget': '{kind}',
  'm7.creatures.goalTargetCharacter': '目标：{name}',
  'm7.creatures.goalTargetRuin': '目标：{ruin}',
  'm7.creatures.goalExpires': '至第 {month} 月',
  'm7.creatures.goalsNone': '当前没有目标',
  'm7.creatures.memory': '记忆：{memory}',
  'm7.creatures.memoryEntry': '第 {month} 月 · {kind}{who}',
  'm7.creatures.memoryWhoCharacter': '（{name}）',
  'm7.creatures.memoryWhoSettlement': '（{settlement}）',
  'm7.creatures.memoryNone': '尚无记忆',
  'm7.creatures.obligations': '义务：{obligations}',
  'm7.creatures.obligationEntry': '{pact} · {kind} · 截止第 {month} 月',
  'm7.creatures.obligationNoDue': '{pact} · {kind}',
  'm7.creatures.obligationsNone': '尚无义务',
  'm7.creatures.cooldown': '冷却至第 {month} 月',
  'm7.creatures.approachLabel': '应对方式',
  'm7.creatures.confront': '应对生物',
  'm7.confront.drive_off': '驱离',
  'm7.confront.slay': '击杀',

  // Pacts section
  'm7.pacts.empty': '当前没有活跃契约。',
  'm7.pacts.title': '{kind}（庇护者：{patron}）',
  'm7.pacts.partner': '伙伴：{name}',
  'm7.pacts.settlement': '扣款定居点：{settlement}',
  'm7.pacts.tithe': '每月什一税：{resource} {amount}',
  'm7.pacts.breach': '违约计数：{count}/{limit}',
  'm7.pacts.term': '期限：第 {started} 月 → 第 {expires} 月（{months} 月）',
  'm7.pacts.trigger': '缔结来源：{trigger}',
  'm7.pacts.grant': '授予加成：{bp} BP',
  'm7.pacts.grantSuspended': '授予加成：已停效（违约）',
  'm7.pacts.break': '毁约',
  'm7.pacts.offerHeading': '缔结契约',
  'm7.pacts.kindLabel': '契约种类',
  'm7.pacts.patronLabel': '庇护者',
  'm7.pacts.patronNone': '没有可选庇护者',
  'm7.pacts.settlementLabel': '扣款定居点',
  'm7.pacts.settlementNone': '没有可选定居点',
  'm7.pacts.offer': '缔结契约',
  'm7.trigger.player': '玩家',
  'm7.trigger.npc': 'NPC 自主',
  'm7.tithe.food': '食物',
  'm7.tithe.materials': '材料',
  'm7.patron.creature': '生物',
  'm7.patron.ruin': '遗迹',
  'm7.patron.realm': '灵界',

  // Realms section
  'm7.realms.gate': '门扉遗迹：{ruin}',
  'm7.realms.status': '状态：{status}',
  'm7.realms.visitor': '访客：{visitor}',
  'm7.realms.stay': '已停留：{months}/{max} 月',
  'm7.realms.trials': '试炼进度：{passes}/{required} · 失败 {fails}/{maxFails}',
  'm7.realms.trapped': '受困剩余：{months} 月',
  'm7.realms.hiddenRelic': '隐藏文物：{value}',
  'm7.realms.hiddenRelicAvailable': '可得（{artifact}）',
  'm7.realms.hiddenRelicGranted': '已授予（{artifact}）',
  'm7.realms.hiddenRelicNone': '无',
  'm7.realms.enter': '进入灵界',
  'm7.realms.leave': '离开灵界',

  // Breakthroughs section
  'm7.breakthroughs.empty': '尚无觉醒记录。',
  'm7.breakthroughs.row': '{label} · {name} · {path}',
  'm7.breakthroughs.status': '状态：{status}',
  'm7.breakthroughs.achieved': '觉醒月份：第 {month} 月',
  'm7.breakthroughs.wear': '磨损：{wear}/{decay} 月',
  'm7.breakthroughs.effective': '有效加成：{bp} BP',
  'm7.breakthroughs.ended': '结束于第 {month} 月（{reason}）',
  'm7.breakthroughs.escalationHeading': '升级值（escalationTotalBP）构成',
  'm7.breakthroughs.escalationRow': '{name}：总升级值 {total} BP / 上限 {cap} BP（awakened 加成 {awakened} + 持有文物 {artifact} + 有效契约授予 {pact}）',
  'm7.breakthroughs.escalationCapHint': '上限提示：觉醒者 ≤{awakenedCap} BP；其他角色 ≤{nonAwakenedCap} BP',
  'm7.breakthroughs.rules': '规则：每角色终身 1 次觉醒、全世最多 {maxBeings} 条觉醒记录；wear 达 {decay} 月加成归零、{end} 月结束。',

  // Character inspector
  'm7.character.selectLabel': '选择角色',
  'm7.character.nameDisambiguated': '{name}（{index}）',
  'm7.character.unknown': '未知角色',
  'm7.character.artifacts': '持有文物：{value}',
  'm7.character.awakened': '是否觉醒者：{value}',
  'm7.character.realmVisitor': '是否灵界访客：{value}',
  'm7.character.pactPartner': '是否契约伙伴：{value}',
  'm7.character.yesWith': '是（{detail}）',

  // History page and event lines
  'm7.history.tableLabel': '历史事件表（聚焦后可使用左右方向键横向滚动）',
  'm7.history.columnSequence': '序号',
  'm7.history.columnMonth': '月份',
  'm7.history.columnEvent': '事件',
  'm7.history.empty': '尚无事件。',
  'm7.events.line': '#{sequence} · 第 {month} 月 · {type}',
  'm7.events.lineWithDetail': '#{sequence} · 第 {month} 月 · {type} · {detail}',
  'm7.events.typeAndDetail': '{type}：{detail}',
  'm7.event.unknown': '未知事件',
  'm7.events.detailWorldUpgraded': '已升级为 M7 世界',
  'm7.events.detailRuinDiscovered': '{ruin} 被发现于 {province}',
  'm7.events.detailRuinOpened': '{ruin} 的封印在 {province} 被 {explorer} 打破',
  'm7.events.detailRuinExplored': '{explorer} 以{approach}方式探索 {ruin}：{outcome}（掷点 {roll}，生命 {vitality}）',
  'm7.events.detailRuinCollapsed': '{ruin}（{province}）坍塌',
  'm7.events.detailArtifactRecorded': '{artifact} 出现（{origin}，持有 {holder}，强度带 {band} BP，能力 {capability}）',
  'm7.events.detailArtifactMoved': '{artifact} 转移：{from} → {to}（{reason}）',
  'm7.events.detailArtifactDestroyed': '{artifact} 被销毁（{reason}）',
  'm7.events.detailCreatureSighted': '{creature} 出现于 {province}',
  'm7.events.detailCreatureGoalChanged': '{creature} 目标变化：{from} → {to}（{reason}）',
  'm7.events.detailCreatureEncounter': '{creature} 与 {character} 遭遇（{source}/{approach}）：{outcome}，生命 {vitality}',
  'm7.events.detailCreatureDied': '{creature} 被 {killer} 击杀（{approach}）',
  'm7.events.detailPactFormed': '{pact} 缔结（{kind}，庇护者 {patron}，伙伴 {partner}，定居点 {settlement}，什一税 {resource} {amount}/月，期限 {term} 月，{trigger}）',
  'm7.events.detailPactTitheShortfall': '{pact} 什一税短缺（{settlement}，{resource} 需要 {required} 实有 {available}，违约 {breach}）',
  'm7.events.detailPactBreached': '{pact} 违约：{reason}（违约计数 {breach}）',
  'm7.events.detailPactEnded': '{pact} 结束：{reason}（第 {month} 月）',
  'm7.events.detailRealmGateOpened': '{realm} 的门扉在 {province} 开启（遗迹 {ruin}）',
  'm7.events.detailRealmEntered': '{visitor} 进入 {realm}（{settlement} 支付材料 {cost}）',
  'm7.events.detailRealmTrial': '{visitor} 在 {realm} 完成试炼：{outcome}（通过 {passes}/3，失败 {fails}）',
  'm7.events.detailRealmTrapped': '{visitor} 被困于 {realm}：{months} 月',
  'm7.events.detailRealmExited': '{visitor} 离开 {realm}（{reason}）',
  'm7.events.detailBreakthroughAchieved': '{character} 经 {path} 达成{label}（第 {month} 月）',
  'm7.events.detailBreakthroughWeakened': '{label}（{character}）衰减：磨损 {wear} 月，有效加成 {bp} BP',
  'm7.events.detailBreakthroughEnded': '{label}（{character}）结束：{reason}（第 {month} 月）',
  'm7.events.sourceHunt': '月度猎杀',
  'm7.events.sourceConfront': '玩家应对',

  // Event enum labels
  'm7.outcome.ruin.loot': '获得遗物',
  'm7.outcome.ruin.lore': '发现传说',
  'm7.outcome.ruin.open': '破解封印',
  'm7.outcome.ruin.ward_strike': '护盾反噬',
  'm7.outcome.encounter.mauled': '撕咬得手',
  'm7.outcome.encounter.sighted': '仅被发现',
  'm7.outcome.encounter.driven_off': '被驱离',
  'm7.outcome.trial.passed': '通过',
  'm7.outcome.trial.failed': '失败',
  'm7.outcome.trial.blessing': '获赠祝福',
  'm7.exitReason.player': '主动退出',
  'm7.exitReason.timeout': '期限届满',
  'm7.exitReason.ejected': '试炼失败驱逐',
  'm7.exitReason.visitor_died': '访客死亡',
  'm7.pactEndReason.fulfilled': '期限完成',
  'm7.pactEndReason.broken': '违约破裂',
  'm7.pactEndReason.partner_died': '伙伴死亡',
  'm7.pactBreachReason.tithe_shortfall': '什一税短缺',
  'm7.pactBreachReason.partner_break': '伙伴毁约',
  'm7.goalChangeReason.decided': '自主决策',
  'm7.goalChangeReason.cooldown': '冷却结束',
  'm7.goalChangeReason.expired': '目标过期',
  'm7.goalChangeReason.encounter': '遭遇后调整',
  'm7.artifactOrigin.initial': '初始摆放',
  'm7.artifactOrigin.ruin_loot': '遗迹掉落',
  'm7.artifactOrigin.realm_blessing': '灵界馈赠',
  'm7.artifactMoveReason.inherited': '继承',
  'm7.artifactMoveReason.gifted': '赠予',
  'm7.artifactMoveReason.lost': '遗失',
  'm7.destroyedReason.ruin_collapsed': '遗迹坍塌',
  'm7.endReason.aged': '寿终衰减',
  'm7.endReason.deceased': '角色去世',

  // Capabilities
  'm7.capability.sealing': '封印',
  'm7.capability.warding': '护佑',
  'm7.capability.insight': '洞见',
  'm7.capability.binding': '缚约',
  'm7.capability.sustaining': '维系',
  'm7.capability.unknown': '未知能力',

  // Statuses and enums
  'm7.status.ruin.sealed': '未被发现',
  'm7.status.ruin.open': '已开启',
  'm7.status.ruin.depleted': '已耗尽',
  'm7.status.ruin.collapsed': '已坍塌',
  'm7.status.artifact.intact': '完好',
  'm7.status.artifact.destroyed': '已毁',
  'm7.status.creature.active': '活跃',
  'm7.status.creature.dead': '已死亡',
  'm7.status.realm.sealed': '封闭',
  'm7.status.realm.open': '开放',
  'm7.status.awakened.active': '觉醒中',
  'm7.status.awakened.ended': '已结束',
  'm7.status.unknown': '未知状态',
  'm7.goalKind.wander': '游荡',
  'm7.goalKind.guard': '守卫',
  'm7.goalKind.hoard': '盘踞',
  'm7.goalKind.hunt': '猎杀',
  'm7.goalKind.seek_pact': '寻求契约',
  'm7.memoryKind.attacked': '被袭击',
  'm7.memoryKind.pacted': '缔结契约',
  'm7.memoryKind.pact_broken': '契约破裂',
  'm7.memoryKind.driven_off': '被驱离',
  'm7.memoryKind.sighted': '被目击',
  'm7.obligationKind.tithe_watch': '什一守望',
  'm7.obligationKind.pact_service': '契约服役',
  'm7.provenanceKind.recorded': '记录',
  'm7.provenanceKind.inherited': '继承',
  'm7.provenanceKind.gifted': '赠予',
  'm7.provenanceKind.lost': '遗失',
  'm7.provenanceKind.realm_granted': '灵界授予',
  'm7.provenanceKind.destroyed': '销毁',
  'm7.refKind.character': '角色',
  'm7.refKind.settlement': '定居点',
  'm7.refKind.ruin': '遗迹',
  'm7.refKind.creature': '生物',
  'm7.refKind.none': '无',

  // Entity names
  'm7.ruin.cairnOfFirstBlade': '初刃石冢',
  'm7.ruin.tideWatchersGrotto': '潮汐守望石窟',
  'm7.ruin.ashStair': '灰烬阶梯',
  'm7.ruin.silentBellTower': '寂静钟楼',
  'm7.ruin.unknown': '未知遗迹',
  'm7.artifact.founderSeal': '奠基者之印',
  'm7.artifact.wardMask': '护佑面具',
  'm7.artifact.sealedScrollCase': '封印卷轴匣',
  'm7.artifact.ashCrown': '灰烬王冠',
  'm7.artifact.bladeOfFirstClan': '初族之刃',
  'm7.artifact.spiritLantern': '灵灯',
  'm7.artifact.mirrorShard': '镜之碎片',
  'm7.artifact.emberCore': '余烬核心',
  'm7.artifact.unknown': '未知文物',
  'm7.creature.stoneApe': '石猿',
  'm7.creature.riverSerpent': '河蛇',
  'm7.creature.stormRaven': '风暴渡鸦',
  'm7.creature.ashFox': '灰狐',
  'm7.creature.unknown': '未知生物',
  'm7.pactKind.beastBond': '兽契',
  'm7.pactKind.spiritCovenant': '灵约',
  'm7.pactKind.guardianWard': '守护结界',
  'm7.pactKind.forbiddenBargain': '禁忌交易',
  'm7.pact.unknown': '未知契约',
  'm7.realm.emberWard': '余烬之护',
  'm7.realm.tideMirror': '潮汐之镜',
  'm7.realm.ashCloud': '灰烬之云',
  'm7.realm.silentBell': '寂静之钟',
  'm7.realm.unknown': '未知灵界',
  'm7.path.spiritAwakening': '灵性觉醒',
  'm7.path.beastBond': '兽魂共鸣',
  'm7.path.forbiddenInsight': '禁忌洞见',
  'm7.path.unknown': '未知路径',
  'm7.pactSerial.numbered': '契约 {serial}',
  'm7.breakthroughSerial.numbered': '突破 {serial}',
  'm7.breakthrough.unknown': '未知突破',

  // 23 M7 event type labels (+ the v7 upgrade marker)
  'event.m7.world_upgraded': '世界升级',
  'event.m7.ruin_discovered': '遗迹发现',
  'event.m7.ruin_opened': '遗迹开启',
  'event.m7.ruin_explored': '探索遗迹',
  'event.m7.ruin_collapsed': '遗迹坍塌',
  'event.m7.artifact_recorded': '文物现世',
  'event.m7.artifact_moved': '文物转移',
  'event.m7.artifact_destroyed': '文物销毁',
  'event.m7.creature_sighted': '生物目击',
  'event.m7.creature_goal_changed': '生物目标变更',
  'event.m7.creature_encounter_resolved': '生物遭遇结算',
  'event.m7.creature_died': '生物死亡',
  'event.m7.pact_formed': '契约缔结',
  'event.m7.pact_tithe_shortfall': '什一税短缺',
  'event.m7.pact_breached': '契约违约',
  'event.m7.pact_ended': '契约结束',
  'event.m7.realm_gate_opened': '灵界门扉开启',
  'event.m7.realm_entered': '进入灵界',
  'event.m7.realm_trial_resolved': '灵界试炼结算',
  'event.m7.realm_trapped': '灵界受困',
  'event.m7.realm_exited': '离开灵界',
  'event.m7.breakthrough_achieved': '达成突破',
  'event.m7.breakthrough_weakened': '突破衰减',
  'event.m7.breakthrough_ended': '突破结束',

  // 28 M7-only rejection code labels
  'rejection.m7.RUIN_NOT_FOUND': '找不到该遗迹',
  'rejection.m7.RUIN_NOT_ACCESSIBLE': '无法进入该遗迹',
  'rejection.m7.RUIN_COLLAPSED': '遗迹已经坍塌',
  'rejection.m7.RUIN_EXPLORATION_LIMIT': '遗迹探索次数已用尽',
  'rejection.m7.NOT_AT_RUIN_PROVINCE': '受控角色不在遗迹所在省份',
  'rejection.m7.CHARACTER_UNAVAILABLE': '受控角色当前不可行动',
  'rejection.m7.INVALID_APPROACH': '行动方式无效',
  'rejection.m7.CREATURE_NOT_FOUND': '找不到该生物',
  'rejection.m7.CREATURE_DEAD': '该生物已经死亡',
  'rejection.m7.NOT_AT_CREATURE_PROVINCE': '受控角色不在生物栖地省份',
  'rejection.m7.PACT_KIND_MISMATCH': '契约种类与庇护者不匹配',
  'rejection.m7.PATRON_UNAVAILABLE': '庇护者当前不可缔结契约',
  'rejection.m7.PACT_PATRON_LIMIT': '该庇护者或活跃契约数已达上限',
  'rejection.m7.PACT_PARTNER_LIMIT': '受控角色已有活跃契约',
  'rejection.m7.NO_DEBIT_AUTHORITY': '受控角色没有该定居点的支出权限',
  'rejection.m7.PACT_NOT_FOUND': '找不到该契约',
  'rejection.m7.NOT_PACT_PARTNER': '受控角色不是该契约的伙伴',
  'rejection.m7.ARTIFACT_NOT_FOUND': '找不到该文物',
  'rejection.m7.ARTIFACT_NOT_HELD': '受控角色未持有该完整文物',
  'rejection.m7.RECIPIENT_UNAVAILABLE': '目标角色不可接受赠予',
  'rejection.m7.ARTIFACT_HOLDER_CAP': '目标角色文物持有已达上限',
  'rejection.m7.REALM_NOT_FOUND': '找不到该灵界',
  'rejection.m7.REALM_SEALED': '灵界尚未开放',
  'rejection.m7.REALM_OCCUPIED': '灵界已有访客',
  'rejection.m7.NOT_AT_GATE_PROVINCE': '受控角色不在灵界门扉所在省份',
  'rejection.m7.REALM_GATE_AHEAD': '门扉所在省份没有可扣款的定居点账户',
  'rejection.m7.REALM_TRAPPED': '受困于灵界，暂时无法离开',
  'rejection.m7.NOT_REALM_VISITOR': '受控角色不是该灵界的访客',
} as const;

export type M7UiTextKey = keyof typeof M7_UI_TEXT;
export const M7_UI_TEXT_KEYS = Object.keys(M7_UI_TEXT) as readonly M7UiTextKey[];

export function localizeM7Text(
  key: M7UiTextKey,
  params?: Readonly<Record<string, string | number>>,
): string {
  const template: string = ownLabel(M7_UI_TEXT, key) ?? key;
  if (params === undefined) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : match);
}

/* ------------------------------------------------------------------------- */
/* Events and rejections                                                     */
/* ------------------------------------------------------------------------- */

const M7_EVENT_TYPE_KEYS: Readonly<Record<M7EventType, M7UiTextKey>> = {
  ruin_discovered: 'event.m7.ruin_discovered',
  ruin_opened: 'event.m7.ruin_opened',
  ruin_explored: 'event.m7.ruin_explored',
  ruin_collapsed: 'event.m7.ruin_collapsed',
  artifact_recorded: 'event.m7.artifact_recorded',
  artifact_moved: 'event.m7.artifact_moved',
  artifact_destroyed: 'event.m7.artifact_destroyed',
  creature_sighted: 'event.m7.creature_sighted',
  creature_goal_changed: 'event.m7.creature_goal_changed',
  creature_encounter_resolved: 'event.m7.creature_encounter_resolved',
  creature_died: 'event.m7.creature_died',
  pact_formed: 'event.m7.pact_formed',
  pact_tithe_shortfall: 'event.m7.pact_tithe_shortfall',
  pact_breached: 'event.m7.pact_breached',
  pact_ended: 'event.m7.pact_ended',
  realm_gate_opened: 'event.m7.realm_gate_opened',
  realm_entered: 'event.m7.realm_entered',
  realm_trial_resolved: 'event.m7.realm_trial_resolved',
  realm_trapped: 'event.m7.realm_trapped',
  realm_exited: 'event.m7.realm_exited',
  breakthrough_achieved: 'event.m7.breakthrough_achieved',
  breakthrough_weakened: 'event.m7.breakthrough_weakened',
  breakthrough_ended: 'event.m7.breakthrough_ended',
};

export function localizeM7EventType(type: string): string {
  if (type === 'world_upgraded') return localizeM7Text('event.m7.world_upgraded');
  const key = ownLabel(M7_EVENT_TYPE_KEYS, type);
  if (key !== undefined) return localizeM7Text(key);
  const frozen = localizeM6EventType(type);
  return frozen === localizeM6Text('m6.event.unknown') ? localizeM7Text('m7.event.unknown') : frozen;
}

const M7_REJECTION_KEYS: Readonly<Record<M7OnlyRejectionCode, M7UiTextKey>> = {
  RUIN_NOT_FOUND: 'rejection.m7.RUIN_NOT_FOUND',
  RUIN_NOT_ACCESSIBLE: 'rejection.m7.RUIN_NOT_ACCESSIBLE',
  RUIN_COLLAPSED: 'rejection.m7.RUIN_COLLAPSED',
  RUIN_EXPLORATION_LIMIT: 'rejection.m7.RUIN_EXPLORATION_LIMIT',
  NOT_AT_RUIN_PROVINCE: 'rejection.m7.NOT_AT_RUIN_PROVINCE',
  CHARACTER_UNAVAILABLE: 'rejection.m7.CHARACTER_UNAVAILABLE',
  INVALID_APPROACH: 'rejection.m7.INVALID_APPROACH',
  CREATURE_NOT_FOUND: 'rejection.m7.CREATURE_NOT_FOUND',
  CREATURE_DEAD: 'rejection.m7.CREATURE_DEAD',
  NOT_AT_CREATURE_PROVINCE: 'rejection.m7.NOT_AT_CREATURE_PROVINCE',
  PACT_KIND_MISMATCH: 'rejection.m7.PACT_KIND_MISMATCH',
  PATRON_UNAVAILABLE: 'rejection.m7.PATRON_UNAVAILABLE',
  PACT_PATRON_LIMIT: 'rejection.m7.PACT_PATRON_LIMIT',
  PACT_PARTNER_LIMIT: 'rejection.m7.PACT_PARTNER_LIMIT',
  NO_DEBIT_AUTHORITY: 'rejection.m7.NO_DEBIT_AUTHORITY',
  PACT_NOT_FOUND: 'rejection.m7.PACT_NOT_FOUND',
  NOT_PACT_PARTNER: 'rejection.m7.NOT_PACT_PARTNER',
  ARTIFACT_NOT_FOUND: 'rejection.m7.ARTIFACT_NOT_FOUND',
  ARTIFACT_NOT_HELD: 'rejection.m7.ARTIFACT_NOT_HELD',
  RECIPIENT_UNAVAILABLE: 'rejection.m7.RECIPIENT_UNAVAILABLE',
  ARTIFACT_HOLDER_CAP: 'rejection.m7.ARTIFACT_HOLDER_CAP',
  REALM_NOT_FOUND: 'rejection.m7.REALM_NOT_FOUND',
  REALM_SEALED: 'rejection.m7.REALM_SEALED',
  REALM_OCCUPIED: 'rejection.m7.REALM_OCCUPIED',
  NOT_AT_GATE_PROVINCE: 'rejection.m7.NOT_AT_GATE_PROVINCE',
  REALM_GATE_AHEAD: 'rejection.m7.REALM_GATE_AHEAD',
  REALM_TRAPPED: 'rejection.m7.REALM_TRAPPED',
  NOT_REALM_VISITOR: 'rejection.m7.NOT_REALM_VISITOR',
};

const M7_ONLY_REJECTION_SET: ReadonlySet<string> = new Set(M7_ONLY_REJECTION_CODES);

export function localizeM7Rejection(code: M7RejectionCode): string {
  if (M7_ONLY_REJECTION_SET.has(code)) {
    const key = ownLabel(M7_REJECTION_KEYS, code);
    const label = key === undefined ? localizeM7Text('m7.error.generic') : localizeM7Text(key);
    return `${label}（${code}）`;
  }
  return localizeM6Rejection(code as M6RejectionCode);
}

/* ------------------------------------------------------------------------- */
/* Content names                                                             */
/* ------------------------------------------------------------------------- */

const RUIN_NAME_KEYS: Readonly<Record<string, M7UiTextKey>> = {
  'shinobi-m7:ruin-cairn-of-the-first-blade': 'm7.ruin.cairnOfFirstBlade',
  'shinobi-m7:ruin-tide-watchers-grotto': 'm7.ruin.tideWatchersGrotto',
  'shinobi-m7:ruin-ash-stair': 'm7.ruin.ashStair',
  'shinobi-m7:ruin-silent-bell-tower': 'm7.ruin.silentBellTower',
};

const ARTIFACT_NAME_KEYS: Readonly<Record<string, M7UiTextKey>> = {
  'shinobi-m7:artifact-founder-seal': 'm7.artifact.founderSeal',
  'shinobi-m7:artifact-ward-mask': 'm7.artifact.wardMask',
  'shinobi-m7:artifact-sealed-scroll-case': 'm7.artifact.sealedScrollCase',
  'shinobi-m7:artifact-ash-crown': 'm7.artifact.ashCrown',
  'shinobi-m7:artifact-blade-of-first-clan': 'm7.artifact.bladeOfFirstClan',
  'shinobi-m7:artifact-spirit-lantern': 'm7.artifact.spiritLantern',
  'shinobi-m7:artifact-mirror-shard': 'm7.artifact.mirrorShard',
  'shinobi-m7:artifact-ember-core': 'm7.artifact.emberCore',
};

const CREATURE_NAME_KEYS: Readonly<Record<string, M7UiTextKey>> = {
  'shinobi-m7:creature-stone-ape': 'm7.creature.stoneApe',
  'shinobi-m7:creature-river-serpent': 'm7.creature.riverSerpent',
  'shinobi-m7:creature-storm-raven': 'm7.creature.stormRaven',
  'shinobi-m7:creature-ash-fox': 'm7.creature.ashFox',
};

const PACT_KIND_NAME_KEYS: Readonly<Record<M7PactKind, M7UiTextKey>> = {
  beast_bond: 'm7.pactKind.beastBond',
  spirit_covenant: 'm7.pactKind.spiritCovenant',
  guardian_ward: 'm7.pactKind.guardianWard',
  forbidden_bargain: 'm7.pactKind.forbiddenBargain',
};

const REALM_NAME_KEYS: Readonly<Record<string, M7UiTextKey>> = {
  'shinobi-m7:realm-ember-ward': 'm7.realm.emberWard',
  'shinobi-m7:realm-tide-mirror': 'm7.realm.tideMirror',
  'shinobi-m7:realm-ash-cloud': 'm7.realm.ashCloud',
  'shinobi-m7:realm-silent-bell': 'm7.realm.silentBell',
};

const PATH_NAME_KEYS: Readonly<Record<string, M7UiTextKey>> = {
  'shinobi-m7:path-spirit-awakening': 'm7.path.spiritAwakening',
  'shinobi-m7:path-beast-bond': 'm7.path.beastBond',
  'shinobi-m7:path-forbidden-insight': 'm7.path.forbiddenInsight',
};

function nameFrom(table: Readonly<Record<string, M7UiTextKey>>, id: string, unknownKey: M7UiTextKey): string {
  const key = ownLabel(table, id);
  return localizeM7Text(key ?? unknownKey);
}

export function localizeM7RuinName(blueprintId: string): string {
  return nameFrom(RUIN_NAME_KEYS, blueprintId, 'm7.ruin.unknown');
}

export function localizeM7ArtifactName(blueprintId: string): string {
  return nameFrom(ARTIFACT_NAME_KEYS, blueprintId, 'm7.artifact.unknown');
}

export function localizeM7CreatureName(speciesId: string): string {
  return nameFrom(CREATURE_NAME_KEYS, speciesId, 'm7.creature.unknown');
}

export function localizeM7PactKindName(kind: string): string {
  return nameFrom(PACT_KIND_NAME_KEYS, kind, 'm7.pact.unknown');
}

export function localizeM7RealmName(blueprintId: string): string {
  return nameFrom(REALM_NAME_KEYS, blueprintId, 'm7.realm.unknown');
}

export function localizeM7PathName(pathId: string): string {
  return nameFrom(PATH_NAME_KEYS, pathId, 'm7.path.unknown');
}

/* ------------------------------------------------------------------------- */
/* Enum labels                                                               */
/* ------------------------------------------------------------------------- */

const CAPABILITY_KEYS: Readonly<Record<M7ArtifactCapability, M7UiTextKey>> = {
  sealing: 'm7.capability.sealing',
  warding: 'm7.capability.warding',
  insight: 'm7.capability.insight',
  binding: 'm7.capability.binding',
  sustaining: 'm7.capability.sustaining',
};

const RUIN_STATUS_KEYS: Readonly<Record<M7RuinStatus, M7UiTextKey>> = {
  sealed: 'm7.status.ruin.sealed',
  open: 'm7.status.ruin.open',
  depleted: 'm7.status.ruin.depleted',
  collapsed: 'm7.status.ruin.collapsed',
};

const ARTIFACT_STATUS_KEYS: Readonly<Record<M7ArtifactStatus, M7UiTextKey>> = {
  intact: 'm7.status.artifact.intact',
  destroyed: 'm7.status.artifact.destroyed',
};

const CREATURE_STATUS_KEYS: Readonly<Record<M7CreatureStatus, M7UiTextKey>> = {
  active: 'm7.status.creature.active',
  dead: 'm7.status.creature.dead',
};

const REALM_STATUS_KEYS: Readonly<Record<M7RealmStatus, M7UiTextKey>> = {
  sealed: 'm7.status.realm.sealed',
  open: 'm7.status.realm.open',
};

const AWAKENED_STATUS_KEYS: Readonly<Record<M7AwakenedStatus, M7UiTextKey>> = {
  active: 'm7.status.awakened.active',
  ended: 'm7.status.awakened.ended',
};

const END_REASON_KEYS: Readonly<Record<M7AwakenedEndReason, M7UiTextKey>> = {
  aged: 'm7.endReason.aged',
  deceased: 'm7.endReason.deceased',
};

const GOAL_KIND_KEYS: Readonly<Record<M7CreatureGoalKind, M7UiTextKey>> = {
  wander: 'm7.goalKind.wander',
  guard: 'm7.goalKind.guard',
  hoard: 'm7.goalKind.hoard',
  hunt: 'm7.goalKind.hunt',
  seek_pact: 'm7.goalKind.seek_pact',
};

const MEMORY_KIND_KEYS: Readonly<Record<M7CreatureMemoryKind, M7UiTextKey>> = {
  attacked: 'm7.memoryKind.attacked',
  pacted: 'm7.memoryKind.pacted',
  pact_broken: 'm7.memoryKind.pact_broken',
  driven_off: 'm7.memoryKind.driven_off',
  sighted: 'm7.memoryKind.sighted',
};

const OBLIGATION_KIND_KEYS: Readonly<Record<M7CreatureObligationKind, M7UiTextKey>> = {
  tithe_watch: 'm7.obligationKind.tithe_watch',
  pact_service: 'm7.obligationKind.pact_service',
};

const PROVENANCE_KIND_KEYS: Readonly<Record<M7ProvenanceKind, M7UiTextKey>> = {
  recorded: 'm7.provenanceKind.recorded',
  inherited: 'm7.provenanceKind.inherited',
  gifted: 'm7.provenanceKind.gifted',
  lost: 'm7.provenanceKind.lost',
  realm_granted: 'm7.provenanceKind.realm_granted',
  destroyed: 'm7.provenanceKind.destroyed',
};

const REF_KIND_KEYS: Readonly<Record<M7ArtifactHolderKind, M7UiTextKey>> = {
  character: 'm7.refKind.character',
  settlement: 'm7.refKind.settlement',
  ruin: 'm7.refKind.ruin',
  creature: 'm7.refKind.creature',
  none: 'm7.refKind.none',
};

const APPROACH_KEYS: Readonly<Record<'cautious' | 'bold', M7UiTextKey>> = {
  cautious: 'm7.approach.cautious',
  bold: 'm7.approach.bold',
};

const CONFRONT_APPROACH_KEYS: Readonly<Record<'drive_off' | 'slay', M7UiTextKey>> = {
  drive_off: 'm7.confront.drive_off',
  slay: 'm7.confront.slay',
};

const TITHE_RESOURCE_KEYS: Readonly<Record<M7TitheResourceId, M7UiTextKey>> = {
  food: 'm7.tithe.food',
  materials: 'm7.tithe.materials',
};

const TRIGGER_KEYS: Readonly<Record<M7PactTrigger, M7UiTextKey>> = {
  player: 'm7.trigger.player',
  npc: 'm7.trigger.npc',
};

const PATRON_KIND_KEYS: Readonly<Record<M7PatronKind, M7UiTextKey>> = {
  creature: 'm7.patron.creature',
  ruin: 'm7.patron.ruin',
  realm: 'm7.patron.realm',
};

const RUIN_OUTCOME_KEYS: Readonly<Record<string, M7UiTextKey>> = {
  loot: 'm7.outcome.ruin.loot',
  lore: 'm7.outcome.ruin.lore',
  open: 'm7.outcome.ruin.open',
  ward_strike: 'm7.outcome.ruin.ward_strike',
};

const ENCOUNTER_OUTCOME_KEYS: Readonly<Record<string, M7UiTextKey>> = {
  mauled: 'm7.outcome.encounter.mauled',
  sighted: 'm7.outcome.encounter.sighted',
  driven_off: 'm7.outcome.encounter.driven_off',
};

const TRIAL_OUTCOME_KEYS: Readonly<Record<string, M7UiTextKey>> = {
  passed: 'm7.outcome.trial.passed',
  failed: 'm7.outcome.trial.failed',
  blessing: 'm7.outcome.trial.blessing',
};

const EXIT_REASON_KEYS: Readonly<Record<string, M7UiTextKey>> = {
  player: 'm7.exitReason.player',
  timeout: 'm7.exitReason.timeout',
  ejected: 'm7.exitReason.ejected',
  visitor_died: 'm7.exitReason.visitor_died',
};

const PACT_END_REASON_KEYS: Readonly<Record<string, M7UiTextKey>> = {
  fulfilled: 'm7.pactEndReason.fulfilled',
  broken: 'm7.pactEndReason.broken',
  partner_died: 'm7.pactEndReason.partner_died',
};

const PACT_BREACH_REASON_KEYS: Readonly<Record<string, M7UiTextKey>> = {
  tithe_shortfall: 'm7.pactBreachReason.tithe_shortfall',
  partner_break: 'm7.pactBreachReason.partner_break',
};

const GOAL_CHANGE_REASON_KEYS: Readonly<Record<string, M7UiTextKey>> = {
  decided: 'm7.goalChangeReason.decided',
  cooldown: 'm7.goalChangeReason.cooldown',
  expired: 'm7.goalChangeReason.expired',
  encounter: 'm7.goalChangeReason.encounter',
};

const ARTIFACT_ORIGIN_KEYS: Readonly<Record<string, M7UiTextKey>> = {
  initial: 'm7.artifactOrigin.initial',
  ruin_loot: 'm7.artifactOrigin.ruin_loot',
  realm_blessing: 'm7.artifactOrigin.realm_blessing',
};

const ARTIFACT_MOVE_REASON_KEYS: Readonly<Record<string, M7UiTextKey>> = {
  inherited: 'm7.artifactMoveReason.inherited',
  gifted: 'm7.artifactMoveReason.gifted',
  lost: 'm7.artifactMoveReason.lost',
};

function enumLabel(table: Readonly<Record<string, M7UiTextKey>>, value: string, unknownKey: M7UiTextKey): string {
  return localizeM7Text(ownLabel(table, value) ?? unknownKey);
}

export function localizeM7CapabilityName(capability: string): string {
  return enumLabel(CAPABILITY_KEYS, capability, 'm7.capability.unknown');
}
export function localizeM7RuinStatus(status: string): string {
  return enumLabel(RUIN_STATUS_KEYS, status, 'm7.status.unknown');
}
export function localizeM7ArtifactStatus(status: string): string {
  return enumLabel(ARTIFACT_STATUS_KEYS, status, 'm7.status.unknown');
}
export function localizeM7CreatureStatus(status: string): string {
  return enumLabel(CREATURE_STATUS_KEYS, status, 'm7.status.unknown');
}
export function localizeM7RealmStatus(status: string): string {
  return enumLabel(REALM_STATUS_KEYS, status, 'm7.status.unknown');
}
export function localizeM7AwakenedStatus(status: string): string {
  return enumLabel(AWAKENED_STATUS_KEYS, status, 'm7.status.unknown');
}
export function localizeM7EndReason(reason: string): string {
  return enumLabel(END_REASON_KEYS, reason, 'm7.status.unknown');
}
export function localizeM7GoalKind(kind: string): string {
  return enumLabel(GOAL_KIND_KEYS, kind, 'm7.status.unknown');
}
export function localizeM7MemoryKind(kind: string): string {
  return enumLabel(MEMORY_KIND_KEYS, kind, 'm7.status.unknown');
}
export function localizeM7ObligationKind(kind: string): string {
  return enumLabel(OBLIGATION_KIND_KEYS, kind, 'm7.status.unknown');
}
export function localizeM7ProvenanceKind(kind: string): string {
  return enumLabel(PROVENANCE_KIND_KEYS, kind, 'm7.status.unknown');
}
export function localizeM7RefKind(kind: string): string {
  return enumLabel(REF_KIND_KEYS, kind, 'm7.status.unknown');
}
export function localizeM7Approach(approach: string): string {
  return enumLabel(APPROACH_KEYS, approach, 'm7.status.unknown');
}
export function localizeM7ConfrontApproach(approach: string): string {
  return enumLabel(CONFRONT_APPROACH_KEYS, approach, 'm7.status.unknown');
}
export function localizeM7TitheResource(resource: string): string {
  return enumLabel(TITHE_RESOURCE_KEYS, resource, 'm7.status.unknown');
}
export function localizeM7Trigger(trigger: string): string {
  return enumLabel(TRIGGER_KEYS, trigger, 'm7.status.unknown');
}
export function localizeM7PatronKind(kind: string): string {
  return enumLabel(PATRON_KIND_KEYS, kind, 'm7.status.unknown');
}
export function localizeM7RuinOutcome(outcome: string): string {
  return enumLabel(RUIN_OUTCOME_KEYS, outcome, 'm7.status.unknown');
}
export function localizeM7EncounterOutcome(outcome: string): string {
  return enumLabel(ENCOUNTER_OUTCOME_KEYS, outcome, 'm7.status.unknown');
}
export function localizeM7TrialOutcome(outcome: string): string {
  return enumLabel(TRIAL_OUTCOME_KEYS, outcome, 'm7.status.unknown');
}
export function localizeM7ExitReason(reason: string): string {
  return enumLabel(EXIT_REASON_KEYS, reason, 'm7.status.unknown');
}
export function localizeM7PactEndReason(reason: string): string {
  return enumLabel(PACT_END_REASON_KEYS, reason, 'm7.status.unknown');
}
export function localizeM7PactBreachReason(reason: string): string {
  return enumLabel(PACT_BREACH_REASON_KEYS, reason, 'm7.status.unknown');
}
export function localizeM7GoalChangeReason(reason: string): string {
  return enumLabel(GOAL_CHANGE_REASON_KEYS, reason, 'm7.status.unknown');
}
export function localizeM7ArtifactOrigin(origin: string): string {
  return enumLabel(ARTIFACT_ORIGIN_KEYS, origin, 'm7.status.unknown');
}
export function localizeM7ArtifactMoveReason(reason: string): string {
  return enumLabel(ARTIFACT_MOVE_REASON_KEYS, reason, 'm7.status.unknown');
}

/* ------------------------------------------------------------------------- */
/* Sequence-derived serial labels                                            */
/* ------------------------------------------------------------------------- */

function decodeSequenceId(id: string, prefix: string): number | null {
  const head = `${prefix}_`;
  if (!id.startsWith(head)) return null;
  const tail = id.slice(head.length);
  if (tail.length < 6 || !/^[0-9a-z]+$/.test(tail)) return null;
  const value = Number.parseInt(tail, 36);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function localizeM7PactSerialName(pactId: string): string {
  const serial = decodeSequenceId(pactId, 'pact');
  return serial === null
    ? localizeM7Text('m7.pact.unknown')
    : localizeM7Text('m7.pactSerial.numbered', { serial });
}

export function localizeM7BreakthroughSerialName(breakthroughId: string): string {
  const serial = decodeSequenceId(breakthroughId, 'breakthrough');
  return serial === null
    ? localizeM7Text('m7.breakthrough.unknown')
    : localizeM7Text('m7.breakthroughSerial.numbered', { serial });
}

export function describeM7Error(error: unknown): string {
  return describeM6Error(error);
}
