import { describe, expect, it } from 'vitest';
import { ERRANDS, allErrands, errandDef } from '../../src/engine/errand';
import { createContent } from '../../src/engine/registry';
import type { ErrandDraft } from '../../src/mods/errand';
import { buildContent, finishMod, ModError } from '../../src/mods/load';
import { trialBuild } from '../../src/mods/trial';
import { readTales } from '../../src/ui/pages/tale-draft';
import { draft } from './helpers';

const errand = (extra: Partial<ErrandDraft> = {}): ErrandDraft => ({
  type: 'errand', id: 'net', title: '补网', task: '把{place}的渔网补好', why: ['{town}的网破了一个大洞。'], where: 'home', skill: 'craft', need: 40, odds: 7000, months: 1, reward: 2,
  done: { text: '{me}补好了网。', effects: { xp: 30 } }, failed: { text: '{me}把网补得更糟了。', effects: {} }, ...extra,
});
const codeOf = (item: ErrandDraft): string | null => {
  try {
    finishMod(draft('mod-errand', { definitions: [item] }));
    return null;
  } catch (error) {
    if (!(error instanceof ModError)) throw error;
    return error.code;
  }
};

describe('模组的差事', () => {
  it('内置的每一件都能写进模组', () => {
    for (const item of ERRANDS) expect(codeOf({ type: 'errand', ...item } as ErrandDraft), item.id).toBeNull();
  });

  it('权限与最低引擎版本自动补齐，编号加上模组名', () => {
    const plain = finishMod(draft('mod-errand', { definitions: [errand()] }));
    expect(plain.manifest).toMatchObject({ permissions: ['change-life'], engine: { min: '1.6.0' } });
    const stock = finishMod(draft('mod-errand', { definitions: [errand({ done: { text: '{me}补好了网。', effects: { food: 3 } } })] }));
    expect(stock.manifest.permissions).toEqual(expect.arrayContaining(['change-life', 'change-stock']));
    const { content } = buildContent([plain]);
    expect(allErrands(content)).toHaveLength(ERRANDS.length + 1);
    expect(errandDef(content, 'mod-errand:net')?.title).toBe('补网');
    expect(() => trialBuild(content)).not.toThrow();
    expect(content.hash).not.toBe(createContent().hash);
  });

  it('文字槽位、白写的长进、倒挂的名声都不收', () => {
    expect(codeOf(errand({ title: '补{me}' }))).toBe('MOD_ERRAND_INVALID');
    expect(codeOf(errand({ done: { text: '网补好了。', effects: {} } }))).toBe('MOD_ERRAND_INVALID');
    expect(codeOf(errand({ skill: null, need: 0 }))).toBe('MOD_ERRAND_INVALID');
    expect(codeOf(errand({ failed: { text: '{me}没补好。', effects: { renown: 20 } } }))).toBe('MOD_ERRAND_INVALID');
    expect(codeOf(errand({ where: 'near', task: '把渔网补好' }))).toBe('MOD_ERRAND_INVALID');
    expect(codeOf(errand({ where: 'p99' as never }))).not.toBeNull();
  });

  it('编辑器可以粘贴一组', () => {
    const { type: _type, ...raw } = errand();
    expect(readTales('errand', JSON.stringify([raw, { ...raw, id: 'two' }])).items).toHaveLength(2);
    expect(JSON.stringify(readTales('errand', JSON.stringify([{ ...raw, title: '补{me}' }])))).toContain('不能用');
  });
});
