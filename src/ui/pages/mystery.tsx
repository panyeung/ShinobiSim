import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { confrontChance, explorationOdds, heldBy, lacking, power, primeOf } from '../../engine/systems/supernatural';
import { ENTRY_COST, gateProvince } from '../../engine/systems/realms';
import { patronProvince } from '../../engine/systems/pacts';
import type { HolderRef } from '../model';
import { askText, CAPABILITY, CREATURE_GOAL, grantsText, monthText, pactText, percent, RESOURCE, RUIN_STATUS } from '../text';
import { Picture } from '../picture';
import { Do, Facts, PersonLink, Section, Select, useWorld } from '../parts';

const PROVENANCE: Record<string, string> = { recorded: '自遗迹出土', recovered: '自封存处取回', granted: '灵界所赐', inherited: '继承', gifted: '受赠', lost: '下落不明', destroyed: '毁坏' };

export function MysteryPage(): JSX.Element {
  const { world, content, sim, me, names, all } = useWorld();
  const spend = me === null ? [] : world.settlements.filter((item) => sim.can(me, 'spend', item.id));
  const [payer, setPayer] = useState('');
  const from = spend.some((item) => item.id === payer) ? payer : spend[0]?.id ?? world.settlements[0].id;
  /** 有权动用当地存量的，进灵界由公中出材料；其余的人自己花钱买。 */
  const publicCost = (province: string): boolean => { const payer = sim.mainSettlement(province); return me !== null && payer !== undefined && sim.can(me, 'spend', payer.id); };
  const here = (province: string): boolean => me !== null && me.loc === province;
  const holder = (ref: HolderRef): JSX.Element | string => (ref.kind === 'person' ? <PersonLink id={ref.id} /> : ref.kind === 'ruin' ? names.ruin(ref.id) : '无');
  const own = me === null ? [] : heldBy(sim, me.id);
  const pact = me === null ? undefined : world.pacts.find((item) => item.partner === me.id);
  const inside = me === null ? undefined : world.realms.find((item) => item.visitor === me.id);
  const awake = me === null ? undefined : world.awakenings.find((item) => item.person === me.id);
  const patrons = content.pacts.flatMap((kind) => [...world.creatures, ...world.ruins, ...world.realms].filter((item) => patronProvince(sim, kind.id, item.id) !== null && here(patronProvince(sim, kind.id, item.id)!)).map((item) => ({ kind, patron: item.id })));
  const artifacts = world.artifacts.filter((item) => all || (item.holder.kind === 'person' && item.holder.id === me?.id));
  return (
    <>
      {me !== null && (
        <Section title="你身上的异力">
          <Facts items={[
            ['加成', percent(power(sim, me))], ['文物', own.length === 0 ? '无' : own.map((item) => names.artifact(item.id)).join('、')],
            ['契约', pact === undefined ? '无' : `与${names.patron(pact.patron)}的${names.pact(pact.kind)}，到${monthText(pact.until)}${pact.breaches > 0 ? `，已失约 ${pact.breaches} 次` : ''}`],
            ['觉醒', awake === undefined ? '尚未觉醒' : `${names.path(awake.path)}${awake.active ? awake.wear >= primeOf(content.get('paths', awake.path)) ? '，正在衰退' : '' : '，力量已逝'}`],
          ]} />
          {awake === undefined && <ul class="plain ways">{content.paths.map((item) => {
            const missing = lacking(sim, me, item);
            const full = world.awakenings.filter((entry) => entry.path === item.id).length >= 2;
            return (
              <li key={item.id}>{item.name}：{item.desc}
                {item.asks !== undefined && <small>要{item.asks.map((ask) => `${askText(ask, names.thing)}（${missing.includes(ask) ? '还没有' : '已有'}）`).join('，')}。觉醒后{grantsText(item.grants!)}，{primeOf(item)} 个月后衰退。{missing.length === 0 && !full ? '你都有了，只等时机。' : ''}</small>}
                {full && <small>已经有两个人走过这条路，不会再有第三个。</small>}</li>
            );
          })}</ul>}
          {pact !== undefined && <Do command={{ type: 'breakPact' }} tone="bad" confirm="毁约会被对方记住。">毁约</Do>}
          {inside !== undefined && <div class="now"><div><strong>你在{names.realm(inside.id)}中</strong><span>已 {inside.inside} 个月，通过试炼 {inside.passes} 次，失败 {inside.fails} 次。失败三次会被驱逐；第三次通过时可能得到馈赠。</span></div><Do command={{ type: 'leaveRealm' }} tone="main">离开灵界</Do></div>}
        </Section>
      )}
      <Section title="遗迹">
        <p class="muted">探索耗费 200 能量。先打开封印，才能取出封存之物。每处遗迹最多承受六次探索，此后会坍塌。</p>
        <ul class="rows">{world.ruins.map((ruin) => {
          const def = content.get('ruins', ruin.id);
          const seen = all || here(ruin.province);
          const [calm, bold] = [explorationOdds(sim, ruin, false), explorationOdds(sim, ruin, true)];
          return (
            <li key={ruin.id}><Picture kind="ruins" id={ruin.id} /><span><strong>{def.name}</strong>，{names.place(ruin.province)}<small>{def.desc}</small>
              {seen ? <small>{RUIN_STATUS[ruin.status]}，已探索 {ruin.explorations}/6 次。谨慎：得手 {percent(calm.success)}，负伤 {percent(calm.wound)}。大胆：得手 {percent(bold.success)}，负伤 {percent(bold.wound)}，且伤势更重</small> : <small>要到当地才看得清。</small>}</span>
              {here(ruin.province) && <span class="actions"><Do command={{ type: 'explore', ruin: ruin.id, bold: false }} tone="main">谨慎探索</Do><Do command={{ type: 'explore', ruin: ruin.id, bold: true }}>大胆探索</Do></span>}</li>
          );
        })}</ul>
      </Section>
      <Section title="传说生物">
        <ul class="rows">{world.creatures.map((creature) => {
          const def = content.get('creatures', creature.id);
          const seen = all || here(creature.province);
          const grudge = me !== null && creature.memory.some((item) => item.person === me.id && (item.kind === 'attacked' || item.kind === 'broken' || item.kind === 'driven_off'));
          return (
            <li key={creature.id}><Picture kind="creatures" id={creature.id} /><span><strong>{def.name}</strong><small>{def.desc}</small>
              <small>{!creature.alive ? '已死' : seen ? `在${names.place(creature.province)}，${CREATURE_GOAL[creature.goal]}${creature.target === null ? '' : `：${names.person(creature.target)}`}${grudge ? '。它记得你' : ''}${me !== null && creature.goal === 'hunt' && creature.target !== me.id && here(creature.province) ? '。这时赶走它，能护住被追的人' : ''}` : '不知去向'}</small></span>
              {creature.alive && me !== null && here(creature.province) && <span class="actions"><Do command={{ type: 'confront', creature: creature.id, slay: false }}>驱赶（成算 {percent(confrontChance(sim, me, creature))}）</Do><Do command={{ type: 'confront', creature: creature.id, slay: true }} tone="bad" confirm="它一旦死去，就永远不会回来。">猎杀</Do></span>}</li>
          );
        })}</ul>
      </Section>
      <Section title="灵界">
        <ul class="rows">{world.realms.map((realm) => {
          const def = content.get('realms', realm.id);
          const gate = gateProvince(sim, realm);
          return (
            <li key={realm.id}><Picture kind="realms" id={realm.id} /><span><strong>{def.name}</strong><small>{def.desc}</small><small>入口在{names.ruin(def.ruin)}（{names.place(gate)}），{all || here(gate) ? realm.open ? '已开启' : '未开启' : '情况不明'}{all && realm.visitor !== null && <>，<PersonLink id={realm.visitor} />在其中</>}</small></span>
              {here(gate) && <Do command={{ type: 'enterRealm', realm: realm.id }} confirm="里面可能困住你几个月，也可能伤到经络。" tone="main">进入，{publicCost(gate) ? `公中出${RESOURCE.materials}` : `自己出${RESOURCE.coins}`} {ENTRY_COST}</Do>}</li>
          );
        })}</ul>
      </Section>
      {me !== null && (
        <Section title="立约">
          {patrons.length === 0 ? <p class="muted">此地没有可以立约的对象。生物要在「寻找立约之人」时才肯谈，遗迹与灵界要先开启。</p> : (
            <>
              {spend.length > 0 && <Select label="由哪里供奉" value={from} options={spend.map((item) => [item.id, item.name] as const)} onChange={setPayer} />}
              <ul class="rows">{patrons.map(({ kind, patron }) => <li key={kind.id + patron}><span><strong>{names.patron(patron)}的{kind.name}</strong><small>{kind.desc}每月供奉{RESOURCE[kind.resource]} {kind.tithe}，为期 {kind.term} 个月。守约时{pactText(kind)}</small></span><Do command={{ type: 'offerPact', kind: kind.id, patron, settlement: from }}>立约</Do></li>)}</ul>
            </>
          )}
        </Section>
      )}
      <Section title="文物">
        {!all && <p class="muted">你只清楚自己手中的文物。</p>}
        {artifacts.length === 0 ? <p class="muted">没有文物。</p> : artifacts.map((item) => {
          const def = content.get('artifacts', item.id);
          return (
            <details key={item.id}><summary><strong>{def.name}</strong>，{CAPABILITY[def.capability]}，加成 {percent(def.band)}，{item.status === 'intact' ? <>在{holder(item.holder)}</> : item.status === 'lost' ? '下落不明' : '已毁'}</summary>
              <Picture kind="artifacts" id={item.id} /><p>{def.desc}</p><ol class="plain">{item.provenance.map((entry, index) => <li key={index}>{monthText(entry.month)}：{PROVENANCE[entry.kind]}，{holder(entry.to)}</li>)}</ol></details>
          );
        })}
      </Section>
    </>
  );
}
