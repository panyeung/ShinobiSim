import { z } from 'zod';
import { CUE_IDS } from './cues';

/** 声音的格式。只有内容检查用得到，不进游戏的脚本。 */
export const LIMITS = { total: 3000, layers: 8, gain: 0.8 } as const;
const number = (min: number, max: number, what: string) => z.number({ error: `要写成数字：${what}` }).min(min, `太小，最小 ${min}（${what}）`).max(max, `太大，最大 ${max}（${what}）`);
const only = (issue: { code?: string; keys?: unknown }): string => (issue.code === 'unrecognized_keys' ? `没有这些字段：${(issue.keys as string[]).join('、')}` : '要写成一个对象，用花括号');
const hertz = number(30, 8000, '音高，单位赫兹');
const layer = z.strictObject({
  wave: z.enum(['sine', 'triangle', 'square', 'sawtooth', 'noise'], { error: '只能是 sine、triangle、square、sawtooth、noise' }),
  at: number(0, LIMITS.total, '从第几毫秒开始'),
  length: number(20, LIMITS.total, '响多少毫秒'),
  pitch: z.union([hertz, z.tuple([hertz, hertz])], { error: '要写成一个 30 到 8000 的数，或两个数的数组 [从, 到]' }).optional(),
  gain: number(0.01, 1, '音量'),
  attack: number(2, LIMITS.total, '用多少毫秒升到最响，太短会有爆音'),
  filter: z.strictObject({
    kind: z.enum(['lowpass', 'bandpass', 'highpass'], { error: '只能是 lowpass、bandpass、highpass' }),
    at: number(30, 16000, '滤波的频率，单位赫兹'),
  }, { error: only }).optional(),
}, { error: only });
export const soundSchema = z.strictObject({
  id: z.enum(CUE_IDS, { error: `没有这个用处，只能是 ${CUE_IDS.join('、')}` }),
  note: z.string({ error: '要用一句中文写明用途' }).min(1, '要用一句中文写明用途').max(60, '太长，最多 60 字'),
  layers: z.array(layer, { error: '要写成一组声部，用方括号' }).min(1, '至少要有一个声部').max(LIMITS.layers, `最多 ${LIMITS.layers} 个声部`),
}, { error: only });
export type Sound = z.infer<typeof soundSchema>;
export type Layer = Sound['layers'][number];

/** 同时在响的声部，音量加起来最多是多少，发生在第几毫秒。 */
export function loudest(layers: readonly Layer[]): { at: number; gain: number } {
  return layers.map(({ at }) => ({ at, gain: layers.reduce((sum, item) => (item.at <= at && at < item.at + item.length ? sum + item.gain : sum), 0) }))
    .reduce((top, item) => (item.gain > top.gain ? item : top), { at: 0, gain: 0 });
}

/** 一份声音文件的全部问题；name 是不带扩展名的文件名。 */
export function soundIssues(name: string, raw: unknown): { at: string; message: string }[] {
  const parsed = soundSchema.safeParse(raw);
  if (!parsed.success) return parsed.error.issues.map((issue) => ({ at: issue.path.join('.'), message: issue.message }));
  const { id, layers } = parsed.data;
  const out: { at: string; message: string }[] = [];
  if (id !== name) out.push({ at: 'id', message: `文件名要与编号一致，应为 ${id}.json` });
  layers.forEach((item, index) => {
    const at = `layers.${index}`;
    if (item.at + item.length > LIMITS.total) out.push({ at, message: `到第 ${item.at + item.length} 毫秒才结束，整个声音最长 ${LIMITS.total} 毫秒` });
    if (item.attack >= item.length) out.push({ at: `${at}.attack`, message: '要比 length 短，否则还没响起来就结束了' });
    if (item.wave === 'noise' && item.pitch !== undefined) out.push({ at: `${at}.pitch`, message: '噪声没有音高，删掉 pitch，用 filter 决定明暗' });
    if (item.wave !== 'noise' && item.pitch === undefined) out.push({ at: `${at}.pitch`, message: '缺少音高，只有 noise 不用写' });
  });
  const top = loudest(layers);
  if (top.gain > LIMITS.gain + 1e-9) out.push({ at: 'layers', message: `第 ${top.at} 毫秒同时在响的声部，音量加起来是 ${top.gain.toFixed(2)}，不能超过 ${LIMITS.gain}` });
  return out;
}
