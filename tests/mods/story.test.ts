import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createWorld } from '../../src/engine/worldgen';
import { runMonth } from '../../src/engine/month';
import { Sim } from '../../src/engine/sim';
import { execute } from '../../src/engine/commands';
import { problems, totalCoins } from '../../src/engine/invariants';
import { begin } from '../../src/engine/systems/story';
import type { StoryDef } from '../../src/engine/story';
import { worldSchema } from '../../src/store/schema';
import { buildContent, finishMod, ModError, parseMod } from '../../src/mods/load';
import type { StoryDraft } from '../../src/mods/schema';
import { eventText, Names, plain } from '../../src/ui/text';
import { readTales } from '../../src/ui/pages/tale-draft';
import { draft, pack, text } from './helpers';

const story = (extra: Partial<StoryDraft> = {}): StoryDraft => ({
  type: 'story', id: 'lamp', title: '一盏灯', opening: { from: 84, to: 9999, chance: 10000 },
  roles: { zhu: { cast: 'neighbour', gone: 'dark' }, an: { cast: 'neighbour', gone: 'dark' } }, first: 'ask',
  steps: {
    ask: { kind: 'choice', text: '{zhu}提着灯，说{an}还没有回来。', options: [
      { id: 'look', label: '一起去找', past: '{me}陪{zhu}去找{an}。', effects: { theirs: { trust: 500 } }, with: 'zhu', next: 'found' },
      { id: 'stay', label: '劝人先等', past: '{me}劝{zhu}再等一夜。', next: 'dark' },
    ] },
    found: { kind: 'end', title: '找到了', text: '{me}和{zhu}在桥下找到了{an}。' },
    dark: { kind: 'end', title: '灯灭了', text: '那一夜的灯，{me}没有等到人来取。' },
  }, ...extra,
});
const made = (item: StoryDraft, manifest = {}) => pack(draft('mod-lamp', { definitions: [item], manifest: { permissions: ['change-life'], engine: { min: '1.4.0', below: '2.0.0' }, ...manifest } }));
const codeOf = (item: StoryDraft, manifest = {}): string | null => {
  try {
    parseMod(text(made(item, manifest)));
    return null;
  } catch (error) {
    if (!(error instanceof ModError)) throw error;
    return error.code;
  }
};

describe('模组的连环故事', () => {
  it('写得对的可以通过，要声明权限和引擎版本', () => {
    expect(codeOf(story())).toBeNull();
    expect(codeOf(story(), { permissions: [] })).toBe('MOD_PERMISSION_MISSING');
    expect(codeOf(story(), { engine: { min: '1.3.0', below: '2.0.0' } })).toBe('MOD_ENGINE_INCOMPATIBLE');
    const { manifest } = finishMod(draft('mod-lamp', { definitions: [story()] }));
    expect(manifest).toMatchObject({ permissions: ['change-life'], engine: { min: '1.4.0', below: '2.0.0' } });
  });

  it('走不通的故事拒绝，内置的故事都能放进模组', () => {
    expect(codeOf(story({ first: 'none' }))).toBe('MOD_STORY_INVALID');
    const { dark: _dark, ...rest } = story().steps;
    expect(codeOf(story({ steps: rest }))).toBe('MOD_STORY_INVALID');
    expect(codeOf(story({ opening: { from: 84, to: 9999, chance: 10, when: { has_trait: { trait: 'mod-other:x' } } } }))).not.toBeNull();
    for (const id of ['late-letter', 'borrowed-blade']) expect(codeOf({ type: 'story', ...(JSON.parse(readFileSync(`content/stories/${id}.json`, 'utf8')) as StoryDef) } as StoryDraft)).toBeNull();
  });

  it('步骤多得离谱的文件很快就拒绝，不会卡住或撑破调用栈', () => {
    const last = 11_000;
    const steps = Object.fromEntries(Array.from({ length: last + 1 }, (_, index) => [`s${index}`, index === last
      ? { kind: 'end', title: '完', text: '完' }
      : { kind: 'wait', text: '等', months: 1, then: { past: '等', next: `s${index + 1}` } }])) as StoryDraft['steps'];
    const began = performance.now();
    expect(codeOf(story({ roles: {}, first: 's0', steps }))).toBe('MOD_STORY_INVALID');
    expect(performance.now() - began).toBeLessThan(2000);
  });

  it('文件里键的次序不影响世界与编年史', () => {
    const { zhu, an } = story().roles;
    const [one, two] = [story(), story({ roles: { an, zhu } })].map((item) => buildContent([parseMod(text(made(item)))]).content);
    expect(two.hash).toBe(one.hash);
    expect(Object.keys(two.stories[0].roles)).toEqual(Object.keys(one.stories[0].roles));
  });

  it('在世界里能开始、选择、走到结局，存档与文字都认得它', () => {
    const { content } = buildContent([parseMod(text(made(story())))]);
    const { world } = createWorld(content, { seed: 'mod-story', start: 0, scenario: null })!;
    const sim = new Sim(world, content);
    const [me, zhu, an] = sim.living.filter((person) => sim.age(person) >= 240);
    world.player.id = me.id;
    const coins = totalCoins(world);
    begin(sim, content.stories[0], me, { an: an.id, zhu: zhu.id });
    expect(problems(world, content)).toEqual([]);
    expect(worldSchema.safeParse(world).success).toBe(true);
    const result = execute(world, content, { type: 'storyChoice', step: 'ask', option: 'look' });
    if (!result.ok) throw new Error(result.code);
    const names = new Names(result.world, content);
    const said = result.events.map((event) => plain(result.world, eventText(names, event)));
    expect(said).toContain(`${me.name}陪${zhu.name}去找${an.name}。`);
    expect(said).toContain(`${me.name}和${zhu.name}在桥下找到了${an.name}。`);
    expect(result.world.told).toEqual([{ story: 'mod-lamp:lamp', person: me.id, month: world.month, end: 'found' }]);
    expect(totalCoins(result.world)).toBe(coins);
    runMonth(new Sim(result.world, content));
    expect(problems(result.world, content)).toEqual([]);
  });

  it('没有故事的组合不改变内容', () => {
    expect(buildContent([]).content.stories).toEqual([]);
  });

  it('编辑器粘贴时一次列出全部问题', () => {
    const { type: _type, ...raw } = story();
    expect(readTales('story', `这是故事：\n${JSON.stringify(raw)}`)).toEqual({ items: [story()], issues: [] });
    expect(readTales('story', '不是').items).toEqual([]);
    expect(readTales('story', JSON.stringify({ ...raw, first: 'none', roles: {} })).issues.length).toBeGreaterThan(2);
    expect(readTales('story', '{"id":"x"}').issues.join('')).not.toMatch(/invalid|expected/iu);
    expect(readTales('story', JSON.stringify([raw, raw])).issues).toEqual(['第 2 个，编号 lamp 重复了']);
  });
});
