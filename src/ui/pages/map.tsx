import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { findPath, present } from '../../engine/sim';
import { ratesOf } from '../../engine/systems/economy';
import { beliefOf } from '../../engine/systems/beliefs';
import type { Province } from '../../engine/content';
import { confidenceText, CREATURE_GOAL, monthText, RESOURCE, RUIN_STATUS } from '../text';
import { Picture } from '../picture';
import { placed } from '../map-layout';
import { Do, Facts, PersonLink, Section, useWorld } from '../parts';
import { LoreLink, useFocus } from './lore';

/** 两点之间按月数落针：一针一个月。 */
function stitches(a: Province, b: Province, months: number): { x1: number; y1: number; x2: number; y2: number }[] {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const length = Math.hypot(dx, dy);
  const [ux, uy] = [dx / length, dy / length];
  const [from, to] = [36, length - 36];
  const step = (to - from) / months;
  const gap = Math.min(16, step * 0.3);
  return Array.from({ length: months }, (_, index) => {
    const [s, e] = [from + index * step + gap / 2, from + (index + 1) * step - gap / 2];
    return { x1: a.x + ux * s, y1: a.y + uy * s, x2: a.x + ux * e, y2: a.y + uy * e };
  });
}

export function StitchMap({ provinces: listed, routes, marks = {}, chosen = null, here = null, path = [], onChoose }: {
  provinces: readonly Province[]; routes: readonly { id: string; a: string; b: string; months: number }[]; marks?: Record<string, string>; chosen?: string | null; here?: string | null; path?: readonly string[]; onChoose?: (id: string) => void;
}): JSX.Element {
  const provinces = useMemo(() => placed(listed, routes), [listed, routes]);
  const at = (id: string): Province => provinces.find((item) => item.id === id)!;
  const onPath = (a: string, b: string): boolean => path.some((id, index) => index > 0 && ((id === a && path[index - 1] === b) || (id === b && path[index - 1] === a)));
  return (
    <svg class="map" viewBox="60 40 720 444" role="group" aria-label="各省与道路">
      {routes.map((route) => (
        <g key={route.id} class={`route${onPath(route.a, route.b) ? ' on' : ''}`}><title>{`${at(route.a).name}到${at(route.b).name}，${route.months} 个月`}</title>
          {stitches(at(route.a), at(route.b), route.months).map((line, index) => <line key={index} {...line} />)}</g>
      ))}
      {provinces.map((item) => (
        <g key={item.id} class={`province${chosen === item.id ? ' chosen' : ''}${here === item.id ? ' here' : ''}`} transform={`translate(${item.x} ${item.y})`}
          {...(onChoose === undefined ? {} : { role: 'button', tabindex: 0, 'aria-pressed': chosen === item.id, 'aria-label': `${item.name}${here === item.id ? '，你在这里' : ''}`, onClick: () => onChoose(item.id), onKeyDown: (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onChoose(item.id); } } })}>
          <circle r="26" />
          <path class="glyph" d={GLYPH[item.id] ?? GLYPH.other} />
          <text y="46">{item.name}</text>
          {marks[item.id] !== undefined && <text class="mark" y="62">{marks[item.id]}</text>}
        </g>
      ))}
    </svg>
  );
}

/** 每省一个刺子纹样，线条走向取自地形。由内容写成的省都用最后这一个。 */
const GLYPH: Record<string, string> = {
  p1: 'M-14 8q4-14 7 0M-4 10q4-20 8 0M7 8q4-14 7 0', p2: 'M-15-6q7.5-7 15 0t15 0M-15 3q7.5-7 15 0t15 0M-15 12q7.5-7 15 0t15 0',
  p3: 'M-15-10L-3 12M15-10L3 12M-9-10L0 6L9-10', p4: 'M-15 10L-4-11L3 2L8-6L15 10M-8-3L-4 0L0-4', p5: 'M-15 10h30M-12 4h24M-8-2h16M-4-8h8',
  p6: 'M-15 8q8-10 15-2t15-4M-15 0q8-10 15-2t15-4M8-12a4 4 0 1 0 .1 0', p7: 'M-8 6v-9a8 8 0 0 1 16 0v9zM-12 6h24M0 6v5', p8: 'M-15-9h16v19M1-3l7 3M1 4l12 5M8-10l4 3 4-3',
  other: 'M-13 0L0-13L13 0L0 13zM-6 0L0-6L6 0L0 6z',
};

export function MapPage(): JSX.Element {
  const { world, content, sim, me, names, all } = useWorld();
  const focus = useFocus('provinces');
  const [chosen, choose] = useState<string>(focus ?? (me !== null && me.loc.startsWith('p') ? me.loc : 'p1'));
  const here = me !== null && me.loc.startsWith('p') ? me.loc : null;
  const seen = all || here === chosen;
  const province = content.get('provinces', chosen);
  const route = here === null || here === chosen ? null : findPath(content, here, chosen);
  const settlements = sim.local(chosen);
  const ruins = world.ruins.filter((item) => item.province === chosen);
  const creatures = world.creatures.filter((item) => item.alive && item.province === chosen);
  const people = sim.living.filter((person) => person.loc === chosen && person.id !== me?.id && present(person));
  const marks = Object.fromEntries(content.provinces.map((item) => [item.id, sim.local(item.id).map((entry) => sim.nationOf(entry.id)?.name).filter((name, index, list) => name !== undefined && list.indexOf(name) === index).join('、')]).filter(([, name]) => name !== ''));
  return (
    <>
      <StitchMap provinces={content.provinces} routes={content.routes} marks={marks} chosen={chosen} here={here} path={route?.path} onChoose={choose} />
      <p class="caption">一针是一个月的路程。{here === null ? '' : `你在${names.place(here)}。`}</p>
      <Section title={province.name} aside={<span class="muted">{province.terrain}<LoreLink about={`provinces:${chosen}`} name={province.name} /></span>}>
        <Picture kind="places" id={chosen} />
        <p class="prose">{province.desc}</p>
        {route !== null && <div class="actions"><Do command={{ type: 'travel', to: chosen }} tone="main">动身前往，{route.months} 个月</Do><span class="muted">途经{route.path.slice(1).map(names.place).join('、')}</span></div>}
        {settlements.length === 0 && <p class="muted">没有定居点。</p>}
        {settlements.map((item) => {
          const holder = world.offices.find((office) => office.settlement === item.id)?.holder ?? null;
          const rates = ratesOf(sim, item.id);
          const known = me === null ? undefined : beliefOf(me, 'office', item.id);
          return (
            <div key={item.id} class="block">
              <h3>{item.name}<small>{sim.nationOf(item.id)?.name ?? '无主之地'}</small></h3>
              {seen ? (
                <Facts items={[['人口', item.population], [RESOURCE.food, `${item.stock.food}（每月 +${rates.foodMade} −${rates.foodUsed}）`], [RESOURCE.materials, `${item.stock.materials}（每月 +${rates.materialsMade} −${rates.materialsUsed}）`], [RESOURCE.coins, item.stock.coins],
                  ['主事', holder === null ? '空缺' : <PersonLink id={holder} />], ['机构', world.institutions.filter((entry) => entry.settlement === item.id).map((entry) => names.blueprint(entry.blueprint)).join('、') || '无']]} />
              ) : <p class="muted">{known === undefined ? '你不清楚那里的近况。' : `据说由${known.value === '' ? '无人' : names.person(Number(known.value))}主事（${confidenceText(known)}，${monthText(known.learned)}听说）。`}</p>}
            </div>
          );
        })}
        {ruins.map((ruin) => {
          const belief = me === null ? undefined : beliefOf(me, 'ruin', ruin.id);
          return <p key={ruin.id}>此地有遗迹「{names.ruin(ruin.id)}」，{seen ? RUIN_STATUS[ruin.status] : belief === undefined ? '情况不明' : `据说${RUIN_STATUS[belief.value]}`}。</p>;
        })}
        {seen && creatures.map((creature) => <p key={creature.id}>{names.creature(creature.id)}正在此地，{CREATURE_GOAL[creature.goal]}。</p>)}
        {seen && <><h3>在此地的人</h3>{people.length === 0 ? <p class="muted">没有别人。</p> : <p class="people">{people.map((person) => <PersonLink key={person.id} id={person.id} />)}</p>}</>}
      </Section>
    </>
  );
}
