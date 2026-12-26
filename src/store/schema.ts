import { z } from 'zod';
import {
  AREAS, ATTRS, AXES, CAREERS, CHAKRA_TRAITS, CONDITIONS, ENGINE_LINE, RELATION_DIMENSIONS, SKILLS, TOPICS, type GameEvent, type World,
} from '../engine/types';
import { MAX_MARKS } from '../engine/life';
import { peopleIn } from '../engine/systems/contracts';
import type { Json } from '../engine/util';

/** 外部文件里的世界在使用前必须逐字段通过这里。 */
const int = z.int();
const count = z.int().min(0);
const text = z.string().max(200);
const nullableInt = int.nullable();
const each = <K extends string, V extends z.ZodType>(keys: readonly K[], value: V) => z.strictObject(Object.fromEntries(keys.map((key) => [key, value])) as Record<K, V>);
const list = <V extends z.ZodType>(value: V, max = 4096) => z.array(value).max(max);
const skill = z.enum(SKILLS);
const progress = { left: count, total: count };

const activity = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('train'), skill, intense: z.boolean(), ...progress }),
  z.strictObject({ kind: z.literal('travel'), path: list(text, 20), leg: count, legLeft: count, contract: text.nullable(), ...progress }),
  z.strictObject({ kind: z.literal('teach'), student: count, skill, ...progress }),
  z.strictObject({ kind: z.literal('learn'), teacher: count, skill, ...progress, technique: text.optional() }),
  z.strictObject({ kind: z.literal('patrol'), contract: text, ...progress }),
  z.strictObject({ kind: z.literal('task'), contract: text, ...progress }),
  z.strictObject({ kind: z.literal('rest'), ...progress }),
]);
const gene = z.tuple([int, int]);
const person = z.strictObject({
  id: count, name: z.string().min(1).max(40), surname: text, born: int, died: nullableInt, cause: z.enum(['age', 'combat', 'illness']).nullable(),
  parents: list(count, 2), guardians: list(count, 4), clan: text.nullable(), loc: text, aptitude: count, attr: each(ATTRS, count), genes: each(['aptitude', ...ATTRS, ...CHAKRA_TRAITS] as const, gene), volume: count, control: count, chakra: count,
  bloodline: text.nullable(), skills: each(SKILLS, count), lastTrained: each(SKILLS, int), techniques: list(text, 128), vitality: count, energy: count,
  injuries: list(z.strictObject({ area: z.enum(AREAS), level: z.int().min(1).max(3), months: count }), 4),
  captive: z.strictObject({ by: count, since: int }).nullable(), escapeTried: nullableInt, freed: nullableInt,
  temper: each(AXES, count), temperDrift: each(AXES, int), stress: count, stressHigh: count,
  conditions: list(z.strictObject({ kind: z.enum(CONDITIONS), severity: z.int().min(1).max(3), since: int, until: int, calm: count }), 4), immuneUntil: int, treated: nullableInt,
  beliefs: list(z.strictObject({ topic: z.enum(TOPICS), subject: text, value: text, confidence: count, source: z.union([z.literal('witness'), count]), learned: int }), 16),
  careers: list(z.strictObject({ career: z.enum(CAREERS), rank: z.int().min(1).max(3), since: int, issuer: text }), 3), taught: count, coins: count,
  activity: activity.nullable(), goal: skill.nullable(), memories: list(z.strictObject({ event: count, month: int, salience: int }), 32), mingled: nullableInt, traits: list(text, 4), willing: z.boolean(),
  renown: z.int().min(-1000).max(1000), life: list(z.strictObject({ event: text, option: text, month: int, other: count.nullable(), from: count.nullable(), about: text.nullable(), echo: nullableInt }), MAX_MARKS),
});
const wish = z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('technique'), technique: text }), z.strictObject({ kind: z.literal('ruin'), ruin: text }), z.strictObject({ kind: z.literal('defeat'), person: count })]);
const holder = z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('person'), id: count }), z.strictObject({ kind: z.literal('ruin'), id: text }), z.strictObject({ kind: z.literal('none') })]);
const permission = z.enum(['spend', 'contract', 'command']);
const resource = z.enum(['food', 'materials']);
const goal = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('courier'), province: text }), z.strictObject({ kind: z.literal('patrol'), province: text }),
  z.strictObject({ kind: z.literal('deliver'), resource, quantity: count, from: text, price: count, loaded: z.boolean() }),
  z.strictObject({ kind: z.literal('escort'), to: text, resource, quantity: count }), z.strictObject({ kind: z.literal('search'), person: count, by: count, seen: text, found: z.boolean() }),
  z.strictObject({ kind: z.literal('mediate'), a: count, b: count }), z.strictObject({ kind: z.literal('capture'), person: count, seen: text }), z.strictObject({ kind: z.literal('infiltrate'), settlement: text, done: z.boolean() }),
  z.strictObject({ kind: z.literal('errand'), errand: text, province: text }),
]);
const numbers = z.record(text, int);
const modRef = z.strictObject({ id: text, version: text, hash: text });

export const worldSchema: z.ZodType<World> = z.strictObject({
  format: z.literal(1), engine: text, line: z.literal(ENGINE_LINE), id: text, seed: text, contentHash: text, mods: list(modRef, 16), startMonth: count, month: count, revision: count, nextEvent: count, serial: count,
  rng: numbers, people: list(person, 20_000), relations: z.record(z.string().regex(/^\d+>\d+$/), each(RELATION_DIMENSIONS, int)), mentors: list(z.string().regex(/^\d+>\d+$/), 100_000),
  player: z.strictObject({
    id: count.nullable(), chosen: z.boolean(), unrestricted: z.boolean(), sandboxed: z.boolean(), retired: nullableInt, former: list(count, 256), heir: count.nullable(), will: wish.nullable(), charge: z.strictObject({ wish, from: count, month: int }).nullable(),
    assist: z.strictObject({ enabled: z.boolean(), focus: skill.nullable(), allowTravel: z.boolean(), restBelow: count, seekTreatment: z.boolean(), requestQualifications: z.boolean() }),
    orders: list(z.strictObject({ when: z.enum(['always', 'energy_below', 'vitality_below', 'ally_down', 'enemy_exposed']), threshold: count, action: z.enum(['advance', 'strike', 'guard', 'feint', 'restrain', 'assist', 'retreat', 'finish']), technique: text.nullable() }), 8),
  }),
  settings: z.strictObject({ lifespanBP: z.int().min(5000).max(20000), manualBirth: z.boolean() }),
  provinces: list(text, 32),
  settlements: list(z.strictObject({ id: text, name: text, province: text, population: count, stock: each(['food', 'materials', 'coins'] as const, count), parent: text.nullable(), founded: int, short: z.boolean() }), 32),
  offices: list(z.strictObject({ settlement: text, holder: count.nullable() }), 32),
  delegations: list(z.strictObject({ id: text, settlement: text, from: count, to: count, permissions: list(permission, 3), until: int }), 64),
  clans: list(z.strictObject({ id: text, leader: count.nullable(), vacant: count }), 16),
  contracts: list(z.strictObject({ id: text, issuer: text, goal, reward: count, escrow: count, created: int, deadline: int, taker: count.nullable() }), 48),
  lastEncounter: int, acted: numbers,
  nations: list(z.strictObject({ id: text, name: text, capital: text, members: list(text, 32), clan: text, legitimacy: count, ruler: count.nullable(), vacant: count, founded: int, lastSecession: nullableInt }), 8),
  blueprints: list(text, 32),
  institutions: list(z.strictObject({ id: text, blueprint: text, settlement: text, status: z.enum(['active', 'declining']), founded: int, roles: list(count.nullable(), 4), unpaid: count, vacant: count, declining: count }), 30),
  knowledge: list(z.strictObject({ id: text, status: z.enum(['known', 'unknown', 'lost']), invented: nullableInt, inventor: count.nullable(), carriers: list(count, 8), archive: text.nullable() }), 64),
  research: list(z.strictObject({ id: text, institution: text, knowledge: text, started: int, points: count, stalled: count, overshoot: count }), 32),
  wars: list(z.strictObject({ id: text, aggressor: text, defender: text, declared: int, score: int, foodA: count, foodD: count, materialsA: count, materialsD: count, casualtiesA: count, casualtiesD: count, vacantA: count, vacantD: count }), 4),
  truces: list(z.strictObject({ a: text, b: text, until: int }), 64), casualties: count, foundingCooldown: numbers,
  ruins: list(z.strictObject({ id: text, province: text, status: z.enum(['sealed', 'open', 'depleted', 'collapsed']), broken: z.boolean(), held: text.nullable(), relic: text.nullable(), explorations: count, erosion: count, lastExplored: nullableInt }), 8),
  artifacts: list(z.strictObject({
    id: text, status: z.enum(['intact', 'lost', 'destroyed']), holder,
    provenance: list(z.strictObject({ month: int, kind: z.enum(['recorded', 'recovered', 'granted', 'inherited', 'gifted', 'lost', 'destroyed']), from: holder, to: holder })),
  }), 16),
  creatures: list(z.strictObject({
    id: text, province: text, alive: z.boolean(), goal: z.enum(['guard', 'hoard', 'seek_pact', 'hunt', 'wander']), target: count.nullable(), goalUntil: int, huntCooldown: int,
    memory: list(z.strictObject({ month: int, kind: z.enum(['attacked', 'pacted', 'broken', 'driven_off', 'sighted']), person: count.nullable() }), 8),
  }), 8),
  vows: list(text, 32), paths: list(text, 32),
  pacts: list(z.strictObject({ id: text, kind: text, patron: text, partner: count, settlement: text, started: int, until: int, breaches: count }), 8),
  realms: list(z.strictObject({ id: text, open: z.boolean(), visitor: count.nullable(), inside: count, trap: count, passes: count, fails: count }), 8),
  awakenings: list(z.strictObject({ person: count, path: text, achieved: int, wear: count, active: z.boolean() }), 32),
  couples: list(z.strictObject({ a: count, b: count, since: int, lastBirth: nullableInt, due: nullableInt }), 128),
  counters: numbers, ruleStates: list(z.strictObject({ rule: text, subject: text, last: int, count })), pending: list(z.strictObject({ id: text, rule: text, person: count, expires: int }), 4),
  scenario: z.strictObject({ id: text, done: list(nullableInt, 8), finished: z.boolean() }).nullable(),
  crossroads: list(z.strictObject({ id: text, event: text, person: count, other: count.nullable(), about: text.nullable(), expires: int }), 256),
  story: z.strictObject({ story: text, person: count, roles: z.record(text, count), step: text, begun: int, since: int, expires: int, place: text.nullable(), lost: list(text, 8) }).nullable(),
  told: list(z.strictObject({ story: text, person: count, month: int, end: text.nullable() }), 4096),
});

const json: z.ZodType<Json> = z.lazy(() => z.union([z.null(), z.boolean(), int, z.string().max(2000), z.array(json).max(2000), z.record(z.string().max(100), json)]));
export const eventSchema: z.ZodType<GameEvent> = z.strictObject({ id: count, month: int, type: z.string().max(40), who: list(count, 32), data: z.record(z.string().max(100), json), weight: z.union([z.literal(1), z.literal(2), z.literal(3)]) });

/** 引用完整性：所有人物编号都必须存在，否则后续代码会越界。 */
export function danglingPeople(world: World): boolean {
  const size = world.people.length;
  const bad = (id: number | null): boolean => id !== null && id >= size;
  return bad(world.player.id)
    || (world.story !== null && [world.story.person, ...Object.values(world.story.roles)].some(bad)) || world.told.some((item) => bad(item.person)) || world.player.former.some(bad)
    || world.crossroads.some((item) => bad(item.person) || bad(item.other))
    || world.people.some((item) => [...item.parents, ...item.guardians].some(bad) || item.life.some((mark) => bad(mark.other) || bad(mark.from)) || (item.captive !== null && bad(item.captive.by))
      || (item.activity?.kind === 'teach' && bad(item.activity.student)) || (item.activity?.kind === 'learn' && bad(item.activity.teacher)) || item.beliefs.some((belief) => (belief.topic === 'location' || belief.topic === 'alive') && !(Number(belief.subject) < size)))
    || [...Object.keys(world.relations), ...world.mentors].some((key) => key.split('>').some((id) => Number(id) >= size))
    || [...world.offices.map((item) => item.holder), ...world.clans.map((item) => item.leader), ...world.contracts.flatMap((item) => [item.taker, ...peopleIn(item.goal)]), ...world.institutions.flatMap((item) => item.roles),
      ...world.knowledge.flatMap((item) => [...item.carriers, item.inventor]), ...world.delegations.flatMap((item) => [item.from, item.to]), ...world.couples.flatMap((item) => [item.a, item.b]),
      ...world.pacts.map((item) => item.partner), ...world.realms.map((item) => item.visitor), ...world.awakenings.map((item) => item.person), ...world.creatures.map((item) => item.target), ...world.pending.map((item) => item.person),
      ...world.nations.map((item) => item.ruler)].some(bad);
}
