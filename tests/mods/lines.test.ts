import { describe, expect, it } from 'vitest';
import { SCENE_DATA } from '../../src/content/scenes';
import { TALK_DATA } from '../../src/content/talk';
import { createContent } from '../../src/engine/registry';
import type { LinesDraft } from '../../src/mods/lines';
import { buildContent, finishMod, ModError } from '../../src/mods/load';
import { choose, withMods, type LineEntry } from '../../src/ui/lines';
import { placeTales, readTales } from '../../src/ui/pages/tale-draft';
import { mergeLinesIntoPack } from '../../tools/content-add';
import { readPack } from '../../tools/packs';
import { draft } from './helpers';

const set = (extra: Partial<LinesDraft> = {}): LinesDraft => ({ type: 'lines', id: 'talk', for: 'talk', entries: [{ when: { province: 'p7' }, lines: ['井绳又短了一截，你看见没有？', '{you}，这几天别去北边。'] }], ...extra });
const codeOf = (item: LinesDraft): string | null => {
  try {
    finishMod(draft('mod-lines', { definitions: [item] }));
    return null;
  } catch (error) {
    if (!(error instanceof ModError)) throw error;
    return error.code;
  }
};

describe('模组的短句', () => {
  it('在编辑器里修改时换了编号，旧的不留；撞上别的编号就换掉那一个', () => {
    const [a, b] = [set({ id: 'a' }), set({ id: 'b' })];
    const ids = (items: LinesDraft[], editing: LinesDraft | null): string[] => placeTales([a, b], items, editing).map((item) => (item as LinesDraft).id);
    expect(ids([set({ id: 'c' })], a)).toEqual(['c', 'b']);
    expect(ids([set({ id: 'b' })], a)).toEqual(['b']);
    expect(ids([set({ id: 'a' }), set({ id: 'c' })], a)).toEqual(['a', 'b', 'c']);
    expect(ids([set({ id: 'c' })], null)).toEqual(['a', 'b', 'c']);
    expect(placeTales([a, b], [set({ id: 'b' })], null)[0]).toBe(a);
  });

  it('内置的句子都能写进模组', () => {
    for (const [kind, data] of [['talk', TALK_DATA], ['scenes', SCENE_DATA]] as const) expect(codeOf(set({ for: kind, entries: data as LinesDraft['entries'] })), kind).toBeNull();
  });

  it('条件写错、槽位不对、空句子不收', () => {
    expect(codeOf(set({ entries: [{ when: { mood: 'happy' }, lines: ['今天不错。'] }] }))).toBe('MOD_LINES_INVALID');
    expect(codeOf(set({ entries: [{ when: { weather: 'rain' }, lines: ['今天不错。'] }] }))).toBe('MOD_LINES_INVALID');
    expect(codeOf(set({ entries: [{ when: { constructor: true }, lines: ['今天不错。'] }] }))).not.toBeNull();
    expect(codeOf(set({ entries: [{ when: {}, lines: ['{other}来过。'] }] }))).toBe('MOD_LINES_INVALID');
    expect(codeOf(set({ for: 'scenes', entries: [{ when: {}, lines: ['{you}站在井边。'] }] }))).toBe('MOD_LINES_INVALID');
    expect(codeOf(set({ entries: [{ when: {}, lines: ['  '] }] }))).toBe('MOD_LINES_INVALID');
  });

  it('与内置的混在一起挑选；世界内容不变，也不要权限', () => {
    const mods = [finishMod(draft('mod-lines', { definitions: [set({ entries: [{ when: { province: 'p7', season: 'winter', age: 'elder' }, lines: ['沙子也会结冰。'] }] })] }))];
    expect(mods[0].manifest).toMatchObject({ permissions: [], engine: { min: '1.4.0' } });
    const all = withMods('talk', TALK_DATA, mods);
    expect(all).toHaveLength(TALK_DATA.length + 1);
    expect(withMods('talk', TALK_DATA, mods)).toBe(all);
    expect(withMods('scenes', SCENE_DATA, mods)).toBe(SCENE_DATA);
    const facts = { relation: [], province: ['p7'], season: ['winter'], age: ['elder'] };
    const heard = Array.from({ length: 24 }, (_, month) => choose('talk', all, facts, 's', month, 1)?.line);
    expect(heard).toContain('沙子也会结冰。');
    expect(buildContent(mods).content.hash).not.toBe('');
    expect(buildContent(mods).content.provinces).toEqual(createContent().provinces);
  });

  it('编辑器和剧本包都收，错处用中文说明', () => {
    const { type: _type, ...raw } = set();
    expect(readTales('lines', JSON.stringify(raw))).toMatchObject({ issues: [], items: [{ id: 'talk' }] });
    expect(readTales('lines', JSON.stringify({ ...raw, for: 'songs', entries: [{ when: {}, lines: [5] }] })).issues.join('')).not.toMatch(/invalid|expected/iu);
    const pack = { manifest: { id: 'mod-a', version: '1.0.0', title: '井', summary: '一口井。', kind: 'addon' }, definitions: undefined as unknown };
    const { count, bad } = mergeLinesIntoPack(pack, 'talk', [{ when: { province: 'p7' }, lines: ['井绳又短了一截，你看见没有？', '他走了。'] }]);
    expect([count, bad.length]).toEqual([1, 1]);
    const said: string[] = [];
    expect(readPack('content/packs/mod-a.json', pack, (level, _file, at, message) => said.push(`${level} ${at} ${message}`))).not.toBeNull();
    // 一个条件写满十六句，多出来的另起一组，整包照样合格；再收一次不会重复。
    const many = [{ when: { province: 'p7' }, lines: Array.from({ length: 20 }, (_, index) => `井边第${'一二三四五六七八九十'[index % 10]}块${index < 10 ? '青' : '白'}石头松了，当心。`) }];
    expect(mergeLinesIntoPack(pack, 'talk', many).count).toBe(20);
    expect(mergeLinesIntoPack(pack, 'talk', many).count).toBe(0);
    expect((pack.definitions as LinesDraft[]).map((item) => [item.id, item.entries[0].lines.length])).toEqual([['talk', 16], ['talk-2', 5]]);
    expect(readPack('content/packs/mod-a.json', pack, (level, _file, at, message) => said.push(`${level} ${at} ${message}`))).not.toBeNull();
    (pack.definitions as LinesDraft[])[0].entries.push({ when: { season: 'winter', month: 1 }, lines: ['冷。'] } as LineEntry);
    expect(readPack('content/packs/mod-a.json', pack, (level, _file, at, message) => said.push(`${level} ${at} ${message}`))).toBeNull();
    expect(said.join('\n')).toContain('短句 talk');
  });
});
