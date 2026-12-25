import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { gunzipSync, gzipSync } from 'node:zlib';
import { Database } from '../../src/store/db';
import { GameService, type Hooks, type NewWorld } from '../../src/store/service';
import { worldSchema } from '../../src/store/schema';
import { LIFE, MAX_MARKS } from '../../src/engine/life';
import { encodeWorld } from '../../src/store/portable';
import { canonical, hashOf } from '../../src/engine/util';
import { ENGINE_VERSION } from '../../src/engine/types';
import { ADDITIONS } from '../../src/engine/additions';
import { BASE } from '../../src/engine/content';
import { createContent, NO_MODS } from '../../src/engine/registry';
import { createWorld } from '../../src/engine/worldgen';
import { draft, pack, rule, text } from '../mods/helpers';

let factory: IDBFactory;
let db: Database;
let service: GameService;
let clock = 0;
let ids = 0;
const locks = new Set<string>();
const hooks: Hooks = {
  now: () => (clock += 1), newId: () => `id${(ids += 1)}`, clock: () => 0, pause: () => Promise.resolve(),
  lock: (name) => {
    if (locks.has(name)) return Promise.resolve(null);
    locks.add(name);
    return Promise.resolve(() => void locks.delete(name));
  },
};
const base: NewWorld = { name: '测试世界', seed: 'store', start: 0, scenario: null, mods: [] };
const code = async (work: Promise<unknown>): Promise<string> => work.then(() => 'ok', (error: { code?: string; message: string }) => error.code ?? error.message);
const bytes = (value: string) => new TextEncoder().encode(value);

beforeEach(async () => {
  factory = new IDBFactory();
  locks.clear();
  db = await Database.open(factory);
  service = new GameService(db, hooks);
});

describe('存档', () => {
  it('创建、推进、关闭后重开，内容一致', async () => {
    const opened = (await service.create(base))!;
    const result = await service.advance({ months: 30, interrupts: [] });
    expect(result.months).toBeGreaterThan(0);
    service.close();
    const again = await service.open(opened.branch.key);
    expect(hashOf(again.world)).toBe(hashOf(result.world));
    expect(again.events).toHaveLength(opened.events.length + result.events.length);
    expect(again.events.map((event) => event.id)).toEqual(again.events.map((_, index) => index));
  });

  it('被拒绝的命令不写入存档', async () => {
    const opened = (await service.create(base))!;
    const me = opened.world.people[opened.world.player.id!];
    expect(await service.command({ type: 'travel', to: me.loc })).toEqual({ code: 'ALREADY_HERE' });
    expect((await service.open(opened.branch.key)).world.revision).toBe(opened.world.revision);
  });

  it('同一分支不能同时打开两次', async () => {
    const opened = (await service.create(base))!;
    const other = new GameService(await Database.open(factory), hooks);
    expect(await code(other.open(opened.branch.key))).toBe('ALREADY_OPEN');
    expect(await code(other.deleteBranch(opened.branch.key))).toBe('ALREADY_OPEN');
    service.close();
    expect(await code(other.open(opened.branch.key))).toBe('ok');
  });

  it('取消推进保留已完成的月份', async () => {
    await service.create(base);
    let tick = 0;
    const slow = new GameService(db, { ...hooks, clock: () => (tick += 100), pause: () => { slow.cancel(); return Promise.resolve(); } });
    service.close();
    const key = (await slow.list())[0].branches[0].key;
    await slow.open(key);
    const result = await slow.advance({ months: 100, interrupts: [] });
    expect(result.cancelled).toBe(true);
    expect(result.months).toBe(1);
    expect((await slow.open(key)).world.month).toBe(1);
  });

  it('快照分支互不影响，且同样的后续得到同样的结果', async () => {
    const opened = (await service.create(base))!;
    await service.advance({ months: 6, interrupts: [] });
    const [point] = await service.snapshot('起点');
    const month = point.month;
    await service.advance({ months: 6, interrupts: [] });
    const main = (await service.open(opened.branch.key)).world;
    const branch = await service.branch(point.key, '另一条路');
    expect(branch.world.month).toBe(month);
    expect(branch.branch.from).toEqual({ branch: opened.branch.key, month });
    let world = branch.world;
    while (world.month < main.month) world = (await service.advance({ months: main.month - world.month, interrupts: [] })).world;
    expect(hashOf(world)).toBe(hashOf(main));
  });

  it('分支与快照数量有上限，恢复点只保留三个', async () => {
    await service.create(base);
    for (let i = 0; i < 4; i += 1) await service.snapshot(`${i}`);
    expect(await code(service.snapshot('多余'))).toBe('SNAPSHOT_LIMIT');
    for (let i = 0; i < 6; i += 1) await service.advance({ months: 1, interrupts: [] });
    expect((await service.points()).filter((point) => point.kind === 'recovery')).toHaveLength(3);
    for (let i = 0; i < 3; i += 1) await service.branch(null, `b${i}`);
    expect(await code(service.branch(null, '多余'))).toBe('BRANCH_LIMIT');
  });

  it('回到恢复点会截断历史', async () => {
    await service.create(base);
    await service.advance({ months: 24, interrupts: [] });
    const before = await service.points();
    await service.advance({ months: 24, interrupts: [] });
    const target = (await service.points()).find((point) => !before.some((item) => item.key === point.key))!;
    const back = await service.rewind(target.key);
    expect(back.world.month).toBe(target.month);
    expect(back.events).toHaveLength(target.events);
    expect(await code(service.advance({ months: 3, interrupts: [] }))).toBe('ok');
  });

  it('主存档损坏时报错，并能从恢复点修复', async () => {
    const opened = (await service.create(base))!;
    await service.advance({ months: 5, interrupts: [] });
    service.close();
    await db.run('readwrite', async (tx) => {
      const record = (await tx.get('branches', opened.branch.key))!;
      tx.put('branches', { ...record, world: { ...record.world, month: 999 } });
    });
    expect(await code(service.open(opened.branch.key))).toBe('CORRUPT');
    const fixed = await service.repair(opened.branch.key);
    expect(fixed.recovered).toBe(true);
    expect(fixed.world.month).toBe(0);
  });

  it('删除最后一条分支会清空时间线的全部记录', async () => {
    const opened = (await service.create(base))!;
    await service.advance({ months: 5, interrupts: [] });
    await service.deleteBranch(opened.branch.key);
    expect(await service.list()).toEqual([]);
    expect(await db.run('readonly', (tx) => tx.keys('chunks'))).toEqual([]);
    expect(await db.run('readonly', (tx) => tx.keys('points'))).toEqual([]);
  });

  it('事务中途失败时整体回滚', async () => {
    await service.create(base);
    await expect(db.run('readwrite', (tx) => {
      tx.del('branches', 'x');
      tx.put('sets', { key: 'partial', name: '半成品', mods: [] });
      return Promise.reject(new Error('中断'));
    })).rejects.toThrow('中断');
    expect(await service.listSets()).toEqual([]);
  });
});

describe('分享文件', () => {
  it('往事记满的人也能导出再导入', async () => {
    const { world, events } = (await service.create(base))!;
    const full = structuredClone(world);
    const def = LIFE.find((item) => item.cast === null && item.options.some((option) => option.echo === undefined))!;
    const option = def.options.find((item) => item.echo === undefined)!.id;
    full.people[full.player.id!].life = Array.from({ length: MAX_MARKS }, () => ({ event: def.id, option, month: full.month, other: null, from: null, about: null, echo: null }));
    const opened = await service.importWorld(await encodeWorld('记满', full, events, [], false));
    expect(hashOf(opened.world)).toBe(hashOf(full));
  });

  it('长程世界符合结构定义，导出再导入得到相同世界', async () => {
    await service.create({ ...base, start: 240 });
    let world = (await service.advance({ months: 60, interrupts: [] })).world;
    const parsed = worldSchema.safeParse(world);
    expect(parsed.error?.issues ?? []).toEqual([]);
    const file = await service.exportWorld(true);
    world = structuredClone(world);
    const other = new GameService(await Database.open(new IDBFactory()), hooks);
    const opened = await other.importWorld(file);
    expect(canonical(opened.world)).toBe(canonical(world));
    expect(opened.events.length).toBeGreaterThan(100);
  });

  it('拒绝损坏、篡改与错误引用的文件', async () => {
    await service.create(base);
    const file = await service.exportWorld(true);
    const edit = (change: (body: { world: Record<string, unknown>; hash: string; events: unknown[] }) => void): Uint8Array => {
      const body = JSON.parse(gunzipSync(file).toString()) as { world: Record<string, unknown>; hash: string; events: unknown[] };
      change(body);
      return new Uint8Array(gzipSync(JSON.stringify(body)));
    };
    const rehash = (world: Record<string, unknown>) => hashOf(world);
    expect(await code(service.importWorld(bytes('不是文件')))).toBe('FILE_INVALID');
    expect(await code(service.importWorld(file.slice(0, 100)))).toBe('FILE_INVALID');
    expect(await code(service.importWorld(edit((body) => { body.world.month = 5; })))).toBe('HASH_MISMATCH');
    expect(await code(service.importWorld(edit((body) => { body.world.extra = 5; body.hash = rehash(body.world); })))).toBe('FILE_INVALID');
    expect(await code(service.importWorld(edit((body) => { body.world.engine = '9.0.0'; body.hash = rehash(body.world); })))).toBe('ENGINE_MISMATCH');
    expect(await code(service.importWorld(edit((body) => { (body.world.player as { id: number }).id = 5000; body.hash = rehash(body.world); })))).toBe('CORRUPT');
    expect(await code(service.importWorld(edit((body) => { (body.world.settlements as { stock: { coins: number } }[])[0].stock.coins += 100; body.hash = rehash(body.world); })))).toBe('CORRUPT');
    expect(await code(service.importWorld(edit((body) => { body.events.reverse(); })))).toMatch(/CORRUPT|ok/);
    expect(await code(service.importWorld(new Uint8Array(17 * 1024 * 1024)))).toBe('FILE_TOO_LARGE');
  });

  it('旧版引擎的世界升级后继续，历史不变', async () => {
    // 旧世界里没有由内容写成的地方与家族，所以另造一个没有它们的，换进导出的文件里。
    await service.create({ ...base, start: 60 });
    const swapped = JSON.parse(gunzipSync(await service.exportWorld(true)).toString()) as { world: unknown; events: unknown; hash: string };
    const older = createWorld(createContent(BASE, NO_MODS, { ...ADDITIONS, places: [], clans: [] }), { seed: base.seed, start: 60, scenario: null })!;
    const opened = await service.importWorld(new Uint8Array(gzipSync(JSON.stringify({ ...swapped, world: older.world, events: older.events, hash: hashOf(older.world) }))));
    const { key } = opened.branch;
    const file = await service.exportWorld(true);
    // 去掉新增的字段，还原成旧版写下的样子。
    // 旧世界里没有由内容写成的制度与学问。
    const plain = (world: Record<string, unknown>): Record<string, unknown> => {
      const { blueprints: _blueprints, provinces: _provinces, ...rest } = world as Record<string, unknown> & { institutions: { blueprint: string }[]; knowledge: { id: string }[]; research: { knowledge: string }[] };
      return { ...rest, institutions: rest.institutions.filter((item) => !item.blueprint.startsWith('b-')), knowledge: rest.knowledge.filter((item) => !item.id.startsWith('k-')), research: rest.research.filter((item) => !item.knowledge.startsWith('k-')) };
    };
    const age = (world: Record<string, unknown>): Record<string, unknown> => {
      const { crossroads: _roads, ...rest } = plain(world);
      return { ...rest, engine: '1.0.0', people: (world.people as Record<string, unknown>[]).map(({ renown: _renown, life: _life, ...person }) => person) };
    };
    const old = age(opened.world as unknown as Record<string, unknown>);
    expect(worldSchema.safeParse(old).success).toBe(false);
    service.close();
    await db.run('readwrite', async (tx) => {
      const record = (await tx.get('branches', key))!;
      tx.put('branches', { ...record, world: old as unknown as typeof record.world, hash: hashOf(old) });
    });
    const again = await service.open(key);
    expect(again.world.engine).toBe(ENGINE_VERSION);
    expect(again.world.people.every((person) => person.renown === 0 && person.life.length === 0)).toBe(true);
    expect(again.events).toEqual(opened.events);
    expect((await service.advance({ months: 24, interrupts: [] })).months).toBeGreaterThan(0);
    // 推进前的自动恢复点也能退回去。
    const [point] = await service.points();
    expect((await service.rewind(point.key)).world.month).toBe(60);

    const body = JSON.parse(gunzipSync(file).toString()) as { world: Record<string, unknown>; hash: string };
    body.world = age(body.world);
    const pack = (): Uint8Array => new Uint8Array(gzipSync(JSON.stringify(body)));
    expect(await code(service.importWorld(pack()))).toBe('HASH_MISMATCH');
    body.hash = hashOf(body.world);
    expect((await service.importWorld(pack())).world.crossroads).toEqual([]);

    // 之后的版本只缺连环故事，或只缺退隐过的人；已有的故事进度不能清掉。
    for (const engine of ['1.1.0', '1.2.0', '1.3.0', '1.4.0', '1.5.0', '1.6.0', '1.7.0', '1.8.0', '1.9.0', '1.10.0']) {
      const from = (version: string): boolean => Number(engine.split('.')[1]) >= Number(version.split('.')[1]);
      const newer = JSON.parse(gunzipSync(file).toString()) as { world: Record<string, unknown>; hash: string };
      // 1.10.0 起列出能办哪些制度，升级时要留着。
      newer.world = { ...plain(newer.world), engine, ...(from('1.10.0') ? { blueprints: BASE.blueprints.map((item) => item.id) } : {}) };
      const marks = (newer.world.people as { life: { about?: unknown }[] }[]).flatMap((person) => person.life);
      // 1.9.0 起记得往事说的是哪一样，升级时要留着。
      if (from('1.9.0')) for (const mark of marks) mark.about = mark === marks[0] ? 't01' : null;
      else for (const mark of [...marks, ...newer.world.crossroads as { about?: unknown }[]]) delete mark.about;
      if (!from('1.5.0')) delete (newer.world.player as { former?: unknown }).former;
      if (from('1.4.0')) newer.world.told = [{ story: 'late-letter', person: 0, month: 2, end: null }];
      newer.hash = hashOf(newer.world);
      const { world } = await service.importWorld(new Uint8Array(gzipSync(JSON.stringify(newer))));
      expect(world.engine).toBe(ENGINE_VERSION);
      expect(world.player.former).toEqual([]);
      expect(world.people.flatMap((person) => person.life).filter((mark) => mark.about !== null)).toHaveLength(from('1.9.0') ? 1 : 0);
      expect(world.blueprints).toEqual(['granary', 'workshop', 'academy', 'archive', 'garrison', 'council']);
      expect(world.provinces).toEqual(BASE.provinces.map((item) => item.id));
      expect(world.told).toHaveLength(from('1.4.0') ? 1 : 0);
    }
  });

  it('压缩炸弹在解压途中被截断', async () => {
    const bomb = new Uint8Array(gzipSync(Buffer.alloc(80 * 1024 * 1024)));
    expect(bomb.length).toBeLessThan(200_000);
    expect(await code(service.importWorld(bomb))).toBe('FILE_TOO_LARGE');
  });
});

describe('模组管理', () => {
  const mod = pack(draft('mod-rain', { definitions: [rule()], manifest: { permissions: ['change-health'] } }));

  it('安装、建世界、使用中不可删除', async () => {
    const { key, already } = await service.installMod(bytes(text(mod)));
    expect(already).toBe(false);
    expect((await service.installMod(bytes(text(mod)))).already).toBe(true);
    expect((await service.checkSet([key])).order).toHaveLength(1);
    const opened = (await service.create({ ...base, mods: [key] }))!;
    expect(opened.world.mods).toEqual([{ id: 'mod-rain', version: '1.0.0', hash: mod.contentHash }]);
    expect(await code(service.removeMod(key))).toBe('MOD_IN_USE');
    await service.deleteBranch(opened.branch.key);
    expect(await code(service.removeMod(key))).toBe('ok');
  });

  it('不内嵌模组的分享文件：缺少时说明缺什么，内嵌时自动安装', async () => {
    const { key } = await service.installMod(bytes(text(mod)));
    await service.create({ ...base, mods: [key] });
    const [bare, full] = [await service.exportWorld(false), await service.exportWorld(true)];
    const other = new GameService(await Database.open(new IDBFactory()), hooks);
    expect(await code(other.importWorld(bare))).toBe('MISSING_MODS');
    expect(await code(other.importWorld(full))).toBe('ok');
    expect(await other.listMods()).toHaveLength(1);
  });

  it('草稿可保存、试运行与导出', async () => {
    const work = draft('mod-draft', { definitions: [rule()] });
    await service.saveDraft('d1', work);
    expect((await service.listDrafts())[0].draft).toEqual(work);
    const exported = await service.exportDraft(work);
    expect(exported.mod.manifest.permissions).toEqual(['change-health']);
    expect((await service.installMod(bytes(exported.text))).key).toContain('mod-draft@1.0.0');
    expect((await service.tryDraft(work, 12)).months).toBe(12);
  });
});
