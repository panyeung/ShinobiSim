import { SOUND_DATA } from '../content/sounds';
import type { Layer, Sound } from './cue-schema';
import type { Cue } from './cues';

/** 声音全部当场合成，没有音频文件，也不联网。默认关闭；用户点过页面之后才建立 AudioContext。 */

/** 总音量的上限。检查保证每个声音至多 0.8，两个叠在一起也不到 0.9。 */
const LOUD = 0.55;
/** 同一种声音至少隔这么久；两种声音先后响起时也隔这么久。 */
export const GAP = 300;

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

function sound(cue: Cue, delay: number): void {
  try {
    const now = performance.now();
    if (settings.volume === 0 || now - (last.get(cue) ?? -Infinity) < GAP) return;
    const ctx = open();
    if (ctx === null) return;
    last.set(cue, now);
    // 起点略微推后，免得开头被切掉。
    const start = (): void => perform(ctx, master!, SOUND_DATA[cue], ctx.currentTime + 0.02 + delay / 1000);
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
export const preview = (cue: Cue): void => sound(cue, 0);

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
    const ctx = open();
    if (ctx !== null && ctx.state !== 'running') void ctx.resume().catch(() => undefined);
  } catch {
    // 同上。
  }
}
if (typeof window !== 'undefined') window.addEventListener('click', (event) => { if (event.isTrusted) touched(); }, { capture: true });

