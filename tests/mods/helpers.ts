import { modHash } from '../../src/mods/load';
import type { Definition, Mod, ModDraft } from '../../src/mods/schema';

export type DraftOptions = { definitions?: Definition[]; manifest?: Partial<ModDraft['manifest']> };
export const draft = (id = 'mod-test', { definitions, manifest }: DraftOptions = {}): ModDraft => ({
  format: 'shinobi-mod', formatVersion: 1,
  manifest: {
    id, version: '1.0.0', title: id, summary: '', author: '测试', license: 'CC0', kind: 'addon', engine: { min: '1.0.0', below: '2.0.0' },
    dependencies: [], conflicts: [], loadAfter: [], permissions: [], ...manifest,
  },
  definitions: definitions ?? [{ type: 'override', target: 'provinces:p1', path: 'desc', value: `${id} 改写的描述` }],
});
export const pack = (value: ModDraft): Mod => ({ ...value, contentHash: modHash(value) });
export const text = (value: unknown): string => JSON.stringify(value);
export const rule = (extra: Partial<Extract<Definition, { type: 'rule' }>> = {}): Definition => ({
  type: 'rule', id: 'r1', title: '规则', body: '', trigger: { kind: 'monthly', every: 1, offset: 0 }, subject: 'controlled', when: null,
  chanceBP: 10000, cooldown: 0, maxFirings: 1000, effects: [{ adjust_energy: { amount: 1 } }], choices: null, ...extra,
});
