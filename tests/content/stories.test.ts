import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { createContent } from '../../src/engine/registry';
import { STORIES, storyDef, type StoryDef, type StoryStep } from '../../src/engine/story';
import { lockIssues, storyIssues, storyLock, storySchema, storyTexts, type StoryLock } from '../../src/mods/story';

const content = createContent();
const letter = storyDef(content, 'late-letter')!;
const blade = storyDef(content, 'borrowed-blade')!;
/** 改动几步后，检查指出的位置与原因。 */
const found = (def: StoryDef, steps: Record<string, Partial<StoryStep>>, more: Partial<StoryDef> = {}): string[] =>
  storyIssues({ ...def, ...more, steps: { ...def.steps, ...Object.fromEntries(Object.entries(steps).map(([id, step]) => [id, { ...def.steps[id], ...step } as StoryStep])) } }).map(({ at, message }) => `${at}：${message}`);

describe('连环故事的检查', () => {
  it('每个故事都在自己的文件里，生成的模块与文件一致，并通过检查', () => {
    const files = readdirSync('content/stories').map((name) => JSON.parse(readFileSync(`content/stories/${name}`, 'utf8')) as StoryDef);
    expect(files.map((item) => item.id).sort()).toEqual(STORIES.map((item) => item.id).sort());
    for (const item of files) {
      expect(storyDef(content, item.id)).toEqual(item);
      expect(storySchema.safeParse(item).success).toBe(true);
      expect(storyIssues(item)).toEqual([]);
    }
  });

  it('走向：接不上、走不到、走不完、原地绕圈，都写明是哪一步', () => {
    const turn = { past: '{me}走了。', next: 'nowhere' };
    expect(found(letter, { hang: { then: turn } })).toContain('steps.hang.then.next：没有 nowhere 这一步');
    expect(found(letter, { thaw: { then: { past: '{me}走了。', next: 'thaw' } } })).toContain('steps.thaw：从这一步怎样都走不到结局');
    expect(found(letter, { extra: { kind: 'end', title: '多余', text: '{me}走了。' } })).toContain('steps.extra：从开头走不到这一步');
    expect(found(letter, { ask: { fail: { past: '{me}走了。', next: 'ask' } } }).join()).toContain('会原地绕圈：ask、ask');
    // 隔着等待可以重来，但不能在没人理会时没完没了。
    expect(found(letter, { thaw: { then: { past: '{me}走了。', next: 'ask' } } })).toEqual([]);
    expect(found(letter, { thaw: { then: { past: '{me}走了。', next: 'snow' } }, snow: { late: { past: '{me}走了。', next: 'thaw' } } }).join()).toContain('一直不理会时会没完没了');
    expect(found(letter, {}, { first: 'none' }).join()).toContain('没有 none 这一步');
  });

  it('文字与人物：没有的人物、还没定下的地点、去世的人，都会指出来', () => {
    expect(found(letter, { find: { text: '{friend}来了。' } })).toContain('steps.find.text：没有 {friend} 这个人物');
    expect(found(letter, { find: { text: '去{place}。' } }).join()).toContain('steps.find.text：这时可能还没有定下要去的地方');
    expect(found(letter, { sewn: { text: '{me}在{place}。' } }).join()).toContain('steps.sewn.text');
    expect(found(letter, { dark: { text: '{me坐下。' } }).join()).toContain('不成对的花括号');
    expect(found(letter, { dark: { effects: { theirs: { trust: 300 } } } }).join()).toContain('这个故事没有人物');
    expect(found(blade, {}, { roles: { ...blade.roles, other: { cast: 'friend' } } }).join()).toMatch(/另有用处.*要用 with 写明是谁/s);
    expect(found(blade, {}, { roles: { friend: { cast: 'friend', gone: 'wooden' } } }).join()).toContain('去世后（gone）仍会走到这里');
    expect(found(blade, {}, { roles: { friend: { cast: 'pupil', gone: 'relic' } } }).join()).toContain('可能还没有成年');
    const step = letter.steps.read as Extract<StoryStep, { kind: 'choice' }>;
    expect(found(letter, { read: { options: step.options.map((option) => ({ ...option, id: 'late', effects: { energy: 100 } })) } })).toHaveLength(4);
  });

  it('格式写错时一次列全，不止第一处', () => {
    const wrong = { ...letter, title: '', opening: { from: 1, to: 2, chance: 0 }, steps: { ...letter.steps, road: { ...letter.steps.road, to: '东边' }, ask: { ...letter.steps.ask, hard: '难' } } };
    const result = storySchema.safeParse(wrong);
    expect(result.error!.issues.map((issue) => issue.path.join('.'))).toEqual(expect.arrayContaining(['title', 'opening.from', 'opening.chance', 'steps.road.to', 'steps.ask.hard']));
    const wed = { ...letter, steps: { ...letter.steps, dark: { ...letter.steps.dark, effects: { wed: true } } } };
    expect(storySchema.safeParse(wed).success).toBe(false);
  });

  it('文风检查看得到每一段文字', () => {
    const texts = storyTexts(blade).map((item) => item.text);
    for (const [, line] of JSON.stringify(blade).matchAll(/"(?:text|past|label|epilogue|title)":"([^"]+)"/g)) expect(texts).toContain(line);
  });

  it('已发布的步骤、去向和人物不能改动', () => {
    const lock = JSON.parse(readFileSync('content/stories.lock.json', 'utf8')) as StoryLock[];
    expect(lock.length).toBeGreaterThan(0);
    for (const item of lock) expect(lockIssues(item, storyDef(content, item.id))).toEqual([]);
    const { hang: _hang, ...rest } = letter.steps;
    expect(lockIssues(storyLock(letter), { ...letter, steps: rest }).map((item) => item.at)).toEqual(['steps.hang']);
    expect(lockIssues(storyLock(letter), undefined)).toHaveLength(1);
    expect(lockIssues(storyLock(blade), { ...blade, roles: { pal: { cast: 'friend' } } })[0].at).toBe('roles');
    expect(lockIssues(storyLock(letter), { ...letter, steps: { ...letter.steps, hang: letter.steps.sewn } })[0].message).toContain('种类不能从 wait 改成 end');
  });
});
