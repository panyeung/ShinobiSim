import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { ageOf } from '../../engine/sim';
import { beliefOf, concerns } from '../../engine/systems/beliefs';
import { childrenOf } from '../../engine/systems/family';
import { activityText, ageText, healthText, RANK } from '../text';
import { Portrait } from '../doll';
import { Field, PersonLink, Section, Tabs } from '../parts';
import { useSight } from './person';

type Group = 'here' | 'close' | 'heard' | 'living' | 'dead';

export function PeoplePage(): JSX.Element {
  const { world, sim, me, names, all, sees, knows, place } = useSight();
  const [group, setGroup] = useState<Group>(me === null ? 'living' : 'here');
  const [query, setQuery] = useState('');
  const close = me === null ? new Set<number>() : new Set(concerns(sim, me, new Map([[me.id, childrenOf(sim, me.id).map((item) => item.id)]]), new Map([[me.id, world.mentors.map((link) => link.split('>').map(Number)).filter((link) => link.includes(me.id)).map(([a, b]) => (a === me.id ? b : a))]])));
  const groups: [Group, string][] = [...(me === null ? [] : [['here', '同在此地'], ['close', '亲近之人'], ['heard', '有所耳闻']] as [Group, string][]), ...(all ? [['living', '所有在世者'], ['dead', '逝者']] as [Group, string][] : [])];
  const active = groups.some(([key]) => key === group) ? group : groups[0][0];
  const list = world.people.filter((person) => {
    if (query !== '' && !person.name.includes(query)) return false;
    if (person.id === me?.id) return false;
    if (active === 'here') return person.died === null && person.loc === me!.loc && sees(person);
    if (active === 'close') return close.has(person.id);
    if (active === 'heard') return beliefOf(me!, 'location', String(person.id)) !== undefined || beliefOf(me!, 'alive', String(person.id)) !== undefined;
    return active === 'dead' ? person.died !== null : person.died === null;
  });
  return (
    <Section title="人物" aside={<Tabs label="人物分组" value={active} options={groups} onChange={setGroup} />}>
      <Field label="按姓名查找"><input type="search" value={query} onInput={(event) => setQuery(event.currentTarget.value.trim())} /></Field>
      {list.length === 0 ? <p class="muted">这里没有符合条件的人。</p> : (
        <div class="scroll">
          <table class="table wide">
            <thead><tr><th>姓名</th><th>年龄</th><th>家族</th><th>职业</th><th>所在</th><th>正在</th><th>伤病</th></tr></thead>
            <tbody>{list.slice(0, 200).map((person) => {
              const seen = sees(person);
              return (
                <tr key={person.id}>
                  <td><span class="who"><Portrait person={person} size={34} crop="head" seen={seen} exact={knows(person)} /><PersonLink id={person.id} /></span></td><td>{ageText(ageOf(world, person))}</td><td>{names.clan(person.clan)}</td>
                  <td>{person.careers.map((item) => `${RANK[item.rank]}${names.career(item.career)}`).join('、') || '无'}</td>
                  <td>{place(person)}</td><td>{seen && person.died === null ? (person.captive !== null ? '被囚' : activityText(names, person.activity)) : '不清楚'}</td><td>{seen ? healthText(person) : '不清楚'}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
      {list.length > 200 && <p class="muted">只显示前 200 人，共 {list.length} 人。可以输入姓名缩小范围。</p>}
    </Section>
  );
}
