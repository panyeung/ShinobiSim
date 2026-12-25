import { CAPABILITIES, AREAS, COMBAT_SKILLS, SKILLS } from '../engine/types';
import type { Collection, Rules } from '../engine/content';

/** 模组可以改的每一个字段。不在表中的字段一律拒绝。 */
export type Field =
  | { path: string; label: string; kind: 'int'; min: number; max: number }
  | { path: string; label: string; kind: 'enum'; values: readonly string[] }
  | { path: string; label: string; kind: 'distances' }
  | { path: string; label: string; kind: 'text'; max: number };

const int = (path: string, label: string, min: number, max: number): Field => ({ path, label, kind: 'int', min, max });
const NAME: Field = { path: 'name', label: '名称', kind: 'text', max: 20 };
const DESC: Field = { path: 'desc', label: '描述', kind: 'text', max: 200 };

type RuleKey = Exclude<keyof Rules, 'id'>;
const RULE_FIELDS: Record<RuleKey, [label: string, min: number, max: number]> = {
  trainingXp: ['每月训练经验', 1, 200], teachingMonths: ['授课月数', 1, 60], teacherMinXp: ['教师最低经验', 0, 10000], teachingBP: ['授课经验倍率（万分比）', 1000, 30000],
  teachTrust: ['授课增加信任', -1000, 1000], teachObligation: ['授课增加亏欠', -1000, 1000], teachAffection: ['授课增加好感', -1000, 1000], skillTarget: ['技能阶段目标', 10, 10000],
  mortality60: ['六十岁起月死亡率（万分比）', 0, 2000], mortality70: ['七十岁起月死亡率（万分比）', 0, 2000], mortality80: ['八十岁起月死亡率（万分比）', 0, 2000],
  livingCost: ['每季生活费', 0, 10], contractBP: ['日常合约概率（万分比）', 0, 10000], courierReward: ['信使酬劳', 1, 10], patrolReward: ['巡逻酬劳', 1, 10], deliverReward: ['运送酬劳', 1, 10],
  villageBP: ['NPC 建村概率（万分比）', 0, 5000], villageCostFood: ['建村粮食', 0, 100], villageCostCoins: ['建村钱币', 0, 30], villageMigrants: ['迁徙人口', 50, 200],
  villageFoodMade: ['新村粮食产量', 0, 100], villageFoodUsed: ['新村粮食消耗', 0, 100], villageMaterialsMade: ['新村材料产量', 0, 100], villageMaterialsUsed: ['新村材料消耗', 0, 100],
  emergenceBP: ['制度涌现概率（万分比）', 0, 5000], monthsToDecline: ['欠费几月衰落', 1, 60], monthsToVacant: ['空缺几月解散', 1, 60], monthsToDissolve: ['衰落几月解散', 1, 60],
  researchBaseBP: ['突破基础概率（万分比）', 0, 10000], researchStepBP: ['突破递增概率（万分比）', 0, 10000],
  legitimacyRuler: ['合法性：有君主', -1000, 1000], legitimacyVacant: ['合法性：君位空缺', -1000, 1000], legitimacyCouncil: ['合法性：国都议会', -1000, 1000],
  legitimacyShortage: ['合法性：短缺', -1000, 1000], legitimacyDefeat: ['合法性：战败', -1000, 1000], legitimacyVictory: ['合法性：战胜', -1000, 1000],
  secessionBP: ['脱离概率（万分比）', 0, 5000], warBP: ['宣战概率（万分比）', 0, 5000], warFood: ['每月军粮', 1, 50], warMaterials: ['每月军需材料', 0, 20],
  warLoserLossBP: ['败方伤亡（万分比）', 0, 2000], warWinnerLossBP: ['胜方伤亡（万分比）', 0, 2000],
  creatureGuardBP: ['生物守护加成（万分比）', 0, 3000], maulBP: ['生物袭击概率（万分比）', 0, 5000], realmTrapBP: ['灵界受困概率（万分比）', 0, 5000], realmTrialBP: ['灵界试炼成功率（万分比）', 500, 9500],
  awakenBP: ['觉醒概率（万分比）', 0, 5000], npcPactBP: ['NPC 立约概率（万分比）', 0, 5000],
  feverBP: ['热病暴发概率（万分比）', 0, 1000], spreadBP: ['热病传播概率（万分比）', 0, 2000], frailtyBP: ['衰弱概率（万分比）', 0, 500],
  birthBP: ['每月生育概率（万分比）', 0, 2000], duelBP: ['决斗概率（万分比）', 0, 5000],
};

const economy = (label: string, path: string, max: number): Field => int(path, label, 0, max);

export const FIELDS: Record<Collection, readonly Field[]> = {
  rules: Object.entries(RULE_FIELDS).map(([path, [label, min, max]]) => int(path, label, min, max)),
  provinces: [NAME, DESC, { path: 'terrain', label: '地形', kind: 'text', max: 10 }],
  routes: [int('months', '月数', 1, 12)],
  settlements: [NAME, economy('初始粮食', 'food', 500), economy('初始材料', 'materials', 500), economy('粮食产量', 'foodMade', 100), economy('粮食消耗', 'foodUsed', 100), economy('材料产量', 'materialsMade', 100), economy('材料消耗', 'materialsUsed', 100)],
  clans: [NAME, { path: 'surname', label: '姓氏', kind: 'text', max: 6 }, DESC],
  bloodlines: [NAME, DESC, { path: 'skill', label: '擅长技能', kind: 'enum', values: SKILLS }],
  careers: [NAME, DESC],
  techniques: [NAME, DESC, { path: 'skill', label: '技能', kind: 'enum', values: COMBAT_SKILLS }, int('minXp', '领会所需经验', 0, 10000), int('energy', '能量消耗', 0, 200), int('hit', '命中修正', -1000, 1000), int('power', '威力修正', -50, 100),
    { path: 'distances', label: '可用距离', kind: 'distances' }, { path: 'area', label: '伤害部位', kind: 'enum', values: AREAS }],
  blueprints: [NAME, DESC, int('food', '建造粮食', 0, 50), int('materials', '建造材料', 0, 50), int('upkeep', '每月维护', 0, 20)],
  knowledge: [NAME, DESC, int('points', '研究点数', 1, 1000), int('materials', '每月材料', 1, 50), int('amount', '效果数值', 0, 3000)],
  ruins: [NAME, DESC, int('ward', '守护强度', 500, 9000)],
  artifacts: [NAME, DESC, { path: 'capability', label: '能力', kind: 'enum', values: CAPABILITIES }, { path: 'band', label: '加成', kind: 'enum', values: ['300', '600'] }],
  creatures: [NAME, DESC, int('might', '威势', 0, 10000)],
  pacts: [NAME, DESC, int('tithe', '每月供奉', 1, 4), int('term', '期限（月）', 1, 24)],
  realms: [NAME, DESC],
  paths: [NAME, DESC],
};

export const COLLECTION_NAMES: Record<Collection, string> = {
  rules: '世界规则', provinces: '省份', routes: '路线', settlements: '定居点', clans: '家族', bloodlines: '血脉', careers: '职业', techniques: '技法', blueprints: '制度', knowledge: '知识',
  ruins: '遗迹', artifacts: '文物', creatures: '生物', pacts: '契约', realms: '灵界', paths: '觉醒之路',
};
