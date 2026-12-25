import { useEffect, useState } from 'preact/hooks';
import { connect, RemoteError } from '../worker/protocol';
import { check } from '../engine/commands';
import { INTERRUPTS, type Interrupt } from '../engine/advance';
import { reasonText } from '../engine/reasons';
import { buildContent } from '../mods/build';
import type { AdvanceResult, BranchInfo, Opened } from '../store/service';
import type { Mod, ModDraft } from '../mods/schema';
import type { Command, Content, GameEvent, World } from './model';
import { type Cue, cuesFor } from './cues';
import { play, playAll, tune } from './sound';
import { tuneMusic } from './music';
import { INTRO, LESSONS, lessonsBy } from './guide';
import { eventText, Names, plain } from './text';

export const service = connect(new Worker(new URL('../worker/worker.ts', import.meta.url), { type: 'module' }));

export type Screen = 'menu' | 'new' | 'game' | 'mods' | 'editor';
export const PAGES = {
  home: '近况', map: '地图', people: '人物', skills: '修行', contracts: '合约', combat: '交锋', family: '家族', nations: '天下', mystery: '秘境', intel: '情报', chronicle: '编年史', lore: '风物志', saves: '存档', settings: '设置',
} as const;
export type Page = keyof typeof PAGES;

export interface Game { branch: BranchInfo; world: World; content: Content; events: GameEvent[]; mods: Mod[] }
export interface Notice { kind: 'ok' | 'bad'; text: string; id: number }
export interface Busy { label: string; done: number; total: number; cancel: boolean }
export interface Preferences { view: 'known' | 'all'; interrupts: Interrupt[]; motion: boolean; guide: boolean; learned: string[]; seen: Page[]; sound: boolean; volume: number; music: boolean; musicVolume: number }
export interface State {
  screen: Screen; page: Page; game: Game | null; busy: Busy | null; notice: Notice | null; person: number | null; report: AdvanceResult | null;
  /** 打开下一页时要翻到的东西，例如 provinces:p4；那一页取走后清空。 */
  focus: string | null;
  prefs: Preferences; draft: { key: string; draft: ModDraft } | null;
}

const PREFS = 'shinobi-preferences';
const loudness = (value: unknown, base: number): number => (typeof value === 'number' && value >= 0 && value <= 100 ? value : base);
function loadPrefs(): Preferences {
  const base: Preferences = { view: 'known', interrupts: [...INTERRUPTS], motion: true, guide: true, learned: [], seen: [], sound: false, volume: 60, music: false, musicVolume: 50 };
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS) ?? '{}') as Partial<Preferences>;
    return {
      view: saved.view === 'all' ? 'all' : 'known', motion: saved.motion !== false, guide: saved.guide !== false,
      sound: saved.sound === true, volume: loudness(saved.volume, base.volume),
      music: saved.music === true, musicVolume: loudness(saved.musicVolume, base.musicVolume),
      learned: LESSONS.map((item) => item.id).filter((id) => Array.isArray(saved.learned) && saved.learned.includes(id)),
      seen: (Object.keys(INTRO) as Page[]).filter((page) => Array.isArray(saved.seen) && saved.seen.includes(page)),
      interrupts: Array.isArray(saved.interrupts) ? INTERRUPTS.filter((item) => saved.interrupts!.includes(item)) : base.interrupts,
    };
  } catch {
    return base;
  }
}

let state: State = { screen: 'menu', page: 'home', game: null, busy: null, notice: null, person: null, report: null, focus: null, prefs: loadPrefs(), draft: null };
tune(state.prefs);
tuneMusic(state.prefs);
const listeners = new Set<() => void>();
export const getState = (): State => state;
export function set(patch: Partial<State>): void {
  // 只有玩家自己换页才出声；开始、离开和推进时的换页都带着 game。
  if (state.screen === 'game' && patch.page !== undefined && patch.page !== state.page && !('game' in patch)) play('page');
  // 换页时没带目标，就清掉上一页没有取走的，免得以后翻到不相干的地方。
  state = { ...state, ...(patch.page === undefined ? {} : { focus: null }), ...patch };
  for (const listener of [...listeners]) listener();
}
export function useStore(): State {
  const [, bump] = useState(0);
  useEffect(() => {
    const listener = (): void => bump((value) => value + 1);
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, []);
  return state;
}
export function useGame(): Game {
  const { game } = useStore();
  if (game === null) throw new Error('没有打开的世界');
  return game;
}

let notices = 0;
export function say(text: string, kind: Notice['kind'] = 'ok'): void {
  notices += 1;
  const id = notices;
  set({ notice: { kind, text, id } });
  setTimeout(() => {
    if (state.notice?.id === id) set({ notice: null });
  }, kind === 'ok' ? 6000 : 12000);
}
export const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** 运行一个需要等待的操作；出错时统一提示，并返回 undefined。 */
export async function attempt<T>(label: string, work: () => Promise<T>, cancel = false): Promise<T | undefined> {
  if (state.busy !== null) return undefined;
  set({ busy: { label, done: 0, total: 0, cancel } });
  try {
    return await work();
  } catch (error) {
    say(errorText(error), 'bad');
    return undefined;
  } finally {
    set({ busy: null });
  }
}
export const progress = (done: number, total: number): void => {
  if (state.busy !== null) set({ busy: { ...state.busy, done, total } });
};

export function savePrefs(patch: Partial<Preferences>): void {
  const prefs = { ...state.prefs, ...patch };
  localStorage.setItem(PREFS, JSON.stringify(prefs));
  tune(prefs);
  tuneMusic(prefs);
  set({ prefs });
}

/** 学会一步就记下；关掉指引后不再记。 */
export function learn(...ids: string[]): void {
  const { guide, learned } = state.prefs;
  const fresh = ids.filter((id) => !learned.includes(id));
  if (guide && fresh.length > 0) savePrefs({ learned: [...learned, ...fresh] });
}

export function enter(opened: Opened, page: Page = 'home'): void {
  set({ screen: 'game', page, person: null, report: null, game: { branch: opened.branch, world: opened.world, events: opened.events, mods: opened.mods, content: buildContent(opened.mods).content } });
}

export async function openBranch(key: string): Promise<void> {
  await attempt('打开世界', async () => {
    try {
      enter(await service.open(key));
    } catch (error) {
      if (!(error instanceof RemoteError) || error.code !== 'CORRUPT') throw error;
      const opened = await service.repair(key);
      enter(opened);
      say(`存档受损，已从恢复点还原到较早的月份。原因：${error.message}`, 'bad');
    }
  });
}

/** 命令能否执行；能则为 null，否则为中文原因。 */
export const problem = (game: Game, command: Command): string | null => {
  const code = check(game.world, game.content, command);
  return code === null ? null : reasonText(code);
};

/** 命令执行或推进之后，为发生的事出声。quiet 是没有要紧事时的声音。 */
function sound(before: World, after: World, events: readonly GameEvent[], quiet: readonly Cue[] = []): void {
  const me = before.player.id;
  const roads = new Set(before.crossroads.map((item) => item.id));
  const met = after.crossroads.some((item) => item.person === me && !roads.has(item.id));
  const cues = cuesFor(events, me, met ? ['choice'] : []);
  playAll(cues.length > 0 ? cues : quiet);
}

export async function act(command: Command, done?: string): Promise<boolean> {
  const result = await attempt('执行', () => service.command(command));
  if (result === undefined || state.game === null) return false;
  if ('code' in result) {
    play('refuse');
    say(reasonText(result.code), 'bad');
    return false;
  }
  sound(state.game.world, result.world, result.events);
  const game = { ...state.game, world: result.world, events: [...state.game.events, ...result.events] };
  set({ game });
  learn(...lessonsBy(command.type));
  const names = new Names(game.world, game.content);
  const text = result.events.slice(0, 3).map((event) => plain(game.world, eventText(names, event))).join(' ');
  say(text !== '' ? text : done ?? '已完成。');
  return true;
}

export async function advance(months: number): Promise<void> {
  const result = await attempt('推进', () => service.advance({ months, interrupts: state.prefs.interrupts }, progress), true);
  if (state.game === null) return;
  if (result === undefined) {
    // 推进途中失败：worker 已停在上次保存处，重新读取以保持一致。
    const reopened = await service.open(state.game.branch.key).catch(() => null);
    if (reopened !== null) set({ game: { ...state.game, world: reopened.world, events: reopened.events } });
    return;
  }
  sound(state.game.world, result.world, result.events, result.months > 0 ? ['month'] : []);
  set({ game: { ...state.game, world: result.world, events: [...state.game.events, ...result.events] }, report: result, page: months > 1 || result.reasons.length > 0 ? 'home' : state.page });
  // 直接推进等于默认了开局的人选。
  if (result.months > 0) learn('who', 'month');
}

export function leave(): void {
  void service.close();
  set({ screen: 'menu', game: null, person: null, report: null, page: 'home' });
}

export function download(name: string, content: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
