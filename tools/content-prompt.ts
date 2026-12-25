// 生成可以直接贴给任何模型的写作说明：npm run content:prompt -- life [件数] [主题]，或 -- stories [件数] [主题]，或 -- lore [件数] [类别]，或 npm run content:prompt -- phrases [用处开头] [第几份/共几份] [--thin]
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { brief, isAddKind, reviewBrief } from './additions';
import { BASE } from '../src/engine/content';
import { CASTS, LIFE, OCCASION_OF, OCCASIONS } from '../src/engine/life';
import { ERRANDS } from '../src/engine/errand';
import { STORIES } from '../src/engine/story';
import { errandSchema } from '../src/mods/errand';
import { builtinLife } from '../src/mods/life';
import { storySchema } from '../src/mods/story';
import { PACKS } from '../src/content/packs';
import { PHRASE_DATA } from '../src/content/phrases';
import { PHRASES, readSample, samplesOf, type PhraseKey, type PhraseSpec } from '../src/ui/phrases';
import { CAST_NAMES } from '../src/ui/life-names';
import { AXIS } from '../src/ui/text';
import { LORE_DATA } from '../src/content/lore';
import { GROUPS, KINDS, WORDS, type Kind } from '../src/ui/lore';
import { LINE_WORDS, type LineKind } from '../src/ui/lines';
import { TALK_DATA } from '../src/content/talk';
import { JOB_DATA } from '../src/content/jobs';
import { SCENE_DATA } from '../src/content/scenes';
import { coverage, LINE_KINDS, readLines, topGaps } from './lines';
import { audioPrompts } from './audio-prompt';
import { NATIVE } from '../src/mods/things';
import { facts, itemsOf, LIMITS, plainShape } from './lore';
import { wants } from './image-wants';

const [kind, ...rest] = process.argv.slice(2);
const STYLE = `文风：
- 中文，白描，具体的动作和物件多于议论。不写结论，不替读者感动。
- 不用「他」「她」，用 {me}、{other}、「对方」，或省去主语。任何人物都不暗示性别。
- 不用英文、箭头、圆点、破折号，标点一律全角。不用现代词汇。
- 不提真实作品里的人名、地名、招式。`;

/** 条件里怎样指名招式、异兽、遗迹与文物，以及全部可用的编号。 */
function thingWords(): string {
  const list = (of: 'techniques' | 'creatures' | 'ruins' | 'realms' | 'artifacts' | 'blueprints' | 'knowledge' | 'provinces' | 'clans' | 'pacts' | 'paths'): string => itemsOf(of).map((item) => `${item.id} ${item.name}`).join('、');
  return `  也可以指名一样东西：{"knows_technique":{"technique":"t05"}} 会这一招；{"near_creature":{"creature":"x1"}} 这只异兽此刻就在同一省；{"pact_with":{"creature":"x1"}} 与它有约；{"creature_alive":{"creature":"x1"}} 它还活着；{"near_ruin":{"ruin":"u1"}} 这处遗迹就在同一省；{"ruin_status":{"ruin":"u1","status":"open"}} 遗迹的状况，sealed 还封着、open 已经打开、depleted 已经搜空、collapsed 已经坍塌；{"owns_artifact":{"artifact":"a1"}} 持有这件文物；{"near_institution":{"institution":"academy"}} 同一省里有这种机构；{"has_pact":{"pact":"beast_bond"}} 立有这种契约；{"has_path":{"path":"spirit"}} 因这条路觉醒；{"knowledge_known":{"knowledge":"k05"}} 世上有人懂得这项学问。
  文字里提到某只异兽、某处遗迹、某一招、某件文物或某种机构，就必须用条件限定。编号带连字符的异兽、秘境、制度、学问、省份、家族、契约与觉醒之路不是每个世界都有，没有的世界里条件永远不成立。
  - 招式：${list('techniques')}
  - 异兽：${list('creatures')}
  - 遗迹：${list('ruins')}
  - 灵界：${list('realms')}
  - 文物：${list('artifacts')}
  - 机构：${list('blueprints')}
  - 学问：${list('knowledge')}
  - 契约：${list('pacts')}
  - 觉醒之路：${list('paths')}`;
}

/** 后果里能给的招式、文物与消息。 */
const giftWords = (where: string): string => `  还可以给实在的东西，只能写在 ${where}里：learn 学会一招，写招式编号，不论本领够不够、是不是别家的秘传；artifact 得到一件文物，写文物编号；news 对方说起一处遗迹的状况，写遗迹编号，须有对方。已经会了、已经有主、世界里没有的，就不会遇到。文物每个世界只有一件，要给得郑重。至少留一个不给这些的选项。`;

function life(): string {
  const count = Number(rest[0]) || 5;
  const theme = rest.slice(1).join(' ');
  const example = readFileSync('content/life/roadside.json', 'utf8').trim();
  return `你在为一个忍者人生模拟游戏写「人生事件」：角色遇到一件要自己拿主意的事，选一个做法，有些选择多年后会有回响。
请写 ${count} 件${theme === '' ? '，题材尽量各不相同' : `，围绕：${theme}`}。只输出一个 JSON 数组，每件事是数组里的一个对象，不要任何解释。

好事件的标准：
- 没有明显的正确答案。每个选项都得到一些、失去一些，好的选项之间难以取舍。
- 三个选项，偶尔四个。选项之间是不同的活法，不是同一件事的程度深浅。
- 至少一个选项有回响，写出当年那一念之差带来的、让人意外但说得通的后果。
- 至少一个选项不耗能量（energy）、不涉及钱币（coins）、不守丧（mourn）。

${STYLE}

字段：
- id：小写英文与连字符，全篇唯一，存盘后不能再改。选项的 id 在这件事里唯一。
- title 不超过 8 个字；body 对着玩家说话，60 字以内；label 是按钮上的字，12 字以内，不以句号结尾。
- body 里用「你」称呼玩家；past 和回响里用 {me}。有牵涉的人时，body、label、past、text 都可以用 {other}。
- 选项与正文要合得上：正文说米缸见底，就不能有卖余粮的选项。选项写的事要能在当下做完，不要写「又过了两年」。
- 不要写正文没有交代的身份和处境，例如官府、郡县、农田；这里的地方由各定居点的主事掌管。
- past 用第三人称写进编年史，必须含 {me}，以句号结尾。
- kind：stage 到了年纪就可能遇到；moment 由某个时机引出，须写 on；chain 只由别的回响用 next 引出。
- on（只用于 moment，全都是事情已经发生之后）：
${Object.entries(OCCASIONS).map(([id, item]) => `  - ${id}：${item.label}${item.other === null ? '' : `，{other} 是${item.other}`}${id === 'creature_slain' ? '（旁人几乎不会遇到，多半是玩家）' : ''}`).join('\n')}
- of（可不写）：只在说的是这一个时引出，写编号，编号见 when。例如 "on":"technique_learned","of":"t05" 是学会这一招的时候。只能与这些时机合用：${Object.keys(OCCASION_OF).join('、')}。
  这些时机引出的事，body、label、past 和回响里可以用 {thing}，游戏里会换成当时的那一招、那只异兽、那处遗迹、那处灵界或那件文物的名字；由它的 next 引出的 chain 也可以用。不写 of 时用 {thing} 说出是哪一样，不要写死名字，文字要对每一样都说得通；title 里不能用。
- from、to：年龄范围，单位是月（18 岁是 216，一般成年事件从 216 起；to 为 9999 表示不限）。stage 的 from 至少 84。
- every：null 是一生一次，多数事件用它；否则是至少相隔几个月可再遇到，不要小于 120。kind 为 moment 的可以写小些。every 与 cast 两个字段必须写出，不能省略。
- cast（只用于 stage，其余写 null）：牵涉谁，正文里用 {other}。null 是只关自己。
${CASTS.map((id) => `  - ${id}：${CAST_NAMES[id]}`).join('\n')}
- when（可不写）：额外条件，例如 {"in_province":{"province":"p4"}}、{"season":{"from":12,"to":2}}、{"renown":{"op":"gte","value":200}}、{"coins":{"op":"gte","value":5}}、{"holds_office":{}}、{"has_partner":{}}、{"has_child":{}}、{"at_war":{}}、{"stress":{"op":"gte","value":600}}；用 all、any、not 组合，如 {"all":[…,…]}。
  省份：${itemsOf('provinces').map((item) => `${item.id} ${item.name}`).join('、')}。家族：${itemsOf('clans').map((item) => `${item.id} ${item.name}`).join('、')}（用 {"in_clan":{"clan":"c1"}}）。
${thingWords()}
- chance（可不写）：条件都合适时真正遇到的万分比。
- dead：只有 on 为 bereaved 时写 true。
- lean：旁人的性情越合越可能选它，-1600 到 1600。性情：${Object.entries(AXIS).map(([id, [low, high]]) => `${id}（正为${high}，负为${low}）`).join('、')}。
- effects：直接后果，每个选项至少一种。常用幅度：renown 名声 ±10 到 ±60；stress 压力 ±40 到 ±200（负为减轻）；energy 耗费 100 到 300；hurt 受伤 40 到 200；temper 性情变化 ±100 到 ±400；theirs 对方对我、mine 我对对方，各项（trust 信任、affection 好感、obligation 亏欠、rivalry 怨怼、fear 畏惧）±300 到 ±2000；coins {"with":"other" 或 "town","pay":1 到 3，负为得到}；xp {"skill":"best","amount":30 到 120}；teach 对方长本事 40 到 120；care 对方康复 100 到 300。
  只关自己的事不能用 theirs、mine、teach、care，也不能写 {other}。
${giftWords('选项的 effects ')}
- echo（可不写）：{"after":至少过几个月,"spread":最多再晚几个月,"text":"第三人称一句话","effects":{…}}；after 一般 24 到 180。
  可加 "aside":true 表示与当初那个人无关；"alone":{"text":…,"effects":…} 是对方已故时改用的一段；"legacy":"…" 是自己先去世时由继承人遇到的文字，须用 {me} 指继承人、{from} 指先人。
  "next":"另一件 chain 事件的 id" 则引出下一件事，此时 text 写空字符串。

已有的标题，不要重复或雷同：${LIFE.map((item) => item.title).join('、')}。
已有的 id，不要重复：${LIFE.map((item) => item.id).join(' ')}。

一个合格的例子：
${example}

完整的格式定义（JSON Schema）：
${JSON.stringify(z.toJSONSchema(z.array(builtinLife), { io: 'input', unrepresentable: 'any' }))}`;
}

function errands(): string {
  const count = Number(rest[0]) || 4;
  const theme = rest.slice(1).join(' ');
  return `你在为一个忍者人生模拟游戏写「差事」：各地出钱请人办的事，列在合约页上，玩家和旁人都可以接。接下以后走到办事的地方，忙一到四个月，一次见分晓：办成，或者办砸。
请写 ${count} 件${theme === '' ? '，题材尽量各不相同' : `，围绕：${theme}`}。只输出一个 JSON 数组，每件差事是数组里的一个对象，不要任何解释。

好差事的标准：
- 是一件具体的手艺活、体力活或麻烦事，说得出要动手做什么。
- 不与游戏已有的合约重复：送信、运送、巡逻、护送、寻人、调解、追捕、潜入。
- 本领、难处、办砸的样子合得上：修屋顶办砸是漏雨，不是中毒。
- 三种毛病不要犯：不给人物起名字；不写官府、郡县；不写谁死了、哪里打仗，除非 when 里写了 at_war。

${STYLE.replace('用 {me}、{other}、「对方」，或省去主语', '用 {me}，写「那个人」「对方」，或省去主语')}
- 数字用汉字写。

字段（除 renown 与 when 外都要写）：
- id：小写英文与连字符，存盘后不能再改。
- title：这种合约的叫法，两到四个字，动词开头，如「修桥」。会接在「开始」「忙着」后面，也会写成「修桥合约」。不写标点。
- task：要做什么，十到二十五个字，显示在发布的地方后面，如「渡津町：把渡津那座塌了半边的木桥修好」。不以句号结尾。可以用 {place} 办事的省、{town} 发布的地方。
- why：两到四句，说明为什么要托人去办，每份合约显示一句。写一个旁人看得见的细节，不写「你」「我」，不重复 task，也不预告结果。各十到四十字，以句号结尾。
- where：home 在本地；near 在一到三个月路程的别省，由程序挑，文字里不要写死那里的地形；也可以写省份编号，带连字符的不是每个世界都有：${NATIVE.provinces.map((item) => `${item.id} ${item.name}（${item.terrain}）`).join('、')}。
  拿不准就写 home。不是 home 的，task 必须用 {place} 写明去哪里，而且要是非出门不可的事：去采、去取、去请教、去修两地之间的路，最后的好处回到 {town}。在 {town} 就能做的事（补屋顶、织网、打井）都写 home。
- skill：用哪一种本领。medicine 医术、craft 工艺、administration 行政、scholarship 学问、ninjutsu 忍术、taijutsu 体术、genjutsu 幻术、combat 三种武艺合计；null 是谁都能办。
- need：接下它至少要有的经验。0 是谁都行，40 到 100 是学过一阵，200 到 400 是熟手，600 以上很少有人接得了。skill 为 null 时写 0。
- renown（可不写）：至少要有的名声，-50 是名声不能太差，50 是要有好名声。
- odds：刚够格的人办成的万分比，一般 5000 到 8000。本领越高越有把握。
- months：1 到 4，到了地方要忙几个月。
- reward：1 到 8 枚钱币，一般一个月一两枚，要本领或有危险的多些。
- when（可不写）：发布时的条件，可用 season（"spring"、"summer"、"autumn"、"winter"）、province（发布的地方在哪个省）、food（"short" 发布的地方缺粮，"plenty" 不缺）、at_war（true 正在打仗）、creature（这只异兽此刻就在办事的省：${itemsOf('creatures').map((item) => `${item.id} ${item.name}`).join('、')}）。差事不会伤到或赶走异兽，办成也只写躲开、引开、看清。文字里写到季节、缺粮、打仗、某只异兽，就必须在这里写明。
- done、failed：办成与办砸，各写 {"text":"…","effects":{…}}。
  - text：第三人称一句话，写进编年史，必须含 {me}，以句号结尾。写看得见的结果，不写心情。
  - effects 可用：xp 所用本领的长进，10 到 80（skill 为 null 时不能写）；renown 名声，-20 到 20，办成一般是 5 到 15；stress 压力，-60 到 120；hurt 受伤，40 到 200；food、materials 发布的地方粮食、材料的增减，-6 到 6。没有就写 {}。
  - 文字里写了受伤就要有 hurt，写了少了粮食就要有 food。办砸已经会另外失去一些名声，failed 里不必再写很多。

已有的叫法，不要重复或雷同：${ERRANDS.map((item) => item.title).join('、')}。
已有的 id，不要重复：${ERRANDS.map((item) => item.id).join(' ')}。

一个合格的例子：
${readFileSync('content/errands/mend-bridge.json', 'utf8').trim()}

完整的格式定义（JSON Schema）：
${JSON.stringify(z.toJSONSchema(z.array(errandSchema), { io: 'input', unrepresentable: 'any' }))}`;
}

function reviewErrands(ids: readonly string[]): string {
  const locked = new Set((JSON.parse(readFileSync('content/errands.lock.json', 'utf8')) as { id: string }[]).map((item) => item.id));
  const defs = ERRANDS.filter((item) => (ids.length > 0 ? ids.includes(item.id) : !locked.has(item.id)));
  if (defs.length === 0) return '';
  return `你是一位严格的编辑。下面是一个忍者人生模拟游戏里的「差事」：各地出钱请人办的事，办成或办砸各有一句结果。请逐件挑毛病，不要改写全文。

逐件检查：
1. title、task、why、办成、办砸说的是不是同一件事？
2. 所用的本领（skill）与这件事合不合？
3. 文字与 effects 合不合？写了受伤却没有 hurt，写了少了粮食却没有 food，都算不合。
4. 有没有写到 when 里没有保证的事，例如季节、缺粮、打仗？where 为 near 时，有没有写死那里的地形？
5. why 有没有把任务或结果又说了一遍？互相之间有没有矛盾？
6. where 不是 home 的，是不是真的非去别处不可？材料与东西对不对得上，例如草屋顶不会用瓦？
7. 文字是否空泛、说教？

每条意见写一行：编号、位置、问题、怎样改。没有问题的写「编号：可以」。

${JSON.stringify(defs, null, 1)}`;
}

function stories(): string {
  const count = Number(rest[0]) || 2;
  const theme = rest.slice(1).join(' ');
  return `你在为一个忍者人生模拟游戏写「连环故事」：玩家扮演的角色遇上一段分好几步的故事，中间要选择、赶路、等待、受考验，走向不同的结局。
请写 ${count} 个${theme === '' ? '，题材和结构尽量各不相同' : `，围绕：${theme}`}。只输出一个 JSON 数组，每个故事是数组里的一个对象，不要任何解释。

好故事的标准：
- 从一件具体的小东西或一次敲门开始，不从大事开始。一个故事只讲一件事。
- 6 到 14 步，3 到 6 个结局。没有明显正确的结局，坏结局也要有余味。
- 至少有一次选择，它的后果过一段时间（wait）才找回来，而且让人意外又说得通。
- 不要每步都是 choice。travel、test、wait、fight 里至少用上两种。
- 不同的路可以汇到同一步，但汇合后的文字必须对每条来路都说得通。写完后逐条路读一遍。

${STYLE.replace('{other}', '{friend} 之类的人物名')}

一个故事的字段：
- id：小写英文与连字符，全篇唯一，存盘后不能再改。title 不超过 8 个字。
- opening：{"from":最小月龄,"to":最大月龄,"chance":每个月开始的万分比,"when":条件}。18 岁是 216，60 岁是 720。chance 一般 200 到 400。when 可不写，例如 {"season":{"from":12,"to":2}}、{"has_child":{}}、{"renown":{"op":"gte","value":100}}、{"not":{"in_province":{"province":"p4"}}}；用 all、any、not 组合。
${thingWords()}
  when 只在故事开始时看一次，后来异兽走了、遗迹塌了，故事照常往下走，文字不要写死它们还在。
- roles：故事里的人物，零到三个，例如 {"friend":{"cast":"friend","gone":"某一步"}}。名字只用小写英文字母，文字里写成 {friend}。人物从玩家身边选，选定后不变。gone 是此人中途去世时转去的一步，可不写，那样故事就不了了之。
  cast 只能是：${CASTS.map((id) => `${id}（${CAST_NAMES[id]}）`).join('、')}。
  少见的身份（enemy、master、pupil、fallen）不要再配苛刻的 when，否则几乎没有人能遇到。
- heir（可不写）：true 表示玩家去世后由继承人接着经历；这时 text 里不要写「你当年」。
- first：第一步的编号。steps：全部步骤，编号自己取，用小写英文。

步骤的种类（kind）：
- choice：{"kind":"choice","text":…,"options":[{"id":…,"label":按钮文字,"past":…,"effects":{…},"next":…}]}，2 到 4 个选项，至少一个不耗能量、不涉及钱币。
- travel：{"kind":"travel","text":…,"to":…,"arrive":去向}。to 是省份编号、"near"（随机相邻一省）、"any"（随机一省）或 "{friend}"（此人所在之处）。text 里可用 {place} 指要去的地方，之后的步骤也可以。
  省份：${BASE.provinces.map((item) => `${item.id} ${item.name}`).join('、')}。
- wait：{"kind":"wait","text":…,"months":几个月,"then":去向}。
- test：{"kind":"test","text":…,"label":按钮文字,"use":…,"hard":"easy"、"fair" 或 "hard","pass":去向,"fail":去向}。use 是技能 ninjutsu 忍术、taijutsu 体术、genjutsu 幻术、medicine 医术、craft 工艺、administration 行政、scholarship 学问，或属性 str 力量、agi 敏捷、foc 专注。普通成年人的把握：easy 七成以上，fair 六成上下，hard 四成上下，专精此道的人再高一两成。
- fight：{"kind":"fight","text":…,"role":人物名,"mode":"sparring" 或 "hostile","win":去向,"lose":去向,"draw":去向}。draw 可不写。人物必须是成年人。hostile 可能让对方死去，win 的文字不要写明对方生死。
- end：{"kind":"end","title":结局名,"text":…,"effects":{…},"epilogue":此后如何}。text 会单独写进人物小传，没读过故事的人也要看得懂，必须含 {me}。epilogue 可不写。
去向是 {"past":…,"effects":{…},"next":下一步}。
除 wait 与 end 外，每一步可加 "months"（最多等几个月）和 "late"（过期后的去向）。不写 late，过期就不了了之。

文字：
- text 对着玩家说话，用「你」，80 字以内，写眼前看见的和听见的。只有 end 的 text 用第三人称。
- label 是按钮上的字，12 字以内，不以句号结尾。
- past 用第三人称写进编年史，一句话，用 {me} 写明是谁，以句号结尾。
- 故事里没有固定身份的配角（老人、孩子、债主）可以直接写，不必放进 roles，但只写身份，不要起名字（不写「老陈」「阿福」）。要紧的人放进 roles，并在选项、past 和结局里用 {人物名} 提到，不要放了却不写。
- 不要替玩家编过去：玩家没有做过的事，不能写成「你当年打的结」「你欠下的米」。旧事只能是别人的，或故事里前面真的发生过的。
- 只有 to 写明省份的 travel 之后，或 opening 限定了省份时，才能写出地名；其余地方用 {place} 或「镇上」「渡口」。
- 选项的 id 不能用 arrive、then、pass、fail、win、lose、draw、late，这些另有用处。不同步骤的选项 id 可以相同。

effects（可不写）：renown 名声 ±10 到 ±60；stress 压力 ±40 到 ±200（负为减轻）；energy 耗费 100 到 300；hurt 受伤 40 到 200；heal 恢复；temper 性情，如 {"empathy":200}，可用 ${Object.entries(AXIS).map(([id, [low, high]]) => `${id}（正为${high}，负为${low}）`).join('、')}；theirs 对方对我、mine 我对对方，各项（trust 信任、affection 好感、obligation 亏欠、rivalry 怨怼、fear 畏惧）±300 到 ±2000；coins {"with":"other" 或 "town","pay":1 到 5，负为得到}；xp {"skill":"best","amount":30 到 120}。
${giftWords('choice 的选项')}
有两个以上人物时，凡是影响对方的后果，都要在同一层用 "with":"人物名" 写明是谁。

已有的标题，不要重复或雷同：${STORIES.map((item) => item.title).join('、')}。
已有的 id，不要重复：${STORIES.map((item) => item.id).join(' ')}。

一个合格的例子：
${readFileSync('content/stories/late-letter.json', 'utf8').trim()}

完整的格式定义（JSON Schema）：
${JSON.stringify(z.toJSONSchema(z.array(storySchema), { io: 'input', unrepresentable: 'any' }))}`;
}

/** 少于三句的用处算单薄。 */
const THIN = 3;
/** 选出这次要写的用处：开头相符的，加 --thin 只留单薄的，加 2/4 取四份中的第二份。 */
export function pickPhrases(args: readonly string[]): PhraseKey[] {
  const part = args.find((item) => /^\d+\/\d+$/.test(item));
  const start = args.find((item) => item !== part && item !== '--thin') ?? '';
  const keys = (Object.keys(PHRASES) as PhraseKey[]).filter((key) => key.startsWith(start) && (!args.includes('--thin') || PHRASE_DATA[key].length < THIN));
  if (part === undefined) return keys;
  const [index, total] = part.split('/').map(Number);
  if (index < 1 || index > total) throw new Error(`「${part}」要写成 1/${total} 至 ${total}/${total}`);
  return keys.slice(Math.floor(((index - 1) * keys.length) / total), Math.floor((index * keys.length) / total));
}

export function phrases(keys: readonly PhraseKey[]): string {
  return `你在为一个忍者人生模拟游戏写编年史和人物小传里的句子。同一件事会反复发生，需要多种说法。
请为下面每个用处各写 5 句新的说法，不要重复已有的句子。只输出一个 JSON 对象，键是用处，值是句子数组，不要任何解释。

${STYLE}
- 每句 30 字以内。说法不同，事实相同。这些句子会和游戏记录放在一起，写进记录里没有的事就会自相矛盾：
  - 不要编造季节、天气、时辰、地点、兵器、伤处，也不要写有谁在场、牢房之类的陈设、为什么会这样。
  - 不要预告以后的事，例如「从此再不分开」。
- 花括号里的槽位由程序填入，每句都要用上列出的全部槽位，也只能用这些。程序可能填进长短不同的名字。
- 槽位的值已经带着单位（如 3 枚钱币、72 岁），后面不要再写单位。数字与汉字之间的空格由程序补，不必自己写。
- 槽位两边可以加引号「」。
- 标「以 {me} 开头」的必须以 {me} 开头。
- 标「半句」的由程序接进更长的句子，结尾不带标点。没有标「半句」的都是完整的一句，以句号结尾。

用处：
${keys.map((key) => {
    const spec: PhraseSpec = PHRASES[key];
    const samples = Object.entries(samplesOf(key)).map(([slot, value]) => `{${slot}} 如「${value}」`).join('，') || '无';
    const form = spec.form === 'subject' ? '以 {me} 开头。' : spec.form === 'clause' ? '半句。' : '';
    return `- ${key}：${spec.note}。${form}槽位：${samples}。已有：\n${PHRASE_DATA[key].map((line) => `  - ${line}${spec.slots.length === 0 ? '' : `（读作：${readSample(key, line)}）`}`).join('\n')}`;
  }).join('\n')}`;
}

function lore(): string {
  const count = Number(rest[0]) || 5;
  const wanted = rest.slice(1).join(' ');
  const kinds = (Object.keys(KINDS) as Kind[]).filter((item) => wanted === '' || KINDS[item] === wanted || item === wanted);
  const free = wanted === '' || wanted === '风俗';
  if (kinds.length === 0 && !free) throw new Error(`没有「${wanted}」这一类，可用的是 ${GROUPS.join('、')}，或 ${Object.keys(KINDS).join('、')}`);
  const missing = kinds.flatMap((of) => itemsOf(of).filter((item) => !LORE_DATA.some((entry) => entry.about === `${of}:${item.id}`)).map((item) => `- about "${of}:${item.id}"，id "${of}-${item.id}"，group "${KINDS[of]}"：${facts(of, item.id)}`));
  const shape = (value: unknown): string => {
    if (!plainShape(value)) return `对象，${Object.entries(value as object).map(([key, item]) => `${key}：${shape(item)}`).join('；')}`;
    return 'ref' in value ? `${value.ref} 的编号` : 'words' in value ? value.words.join('、') : `${value.from} 到 ${value.to} 的整数`;
  };
  const names = [...Object.keys(KINDS) as Kind[]].map((of) => `  - ${of}：${itemsOf(of).map((item) => `${item.id} ${item.name}`).join('、')}`).join('\n');
  const examples = LORE_DATA.filter((entry) => ['provinces-p4', 'topic-sashiko'].includes(entry.id));
  return `你在为一个忍者人生模拟游戏写「风物志」：玩家随时可以翻看的百科，每篇分几段，玩家去过、做过、见过，才会解开后面的段落。
请写 ${count} 篇${wanted === '' ? '' : `，都属于：${wanted}`}。只输出一个 JSON 数组，每篇是数组里的一个对象，不要任何解释。

好条目的标准：
- 第一段是人人都听说过的，不写 known。后面每段都要多走一步才知道，并且值得那一步：是住过的人、内行、亲历者才说得出的细节，不是把前一段换句话再说一遍。
- 解锁的条件与那一段的内容相称：住满一年才知道冬天怎么过，做到二级医师才知道药怎么配。
- 写具体的东西：一件器物、一句当地的话、一个规矩和它的来历。少写形容词，不写「神秘」「古老」「传说中」这类空话。
- 段与段的说法可以不一致，后面的可以推翻前面的传闻，但要让人看得出是更可靠的说法。
- 不能违背下面列出的事实。规则没有写到的效果不要编，例如「学会后威力加倍」「在此地修行更快」。不写具体的在世人物，不写会随世界变化的事，例如谁在位、哪里在打仗、遗迹开没开。

${STYLE.replace('用 {me}、{other}、「对方」，或省去主语', '写「当地人」「老匠人」「外乡人」，或省去主语')}
- 不能用花括号。

字段：
- id、about、group：照下面待写的清单抄。${free ? '写清单以外的题目（历法、婚俗、饮食、行话之类）时，about 写 null，id 以 topic- 开头，后面是小写英文，group 一般是「风俗」。' : ''}
- title：${LIMITS.title.join(' 到 ')} 个字，不要与已有的重复。写地方、招式、文物时就用它的名字，也可以加几个字。
- parts：${LIMITS.parts.join(' 到 ')} 段，一般 3 到 4 段。每段 {"text":"…","known":…}。text ${LIMITS.text.join(' 到 ')} 个字，以句号等结尾，不换行。
- known：怎样才读得到这一段。不写就是人人都知道，每篇至少有一段不写。只能用下面这些，每个条件是只有一项的对象：
${Object.entries(WORDS).map(([word, spec]) => `  - ${JSON.stringify({ [word]: spec.example })}：${spec.note}（${shape(spec.shape)}）`).join('\n')}
  两个以上条件满足一个就行，写 {"any":[…,…]}；都要满足，写 {"all":[…,…]}。里面不能再套。
  不要给人出难题：灵界、文物、杀死异兽都很少见，每篇至多一段用它们。

编号一览：
${names}

已有的标题：${LORE_DATA.map((entry) => entry.title).join('、') || '无'}。
${missing.length === 0 ? '' : `
待写的清单，从里面挑${free ? '，也可以自拟题目' : ''}。冒号后面是不能违背的事实：
${missing.join('\n')}
`}
合格的例子：
${JSON.stringify(examples)}`;
}

/** 把检查出的错误和原稿一起交还给模型。 */
function fix(): string {
  const { stdout, stderr } = spawnSync(process.execPath, ['--import', 'tsx', 'tools/content.ts', '--check'], { encoding: 'utf8' });
  const found = new Map<string, string[]>();
  for (const line of `${stdout}\n${stderr}`.split('\n')) {
    const match = /^(?:错误|提醒) (content\/\S+\.json)(?: 的 )?(.*)$/.exec(line);
    if (match !== null) found.set(match[1], [...(found.get(match[1]) ?? []), match[2].replace(/^：/, '')]);
  }
  if (found.size === 0) return '';
  return `下面的 JSON 文件没有通过检查。请逐条改正，其余内容保持不变，编号不要改。
${found.size === 1 ? '只输出改好的 JSON' : '把改好的几份放进一个 JSON 数组输出'}，不要任何解释。

${STYLE}

${[...found].map(([file, lines]) => `文件 ${file}
要改的地方：
${lines.map((line) => `- ${line}`).join('\n')}
原稿：
${file.startsWith('content/phrases/') ? '只需输出有问题的几句，格式是 {"用处": ["改好的句子"]}。' : readFileSync(file, 'utf8').trim()}`).join('\n\n')}`;
}

/** 请另一个模型挑毛病：格式检查看不出的情理问题。 */
function review(): string {
  const locked = new Set((JSON.parse(readFileSync('content/life.lock.json', 'utf8')) as { id: string }[]).map((item) => item.id));
  const events = LIFE.filter((item) => (rest.length > 0 ? rest.includes(item.id) : !locked.has(item.id)));
  if (events.length === 0) return '';
  return `你是一位严格的编辑。下面是一个忍者人生模拟游戏里的「人生事件」：角色遇到一件事，选一个做法，多年后可能有回响。请逐件挑毛病，不要客气，也不要改写全文。

逐件检查：
1. 正文、选项、past 三处说的是不是同一件事？有没有自相矛盾，例如正文说没有粮，选项却卖粮？
2. ${'{other}'} 的身份是否从头到尾说得通？
3. 有没有哪个选项明显最好或明显没人会选？
4. 数值与文字合不合？写了受伤却没有 hurt，写了花钱却没有 coins，都算不合。coins 的 pay 为正是付出，为负是得到。
5. 回响是不是由那一次选择带来的？过了那么多年还说得通吗？对方可能已经离开此地。
6. 有没有写出玩家没有做过的事，或游戏里没有的东西（官府、郡县、农田、现代物品）？
7. 文字是否空泛、说教，或替读者感动？

每条意见写一行：编号、位置、问题、怎样改。没有问题的事件写「编号：可以」。

${JSON.stringify(events, null, 1)}`;
}

/** 每张还缺的图一段提示词，附保存的文件名。 */
function images(): string {
  return wants(rest[0], Number(rest[1]) || undefined).map(({ file, width, height, prompt }) => `文件 ${file}，比例 ${width}:${height}\n${prompt}`).join('\n\n');
}

const EDITOR = '你是一位严格的编辑。请挑毛病，不要客气，也不要改写全文。';
/** 连环故事的审稿：单看一步没有问题，毛病多在几条路汇合的地方。 */
function reviewStories(ids: readonly string[]): string {
  const locked = new Set((JSON.parse(readFileSync('content/stories.lock.json', 'utf8')) as { id: string }[]).map((item) => item.id));
  const stories = STORIES.filter((item) => (ids.length > 0 ? ids.includes(item.id) : !locked.has(item.id)));
  if (stories.length === 0) return '';
  return `${EDITOR}下面是一个忍者人生模拟游戏里的「连环故事」：玩家一步一步经历，步骤用 next 相连，最后走到某个 end。

先把从 first 到每个 end 的路逐条走一遍，再检查：
1. 几条路汇到同一步时，那一步的文字对每条来路都说得通吗？有没有提到某条路上没有发生的事？
2. 人物可能在任何一步去世，随后跳到 roles 里 gone 指的那一步。那一步在每个时刻都说得通吗？
3. 等待、赶路之后，事情隔了几个月，文字还合时宜吗？late 是过期没有理会，写的像不像没有理会？
4. 结局的 text 单独拿出来，没读过故事的人看得懂吗？是不是由前面的选择带来的？
5. 有没有明显正确或没人会选的选项？数值与文字合不合？
6. 有没有游戏里没有的东西（官府、郡县、现代物品），或写死了对方生死、性别的地方？
7. 文字是否空泛、说教，或替读者感动？

每条意见写一行：故事编号、步骤编号、问题、怎样改。没有问题的故事写「编号：可以」。

${JSON.stringify(stories, null, 1)}`;
}

/** 短句的审稿：要紧的是句子配不配得上条件。 */
function reviewLines(of: LineKind, topics: readonly string[]): string {
  const files = readLines(of).filter((item) => topics.length === 0 || topics.some((topic) => item.file.endsWith(`/${topic}.json`)));
  if (files.length === 0) return '';
  const words = Object.entries(LINE_WORDS[of]).map(([word, { note, values }]) => `- ${word}（${note}）：${Object.entries(values).map(([id, text]) => `${id} ${text}`).join('、')}`).join('\n');
  return `${EDITOR}下面是一个忍者人生模拟游戏里随处境而变的短句：${{ talk: '身边的人对玩家说的一句话', scenes: '写玩家这个月身边情景的一两句话', jobs: '写在合约下面，说明为什么要托人去办' }[of]}。条件 when 全部成立时才会出现，除此之外什么都不能假定。

逐句检查：
1. 有没有说到条件里没有保证的事？例如没有写季节却提到下雪，没有写关系却叫师父。
2. 是否配得上条件？去掉条件也照样成立的句子，等于没有写条件。
3. 同一处境每隔几个月就会再出现，读第三遍会不会厌烦？
4. ${{ talk: '像不像此人会说的话？不同性情的人说话有没有分别？', scenes: '有没有写出玩家没有做过的事？', jobs: '与这一种合约合得上吗？有没有把任务、地点、结果又说了一遍？' }[of]}
5. 是否空泛、说教？

条件的含义：
${words}

每条意见写一行：原句、问题、怎样改。都没有问题就写「可以」。

${files.map(({ file, raw }) => `${file}\n${JSON.stringify(raw)}`).join('\n\n')}`;
}

/** 风物志的审稿：最常见的毛病是前后矛盾，和编出游戏里没有的规则。 */
function reviewLore(ids: readonly string[]): string {
  const entries = LORE_DATA.filter((item) => ids.length === 0 || ids.includes(item.id));
  if (entries.length === 0) return '';
  return `你是一位严格的编辑。下面是一个忍者人生模拟游戏里的风物志，每篇分几段，后面的段落要符合 known 的条件才看得到。请逐篇挑毛病，不要客气，也不要改写全文。

逐篇检查：
1. 同一篇的几段有没有互相矛盾？例如一段说采石声从早响到晚，另一段说白天从不下镐。
2. 与下面的基础资料、与别的篇目有没有矛盾？
3. 有没有编出玩家会当真的规则，例如多久会坍塌、怎样才能得手？写成传闻可以，写成事实不行。
4. 每段是否配得上它的条件？住满一年才知道的，应当是外人看不出来的事。
5. 有没有游戏里没有的东西（官府、郡县、现代物品），或真实作品里的名字？
6. 文字是否空泛、说教？几篇之间的写法是否雷同？

每条意见写一行：编号、第几段、问题、怎样改。没有问题的写「编号：可以」。

基础资料：
${[...itemsOf('provinces'), ...itemsOf('clans'), ...itemsOf('ruins'), ...itemsOf('creatures'), ...itemsOf('realms'), ...itemsOf('artifacts'), ...itemsOf('blueprints'), ...itemsOf('knowledge')].map((item) => `- ${item.name}：${item.desc}`).join('\n')}

${JSON.stringify(entries, null, 1)}`;
}

/** 剧本包的说明写在文档里，这里取出来，接上已有的包和自己的点子。 */
function packs(): string {
  const text = /```text\n([\s\S]*?)\n```/.exec(readFileSync('docs/PACKS.md', 'utf8'))?.[1];
  if (text === undefined) throw new Error('docs/PACKS.md 里找不到提示词');
  const idea = rest.join(' ');
  return `${text}${idea === '' ? '由你来想，要与已有的不同。' : idea}
已有的剧本包，不要雷同，编号也不能相同：${PACKS.map(({ manifest }) => `${manifest.id}《${manifest.title}》${manifest.summary}`).join('；')}`;
}

/** 短句：人物说的话，或此时此地。缺口当场推演得出，总是照着现有的句子。 */
function lines(of: LineKind): string {
  const count = Number(rest[0]) || 10;
  const theme = rest.slice(1).join(' ');
  const all = { talk: TALK_DATA, scenes: SCENE_DATA, jobs: JOB_DATA };
  const data = all[of];
  const [min, max] = LINE_KINDS[of].size;
  const gaps = topGaps(of, coverage(all, 30, `prompt-${data.length}`)[of].gaps, 15);
  const literal = (word: string, id: string): string => (id === 'true' || word === 'month' ? id : JSON.stringify(id));
  const talk = of === 'talk';
  const what = {
    talk: '「人物说的话」：玩家打开某个人的资料，而两人正在一处时，此人对玩家说的一句话', scenes: '「此时此地」：玩家打开近况时，用一两句话写出这个月身边的情景',
    jobs: '「委托缘由」：合约列表里，写在每份合约下面的一两句话，说明这件事为什么要托人去办',
  }[of];
  const advice = {
    talk: `- 像真有人在说话：短，具体，有这个人自己的口气。说一件手边的东西、一件小事，不说大道理，不自我介绍。
- 不同性情的人说话不一样：谨慎的先看门闩，冷淡的只说半句，好奇的反问。性情由 when 里的 ambition、caution、loyalty、empathy、curiosity 限定，要与话里的口气相合。
- 不替玩家说话，不写玩家答了什么、做过什么。提到两人的往事，只说小事，不编大事；不许诺会发生什么，不给任务。
- 说话的人和玩家都看不出性别，也不写「大哥」「姑娘」这类称呼。没有写明 age、your_age 时，不要假定年纪。`,
    scenes: `- 写看得见、听得见的东西：一件器物，一个动作，一种声音。一两句就停，不总结，不抒情。
- 不写没有发生的事：不能说谁死了、谁来过、打赢了、收到了信、天降大雨成灾。只写寻常会有的情景。
- 玩家用「你」，也可以完全不提。不替玩家作决定，不写玩家心里怎么想。旁人不写名字，写「守门的人」「几个孩子」。
- 不写 stay，就是平常地待在某处；在路上、被囚、在灵界里都要写明 stay，那时不要写集市、邻居、灶台。`,
    jobs: `- 说一个具体的来由：一件东西，一个旁人看见的细节。读完就明白为什么要花钱请人，又不必知道更多。
- 只说来由，不说任务本身。去哪里、运多少、找谁、酬金和期限，页面上另外写着。
- 货物不是粮食就是材料。没有写 resource，就只说「货」，不说米、粮、木料。
- 不写「你」「我」，不写人名，也不说会有什么结果。这份合约可能没有人接，也可能办砸。
- 不要说死规则里没有的事：不写战乱、饥荒、瘟疫、谁死了，除非那就是这种合约本来的意思。要找的人、要捉的人看不出性别，写「这个人」。`,
  }[of];
  const slotNote = { talk: '{you} 玩家的名字，{me} 说话的人自己的名字，{place} 所在的省', scenes: '{place} 所在的省', jobs: '{town} 发布合约的地方，{place} 它所在的省' }[of];
  const gateNote = {
    talk: '孩童（age 为 "child"）和对玩家有怨的人（relation 为 "enemy"）只说写明了的话，写这些人时一定带上这一项。', scenes: '在路上、被囚、在灵界里只用写明了 stay 的句子。',
    jobs: '每一组都必须写明 kind。',
  }[of];
  const good = (talk
    ? [{ relation: 'partner' }, { relation: 'enemy' }, { age: 'child' }, { mood: 'grieving' }, { caution: 'low' }]
    : of === 'jobs' ? [{ kind: 'escort' }, { kind: 'mediate' }, { kind: 'capture' }]
    : [{ season: 'winter' }, { stay: 'captive' }, { province: 'p6' }, { at_war: true }, { land: 'own_clan' }]).flatMap((when) => data.filter((entry) => JSON.stringify(entry.when) === JSON.stringify(when)));
  return `你在为一个忍者人生模拟游戏写${what}。
请写 ${count} 组${theme === '' ? '，处境各不相同' : `，围绕：${theme}`}。只输出一个 JSON 数组，不要任何解释。每组是 {"when":{条件},"lines":["句子","句子"]}，写两到四句，彼此换着说，不是同一句话的改写。

最要紧的一条：when 里没有写的事，程序不保证。同一句话会在所有满足 when 的时候出现，所以句子里提到的季节、天气、地点、身份、伤病、战事，都要在 when 里写明，否则就不要提。

好句子的标准：
${advice}
- 数字用汉字写。
${STYLE.replace('用 {me}、{other}、「对方」，或省去主语', '写「那个人」「对方」，或省去主语')}

格式：
- 每句 ${min} 到 ${max} 个字，以句号、问号或感叹号结尾，不换行。${talk ? '不写引号，显示时会加上；不写「某某说」。' : ''}
- 可以用的槽位：${slotNote}。不用也行，不要句句都用。
- when 是一层的对象，写几个条件就要同时满足几个，一般写一到三个。取值照抄下面的，每个条件只写一个值，不能写数组。条件写得越多越优先说。
- 可用的条件：
${Object.entries(LINE_WORDS[of]).map(([word, spec]) => `  - ${word}：${spec.note}。${Object.entries(spec.values).map(([id, text]) => `${literal(word, id)} ${text}`).join('；')}`).join('\n')}
- ${gateNote}

最缺的处境，请先从这里挑${theme === '' ? '' : '与主题合得上的'}，when 可以照抄，也可以再加一个条件：
${gaps.map((gap) => `- ${JSON.stringify(gap.when)}（${gap.label}）`).join('\n') || '- 暂时没有'}

已有的句子，不要重复，也不要换几个字再写：
${data.flatMap((entry) => entry.lines).slice(-120).map((line) => `- ${line}`).join('\n')}

合格的例子：
${JSON.stringify(good, null, 1)}`;
}

/** 没有要处理的内容时说明一声，不输出空的说明。 */
function show(text: string, none: string): void {
  if (text === '') console.error(none);
  else console.log(text);
}

if (process.argv[1]?.endsWith('content-prompt.ts')) {
  if (kind === 'fix') show(fix(), '没有要改的地方。');
  else if (kind === 'review' && rest[0] === 'lore') show(reviewLore(rest.slice(1)), '没有这些条目。');
  else if (kind === 'review' && isAddKind(rest[0])) show(reviewBrief(rest[0], rest.slice(1)), '没有还没发布的。写上编号可以审已经发布的。');
  else if (kind === 'review' && rest[0] === 'errands') show(reviewErrands(rest.slice(1)), '没有还没发布的差事。写上编号可以审已经发布的。');
  else if (kind === 'review' && rest[0] === 'stories') show(reviewStories(rest.slice(1)), '没有还没发布的故事。写上编号可以审已经发布的。');
  else if (kind === 'review' && (rest[0] === 'talk' || rest[0] === 'scenes' || rest[0] === 'jobs')) show(reviewLines(rest[0], rest.slice(1)), '没有这个话题。');
  else if (kind === 'review') show(review(), '没有还没发布的人生事件。写上编号可以审已经发布的。');
  else if (kind === 'images') show(images(), '不缺图。');
  else if (kind === 'audio') show(audioPrompts(), '不缺声音文件。');
  else if (kind === 'packs') console.log(packs());
  else if (kind === 'talk' || kind === 'scenes' || kind === 'jobs') console.log(lines(kind));
  else if (kind === 'life') console.log(life());
  else if (kind === 'stories') console.log(stories());
  else if (kind === 'errands') console.log(errands());
  else if (isAddKind(kind)) console.log(brief(kind, Number(rest[0]) || 4, rest.slice(1).join(' '), STYLE.replace('用 {me}、{other}、「对方」，或省去主语', '写「那个人」「对手」，或省去主语')));
  else if (kind === 'lore') console.log(lore());
  else if (kind === 'phrases') {
    const keys = pickPhrases(rest);
    show(keys.length === 0 ? '' : phrases(keys), '没有符合的用处。');
    // 便宜的模型一次写太多会偷懒或漏项。
    if (keys.length > 40) console.error(`这次有 ${keys.length} 个用处，建议分份，例如在后面加 1/${Math.ceil(keys.length / 25)}。`);
  } else {
    console.error('用法：npm run -s content:prompt -- life [件数] [主题]，或 stories [件数] [主题]，或 errands、techniques、creatures、sites、institutions、knowledge、places、clans、pacts、paths [件数] [主题]，或 lore [件数] [类别，如 地理]，或 phrases [用处开头，如 story] [第几份/共几份，如 2/4] [--thin]，或 packs [点子]，或 talk [组数] [主题]，或 scenes [组数] [主题]，或 jobs [组数] [主题]，或 images [种类] [人物套数]，或 audio，或 fix（改稿），或 review [stories、errands、techniques、creatures、sites、lore、talk、scenes、jobs] [编号或话题…]（审稿）');
    process.exitCode = 1;
  }
}
