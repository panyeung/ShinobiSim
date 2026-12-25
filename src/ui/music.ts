import { musicUrl } from './audio';
import { type Mood, pickMood } from './audio-spec';
import { awake } from './sound';

/** 背景音乐：文件由外面提供，按情境循环播放。默认关闭；没有文件、没有打开或没有点过页面时，什么也不下载。 */

/** 音乐的上限。与两个叠在一起的提示声相加也不会破音。 */
const LOUD = 0.4;
/** 换一首时前一首渐弱、后一首渐强，约两秒。每过这么多秒，差距缩到约三分之一。 */
const EASE = 0.5;
const FADED = 2500;
/** 情境稳定这么久才换。连着点「过一个月」时，不会每过一季就换一首。 */
export const SETTLE = 4000;

interface Track { mood: Mood; element: HTMLAudioElement; gain: GainNode; timer: ReturnType<typeof setTimeout> | undefined }
let settings = { music: false, musicVolume: 0 };
let fitting: readonly Mood[] = [];
let settling: ReturnType<typeof setTimeout> | undefined;
let bus: GainNode | null = null;
let track: Track | null = null;
const fading = new Set<Track>();
/** 下载或解码失败的，改用下一首合适的。重新打开音乐时再试。 */
const broken = new Set<Mood>();

const level = (): number => LOUD * settings.musicVolume / 100;
const fade = (ctx: AudioContext, gain: GainNode, to: number): void => { gain.gain.setTargetAtTime(to, ctx.currentTime, EASE); };

function drop(old: Track): void {
  clearTimeout(old.timer);
  fading.delete(old);
  old.element.pause();
  old.element.removeAttribute('src');
  old.element.load();
  old.gain.disconnect();
}

function begin(ctx: AudioContext, mood: Mood): Track {
  const again = [...fading].find((item) => item.mood === mood);
  if (again !== undefined) {
    clearTimeout(again.timer);
    fading.delete(again);
    return again;
  }
  if (bus === null) {
    bus = ctx.createGain();
    bus.gain.value = level();
    bus.connect(ctx.destination);
  }
  const element = new Audio(musicUrl(mood)!);
  element.loop = true;
  // 音量由 gain 调，不用 element.volume：iPhone 上改它没有作用。
  const gain = ctx.createGain();
  gain.gain.value = 0;
  ctx.createMediaElementSource(element).connect(gain).connect(bus);
  const made: Track = { mood, element, gain, timer: undefined };
  element.addEventListener('error', () => {
    if (track !== made) return;
    broken.add(mood);
    track = null;
    drop(made);
    update();
  });
  return made;
}

/** 让正在放的与该放的一致。随时可以调用，任何情况下都不抛错。 */
function update(): void {
  try {
    const mood = settings.music && settings.musicVolume > 0 ? pickMood(fitting, (item) => musicUrl(item) !== null && !broken.has(item)) : null;
    if (mood === null && track === null) return;
    const ctx = awake();
    if (ctx === null) return;
    if (mood !== (track?.mood ?? null)) {
      const old = track;
      track = null;
      if (old !== null) {
        fade(ctx, old.gain, 0);
        fading.add(old);
        old.timer = setTimeout(() => drop(old), FADED);
      }
      if (mood !== null) {
        track = begin(ctx, mood);
        fade(ctx, track.gain, 1);
      }
    }
    // 浏览器不许播放时，下一次点击再试。
    if (track !== null && !document.hidden) void track.element.play().catch(() => undefined);
  } catch {
    // 放不出音乐不该影响游玩。
  }
}

/** 告诉播放器此刻合适的情境，最合适的在前。 */
export function hear(moods: readonly Mood[]): void {
  clearTimeout(settling);
  const change = (): void => { fitting = moods; update(); };
  if (track === null) change();
  else settling = setTimeout(change, SETTLE);
}

/** 换用新的设置。 */
export function tuneMusic(next: { music: boolean; musicVolume: number }): void {
  if (next.music && !settings.music) broken.clear();
  settings = { music: next.music, musicVolume: next.musicVolume };
  if (bus !== null) bus.gain.value = level();
  update();
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  // sound.ts 的监听先登记、先执行，到这里已经记下点过页面。
  window.addEventListener('click', (event) => { if (event.isTrusted) update(); }, { capture: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return update();
    track?.element.pause();
    for (const old of [...fading]) drop(old);
  });
}
