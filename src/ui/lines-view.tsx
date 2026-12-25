import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { Contract, Person } from '../engine/types';
import { canTalk, jobLine, sceneLine, talkLine, withMods, type LineEntry } from './lines';
import { useWorld } from './parts';

/** 句子会越写越多，单独下载；程序一启动就去取，打开世界时一般已经到了。 */
interface Loaded { talk: readonly LineEntry[]; scenes: readonly LineEntry[]; jobs: readonly LineEntry[] }
let loaded: Loaded | null = null;
let loading: Promise<unknown> | null = null;
function fetchLines(): Promise<unknown> {
  loading ??= Promise.all([import('../content/talk'), import('../content/scenes'), import('../content/jobs')])
    .then(([talk, scenes, jobs]) => { loaded = { talk: talk.TALK_DATA, scenes: scenes.SCENE_DATA, jobs: jobs.JOB_DATA }; })
    .catch((error: unknown) => {
      loading = null;
      throw error;
    });
  return loading;
}
fetchLines().catch(() => undefined);

/** 没取到时不打扰玩家：少一句话不影响游戏，下次打开再试。 */
function useLines(): { lines: Loaded | null; failed: boolean } {
  const [, bump] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => { if (loaded === null) fetchLines().then(() => bump((value) => value + 1), () => setFailed(true)); }, []);
  return { lines: loaded, failed };
}

export function TalkLine({ person }: { person: Person }): JSX.Element | null {
  const { world, sim, names, events, me, game } = useWorld();
  const { lines, failed } = useLines();
  if (failed || !canTalk(world, me, person)) return null;
  const text = lines === null ? null : talkLine(sim, names, events, withMods('talk', lines.talk, game.mods), me, person);
  if (lines !== null && text === null) return null;
  return <blockquote class="talk" aria-busy={lines === null}>{text !== null && `「${text}」`}</blockquote>;
}

export function SceneLine(): JSX.Element | null {
  const { sim, names, events, me, game } = useWorld();
  const { lines, failed } = useLines();
  if (failed || me === null) return null;
  const text = lines === null ? null : sceneLine(sim, names, events, withMods('scenes', lines.scenes, game.mods), me);
  if (lines !== null && text === null) return null;
  return <p class="scene" aria-busy={lines === null}>{text}</p>;
}

/** 这份合约为什么发出来。没有写到的就不显示，合约本身照样看得懂。 */
export function JobLine({ contract }: { contract: Contract }): JSX.Element | null {
  const { sim, names, game } = useWorld();
  const { lines } = useLines();
  const text = lines === null ? null : jobLine(sim, names, withMods('jobs', lines.jobs, game.mods), contract);
  return text === null ? null : <small class="cause">{text}</small>;
}
