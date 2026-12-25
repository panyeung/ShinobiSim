// 生成可以直接贴给任何模型的写作说明：npm run content:prompt -- life [件数] [主题]，或 -- lore [件数] [类别]，或 -- phrases [用处开头]
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { BASE } from '../src/engine/content';
import { CASTS, LIFE, OCCASIONS } from '../src/engine/life';
import { builtinLife } from '../src/mods/life';
import { PHRASE_DATA } from '../src/content/phrases';
import { PHRASES, type PhraseKey } from '../src/ui/phrases';
import { CAST_NAMES } from '../src/ui/life-names';
import { AXIS } from '../src/ui/text';
import { LORE_DATA } from '../src/content/lore';
import { GROUPS, KINDS, WORDS, type Kind } from '../src/ui/lore';
import { facts, itemsOf, LIMITS, plainShape } from './lore';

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

/** 没有要处理的内容时说明一声，不输出空的说明。 */
function show(text: string, none: string): void {
  if (text === '') console.error(none);
  else console.log(text);
}

if (kind === 'fix') show(fix(), '没有要改的地方。');
else if (kind === 'review') show(review(), '没有还没发布的人生事件。写上编号可以审已经发布的。');
else if (kind === 'life') console.log(life());
else if (kind === 'lore') console.log(lore());
else if (kind === 'phrases') console.log(phrases());
else {
  console.error('用法：npm run -s content:prompt -- life [件数] [主题]，或 lore [件数] [类别，如 地理]，或 phrases [用处开头，如 story]，或 fix（改稿），或 review [编号…]（审稿）');
  process.exitCode = 1;
}
