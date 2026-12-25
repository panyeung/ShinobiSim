// 生成可以直接贴给任何模型的写作说明：npm run content:prompt -- life [件数] [主题]，或 npm run content:prompt -- phrases [用处开头]
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { BASE } from '../src/engine/content';
import { CASTS, LIFE, OCCASIONS } from '../src/engine/life';
import { builtinLife } from '../src/mods/life';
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

if (kind === 'life') console.log(life());
else if (kind === 'phrases') console.log(phrases());
else {
  console.error('用法：npm run -s content:prompt -- life [件数] [主题]，或 npm run -s content:prompt -- phrases [用处开头，如 story]');
  process.exitCode = 1;
}
