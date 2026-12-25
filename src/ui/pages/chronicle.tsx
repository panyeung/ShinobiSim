import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import type { GameEvent } from '../model';
import { useStore } from '../store';
import { eventText, plain, TOPIC, TOPICS } from '../text';
import { Button, Check, EventList, Field, Section, Select, useWorld } from '../parts';
import { CombatLog } from './combat';

const PAGE = 150;

/** 按时间顺序切段：战斗单独成段（可展开战报），其余相邻事件合成一段。 */
function runs(events: readonly GameEvent[]): GameEvent[][] {
  const out: GameEvent[][] = [];
  for (const event of events) {
    const last = out.at(-1);
    if (last === undefined || event.type === 'combat' || last[0].type === 'combat') out.push([event]);
    else last.push(event);
  }
  return out;
}

export function ChroniclePage(): JSX.Element {
  const { world, me, names, events, all } = useWorld();
  const { prefs } = useStore();
  const [topic, setTopic] = useState('');
  const [query, setQuery] = useState('');
  const [mine, setMine] = useState(false);
  const [major, setMajor] = useState(me === null || prefs.view === 'all');
  const [count, setCount] = useState(PAGE);
  const found = useMemo(() => {
    const out = [];
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const event = events[i];
      const own = me !== null && event.who.includes(me.id);
      if (!all && !own && event.weight < 3) continue;
      if ((mine && !own) || (major && event.weight < 2) || (topic !== '' && (TOPIC[event.type] ?? '其他') !== topic)) continue;
      if (query !== '' && !plain(world, eventText(names, event)).includes(query)) continue;
      out.push(event);
    }
    return out;
  }, [events, topic, query, mine, major, all]);
  const shown = found.slice(0, count);
  const years = [...new Set(shown.map((event) => Math.floor(event.month / 12)))];
  return (
    <Section title="编年史" aside={<span class="muted">{found.length} 条</span>}>
      <p class="muted">{all ? '这里记着世界上发生过的一切。' : '只记着你经历的事和传遍各地的大事。切到全知视角可以翻看全部。'}</p>
      <div class="row">
        <Select label="主题" value={topic} options={[['', '全部'] as const, ...TOPICS.map((item) => [item, item] as const)]} onChange={(value) => { setTopic(value); setCount(PAGE); }} />
        <Field label="查找文字"><input type="search" value={query} onInput={(event) => { setQuery(event.currentTarget.value.trim()); setCount(PAGE); }} /></Field>
        {me !== null && <Check label="只看与我有关的" value={mine} onChange={setMine} />}
        <Check label="略去日常琐事" value={major} onChange={setMajor} />
      </div>
      {shown.length === 0 && <p class="muted">没有符合条件的记录。</p>}
      {years.map((year) => {
        const inside = shown.filter((event) => Math.floor(event.month / 12) === year);
        return (
          <div key={year} class="year"><h3 aria-label={`第 ${year + 1} 年`}><span aria-hidden="true">第</span><span aria-hidden="true">{year + 1}</span><span aria-hidden="true">年</span></h3><div>
            {runs(inside).map((run) => (run[0].type === 'combat' ? <CombatLog key={run[0].id} event={run[0]} /> : <EventList key={run[0].id} events={run} />))}
          </div></div>
        );
      })}
      {found.length > count && <Button onClick={() => setCount(count + PAGE)}>再往前翻</Button>}
    </Section>
  );
}
