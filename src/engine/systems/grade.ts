import type { TechniqueDef } from '../content';

/**
 * 招式分 D、C、B、A、S 五级，由领会门槛与厉害程度推算，取高的一个，不记在存档和模组里。
 */
export const GRADES = ['D', 'C', 'B', 'A', 'S'] as const;
export type Grade = (typeof GRADES)[number];

/** 各级的起点：领会门槛。 */
const XP_FROM: Record<Grade, number> = { D: 0, C: 200, B: 450, A: 800, S: 1200 };
/** 各级的起点：厉害程度。 */
const STRENGTH_FROM: Record<Grade, number> = { D: -Infinity, C: 35, B: 50, A: 65, S: 80 };
/** 忍术与幻术要使得顺手，查克拉控制至少要到这里。 */
export const CONTROL_NEED: Record<Grade, number> = { D: 0, C: 1500, B: 2500, A: 4000, S: 5500 };

/** 一招有多厉害：威力加命中。 */
export const strength = ({ power, hit }: Pick<TechniqueDef, 'power' | 'hit'>): number => power + hit / 10;

export function gradeOf(technique: Pick<TechniqueDef, 'minXp' | 'power' | 'hit'>): Grade {
  const value = strength(technique);
  return [...GRADES].reverse().find((grade) => technique.minXp >= XP_FROM[grade] || value >= STRENGTH_FROM[grade])!;
}
