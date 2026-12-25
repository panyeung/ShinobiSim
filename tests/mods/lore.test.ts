import { describe, expect, it } from 'vitest';
import { LORE_DATA } from '../../src/content/lore';
import type { LoreDraft } from '../../src/mods/lore';
import { buildContent, finishMod, ModError } from '../../src/mods/load';
import { createContent } from '../../src/engine/registry';
import { withMods, WORDS } from '../../src/ui/lore';
import { readTales } from '../../src/ui/pages/tale-draft';
import { draft } from './helpers';

const entry = (extra: Partial<LoreDraft> = {}): LoreDraft => ({
  type: 'lore', id: 'ferry', about: 'provinces:p4', title: '渡口', group: '地理',
  parts: [{ text: '渡口有三条船，最旧的一条不收钱。' }, { text: '撑船的人只在雾天唱歌。', known: { visited: 'p4' } }], ...extra,
});
const codeOf = (item: LoreDraft): string | null => {
  try {
    finishMod(draft('mod-lore', { definitions: [item] }));
    return null;
  } catch (error) {
    if (!(error instanceof ModError)) throw error;
    return error.code;
  }
};

describe('模组的风物志', () => {
  it('内置的条目和每一种条件都能写进模组', () => {
    for (const item of LORE_DATA) expect(codeOf({ type: 'lore', ...item } as LoreDraft), item.id).toBeNull();
    for (const [word, spec] of Object.entries(WORDS)) expect(codeOf(entry({ parts: [{ text: '开头。' }, { text: '后来。', known: { [word]: spec.example } as never }] })), word).toBeNull();
  });

  it('指错东西、归错类、全都藏起来的不收', () => {
    expect(codeOf(entry({ about: 'provinces:p99' }))).toBe('MOD_LORE_INVALID');
    expect(codeOf(entry({ about: 'constructor:p1' }))).toBe('MOD_LORE_INVALID');
    expect(codeOf(entry({ group: '秘境' }))).toBe('MOD_LORE_INVALID');
    expect(codeOf(entry({ parts: [{ text: '后来。', known: { age: 40 } }] }))).toBe('MOD_LORE_INVALID');
    expect(codeOf(entry({ parts: [{ text: '开头。', known: { visited: 'p99' } }] }))).not.toBeNull();
  });

  it('换掉内置的同一篇，其余照旧；世界内容不变，也不要权限', () => {
    const mod = finishMod(draft('mod-lore', { definitions: [entry(), entry({ id: 'song', about: null, title: '船歌', group: '风俗' })] }));
    expect(mod.manifest).toMatchObject({ permissions: [], engine: { min: '1.4.0' } });
    const all = withMods(LORE_DATA, [mod]);
    expect(all).toHaveLength(LORE_DATA.length + (LORE_DATA.some((item) => item.about === 'provinces:p4') ? 1 : 2));
    expect(all.find((item) => item.about === 'provinces:p4')).toMatchObject({ id: 'mod-lore:ferry', title: '渡口' });
    expect(withMods(LORE_DATA, [])).toBe(LORE_DATA);
    expect(buildContent([mod]).content.provinces).toEqual(createContent().provinces);
  });

  it('编辑器可以一次粘贴一组，错处用中文说明', () => {
    const { type: _type, ...raw } = entry();
    expect(readTales('lore', JSON.stringify([raw, { ...raw, id: 'two' }])).items).toHaveLength(2);
    const { issues } = readTales('lore', JSON.stringify({ ...raw, parts: [{ text: 5, known: { visited: 'p99' } }] }));
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.join('')).not.toMatch(/invalid|expected/iu);
  });
});
