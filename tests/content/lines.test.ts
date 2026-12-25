import { describe, expect, it } from 'vitest';
import { JOB_DATA } from '../../src/content/jobs';
import { SCENE_DATA } from '../../src/content/scenes';
import { TALK_DATA } from '../../src/content/talk';
import type { LineEntry } from '../../src/ui/lines';
import { whenIssues } from '../../src/mods/line-words';
import { checkLines, lineIssues, mergeLines, readLines } from '../../tools/lines';

describe('短句的内容', () => {
  it('现有的句子全部合格，与生成的模块一致', () => {
    expect(checkLines('talk', readLines('talk'))).toEqual({ issues: [], entries: TALK_DATA });
    expect(checkLines('scenes', readLines('scenes'))).toEqual({ issues: [], entries: SCENE_DATA });
    expect(checkLines('jobs', readLines('jobs'))).toEqual({ issues: [], entries: JOB_DATA });
  });

  it('写错时逐条指出，写明位置；缺少兜底的句子也算错', () => {
    const line = '坐吧，凳子是干净的。';
    const { issues, entries } = checkLines('talk', [{ file: 'a.json', raw: [{ when: { mod: 1 }, lines: [line] }, { when: { season: 'cold' }, lines: ['短。'] }, { when: {}, lines: [line, '{other}来过了，你没看见。'], id: 'x' }, { when: {}, lines: [] }] }]);
    expect(entries).toEqual([]);
    const all = issues.map((item) => `${item.at}：${item.message}`).join('\n');
    for (const part of ['0.when.mod：没有「mod」这种条件', '1.when.season：不能是 "cold"', '1.lines.0：要写 6 到 60 个字', '2.id：没有这个字段', '2.lines.0：与 a.json 的 0.lines.0 完全相同', '2.lines.1：不能用 {other}', '3.when：与第 2 项的条件相同', '3.lines：']) expect(all).toContain(part);
    expect(checkLines('talk', [{ file: 'a.json', raw: [{ when: {}, lines: [line] }] }]).issues).toHaveLength(3);
  });

  it('条件的检查：矛盾的、类型不对的都不行', () => {
    expect(whenIssues('talk', { relation: 'parent', your_age: 'adult', month: 3, at_war: true })).toEqual([]);
    for (const wrong of [{ relation: 'stranger', trust: 'high' }, { relation: 'stranger', caution: 'low' }, { month: '3' }, { at_war: 'true' }, { relation: ['partner'] }, null]) expect(whenIssues('talk', wrong), JSON.stringify(wrong)).not.toEqual([]);
    for (const wrong of [{ season: 'winter', month: 1 }, { stay: 'realm', province: 'p1' }, { province: 'p1', ruin: 'u4' }]) expect(whenIssues('scenes', wrong), JSON.stringify(wrong)).not.toEqual([]);
  });

  it('委托缘由：写明是哪一种，货物要与条件相合', () => {
    for (const wrong of [{}, { season: 'winter' }, { kind: 'patrol', resource: 'food' }, { kind: 'search', to: 'p1' }, { kind: 'courier', season: 'winter', month: 1 }]) expect(whenIssues('jobs', wrong), JSON.stringify(wrong)).not.toEqual([]);
    const bad = (when: LineEntry['when'], text: string): boolean => lineIssues('jobs', text, when).some((issue) => issue.level === 'error');
    const rice = '最后一袋米已经开了口，管仓的人叹气。';
    expect(bad({ kind: 'deliver' }, rice)).toBe(true);
    expect(bad({ kind: 'escort', resource: 'materials' }, rice)).toBe(true);
    expect(bad({ kind: 'deliver', resource: 'food' }, rice)).toBe(false);
    expect(bad({ kind: 'infiltrate' }, rice)).toBe(false);
    expect(bad({ kind: 'patrol' }, '你要是肯来，守夜的人就能睡一觉。')).toBe(true);
  });

  it('收下新句子：条件相同的合并，重复的略过，不合格的写明原因', () => {
    const target: LineEntry[] = [{ when: { season: 'winter', age: 'elder' }, lines: ['炭省着点用。'] }];
    const { count, bad } = mergeLines('talk', target, new Set(['别处已有的一句。']), [{ when: { age: 'elder', season: 'winter' }, lines: ['炭省着点用。', '别处已有的一句。', '膝盖比天气先知道。', '没有句号'] }, { when: { x: 1 }, lines: ['这一组不会收下。'] }]);
    expect(count).toBe(1);
    expect(bad).toHaveLength(2);
    expect(target).toEqual([{ when: { season: 'winter', age: 'elder' }, lines: ['炭省着点用。', '膝盖比天气先知道。'] }]);
  });
});
