import { z } from 'zod';

/**
 * 木偶像零件的格式与检查。零件在 content/portraits/ 里，一个文件一件；怎样添加见 docs/PORTRAITS.md。
 * 画布 120 × 160，头是圆心 (60,48)、半径 32 的圆，身体在 y 78 至 156。
 */
export const SLOTS = { hair: '头发', eyes: '眼睛', mouth: '嘴', pattern: '衣纹', mark: '印记' } as const;
export const ROLES = ['hair', 'wood', 'wood-shade', 'cloth', 'thread', 'ink', 'accent'] as const;
export const CLANS = ['c1', 'c2', 'c3', 'c4'] as const;
/** 印记按编号开头决定何时出现。 */
export const MARKS = { 'mark-bandage': '头上有伤', 'mark-awakened': '已经觉醒' } as const;
export type Slot = keyof typeof SLOTS;
export type Role = (typeof ROLES)[number];
export type MarkKind = keyof typeof MARKS;

const role = z.enum(ROLES, { error: `颜色只能写用途：${ROLES.join('、')}` });
const layer = z.strictObject({
  d: z.string({ error: '要写一段 SVG 路径' }).min(1, { error: '路径不能为空' }).max(8000, { error: '路径太长，至多 8000 个字符' }),
  fill: role.optional(), stroke: role.optional(),
  width: z.number({ error: '线宽要写成数字' }).min(0.3, { error: '线宽至少 0.3' }).max(12, { error: '线宽至多 12' }).optional(),
  dash: z.string({ error: '虚线要写成文字，如 "3 2"' }).regex(/^\d+(\.\d+)? \d+(\.\d+)?$/, { error: '虚线写成两个数字，如 "3 2"' }).optional(),
  behind: z.literal(true, { error: 'behind 只能写 true，或者不写' }).optional(),
});
export const partSchema = z.strictObject({
  id: z.string({ error: '缺少编号' }).regex(/^[a-z]+(-[a-z0-9]+)+$/, { error: '编号只能用小写字母、数字和连字符，如 hair-topknot' }),
  slot: z.enum(Object.keys(SLOTS) as [Slot, ...Slot[]], { error: `slot 只能是 ${Object.keys(SLOTS).join('、')}` }),
  name: z.string({ error: '缺少中文名字' }).regex(/^\p{Script=Han}{1,8}$/u, { error: '名字要写成一到八个汉字' }),
  clan: z.enum(CLANS, { error: `clan 只能是 ${CLANS.join('、')} 或 null` }).nullable().optional(),
  layers: z.array(layer, { error: 'layers 要写成一组图层' }).min(1, { error: '至少要有一层' }).max(16, { error: '至多 16 层' }),
});
export type PortraitPart = z.infer<typeof partSchema>;

export interface Box { left: number; top: number; right: number; bottom: number }
const LOW = -10;
const HIGH = 170;
const TAKES: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** 走一遍路径，得到所有落笔点与控制点的范围；写错时说明原因。 */
export function trace(d: string): Box | string {
  const odd = /[^MLHVCSQTAZmlhvcsqtaz0-9.,+\-\s]/.exec(d);
  if (odd !== null) return `路径里有不认识的字符「${odd[0]}」`;
  if (!/^\s*[Mm]/.test(d)) return '路径要以 M 开头';
  const box: Box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  let [x, y, fromX, fromY] = [0, 0, 0, 0];
  for (const [, letter, tail] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const numbers = tail.match(/[+-]?(\d+\.?\d*|\.\d+)/g) ?? [];
    if (tail.replace(/[+-]?(\d+\.?\d*|\.\d+)/g, '').replace(/[\s,]/g, '') !== '') return `「${letter}${tail.trim()}」里的数字写错了`;
    const command = letter.toUpperCase();
    const takes = TAKES[command];
    if (takes === 0 ? numbers.length > 0 : numbers.length === 0 || numbers.length % takes !== 0) return `「${letter}」后面应有 ${takes} 个数字，或其整数倍，现在是 ${numbers.length} 个`;
    const relative = letter !== command;
    if (command === 'Z') [x, y] = [fromX, fromY];
    for (let i = 0; i < numbers.length; i += takes) {
      const set = numbers.slice(i, i + takes).map(Number);
      if (command === 'A') {
        if (set[0] <= 0 || set[1] <= 0) return '「A」的半径要大于 0';
        if (![numbers[i + 3], numbers[i + 4]].every((flag) => flag === '0' || flag === '1')) return '「A」的第四、第五个数字只能是 0 或 1，并用空格隔开';
        set.splice(0, 5);
      }
      const points: [number, number][] = [];
      if (command === 'H') points.push([relative ? x + set[0] : set[0], y]);
      else if (command === 'V') points.push([x, relative ? y + set[0] : set[0]]);
      else for (let k = 0; k < set.length; k += 2) points.push(relative ? [x + set[k], y + set[k + 1]] : [set[k], set[k + 1]]);
      for (const [px, py] of points) {
        if (px < LOW || px > HIGH || py < LOW || py > HIGH) return `坐标 (${+px.toFixed(2)},${+py.toFixed(2)}) 超出了 ${LOW} 至 ${HIGH}`;
        box.left = Math.min(box.left, px);
        box.right = Math.max(box.right, px);
        box.top = Math.min(box.top, py);
        box.bottom = Math.max(box.bottom, py);
      }
      [x, y] = points[points.length - 1];
      if (command === 'M' && i === 0) [fromX, fromY] = [x, y];
    }
  }
  return box;
}

export interface PartIssue { at: string; message: string }
const issueText = (issue: z.core.$ZodIssue): string => (issue.code === 'unrecognized_keys' ? `不认识的字段：${issue.keys.join('、')}` : issue.code === 'invalid_type' && issue.expected === 'object' ? '要写成一个对象' : issue.message);

/** 一件零件的全部问题；没有问题时为空。 */
export function partIssues(raw: unknown): PartIssue[] {
  const parsed = partSchema.safeParse(raw);
  if (!parsed.success) return parsed.error.issues.map((issue) => ({ at: issue.path.join('.'), message: issueText(issue) }));
  const part = parsed.data;
  const out: PartIssue[] = [];
  const say = (at: string, message: string): void => void out.push({ at, message });
  if (!part.id.startsWith(`${part.slot}-`)) say('id', `编号要以 ${part.slot}- 开头`);
  if (part.slot === 'pattern' ? part.clan === undefined : part.clan !== undefined) say('clan', part.slot === 'pattern' ? '衣纹要写明 clan；没有家族的人用 null' : '只有衣纹可以写 clan');
  if (part.slot === 'mark' && !Object.keys(MARKS).some((kind) => part.id === kind || part.id.startsWith(`${kind}-`))) say('id', `印记的编号要以 ${Object.keys(MARKS).join(' 或 ')} 开头，才知道何时出现`);
  const boxes: Box[] = [];
  part.layers.forEach((item, index) => {
    const at = `layers.${index}`;
    if (item.fill === undefined && item.stroke === undefined) say(at, '要有 fill 或 stroke，否则什么也看不见');
    if (item.stroke === undefined && (item.width !== undefined || item.dash !== undefined)) say(at, '有 stroke 才能写 width 和 dash');
    if (item.behind && part.slot !== 'hair') say(`${at}.behind`, '只有头发可以画在身后');
    const box = trace(item.d);
    if (typeof box === 'string') say(`${at}.d`, box);
    else {
      boxes.push(box);
      if ((part.slot === 'eyes' || part.slot === 'mouth') && (box.left < 30 || box.right > 90 || box.top < 18 || box.bottom > 78)) say(`${at}.d`, '眼睛和嘴要画在脸上，横 30 至 90，纵 18 至 78');
    }
  });
  if (part.slot === 'pattern' && boxes.length === part.layers.length) {
    if (!part.layers.some((item) => item.stroke === 'thread')) say('layers', '衣纹至少要有一层用 thread 画线');
    if (Math.min(...boxes.map((box) => box.left)) > 34 || Math.max(...boxes.map((box) => box.right)) < 86 || Math.min(...boxes.map((box) => box.top)) > 82 || Math.max(...boxes.map((box) => box.bottom)) < 146) say('layers', '衣纹要铺满身体，横 34 至 86，纵 82 至 146');
  }
  return out;
}

/** 整套零件是否够用。 */
export function setIssues(parts: readonly PortraitPart[]): string[] {
  const out: string[] = [];
  for (const slot of ['hair', 'eyes', 'mouth'] as const) if (!parts.some((part) => part.slot === slot)) out.push(`至少要有一件${SLOTS[slot]}`);
  for (const clan of [...CLANS, null]) if (!parts.some((part) => part.slot === 'pattern' && part.clan === clan)) out.push(clan === null ? '缺少没有家族的人穿的衣纹（clan 为 null）' : `缺少家族 ${clan} 的衣纹`);
  for (const [kind, when] of Object.entries(MARKS)) if (!parts.some((part) => part.slot === 'mark' && part.id.startsWith(kind))) out.push(`缺少印记 ${kind}（${when}时出现）`);
  return out;
}
