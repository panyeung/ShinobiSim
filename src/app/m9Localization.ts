import { M9_MOD_ERROR_CODES } from '../simulation/core/m9Types';
import { M8_WORKER_ERROR_CODES } from '../workers/m8Protocol';
import { M9_WORKER_ERROR_CODES } from '../workers/m9Protocol';
import { localizeM8EventType, localizeM8Rejection, localizeM8Text, localizeM8WorkerError } from './m8Localization';

function ownLabel<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/**
 * Every visible M9 presentation string is addressed by one of these zh-CN keys.
 * M9_UI_TEXT copy lives only here; m9App.ts, m9Editor.ts, m9View.ts and the
 * main.ts M9 wiring contain no hard-coded CJK UI text (design §7.1).
 * Prefix families: m9.editor.* / m9.mods.* / m9.scenarios.* / m9.rules.*.
 */
export const M9_UI_TEXT = {
  // Entry wiring in main.ts
  'm9.entry.heading': '扩展（M9）',
  'm9.entry.initialStatus': '扩展页签：已装模组、自定义场景世界、规则检查器、隔离编辑器与沙盒测试。',
  'm9.entry.open': '打开扩展页签',
  'm9.entry.opening': '正在打开扩展页签…',
  'm9.entry.unavailable': '扩展页签暂不可用：{message}',

  // View header and shared fragments
  'm9.title': '忍者编年史 M9 · 扩展',
  'm9.subtitle': '扩展：模组包、自定义场景、规则历史与摘要、角色检查器、可视化编辑器',
  'm9.back': '返回主菜单',
  'm9.status.loading': '正在加载扩展页签…',
  'm9.status.ready': '扩展页签已就绪。',
  'm9.status.loadFailed': '加载失败：{message}',
  'm9.reason.busy': '正在处理其他操作',
  'm9.reason.notReady': '当前不可用',
  'm9.error.generic': '操作失败',
  'm9.event.rule_fired': '规则触发',
  'm9.event.unknown': '未知事件',
  'm9.character.unknown': '未知角色',
  'm9.character.none': '无',
  'm9.character.nameDisambiguated': '角色「{name}」·第 {index} 位',
  'm9.text.listSeparator': '、',

  // Mods manager
  'm9.mods.section': '已装模组',
  'm9.mods.description': '模组是单个 JSON 文件（shinobi-mod v1）：可导入、校验、启停、导出与删除；被世界引用的模组不能停用或删除。',
  'm9.mods.row': '名称：{name} · 版本 {version} · 模式：{mode} · 状态：{state}',
  'm9.mods.import': '导入模组包',
  'm9.mods.importing': '正在导入模组包…',
  'm9.mods.importFileLabel': '选择要导入的模组包文件（.shinobi-mod.json）',
  'm9.mods.imported': '已导入模组「{name}」',
  'm9.mods.importFailed': '导入失败：{reason}',
  'm9.mods.validate': '校验模组包',
  'm9.mods.validating': '正在校验模组包…',
  'm9.mods.validateFileLabel': '选择要校验的模组包文件',
  'm9.mods.validateOk': '校验通过：{name}（{version}）· 包摘要 {hash} · 内容摘要 {contentHash} · 依赖闭包 {closure} 个模组',
  'm9.mods.validateFailed': '校验未通过：{reason}',
  'm9.mods.sanitizedWarning': '已清洗 {count} 条文本值',
  'm9.mods.warningLine': '警告：{warning}',
  'm9.mods.empty': '尚未安装任何模组。',
  'm9.mods.rowMeta': '文件 {fileName} · {bytes} 字节 · 摘要 {hash}',
  'm9.mods.enable': '启用',
  'm9.mods.disable': '停用',
  'm9.mods.export': '导出',
  'm9.mods.remove': '删除',
  'm9.mods.enabled': '已启用',
  'm9.mods.disabled': '已停用',
  'm9.mods.toggledOn': '已启用模组「{name}」',
  'm9.mods.toggledOff': '已停用模组「{name}」',
  'm9.mods.removed': '已删除模组「{name}」',
  'm9.mods.exported': '已导出模组「{name}」：{fileName}（{bytes} 字节）',
  'm9.mods.failed': '模组操作失败：{reason}',
  'm9.mods.reason.unknown': '未命名模组',
  'm9.mods.mode.content': '内容包',
  'm9.mods.mode.scenario': '场景包',
  'm9.mods.mode.total-conversion': '总转换',
  'm9.mods.mode.standard': '标准场景',

  // Scenarios and world creation from a scenario
  'm9.scenarios.section': '场景与新建世界',
  'm9.scenarios.description': '自定义场景由模组提供；输入世界种子后以该场景新建世界（不支持历史起点）。',
  'm9.scenarios.seedLabel': '世界种子',
  'm9.scenarios.standard.label': '标准场景',
  'm9.scenarios.standard.description': 'M9 标准场景：冻结 M0–M8 内容与基础规则面，无模组。',
  'm9.scenarios.baseRulesLabel': '基础规则：{value}',
  'm9.scenarios.baseRules.include': '包含',
  'm9.scenarios.baseRules.exclude': '排除',
  'm9.scenarios.modClosure': '模组闭包：{mods}',
  'm9.scenarios.modClosureEmpty': '无',
  'm9.scenarios.modClosureUnavailable': '依赖闭包未满足',
  'm9.scenarios.create': '以此场景新建世界',
  'm9.scenarios.creating': '正在以该场景新建世界…',
  'm9.scenarios.created': '已创建场景世界（第 {month} 月，修订版 {revision}）。',
  'm9.scenarios.createFailed': '新建世界失败：{reason}',
  'm9.scenarios.reason.needSeed': '请输入世界种子',
  'm9.scenarios.reason.closureNotReady': '该场景的模组闭包未满足：{reason}',
  'm9.scenarios.reason.notFound': '找不到该场景',

  // Rules overview, rule history and the character rules inspector
  'm9.rules.section': '规则摘要',
  'm9.rules.description': '只读摘要：当前场景、活跃规则定义数量、本月触发次数与累计触发计数。',
  'm9.rules.overview': '场景：{scenario} · 基础规则：{baseRules} · 规则 {ruleCount} 条 · 特质定义 {traitCount} 个 · 计量定义 {meterCount} 个',
  'm9.rules.firesThisMonth': '本月规则触发：{count} 次',
  'm9.rules.fireRow': '{rule}：已触发 {fires} / 上限 {max} 次',
  'm9.rules.fireCountsEmpty': '当前没有活跃规则定义。',
  'm9.rules.activeTraits': '已记录特质：{traits}',
  'm9.rules.activeTraitsEmpty': '尚无角色持有规则特质。',
  'm9.rules.historyGap': '历史缺口：较早的归档事件不可用，以下仅显示可用历史。',
  'm9.rules.history.section': '规则历史',
  'm9.rules.history.description': '当前世界的规则触发事件（zh-CN）；不显示原始标识符。',
  'm9.rules.historyEmpty': '尚无规则触发事件。',
  'm9.rules.historyRow': '第 {month} 月 · {rule} · {character} · 选择「{choice}」· 得分 {score}',
  'm9.rules.historyTie': '（同分按选择编号裁定）',
  'm9.rules.historyOutcomeTraitAdded': '获得特质「{trait}」',
  'm9.rules.historyOutcomeTraitRemoved': '移除特质「{trait}」',
  'm9.rules.historyOutcomeMeter': '计量「{meter}」{before} → {after}',
  'm9.rules.unknownName': '未命名内容',
  'm9.rules.unknownChoice': '未命名选择',
  'm9.rules.character.section': '角色规则检查器',
  'm9.rules.character.description': '选择一名角色查看其规则特质与计量值（只读，复用 character_rules 查询）。',
  'm9.rules.character.selectLabel': '查看角色',
  'm9.rules.character.traitsHeading': '特质',
  'm9.rules.character.metersHeading': '计量',
  'm9.rules.character.traitsEmpty': '该角色没有规则特质。',
  'm9.rules.character.meterRow': '{meter}：{value}（范围 {min}–{max}，初始 {initial}）',
  'm9.rules.character.notFound': '找不到该角色。',
  'm9.rules.character.noCharacters': '当前世界没有在世角色。',

  // Scenario world controls, stored worlds and portable archive
  'm9.world.section': '场景世界',
  'm9.world.description': '以场景新建或从已存世界打开；推进月份、保存、导出（gzip）与导入便携存档。',
  'm9.world.summary': '第 {month} 月 · 修订版 {revision} · 场景：{scenario}',
  'm9.world.closure': '模组闭包：{mods}',
  'm9.world.hash': '状态哈希：{hash}',
  'm9.world.noWorld': '尚未加载场景世界。',
  'm9.world.monthsLabel': '推进月数',
  'm9.world.monthOption': '{months} 个月',
  'm9.world.advance': '推进',
  'm9.world.cancel': '取消推进',
  'm9.world.advancing': '正在推进月份…',
  'm9.world.progress': '推进进度：{completed}/{total} 个月（修订版 {revision}，第 {monthIndex} 月）',
  'm9.world.advanced': '已推进 {months} 个月并保存。',
  'm9.world.advanceCancelled': '已取消推进：完成 {completed}/{total} 个月。',
  'm9.world.advanceRejected': '推进被拒绝：{reason}',
  'm9.world.advanceInterrupted': '已推进 {months} 个月，因{reason}暂停。',
  'm9.world.pauseControlledDied': '受控角色死亡',
  'm9.world.save': '保存',
  'm9.world.saved': '已保存世界（修订版 {revision}，检查点{checkpoint}）。',
  'm9.world.checkpointCreated': '已创建',
  'm9.world.checkpointNone': '未新增',
  'm9.world.saveFailed': '保存失败：{reason}',
  'm9.world.export': '导出便携存档（gzip）',
  'm9.world.exported': '已导出 {fileName}（{bytes} 字节，{encoding}，sha256 {sha}）',
  'm9.world.encoding.gzip': 'gzip 压缩',
  'm9.world.encoding.none': '明文',
  'm9.world.import': '导入便携存档',
  'm9.world.importFileLabel': '选择便携存档文件（.shinobi.gz 或明文 JSON）',
  'm9.world.importing': '正在导入便携存档…',
  'm9.world.imported': '已导入世界（第 {month} 月，修订版 {revision}）。',
  'm9.world.importFailed': '导入失败：{reason}',
  'm9.world.exportFailed': '导出失败：{reason}',
  'm9.world.reason.noWorld': '尚未加载世界',
  'm9.world.reason.noActor': '没有在世的受控角色',
  'm9.world.reason.invalidMonths': '推进月数必须是 1、3 或 12',
  'm9.world.reason.cancelIdle': '当前没有正在进行的推进',
  'm9.world.opened': '已打开世界（第 {month} 月，修订版 {revision}）。',
  'm9.world.duplicate': '重复命令已返回既有结果。',
  'm9.world.storedHeading': '已存世界',
  'm9.world.storedEmpty': '尚无已存世界。',
  'm9.world.storedRow': '第 {month} 月 · 修订版 {revision} · {branch}',
  'm9.world.storedOpen': '打开',
  'm9.world.storedRefresh': '刷新已存世界',
  'm9.world.refreshing': '正在刷新已存世界…',
  'm9.world.loadFailed': '打开世界失败：{reason}',
  'm9.world.branch.main': '主线',
  'm9.world.branch.other': '分支',

  // Visual editor
  'm9.editor.section': '可视化编辑器',
  'm9.editor.default.name': '编辑器草稿',
  'm9.editor.default.description': '在编辑器里创建的示例扩展',
  'm9.editor.default.scenarioLabel': '编辑器场景',
  'm9.editor.default.scenarioDescription': '编辑器创建的自定义场景',
  'm9.editor.default.traitLabel': '觉醒印记',
  'm9.editor.default.meterLabel': '灵力',
  'm9.editor.default.ruleLabel': '灵力突破',
  'm9.editor.default.ruleDescription': '灵能耗尽前尝试觉醒',
  'm9.editor.default.choiceAwaken': '觉醒',
  'm9.editor.default.choiceDefer': '暂缓',
  'm9.editor.description': '结构化表单只编辑 M9 扩展面（场景/规则/trait/meter/文本）；引用从检查器列表选择，枚举只能从下拉选择；不编辑冻结 M0–M8 内容。',
  'm9.editor.modIdLabel': '模组标识（小写短横线）',
  'm9.editor.versionLabel': '版本（x.y.z）',
  'm9.editor.modeLabel': '模式',
  'm9.editor.nameLabel': '名称',
  'm9.editor.descriptionLabel': '简介',
  'm9.editor.listSeparator': '、',
  'm9.editor.scenario.section': '场景',
  'm9.editor.scenario.defNameLabel': '场景定义名',
  'm9.editor.scenario.labelLabel': '场景显示名',
  'm9.editor.scenario.descriptionLabel': '场景描述',
  'm9.editor.scenario.baseRulesLabel': '基础规则',
  'm9.editor.traits.section': '特质定义',
  'm9.editor.traits.defNameLabel': '特质定义名',
  'm9.editor.traits.labelLabel': '特质显示名',
  'm9.editor.traits.add': '添加特质',
  'm9.editor.traits.remove': '移除特质',
  'm9.editor.meters.section': '计量定义',
  'm9.editor.meters.defNameLabel': '计量定义名',
  'm9.editor.meters.labelLabel': '计量显示名',
  'm9.editor.meters.minLabel': '最小值',
  'm9.editor.meters.maxLabel': '最大值',
  'm9.editor.meters.initialLabel': '初始值',
  'm9.editor.meters.add': '添加计量',
  'm9.editor.meters.remove': '移除计量',
  'm9.editor.rule.section': '规则',
  'm9.editor.rule.defNameLabel': '规则定义名',
  'm9.editor.rule.labelLabel': '规则显示名',
  'm9.editor.rule.descriptionLabel': '规则描述',
  'm9.editor.rule.triggerLabel': '触发器（封闭枚举）',
  'm9.editor.rule.appliesToLabel': '作用对象',
  'm9.editor.rule.maxFiresLabel': '每世界触发上限（1–1000）',
  'm9.editor.rule.needMeterLabel': '需求计量（可选）',
  'm9.editor.rule.needMeterNone': '不指定（固定 5000）',
  'm9.editor.rule.capabilitiesLabel': '能力（封闭枚举）',
  'm9.editor.rule.conditionsLabel': '条件（全部成立）',
  'm9.editor.rule.conditionAdd': '添加条件',
  'm9.editor.rule.conditionRemove': '移除条件',
  'm9.editor.rule.predicateKindLabel': '谓词',
  'm9.editor.rule.opLabel': '比较',
  'm9.editor.rule.valueLabel': '数值',
  'm9.editor.rule.refLabel': '引用',
  'm9.editor.rule.negateLabel': '取反',
  'm9.editor.refNone': '无须引用',
  'm9.editor.refAny': '任意',
  'm9.editor.rule.choicesLabel': '选择',
  'm9.editor.rule.choiceAdd': '添加选择',
  'm9.editor.rule.choiceRemove': '移除选择',
  'm9.editor.rule.choiceIdLabel': '选择标识',
  'm9.editor.rule.choiceLabelLabel': '选择显示名',
  'm9.editor.rule.needWeightLabel': '需要权重（0–10000）',
  'm9.editor.rule.costWeightLabel': '代价权重（0–10000）',
  'm9.editor.rule.costMeterLabel': '费用计量（可选）',
  'm9.editor.rule.costMeterNone': '无费用',
  'm9.editor.rule.costAmountLabel': '费用数值（1–1000）',
  'm9.editor.rule.effectsLabel': '效果',
  'm9.editor.rule.effectAdd': '添加效果',
  'm9.editor.rule.effectRemove': '移除效果',
  'm9.editor.rule.effectKindLabel': '效果',
  'm9.editor.rule.effectRefLabel': '效果引用',
  'm9.editor.rule.effectDeltaLabel': '变化值（±1000）',
  'm9.editor.texts.section': '文本表',
  'm9.editor.texts.keyLabel': '文本键',
  'm9.editor.texts.valueLabel': '中文值',
  'm9.editor.texts.add': '添加文本',
  'm9.editor.texts.remove': '移除文本',
  'm9.editor.preview': '预览',
  'm9.editor.previewHeading': '预览（zh-CN）',
  'm9.editor.previewEmpty': '尚无预览。',
  'm9.editor.previewScenario': '场景：{label} — {description}（基础规则：{baseRules}，模组闭包：{mods}）',
  'm9.editor.previewRuleHeading': '规则：{label}',
  'm9.editor.previewTrigger': '触发器：{trigger}',
  'm9.editor.previewAppliesTo': '作用对象：{appliesTo}',
  'm9.editor.previewCapabilities': '能力：{capabilities}',
  'm9.editor.previewConditions': '条件：{conditions}',
  'm9.editor.previewConditionNone': '无条件（恒真）',
  'm9.editor.previewConditionJoiner': ' 且 ',
  'm9.editor.previewChoices': '选择：{choices}',
  'm9.editor.previewChoice': '「{label}」（需要权重 {needBP}，代价权重 {costBP}；费用：{costs}；效果：{effects}）',
  'm9.editor.previewChoiceNoCost': '无',
  'm9.editor.previewChoiceNoEffects': '仅记录选择',
  'm9.editor.previewChoiceWhen': '附加条件：{conditions}',
  'm9.editor.previewNoRules': '尚无规则定义。',
  'm9.editor.previewChoicesEmpty': '尚无选择',
  'm9.editor.previewMaxFires': '每世界最多触发 {max} 次',
  'm9.editor.previewTraits': '特质定义：{items}',
  'm9.editor.previewMeters': '计量定义：{items}',
  'm9.editor.previewMeterItem': '{label}（{min}–{max}，初始 {initial}）',
  'm9.editor.previewTexts': '文本条目：{count} 条',
  'm9.editor.previewUnknown': '未命名',
  'm9.editor.refUnknown': '未知引用',
  'm9.editor.costItem': '计量「{meter}」{amount}',
  'm9.editor.validate': '校验',
  'm9.editor.validateHeading': '校验结果',
  'm9.editor.validateOk': '校验通过：包摘要 {hash} · 内容摘要 {contentHash} · 场景 {scenario}',
  'm9.editor.validateFailed': '校验未通过：{reason}',
  'm9.editor.validateWarnings': '警告：{warnings}',
  'm9.editor.sanitizedWarning': '{count} 条文本已清洗',
  'm9.editor.sandbox': '隔离沙盒测试',
  'm9.editor.sandboxHeading': '隔离沙盒（固定种子，{months} 个月，零存储写入）',
  'm9.editor.sandboxRunning': '正在运行隔离沙盒…',
  'm9.editor.sandboxFailed': '沙盒运行被拒绝：{reason}',
  'm9.editor.sandboxMonth': '第 {month} 月 · 规则触发 {fired} 次 · 获得特质 {added} · 移除特质 {removed} · 计量变化 {meters}',
  'm9.editor.sandboxTraitAdded': '{character} 获得特质「{trait}」',
  'm9.editor.sandboxTraitRemoved': '{character} 移除特质「{trait}」',
  'm9.editor.sandboxMeterChanged': '{character} 的计量「{meter}」：{before} → {after}',
  'm9.editor.sandboxTotal': '合计规则触发 {total} 次',
  'm9.editor.sandboxFinal': '最终：第 {month} 月 · 修订版 {revision} · 哈希 {hash}',
  'm9.editor.sandboxNoChanges': '沙盒 {months} 个月没有特质或计量变化。',
  'm9.editor.export': '导出包',
  'm9.editor.exportHeading': '导出包',
  'm9.editor.exported': '已导出 {fileName}（{bytes} 字节，sha256 {sha}）',
  'm9.editor.exportFailed': '导出失败：{reason}',

  // Closed DSL enum labels and preview sentence templates
  'm9.editor.predicateLabel.character.living': '角色在世',
  'm9.editor.predicateLabel.character.controlled': '受控角色',
  'm9.editor.predicateLabel.character.ageMonths': '年龄（月）',
  'm9.editor.predicateLabel.character.hasTrait': '拥有特质',
  'm9.editor.predicateLabel.character.hasBloodline': '拥有血统',
  'm9.editor.predicateLabel.character.carriesKnowledge': '承载知识',
  'm9.editor.predicateLabel.character.holdsArtifact': '持有文物',
  'm9.editor.predicateLabel.character.holdsOffice': '担任官职',
  'm9.editor.predicateLabel.character.skillXp': '技能经验',
  'm9.editor.predicateLabel.character.meter': '角色计量',
  'm9.editor.predicateLabel.character.hasAwakened': '已觉醒',
  'm9.editor.predicateLabel.character.inProvince': '所在省份',
  'm9.editor.predicateLabel.world.monthIndex': '世界月份',
  'm9.editor.predicateLabel.world.traitCount': '特质人数',
  'm9.editor.predicateLabel.rule.fires': '规则已触发次数',
  'm9.editor.predicate.character.living': '角色在世',
  'm9.editor.predicate.character.controlled': '角色为受控角色',
  'm9.editor.predicate.character.ageMonths': '年龄{op}{value} 月',
  'm9.editor.predicate.character.hasTrait': '拥有特质「{ref}」',
  'm9.editor.predicate.character.hasBloodline': '拥有血统「{ref}」',
  'm9.editor.predicate.character.carriesKnowledge': '承载知识「{ref}」',
  'm9.editor.predicate.character.holdsArtifact': '持有文物「{ref}」',
  'm9.editor.predicate.holdsArtifactAny': '持有任意文物',
  'm9.editor.predicate.character.holdsOffice': '担任官职「{ref}」',
  'm9.editor.predicate.holdsOfficeAny': '担任任意官职',
  'm9.editor.predicate.character.skillXp': '技能「{ref}」经验{op}{value}',
  'm9.editor.predicate.character.meter': '计量「{ref}」{op}{value}',
  'm9.editor.predicate.character.hasAwakened': '已觉醒',
  'm9.editor.predicate.character.inProvince': '位于省份「{ref}」',
  'm9.editor.predicate.world.monthIndex': '世界月份{op}{value}',
  'm9.editor.predicate.world.traitCount': '拥有特质「{ref}」的角色数{op}{value}',
  'm9.editor.predicate.rule.fires': '本规则已触发次数{op}{value}',
  'm9.editor.predicate.negate': '不满足：{text}',
  'm9.editor.op.gte': '大于等于',
  'm9.editor.op.lte': '小于等于',
  'm9.editor.op.gt': '大于',
  'm9.editor.op.lt': '小于',
  'm9.editor.op.eq': '等于',
  'm9.editor.op.neq': '不等于',
  'm9.editor.effectLabel.trait.add': '获得特质',
  'm9.editor.effectLabel.trait.remove': '移除特质',
  'm9.editor.effectLabel.meter.add': '计量变化',
  'm9.editor.effect.trait.add': '获得特质「{ref}」',
  'm9.editor.effect.trait.remove': '移除特质「{ref}」',
  'm9.editor.effect.meter.add': '计量「{ref}」变化 {delta}',
  'm9.editor.capabilityLabel.read:frozen': '读取冻结内容',
  'm9.editor.capabilityLabel.write:traits': '写入特质',
  'm9.editor.capabilityLabel.write:meters': '写入计量',
  'm9.editor.capabilityLabel.emit:events': '发出事件',
  'm9.editor.trigger.monthly': '每月',
  'm9.editor.trigger.event.character_born': '角色出生时',
  'm9.editor.trigger.event.character_died': '角色死亡时',
  'm9.editor.trigger.event.controlled_character_changed': '受控角色变更时',
  'm9.editor.trigger.event.breakthrough_achieved': '达成突破时',
  'm9.editor.trigger.event.historical_start_selected': '选定历史起点时',
  'm9.editor.appliesTo.living_characters': '全部在世角色',
  'm9.editor.appliesTo.controlled_character': '受控角色',
  'm9.editor.mode.content': '内容包',
  'm9.editor.mode.scenario': '场景包',
  'm9.editor.mode.total-conversion': '总转换',
  'm9.editor.baseRules.include': '包含',
  'm9.editor.baseRules.exclude': '排除',

  // Closed M9 package/store/scenario error-code table (m9.errorCode.<CODE>)
  'm9.errorCode.MOD_TOO_LARGE': '模组包超过 1 MiB 上限',
  'm9.errorCode.MOD_INVALID_JSON': '模组包不是有效的 JSON',
  'm9.errorCode.MOD_UNSUPPORTED_FORMAT': '模组包格式或版本不受支持',
  'm9.errorCode.MOD_TOO_COMPLEX': '模组包嵌套过深或结构过大',
  'm9.errorCode.MOD_MANIFEST_INVALID': '模组清单字段缺失或无效',
  'm9.errorCode.MOD_ID_INVALID': '模组标识语法无效',
  'm9.errorCode.MOD_VERSION_INVALID': '模组版本语法无效',
  'm9.errorCode.MOD_RANGE_INVALID': '版本范围语法无效',
  'm9.errorCode.MOD_INCOMPATIBLE_ENGINE': '模组与当前引擎版本不兼容',
  'm9.errorCode.MOD_LIMIT': '模组内容超过数量上限',
  'm9.errorCode.MOD_PACK_ID_MISMATCH': '内容包标识与清单不一致',
  'm9.errorCode.MOD_DEFINITION_CONFLICT': '定义标识重复或冲突',
  'm9.errorCode.MOD_DEFINITION_KIND_UNKNOWN': '定义种类未知或能力声明不符',
  'm9.errorCode.MOD_RULE_INVALID': '规则字段或权重无效',
  'm9.errorCode.MOD_PREDICATE_INVALID': '规则谓词无效',
  'm9.errorCode.MOD_PREDICATE_REFERENCE': '规则谓词引用了未解析的定义',
  'm9.errorCode.MOD_EFFECT_INVALID': '规则效果无效',
  'm9.errorCode.MOD_EFFECT_REFERENCE': '规则效果引用了未解析的定义',
  'm9.errorCode.MOD_CAPABILITY_UNKNOWN': '规则能力未知',
  'm9.errorCode.MOD_CAPABILITY_MISSING': '规则缺少所需能力声明',
  'm9.errorCode.MOD_FILES_MISMATCH': '模组文件清单与内容不符',
  'm9.errorCode.MOD_HASH_MISMATCH': '模组文件哈希不符',
  'm9.errorCode.MOD_ASSET_TYPE': '资源不是受支持的 PNG 图片',
  'm9.errorCode.MOD_ASSET_INVALID': '资源内容无效',
  'm9.errorCode.MOD_ASSET_TOO_LARGE': '单个资源超过大小上限',
  'm9.errorCode.MOD_ASSET_LIMIT': '资源数量或总大小超过上限',
  'm9.errorCode.MOD_ASSET_DIMENSION': 'PNG 图片尺寸超过上限',
  'm9.errorCode.MOD_ASSET_MISSING': '场景图标在资源中不存在',
  'm9.errorCode.MOD_TEXT_INVALID': '文本值无效或为空',
  'm9.errorCode.MOD_TEXT_TOO_LONG': '文本值超过 512 个字符',
  'm9.errorCode.MOD_TEXT_KEY_MISSING': '本地化文本键无法解析',
  'm9.errorCode.MOD_DEPENDENCY_MISSING': '缺少依赖的模组',
  'm9.errorCode.MOD_DEPENDENCY_VERSION': '依赖的模组版本不满足范围',
  'm9.errorCode.MOD_DEPENDENCY_CYCLE': '模组依赖出现循环',
  'm9.errorCode.MOD_DEPENDENCY_DEPTH': '模组依赖深度超过上限',
  'm9.errorCode.MOD_DEPENDENCY_CLOSURE': '模组依赖闭包超过上限',
  'm9.errorCode.MOD_CONFLICT': '模组之间声明了冲突',
  'm9.errorCode.MOD_OVERRIDE_FORBIDDEN': '不允许覆盖冻结命名空间或非扩展面',
  'm9.errorCode.MOD_OVERRIDE_CONFLICT': '同一目标被重复覆盖',
  'm9.errorCode.MOD_OVERRIDE_TARGET_MISSING': '覆盖目标在闭包中不存在',
  'm9.errorCode.MOD_ALREADY_INSTALLED': '同标识但不同内容的模组已安装',
  'm9.errorCode.MOD_NOT_FOUND': '找不到该模组',
  'm9.errorCode.MOD_IN_USE': '该模组仍被已存世界引用（已固定），无法停用或删除',
  'm9.errorCode.MOD_SCENARIO_INVALID': '场景定义与模组模式不符',
  'm9.errorCode.MOD_UNRESOLVED_REFERENCE': '跨模组引用不在依赖闭包内',
  'm9.errorCode.MOD_MISSING': '世界固定的模组缺失，无法加载',
  'm9.errorCode.MOD_MANIFEST_PIN_MISMATCH': '世界固定的模组清单与当前安装不一致',
  'm9.errorCode.SCENARIO_NOT_FOUND': '找不到该场景定义',
  'm9.errorCode.SCENARIO_MODS_MISMATCH': '场景的模组闭包不一致',
  'm9.errorCode.SCENARIO_HISTORICAL_UNSUPPORTED': '自定义场景不支持历史起点',
  'm9.errorCode.RULE_FIRE_LIMIT': '本月规则触发次数超过上限',
  'm9.errorCode.RULE_EVALUATION_LIMIT': '本月规则求值步数超过上限',
  'm9.errorCode.RULE_STATE_LIMIT': '规则状态（特质或计量）超过上限',
} as const;

export type M9UiTextKey = keyof typeof M9_UI_TEXT;
export const M9_UI_TEXT_KEYS = Object.keys(M9_UI_TEXT) as readonly M9UiTextKey[];

export function localizeM9Text(
  key: M9UiTextKey,
  params?: Readonly<Record<string, string | number>>,
): string {
  const template: string = ownLabel(M9_UI_TEXT, key) ?? key;
  if (params === undefined) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : match);
}

/* ------------------------------------------------------------------------- */
/* Events, rejection codes and closed error-code tables                      */
/* ------------------------------------------------------------------------- */

export function localizeM9EventType(type: string): string {
  if (type === 'rule_fired') return localizeM9Text('m9.event.rule_fired');
  const frozen = localizeM8EventType(type);
  return frozen === localizeM8Text('m8.event.unknown')
    ? localizeM9Text('m9.event.unknown')
    : frozen;
}

const M9_MOD_ERROR_SET: ReadonlySet<string> = new Set(M9_MOD_ERROR_CODES);
const M8_WORKER_ERROR_SET: ReadonlySet<string> = new Set(M8_WORKER_ERROR_CODES);
const M9_WORKER_ERROR_SET: ReadonlySet<string> = new Set(M9_WORKER_ERROR_CODES);

/** Closed code table lookup: known codes render `<zh-CN label>（<CODE>）`, unknown codes never echo. */
export function localizeM9ErrorCode(code: string): string {
  const own = ownLabel(M9_UI_TEXT, `m9.errorCode.${code}`);
  if (own !== undefined) return `${own}（${code}）`;
  if (M8_WORKER_ERROR_SET.has(code)) return localizeM8WorkerError(code);
  return localizeM9Text('m9.error.generic');
}

/** `MOD_*` package/DSL codes and M9 store/scenario/rule codes use the same closed table. */
export function localizeM9ModError(code: string): string {
  if (M9_MOD_ERROR_SET.has(code)) {
    const own = ownLabel(M9_UI_TEXT, `m9.errorCode.${code}`) ?? localizeM9Text('m9.error.generic');
    return `${own}（${code}）`;
  }
  return localizeM9ErrorCode(code);
}

export function localizeM9WorkerError(code: string): string {
  if (!M9_WORKER_ERROR_SET.has(code)) return localizeM9Text('m9.error.generic');
  const own = ownLabel(M9_UI_TEXT, `m9.errorCode.${code}`);
  if (own !== undefined) return `${own}（${code}）`;
  if (M8_WORKER_ERROR_SET.has(code)) return localizeM8WorkerError(code);
  return localizeM9Text('m9.error.generic');
}

export function describeM9Error(error: unknown): string {
  const record = typeof error === 'object' && error !== null
    ? error as { readonly code?: unknown; readonly message?: unknown }
    : null;
  const code = record !== null && typeof record.code === 'string' ? record.code : null;
  if (code !== null) {
    if (M9_WORKER_ERROR_SET.has(code) || M9_MOD_ERROR_SET.has(code)) {
      return localizeM9ErrorCode(code);
    }
    // M9 rejection codes equal the frozen M8 table (design §8.4).
    const rejection = localizeM8Rejection(code);
    if (rejection !== localizeM8Text('m8.error.generic')) return rejection;
    return localizeM9Text('m9.error.generic');
  }
  if (record !== null && typeof record.message === 'string' && record.message.length > 0) {
    return record.message;
  }
  if (error instanceof Error && error.message.length > 0) return error.message;
  return localizeM9Text('m9.error.generic');
}
