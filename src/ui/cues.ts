import type { Layer } from './cue-schema';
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

/** 同时在响的声部，音量加起来最多是多少，发生在第几毫秒。 */
export function loudest(layers: readonly Layer[]): { at: number; gain: number } {
  return layers.map(({ at }) => ({ at, gain: layers.reduce((sum, item) => (item.at <= at && at < item.at + item.length ? sum + item.gain : sum), 0) }))
    .reduce((top, item) => (item.gain > top.gain ? item : top), { at: 0, gain: 0 });
}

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
