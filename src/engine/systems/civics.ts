import type { Institution, KnowledgeState, Nation, Person, Settlement, War } from '../types';
import { ADULT, combatXp, findPath, present, rankOf, type Sim } from '../sim';
import { addInjury } from './health';
import { byText, clamp, sum } from '../util';
import { GIVEN_NAMES } from '../content';
import { giveMonth, givesOf, guardOf, orderOf, wants } from './gives';

export const LIMITS = { institutions: 30, villages: 4, settlementsPerProvince: 2, nations: 8, wars: 4, carriers: 8 } as const;
export const RESEARCH_MIN_XP = 60;
/** 用得着、养得起的时候，主事每月有多大机会办起一种新制度。 */
const CRAFT_BP = 300;

// ---------- 制度 ----------

export const institutionAt = (sim: Sim, settlement: string, blueprint: string): Institution | undefined =>
  sim.w.institutions.find((item) => item.settlement === settlement && item.blueprint === blueprint);
const active = (sim: Sim, settlement: string, blueprint: string): boolean => institutionAt(sim, settlement, blueprint)?.status === 'active';
const amount = (sim: Sim, id: string): number => (sim.knows(id) ? sim.c.get('knowledge', id).amount : 0);

function roleCandidates(sim: Sim, institution: Institution): Person[] {
  const blueprint = sim.c.get('blueprints', institution.blueprint);
  const settlement = sim.settlement(institution.settlement);
  const busy = new Set(sim.w.institutions.flatMap((item) => item.roles));
  const rank = (person: Person): number => blueprint.id === 'academy' ? Math.max(rankOf(person, 'researcher'), rankOf(person, 'teacher')) : rankOf(person, blueprint.career);
  const skill = sim.c.careers.find((item) => item.id === blueprint.career)!.skills;
  const xp = (person: Person): number => Math.max(...skill.map((id) => person.skills[id]));
  return sim.living
    .filter((person) => present(person) && person.loc === settlement.province && sim.age(person) >= ADULT && !busy.has(person.id))
    .sort((a, b) => rank(b) - rank(a) || xp(b) - xp(a) || a.id - b.id);
}

function staff(sim: Sim, institution: Institution): void {
  const settlement = sim.settlement(institution.settlement);
  institution.roles = institution.roles.map((id) => {
    if (id === null) return null;
    const person = sim.person(id);
    // 短途旅行不失去职位，长期离开才失去。
    return person.died === null && person.captive === null && (person.loc === settlement.province || person.activity?.kind === 'travel') ? id : null;
  });
  institution.roles.forEach((id, slot) => {
    if (id !== null) return;
    const next = roleCandidates(sim, institution)[0];
    if (next === undefined) return;
    institution.roles[slot] = next.id;
    sim.emit('role_filled', [next.id], { blueprint: institution.blueprint, settlement: settlement.id, slot }, sim.isPlayer(next) ? 2 : 1);
  });
}

export function institutionProblem(sim: Sim, settlement: Settlement, blueprintId: string, founder: Person): string | null {
  if (!sim.w.blueprints.includes(blueprintId)) return 'BLUEPRINT_ABSENT';
  const blueprint = sim.c.get('blueprints', blueprintId);
  if (blueprint.needs !== null && !sim.knows(blueprint.needs)) return 'BLUEPRINT_LOCKED';
  if (sim.w.institutions.length >= LIMITS.institutions) return 'INSTITUTION_CAP';
  if (institutionAt(sim, settlement.id, blueprintId) !== undefined) return 'INSTITUTION_EXISTS';
  if (settlement.stock.food < blueprint.food || settlement.stock.materials < materialCost(sim, blueprintId, founder)) return 'INSUFFICIENT_STOCK';
  return null;
}

export function materialCost(sim: Sim, blueprintId: string, founder: Person): number {
  const cost = sim.c.get('blueprints', blueprintId).materials;
  return cost === 0 ? 0 : Math.max(1, cost - rankOf(founder, 'artisan'));
}

export function foundInstitution(sim: Sim, settlement: Settlement, blueprintId: string, founder: Person): Institution {
  const blueprint = sim.c.get('blueprints', blueprintId);
  settlement.stock.food -= blueprint.food;
  settlement.stock.materials -= materialCost(sim, blueprintId, founder);
  const institution: Institution = {
    id: sim.nextId('i'), blueprint: blueprintId, settlement: settlement.id, status: 'active', founded: sim.w.month,
    roles: blueprint.slots.map(() => null), unpaid: 0, vacant: 0, declining: 0,
  };
  sim.w.institutions.push(institution);
  sim.emit('institution_founded', [founder.id], { blueprint: blueprintId, settlement: settlement.id }, 2);
  staff(sim, institution);
  return institution;
}

const staffable = (sim: Sim, settlement: Settlement, blueprint: string): boolean =>
  roleCandidates(sim, { id: '', blueprint, settlement: settlement.id, status: 'active', founded: 0, roles: [], unpaid: 0, vacant: 0, declining: 0 }).length > 0;

function wanted(sim: Sim, settlement: Settlement, blueprint: string): boolean {
  const nation = sim.nationOf(settlement.id);
  switch (blueprint) {
    case 'granary': return settlement.stock.food >= 40;
    case 'workshop': return settlement.stock.materials <= 2;
    case 'academy': return !nation?.members.some((id) => institutionAt(sim, id, 'academy') !== undefined) && sim.living.filter((person) => present(person) && person.loc === settlement.province && person.skills.scholarship >= RESEARCH_MIN_XP).length >= 2;
    case 'archive': return active(sim, settlement.id, 'academy') && sim.w.knowledge.some((item) => item.status === 'known' && item.carriers.length <= 2);
    case 'garrison': return nation !== undefined && (nation.legitimacy < 4000 || warOf(sim, nation.id) !== undefined);
    case 'council': return nation !== undefined && nation.capital === settlement.id && nation.legitimacy < 5000;
    default: return false;
  }
}

function institutionsMonth(sim: Sim): void {
  const { w, c } = sim;
  for (const institution of [...w.institutions]) {
    const settlement = sim.settlement(institution.settlement);
    const upkeep = c.get('blueprints', institution.blueprint).upkeep;
    const paid = settlement.stock.food >= upkeep;
    if (paid) settlement.stock.food -= upkeep;
    institution.unpaid = paid ? 0 : institution.unpaid + 1;
    staff(sim, institution);
    const empty = institution.roles.every((id) => id === null);
    institution.vacant = empty ? institution.vacant + 1 : 0;
    if (institution.status === 'active' && institution.unpaid >= c.rules.monthsToDecline) {
      institution.status = 'declining';
      institution.declining = 0;
      sim.emit('institution_declined', [], { blueprint: institution.blueprint, settlement: settlement.id }, 2);
    } else if (institution.status === 'declining') {
      institution.declining += 1;
      if (paid && !empty) {
        institution.status = 'active';
        sim.emit('institution_recovered', [], { blueprint: institution.blueprint, settlement: settlement.id }, 2);
      }
    }
    if (institution.vacant >= c.rules.monthsToVacant || (institution.status === 'declining' && institution.declining >= c.rules.monthsToDissolve)) {
      w.institutions.splice(w.institutions.indexOf(institution), 1);
      w.research = w.research.filter((item) => item.institution !== institution.id);
      for (const item of w.knowledge) if (item.archive === institution.id) item.archive = null;
      sim.emit('institution_dissolved', [], { blueprint: institution.blueprint, settlement: settlement.id, reason: institution.vacant >= c.rules.monthsToVacant ? 'vacant' : 'unpaid' }, 2);
      continue;
    }
    if (institution.status !== 'active' || empty) continue;
    if (institution.blueprint === 'granary') settlement.stock.food = Math.min(999, settlement.stock.food + 3 + amount(sim, 'k01') + amount(sim, 'k05'));
    if (institution.blueprint === 'workshop') settlement.stock.materials = Math.min(999, settlement.stock.materials + 2 + amount(sim, 'k02') + amount(sim, 'k06'));
    if (institution.blueprint === 'academy' && (w.month - institution.founded) % 6 === 5) teachKnowledge(sim, institution);
    giveMonth(sim, settlement, givesOf(sim, institution));
  }
  let founded = 0;
  for (const settlement of [...w.settlements].sort((a, b) => byText(a.id, b.id))) {
    const office = w.offices.find((item) => item.settlement === settlement.id);
    if (office === undefined || office.holder === null || w.player.id === office.holder) continue;
    const holder = sim.person(office.holder);
    for (const blueprint of c.blueprints) {
      if (founded >= 2) return;
      if (institutionProblem(sim, settlement, blueprint.id, holder) !== null || !wanted(sim, settlement, blueprint.id)) continue;
      // 没有人手或养不起一年就不建，避免反复建立又荒废。
      if (settlement.stock.food < blueprint.food + 12 * blueprint.upkeep || !staffable(sim, settlement, blueprint.id)) continue;
      if (!sim.chance('institution', c.rules.emergenceBP)) continue;
      foundInstitution(sim, settlement, blueprint.id, holder);
      founded += 1;
    }
  }
  craftsMonth(sim);
}

/**
 * 旁人办起由内容写成的制度：每月全世界至多一处，每个地方至多一种，各地因此长得不一样。
 * 给自带的机构留出名额。用自己的随机流，不搅动别的事。
 */
function craftsMonth(sim: Sim): void {
  const { w, c } = sim;
  const crafts = w.blueprints.map((id) => c.get('blueprints', id)).filter((item) => item.gives !== undefined);
  if (crafts.length === 0 || w.institutions.length >= LIMITS.institutions - 6) return;
  for (const settlement of [...w.settlements].sort((a, b) => byText(a.id, b.id))) {
    const holder = w.offices.find((item) => item.settlement === settlement.id)?.holder;
    if (holder === null || holder === undefined || holder === w.player.id || crafts.some((item) => institutionAt(sim, settlement.id, item.id) !== undefined)) continue;
    const fit = crafts.filter((item) => institutionProblem(sim, settlement, item.id, sim.person(holder)) === null && settlement.stock.food >= item.food + 12 * item.upkeep
      && wants(sim, settlement, item.gives!) && staffable(sim, settlement, item.id));
    if (fit.length === 0 || !sim.chance('crafts', CRAFT_BP)) continue;
    foundInstitution(sim, settlement, sim.pick('crafts', fit).id, sim.person(holder));
    return;
  }
}

// ---------- 知识 ----------

function carry(item: KnowledgeState, person: Person): void {
  if (item.carriers.length < LIMITS.carriers && !item.carriers.includes(person.id)) item.carriers.push(person.id);
}

function teachKnowledge(sim: Sim, institution: Institution): void {
  const province = sim.settlement(institution.settlement).province;
  const students = sim.living.filter((person) => present(person) && person.loc === province && person.skills.scholarship >= 30).sort((a, b) => b.skills.scholarship - a.skills.scholarship || a.id - b.id);
  const known = sim.w.knowledge.filter((item) => item.status === 'known' && item.carriers.length < LIMITS.carriers
    && (item.archive !== null || item.carriers.some((id) => institution.roles.includes(id) || sim.person(id).loc === province)));
  known.sort((a, b) => a.carriers.length - b.carriers.length || byText(a.id, b.id));
  for (const item of known) {
    const student = students.find((person) => !item.carriers.includes(person.id));
    if (student === undefined) continue;
    carry(item, student);
    sim.emit('knowledge_taught', [student.id], { knowledge: item.id, settlement: institution.settlement }, sim.isPlayer(student) ? 2 : 1);
    return;
  }
}

export function researchProblem(sim: Sim, person: Person, institution: Institution, knowledge: string): string | null {
  const item = sim.w.knowledge.find((entry) => entry.id === knowledge);
  if (item === undefined) return 'KNOWLEDGE_NOT_RESEARCHABLE';
  if (institution.blueprint !== 'academy' || institution.status !== 'active' || !institution.roles.includes(person.id)) return 'SCHOLAR_REQUIRED';
  if (person.skills.scholarship < RESEARCH_MIN_XP) return 'SKILL_TOO_LOW';
  const def = sim.c.get('knowledge', knowledge);
  if (def.points === 0 && item.status === 'known') return 'KNOWLEDGE_NOT_RESEARCHABLE';
  if (item.status === 'known' || def.needs.some((id) => !sim.knows(id)) || sim.w.research.some((project) => project.knowledge === knowledge)) return 'KNOWLEDGE_NOT_RESEARCHABLE';
  if (sim.w.research.some((project) => project.institution === institution.id)) return 'RESEARCH_SLOT_BUSY';
  if (sim.settlement(institution.settlement).stock.materials < Math.max(1, def.materials)) return 'INSUFFICIENT_STOCK';
  return null;
}

export function startResearch(sim: Sim, person: Person, institution: Institution, knowledge: string): void {
  sim.w.research.push({ id: sim.nextId('q'), institution: institution.id, knowledge, started: sim.w.month, points: 0, stalled: 0, overshoot: 0 });
  sim.emit('research_started', [person.id], { knowledge, settlement: institution.settlement }, 2);
}

export const researchPoints = (sim: Sim, institution: Institution): number =>
  sum(institution.roles.map((id) => {
    if (id === null) return 0;
    const person = sim.person(id);
    return person.skills.scholarship < RESEARCH_MIN_XP ? 0 : Math.min(12, 4 + Math.floor(person.skills.scholarship / 100)) + rankOf(person, 'researcher');
  }));

function knowledgeMonth(sim: Sim): void {
  const { w, c } = sim;
  for (const project of [...w.research]) {
    const institution = w.institutions.find((item) => item.id === project.institution)!;
    const settlement = sim.settlement(institution.settlement);
    const def = c.get('knowledge', project.knowledge);
    const item = w.knowledge.find((entry) => entry.id === project.knowledge)!;
    const cost = Math.max(1, def.materials);
    const points = institution.status === 'active' ? researchPoints(sim, institution) : 0;
    if (settlement.stock.materials < cost || points === 0) {
      project.stalled += 1;
      if (project.stalled >= 3) {
        w.research.splice(w.research.indexOf(project), 1);
        sim.emit('research_cancelled', [], { knowledge: def.id, settlement: settlement.id }, 1);
      }
      continue;
    }
    project.stalled = 0;
    settlement.stock.materials -= cost;
    project.points += points;
    if (project.points < Math.max(24, def.points)) continue;
    if (!sim.chance('research', c.rules.researchBaseBP + c.rules.researchStepBP * project.overshoot)) {
      project.overshoot += 1;
      continue;
    }
    const scholars = institution.roles.filter((id): id is number => id !== null);
    const lead = scholars.map((id) => sim.person(id)).sort((a, b) => b.skills.scholarship - a.skills.scholarship || a.id - b.id)[0];
    const again = item.invented !== null || def.initial;
    item.status = 'known';
    item.invented = w.month;
    item.inventor = lead.id;
    for (const id of scholars) carry(item, sim.person(id));
    w.research.splice(w.research.indexOf(project), 1);
    for (const id of scholars) {
      sim.addXp(sim.person(id), 'scholarship', 40);
      sim.fame(sim.person(id), 60);
    }
    sim.remember(lead, sim.emit('knowledge_invented', scholars, { knowledge: def.id, again, settlement: settlement.id }, 3), 10000);
  }
  // 档案馆收存最濒危的知识。
  for (const institution of w.institutions) {
    if (institution.blueprint !== 'archive' || institution.status !== 'active') continue;
    const capacity = 4 + amount(sim, 'k11');
    if (w.knowledge.filter((item) => item.archive === institution.id).length >= capacity) continue;
    const next = w.knowledge.filter((item) => item.status === 'known' && item.archive === null).sort((a, b) => a.carriers.length - b.carriers.length || byText(a.id, b.id))[0];
    if (next === undefined) continue;
    next.archive = institution.id;
    sim.emit('knowledge_archived', [], { knowledge: next.id, settlement: institution.settlement });
  }
  for (const item of w.knowledge) {
    if (item.status !== 'known' || item.carriers.length > 0 || item.archive !== null) continue;
    item.status = 'lost';
    sim.emit('knowledge_lost', [], { knowledge: item.id }, 3);
  }
  // NPC 学者自行立项。
  for (const institution of w.institutions) {
    if (institution.blueprint !== 'academy' || institution.status !== 'active' || w.research.some((item) => item.institution === institution.id)) continue;
    const scholar = institution.roles.map((id) => (id === null ? null : sim.person(id))).find((person) => person !== null && !sim.isPlayer(person) && person.skills.scholarship >= RESEARCH_MIN_XP);
    if (scholar === null || scholar === undefined) continue;
    const topics = c.knowledge.filter((def) => researchProblem(sim, scholar, institution, def.id) === null);
    if (topics.length > 0 && sim.chance('research', 2000)) startResearch(sim, scholar, institution, sim.pick('research', topics).id);
  }
}

// ---------- 建村 ----------

export function neighbours(sim: Sim, province: string): string[] {
  return sim.c.provinces.map((item) => item.id).filter((id) => sim.c.routes.some((route) => (route.a === province && route.b === id) || (route.b === province && route.a === id)));
}

export function villageProblem(sim: Sim, parent: Settlement, province: string, governor: Person | null): string | null {
  const rules = sim.c.rules;
  if (!neighbours(sim, parent.province).includes(province)) return 'FOUNDING_SITE_INVALID';
  if (sim.w.settlements.length >= sim.c.settlements.length + LIMITS.villages) return 'SETTLEMENT_CAP';
  if (sim.local(province).length >= LIMITS.settlementsPerProvince) return 'PROVINCE_SETTLEMENT_CAP';
  if (parent.population < 600) return 'FOUNDING_POPULATION_TOO_LOW';
  if ((sim.w.foundingCooldown[parent.id] ?? -1e6) > sim.w.month) return 'FOUNDING_COOLDOWN';
  if (parent.stock.food < rules.villageCostFood || parent.stock.coins < rules.villageCostCoins) return 'INSUFFICIENT_STOCK';
  if (governor === null || !governorEligible(sim, governor, [parent.province, province])) return 'NO_ELIGIBLE_GOVERNOR';
  return null;
}

export const governorEligible = (sim: Sim, person: Person, provinces: string[]): boolean =>
  person.died === null && person.captive === null && sim.age(person) >= ADULT && person.clan !== null && provinces.includes(person.loc)
  && !sim.w.offices.some((office) => office.holder === person.id);

export function foundVillage(sim: Sim, parent: Settlement, province: string, governor: Person): Settlement {
  const rules = sim.c.rules;
  parent.stock.food -= rules.villageCostFood;
  parent.stock.coins -= rules.villageCostCoins;
  parent.population -= rules.villageMigrants;
  sim.w.foundingCooldown[parent.id] = sim.w.month + 12;
  const suffix = ['村', '里', '浜', '野'];
  const taken = new Set(sim.w.settlements.map((item) => item.name));
  const invent = (): string => GIVEN_NAMES[sim.int('names', GIVEN_NAMES.length)] + suffix[sim.int('names', suffix.length)];
  let name = invent();
  while (taken.has(name)) name = invent();
  const village: Settlement = {
    id: sim.nextId('v'), name, province, population: rules.villageMigrants,
    stock: { food: rules.villageCostFood, materials: 0, coins: rules.villageCostCoins }, parent: parent.id, founded: sim.w.month, short: false,
  };
  sim.w.settlements.push(village);
  sim.w.offices.push({ settlement: village.id, holder: governor.id });
  sim.nationOf(parent.id)?.members.push(village.id);
  sim.remember(governor, sim.emit('village_founded', [governor.id], { settlement: village.id, name, province, parent: parent.id }, 3), 10000);
  sim.fame(governor, 60);
  return village;
}

function villagesMonth(sim: Sim): void {
  const { w, c } = sim;
  for (const parent of [...w.settlements].sort((a, b) => byText(a.id, b.id))) {
    if (parent.population < 700 || parent.stock.coins < 14 || parent.stock.food < 30) continue;
    const holder = w.offices.find((item) => item.settlement === parent.id)?.holder;
    if (holder === null || holder === undefined || holder === w.player.id) continue;
    const site = neighbours(sim, parent.province).filter((id) => sim.local(id).length < LIMITS.settlementsPerProvince)
      .sort((a, b) => sim.local(a).length - sim.local(b).length || byText(a, b))[0];
    if (site === undefined) continue;
    const governor = sim.living.find((person) => !sim.isPlayer(person) && governorEligible(sim, person, [parent.province, site])) ?? null;
    if (villageProblem(sim, parent, site, governor) !== null || !sim.chance('village', c.rules.villageBP)) continue;
    foundVillage(sim, parent, site, governor!);
    return;
  }
}

// ---------- 国家与战争 ----------

export const warOf = (sim: Sim, nation: string): War | undefined => sim.w.wars.find((war) => war.aggressor === nation || war.defender === nation);
const pair = (a: string, b: string): [string, string] => (byText(a, b) < 0 ? [a, b] : [b, a]);
export const truceOf = (sim: Sim, a: string, b: string) => {
  const [first, second] = pair(a, b);
  return sim.w.truces.find((item) => item.a === first && item.b === second && item.until > sim.w.month);
};
export const nationById = (sim: Sim, id: string): Nation => sim.w.nations.find((item) => item.id === id)!;

export function adjacent(sim: Sim, a: Nation, b: Nation): boolean {
  const left = a.members.map((id) => sim.settlement(id).province);
  const right = b.members.map((id) => sim.settlement(id).province);
  return left.some((from) => right.some((to) => from === to || neighbours(sim, from).includes(to)));
}

export function strength(sim: Sim, nation: Nation, short: boolean, defending: boolean): number {
  const posts = nation.members.filter((id) => active(sim, id, 'garrison')).length;
  const base = Math.floor(sum(nation.members.map((id) => sim.settlement(id).population)) / 100) + posts * (5 + amount(sim, 'k04') + amount(sim, 'k08')) + guardOf(sim, nation);
  const supplied = short ? Math.floor(base / 2) : base;
  return Math.max(1, defending ? Math.floor((supplied * (12000 + (sim.knows('k08') ? 500 : 0))) / 10000) : supplied);
}

export function warProblem(sim: Sim, from: Nation, to: Nation): string | null {
  if (from.id === to.id) return 'WAR_TARGET_INVALID';
  if (sim.w.wars.length >= LIMITS.wars || warOf(sim, from.id) !== undefined || warOf(sim, to.id) !== undefined) return 'NATION_AT_WAR';
  if (truceOf(sim, from.id, to.id) !== undefined) return 'WAR_TRUCE_ACTIVE';
  if (!adjacent(sim, from, to)) return 'NATIONS_NOT_ADJACENT';
  const { stock } = sim.settlement(from.capital);
  if (stock.food < 16 || stock.materials < 4) return 'INSUFFICIENT_STOCK';
  return null;
}

export function declareWar(sim: Sim, from: Nation, to: Nation): void {
  sim.w.wars.push({
    id: sim.nextId('w'), aggressor: from.id, defender: to.id, declared: sim.w.month, score: 0, foodA: 0, foodD: 0, materialsA: 0, materialsD: 0,
    casualtiesA: 0, casualtiesD: 0, vacantA: 0, vacantD: 0,
  });
  sim.emit('war_declared', [from.ruler, to.ruler].filter((id): id is number => id !== null), { from: from.name, to: to.name }, 3);
}

export const acceptsPeace = (sim: Sim, war: War, side: 'A' | 'D', short: boolean): boolean => {
  const own = side === 'A' ? war.score : -war.score;
  return own <= 0 || short || sim.w.month - war.declared >= 6;
};

export function endWar(sim: Sim, war: War, reason: string): void {
  sim.w.wars.splice(sim.w.wars.indexOf(war), 1);
  const [a, d] = [nationById(sim, war.aggressor), nationById(sim, war.defender)];
  const victory = reason === 'victory';
  const [first, second] = pair(a.id, d.id);
  sim.w.truces = sim.w.truces.filter((item) => item.a !== first || item.b !== second);
  sim.w.truces.push({ a: first, b: second, until: sim.w.month + (victory ? 24 : 12) });
  const winner = war.score > 0 ? a : d;
  sim.emit('war_ended', [a.ruler, d.ruler].filter((id): id is number => id !== null), {
    from: a.name, to: d.name, reason, winner: victory ? winner.name : null, months: sim.w.month - war.declared,
    food: war.foodA + war.foodD, materials: war.materialsA + war.materialsD, casualties: war.casualtiesA + war.casualtiesD,
  }, 3);
}

function dissolve(sim: Sim, nation: Nation, reason: string): void {
  const { w } = sim;
  w.nations.splice(w.nations.indexOf(nation), 1);
  w.truces = w.truces.filter((item) => item.a !== nation.id && item.b !== nation.id);
  const war = warOf(sim, nation.id);
  if (war !== undefined) w.wars.splice(w.wars.indexOf(war), 1);
  sim.emit('nation_dissolved', [], { name: nation.name, reason }, 3);
}

function frontline(sim: Sim, nation: Nation): Settlement {
  const members = nation.members.map((id) => sim.settlement(id));
  return members.filter((item) => item.id !== nation.capital).sort((a, b) => b.population - a.population || byText(a.id, b.id))[0] ?? sim.settlement(nation.capital);
}

function warMonth(sim: Sim, war: War): void {
  const rules = sim.c.rules;
  const [a, d] = [nationById(sim, war.aggressor), nationById(sim, war.defender)];
  const supply = (nation: Nation): boolean => {
    const { stock } = sim.settlement(nation.capital);
    const food = Math.max(1, rules.warFood - amount(sim, 'k07'));
    if (stock.food < food || stock.materials < rules.warMaterials) {
      nation.legitimacy = clamp(nation.legitimacy + rules.legitimacyShortage, 0, 10000);
      sim.emit('war_shortage', [], { name: nation.name }, 1);
      return true;
    }
    stock.food -= food;
    stock.materials -= rules.warMaterials;
    if (nation === a) [war.foodA, war.materialsA] = [war.foodA + food, war.materialsA + rules.warMaterials];
    else [war.foodD, war.materialsD] = [war.foodD + food, war.materialsD + rules.warMaterials];
    return false;
  };
  const [shortA, shortD] = [supply(a), supply(d)];
  war.vacantA = a.ruler === null ? war.vacantA + 1 : 0;
  war.vacantD = d.ruler === null ? war.vacantD + 1 : 0;
  const [power, guard] = [strength(sim, a, shortA, false), strength(sim, d, shortD, true)];
  const won = sim.chance('war', Math.floor((10000 * power) / (power + guard)));
  war.score += won ? 1 : -1;
  const [winner, loser] = won ? [a, d] : [d, a];
  const front = frontline(sim, d);
  const lose = (settlement: Settlement, bp: number): number => {
    const lost = Math.min(settlement.population, Math.max(1, Math.floor((settlement.population * bp) / 10000)));
    settlement.population -= lost;
    sim.w.casualties += lost;
    return lost;
  };
  const biggest = (nation: Nation): Settlement => nation.members.map((id) => sim.settlement(id)).sort((x, y) => y.population - x.population || byText(x.id, y.id))[0];
  const lostLoser = lose(loser === d ? front : biggest(loser), rules.warLoserLossBP);
  const lostWinner = lose(biggest(winner), rules.warWinnerLossBP);
  if (won) [war.casualtiesA, war.casualtiesD] = [war.casualtiesA + lostWinner, war.casualtiesD + lostLoser];
  else [war.casualtiesA, war.casualtiesD] = [war.casualtiesA + lostLoser, war.casualtiesD + lostWinner];
  loser.legitimacy = clamp(loser.legitimacy + rules.legitimacyDefeat, 0, 10000);
  winner.legitimacy = clamp(winner.legitimacy + rules.legitimacyVictory, 0, 10000);
  sim.emit('war_campaign', champions(sim, a, d), { winner: winner.name, loser: loser.name, at: front.id, casualties: lostLoser + lostWinner }, 2);
  if (Math.abs(war.score) >= 3) {
    const [victor, beaten] = war.score > 0 ? [a, d] : [d, a];
    const prize = frontline(sim, beaten);
    const from = sim.settlement(beaten.capital).stock;
    const paid = Math.min(6, from.coins);
    from.coins -= paid;
    sim.settlement(victor.capital).stock.coins += paid;
    endWar(sim, war, 'victory');
    beaten.members = beaten.members.filter((id) => id !== prize.id);
    victor.members.push(prize.id);
    sim.emit('settlement_taken', [], { settlement: prize.id, from: beaten.name, to: victor.name }, 3);
    if (beaten.members.length === 0) dissolve(sim, beaten, 'annexed');
    return;
  }
  if (war.vacantA >= 3 || war.vacantD >= 3) return endWar(sim, war, 'collapse');
  if (sim.w.month - war.declared >= 24) return endWar(sim, war, 'exhaustion');
  // 双方都由 NPC 统治且都愿意停战。
  if (a.ruler !== sim.w.player.id && d.ruler !== sim.w.player.id && sim.w.month - war.declared >= 6 && acceptsPeace(sim, war, 'A', shortA) && acceptsPeace(sim, war, 'D', shortD) && sim.chance('war', 2000)) endWar(sim, war, 'white_peace');
}

export function nationName(sim: Sim, settlement: string): string {
  const base = `${settlement.slice(0, -1)}之国`;
  return sim.w.nations.some((item) => item.name === base) ? `新${base}` : base;
}

/** 双方各有一名战技最高的人在前线交手：得到历练，也可能受伤并结仇。受控角色不会被自动征召。 */
function champions(sim: Sim, a: Nation, b: Nation): number[] {
  const pick = (nation: Nation): Person | undefined => {
    const provinces = nation.members.map((id) => sim.settlement(id).province);
    return sim.living.filter((person) => !sim.isPlayer(person) && present(person) && sim.age(person) >= ADULT && person.vitality >= 500 && provinces.includes(person.loc))
      .sort((x, y) => combatXp(y) - combatXp(x) || x.id - y.id)[0];
  };
  const pairOf = [pick(a), pick(b)].filter((person): person is Person => person !== undefined);
  if (pairOf.length < 2 || pairOf[0].id === pairOf[1].id) return [];
  pairOf.forEach((person, index) => {
    sim.addXp(person, 'taijutsu', 30);
    sim.relate(person.id, pairOf[1 - index].id, { rivalry: 1500, trust: -500 });
    if (!sim.chance('war', 3000)) return;
    const level = 1 + sim.int('war', 2);
    addInjury(person, { area: sim.pick('war', ['head', 'torso', 'arm', 'leg'] as const), level, months: level * 2 });
    sim.hurt(person, 150 * level);
    sim.strain(person, 100 * level);
  });
  return pairOf.map((person) => person.id);
}

function nationsMonth(sim: Sim): void {
  const { w, c } = sim;
  const rules = c.rules;
  for (const nation of [...w.nations]) {
    nation.ruler = w.clans.find((clan) => clan.id === nation.clan)?.leader ?? null;
    nation.vacant = nation.ruler === null ? nation.vacant + 1 : 0;
    if (!nation.members.includes(nation.capital)) nation.capital = nation.members.map((id) => sim.settlement(id)).sort((a, b) => b.population - a.population || byText(a.id, b.id))[0].id;
    let change = nation.ruler === null ? rules.legitimacyVacant : rules.legitimacyRuler;
    const council = institutionAt(sim, nation.capital, 'council');
    if (council?.status === 'active') {
      const speaker = council.roles[0];
      change += rules.legitimacyCouncil + amount(sim, 'k09') + (speaker === null ? 0 : 10 * rankOf(sim.person(speaker), 'administrator'));
    }
    change += orderOf(sim, nation);
    change += Math.trunc((rules.legitimacyShortage * nation.members.filter((id) => sim.settlement(id).short).length) / nation.members.length);
    // 疆域越大越难治理；合法性偏离 6000 越远，回落或回升越快。
    change -= 20 * Math.max(0, nation.members.length - 3) + Math.trunc((nation.legitimacy - 6000) / 60);
    nation.legitimacy = clamp(nation.legitimacy + change, 0, 10000);
  }
  const threshold = 3000 - (sim.knows('k10') ? c.get('knowledge', 'k10').amount : 0);
  for (const nation of [...w.nations]) {
    if (nation.members.length < 2 || nation.legitimacy >= threshold + 300 * Math.max(0, nation.members.length - 5) || w.nations.length >= LIMITS.nations) continue;
    if (nation.lastSecession !== null && w.month - nation.lastSecession < 24) continue;
    const target = nation.members.filter((id) => id !== nation.capital).sort(byText).find((id) => {
      const holder = w.offices.find((item) => item.settlement === id)?.holder;
      if (holder === null || holder === undefined || holder === w.player.id) return false;
      const clan = sim.person(holder).clan;
      return clan !== null && clan !== nation.clan && w.clans.some((item) => item.id === clan && item.leader !== null);
    });
    if (target === undefined || !sim.chance('secession', rules.secessionBP)) continue;
    const holder = sim.person(w.offices.find((item) => item.settlement === target)!.holder!);
    nation.members = nation.members.filter((id) => id !== target);
    nation.lastSecession = w.month;
    const settlement = sim.settlement(target);
    const created: Nation = {
      id: sim.nextId('n'), name: nationName(sim, settlement.name), capital: target, members: [target], clan: holder.clan!, legitimacy: 5000,
      ruler: w.clans.find((item) => item.id === holder.clan)!.leader, vacant: 0, founded: w.month, lastSecession: null,
    };
    w.nations.push(created);
    const [first, second] = pair(created.id, nation.id);
    w.truces.push({ a: first, b: second, until: w.month + 24 });
    sim.emit('nation_formed', [holder.id], { name: created.name, from: nation.name, settlement: target }, 3);
    break;
  }
  // 归附：难以为继的单城小国并入稳固的邻国。
  for (const nation of [...w.nations]) {
    if (nation.members.length !== 1 || nation.legitimacy >= 1500 || nation.ruler === w.player.id || warOf(sim, nation.id) !== undefined || w.month - nation.founded < 24) continue;
    const host = w.nations.filter((other) => other !== nation && other.legitimacy >= 5000 && warOf(sim, other.id) === undefined && adjacent(sim, nation, other)).sort((a, b) => b.legitimacy - a.legitimacy || byText(a.id, b.id))[0];
    if (host === undefined || !sim.chance('secession', 500)) continue;
    host.members.push(...nation.members);
    sim.emit('nation_joined', [], { name: nation.name, to: host.name, settlement: nation.capital }, 3);
    nation.members = [];
    dissolve(sim, nation, 'joined');
    break;
  }
  w.truces = w.truces.filter((item) => item.until > w.month);
  for (const war of [...w.wars]) if (w.wars.includes(war)) warMonth(sim, war);
  for (const nation of [...w.nations]) {
    if (nation.ruler === null || nation.ruler === w.player.id || warOf(sim, nation.id) !== undefined) continue;
    const capital = sim.settlement(nation.capital);
    const target = w.nations.find((other) => warProblem(sim, nation, other) === null && (
      nation.legitimacy < 4000 || sim.person(nation.ruler!).temper.ambition >= 6500
      || other.members.some((id) => {
        const holder = w.offices.find((item) => item.settlement === id)?.holder;
        return holder !== null && holder !== undefined && sim.person(holder).clan === nation.clan;
      })
      || (capital.stock.food < 6 && sim.settlement(other.capital).stock.food >= capital.stock.food * 3)));
    // 首领的野心越大越容易开战。
    if (target !== undefined && sim.chance('war', Math.floor((rules.warBP * (5000 + sim.person(nation.ruler).temper.ambition)) / 10000))) declareWar(sim, nation, target);
  }
}

export function civicsMonth(sim: Sim): void {
  institutionsMonth(sim);
  knowledgeMonth(sim);
  villagesMonth(sim);
  nationsMonth(sim);
}

export const routeMonths = (sim: Sim, from: string, to: string): number => findPath(sim.c, from, to)?.months ?? 99;
