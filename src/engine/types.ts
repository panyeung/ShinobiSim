import type { Json } from './util';

export const ENGINE_VERSION = '1.15.0';
/** 这条开发线的标记。另一条线的存档版本号相同而格式不同，靠它区分。 */
export const ENGINE_LINE = 'chakra';
export const CHAKRA_TRAITS = ['volume', 'control'] as const;
export type ChakraTrait = (typeof CHAKRA_TRAITS)[number];

export const ATTRS = ['str', 'agi', 'foc'] as const;
export type Attr = (typeof ATTRS)[number];
export const SKILLS = ['ninjutsu', 'taijutsu', 'genjutsu', 'medicine', 'craft', 'administration', 'scholarship'] as const;
export type Skill = (typeof SKILLS)[number];
export const COMBAT_SKILLS = ['ninjutsu', 'taijutsu', 'genjutsu'] as const;
export const AXES = ['ambition', 'caution', 'loyalty', 'empathy', 'curiosity'] as const;
export type Axis = (typeof AXES)[number];
export const RELATION_DIMENSIONS = ['trust', 'affection', 'fear', 'obligation', 'rivalry'] as const;
export type RelationDimension = (typeof RELATION_DIMENSIONS)[number];
export type Relation = Record<RelationDimension, number>;
export const AREAS = ['head', 'torso', 'arm', 'leg'] as const;
export type Area = (typeof AREAS)[number];
export const RESOURCES = ['food', 'materials', 'coins'] as const;
export type Resource = (typeof RESOURCES)[number];
export const CAREERS = ['warrior', 'healer', 'teacher', 'researcher', 'artisan', 'administrator'] as const;
export type CareerId = (typeof CAREERS)[number];
export const CONDITIONS = ['fever', 'frailty', 'trauma', 'channel'] as const;
export type ConditionKind = (typeof CONDITIONS)[number];
export const CAPABILITIES = ['sealing', 'warding', 'insight', 'binding', 'sustaining'] as const;
export type Capability = (typeof CAPABILITIES)[number];

export interface Injury { area: Area; level: number; months: number }
export interface Condition { kind: ConditionKind; severity: number; since: number; until: number; calm: number }
export interface Qualification { career: CareerId; rank: number; since: number; issuer: string }
export interface Memory { event: number; month: number; salience: number }
export const TOPICS = ['location', 'alive', 'office', 'ruin', 'war'] as const;
export type Topic = (typeof TOPICS)[number];
export interface Belief {
  topic: Topic;
  subject: string;
  value: string;
  confidence: number;
  source: 'witness' | number;
  learned: number;
}

/** 人生中做过的一次选择。from 是把这段往事留下来的先人，about 是当时说的那一招、那只异兽等的编号，echo 是回响到来的月份。 */
export interface LifeMark { event: string; option: string; month: number; other: number | null; from: number | null; about: string | null; echo: number | null }
/** 有人正站在岔路口，还没有决定。 */
export interface Crossroad { id: string; event: string; person: number; other: number | null; about: string | null; expires: number }

/** 正在经历的连环故事。expires 是这一步的期限，place 是最近一次要去的省份，lost 是已经去世并交代过的人物。 */
export interface StoryState { story: string; person: number; roles: Record<string, number>; step: string; begun: number; since: number; expires: number; place: string | null; lost: string[] }
/** 谁经历过哪个故事：month 是最近一次变化的月份，end 是走到的结局，没有走完则为 null。 */
export interface StoryRecord { story: string; person: number; month: number; end: string | null }

export type Activity =
  | { kind: 'train'; skill: Skill; left: number; total: number; intense: boolean }
  | { kind: 'travel'; path: string[]; leg: number; legLeft: number; left: number; total: number; contract: string | null }
  | { kind: 'teach'; student: number; skill: Skill; left: number; total: number }
  /** technique 是授课时指名要传的那一招。 */
  | { kind: 'learn'; teacher: number; skill: Skill; left: number; total: number; technique?: string }
  | { kind: 'patrol'; contract: string; left: number; total: number }
  | { kind: 'task'; contract: string; left: number; total: number }
  | { kind: 'rest'; left: number; total: number };

/** 托给后人的一件事：学会一招、探一处遗迹、胜过一个人。 */
export type Wish = { kind: 'technique'; technique: string } | { kind: 'ruin'; ruin: string } | { kind: 'defeat'; person: number };

export type DeathCause = 'age' | 'combat' | 'illness';

export interface Person {
  id: number;
  name: string;
  surname: string;
  born: number;
  died: number | null;
  cause: DeathCause | null;
  parents: number[];
  guardians: number[];
  clan: string | null;
  loc: string;
  aptitude: number;
  attr: Record<Attr, number>;
  genes: Record<'aptitude' | Attr | ChakraTrait, [number, number]>;
  /** 查克拉量与查克拉控制的当前值，0 至 10000；上限在基因里。chakra 是此刻存着的查克拉。 */
  volume: number;
  control: number;
  chakra: number;
  bloodline: string | null;
  skills: Record<Skill, number>;
  lastTrained: Record<Skill, number>;
  techniques: string[];
  vitality: number;
  energy: number;
  injuries: Injury[];
  captive: { by: number; since: number } | null;
  escapeTried: number | null;
  freed: number | null;
  temper: Record<Axis, number>;
  temperDrift: Record<Axis, number>;
  stress: number;
  stressHigh: number;
  conditions: Condition[];
  immuneUntil: number;
  treated: number | null;
  beliefs: Belief[];
  careers: Qualification[];
  taught: number;
  coins: number;
  activity: Activity | null;
  goal: Skill | null;
  memories: Memory[];
  mingled: number | null;
  traits: string[];
  willing: boolean;
  /** 名声，-1000 至 1000，去世后保留。 */
  renown: number;
  life: LifeMark[];
}

export interface Settlement {
  id: string;
  name: string;
  province: string;
  population: number;
  stock: Record<Resource, number>;
  parent: string | null;
  founded: number;
  short: boolean;
}

export type Permission = 'spend' | 'contract' | 'command';
export interface Office { settlement: string; holder: number | null }
export interface Delegation { id: string; settlement: string; from: number; to: number; permissions: Permission[]; until: number }
export interface ClanState { id: string; leader: number | null; vacant: number }

export type ContractGoal =
  | { kind: 'courier'; province: string }
  | { kind: 'deliver'; resource: 'food' | 'materials'; quantity: number; from: string; price: number; loaded: boolean }
  | { kind: 'patrol'; province: string }
  /** 把本地的货送到另一处。货物在发布时就从存量中取出。 */
  | { kind: 'escort'; to: string; resource: 'food' | 'materials'; quantity: number }
  /** by 是托人寻找的亲人，seen 是最近一次听说此人的地方。 */
  | { kind: 'search'; person: number; by: number; seen: string; found: boolean }
  | { kind: 'mediate'; a: number; b: number }
  | { kind: 'capture'; person: number; seen: string }
  | { kind: 'infiltrate'; settlement: string; done: boolean }
  /** 由内容写成的差事，见 errand.ts；province 是办事的地方。 */
  | { kind: 'errand'; errand: string; province: string };
export interface Contract {
  id: string;
  issuer: string;
  goal: ContractGoal;
  reward: number;
  escrow: number;
  created: number;
  deadline: number;
  taker: number | null;
}

export interface Nation {
  id: string;
  name: string;
  capital: string;
  members: string[];
  clan: string;
  legitimacy: number;
  ruler: number | null;
  vacant: number;
  founded: number;
  lastSecession: number | null;
}
export type InstitutionStatus = 'active' | 'declining';
export interface Institution {
  id: string;
  blueprint: string;
  settlement: string;
  status: InstitutionStatus;
  founded: number;
  roles: (number | null)[];
  unpaid: number;
  vacant: number;
  declining: number;
}
export interface KnowledgeState {
  id: string;
  status: 'known' | 'unknown' | 'lost';
  invented: number | null;
  inventor: number | null;
  carriers: number[];
  archive: string | null;
}
export interface Research { id: string; institution: string; knowledge: string; started: number; points: number; stalled: number; overshoot: number }
export interface War {
  id: string;
  aggressor: string;
  defender: string;
  declared: number;
  score: number;
  foodA: number; foodD: number;
  materialsA: number; materialsD: number;
  casualtiesA: number; casualtiesD: number;
  vacantA: number; vacantD: number;
}
export interface Truce { a: string; b: string; until: number }

export type HolderRef = { kind: 'person'; id: number } | { kind: 'ruin'; id: string } | { kind: 'none' };
export interface Artifact {
  id: string;
  status: 'intact' | 'lost' | 'destroyed';
  holder: HolderRef;
  provenance: { month: number; kind: 'recorded' | 'recovered' | 'granted' | 'inherited' | 'gifted' | 'lost' | 'destroyed'; from: HolderRef; to: HolderRef }[];
}
export interface Ruin {
  id: string;
  province: string;
  status: 'sealed' | 'open' | 'depleted' | 'collapsed';
  broken: boolean;
  held: string | null;
  relic: string | null;
  explorations: number;
  erosion: number;
  lastExplored: number | null;
}
export type CreatureGoal = 'guard' | 'hoard' | 'seek_pact' | 'hunt' | 'wander';
export interface Creature {
  id: string;
  province: string;
  alive: boolean;
  goal: CreatureGoal;
  target: number | null;
  goalUntil: number;
  huntCooldown: number;
  memory: { month: number; kind: 'attacked' | 'pacted' | 'broken' | 'driven_off' | 'sighted'; person: number | null }[];
}
export interface Pact { id: string; kind: string; patron: string; partner: number; settlement: string; started: number; until: number; breaches: number }
export interface Realm { id: string; open: boolean; visitor: number | null; inside: number; trap: number; passes: number; fails: number }
export interface Awakening { person: number; path: string; achieved: number; wear: number; active: boolean }
export interface Couple { a: number; b: number; since: number; lastBirth: number | null; due: number | null }

export interface AssistPolicy {
  enabled: boolean;
  focus: Skill | null;
  allowTravel: boolean;
  restBelow: number;
  seekTreatment: boolean;
  requestQualifications: boolean;
}
export type OrderCondition = 'always' | 'energy_below' | 'vitality_below' | 'ally_down' | 'enemy_exposed';
export type OrderAction = 'advance' | 'strike' | 'guard' | 'feint' | 'restrain' | 'assist' | 'retreat' | 'finish';
export interface Order { when: OrderCondition; threshold: number; action: OrderAction; technique: string | null }

export interface RuleState { rule: string; subject: string; last: number; count: number }
export interface PendingChoice { id: string; rule: string; person: number; expires: number }
export interface ScenarioState { id: string; done: (number | null)[]; finished: boolean }
export interface ModRef { id: string; version: string; hash: string }

export interface World {
  format: 1;
  engine: string;
  line: typeof ENGINE_LINE;
  id: string;
  seed: string;
  contentHash: string;
  mods: ModRef[];
  startMonth: number;
  month: number;
  revision: number;
  nextEvent: number;
  serial: number;
  rng: Record<string, number>;
  people: Person[];
  relations: Record<string, Relation>;
  mentors: string[];
  player: {
    id: number | null;
    chosen: boolean;
    unrestricted: boolean;
    sandboxed: boolean;
    retired: number | null;
    /** 玩家扮演过、后来退隐的人。去世后仍留着其人脉，风物志要用。 */
    former: number[];
    /** 指定的继承人；没有指定就按继承顺序。 */
    heir: number | null;
    /** 为接手者立下的遗愿。 */
    will: Wish | null;
    /** 从前一位那里接下、还没办完的遗愿。 */
    charge: { wish: Wish; from: number; month: number } | null;
    assist: AssistPolicy;
    orders: Order[];
  };
  settings: { lifespanBP: number; manualBirth: boolean };
  /** 这个世界有哪些省。由内容写成的每个世界只抽一两处，clans 同样只列这个世界有的家族。 */
  provinces: string[];
  settlements: Settlement[];
  offices: Office[];
  delegations: Delegation[];
  clans: ClanState[];
  contracts: Contract[];
  lastEncounter: number;
  acted: Record<string, number>;
  nations: Nation[];
  /** 这个世界能办的制度。由内容写成的每个世界只抽几种。knowledge 同样只列这个世界有的学问。 */
  blueprints: string[];
  institutions: Institution[];
  knowledge: KnowledgeState[];
  research: Research[];
  wars: War[];
  truces: Truce[];
  casualties: number;
  foundingCooldown: Record<string, number>;
  ruins: Ruin[];
  artifacts: Artifact[];
  creatures: Creature[];
  /** 这个世界能立哪些契约、有哪些觉醒之路。由内容写成的每个世界只抽一种。 */
  vows: string[];
  paths: string[];
  pacts: Pact[];
  realms: Realm[];
  awakenings: Awakening[];
  couples: Couple[];
  counters: Record<string, number>;
  ruleStates: RuleState[];
  pending: PendingChoice[];
  scenario: ScenarioState | null;
  crossroads: Crossroad[];
  story: StoryState | null;
  told: StoryRecord[];
}

/** 重要度：1 日常，2 值得一看，3 世界大事。 */
export interface GameEvent {
  id: number;
  month: number;
  type: string;
  who: number[];
  data: Record<string, Json>;
  weight: 1 | 2 | 3;
}
