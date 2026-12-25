import { existsSync, readFileSync } from 'node:fs';
import { LORE_DATA } from '../src/content/lore';
import { PACKS } from '../src/content/packs';
import { ADDITIONS, expand, type Additions } from '../src/engine/additions';
import { BASE } from '../src/engine/content';
import { LIFE } from '../src/engine/life';
import { STORIES } from '../src/engine/story';
import type { Mod } from '../src/mods/schema';
import { fileId, IMAGE_KINDS, type ImageKindId, MOMENTS, STAGES } from '../src/ui/image-spec';

export const HOME = 'content/images';
/** 画风写在这份文件里，每段提示词都以它结尾。改它不用改代码。 */
export const LOOK = `${HOME}/look.txt`;

/** 一张要画的图。refer 是要附上的参考图，同一个人的几张才有。 */
export interface Want { file: string; kind: ImageKindId; width: number; height: number; prompt: string; refer?: string }

/** 一套画像里的长相。逐项错开取用，前几十套不会重样。 */
const FACES = {
  hair: ['黑色短发', '长发束在脑后', '齐眉的直发', '灰褐色的乱发', '发髻，插一支木簪', '剃短的两鬓', '微卷的及肩发', '遮住一只眼的长刘海', '编成一股的长辫'],
  face: ['圆脸，眼角下垂', '瘦长的脸，颧骨高', '方脸，眉毛浓', '尖下巴，眼神锐利', '脸上有雀斑', '左颊一道旧疤', '鼻梁高，嘴唇薄'],
  wear: ['靛青短褂，麻叶纹', '生成色麻衣，外罩蓝背心', '深蓝长衣，青海波纹', '补丁叠补丁的褴褛衣', '药师的围裙', '工匠的束袖衣', '旅人的蓑衣和斗笠', '守卫的护额和护臂'],
  mood: ['神情平静', '像是刚要开口说话', '略带笑意', '警觉', '疲倦而温和'],
} as const;

type Def<T> = Extract<Mod['definitions'][number], { type: T }>;
/** 剧本包里某一类条目，编号与游戏里一致。 */
function packed<T extends 'life' | 'story' | 'lore'>(type: T): Def<T>[] {
  return PACKS.flatMap((mod) => mod.definitions.flatMap((item) => (item.type === type ? [{ ...(item as Def<'life'>), id: `${mod.manifest.id}:${(item as Def<'life'>).id}` } as unknown as Def<T>] : [])));
}
/** 游戏自带的在前，剧本包里的在后。 */
export const events = [...LIFE, ...packed('life')];
export const stories = [...STORIES, ...packed('story')];
export const lore = [...LORE_DATA, ...packed('lore')];

/** 新添的异兽、秘境、制度、地方与家族，游戏自带的在前，剧本包里的在后。 */
const added = [ADDITIONS, ...PACKS.map((mod): Additions => {
  const of = (type: 'creature' | 'site' | 'institution' | 'place' | 'clan') => mod.definitions.flatMap((item) => (item.type === type ? [{ ...item, id: `${mod.manifest.id}:${item.id}` }] : []));
  return { techniques: [], creatures: of('creature') as unknown as Additions['creatures'], sites: of('site') as unknown as Additions['sites'], institutions: of('institution') as unknown as Additions['institutions'], knowledge: [], places: of('place') as unknown as Additions['places'], clans: of('clan') as unknown as Additions['clans'], pacts: [], paths: [] };
})].map(expand);
/** 自带的与新添的合在一起，这几种都有图。 */
export const wonders = {
  ruins: [...BASE.ruins, ...added.flatMap((item) => item.ruins)], creatures: [...BASE.creatures, ...added.flatMap((item) => item.creatures)],
  realms: [...BASE.realms, ...added.flatMap((item) => item.realms)], artifacts: [...BASE.artifacts, ...added.flatMap((item) => item.artifacts)],
};

const plain = (text: string): string => text.replace(/\{\w+\}/gu, '另一个人');

/** 还缺的图。kind 只要一种；people 是人物准备画几套；all 连已经有的也列出。 */
export function wants(kind?: string, people = 12, all = false): Want[] {
  if (kind !== undefined && !Object.hasOwn(IMAGE_KINDS, kind)) throw new Error(`没有「${kind}」，只能是 ${Object.keys(IMAGE_KINDS).join('、')}`);
  const look = readFileSync(LOOK, 'utf8').trim();
  const out: Want[] = [];
  const want = (of: ImageKindId, id: string, text: string, refer?: string): void => {
    const name = `${of}/${fileId(id)}`;
    if ((kind !== undefined && kind !== of) || (!all && existsSync(`${HOME}/${name}.webp`))) return;
    out.push({ file: `${name}.png`, kind: of, width: IMAGE_KINDS[of].width, height: IMAGE_KINDS[of].height, prompt: `${text}${look}`, ...(refer === undefined ? {} : { refer }) });
  };
  want('cover', 'menu', '竖幅，游戏的封面。清晨，一个忍者的背影站在山口，看着山谷里的村子。主体在画面正中，四周可以裁掉。整体偏深，上面要压白字。');
  for (const [id, text] of Object.entries(MOMENTS)) want('moments', id, `横幅插图，${text}。画物件和地方，不画人脸。`);
  for (const item of [...BASE.provinces, ...added.flatMap((entry) => entry.provinces)]) want('places', item.id, `横幅风景，${item.terrain}。${item.name}：${item.desc}远景为主，人物极小或没有。主体放在画面中间一带，上下会被裁掉一些。`);
  for (const item of PACKS) want('packs', item.manifest.id, `横幅插图，剧本包题为${item.manifest.title}：${item.manifest.summary}画一处地方或一件物件，不画清楚的脸。`);
  for (const item of events) want('events', item.id, `横幅插图，表现这一刻：${plain(item.body)}人物只画背影、侧影或手，看不清脸，也看不出性别。`);
  for (const item of stories) want('stories', item.id, `横幅插图，故事题为${item.title}，开头是：${plain(item.steps[item.first].text)}整个故事只用这一张，画故事里反复出现的物件或地方，不画结局。人物只画背影、侧影或手，看不清脸。`);
  for (const item of lore) want('lore', item.id, `横幅插图，${item.group}，题为${item.title}：${item.parts[0].text}画物件、地方或手上的活，不画清楚的脸。`);
  for (const item of [...BASE.clans, ...added.flatMap((entry) => entry.clans)]) want('clans', item.id, `正方形的家族纹章，${item.name}：${item.desc}单一图形，左右对称，靛青底上的白线，像刺子绣。`);
  for (const item of BASE.careers) want('careers', item.id, `正方形插图，职业${item.name}：${item.desc}画这一行的工具，单独放在素色布上，不画人。`);
  for (const item of [...BASE.blueprints, ...added.flatMap((entry) => entry.blueprints)]) want('blueprints', item.id, `正方形插图，村里的${item.name}：${item.desc}木造房屋的外观，从斜上方看。`);
  for (const item of wonders.ruins) want('ruins', item.id, `正方形插图，遗迹${item.name}：${item.desc}`);
  for (const item of wonders.creatures) want('creatures', item.id, `正方形插图，传说生物${item.name}：${item.desc}全身，体型巨大。`);
  for (const item of wonders.realms) want('realms', item.id, `正方形插图，灵界${item.name}：${item.desc}`);
  for (const item of wonders.artifacts) want('artifacts', item.id, `正方形插图，一件器物${item.name}：${item.desc}单独放在素色布上，正面。`);
  for (let index = 0; index < people; index += 1) {
    const set = `person-${String(index + 1).padStart(2, '0')}`;
    const face = `${FACES.hair[index % 9]}，${FACES.face[index % 7]}，${FACES.wear[index % 8]}，${FACES.mood[index % 5]}`;
    // 先画成年的，其余几张拿它作参考。
    for (const stage of ['adult', 'child', 'youth', 'elder'] as const) want('people', `${set}/${stage}`, `竖幅半身像，${STAGES[stage]}。${face}。${stage === 'adult' ? '' : `与 ${set}/adult 是同一个人，请附上那张作参考；${stage === 'elder' ? '头发花白，脸上有皱纹。' : '衣服可以朴素些。'}`}正面，头在画面上半部正中，头顶留一点空。长相中性，看不出性别。素色背景。`, stage === 'adult' ? undefined : `people/${set}/adult`);
  }
  return out;
}
