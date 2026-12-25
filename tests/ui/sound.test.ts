import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SOUND_DATA } from '../../src/content/sounds';
import { LIMITS, loudest, type Sound, soundIssues } from '../../src/ui/cue-schema';
import { CUE_IDS, cuesFor } from '../../src/ui/cues';

const event = (type: string, who: number[], weight: 1 | 2 | 3 = 1, data: Record<string, never> | object = {}) => ({ type, who, weight, data: data as Record<string, never> });
const fight = (result: string, sides: number[][]) => event('combat', sides.flat(), 3, { sides, result });

it('自己的事按要紧程度取至多两种，再轮到天下大事', () => {
  expect(cuesFor([event('contract_completed', [1]), event('technique_learned', [1, 2]), event('birth', [9, 1, 2], 3)], 1)).toEqual(['birth', 'learn']);
  expect(cuesFor([event('death', [5], 3), event('war_declared', [6, 7], 3), event('contract_completed', [1], 2)], 1)).toEqual(['coin', 'death']);
  expect(cuesFor([event('death', [1], 3), event('death', [5], 3)], 1, ['choice'])).toEqual(['death', 'choice']);
});

it('别人的寻常事不出声；旁观时只听天下大事', () => {
  expect(cuesFor([event('death', [5], 2), event('contract_completed', [5]), event('spent_time', [1, 2]), event('technique_learned', [2, 1], 2), fight('win', [[4], [5]])], 1)).toEqual([]);
  expect(cuesFor([event('birth', [5, 6], 2), event('war_declared', [6, 7], 3)], null)).toEqual(['war']);
});

it('胜负看自己站在哪一边，平手和脱身不出声', () => {
  expect(cuesFor([fight('win', [[1], [2]])], 1)).toEqual(['victory']);
  expect(cuesFor([fight('win', [[2], [1]])], 1)).toEqual(['defeat']);
  expect(cuesFor([fight('lose', [[2], [3, 1]])], 1)).toEqual(['victory']);
  expect(cuesFor([fight('draw', [[1], [2]]), fight('escaped', [[1], [2]])], 1)).toEqual([]);
  expect(cuesFor([event('captured', [1, 2], 3)], 1)).toEqual(['defeat']);
  expect(cuesFor([event('captured', [2, 1], 3)], 1)).toEqual([]);
});

it('每个用处都有一份合格的声音', () => {
  expect(readdirSync('content/sounds').sort()).toEqual(CUE_IDS.map((cue) => `${cue}.json`).sort());
  for (const cue of CUE_IDS) {
    const raw = JSON.parse(readFileSync(`content/sounds/${cue}.json`, 'utf8')) as unknown;
    expect(soundIssues(cue, raw)).toEqual([]);
    expect(SOUND_DATA[cue]).toEqual(raw);
  }
  expect(loudest(SOUND_DATA.page.layers).gain).toBeLessThan(0.1);
});

const good = { wave: 'sine', at: 0, length: 200, pitch: 440, gain: 0.3, attack: 5 };
const issues = (layers: unknown, more: object = {}, name = 'coin'): string => soundIssues(name, { id: 'coin', note: '铜钱', layers, ...more }).map((item) => `${item.at} ${item.message}`).join('\n');
it.each([
  ['太长', [{ ...good, at: 2900 }], '最长 3000 毫秒'],
  ['太响', [good, good, good], '不能超过 0.8'],
  ['声部太多', Array.from({ length: LIMITS.layers + 1 }, (_, index) => ({ ...good, at: index * 200 })), '最多 8 个声部'],
  ['没有声部', [], '至少要有一个声部'],
  ['波形写错', [{ ...good, wave: 'bell' }], 'layers.0.wave 只能是'],
  ['多余的字段', [{ ...good, volume: 1 }], '没有这些字段：volume'],
  ['音高写错', [{ ...good, pitch: [440] }], 'layers.0.pitch 要写成'],
  ['缺音高', [{ ...good, pitch: undefined }], '缺少音高'],
  ['噪声写了音高', [{ ...good, wave: 'noise' }], '噪声没有音高'],
  ['起音比全长还久', [{ ...good, attack: 200 }], '要比 length 短'],
  ['缺音量', [{ ...good, gain: undefined }], '要写成数字：音量'],
])('检查拒绝：%s', (_name, layers, message) => {
  expect(issues(layers)).toContain(message);
  expect(issues(layers)).not.toMatch(/Invalid|expected|Unrecognized/);
});
it('检查拒绝编号与文件名不符、没有登记的用处；先后响起的声部不算叠加', () => {
  expect(issues([good], {}, 'learn')).toContain('应为 coin.json');
  expect(issues([good], { id: 'rain' })).toContain('没有这个用处');
  expect(soundIssues('coin', null)[0].message).toContain('花括号');
  expect(issues([good, { ...good, at: 200 }, { ...good, at: 400 }])).toBe('');
});

/** 只记下建立了几个声源的假 AudioContext。 */
function fakeAudio(state = 'running') {
  const made = { contexts: 0, sources: 0, level: () => 0 };
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = (extra: object = {}) => ({ connect: (next: unknown) => next, start() {}, stop() {}, frequency: param(), gain: param(), Q: param(), ...extra });
  const source = () => { made.sources += 1; return node(); };
  vi.stubGlobal('AudioContext', class {
    state = state; currentTime = 0; sampleRate = 100; destination = {}; first = true;
    constructor() { made.contexts += 1; }
    resume() { return new Promise(() => undefined); }
    createOscillator = source; createBufferSource = source; createBiquadFilter = node;
    createBuffer = () => ({ sampleRate: 100, getChannelData: () => new Float32Array(100) });
    createGain() { const gain = node(); if (this.first) { this.first = false; made.level = () => gain.gain.value; } return gain; }
  });
  return made;
}
beforeEach(() => vi.resetModules());
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const layers = (cue: keyof typeof SOUND_DATA): number => (SOUND_DATA[cue] as Sound).layers.length;

it('关着时不出声，也不建立 AudioContext；试听例外', async () => {
  const made = fakeAudio();
  const { play, preview, touched, tune } = await import('../../src/ui/sound');
  tune({ sound: false, volume: 60 });
  touched();
  play('coin');
  expect(made).toMatchObject({ contexts: 0, sources: 0 });
  preview('coin');
  expect(made).toMatchObject({ contexts: 1, sources: layers('coin') });
});

it('没有点过页面时不建立 AudioContext；同一种声音 300 毫秒内只响一次', async () => {
  vi.useFakeTimers();
  const made = fakeAudio();
  const { play, playAll, touched, tune } = await import('../../src/ui/sound');
  tune({ sound: true, volume: 60 });
  play('coin');
  expect(made.contexts).toBe(0);
  touched();
  play('coin');
  play('coin');
  expect(made).toMatchObject({ contexts: 1, sources: layers('coin') });
  vi.advanceTimersByTime(301);
  playAll(['coin', 'learn']);
  expect(made.sources).toBe(layers('coin') * 2 + layers('learn'));
  expect(made.level()).toBeGreaterThan(0);
  tune({ sound: true, volume: 0 });
  expect(made.level()).toBe(0);
  play('war');
  expect(made.sources).toBe(layers('coin') * 2 + layers('learn'));
});

it('没有 WebAudio、或它出错时不影响游玩', async () => {
  const { play, preview, touched, tune } = await import('../../src/ui/sound');
  tune({ sound: true, volume: 60 });
  expect(() => { touched(); play('war'); preview('coin'); }).not.toThrow();
  vi.stubGlobal('AudioContext', class { constructor() { throw new Error('不许'); } });
  expect(() => { touched(); play('war'); preview('coin'); }).not.toThrow();
});

async function storeWith(saved: string | null) {
  vi.stubGlobal('Worker', class { postMessage() {} });
  vi.stubGlobal('localStorage', { getItem: () => saved, setItem() {} });
  return (await import('../../src/ui/store')).getState().prefs;
}
it('旧的偏好没有声音两项时补上默认值，坏值不采用', async () => {
  expect(await storeWith(null)).toMatchObject({ sound: false, volume: 60 });
  vi.resetModules();
  expect(await storeWith('{"view":"all","motion":false}')).toMatchObject({ view: 'all', motion: false, sound: false, volume: 60 });
  vi.resetModules();
  expect(await storeWith('{"sound":true,"volume":25}')).toMatchObject({ sound: true, volume: 25 });
  vi.resetModules();
  expect(await storeWith('{"sound":"yes","volume":900}')).toMatchObject({ sound: false, volume: 60 });
});
