import type { JSX } from 'preact';
import type { Belief } from '../model';
import { savePrefs, say, useStore } from '../store';
import { beliefText, confidenceText, monthText } from '../text';
import { Observer, PersonLink, Section, Sentence, Tabs, useWorld } from '../parts';

export function IntelPage(): JSX.Element {
  const { world, sim, me, names, all } = useWorld();
  const { prefs } = useStore();
  const truth = (belief: Belief): boolean => {
    switch (belief.topic) {
      case 'location': return world.people[Number(belief.subject)].loc === belief.value && world.people[Number(belief.subject)].died === null;
      case 'alive': return (world.people[Number(belief.subject)].died === null) === (belief.value === 'yes');
      case 'office': return String(world.offices.find((item) => item.settlement === belief.subject)?.holder ?? '') === belief.value;
      case 'ruin': return world.ruins.find((item) => item.id === belief.subject)?.status === belief.value;
      case 'war': return sim.w.wars.some((war) => war.aggressor === belief.subject || war.defender === belief.subject) === (belief.value === 'yes');
    }
  };
  const list = me === null ? [] : [...me.beliefs].sort((a, b) => b.learned - a.learned);
  return (
    <>
      <Section title="视角" aside={<Tabs label="视角" value={prefs.view} options={[['known', '角色所知'], ['all', '全知']]} onChange={(view) => { savePrefs({ view }); say(view === 'all' ? '已切到全知视角。你看到的不会改变角色知道的事。' : '已切到角色所知视角。'); }} />}>
        <p class="muted">「角色所知」只显示你看见或听说的事，可能过时，也可能是错的。「全知」显示世界的真实情况。</p>
      </Section>
      <Section title="你知道的事">
        {me === null ? <Observer /> : list.length === 0 ? <p class="muted">你还没有留意到什么。推进一个月，看看身边的人和事。</p> : (
          <div class="scroll"><table class="table wide"><thead><tr><th>内容</th><th>来源</th><th>何时得知</th><th>可信程度</th>{all && <th>实情</th>}</tr></thead>
            <tbody>{list.map((belief) => (
              <tr key={belief.topic + belief.subject}><td><Sentence parts={beliefText(names, belief.topic, belief.subject, belief.value)} /></td><td>{belief.source === 'witness' ? '亲眼所见' : <>听<PersonLink id={belief.source} />说</>}</td>
                <td>{monthText(belief.learned)}</td><td>{confidenceText(belief)}（{Math.round(belief.confidence / 100)}%）</td>{all && <td>{truth(belief) ? '属实' : '不实或已过时'}</td>}</tr>
            ))}</tbody></table></div>
        )}
      </Section>
    </>
  );
}
