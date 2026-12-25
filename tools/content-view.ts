// 审稿页：npm run content:view -- [--all]。默认只排还没发布的人生事件，写到 .tmp/content.html，用浏览器打开。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { LIFE, OCCASION_OF, OCCASIONS, type Echo, type LifeDef, type LifeEffects } from '../src/engine/life';
import { sampleThing } from '../src/mods/life';
import { NO_THINGS, thingName } from '../src/mods/things';
import { ADDITIONS } from '../src/engine/additions';
import { ADD_IDS, ADD_KINDS, ADD_NAMES, addTexts, type AddDef, type AddKind } from '../src/mods/additions';
import { facts } from './additions';
import { ERRANDS } from '../src/engine/errand';
import { STORIES, turnsOf, type StoryDef } from '../src/engine/story';
import { createWorld } from '../src/engine/worldgen';
import { buildContent } from '../src/mods/load';
import { LORE_DATA } from '../src/content/lore';
import { hint as loreHint, type LoreDef } from '../src/ui/lore';
import { JOB_DATA } from '../src/content/jobs';
import { SCENE_DATA } from '../src/content/scenes';
import { TALK_DATA } from '../src/content/talk';
import { LINE_WORDS, type LineEntry, type LineKind } from '../src/ui/lines';
import { PHRASE_DATA } from '../src/content/phrases';
import { PHRASES, type PhraseKey } from '../src/ui/phrases';
import { CAST_NAMES } from '../src/ui/life-names';
import { itemsOf } from './lore';
import { conditionText } from '../src/ui/pages/rule-text';
import { BASE } from '../src/engine/content';
import { ageText, AXIS, fill, lifeHint, Names, SKILL, spanText } from '../src/ui/text';

const all = process.argv.includes('--all');
const locked = new Set((JSON.parse(readFileSync('content/life.lock.json', 'utf8')) as { id: string }[]).map((item) => item.id));
const escape = (text: string): string => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);
/** 正在写的这件事里 {thing} 用的例子。 */
let thing: string | undefined;
const show = (text: string, me = '遥'): string => escape(fill(text, { me, other: '川濑凛', from: '风见朔', thing }).join(''));
const effectText = (effects: LifeEffects): string => lifeHint(effects, 'taijutsu', 'craft', (id) => thingName(id, NO_THINGS));

function lean(event: LifeDef, index: number): string {
  const words = Object.entries(event.options[index].lean).filter(([, value]) => value !== 0).map(([axis, value]) => AXIS[axis as keyof typeof AXIS][value! > 0 ? 1 : 0]);
  return words.length === 0 ? '旁人随意' : `${words.join('、')}的人多选它`;
}
function echoed(echo: Echo): string {
  const when = echo.spread === 0 ? `${spanText(echo.after)}后` : `${spanText(echo.after)}至 ${spanText(echo.after + echo.spread)}后`;
  if (echo.next !== undefined) return `<p class="echo"><b>${when}</b> 引出「${escape(LIFE.find((item) => item.id === echo.next)?.title ?? echo.next)}」</p>`;
  const hint = (effects: Echo['effects']): string => { const text = effectText(effects); return text === '' ? '' : `<small>${escape(text)}</small>`; };
  return `<p class="echo"><b>${when}</b> ${show(echo.text)} ${hint(echo.effects)}</p>`
    + (echo.alone === undefined ? '' : `<p class="echo"><b>若对方已故</b> ${show(echo.alone.text)} ${hint(echo.alone.effects)}</p>`)
    + (echo.legacy === undefined ? '' : `<p class="echo"><b>若自己先去世，继承人</b> ${show(echo.legacy, '风见澄')}</p>`);
}
function entry(event: LifeDef): string {
  thing = sampleThing(LIFE, event);
  const facts = [
    event.kind === 'stage' ? '到了年纪就可能遇到' : event.kind === 'chain' ? '由回响引出' : event.kind === 'visit' ? '旁人登门' : `${OCCASIONS[event.on!].label}${event.of === undefined ? '' : `，只限${itemsOf(OCCASION_OF[event.on!]!).find((item) => item.id === event.of)?.name ?? event.of}`}`,
    event.to >= 1200 ? `${ageText(event.from)}起` : `${ageText(event.from)}至 ${ageText(event.to)}`,
    event.every === null ? '一生一次' : `至少相隔 ${spanText(event.every)}`,
    ...(event.cast === null ? [] : [`牵涉${CAST_NAMES[event.cast]}`]), ...(event.when === undefined ? [] : [conditionText(event.when)]), ...(event.chance === undefined ? [] : [`概率 ${event.chance / 100}%`]),
  ];
  return `<article><h2>${escape(event.title)}</h2><p class="facts">${escape(facts.join('；'))}。文件 content/life/${event.id}.json</p><p class="body">${show(event.body, '你')}</p><ol>${event.options.map((option, index) =>
    `<li><strong>${show(option.label)}</strong> <small>${escape(effectText(option.effects))}</small><p>${show(option.past)} <small>${escape(lean(event, index))}</small></p>${option.echo === undefined ? '' : echoed(option.echo)}</li>`).join('')}</ol></article>`;
}

/** 条件写成玩家看到的提示，要有一个世界才能把编号换成名字。 */
const { content } = buildContent([]);
const names = new Names(createWorld(content, { seed: 'view', start: 0, scenario: null })!.world, content);
function loreEntry(item: LoreDef): string {
  return `<article><h2>${escape(item.title)}</h2><p class="facts">${escape(item.group)}。文件 content/lore/${item.id}.json</p>${item.parts.map((part) =>
    `<p class="body">${escape(part.text)}${part.known === undefined ? '' : ` <small>解开前显示：${escape(loreHint(names, part.known))}</small>`}</p>`).join('')}</article>`;
}

/** 故事按步骤排开，去向可以点过去，方便逐条路读。 */
function storyEntry(def: StoryDef): string {
  const cast: Record<string, string> = { me: '遥', place: '渡津', ...Object.fromEntries(Object.keys(def.roles).map((name, index) => [name, ['川濑凛', '霜月岳', '赤穗澄'][index]])) };
  const say = (text: string): string => escape(fill(text, cast).join(''));
  const link = (id: string): string => `<a href="#${def.id}-${id}">${id}</a>`;
  const BRANCH: Record<string, string> = { arrive: '到了', then: '之后', pass: '成了', fail: '没成', win: '赢了', lose: '输了', draw: '没分胜负', late: '一直没有理会' };
  return `<article><h2>${escape(def.title)}</h2><p class="facts">${escape(`${ageText(def.opening.from)}至 ${ageText(def.opening.to)}${def.opening.when === undefined ? '' : `；${conditionText(def.opening.when)}`}；${Object.entries(def.roles).map(([name, role]) => `${cast[name]}是${CAST_NAMES[role.cast]}`).join('，') || '没有别的人物'}`)}。文件 content/stories/${def.id}.json</p>${Object.entries(def.steps).map(([id, step]) =>
    `<section id="${def.id}-${id}"><p class="body"><b>${id}</b> ${step.kind === 'end' ? `结局「${escape(step.title)}」 ` : ''}${say(step.text)}${step.kind === 'end' && step.epilogue !== undefined ? ` ${say(step.epilogue)}` : ''}</p>${step.kind === 'end' ? '' : `<ul>${turnsOf(step).map(([branch, turn]) =>
      `<li><strong>${say(step.kind === 'choice' && branch !== 'late' ? step.options.find((option) => option.id === branch)!.label : BRANCH[branch])}</strong> ${say(turn.past)} <small>${escape(effectText(turn.effects ?? {}))}</small> 到 ${link(turn.next)}</li>`).join('')}</ul>`}</section>`).join('')}</article>`;
}
const linesEntry = (kind: LineKind, title: string, entries: readonly LineEntry[]): string => `<article><h2>${title}</h2><dl>${entries.map(({ when, lines }) =>
  `<dt>${escape(Object.entries(when).map(([word, value]) => `${LINE_WORDS[kind][word].note}：${LINE_WORDS[kind][word].values[String(value)]}`).join('；') || '平常')}</dt>${lines.map((line) => `<dd>${escape(fill(line, { you: '遥', me: '川濑凛', place: '渡津' }).join(''))}</dd>`).join('')}`).join('')}</dl></article>`;

const SPOT: Record<string, string> = { home: '本地', near: '邻近的省' };
const errandEntry = (def: (typeof ERRANDS)[number]): string => {
  const where = SPOT[def.where] ?? BASE.provinces.find((item) => item.id === def.where)?.name ?? def.where;
  const tell = (text: string): string => escape(fill(text, { me: '遥', town: '渡津町', place: where }).join(''));
  const facts = [`办事的地方：${where}`, def.skill === null ? '谁都能办' : `${def.skill === 'combat' ? '体术、忍术、幻术合计' : SKILL[def.skill]}满 ${def.need}`, `刚够格时有 ${def.odds / 100}% 的把握`, `忙 ${def.months} 个月`, `酬金 ${def.reward} 起`, ...(def.when === undefined ? [] : [`条件 ${JSON.stringify(def.when)}`])];
  return `<article><h2>${escape(def.title)}</h2><p class="facts">${escape(facts.join('；'))}</p><p class="body">渡津町：${tell(def.task)}</p><ul>${def.why.map((line) => `<li>${tell(line)}</li>`).join('')}</ul><p><b>办成</b> ${tell(def.done.text)} <small>${escape(JSON.stringify(def.done.effects))}</small></p><p><b>办砸</b> ${tell(def.failed.text)} <small>${escape(JSON.stringify(def.failed.effects))}</small></p></article>`;
};

const addEntry = (kind: AddKind): string => `<article><h2>${ADD_KINDS[kind].label}</h2>${(ADDITIONS[kind] as readonly AddDef[]).map((item) => `<h3>${escape(item.name)}</h3><p class="facts">${escape(facts(kind, item))}</p><p class="body">${escape(addTexts(item).filter(({ ending }) => ending).map(({ text }) => text).join(''))}</p>`).join('')}</article>`;

const told = new Set((JSON.parse(readFileSync('content/stories.lock.json', 'utf8')) as { id: string }[]).map((item) => item.id));
const stories = STORIES.filter((item) => all || !told.has(item.id));
const events = LIFE.filter((item) => all || !locked.has(item.id));
const phrases = Object.entries(PHRASE_DATA).filter(([, lines]) => all || lines.length > 1);
const page = `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>审稿</title><style>
body{margin:0 auto;max-width:44rem;padding:2rem 1.2rem;font:17px/1.8 system-ui,'PingFang SC','Microsoft YaHei',sans-serif;color:#18202e;background:#f8faf9}
h1,h2{font-family:'LXGW WenKai','Kaiti SC',KaiTi,serif;line-height:1.3}article{padding:1.4rem 0;border-top:1px dashed #8a95a3}h2{margin:0}small,.facts{color:#505c6e;font-size:.85rem}
.facts{margin:.2rem 0 1rem}.body{font-size:1.1rem}ol{padding-left:1.4rem}li{margin:.9rem 0}li p{margin:.2rem 0}.echo{padding-left:.9rem;border-left:3px solid #1d2f52}dt{margin-top:1rem;font-weight:600}dd{margin:0}
</style><h1>审稿</h1><p>${events.length} 件人生事件，${phrases.length} 类句子。逐件看：正文和选项合不合得上，每个选项有没有人会选，回响是不是由那次选择带来的。</p>${events.map(entry).join('')}
${stories.length === 0 ? '' : `<h1>连环故事</h1>${stories.map(storyEntry).join('')}`}
<h1>${ADD_NAMES}</h1>${ADD_IDS.map(addEntry).join('')}
<h1>差事</h1>${ERRANDS.map(errandEntry).join('')}
${linesEntry('talk', '人物说的话', TALK_DATA)}${linesEntry('scenes', '此时此地', SCENE_DATA)}${linesEntry('jobs', '委托缘由', JOB_DATA)}
<h1>风物志</h1>${LORE_DATA.map(loreEntry).join('')}
<article><h2>句子</h2><dl>${phrases.map(([key, lines]) => `<dt>${escape(PHRASES[key as PhraseKey].note)}</dt>${lines.map((line) => `<dd>${escape(line)}</dd>`).join('')}`).join('')}</dl></article></html>`;
mkdirSync('.tmp', { recursive: true });
writeFileSync('.tmp/content.html', page);
console.log(`写好了 .tmp/content.html：${events.length} 件人生事件，${stories.length} 个连环故事，${LORE_DATA.length} 篇风物志，${phrases.length} 类句子。${all ? '' : '加 --all 可以看全部。'}`);
