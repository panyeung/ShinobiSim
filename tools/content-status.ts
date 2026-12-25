// 内容一览：npm run content:status。看哪里还薄，决定接着写什么。
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { LORE_DATA } from '../src/content/lore';
import { JOB_DATA } from '../src/content/jobs';
import { SCENE_DATA } from '../src/content/scenes';
import { TALK_DATA } from '../src/content/talk';
import { PACKS } from '../src/content/packs';
import { PHRASE_DATA } from '../src/content/phrases';
import { CASTS, LIFE, OCCASIONS } from '../src/engine/life';
import { ADDITIONS } from '../src/engine/additions';
import { ERRANDS } from '../src/engine/errand';
import { STORIES } from '../src/engine/story';
import { CAST_NAMES } from '../src/ui/life-names';
import { CUE_IDS } from '../src/ui/cues';
import { MOOD_IDS } from '../src/ui/audio-spec';
import { haveAudio } from './audio-prompt';
import { itemsOf } from './lore';
import { imageIds } from './image-ids';

const line = (label: string, text: string, next?: string): void => console.log(`${label}：${text}${next === undefined ? '' : `\n  接着写：npm run -s content:prompt -- ${next}`}`);
const none = (items: readonly string[]): string => (items.length === 0 ? '都有了' : `还没有：${items.join('、')}`);

const locked = new Set((JSON.parse(readFileSync('content/life.lock.json', 'utf8')) as { id: string }[]).map((item) => item.id));
line('人生事件', `${LIFE.length} 件，其中 ${LIFE.filter((item) => !locked.has(item.id)).length} 件还没发布`, 'life 5 主题');
line('  按时机', none(Object.entries(OCCASIONS).filter(([id]) => !LIFE.some((item) => item.on === id)).map(([, item]) => item.label)));
line('  按人物', none(CASTS.filter((id) => !LIFE.some((item) => item.cast === id)).map((id) => CAST_NAMES[id])));
line('  按年纪', [[84, 155, '七岁至十二岁'], [156, 239, '十三至十九岁'], [240, 479, '二十至三十九岁'], [480, 719, '四十至五十九岁'], [720, 1200, '六十岁起']].map(([from, to, label]) => `${label} ${LIFE.filter((item) => item.kind === 'stage' && item.from <= Number(to) && item.to >= Number(from)).length} 件`).join('，'));

const thin = Object.values(PHRASE_DATA).filter((lines) => lines.length < 3).length;
line('句子', `${Object.keys(PHRASE_DATA).length} 个用处，${thin} 个不足三种说法`, thin === 0 ? undefined : `phrases --thin 1/${Math.max(1, Math.ceil(thin / 25))}`);

const written = new Set(LORE_DATA.map((item) => item.about));
const topics = [['provinces', '省份'], ['clans', '家族'], ['careers', '行当'], ['techniques', '招式'], ['knowledge', '学问'], ['ruins', '遗迹'], ['realms', '灵界'], ['creatures', '生物'], ['artifacts', '文物']] as const;
line('风物志', `${LORE_DATA.length} 篇。${topics.map(([kind, label]) => `${label} ${itemsOf(kind).filter((item) => written.has(`${kind}:${item.id}`)).length}/${itemsOf(kind).length}`).join('，')}`, 'lore 5');
line('连环故事', `${STORIES.length} 个，${STORIES.map((item) => `《${item.title}》`).join('、')}`, 'stories 1 主题');
line('差事', `${ERRANDS.length} 件，${ERRANDS.map((item) => item.title).join('、')}`, 'errands 5 主题');
for (const [kind, label, count] of [['techniques', '招式', 6], ['creatures', '异兽', 4], ['sites', '秘境', 2], ['institutions', '制度', 3], ['knowledge', '学问', 4], ['places', '地方', 2], ['clans', '家族', 2], ['pacts', '契约', 3], ['paths', '觉醒之路', 2]] as const) line(kind === 'knowledge' || kind === 'places' || kind === 'clans' || kind === 'pacts' || kind === 'paths' ? `新${label}` : label, `新写 ${ADDITIONS[kind].length} 个${ADDITIONS[kind].length === 0 ? '' : `，${ADDITIONS[kind].map((item) => item.name).join('、')}`}`, `${kind} ${count} 主题`);
line('人物说的话', `${TALK_DATA.length} 组，${TALK_DATA.flatMap((item) => item.lines).length} 句。看缺口：npx tsx tools/lines.ts --coverage`, 'talk 10');
line('此时此地', `${SCENE_DATA.length} 组，${SCENE_DATA.flatMap((item) => item.lines).length} 句`, 'scenes 10');
line('委托缘由', `${JOB_DATA.length} 组，${JOB_DATA.flatMap((item) => item.lines).length} 句`, 'jobs 10');
line('剧本包', PACKS.length === 0 ? '还没有' : PACKS.map((item) => `《${item.manifest.title}》`).join('、'));

const have = (kind: string, id: string): boolean => existsSync(`content/images/${kind}/${id}.webp`);
const faces = existsSync('content/images/people') ? readdirSync('content/images/people').length : 0;
line('图像', `人物 ${faces} 套，${Object.entries(imageIds).map(([kind, ids]) => `${kind} ${ids.filter((id) => have(kind, id)).length}/${ids.length}`).join('，')}`, 'images');
line('声音文件', `音乐 ${MOOD_IDS.filter((id) => haveAudio('music', id)).length}/${MOOD_IDS.length}，提示声 ${CUE_IDS.filter((id) => haveAudio('cues', id)).length}/${CUE_IDS.length}，没有的提示声用合成的`, 'audio');
