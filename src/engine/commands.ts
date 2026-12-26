import { settleChakra } from './systems/chakra';
import { ATTRS, CHAKRA_TRAITS, type ChakraTrait, SKILLS, type AssistPolicy, type Attr, type CareerId, type ContractGoal, type GameEvent, type Order, type Permission, type Person, type Resource, type Skill, type Wish, type World } from './types';
import type { Content } from './registry';
import { ADULT, findPath, inRealm, MAX_LIVING, MARRIAGE_AGE, present, rankOf, Sim, traveling } from './sim';
import { interruptible, startTeaching, startTraining, startTravel, teachingMonths, teachProblem, INTENSE_ENERGY, TRAIN_ENERGY } from './systems/activity';
import { acceptProblem, contractOf, createContract, failContract, MAX_CONTRACTS } from './systems/contracts';
import { accept, nextStep, postingKey, postings, settle as settleContract, startWork } from './systems/jobs';
import { abandonActivity, fighterProblem, resolveCombat, type CombatMode, type Objective } from './systems/combat';
import { releaseCaptive, treat, treatmentProblem, tryEscape, type TreatTarget } from './systems/health';
import { createPerson, endCouple, formCouple, giveBirth, partnerOf, partnershipProblem, spendTime } from './systems/family';
import { delegate } from './systems/politics';
import { careerXp, qualify, qualifyProblem } from './systems/careers';
import { acceptsPeace, declareWar, endWar, foundInstitution, foundVillage, institutionProblem, nationById, researchProblem, startResearch, villageProblem, warProblem } from './systems/civics';
import { confront, confrontProblem, explore, exploreProblem, heldBy, power } from './systems/supernatural';
import { endPact, makePact, pactProblem } from './systems/pacts';
import { closeRealm, enterProblem, enterRealm } from './systems/realms';
import { effectsProblem, resolveChoice } from './systems/rules';
import { lifeOption } from './life';
import { lifeProblem, moot, occasions, settle } from './systems/life';
import { storyStep } from './story';
import { attemptTest, follow, lapse, storyFight, storyProblem } from './systems/story';
import { heirsOf, takeControl } from './systems/death';
import { isElder, settleCharge, wishProblem } from './systems/legacy';

export type Command =
  | { type: 'train'; skill: Skill; months: number; intense: boolean }
  | { type: 'travel'; to: string }
  | { type: 'rest'; months: number }
  | { type: 'teach'; student: number; skill: Skill; technique?: string }
  | { type: 'requestLesson'; teacher: number; skill: Skill }
  | { type: 'cancelActivity' }
  | { type: 'spendTime'; target: number }
  | { type: 'proposePartner'; target: number }
  | { type: 'endPartner' }
  | { type: 'setWilling'; willing: boolean }
  | { type: 'acceptContract'; contract: string }
  | { type: 'pursueContract' }
  | { type: 'abandonContract' }
  | { type: 'createContract'; settlement: string; goal: { kind: 'courier' | 'patrol'; province: string } | { kind: 'deliver'; resource: 'food' | 'materials'; quantity: number; from: string } | Exclude<ContractGoal, { kind: 'courier' | 'patrol' | 'deliver' }>; reward: number; months: number }
  | { type: 'transfer'; from: string; to: string; resource: Resource; amount: number }
  | { type: 'delegate'; to: number; settlement: string; permissions: Permission[]; months: number }
  | { type: 'revoke'; delegation: string }
  | { type: 'resign' }
  | { type: 'takeRole'; institution: string; slot: number }
  | { type: 'fight'; mode: CombatMode; objective: Objective; allies: number[]; enemies: number[] }
  | { type: 'setOrders'; orders: Order[] }
  | { type: 'escape' }
  | { type: 'release'; captive: number }
  | { type: 'treat'; patient: number; target: TreatTarget }
  | { type: 'qualify'; career: CareerId }
  | { type: 'foundVillage'; parent: string; province: string; governor: number }
  | { type: 'foundInstitution'; settlement: string; blueprint: string }
  | { type: 'research'; institution: string; knowledge: string }
  | { type: 'declareWar'; target: string }
  | { type: 'proposePeace' }
  | { type: 'explore'; ruin: string; bold: boolean }
  | { type: 'confront'; creature: string; slay: boolean }
  | { type: 'offerPact'; kind: string; patron: string; settlement: string }
  | { type: 'breakPact' }
  | { type: 'giveArtifact'; artifact: string; to: number }
  | { type: 'enterRealm'; realm: string }
  | { type: 'leaveRealm' }
  | { type: 'ruleChoice'; choice: string; option: string }
  | { type: 'lifeChoice'; choice: string; option: string }
  | { type: 'storyChoice'; step: string; option: string }
  | { type: 'storyAttempt'; step: string }
  | { type: 'storyDrop' }
  | { type: 'retire'; successor: number | null }
  | { type: 'setHeir'; heir: number | null }
  | { type: 'setWill'; wish: Wish | null }
  | { type: 'assist'; policy: AssistPolicy }
  | { type: 'sandbox'; lifespanBP: number; manualBirth: boolean }
  | { type: 'sandboxBirth'; parents: number[] }
  | { type: 'selectStart'; person: number }
  | { type: 'observe' }
  | { type: 'createProtagonist'; protagonist: Protagonist };

export type Protagonist =
  | { mode: 'random'; couple: number | null }
  | { mode: 'balanced' | 'unrestricted'; name: string; clan: string; age: number; aptitude: number; attr: Record<Attr, number>; chakra: Record<ChakraTrait, number>; skills: Partial<Record<Skill, number>>; bloodline: string | null };

export type CommandType = Command['type'];
type Of<T extends CommandType> = Extract<Command, { type: T }>;
interface Spec<T extends CommandType> {
  /** 返回拒绝码；null 表示可以执行。必须是纯函数，界面用它决定按钮是否可用。 */
  check: (sim: Sim, command: Of<T>, actor: Person) => string | null;
  apply: (sim: Sim, command: Of<T>, actor: Person) => void;
  /** 不需要受控角色（起点选择、沙盒等）。 */
  anyone?: true;
  /** 被俘或在灵界时也能执行。 */
  always?: true;
}

const range = (value: number, min: number, max: number): boolean => Number.isInteger(value) && value >= min && value <= max;
const exists = (sim: Sim, id: number): Person | undefined => sim.w.people[id];
const near = (sim: Sim, actor: Person, id: number): Person | null => {
  const person = exists(sim, id);
  return person !== undefined && person.died === null && person.id !== actor.id && person.loc === actor.loc && !inRealm(person) && !traveling(person) ? person : null;
};
const office = (sim: Sim, actor: Person) => sim.w.offices.find((item) => item.holder === actor.id);
export const ruledNation = (sim: Sim, actor: Person) => sim.w.nations.find((nation) => nation.ruler === actor.id);
const atStart = (sim: Sim): string | null => (sim.w.month !== sim.w.startMonth || sim.w.player.chosen ? 'START_CLOSED' : null);

export const CREATION_POINTS = 100;
export function creationCost(input: Extract<Protagonist, { mode: 'balanced' | 'unrestricted' }>): number {
  let points = 0;
  for (const attr of ATTRS) points += Math.ceil(Math.max(0, input.attr[attr] - 3000) / 100);
  for (const trait of CHAKRA_TRAITS) points += Math.ceil(Math.max(0, input.chakra[trait] - 3000) / 100);
  points += Math.ceil(Math.max(0, input.aptitude - 10000) / 100) * 2;
  for (const skill of SKILLS) points += Math.ceil((input.skills[skill] ?? 0) / 10);
  return points + (input.bloodline === null ? 0 : 20);
}

export const eligibleCouples = (sim: Sim) => sim.w.couples.filter((couple) => [couple.a, couple.b].every((id) => {
  const person = sim.person(id);
  return present(person) && sim.age(person) >= MARRIAGE_AGE && sim.age(person) <= 540;
}) && sim.person(couple.a).loc === sim.person(couple.b).loc);

function control(sim: Sim, person: Person): void {
  sim.w.player.id = person.id;
  sim.w.player.chosen = true;
  Object.assign(sim.w.player, { heir: null, will: null, charge: null });
  person.willing = false;
  sim.emit('protagonist', [person.id], {}, 3);
}

const specs: { [T in CommandType]: Spec<T> } = {
  train: {
    check: (_sim, { months, intense }, actor) => {
      if (!interruptible(actor)) return 'CHARACTER_BUSY';
      if (!range(months, 1, 24)) return 'INVALID_VALUE';
      if (actor.energy < (intense ? INTENSE_ENERGY : TRAIN_ENERGY)) return 'INSUFFICIENT_ENERGY';
      return intense && actor.coins < 1 ? 'INSUFFICIENT_COINS' : null;
    },
    apply: (_sim, { skill, months, intense }, actor) => startTraining(actor, skill, months, intense),
  },
  travel: {
    check: (sim, { to }, actor) => (!interruptible(actor) ? 'CHARACTER_BUSY' : actor.loc === to ? 'ALREADY_HERE' : findPath(sim.c, actor.loc, to) === null ? 'NO_ROUTE' : null),
    apply: (sim, { to }, actor) => startTravel(sim, actor, to),
  },
  rest: {
    check: (_sim, { months }, actor) => (!interruptible(actor) ? 'CHARACTER_BUSY' : range(months, 1, 12) ? null : 'INVALID_VALUE'),
    apply: (_sim, { months }, actor) => void (actor.activity = { kind: 'rest', left: months, total: months }),
  },
  teach: {
    check: (sim, { student, skill, technique }, actor) => {
      const other = near(sim, actor, student);
      return other === null ? 'PARTNER_UNAVAILABLE' : teachProblem(sim, actor, other, skill, true, technique);
    },
    // 晚年授课只要一半时间。
    apply: (sim, { student, skill, technique }, actor) => {
      const months = teachingMonths(sim, actor);
      startTeaching(sim, actor, sim.person(student), skill, technique, isElder(sim, actor) ? Math.ceil(months / 2) : months);
    },
  },
  requestLesson: {
    check: (sim, { teacher, skill }, actor) => {
      const other = near(sim, actor, teacher);
      if (other === null) return 'PARTNER_UNAVAILABLE';
      const problem = teachProblem(sim, other, actor, skill, true);
      if (problem !== null) return problem;
      return sim.trusted(other.id, actor) || actor.coins >= 3 ? null : 'TEACHER_UNWILLING';
    },
    apply: (sim, { teacher, skill }, actor) => {
      const other = sim.person(teacher);
      if (!sim.trusted(other.id, actor)) {
        actor.coins -= 3;
        other.coins += 3;
      }
      startTeaching(sim, other, actor, skill);
    },
  },
  cancelActivity: {
    check: (_sim, _command, actor) => (actor.activity === null ? 'NOTHING_TO_CANCEL' : null),
    apply: (sim, _command, actor) => {
      const activity = actor.activity!;
      if (activity.kind === 'teach' || activity.kind === 'learn') sim.relate(activity.kind === 'teach' ? activity.student : activity.teacher, actor.id, { trust: -100 });
      abandonActivity(sim, actor);
    },
  },
  spendTime: {
    check: (sim, { target }, actor) => {
      const other = near(sim, actor, target);
      if (other === null || !present(other) || !present(actor)) return 'CHARACTER_UNAVAILABLE';
      if (actor.mingled === sim.w.month) return 'ALREADY_ACTED';
      return null;
    },
    apply: (sim, { target }, actor) => {
      const other = sim.person(target);
      const good = spendTime(sim, actor, other);
      sim.emit('spent_time', [actor.id, other.id], { good });
    },
  },
  proposePartner: {
    check: (sim, { target }, actor) => {
      const other = near(sim, actor, target);
      return other === null ? 'CHARACTER_UNAVAILABLE' : partnershipProblem(sim, actor, other);
    },
    apply: (sim, { target }, actor) => formCouple(sim, actor, sim.person(target)),
  },
  endPartner: { always: true, check: (sim, _command, actor) => (partnerOf(sim, actor.id) === null ? 'NO_PARTNER' : null), apply: (sim, _command, actor) => endCouple(sim, actor.id) },
  setWilling: { always: true, check: () => null, apply: (_sim, { willing }, actor) => void (actor.willing = willing) },
  acceptContract: {
    check: (sim, { contract }, actor) => {
      const found = sim.w.contracts.find((item) => item.id === contract);
      return found === undefined ? 'CONTRACT_GONE' : acceptProblem(sim, actor, found);
    },
    apply: (sim, { contract }, actor) => accept(sim, actor, sim.w.contracts.find((item) => item.id === contract)!),
  },
  pursueContract: {
    check: (sim, _command, actor) => {
      const contract = contractOf(sim, actor.id);
      if (contract === undefined) return 'NO_CONTRACT';
      if (!interruptible(actor)) return 'CHARACTER_BUSY';
      return nextStep(sim, actor, contract) === null ? 'CONTRACT_WAITING' : null;
    },
    apply: (sim, _command, actor) => {
      const contract = contractOf(sim, actor.id)!;
      const step = nextStep(sim, actor, contract)!;
      if (step === 'work') startWork(sim, actor, contract);
      else startTravel(sim, actor, step, contract.id);
    },
  },
  abandonContract: {
    check: (sim, _command, actor) => (contractOf(sim, actor.id) === undefined ? 'NO_CONTRACT' : null),
    apply: (sim, _command, actor) => failContract(sim, contractOf(sim, actor.id)!, 'abandoned'),
  },
  createContract: {
    check: (sim, { settlement, goal, reward, months }, actor) => {
      if (!sim.can(actor, 'contract', settlement)) return 'NO_AUTHORITY';
      if (!range(reward, 1, 20) || !range(months, 1, 24)) return 'INVALID_VALUE';
      if (sim.w.contracts.length >= MAX_CONTRACTS || sim.w.contracts.filter((item) => item.issuer === settlement).length >= 8) return 'CONTRACT_CAP';
      const own = sim.settlement(settlement);
      if (goal.kind === 'deliver') {
        if (goal.from === settlement || !range(goal.quantity, 1, 50)) return 'INVALID_VALUE';
        return own.stock.coins < reward + deliveryPrice(goal.quantity) ? 'INSUFFICIENT_STOCK' : null;
      }
      if (goal.kind !== 'courier' && goal.kind !== 'patrol') {
        const offer = postings(sim, own).find((item) => postingKey(item.goal) === postingKey(goal));
        if (offer === undefined) return 'POSTING_UNAVAILABLE';
        if (reward < offer.reward) return 'REWARD_TOO_LOW';
        if (months < offer.least) return 'DEADLINE_TOO_SHORT';
      }
      if (goal.kind === 'patrol' && goal.province !== own.province) return 'INVALID_VALUE';
      if (goal.kind === 'courier' && goal.province === own.province) return 'INVALID_VALUE';
      return own.stock.coins < reward ? 'INSUFFICIENT_STOCK' : null;
    },
    apply: (sim, { settlement, goal, reward, months }, actor) => {
      // 特别的合约以此刻的实情为准，不照搬命令里写的下落与数量。
      const full: ContractGoal = goal.kind === 'deliver' ? { ...goal, price: deliveryPrice(goal.quantity), loaded: false }
        : goal.kind === 'courier' || goal.kind === 'patrol' ? { ...goal } : postings(sim, sim.settlement(settlement)).find((item) => postingKey(item.goal) === postingKey(goal))!.goal;
      createContract(sim, settlement, full, reward, months, actor.id);
    },
  },
  transfer: {
    check: (sim, { from, to, resource, amount }, actor) => {
      if (!sim.can(actor, 'spend', from)) return 'NO_AUTHORITY';
      if (from === to || !range(amount, 1, 500) || !sim.w.settlements.some((item) => item.id === to)) return 'INVALID_VALUE';
      return sim.settlement(from).stock[resource] < amount ? 'INSUFFICIENT_STOCK' : null;
    },
    apply: (sim, { from, to, resource, amount }, actor) => {
      sim.settlement(from).stock[resource] -= amount;
      sim.settlement(to).stock[resource] += amount;
      sim.emit('transfer', [actor.id], { from, to, resource, amount }, 2);
    },
  },
  delegate: {
    check: (sim, { to, settlement, permissions, months }, actor) => {
      if (office(sim, actor)?.settlement !== settlement) return 'NO_AUTHORITY';
      const other = exists(sim, to);
      if (other === undefined || other.died !== null || other.id === actor.id || sim.age(other) < ADULT) return 'CHARACTER_UNAVAILABLE';
      if (permissions.length === 0 || !range(months, 1, 60)) return 'INVALID_VALUE';
      return sim.w.delegations.some((item) => item.to === to && item.settlement === settlement) || sim.w.delegations.length >= 32 ? 'DELEGATION_EXISTS' : null;
    },
    apply: (sim, { to, settlement, permissions, months }, actor) => delegate(sim, actor, sim.person(to), settlement, permissions, months),
  },
  revoke: {
    check: (sim, { delegation }, actor) => (sim.w.delegations.some((item) => item.id === delegation && item.from === actor.id) ? null : 'NO_AUTHORITY'),
    apply: (sim, { delegation }) => void (sim.w.delegations = sim.w.delegations.filter((item) => item.id !== delegation)),
  },
  resign: {
    check: (sim, _command, actor) => (office(sim, actor) === undefined && !sim.w.institutions.some((item) => item.roles.includes(actor.id)) ? 'NO_AUTHORITY' : null),
    apply: (sim, _command, actor) => {
      for (const item of sim.w.offices) if (item.holder === actor.id) item.holder = null;
      sim.w.delegations = sim.w.delegations.filter((item) => item.from !== actor.id);
      for (const item of sim.w.institutions) item.roles = item.roles.map((id) => (id === actor.id ? null : id));
      sim.emit('resigned', [actor.id], {}, 2);
    },
  },
  takeRole: {
    check: (sim, { institution, slot }, actor) => {
      const target = sim.w.institutions.find((item) => item.id === institution);
      if (target === undefined || slot < 0 || slot >= target.roles.length) return 'INSTITUTION_GONE';
      if (sim.settlement(target.settlement).province !== actor.loc) return 'NOT_HERE';
      if (sim.age(actor) < ADULT) return 'TOO_YOUNG';
      if (sim.w.institutions.some((item) => item.roles.includes(actor.id))) return 'ROLE_HELD';
      const holder = target.roles[slot];
      if (holder === null) return null;
      const career = sim.c.get('blueprints', target.blueprint).career;
      const score = (person: Person): number => rankOf(person, career) * 100_000 + careerXp(sim, person, career);
      return score(actor) > score(sim.person(holder)) ? null : 'ROLE_CONTESTED';
    },
    apply: (sim, { institution, slot }, actor) => {
      const target = sim.w.institutions.find((item) => item.id === institution)!;
      const holder = target.roles[slot];
      if (holder !== null) sim.relate(holder, actor.id, { rivalry: 1500, trust: -300 });
      target.roles[slot] = actor.id;
      sim.emit('role_filled', [actor.id], { blueprint: target.blueprint, settlement: target.settlement, slot }, 2);
    },
  },
  fight: {
    check: (sim, { mode, objective, allies, enemies }, actor) => {
      if (sim.w.lastEncounter === sim.w.month) return 'ENCOUNTER_LIMIT';
      if (mode === 'sparring' && objective !== 'defeat') return 'INVALID_VALUE';
      if (enemies.length < 1 || enemies.length > 3 || allies.length > 2 || new Set([actor.id, ...allies, ...enemies]).size !== 1 + allies.length + enemies.length) return 'INVALID_VALUE';
      const own = fighterProblem(sim, actor, mode);
      if (own !== null) return own;
      for (const id of [...allies, ...enemies]) {
        const other = near(sim, actor, id);
        if (other === null) return 'PARTNER_UNAVAILABLE';
        const problem = fighterProblem(sim, other, mode);
        if (problem !== null) return problem;
      }
      for (const id of allies) if (allyProblem(sim, sim.person(id), actor) !== null) return 'ALLY_UNWILLING';
      if (mode === 'sparring' && enemies.some((id) => sim.relation(id, actor.id).trust < -1000 || sim.person(id).vitality < 500)) return 'SPARRING_DECLINED';
      return null;
    },
    apply: (sim, { mode, objective, allies, enemies }, actor) => {
      resolveCombat(sim, { mode, objective, sides: [[actor.id, ...allies], enemies], orders: { [actor.id]: sim.w.player.orders } }, (person) => power(sim, person));
      const contract = contractOf(sim, actor.id);
      if (actor.died !== null || contract?.goal.kind !== 'capture') return;
      // 同伴替你制住的人，也算你捉到的。
      const target = sim.person(contract.goal.person);
      if (target.captive !== null && allies.includes(target.captive.by)) target.captive.by = actor.id;
      settleContract(sim, actor);
    },
  },
  setOrders: {
    always: true,
    check: (_sim, { orders }) => {
      const last = orders.at(-1);
      return orders.length < 1 || orders.length > 8 || last?.action !== 'guard' || last.when !== 'always' || orders.some((item) => !range(item.threshold, 0, 1000)) ? 'INVALID_ORDERS' : null;
    },
    apply: (sim, { orders }) => void (sim.w.player.orders = orders.map((item) => ({ ...item }))),
  },
  escape: {
    always: true,
    check: (sim, _command, actor) => (actor.captive === null ? 'NOT_CAPTIVE' : actor.escapeTried === sim.w.month ? 'ALREADY_ACTED' : null),
    apply: (sim, _command, actor) => void tryEscape(sim, actor),
  },
  release: {
    check: (sim, { captive }, actor) => {
      const other = near(sim, actor, captive);
      if (other === null || other.captive === null) return 'NOT_CAPTIVE';
      return other.captive.by === actor.id || sim.canCommand(actor, actor.loc) ? null : 'NO_AUTHORITY';
    },
    apply: (sim, { captive }, actor) => {
      const other = sim.person(captive);
      releaseCaptive(sim, other, 'released');
      sim.relate(other.id, actor.id, { trust: 1000, obligation: 1000, rivalry: -1000 });
      sim.shape(actor, { empathy: 100 });
      sim.fame(actor, 30);
    },
  },
  treat: {
    check: (sim, { patient, target }, actor) => {
      const other = patient === actor.id ? actor : exists(sim, patient);
      return other === undefined ? 'PATIENT_UNAVAILABLE' : treatmentProblem(sim, actor, other, target);
    },
    apply: (sim, { patient, target }, actor) => void treat(sim, actor, sim.person(patient), target),
  },
  qualify: { check: (sim, { career }, actor) => qualifyProblem(sim, actor, career), apply: (sim, { career }, actor) => qualify(sim, actor, career) },
  foundVillage: {
    check: (sim, { parent, province, governor }, actor) => {
      if (!sim.can(actor, 'spend', parent)) return 'NO_AUTHORITY';
      const own = sim.settlement(parent);
      if (actor.loc !== own.province && actor.loc !== province) return 'NOT_HERE';
      return villageProblem(sim, own, province, exists(sim, governor) ?? null);
    },
    apply: (sim, { parent, province, governor }) => void foundVillage(sim, sim.settlement(parent), province, sim.person(governor)),
  },
  foundInstitution: {
    check: (sim, { settlement, blueprint }, actor) => (sim.can(actor, 'spend', settlement) ? institutionProblem(sim, sim.settlement(settlement), blueprint, actor) : 'NO_AUTHORITY'),
    apply: (sim, { settlement, blueprint }, actor) => void foundInstitution(sim, sim.settlement(settlement), blueprint, actor),
  },
  research: {
    check: (sim, { institution, knowledge }, actor) => {
      const target = sim.w.institutions.find((item) => item.id === institution);
      return target === undefined ? 'INSTITUTION_GONE' : researchProblem(sim, actor, target, knowledge);
    },
    apply: (sim, { institution, knowledge }, actor) => startResearch(sim, actor, sim.w.institutions.find((item) => item.id === institution)!, knowledge),
  },
  declareWar: {
    check: (sim, { target }, actor) => {
      const own = ruledNation(sim, actor);
      const other = sim.w.nations.find((item) => item.id === target);
      return own === undefined ? 'NOT_RULER' : other === undefined ? 'WAR_TARGET_INVALID' : warProblem(sim, own, other);
    },
    apply: (sim, { target }, actor) => declareWar(sim, ruledNation(sim, actor)!, nationById(sim, target)),
  },
  proposePeace: {
    check: (sim, _command, actor) => {
      const own = ruledNation(sim, actor);
      if (own === undefined) return 'NOT_RULER';
      const war = sim.w.wars.find((item) => item.aggressor === own.id || item.defender === own.id);
      if (war === undefined) return 'NO_WAR';
      return acceptsPeace(sim, war, war.aggressor === own.id ? 'D' : 'A', false) ? null : 'PEACE_REFUSED';
    },
    apply: (sim, _command, actor) => {
      const own = ruledNation(sim, actor)!;
      endWar(sim, sim.w.wars.find((item) => item.aggressor === own.id || item.defender === own.id)!, 'white_peace');
    },
  },
  explore: {
    check: (sim, { ruin }, actor) => exploreProblem(sim, actor, sim.w.ruins.find((item) => item.id === ruin)!) ?? (sim.age(actor) < 144 ? 'TOO_YOUNG' : null),
    apply: (sim, { ruin, bold }, actor) => explore(sim, actor, sim.w.ruins.find((item) => item.id === ruin)!, bold),
  },
  confront: {
    check: (sim, { creature }, actor) => confrontProblem(sim, actor, sim.w.creatures.find((item) => item.id === creature)!),
    apply: (sim, { creature, slay }, actor) => confront(sim, actor, sim.w.creatures.find((item) => item.id === creature)!, slay),
  },
  offerPact: {
    check: (sim, { kind, patron, settlement }, actor) => pactProblem(sim, actor, kind, patron, settlement),
    apply: (sim, { kind, patron, settlement }, actor) => makePact(sim, actor, kind, patron, settlement),
  },
  breakPact: {
    check: (sim, _command, actor) => (sim.w.pacts.some((item) => item.partner === actor.id) ? null : 'NO_PACT'),
    apply: (sim, _command, actor) => endPact(sim, sim.w.pacts.find((item) => item.partner === actor.id)!, 'broken'),
  },
  giveArtifact: {
    check: (sim, { artifact, to }, actor) => {
      if (!heldBy(sim, actor.id).some((item) => item.id === artifact)) return 'ARTIFACT_NOT_HELD';
      if (near(sim, actor, to) === null) return 'CHARACTER_UNAVAILABLE';
      return heldBy(sim, to).length >= 3 ? 'ARTIFACT_HOLDER_CAP' : null;
    },
    apply: (sim, { artifact, to }, actor) => {
      const item = sim.w.artifacts.find((entry) => entry.id === artifact)!;
      const from = item.holder;
      item.holder = { kind: 'person', id: to };
      item.provenance.push({ month: sim.w.month, kind: 'gifted', from, to: item.holder });
      sim.relate(to, actor.id, { trust: 1000, obligation: 1500, affection: 500 });
      sim.emit('artifact_moved', [actor.id, to], { artifact, reason: 'gifted' }, 3);
    },
  },
  enterRealm: {
    check: (sim, { realm }, actor) => enterProblem(sim, actor, sim.w.realms.find((item) => item.id === realm)!) ?? (sim.age(actor) < ADULT ? 'TOO_YOUNG' : null),
    apply: (sim, { realm }, actor) => enterRealm(sim, actor, sim.w.realms.find((item) => item.id === realm)!),
  },
  leaveRealm: {
    always: true,
    check: (sim, _command, actor) => {
      const realm = sim.w.realms.find((item) => item.visitor === actor.id);
      return realm === undefined ? 'NOT_IN_REALM' : realm.trap > 0 ? 'REALM_TRAPPED' : null;
    },
    apply: (sim, _command, actor) => closeRealm(sim, sim.w.realms.find((item) => item.visitor === actor.id)!, 'left'),
  },
  ruleChoice: {
    always: true,
    check: (sim, { choice, option }, actor) => {
      const pending = sim.w.pending.find((item) => item.id === choice && item.person === actor.id);
      if (pending === undefined) return 'CHOICE_GONE';
      const found = sim.c.modRules.find((item) => item.id === pending.rule)?.choices?.find((item) => item.id === option);
      return found === undefined ? 'CHOICE_GONE' : effectsProblem(sim, found.effects, actor);
    },
    apply: (sim, { choice, option }) => resolveChoice(sim, choice, option),
  },
  lifeChoice: {
    always: true,
    check: (sim, { choice, option }, actor) => {
      const road = sim.w.crossroads.find((item) => item.id === choice && item.person === actor.id);
      const found = road === undefined || moot(sim, road) ? undefined : lifeOption(sim.c, road.event, option);
      return found === undefined ? 'CHOICE_GONE' : lifeProblem(sim, found, actor, road!.other === null ? null : sim.person(road!.other));
    },
    apply: (sim, { choice, option }) => {
      const road = sim.w.crossroads.find((item) => item.id === choice)!;
      settle(sim, road, lifeOption(sim.c, road.event, option)!);
    },
  },
  storyChoice: {
    always: true,
    check: (sim, { step, option }) => {
      const { story } = sim.w;
      const now = story === null || story.step !== step ? undefined : storyStep(sim.c, story);
      const found = now?.kind === 'choice' ? now.options.find((item) => item.id === option) : undefined;
      return found === undefined ? 'STORY_GONE' : storyProblem(sim, story!, found.effects);
    },
    apply: (sim, { option }) => follow(sim, option),
  },
  storyAttempt: {
    check: (sim, { step }) => (sim.w.story === null || sim.w.story.step !== step || storyStep(sim.c, sim.w.story)?.kind !== 'test' ? 'STORY_GONE' : null),
    apply: (sim) => attemptTest(sim),
  },
  storyDrop: { always: true, check: (sim) => (sim.w.story === null ? 'STORY_GONE' : null), apply: (sim) => lapse(sim, 'dropped') },
  retire: {
    check: (sim, { successor }, actor) => {
      if (!isElder(sim, actor)) return 'RETIREMENT_NOT_ELIGIBLE';
      if (sim.w.player.retired !== null && sim.w.month - sim.w.player.retired < 60) return 'RETIREMENT_COOLDOWN';
      if (!interruptible(actor)) return 'CHARACTER_BUSY';
      if (successor === null) return null;
      const heir = heirsOf(sim, actor.id).find((person) => person.id === successor);
      return heir === undefined || sim.age(heir) < 144 ? 'SUCCESSOR_NOT_ELIGIBLE' : null;
    },
    apply: (sim, { successor }, actor) => {
      sim.w.player.retired = sim.w.month;
      actor.willing = true;
      sim.emit('retired', [actor.id], {}, 3);
      takeControl(sim, successor === null ? null : sim.person(successor), 'retire');
    },
  },
  setHeir: {
    always: true,
    check: (sim, { heir }, actor) => {
      if (!isElder(sim, actor)) return 'NOT_ELDERLY';
      return heir === null || heirsOf(sim, actor.id).some((person) => person.id === heir) ? null : 'HEIR_UNLISTED';
    },
    apply: (sim, { heir }) => void (sim.w.player.heir = heir),
  },
  setWill: {
    always: true,
    check: (sim, { wish }, actor) => (!isElder(sim, actor) ? 'NOT_ELDERLY' : wish === null ? null : wishProblem(sim, actor, wish)),
    apply: (sim, { wish }) => void (sim.w.player.will = wish === null ? null : { ...wish }),
  },
  assist: {
    always: true,
    check: (_sim, { policy }) => (range(policy.restBelow, 0, 1000) ? null : 'INVALID_VALUE'),
    apply: (sim, { policy }) => void (sim.w.player.assist = { ...policy }),
  },
  sandbox: {
    anyone: true,
    check: (_sim, { lifespanBP }) => (range(lifespanBP, 5000, 20000) ? null : 'INVALID_VALUE'),
    apply: (sim, { lifespanBP, manualBirth }) => {
      if (lifespanBP !== 10000 || manualBirth) sim.w.player.sandboxed = true;
      sim.w.settings = { lifespanBP, manualBirth };
      sim.emit('sandbox', [], { lifespanBP, manualBirth }, 2);
    },
  },
  sandboxBirth: {
    anyone: true,
    check: (sim, { parents }) => {
      if (!sim.w.settings.manualBirth) return 'SANDBOX_OFF';
      if (parents.length < 1 || parents.length > 2 || new Set(parents).size !== parents.length) return 'INVALID_VALUE';
      if (sim.living.length >= MAX_LIVING) return 'CHARACTER_CAPACITY';
      return parents.every((id) => {
        const person = exists(sim, id);
        return person !== undefined && present(person) && sim.age(person) >= MARRIAGE_AGE;
      }) ? null : 'CHARACTER_UNAVAILABLE';
    },
    apply: (sim, { parents }) => void giveBirth(sim, parents.map((id) => sim.person(id)), sim.person(parents[0]).loc),
  },
  selectStart: {
    anyone: true,
    check: (sim, { person }) => atStart(sim) ?? (exists(sim, person)?.died === null && !inRealm(sim.person(person)) ? null : 'CHARACTER_UNAVAILABLE'),
    apply: (sim, { person }) => control(sim, sim.person(person)),
  },
  observe: {
    anyone: true,
    check: (sim) => (sim.w.month !== sim.w.startMonth ? 'START_CLOSED' : sim.w.player.id === null ? 'ALREADY_OBSERVING' : null),
    apply: (sim) => {
      sim.w.player.id = null;
      sim.w.player.chosen = false;
      Object.assign(sim.w.player, { heir: null, will: null, charge: null });
    },
  },
  createProtagonist: {
    anyone: true,
    check: (sim, { protagonist }) => {
      const closed = atStart(sim);
      if (closed !== null) return closed;
      if (sim.living.length >= MAX_LIVING) return 'CHARACTER_CAPACITY';
      if (protagonist.mode === 'random') {
        const couples = eligibleCouples(sim);
        return couples.length === 0 || (protagonist.couple !== null && !couples.some((item) => item.a === protagonist.couple)) ? 'NO_ELIGIBLE_FAMILY' : null;
      }
      const { name, clan, age, aptitude, attr, chakra, skills, bloodline } = protagonist;
      if (!validName(name) || sim.w.people.some((person) => person.name === name.trim())) return 'INVALID_NAME';
      if (!sim.c.clans.some((item) => item.id === clan) || (bloodline !== null && !sim.c.bloodlines.some((item) => item.id === bloodline))) return 'INVALID_VALUE';
      const free = protagonist.mode === 'unrestricted';
      if (!range(age, free ? 72 : 216, free ? 720 : 360) || !range(aptitude, free ? 5000 : 10000, free ? 15000 : 12000)) return 'INVALID_VALUE';
      if (!ATTRS.every((key) => range(attr[key], free ? 0 : 3000, free ? 10000 : 8000))) return 'INVALID_VALUE';
      if (!CHAKRA_TRAITS.every((key) => range(chakra[key], free ? 0 : 3000, free ? 10000 : 8000))) return 'INVALID_VALUE';
      if (!Object.values(skills).every((value) => range(value, 0, free ? 10000 : 300))) return 'INVALID_VALUE';
      return !free && creationCost(protagonist) > CREATION_POINTS ? 'CREATION_POINTS_EXCEEDED' : null;
    },
    apply: (sim, { protagonist }) => {
      if (protagonist.mode === 'random') {
        const couples = eligibleCouples(sim);
        const couple = protagonist.couple === null ? sim.pick('creation', couples) : couples.find((item) => item.a === protagonist.couple)!;
        const parents = [sim.person(couple.a), sim.person(couple.b)];
        control(sim, giveBirth(sim, parents, parents[0].loc));
        return;
      }
      const clan = sim.c.get('clans', protagonist.clan);
      const leader = sim.w.clans.find((item) => item.id === clan.id)?.leader;
      const loc = leader === null || leader === undefined || inRealm(sim.person(leader)) ? sim.settlement(clan.home).province : sim.person(leader).loc;
      const person = createPerson(sim, { surname: clan.surname, name: protagonist.name.trim(), born: sim.w.month - protagonist.age, loc, clan: clan.id, parents: [] });
      person.aptitude = protagonist.aptitude;
      person.genes.aptitude = [protagonist.aptitude, protagonist.aptitude];
      for (const key of ATTRS) {
        person.attr[key] = protagonist.attr[key];
        person.genes[key] = [protagonist.attr[key], protagonist.attr[key]];
      }
      for (const trait of CHAKRA_TRAITS) person.genes[trait] = [protagonist.chakra[trait], protagonist.chakra[trait]];
      person.bloodline = protagonist.bloodline;
      for (const skill of SKILLS) if ((protagonist.skills[skill] ?? 0) > 0) sim.addXp(person, skill, protagonist.skills[skill]!);
      settleChakra(person);
      if (protagonist.mode === 'unrestricted') sim.w.player.unrestricted = true;
      control(sim, person);
    },
  },
};

const deliveryPrice = (quantity: number): number => Math.max(1, Math.ceil(quantity / 6));
/** 姓名 1–20 字，不含控制字符、双向控制符与首尾空白以外的换行。 */
export const validName = (name: string): boolean => {
  const text = name.trim();
  return text.length >= 1 && [...text].length <= 20 && text.normalize('NFC') === text && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text);
};

export function allyProblem(sim: Sim, ally: Person, actor: Person): string | null {
  return sim.trusted(ally.id, actor) || (ally.clan !== null && ally.clan === actor.clan) ? null : 'ALLY_UNWILLING';
}

function checkWith(sim: Sim, command: Command): string | null {
  const spec = specs[command.type] as Spec<CommandType>;
  const { id } = sim.w.player;
  if (spec.anyone) return spec.check(sim, command, sim.w.people[0]);
  if (id === null) return 'NO_PROTAGONIST';
  const actor = sim.person(id);
  if (!spec.always) {
    if (actor.captive !== null) return 'CAPTIVE';
    if (inRealm(actor)) return 'IN_REALM';
    if (traveling(actor) && command.type !== 'cancelActivity' && command.type !== 'resign' && command.type !== 'abandonContract' && command.type !== 'breakPact') return 'TRAVELING';
  }
  return spec.check(sim, command, actor);
}

/** 命令能否执行；返回拒绝码或 null。不修改世界。 */
export const check = (world: World, content: Content, command: Command): string | null => checkWith(new Sim(world, content), command);

export type Outcome = { ok: true; world: World; events: GameEvent[] } | { ok: false; code: string };

/** 执行一条命令。失败时原世界不变；成功时返回新世界。 */
export function execute(world: World, content: Content, command: Command): Outcome {
  const draft = structuredClone(world);
  const sim = new Sim(draft, content);
  const code = checkWith(sim, command);
  if (code !== null) return { ok: false, code };
  const spec = specs[command.type] as Spec<CommandType>;
  spec.apply(sim, command, sim.w.people[draft.player.id ?? 0]);
  occasions(sim, sim.events);
  storyFight(sim, sim.events);
  settleCharge(sim);
  draft.revision += 1;
  return { ok: true, world: draft, events: sim.events };
}
