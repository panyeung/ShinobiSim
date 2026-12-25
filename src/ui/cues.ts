import { z } from 'zod';
import type { GameEvent } from './model';

/**
 * 什么时候出声。这里登记每个声音的用处，越靠前越要紧；声音本身在 content/sounds/ 里，每个一份文件。
 * 新增一个用处：在这里加一行，再在 cuesFor 里写明由什么事引出。
 */
export interface CueSpec { label: string; note: string }
export const CUES = {
  death: { label: '有人去世', note: '自己去世，或天下皆知的人去世' },
  birth: { label: '孩子出生', note: '自己的孩子出生' },
  defeat: { label: '落败', note: '自己一方打输、被俘，或被异兽所伤' },
  victory: { label: '得胜', note: '自己一方打赢，或制服异兽' },
  choice: { label: '人生岔路', note: '有事等自己拿主意' },
  echo: { label: '往事重来', note: '多年前的选择有了回响' },
  war: { label: '开战', note: '两国开战' },
  learn: { label: '学会招式', note: '自己学会新的招式' },
  coin: { label: '完成合约', note: '自己完成合约，拿到酬金' },
  refuse: { label: '做不到', note: '点了眼下做不到的事' },
  month: { label: '过一个月', note: '时间推进，又没有更要紧的事' },
  page: { label: '换页', note: '换到别的页面；最常听见，要非常轻' },
} as const satisfies Record<string, CueSpec>;
export type Cue = keyof typeof CUES;
export const CUE_IDS = Object.keys(CUES) as Cue[];

// ---------- 由发生的事选声音 ----------

type Happening = Pick<GameEvent, 'type' | 'who' | 'data' | 'weight'>;

function cueOf({ type, who, data }: Happening, me: number | null): Cue | null {
  const first = who[0] === me;
  switch (type) {
    case 'death': return 'death';
    case 'birth': return 'birth';
    case 'war_declared': return 'war';
    case 'captured': return first ? 'defeat' : null;
    case 'creature_slain': return first ? 'victory' : null;
    case 'creature_encounter': return !first ? null : data.outcome === 'mauled' ? 'defeat' : 'victory';
    case 'combat': {
      const side = (data.sides as number[][]).findIndex((ids) => me !== null && ids.includes(me));
      if (side < 0 || (data.result !== 'win' && data.result !== 'lose')) return null;
      return (data.result === 'win') === (side === 0) ? 'victory' : 'defeat';
    }
    case 'rule_offered': return first ? 'choice' : null;
    case 'story_begun': return first ? 'choice' : null;
    case 'story_ended': return first ? 'echo' : null;
    case 'life_echo': return first ? 'echo' : null;
    case 'technique_learned': return first ? 'learn' : null;
    case 'contract_completed': return first ? 'coin' : null;
    default: return null;
  }
}

/** 一批事里最要紧的至多两种声音：先是自己的事，再是天下大事（weight 为 3）。mine 是不由事件记录的、自己的声音。 */
export function cuesFor(events: readonly Happening[], meId: number | null, mine: readonly Cue[] = []): Cue[] {
  const own = new Set<Cue>(mine);
  const world = new Set<Cue>();
  for (const event of events) {
    const involved = meId !== null && event.who.includes(meId);
    if (!involved && event.weight < 3) continue;
    const cue = cueOf(event, meId);
    if (cue !== null) (involved ? own : world).add(cue);
  }
  return [...CUE_IDS.filter((cue) => own.has(cue)), ...CUE_IDS.filter((cue) => world.has(cue) && !own.has(cue))].slice(0, 2);
}

// ---------- 声音的格式 ----------

export const LIMITS = { total: 3000, layers: 8, gain: 0.8 } as const;
const number = (min: number, max: number, what: string) => z.number({ error: `要写成数字：${what}` }).min(min, `太小，最小 ${min}（${what}）`).max(max, `太大，最大 ${max}（${what}）`);
const only = (issue: { code?: string; keys?: unknown }): string => (issue.code === 'unrecognized_keys' ? `没有这些字段：${(issue.keys as string[]).join('、')}` : '要写成一个对象，用花括号');
const hertz = number(30, 8000, '音高，单位赫兹');
const layer = z.strictObject({
  wave: z.enum(['sine', 'triangle', 'square', 'sawtooth', 'noise'], { error: '只能是 sine、triangle、square、sawtooth、noise' }),
  at: number(0, LIMITS.total, '从第几毫秒开始'),
  length: number(20, LIMITS.total, '响多少毫秒'),
  pitch: z.union([hertz, z.tuple([hertz, hertz])], { error: '要写成一个 30 到 8000 的数，或两个数的数组 [从, 到]' }).optional(),
  gain: number(0.01, 1, '音量'),
  attack: number(2, LIMITS.total, '用多少毫秒升到最响，太短会有爆音'),
  filter: z.strictObject({
    kind: z.enum(['lowpass', 'bandpass', 'highpass'], { error: '只能是 lowpass、bandpass、highpass' }),
    at: number(30, 16000, '滤波的频率，单位赫兹'),
  }, { error: only }).optional(),
}, { error: only });
export const soundSchema = z.strictObject({
  id: z.enum(CUE_IDS, { error: `没有这个用处，只能是 ${CUE_IDS.join('、')}` }),
  note: z.string({ error: '要用一句中文写明用途' }).min(1, '要用一句中文写明用途').max(60, '太长，最多 60 字'),
  layers: z.array(layer, { error: '要写成一组声部，用方括号' }).min(1, '至少要有一个声部').max(LIMITS.layers, `最多 ${LIMITS.layers} 个声部`),
}, { error: only });
export type Sound = z.infer<typeof soundSchema>;
export type Layer = Sound['layers'][number];

/** 同时在响的声部，音量加起来最多是多少，发生在第几毫秒。 */
export function loudest(layers: readonly Layer[]): { at: number; gain: number } {
  return layers.map(({ at }) => ({ at, gain: layers.reduce((sum, item) => (item.at <= at && at < item.at + item.length ? sum + item.gain : sum), 0) }))
    .reduce((top, item) => (item.gain > top.gain ? item : top), { at: 0, gain: 0 });
}

/** 一份声音文件的全部问题；name 是不带扩展名的文件名。 */
export function soundIssues(name: string, raw: unknown): { at: string; message: string }[] {
  const parsed = soundSchema.safeParse(raw);
  if (!parsed.success) return parsed.error.issues.map((issue) => ({ at: issue.path.join('.'), message: issue.message }));
  const { id, layers } = parsed.data;
  const out: { at: string; message: string }[] = [];
  if (id !== name) out.push({ at: 'id', message: `文件名要与编号一致，应为 ${id}.json` });
  layers.forEach((item, index) => {
    const at = `layers.${index}`;
    if (item.at + item.length > LIMITS.total) out.push({ at, message: `到第 ${item.at + item.length} 毫秒才结束，整个声音最长 ${LIMITS.total} 毫秒` });
    if (item.attack >= item.length) out.push({ at: `${at}.attack`, message: '要比 length 短，否则还没响起来就结束了' });
    if (item.wave === 'noise' && item.pitch !== undefined) out.push({ at: `${at}.pitch`, message: '噪声没有音高，删掉 pitch，用 filter 决定明暗' });
    if (item.wave !== 'noise' && item.pitch === undefined) out.push({ at: `${at}.pitch`, message: '缺少音高，只有 noise 不用写' });
  });
  const top = loudest(layers);
  if (top.gain > LIMITS.gain + 1e-9) out.push({ at: 'layers', message: `第 ${top.at} 毫秒同时在响的声部，音量加起来是 ${top.gain.toFixed(2)}，不能超过 ${LIMITS.gain}` });
  return out;
}
