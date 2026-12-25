import { describe, expect, it } from 'vitest';
import { assignFaces, faceOf, IMAGE_KINDS, imageIssues, nearestStage, stageOf } from '../../src/ui/image-spec';
import { createContent } from '../../src/engine/registry';
import { createWorld } from '../../src/engine/worldgen';

const person = (id: number, born: number, died: number | null = null) => ({ id, born, died });

describe('图像', () => {
  it('在世的人不共用一张脸，去世后才让给之后出生的人', () => {
    const people = [person(0, -300, 10), person(1, -200), person(2, 5), person(3, 20), person(4, 30)];
    const faces = assignFaces({ seed: 'x', people }, ['a', 'b']);
    expect(new Set([faces.get(0), faces.get(1)])).toEqual(new Set(['a', 'b']));
    expect(faces.has(2)).toBe(false);
    expect(faces.get(3)).toBe(faces.get(0));
    expect(faces.has(4)).toBe(false);
  });

  it('一个人的脸一生不变：后来的生死不改变先前的分配', () => {
    const sets = Array.from({ length: 6 }, (_, index) => `set-${index}`);
    const early = [person(0, -300), person(1, -200), person(2, -100), person(3, 5)];
    const late = [person(0, -300, 40), person(1, -200, 6), person(2, -100), person(3, 5, 90), person(4, 41), person(5, 95)];
    const before = assignFaces({ seed: 's', people: early }, sets);
    const after = assignFaces({ seed: 's', people: late }, sets);
    for (const [id, face] of before) expect(after.get(id)).toBe(face);
  });

  it('按年纪换图，缺的用最接近的一张；没有画像时为空', () => {
    expect([0, 12 * 12, 13 * 12, 20 * 12, 55 * 12].map(stageOf)).toEqual(['child', 'child', 'youth', 'adult', 'elder']);
    expect(nearestStage('child', ['adult', 'elder'])).toBe('adult');
    expect(nearestStage('elder', ['child', 'youth', 'adult'])).toBe('adult');
    expect(nearestStage('child', [])).toBeNull();
    const { world } = createWorld(createContent(), { seed: 'faces', start: 0, scenario: null })!;
    expect(faceOf(world, world.people[0], {})).toBeNull();
    const again = createWorld(createContent(), { seed: 'faces', start: 0, scenario: null })!.world;
    expect(again.people.filter((item) => faceOf(again, item, { one: ['adult'], two: ['adult', 'elder'] }) !== null)).toHaveLength(2);
  });

  it('指出放错地方、尺寸不对和过大的图', () => {
    const ids = { places: ['p1'], events: [], stories: [], clans: [], ruins: [], creatures: [], realms: [], artifacts: [], lore: [] };
    const good = { ...IMAGE_KINDS.places, path: 'places/p1.webp', bytes: 1000 };
    expect(imageIssues(good, ids)).toEqual([]);
    expect(imageIssues({ ...good, path: 'places/p9.png', width: 5, bytes: 999_999 }, ids)).toHaveLength(4);
    expect(imageIssues({ ...good, path: 'cats/p1.webp' }, ids)).toHaveLength(1);
    const face = { ...IMAGE_KINDS.people, bytes: 1 };
    expect(imageIssues({ ...face, path: 'people/person-01/adult.webp' }, ids)).toEqual([]);
    expect(imageIssues({ ...face, path: 'people/person-01/old.webp' }, ids)).toHaveLength(1);
    expect(imageIssues({ ...face, path: 'people/adult.webp' }, ids)).toHaveLength(1);
  });
});
