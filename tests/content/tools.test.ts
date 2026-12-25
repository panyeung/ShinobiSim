import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { LIFE } from '../../src/engine/life';
import { builtinLife, lifeIssues } from '../../src/mods/life';
import { phrase, phraseIssues, PHRASES, type PhraseKey } from '../../src/ui/phrases';
import { PHRASE_DATA } from '../../src/content/phrases';
import { extract, mergeIntoPack, mergePhrases } from '../../tools/content-add';
import { lifeLock, lifeLockIssues, type Lock } from '../../tools/life-lock';

describe('内容文件', () => {
  it('每件人生事件都在自己的文件里，生成的模块与文件一致', () => {
    const files = readdirSync('content/life').map((name) => JSON.parse(readFileSync(`content/life/${name}`, 'utf8')) as { id: string });
    expect(files.map((item) => item.id).sort()).toEqual(LIFE.map((item) => item.id).sort());
    for (const item of files) expect(LIFE.find((event) => event.id === item.id)).toEqual(item);
  });

  it('内置事件通过同一套检查；写错时逐条指出，不止第一处', () => {
    for (const event of LIFE) {
      expect(builtinLife.safeParse(event).success, event.id).toBe(true);
      expect(lifeIssues(event, LIFE), event.id).toEqual([]);
    }
    const base = LIFE.find((item) => item.cast !== null && item.options.some((option) => option.echo?.text.includes('{other}')))!;
    const hidden = { ...base, options: base.options.map((option) => (option.echo?.text.includes('{other}') === true ? { ...option, quiet: true as const, past: '{me}走开了。' } : option)) };
    expect(lifeIssues(hidden, LIFE).join()).toContain('quiet');
    const wrong = { ...LIFE[0], from: 500, to: 100, body: '{other}{from}{', cast: null, kind: 'moment' as const };
    expect(lifeIssues(wrong, LIFE).length).toBeGreaterThanOrEqual(4);
  });

  it('已发布的事件：选项、回响和会单独写进编年史的文字都不能删；早先的记录照旧有效', () => {
    const lock = JSON.parse(readFileSync('content/life.lock.json', 'utf8')) as Lock[];
    for (const item of lock) {
      const event = LIFE.find((entry) => entry.id === item.id)!;
      expect(lifeLockIssues(item, event), item.id).toEqual([]);
    }
    const [event, option] = LIFE.flatMap((def) => def.options.map((item) => [def, item] as const)).find(([, item]) => item.echo?.alone !== undefined && item.echo.legacy !== undefined)!;
    const { id } = option;
    const echo = option.echo!;
    const without = (change: object) => ({ ...event, options: event.options.map((item) => (item.id === id ? { ...item, echo: { ...echo, ...change } } : item)) });
    const at = `options.${id}`;
    expect(lifeLock(event).options[id]).toBe('alone+legacy');
    expect(lifeLockIssues(lifeLock(event), without({ alone: undefined }))).toEqual([{ at, message: expect.stringContaining('alone') as string }]);
    expect(lifeLockIssues(lifeLock(event), without({ legacy: undefined }))).toEqual([{ at, message: expect.stringContaining('legacy') as string }]);
    expect(lifeLockIssues({ id: event.id, options: { [id]: 'legacy' } }, without({ alone: undefined }))).toEqual([]);
    expect(lifeLockIssues({ id: event.id, options: { [id]: true, gone: false } }, event).map((issue) => issue.at)).toEqual(['options']);
    expect(lifeLockIssues(lifeLock(event), { ...event, options: event.options.map((item) => ({ ...item, echo: undefined })) }).length).toBeGreaterThan(0);
  });

  it('说法的检查：槽位齐全、主语在前、结尾正确', () => {
    for (const key of Object.keys(PHRASES)) for (const line of PHRASE_DATA[key as PhraseKey]) expect(phraseIssues(key, line), key).toEqual([]);
    expect(phraseIssues('event.captured', '{me}被俘。')).toEqual(['漏了 {other}']);
    expect(phraseIssues('event.captured', '{other}俘获了{me}。')).toEqual(['必须以 {me} 开头']);
    expect(phraseIssues('event.captured', '{me}被{other}捉到{place}')).toHaveLength(2);
    expect(phraseIssues('story.same_year', '同年，')).toEqual(['是半句话，结尾不要标点']);
    expect(phraseIssues('event.none', '。')).toHaveLength(1);
  });

  it('同一颗种子总选同一句，不同种子会用到每一句', () => {
    const lines = PHRASE_DATA['story.same_year'];
    expect(phrase('story.same_year', 7)).toBe(phrase('story.same_year', 7));
    expect(new Set(Array.from({ length: 60 }, (_, seed) => phrase('story.same_year', seed))).size).toBe(lines.length);
  });

  it('能从模型的回答里取出 JSON，并把新句子并进去', () => {
    expect(extract('好的，如下：\n```json\n[{"id":"a"}]\n```\n希望有帮助。')).toEqual([{ id: 'a' }]);
    expect(extract('<think>先想想 [1, 2] {不是}</think>\n{"id":"b"}')).toEqual({ id: 'b' });
    expect(() => extract('没有')).toThrow();
    const files = { 'a.json': { 'event.retired': ['{me}退隐了。'] } };
    const { count, unknown, bad } = mergePhrases(files, { 'event.retired': ['{me}退隐了。', '{me}不再过问外事。', '{me}走了', 3], 'event.x': ['三'] });
    expect([count, unknown]).toEqual([1, ['event.x']]);
    expect(bad).toEqual(['event.retired「{me}走了」：要以句号结尾', 'event.retired「3」：不是文字']);
    expect(files['a.json']['event.retired']).toEqual(['{me}退隐了。', '{me}不再过问外事。']);
  });
});

it('故事、事件与风物志可以收进剧本包，编号相同的要明说才换掉', () => {
  const pack = { definitions: [{ type: 'story', id: 'a', title: '旧' }, { type: 'lore', id: 'a' }] as unknown[] };
  expect(mergeIntoPack(pack, 'stories', [{ id: 'a', title: '新' }, { id: 'b' }, 5], false)).toMatchObject({ done: ['b'], skipped: [expect.stringContaining('a 已经在包里'), '有一篇没有编号'] });
  expect(mergeIntoPack(pack, 'stories', [{ id: 'a', title: '新' }], true).done).toEqual(['a']);
  expect(mergeIntoPack(pack, 'errands', [{ id: 'a', title: '补网' }], false)).toMatchObject({ done: ['a'], skipped: [] });
  expect(pack.definitions).toEqual([{ type: 'story', id: 'a', title: '新' }, { type: 'lore', id: 'a' }, { type: 'story', id: 'b' }, { type: 'errand', id: 'a', title: '补网' }]);
});
