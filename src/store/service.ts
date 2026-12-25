import type { GameEvent, World } from '../engine/types';
import type { Content } from '../engine/registry';
import { createWorld } from '../engine/worldgen';
import { execute, type Command } from '../engine/commands';
import { advanceMonth, type Interrupt, type PauseReason } from '../engine/advance';
import { hashOf } from '../engine/util';
import { problems } from '../engine/invariants';
import { buildContent, finishMod, modKey, orderMods, parseMod, type Change } from '../mods/load';
import { trialBuild, trialRun, type TrialReport } from '../mods/trial';
import type { Mod, ModDraft } from '../mods/schema';
import type { Database} from './db';
import { CHUNK, chunkRange, type BranchRecord, type PointRecord, type SetRecord, type Summary, type Tx } from './db';
import { upgrade } from './upgrade';
import { decodeWorld, encodeWorld, StoreError, verify } from './portable';

export const MAX_BRANCHES = 4;
export const MAX_SNAPSHOTS = 4;
export const MAX_RECOVERIES = 3;
export const MAX_ADVANCE = 600;
const SAVE_EVERY_MONTHS = 12;

export type BranchInfo = Omit<BranchRecord, 'world' | 'hash'>;
export type PointInfo = Omit<PointRecord, 'world' | 'hash'>;
export interface TimelineInfo { key: string; name: string; created: number; branches: BranchInfo[] }
export interface Opened { branch: BranchInfo; world: World; events: GameEvent[]; mods: Mod[]; recovered: boolean }
export interface Delta { world: World; events: GameEvent[] }
export interface AdvanceResult extends Delta { months: number; reasons: PauseReason[]; cancelled: boolean }
export interface ModInfo { key: string; mod: Mod; usedBy: string[] }
export interface NewWorld { name: string; seed: string; start: number; scenario: string | null; mods: string[] }
export interface AdvanceOptions { months: number; interrupts: Interrupt[] }

export interface Hooks {
  now: () => number;
  newId: () => string;
  /** 取得独占锁；返回释放函数，拿不到则返回 null。 */
  lock: (name: string) => Promise<(() => void) | null>;
  /** 让出线程，使取消请求能够进来。 */
  pause: () => Promise<void>;
  clock: () => number;
}

interface Session { key: string; branch: BranchInfo; world: World; events: GameEvent[]; mods: Mod[]; content: Content; saved: number; unlock: () => void }

const summarize = (world: World, mods: readonly Mod[]): Summary => ({
  month: world.month, startMonth: world.startMonth, seed: world.seed, player: world.player.id === null ? null : world.people[world.player.id].name,
  living: world.people.filter((person) => person.died === null).length, sandboxed: world.player.sandboxed, mods: mods.map((mod) => mod.manifest.title),
});
const infoOf = ({ world: _world, hash: _hash, ...rest }: BranchRecord): BranchInfo => rest;
const cleanName = (name: string, fallback: string): string => {
  const text = name.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, '').trim().slice(0, 40);
  return text === '' ? fallback : text;
};

/** 全部存取与推进都经过这里。它运行在 worker 中，测试中可直接调用。 */
export class GameService {
  private session: Session | null = null;
  private cancelled = false;

  constructor(private readonly db: Database, private readonly hooks: Hooks) {}

  // ---------- 时间线 ----------

  async list(): Promise<TimelineInfo[]> {
    return this.db.run('readonly', async (tx) => {
      const [timelines, branches] = [await tx.all('timelines'), await tx.all('branches')];
      return timelines.map((item) => ({ ...item, branches: branches.filter((branch) => branch.timeline === item.key).map(infoOf).sort((a, b) => a.created - b.created) }))
        .sort((a, b) => Math.max(...b.branches.map((x) => x.updated), b.created) - Math.max(...a.branches.map((x) => x.updated), a.created));
    });
  }

  async create(options: NewWorld, onProgress: (done: number, total: number) => void = () => undefined): Promise<Opened | null> {
    const mods = await this.loadMods(options.mods);
    const { content } = buildContent(mods);
    this.cancelled = false;
    const scenario = options.scenario === null ? null : content.scenarios.find((item) => item.id === options.scenario) ?? null;
    if (options.scenario !== null && scenario === null) throw new StoreError('SCENARIO_NOT_FOUND', '找不到剧本');
    const seed = scenario?.seed ?? options.seed.trim();
    if (seed === '' || seed.length > 128) throw new StoreError('INVALID_SEED', '种子须为 1–128 字');
    const created = createWorld(content, { seed, start: scenario?.start ?? options.start, scenario: options.scenario }, (done, total) => {
      if (done % 12 === 0) onProgress(done, total);
      return !this.cancelled;
    });
    if (created === null) return null;
    if (created.world.player.id === null) throw new StoreError('SCENARIO_CHARACTER_UNAVAILABLE', '开局时没有合适的主角，请更换种子');
    return this.adopt(cleanName(options.name, seed), created.world, created.events, mods);
  }

  private async adopt(name: string, world: World, events: GameEvent[], mods: Mod[]): Promise<Opened> {
    const now = this.hooks.now();
    const timeline = this.hooks.newId();
    const key = `${timeline}/main`;
    const record: BranchRecord = { key, timeline, name: '主线', created: now, updated: now, from: null, summary: summarize(world, mods), world, events: events.length, hash: hashOf(world), mods: mods.map(modKey) };
    await this.db.run('readwrite', async (tx) => {
      tx.put('timelines', { key: timeline, name, created: now });
      tx.put('branches', record);
      putChunks(tx, key, events, 0);
      return Promise.resolve();
    });
    return this.open(key);
  }

  async open(key: string): Promise<Opened> {
    this.close();
    const unlock = await this.hooks.lock(`shinobi:${key}`);
    if (unlock === null) throw new StoreError('ALREADY_OPEN', '这个世界正在另一个标签页中打开');
    try {
      const record = await this.db.run('readonly', (tx) => tx.get('branches', key));
      if (record === undefined) throw new StoreError('NOT_FOUND', '存档不存在');
      const mods = await this.loadMods(record.mods);
      const { content } = buildContent(mods);
      const events = await this.readEvents(key, record.events);
      if (hashOf(record.world) !== record.hash) throw new StoreError('CORRUPT', '存档校验和不符');
      const world = upgrade(record.world);
      verify(world, events, mods);
      const branch = infoOf(record);
      this.session = { key, branch, world, events, mods, content, saved: events.length, unlock };
      return { branch, world, events, mods, recovered: false };
    } catch (error) {
      unlock();
      throw error;
    }
  }

  close(): void {
    this.session?.unlock();
    this.session = null;
  }

  private current(): Session {
    if (this.session === null) throw new StoreError('NOT_OPEN', '没有打开的世界');
    return this.session;
  }

  private async readEvents(key: string, count: number): Promise<GameEvent[]> {
    const chunks = await this.db.run('readonly', async (tx) => {
      const out: GameEvent[][] = [];
      for (let i = 0; i * CHUNK < count; i += 1) out.push((await tx.get('chunks', [key, i]))?.events ?? []);
      return out;
    });
    const events = chunks.flat().slice(0, count);
    if (events.length !== count) throw new StoreError('CORRUPT', '历史记录缺失');
    return events;
  }

  /** 先写盘后更新内存：写入失败时内存与存档仍然一致。 */
  private async commit(session: Session, world: World, events: GameEvent[]): Promise<void> {
    const now = this.hooks.now();
    const branch: BranchInfo = { ...session.branch, updated: now, events: events.length, summary: summarize(world, session.mods) };
    await this.db.run('readwrite', async (tx) => {
      if ((await tx.get('branches', session.key)) === undefined) throw new StoreError('NOT_FOUND', '存档已被删除');
      tx.put('branches', { ...branch, world, hash: hashOf(world) });
      putChunks(tx, session.key, events, session.saved);
    });
    Object.assign(session, { world, events, branch, saved: events.length });
  }

  // ---------- 游玩 ----------

  async command(command: Command): Promise<Delta | { code: string }> {
    const session = this.current();
    const result = execute(session.world, session.content, command);
    if (!result.ok) return { code: result.code };
    const found = problems(result.world, session.content);
    if (found.length > 0) throw new StoreError('INVARIANT', `命令产生了无效状态，已放弃：${found[0]}`);
    await this.commit(session, result.world, [...session.events, ...result.events]);
    return { world: result.world, events: result.events };
  }

  cancel(): void {
    this.cancelled = true;
  }

  async advance({ months, interrupts }: AdvanceOptions, onProgress: (done: number, total: number, month: number) => void = () => undefined): Promise<AdvanceResult> {
    const session = this.current();
    if (!Number.isInteger(months) || months < 1 || months > MAX_ADVANCE) throw new StoreError('INVALID_REQUEST', '每次可推进 1–600 个月');
    this.cancelled = false;
    await this.addPoint('recovery', `推进前 · 第 ${session.world.month} 月`);
    const first = session.events.length;
    let world = structuredClone(session.world);
    let pending: GameEvent[] = [];
    let done = 0;
    let reasons: PauseReason[] = [];
    let tick = this.hooks.clock();
    const save = async (): Promise<void> => {
      const found = problems(world, session.content);
      if (found.length > 0) throw new StoreError('INVARIANT', `推进产生了无效状态，已停在上次保存处：${found[0]}`);
      await this.commit(session, world, [...session.events, ...pending]);
      pending = [];
      world = structuredClone(world);
    };
    while (done < months && !this.cancelled) {
      const step = advanceMonth(world, session.content);
      done += 1;
      pending.push(...step.events);
      reasons = step.reasons.filter((reason) => reason === 'succession' || reason === 'scenario' || reason === 'rule' || interrupts.includes(reason));
      if (reasons.length > 0) break;
      if (this.hooks.clock() - tick > 60) {
        onProgress(done, months, world.month);
        await this.hooks.pause();
        tick = this.hooks.clock();
      }
      if (done % SAVE_EVERY_MONTHS === 0 && done < months) await save();
    }
    if (done > 0 && (pending.length > 0 || session.world.month !== world.month)) await save();
    return { world: session.world, events: session.events.slice(first), months: done, reasons, cancelled: this.cancelled };
  }

  // ---------- 快照、恢复点与分支 ----------

  async points(): Promise<PointInfo[]> {
    const { key } = this.current();
    const all = await this.db.run('readonly', (tx) => tx.all('points'));
    return all.filter((item) => item.branch === key).map(({ world: _world, hash: _hash, ...rest }) => rest).sort((a, b) => b.created - a.created || b.month - a.month);
  }

  private async addPoint(kind: PointRecord['kind'], name: string): Promise<void> {
    const session = this.current();
    const record: PointRecord = {
      key: `${session.key}/${this.hooks.newId()}`, branch: session.key, kind, name, month: session.world.month, created: this.hooks.now(), world: session.world, events: session.events.length, hash: hashOf(session.world),
    };
    await this.db.run('readwrite', async (tx) => {
      const same = (await tx.all('points')).filter((item) => item.branch === session.key && item.kind === kind).sort((a, b) => a.created - b.created || a.events - b.events);
      if (kind === 'snapshot' && same.length >= MAX_SNAPSHOTS) throw new StoreError('SNAPSHOT_LIMIT', `每条分支最多 ${MAX_SNAPSHOTS} 个快照，请先删除一个`);
      if (kind === 'recovery') {
        for (const item of same.filter((point) => point.events === record.events && point.month === record.month)) {
          tx.del('points', item.key);
          same.splice(same.indexOf(item), 1);
        }
        for (const item of same.slice(0, Math.max(0, same.length - MAX_RECOVERIES + 1))) tx.del('points', item.key);
      }
      tx.put('points', record);
    });
  }

  async snapshot(name: string): Promise<PointInfo[]> {
    await this.addPoint('snapshot', cleanName(name, `第 ${this.current().world.month} 月`));
    return this.points();
  }

  async deletePoint(key: string): Promise<PointInfo[]> {
    await this.db.run('readwrite', async (tx) => Promise.resolve(tx.del('points', key)));
    return this.points();
  }

  /** 从某个点（null 表示当前）新建分支并打开。 */
  async branch(point: string | null, name: string): Promise<Opened> {
    const session = this.current();
    const source = point === null ? { world: session.world, events: session.events.length } : await this.readPoint(point);
    const now = this.hooks.now();
    const key = `${session.branch.timeline}/${this.hooks.newId()}`;
    const events = session.events.slice(0, source.events);
    await this.db.run('readwrite', async (tx) => {
      const siblings = (await tx.all('branches')).filter((item) => item.timeline === session.branch.timeline);
      if (siblings.length >= MAX_BRANCHES) throw new StoreError('BRANCH_LIMIT', `每条时间线最多 ${MAX_BRANCHES} 条分支，请先删除一条`);
      tx.put('branches', {
        key, timeline: session.branch.timeline, name: cleanName(name, `分支 ${siblings.length}`), created: now, updated: now, from: { branch: session.key, month: source.world.month },
        summary: summarize(source.world, session.mods), world: source.world, events: events.length, hash: hashOf(source.world), mods: session.branch.mods,
      });
      putChunks(tx, key, events, 0);
    });
    return this.open(key);
  }

  private async readPoint(key: string): Promise<PointRecord> {
    const point = await this.db.run('readonly', (tx) => tx.get('points', key));
    if (point === undefined || point.branch !== this.current().key) throw new StoreError('NOT_FOUND', '找不到这个存档点');
    if (hashOf(point.world) !== point.hash) throw new StoreError('CORRUPT', '存档点校验和不符');
    return point;
  }

  /** 回到恢复点：之后的历史与存档点一并删除。 */
  async rewind(key: string): Promise<Opened> {
    const point = await this.readPoint(key);
    await this.applyPoint(point);
    return this.open(point.branch);
  }

  private async applyPoint(point: PointRecord): Promise<void> {
    await this.db.run('readwrite', async (tx) => {
      const record = await tx.get('branches', point.branch);
      if (record === undefined) throw new StoreError('NOT_FOUND', '存档不存在');
      const lastIndex = Math.floor(point.events / CHUNK);
      const tail = (await tx.get('chunks', [point.branch, lastIndex]))?.events ?? [];
      tx.del('chunks', chunkRange(point.branch, lastIndex));
      if (point.events % CHUNK > 0) tx.put('chunks', { key: [point.branch, lastIndex], events: tail.slice(0, point.events % CHUNK) });
      for (const item of await tx.all('points')) if (item.branch === point.branch && item.events > point.events) tx.del('points', item.key);
      tx.put('branches', { ...record, updated: this.hooks.now(), world: point.world, events: point.events, hash: point.hash, summary: { ...record.summary, ...summarize(point.world, []), mods: record.summary.mods } });
    });
  }

  /** 存档打不开时，用最近一个完好的恢复点或快照修复。 */
  async repair(key: string): Promise<Opened> {
    this.close();
    const points = (await this.db.run('readonly', (tx) => tx.all('points'))).filter((item) => item.branch === key).sort((a, b) => b.events - a.events);
    for (const point of points) {
      if (hashOf(point.world) !== point.hash) continue;
      try {
        await this.applyPoint(point);
        return { ...(await this.open(key)), recovered: true };
      } catch {
        // 这个点也不可用，继续尝试更早的。
      }
    }
    throw new StoreError('NO_RECOVERY', '没有可用的恢复点');
  }

  async rename(kind: 'timeline' | 'branch', key: string, name: string): Promise<void> {
    await this.db.run('readwrite', async (tx) => {
      if (kind === 'timeline') {
        const record = await tx.get('timelines', key);
        if (record !== undefined) tx.put('timelines', { ...record, name: cleanName(name, record.name) });
        return;
      }
      const record = await tx.get('branches', key);
      if (record !== undefined) tx.put('branches', { ...record, name: cleanName(name, record.name) });
    });
    if (kind === 'branch' && this.session?.key === key) this.session.branch = { ...this.session.branch, name: cleanName(name, this.session.branch.name) };
  }

  async deleteBranch(key: string): Promise<void> {
    if (this.session?.key === key) this.close();
    const unlock = await this.hooks.lock(`shinobi:${key}`);
    if (unlock === null) throw new StoreError('ALREADY_OPEN', '这条分支正在另一个标签页中打开');
    try {
      await this.db.run('readwrite', async (tx) => {
        const branches = await tx.all('branches');
        const record = branches.find((item) => item.key === key);
        if (record === undefined) return;
        await removeBranch(tx, key);
        if (branches.filter((item) => item.timeline === record.timeline).length === 1) tx.del('timelines', record.timeline);
      });
    } finally {
      unlock();
    }
  }

  async deleteTimeline(timeline: string): Promise<void> {
    const branches = (await this.db.run('readonly', (tx) => tx.all('branches'))).filter((item) => item.timeline === timeline);
    for (const branch of branches) await this.deleteBranch(branch.key);
  }

  async exportWorld(embed: boolean): Promise<Uint8Array> {
    const session = this.current();
    const timeline = await this.db.run('readonly', (tx) => tx.get('timelines', session.branch.timeline));
    return encodeWorld(timeline?.name ?? session.world.seed, session.world, session.events, session.mods, embed);
  }

  async importWorld(bytes: Uint8Array): Promise<Opened> {
    const installed = new Map((await this.db.run('readonly', (tx) => tx.all('mods'))).map((item) => [item.key, item.mod]));
    const file = await decodeWorld(bytes, installed);
    await this.db.run('readwrite', async (tx) => {
      for (const mod of file.mods) if (!installed.has(modKey(mod))) tx.put('mods', { key: modKey(mod), mod, installed: this.hooks.now() });
      return Promise.resolve();
    });
    return this.adopt(file.name, file.world, file.events, file.mods);
  }

  // ---------- 模组 ----------

  private async loadMods(keys: readonly string[]): Promise<Mod[]> {
    if (keys.length === 0) return [];
    const mods: Mod[] = [];
    const missing: string[] = [];
    const records = await this.db.run('readonly', async (tx) => {
      const out = [];
      for (const key of keys) out.push(await tx.get('mods', key));
      return out;
    });
    records.forEach((record, index) => {
      if (record === undefined) missing.push(keys[index].split('#')[0]);
      // 重新解析会重算哈希，被改动的包在这里被拦下。
      else mods.push(parseMod(JSON.stringify(record.mod)));
    });
    if (missing.length > 0) throw new StoreError('MISSING_MODS', `缺少模组：${missing.join('、')}`);
    return orderMods(mods);
  }

  async listMods(): Promise<ModInfo[]> {
    return this.db.run('readonly', async (tx) => {
      const [mods, branches, timelines] = [await tx.all('mods'), await tx.all('branches'), await tx.all('timelines')];
      return mods.sort((a, b) => a.installed - b.installed).map(({ key, mod }) => ({
        key, mod, usedBy: branches.filter((item) => item.mods.includes(key)).map((item) => `${timelines.find((timeline) => timeline.key === item.timeline)?.name ?? ''} · ${item.name}`),
      }));
    });
  }

  async installMod(bytes: Uint8Array): Promise<{ key: string; mod: Mod; already: boolean }> {
    const mod = parseMod(bytes);
    const key = modKey(mod);
    const already = await this.db.run('readwrite', async (tx) => {
      if ((await tx.get('mods', key)) !== undefined) return true;
      if ((await tx.keys('mods')).length >= 64) throw new StoreError('MOD_STORE_LIMIT', '最多安装 64 个模组');
      tx.put('mods', { key, mod, installed: this.hooks.now() });
      return false;
    });
    return { key, mod, already };
  }

  async removeMod(key: string): Promise<void> {
    const info = (await this.listMods()).find((item) => item.key === key);
    if (info !== undefined && info.usedBy.length > 0) throw new StoreError('MOD_IN_USE', `仍被使用：${info.usedBy.join('、')}`);
    await this.db.run('readwrite', async (tx) => {
      tx.del('mods', key);
      for (const set of await tx.all('sets')) if (set.mods.includes(key)) tx.put('sets', { ...set, mods: set.mods.filter((item) => item !== key) });
    });
  }

  async checkSet(keys: string[]): Promise<{ order: Mod[]; changes: Change[] }> {
    const order = await this.loadMods(keys);
    const { content, changes } = buildContent(order);
    trialBuild(content);
    return { order, changes };
  }

  async listSets(): Promise<SetRecord[]> {
    return this.db.run('readonly', (tx) => tx.all('sets'));
  }

  async saveSet(name: string, mods: string[]): Promise<SetRecord[]> {
    await this.checkSet(mods);
    await this.db.run('readwrite', async (tx) => {
      const sets = await tx.all('sets');
      const label = cleanName(name, '模组组合');
      const same = sets.find((item) => item.name === label);
      if (same === undefined && sets.length >= 8) throw new StoreError('SET_LIMIT', '最多保存 8 个组合');
      tx.put('sets', { key: same?.key ?? this.hooks.newId(), name: label, mods });
    });
    return this.listSets();
  }

  async deleteSet(key: string): Promise<SetRecord[]> {
    await this.db.run('readwrite', async (tx) => Promise.resolve(tx.del('sets', key)));
    return this.listSets();
  }

  async listDrafts(): Promise<{ key: string; draft: ModDraft; updated: number }[]> {
    return (await this.db.run('readonly', (tx) => tx.all('drafts'))).sort((a, b) => b.updated - a.updated);
  }

  async saveDraft(key: string, draft: ModDraft): Promise<void> {
    await this.db.run('readwrite', async (tx) => {
      const keys = await tx.keys('drafts');
      if (!keys.includes(key) && keys.length >= 16) throw new StoreError('DRAFT_LIMIT', '最多保存 16 份草稿');
      tx.put('drafts', { key, draft, updated: this.hooks.now() });
    });
  }

  async deleteDraft(key: string): Promise<void> {
    await this.db.run('readwrite', async (tx) => Promise.resolve(tx.del('drafts', key)));
  }

  /** 导出草稿：补权限、算哈希、完整校验并试建。 */
  async exportDraft(draft: ModDraft): Promise<{ mod: Mod; text: string }> {
    const mod = finishMod(draft);
    const { content } = buildContent([...(await this.dependenciesOf(mod)), mod]);
    trialBuild(content);
    return { mod, text: `${JSON.stringify(mod, null, 2)}\n` };
  }

  async tryDraft(draft: ModDraft, months: number): Promise<TrialReport> {
    const mod = finishMod(draft);
    return trialRun(buildContent([...(await this.dependenciesOf(mod)), mod]).content, Math.min(240, Math.max(1, months)), 'trial');
  }

  private async dependenciesOf(mod: Mod): Promise<Mod[]> {
    if (mod.manifest.dependencies.length === 0) return [];
    const all = (await this.listMods()).map((item) => item.mod);
    const found = new Map<string, Mod>();
    const collect = (item: Mod): void => {
      for (const need of item.manifest.dependencies) {
        const match = all.filter((other) => other.manifest.id === need.id).at(-1);
        if (match === undefined || found.has(need.id)) continue;
        found.set(need.id, match);
        collect(match);
      }
    };
    collect(mod);
    return [...found.values()];
  }
}

function putChunks(tx: Tx, key: string, events: readonly GameEvent[], from: number): void {
  for (let i = Math.floor(from / CHUNK); i * CHUNK < events.length; i += 1) tx.put('chunks', { key: [key, i], events: events.slice(i * CHUNK, (i + 1) * CHUNK) });
}

async function removeBranch(tx: Tx, key: string): Promise<void> {
  tx.del('branches', key);
  tx.del('chunks', chunkRange(key));
  for (const point of await tx.all('points')) if (point.branch === key) tx.del('points', point.key);
}
