import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOUND_DATA } from '../../src/content/sounds';
import type { GameEvent } from '../../src/engine/types';
import { createContent } from '../../src/engine/registry';
import { createWorld } from '../../src/engine/worldgen';
import { limitIssues, type Mood, moodsFor, pathIssues, pickMood, soundHints } from '../../src/ui/audio-spec';
import { otherFormat, readMp3 } from '../../tools/mp3';

describe('情境', () => {
  const content = createContent();
  const world = createWorld(content, { seed: 'moods', start: 0, scenario: null })!.world;
  const game = { world, content, events: [] as GameEvent[] };
  const me = world.people.find((person) => person.died === null)!;
  world.player.id = me.id;
  const at = (month: number) => { world.month = month; return moodsFor('game', game); };

  it('平日只看季节，最后总有 calm；不在世界里时用主菜单', () => {
    expect([0, 1, 2, 4, 5, 7, 8, 10, 11, 12].map((month) => at(month)[0])).toEqual(['winter', 'winter', 'spring', 'spring', 'summer', 'summer', 'autumn', 'autumn', 'winter', 'winter']);
    expect(at(3)).toEqual(['spring', 'calm']);
    expect(moodsFor('menu', null)).toEqual(['menu', 'calm']);
    expect(moodsFor('editor', game)).toEqual(['menu', 'calm']);
  });

  it('几件事同时成立时按要紧程度排；去世后或旁观时只剩季节', () => {
    const [nation] = world.nations;
    const old = { ...me };
    me.loc = world.settlements.find((item) => nation.members.includes(item.id))!.province;
    world.wars.push({ aggressor: nation.id, defender: 'none' } as (typeof world.wars)[number]);
    me.captive = { by: 1, since: 3 };
    me.memories = [{ event: 900, month: 1, salience: 10000 }];
    const events = [{ id: 900, type: 'death', month: 1 }] as GameEvent[];
    const now = (month: number) => { world.month = month; return moodsFor('game', { ...game, events }); };
    expect(now(3)).toEqual(['captive', 'grief', 'war', 'spring', 'calm']);
    expect(now(6)).toContain('grief');
    expect(now(7)).not.toContain('grief');
    me.loc = 'e1';
    expect(now(3)).toEqual(['realm', 'captive', 'grief', 'spring', 'calm']);
    me.died = 3;
    expect(now(3)).toEqual(['spring', 'calm']);
    Object.assign(me, old);
    world.wars.pop();
    world.player.id = null;
    expect(now(3)).toEqual(['spring', 'calm']);
    world.player.id = me.id;
  });

  it('没有文件就用下一个合适的，再用 calm，再没有就安静', () => {
    const fitting: Mood[] = ['war', 'winter', 'calm'];
    const pick = (...have: Mood[]) => pickMood(fitting, (mood) => have.includes(mood));
    expect([pick('war', 'winter', 'calm'), pick('winter', 'calm'), pick('calm', 'grief'), pick('grief'), pick()]).toEqual(['war', 'winter', 'calm', null, null]);
  });
});

/** 无声的 MP3：帧头正确，其余全是零。 */
const frame = (head: number[], length: number): number[] => [...head, ...Array.from({ length: length - 4 }, () => 0)];
const mono = frame([0xff, 0xfb, 0x90, 0xc0], 417); // 44100 赫兹，128 kbps
const slow = frame([0xff, 0xf3, 0x40, 0xc0], 144); // 22050 赫兹，32 kbps，少算不足一字节的部分
const times = (count: number, one: number[]): number[] => Array.from({ length: count }, () => one).flat();
const bytes = (...parts: number[][]) => new Uint8Array(parts.flat());
const text = (value: string): number[] => [...value].map((char) => char.charCodeAt(0));

describe('读 MP3', () => {
  it('算出长度、采样率和比特率', () => {
    const sound = readMp3(bytes(times(100, mono)))!;
    expect(sound.seconds).toBeCloseTo((100 * 1152) / 44100, 5);
    expect(sound).toMatchObject({ rate: 44100, kbps: 128, damaged: false });
    const low = readMp3(bytes(times(50, slow.slice(0, 104))))!;
    expect(low).toMatchObject({ rate: 22050, kbps: 32 });
    expect(low.seconds).toBeCloseTo((50 * 576) / 22050, 5);
  });
  it('跳过开头和结尾的标签，说明帧不算长度，中间坏了会指出', () => {
    const info = [...mono];
    info.splice(21, 4, ...text('Xing'));
    const tag = [...text('ID3'), 4, 0, 0, 0, 0, 1, 2, ...times(130, [0xff])];
    const sound = readMp3(bytes(tag, info, times(20, mono), text('TAG'), times(125, [32])))!;
    expect(sound.seconds).toBeCloseTo((20 * 1152) / 44100, 5);
    expect(sound.damaged).toBe(false);
    // 说明帧写着二十帧，只剩十帧，是没有下载完整。
    info.splice(25, 8, 0, 0, 0, 1, 0, 0, 0, 20);
    expect(readMp3(bytes(info, times(20, mono)))!.damaged).toBe(false);
    expect(readMp3(bytes(info, times(10, mono)))!.damaged).toBe(true);
    expect(readMp3(bytes(times(5, mono), text('坏掉了'), times(5, mono)))!.damaged).toBe(true);
  });
  it('认出别的格式和读不懂的文件', () => {
    expect(readMp3(bytes(text('RIFF....WAVEfmt '), times(900, [0])))).toBeNull();
    expect(readMp3(new Uint8Array())).toBeNull();
    expect(['RIFF', 'OggS', 'fLaC', '....ftyp', 'ID3'].map((head) => otherFormat(bytes(text(head))))).toEqual(['wav', 'ogg', 'flac', 'm4a', null]);
  });
});

it('指出放错地方、名字不对、太长太短和过大的文件', () => {
  expect(pathIssues('music/spring.mp3')).toEqual([]);
  expect(pathIssues('cues/coin.MP3')).toEqual([]);
  expect(pathIssues('music/coin.mp3')[0]).toContain('没有「coin」');
  for (const path of ['coin.mp3', 'songs/coin.mp3', 'cues/a/coin.mp3', 'constructor/coin.mp3']) expect(pathIssues(path)[0]).toContain('放错了地方');
  const sound = { seconds: 4.1, rate: 44100, kbps: 128, damaged: false };
  expect(limitIssues('cues', sound, 1000)).toEqual([]);
  expect(limitIssues('cues', { ...sound, seconds: 9 }, 300_000)).toHaveLength(2);
  expect(limitIssues('music', sound, 1000)[0]).toContain('至少 30 秒');
  expect(soundHints(sound)).toEqual([]);
  expect(soundHints({ ...sound, rate: 22050, kbps: 32, damaged: true })).toHaveLength(3);
});

// ---------- 播放 ----------

class Node_ { gain = { value: 0, target: null as number | null, setTargetAtTime(to: number) { this.target = to; } }; connect<T>(next: T): T { return next; } disconnect() {} }
/** 只记下发生了什么的假浏览器。 */
function fake(files: Record<string, string>, tape: number[] | null = [0.5, -1]) {
  const made = { gains: [] as Node_[], tapes: 0, waves: 0, songs: [] as { src: string; playing: boolean; loop: boolean; fail: () => void }[] };
  const listeners: Record<string, (event: object) => void> = {};
  const listen = (name: string, run: (event: object) => void): void => { listeners[name] = run; };
  const page = { hidden: false, addEventListener: listen };
  vi.doMock('../../src/ui/audio', () => ({ cueUrl: (id: string) => files[`cues/${id}`] ?? null, musicUrl: (id: string) => files[`music/${id}`] ?? null }));
  vi.stubGlobal('window', { addEventListener: (name: string, run: (event: object) => void) => { const before = listeners[name]; listeners[name] = (event) => { before?.(event); run(event); }; } });
  vi.stubGlobal('document', page);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => { await Promise.resolve(); return { ok: url !== 'missing', status: 404, arrayBuffer: async () => Promise.resolve(new ArrayBuffer(1)) }; }));
  vi.stubGlobal('AudioContext', class {
    state = 'running'; currentTime = 0; sampleRate = 100; destination = {};
    createGain() { const gain = new Node_(); Object.assign(gain.gain, { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }); made.gains.push(gain); return gain; }
    createMediaElementSource() { return new Node_(); }
    createBufferSource() { return { set buffer(_: unknown) { made.tapes += 1; }, connect: <T>(next: T) => next, start() {}, stop() {} }; }
    createOscillator() { made.waves += 1; return { frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: <T>(next: T) => next, start() {}, stop() {} }; }
    createBiquadFilter() { return { frequency: {}, Q: {}, connect: <T>(next: T) => next }; }
    async decodeAudioData() { await Promise.resolve(); if (tape === null) throw new Error('坏'); return { numberOfChannels: 1, getChannelData: () => new Float32Array(tape) }; }
  });
  vi.stubGlobal('Audio', class {
    loop = false; playing = false; fail = () => {};
    constructor(public src: string) { made.songs.push(this); }
    addEventListener(_: string, run: () => void) { this.fail = run; }
    async play() { this.playing = true; return Promise.resolve(); }
    pause() { this.playing = false; }
    removeAttribute() { this.src = ''; }
    load() {}
  });
  const click = (): void => listeners.click({ isTrusted: true });
  const hide = (hidden: boolean): void => { page.hidden = hidden; listeners.visibilitychange({}); };
  return { made, click, hide, playing: () => made.songs.filter((song) => song.playing).map((song) => song.src) };
}
beforeEach(() => { vi.resetModules(); vi.useFakeTimers(); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.doUnmock('../../src/ui/audio'); });

describe('提示声的文件', () => {
  it('有文件就放文件，只下载一次，并调到与合成的一样响', async () => {
    const { made, click } = fake({ 'cues/coin': 'coin' });
    const { matched, play, tune } = await import('../../src/ui/sound');
    tune({ sound: true, volume: 60 });
    click();
    expect(fetch).not.toHaveBeenCalled();
    play('coin');
    await vi.advanceTimersByTimeAsync(500);
    play('coin');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(made).toMatchObject({ tapes: 2, waves: 0 });
    expect(made.gains.at(-1)!.gain.value).toBe(matched(1, 'coin'));
    for (const cue of Object.keys(SOUND_DATA) as (keyof typeof SOUND_DATA)[]) for (const peak of [0, 0.001, 0.3, 1]) expect(matched(peak, cue) * peak).toBeLessThanOrEqual(0.8);
  });
  it.each([['找不到', 'missing', [1]], ['解不开', 'bad', null]])('文件%s时用合成的', async (_, url, tape) => {
    const { made, click } = fake({ 'cues/coin': url }, tape);
    const { play, tune } = await import('../../src/ui/sound');
    tune({ sound: true, volume: 60 });
    click();
    play('coin');
    await vi.advanceTimersByTimeAsync(10);
    expect(made.tapes).toBe(0);
    expect(made.waves).toBeGreaterThan(0);
  });
  it('下载太慢时这一次用合成的', async () => {
    const { made, click } = fake({ 'cues/coin': 'coin' });
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    const { play, tune } = await import('../../src/ui/sound');
    tune({ sound: true, volume: 60 });
    click();
    play('coin');
    await vi.advanceTimersByTimeAsync(300);
    expect(made.waves).toBe(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(made.waves).toBeGreaterThan(0);
  });
});

describe('背景音乐', () => {
  const on = { music: true, musicVolume: 50 };
  it('没有打开或没有点过页面时，什么也不下载', async () => {
    const { made, click } = fake({ 'music/calm': 'calm' });
    const { hear, tuneMusic } = await import('../../src/ui/music');
    hear(['menu', 'calm']);
    click();
    expect(made.songs).toEqual([]);
    tuneMusic(on);
    expect(made.songs).toHaveLength(1);
    expect(made.songs[0].loop).toBe(true);
  });
  it('点过页面才开始；情境稳定后才换，一首渐弱一首渐强', async () => {
    const { made, click, playing } = fake({ 'music/spring': 'spring', 'music/war': 'war' });
    const { hear, SETTLE, tuneMusic } = await import('../../src/ui/music');
    tuneMusic(on);
    hear(['spring', 'calm']);
    expect(made.songs).toEqual([]);
    click();
    expect(playing()).toEqual(['spring']);
    hear(['war', 'spring', 'calm']);
    vi.advanceTimersByTime(SETTLE - 1);
    hear(['spring', 'calm']);
    vi.advanceTimersByTime(SETTLE);
    expect(made.songs).toHaveLength(1);
    hear(['war', 'spring', 'calm']);
    vi.advanceTimersByTime(SETTLE);
    expect(playing()).toEqual(['spring', 'war']);
    expect(made.gains.slice(-2).map((node) => node.gain.target)).toEqual([0, 1]);
    vi.advanceTimersByTime(3000);
    expect(playing()).toEqual(['war']);
    tuneMusic({ ...on, music: false });
    vi.advanceTimersByTime(3000);
    expect(playing()).toEqual([]);
  });
  it('看不见页面时暂停，回来接着放', async () => {
    const { made, click, hide, playing } = fake({ 'music/calm': 'calm' });
    const { hear, tuneMusic } = await import('../../src/ui/music');
    tuneMusic(on);
    hear(['calm']);
    click();
    hide(true);
    expect(playing()).toEqual([]);
    hide(false);
    expect(playing()).toEqual(['calm']);
    expect(made.songs).toHaveLength(1);
  });
  it('放不出来的换成下一首合适的；没有声音功能时不影响游玩', async () => {
    const { made, click, playing } = fake({ 'music/war': 'war', 'music/calm': 'calm' });
    const { hear, tuneMusic } = await import('../../src/ui/music');
    tuneMusic(on);
    hear(['war', 'calm']);
    click();
    made.songs[0].fail();
    expect(playing()).toEqual(['calm']);
    made.songs[1].fail();
    expect(playing()).toEqual([]);
    vi.stubGlobal('Audio', undefined);
    expect(() => { tuneMusic({ ...on, music: false }); tuneMusic(on); }).not.toThrow();
  });
});

it('旧的偏好没有音乐两项时补上默认值，坏值不采用', async () => {
  const prefs = async (saved: string) => {
    vi.resetModules();
    vi.stubGlobal('Worker', class { postMessage() {} });
    vi.stubGlobal('localStorage', { getItem: () => saved, setItem() {} });
    return (await import('../../src/ui/store')).getState().prefs;
  };
  expect(await prefs('{"sound":true,"volume":25}')).toMatchObject({ sound: true, volume: 25, music: false, musicVolume: 50 });
  expect(await prefs('{"music":true,"musicVolume":0}')).toMatchObject({ sound: false, volume: 60, music: true, musicVolume: 0 });
  expect(await prefs('{"music":1,"musicVolume":"大"}')).toMatchObject({ music: false, musicVolume: 50 });
});
