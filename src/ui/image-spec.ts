import { ageOf } from '../engine/sim';
import type { Person, World } from './model';

/**
 * 画在哪里、叫什么名、多大。图放在 content/images/<种类>/，文件名就是编号。
 * 缺图不算错：人物改用木偶像，其余地方不显示。
 */
export interface ImageKind { label: string; width: number; height: number; note: string }
export const IMAGE_KINDS = {
  people: { label: '人物', width: 480, height: 640, note: '一人一个文件夹，里面按年纪分' },
  places: { label: '省份风景', width: 1200, height: 500, note: '地图页' },
  events: { label: '人生事件', width: 1200, height: 500, note: '遇到这件事时，在正文上方' },
  stories: { label: '连环故事', width: 1200, height: 500, note: '近况页，故事进行时在最上方' },
  clans: { label: '家族纹章', width: 480, height: 480, note: '家族页' },
  ruins: { label: '遗迹', width: 480, height: 480, note: '秘境页' },
  creatures: { label: '传说生物', width: 480, height: 480, note: '秘境页' },
  realms: { label: '灵界', width: 480, height: 480, note: '秘境页' },
  artifacts: { label: '文物', width: 480, height: 480, note: '秘境页' },
  lore: { label: '风物志', width: 1200, height: 500, note: '风物志页，条目正文上方' },
  cover: { label: '封面', width: 1200, height: 1600, note: '主菜单左侧，换下拼布地图；手机上只露出中间一条' },
  moments: { label: '时节与大事', width: 1200, height: 500, note: '近况页，推进时间之后，在这段日子的记录上方' },
  careers: { label: '职业', width: 480, height: 480, note: '修行页' },
  blueprints: { label: '机构', width: 480, height: 480, note: '诸国页' },
  packs: { label: '剧本包', width: 1200, height: 500, note: '新建世界时选中这个包，以及剧本进行时' },
} as const satisfies Record<string, ImageKind>;
export type ImageKindId = keyof typeof IMAGE_KINDS;
export const MAX_BYTES = 300 * 1024;

/** 近况页上方的横幅画哪一刻。先看发生了什么，没有大事就画时节。 */
export const MOMENTS = {
  death: '有人去世：一盏刚熄的灯，灯芯还有一缕烟，旁边叠好的衣物',
  birth: '孩子出生：晾在绳上的小衣，窗里透出暖光',
  defeat: '打输了：断了绳的护额落在泥里，雨刚停',
  victory: '打赢了：插在地上的木桩与飞镖，远处日出',
  echo: '多年前的事有了回响：一只旧匣子打开着，里面一封拆过的信',
  war: '两国开战：山路上长长一列火把，天色将暗',
  learn: '学会新的招式：沙地上反复踏过的脚印，一圈一圈',
  coin: '完成合约：解开的包裹、一小串钱、一碗热茶',
  spring: '春天：田埂上新草，溪水涨起，远山还有残雪',
  summer: '夏天：浓绿的山，檐下的风铃和竹帘',
  autumn: '秋天：收割后的田，挂着的柿子，雁群',
  winter: '冬天：雪压着屋顶，一行脚印通向门口',
} as const;
export type Moment = keyof typeof MOMENTS;
const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const;
/** cues 是这段日子要紧的事，先后有序；month 从零起，零是一月。有图才选，都没有就是 null。 */
export function momentOf(cues: readonly string[], month: number, has: (id: Moment) => boolean): Moment | null {
  const season = SEASONS[Math.floor((((month % 12) + 10) % 12) / 3)];
  return [...cues, season].find((id): id is Moment => Object.hasOwn(MOMENTS, id) && has(id as Moment)) ?? null;
}

/** 剧本包里的编号带冒号，不能作文件名，换成点。 */
export const fileId = (id: string): string => id.replace(':', '.');
/** 剧本属于哪个包。 */
export const packOf = (scenario: string): string => scenario.split(':')[0];

/** 人物的四个年纪，由小到大。只有 adult 必须有，缺的用最接近的一张。 */
export const STAGES = { child: '孩童，12 岁以下', youth: '少年，13 至 19 岁', adult: '成年，20 至 54 岁', elder: '老人，55 岁起' } as const;
export type Stage = keyof typeof STAGES;
const ORDER = Object.keys(STAGES) as Stage[];
export const stageOf = (months: number): Stage => (months < 13 * 12 ? 'child' : months < 20 * 12 ? 'youth' : months < 55 * 12 ? 'adult' : 'elder');
export function nearestStage(wanted: Stage, have: readonly string[]): Stage | null {
  const at = ORDER.indexOf(wanted);
  return ORDER.filter((stage) => have.includes(stage)).sort((a, b) => Math.abs(ORDER.indexOf(a) - at) - Math.abs(ORDER.indexOf(b) - at))[0] ?? null;
}

function hash(text: string): number {
  let value = 2166136261;
  for (const char of text) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  return (value ^ (value >>> 13)) >>> 0;
}

/**
 * 谁用哪一套画像。按出生先后分配，在世的人不共用一张脸；画像用完了，后来的人用木偶像。
 * 只看出生那一刻谁还在世，所以一个人的脸一生不变。
 */
export function assignFaces(world: Pick<World, 'seed'> & { people: readonly Pick<Person, 'id' | 'born' | 'died'>[] }, sets: readonly string[]): Map<number, string> {
  const faces = new Map<number, string>();
  const holder = new Map<string, Pick<Person, 'died'>>();
  for (const person of world.people) {
    const free = sets.filter((set) => {
      const last = holder.get(set);
      return last === undefined || (last.died !== null && last.died <= person.born);
    });
    if (free.length === 0) continue;
    const face = free.reduce((a, b) => (hash(`${world.seed}/${person.id}/${b}`) > hash(`${world.seed}/${person.id}/${a}`) ? b : a));
    faces.set(person.id, face);
    holder.set(face, person);
  }
  return faces;
}

const known = new WeakMap<World, Map<number, string>>();
/** 这个人眼下用哪张画像：content/images/people/ 下的路径，没有则为 null。have 是每套画像有哪些年纪。 */
export function faceOf(world: World, person: Person, have: Readonly<Record<string, readonly string[]>>): string | null {
  let faces = known.get(world);
  if (faces === undefined) known.set(world, (faces = assignFaces(world, Object.keys(have).sort())));
  const set = faces.get(person.id);
  if (set === undefined) return null;
  const stage = nearestStage(stageOf(ageOf(world, person)), have[set]);
  return stage === null ? null : `${set}/${stage}`;
}

export interface ImageFile { path: string; width: number; height: number; bytes: number }
/** 一张图的全部问题。path 从种类写起，如 places/p1.webp。ids 是每种图可以用的编号，人物不限。 */
export function imageIssues({ path, width, height, bytes }: ImageFile, ids: Readonly<Record<Exclude<ImageKindId, 'people'>, readonly string[]>>): string[] {
  const [kind, ...rest] = path.split('/');
  if (!Object.hasOwn(IMAGE_KINDS, kind)) return [`没有「${kind}」这个种类，只能是 ${Object.keys(IMAGE_KINDS).join('、')}`];
  const out: string[] = [];
  const name = rest.at(-1)?.replace(/\.webp$/, '') ?? '';
  if (!path.endsWith('.webp')) out.push('要用 webp 格式，用 npm run images -- add 收进来会自动转换');
  if (kind === 'people') {
    if (rest.length !== 2 || !/^[a-z0-9-]{1,48}$/.test(rest[0])) out.push('人物要放在 people/某人/ 里，文件夹名用小写英文、数字和连字符');
    else if (!Object.hasOwn(STAGES, name)) out.push(`文件名只能是 ${ORDER.join('、')}`);
  } else if (rest.length !== 1 || !ids[kind as Exclude<ImageKindId, 'people'>].includes(name)) out.push(`没有编号「${rest.join('/').replace(/\.webp$/, '')}」。可用的编号：${ids[kind as Exclude<ImageKindId, 'people'>].join('、')}`);
  const spec: ImageKind = IMAGE_KINDS[kind as ImageKindId];
  if (width !== spec.width || height !== spec.height) out.push(`尺寸是 ${width}×${height}，应为 ${spec.width}×${spec.height}`);
  if (bytes > MAX_BYTES) out.push(`有 ${Math.round(bytes / 1024)} KB，最多 ${MAX_BYTES / 1024} KB`);
  return out;
}
