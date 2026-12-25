// 人生事件发布之后，哪些东西不能再删：编号、回响，以及回响里会单独写进编年史的两段文字。
import type { LifeDef, LifeOption } from '../src/engine/life';

/** 回响里除正文以外、已经发布的部分：alone 是对方已故时的一段，legacy 是留给后人的一段。 */
const PARTS = { alone: '对方已故时的那一段（alone）不能删除，旧的编年史里会留下空行', legacy: '留给后人的回响（legacy）不能删除，存档里可能有人继承了它' } as const;
type Part = keyof typeof PARTS;
/** 没有回响记 false，只有正文记 true，另有别的部分就记下它们的名字。早先的记录没有写 alone，照旧有效。 */
export type EchoLock = boolean | Part | 'alone+legacy';
export interface Lock { id: string; options: Record<string, EchoLock> }

function echoLock({ echo }: LifeOption): EchoLock {
  if (echo === undefined) return false;
  if (echo.alone !== undefined) return echo.legacy !== undefined ? 'alone+legacy' : 'alone';
  return echo.legacy !== undefined ? 'legacy' : true;
}
export const lifeLock = (event: LifeDef): Lock => ({ id: event.id, options: Object.fromEntries(event.options.map((option) => [option.id, echoLock(option)])) });

/** 已发布的编号和文字记在存档里，不能消失。 */
export function lifeLockIssues(lock: Lock, event: LifeDef): { at: string; message: string }[] {
  const issues: { at: string; message: string }[] = [];
  for (const [id, was] of Object.entries(lock.options)) {
    const at = `options.${id}`;
    const now = event.options.find((item) => item.id === id);
    if (now === undefined) issues.push({ at: 'options', message: `选项 ${id} 已经发布，不能删除或改编号` });
    else if (was !== false && now.echo === undefined) issues.push({ at, message: '已经发布的回响不能删除' });
    else if (typeof was === 'string') for (const part of was.split('+') as Part[]) if (now.echo?.[part] === undefined) issues.push({ at, message: `已经发布的、${PARTS[part]}` });
  }
  return issues;
}
