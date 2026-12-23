import type { M7RejectionCode } from '../simulation/core/m7Commands';
import { M7_EVENT_TYPES } from '../simulation/core/m7Types';
import {
  M8_LEGENDS_EVENT_TYPES,
  M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY,
  type M8LegendsKind,
} from '../simulation/core/m8Types';
import { M8_ONLY_REJECTION_CODES, M8_REJECTION_CODES } from '../simulation/core/m8Commands';
import { M8_WORKER_ERROR_CODES } from '../workers/m8Protocol';
import { localizeContentKey } from './localization';
import {
  M6_UI_TEXT,
  localizeM6ProvinceId,
  localizeM6Text,
} from './m6Localization';
import { localizeM7EventType, localizeM7Rejection } from './m7Localization';

function ownLabel<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/**
 * Every visible M8 presentation string is addressed by one of these keys.
 * M8_UI_TEXT copy lives only here; m8App.ts, m8View.ts and main.ts contain no
 * hard-coded CJK UI text.
 */
export const M8_UI_TEXT = {
  // Entry wiring in main.ts
  'm8.entry.heading': '时间线（M8）',
  'm8.entry.seedLabel': '种子',
  'm8.entry.historicalStartLabel': '历史起点',
  'm8.entry.create': '创建 M8 历史起点世界',
  'm8.entry.cancel': '取消创建',
  'm8.entry.initialStatus': 'M8 时间线为可选模式：可创建历史起点世界、打开已存储世界或导入便携存档。',
  'm8.entry.opening': '正在打开时间线页…',
  'm8.entry.unavailable': 'M8 时间线暂不可用：{message}',
  'm8.entry.cancelling': '正在取消创建…',
  'm8.entry.creatingProgress': '正在创建历史起点：{completed}/{total} 个月（修订版 {revision}，第 {monthIndex} 月）',
  'm8.entry.cancelled': '已取消创建：完成 {completed}/{total} 个月，未留下任何世界。',
  'm8.entry.created': '已创建 M8 世界（第 {month} 月，修订版 {revision}）。',
  'm8.entry.storedHeading': '已存储的 M8 世界',
  'm8.entry.storedEmpty': '尚无已存储的 M8 世界。',
  'm8.entry.storedRow': '第 {month} 月 · 修订版 {revision} · {branch}',
  'm8.entry.storedDerivedBranch': '派生分支',
  'm8.entry.storedOpen': '打开',
  'm8.entry.refreshStored': '刷新世界列表',
  'm8.entry.import': '导入便携存档',
  'm8.entry.importFileLabel': '选择要导入的 M8 便携存档文件',
  'm8.entry.importing': '正在导入便携存档…',
  'm8.entry.importFailed': '导入失败：{message}',
  'm8.entry.needSeed': '请输入种子',
  'm8.entry.worldUnremembered': '无法写入浏览器本地存储',

  // Historical-start menu and creation
  'm8.historicalStart.section': '历史起点创建',
  'm8.historicalStart.description': '在本地新建历史起点世界：历史由真实 M8 月引擎从月 0 推进 N 个月；可逐月观察进度并取消，取消不会留下半成品世界。',
  'm8.create.failed': '创建历史起点失败：{message}',
  'm8.historicalStart.label': '历史起点',
  'm8.historicalStart.seedLabel': '种子',
  'm8.historicalStart.0': '0 年（新世界，0 月）',
  'm8.historicalStart.60': '5 年（60 月）',
  'm8.historicalStart.120': '10 年（120 月）',
  'm8.historicalStart.180': '15 年（180 月）',
  'm8.historicalStart.240': '20 年（240 月）',
  'm8.historicalStart.create': '创建历史起点世界',
  'm8.historicalStart.cancel': '取消创建',
  'm8.historicalStart.progress': '创建进度：{completed}/{total} 个月（第 {monthIndex} 月，修订版 {revision}）',
  'm8.historicalStart.idle': '尚未开始创建。',
  'm8.historicalStart.cancelled': '已取消创建（完成 {completed}/{total} 个月），未写入任何世界。',
  'm8.historicalStart.created': '历史起点世界已创建（第 {month} 月）。',
  'm8.historicalStart.reason.cancelIdle': '当前没有正在进行的创建',
  'm8.historicalStart.reason.notMenu': '历史起点必须是 0/5/10/15/20 年之一',
  'm8.historicalStart.reason.needSeed': '请输入种子',

  // View header and world/advance controls
  'm8.title': '忍者编年史 M8 · 时间线',
  'm8.subtitle': '时间线：历史起点、起点角色、快照、分支、Legends 与本地分享',
  'm8.back': '返回主菜单',
  'm8.section.world': '世界与推进',
  'm8.world.summary': 'M8 世界存档 · 第 {month} 月 · 修订版 {revision}',
  'm8.world.controlled': '受控角色：{name}',
  'm8.world.branch': '当前分支：{branch}',
  'm8.world.hash': '状态哈希：{hash}',
  'm8.view.advanceMonthsLabel': '推进月数',
  'm8.advance.monthsOption': '{months} 个月',
  'm8.advance.run': '推进',
  'm8.advance.cancel': '取消推进',
  'm8.advance.idle': '尚未开始推进。',
  'm8.advance.progress': '推进进度：{completed}/{total} 个月（修订版 {revision}，第 {monthIndex} 月）',
  'm8.advance.applied': '已推进 {months} 个月。',
  'm8.advance.pauseControlledDied': '受控角色死亡',
  'm8.advance.pauseFocusedDied': '焦点角色死亡',
  'm8.advance.interrupted': '已推进 {months} 个月，因{reason}暂停。',
  'm8.advance.cancelled': '已取消推进：完成 {completed}/{total} 个月。',
  'm8.advance.rejected': '推进被拒绝：{reason}',
  'm8.advance.appliedStatus': '操作已提交。',
  'm8.advance.duplicate': '重复命令已返回既有结果。',
  'm8.recentEvents.heading': '最近事件（历史记录）',
  'm8.recentEvents.empty': '尚无事件。',
  'm8.events.line': '#{sequence} · 第 {month} 月 · {type}',

  // Shared fragments
  'm8.text.none': '无',
  'm8.text.yes': '是',
  'm8.text.no': '否',
  'm8.text.listSeparator': '、',
  'm8.error.generic': '操作失败',
  'm8.event.unknown': '未知事件',
  'm8.character.unknown': '未知角色',
  'm8.character.nameDisambiguated': '角色「{name}」·第 {index} 位',

  // Statuses and lock feedback
  'm8.status.loading': '正在加载 M8 世界…',
  'm8.status.ready': 'M8 时间线页已就绪。',
  'm8.status.loadFailed': '加载世界失败：{message}',
  'm8.status.refreshing': '正在刷新数据',
  'm8.lock.stateOwned': '此分支写锁：已由当前标签页持有',
  'm8.lock.stateLocked': '此分支写锁：被其他标签页占用（只读）',
  'm8.lock.stateUnavailable': '此分支写锁：浏览器不支持 Web Locks（只读）',
  'm8.lock.statePending': '此分支写锁：正在获取…',
  'm8.lock.reasonLocked': '分支正被其他标签页占用，无法写入',
  'm8.lock.reasonUnavailable': '浏览器不支持 Web Locks，无法写入',
  'm8.lock.reasonPending': '正在获取分支写锁',

  // Disabled action reasons (shared gates)
  'm8.reason.busy': '正在处理其他操作',
  'm8.reason.busyAdvancing': '正在推进月份',
  'm8.reason.refreshing': '正在刷新数据',
  'm8.reason.noWorld': '尚未加载世界',
  'm8.reason.noActor': '没有在世的受控角色',
  'm8.reason.cancelNotRunning': '当前没有正在进行的推进',

  // Section 2: start-character selection
  'm8.select.section': '起点角色',
  'm8.select.description': '在起始月内选择一名在世角色作为受控角色（每世界仅一次，推进或分支后关闭）。',
  'm8.select.current': '当前受控角色：{name}',
  'm8.select.candidateLabel': '候选角色（仅在世）',
  'm8.select.candidateNone': '没有在世的候选角色',
  'm8.select.confirm': '确认起点角色',
  'm8.select.alreadySelected': '本世界已选择过起点角色。',
  'm8.select.applied': '已选择起点角色：{name}',
  'm8.select.rejected': '选择被拒绝：{reason}',
  'm8.select.reason.closed': '历史选择窗口已关闭（非起始月、已选择过、迁移世界或分支世界）',
  'm8.select.reason.noCandidate': '请选择一名在世角色',
  'm8.select.reason.unavailable': '所选角色不在世或不存在',

  // Section 3: snapshots
  'm8.snapshots.section': '快照',
  'm8.snapshots.description': '快照是显式命名的自包含副本（每分支最多 4 个）；恢复快照会新建分支，不改变源分支。',
  'm8.snapshots.labelLabel': '快照名称',
  'm8.snapshots.create': '创建快照',
  'm8.snapshots.empty': '该分支尚无快照。',
  'm8.snapshots.row': '{label} · 第 {month} 月 · 修订版 {revision} · {createdAt}',
  'm8.snapshots.restoreLabelLabel': '新分支名称',
  'm8.snapshots.restore': '恢复为新分支',
  'm8.snapshots.delete': '删除快照',
  'm8.snapshots.created': '已创建快照「{label}」（修订版 {revision}）。',
  'm8.snapshots.deleted': '已删除快照「{label}」。',
  'm8.snapshots.restored': '已从快照「{snapshot}」恢复为新分支「{label}」。',
  'm8.snapshots.failed': '快照操作失败：{message}',
  'm8.snapshots.reason.labelInvalid': '快照名称不能为空，且不超过 40 个字符',
  'm8.snapshots.reason.limit': '快照数量已达上限（每分支最多 4 个）',
  'm8.snapshots.reason.notFound': '找不到该快照',
  'm8.snapshots.reason.noSnapshot': '请选择要恢复的快照',
  'm8.snapshots.reason.branchLimit': '分支数量已达上限（每世界最多 4 个），无法再恢复为新分支',
  'm8.snapshots.reason.nameTaken': '同一世界内已存在同名分支',
  'm8.storage.estimate': '浏览器存储估算：已用 {usage} / 配额 {quota}',
  'm8.storage.estimateUnavailable': '浏览器不提供存储估算',

  // Section 4: branches
  'm8.branches.section': '分支',
  'm8.branches.description': '分支是同一世界下的独立时间线（含主线最多 4 个，无合并）；每个分支有独立记录、快照与写锁。',
  'm8.branches.mainLabel': '主线',
  'm8.branches.unknown': '未知分支',
  'm8.branches.row': '{label} · 来源：{source} · 分叉于第 {month} 月 · 第 {currentMonth} 月 · 修订版 {revision}',
  'm8.branches.sourceNone': '无（初始主线）',
  'm8.branches.sourceLabel': '分支「{label}」',
  'm8.branches.compat.corrupt': '记录损坏：{status}',
  'm8.branches.compat.missing': '缺少记录：{status}',
  'm8.branches.createHeading': '创建分支',
  'm8.branches.labelLabel': '分支名称',
  'm8.branches.fromLabel': '分叉来源',
  'm8.branches.fromHead': '从当前 head 创建',
  'm8.branches.fromSnapshot': '从快照「{label}」创建',
  'm8.branches.create': '创建分支',
  'm8.branches.renameLabelLabel': '新名称',
  'm8.branches.rename': '改名',
  'm8.branches.remove': '删除分支',
  'm8.branches.switch': '切换到该分支',
  'm8.branches.created': '已创建分支「{label}」。',
  'm8.branches.renamed': '已将分支改名为「{label}」。',
  'm8.branches.deleted': '已删除分支「{label}」。',
  'm8.branches.switched': '已切换到分支「{label}」（第 {month} 月，修订版 {revision}）。',
  'm8.branches.failed': '分支操作失败：{message}',
  'm8.branches.reason.mainDelete': '不能删除主线分支',
  'm8.branches.reason.hasChildren': '该分支仍有子分支，不能删除',
  'm8.branches.reason.limit': '分支数量已达上限（每世界含主线最多 4 个）',
  'm8.branches.reason.nameTaken': '同一世界内已存在同名分支',
  'm8.branches.reason.labelInvalid': '分支名称不能为空，且不超过 40 个字符',
  'm8.branches.reason.notFound': '找不到该分支',
  'm8.branches.reason.noSnapshot': '请选择要恢复的快照',
  'm8.branches.reason.alreadyCurrent': '已是当前分支',
  'm8.branches.reason.unavailable': '该分支记录不可用（损坏或缺失）',

  // Section 5: Legends
  'm8.legends.section': 'Legends（传奇）',
  'm8.legends.description': '只读呈现：从当前分支的完整目标归档与状态实时构建，不修改世界，不显示原始标识符。',
  'm8.legends.historyGap': '历史缺口：部分更早的归档事件不可用，以下内容仅覆盖可用历史，不代表完整历史。',
  'm8.legends.historyGapDetail': '缺失序列 {floor} 之前的事件（{legacy} 条不可用）',
  'm8.legends.overviewHeading': '总览',
  'm8.legends.overviewRange': '最早月：{oldest} · 最新月：{newest} · 头序列：{head}',
  'm8.legends.rangeNone': '无记录',
  'm8.legends.kindCount': '{label}：{count} 条',
  'm8.legends.truncated': '仅显示最早的 200 条',
  'm8.legends.kindLabel': '条目分类',
  'm8.legends.kind.person': '人物',
  'm8.legends.kind.family': '家族',
  'm8.legends.kind.place': '地点',
  'm8.legends.kind.technique': '技法',
  'm8.legends.kind.artifact': '器物',
  'm8.legends.kind.event': '事件',
  'm8.legends.kind.unknown': '未知分类',
  'm8.legends.listHeading': '分类列表',
  'm8.legends.pageLabel': '第 {page} / {pages} 页（共 {total} 条）',
  'm8.legends.pageEmpty': '该分类暂无条目。',
  'm8.legends.prevPage': '上一页',
  'm8.legends.nextPage': '下一页',
  'm8.legends.reason.firstPage': '已是第一页',
  'm8.legends.reason.lastPage': '已是最后一页',
  'm8.legends.reason.emptyKind': '该分类没有条目，不请求分页',
  'm8.legends.entryRow': '{title} · {subtitle} · 第 {month} 月起 · {count} 条事件',
  'm8.legends.entryUnknown': '未知条目',
  'm8.legends.detailHeading': '条目详情',
  'm8.legends.detailEmpty': '尚未选择条目。',
  'm8.legends.detailMeta': '最早出现：第 {month} 月 · 事件数：{count}',
  'm8.legends.detailTimelineHeading': '时间线',
  'm8.legends.detailTimelineEmpty': '该条目在可用归档中没有事件。',
  'm8.legends.detailTimelineTruncated': '时间线仅显示前 200 条。',
  'm8.legends.timelineRow': '第 {month} 月 · #{sequence} · {type}',
  'm8.legends.timelineOpen': '打开关联事件条目',
  'm8.legends.relatedHeading': '关联条目',
  'm8.legends.relatedEmpty': '没有关联条目。',
  'm8.legends.relatedEntry': '关联条目',
  'm8.legends.loading': '正在查询 Legends…',
  'm8.legends.loadFailed': 'Legends 查询失败：{message}',

  // Legends keys emitted by C4 (`src/simulation/history/legends.ts`).
  'm8.legends.title.person': '人物',
  'm8.legends.title.family': '家族',
  'm8.legends.title.technique': '技法',
  'm8.legends.title.artifact': '器物',
  'm8.legends.title.place.province': '省份',
  'm8.legends.title.place.settlement': '定居点',
  'm8.legends.title.place.realm': '灵界',
  'm8.legends.subtitle.person.living': '在世',
  'm8.legends.subtitle.person.deceased': '已故',
  'm8.legends.subtitle.family': '家族',
  'm8.legends.subtitle.place.province': '省份',
  'm8.legends.subtitle.place.settlement': '定居点',
  'm8.legends.subtitle.place.realm': '灵界',
  'm8.legends.subtitle.technique.known': '已掌握',
  'm8.legends.subtitle.technique.unknown': '未掌握',
  'm8.legends.subtitle.technique.lost': '已失传',
  'm8.legends.subtitle.artifact.intact': '完好',
  'm8.legends.subtitle.artifact.destroyed': '已毁',
  'm8.legends.subtitle.event': '事件',
  'm8.legends.eventType.world_upgraded': '世界升级',
  'm8.legends.eventType.character_born': '角色出生',
  'm8.legends.eventType.character_died': '角色去世',
  'm8.legends.eventType.controlled_character_changed': '受控角色变更',
  'm8.legends.eventType.clan_leader_changed': '家族首领变更',
  'm8.legends.eventType.office_filled': '官职就任',
  'm8.legends.eventType.office_vacated': '官职离任',
  'm8.legends.eventType.war_declared': '宣战',
  'm8.legends.eventType.war_ended': '停战',
  'm8.legends.eventType.village_founded': '建村',
  'm8.legends.eventType.knowledge_invented': '知识发明',
  'm8.legends.eventType.knowledge_lost': '知识失传',
  'm8.legends.eventType.ruin_discovered': '遗迹发现',
  'm8.legends.eventType.ruin_opened': '遗迹开启',
  'm8.legends.eventType.ruin_collapsed': '遗迹坍塌',
  'm8.legends.eventType.artifact_recorded': '文物现世',
  'm8.legends.eventType.artifact_destroyed': '文物销毁',
  'm8.legends.eventType.creature_sighted': '生物目击',
  'm8.legends.eventType.creature_died': '生物死亡',
  'm8.legends.eventType.pact_formed': '契约缔结',
  'm8.legends.eventType.pact_breached': '契约违约',
  'm8.legends.eventType.pact_ended': '契约结束',
  'm8.legends.eventType.realm_gate_opened': '灵界门扉开启',
  'm8.legends.eventType.realm_entered': '进入灵界',
  'm8.legends.eventType.realm_exited': '离开灵界',
  'm8.legends.eventType.breakthrough_achieved': '达成突破',
  'm8.legends.eventType.breakthrough_ended': '突破结束',
  'm8.legends.eventType.historical_start_selected': '选定起点角色',
  'm8.legends.eventType.unknown': '未知事件',

  // Section 6: export / import
  'm8.share.section': '导出 / 导入',
  'm8.share.privacy': '隐私提示：导出文件含世界种子与分支名。',
  'm8.share.exportHeading': '导出',
  'm8.share.export': '导出（压缩）',
  'm8.share.exportDescription': '导出当前分支为 gzip 压缩的 .shinobi.gz 便携存档（文件上限 16 MiB）；导入端同时接受明文 v2 与 M7 v1。',
  'm8.share.exportResult': '文件名：{fileName} · 大小：{bytes} 字节 · 编码：{encoding} · sha256：{sha256}',
  'm8.share.encoding.gzip': 'gzip 压缩',
  'm8.share.encoding.none': '明文（未压缩）',
  'm8.share.exported': '已导出便携存档（{bytes} 字节）。',
  'm8.share.exportFailed': '导出失败：{message}',
  'm8.share.importHeading': '导入',
  'm8.share.import': '选择并导入文件',
  'm8.share.importFileLabel': '选择 .shinobi.gz / 明文 v2 / M7 v1 便携存档文件',
  'm8.share.importDescription': '导入会在当前存储分区新建世界的主线分支（不覆盖已有世界）；支持 gzip v2、明文 v2 与 M7 v1（自动迁移）。',
  'm8.share.imported': '已导入世界（第 {month} 月，修订版 {revision}），已切换到主线分支。',
  'm8.share.importFailed': '导入失败：{message}',
  'm8.share.reason.noFile': '请选择要导入的文件',

  // New M8 event type
  'event.m8.historical_start_selected': '选定起点角色',

  // M8-only command rejection codes
  'rejection.m8.HISTORICAL_SELECTION_CLOSED': '历史选择窗口已关闭',
  'rejection.m8.CHARACTER_UNAVAILABLE': '该角色当前不可用（不存在或已故）',

  // Closed M8 worker/store/archive error-code table
  'm8.errorCode.INVALID_REQUEST': '请求无效',
  'm8.errorCode.INVALID_QUERY': '查询无效',
  'm8.errorCode.NO_WORLD': '尚未加载世界',
  'm8.errorCode.NOT_FOUND': '找不到对应记录',
  'm8.errorCode.CORRUPT': '存储记录已损坏',
  'm8.errorCode.STALE_HEAD': '存储头与当前世界不一致',
  'm8.errorCode.SAVE_CONFLICT': '保存冲突，请重新加载后再试',
  'm8.errorCode.MIGRATION_CONFLICT': '同一来源已存在不同的迁移记录',
  'm8.errorCode.EXPORT_TOO_LARGE': '导出文件超过 16 MiB 上限',
  'm8.errorCode.IMPORT_TOO_LARGE': '导入文件或解压文档超过上限',
  'm8.errorCode.IMPORT_INVALID_JSON': '导入文件不是有效的 JSON',
  'm8.errorCode.IMPORT_INVALID_FORMAT': '导入文件格式无效',
  'm8.errorCode.IMPORT_INVALID_STATE': '导入文件中的世界状态无效',
  'm8.errorCode.IMPORT_INCOMPATIBLE': '导入文件与当前版本不兼容',
  'm8.errorCode.IMPORT_CHECKSUM_MISMATCH': '导入文件校验和不匹配',
  'm8.errorCode.ARCHIVE_ERROR': '存档读写失败',
  'm8.errorCode.ENGINE_ERROR': '引擎执行失败',
  'm8.errorCode.WORKER_FAILED': '后台工作线程失败',
  'm8.errorCode.CLIENT_CLOSED': '后台工作线程已关闭',
  'm8.errorCode.PROTOCOL_ERROR': '后台通信协议错误',
  'm8.errorCode.IMPORT_INVALID_ARCHIVE': '导入的归档已损坏或被截断',
  'm8.errorCode.IMPORT_UNSUPPORTED_VERSION': '导入文件的版本不受支持',
  'm8.errorCode.INVALID_HISTORICAL_START': '历史起点不在封闭菜单中',
  'm8.errorCode.INVALID_IDENTITY': '世界身份标识无效',
  'm8.errorCode.INVALID_STATE': '世界状态无效',
  'm8.errorCode.INVALID_LABEL': '名称无效（不能为空且不超过 40 个字符）',
  'm8.errorCode.CORRUPT_RECORD': '存储记录校验失败',
  'm8.errorCode.WORLD_ALREADY_EXISTS': '该世界已存在，不会覆盖',
  'm8.errorCode.BRANCH_NOT_FOUND': '找不到该分支',
  'm8.errorCode.BRANCH_NAME_TAKEN': '同一世界内已存在同名分支',
  'm8.errorCode.BRANCH_LIMIT': '分支数量已达上限（每世界最多 4 个）',
  'm8.errorCode.BRANCH_SOURCE_INVALID': '分支来源记录无效，无法创建',
  'm8.errorCode.BRANCH_CANNOT_DELETE_MAIN': '不能删除主线分支',
  'm8.errorCode.BRANCH_HAS_CHILDREN': '该分支仍有子分支，不能删除',
  'm8.errorCode.SNAPSHOT_NOT_FOUND': '找不到该快照',
  'm8.errorCode.SNAPSHOT_LIMIT': '快照数量已达上限（每分支最多 4 个）',
  'm8.errorCode.SNAPSHOT_CORRUPT': '快照已损坏，无法恢复',
  'm8.errorCode.LEGENDS_PAGE_OUT_OF_RANGE': 'Legends 页码越界',
  'm8.errorCode.LEGENDS_ENTRY_NOT_FOUND': '找不到该 Legends 条目',
  'm8.errorCode.LEGENDS_KIND_INVALID': 'Legends 分类无效',
  'm8.errorCode.LEGENDS_LIMITS_INVALID': 'Legends 上限配置无效',
} as const;

export type M8UiTextKey = keyof typeof M8_UI_TEXT;
export const M8_UI_TEXT_KEYS = Object.keys(M8_UI_TEXT) as readonly M8UiTextKey[];

export function localizeM8Text(
  key: M8UiTextKey,
  params?: Readonly<Record<string, string | number>>,
): string {
  const template: string = ownLabel(M8_UI_TEXT, key) ?? key;
  if (params === undefined) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : match);
}

/* ------------------------------------------------------------------------- */
/* Events, rejections and worker error codes                                 */
/* ------------------------------------------------------------------------- */

const KNOWN_FROZEN_EVENT_TYPES: ReadonlySet<string> = new Set([...M7_EVENT_TYPES, 'world_upgraded']);

export function localizeM8EventType(type: string): string {
  if (type === 'historical_start_selected') return localizeM8Text('event.m8.historical_start_selected');
  if (KNOWN_FROZEN_EVENT_TYPES.has(type)) return localizeM7EventType(type);
  return localizeM8Text('m8.event.unknown');
}

const M8_ONLY_REJECTION_SET: ReadonlySet<string> = new Set(M8_ONLY_REJECTION_CODES);
const M8_REJECTION_SET: ReadonlySet<string> = new Set(M8_REJECTION_CODES);

export function localizeM8Rejection(code: string): string {
  if (M8_ONLY_REJECTION_SET.has(code)) {
    const key = `rejection.m8.${code}` as M8UiTextKey;
    const label = ownLabel(M8_UI_TEXT, key) ?? localizeM8Text('m8.error.generic');
    return `${label}（${code}）`;
  }
  if (M8_REJECTION_SET.has(code)) return localizeM7Rejection(code as M7RejectionCode);
  return localizeM8Text('m8.error.generic');
}

const M8_WORKER_ERROR_SET: ReadonlySet<string> = new Set(M8_WORKER_ERROR_CODES);

export function localizeM8WorkerError(code: string): string {
  if (!M8_WORKER_ERROR_SET.has(code)) return localizeM8Text('m8.error.generic');
  const key = `m8.errorCode.${code}` as M8UiTextKey;
  const label = ownLabel(M8_UI_TEXT, key) ?? localizeM8Text('m8.error.generic');
  return `${label}（${code}）`;
}

export function describeM8Error(error: unknown): string {
  const record = typeof error === 'object' && error !== null
    ? error as { readonly code?: unknown; readonly message?: unknown }
    : null;
  const code = record !== null && typeof record.code === 'string' ? record.code : null;
  if (code !== null) {
    if (M8_WORKER_ERROR_SET.has(code)) return localizeM8WorkerError(code);
    if (M8_REJECTION_SET.has(code)) return localizeM8Rejection(code);
  }
  if (record !== null && typeof record.message === 'string' && record.message.length > 0) {
    return record.message;
  }
  if (error instanceof Error && error.message.length > 0) return error.message;
  return localizeM8Text('m8.error.generic');
}

/* ------------------------------------------------------------------------- */
/* Legends localization                                                      */
/* ------------------------------------------------------------------------- */

const M8_LEGENDS_KIND_KEYS: Readonly<Record<M8LegendsKind, M8UiTextKey>> = {
  person: 'm8.legends.kind.person',
  family: 'm8.legends.kind.family',
  place: 'm8.legends.kind.place',
  technique: 'm8.legends.kind.technique',
  artifact: 'm8.legends.kind.artifact',
  event: 'm8.legends.kind.event',
};

export function localizeM8LegendsKind(kind: string): string {
  const key = ownLabel(M8_LEGENDS_KIND_KEYS, kind);
  return localizeM8Text(key ?? 'm8.legends.kind.unknown');
}

const M8_LEGENDS_EVENT_TYPE_SET: ReadonlySet<string> = new Set(M8_LEGENDS_EVENT_TYPES);

export function localizeM8LegendsEventType(type: string): string {
  if (!M8_LEGENDS_EVENT_TYPE_SET.has(type)) {
    return localizeM8Text('m8.legends.eventType.unknown');
  }
  const key = `m8.legends.eventType.${type}` as M8UiTextKey;
  return ownLabel(M8_UI_TEXT, key) ?? localizeM8Text('m8.legends.eventType.unknown');
}

const LEGENDS_CONTENT_KEY_PREFIXES = [
  'character.m5.',
  'character.holder.',
  'clan.m5.',
  'bloodline.m5.',
  'technique.m5.',
  'profession.m5.',
] as const;

/**
 * Resolves any localization key emitted by the C4 Legends builder without
 * echoing unknown keys or raw identifiers to the player.
 */
export function localizeM8LegendsKey(key: string): string {
  if (key === M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY) return localizeM8Text('m8.legends.historyGap');
  const direct = ownLabel(M8_UI_TEXT, key);
  if (direct !== undefined) return direct;
  if (key.startsWith('m8.legends.eventType.')) {
    const type = key.slice('m8.legends.eventType.'.length);
    return localizeM8LegendsEventType(type);
  }
  if (key.startsWith('m8.legends.place.province.')) {
    const provinceId = key.slice('m8.legends.place.province.'.length);
    return provinceId.length > 0
      ? localizeM6ProvinceId(provinceId)
      : localizeM8Text('m8.legends.entryUnknown');
  }
  if (key.startsWith('knowledge.m6.')) {
    const label = ownLabel(M6_UI_TEXT as Readonly<Record<string, string>>, key);
    return label ?? localizeM6Text('m6.knowledge.unknown');
  }
  if (LEGENDS_CONTENT_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
    const resolved = localizeContentKey(key);
    return resolved === key ? localizeM8Text('m8.legends.entryUnknown') : resolved;
  }
  return localizeM8Text('m8.legends.entryUnknown');
}
