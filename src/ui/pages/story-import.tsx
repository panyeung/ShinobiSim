import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { MOD_LIMITS, type Definition, type StoryDraft } from '../../mods/schema';
import { readStory } from './story-draft';
import { say } from '../store';
import { Button, Dialog } from '../parts';

function StoryDialog({ start, onAdd, onClose }: { start: string; onAdd: (item: StoryDraft) => void; onClose: () => void }): JSX.Element {
  const [text, setText] = useState(start);
  const { item, issues } = useMemo(() => (text.trim() === '' ? { item: null, issues: [] } : readStory(text)), [text]);
  return (
    <Dialog title={start === '' ? '粘贴连环故事' : '修改连环故事'} onClose={onClose}>
      <label class="field"><span>故事的 JSON</span><textarea rows={14} spellcheck={false} value={text} onInput={(event) => setText(event.currentTarget.value)} /><small>编号与已有的故事相同时，会换掉那一个。</small></label>
      {issues.length > 0 && <ul class="plain error" role="alert">{issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
      {item !== null && issues.length === 0 && <p class="good">「{item.title}」没有发现问题。</p>}
      <div class="actions"><Button tone="main" disabled={item === null || issues.length > 0} onClick={() => onAdd(item!)}>放进模组</Button></div>
    </Dialog>
  );
}

/** 编辑器里的连环故事：步骤太多，不做成表单，只收 JSON 并检查。 */
export function StoryList({ definitions, broken, onChange }: { definitions: readonly Definition[]; broken: Definition | undefined; onChange: (next: Definition[]) => void }): JSX.Element {
  const [open, setOpen] = useState<string | null>(null);
  const stories = definitions.filter((item): item is StoryDraft => item.type === 'story');
  const add = (item: StoryDraft): void => {
    const at = definitions.findIndex((old) => old.type === 'story' && old.id === item.id);
    onChange(at < 0 ? [...definitions, item] : definitions.toSpliced(at, 1, item));
    setOpen(null);
    say(`「${item.title}」已放进模组。`);
  };
  return (
    <>
      <h3>连环故事</h3>
      <p class="muted">分几步走的故事，由玩家扮演的人物经历。用 JSON 写好再粘贴进来。</p>
      {stories.map((item) => {
        const steps = Object.values(item.steps);
        return (
          <div key={item.id} class="now">
            <div><strong>{item.title}</strong><span class={broken === item ? 'error' : undefined}>{steps.length} 步，{steps.filter((step) => step.kind === 'end').length} 个结局</span></div>
            <div class="actions"><Button onClick={() => setOpen(JSON.stringify(item, null, 2))}>修改</Button><Button tone="bad" onClick={() => onChange(definitions.filter((old) => old !== item))}>删除「{item.title}」</Button></div>
          </div>
        );
      })}
      <Button disabled={stories.length >= MOD_LIMITS.stories} onClick={() => setOpen('')}>粘贴连环故事</Button>
      {open !== null && <StoryDialog start={open} onAdd={add} onClose={() => setOpen(null)} />}
    </>
  );
}
