import type { M5RejectionCode } from '../simulation/core/m5Commands';
import type { M6RejectionCode } from '../simulation/core/m6Commands';
import { M6_ONLY_REJECTION_CODES } from '../simulation/core/m6Commands';
import type { M6WorkerErrorCode } from '../workers/m6Protocol';
import { localizeClanId, localizeContentKey, localizeEventType, localizeProvinceId, localizeRejection, localizeSettlementId } from './localization';

function ownLabel<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/**
 * Every visible M6 presentation string is addressed by one of these keys.
 * M6 *_UI_TEXT copy lives only here; m6App.ts and m6View.ts contain no CJK.
 */
export const M6_UI_TEXT = {
  // Entry wiring in main.ts
  'm6.entry.heading': '文明（M6）',
  'm6.entry.seedLabel': '种子',
  'm6.entry.worldLabel': 'M6 世界 ID',
  'm6.entry.sourceLabel': 'M5 来源世界 ID',
  'm6.entry.create': '创建 M6 世界并打开文明',
  'm6.entry.open': '打开 M6 世界',
  'm6.entry.migrate': '迁移已存储的 M5 世界',
  'm6.entry.initialStatus': 'M6 文明层为可选模式：可创建、打开或迁移 M5 世界。',
  'm6.entry.opening': '正在打开文明页…',
  'm6.entry.unavailable': 'M6 暂不可用：{message}',
  'm6.entry.needWorldId': '请输入已保存的 M6 世界 ID',
  'm6.entry.needSourceId': '请输入已存储的 M5 来源世界 ID',
  'm6.entry.worldUnremembered': '无法写入浏览器本地存储',

  // View header and world/advance controls
  'm6.title': '忍者编年史 M6 · 文明',
  'm6.subtitle': '文明层：国家、制度、知识、战争与定居点',
  'm6.back': '返回主菜单',
  'm6.world.heading': '世界与推进',
  'm6.world.summary': 'M6 世界存档 · 第 {month} 月 · 修订版 {revision}',
  'm6.world.controlled': '受控角色：{name}',
  'm6.advance.monthsLabel': '推进月数',
  'm6.advance.monthsOption': '{months} 个月',
  'm6.advance.start': '推进',
  'm6.advance.cancel': '取消推进',
  'm6.advance.cancelHint': '推进可在已提交月份边界取消。',
  'm6.advance.policy': '推进采用重要事件中断策略；受控角色或焦点角色死亡时会暂停。',
  'm6.advance.idle': '尚未开始推进。',
  'm6.advance.pauseControlledDied': '受控角色死亡',
  'm6.advance.pauseFocusedDied': '焦点角色死亡',

  // Civilization actions block (travel / training / world actions)
  'm6.actions.heading': '文明行动',
  'm6.actions.travelHeading': '旅行',
  'm6.actions.trainingHeading': '训练',
  'm6.actions.worldHeading': '存档与导入导出',
  'm6.travel.destinationLabel': '旅行目的地',
  'm6.travel.start': '开始旅行',
  'm6.train.skillLabel': '训练技能',
  'm6.train.start': '开始训练',
  'm6.train.skill.taijutsu': '体术',
  'm6.train.skill.ninjutsu': '忍术',
  'm6.train.skill.genjutsu': '幻术',
  'm6.world.save': '保存',
  'm6.world.export': '导出存档',
  'm6.world.import': '导入存档',
  'm6.world.importFileLabel': '选择要导入的 M6 存档文件',
  'm6.world.exportOutputLabel': '导出文本',
  'm6.reason.actorBusy': '受控角色正在进行其他活动',
  'm6.reason.invalidDestination': '目的地省份无效',
  'm6.reason.alreadyAtDestination': '受控角色已在目的地',
  'm6.reason.locationNotAllowed': '该省不在旅行路网中',
  'm6.reason.noRoute': '当前所在地没有通往该省的路线',
  'm6.reason.goalCapacity': '受控角色的目标数量已达上限',
  'm6.reason.noTravelGoalTemplate': '当前无法前往该省',
  'm6.reason.invalidSkill': '训练技能无效',
  'm6.reason.noSkill': '受控角色没有该技能',
  'm6.reason.noWorld': '尚未加载世界',
  'm6.status.saved': '已保存 M6 世界，修订版 {revision}。',
  'm6.status.exported': '已导出 M6 世界存档（{bytes} 字节）。',
  'm6.status.imported': '已导入 M6 世界，修订版 {revision}。',
  'm6.status.importedUnremembered': '已打开导入的 M6 世界（修订版 {revision}），但无法记住上次世界：{message}。刷新后请手动输入世界 ID {worldId} 重新打开。',
  'm6.status.importFailed': '导入 M6 世界失败：{message}',
  'm6.status.saveFailed': '保存 M6 世界失败：{message}',
  'm6.status.exportFailed': '导出 M6 世界失败：{message}',

  // Section headings
  'm6.section.nations': '国家',
  'm6.section.institutions': '制度',
  'm6.section.knowledge': '知识',
  'm6.section.wars': '战争',
  'm6.section.settlements': '定居点',
  'm6.section.character': '角色检查器',
  'm6.section.history': '历史记录',

  // Shared fragments
  'm6.text.none': '无',
  'm6.text.yes': '是',
  'm6.text.no': '否',
  'm6.text.listSeparator': '、',
  'm6.text.roleJoiner': '；',
  'm6.error.generic': '操作失败',

  // Status and command feedback
  'm6.status.loading': '正在加载 M6 世界…',
  'm6.status.ready': 'M6 文明页已就绪。',
  'm6.status.loadFailed': '加载世界失败：{message}',
  'm6.status.commandApplied': '操作已提交。',
  'm6.status.commandInterrupted': '操作已提交，但因{reason}暂停。',
  'm6.status.commandDuplicate': '重复命令已返回既有结果。',
  'm6.status.commandRejected': '操作被拒绝：{reason}',
  'm6.status.advanceApplied': '已推进 {months} 个月。',
  'm6.status.advanceInterrupted': '已推进 {months} 个月，因{reason}暂停。',
  'm6.status.advanceCancelled': '已取消：完成 {completed}/{total} 个月。',
  'm6.status.advanceRejected': '推进被拒绝：{reason}',
  'm6.status.advanceProgress': '进度：{completed}/{total} 个月（修订版 {revision}，第 {monthIndex} 月）',

  // Disabled action reasons
  'm6.reason.busy': '正在处理其他操作',
  'm6.reason.busyAdvancing': '正在推进月份',
  'm6.reason.refreshing': '正在刷新数据',
  'm6.reason.cancelNotRunning': '当前没有正在进行的推进。',
  'm6.reason.noActor': '没有在世的受控角色',
  'm6.reason.officePermission': '需要该定居点的职权',
  'm6.reason.blueprintLocked': '该制度尚未解锁',
  'm6.reason.invalidBlueprint': '未知的制度蓝图',
  'm6.reason.institutionExists': '该定居点已存在此制度',
  'm6.reason.institutionCap': '制度数量已达上限',
  'm6.reason.insufficientStock': '资源不足',
  'm6.reason.noAcademy': '尚无运行中的学院',
  'm6.reason.scholarOnly': '受控角色不是该学院的学者',
  'm6.reason.skillTooLow': '学者技能经验不足（至少 {min}）',
  'm6.reason.knowledgeKnown': '该知识已经掌握',
  'm6.reason.knowledgeNotResearchable': '该知识不可研究',
  'm6.reason.prerequisites': '前置知识尚未掌握',
  'm6.reason.researchSlotBusy': '研究槽位已被占用',
  'm6.reason.notNationRuler': '只有国家统治者可以执行此操作',
  'm6.reason.invalidTarget': '请选择另一个国家',
  'm6.reason.nationAtWar': '国家已处于战争中',
  'm6.reason.warTruceActive': '休战期内不能宣战',
  'm6.reason.nationsNotAdjacent': '两国并不相邻',
  'm6.reason.warCap': '同时战争数量已达上限',
  'm6.reason.warNotFound': '找不到该战争',
  'm6.reason.foundingSiteInvalid': '建村地点无效',
  'm6.reason.foundingPopulationTooLow': '父定居点人口不足',
  'm6.reason.settlementCap': '定居点数量已达上限',
  'm6.reason.provinceCap': '该省定居点已达上限',
  'm6.reason.foundingCooldown': '建村冷却中',
  'm6.reason.notAtProvince': '受控角色不在目标省份',
  'm6.reason.noEligibleGovernor': '没有合格的总督人选',

  // Nations section
  'm6.nations.empty': '当前没有国家。',
  'm6.nations.legitimacy': '合法性：{value}/10000',
  'm6.nations.ruler': '统治者：{name}',
  'm6.nations.vacant': '空缺',
  'm6.nations.capital': '首都：{settlement}',
  'm6.nations.members': '成员：{settlements}',
  'm6.nations.atWar': '交战中',
  'm6.nations.truce': '休战至第 {month} 月',
  'm6.nations.peace': '和平',
  'm6.nation.numbered': '第 {serial} 国',
  'm6.nation.unknown': '未知国家',

  // Institutions section
  'm6.institutions.blockHeading': '{settlement} 的制度',
  'm6.institutions.empty': '尚无制度',
  'm6.institutions.statusActive': '运行中',
  'm6.institutions.statusDeclining': '衰退中',
  'm6.institutions.line': '{blueprint}（{status}）· 角色：{roles}',
  'm6.institutions.upkeep': '月维护：食物 {food}、材料 {materials}',
  'm6.institutions.blueprintLabel': '蓝图',
  'm6.institutions.blueprintOption': '{name}（食物 {food}、材料 {materials}）',
  'm6.institutions.found': '建立制度',
  'm6.institutions.rolePair': '{slot}：{holder}',
  'm6.institutions.numbered': '制度 {serial}',
  'm6.institution.numbered': '制度 {serial}',
  'm6.institution.unknown': '未知制度',
  'm6.institutions.blueprintUnknown': '未知蓝图',

  // Knowledge section
  'm6.knowledge.tableLabel': '知识状态表（聚焦后可使用左右方向键横向滚动）',
  'm6.knowledge.columnName': '名称',
  'm6.knowledge.columnStatus': '状态',
  'm6.knowledge.columnCarriers': '载体',
  'm6.knowledge.columnArchived': '存档',
  'm6.knowledge.statusKnown': '已知',
  'm6.knowledge.statusUnknown': '未知',
  'm6.knowledge.statusLost': '已失传',
  'm6.knowledge.archivedYes': '已存档',
  'm6.knowledge.archivedNo': '未存档',
  'm6.knowledge.academyLabel': '学院',
  'm6.knowledge.academyNone': '尚无运行中的学院',
  'm6.knowledge.academyOption': '{institution}（{settlement}）',
  'm6.knowledge.targetLabel': '研究知识',
  'm6.knowledge.targetNone': '暂无可研究知识',
  'm6.knowledge.research': '开始研究',
  'm6.knowledge.projectsHeading': '研究项目',
  'm6.knowledge.projectsEmpty': '当前没有研究项目。',
  'm6.knowledge.projectLine': '{institution} → {knowledge}：{points}/{required} 点（每月材料 {materials}）',
  'm6.knowledge.projectStalled': '已停滞 {months} 月',
  'm6.knowledge.requiredUnknown': '—',
  'm6.knowledge.unknown': '未知知识',

  // Wars section
  'm6.wars.empty': '当前没有战争。',
  'm6.wars.line': '{aggressor} 对 {defender}（{war}）',
  'm6.wars.score': '战况：{score}',
  'm6.wars.duration': '已进行 {months} 月',
  'm6.wars.costMonthly': '每月军需：每方食物 4、材料 1',
  'm6.wars.costTotal': '累计：食物 {food}、材料 {materials}、伤亡 {casualties}',
  'm6.wars.targetLabel': '目标国家',
  'm6.wars.targetNone': '暂无可宣战国家',
  'm6.wars.declare': '宣战',
  'm6.wars.peace': '提出和平',
  'm6.war.numbered': '战争 {serial}',
  'm6.war.unknown': '未知战争',
  'm6.project.numbered': '研究项目 {serial}',
  'm6.project.unknown': '未知研究项目',

  // Settlements section
  'm6.settlements.row': '{name} · 人口：{population} · 所属：{nation}',
  'm6.settlements.villageTag': '（新村）',
  'm6.settlements.parentLabel': '父定居点',
  'm6.settlements.provinceLabel': '目标省份',
  'm6.settlements.governorLabel': '总督',
  'm6.settlements.found': '建立新村',
  'm6.settlements.cost': '建村成本：货币 12、食物 12、人口 200',
  'm6.settlements.provinceNone': '没有相邻可选省份',
  'm6.settlements.governorNone': '没有可选总督',
  'm6.settlement.unknown': '未知定居点',
  'm6.settlement.village': '第 {serial} 新村',

  // Character inspector
  'm6.character.selectLabel': '选择角色',
  'm6.character.roles': '制度角色：{roles}',
  'm6.character.roleEntry': '{blueprint}（{slot}）',
  'm6.character.carrier': '知识载体：{value}',
  'm6.character.carrierYes': '是（{knowledge}）',
  'm6.character.ruler': '国家统治者：{value}',
  'm6.character.rulerYes': '是（{nation}）',
  'm6.character.none': '无',
  'm6.character.unknown': '未知角色',
  'm6.character.nameDisambiguated': '{name}（{index}）',
  'm6.character.m1.sakura': '樱',
  'm6.character.m1.ren': '莲',
  'm6.character.m1.taro': '太郎',
  'm6.clan.unknown': '未知家族',

  // History page
  'm6.history.tableLabel': '历史事件表（聚焦后可使用左右方向键横向滚动）',
  'm6.history.columnSequence': '序号',
  'm6.history.columnMonth': '月份',
  'm6.history.columnEvent': '事件',
  'm6.history.empty': '尚无事件。',

  // Event lines and details
  'm6.events.line': '#{sequence} · 第 {month} 月 · {type}',
  'm6.events.lineWithDetail': '#{sequence} · 第 {month} 月 · {type} · {detail}',
  'm6.events.typeAndDetail': '{type}：{detail}',
  'm6.event.unknown': '未知事件',
  'm6.events.detailWorldNew': '新建 M6 世界',
  'm6.events.detailWorldMigrated': '已迁移为 M6 世界',
  'm6.events.detailInstitutionFounded': '{blueprint} 于 {settlement} 建立（创始人：{founder}，成本：食物 {food}、材料 {materials}）',
  'm6.events.detailRoleChanged': '{institution} 角色 {slot}：{previous} → {next}（{reason}）',
  'm6.events.reasonRoleAssigned': '指派',
  'm6.events.reasonRoleHolderDied': '持有者去世',
  'm6.events.reasonRoleHolderUnavailable': '持有者不可用',
  'm6.events.detailStatusChanged': '{institution}：{from} → {to}（{reason}）',
  'm6.events.statusActive': '运行中',
  'm6.events.statusDeclining': '衰退中',
  'm6.events.statusDissolved': '已解散',
  'm6.events.reasonUpkeepUnpaid': '维护未付',
  'm6.events.reasonRecovered': '已恢复',
  'm6.events.reasonRolesVacant': '角色空缺',
  'm6.events.reasonDeclineTimeout': '衰退超时',
  'm6.events.detailVillageFounded': '{settlement} 建立（父定居点：{parent}，总督：{governor}，迁入 {migrants} 人，转移货币 {currency}、食物 {food}）',
  'm6.events.detailNationFormed': '{nation} 成立：首都 {capital}，统治家族 {clan}，成员 {members}（{reason}）',
  'm6.events.reasonInitial': '初始',
  'm6.events.reasonSecession': '脱离',
  'm6.events.detailNationDissolved': '{nation} 解体（{reason}）',
  'm6.events.reasonNoSettlements': '无定居点',
  'm6.events.reasonAnnexed': '被吞并',
  'm6.events.detailSettlementNationChanged': '{settlement}：{from} → {to}（{reason}）',
  'm6.events.reasonFoundingJoin': '建村入籍',
  'm6.events.reasonConquest': '征服',
  'm6.events.detailRulerChanged': '{nation} 统治者：{previous} → {next}',
  'm6.events.detailResearchStarted': '{knowledge} 开始研究（{institution}，学者：{scholars}）',
  'm6.events.detailResearchCancelled': '{project} 取消（{reason}）',
  'm6.events.reasonStalled': '停滞',
  'm6.events.reasonInstitutionDissolved': '学院解散',
  'm6.events.reasonInventedElsewhere': '别处已发明',
  'm6.events.detailKnowledgeInvented': '{knowledge} {origin}（发明者：{inventor}，载体 {count} 人）',
  'm6.events.originInitial': '初始已知',
  'm6.events.originResearch': '经研究发明',
  'm6.events.originReinvention': '重新发明',
  'm6.events.detailKnowledgeTransmitted': '{knowledge} 经{via}传给 {learner}（传授者：{teacher}）',
  'm6.events.viaTeaching': '教学',
  'm6.events.viaAcademy': '学院传承',
  'm6.events.detailKnowledgeLost': '{knowledge} 失传（{reason}）',
  'm6.events.reasonCarriersDead': '载体全部死亡',
  'm6.events.reasonArchiveDissolved': '档案馆已解散',
  'm6.events.detailWarDeclared': '{aggressor} 对 {defender} 宣战（{war}，原因：{reason}）',
  'm6.events.reasonPlayer': '玩家',
  'm6.events.reasonBorder': '边境争端',
  'm6.events.reasonLegitimacy': '合法性危机',
  'm6.events.reasonFamine': '饥荒',
  'm6.events.detailWarCampaign': '{war}：{advantage} 占优，前线 {front}，强度 {strengthA} 对 {strengthD}，掷点 {roll}，伤亡 {casualtiesA}/{casualtiesD}，战况 {score}',
  'm6.events.detailWarShortage': '{war}：{nation} 军需短缺（食物{shortFood}、材料{shortMaterials}）',
  'm6.events.detailWarEnded': '{war} 结束：{outcome}，胜方 {winner}，转移 {settlement}，赔款 {indemnity}，休战至第 {truce} 月，累计食物 {food}、材料 {materials}、伤亡 {casualties}',
  'm6.events.outcomeVictory': '胜利',
  'm6.events.outcomeWhitePeace': '白和平',
  'm6.events.outcomeExhaustion': '耗尽',
  'm6.events.outcomeCollapse': '崩溃',
  'm6.events.outcomeAnnexed': '吞并',
  'm6.events.shortYes': '是',
  'm6.events.shortNo': '否',

  // Worker errors
  'm6.workerError.INVALID_REQUEST': '请求无效',
  'm6.workerError.INVALID_QUERY': '查询无效',
  'm6.workerError.NO_WORLD': '尚未加载世界',
  'm6.workerError.NOT_FOUND': '未找到目标',
  'm6.workerError.CORRUPT': '存档已损坏',
  'm6.workerError.STALE_HEAD': '存档头已过期',
  'm6.workerError.SAVE_CONFLICT': '保存冲突',
  'm6.workerError.MIGRATION_CONFLICT': '迁移冲突',
  'm6.workerError.EXPORT_TOO_LARGE': '导出内容超过大小上限',
  'm6.workerError.IMPORT_TOO_LARGE': '导入内容超过大小上限',
  'm6.workerError.IMPORT_INVALID_JSON': '导入内容不是有效 JSON',
  'm6.workerError.IMPORT_INVALID_FORMAT': '导入格式无效',
  'm6.workerError.IMPORT_INVALID_STATE': '导入状态无效',
  'm6.workerError.IMPORT_INCOMPATIBLE': '导入存档版本不兼容',
  'm6.workerError.IMPORT_CHECKSUM_MISMATCH': '导入校验和不匹配',
  'm6.workerError.ARCHIVE_ERROR': '存档错误',
  'm6.workerError.ENGINE_ERROR': '引擎错误',
  'm6.workerError.WORKER_FAILED': '工作线程失败',
  'm6.workerError.CLIENT_CLOSED': '客户端已关闭',
  'm6.workerError.PROTOCOL_ERROR': '协议错误',

  // Blueprint names
  'blueprint.m6.granary': '粮仓',
  'blueprint.m6.workshop': '工坊',
  'blueprint.m6.academy': '学院',
  'blueprint.m6.archive': '档案馆',
  'blueprint.m6.garrison': '驻军',
  'blueprint.m6.council': '议事会',
  'm6.blueprint.unknown': '未知蓝图',

  // Knowledge names
  'knowledge.m6.crop-rotation': '轮作',
  'knowledge.m6.forged-tools': '锻造工具',
  'knowledge.m6.record-keeping': '文书记录',
  'knowledge.m6.militia-drill': '民兵操练',
  'knowledge.m6.irrigation': '灌溉',
  'knowledge.m6.smelting': '冶炼',
  'knowledge.m6.supply-trains': '补给线',
  'knowledge.m6.fortification': '筑城',
  'knowledge.m6.census': '户籍普查',
  'knowledge.m6.law-codes': '法典',
  'knowledge.m6.sealing-lore': '封印术',
  'knowledge.m6.forbidden-scroll': '禁忌卷轴',

  // Role slot names
  'role.m6.steward': '管家',
  'role.m6.scholar-1': '学者一',
  'role.m6.scholar-2': '学者二',
  'role.m6.keeper': '档案官',
  'role.m6.captain': '队长',
  'role.m6.speaker': '议长',
  'm6.role.unknown': '未知角色',

  // Numbered nation names (design §6.3: nation.m6.<serial>)
  'nation.m6.1': '第一国',
  'nation.m6.2': '第二国',
  'nation.m6.3': '第三国',
  'nation.m6.4': '第四国',
  'nation.m6.5': '第五国',
  'nation.m6.6': '第六国',
  'nation.m6.7': '第七国',
  'nation.m6.8': '第八国',

  // 18 M6 event type labels
  'event.m6.world_upgraded': '世界升级',
  'event.m6.institution_founded': '制度建立',
  'event.m6.institution_role_changed': '制度角色变更',
  'event.m6.institution_status_changed': '制度状态变更',
  'event.m6.village_founded': '新村建立',
  'event.m6.nation_formed': '国家形成',
  'event.m6.nation_dissolved': '国家解体',
  'event.m6.settlement_nation_changed': '定居点归属变更',
  'event.m6.nation_ruler_changed': '国家统治者变更',
  'event.m6.research_started': '研究开始',
  'event.m6.research_cancelled': '研究取消',
  'event.m6.knowledge_invented': '知识发明',
  'event.m6.knowledge_transmitted': '知识传播',
  'event.m6.knowledge_lost': '知识失传',
  'event.m6.war_declared': '战争爆发',
  'event.m6.war_campaign_resolved': '战役结算',
  'event.m6.war_supply_shortage': '军需短缺',
  'event.m6.war_ended': '战争结束',

  // 18 M6-only rejection code labels
  'rejection.m6.FOUNDING_SITE_INVALID': '建村地点无效',
  'rejection.m6.FOUNDING_POPULATION_TOO_LOW': '父定居点人口不足',
  'rejection.m6.SETTLEMENT_CAP': '定居点数量已达上限',
  'rejection.m6.PROVINCE_SETTLEMENT_CAP': '该省定居点已达上限',
  'rejection.m6.FOUNDING_COOLDOWN': '建村冷却中',
  'rejection.m6.NO_ELIGIBLE_GOVERNOR': '没有合格的总督人选',
  'rejection.m6.INSUFFICIENT_STOCK': '资源不足',
  'rejection.m6.BLUEPRINT_LOCKED': '蓝图尚未解锁',
  'rejection.m6.INSTITUTION_CAP': '制度数量已达上限',
  'rejection.m6.INSTITUTION_EXISTS': '该定居点已存在此制度',
  'rejection.m6.KNOWLEDGE_NOT_RESEARCHABLE': '该知识不可研究',
  'rejection.m6.RESEARCH_SLOT_BUSY': '研究槽位已被占用',
  'rejection.m6.NOT_NATION_RULER': '只有国家统治者可以执行此操作',
  'rejection.m6.NATION_AT_WAR': '国家已处于战争中',
  'rejection.m6.WAR_TRUCE_ACTIVE': '休战期内不能宣战',
  'rejection.m6.NATIONS_NOT_ADJACENT': '两国并不相邻',
  'rejection.m6.WAR_NOT_FOUND': '找不到该战争',
  'rejection.m6.PEACE_REFUSED': '对方拒绝和平',
} as const;

export type M6UiTextKey = keyof typeof M6_UI_TEXT;
export const M6_UI_TEXT_KEYS = Object.keys(M6_UI_TEXT) as readonly M6UiTextKey[];

const M6_WORKER_ERROR_KEYS: Readonly<Record<M6WorkerErrorCode, M6UiTextKey>> = {
  INVALID_REQUEST: 'm6.workerError.INVALID_REQUEST',
  INVALID_QUERY: 'm6.workerError.INVALID_QUERY',
  NO_WORLD: 'm6.workerError.NO_WORLD',
  NOT_FOUND: 'm6.workerError.NOT_FOUND',
  CORRUPT: 'm6.workerError.CORRUPT',
  STALE_HEAD: 'm6.workerError.STALE_HEAD',
  SAVE_CONFLICT: 'm6.workerError.SAVE_CONFLICT',
  MIGRATION_CONFLICT: 'm6.workerError.MIGRATION_CONFLICT',
  EXPORT_TOO_LARGE: 'm6.workerError.EXPORT_TOO_LARGE',
  IMPORT_TOO_LARGE: 'm6.workerError.IMPORT_TOO_LARGE',
  IMPORT_INVALID_JSON: 'm6.workerError.IMPORT_INVALID_JSON',
  IMPORT_INVALID_FORMAT: 'm6.workerError.IMPORT_INVALID_FORMAT',
  IMPORT_INVALID_STATE: 'm6.workerError.IMPORT_INVALID_STATE',
  IMPORT_INCOMPATIBLE: 'm6.workerError.IMPORT_INCOMPATIBLE',
  IMPORT_CHECKSUM_MISMATCH: 'm6.workerError.IMPORT_CHECKSUM_MISMATCH',
  ARCHIVE_ERROR: 'm6.workerError.ARCHIVE_ERROR',
  ENGINE_ERROR: 'm6.workerError.ENGINE_ERROR',
  WORKER_FAILED: 'm6.workerError.WORKER_FAILED',
  CLIENT_CLOSED: 'm6.workerError.CLIENT_CLOSED',
  PROTOCOL_ERROR: 'm6.workerError.PROTOCOL_ERROR',
};

export function localizeM6Text(
  key: M6UiTextKey,
  params?: Readonly<Record<string, string | number>>,
): string {
  const template: string = ownLabel(M6_UI_TEXT, key) ?? key;
  if (params === undefined) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : match);
}

const M6_ONLY_REJECTION_SET: ReadonlySet<string> = new Set(M6_ONLY_REJECTION_CODES);

export function localizeM6Rejection(code: M6RejectionCode): string {
  if (M6_ONLY_REJECTION_SET.has(code)) {
    const label = ownLabel(M6_UI_TEXT, `rejection.m6.${code}`) ?? localizeM6Text('m6.error.generic');
    return `${label}（${code}）`;
  }
  return localizeRejection(code as M5RejectionCode);
}

function decodeSequenceId(id: string, prefix: string): number | null {
  const head = `${prefix}_`;
  if (!id.startsWith(head)) return null;
  const tail = id.slice(head.length);
  if (tail.length < 6 || !/^[0-9a-z]+$/.test(tail)) return null;
  const value = Number.parseInt(tail, 36);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function localizeM6NationName(nationId: string): string {
  const serial = decodeSequenceId(nationId, 'nation');
  if (serial === null) return localizeM6Text('m6.nation.unknown');
  const key = `nation.m6.${serial}` as M6UiTextKey;
  return ownLabel(M6_UI_TEXT, key) ?? localizeM6Text('m6.nation.numbered', { serial });
}

const FROZEN_SETTLEMENT_IDS: ReadonlySet<string> = new Set(
  Array.from({ length: 6 }, (_, index) => `shinobi-m3:settlement-s${index + 1}`),
);

export function localizeM6ProvinceId(provinceId: string): string {
  return localizeProvinceId(provinceId);
}

export function localizeM6SettlementId(settlementId: string): string {
  if (FROZEN_SETTLEMENT_IDS.has(settlementId)) return localizeSettlementId(settlementId);
  const villageMatch = /^shinobi-m6:settlement-v([1-9]\d*)$/.exec(settlementId);
  if (villageMatch) {
    const serial = Number(villageMatch[1]);
    if (serial >= 1 && serial <= 4) return localizeM6Text('m6.settlement.village', { serial });
  }
  return localizeM6Text('m6.settlement.unknown');
}

const BLUEPRINT_SLUG_BY_ID: Readonly<Record<string, string>> = {
  'shinobi-m6:blueprint-granary': 'granary',
  'shinobi-m6:blueprint-workshop': 'workshop',
  'shinobi-m6:blueprint-academy': 'academy',
  'shinobi-m6:blueprint-archive': 'archive',
  'shinobi-m6:blueprint-garrison': 'garrison',
  'shinobi-m6:blueprint-council': 'council',
};

export function localizeM6BlueprintName(blueprintId: string): string {
  const slug = ownLabel(BLUEPRINT_SLUG_BY_ID, blueprintId);
  if (slug === undefined) return localizeM6Text('m6.blueprint.unknown');
  return ownLabel(M6_UI_TEXT, `blueprint.m6.${slug}`) ?? localizeM6Text('m6.blueprint.unknown');
}

const KNOWLEDGE_NAME_BY_ID: Readonly<Record<string, string>> = {
  'shinobi-m6:knowledge-01': 'crop-rotation',
  'shinobi-m6:knowledge-02': 'forged-tools',
  'shinobi-m6:knowledge-03': 'record-keeping',
  'shinobi-m6:knowledge-04': 'militia-drill',
  'shinobi-m6:knowledge-05': 'irrigation',
  'shinobi-m6:knowledge-06': 'smelting',
  'shinobi-m6:knowledge-07': 'supply-trains',
  'shinobi-m6:knowledge-08': 'fortification',
  'shinobi-m6:knowledge-09': 'census',
  'shinobi-m6:knowledge-10': 'law-codes',
  'shinobi-m6:knowledge-11': 'sealing-lore',
  'shinobi-m6:knowledge-12': 'forbidden-scroll',
};

export function localizeM6KnowledgeName(knowledgeId: string): string {
  const name = ownLabel(KNOWLEDGE_NAME_BY_ID, knowledgeId);
  if (name === undefined) return localizeM6Text('m6.knowledge.unknown');
  return ownLabel(M6_UI_TEXT, `knowledge.m6.${name}`) ?? localizeM6Text('m6.knowledge.unknown');
}

const ROLE_SLOT_NAMES: readonly string[] = ['steward', 'scholar-1', 'scholar-2', 'keeper', 'captain', 'speaker'];

export function localizeM6RoleSlot(slotId: string): string {
  if (!ROLE_SLOT_NAMES.includes(slotId)) return localizeM6Text('m6.role.unknown');
  return ownLabel(M6_UI_TEXT, `role.m6.${slotId}`) ?? localizeM6Text('m6.role.unknown');
}

export function localizeM6InstitutionName(institutionId: string): string {
  const serial = decodeSequenceId(institutionId, 'institution');
  return serial === null
    ? localizeM6Text('m6.institution.unknown')
    : localizeM6Text('m6.institution.numbered', { serial });
}

export function localizeM6WarName(warId: string): string {
  const serial = decodeSequenceId(warId, 'war');
  return serial === null
    ? localizeM6Text('m6.war.unknown')
    : localizeM6Text('m6.war.numbered', { serial });
}

export function localizeM6ProjectName(projectId: string): string {
  const serial = decodeSequenceId(projectId, 'project');
  return serial === null
    ? localizeM6Text('m6.project.unknown')
    : localizeM6Text('m6.project.numbered', { serial });
}

export function localizeM6ClanId(clanId: string): string {
  const label = localizeClanId(clanId);
  return label === clanId ? localizeM6Text('m6.clan.unknown') : label;
}

const M1_TEMPLATE_KEYS: Readonly<Record<string, M6UiTextKey>> = {
  'shinobi-m1:character-sakura': 'm6.character.m1.sakura',
  'shinobi-m1:character-ren': 'm6.character.m1.ren',
  'shinobi-m1:character-taro': 'm6.character.m1.taro',
};

export function localizeM6CharacterTemplateName(templateId: string): string {
  const m1Key = ownLabel(M1_TEMPLATE_KEYS, templateId);
  if (m1Key !== undefined) return localizeM6Text(m1Key);
  const holderMatch = /^shinobi-m3:character-holder-s([1-6])$/.exec(templateId);
  if (holderMatch) return localizeContentKey(`character.holder.s${holderMatch[1]}`);
  const m5Match = /^shinobi-m5:character-(\d{2})$/.exec(templateId);
  if (m5Match) {
    const key = `character.m5.${m5Match[1]}`;
    const label = localizeContentKey(key);
    if (label !== key) return label;
  }
  return localizeM6Text('m6.character.unknown');
}

const M6_EVENT_TYPE_SET: ReadonlySet<string> = new Set([
  'institution_founded', 'institution_role_changed', 'institution_status_changed', 'village_founded',
  'nation_formed', 'nation_dissolved', 'settlement_nation_changed', 'nation_ruler_changed',
  'research_started', 'research_cancelled', 'knowledge_invented', 'knowledge_transmitted',
  'knowledge_lost', 'war_declared', 'war_campaign_resolved', 'war_supply_shortage', 'war_ended',
  'world_upgraded',
]);

export function localizeM6EventType(type: string): string {
  if (M6_EVENT_TYPE_SET.has(type)) {
    return ownLabel(M6_UI_TEXT, `event.m6.${type}`) ?? localizeM6Text('m6.event.unknown');
  }
  const m5Label = localizeEventType(type);
  return m5Label === type ? localizeM6Text('m6.event.unknown') : m5Label;
}

export function describeM6Error(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { readonly code?: unknown }).code;
    if (typeof code === 'string') {
      const key = ownLabel(M6_WORKER_ERROR_KEYS, code);
      if (key !== undefined) return `${localizeM6Text(key)}（${code}）`;
      return `${localizeM6Text('m6.error.generic')}（${code}）`;
    }
  }
  if (error instanceof Error && error.message.length > 0) return error.message;
  return localizeM6Text('m6.error.generic');
}
