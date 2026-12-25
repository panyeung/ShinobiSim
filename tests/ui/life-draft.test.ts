import { describe, expect, it } from 'vitest';
import { OCCASIONS, type Occasion } from '../../src/engine/life';
import { involving, lifeIssues } from '../../src/mods/life';
import type { Definition, LifeDraft } from '../../src/mods/schema';
import { definitionSchema } from '../../src/mods/schema';
import { duplicate, freshId, lifeJson, lifeText, OCCASION_OPTIONS, readPaste, withKind, withOccasion, type Pasted } from '../../src/ui/pages/life-draft';

type Option = LifeDraft['options'][number];
const option = (id: string, extra: Partial<Option> = {}): Option => ({ id, label: id, past: '{me}选了。', lean: {}, effects: {}, ...extra });
const life = (extra: Partial<LifeDraft> = {}): LifeDraft => ({ type: 'life', id: 'lantern', title: '河灯', body: '河上漂来一盏灯。', kind: 'stage', from: 216, to: 9999, every: null, cast: null, options: [option('a'), option('b')], ...extra });
const leading = (next: string): Option => option('a', { echo: { after: 12, spread: 0, text: '', effects: {}, next } });
const valid = (item: LifeDraft, events: LifeDraft[] = [item]): void => {
  expect(definitionSchema.safeParse(item).error?.issues ?? []).toEqual([]);
  expect(lifeIssues(item, events)).toEqual([]);
};
const paste = (value: unknown, definitions: Definition[] = []): Pasted[] => {
  const result = readPaste(typeof value === 'string' ? value : JSON.stringify(value), definitions);
  if (typeof result === 'string') throw new Error(result);
  return result;
};

describe('切换怎样遇到', () => {
  it('每个时机都得到有效的事件，只有丧亲写 dead', () => {
    for (const on of Object.keys(OCCASIONS) as Occasion[]) {
      const item = withOccasion(life({ cast: 'friend' }), on);
      valid(item);
      expect(item.cast).toBeNull();
      expect('dead' in item).toBe(on === 'bereaved');
      expect(involving([item], item)).toBe(OCCASIONS[on].other !== null);
    }
    expect('dead' in withOccasion(withOccasion(life(), 'bereaved'), 'qualified')).toBe(false);
    expect(OCCASION_OPTIONS.find(([id]) => id === 'bereaved')![1]).toContain('牵涉逝者');
  });

  it('来回切换都有效；原先牵涉别人的，文字和后果不落空', () => {
    const close = life({ cast: 'friend', body: '{other}来了。', options: [option('a', { effects: { theirs: { trust: 500 } } }), option('b')] });
    for (const item of [life(), close]) {
      const moment = withKind(item, 'moment', [item]);
      valid(moment);
      const back = withKind({ ...moment, from: 0, to: 60 }, 'stage', [moment]);
      valid(back);
      expect(back).toMatchObject({ from: 84, to: 84 });
      expect('on' in back).toBe(false);
    }
    const bereaved = withOccasion(close, 'bereaved');
    const chain = withKind(bereaved, 'chain', [bereaved]);
    expect('on' in chain || 'dead' in chain).toBe(false);
    valid(chain, [chain, life({ id: 'first', cast: 'friend', options: [leading('lantern'), option('b')] })]);
  });
});

it('再做一份得到新编号，其余不变', () => {
  const item = life({ options: [leading('later'), option('b')] });
  const copy = duplicate(item, [item, life({ id: 'lantern-2' })]);
  expect(copy).toMatchObject({ id: 'lantern-3', title: '河灯（副本）', options: item.options });
  expect(freshId(copy.id, new Set())).toBe('lantern-2');
  expect(freshId('a'.repeat(48), new Set()).length).toBeLessThanOrEqual(48);
});

it('一句话说清何时遇到', () => {
  expect(lifeText(life({ kind: 'moment', on: 'victory', from: 0, chance: 2500, when: { season: { from: 12, to: 2 } } }))).toBe('在厮杀中得胜时遇到，须时值 12 月至 2 月，有 25% 的可能，一生一次');
  expect(lifeText(life({ kind: 'moment', on: 'creature_slain', of: 'x1', when: { knows_technique: { technique: 't05' } } }))).toMatch(/^杀死一只异兽时遇到，只限石猿.*须会/);
  expect(withOccasion(life({ kind: 'moment', on: 'creature_slain', of: 'x1' }), 'ruin_opened').of).toBeUndefined();
  for (const item of [life(), life({ cast: 'enemy', to: 480, every: 30 }), life({ kind: 'chain' })]) expect(lifeText(item)).not.toMatch(/undefined|null|[a-z→·]/);
});

describe('粘贴', () => {
  it('说明里带着方括号或花括号，也找得到事件', () => {
    const json = JSON.stringify(life());
    for (const text of [`以下是事件[1]，{me} 是主角：\n${json}`, `${json}\n注：{me} 会换成名字，见 [2]。`, `先看 [说明]。\n[${json}]\n用到 {me}。`]) {
      expect(paste(text).map((item) => item.item?.id)).toEqual(['lantern']);
    }
    expect(paste(`第一件：${json}\n第二件：${JSON.stringify(life({ id: 'ferry' }))}`).map((item) => item.item?.id)).toEqual(['lantern', 'ferry']);
    // 没有粘贴完整时，不拿里面的一小段充数。
    expect(typeof readPaste(json.slice(0, -1), [])).toBe('string');
    expect(typeof readPaste('只有 {me} 和 [1]。', [])).toBe('string');
  });

  it('一件、几件、不写 type、带说明和代码框都能读', () => {
    const { type: _type, ...bare } = life();
    expect(paste(bare)[0]).toMatchObject({ item: life(), issues: [], was: null });
    expect(paste([bare, life({ id: 'other' })]).map((entry) => entry.item?.id)).toEqual(['lantern', 'other']);
    expect(paste(`好的，这是事件：\n\`\`\`json\n${lifeJson(life())}\n\`\`\`\n希望你喜欢。`)[0].item).toEqual(life());
    expect(paste(`这是事件：${JSON.stringify([bare])} 完`)[0].item).toEqual(life());
    for (const text of ['不是 JSON', '{"id": ', '[]']) expect(typeof readPaste(text, [])).toBe('string');
  });

  it('重复的编号换新，同一批里的 next 跟着换，不动已有的事', () => {
    const existing = life({ id: 'later', title: '原有' });
    const [first, later] = paste([life({ options: [leading('later'), option('b')] }), life({ id: 'later', kind: 'chain' })], [life(), existing]);
    expect(first).toMatchObject({ id: 'lantern-2', was: 'lantern', issues: [] });
    expect(later).toMatchObject({ id: 'later-2', was: 'later', issues: [] });
    expect(first.item!.options[0].echo!.next).toBe('later-2');
    // 批内没有的编号，仍指向模组里已有的那件。
    const known = life({ id: 'known', kind: 'chain' });
    expect(paste(life({ options: [leading('known'), option('b')] }), [life(), known])[0].item!.options[0].echo!.next).toBe('known');
    // 特征等其他定义的编号也要让开；新编号不撞上批内的其他编号。
    const ids = paste([life(), life(), life({ id: 'lantern-2' })], [{ type: 'trait', id: 'lantern', name: '灯', desc: '' }]).map((entry) => entry.id);
    expect(ids).toEqual(['lantern-3', 'lantern-4', 'lantern-2']);
  });

  it('每一件的全部问题都用中文列出，不停在第一个', () => {
    const [bad, good] = paste([
      { ...life({ id: 'Bad_Id', from: 600, to: 300, body: '{other}来了。' }), colour: 'red', options: [{ ...option('a', { effects: { renown: 900 } }), label: '' }, { id: 'b' }], when: { all: [{ moon: {} }, { season: { from: 1, to: 13 } }] } },
      life(),
    ]);
    const text = bad.issues.join('\n');
    for (const part of ['id：只能用小写字母', '没有这样的字段：colour', '选项 1 的 effects.renown：不能大于 100', '选项 1 的 label：不能空着', '选项 2 的 past：没有写', 'when.all.0：没有这种条件：moon', 'when.all.1.season.to：不能大于 12', '最小年龄大于最大年龄', '正文里不能用 {other}']) expect(text).toContain(part);
    expect(text).not.toMatch(/Invalid|expected|Too|undefined/);
    expect(bad.item).toBeNull();
    expect(good.issues).toEqual([]);
  });

  it('形状完全不对也只说明问题，不会出错', () => {
    for (const raw of [1, null, 'a', [], { options: 5 }, { options: [null, { echo: 3 }] }, { type: 'rule' }, { kind: 'moment', on: 'toString' }, { when: 3, options: [{ echo: { next: 4 } }] }]) {
      const [entry] = paste([raw]);
      expect(entry.item).toBeNull();
      expect(entry.issues.length).toBeGreaterThan(0);
    }
  });

  it('与有问题的事相连的，也不单独加入', () => {
    const list = paste([life({ options: [leading('later'), option('b')] }), life({ id: 'later', kind: 'chain', options: [option('a')] }), life({ id: 'free' })]);
    expect(list.map((entry) => entry.issues.length > 0)).toEqual([true, true, false]);
    expect(list[0].issues[0]).toContain('相连');
  });
});
