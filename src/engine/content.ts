import type { Area, Attr, Capability, CareerId, Skill } from './types';
import { deepFreeze } from './util';

export interface Province { id: string; name: string; desc: string; terrain: string; x: number; y: number }
export interface Route { id: string; a: string; b: string; months: number }
export interface SettlementDef {
  id: string; name: string; province: string; nation: string; clan: string;
  food: number; materials: number; coins: number;
  foodMade: number; foodUsed: number; materialsMade: number; materialsUsed: number;
}
export interface ClanDef { id: string; name: string; surname: string; home: string; bloodline: string; technique: string; desc: string }
export interface BloodlineDef { id: string; name: string; desc: string; skill: Skill }
export interface CareerDef { id: CareerId; name: string; desc: string; skills: Skill[]; blueprint: string }
export interface TechniqueDef {
  id: string; name: string; desc: string; skill: Skill; minXp: number; energy: number; hit: number; power: number;
  distances: number[]; area: Area; clan: string | null;
}
/** 机构每月给当地的好处，由内容写成的制度与学问用。写一样或两样。 */
export interface Gives {
  /** 多产的粮食、材料。 */
  food?: number; materials?: number;
  /** 打仗时多出的兵力。 */
  guard?: number;
  /** 设在国都时，每月多出的合法性。 */
  order?: number;
  /** 当地每个人多恢复的生命、减轻的压力。 */
  vigor?: number; calm?: number;
  /** 当地人每月多长的经验，只教到入门。 */
  teach?: { skill: Skill; xp: number };
}
/** gives 与 helps 只有由内容写成的才有；自带的作用写在 systems/civics.ts。 */
export interface BlueprintDef { id: string; name: string; desc: string; slots: string[]; career: CareerId; food: number; materials: number; upkeep: number; needs: string | null; gives?: Gives }
export interface KnowledgeDef { id: string; name: string; desc: string; needs: string[]; points: number; materials: number; amount: number; initial: boolean; helps?: { at: string; gives: Gives } }
export interface RuinDef { id: string; name: string; desc: string; provinces: string[]; ward: number; realm: string; held: string; relic: string | null }
export interface ArtifactDef { id: string; name: string; desc: string; capability: Capability; band: number }
export interface CreatureDef { id: string; name: string; desc: string; provinces: string[]; might: number }
export interface PactDef { id: string; name: string; desc: string; patron: 'creature' | 'ruin' | 'realm'; resource: 'food' | 'materials'; tithe: number; term: number; /** 以下几样只有新添的契约才有：只能与哪一个立，守约时给立约者的异力，每月给供奉之地的好处。 */ with?: string; power?: number; gives?: Gives }
export interface RealmDef { id: string; name: string; desc: string; ruin: string; relic: string | null }
/** 新添的觉醒之路要什么，几样都要有：某种能力的文物、某件文物、某种契约、懂得某项学问、会某一招、某种血脉、身在某处灵界、练到多少经验。 */
export type PathAsk = { holds: Capability } | { artifact: string } | { pact: string } | { knowledge: string } | { technique: string } | { bloodline: string } | { realm: string } | { skill: { skill: Skill; xp: number } };
/** 觉醒之后给什么：异力（万分比），每月多恢复的生命，每月减轻的压力，每月多长的经验。 */
export interface PathGrants { power?: number; vigor?: number; calm?: number; learn?: { skill: Skill; xp: number } }
/** 自带的看 needs；新添的看 asks，另写给什么、力量鼎盛几个月。 */
export interface PathDef { id: string; name: string; desc: string; needs?: 'insight' | 'beast_bond' | 'forbidden'; asks?: PathAsk[]; grants?: PathGrants; prime?: number }

export const RULES = {
  id: 'rules',
  // 成长与教学
  trainingXp: 20, teachingMonths: 12, teacherMinXp: 100, teachingBP: 15000,
  teachTrust: 50, teachObligation: 25, teachAffection: 25, skillTarget: 240,
  // 死亡（每月万分比；年龄分界固定为 60/70/80 岁）
  mortality60: 20, mortality70: 100, mortality80: 500,
  // 经济与合约
  livingCost: 1, contractBP: 2000, courierReward: 2, patrolReward: 2, deliverReward: 4,
  // 建村与村庄
  villageBP: 120, villageCostFood: 12, villageCostCoins: 12, villageMigrants: 200,
  villageFoodMade: 8, villageFoodUsed: 4, villageMaterialsMade: 2, villageMaterialsUsed: 1,
  // 制度
  emergenceBP: 1500, monthsToDecline: 3, monthsToVacant: 6, monthsToDissolve: 12,
  researchBaseBP: 3500, researchStepBP: 1500,
  // 国家与战争
  legitimacyRuler: 50, legitimacyVacant: -300, legitimacyCouncil: 100, legitimacyShortage: -200, legitimacyDefeat: -300, legitimacyVictory: 200,
  secessionBP: 800, warBP: 250, warFood: 4, warMaterials: 1, warLoserLossBP: 300, warWinnerLossBP: 100,
  // 超自然
  creatureGuardBP: 1000, maulBP: 1500, realmTrapBP: 1500, realmTrialBP: 5000, awakenBP: 800, npcPactBP: 200,
  // 生活
  feverBP: 20, spreadBP: 500, frailtyBP: 10, birthBP: 350, duelBP: 400,
};
export type Rules = typeof RULES;

const provinces: Province[] = [
  { id: 'p1', name: '风见原', desc: '开阔的草原，风从不停歇。旧战场的石堆散在草间。', terrain: '草原', x: 150, y: 330 },
  { id: 'p2', name: '渡津', desc: '大河在此转弯，渡船与传闻都从这里经过。', terrain: '河岸', x: 330, y: 400 },
  { id: 'p3', name: '砺石谷', desc: '采石声终日回响，谷底有通往地下的灰阶。', terrain: '山谷', x: 470, y: 300 },
  { id: 'p4', name: '霜岭', desc: '终年积雪的山脊，矿脉丰富，粮食稀少。', terrain: '雪山', x: 170, y: 110 },
  { id: 'p5', name: '云麓', desc: '云海之下的梯田与竹林。', terrain: '丘陵', x: 350, y: 90 },
  { id: 'p6', name: '赤沙', desc: '赭红色的荒地，井水比铜钱珍贵。', terrain: '荒漠', x: 530, y: 110 },
  { id: 'p7', name: '钟泽', desc: '雾中的沼泽，有人说夜里能听见钟声。', terrain: '沼泽', x: 690, y: 190 },
  { id: 'p8', name: '断崖', desc: '陆地在这里结束，海鸦盘旋不去。', terrain: '海崖', x: 640, y: 360 },
];

const routes: Route[] = [
  { id: 'r12', a: 'p1', b: 'p2', months: 2 }, { id: 'r23', a: 'p2', b: 'p3', months: 1 }, { id: 'r13', a: 'p1', b: 'p3', months: 3 },
  { id: 'r14', a: 'p1', b: 'p4', months: 4 }, { id: 'r45', a: 'p4', b: 'p5', months: 1 }, { id: 'r56', a: 'p5', b: 'p6', months: 1 },
  { id: 'r67', a: 'p6', b: 'p7', months: 1 }, { id: 'r78', a: 'p7', b: 'p8', months: 1 }, { id: 'r83', a: 'p8', b: 'p3', months: 4 },
];

const settlement = (id: string, name: string, province: string, nation: string, clan: string, food: number, materials: number,
  foodMade: number, foodUsed: number, materialsMade: number, materialsUsed: number): SettlementDef =>
  ({ id, name, province, nation, clan, food, materials, coins: 40, foodMade, foodUsed, materialsMade, materialsUsed });

const settlements: SettlementDef[] = [
  settlement('s1', '风见城', 'p1', 'n1', 'c1', 42, 6, 14, 7, 1, 2),
  settlement('s2', '渡津町', 'p2', 'n1', 'c2', 48, 15, 8, 8, 6, 5),
  settlement('s3', '砺石寨', 'p3', 'n1', 'c2', 66, 12, 15, 11, 2, 4),
  settlement('s4', '霜岭堡', 'p4', 'n2', 'c3', 30, 18, 5, 5, 9, 6),
  settlement('s5', '云麓里', 'p5', 'n2', 'c4', 48, 12, 9, 8, 4, 4),
  settlement('s6', '赤沙镇', 'p6', 'n2', 'c4', 18, 15, 3, 6, 5, 5),
];

const clans: ClanDef[] = [
  { id: 'c1', name: '风见氏', surname: '风见', home: 's1', bloodline: 'b1', technique: 't09', desc: '以身法见长，自称听得懂风。' },
  { id: 'c2', name: '川濑氏', surname: '川濑', home: 's2', bloodline: 'b2', technique: 't10', desc: '掌管渡口，擅长幻术与谈判。' },
  { id: 'c3', name: '霜月氏', surname: '霜月', home: 's4', bloodline: 'b3', technique: 't11', desc: '守山之族，体格强健，寡言。' },
  { id: 'c4', name: '赤穗氏', surname: '赤穗', home: 's6', bloodline: 'b4', technique: 't12', desc: '荒漠里长大的火术世家。' },
];

const bloodlines: BloodlineDef[] = [
  { id: 'b1', name: '风脉', desc: '气息随风流转。训练体术时经验多一成。', skill: 'taijutsu' },
  { id: 'b2', name: '水镜', desc: '能映出他人心绪。训练幻术时经验多一成。', skill: 'genjutsu' },
  { id: 'b3', name: '磐骨', desc: '筋骨沉稳如岩。训练工艺时经验多一成。', skill: 'craft' },
  { id: 'b4', name: '炎心', desc: '体内常有余温。训练忍术时经验多一成。', skill: 'ninjutsu' },
];

const careers: CareerDef[] = [
  { id: 'warrior', name: '战士', desc: '三项战技的训练经验按等级增加。', skills: ['ninjutsu', 'taijutsu', 'genjutsu'], blueprint: 'garrison' },
  { id: 'healer', name: '医师', desc: '能治疗疾病与伤势，等级越高越可靠。', skills: ['medicine'], blueprint: 'academy' },
  { id: 'teacher', name: '教师', desc: '授课所需时间随等级缩短。', skills: ['ninjutsu', 'taijutsu', 'genjutsu', 'medicine', 'craft', 'administration', 'scholarship'], blueprint: 'academy' },
  { id: 'researcher', name: '学者', desc: '在学院任职时增加研究点数。', skills: ['scholarship'], blueprint: 'academy' },
  { id: 'artisan', name: '匠人', desc: '发起建造时节省材料。', skills: ['craft'], blueprint: 'workshop' },
  { id: 'administrator', name: '行政', desc: '在国都议会任职时提升国家合法性。', skills: ['administration'], blueprint: 'council' },
];

const tech = (id: string, name: string, skill: Skill, minXp: number, energy: number, hit: number, power: number, distances: number[], area: Area, clan: string | null, desc: string): TechniqueDef =>
  ({ id, name, desc, skill, minXp, energy, hit, power, distances, area, clan });

const techniques: TechniqueDef[] = [
  tech('t01', '直击', 'taijutsu', 0, 20, 0, 0, [0], 'torso', null, '最朴素的一拳。'),
  tech('t02', '扫腿', 'taijutsu', 100, 30, 200, 0, [0], 'leg', null, '压低身位，扫对手下盘。'),
  tech('t03', '破甲肘', 'taijutsu', 600, 60, -300, 40, [0], 'torso', null, '缓慢而沉重。'),
  tech('t04', '掷镖', 'ninjutsu', 0, 25, 100, -20, [1, 2], 'arm', null, '在接近之前先见血。'),
  tech('t05', '流火', 'ninjutsu', 150, 50, 0, 20, [1, 2], 'torso', null, '一线火舌贴地而行。'),
  tech('t06', '缚影', 'ninjutsu', 500, 70, 400, 10, [0, 1], 'leg', null, '影子先于人动。'),
  tech('t07', '惑音', 'genjutsu', 0, 30, 200, -20, [0, 1, 2], 'head', null, '一声不该存在的铃响。'),
  tech('t08', '镜渊', 'genjutsu', 500, 70, 300, 20, [0, 1, 2], 'head', null, '让对手与自己搏斗。'),
  tech('t09', '风切', 'taijutsu', 200, 45, 300, 20, [0, 1], 'arm', 'c1', '风见氏秘传。听见风声时已经结束。'),
  tech('t10', '水月', 'genjutsu', 200, 45, 400, 0, [0, 1, 2], 'head', 'c2', '川濑氏秘传。击中的是倒影。'),
  tech('t11', '霜握', 'taijutsu', 200, 50, 0, 40, [0], 'arm', 'c3', '霜月氏秘传。握住便不放开。'),
  tech('t12', '赤穗浪', 'ninjutsu', 200, 55, -100, 50, [1, 2], 'torso', 'c4', '赤穗氏秘传。火如熟透的麦浪。'),
  tech('t13', '点穴', 'medicine', 300, 40, 100, 0, [0], 'arm', null, '医者也知道哪里最疼。'),
  tech('t14', '机关索', 'craft', 300, 35, 200, -10, [1], 'leg', null, '匠人的小玩意儿。'),
  tech('t15', '千羽', 'ninjutsu', 1200, 90, 0, 60, [1, 2], 'torso', null, '漫天落羽，片片皆刃。'),
  tech('t16', '无声', 'genjutsu', 1200, 90, 500, 40, [0, 1, 2], 'head', null, '世界忽然安静下来。'),
];

const blueprints: BlueprintDef[] = [
  { id: 'granary', name: '粮仓', desc: '每月多产食物 3。', slots: ['仓监'], career: 'administrator', food: 10, materials: 0, upkeep: 1, needs: null },
  { id: 'workshop', name: '工坊', desc: '每月多产材料 2。', slots: ['坊主'], career: 'artisan', food: 12, materials: 0, upkeep: 1, needs: null },
  { id: 'academy', name: '学院', desc: '可以研究知识、传授知识、颁发资格。', slots: ['学士', '讲习'], career: 'researcher', food: 8, materials: 4, upkeep: 1, needs: null },
  { id: 'archive', name: '档案馆', desc: '保存知识，防止失传。', slots: ['守藏'], career: 'researcher', food: 8, materials: 4, upkeep: 1, needs: 'k03' },
  { id: 'garrison', name: '卫戍', desc: '战争时增加兵力，颁发战士资格。', slots: ['队长'], career: 'warrior', food: 10, materials: 0, upkeep: 2, needs: null },
  { id: 'council', name: '议会', desc: '设在国都时，每月提升合法性。', slots: ['议长'], career: 'administrator', food: 8, materials: 0, upkeep: 1, needs: null },
];

const know = (id: string, name: string, needs: string[], points: number, materials: number, amount: number, initial: boolean, desc: string): KnowledgeDef =>
  ({ id, name, desc, needs, points, materials, amount, initial });

const knowledge: KnowledgeDef[] = [
  know('k01', '轮作', [], 0, 0, 1, true, '粮仓额外产出食物。'),
  know('k02', '锻具', [], 0, 0, 1, true, '工坊额外产出材料。'),
  know('k03', '簿记', [], 0, 0, 0, true, '可以建立档案馆。'),
  know('k04', '民兵操典', [], 0, 0, 3, true, '卫戍的兵力更强。'),
  know('k05', '引水', ['k01'], 48, 2, 2, false, '粮仓产出更多食物。'),
  know('k06', '冶炼', ['k02'], 48, 2, 2, false, '工坊产出更多材料。'),
  know('k07', '辎重', ['k04'], 36, 2, 1, false, '战争每月少耗食物。'),
  know('k08', '筑垒', ['k04'], 48, 2, 5, false, '卫戍兵力大增，防守更稳。'),
  know('k09', '户籍', ['k03'], 36, 2, 25, false, '国都有议会时合法性更高。'),
  know('k10', '律令', ['k03', 'k09'], 72, 3, 1000, false, '更不容易发生脱离。'),
  know('k11', '封印学', ['k03'], 60, 2, 2, false, '档案馆能保存更多知识。'),
  know('k12', '禁卷', ['k11'], 96, 3, 0, false, '不该被读懂的文字。知者或许会因此改变。'),
];

const ruins: RuinDef[] = [
  { id: 'u1', name: '初刃石冢', desc: '第一把刀埋在这里，传说如此。', provinces: ['p1', 'p4'], ward: 3000, realm: 'e1', held: 'a1', relic: 'a5' },
  { id: 'u2', name: '观潮窟', desc: '潮水退去时，石壁上的面具会睁眼。', provinces: ['p2', 'p5'], ward: 4000, realm: 'e2', held: 'a2', relic: 'a6' },
  { id: 'u3', name: '灰阶', desc: '向下的台阶，没有人数清过。', provinces: ['p3', 'p6'], ward: 5000, realm: 'e3', held: 'a3', relic: null },
  { id: 'u4', name: '默钟楼', desc: '钟在，舌不在。雾天仍有声。', provinces: ['p7', 'p8'], ward: 6000, realm: 'e4', held: 'a4', relic: null },
];

const artifacts: ArtifactDef[] = [
  { id: 'a1', name: '开国印', desc: '印文已经磨平，威仪仍在。', capability: 'sealing', band: 300 },
  { id: 'a2', name: '守面', desc: '戴上它的人不会做梦。', capability: 'warding', band: 300 },
  { id: 'a3', name: '缄卷匣', desc: '匣中有字，读过的人都沉默许久。', capability: 'insight', band: 300 },
  { id: 'a4', name: '灰冠', desc: '一碰就落灰，却从不变小。', capability: 'insight', band: 300 },
  { id: 'a5', name: '初族之刃', desc: '刃口无锋，却没有东西能挡住它。', capability: 'warding', band: 600 },
  { id: 'a6', name: '引灵灯', desc: '灯焰总指向最近的活物。', capability: 'binding', band: 600 },
  { id: 'a7', name: '潮镜片', desc: '映出的伤口会慢慢合拢。', capability: 'sustaining', band: 600 },
  { id: 'a8', name: '余烬核', desc: '握久了，会听见远处的风箱声。', capability: 'sealing', band: 600 },
];

const creatures: CreatureDef[] = [
  { id: 'x1', name: '石猿', desc: '坐着像山，站起来更像。', provinces: ['p4', 'p5'], might: 6500 },
  { id: 'x2', name: '河蛟', desc: '船夫都会先向水里撒米。', provinces: ['p2', 'p6'], might: 6000 },
  { id: 'x3', name: '风暴鸦', desc: '它记得每一个朝它扔过石头的人。', provinces: ['p3', 'p8'], might: 5500 },
  { id: 'x4', name: '灰狐', desc: '据说它懂人话，只是懒得回答。', provinces: ['p1', 'p7'], might: 5000 },
];

const pacts: PactDef[] = [
  { id: 'beast_bond', name: '兽契', desc: '与传说生物结伴。可通往兽魂觉醒。', patron: 'creature', resource: 'food', tithe: 2, term: 24 },
  { id: 'guardian_ward', name: '护佑契', desc: '请生物看顾一地。', patron: 'creature', resource: 'food', tithe: 1, term: 12 },
  { id: 'spirit_covenant', name: '灵约', desc: '与遗迹之灵立约。', patron: 'ruin', resource: 'materials', tithe: 2, term: 12 },
  { id: 'forbidden_bargain', name: '禁约', desc: '与灵界做的交易。', patron: 'realm', resource: 'materials', tithe: 3, term: 6 },
];

const realms: RealmDef[] = [
  { id: 'e1', name: '余烬界', desc: '天空是一炉将熄的炭。', ruin: 'u1', relic: 'a8' },
  { id: 'e2', name: '潮镜界', desc: '脚下的水面映着另一个你。', ruin: 'u2', relic: 'a7' },
  { id: 'e3', name: '灰云界', desc: '没有上下，只有缓慢落下的灰。', ruin: 'u3', relic: null },
  { id: 'e4', name: '默钟界', desc: '每一步都会敲响什么。', ruin: 'u4', relic: null },
];

const paths: PathDef[] = [
  { id: 'spirit', name: '灵性觉醒', desc: '持有具「洞见」之力的文物。', needs: 'insight' },
  { id: 'beast', name: '兽魂觉醒', desc: '与生物缔结兽契。', needs: 'beast_bond' },
  { id: 'forbidden', name: '禁知觉醒', desc: '读懂禁卷。', needs: 'forbidden' },
];

export const GIVEN_NAMES = '朔 凛 葵 苍 雪乃 千寻 隼人 枫 椿 真澄 静 彻 响 透 绫 薰 岚 渚 月见 时雨 秋水 青叶 晴 泉 汐 弦 焰 萤 望 诚 直 空 梢 瑞希 夕雾 早苗 惠 光 一叶 三千 十夜 白露 小满 清明 长庚 启明 知秋 如月 弥生 睦 遥 渡 樱 梓 桐 柊 莲 芦 茜 紫苑 琥珀 玄 朱里 银 铃 笛 琴 墨 砚 纸鸢 石见 山吹 川 海 澄 冴 冬马 夏目 春人 秋人 千岁 百合 真冬 立夏 小雪 伊吹 出云 若叶 翠 碧 晓 黎 昏 夜 星野 流 游 归 去来 守 忍 默 言 问 答 礼 信 仁 勇'.split(' ');
export const OTHER_SURNAMES = '相泽 石田 上野 江口 大庭 片仓 木下 黑田 佐仓 志村 杉本 濑户 高梨 竹内 津田 户川 中森 西尾 野口 羽鸟 古川 堀 松冈 水谷 村濑 森 八木 山根 吉冈 和泉'.split(' ');

export const BASE = deepFreeze({
  rules: [RULES], provinces, routes, settlements, clans, bloodlines, careers, techniques, blueprints, knowledge, ruins, artifacts, creatures, pacts, realms, paths,
});
export type ContentData = typeof BASE;
export type Collection = keyof ContentData;
export const ATTR_NAME: Record<Attr, string> = { str: '力量', agi: '敏捷', foc: '专注' };
