import type { z } from 'zod';

type Issue = z.core.$ZodIssue;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const TYPES: Record<string, string> = { string: '文字', number: '数字', int: '整数', array: '列表', object: '一组字段', record: '一组字段', boolean: 'true 或 false', null: 'null' };
/** 有许多种写法的地方，写的是什么。 */
const NOUNS: Record<string, string> = { when: '条件', all: '条件', any: '条件', not: '条件', known: '条件', effects: '效果', asks: '要求' };
const nounOf = (path: readonly PropertyKey[]): string => NOUNS[String(path.findLast((key) => Object.hasOwn(NOUNS, key)))] ?? '';

const at = (value: unknown, path: readonly PropertyKey[]): unknown => path.reduce<unknown>((inner, key) => (typeof inner === 'object' && inner !== null ? (inner as Record<PropertyKey, unknown>)[key] : undefined), value);
function place(path: readonly PropertyKey[]): string {
  const [first, index, ...rest] = path;
  if (first === 'definitions' && typeof index === 'number') return `第 ${index + 1} 项${rest.length > 0 ? ` 的 ${place(rest)}` : ''}`;
  if (first !== 'options' || typeof index !== 'number') return path.join('.');
  return `选项 ${index + 1}${rest.length > 0 ? ` 的 ${rest.join('.')}` : ''}`;
}

/** 把格式检查的结果说成中文。条件有许多种写法，只报最接近的那一种。 */
export function describe(issue: Issue, raw: unknown, base: readonly PropertyKey[] = []): string[] {
  const path = [...base, ...issue.path];
  const value = at(raw, path);
  const say = (text: string): string[] => [path.length === 0 ? text : `${place(path)}：${text}`];
  switch (issue.code) {
    case 'invalid_type': return say(value === undefined ? '没有写' : `应当是${TYPES[issue.expected] ?? issue.expected}`);
    case 'too_big': return say(issue.origin === 'string' ? `最多 ${String(issue.maximum)} 个字` : issue.origin === 'array' ? `最多 ${String(issue.maximum)} 个` : `不能大于 ${String(issue.maximum)}`);
    case 'too_small': return say(issue.origin === 'string' ? '不能空着' : issue.origin === 'array' ? `至少 ${String(issue.minimum)} 个` : `不能小于 ${String(issue.minimum)}`);
    case 'invalid_format': return say(/id|next/.test(String(path.at(-1))) ? '只能用小写字母、数字和连字符，最多 48 个' : '写法不对');
    case 'invalid_value': return say(value === undefined ? '没有写' : `只能是 ${issue.values.map(String).join('、')}`);
    case 'unrecognized_keys': return say(`没有这样的字段：${issue.keys.join('、')}`);
    case 'invalid_key': return say('没有这样的字段');
    case 'invalid_union': {
      // 分种类写的，种类本身写错了。
      if (issue.errors.length === 0) return say(value === undefined ? '没有写' : `没有「${String(value)}」这一种`);
      const near = issue.errors.find((branch) => !branch.some((item) => item.code === 'unrecognized_keys' && item.path.length === 0) && isObject(value) && Object.keys(value).length > 0);
      if (near !== undefined) return near.flatMap((item) => describe(item, raw, path));
      const noun = nounOf(path);
      const keys = isObject(value) ? Object.keys(value) : [];
      if (noun === '') return say('写法不对');
      return say(keys.length > 1 ? `一个${noun}只能写一种${noun === '条件' ? '，几种要一起放进 all 或 any' : ''}` : keys.length === 1 ? `没有这种${noun}：${keys[0]}` : `不是${noun}的写法`);
    }
    default: return say('写法不对');
  }
}
