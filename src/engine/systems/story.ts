import { ATTRS, SKILLS, type Attr, type GameEvent, type Person, type Skill, type StoryState } from '../types';
import { allStories, roleIn, STEP_MONTHS, storyDef, storyGifts, STORY_GAP, storyStep, turnOf, type Hardness, type StoryDef, type StoryEffects } from '../story';
import { effective, findPath, inRealm, masteryBP, present, traveling, type Sim } from '../sim';
import { clamp, type Json } from '../util';
import { applyEffects, castFrom, givingProblem, lifeProblem } from './life';
import { holds } from './rules';

/**
 * 连环故事只由受控角色经历，同一时间至多一个。所有随机只用 story 这一条流，不影响别的系统。
 * 每月至多自动走一步，每一步都有期限，因此不会卡住，也不会在一个月里绕圈。
 */

// ---------- 查询 ----------

const LEVEL: Record<Hardness, [base: number, slope: number]> = { easy: [6000, 7], fair: [4000, 9], hard: [1500, 11] };
/** 试一试的把握（万分比）。技能看熟练程度，属性看眼下伤病之后的数值。 */
export function testOdds(person: Person, use: Skill | Attr, hard: Hardness): number {
  const power = (SKILLS as readonly string[]).includes(use) ? masteryBP(person.skills[use as Skill]) : Math.floor(effective(person, use as Attr) / 2);
  const [base, slope] = LEVEL[hard];
  return clamp(base + Math.floor((power * slope) / 10), 500, 9500);
}
export const isAttr = (use: Skill | Attr): use is Attr => (ATTRS as readonly string[]).includes(use);

/** 这一步要去的省份；不是要去哪里的一步则为 null。 */
export function goal(sim: Sim, state: StoryState): string | null {
  const step = storyStep(sim.c, state);
  if (step?.kind !== 'travel') return null;
  const role = roleIn(step.to);
  return role === null ? state.place : sim.person(state.roles[role]).loc;
}

/** 选项此刻能否选。 */
export function storyProblem(sim: Sim, state: StoryState, effects: StoryEffects | undefined): string | null {
  return lifeProblem(sim, { effects: effects ?? {} }, sim.person(state.person));
}

const roleOf = (sim: Sim, state: StoryState, name: string | undefined): Person | null => {
  const names = Object.keys(state.roles);
  const role = name ?? (names.length === 1 ? names[0] : undefined);
  return role === undefined ? null : sim.person(state.roles[role]);
};

// ---------- 走一步 ----------

/** who 依次是主角和故事里的人物，次序与定义相同，界面据此填名字。 */
const cast = (sim: Sim, state: StoryState): number[] => [state.person, ...Object.keys(storyDef(sim.c, state.story)!.roles).map((name) => state.roles[name])];
const tell = (sim: Sim, state: StoryState, type: 'story_step' | 'story_ended', data: Record<string, Json>): void => {
  const event = type === 'story_step'
    ? sim.emit('story_step', cast(sim, state), { story: state.story, step: state.step, place: state.place, ...data }, 2)
    : sim.emit('story_ended', cast(sim, state), { story: state.story, step: state.step, place: state.place, ...data }, 2);
  sim.remember(sim.person(state.person), event, 5000);
};
const record = (sim: Sim, state: StoryState) => sim.w.told.find((item) => item.story === state.story && item.person === state.person)!;

/** 故事没有走到结局就停了。 */
export function lapse(sim: Sim, reason: 'late' | 'gone' | 'dropped' | 'passed'): void {
  const state = sim.w.story!;
  record(sim, state).month = sim.w.month;
  sim.w.story = null;
  sim.emit('story_lapsed', cast(sim, state), { story: state.story, reason }, reason === 'passed' ? 1 : 2);
}

function enter(sim: Sim, state: StoryState, id: string): void {
  const step = storyDef(sim.c, state.story)!.steps[id];
  state.step = id;
  state.since = sim.w.month;
  if (step.kind === 'end') {
    applyEffects(sim, step.effects ?? {}, sim.person(state.person), roleOf(sim, state, step.with));
    tell(sim, state, 'story_ended', {});
    Object.assign(record(sim, state), { month: sim.w.month, end: id });
    sim.w.story = null;
    return;
  }
  if (step.kind === 'wait') {
    state.expires = sim.w.month + step.months;
    return;
  }
  let months = step.months ?? STEP_MONTHS[step.kind];
  if (step.kind === 'travel') {
    const { loc } = sim.person(state.person);
    if (step.to === 'near' || step.to === 'any') {
      const open = sim.c.provinces.map((item) => item.id).filter((to) => to !== loc && findPath(sim.c, loc, to) !== null
        && (step.to === 'any' || findPath(sim.c, loc, to)!.path.length === 2));
      // 身在灵界时没有路可量，就从所有省份里选。
      state.place = sim.pick('story', open.length > 0 ? open : sim.c.provinces.map((item) => item.id));
    } else if (roleIn(step.to) === null) state.place = step.to;
    months = Math.max(months, 3 + (findPath(sim.c, loc, goal(sim, state)!)?.months ?? 0));
  }
  state.expires = sim.w.month + months;
}

/** 按某个去向走到下一步。 */
export function follow(sim: Sim, branch: string): void {
  const state = sim.w.story!;
  const turn = turnOf(storyStep(sim.c, state)!, branch)!;
  applyEffects(sim, turn.effects ?? {}, sim.person(state.person), roleOf(sim, state, turn.with));
  tell(sim, state, 'story_step', { branch });
  enter(sim, state, turn.next);
}

export function attemptTest(sim: Sim): void {
  const state = sim.w.story!;
  const step = storyStep(sim.c, state)!;
  if (step.kind !== 'test') throw new Error('这一步不是考验');
  follow(sim, sim.chance('story', testOdds(sim.person(state.person), step.use, step.hard)) ? 'pass' : 'fail');
}

// ---------- 开始 ----------

/** 故事里要给的招式、文物与消息是否都还给得出。 */
export const giftable = (sim: Sim, def: StoryDef, person: Person): boolean => storyGifts(def).every((effects) => givingProblem(sim, effects, person) === null);

/** 从身边的人里选齐人物；缺一个就不能开始。 */
export function castStory(sim: Sim, def: StoryDef, person: Person): Record<string, number> | null {
  const roles: Record<string, number> = {};
  for (const [name, role] of Object.entries(def.roles)) {
    const taken = Object.values(roles);
    const found = castFrom(sim, role.cast, person, sim.living.filter((other) => other.id !== person.id && !taken.includes(other.id) && other.loc === person.loc && present(other)), 'story');
    if (found === null) return null;
    roles[name] = found.id;
  }
  return roles;
}

export function begin(sim: Sim, def: StoryDef, person: Person, roles: Record<string, number>): void {
  const state: StoryState = { story: def.id, person: person.id, roles, step: def.first, begun: sim.w.month, since: sim.w.month, expires: sim.w.month, place: null, lost: [] };
  sim.w.story = state;
  sim.w.told.push({ story: def.id, person: person.id, month: sim.w.month, end: null });
  sim.emit('story_begun', cast(sim, state), { story: def.id }, 2);
  enter(sim, state, def.first);
}

function open(sim: Sim, person: Person): void {
  const { w } = sim;
  if (!present(person)) return;
  const own = w.told.filter((item) => item.person === person.id);
  if (own.some((item) => w.month - item.month < STORY_GAP)) return;
  const age = sim.age(person);
  const ready = allStories(sim.c).filter((def) => age >= def.opening.from && age <= def.opening.to && !own.some((item) => item.story === def.id)
    && (def.opening.when === undefined || holds(sim, def.opening.when, person)) && giftable(sim, def, person) && sim.chance('story', def.opening.chance));
  if (ready.length === 0) return;
  const def = ready.length === 1 ? ready[0] : sim.pick('story', ready);
  const roles = castStory(sim, def, person);
  if (roles !== null) begin(sim, def, person, roles);
}

// ---------- 推进 ----------

/** 故事里的那场交锋是否已经打过。命令执行后与每月各看一次。 */
export function storyFight(sim: Sim, events: readonly GameEvent[]): boolean {
  const state = sim.w.story;
  const step = state === null ? undefined : storyStep(sim.c, state);
  if (state === null || step?.kind !== 'fight') return false;
  for (const event of events) {
    if (event.type !== 'combat' || event.month < state.since || event.data.mode !== step.mode) continue;
    const sides = event.data.sides as number[][];
    const mine = sides.findIndex((side) => side.includes(state.person));
    if (mine < 0 || !sides[1 - mine].includes(state.roles[step.role])) continue;
    const { result } = event.data;
    const branch = result === 'win' ? (mine === 0 ? 'win' : 'lose') : result === 'lose' ? (mine === 0 ? 'lose' : 'win') : step.draw === undefined ? 'lose' : 'draw';
    // 对方若死在这一战，已经由胜负交代，不再走去世的那一步。
    if (sim.person(state.roles[step.role]).died !== null) state.lost.push(step.role);
    follow(sim, branch);
    return true;
  }
  return false;
}

/** 有人物去世：转去为此写下的一步，没有写就不了了之。 */
function bereft(sim: Sim, state: StoryState): boolean {
  const { roles } = storyDef(sim.c, state.story)!;
  const name = Object.keys(roles).find((role) => !state.lost.includes(role) && sim.person(state.roles[role]).died !== null);
  if (name !== undefined) {
    state.lost.push(name);
    const { gone } = roles[name];
    if (gone === undefined) lapse(sim, 'gone');
    else enter(sim, state, gone);
    return true;
  }
  const step = storyStep(sim.c, state)!;
  const needed = step.kind === 'fight' ? step.role : step.kind === 'travel' ? roleIn(step.to) : null;
  if (needed === null || !state.lost.includes(needed)) return false;
  lapse(sim, 'gone');
  return true;
}

function arrived(sim: Sim, state: StoryState): boolean {
  const to = goal(sim, state);
  const step = storyStep(sim.c, state)!;
  const me = sim.person(state.person);
  if (to === null || step.kind !== 'travel' || !present(me) || me.loc !== to) return false;
  const role = roleIn(step.to);
  return role === null || (!traveling(sim.person(state.roles[role])) && !inRealm(sim.person(state.roles[role])));
}

export function storyMonth(sim: Sim): void {
  const { w } = sim;
  if (w.player.id === null) return;
  const state = w.story;
  if (state === null) return open(sim, sim.person(w.player.id));
  if (storyFight(sim, sim.events) || bereft(sim, state)) return;
  if (arrived(sim, state)) return follow(sim, 'arrive');
  if (state.expires > w.month) return;
  const step = storyStep(sim.c, state)!;
  if (step.kind === 'wait') follow(sim, 'then');
  else if ('late' in step && step.late !== undefined) follow(sim, 'late');
  else lapse(sim, 'late');
}

/** 换了受控角色：写明可以传下去的故事由继承人接着经历，其余到此为止。 */
export function passStory(sim: Sim, heir: Person | null): void {
  const state = sim.w.story;
  if (state === null) return;
  if (storyDef(sim.c, state.story)!.heir !== true || heir === null || Object.values(state.roles).includes(heir.id) || sim.w.told.some((item) => item.story === state.story && item.person === heir.id)) return lapse(sim, 'passed');
  record(sim, state).month = sim.w.month;
  state.person = heir.id;
  sim.w.told.push({ story: state.story, person: heir.id, month: sim.w.month, end: null });
  sim.emit('story_passed', cast(sim, state), { story: state.story }, 2);
}
