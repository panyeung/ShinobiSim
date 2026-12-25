// 生成可以直接贴给任何模型的写作说明：npm run content:prompt -- life [件数] [主题]，或 stories [件数] [主题]，或 phrases [用处开头]
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { BASE } from '../src/engine/content';
import { CASTS, LIFE, OCCASIONS } from '../src/engine/life';
import { STORIES } from '../src/engine/story';
import { builtinLife } from '../src/mods/life';
import { storySchema } from '../src/mods/story';
import { PHRASE_DATA } from '../src/content/phrases';
import { PHRASES, type PhraseKey } from '../src/ui/phrases';
import { CAST_NAMES } from '../src/ui/life-names';
import { AXIS } from '../src/ui/text';

const [kind, ...rest] = process.argv.slice(2);
const STYLE = `文风：
- 中文，白描，具体的动作和物件多于议论。不写结论，不替读者感动。
- 不用「他」「她」，用 {me}、{other}、「对方」，或省去主语。任何人物都不暗示性别。
- 不用英文、箭头、圆点、破折号，标点一律全角。不用现代词汇。
- 不提真实作品里的人名、地名、招式。`;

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
${Object.entries(OCCASIONS).map(([id, item]) => `  - ${id}：${item.label}${item.other === null ? '' : `，{other} 是${item.other}`}`).join('\n')}
- from、to：年龄范围，单位是月（18 岁是 216，一般成年事件从 216 起；to 为 9999 表示不限）。stage 的 from 至少 84。
- every：null 是一生一次，多数事件用它；否则是至少相隔几个月可再遇到，不要小于 120。kind 为 moment 的可以写小些。every 与 cast 两个字段必须写出，不能省略。
- cast（只用于 stage，其余写 null）：牵涉谁，正文里用 {other}。null 是只关自己。
${CASTS.map((id) => `  - ${id}：${CAST_NAMES[id]}`).join('\n')}
- when（可不写）：额外条件，例如 {"in_province":{"province":"p4"}}、{"season":{"from":12,"to":2}}、{"renown":{"op":"gte","value":200}}、{"coins":{"op":"gte","value":5}}、{"holds_office":{}}、{"has_partner":{}}、{"has_child":{}}、{"at_war":{}}、{"stress":{"op":"gte","value":600}}；用 all、any、not 组合，如 {"all":[…,…]}。
  省份：${BASE.provinces.map((item) => `${item.id} ${item.name}`).join('、')}。家族：${BASE.clans.map((item) => `${item.id} ${item.name}`).join('、')}（用 {"in_clan":{"clan":"c1"}}）。
- chance（可不写）：条件都合适时真正遇到的万分比。
- dead：只有 on 为 bereaved 时写 true。
- lean：旁人的性情越合越可能选它，-1600 到 1600。性情：${Object.entries(AXIS).map(([id, [low, high]]) => `${id}（正为${high}，负为${low}）`).join('、')}。
- effects：直接后果，每个选项至少一种。常用幅度：renown 名声 ±10 到 ±60；stress 压力 ±40 到 ±200（负为减轻）；energy 耗费 100 到 300；hurt 受伤 40 到 200；temper 性情变化 ±100 到 ±400；theirs 对方对我、mine 我对对方，各项（trust 信任、affection 好感、obligation 亏欠、rivalry 怨怼、fear 畏惧）±300 到 ±2000；coins {"with":"other" 或 "town","pay":1 到 3，负为得到}；xp {"skill":"best","amount":30 到 120}；teach 对方长本事 40 到 120；care 对方康复 100 到 300。
  只关自己的事不能用 theirs、mine、teach、care，也不能写 {other}。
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
- roles：故事里的人物，零到三个，例如 {"friend":{"cast":"friend","gone":"某一步"}}。名字只用小写英文字母，文字里写成 {friend}。人物从玩家身边选，选定后不变。gone 是此人中途去世时转去的一步，可不写，那样故事就不了了之。
  cast 只能是：${CASTS.map((id) => `${id}（${CAST_NAMES[id]}）`).join('、')}。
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
- 故事里没有固定身份的配角（老人、孩子、债主）可以直接写，不必放进 roles。

effects（可不写）：renown 名声 ±10 到 ±60；stress 压力 ±40 到 ±200（负为减轻）；energy 耗费 100 到 300；hurt 受伤 40 到 200；heal 恢复；temper 性情，如 {"empathy":200}，可用 ${Object.entries(AXIS).map(([id, [low, high]]) => `${id}（正为${high}，负为${low}）`).join('、')}；theirs 对方对我、mine 我对对方，各项（trust 信任、affection 好感、obligation 亏欠、rivalry 怨怼、fear 畏惧）±300 到 ±2000；coins {"with":"other" 或 "town","pay":1 到 5，负为得到}；xp {"skill":"best","amount":30 到 120}。
有两个以上人物时，凡是影响对方的后果，都要在同一层用 "with":"人物名" 写明是谁。

已有的标题，不要重复或雷同：${STORIES.map((item) => item.title).join('、')}。
已有的 id，不要重复：${STORIES.map((item) => item.id).join(' ')}。

一个合格的例子：
${readFileSync('content/stories/late-letter.json', 'utf8').trim()}

完整的格式定义（JSON Schema）：
${JSON.stringify(z.toJSONSchema(z.array(storySchema), { io: 'input', unrepresentable: 'any' }))}`;
}

function phrases(): string {
  const start = rest[0] ?? '';
  const keys = (Object.keys(PHRASES) as PhraseKey[]).filter((key) => key.startsWith(start));
  return `你在为一个忍者人生模拟游戏写编年史和人物小传里的句子。同一件事会反复发生，需要多种说法。
请为下面每个用处各写 5 句新的说法，不要重复已有的句子。只输出一个 JSON 对象，键是用处，值是句子数组，不要任何解释。

${STYLE}
- 每句 30 字以内。说法不同，事实相同，不要添加原句没有的情节。
- 花括号里的槽位由程序填入，每句都要用上列出的全部槽位，也只能用这些。
- 标「以 {me} 开头」的必须以 {me} 开头；标「半句」的结尾不带标点；其余以句号结尾。

用处：
${keys.map((key) => {
    const spec = PHRASES[key];
    return `- ${key}：${spec.note}。槽位：${spec.slots.map((slot) => `{${slot}}`).join(' ') || '无'}。${spec.form === 'subject' ? '以 {me} 开头。' : spec.form === 'clause' ? '半句。' : ''}已有：${PHRASE_DATA[key].join(' / ')}`;
  }).join('\n')}`;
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

/** 没有要处理的内容时说明一声，不输出空的说明。 */
function show(text: string, none: string): void {
  if (text === '') console.error(none);
  else console.log(text);
}

if (kind === 'fix') show(fix(), '没有要改的地方。');
else if (kind === 'review') show(review(), '没有还没发布的人生事件。写上编号可以审已经发布的。');
else if (kind === 'life') console.log(life());
else if (kind === 'stories') console.log(stories());
else if (kind === 'phrases') console.log(phrases());
else {
  console.error('用法：npm run -s content:prompt -- life [件数] [主题]，或 stories [件数] [主题]，或 phrases [用处开头，如 story]，或 fix（改稿），或 review [编号…]（审稿）');
  process.exitCode = 1;
}
