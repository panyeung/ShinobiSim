import type { StoryDef } from '../../engine/story';
import type { StoryDraft } from '../../mods/schema';
import { modStory, storyIssues } from '../../mods/story';
import { extract } from './life-draft';

/** 读出一个故事，或说明哪里不对。编号已经有了就当作修改。 */
export function readStory(text: string): { item: StoryDraft | null; issues: string[] } {
  const raw = extract(text);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { item: null, issues: ['读不出内容。请粘贴一个完整的故事，写在一对花括号里。'] };
  const parsed = modStory.safeParse({ ...raw, type: 'story' });
  if (!parsed.success) return { item: null, issues: parsed.error.issues.map((issue) => `${issue.path.join('.')}：${issue.message}`) };
  return { item: parsed.data, issues: storyIssues(parsed.data as StoryDef).map((issue) => `${issue.at}：${issue.message}`) };
}
