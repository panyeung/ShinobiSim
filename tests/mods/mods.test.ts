import { describe, expect, it } from 'vitest';
import { BASE } from '../../src/engine/content';
import { createWorld } from '../../src/engine/worldgen';
import { runMonth } from '../../src/engine/month';
import { Sim } from '../../src/engine/sim';
import { problems } from '../../src/engine/invariants';
import { execute } from '../../src/engine/commands';
import { buildContent, conversionGaps, finishMod, ModError, orderMods, parseMod, usedPermissions } from '../../src/mods/load';
import { trialBuild, trialRun } from '../../src/mods/trial';
import type { Definition, ModDraft } from '../../src/mods/schema';
import { draft, pack, rule, text, type DraftOptions } from './helpers';

const codeOf = (work: () => unknown): string | null => {
  try {
    work();
    return null;
  } catch (error) {
    if (!(error instanceof ModError)) throw error;
    return error.code;
  }
};
const parseCode = (options: DraftOptions): string | null => codeOf(() => parseMod(text(pack(draft('mod-test', options)))));

describe('读取模组', () => {
  it('正常模组可以往返', () => {
    const mod = pack(draft());
    expect(parseMod(text(mod))).toEqual(mod);
    expect(parseMod(JSON.stringify(mod, null, 2))).toEqual(mod);
  });

  it('恶意与损坏输入得到各自的错误码', () => {
    const good = text(pack(draft()));
    expect(codeOf(() => parseMod(new Uint8Array(1_048_577)))).toBe('MOD_TOO_LARGE');
    expect(codeOf(() => parseMod(new Uint8Array([0xff, 0xfe, 0x7b])))).toBe('MOD_INVALID_ENCODING');
    expect(codeOf(() => parseMod('{"a":'))).toBe('MOD_INVALID_JSON');
    expect(codeOf(() => parseMod('['.repeat(50) + ']'.repeat(50)))).toBe('MOD_INVALID_JSON');
    expect(codeOf(() => parseMod(good.replace('{', '{"__proto__":{},')))).toBe('MOD_FORBIDDEN_KEY');
    expect(codeOf(() => parseMod(good.replace('{', '{"__pr\\u006fto__":{},')))).toBe('MOD_FORBIDDEN_KEY');
    expect(codeOf(() => parseMod(good.replace('{', '{"format":"x",')))).toBe('MOD_FORBIDDEN_KEY');
    expect(codeOf(() => parseMod('null'))).toBe('MOD_INVALID_SCHEMA');
    expect(codeOf(() => parseMod(good.replace('{', '{"extra":1,')))).toBe('MOD_INVALID_SCHEMA');
    expect(codeOf(() => parseMod(good.replace('测试', '别人')))).toBe('MOD_HASH_MISMATCH');
    expect(Object.prototype).not.toHaveProperty('polluted');
  });

  it('任意截断或改动单个字符都不会产生 ModError 以外的异常', () => {
    const good = text(pack(draft('mod-test', { definitions: [rule()], manifest: { permissions: ['change-health'] } })));
    for (let i = 0; i < good.length; i += 1) {
      expect(codeOf(() => parseMod(good.slice(0, i)))).not.toBeNull();
      expect(codeOf(() => parseMod(`${good.slice(0, i)}"${good.slice(i + 1)}`)), `位置 ${i}`).not.toBe(good[i] === '"' ? undefined : null);
    }
  });

  it('文字里的双向控制符与控制字符被拒绝', () => {
    expect(parseCode({ manifest: { title: 'a\u202eb' } })).toBe('MOD_INVALID_TEXT');
    expect(parseCode({ manifest: { summary: 'a\u0007b' } })).toBe('MOD_INVALID_TEXT');
    expect(parseCode({ manifest: { summary: 'e\u0301' } })).toBe('MOD_INVALID_TEXT');
    expect(parseCode({ manifest: { summary: '第一行\n第二行' } })).toBeNull();
  });

  it('只允许修改白名单字段，且数值有范围', () => {
    const over = (target: string, path: string, value: number | string | number[]): string | null => parseCode({ definitions: [{ type: 'override', target, path, value }] });
    expect(over('rules:rules', 'birthBP', 500)).toBeNull();
    expect(over('rules:rules', 'birthBP', 99999)).toBe('MOD_VALUE_OUT_OF_RANGE');
    expect(over('rules:rules', 'id', 'x')).toBe('MOD_OVERRIDE_FORBIDDEN');
    expect(over('settlements:s1', 'coins', 5)).toBe('MOD_OVERRIDE_FORBIDDEN');
    expect(over('settlements:s1', 'population', 5)).toBe('MOD_OVERRIDE_FORBIDDEN');
    expect(over('settlements:s9', 'food', 5)).toBe('MOD_OVERRIDE_FORBIDDEN');
    expect(over('constructor:x1', 'name', 'x')).toBe('MOD_OVERRIDE_FORBIDDEN');
    expect(over('techniques:t01', 'distances', [0, 0])).toBe('MOD_VALUE_OUT_OF_RANGE');
    expect(over('techniques:t01', 'skill', 'medicine')).toBe('MOD_VALUE_OUT_OF_RANGE');
    expect(over('provinces:p1', 'name', '   ')).toBe('MOD_VALUE_OUT_OF_RANGE');
    expect(over('artifacts:a1', 'band', '300')).toBe('MOD_VALUE_OUT_OF_RANGE');
  });

  it('规则结构与权限检查', () => {
    const permissions = ['change-health'] as const;
    const check = (item: Definition, extra: ModDraft['manifest']['permissions'] = [...permissions]): string | null => parseCode({ definitions: [item], manifest: { permissions: extra } });
    expect(check(rule())).toBeNull();
    expect(check(rule(), [])).toBe('MOD_PERMISSION_MISSING');
    expect(check(rule({ subject: 'event_character' }))).toBe('MOD_RULE_INVALID');
    expect(check(rule({ subject: 'each_living', trigger: { kind: 'event', event: 'death' } }))).toBe('MOD_RULE_INVALID');
    expect(check(rule({ subject: 'world' }))).toBe('MOD_RULE_INVALID');
    expect(check(rule({ effects: null }))).toBe('MOD_RULE_INVALID');
    expect(check(rule({ effects: null, choices: [{ id: 'a', label: '甲', weight: 1, effects: [{ adjust_energy: { amount: 1 } }] }, { id: 'b', label: '乙', weight: 1, effects: [{ adjust_energy: { amount: 1 } }] }] }))).toBe('MOD_RULE_INVALID');
    expect(check(rule({ trigger: { kind: 'monthly', every: 2, offset: 2 } }))).toBe('MOD_RULE_INVALID');
    expect(check(rule({ chanceBP: 0 }))).toBe('MOD_INVALID_SCHEMA');
    expect(check(rule({ when: { in_clan: { clan: 'c9' } } }))).toBe('MOD_INVALID_REFERENCE');
    expect(check(rule({ when: { has_trait: { trait: 'mod-other:x' } } }))).toBe('MOD_INVALID_REFERENCE');
    expect(check(rule({ when: { not: { not: { not: { not: { holds_office: {} } } } } } }))).toBe('MOD_RULE_INVALID');
    expect(check(rule({ effects: [{ add_counter: { counter: 'mod-other:x', amount: 1 } }] }), ['change-counter'])).toBe('MOD_INVALID_REFERENCE');
    expect(usedPermissions([rule()])).toEqual(['change-health']);
  });

  it('引擎版本不符与自引用', () => {
    expect(parseCode({ manifest: { engine: { min: '2.0.0', below: '3.0.0' } } })).toBe('MOD_ENGINE_INCOMPATIBLE');
    expect(parseCode({ manifest: { loadAfter: ['mod-test'] } })).toBe('MOD_INVALID_REFERENCE');
  });
});

describe('组合模组', () => {
  const need = (id: string, min = '1.0.0') => ({ id, min, below: '2.0.0' });
  const mod = (id: string, manifest: DraftOptions['manifest'] = {}, definitions?: Definition[]) => pack(draft(id, { manifest, definitions: definitions ?? [{ type: 'override', target: 'provinces:p1', path: 'desc', value: id }] }));
  const free = (id: string, target: string, manifest: DraftOptions['manifest'] = {}) => mod(id, manifest, [{ type: 'override', target, path: 'desc', value: id }]);

  it('顺序与勾选顺序无关：依赖在前，同级按编号', () => {
    const mods = [free('mod-a', 'provinces:p1', { dependencies: [need('mod-z')] }), free('mod-z', 'provinces:p2'), free('mod-m', 'provinces:p3')];
    const order = ['mod-m', 'mod-z', 'mod-a'];
    expect(orderMods(mods).map((item) => item.manifest.id)).toEqual(order);
    expect(orderMods([...mods].reverse()).map((item) => item.manifest.id)).toEqual(order);
    expect(buildContent(mods).content.hash).toBe(buildContent([...mods].reverse()).content.hash);
  });

  it('组合错误码', () => {
    expect(codeOf(() => orderMods([mod('mod-a'), mod('mod-a', { version: '1.1.0' })]))).toBe('MOD_DUPLICATE_ID');
    expect(codeOf(() => orderMods([mod('mod-a', { dependencies: [need('mod-b')] })]))).toBe('MOD_DEPENDENCY_MISSING');
    expect(codeOf(() => orderMods([mod('mod-a', { dependencies: [need('mod-b', '1.5.0')] }), mod('mod-b')]))).toBe('MOD_DEPENDENCY_MISSING');
    expect(codeOf(() => orderMods([mod('mod-a', { conflicts: ['mod-b'] }), mod('mod-b')]))).toBe('MOD_CONFLICT');
    expect(codeOf(() => orderMods([mod('mod-a', { loadAfter: ['mod-b'] }), mod('mod-b', { loadAfter: ['mod-a'] })]))).toBe('MOD_DEPENDENCY_CYCLE');
    expect(codeOf(() => orderMods(Array.from({ length: 17 }, (_, i) => mod(`mod-n${i}`))))).toBe('MOD_SET_LIMIT');
    expect(codeOf(() => buildContent([mod('mod-a'), mod('mod-b')]))).toBe('MOD_OVERRIDE_CONFLICT');
    expect(codeOf(() => buildContent([mod('mod-a', {}, [{ type: 'override', target: 'provinces:p1', path: 'name', value: BASE.provinces[1].name }])]))).toBe('MOD_CONTENT_INVALID');
    expect(codeOf(() => buildContent([mod('mod-a', { kind: 'total_conversion' })]))).toBe('MOD_CONVERSION_INCOMPLETE');
  });

  it('声明先后之后，后者覆盖前者，且不改动基础内容', () => {
    const { content, changes } = buildContent([mod('mod-a', { loadAfter: ['mod-b'] }), mod('mod-b')]);
    expect(content.get('provinces', 'p1').desc).toBe('mod-a');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ from: BASE.provinces[0].desc, to: 'mod-a', mod: 'mod-a' });
    expect(BASE.provinces[0].desc).not.toBe('mod-a');
  });

  it('完整的总转换可以生成并推进', () => {
    const names = conversionGaps([]).map((target, index): Definition => ({ type: 'override', target, path: 'name', value: `转换${index}` }));
    const { content } = buildContent([mod('mod-total', { kind: 'total_conversion' }, names)]);
    expect(content.get('provinces', 'p1').name).toMatch(/^转换/);
    trialBuild(content);
  });
});

describe('规则在世界中的表现', () => {
  const play = (definitions: Definition[], months: number, seed = 'rule') => {
    const mod = finishMod(draft('mod-test', { definitions }));
    const { content } = buildContent([mod]);
    const scenario = content.scenarios[0]?.id ?? null;
    const { world } = createWorld(content, { seed, start: 0, scenario })!;
    const events = [];
    for (let i = 0; i < months; i += 1) {
      const sim = new Sim(world, content);
      runMonth(sim);
      events.push(...sim.events);
      expect(problems(world, content)).toEqual([]);
    }
    return { world, content, events };
  };

  it('冷却与次数上限生效，计数器累加', () => {
    const { world, events } = play([rule({ subject: 'world', cooldown: 3, maxFirings: 4, effects: [{ add_counter: { counter: 'mod-test:tide', amount: 2 } }] })], 24);
    expect(world.counters['mod-test:tide']).toBe(8);
    expect(events.filter((event) => event.type === 'rule_fired')).toHaveLength(4);
  });

  it('大额扣减也不会让生命或存量变成负数', () => {
    const { world } = play([
      rule({ subject: 'each_living', effects: [{ adjust_vitality: { amount: -200 } }] }),
      rule({ id: 'r2', subject: 'world', effects: [{ adjust_stock: { resource: 'food', amount: -20, settlement: 's1' } }] }),
    ], 12);
    expect(world.people.every((person) => person.vitality >= 0)).toBe(true);
  });

  it('选项事件等待玩家决定', () => {
    const choices = [{ id: 'yes', label: '接受', weight: 1, effects: [{ grant_skill_xp: { skill: 'genjutsu' as const, amount: 100 } }] }, { id: 'no', label: '拒绝', weight: 1, effects: [] }];
    const { world, content } = play([rule({ effects: null, choices, maxFirings: 1 })], 1);
    expect(world.pending).toHaveLength(1);
    const before = world.people[world.player.id!].skills.genjutsu;
    const result = execute(world, content, { type: 'ruleChoice', choice: world.pending[0].id, option: 'yes' });
    if (!result.ok) throw new Error(result.code);
    expect(result.world.pending).toHaveLength(0);
    expect(result.world.people[world.player.id!].skills.genjutsu).toBeGreaterThan(before);
  });

  it('剧本目标只记录一次', () => {
    const { world } = play([{ type: 'scenario', id: 's1', title: '剧本', intro: '', seed: null, start: 0, clan: null, objectives: [{ id: 'o1', label: '撑过三个月', when: { month_index: { op: 'gte', value: 3 } } }] }], 6);
    expect(world.scenario?.done).toEqual([3]);
    expect(world.scenario?.finished).toBe(true);
  });

  it('试运行给出统计', () => {
    const { content } = buildContent([finishMod(draft('mod-test', { definitions: [rule()] }))]);
    const report = trialRun(content, 12, 'x');
    expect(Object.entries(report.firings).filter(([id]) => id.startsWith('mod-test:')).map(([, count]) => count)).toEqual([12]);
    expect(report.living.length).toBeGreaterThan(5);
  });
});
