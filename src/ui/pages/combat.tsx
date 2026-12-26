import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { DEFAULT_ORDERS, fighterProblem } from '../../engine/systems/combat';
import { power } from '../../engine/systems/supernatural';
import { gradeOf } from '../../engine/systems/grade';
import { allyProblem } from '../../engine/commands';
import { ATTRS } from '../../engine/types';
import { effective } from '../../engine/sim';
import type { CombatMode, GameEvent, Objective, Order, OrderAction, OrderCondition } from '../model';
import { ACTION, ATTR, battleText, eventText, healthText, MODE, monthText, OBJECTIVE, percent, WHEN } from '../text';
import { reasonText } from '../../engine/reasons';
import { Button, Check, Do, NumberField, Observer, PersonLink, Section, Select, Sentence, Tabs, useWorld } from '../parts';

export function CombatLog({ event }: { event: GameEvent }): JSX.Element {
  const { names } = useWorld();
  const lines = battleText(names, event);
  const rounds = [...new Set(lines.map((line) => line.round))];
  return (
    <details class="log">
      <summary><time>{monthText(event.month)}</time> <Sentence parts={eventText(names, event)} /></summary>
      {rounds.map((round) => <div key={round}><h4>第 {round} 回合</h4><ol class="plain">{lines.filter((line) => line.round === round).map((line, index) => <li key={index}><Sentence parts={line.parts} /></li>)}</ol></div>)}
    </details>
  );
}

function Orders(): JSX.Element {
  const { world, content, me } = useWorld();
  const [orders, setOrders] = useState<Order[]>(() => world.player.orders.map((item) => ({ ...item })));
  const edit = (index: number, patch: Partial<Order>): void => setOrders(orders.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const move = (index: number, by: number): void => {
    const next = [...orders];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setOrders(next);
  };
  const last = orders.length - 1;
  return (
    <Section title="临阵章法">
      <p class="muted">交锋时每回合自上而下，执行第一条做得到的。最后一条固定为防守。</p>
      <ol class="orders">{orders.map((item, index) => (
        <li key={index}>
          {index === last ? <span>其余时候防守</span> : (
            <>
              <Select label="当" value={item.when} options={Object.entries(WHEN) as [OrderCondition, string][]} onChange={(when) => edit(index, { when })} />
              {(item.when === 'energy_below' || item.when === 'vitality_below') && <NumberField label="数值" value={item.threshold} min={0} max={1000} onChange={(threshold) => edit(index, { threshold })} />}
              <Select label="就" value={item.action} options={Object.entries(ACTION) as [OrderAction, string][]} onChange={(action) => edit(index, { action, technique: null })} />
              {item.action === 'strike' && <Select label="技法" value={item.technique ?? ''} options={[['', '自动选择'] as const, ...content.techniques.filter((entry) => me!.techniques.includes(entry.id)).map((entry) => [entry.id, `${entry.name}（${gradeOf(entry)}）`] as const)]} onChange={(value) => edit(index, { technique: value === '' ? null : value })} />}
              <span class="tools"><Button tone="plain" disabled={index === 0} label="上移" onClick={() => move(index, -1)}>↑</Button><Button tone="plain" disabled={index >= last - 1} label="下移" onClick={() => move(index, 1)}>↓</Button><Button tone="plain" onClick={() => setOrders(orders.filter((_, i) => i !== index))}>删除</Button></span>
            </>
          )}
        </li>
      ))}</ol>
      <div class="actions">
        <Button disabled={orders.length >= 8} onClick={() => setOrders([{ when: 'vitality_below', threshold: 300, action: 'retreat', technique: null }, ...orders])}>加一条</Button>
        <Button tone="plain" onClick={() => setOrders(DEFAULT_ORDERS.map((item) => ({ ...item })))}>恢复默认</Button>
        <Do command={{ type: 'setOrders', orders }} tone="main" done="章法已定。">存下章法</Do>
      </div>
    </Section>
  );
}

export function CombatPage(): JSX.Element {
  const { sim, me, events } = useWorld();
  const [mode, setMode] = useState<CombatMode>('sparring');
  const [objective, setObjective] = useState<Objective>('defeat');
  const [allies, setAllies] = useState<number[]>([]);
  const [enemies, setEnemies] = useState<number[]>([]);
  if (me === null) return <Section title="交锋"><Observer /></Section>;
  const around = sim.living.filter((person) => person.id !== me.id && person.loc === me.loc && person.captive === null && person.activity?.kind !== 'travel');
  const here = new Set(around.map((person) => person.id));
  const [ours, theirs] = [allies.filter((id) => here.has(id)), enemies.filter((id) => here.has(id))];
  const toggle = (list: number[], change: (value: number[]) => void, id: number, on: boolean): void => change(on ? [...list, id] : list.filter((item) => item !== id));
  const gap = (id: number): string => ATTRS.map((attr) => `${ATTR[attr]} ${Math.round(effective(sim.person(id), attr) / 1000)}`).join('，');
  const captives = sim.living.filter((person) => person.captive?.by === me.id);
  const fights = events.filter((event) => event.type === 'combat' && event.who.includes(me.id)).slice(-10).reverse();
  return (
    <>
      <Section title="交锋">
        <Tabs label="方式" value={mode} options={Object.entries(MODE) as [CombatMode, string][]} onChange={(value) => { setMode(value); if (value === 'sparring') setObjective('defeat'); }} />
        <p class="muted">{mode === 'sparring' ? '点到为止，最多留下轻伤，彼此会更熟悉。' : '真刀真枪。会结仇，可能重伤、被俘；只有「处决」才会致死。'}每个月世上至多发生一场交锋。</p>
        {mode === 'hostile' && <Select label="目的" value={objective} options={Object.entries(OBJECTIVE) as [Objective, string][]} onChange={setObjective} />}
        <p>你：{gap(me.id)}，生命 {me.vitality}{power(sim, me) > 0 && `，超自然加成 ${percent(power(sim, me))}`}</p>
        {around.length === 0 ? <p class="muted">此地没有别人。</p> : (
          <div class="scroll"><table class="table wide"><thead><tr><th>人物</th><th>大致实力（满分 10）</th><th>伤势</th><th>对手</th><th>同伴</th></tr></thead>
            <tbody>{around.map((person) => {
              const problem = fighterProblem(sim, person, mode);
              return (
                <tr key={person.id}><td><PersonLink id={person.id} /></td><td>{gap(person.id)}</td><td>{healthText(person)}</td>
                  {problem !== null ? <td colSpan={2} class="muted">{reasonText(problem)}</td> : (
                    <><td><Check label="对手" value={theirs.includes(person.id)} onChange={(on) => { toggle(theirs, setEnemies, person.id, on); if (on) toggle(ours, setAllies, person.id, false); }} /></td>
                      <td>{allyProblem(sim, person, me) === null ? <Check label="同伴" value={ours.includes(person.id)} onChange={(on) => { toggle(ours, setAllies, person.id, on); if (on) toggle(theirs, setEnemies, person.id, false); }} /> : <span class="muted">不愿相助</span>}</td></>
                  )}</tr>
              );
            })}</tbody></table></div>
        )}
        <p>最多三名对手、两名同伴。已选对手 {theirs.length}，同伴 {ours.length}。</p>
        {theirs.length === 0 ? <p class="muted">先在表中选出对手。</p> : <Do command={{ type: 'fight', mode, objective, allies: ours, enemies: theirs }} tone={mode === 'hostile' ? 'bad' : 'main'} {...(mode === 'hostile' ? { confirm: '这会结下仇怨，确定动手？' } : {})}>{mode === 'hostile' ? '动手' : '开始切磋'}</Do>}
      </Section>
      {captives.length > 0 && <Section title="你囚禁的人"><ul class="rows">{captives.map((person) => <li key={person.id}><PersonLink id={person.id} /><Do command={{ type: 'release', captive: person.id }}>释放</Do></li>)}</ul></Section>}
      <Orders />
      <Section title="战报">{fights.length === 0 ? <p class="muted">你还没有与人交过手。</p> : fights.map((event) => <CombatLog key={event.id} event={event} />)}</Section>
    </>
  );
}
