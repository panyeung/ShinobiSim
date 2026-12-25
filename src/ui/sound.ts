import { SOUND_DATA } from '../content/sounds';
import { cueUrl } from './audio';
import type { Layer, Sound } from './cue-schema';
import { type Cue, loudest } from './cues';

/** 提示声：content/audio/cues/ 里有同名文件就放文件，没有就当场合成。默认关闭；用户点过页面之后才建立 AudioContext。 */

/** 总音量的上限。检查保证每个声音至多 0.8，两个叠在一起也不到 0.9。 */
const LOUD = 0.55;
/** 同一种声音至少隔这么久；两种声音先后响起时也隔这么久。 */
export const GAP = 300;
/** 第一次用到一个文件时最多等这么久，等不到这次就用合成的。试听时多等一会儿。 */
const WAIT = 400;
const WAIT_PREVIEW = 4000;

let settings = { sound: false, volume: 0 };
let clicked = false;
let context: AudioContext | null = null;
let master: GainNode | null = null;
let hiss: AudioBuffer | null = null;
const last = new Map<Cue, number>();

const level = (): number => LOUD * settings.volume / 100;

/** 把一个声部接到 out 上。 */
function sing(ctx: BaseAudioContext, out: AudioNode, layer: Layer, start: number): void {
  const from = start + layer.at / 1000;
  const end = from + layer.length / 1000;
  let source: OscillatorNode | AudioBufferSourceNode;
  if (layer.wave === 'noise') {
    if (hiss === null || hiss.sampleRate !== ctx.sampleRate) {
      hiss = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = hiss.getChannelData(0);
      for (let index = 0; index < data.length; index += 1) data[index] = Math.random() * 2 - 1;
    }
    source = ctx.createBufferSource();
    source.buffer = hiss;
    source.loop = true;
  } else {
    source = ctx.createOscillator();
    source.type = layer.wave;
    const [low, high] = Array.isArray(layer.pitch) ? layer.pitch : [layer.pitch ?? 440, null];
    source.frequency.setValueAtTime(low, from);
    if (high !== null) source.frequency.exponentialRampToValueAtTime(high, end);
  }
  const swell = ctx.createGain();
  swell.gain.setValueAtTime(0, from);
  swell.gain.linearRampToValueAtTime(layer.gain, from + layer.attack / 1000);
  swell.gain.exponentialRampToValueAtTime(0.0001, end);
  let tail: AudioNode = source;
  if (layer.filter !== undefined) {
    const filter = ctx.createBiquadFilter();
    filter.type = layer.filter.kind;
    filter.frequency.value = layer.filter.at;
    // 高低通的 Q 以分贝计，-3 时没有共振峰，不会比原来更响。
    filter.Q.value = layer.filter.kind === 'bandpass' ? 1 : -3;
    tail = tail.connect(filter);
  }
  tail.connect(swell).connect(out);
  source.start(from);
  source.stop(end);
}
export function perform(ctx: BaseAudioContext, out: AudioNode, sound: Sound, start: number): void {
  for (const layer of sound.layers) sing(ctx, out, layer, start);
}

/** 解码好的文件；坏了的记为 null，改用合成的。 */
const tapes = new Map<Cue, AudioBuffer | null>();
const loading = new Map<Cue, Promise<void>>();
function load(ctx: BaseAudioContext, cue: Cue, url: string): Promise<void> {
  const old = loading.get(cue);
  if (old !== undefined) return old;
  const work = (async () => {
    try {
      const answer = await fetch(url);
      if (!answer.ok) throw new Error(String(answer.status));
      tapes.set(cue, await ctx.decodeAudioData(await answer.arrayBuffer()));
    } catch {
      tapes.set(cue, null);
    }
  })();
  loading.set(cue, work);
  return work;
}
/** 把文件调到与它替换的合成声音一样响。太轻的最多放大四倍，免得连底噪一起放大。 */
export function matched(peak: number, cue: Cue): number {
  return peak === 0 ? 0 : Math.min(4, loudest(SOUND_DATA[cue].layers).gain / peak);
}
function replay(ctx: BaseAudioContext, out: AudioNode, cue: Cue, tape: AudioBuffer, start: number): void {
  let peak = 0;
  for (let channel = 0; channel < tape.numberOfChannels; channel += 1) for (const value of tape.getChannelData(channel)) peak = Math.max(peak, Math.abs(value));
  const source = ctx.createBufferSource();
  source.buffer = tape;
  const gain = ctx.createGain();
  gain.gain.value = matched(peak, cue);
  source.connect(gain).connect(out);
  source.start(start);
}

/** 没有点过页面、或浏览器没有 WebAudio 时返回 null。 */
function open(): AudioContext | null {
  if (!clicked || typeof AudioContext === 'undefined') return null;
  if (context === null) {
    context = new AudioContext();
    master = context.createGain();
    master.connect(context.destination);
    master.gain.value = level();
  }
  return context;
}

/** 同上，并在浏览器暂停了声音时请它恢复。音乐也用这一个。 */
export function awake(): AudioContext | null {
  const ctx = open();
  if (ctx !== null && ctx.state !== 'running') void ctx.resume().catch(() => undefined);
  return ctx;
}

function sound(cue: Cue, delay: number, wait = WAIT): void {
  try {
    const now = performance.now();
    if (settings.volume === 0 || now - (last.get(cue) ?? -Infinity) < GAP) return;
    const ctx = open();
    if (ctx === null) return;
    last.set(cue, now);
    // 起点略微推后，免得开头被切掉。
    const due = ctx.currentTime + 0.02 + delay / 1000;
    const ring = (): void => {
      const [from, tape] = [Math.max(due, ctx.currentTime + 0.02), tapes.get(cue) ?? null];
      if (tape === null) perform(ctx, master!, SOUND_DATA[cue], from);
      else replay(ctx, master!, cue, tape, from);
    };
    const start = (): void => {
      const url = cueUrl(cue);
      if (url === null || tapes.has(cue)) return ring();
      void Promise.race([load(ctx, cue, url), new Promise((resolve) => setTimeout(resolve, wait))]).then(ring).catch(() => undefined);
    };
    if (ctx.state === 'running') start();
    // 浏览器暂停了声音：很快恢复就照常响，太迟就算了，不攒到以后一起响。
    else void ctx.resume().then(() => { if (performance.now() - now < 500) start(); }).catch(() => undefined);
  } catch {
    // 出不了声不该影响游玩。
  }
}

/** 出一个声音。关闭时什么也不做，任何情况下都不抛错。 */
export function play(cue: Cue): void {
  if (settings.sound) sound(cue, 0);
}
/** 依次出几个声音。 */
export function playAll(cues: readonly Cue[]): void {
  if (settings.sound) cues.forEach((cue, index) => sound(cue, index * GAP));
}
/** 设置页的试听：声音关着也能听。 */
export const preview = (cue: Cue): void => sound(cue, 0, WAIT_PREVIEW);

/** 换用新的设置。 */
export function tune(next: { sound: boolean; volume: number }): void {
  settings = { sound: next.sound, volume: next.volume };
  if (master !== null) master.gain.value = level();
}

/** 用户点了页面。有的浏览器只许在点击当时启动声音，所以开着声音时立刻准备好。 */
export function touched(): void {
  clicked = true;
  if (!settings.sound) return;
  try {
    awake();
  } catch {
    // 同上。
  }
}
if (typeof window !== 'undefined') window.addEventListener('click', (event) => { if (event.isTrusted) touched(); }, { capture: true });

