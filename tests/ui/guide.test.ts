import { expect, it } from 'vitest';
import { ahead, INTRO, LESSONS, lessonsBy } from '../../src/ui/guide';

it('头几步按顺序给出三件还没学会的，全会了就没有', () => {
  expect(ahead([]).map((item) => item.id)).toEqual(['who', 'train', 'month']);
  expect(ahead(['who', 'month', 'work']).map((item) => item.id)).toEqual(['train', 'meet', 'travel']);
  expect(ahead(LESSONS.map((item) => item.id))).toEqual([]);
});

it('编号不重复；做过的事对应到学会的那一步', () => {
  expect(new Set(LESSONS.map((item) => item.id)).size).toBe(LESSONS.length);
  expect(lessonsBy('train')).toEqual(['train']);
  expect(lessonsBy('rest')).toEqual([]);
  // 没有对应命令的几步由推进时间与打开家族页完成。
  expect(LESSONS.filter((item) => item.by.length === 0).map((item) => item.id)).toEqual(['month', 'family']);
  for (const text of [...LESSONS.flatMap((item) => [item.title, item.why, item.go]), ...Object.values(INTRO)]) expect(text).not.toMatch(/[→·—]|undefined/);
});
