import { describe, expect, it } from 'vitest';

import { localizeUiText } from '../../src/app/localization';

describe('Chinese game UI localization', () => {
  it('localizes launcher, M2, M3 and M4 labels and messages', () => {
    expect(localizeUiText('Create world')).toBe('创建世界');
    expect(localizeUiText('M3 public playtest')).toBe('M3 公开试玩');
    expect(localizeUiText('M4 combat playtest')).toBe('M4 战斗试玩');
    expect(localizeUiText('Create M4 world')).toBe('创建 M4 世界');
    expect(localizeUiText('World')).toBe('世界');
    expect(localizeUiText('Defeat opponents')).toBe('击败对手');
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
});
