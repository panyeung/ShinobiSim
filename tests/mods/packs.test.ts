import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PACKS } from '../../src/content/packs';
import { buildContent, modKey, parseMod } from '../../src/mods/load';
import { trialBuild } from '../../src/mods/trial';
import { Database } from '../../src/store/db';
import { GameService, type Hooks } from '../../src/store/service';
import { packBytes } from '../../src/ui/packs';
import { readPack, tryPack } from '../../tools/packs';

type Raw = { manifest: Record<string, unknown>; definitions: Record<string, unknown>[] };
const source = (id: string): Raw => JSON.parse(readFileSync(`content/packs/${id}.json`, 'utf8')) as Raw;
/** 检查一份改过的内容，返回「位置：说明」。 */
const problems = (id: string, change: (raw: Raw) => void): string[] => {
  const raw = source(id);
  change(raw);
  const out: string[] = [];
  const file = `content/packs/${id}.json`;
  const report = (_level: string, _file: string, at: string, message: string): void => void out.push(`${at}：${message}`);
  const mod = readPack(file, raw, report);
  if (mod !== null) tryPack(file, mod, [mod], report);
  return out;
};
const well = (change: (raw: Raw) => void): string => problems('mod-last-well', change).join('\n');
const seasons = (change: (raw: Raw) => void): string => problems('mod-far-seasons', change).join('\n');

describe('自带的剧本包', () => {
  it('每个文件都生成了一个包，编号不重复', () => {
    const files = readdirSync('content/packs').map((name) => name.replace('.json', '')).sort();
    expect(PACKS.map((mod) => mod.manifest.id)).toEqual(files);
  });

  it.each(PACKS.map((mod) => [mod.manifest.title, mod] as const))('「%s」能读取、组合并试建', (_title, mod) => {
    expect(parseMod(packBytes(mod))).toEqual(mod);
    const { content } = buildContent([mod]);
    expect(() => trialBuild(content)).not.toThrow();
    expect(problems(mod.manifest.id, () => undefined)).toEqual([]);
  });

  it('所有自带的包可以一起使用', () => {
    expect(() => buildContent(PACKS)).not.toThrow();
  });
});

describe('检查会拦下写错的包', () => {
  it('格式问题说明位置，并认出写错的条件', () => {
    expect(well((raw) => { delete raw.definitions[0].title; })).toContain('definitions.0（剧本 last-well）.title');
    expect(well((raw) => { raw.definitions[1].when = { in_town: { town: 's6' } }; })).toContain('没有「in_town」这种条件或效果');
    expect(well((raw) => { raw.definitions[1].when = { energy: { op: '>=', value: 300 } }; })).toMatch(/definitions\.1（规则 dig）\.when\.energy\.op：[^A-Za-z]*无效/);
    expect(well((raw) => { raw.manifest.permissions = []; })).toContain('不用写');
  });

  it('一次报出多处引用问题', () => {
    const text = well((raw) => {
      raw.definitions[0].clan = 'c9';
      raw.definitions[1].when = { in_province: { province: 'p9' } };
    });
    expect(text).toContain('不存在的内容 c9');
    expect(text).toContain('没有「p9」这样东西');
  });

  it('文风、文件名与人生事件的规矩', () => {
    expect(well((raw) => { raw.definitions[0].intro = '他来到赤沙→挖井'; })).toMatch(/不要用「他」[\s\S]*不要用箭头[\s\S]*句末标点/);
    expect(well((raw) => { raw.manifest.id = 'mod-other'; })).toContain('文件名要与编号一致');
    expect(seasons((raw) => { raw.definitions[0].body = '{other}递来一盏灯。'; })).toContain('没有牵涉别人');
    expect(seasons((raw) => { raw.definitions.pop(); })).toContain('不存在的后续事件 bronze');
  });

  it('开局就达成的目标不算目标', () => {
    expect(well((raw) => { (raw.definitions[0].objectives as { when: unknown }[])[2].when = { age_months: { op: 'gte', value: 12 } }; })).toContain('第一个月就达成了');
  });
});

describe('安装', () => {
  it('重复安装没有害处，建成的世界能导出再导入', async () => {
    let ids = 0;
    const hooks: Hooks = { now: () => (ids += 1), newId: () => `id${(ids += 1)}`, clock: () => 0, pause: () => Promise.resolve(), lock: () => Promise.resolve(() => undefined) };
    const service = new GameService(await Database.open(new IDBFactory()), hooks);
    const mod = PACKS.find((item) => item.manifest.id === 'mod-last-well')!;
    expect(await service.installMod(packBytes(mod))).toEqual({ key: modKey(mod), mod, already: false });
    expect((await service.installMod(packBytes(mod))).already).toBe(true);
    expect(await service.listMods()).toHaveLength(1);
    const opened = (await service.create({ name: '井', seed: 'pack', start: 0, scenario: 'mod-last-well:last-well', mods: [modKey(mod)] }))!;
    expect(opened.world.startMonth).toBe(60);
    expect(opened.world.scenario?.done).toEqual([null, null, null, null]);
    const file = await service.exportWorld(true);
    const other = new GameService(await Database.open(new IDBFactory()), hooks);
    expect((await other.importWorld(file)).mods).toEqual([mod]);
    expect((await other.installMod(packBytes(mod))).already).toBe(true);
  });
});
