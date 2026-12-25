import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { BASE } from '../../src/engine/content';
import { LORE_DATA } from '../../src/content/lore';
import { KINDS, WORDS, type Kind } from '../../src/ui/lore';
import { checkLore, facts, knownIssues } from '../../tools/lore';

const files = readdirSync('content/lore').map((name) => ({ file: `content/lore/${name}`, raw: JSON.parse(readFileSync(`content/lore/${name}`, 'utf8')) as Record<string, unknown> }));
const plain = (): string[] => [];

describe('风物志的内容', () => {
  it('现有条目全部合格，与生成的模块一致', () => {
    const { issues, entries } = checkLore(files, plain);
    expect(issues).toEqual([]);
    expect(entries).toEqual(LORE_DATA);
  });

  it('写错时逐条指出，写明位置', () => {
    const text = '这一段文字刚好够长，用来检查别的地方有没有写错。';
    const { issues, entries } = checkLore([
      { file: 'content/lore/provinces-p1.json', raw: { id: 'provinces-p1', about: 'provinces:p1', title: '风见原', group: '家族', note: 1, parts: [{ text: '太短。' }, { text, known: { visited: 'p9' } }] } },
      { file: 'content/lore/again.json', raw: { id: 'again', about: 'provinces:p1', title: '风见原', group: '地理', parts: [{ text, known: { lived: { province: 'p1' } } }, { text, known: { wealth: 3 } }] } },
      { file: 'content/lore/x.json', raw: { id: 'x', about: null, title: '历法', group: '杂项', parts: 3 } },
      { file: 'content/lore/y.json', raw: { id: 'y', about: 'seasons:1', title: '', group: '地理', parts: [] } },
      { file: 'content/lore/z.json', raw: [] },
    ], plain);
    expect(entries).toEqual([]);
    const all = issues.map((item) => `${item.file.slice(13)} ${item.at}：${item.message}`).join('\n');
    for (const part of ['provinces-p1.json group：', 'provinces-p1.json note：', 'parts.0.text：要写 20 到 160 个字，现在是 3 个', 'parts.1.known.visited：没有 "p9"', 'again.json about：content/lore/provinces-p1.json 已经写过', 'again.json id：', 'title：标题与',
      'parts.0.known.lived.months：要写 1 到 600 的整数，不能是 空', '没有「wealth」这种条件', '完全相同', '至少要有一段不写 known', 'x.json id：', 'x.json group：不能是 "杂项"', 'x.json parts：', 'y.json about：', 'y.json title：', 'z.json ：一个文件写一篇']) expect(all).toContain(part);
  });

  it('条件的检查：例子都合格，套叠、空组与等于没有的条件不合格', () => {
    for (const [word, spec] of Object.entries(WORDS)) expect(knownIssues({ [word]: spec.example }, 'known'), word).toEqual([]);
    expect(knownIssues({ any: [{ visited: 'p1' }, { age: 30 }] }, 'known')).toEqual([]);
    for (const wrong of [null, {}, 'p1', { visited: 'p1', age: 30 }, { any: [{ visited: 'p1' }] }, { all: [{ visited: 'p1' }, { any: [] }] }, { knowledge: 'k01' }, { rank: { career: 'ninja', at: 1 } }, { ruin: { id: 'u1', how: 'seen' } }, { age: 1.5 }, { creature: 'x1' }]) {
      expect(knownIssues(wrong, 'known').length, JSON.stringify(wrong)).toBeGreaterThan(0);
    }
  });

  it('每样东西都给得出写作时要守的事实', () => {
    for (const kind of Object.keys(KINDS) as Kind[]) for (const item of BASE[kind]) expect(facts(kind, item.id)).toMatch(/^[^。]+。(?!.*undefined)/u);
  });
});
