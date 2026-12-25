import { describe, expect, it } from 'vitest';
import { PHRASE_DATA } from '../../src/content/phrases';
import type { GameEvent } from '../../src/engine/types';
import { phrase, phraseIssues, PHRASES, readSample, samplesOf, variant, type PhraseKey, type PhraseSpec } from '../../src/ui/phrases';
import { battleText, eventText, fill, logKey, Names, plain, say } from '../../src/ui/text';
import { phrases, pickPhrases } from '../../tools/content-prompt';
import { style } from '../../tools/style';
import { content, newWorld } from '../engine/helpers';

const keys = Object.keys(PHRASES) as PhraseKey[];
const specs: Record<string, PhraseSpec> = PHRASES;
const world = newWorld('phrases');
const names = new Names(world, content);
const event = (type: string, who: number[], data: GameEvent['data'], id = 1): GameEvent => ({ id, month: 0, type, who, data, weight: 1 }) as GameEvent;
const read = (item: GameEvent): string => plain(world, eventText(names, item));

describe('说法的框架', () => {
  it('登记的每个用处都有句子，句子也都有登记', () => {
    expect(Object.keys(PHRASE_DATA).sort()).toEqual([...keys].sort());
  });

  it('每个槽位都有示例值，登记的示例值都用得上', () => {
    for (const key of keys) {
      for (const [slot, value] of Object.entries(samplesOf(key))) expect(value, `${key} 的 ${slot}`).not.toBe('');
      expect(Object.keys(specs[key].sample ?? {}).filter((slot) => !specs[key].slots.includes(slot)), key).toEqual([]);
    }
  });

  it('每一句用示例值填好后都读得通', () => {
    for (const key of keys) for (const line of PHRASE_DATA[key]) {
      const text = `${readSample(key, line)}${specs[key].form === 'clause' ? '。' : ''}`;
      expect(text, key).toMatch(/^[\p{Script=Han}「\d][^{}]*。$/u);
      expect(text, key).not.toMatch(/[，。、；：！？]{2}|undefined| {2}|\p{Script=Han}\d|\d\p{Script=Han}/u);
      expect(phraseIssues(key, line), key).toEqual([]);
      expect(style(line), key).toEqual([]);
    }
  });

  it('常见的事至少有三种说法', () => {
    const often = keys.filter((key) => /^event\.(good_time|bad_time|travel_started|arrived|teaching_\w+|contract_(created|accepted|loaded|completed)|birth|death_\w+|couple_\w+|rumor)$|^combat\.\w+_(medium|miss)$/.test(key));
    expect(often.length).toBeGreaterThan(20);
    for (const key of often) expect(PHRASE_DATA[key].length, key).toBeGreaterThanOrEqual(3);
  });

  it('读出来的毛病会被指出：标点重复、单位重复', () => {
    expect(phraseIssues('event.contract_created', '{town}发布了{kind}合约，酬金{pay}钱币。').join()).toContain('用词重复');
    expect(phraseIssues('story.born_before', '{me}生在此前，{clan}。').join()).toContain('标点重复');
  });

  it('数字与汉字之间补一个空格，不会补两个，人名也算汉字', () => {
    const text = (template: string, cast: Parameters<typeof fill>[1]): string => plain(world, fill(template, cast));
    expect(text('享年{age}。', { age: '72 岁' })).toBe('享年 72 岁。');
    expect(text('享年 {age}。', { age: '72 岁' })).toBe('享年 72 岁。');
    expect(text('共{n}次，{n}。', { n: '3' })).toBe('共 3 次，3。');
    const { name } = world.people[0];
    expect(text('{me}{n}{me}', { me: { person: 0 }, n: '3' })).toBe(`${name} 3 ${name}`);
    expect(text('{list}在此。', { list: [{ person: 0 }, '等人'] })).toBe(`${name}等人在此。`);
  });

  it('没有专门写法的缘由退回一般的写法', () => {
    expect(variant('event.contract_ended', 'robbed')).toBe('event.contract_ended_robbed');
    expect(variant('event.contract_ended', 'unheard')).toBe('event.contract_ended');
    expect(read(event('pact_ended', [0], { kind: content.pacts[0].id, patron: content.creatures[0].id, reason: 'patron_gone' }))).toContain(world.people[0].name);
  });

  it('交战双方有几个人时，每个人都列出来', () => {
    const text = read(event('combat', [0, 1, 2], { sides: [[0, 1], [2]], province: content.provinces[0].id, mode: 'hostile', result: 'win', killed: [2], log: [] }));
    for (const id of [0, 1, 2]) expect(text).toContain(world.people[id].name);
    expect(text).toMatch(/，.*。$/);
    expect(text).not.toContain('。。');
  });
});

describe('战报', () => {
  const log = [[1, 0, 'strike', 1, 't01', 180], [1, 1, 'strike', 0, 't01', 180], [2, 0, 'strike', 1, 't01', 180], [2, 1, 'guard', null, null, null], [3, 0, 'strike', 1, 't01', null]] as const;
  const battle = event('combat', [0, 1], { log: log.map((line) => [...line]) } as unknown as GameEvent['data'], 9);

  it('按技法的门类和伤害轻重选用处', () => {
    const at = (technique: string, damage: number | null): string => logKey(names, [1, 0, 'strike', 1, technique, damage]);
    expect([at('t01', 60), at('t04', 180), at('t07', 240), at('t13', null), at('none', 200)]).toEqual(['combat.taijutsu_light', 'combat.ninjutsu_medium', 'combat.genjutsu_heavy', 'combat.other_miss', 'combat.other_medium']);
    expect(logKey(names, [1, 0, 'retreat', null, null, null])).toBe('combat.retreat_failed');
  });

  it('同一种动作接连出现时说法不同，伤害照写，重看时不变', () => {
    const lines = battleText(names, battle);
    const bare = lines.slice(0, 3).map(({ parts }) => parts.map((part) => (typeof part === 'string' ? part : '人')).join(''));
    expect(new Set(bare).size).toBe(3);
    for (const line of bare) expect(line).toContain('180 点伤害');
    for (const { parts } of lines) expect(plain(world, parts)).toMatch(/。$/);
    expect(battleText(names, battle)).toEqual(lines);
  });

  it('轮换一圈用到每一句', () => {
    const all = PHRASE_DATA['combat.guard'];
    expect(new Set(all.map((_, turn) => phrase('combat.guard', 5, turn))).size).toBe(all.length);
    expect(plain(world, say('combat.guard', 5, { me: { person: 0 } }, all.length))).toBe(plain(world, say('combat.guard', 5, { me: { person: 0 } })));
  });
});

describe('写作说明', () => {
  it('分份取用时不重不漏', () => {
    const all = pickPhrases(['event']);
    expect([1, 2, 3, 4].flatMap((part) => pickPhrases(['event', `${part}/4`]))).toEqual(all);
    expect(all.every((key) => key.startsWith('event'))).toBe(true);
    expect(pickPhrases([])).toHaveLength(keys.length);
    expect(() => pickPhrases(['5/4'])).toThrow();
  });

  it('可以只列句子单薄的用处', () => {
    expect(pickPhrases(['--thin'])).toEqual(keys.filter((key) => PHRASE_DATA[key].length < 3));
  });

  it('说明里有示例值和填好的句子', () => {
    const text = phrases(['event.contract_completed', 'story.same_year']);
    expect(text).toContain('{pay} 如「3 枚钱币」');
    expect(text).toContain('（读作：风见澄完成渡津町的护送合约，得 3 枚钱币。）');
    expect(text).not.toMatch(/undefined|event\.birth/);
  });
});
