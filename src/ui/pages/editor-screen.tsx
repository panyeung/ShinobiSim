import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { set } from '../store';
import { Button } from '../parts';

/** 模组编辑器带着整套校验，只有做模组的人用得到，打开时才载入。 */
let Editor: (() => JSX.Element) | null = null;

export function EditorScreen(): JSX.Element {
  const [, bump] = useState(0);
  const [failed, setFailed] = useState(false);
  const load = (): void => {
    if (Editor !== null) return;
    setFailed(false);
    import('./editor').then((module) => {
      Editor = module.EditorPage;
      bump((value) => value + 1);
    }, () => setFailed(true));
  };
  useEffect(load, []);
  if (Editor !== null) return <Editor />;
  return (
    <main class="page narrow">
      <p role="status">{failed ? '编辑器没有载入成功。草稿还在本机，接上网络后再试。' : '正在打开编辑器。'}</p>
      <div class="actions">{failed && <Button tone="main" onClick={load}>再试一次</Button>}<Button onClick={() => set({ screen: 'mods', draft: null })}>返回</Button></div>
    </main>
  );
}
