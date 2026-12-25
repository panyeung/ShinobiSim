// 招式、异兽、秘境、制度、学问、地方与家族共用的一套：检查、写作说明、审稿、试跑、验收页。
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { ADDITIONS, blueprintId, clanIds, creatureId, expand, knowledgeId, NO_ADDITIONS, placeIds, siteIds, techniqueId, withHomes, withNeeds, type ClanAdd, type CreatureAdd, type InstitutionAdd, type KnowledgeAdd, type PlaceAdd, type SiteAdd, type TechniqueAdd } from '../src/engine/additions';
import { BASE, OTHER_SURNAMES, type TechniqueDef } from '../src/engine/content';
import { problems } from '../src/engine/invariants';
import { runMonth } from '../src/engine/month';
import { createContent, NO_MODS, type Content } from '../src/engine/registry';
import { masteryBP, Sim } from '../src/engine/sim';
import { createWorld } from '../src/engine/worldgen';
import { ADD_KINDS, addSchema, energyFloor, GIVES, strength, strengthCap, SURPLUS, surplus, TEACH_XP, TOWN, WORTH_CAP, worthOf, type AddDef, type AddKind } from '../src/mods/additions';
import { TEACH_CAP } from '../src/engine/systems/gives';
import { AREA, CAPABILITY, givesText, SKILL } from '../src/ui/text';

export const isAddKind = (kind: string | undefined): kind is AddKind => kind !== undefined && Object.hasOwn(ADD_KINDS, kind);
const CAREER_NAMES = Object.fromEntries(BASE.careers.map((item) => [item.id, item.name]));
const DISTANCE = ['贴身', '中距离', '远处'];
/** 自带的与新添的合在一起，好写出名字。 */
const GEO = expand(ADDITIONS);
const LANDS = [...BASE.provinces, ...GEO.provinces];
const nameOf = (of: 'clans' | 'settlements', id: string): string => [...BASE[of], ...GEO[of]].find((item) => item.id === id)?.name ?? id;
const NATIONS: Record<string, string> = { n1: '归风见之国', n2: '归霜岭之国', own: '自成一国' };
const places = (ids: readonly string[]): string => ids.map((id) => LANDS.find((item) => item.id === id)?.name ?? id).join('、');

/** 一句话说清数值，给审稿的人看。 */
export function facts(kind: AddKind, item: AddDef): string {
  if (kind === 'techniques') {
    const move = item as TechniqueAdd;
    return `${SKILL[move.skill]}满 ${move.minXp} 领会，耗能量 ${move.energy}，威力 ${move.power}，命中 ${move.hit / 100}%，${move.distances.map((at) => DISTANCE[at]).join('或')}，伤${AREA[move.area]}${move.clan === null ? '' : `，${BASE.clans.find((clan) => clan.id === move.clan)!.name}秘传`}。厉害 ${strength(move)}，这个门槛最多 ${strengthCap(move)}`;
  }
  if (kind === 'creatures') return `出没于${places((item as CreatureAdd).provinces)}，威势 ${(item as CreatureAdd).might}`;
  const named = (of: 'blueprints' | 'knowledge', id: string): string => [...BASE[of], ...expand(ADDITIONS)[of]].find((entry) => entry.id === id)?.name ?? id;
  if (kind === 'institutions') {
    const def = item as InstitutionAdd;
    return `${givesText(def.gives)}（折合 ${worthOf(def.gives)} 份）；建造粮食 ${def.food}、材料 ${def.materials}，每月维护粮食 ${def.upkeep}；${def.posts.join('、')}由${CAREER_NAMES[def.career]}优先出任${def.needs === null ? '' : `；先要有人懂得${named('knowledge', def.needs)}`}`;
  }
  if (kind === 'knowledge') {
    const def = item as KnowledgeAdd;
    return `研究 ${def.points} 点，每月材料 ${def.materials}${def.needs.length === 0 ? '' : `；先要有人懂得${def.needs.map((id) => named('knowledge', id)).join('、')}`}；${def.helps === null ? '自己没有作用，只用来开出别的' : `${named('blueprints', def.helps.at)}${givesText(def.helps.gives)}`}`;
  }
  if (kind === 'places') {
    const { terrain, roads, town } = item as PlaceAdd;
    const net = (made: number, used: number): string => `产 ${made} 用 ${used}`;
    return `${terrain}；${roads.map((road) => `到${places([road.to])} ${road.months} 个月`).join('，')}；${town === null ? '没有人住' : `镇子${town.name}，${NATIONS[town.nation]}，${nameOf('clans', town.clan)}当家；粮食存 ${town.food}，每月${net(town.foodMade, town.foodUsed)}；材料存 ${town.materials}，每月${net(town.materialsMade, town.materialsUsed)}；盈余折合 ${surplus(town)}`}`;
  }
  if (kind === 'clans') {
    const { home, bloodline, art } = item as ClanAdd;
    return `住在${nameOf('settlements', home)}；血脉${bloodline.name}，训练${SKILL[bloodline.skill]}多一成经验；秘传${art.name}，${facts('techniques', { ...art, id: 'x', clan: null } as TechniqueAdd).replace(/最多 \d+$/u, `最多 ${strengthCap({ ...art, clan: 'x' })}`)}`;
  }
  const site = item as SiteAdd;
  return `在${places(site.provinces)}之一，守护 ${site.ward / 100}%；封存${site.held.name}（${CAPABILITY[site.held.capability]}）${site.relic === null ? '' : `，头一次得手可得${site.relic.name}（${CAPABILITY[site.relic.capability]}）`}；通往${site.realm.name}${site.realm.relic === null ? '' : `，馈赠${site.realm.relic.name}（${CAPABILITY[site.realm.relic.capability]}）`}`;
}

// ---------- 写作说明 ----------

const CAPABILITIES = `能力（capability）只有五种，决定这件文物帮得上什么忙：${Object.entries(CAPABILITY).map(([id, label]) => `${id} ${label}`).join('、')}`;
const PLACES = `省份：${LANDS.map((item) => `${item.id} ${item.name}，${item.terrain}，${item.desc}`).join('\n  ')}`;
const GAINS = `好处（gives）写一样，至多两样：
  food 每月多产粮食，${GIVES.food.join(' 到 ')}；materials 每月多产材料，${GIVES.materials.join(' 到 ')}；guard 打仗时多出的兵力，${GIVES.guard.join(' 到 ')}；order 设在国都时每月多出的合法性，${GIVES.order.join(' 到 ')}；
  vigor 同省的人每月多恢复的生命，${GIVES.vigor.join(' 到 ')}；calm 同省的人每月减轻的压力，${GIVES.calm.join(' 到 ')}；
  teach 同省的人每月多长的经验，写成 {"skill":"craft","xp":4}，xp 是 ${TEACH_XP.join(' 到 ')}，只教到 ${TEACH_CAP} 点入门为止，skill 是 ${Object.entries(SKILL).map(([id, label]) => `${id} ${label}`).join('、')}。
  好处折成份数：粮食每点 1 份，材料每点 1.5 份，兵力每点 0.4 份，合法性每 50 点 1 份，生命与压力每 20 点 1 份，经验每 4 点 1 份。`;
const refs = (of: 'blueprints' | 'knowledge'): string => [...BASE[of], ...expand(ADDITIONS)[of]].map((item) => `${item.id} ${item.name}`).join('、');
const EXAMPLE: Record<AddKind, unknown> = {
  places: {
    id: 'tar-flats', name: '柏油滩', desc: '黑色的泥滩冒着泡，点一根火绒，能烧上一整夜。', terrain: '黑滩', roads: [{ to: 'p6', months: 2 }, { to: 'p7', months: 1 }],
    town: { name: '黑滩寨', nation: 'n2', clan: 'c4', food: 28, materials: 14, foodMade: 5, foodUsed: 6, materialsMade: 6, materialsUsed: 4 },
  },
  clans: {
    id: 'moss', name: '苔野氏', desc: '世代守着后山，走路不出声，说话也轻。', home: 's5', bloodline: { name: '苔衣', desc: '静坐时气息与草木无异。训练幻术时经验多一成。', skill: 'genjutsu' },
    art: { name: '湿叶', desc: '脚步落在湿叶上，没有一片翻过来。', skill: 'genjutsu', minXp: 500, energy: 55, hit: 300, power: 30, distances: [0, 1], area: 'head' },
  },
  institutions: { id: 'dye-yard', name: '染坊', desc: '晾布的竹架高过屋顶，沟里的水一天换三种颜色。', posts: ['染头'], career: 'artisan', food: 10, materials: 3, upkeep: 1, needs: null, gives: { materials: 1, teach: { skill: 'craft', xp: 4 } } },
  knowledge: { id: 'knot-tally', name: '结绳', desc: '绳上打几个结，借出去多少粮，不识字的人也赖不掉。', needs: ['k03'], points: 40, materials: 1, helps: { at: 'council', gives: { order: 40 } } },
  techniques: { id: 'low-tide', name: '退潮', desc: '先让半步，再把对手脚下的地面带走。', skill: 'taijutsu', minXp: 300, energy: 42, hit: 200, power: 20, distances: [0, 1], area: 'leg', clan: null },
  creatures: { id: 'salt-crab', name: '盐背蟹', desc: '壳上结着一层白霜，走过的地方寸草不生。', provinces: ['p6', 'p8'], might: 5600 },
  sites: {
    id: 'sunken-kiln', name: '沉窑', desc: '半截窑口露在水面上，砖缝里还是温的。', provinces: ['p2', 'p7'], ward: 4500,
    held: { name: '裂釉碗', desc: '碗底的裂纹每年长一寸。', capability: 'binding' }, relic: { name: '不冷的砖', desc: '揣在怀里，雪夜也睡得着。', capability: 'sustaining' },
    realm: { name: '火膛界', desc: '四壁通红，却听得见雨声。', relic: null },
  },
};
const FIELDS: Record<AddKind, string> = {
  places: `一处地方是地图上一个新的省，有路通往原有的省，省里可以有一个镇子。每个新世界至多抽到一处。
- name：两个字最好，至多四个字，是一片地的名字。desc：十到三十个字，写远远望见的样子。terrain：两到四个字的地形，如「沙洲」「盐滩」。
- roads：一到三条，{"to":"p2","months":1}。to 只能写 p1 到 p8；months 是走几个月，1 到 4。相通的省要在地理上说得过去。
  原有的路：${BASE.routes.map((road) => `${places([road.a])}到${places([road.b])} ${road.months} 个月`).join('，')}。
- town：没有人住的写 null。有镇子的写：
  name 镇子的名字，两到五个字，不要与省同名；nation 归哪一国，n1 ${BASE.settlements.filter((item) => item.nation === 'n1').map((item) => item.name).join('、')}那一国，n2 ${BASE.settlements.filter((item) => item.nation === 'n2').map((item) => item.name).join('、')}那一国，own 自成一国；
  clan 哪一族在此当家：${BASE.clans.map((item) => `${item.id} ${item.name}`).join('、')}，或一个新添的家族 c-编号。自成一国的，必须由新添的家族当家，那个家族的 home 要写成 s- 加这处地方的编号。
  food 与 materials 是开局的存量，${TOWN.food.join(' 到 ')} 与 ${TOWN.materials.join(' 到 ')}；foodMade、foodUsed 每月产粮用粮，${TOWN.foodMade.join(' 到 ')} 与 ${TOWN.foodUsed.join(' 到 ')}；materialsMade、materialsUsed 每月产材料用材料，${TOWN.materialsMade.join(' 到 ')} 与 ${TOWN.materialsUsed.join(' 到 ')}。
  粮食的盈余加上两倍材料的盈余，要在 ${SURPLUS.join(' 到 ')} 之间。产什么要与地形相称：荒地缺粮多料，水乡相反。
- 不要写成某一省的一部分，也不要写城里的官府、学校。`,
  clans: `一个家族开局有十七口人，带着一种血脉和一招秘传。每个新世界至多抽到一族。
- name：姓加「氏」，如「苔野氏」，姓一到三个字，像地名或景物。不能用已有的姓：${[...BASE.clans.map((item) => item.surname), ...OTHER_SURNAMES].join('、')}。
- desc：八到二十五个字，写这家人的营生或一个习惯，不写「强大」「神秘」。
- home：住在哪个镇子，${BASE.settlements.map((item) => `${item.id} ${item.name}`).join('、')}，或新添的地方的镇子 s-编号${GEO.settlements.length === 0 ? '' : `（已有 ${GEO.settlements.map((item) => `${item.id} ${item.name}`).join('、')}）`}。住在自带镇子的，是寄居在当家的那一族旁边。
- bloodline：{name, desc, skill}。名字两个字；desc 先写一个看得见的特征，最后一句照格式写「训练某某时经验多一成。」；skill 是 ${Object.entries(SKILL).map(([id, label]) => `${id} ${label}`).join('、')}。
- art：秘传，写法与招式相同，不写 id 与 clan：name、desc、skill、minXp、energy、hit、power、distances、area。
  power 加 hit 的十分之一，不能超过 45 加 minXp 的二十分之一（最高 95）；energy 至少是 20 加上那个和的一半。distances 是能用的距离，0 贴身、1 中距离、2 远处；area 是 head 头、torso 躯干、arm 手臂、leg 腿。
- 营生、血脉与秘传要像同一家人的，也要与住的地方相称。`,
  institutions: `一种制度是各地可以办起来的一处机构：花粮食和材料建起来，每月要粮食养，有人主持才管用，每月给当地一点好处。
- name：二到四个字，像一个地方，如「染坊」「渡口」。desc：十到三十个字，写站在门口看见、听见的，不写它有什么用，用处由游戏另写。
- posts：主持它的职位，一到两个，各二到四个字，如 ["染头"]。career：哪一行的人优先，${BASE.careers.map((item) => `${item.id} ${item.name}`).join('、')}。
- gives：${GAINS} 一处制度最多 ${WORTH_CAP.institutions} 份。好处要与它是什么地方相称。
- upkeep：每月维护粮食，1 到 6，至少是份数的三分之一，向上取整。food：建造粮食，4 到 30，至少是份数的两倍再加 2。materials：建造材料，0 到 10。
- needs：先要有人懂得哪项学问才办得起来，写它的编号；多数写 null。可用的学问：${refs('knowledge')}。
- 不要写官府、寺庙的香火钱、学堂考试这类这里没有的东西。它在哪个省都可能办起来，文字不能写死地形。`,
  knowledge: `一项学问要由学院里的人花上一两年研究出来，靠人记着、靠档案馆收着，懂的人都死了就失传。
- name：二到四个字，像一门手艺或一个法子，如「引水」「结绳」。desc：十到三十个字，写人怎样用它，不写数值，也不写「效率提高」。
- needs：先要有人懂得的学问，零到两项，写编号。可用的：${refs('knowledge')}。
- helps：它让哪一种机构每月多给一份好处，写成 {"at":"granary","gives":{…}}；自己没有作用、只用来开出新制度或下一项学问的写 null。可用的机构：${refs('blueprints')}。
  ${GAINS} 一项学问最多 ${WORTH_CAP.knowledge} 份，凡是有这种机构的地方都得到，所以要写得比制度小。
- points：研究点数，24 到 120，至少是 24 加份数的八倍。materials：研究时每月耗的材料，1 到 4。
- 好处要与机构相称，也要与说明里的法子相称。`,
  techniques: `- name：二到四个字，像一个动作或一种景象，不写「术」「拳」「秘技」之类的后缀。
- desc：八到二十个字，写看得见、听得见的一点，不解释原理，不写「威力巨大」。
- skill：ninjutsu 忍术、taijutsu 体术、genjutsu 幻术；medicine 医术、craft 工艺也可以有一两招。名字与说明要像这一门：体术是身体，忍术是火、水、镖、影，幻术是声音与错觉。
- minXp：练到多少经验自然领会。0 是入门，200 是学过几年，600 是熟手，1200 以上是高手。
- power 威力，-50 到 90；hit 命中的加减，-800 到 800（200 是命中多 2%，-300 是少 3%）。又准又狠的，门槛也要高。
  限制：power 加 hit 的十分之一，不能超过 30 加 minXp 的二十分之一（最高 95）；家族秘传可以再多 15。
- energy：耗费，10 到 150，至少是 20 加上面那个和的一半。
- distances：能用的距离，0 贴身、1 中距离、2 远处，一到三个，要与招式相称：拳脚是 [0]，投掷是 [1, 2]。
- area：伤在哪里，head 头、torso 躯干、arm 手臂、leg 腿。
- clan：null 是谁都能学；家族秘传写 ${BASE.clans.map((item) => `${item.id} ${item.name}（${item.desc}）`).join('、')}。多数写 null。`,
  creatures: `- name：二到四个字。desc：十到二十五个字，写一个看得见的特征或当地人的说法，不写它怎样打斗。
- provinces：会出没的省，一到四个，与样子相称。
- might：威势，3000 到 9000。4000 是一个好手能赶走的，6500 要几个人，8000 以上几乎没人惹得起。
- 不要写成单纯的大号动物，也不要写真实神话里有名字的妖怪。它不会说话，也没有名字以外的来历。`,
  sites: `一处秘境是一座遗迹，打开封印后通往一个灵界，里外各藏着文物。
- name 遗迹的名字，二到五个字；desc 十到二十五个字，写站在门口看见的样子。
- provinces：可能在哪些省，一到四个，开局时挑一处，文字不能写死是哪一省。
- ward：守护，2000 到 8000，越高越难。3000 不难，6000 很险。
- held：封存在里面的文物，要打开封印才取得到。relic：头一次得手就能带走的，力量大一倍，可以写 null。
- realm：灵界，{name, desc, relic}。name 以「界」结尾；desc 写进去之后的样子；relic 是通过三次试炼后的馈赠，可以写 null。
- 文物写 {name, desc, capability}：一件拿得动的旧东西，desc 写一个古怪但不解释的细节。${CAPABILITIES}。能力要与东西相称。
- 遗迹、灵界与文物要像同一个地方来的。`,
};
const ownOf = (kind: AddKind): readonly { name: string; desc: string }[] => (kind === 'sites' ? BASE.ruins : kind === 'institutions' ? BASE.blueprints : kind === 'places' ? BASE.provinces : BASE[kind]);
export function brief(kind: AddKind, count: number, theme: string, styleGuide: string): string {
  const { label } = ADD_KINDS[kind];
  const old = [...ownOf(kind), ...ADDITIONS[kind]];
  const things = kind === 'sites' ? [...BASE.realms, ...BASE.artifacts, ...expand(ADDITIONS).realms, ...expand(ADDITIONS).artifacts].map((item) => item.name) : [];
  return `你在为一个忍者人生模拟游戏写「${label}」。
请写 ${count} 个${theme === '' ? '，彼此尽量不同' : `，围绕：${theme}`}。只输出一个 JSON 数组，每个${label}是数组里的一个对象，不要任何解释。

${styleGuide}
- 名字和说明里都不能用花括号，也不写「你」「我」。说明以句号结尾，名字不带标点。

字段：
- id：小写英文与连字符，存盘后不能再改。
${FIELDS[kind]}
${kind === 'creatures' || kind === 'sites' || kind === 'places' || kind === 'clans' ? `\n${PLACES}\n` : ''}
已有的，不要重复或雷同：
${old.map((item) => `- ${item.name}：${item.desc}`).join('\n')}${things.length === 0 ? '' : `\n已有的灵界与文物：${things.join('、')}`}
已有的 id：${ADDITIONS[kind].map((item) => item.id).join(' ') || '无'}。

一个合格的例子（不要照抄）：
${JSON.stringify(EXAMPLE[kind], null, 2)}

完整的格式定义（JSON Schema）：
${JSON.stringify(z.toJSONSchema(z.array(addSchema(kind)), { io: 'input', unrepresentable: 'any' }))}`;
}

const CHECKS: Record<AddKind, string> = {
  places: '1. 地形、说明与出产合不合？相通的省说不说得过去？\n2. 名字像不像一片地，镇子的名字像不像一个镇子？\n3. 与已有的省是不是换个说法？',
  clans: '1. 营生、血脉与秘传像不像同一家人的？与住的地方合不合？\n2. 血脉说明最后一句写的，与 skill 是不是同一样？\n3. 与已有的家族是不是换个说法？',
  institutions: '1. 好处与这个地方是干什么的合不合？职位像不像管这里的人？\n2. 说明有没有写死某一省的地形，或写出数值？\n3. 与已有的机构是不是换个说法？',
  knowledge: '1. 这个法子说得通吗？给的好处与它、与那种机构合不合？\n2. 所需的学问是不是真的用得上？\n3. 与已有的是不是换个说法？',
  techniques: '1. 名字像不像这一门本领？说明与距离、伤在哪里合不合，例如远处用的却写贴身？\n2. 与已有的招式是不是换个说法？',
  creatures: '1. 样子与出没的省份合不合？\n2. 是不是真实神话或现成作品里的妖怪？\n3. 与已有的是不是换个说法？',
  sites: '1. 遗迹、灵界与文物像不像同一个地方来的？\n2. 可能在几个省的，文字有没有写死某一省的地形？\n3. 文物的能力与东西合不合？',
};
export function reviewBrief(kind: AddKind, ids: readonly string[]): string {
  const locked = new Set((JSON.parse(readFileSync('content/additions.lock.json', 'utf8')) as { kind: string; id: string }[]).filter((item) => item.kind === kind).map((item) => item.id));
  const items = (ADDITIONS[kind] as readonly AddDef[]).filter((item) => (ids.length > 0 ? ids.includes(item.id) : !locked.has(item.id)));
  if (items.length === 0) return '';
  return `你是一位严格的编辑。下面是一个忍者人生模拟游戏里的「${ADD_KINDS[kind].label}」。请逐个挑毛病，不要改写全文。

逐个检查：
${CHECKS[kind]}
4. 文字是否空泛，有没有「神秘」「强大」「古老」这样没有画面的词？

已有的：${ownOf(kind).map((item) => `${item.name}（${item.desc}）`).join('、')}

每条意见写一行：编号、位置、问题、怎样改。没有问题的写「编号：可以」。

${items.map((item) => `${JSON.stringify(item)}\n数值的意思：${facts(kind, item)}`).join('\n\n')}`;
}

// ---------- 试跑 ----------

const only = (kind: AddKind, items: readonly AddDef[]): Content => createContent(BASE, { ...NO_MODS, additions: { ...NO_ADDITIONS, [kind]: items } }, NO_ADDITIONS);
const percent = (part: number, whole: number): string => `${Math.round((part * 100) / Math.max(1, whole))}%`;

/** 与引擎选招时的算法一致：期望伤害减去耗费。 */
const worth = (item: TechniqueDef, xp: number): number => (6500 + item.hit) * (200 + item.power + Math.floor(masteryBP(xp) / 100)) - item.energy * 4000;
function techniqueReport(items: readonly TechniqueAdd[], content: Content, world: { learned: Map<string, number>; adults: number }): string[] {
  return items.map((item) => {
    const own = content.techniques.find((entry) => entry.id === techniqueId(item.id))!;
    // 在各个熟练程度上，同一距离里它排第几。
    const levels = [100, 400, 1000, 2000].filter((xp) => xp >= item.minXp);
    const best = levels.filter((xp) => item.distances.some((at) => !content.techniques.some((other) => other.id !== own.id && other.skill === item.skill && other.minXp <= xp && other.distances.includes(at) && (other.clan === null || other.clan === item.clan) && worth(other, xp) >= worth(own, xp))));
    const learned = world.learned.get(own.id) ?? 0;
    const lines = [`${item.name}（${item.id}）：${percent(learned, world.adults)} 的成年人会；${levels.length === 0 ? '门槛很高' : best.length === 0 ? '同门里没有它最好的时候，只有玩家点名才会用' : `经验到 ${best.join('、')} 时，是同门在某个距离上最好的选择`}`];
    if (learned === 0) lines.push('  提醒：一百年里没有人学会。minXp 可能太高。');
    if (best.length === 0 && levels.length > 0) lines.push('  提醒：旁人不会用它。可以加一点 power 或 hit，或换一个少见的距离。');
    if (item.energy > energyFloor(item) * 2) lines.push('  提醒：耗费是所需的两倍以上，会很少有人用。');
    return lines.join('\n');
  });
}

/** 制度与学问的试跑：连同它们所需的一起放进世界，看多久办得起来、撑不撑得住。 */
function tryCrafts(kind: 'institutions' | 'knowledge', items: readonly (InstitutionAdd | KnowledgeAdd)[], months: number): string[] {
  const every = expand(ADDITIONS);
  const idOf = kind === 'institutions' ? blueprintId : knowledgeId;
  // 一个世界里放得太多会互相抢人手，每次至多放两样。
  const groups = Array.from({ length: Math.ceil(items.length / 2) }, (_, i) => items.slice(i * 2, i * 2 + 2));
  const rounds = Math.max(3, Math.floor(8 / groups.length));
  const out: string[] = [];
  let broken: string | undefined;
  for (const group of groups) {
    const chosen = withNeeds(every, group.map(({ id }) => idOf(id)));
    const content = createContent(BASE, { ...NO_MODS, additions: { ...NO_ADDITIONS, institutions: ADDITIONS.institutions.filter(({ id }) => chosen.includes(blueprintId(id))), knowledge: ADDITIONS.knowledge.filter(({ id }) => chosen.includes(knowledgeId(id))) } }, NO_ADDITIONS);
    const seen = new Map<string, { first: number[]; count: number; gone: number; left: number }>(chosen.map((id) => [id, { first: [], count: 0, gone: 0, left: 0 }]));
    for (let seed = 1; seed <= rounds; seed += 1) {
      const { world } = createWorld(content, { seed: `add-${seed}`, start: 0, scenario: null })!;
      const begun = new Set<string>();
      for (let month = 0; month < months; month += 1) {
        const sim = new Sim(world, content);
        runMonth(sim);
        for (const { type, data } of sim.events) {
          const tally = seen.get(String(kind === 'institutions' ? data.blueprint : data.knowledge));
          if (tally === undefined) continue;
          if (type === 'institution_founded' || type === 'knowledge_invented') {
            tally.count += 1;
            const id = String(kind === 'institutions' ? data.blueprint : data.knowledge);
            if (!begun.has(id)) tally.first.push(Math.ceil((month + 1) / 12));
            begun.add(id);
          } else if (type === 'institution_dissolved' || type === 'knowledge_lost') tally.gone += 1;
        }
        if (month % 12 === 11) broken ??= problems(world, content)[0];
      }
      for (const [id, tally] of seen) tally.left += kind === 'institutions' ? world.institutions.filter((item) => item.blueprint === id).length : Number(world.knowledge.some((item) => item.id === id && item.status === 'known'));
    }
    for (const item of group) {
      const { first, count, gone, left } = seen.get(idOf(item.id))!;
      const mean = (value: number): string => (value / rounds).toFixed(1);
      const when = first.length === 0 ? '' : `，头一次平均在第 ${Math.round(first.reduce((a, b) => a + b, 0) / first.length)} 年`;
      out.push(kind === 'institutions'
        ? `${item.name}（${item.id}）：${rounds} 个世界里 ${first.length} 个办了起来${when}；平均办 ${mean(count)} 处，散 ${mean(gone)} 处，到最后还有 ${mean(left)} 处`
        : `${item.name}（${item.id}）：${rounds} 个世界里 ${first.length} 个研究了出来${when}；失传 ${mean(gone)} 次，到最后 ${left} 个世界还有人懂`);
      if (first.length === 0) out.push(`  提醒：${months / 12} 年里没有人${kind === 'institutions' ? '办' : '研究出来'}。${kind === 'institutions' ? '可能建造太贵、所需的学问太难，或当地用不着这样的好处' : 'points 可能太高，或所需的学问太深'}。`);
      if (kind === 'institutions' && count > 0 && gone > count * 0.7) out.push('  提醒：办起来又散掉的很多。upkeep 可能太高。');
    }
  }
  if (broken !== undefined) process.exitCode = 1;
  return [`推演了 ${(groups.length * rounds * months) / 12} 年。${broken === undefined ? '世界始终一致。' : `世界出现不一致：${broken}`}`, `下面是每个 ${months / 12} 年的世界里发生的事。这里没有玩家。`, ...out];
}

/** 地方与家族的试跑：每次只放一样，连同它所需的，看人住不住得下去。 */
function trySettled(kind: 'places' | 'clans', items: readonly (PlaceAdd | ClanAdd)[], months: number): string[] {
  const rounds = Math.max(2, Math.floor(8 / items.length));
  const out: string[] = [];
  let broken: string | undefined;
  const mean = (values: readonly number[]): number => Math.round(values.reduce((a, b) => a + b, 0) / Math.max(1, values.length));
  for (const item of items) {
    const here = withHomes(ADDITIONS, [kind === 'places' ? placeIds(item.id).province : clanIds(item.id).clan]);
    const content = createContent(BASE, { ...NO_MODS, additions: { ...NO_ADDITIONS, places: ADDITIONS.places.filter(({ id }) => here.includes(placeIds(id).province)), clans: ADDITIONS.clans.filter(({ id }) => here.includes(clanIds(id).clan)) } }, NO_ADDITIONS);
    const [{ province, town }, { clan, art }] = [placeIds(item.id), clanIds(item.id)];
    const [living, short, food, lost, know]: number[][] = [[], [], [], [], []];
    for (let seed = 1; seed <= rounds; seed += 1) {
      const { world } = createWorld(content, { seed: `add-${seed}`, start: 0, scenario: null })!;
      const homeland = kind === 'places' ? town : content.clans.find((entry) => entry.id === clan)!.home;
      let hungry = 0;
      for (let month = 0; month < months; month += 1) {
        runMonth(new Sim(world, content));
        if (world.settlements.find((entry) => entry.id === homeland)?.short === true) hungry += 1;
        if (month % 12 === 11) broken ??= problems(world, content)[0];
      }
      const people = world.people.filter((person) => person.died === null && (kind === 'places' ? person.loc === province : person.clan === clan));
      living.push(people.length);
      short.push((hungry * 100) / months);
      food.push(world.settlements.find((entry) => entry.id === homeland)?.stock.food ?? 0);
      if (people.length === 0) lost.push(seed);
      const grown = people.filter((person) => world.month - person.born >= 216);
      if (kind === 'clans' && grown.length > 0) know.push((grown.filter((person) => person.techniques.includes(art)).length * 100) / grown.length);
    }
    const settled = kind === 'clans' || (item as PlaceAdd).town !== null;
    out.push(`${item.name}（${item.id}）：${months / 12} 年后平均有 ${mean(living)} ${kind === 'places' ? '人住在那里' : '名族人'}${settled ? `；镇子缺粮的月份占 ${mean(short)}%，最后存粮平均 ${mean(food)}` : ''}${kind === 'clans' ? `；${mean(know)}% 的成年族人会秘传` : ''}`);
    if (kind === 'clans' && lost.length > 0) out.push(`  提醒：${rounds} 个世界里有 ${lost.length} 个断了后。旁的家族也会这样，超过一半才要改，可以换一处富些的镇子。`);
    if (settled && mean(short) > 25) out.push('  提醒：常常缺粮。foodMade 可能太低，或材料太少，换不来粮。');
    if (kind === 'clans' && mean(know) === 0) out.push('  提醒：没有族人会秘传。minXp 可能太高。');
  }
  if (broken !== undefined) process.exitCode = 1;
  return [`推演了 ${(items.length * rounds * months) / 12} 年。${broken === undefined ? '世界始终一致。' : `世界出现不一致：${broken}`}`, ...out];
}

/** 单放这几样进世界，推演若干年，写给作者看。 */
export function tryAdditions(kind: AddKind, items: readonly AddDef[], seeds = 4, months = 600): string[] {
  if (kind === 'institutions' || kind === 'knowledge') return tryCrafts(kind, items as readonly (InstitutionAdd | KnowledgeAdd)[], months);
  if (kind === 'places' || kind === 'clans') return trySettled(kind, items as readonly (PlaceAdd | ClanAdd)[], months);
  const count = new Map<string, Record<string, number>>();
  const learned = new Map<string, number>();
  let [adults, years, broken] = [0, 0, undefined as string | undefined];
  // 一个世界放得太多会互相挤占，异兽与秘境每次只放两样。
  const groups = kind === 'techniques' ? [items] : Array.from({ length: Math.ceil(items.length / 2) }, (_, i) => items.slice(i * 2, i * 2 + 2));
  const rounds = kind === 'techniques' ? 3 : Math.max(2, Math.floor((seeds * 2) / groups.length));
  for (const group of groups) for (let seed = 1; seed <= rounds; seed += 1) {
    const content = only(kind, group);
    const { world } = createWorld(content, { seed: `add-${seed}`, start: 0, scenario: null })!;
    for (let month = 0; month < months; month += 1) {
      const sim = new Sim(world, content);
      runMonth(sim);
      for (const { type, data } of sim.events) for (const id of [data.ruin, data.realm, data.creature, data.artifact]) {
        if (typeof id !== 'string') continue;
        const key = type === 'creature_encounter' ? `${type}:${String(data.outcome)}` : type;
        const tally = count.get(id) ?? {};
        tally[key] = (tally[key] ?? 0) + 1;
        count.set(id, tally);
      }
      if (month % 12 === 11) broken ??= problems(world, content)[0];
    }
    years += months / 12;
    if (kind === 'techniques') for (const person of world.people) if (person.died === null && world.month - person.born >= 216) {
      adults += 1;
      for (const id of person.techniques) learned.set(id, (learned.get(id) ?? 0) + 1);
    }
  }
  if (broken !== undefined) process.exitCode = 1;
  const out = [`推演了 ${years} 年。${broken === undefined ? '世界始终一致。' : `世界出现不一致：${broken}`}`];
  if (kind === 'techniques') return [...out, ...techniqueReport(items as readonly TechniqueAdd[], only(kind, items), { learned, adults })];
  const of = (id: string, key: string): number => count.get(id)?.[key] ?? 0;
  out.push(`下面是每个 ${months / 12} 年的世界里平均发生几次。这里没有玩家，旁人很少主动去招惹，玩家会遇到得更多。`);
  const mean = (value: number): string => (value / rounds).toFixed(1);
  for (const item of items) {
    if (kind === 'creatures') {
      const id = creatureId(item.id);
      out.push(`${item.name}（${item.id}）：袭击 ${mean(of(id, 'creature_encounter:mauled'))}，被赶走 ${mean(of(id, 'creature_encounter:repelled'))}，被杀死 ${mean(of(id, 'creature_slain'))}`);
    } else {
      const ids = siteIds(item.id);
      const found = [ids.held, ids.relic, ids.gift].map((id) => of(id, 'artifact_found') + of(id, 'artifact_moved'));
      out.push(`${item.name}（${item.id}）：被探索 ${mean(of(ids.ruin, 'ruin_explored'))}，打开 ${mean(of(ids.ruin, 'ruin_opened'))}，坍塌 ${mean(of(ids.ruin, 'ruin_collapsed'))}，有人进入灵界 ${mean(of(ids.realm, 'realm_entered'))}，文物到手或转手 ${mean(found[0] + found[1] + found[2])}`);
    }
  }
  return out;
}
export function tryBuiltinAdditions(kind: AddKind, asked: readonly string[]): void {
  const all = ADDITIONS[kind] as readonly AddDef[];
  for (const id of asked) if (!all.some((item) => item.id === id)) console.error(`没有 ${id}。新写的要先运行 npm run content。`);
  const items = all.filter((item) => asked.length === 0 || asked.includes(item.id));
  console.log(items.length === 0 ? '没有要试跑的。' : tryAdditions(kind, items).join('\n'));
}

