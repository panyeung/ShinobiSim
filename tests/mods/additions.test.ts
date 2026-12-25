import { describe, expect, it } from 'vitest';
import { ADDITIONS } from '../../src/engine/additions';
import { addIssues, energyFloor, strength, strengthCap } from '../../src/mods/additions';
import { BASE } from '../../src/engine/content';
import { buildContent } from '../../src/mods/build';
import { finishMod, parseMod } from '../../src/mods/load';
import type { Definition, ModDraft } from '../../src/mods/schema';
import { nameClashes } from '../../tools/additions';
import { placeTales, readTales } from '../../src/ui/pages/tale-draft';

const technique = { type: 'technique', id: 'sweep', name: '试招', desc: '先退一步再上前。', skill: 'taijutsu', minXp: 100, energy: 40, hit: 0, power: 30, distances: [0], area: 'arm', clan: null } as const;
const creature = { type: 'creature', id: 'beast', name: '试兽', desc: '背上长着一丛芦苇。', provinces: ['p2'], might: 5000 } as const;
const site = { type: 'site', id: 'cave', name: '试窟', desc: '洞口挂着一层水。', provinces: ['p2'], ward: 3000, held: { name: '试碗', desc: '碗里总有半碗水。', capability: 'warding' }, relic: null, realm: { name: '试界', desc: '里面只有回声。', relic: null } } as const;
const draft = (definitions: readonly unknown[], manifest: Partial<ModDraft['manifest']> = {}): ModDraft => ({
  format: 'shinobi-mod', formatVersion: 1,
  manifest: { id: 'mod-things', version: '1.0.0', title: '试包', summary: '', author: '某人', license: 'CC-BY-4.0', kind: 'addon', engine: { min: '1.7.0', below: '2.0.0' }, dependencies: [], conflicts: [], loadAfter: [], permissions: ['add-things'], ...manifest },
  definitions: structuredClone(definitions) as Definition[],
}) as ModDraft;
const load = (value: ModDraft) => parseMod(JSON.stringify(finishMod(value)));

describe('模组添加招式、异兽与秘境', () => {
  it('编号带上模组名，不会与别的相撞', () => {
    const { content } = buildContent([load(draft([technique, creature, site]))]);
    expect(content.get('techniques', 't-mod-things:sweep').name).toBe('试招');
    expect(content.get('creatures', 'x-mod-things:beast').might).toBe(5000);
    expect(content.get('ruins', 'u-mod-things:cave')).toMatchObject({ realm: 'e-mod-things:cave', held: 'a-mod-things:cave-held', relic: null });
    expect(content.get('realms', 'e-mod-things:cave').ruin).toBe('u-mod-things:cave');
  });
  it('没有声明权限或引擎太旧都不收，工具会自己填好', () => {
    const raw = (value: ModDraft): string => JSON.stringify({ ...finishMod(draft([technique])), ...value });
    expect(() => parseMod(raw(draft([technique], { permissions: [] })))).toThrow();
    expect(() => parseMod(raw(draft([technique], { engine: { min: '1.6.0', below: '2.0.0' } })))).toThrow();
  });
  it('太厉害、太省力和重名都会被指出', () => {
    expect(addIssues({ ...technique, distances: [0], power: 60 }).map((item) => item.at)).toContain('power');
    expect(addIssues({ ...technique, distances: [0], energy: 10 }).map((item) => item.at)).toContain('energy');
    expect(() => buildContent([load(draft([technique, { ...technique, id: 'other' }]))])).toThrow('重名');
    expect(nameClashes({ techniques: [{ ...technique, distances: [0], name: '直击' }], creatures: [], sites: [] })).toHaveLength(1);
    expect(nameClashes(ADDITIONS)).toEqual([]);
  });
  it('自带的招式也守同样的分寸', () => {
    for (const item of BASE.techniques) {
      expect(strength(item), item.name).toBeLessThanOrEqual(strengthCap(item));
      expect(item.energy, item.name).toBeGreaterThanOrEqual(energyFloor(item));
    }
  });
  it('编辑器可以粘贴，也报出问题', () => {
    const { type: _, ...plain } = site;
    const { items, issues } = readTales('site', JSON.stringify([plain]));
    expect(issues).toEqual([]);
    expect(placeTales([], items, null)).toEqual([site]);
    expect(readTales('technique', JSON.stringify({ ...technique, power: 90 })).issues.join()).toContain('太厉害');
  });
});
