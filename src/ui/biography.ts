import { ageOf, ADULT } from '../engine/sim';
import { AXES, SKILLS, type GameEvent, type Person } from '../engine/types';
import { lifeOption } from '../engine/life';
import type { PhraseKey } from './phrases';
import { AXIS, epilogueText, eventText, fill, monthText, people, plain, say, SKILL, type Names, type Part } from './text';

/** 一生的一年。做过选择、有过回响的年份在线上缝得长一些。 */
export type Stitch = 'plain' | 'choice' | 'echo';
export interface Biography { name: string; years: string; paragraphs: Part[][]; thread: Stitch[] }

const DIGITS = '零一二三四五六七八九';
/** 0 至 999 的中文数字。寿命可以调长，年纪会过二百。 */
export function han(value: number): string {
  if (value >= 100) {
    const rest = value % 100;
    return `${DIGITS[Math.floor(value / 100)]}百${rest === 0 ? '' : rest < 10 ? `零${DIGITS[rest]}` : `${rest < 20 ? '一' : ''}${han(rest)}`}`;
  }
  const [tens, ones] = [Math.floor(value / 10), value % 10];
  return tens === 0 ? DIGITS[ones] : `${tens === 1 ? '' : DIGITS[tens]}十${ones === 0 ? '' : DIGITS[ones]}`;
}
const count = (value: number, unit: string): string => `${value === 2 ? '两' : han(Math.min(999, value))}${unit}`;

/** 由此人主导的事件各有多值得写。没有列出的不写，留在编年史里。 */
const WORTH: Record<string, number> = {
  nation_formed: 100, village_founded: 96, creature_slain: 94, knowledge_invented: 92, ruin_opened: 92, awakening: 90, clan_leader: 84, office_filled: 80, couple_formed: 82,
  institution_founded: 78, artifact_found: 76, captured: 74, realm_entered: 66, pact_made: 64, life_echo: 62, technique_learned: 54, life_choice: 52, story_ended: 70, qualified: 40, teaching_finished: 38, escape_succeeded: 60,
  sentenced: 78, wish_fulfilled: 68, person_found: 56, mediated: 56, infiltrated: 58, road_ambush: 48,
};
/** 由旁人主导、但属于此人一生的事件：此人在 who 中的位置。 */
const SECOND = new Set(['couple_formed', 'teaching_finished', 'captured', 'sentenced']);

/** away：最后说到的是旁人，下一句要重新点明主语。 */
interface Moment { event: GameEvent; score: number; parts: Part[]; away?: boolean }
const same = (part: Part | undefined, id: number): boolean => typeof part === 'object' && part.person === id;

/** 把一条事件改写成以此人为主语的句子；不值得写的返回 null。 */
function moment(names: Names, person: Person, event: GameEvent): Moment | null {
  const { type, who, data } = event;
  const me: Part = { person: person.id };
  const at = who.indexOf(person.id);
  if (type === 'combat') {
    const sides = data.sides as number[][];
    if (data.mode !== 'hostile' || at < 0) return null;
    const mine = sides[0].includes(person.id) ? 0 : 1;
    const won = data.result === 'draw' ? 0 : (data.result === 'win') === (mine === 0) ? 1 : -1;
    const killed = (data.killed as number[]).filter((id) => sides[1 - mine].includes(id));
    const key = data.result === 'escaped' ? 'story.fight_escaped' : won === 0 ? 'story.fight_draw' : won > 0 ? 'story.fight_win' : 'story.fight_lose';
    const foes: Part[] = [{ person: sides[1 - mine][0] }, sides[1 - mine].length > 1 ? '等人' : ''];
    const deaths = killed.length > 0 ? ['，', ...say('event.combat_deaths', event.id, { dead: { person: killed[0] } })] : [];
    return { event, score: 72 + killed.length * 12, parts: [...say(key, event.id, { me, place: names.place(data.province), other: foes }), ...deaths, '。'], away: killed.length > 0 };
  }
  const score = WORTH[type];
  if (score === undefined || at < 0 || (at > 0 && !(at === 1 && SECOND.has(type)))) return null;
  if (type === 'captured' && at === 1) return { event, score, parts: say('story.captor', event.id, { me, other: { person: who[0] } }) };
  if (type === 'sentenced' && at === 1) return { event, score, parts: say('story.arrest', event.id, { me, other: { person: who[0] }, town: names.settlement(data.settlement) }) };
  if (type === 'mediated' && data.done !== true) return null;
  if (type === 'couple_formed') return { event, score, parts: say('event.couple_formed', event.id, { me, other: { person: who[1 - at] } }) };
  if (type === 'teaching_finished') return at === 0 ? null : { event, score, parts: say('story.learned', event.id, { me, other: { person: who[0] }, skill: SKILL[data.skill as keyof typeof SKILL] }) };
  if (type === 'life_choice') return { event, score, parts: fill(lifeOption(names.content, String(data.event), String(data.option))?.past ?? '', { me, other: who[1] === undefined ? undefined : { person: who[1] }, thing: names.thing(data.about) }) };
  if (type === 'office_filled') return { event, score, parts: say('story.office', event.id, { me, town: names.settlement(data.settlement) }) };
  if (type === 'qualified') {
    // 只写每个行当里走到的最高一级。
    const top = person.careers.find((item) => item.career === data.career)?.rank ?? 0;
    return Number(data.rank) < top ? null : { event, score: score + 8 * Number(data.rank), parts: eventText(names, event) };
  }
  if (type === 'story_ended') {
    const epilogue = epilogueText(event, names);
    return { event, score, parts: [...eventText(names, event), ...epilogue], away: epilogue.length > 0 };
  }
  // 自己领会的招式人人都有，秘传才值得写。
  return { event, score: type === 'technique_learned' && data.from === null ? 26 : score, parts: eventText(names, event) };
}

/** 每个阶段挑出最值得写的几件，同类的事越多越不稀奇。 */
function select(moments: readonly Moment[], limit: number): Moment[] {
  const seen: Record<string, number> = {};
  const ranked = [...moments].sort((a, b) => b.score - a.score || a.event.id - b.event.id)
    .map((item) => {
      const times = (seen[item.event.type] = (seen[item.event.type] ?? 0) + 1);
      return { item, score: item.score - (times - 1) * (item.event.type.startsWith('life_') ? 5 : 16) };
    });
  return ranked.filter(({ score }) => score > 24).sort((a, b) => b.score - a.score || a.item.event.id - b.item.event.id).slice(0, limit).map(({ item }) => item).sort((a, b) => a.event.id - b.event.id);
}

const FAME = (value: number): PhraseKey =>
  (value >= 200 ? 'story.fame_high' : value >= 60 ? 'story.fame_good' : value > -60 ? 'story.fame_none' : value > -200 ? 'story.fame_bad' : 'story.fame_worst');
const list = (ids: readonly number[], max = 5): Part[] => [...people(ids.slice(0, max)), ...(ids.length > max ? ['等人'] : [])];

/** 由编年史和人生选择写成的一篇小传。同样的历史总是写出同样的文字。 */
export function biography(names: Names, events: readonly GameEvent[], person: Person): Biography {
  const { world } = names;
  const { id } = person;
  const me: Part = { person: id };
  const own = events.filter((event) => event.who.includes(id));
  const years = (month: number): number => Math.max(0, Math.floor((month - person.born) / 12));
  const paragraphs: Part[][] = [];

  // 出身
  const birth = own.find((event) => event.type === 'birth' && event.who[0] === id);
  const arrival = own.find((event) => event.type === 'newcomer');
  const clan = person.clan === null ? '' : `，是${names.clan(person.clan)}的人`;
  const opening: Part[] = birth !== undefined ? say('story.born_here', id, { me, when: monthText(person.born), place: names.place(birth.data.province), clan }) : say('story.born_before', id, { me, clan });
  if (person.parents.length > 0) opening.push(...say('story.parents', id, { parents: person.parents.flatMap((item, index): Part[] => (index === 0 ? [{ person: item }] : ['与', { person: item }])) }));
  if (arrival !== undefined) opening.push(...say('story.arrival', id, { when: monthText(arrival.month), town: names.settlement(arrival.data.settlement) }));
  if (person.bloodline !== null) opening.push(...say('story.bloodline', id, { blood: names.bloodline(person.bloodline) }));
  paragraphs.push(opening);

  // 少年、壮年、晚年各一段
  const moments = own.map((event) => moment(names, person, event)).filter((item): item is Moment => item !== null && item.parts.length > 0);
  const stages = [[0, ADULT, 3], [ADULT, 600, 7], [600, Infinity, 4]].map(([from, to, limit]) => {
    const inside = moments.filter((item) => item.event.month - person.born >= from && item.event.month - person.born < to);
    return { inside, chosen: select(inside, limit) };
  });
  // 写到回响时，一定也写当年的那次选择，否则读不懂。
  const causes = new Set(stages.flatMap(({ chosen }) => chosen).filter(({ event }) => event.type === 'life_echo').map(({ event }) =>
    moments.findLast((item) => item.event.type === 'life_choice' && item.event.id < event.id && item.event.data.event === event.data.event && item.event.data.option === event.data.option && (event.data.other !== true || item.event.who[1] === event.who[1]))));
  let last = -1;
  let step = 0;
  for (const { inside, chosen: picked } of stages) {
    const chosen = inside.filter((item) => picked.includes(item) || causes.has(item));
    const text: Part[] = [];
    let named = false;
    for (const { event, parts, away } of chosen) {
      const age = years(event.month);
      const gap = age - last;
      const lead = gap === 0 && last >= 0 ? say('story.same_year', event.id, {}) : gap === 1 && last >= 0 ? say('story.next_year', event.id, {})
        : last < 0 || gap > 12 || step % 2 === 0 ? say('story.age', event.id, { age: han(age) }) : say('story.later', event.id, { gap: count(gap, '年') });
      step += 1;
      last = age;
      const about = same(parts[0], id);
      text.push(...lead, '，', ...(about && named ? parts.slice(1) : parts));
      // 上一句说的是旁人时，下一句重新点明主语。
      named = about && away !== true;
    }
    if (text.length > 0) paragraphs.push(text);
  }

  // 一生的账
  const partners = own.filter((event) => event.type === 'couple_formed').map((event) => event.who.find((item) => item !== id)!);
  const children = world.people.filter((item) => item.parents.includes(id)).map((item) => item.id);
  const pupils = world.mentors.filter((link) => link.startsWith(`${id}>`)).map((link) => Number(link.split('>')[1])).filter((item) => !children.includes(item));
  const contracts = own.filter((event) => event.type === 'contract_completed').length;
  const best = SKILLS.reduce((a, b) => (person.skills[b] > person.skills[a] ? b : a));
  const sum: Part[] = [];
  const tell = (...parts: Part[]): void => void sum.push(...(sum.length === 0 ? [me as Part] : []), ...parts);
  if (person.skills[best] >= 100) tell(...say('story.best_skill', id, { skill: SKILL[best] }));
  if (contracts > 0) tell(...say('story.contracts', id, { count: count(contracts, '份') }));
  if (children.length > 0) tell(...say('story.children', id, { count: count(children.length, '个'), names: list(children) }));
  else if (partners.length > 0) tell(...say('story.childless', id, {}));
  if (pupils.length > 0) tell(...say('story.pupils', id, { count: count(pupils.length, '名'), names: list(pupils) }));
  const traits = AXES.map((axis) => ({ axis, lean: person.temper[axis] - 5000 })).filter((item) => Math.abs(item.lean) >= 1500).sort((a, b) => Math.abs(b.lean) - Math.abs(a.lean)).slice(0, 2);
  if (traits.length > 0) tell(...say('story.nature', id, { traits: traits.map((item) => AXIS[item.axis][item.lean > 0 ? 1 : 0]).join('，又') }));
  if (sum.length > 0) paragraphs.push(sum);

  // 结尾
  const age = ageOf(world, person);
  if (person.died === null) paragraphs.push(say('story.unfinished', id, { me, age: han(Math.floor(age / 12)) }));
  else {
    const when = monthText(person.died);
    const closing = age < 12 ? say('story.end_infant', id, { when, me, cause: person.cause === 'combat' ? '死于战斗' : person.cause === 'illness' ? '因病去世' : '寿终' })
      : say(person.cause === 'combat' ? 'story.end_combat' : person.cause === 'illness' ? 'story.end_illness' : 'story.end_age', id, { when, me, age: han(Math.floor(age / 12)) });
    const end: Part[] = [...closing, ...say('story.remembered', id, { fame: say(FAME(person.renown), id, {}) })];
    const next = own.find((event) => event.type === 'control_changed' && event.who[0] === id && event.who.length > 1);
    if (next !== undefined) end.push(...say('story.handed', id, { other: { person: next.who[1] } }));
    paragraphs.push(end);
  }

  const thread = Array.from({ length: Math.max(1, Math.floor(age / 12) + 1) }, (): Stitch => 'plain');
  for (const event of own) {
    if (event.who[0] !== id || (event.type !== 'life_choice' && event.type !== 'life_echo')) continue;
    const at = years(event.month);
    if (at < thread.length && thread[at] !== 'choice') thread[at] = event.type === 'life_choice' ? 'choice' : 'echo';
  }
  const born = birth === undefined ? '编年史之前' : monthText(person.born);
  return { name: person.name, years: person.died === null ? `${born}出生` : `${born}至 ${monthText(person.died)}`, paragraphs, thread };
}

export const biographyText = (names: Names, bio: Biography): string => [bio.name, bio.years, '', ...bio.paragraphs.map((parts) => plain(names.world, parts))].join('\n');

/** 受控过的先人：他们的一生你都知道。 */
export const lived = (events: readonly GameEvent[]): Set<number> =>
  new Set(events.filter((event) => event.type === 'protagonist' || event.type === 'control_changed').flatMap((event) => event.who));
