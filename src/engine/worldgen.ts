import { SKILLS, type CareerId, type GameEvent, type KnowledgeState, type Person, type Skill, type World } from './types';
import { ENGINE_LINE, ENGINE_VERSION } from './types';
import { DEFAULT_ASSIST, hereOf, viewOf, type Content } from './registry';
import { draw } from './rng';
import { BASE, OTHER_SURNAMES, type CreatureDef, type PactDef, type PathDef, type RuinDef } from './content';
import { blueprintId, clanIds, creatureId, DRAWN, expand, knowledgeId, placeIds, siteIds, withHomes, withNeeds } from './additions';
import { Sim } from './sim';
import { runMonth } from './month';
import { hashOf } from './util';
import { settleChakra } from './systems/chakra';
import { createPerson, RELATION_START } from './systems/family';
import { DEFAULT_ORDERS } from './systems/combat';
import { nationName } from './systems/civics';

export const START_MONTHS = [0, 60, 120, 180, 240] as const;

export interface WorldOptions { seed: string; start: number; scenario: string | null }
export interface Created { world: World; events: GameEvent[] }

const unstudied = (id: string): KnowledgeState => ({ id, status: 'unknown', invented: null, inventor: null, carriers: [], archive: null });

/** 这个世界有哪些省与家族：自带的都在；内置新添的抽一处地方，它不带来新家族时再抽一族，各自连同所需的；模组的全都有。 */
function settle({ native, additions, provinces, clans }: Content, seed: string, rng: World['rng']): Pick<World, 'provinces'> & { clans: string[] } {
  const pick = (pool: readonly string[], count: number): string[] => {
    const left = [...pool];
    return Array.from({ length: Math.min(count, left.length) }, () => left.splice(draw(seed, rng, 'places', left.length), 1)[0]);
  };
  const first = withHomes(native, pick(native.places.map(({ id }) => placeIds(id).province), DRAWN.places));
  const families = native.clans.map(({ id }) => clanIds(id).clan);
  const here = new Set([...BASE.provinces.map((item) => item.id), ...BASE.clans.map((item) => item.id),
    ...(first.some((id) => families.includes(id)) ? first : withHomes(native, [...first, ...pick(families, DRAWN.clans)])),
    ...additions.places.map(({ id }) => placeIds(id).province), ...additions.clans.map(({ id }) => clanIds(id).clan)]);
  const listed = (items: readonly { id: string }[]): string[] => items.map((item) => item.id).filter((id) => here.has(id));
  return { provinces: listed(provinces), clans: listed(clans) };
}

export function createWorld(whole: Content, options: WorldOptions, onProgress?: (done: number, total: number) => boolean): Created | null {
  const { seed, start } = options;
  const rng: World['rng'] = {};
  const here = settle(whole, seed, rng);
  // 契约与觉醒之路要等异兽、秘境与学问都摆好了才抽，在那之前先全都看得见。
  let content = viewOf(whole, { ...here, vows: whole.pacts.map(({ id }) => id), paths: whole.paths.map(({ id }) => id) });
  const world: World = {
    format: 1, engine: ENGINE_VERSION, line: ENGINE_LINE, id: hashOf({ seed, start, scenario: options.scenario, content: content.hash, engine: ENGINE_VERSION }).slice(0, 24),
    seed, contentHash: content.hash, mods: content.mods.map((item) => ({ ...item })), startMonth: start, month: 0, revision: 0, nextEvent: 0, serial: 0, rng,
    people: [], relations: {}, mentors: [],
    player: { id: null, chosen: false, unrestricted: false, sandboxed: false, retired: null, former: [], heir: null, will: null, charge: null, assist: { ...DEFAULT_ASSIST }, orders: DEFAULT_ORDERS.map((item) => ({ ...item })) },
    settings: { lifespanBP: 10000, manualBirth: false },
    provinces: here.provinces,
    settlements: content.settlements.map((item) => ({
      id: item.id, name: item.name, province: item.province, population: 1000, stock: { food: item.food, materials: item.materials, coins: item.coins }, parent: null, founded: 0, short: false,
    })),
    offices: content.settlements.map((item) => ({ settlement: item.id, holder: null })),
    delegations: [], clans: content.clans.map((item) => ({ id: item.id, leader: null, vacant: 0 })), contracts: [], lastEncounter: -1, acted: {},
    nations: [], blueprints: BASE.blueprints.map((item) => item.id), institutions: [], vows: BASE.pacts.map((item) => item.id), paths: BASE.paths.map((item) => item.id),
    knowledge: BASE.knowledge.map((item) => ({ ...unstudied(item.id), status: item.initial ? 'known' as const : 'unknown' as const })),
    research: [], wars: [], truces: [], casualties: 0, foundingCooldown: {},
    ruins: [], artifacts: [], creatures: [], pacts: [], realms: [],
    awakenings: [], couples: [], counters: {}, ruleStates: [], pending: [], scenario: null, crossroads: [], story: null, told: [],
  };
  const sim = new Sim(world, content);
  foundFamilies(sim);
  foundInstitutions(sim);
  placeWonders(sim);
  placeCrafts(sim);
  placeVows(sim);
  content = viewOf(whole, hereOf(world));
  const scenario = options.scenario === null ? undefined : content.scenarios.find((item) => item.id === options.scenario);
  if (options.scenario !== null && scenario === undefined) throw new Error(`剧本不存在：${options.scenario}`);
  sim.emit('world_created', [], { seed }, 3);
  const events = [...sim.events];
  for (let i = 0; i < start; i += 1) {
    const month = new Sim(world, content);
    runMonth(month, true);
    events.push(...month.events);
    if (onProgress !== undefined && !onProgress(i + 1, start)) return null;
  }
  if (scenario !== undefined) world.scenario = { id: scenario.id, done: scenario.objectives.map(() => null), finished: false };
  // 默认主角：剧本指定家族或全世界中最接近十八岁的人。
  world.player.id = defaultPlayer(world, scenario?.clan ?? null)?.id ?? null;
  if (world.player.id !== null) world.people[world.player.id].willing = false;
  return { world, events };
}

function defaultPlayer(world: World, clan: string | null): Person | undefined {
  const target = 216;
  return world.people.filter((person) => person.died === null && person.captive === null && world.month - person.born >= 180 && (clan === null || person.clan === clan))
    .sort((a, b) => Math.abs(world.month - a.born - target) - Math.abs(world.month - b.born - target) || a.id - b.id)[0];
}

/** 每个家族：祖辈一对、三对父母（一方来自外姓）、每对三个孩子，共 18 人左右。 */
function foundFamilies(sim: Sim): void {
  const { w, c } = sim;
  const age = (min: number, span: number): number => -(min + sim.int('setup', span));
  const link = (from: Person, to: Person, change: Parameters<Sim['relate']>[2]): void => sim.relate(from.id, to.id, change);
  const marry = (a: Person, b: Person): void => {
    w.couples.push({ a: Math.min(a.id, b.id), b: Math.max(a.id, b.id), since: 0, lastBirth: null, due: null });
    link(a, b, RELATION_START.spouse);
    link(b, a, RELATION_START.spouse);
  };
  const raise = (parents: Person[], children: Person[]): void => {
    for (const child of children) {
      for (const parent of parents) {
        link(parent, child, RELATION_START.child);
        link(child, parent, RELATION_START.parent);
      }
      for (const other of children) if (other !== child) link(child, other, RELATION_START.sibling);
    }
  };
  let outsider = 0;
  for (const clan of c.clans) {
    const main = c.get('settlements', clan.home).province;
    const held = c.settlements.filter((item) => item.clan === clan.id).map((item) => item.province);
    // 寄居在别族镇子上的家族，全都住在那里。
    const homes = held.length > 0 ? held : [main];
    const elderA = createPerson(sim, { surname: clan.surname, born: age(700, 90), loc: main, clan: clan.id, parents: [] });
    elderA.bloodline = clan.bloodline;
    const elderB = createPerson(sim, { surname: OTHER_SURNAMES[outsider++ % OTHER_SURNAMES.length], born: age(690, 90), loc: main, clan: clan.id, parents: [] });
    marry(elderA, elderB);
    const adults: Person[] = [];
    for (let i = 0; i < 3; i += 1) {
      const home = homes[i % homes.length];
      const adult = createPerson(sim, { surname: clan.surname, born: age(390 + i * 24, 24), loc: home, clan: clan.id, parents: [elderA.id, elderB.id] });
      adult.bloodline = clan.bloodline;
      adults.push(adult);
      const spouse = createPerson(sim, { surname: OTHER_SURNAMES[outsider++ % OTHER_SURNAMES.length], born: age(380 + i * 24, 40), loc: home, clan: clan.id, parents: [] });
      marry(adult, spouse);
      const children: Person[] = [];
      for (let k = 0; k < 3; k += 1) children.push(createPerson(sim, { surname: clan.surname, born: age(120 + (i + k) * 26, 26), loc: home, clan: clan.id, parents: [adult.id, spouse.id] }));
      raise([adult, spouse], children);
      for (const child of children) for (const elder of [elderA, elderB]) {
        link(child, elder, { trust: 2000, affection: 2500 });
        link(elder, child, { trust: 2000, affection: 3500 });
      }
    }
    raise([elderA, elderB], adults);
    w.clans.find((item) => item.id === clan.id)!.leader = elderA.id;
  }
  // 成年人已有的本领：按年龄给经验，每人一主一辅。
  for (const person of w.people) {
    const years = Math.max(0, Math.floor((sim.age(person) - 96) / 12));
    const main = SKILLS[sim.int('setup', SKILLS.length)];
    const second = SKILLS[sim.int('setup', SKILLS.length)];
    const grant = (skill: Skill, amount: number): void => void (person.skills[skill] += amount);
    grant(main, Math.min(700, years * 18 + sim.int('setup', 60)));
    grant(second, Math.min(300, years * 8));
    grant((['ninjutsu', 'taijutsu', 'genjutsu'] as const)[sim.int('setup', 3)], Math.min(300, years * 8));
    for (const technique of c.techniques) {
      if (technique.minXp > 0 && technique.minXp <= person.skills[technique.skill] && (technique.clan === null || technique.clan === person.clan)) person.techniques.push(technique.id);
    }
    settleChakra(person);
  }
  // 家族间的旧怨，为日后的决斗与战争留下由头。
  const adults = w.people.filter((person) => sim.age(person) >= 216);
  for (let i = 0; i < 6; i += 1) {
    const a = sim.pick('setup', adults);
    const rivals = adults.filter((person) => person.clan !== a.clan);
    const b = sim.pick('setup', rivals);
    link(a, b, { rivalry: 3500, trust: -1500 });
    link(b, a, { rivalry: 2500, trust: -1000 });
  }
}

function foundInstitutions(sim: Sim): void {
  const { w, c } = sim;
  const nations = [...new Set(c.settlements.map((item) => item.nation))];
  for (const id of nations) {
    const members = c.settlements.filter((item) => item.nation === id);
    const capital = members[0];
    w.nations.push({
      id: sim.nextId('n'), name: nationName(sim, capital.name), capital: capital.id, members: members.map((item) => item.id), clan: capital.clan, legitimacy: 6000,
      ruler: w.clans.find((item) => item.id === capital.clan)!.leader, vacant: 0, founded: 0, lastSecession: null,
    });
  }
  const used = new Set<number>(w.clans.map((clan) => clan.leader!));
  for (const settlement of c.settlements) {
    const local = w.people.filter((person) => person.loc === settlement.province && sim.age(person) >= 300 && !used.has(person.id)).sort((a, b) => b.skills.administration - a.skills.administration || a.id - b.id)[0];
    if (local === undefined) continue;
    used.add(local.id);
    w.offices.find((item) => item.settlement === settlement.id)!.holder = local.id;
  }
  // 每个家族的学识最高者带着初始知识；每国首都附近各有一名医师与一名行政。
  const known = c.knowledge.filter((item) => item.initial);
  known.forEach((item, index) => {
    for (const clan of [c.clans[index % c.clans.length], c.clans[(index + 1) % c.clans.length]]) {
      const scholar = w.people.filter((person) => person.clan === clan.id && sim.age(person) >= 216 && sim.age(person) < 600).sort((a, b) => b.skills.scholarship - a.skills.scholarship || a.id - b.id)[0];
      const state = w.knowledge.find((entry) => entry.id === item.id)!;
      if (!state.carriers.includes(scholar.id)) state.carriers.push(scholar.id);
    }
  });
  const certify = (person: Person | undefined, career: CareerId, skill: Skill): void => {
    if (person === undefined) return;
    person.careers.push({ career, rank: 1, since: 0, issuer: '' });
    person.skills[skill] = Math.max(100, person.skills[skill]);
  };
  for (const nation of w.nations) {
    const provinces = nation.members.map((id) => sim.settlement(id).province);
    const pool = w.people.filter((person) => provinces.includes(person.loc) && sim.age(person) >= 216 && sim.age(person) < 660);
    for (const [career, skill] of [['healer', 'medicine'], ['administrator', 'administration'], ['teacher', 'scholarship'], ['warrior', 'taijutsu']] as const) {
      certify([...pool].filter((person) => person.careers.length === 0).sort((a, b) => b.skills[skill] - a.skills[skill] || a.id - b.id)[0], career, skill);
    }
  }
}

function drawFrom<T>(sim: Sim, stream: string, pool: readonly T[], count: number): T[] {
  const left = [...pool];
  return Array.from({ length: Math.min(count, left.length) }, () => left.splice(sim.int(stream, left.length), 1)[0]);
}

/** 这个世界有哪些由内容写成的制度与学问：先抽制度，再抽学问，各自连同所需的；模组的全都有。 */
function placeCrafts(sim: Sim): void {
  const { w, c } = sim;
  const [native, added] = [expand(c.native), expand(c.additions)];
  const first = withNeeds(native, drawFrom(sim, 'crafts', c.native.institutions, DRAWN.institutions).map(({ id }) => blueprintId(id)));
  const rest = c.native.knowledge.map(({ id }) => knowledgeId(id)).filter((id) => !first.includes(id));
  const chosen = withNeeds(native, [...first, ...drawFrom(sim, 'crafts', rest, DRAWN.knowledge)]);
  w.blueprints.push(...native.blueprints.filter(({ id }) => chosen.includes(id)).map(({ id }) => id), ...added.blueprints.map(({ id }) => id));
  w.knowledge.push(...[...native.knowledge.filter(({ id }) => chosen.includes(id)), ...added.knowledge].map(({ id }) => unstudied(id)));
}

/** 这个世界能立哪些契约、有哪些觉醒之路：自带的都在；内置新添的各抽一种，只抽在这里立得成、走得通的；模组的全都有。 */
function placeVows(sim: Sim): void {
  const { w, c } = sim;
  const [native, added] = [expand(c.native), expand(c.additions)];
  const has = (items: readonly { id: string }[], id: string): boolean => items.some((item) => item.id === id);
  const willing = ({ patron, with: only }: PactDef): boolean => only === undefined || has(patron === 'creature' ? w.creatures : patron === 'ruin' ? w.ruins : w.realms, only);
  // 有的文物要探过遗迹、受过灵界馈赠才出现，所以看遗迹与灵界里藏着什么，不看眼下有什么。
  const treasures = new Set(w.ruins.flatMap((ruin) => [c.get('ruins', ruin.id).held, c.get('ruins', ruin.id).relic, c.get('realms', c.get('ruins', ruin.id).realm).relic]));
  const open = ({ asks = [] }: PathDef): boolean => asks.every((ask) => ('artifact' in ask ? treasures.has(ask.artifact) : 'pact' in ask ? native.pacts.every((item) => item.id !== ask.pact || willing(item))
    : 'knowledge' in ask ? has(w.knowledge, ask.knowledge) : 'technique' in ask ? has(c.techniques, ask.technique) : 'bloodline' in ask ? has(c.clans.map(({ bloodline }) => ({ id: bloodline })), ask.bloodline) : 'realm' in ask ? has(w.realms, ask.realm) : true));
  const paths = drawFrom(sim, 'vows', native.paths.filter(open), DRAWN.paths);
  // 抽到的路需要一种新添的契约时，那种契约就在这里；否则另抽一种。
  const asked = native.pacts.filter(({ id }) => paths.some(({ asks }) => asks!.some((ask) => 'pact' in ask && ask.pact === id)));
  const pacts = asked.length > 0 ? asked : drawFrom(sim, 'vows', native.pacts.filter(willing), DRAWN.pacts);
  w.vows.push(...pacts.map(({ id }) => id), ...added.pacts.map(({ id }) => id));
  w.paths.push(...paths.map(({ id }) => id), ...added.paths.map(({ id }) => id));
}

function placeWonders(sim: Sim): void {
  const { w, c } = sim;
  const site = (def: RuinDef, stream: string): void => {
    w.realms.push({ id: def.realm, open: false, visitor: null, inside: 0, trap: 0, passes: 0, fails: 0 });
    w.ruins.push({
      id: def.id, province: def.provinces[sim.int(stream, def.provinces.length)], status: 'sealed', broken: false, held: def.held, relic: def.relic, explorations: 0, erosion: 0, lastExplored: null,
    });
    const holder = { kind: 'ruin' as const, id: def.id };
    w.artifacts.push({ id: def.held, status: 'intact', holder, provenance: [{ month: 0, kind: 'recorded', from: { kind: 'none' }, to: holder }] });
  };
  const beast = (def: CreatureDef, stream: string): void => {
    w.creatures.push({ id: def.id, province: def.provinces[sim.int(stream, def.provinces.length)], alive: true, goal: 'wander', target: null, goalUntil: sim.int(stream, 4), huntCooldown: 12, memory: [] });
  };
  for (const def of BASE.ruins) site(c.get('ruins', def.id), 'setup');
  for (const def of BASE.creatures) beast(c.get('creatures', def.id), 'setup');
  // 新添的用自己的随机流；内置的抽几样，模组的全都有。只在别的世界才有的地方出没的，不放进来。
  const able = (kind: 'ruins' | 'creatures', id: string): boolean => c.get(kind, id).provinces.length > 0;
  const pickSome = <T>(pool: readonly T[], count: number): T[] => drawFrom(sim, 'additions', pool, count);
  for (const { id } of [...pickSome(c.native.sites.filter(({ id }) => able('ruins', siteIds(id).ruin)), DRAWN.sites), ...c.additions.sites]) site(c.get('ruins', siteIds(id).ruin), 'additions');
  for (const { id } of [...pickSome(c.native.creatures.filter(({ id }) => able('creatures', creatureId(id))), DRAWN.creatures), ...c.additions.creatures]) beast(c.get('creatures', creatureId(id)), 'additions');
}
