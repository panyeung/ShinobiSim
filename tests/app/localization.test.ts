import { describe, expect, it } from 'vitest';
import { M4_REJECTION_CODES } from '../../src/simulation/core/m4Commands';

import {
  localizeCharacterLabel,
  localizeEventType,
  localizeInjury,
  localizeProvinceId,
  localizeRejection,
  localizeClanId,
  localizeOfficeId,
  localizeResourceId,
  localizeSettlementId,
  localizeUiText,
} from '../../src/app/localization';

describe('Chinese game UI localization', () => {
  it('localizes known event labels while preserving unknown event identifiers', () => {
    expect(localizeEventType('activity_started')).toBe('活动开始');
    expect(localizeEventType('combat_encounter_resolved')).toBe('战斗结束');
    expect(localizeEventType('injury_recovered')).toBe('伤势恢复');
    expect(localizeEventType('settlement_month_settled')).toBe('聚落月度结算');
    expect(localizeEventType('future_event_type')).toBe('future_event_type');
  });

  it('formats every M4 injury area and recovery duration in Chinese', () => {
    expect(localizeInjury('head', 1, 2)).toBe('头部 1级（剩余2个月）');
    expect(localizeInjury('torso', 2, 4)).toBe('躯干 2级（剩余4个月）');
    expect(localizeInjury('arm', 3, 8)).toBe('手臂 3级（剩余8个月）');
    expect(localizeInjury('leg', 1, 1)).toBe('腿部 1级（剩余1个月）');
  });

  it('shows localized province and character labels without exposing full content IDs', () => {
    expect(localizeProvinceId('shinobi-m1:location-hidden-leaf')).toBe('隐叶村');
    expect(localizeProvinceId('shinobi-m3:province-p8')).toBe('第8省');
    expect(localizeProvinceId('unknown:province')).toBe('未知省份');
    expect(localizeCharacterLabel('character_123456', 'shinobi-m1:character-sakura')).toBe('樱 · 123456');
    expect(localizeCharacterLabel('character_abcdef', 'unknown:template')).toBe('角色 · abcdef');
  });

  it('localizes built-in economy resources and preserves unknown IDs', () => {
    expect(localizeResourceId('shinobi-m3:resource-food')).toBe('食物');
    expect(localizeResourceId('shinobi-m3:resource-materials')).toBe('材料');
    expect(localizeResourceId('shinobi-m3:resource-currency')).toBe('货币');
    expect(localizeResourceId('custom:resource')).toBe('custom:resource');
  });

  it('localizes M3 settlement, office and clan labels while preserving unknown IDs', () => {
    expect(localizeSettlementId('shinobi-m3:settlement-s1')).toBe('第1聚落');
    expect(localizeSettlementId('shinobi-m3:settlement-s6')).toBe('第6聚落');
    expect(localizeOfficeId('shinobi-m3:office-authority-s1')).toBe('第1职位');
    expect(localizeOfficeId('shinobi-m3:office-authority-s6')).toBe('第6职位');
    expect(localizeClanId('shinobi-m3:clan-s1-s3')).toBe('第一忍者集团');
    expect(localizeClanId('shinobi-m3:clan-s4-s6')).toBe('第二忍者集团');
    expect(localizeSettlementId('custom:settlement')).toBe('custom:settlement');
  });

  it('localizes launcher, M2, M3 and M4 labels and messages', () => {
    expect(localizeUiText('Create world')).toBe('创建世界');
    expect(localizeUiText('M3 public playtest')).toBe('M3 公开试玩');
    expect(localizeUiText('M4 combat playtest')).toBe('M4 战斗试玩');
    expect(localizeUiText('Create M4 world')).toBe('创建 M4 世界');
    expect(localizeUiText('Create M3 world')).toBe('创建 M3 世界');
    expect(localizeUiText('M4 world controls')).toBe('M4 世界控制');
    expect(localizeUiText('Load')).toBe('加载');
    expect(localizeUiText('No map projection is loaded.')).toBe('尚未加载地图投影。');
    expect(localizeUiText('3D map unavailable in this browser; use the accessible map list.'))
      .toBe('此浏览器无法显示 3D 地图；请使用可访问的地图列表。');
    expect(localizeUiText('3D map unavailable; use the accessible map list.'))
      .toBe('无法显示 3D 地图；请使用可访问的地图列表。');
    const untranslatedUi = [
      ['A different M1 world already uses this identity; the M0 source is preserved.', '另一个 M1 世界已使用此身份；M0 来源档案已保留。'],
      ['Another tab owns this timeline; close or switch it before migration.', '当前时间线由另一个标签页占用；请先关闭或切换该标签页。'],
      ['Timeline locking is unavailable in this browser; migration is disabled.', '此浏览器不支持时间线锁定，已禁用迁移。'],
      ['This save uses an unsupported engine or schema; raw export is unverified and migration is unavailable.', '此存档使用不受支持的引擎或架构；原始导出未经验证，且无法迁移。'],
      ['M0 archive failed integrity validation; raw export is unverified and migration is unavailable.', 'M0 存档完整性校验失败；原始导出未经验证，且无法迁移。'],
      ['This character is already the inspection focus.', '该角色已是当前检查焦点。'],
      ['This contract is already accepted.', '该契约已被接取。'],
      ['The issuing character cannot accept its own contract.', '契约发布者不能接取自己的契约。'],
      ['Requires a free travel-goal slot.', '需要一个空闲的行程目标槽位。'],
      ['Travel applies only to reach-province contracts.', '行程仅适用于“抵达省份”契约。'],
      ['Travel requires an accepted, bound contract. Accept this contract first.', '开始行程前，契约必须已接取并绑定给当前角色。请先接取契约。'],
      ['Requires an open bound travel goal.', '需要一个仍开放的绑定行程目标。'],
      ['Another command is in progress.', '另一条命令正在处理中。'],
      ['Reach a province', '抵达省份'],
      ['no controlling clan', '未控制任何忍者集团'],
      ['VACANT; no authority', '空缺；无权限'],
      ['Accepted the contract.', '已接取契约。'],
      ['Started contract-bound travel.', '已开始契约行程。'],
      ['Choose a settlement destination account for the delivery resource.', '请选择用于交付资源的聚落目标账户。'],
      ['Choose a target province for the travel contract.', '请选择行程契约的目标省份。'],
      ['Choose a settlement source account.', '请选择聚落来源账户。'],
      ['Choose a different settlement destination account for the same resource.', '请选择使用相同资源、但不同于来源账户的聚落目标账户。'],
      ['M3 view unavailable: storage error', 'M3 界面暂不可用：storage error'],
      ['No M4 arena is defined for location-p1', '位置 location-p1 没有可用的 M4 竞技场。'],
      ['3D map failed to mount: renderer error. Use the accessible map list.', '3D 地图加载失败：renderer error。请使用可访问的地图列表。'],
      ['3D map update failed: renderer error. Use the accessible map list.', '3D 地图更新失败：renderer error。请使用可访问的地图列表。'],
      ['Requires account.spend authority over a settlement currency account.', '需要对聚落 currency 账户拥有 account.spend 权限。'],
      ['Writable: this tab owns the active timeline.', '可写：当前标签页拥有此时间线。'],
      ['Read-only: another tab owns the active timeline.', '只读：另一个标签页正在使用当前时间线。'],
      ['Read-only: timeline locking is unavailable in this browser.', '只读：此浏览器不支持时间线锁定。'],
      ['Paused: choose Resume to continue the paused request.', '已暂停：选择“继续”以恢复本次推进。'],
      ['Living; no death record', '在世；无死亡记录'],
      ['Focused by the observer', '观察者指定的焦点'],
      ['Observer mode; no character focused', '观察者模式；未聚焦角色'],
      ['Load an M3 world before issuing commands.', '请先加载 M3 世界，再发布命令。'],
      ['M2 imports start in observer mode; public commands need a living controlled character.', 'M2 导入存档以观察者模式开始；执行公开命令前需要指定在世受控角色。'],
      ['The controlled character is missing or deceased; no public command can act.', '受控角色不存在或已故，无法执行公开命令。'],
      ['Requires an authority office the controlled character currently holds.', '需要受控角色当前持有的职位权限。'],
      ['Only the contract recipient can start this travel.', '只有契约接取者可以开始此行程。'],
      ['The controlled character is already busy.', '受控角色正在进行其他活动。'],
      ['The contract deadline has passed.', '契约已过截止日期。'],
      ['Delegate office authority', '委托职位权限'],
      ['Expiry month (blank for never)', '到期月份（留空表示永不过期）'],
      ['Loading the M3 world…', '正在加载 M3 世界…'],
      ['open to any recipient', '开放给任意接取者'],
      ['Load an M3 world before advancing.', '推进前请先加载 M3 世界。'],
      ['Resource: choose a source account.', '资源：请选择来源账户。'],
      ['Refreshing the M3 world…', '正在刷新 M3 世界…'],
      ['Choose a settlement issuer account.', '请选择聚落发布者账户。'],
      ['Reward quantity must be a whole number from 1 to 1,000,000,000.', '奖励数量必须是 1 至 1,000,000,000 之间的整数。'],
      ['Delivery quantity must be a whole number from 1 to 1,000,000,000.', '交付数量必须是 1 至 1,000,000,000 之间的整数。'],
      ['The delivery destination must differ from the issuer account.', '交付目标账户必须与发布者账户不同。'],
      ['Created the contract.', '契约已创建。'],
      ['Transfer quantity must be a whole number from 1 to 1,000,000,000.', '转移数量必须是 1 至 1,000,000,000 之间的整数。'],
      ['Choose at least one settlement-scoped permission to delegate.', '请至少选择一项可委托的聚落范围权限。'],
      ['Running the injected advance callback…', '正在执行月份推进回调…'],
      ['Advance callback finished; refreshed the M3 view.', '月份推进完成，M3 界面已刷新。'],
      ['No living controlled character; public commands stay disabled.', '受控角色不在世，公开命令已禁用。'],
      ['Advance is injected by the integration layer; this view never advances the engine itself.', '月份推进由集成层提供；此界面不会自行推进引擎。'],
      ['Only an office the controlled character holds can be delegated.', '只能委托受控角色当前持有的职位权限。'],
      ['The delegate must be a different living character.', '受托人必须是另一名在世角色。'],
      ['Unavailable: the controlled character is not living.', '受控角色不在世，无法开始战斗。'],
      ['Unavailable: the controlled character needs an office currency account to issue a contract.', '受控角色需要职位对应的货币账户才能发布契约。'],
      ['Unavailable: this captive already attempted escape this month.', '这名俘虏本月已尝试逃脱。'],
    ] as const;
    for (const [source, expected] of untranslatedUi) expect(localizeUiText(source)).toBe(expected);
    expect(localizeUiText('finish; finished')).toBe('终结; finished');
    expect(localizeUiText('Roster and health details; use left and right arrow keys to scroll horizontally'))
      .toBe('角色与健康详情；可用左右方向键横向滚动');
    expect(localizeUiText('Roster, activity, and health details; use left and right arrow keys to scroll horizontally'))
      .toBe('角色、活动与健康详情；可用左右方向键横向滚动');
    expect(localizeUiText('Roster DEBUG / OMNISCIENT')).toBe('角色名册 调试 / 全知');
    expect(localizeUiText('Choose save file')).toBe('选择存档文件');
    expect(localizeUiText('No file chosen')).toBe('尚未选择文件');
    expect(localizeUiText('objective_succeeded · defeat · 5 rounds · distances unchanged · captured none · escaped none · dead none'))
      .toBe('目标达成 · 击败 · 5 回合 · 距离未变化 · 俘获：无 · 逃脱：无 · 死亡：无');
    expect(localizeUiText('Unavailable: no second living, unoccupied character is in shinobi-m1:location-hidden-leaf.'))
      .toBe('暂不可用：所在省份没有第二名在世且空闲的角色：shinobi-m1:location-hidden-leaf。');
    expect(localizeUiText('Saved revision 12.')).toBe('已保存修订版 12。');
    expect(localizeUiText('Saved revision 12. Previous head kept as a checkpoint.'))
      .toBe('已保存修订版 12。上一版本已保留为检查点。');
    expect(localizeUiText('Autosaved revision 13.')).toBe('已自动保存修订版 13。');
    expect(localizeUiText('Created a child from shinobi-m1:character-sakura.'))
      .toBe('已从 shinobi-m1:character-sakura 创建子代。');
    expect(localizeUiText('Paused: FOCUSED_CHARACTER_DIED after 1 of 3 months'))
      .toBe('已暂停（焦点角色死亡）：已完成 1/3 个月。');
    expect(localizeUiText('Paused: FOCUSED_CHARACTER_DIED after 1 of 3 months. Resume to continue.'))
      .toBe('已暂停（焦点角色死亡）：已完成 1/3 个月。点击“继续”恢复。');
    expect(localizeUiText('Month 3 committed; paused for CONTROLLED_CHARACTER_DIED'))
      .toBe('第 3 月已结算；因受控角色死亡暂停。');
    expect(localizeUiText('Timeline locking is unavailable in this browser. This tab is read-only so two tabs cannot write the same world.'))
      .toBe('此浏览器不支持时间线锁定。当前标签页为只读状态，避免多个标签页同时写入同一世界。');
    expect(localizeUiText('age at month 1')).toBe('于第 1 月因年迈去世');
    expect(localizeUiText('Deceased at month 1; a deceased character cannot be focused.'))
      .toBe('该角色已于第 1 月去世，已故角色不能设为焦点。');
    expect(localizeUiText('Advance is cancellable at committed\n    month boundaries. Saves use validated\n    IndexedDB archives with previous-head checkpoints. '))
      .toBe('推进可在月份提交边界取消。存档使用经过校验的 IndexedDB 归档，并保留上一版本检查点。 ');
    expect(localizeUiText('World')).toBe('世界');
    expect(localizeUiText('Defeat opponents')).toBe('击败对手');
    expect(localizeUiText('Objective character')).toBe('目标角色');
    expect(localizeUiText('Controlled character')).toBe('受控角色');
    expect(localizeUiText('Delivery resource')).toBe('交付资源');
    expect(localizeUiText('Delivery quantity')).toBe('交付数量');
    expect(localizeUiText('Issuer account')).toBe('发布者账户');
    expect(localizeUiText('Target province')).toBe('目标省份');
    expect(localizeUiText('Escrow accounts')).toBe('托管账户');
    expect(localizeUiText('Transfer')).toBe('转移');
    expect(localizeUiText('Settlement shinobi-m3:settlement-s1 · population 42 · vacant office'))
      .toBe('聚落 shinobi-m3:settlement-s1 · 人口 42 · 职位空缺');
    expect(localizeUiText('Unavailable: the controlled character is not a captive.'))
      .toBe('当前受控角色并非俘虏，无法尝试逃脱。');
    expect(localizeUiText('Escape attempt rejected: NOT_CAPTIVE（NOT_CAPTIVE）'))
      .toBe('逃脱尝试被拒绝：NOT_CAPTIVE（NOT_CAPTIVE）');
    expect(localizeUiText('Captive release committed.')).toBe('俘虏已释放。');
    expect(localizeUiText('enter a saved M3 world id')).toBe('请输入已保存的 M3 世界 ID');
    expect(localizeUiText('enter a saved M4 world id')).toBe('请输入已保存的 M4 世界 ID');
    expect(localizeUiText('enter a stored M3 source world id')).toBe('请输入已存储的 M3 来源世界 ID');
    expect(localizeUiText('M4 combat requires a controlled character')).toBe('M4 战斗需要先选择受控角色');
    expect(localizeUiText('M4 captivity actions require a controlled character')).toBe('M4 俘虏操作需要先选择受控角色');
  });

  it('localizes dynamic status while preserving stable IDs and event identifiers', () => {
    expect(localizeUiText('Created world_abc.')).toBe('已创建世界 world_abc。');
    expect(localizeUiText('world_abc · month 4 · revision 10')).toBe('world_abc · 第 4 月 · 修订 10');
    expect(localizeUiText('character_abc · shinobi-m1:location-hidden-leaf · combat_round_resolved'))
      .toBe('character_abc · shinobi-m1:location-hidden-leaf · combat_round_resolved');
  });

  it('localizes dynamic M4 status while retaining IDs', () => {
    expect(localizeUiText('Select 1-3 allies and 1-3 opponents. Teams must be disjoint.'))
      .toBe('请选择 1-3 名友方和 1-3 名敌方角色；双方不能重复。');
    expect(localizeUiText('Portable world world_abc imported and validated.'))
      .toBe('已导入并验证便携存档 world_abc。');
    expect(localizeUiText('M4 is unavailable: No stored M4 world exists for world_abc'))
      .toBe('M4 暂不可用：没有找到已保存的 M4 世界 world_abc。');
    expect(localizeUiText('M4 is unavailable: M4 worker failed'))
      .toBe('M4 暂不可用：M4 工作线程失败');
    expect(localizeUiText('Travel contract posted for shinobi-m4:province-p1. Advance months for NPC assignment and arrival.'))
      .toBe('已发布前往 shinobi-m4:province-p1 的行程契约。推进月份以等待非玩家角色调度并抵达。');
    expect(localizeUiText('The controlled character posts a reach-province contract. Monthly NPC assignment may send an eligible character; advance months to resolve travel.'))
      .toBe('由受控角色发布前往目标省份的契约。每月非玩家角色调度可能派出符合条件的角色；推进月份以完成行程。');
    expect(localizeUiText('The controlled character posts the contract. Monthly NPC assignment determines which eligible character accepts it.'))
      .toBe('由受控角色发布契约。每月非玩家角色调度决定由哪位符合条件的角色接取。');
    expect(localizeUiText('Unavailable: this month already has its one combat encounter.'))
      .toBe('暂不可用：本月的遭遇次数已用完。');
    expect(localizeUiText('applied: 12 encounter and cascade events committed.'))
      .toBe('已提交：12 条遭遇及级联事件。');
  });

  it('localizes rejection summaries while retaining diagnostic codes', () => {
    expect(localizeRejection('INVALID_COMMAND')).toBe('命令参数无效（INVALID_COMMAND）');
    expect(localizeRejection('OFFICE_PERMISSION_DENIED')).toBe('缺少职位或委托授权（OFFICE_PERMISSION_DENIED）');
    expect(localizeRejection('MONTH_EVENT_BUDGET_EXCEEDED')).toBe('本月事件预算已满（MONTH_EVENT_BUDGET_EXCEEDED）');
    expect(localizeRejection('INVALID_STATE')).toBe('当前世界状态不支持此操作（INVALID_STATE）');
  });

  it('localizes every M4 rejection code in Simplified Chinese', () => {
    for (const code of M4_REJECTION_CODES) {
      const label = localizeRejection(code);
      expect(label).toContain(`（${code}）`);
      expect(label).toMatch(/[\u3400-\u9fff]/);
    }
  });
});
