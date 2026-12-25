import { inRealm, Sim } from '../engine/sim';
import { type Cue, CUE_IDS } from './cues';
import { seasonOf } from './lines';
import type { Game, Screen } from './store';

/**
 * 声音文件的规格，以及此刻该放哪一首音乐。界面、检查和收稿共用这一份，不碰页面。
 * 文件是 content/audio/cues/<提示声编号>.mp3 与 content/audio/music/<情境编号>.mp3。
 */
export const AUDIO_KINDS = {
  cues: { label: '提示声', from: 0, to: 4, bytes: 200 * 1024 },
  music: { label: '音乐', from: 30, to: 300, bytes: 6 * 1024 * 1024 },
} as const;
export type AudioKind = keyof typeof AUDIO_KINDS;

// ---------- 情境 ----------

type Playing = Pick<Game, 'world' | 'content' | 'events'>;
interface Scene { realm: boolean; captive: boolean; grief: boolean; war: boolean; season: string }
/** 亲人去世后，这么多个月里算在哀伤中。 */
const GRIEF = 6;
const during = (season: string) => (scene: Scene | null): boolean => scene?.season === season;

/** 越靠前越要紧。fits 判断此刻合不合适，scene 为空表示不在世界里。 */
export const MOODS = {
  menu: { label: '主菜单', note: '主菜单、新世界、模组与编辑器', fits: (scene: Scene | null) => scene === null },
  realm: { label: '灵界', note: '自己身在灵界', fits: (scene: Scene | null) => scene?.realm === true },
  captive: { label: '被俘', note: '自己正被囚禁', fits: (scene: Scene | null) => scene?.captive === true },
  grief: { label: '哀伤', note: '半年内有亲人去世', fits: (scene: Scene | null) => scene?.grief === true },
  war: { label: '战时', note: '所在国家正在交战', fits: (scene: Scene | null) => scene?.war === true },
  spring: { label: '春', note: '三月至五月', fits: during('spring') },
  summer: { label: '夏', note: '六月至八月', fits: during('summer') },
  autumn: { label: '秋', note: '九月至十一月', fits: during('autumn') },
  winter: { label: '冬', note: '十二月至二月', fits: during('winter') },
  calm: { label: '平常', note: '其余时候；合适的情境没有文件，也用它', fits: () => true },
} as const;
export type Mood = keyof typeof MOODS;
export const MOOD_IDS = Object.keys(MOODS) as Mood[];

function sceneOf({ world, content, events }: Playing): Scene {
  const player = world.player.id === null ? null : world.people[world.player.id];
  const me = player?.died === null ? player : null;
  let grief = false;
  if (me !== null) {
    // 只有近亲去世才会留在记忆里。
    const kept = new Set(me.memories.map((item) => item.event));
    for (let index = events.length - 1; index >= 0 && world.month - events[index].month < GRIEF && !grief; index -= 1) grief = events[index].type === 'death' && kept.has(events[index].id);
  }
  return {
    realm: me !== null && inRealm(me), captive: me !== null && me.captive !== null, grief,
    war: me !== null && new Sim(world, content).atWar(me), season: seasonOf((world.month % 12) + 1),
  };
}

/** 此刻合适的情境，最合适的在前，最后总是 calm。 */
export function moodsFor(screen: Screen, game: Playing | null): Mood[] {
  const scene = screen === 'game' && game !== null ? sceneOf(game) : null;
  return MOOD_IDS.filter((mood) => MOODS[mood].fits(scene));
}
/** 合适的里面第一个有文件的；都没有就安静。 */
export const pickMood = (fitting: readonly Mood[], has: (mood: Mood) => boolean): Mood | null => fitting.find(has) ?? null;

// ---------- 检查 ----------

/** 从 MP3 里读出来的事，见 tools/mp3.ts。 */
export interface Mp3 { seconds: number; rate: number; kbps: number; damaged: boolean }

const KNOWN: Record<AudioKind, readonly string[]> = { cues: CUE_IDS satisfies Cue[], music: MOOD_IDS };
/** 路径对不对，例如 music/spring.mp3。扩展名不在这里查。 */
export function pathIssues(path: string): string[] {
  const [kind, name, ...more] = path.replace(/\.\w+$/u, '').split('/');
  if (!Object.hasOwn(AUDIO_KINDS, kind) || name === undefined || more.length > 0) return ['放错了地方，提示声放在 cues，音乐放在 music，里面不再分文件夹'];
  const known = KNOWN[kind as AudioKind];
  return known.includes(name) ? [] : [`没有「${name}」这个${AUDIO_KINDS[kind as AudioKind].label}，只能是 ${known.join('、')}`];
}
const size = (bytes: number): string => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`);
/** 长度与大小。编码会在头尾各添一点空白，所以长度放宽 0.2 秒。 */
export function limitIssues(kind: AudioKind, sound: Mp3, bytes: number): string[] {
  const { label, from, to, bytes: most } = AUDIO_KINDS[kind];
  const out: string[] = [];
  if (sound.seconds > to + 0.2) out.push(`长 ${sound.seconds.toFixed(1)} 秒，${label}最长 ${to} 秒`);
  if (sound.seconds < from - 0.2) out.push(`长 ${sound.seconds.toFixed(1)} 秒，${label}至少 ${from} 秒`);
  if (bytes > most) out.push(`有 ${size(bytes)}，${label}最大 ${size(most)}，导出时把比特率调低`);
  return out;
}
/** 能用，但多半不好听的地方。 */
export function soundHints(sound: Mp3): string[] {
  return [
    ...(sound.damaged ? ['有读不懂的部分，或者没有下载完整，请听一遍，不对就重新导出'] : []),
    ...(sound.rate < 32000 ? [`采样率只有 ${sound.rate} 赫兹，听起来会发闷`] : []),
    ...(sound.kbps < 64 ? [`比特率只有 ${sound.kbps} kbps，听起来会粗糙`] : []),
  ];
}
