import { describe, expect, it } from 'vitest';
import { ADDITIONS, creatureId } from '../../src/engine/additions';
import { createContent } from '../../src/engine/registry';
import { createWorld } from '../../src/engine/worldgen';
import { buildContent, finishMod, ModError } from '../../src/mods/load';
import type { Definition } from '../../src/mods/schema';
import { NATIVE, ownThings, scopeOf } from '../../src/mods/things';
import * as lines from '../../src/ui/lines';
import { fitting, withMods, type LoreDef } from '../../src/ui/lore';
import { readTales } from '../../src/ui/pages/tale-draft';
import { draft } from './helpers';

const beast = { type: 'creature', id: 'beast', name: '试兽', desc: '背上长着一丛芦苇。', provinces: ['p2'], might: 5000 };
const cave = { type: 'site', id: 'cave', name: '试窟', desc: '洞口挂着一层水。', provinces: ['p2'], ward: 3000, held: { name: '试碗', desc: '碗里总有半碗水。', capability: 'warding' }, relic: null, realm: { name: '试界', desc: '里面只有回声。', relic: null } };
const page = { type: 'lore', id: 'beast', about: 'creatures:x-beast', title: '试兽', group: '秘境', parts: [{ text: '听说过。' }, { text: '见过。', known: { any: [{ creature: { id: 'x-beast', how: 'met' } }, { artifact: 'a-cave-held' }] } }] };
const scenes = { type: 'lines', id: 'scenes', for: 'scenes', entries: [{ when: { creature: 'x-beast' }, lines: ['芦苇丛自己走过了河。'] }, { when: { ruin: 'u-cave', province: 'p2' }, lines: ['洞口的水往上流。'] }] };
const made = (...definitions: object[]) => finishMod(draft('mod-lake', { definitions: definitions as Definition[] }));
const codeOf = (...definitions: object[]): string | null => {
  try {
    made(...definitions);
    return null;
  } catch (error) {
    if (!(error instanceof ModError)) throw error;
    return error.code;
  }
};

describe('指名新添的东西', () => {
  it('模组的风物志与短句可以指名自己添加的，指别的不收', () => {
    expect(codeOf(beast, cave, page, scenes)).toBeNull();
    expect(codeOf(cave, page)).toBe('MOD_LORE_INVALID');
    expect(codeOf(cave, scenes)).toBe('MOD_LINES_INVALID');
    // 异兽不会去的省。
    expect(codeOf(beast, { ...scenes, entries: [{ when: { creature: 'x-beast', province: 'p1' }, lines: ['芦苇丛自己走过了河。'] }] })).toBe('MOD_LINES_INVALID');
  });

  it('用到时换成世界里的编号', () => {
    const mod = made(beast, cave, page, scenes);
    expect(scopeOf(mod)('creatures', 'x-beast')).toBe('x-mod-lake:beast');
    expect(scopeOf(mod)('creatures', 'x1')).toBe('x1');
    const [entry] = withMods([], [mod]);
    expect(entry.about).toBe('creatures:x-mod-lake:beast');
    expect(entry.parts[1].known).toEqual({ any: [{ creature: { id: 'x-mod-lake:beast', how: 'met' } }, { artifact: 'a-mod-lake:cave-held' }] });
    expect(lines.withMods('scenes', [], [mod]).map((item) => item.when)).toEqual([{ creature: 'x-mod-lake:beast' }, { ruin: 'u-mod-lake:cave', province: 'p2' }]);
    // 编号与世界里的确实对得上。
    const { content } = buildContent([mod]);
    const { world } = createWorld(content, { seed: 'lake', start: 0, scenario: null })!;
    expect(world.creatures.some((item) => item.id === 'x-mod-lake:beast')).toBe(true);
    expect(fitting(world, content, [entry])[0]).toBe(entry);
  });

  it('这个世界没有的东西，篇目不列，等不到的段落略去', () => {
    const content = createContent();
    const { world } = createWorld(content, { seed: 'plain', start: 0, scenario: null })!;
    const about = (id: string): LoreDef => ({ id: 'one', about: `creatures:${id}`, title: '一', group: '秘境', parts: [{ text: '甲。' }] });
    expect(fitting(world, content, [about('x-none'), about('x1')]).map((item) => item.about)).toEqual(['creatures:x1']);
    const parts = [{ text: '甲。' }, { text: '乙。', known: { realm: 'e-none' } }, { text: '丙。', known: { any: [{ realm: 'e-none' }, { realm: 'e1' }] } }, { text: '丁。', known: { all: [{ realm: 'e-none' }, { realm: 'e1' }] } }];
    expect(fitting(world, content, [{ ...about('x1'), parts }])[0].parts).toEqual([{ text: '甲。' }, { text: '丙。', known: { realm: 'e1' } }]);
    // 自带的文物都等得到。
    const relics = NATIVE.artifacts.filter((item) => !item.id.includes('-')).map((item) => ({ text: item.name, known: { artifact: item.id } }));
    expect(fitting(world, content, [{ ...about('x1'), parts: relics }])[0].parts).toHaveLength(8);
  });

  it('编辑器粘贴时认得模组里已有的', () => {
    const { type: _, ...plain } = page;
    expect(readTales('lore', JSON.stringify(plain), [beast, cave] as Definition[]).issues).toEqual([]);
    expect(readTales('lore', JSON.stringify(plain)).issues.length).toBeGreaterThan(0);
  });

  it('内置新添的都能指名', () => {
    for (const item of ADDITIONS.creatures) expect(NATIVE.creatures.some((other) => other.id === creatureId(item.id))).toBe(true);
    expect(ownThings([])).toEqual({ techniques: [], creatures: [], ruins: [], realms: [], artifacts: [] });
  });
});
