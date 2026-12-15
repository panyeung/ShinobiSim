import type { InjuryArea } from '../simulation/health/health';
import type { M4RejectionCode } from '../simulation/core/m4Commands';

const rejectionLabels: Record<M4RejectionCode, string> = {
  INVALID_COMMAND: '命令参数无效',
  STALE_REVISION: '世界数据已更新，请刷新后重试',
  UNAUTHORIZED_ACTOR: '当前角色无权执行此操作',
  COMMAND_ID_REUSED: '命令编号已被其他操作使用',
  CALENDAR_OVERFLOW: '日历已达到可推进上限',
  INVARIANT_VIOLATION: '世界状态校验未通过',
  BUSY: '系统正在处理其他操作',
  INTERNAL_ERROR: '发生内部错误',
  UNKNOWN_CHARACTER: '找不到该角色',
  UNKNOWN_TEMPLATE: '找不到该角色模板',
  UNKNOWN_LOCATION: '找不到该地点',
  LOCATION_NOT_ALLOWED: '该地点不可用',
  INVALID_PARENTAGE: '亲属关系无效',
  PARENT_DECEASED: '已故角色不能成为父母',
  PARENT_TOO_YOUNG: '该角色年龄不足，不能成为父母',
  CHARACTER_CAP: '角色数量已达上限',
  BIRTH_MONTH_CAP: '本月诞生人数已达上限',
  CHARACTER_DECEASED: '已故角色不能执行此操作',
  ACTORS_NOT_DISTINCT: '执行者必须是不同角色',
  CHARACTER_BUSY: '该角色正在进行其他活动',
  CHARACTERS_NOT_COLOCATED: '相关角色必须位于同一省份',
  UNKNOWN_SKILL: '找不到该技能',
  TEACHER_SKILL_UNREGISTERED: '教师尚未掌握此技能',
  TEACHER_SKILL_BELOW_THRESHOLD: '教师的技能等级不足',
  LEARNER_SKILL_UNREGISTERED: '学员尚未登记此技能',
  LEARNER_GOAL_MISSING: '学员没有对应目标',
  FOCUS_TARGET_DECEASED: '不能将已故角色设为焦点',
  FOCUS_ALREADY_SET: '该角色已经是焦点',
  LIVING_CHARACTER_CAP: '在世角色数量已达上限',
  ACTIVE_CONTRACT_CAP: '进行中的契约数量已达上限',
  ACTIVE_DELEGATION_CAP: '有效委托数量已达上限',
  GOAL_CAPACITY: '角色无法再接收更多目标',
  NO_REWARD_ACCOUNT: '找不到可用的奖励账户',
  DELIVERY_ID_REUSED: '交付编号已被使用',
  CONTROLLED_ACTOR_MISMATCH: '必须由当前受控角色执行',
  OFFICE_PERMISSION_DENIED: '缺少职位或委托授权',
  CONTRACT_ALREADY_TERMINAL: '该契约已经结束',
  MONTH_EVENT_BUDGET_EXCEEDED: '本月事件预算已满',
  BUDGET_HISTORY_INCOMPLETE: '预算历史记录不完整',
  LEDGER_MONTH_BUDGET_EXCEEDED: '本月账本预算已满',
  PUBLIC_COMMAND_BUDGET_EXCEEDED: '本月公开命令次数已达上限',
  DELIVERY_EXCEEDS_REMAINING: '交付数量超过剩余需求',
  INVALID_STATE: '当前世界状态不支持此操作',
};

export function localizeRejection(code: M4RejectionCode): string {
  return `${rejectionLabels[code]}（${code}）`;
}

const phrases: ReadonlyArray<readonly [string, string]> = [
  ['M1 autonomous character simulation · debug/omniscient inspector', 'M1 自主角色模拟 · 调试/全知视角'],
  ['Combat, health, monthly recovery, and archive playtest', '战斗、健康、月度恢复与存档试玩'],
  ['Read-only public view. Every write is an injected action that runs through the engine client; success appears only after an applied, durable command.', '公开只读界面。所有写入都通过引擎客户端执行；命令成功提交并持久化后才会显示成功。'],
  ['Only the living controlled character can act. Office or delegated authority is required for each settlement-scoped permission, and the engine rechecks it.', '只有受控角色在世时才能行动。每项聚落权限都需要职位或委托授权，引擎会再次校验。'],
  ['The controlled character posts a reach-province contract. Monthly NPC assignment may send an eligible character; advance months to resolve travel.', '由受控角色发布前往目标省份的契约。每月非玩家角色调度可能派出符合条件的角色；推进月份以完成行程。'],
  ['The controlled character posts the contract. Monthly NPC assignment determines which eligible character accepts it.', '由受控角色发布契约。每月非玩家角色调度决定由哪位符合条件的角色接取。'],
  ['Use Ctrl/Cmd-click or Shift-click to select up to three fighters per side. The controlled fighter is always included as an ally. The last order is always guard.', '使用 Ctrl/Cmd+单击或 Shift+单击，每方最多选择三名战士。受控角色始终作为友方参战，最后一条指令固定为防御。'],
  ['Advance is cancellable at committed month boundaries. Saves use validated IndexedDB archives with previous-head checkpoints.', '推进可在月份提交边界取消。存档使用经过校验的 IndexedDB 归档，并保留上一版本检查点。'],
  ['Timeline locking is unavailable in this browser. This tab is read-only so two tabs cannot write the same world.', '此浏览器不支持时间线锁定。当前标签页为只读状态，避免多个标签页同时写入同一世界。'],
  ['Saves use validated IndexedDB archives with previous-head checkpoints.', '存档使用经过校验的 IndexedDB 归档，并保留上一版本检查点。'],
  ['advances from the seed field. The character inspector exposes objective debug evidence.', '可在种子输入框中推进。角色检查器会显示目标调试信息。'],
  ['No co-located captive is held by you or covered by your combat authority.', '没有与你同省、且由你看守或处于你战斗权限范围内的俘虏。'],
  ['Unavailable: no co-located captive is held by you or covered by your combat authority.', '当前没有与你同省且可由你释放的俘虏。'],
  ['Unavailable: the controlled character is not a captive.', '当前受控角色并非俘虏，无法尝试逃脱。'],
  ['Unavailable: this captive already attempted escape this month.', '这名俘虏本月已尝试逃脱。'],
  ['The controlled captive may attempt escape once this month.', '受控俘虏本月可尝试逃脱一次。'],
  ['Only co-located captives you may release are listed.', '列表仅显示与你同省且你有权释放的俘虏。'],
  ['No second living, unoccupied character is in', '所在省份没有第二名在世且空闲的角色：'],
  ['Unavailable: the controlled character is not living.', '受控角色已不在世，无法开始遭遇。'],
  ['Unavailable: this month already has its one combat encounter.', '本月的遭遇次数已用完。'],
  ['this month already has its one combat encounter.', '本月的遭遇次数已用完。'],
  ['Defeat opponents', '击败对手'],
  ['Escape with an ally', '与队友一同逃脱'],
  ['Capture an opponent', '俘获对手'],
  ['Protect an ally', '保护队友'],
  ['energy below', '精力低于阈值'],
  ['vitality below', '生命值低于阈值'],
  ['ally incapacitated', '队友失能'],
  ['target exposed', '目标破绽暴露'],
  ['exit open', '出口开放'],
  ['rounds', '回合'],
  ['distances unchanged', '距离未变化'],
  [' at ', ' 位于 '],
  ['Capture objectives require hostile mode.', '俘获目标需要选择敌对模式。'],
  ['Choose an objective character from the selected team.', '请从已选队伍中指定目标角色。'],
  ['Ready. All fighters must remain in the displayed province.', '已就绪。所有战士必须位于当前显示的省份。'],
  ['Saving M4 transaction…', '正在保存 M4 操作…'],
  ['Download M4 portable save', '下载 M4 便携存档'],
  ['M4 travel requires a controlled character', 'M4 行程需要受控角色'],
  ['No M4 arena is defined for the controlled character', '受控角色所在省份没有可用的 M4 竞技场'],
  ['The controlled character cannot issue a travel contract', '受控角色无法发布行程契约'],
  ['Travel command unexpectedly replayed as a duplicate', '行程命令意外地作为重复命令重放'],
  ['Could not refresh the M4 world after travel command', '行程命令完成后无法刷新 M4 世界'],
  ['enter a saved M3 world id', '请输入已保存的 M3 世界 ID'],
  ['enter a saved M4 world id', '请输入已保存的 M4 世界 ID'],
  ['enter a stored M3 source world id', '请输入已存储的 M3 来源世界 ID'],
  ['M4 combat requires a controlled character', 'M4 战斗需要先选择受控角色'],
  ['M4 captivity actions require a controlled character', 'M4 俘虏操作需要先选择受控角色'],
  ['Unavailable: the controlled character needs an office currency account to issue a contract.', '受控角色需要职位对应的货币账户才能发布契约。'],
  ['Enter a valid destination and issue the travel contract.', '选择有效目的地并发布行程契约。'],
  ['Fresh M4 world should expose normal contract travel controls', '新建 M4 世界应显示普通契约行程控件'],
  ['Create an M4 world, reopen one, or migrate an existing M3 save.', '创建 M4 世界、重新打开已有世界，或迁移现有 M3 存档。'],
  ['M3 is optional. Create a world or open a saved one.', 'M3 为可选模式。可创建世界或打开已有存档。'],
  ['M3 is unavailable:', 'M3 暂不可用：'],
  ['M4 is unavailable:', 'M4 暂不可用：'],
  ['Create M4 world', '创建 M4 世界'],
  ['Open M4 world', '打开 M4 世界'],
  ['Migrate stored M3 world', '迁移已存储的 M3 世界'],
  ['Migrate imported archive', '迁移导入的归档'],
  ['M3 source world id', 'M3 来源世界 ID'],
  ['M4 world id', 'M4 世界 ID'],
  ['World', '世界'],
  ['M3 world', 'M3 世界'],
  ['M4 world', 'M4 世界'],
  ['M3 public playtest', 'M3 公开试玩'],
  ['M4 combat playtest', 'M4 战斗试玩'],
  ['Shinobi Chronicles M4', '忍者编年史 M4'],
  ['Shinobi Chronicles', '忍者编年史'],
  ['M2 scenario controls', 'M2 场景控制'],
  ['Character roster', '角色名册'],
  ['Character inspector', '角色检查器'],
  ['Controlled character', '受控角色'],
  ['Roster and office authority', '角色名册与职位权限'],
  ['Settlement accounts and balances', '聚落账户与余额'],
  ['Active contracts', '进行中的契约'],
  ['Public commands', '公开命令'],
  ['World summary', '世界概览'],
  ['Recent events', '近期事件'],
  ['Escrow accounts', '托管账户'],
  ['Recent M4 events, newest first', 'M4 近期事件，按时间倒序'],
  ['Recent M3 events, newest first', 'M3 近期事件，按时间倒序'],
  ['Roster and health details; use left and right arrow keys to scroll horizontally', '角色与健康详情；可用左右方向键横向滚动'],
  ['Roster, activity, and health details; use left and right arrow keys to scroll horizontally', '角色、活动与健康详情；可用左右方向键横向滚动'],
  ['Roster and health', '角色与健康'],
  ['Configure encounter', '设置遭遇'],
  ['Captivity actions', '俘虏操作'],
  ['Contract travel', '契约行程'],
  ['Advance one month', '推进一个月'],
  ['Advance one month', '推进一个月'],
  ['Export portable save', '导出便携存档'],
  ['Import portable save', '导入便携存档'],
  ['Return to M2', '返回 M2'],
  ['Post travel contract', '发布行程契约'],
  ['Attempt escape', '尝试逃脱'],
  ['Captive to release', '选择释放的俘虏'],
  ['Release captive', '释放俘虏'],
  ['Destination province', '目的地省份'],
  ['Arena / province', '竞技场/省份'],
  ['Allies (controlled fighter is required)', '友方（必须包含受控角色）'],
  ['Opponents', '敌方'],
  ['Mode', '模式'],
  ['Objective', '目标'],
  ['Objective character', '目标角色'],
  ['First order condition', '首条指令条件'],
  ['Threshold basis points', '阈值（基点）'],
  ['First order action', '首条指令动作'],
  ['Start encounter', '开始遭遇'],
  ['Start M3 world', '创建 M3 世界'],
  ['Create M3 world', '创建 M3 世界'],
  ['Open M3 world', '打开 M3 世界'],
  ['Create M4 world', '创建 M4 世界'],
  ['Open M4 world', '打开 M4 世界'],
  ['Migrate stored M3 world', '迁移已存储的 M3 世界'],
  ['Migrate imported archive', '迁移导入的归档'],
  ['Create world', '创建世界'],
  ['World controls', '世界控制'],
  ['M4 world controls', 'M4 世界控制'],
  ['Seed', '种子'],
  ['Months', '月数'],
  ['Advance', '推进'],
  ['Resume paused advance', '继续暂停的推进'],
  ['Resume', '继续'],
  ['Cancel', '取消'],
  ['Save', '保存'],
  ['Export', '导出'],
  ['Import', '导入'],
  ['Load newest save', '加载最新存档'],
  ['Saved worlds', '已保存的世界'],
  ['World id', '世界 ID'],
  ['M4 world id', 'M4 世界 ID'],
  ['M3 source world id', 'M3 来源世界 ID'],
  ['M3 mode', 'M3 模式'],
  ['Map provinces, settlements and characters', '地图省份、聚落与角色'],
  ['Map', '地图'],
  ['Roster', '角色名册'],
  ['Office authority', '职位权限'],
  ['Settlement accounts', '聚落账户'],
  ['Contracts', '契约'],
  ['Character', '角色'],
  ['Status', '状态'],
  ['DEBUG / OMNISCIENT', '调试 / 全知'],
  ['Choose save file', '选择存档文件'],
  ['No file chosen', '尚未选择文件'],
  ['Province', '省份'],
  ['Vitality', '生命值'],
  ['Energy', '精力'],
  ['Injuries', '伤势'],
  ['Captivity', '俘虏状态'],
  ['Age', '年龄'],
  ['Location', '位置'],
  ['Controller', '控制者'],
  ['Death record', '死亡记录'],
  ['Focus', '观察焦点'],
  ['Activity', '活动'],
  ['Goals', '目标'],
  ['Biological parents', '生物学父母'],
  ['Social parents', '社会父母'],
  ['Children', '子女'],
  ['Relationships', '关系'],
  ['Mentor links', '师徒关系'],
  ['Completed teaching', '已完成的教学'],
  ['Memories', '记忆'],
  ['Last decision evidence', '最近决策依据'],
  ['Recent decisions', '近期决策'],
  ['Template', '模板'],
  ['Biological parents', '生物学父母'],
  ['Social parents', '社会父母'],
  ['Teacher', '教师'],
  ['Learner', '学员'],
  ['Skill', '技能'],
  ['Explicit birth', '指定出生'],
  ['Start teaching', '开始教学'],
  ['Create birth', '创建出生记录'],
  ['Start teaching', '开始教学'],
  ['Inspect', '查看'],
  ['Focused', '已聚焦'],
  ['Focus this character', '聚焦此角色'],
  ['Return to observer', '返回观察者视角'],
  ['Observer mode', '观察者模式'],
  ['Refresh world', '刷新世界'],
  ['Accept contract', '接受契约'],
  ['Start travel', '开始行程'],
  ['Create contract', '创建契约'],
  ['Transfer resources', '转移资源'],
  ['Transfer', '转移'],
  ['Set delegation', '设置委托'],
  ['Deliver resource', '交付资源'],
  ['Delivery resource', '交付资源'],
  ['Delivery quantity', '交付数量'],
  ['Reach province', '抵达省份'],
  ['Issuer account', '发布者账户'],
  ['Target province', '目标省份'],
  ['Reward resource', '奖励资源'],
  ['Reward quantity', '奖励数量'],
  ['Deadline month', '截止月份'],
  ['Destination account', '目标账户'],
  ['Quantity', '数量'],
  ['Source account', '来源账户'],
  ['Resource', '资源'],
  ['Office', '职位'],
  ['Delegate', '受托人'],
  ['Permission', '权限'],
  ['Expiry month', '到期月份'],
  ['Currency', '货币'],
  ['Settlement', '聚落'],
  ['Revision', '修订版'],
  ['Calendar', '历法'],
  ['Ticks', '刻数'],
  ['Last pulse', '最近脉冲'],
  ['State hash', '状态哈希'],
  ['Content hash', '内容哈希'],
  ['Current', '当前版本'],
  ['Incompatible', '不兼容'],
  ['Living', '在世'],
  ['Deceased', '已故'],
  ['controlled', '受控'],
  ['living', '在世'],
  ['deceased', '已故'],
  ['none', '无'],
  ['unknown', '未知'],
  ['idle', '空闲'],
  ['revision', '修订版'],
  ['months', '个月'],
  ['open goals', '个未完成目标'],
  ['age', '年龄'],
  ['population', '人口'],
  ['vacant office', '职位空缺'],
  ['Focused:', '当前焦点：'],
  ['Migrate to M2', '迁移到 M2'],
  ['Open migrated world', '打开已迁移世界'],
  ['Export legacy backup', '导出旧版备份'],
  ['Export raw backup (unverified)', '导出原始备份（未经验证）'],
  ['No local saves yet.', '尚无本地存档。'],
  ['No autonomous characters in this world.', '此世界中没有自主角色。'],
  ['No committed events yet.', '尚无已提交事件。'],
  ['No objective events name this character in the rolling window.', '滚动事件窗口中没有提及此角色的目标事件。'],
  ['Select a character to inspect objective debug data.', '选择角色以查看目标调试信息。'],
  ['Create or load an M1 world.', '请先创建或加载 M1 世界。'],
  ['No objective history is available.', '没有可用的目标历史。'],
  ['Nothing selected. Choose a map entry to inspect its province, settlement or character.', '尚未选择项目。选择地图条目以查看省份、聚落或角色。'],
  ['No M3 map projection is loaded.', '尚未加载 M3 地图投影。'],
  ['No M3 world is loaded.', '尚未加载 M3 世界。'],
  ['No roster is loaded.', '尚未加载角色名册。'],
  ['No office records are loaded.', '尚未加载职位记录。'],
  ['No delegation records are loaded.', '尚未加载委托记录。'],
  ['No delegations.', '没有委托。'],
  ['No account records are loaded.', '尚未加载账户记录。'],
  ['No contract records are loaded.', '尚未加载契约记录。'],
  ['No active contracts.', '没有进行中的契约。'],
  ['No issuer account', '没有发布者账户'],
  ['No scoped permission', '没有范围权限'],
  ['No selection', '未选择'],
  ['No local save exists for', '没有找到本地存档：'],
  ['Create or load a world first.', '请先创建或加载世界。'],
  ['Create or load a world before advancing time.', '推进时间前请先创建或加载世界。'],
  ['Create or load a world before resuming.', '继续推进前请先创建或加载世界。'],
  ['Create or load a world before saving.', '保存前请先创建或加载世界。'],
  ['Create or load a world before exporting.', '导出前请先创建或加载世界。'],
  ['Create or load a world before using the scenario controls.', '使用场景控制前请先创建或加载世界。'],
  ['A seed is required to create a world.', '创建世界需要填写种子。'],
  ['A whole number', '整数'],
  ['whole number', '整数'],
  ['Observer mode is already active.', '当前已是观察者模式。'],
  ['The character is already the inspection focus.', '该角色已经是观察焦点。'],
  ['A deceased character cannot be focused.', '已故角色不能设为焦点。'],
  ['No character focused', '没有聚焦角色'],
  ['No decision yet', '尚无决策记录'],
  ['No directed edges', '没有有向关系'],
  ['None recorded', '无记录'],
  ['None (observer)', '无（观察者）'],
  ['Not loaded', '未加载'],
  ['Ready.', '已就绪。'],
  ['Idle', '空闲'],
  ['Working…', '处理中…'],
  ['Working...', '处理中…'],
  ['Open to any recipient', '开放给任意接取者'],
  ['recipient', '接取者'],
  ['issuer', '发布者'],
  ['delivered', '已交付'],
  ['deadline', '截止时间'],
  ['reward', '奖励'],
  ['balance', '余额'],
  ['Resource:', '资源：'],
  ['Choose a source account.', '请选择来源账户。'],
  ['Destination accounts share this resource.', '目标账户必须使用相同资源。'],
  ['Select up to two living characters.', '最多选择两名在世角色。'],
  ['Select up to four living characters; parent lists may be empty.', '最多选择四名在世角色；父母列表可以留空。'],
  ['Read-only', '只读'],
  ['Writable', '可写'],
  ['Another tab owns the active timeline.', '另一个标签页正在使用当前时间线。'],
  ['Timeline locking is unavailable in this browser.', '此浏览器不支持时间线锁定。'],
  ['Persistent storage was not granted; the browser may evict saved worlds.', '浏览器未授予持久存储权限，可能会清理已保存的世界。'],
  ['Persistent storage granted; the browser may still evict saved worlds under storage pressure.', '已获得持久存储权限；存储空间不足时浏览器仍可能清理已保存的世界。'],
  ['The browser may still evict saved worlds under storage pressure.', '存储空间不足时浏览器仍可能清理已保存的世界。'],
  ['Return to observer', '返回观察者视角'],
  ['M3 query returned an unexpected snapshot result', 'M3 查询返回了意外的快照结果'],
  ['M3 query returned an unexpected map result', 'M3 查询返回了意外的地图结果'],
  ['No encounter resolved yet.', '尚未结算遭遇。'],
  ['captured ', '俘获：'],
  ['escaped ', '逃脱：'],
  ['dead ', '死亡：'],
  ['none', '无'],
  ['objective_succeeded', '目标达成'],
  ['objective_failed', '目标失败'],
  ['stalemate', '平局'],
  ['defeat', '击败'],
  ['escape', '逃脱'],
  ['capture', '俘获'],
  ['protect', '保护'],
  ['sparring', '切磋'],
  ['hostile', '敌对'],
  ['strike', '攻击'],
  ['guard', '防御'],
  ['advance', '接近'],
  ['retreat', '撤退'],
  ['assist', '协助'],
  ['feint', '佯攻'],
  ['restrain', '制服'],
  ['finish', '终结'],
  ['energy_below', '精力低于阈值'],
  ['vitality_below', '生命值低于阈值'],
  ['always', '始终'],
  ['month', '月份'],
  ['revision', '修订版'],
];

const orderedPhrases = [...phrases].sort(([left], [right]) => right.length - left.length).map(([source, target]) => {
  const escaped = source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`${/^[A-Za-z0-9_]/.test(source) ? '\\b' : ''}${escaped}${/[A-Za-z0-9_]$/.test(source) ? '\\b' : ''}`, 'g');
  return [pattern, target] as const;
});

const eventTypeLabels: Readonly<Record<string, string>> = {
  month_advanced: '月份推进',
  character_initialized: '角色初始化',
  goal_selected: '目标选择',
  activity_started: '活动开始',
  skill_progressed: '技能进展',
  travel_edge_arrived: '行程抵达',
  activity_completed: '活动完成',
  goal_cycle_completed: '目标周期完成',
  world_migrated: '世界迁移',
  world_upgraded: '世界升级',
  character_born: '角色诞生',
  parentage_established: '亲属关系建立',
  relationship_changed: '关系变化',
  relationship_effect_skipped: '关系效果跳过',
  education_started: '教育开始',
  education_progressed: '教育进展',
  education_completed: '教育完成',
  mentor_link_skipped: '导师关系跳过',
  character_died: '角色死亡',
  activity_interrupted: '活动中断',
  legacy_focus_changed: '焦点角色变更',
  contract_created: '契约创建',
  contract_accepted: '契约接受',
  contract_completed: '契约完成',
  contract_cancelled: '契约取消',
  contract_failed: '契约失败',
  contract_settled: '契约结算',
  contract_delivery_progressed: '契约交付进展',
  settlement_month_settled: '聚落月度结算',
  resources_transferred: '资源转移',
  controlled_character_changed: '受控角色变更',
  office_vacated: '职位空缺',
  office_filled: '职位任命',
  delegation_granted: '委托授权',
  delegation_revoked: '委托撤销',
  combat_encounter_started: '战斗开始',
  combat_round_resolved: '回合结算',
  combat_injury_applied: '战斗受伤',
  combat_capture_created: '俘虏形成',
  combat_encounter_resolved: '战斗结束',
  injury_recovered: '伤势恢复',
  captive_escape_succeeded: '俘虏逃脱成功',
  captive_escape_failed: '俘虏逃脱失败',
  captive_released: '俘虏释放',
};

const provinceLabels: Readonly<Record<string, string>> = {
  'shinobi-m1:location-hidden-leaf': '隐叶村',
  'shinobi-m1:location-river-crossing': '河畔渡口',
  'shinobi-m1:location-training-ground': '训练场',
  'shinobi-m3:province-p4': '第4省',
  'shinobi-m3:province-p5': '第5省',
  'shinobi-m3:province-p6': '第6省',
  'shinobi-m3:province-p7': '第7省',
  'shinobi-m3:province-p8': '第8省',
};

const resourceLabels: Readonly<Record<string, string>> = {
  'shinobi-m3:resource-food': '食物',
  'shinobi-m3:resource-materials': '材料',
  'shinobi-m3:resource-currency': '货币',
};

const settlementLabels: Readonly<Record<string, string>> = Object.fromEntries(
  Array.from({ length: 6 }, (_, index) => [`shinobi-m3:settlement-s${index + 1}`, `第${index + 1}聚落`]),
);

const officeLabels: Readonly<Record<string, string>> = Object.fromEntries(
  Array.from({ length: 6 }, (_, index) => [`shinobi-m3:office-authority-s${index + 1}`, `第${index + 1}职位`]),
);

const M5_CLAN_NAMES = ['青岚一族', '赤羽一族'] as const;
const M5_BLOODLINE_NAMES = ['烈焰血脉', '寒霜血脉', '疾风血脉', '惊雷血脉'] as const;
const M5_BLOODLINE_DESCRIPTIONS = [
  '烈焰血脉：携带者直接表达火焰亲和；出生时按稳定父母顺序继承，不改变遗传算法或随机数序列。',
  '寒霜血脉：携带者直接表达寒霜亲和；出生时按稳定父母顺序继承，不改变遗传算法或随机数序列。',
  '疾风血脉：携带者直接表达疾风亲和；出生时按稳定父母顺序继承，不改变遗传算法或随机数序列。',
  '惊雷血脉：携带者直接表达惊雷亲和；出生时按稳定父母顺序继承，不改变遗传算法或随机数序列。',
] as const;
const M5_TECHNIQUE_NAMES = [
  '崩拳', '铁山靠', '碎步冲撞', '旋身击', '沉肩撞',
  '直劈掌', '缠丝手', '贯力推', '回旋踢', '震地踏',
  '风刃击', '水弹冲', '幻影束缚', '心脉压制', '终势爆裂',
] as const;
const M5_PROFESSION_NAMES = ['忍者', '教师', '匠人', '学者'] as const;
const M5_PROFESSION_DESCRIPTIONS = [
  '基础初始职业，以任务与实战为业；无职业等级，成长依靠技能与制度资格。',
  '初始职业之一，可向他人传授已掌握技能；无职业等级，不提供额外规则。',
  '初始职业之一，参与聚落生产与物资制作；无职业等级，不提供额外规则。',
  '初始职业之一，专注记录历史与知识；无职业等级，不提供额外规则。',
] as const;
const M5_CHARACTER_NAMES = [
  '凌风', '苏晴', '顾寒', '林霜', '沈墨', '白羽', '江澜', '叶辰', '陆沉', '秦岚',
  '萧然', '程雪', '唐烈', '韩月', '宋川', '方澈', '何夕', '李云', '周衡', '吴穹',
  '郑嵩', '王砚', '冯溪', '陈锋', '褚炎', '卫青', '蒋岳', '沈岚', '韩松', '杨槐',
  '朱槿', '秦川', '尤溪', '许宁', '何墨', '吕川', '施远', '张岚', '孔明', '曹雪',
  '严霜', '华羽', '金辰', '魏然', '陶月', '姜澈', '戚风', '谢晴', '邹沉', '喻寒',
  '柏舟', '水镜', '窦岩', '章野', '云舒', '苏木', '潘岳', '葛泉', '奚远', '范青',
  '彭泽', '郎星', '鲁明', '韦雪', '昌年', '马遥',
] as const;
const HOLDER_CHARACTER_NAMES = [
  '第1席位持有者', '第2席位持有者', '第3席位持有者',
  '第4席位持有者', '第5席位持有者', '第6席位持有者',
] as const;

const clanLabels: Readonly<Record<string, string>> = {
  'shinobi-m3:clan-s1-s3': '第一忍者集团',
  'shinobi-m3:clan-s4-s6': '第二忍者集团',
  ...Object.fromEntries(M5_CLAN_NAMES.map((name, index) => [`shinobi-m5:clan-${index + 1}`, name])),
};

export function localizeResourceId(id: string): string {
  return resourceLabels[id] ?? id;
}

export function localizeSettlementId(id: string): string {
  return settlementLabels[id] ?? id;
}

export function localizeOfficeId(id: string): string {
  return officeLabels[id] ?? id;
}

export function localizeClanId(id: string): string {
  return clanLabels[id] ?? id;
}

const bloodlineLabels: Readonly<Record<string, string>> = Object.fromEntries(
  M5_BLOODLINE_NAMES.map((name, index) => [`shinobi-m5:bloodline-${index + 1}`, name]),
);
const techniqueLabels: Readonly<Record<string, string>> = Object.fromEntries(
  M5_TECHNIQUE_NAMES.map((name, index) =>
    [`shinobi-m5:technique-${String(index + 1).padStart(2, '0')}`, name]),
);
const professionLabels: Readonly<Record<string, string>> = Object.fromEntries(
  M5_PROFESSION_NAMES.map((name, index) => [`shinobi-m5:profession-${index + 1}`, name]),
);

export function localizeBloodlineId(id: string): string {
  return bloodlineLabels[id] ?? id;
}

export function localizeTechniqueId(id: string): string {
  return techniqueLabels[id] ?? id;
}

export function localizeProfessionId(id: string): string {
  return professionLabels[id] ?? id;
}

const contentKeyLabels: Readonly<Record<string, string>> = {
  ...Object.fromEntries(HOLDER_CHARACTER_NAMES.map((name, index) => [`character.holder.s${index + 1}`, name])),
  ...Object.fromEntries(M5_CHARACTER_NAMES.map((name, index) =>
    [`character.m5.${String(index + 1).padStart(2, '0')}`, name])),
  ...Object.fromEntries(M5_CLAN_NAMES.map((name, index) => [`clan.m5.${index + 1}`, name])),
  ...Object.fromEntries(M5_BLOODLINE_NAMES.flatMap((name, index) => [
    [`bloodline.m5.${index + 1}`, name],
    [`bloodline.m5.${index + 1}.desc`, M5_BLOODLINE_DESCRIPTIONS[index]!],
  ])),
  ...Object.fromEntries(M5_TECHNIQUE_NAMES.map((name, index) =>
    [`technique.m5.${String(index + 1).padStart(2, '0')}`, name])),
  ...Object.fromEntries(M5_PROFESSION_NAMES.flatMap((name, index) => [
    [`profession.m5.${index + 1}`, name],
    [`profession.m5.${index + 1}.desc`, M5_PROFESSION_DESCRIPTIONS[index]!],
  ])),
};

export function localizeContentKey(key: string): string {
  return contentKeyLabels[key] ?? key;
}

const characterTemplateLabels: Readonly<Record<string, string>> = {
  'shinobi-m1:character-sakura': '樱',
  'shinobi-m1:character-ren': '莲',
  'shinobi-m1:character-taro': '太郎',
  ...Object.fromEntries(HOLDER_CHARACTER_NAMES.map((name, index) =>
    [`shinobi-m3:character-holder-s${index + 1}`, name])),
  ...Object.fromEntries(M5_CHARACTER_NAMES.map((name, index) =>
    [`shinobi-m5:character-${String(index + 1).padStart(2, '0')}`, name])),
};

export function localizeProvinceId(id: string): string {
  return provinceLabels[id] ?? '未知省份';
}

export function localizeCharacterLabel(characterId: string, templateId: string): string {
  return `${characterTemplateLabels[templateId] ?? '角色'} · ${characterId.slice(-6)}`;
}

export function localizeEventType(type: string): string {
  return eventTypeLabels[type] ?? type;
}

export function localizeInjury(area: InjuryArea, level: number, remainingMonths: number): string {
  const labels: Readonly<Record<InjuryArea, string>> = { head: '头部', torso: '躯干', arm: '手臂', leg: '腿部' };
  return `${labels[area]} ${level}级（剩余${remainingMonths}个月）`;
}

const exact: Readonly<Record<string, string>> = {
  'M4 is unavailable: M4 worker failed': 'M4 暂不可用：M4 工作线程失败',
  'Ready. Create a world to begin.': '已就绪。创建一个世界开始游戏。',
  'No timeline selected.': '尚未选择时间线。',
  'No saved worlds yet.': '尚无已保存的世界。',
  'No local saves yet.': '尚无本地存档。',
  'No autonomous characters in this world.': '此世界中没有自主角色。',
  'No committed events yet.': '尚无已提交事件。',
  'M3 is optional. Create a world or open a saved one.': 'M3 为可选模式。可创建世界或打开已有存档。',
  'M4 is optional. Create a world or open a saved one.': 'M4 为可选模式。可创建世界或打开已有存档。',
  'Unavailable: the controlled character is not a captive.': '当前受控角色并非俘虏，无法尝试逃脱。',
  'Unavailable: no co-located captive is held by you or covered by your combat authority.': '当前没有与你同省且可由你释放的俘虏。',
  'Create or load a world first.': '请先创建或加载世界。',
  'Load': '加载',
  'No map projection is loaded.': '尚未加载地图投影。',
  '3D map unavailable in this browser; use the accessible map list.': '此浏览器无法显示 3D 地图；请使用可访问的地图列表。',
  '3D map unavailable; use the accessible map list.': '无法显示 3D 地图；请使用可访问的地图列表。',
  'A different M1 world already uses this identity; the M0 source is preserved.': '另一个 M1 世界已使用此身份；M0 来源档案已保留。',
  'Another tab owns this timeline; close or switch it before migration.': '当前时间线由另一个标签页占用；请先关闭或切换该标签页。',
  'Timeline locking is unavailable in this browser; migration is disabled.': '此浏览器不支持时间线锁定，已禁用迁移。',
  'This save uses an unsupported engine or schema; raw export is unverified and migration is unavailable.': '此存档使用不受支持的引擎或架构；原始导出未经验证，且无法迁移。',
  'M0 archive failed integrity validation; raw export is unverified and migration is unavailable.': 'M0 存档完整性校验失败；原始导出未经验证，且无法迁移。',
  'This character is already the inspection focus.': '该角色已是当前检查焦点。',
  'This contract is already accepted.': '该契约已被接取。',
  'The issuing character cannot accept its own contract.': '契约发布者不能接取自己的契约。',
  'Requires a free travel-goal slot.': '需要一个空闲的行程目标槽位。',
  'Travel applies only to reach-province contracts.': '行程仅适用于“抵达省份”契约。',
  'Travel requires an accepted, bound contract. Accept this contract first.': '开始行程前，契约必须已接取并绑定给当前角色。请先接取契约。',
  'Requires an open bound travel goal.': '需要一个仍开放的绑定行程目标。',
  'Another command is in progress.': '另一条命令正在处理中。',
  'Reach a province': '抵达省份',
  'no controlling clan': '未控制任何忍者集团',
  'VACANT; no authority': '空缺；无权限',
  'Accepted the contract.': '已接取契约。',
  'Started contract-bound travel.': '已开始契约行程。',
  'Choose a settlement destination account for the delivery resource.': '请选择用于交付资源的聚落目标账户。',
  'Choose a target province for the travel contract.': '请选择行程契约的目标省份。',
  'Choose a settlement source account.': '请选择聚落来源账户。',
  'Choose a different settlement destination account for the same resource.': '请选择使用相同资源、但不同于来源账户的聚落目标账户。',
  'Writable: this tab owns the active timeline.': '可写：当前标签页拥有此时间线。',
  'Read-only: another tab owns the active timeline.': '只读：另一个标签页正在使用当前时间线。',
  'Read-only: timeline locking is unavailable in this browser.': '只读：此浏览器不支持时间线锁定。',
  'Paused: choose Resume to continue the paused request.': '已暂停：选择“继续”以恢复本次推进。',
  'Living; no death record': '在世；无死亡记录',
  'Focused by the observer': '观察者指定的焦点',
  'Observer mode; no character focused': '观察者模式；未聚焦角色',
  'Load an M3 world before issuing commands.': '请先加载 M3 世界，再发布命令。',
  'M2 imports start in observer mode; public commands need a living controlled character.': 'M2 导入存档以观察者模式开始；执行公开命令前需要指定在世受控角色。',
  'The controlled character is missing or deceased; no public command can act.': '受控角色不存在或已故，无法执行公开命令。',
  'Requires an authority office the controlled character currently holds.': '需要受控角色当前持有的职位权限。',
  'Only the contract recipient can start this travel.': '只有契约接取者可以开始此行程。',
  'The controlled character is already busy.': '受控角色正在进行其他活动。',
  'The contract deadline has passed.': '契约已过截止日期。',
  'Delegate office authority': '委托职位权限',
  'Expiry month (blank for never)': '到期月份（留空表示永不过期）',
  'Loading the M3 world…': '正在加载 M3 世界…',
  'open to any recipient': '开放给任意接取者',
  'Load an M3 world before advancing.': '推进前请先加载 M3 世界。',
  'Resource: choose a source account.': '资源：请选择来源账户。',
  'Refreshing the M3 world…': '正在刷新 M3 世界…',
  'Choose a settlement issuer account.': '请选择聚落发布者账户。',
  'Reward quantity must be a whole number from 1 to 1,000,000,000.': '奖励数量必须是 1 至 1,000,000,000 之间的整数。',
  'Delivery quantity must be a whole number from 1 to 1,000,000,000.': '交付数量必须是 1 至 1,000,000,000 之间的整数。',
  'The delivery destination must differ from the issuer account.': '交付目标账户必须与发布者账户不同。',
  'Created the contract.': '契约已创建。',
  'Transfer quantity must be a whole number from 1 to 1,000,000,000.': '转移数量必须是 1 至 1,000,000,000 之间的整数。',
  'Choose at least one settlement-scoped permission to delegate.': '请至少选择一项可委托的聚落范围权限。',
  'Running the injected advance callback…': '正在执行月份推进回调…',
  'Advance callback finished; refreshed the M3 view.': '月份推进完成，M3 界面已刷新。',
  'No living controlled character; public commands stay disabled.': '受控角色不在世，公开命令已禁用。',
  'Advance is injected by the integration layer; this view never advances the engine itself.': '月份推进由集成层提供；此界面不会自行推进引擎。',
  'Only an office the controlled character holds can be delegated.': '只能委托受控角色当前持有的职位权限。',
  'The delegate must be a different living character.': '受托人必须是另一名在世角色。',
  'Unavailable: the controlled character is not living.': '受控角色不在世，无法开始战斗。',
  'Unavailable: the controlled character needs an office currency account to issue a contract.': '受控角色需要职位对应的货币账户才能发布契约。',
  'Unavailable: this captive already attempted escape this month.': '这名俘虏本月已尝试逃脱。',
};

const dynamic: ReadonlyArray<readonly [RegExp, string]> = [
  [/^M4 is unavailable: No stored M4 world exists for (.+)$/, 'M4 暂不可用：没有找到已保存的 M4 世界 $1。'],
  [/^Requires account\.spend authority over a settlement (.+) account\.$/, '需要对聚落 $1 账户拥有 account.spend 权限。'],
  [/^No M4 arena is defined for (.+)$/, '位置 $1 没有可用的 M4 竞技场。'],
  [/^3D map failed to mount: (.+)\. Use the accessible map list\.$/, '3D 地图加载失败：$1。请使用可访问的地图列表。'],
  [/^3D map update failed: (.+)\. Use the accessible map list\.$/, '3D 地图更新失败：$1。请使用可访问的地图列表。'],
  [/^M3 view unavailable: (.+)$/, 'M3 界面暂不可用：$1'],
  [/^Select 1-(\d+) allies and 1-(\d+) opponents\. Teams must be disjoint\.$/, '请选择 1-$1 名友方和 1-$2 名敌方角色；双方不能重复。'],
  [/^Travel rejected: ([^ ·]+) · (.+)$/, '行程被拒绝：$1 · $2'],
  [/^(applied|interrupted): (\d+) encounter and cascade events committed\.$/, '已提交：$2 条遭遇及级联事件。'],
  [/^age at month (\d+)$/, '于第 $1 月因年迈去世'],
  [/^Deceased at month (\d+); a deceased character cannot be focused\.$/, '该角色已于第 $1 月去世，已故角色不能设为焦点。'],
  [/^Saved revision (\d+)\. Previous head kept as a checkpoint\.$/, '已保存修订版 $1。上一版本已保留为检查点。'],
  [/^Saved revision (\d+)\.$/, '已保存修订版 $1。'],
  [/^Autosaved revision (\d+)\.$/, '已自动保存修订版 $1。'],
  [/^Year (\d+), Month (\d+)$/, '第 $1 年，第 $2 月'],
  [/^Portable world (.+) imported and validated\.$/, '已导入并验证便携存档 $1。'],
  [/^Travel contract posted for (.+)\. Advance months for NPC assignment and arrival\.$/, '已发布前往 $1 的行程契约。推进月份以等待非玩家角色调度并抵达。'],
  [/^Escape attempt committed\.$/, '逃脱尝试已提交。'],
  [/^Captive release committed\.$/, '俘虏已释放。'],
  [/^Escape attempt rejected: (.+)$/, '逃脱尝试被拒绝：$1'],
  [/^Captive release rejected: (.+)$/, '释放俘虏被拒绝：$1'],
  [/^Duplicate command replayed\.$/, '重复命令已返回既有结果。'],
  [/^Month rejected: (.+)$/, '本月结算被拒绝：$1'],
  [/^Month (\d+) committed; paused for (.+)$/, '第 $1 月已结算；因$2暂停。'],
  [/^Month (\d+) committed\.$/, '第 $1 月已结算。'],
  [/^Validated M4 save exported\.$/, '已验证并导出 M4 存档。'],
  [/^Combat rejected: (.+)$/, '战斗命令被拒绝：$1'],
  [/^Created a child from (.+)\.$/, '已从 $1 创建子代。'],
  [/^Created (.+)\.$/, '已创建世界 $1。'],
  [/^Loaded (.+) at revision (\d+)\.$/, '已加载 $1，修订版 $2。'],
  [/^Advanced (\d+) months?\.$/, '已推进 $1 个月。'],
  [/^Cancelled after (\d+) of (\d+) months?\.$/, '已取消：完成 $2 个月中的 $1 个月。'],
  [/^Paused: (.+) after (\d+) of (\d+) months?\. Resume to continue\.$/, '已暂停（$1）：已完成 $2/$3 个月。点击“继续”恢复。'],
  [/^Paused: (.+) after (\d+) of (\d+) months?$/, '已暂停（$1）：已完成 $2/$3 个月。'],
  [/^Paused after (\d+) of (\d+) months?$/, '已暂停：已完成 $1/$2 个月。'],
  [/^Exported revision (\d+)\.$/, '已导出修订版 $1。'],
  [/^Imported (.+) at revision (\d+)\.$/, '已导入 $1，修订版 $2。'],
  [/^Migrated (.+) to (.+)\.$/, '已将 $1 迁移为 $2。'],
  [/^Migrated imported legacy world to (.+)\.$/, '已将导入的旧版世界迁移为 $1。'],
  [/^M3 world (.+) opened\.$/, '已打开 M3 世界 $1。'],
  [/^Opening M[34]…$/, '正在打开世界…'],
  [/^M([34]) is unavailable: (.+)$/, 'M$1 暂不可用：$2'],
  [/^world_(.+) · month (\d+) · revision (\d+)$/, 'world_$1 · 第 $2 月 · 修订 $3'],
  [/^#(\d+) · M(\d+) · (.+)$/, '事件 #$1 · 第 $2 月 · $3'],
  [/^#(\d+) · month (\d+) · (.+)$/, '事件 #$1 · 第 $2 月 · $3'],
  [/^Seed is required/, '创建世界需要填写种子。'],
  [/^Unavailable: (.+)$/, '暂不可用：$1'],
];

export function localizeUiText(text: string): string {
  const match = exact[text];
  if (match) return match;
  const noOpponent = /^Unavailable: no second living, unoccupied character is in (.+)\.$/.exec(text);
  if (noOpponent) return `暂不可用：所在省份没有第二名在世且空闲的角色：${noOpponent[1]}。`;
  if (text.startsWith('Unavailable: ')) return `暂不可用：${localizeUiText(text.slice(13))}`;
  for (const [pattern, replacement] of dynamic) {
    if (pattern.test(text)) {
      return text.replace(pattern, replacement)
        .replaceAll('FOCUSED_CHARACTER_DIED', '焦点角色死亡')
        .replaceAll('CONTROLLED_CHARACTER_DIED', '受控角色死亡');
    }
  }
  let result = text.replace(/\s+/g, ' ');
  for (const [pattern, target] of orderedPhrases) result = result.replace(pattern, target);
  return result;
}

export function localizeUiDom(root: HTMLElement): void {
  const document = root.ownerDocument;
  if (!document?.createTreeWalker) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeValue) node.nodeValue = localizeUiText(node.nodeValue);
  }
  for (const element of [root, ...root.querySelectorAll<HTMLElement>('[aria-label], [title], [placeholder]')]) {
    for (const attribute of ['aria-label', 'title', 'placeholder']) {
      const value = element.getAttribute(attribute);
      if (value) element.setAttribute(attribute, localizeUiText(value));
    }
  }
}
