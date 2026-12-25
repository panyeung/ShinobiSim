import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { REASONS } from '../../src/engine/reasons';
import { beliefText, eventText, logText, Names, plain, TOPIC } from '../../src/ui/text';
import { newRule, ruleText } from '../../src/ui/pages/rule-text';
import { createWorld } from '../../src/engine/worldgen';
import { runMonth } from '../../src/engine/month';
import { Sim } from '../../src/engine/sim';
import type { GameEvent } from '../../src/engine/types';
import { content } from '../engine/helpers';

const files = readdirSync('src/engine', { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'));
const source = files.map((file) => readFileSync(`src/engine/${file}`, 'utf8')).join('\n');
const emitted = [...new Set([...source.matchAll(/emit\([^'\n]*'([a-z_]+)'(?: : '([a-z_]+)')?/g)].flatMap((match) => [match[1], match[2]]).filter((item) => item !== undefined))];

describe('界面文字', () => {
  it('引擎发出的每种事件都有主题和专门的句子', () => {
    expect(emitted.length).toBeGreaterThan(60);
    const cases = readFileSync('src/ui/text.ts', 'utf8');
    const rare = new Set(['world_created', 'sandbox', 'rule_fired', 'rule_offered', 'rule_expired', 'objective_done']);
    expect(emitted.filter((type) => !cases.includes(`case '${type}'`))).toEqual([]);
    expect(emitted.filter((type) => TOPIC[type] === undefined && !rare.has(type))).toEqual([]);
  });

  it('六十年历史里的每条事件都能写成完整的中文，没有漏出的编号', { timeout: 60_000 }, () => {
    const seen = new Set<string>();
    for (const seed of ['text-1', 'text-2']) {
      const made = createWorld(content, { seed, start: 0, scenario: null })!;
      const events: GameEvent[] = [...made.events];
      for (let i = 0; i < 720; i += 1) {
        const sim = new Sim(made.world, content);
        runMonth(sim);
        events.push(...sim.events);
      }
      const names = new Names(made.world, content);
      for (const event of events) {
        seen.add(event.type);
        const text = plain(made.world, eventText(names, event));
        if (/undefined|null|NaN|未知|某人|\b[a-z]\d+\b|_|发生了一些事/.test(text)) throw new Error(`${event.type}：${text} ${JSON.stringify(event)}`);
        if (event.type === 'combat') for (const line of event.data.log as unknown as Parameters<typeof logText>[1][]) expect(plain(made.world, logText(names, line).parts)).not.toMatch(/undefined|null|NaN|未知/);
      }
    }
    expect(seen.size).toBeGreaterThan(45);
  });

  it('听说的国家后来消亡了，句子里也没有占位的称呼', () => {
    const { world } = createWorld(content, { seed: 'gone', start: 0, scenario: null })!;
    const names = new Names(world, content);
    for (const value of ['yes', 'no']) expect(plain(world, beliefText(names, 'war', 'n999', value))).toMatch(/^一个后来消亡的国家(在打仗|没有打仗)$/);
    const { id, name } = world.nations[0];
    expect(plain(world, beliefText(names, 'war', id, 'yes'))).toBe(`${name}正在打仗`);
  });

  it('每个拒绝原因都有中文说明', () => {
    const codes = new Set([...source.matchAll(/'([A-Z]+(?:_[A-Z]+)+)'/g)].map((match) => match[1]));
    expect([...codes].filter((code) => REASONS[code] === undefined)).toEqual([]);
    for (const text of Object.values(REASONS)) expect(text).toMatch(/\p{Script=Han}/u);
  });

  it('规则可以用一句中文复述', () => {
    const rule = newRule('r');
    expect(ruleText(rule)).toBe('每年 1 月，对受控角色，必定：能量增加 50。最多触发 1000 次。');
    expect(ruleText({ ...rule, when: { all: [{ vitality: { op: 'lt', value: 500 } }, { not: { in_province: { province: 'p1' } } }] }, chanceBP: 2500, cooldown: 6 })).toContain('若（生命小于 500，并且并非身在');
  });
});
