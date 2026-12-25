import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PORTRAIT_PARTS } from '../../src/content/portraits';
import type { Person, World } from '../../src/engine/types';
import { greyness, look, originOf } from '../../src/ui/portrait';
import { partIssues, setIssues, trace, type PortraitPart } from '../../src/ui/portrait-parts';
import { content, newWorld, run } from '../engine/helpers';

const ALL = { seen: true, exact: true };
const NONE = { seen: false, exact: false };
const world = run(newWorld('portrait'), 480);
const adult = (from: World): Person => from.people.find((person) => person.died === null && person.clan === 'c1' && from.month - person.born >= 240 && from.month - person.born < 480)!;
/** 复制一份世界，改动其中一个人。 */
function changed(edit: (person: Person, copy: World) => void): { copy: World; person: Person } {
  const copy = structuredClone(world);
  const person = adult(copy);
  Object.assign(person, { injuries: [], stress: 0 });
  copy.awakenings = [];
  edit(person, copy);
  return { copy, person };
}
const plain = changed(() => undefined);

describe('木偶像', () => {
  it('同一个人每次都一样，不改动世界，每一处数字都有效', () => {
    const before = JSON.stringify(world);
    const copy = structuredClone(world);
    for (const person of world.people) {
      const made = look(world, content, person, ALL);
      expect(look(copy, content, copy.people[person.id], ALL)).toEqual(made);
      expect(JSON.stringify(made)).not.toMatch(/null|NaN|Infinity/);
      expect(typeof trace(made.body)).toBe('object');
      expect(made.label).toMatch(/^[\p{Script=Han}，]+$/u);
    }
    expect(JSON.stringify(world)).toBe(before);
  });

  it('换一个种子，同一编号的人会变样', () => {
    const other = { ...structuredClone(world), seed: '另一颗种子' };
    const differ = world.people.filter((person) => JSON.stringify(look(world, content, person, NONE).shapes) !== JSON.stringify(look(other, content, person, NONE).shapes));
    expect(differ.length).toBeGreaterThan(world.people.length / 3);
  });

  it('特征多半来自父母之一，一路追到先人；也有自己新生的', () => {
    const children = world.people.filter((person) => person.parents.length > 0);
    let taken = 0;
    for (const person of children) for (const trait of ['hair', 'eyes', 'mouth', 'dye'] as const) {
      const origin = originOf(world, person.id, trait);
      expect([person.id, ...person.parents.map((parent) => originOf(world, parent, trait))]).toContain(origin);
      if (origin !== person.id) taken += 1;
    }
    expect(taken / (children.length * 4)).toBeGreaterThan(0.7);
    expect(taken / (children.length * 4)).toBeLessThan(0.9);
  });

  it('父母编号有误时不会出错或绕圈', () => {
    const { copy, person } = changed((item) => { item.parents = [item.id, 99999]; });
    expect(originOf(copy, person.id, 'hair')).toBe(person.id);
    expect(() => look(copy, content, person, ALL)).not.toThrow();
  });

  it('孩子矮，头所占的比例更大；头发随年纪变白', () => {
    const at = (years: number) => changed((item, copy) => { item.born = copy.month - years * 12; });
    const [child, grown, old] = [6, 30, 86].map(at);
    const [small, big] = [child, grown].map(({ copy, person }) => look(copy, content, person, ALL));
    expect(small.head.scale).toBeLessThan(big.head.scale);
    const share = ({ head }: typeof small): number => (64 * head.scale) / (156 - head.y + 32 * head.scale);
    expect(share(small)).toBeGreaterThan(share(big) + 0.05);
    const grey = Array.from({ length: 100 }, (_, years) => at(years)).map(({ copy, person }) => greyness(copy, person));
    expect(grey[44]).toBe(0);
    expect(grey[86]).toBe(1);
    expect(grey).toEqual([...grey].sort((a, b) => a - b));
    expect(look(old.copy, content, old.person, ALL).label).toContain('满头白发');
  });

  it('看不到的伤、觉醒和压力，既不画也不写', () => {
    const { copy, person } = changed((item, all) => {
      item.injuries = [{ area: 'head', level: 2, months: 6 }];
      item.stress = 950;
      all.awakenings = [{ person: item.id, path: content.paths[0].id, achieved: 0, wear: 0, active: true }];
    });
    const base = look(plain.copy, content, plain.person, NONE);
    expect(look(copy, content, person, NONE)).toEqual(base);
    const near = look(copy, content, person, { seen: true, exact: false });
    expect(near.label).toMatch(/绷带.*印记/);
    expect(near.label).not.toContain('倦');
    expect(near.shapes.length).toBeGreaterThan(base.shapes.length);
    const full = look(copy, content, person, ALL);
    expect(full.label).toContain('面带倦色');
    expect(full.shapes.length).toBeGreaterThan(near.shapes.length);
    // 别处的伤、已经失去的觉醒不算。
    const other = changed((item, all) => {
      item.injuries = [{ area: 'leg', level: 2, months: 6 }];
      all.awakenings = [{ person: item.id, path: content.paths[0].id, achieved: 0, wear: 0, active: false }];
    });
    expect(look(other.copy, content, other.person, ALL)).toEqual(base);
  });

  it('每件零件都能画出来；衣纹只画在身体以内', () => {
    for (const part of PORTRAIT_PARTS) {
      const { copy, person } = changed((item, all) => {
        if (part.slot === 'pattern') item.clan = part.clan!;
        item.injuries = [{ area: 'head', level: 1, months: 1 }];
        all.awakenings = [{ person: item.id, path: content.paths[0].id, achieved: 0, wear: 0, active: true }];
      });
      const { shapes } = look(copy, content, person, ALL, [part]);
      const drawn = part.layers.map((layer) => shapes.find((shape) => shape.d === layer.d));
      expect(drawn.every((shape) => shape !== undefined && (shape.fill ?? shape.stroke) !== undefined && shape.clip === (part.slot === 'pattern')), part.id).toBe(true);
    }
  });

  it('同族穿同一种衣纹；没有衣纹的家族与没有家族的人一样；一件零件都没有也不出错', () => {
    for (const clan of ['c1', 'c2', 'c3', 'c4']) {
      const labels = world.people.filter((person) => person.clan === clan).map((person) => look(world, content, person, NONE).label.match(/衣上是(.+)$/u)?.[1]);
      expect(new Set(labels).size).toBe(1);
    }
    const guest = changed((item) => { item.clan = 'mod:clan'; });
    expect(look(guest.copy, content, guest.person, NONE).label).toContain('平针纹');
    expect(look(world, content, adult(world), ALL, []).label).toContain('木偶像');
  });

  it('以后添了零件，旧世界里只有抽中新零件的人变样', () => {
    const fresh: PortraitPart = { id: 'hair-new', slot: 'hair', name: '新发', layers: [{ d: 'M30 40H90', stroke: 'hair' }] };
    const more = [fresh, ...PORTRAIT_PARTS];
    let turned = 0;
    for (const person of world.people) {
      const [before, after] = [look(world, content, person, ALL), look(world, content, person, ALL, more)];
      if (after.shapes.some((shape) => shape.d === fresh.layers[0].d)) turned += 1;
      else expect(after).toEqual(before);
    }
    expect(turned).toBeGreaterThan(0);
    expect(turned).toBeLessThan(world.people.length / 2);
  });
});

describe('零件检查', () => {
  const good = { id: 'mouth-test', slot: 'mouth', name: '试画', layers: [{ d: 'M54 65C57 68 63 68 66 65', stroke: 'accent', width: 2 }] };
  const messages = (raw: unknown): string => partIssues(raw).map((issue) => `${issue.at} ${issue.message}`).join('；');
  const withLayer = (layer: object): string => messages({ ...good, layers: [{ ...good.layers[0], ...layer }] });

  it('现有零件全部合格，与生成的文件一致', () => {
    const files = readdirSync('content/portraits').map((file) => JSON.parse(readFileSync(`content/portraits/${file}`, 'utf8')) as PortraitPart);
    for (const part of files) expect(partIssues(part), part.id).toEqual([]);
    expect(setIssues(files)).toEqual([]);
    expect([...PORTRAIT_PARTS].map((part) => part.id).sort()).toEqual(files.map((part) => part.id).sort());
    expect(partIssues(good)).toEqual([]);
  });

  it('写错时用中文说明', () => {
    expect(withLayer({ stroke: '#ff0000' })).toContain('颜色只能写用途');
    expect(withLayer({ d: 'M54 65L300 65' })).toContain('超出了');
    expect(withLayer({ d: 'M54 65l20 0 l200 0' })).toContain('超出了');
    expect(withLayer({ d: 'M54 65C57 68 63' })).toContain('应有 6 个数字');
    expect(withLayer({ d: '54 65L60 65' })).toContain('以 M 开头');
    expect(withLayer({ d: 'M54 65<script>' })).toContain('不认识的字符');
    expect(withLayer({ d: 'M54 65A3 3 0 01 60 65' })).toContain('应有 7 个数字');
    expect(withLayer({ d: 'M4 65L60 65' })).toContain('脸上');
    expect(withLayer({ stroke: undefined, width: undefined })).toContain('什么也看不见');
    expect(withLayer({ behind: true })).toContain('只有头发');
    expect(withLayer({ opacity: 1 })).toContain('不认识的字段：opacity');
    expect(messages({ ...good, id: 'hair-test' })).toContain('mouth- 开头');
    expect(messages({ ...good, clan: 'c1' })).toContain('只有衣纹');
    expect(messages({ ...good, name: 'smile' })).toContain('汉字');
    expect(messages({ ...good, slot: 'pattern', id: 'pattern-test' })).toMatch(/写明 clan.*铺满身体/);
    expect(messages({ ...good, slot: 'mark', id: 'mark-test' })).toContain('mark-bandage');
    for (const raw of [null, [], 'x', {}, { ...good, layers: [] }, { ...good, layers: [null] }, { ...good, layers: [{}] }]) expect(messages(raw)).toMatch(/\p{Script=Han}/u);
  });

  it('缺了必需的零件会指出来', () => {
    expect(setIssues([])).toHaveLength(10);
    expect(setIssues(PORTRAIT_PARTS.filter((part) => part.clan !== 'c3'))).toEqual(['缺少家族 c3 的衣纹']);
  });
});
