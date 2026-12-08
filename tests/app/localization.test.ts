import { describe, expect, it } from 'vitest';
import { M4_REJECTION_CODES } from '../../src/simulation/core/m4Commands';

import {
  localizeCharacterLabel,
  localizeEventType,
  localizeInjury,
  localizeProvinceId,
  localizeRejection,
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
    expect(localizeProvinceId('unknown:province')).toBe('未知省份 · ovince');
    expect(localizeCharacterLabel('character_123456', 'shinobi-m1:character-sakura')).toBe('樱 · 123456');
    expect(localizeCharacterLabel('character_abcdef', 'unknown:template')).toBe('角色 · abcdef');
  });

  it('localizes launcher, M2, M3 and M4 labels and messages', () => {
    expect(localizeUiText('Create world')).toBe('创建世界');
    expect(localizeUiText('M3 public playtest')).toBe('M3 公开试玩');
    expect(localizeUiText('M4 combat playtest')).toBe('M4 战斗试玩');
    expect(localizeUiText('Create M4 world')).toBe('创建 M4 世界');
    expect(localizeUiText('Create M3 world')).toBe('创建 M3 世界');
    expect(localizeUiText('M4 world controls')).toBe('M4 世界控制');
    expect(localizeUiText('Roster and health details; use left and right arrow keys to scroll horizontally'))
      .toBe('角色与健康详情；可用左右方向键横向滚动');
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
    expect(localizeUiText('Unavailable: the controlled character is not a captive.'))
      .toBe('当前受控角色并非俘虏，无法尝试逃脱。');
  });

  it('localizes dynamic status while preserving stable IDs and event identifiers', () => {
    expect(localizeUiText('Created world_abc.')).toBe('已创建世界 world_abc。');
    expect(localizeUiText('world_abc · month 4 · revision 10')).toBe('world_abc · 第 4 月 · 修订 10');
    expect(localizeUiText('character_abc · shinobi-m1:location-hidden-leaf · combat_round_resolved'))
      .toBe('character_abc · shinobi-m1:location-hidden-leaf · combat_round_resolved');
  });

  it('localizes dynamic M4 status while retaining IDs', () => {
    expect(localizeUiText('Portable world world_abc imported and validated.'))
      .toBe('已导入并验证便携存档 world_abc。');
    expect(localizeUiText('Travel contract posted for shinobi-m4:province-p1. Advance months for NPC assignment and arrival.'))
      .toBe('已发布前往 shinobi-m4:province-p1 的行程契约。推进月份以等待 NPC 接受并抵达。');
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
