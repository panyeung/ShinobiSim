import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { childrenOf, closeKin, partnerOf } from '../../engine/systems/family';
import { heirsOf } from '../../engine/systems/death';
import { isElder, wishChoices, wishTarget } from '../../engine/systems/legacy';
import { ageOf, present } from '../../engine/sim';
import type { Person } from '../model';
import { ageText, monthText, wishParts } from '../text';
import type { Wish } from '../../engine/types';
import { Picture } from '../picture';
import { Check, Do, Observer, PersonLink, Section, Select, Sentence, useWorld } from '../parts';
import { act } from '../store';
import { LoreLink } from './lore';

export function FamilyPage(): JSX.Element {
  const { world, content, sim, me, names, all } = useWorld();
  // 退隐时默认交给指定的继承人。
  const [picked, setSuccessor] = useState<number | null>(null);
  const successor = picked ?? world.player.heir ?? -1;
  const [named, setNamed] = useState<number | null>(null);
  const [wished, setWished] = useState<string | null>(null);
  const clans = (
    <Section title="四大家族">
      <ul class="rows">{content.clans.map((clan) => {
        const leader = world.clans.find((item) => item.id === clan.id)?.leader ?? null;
        const members = sim.living.filter((person) => person.clan === clan.id).length;
        return <li key={clan.id}><Picture kind="clans" id={clan.id} /><span><strong>{clan.name}</strong><small>{clan.desc}</small><small>血脉：{names.bloodline(clan.bloodline)}，秘传：{names.technique(clan.technique)}</small></span><span>{all || clan.id === me?.clan ? <>族长 {leader === null ? '空缺' : <PersonLink id={leader} />}，在世 {members} 人</> : <span class="muted">外人不知内情</span>}<LoreLink about={`clans:${clan.id}`} name={clan.name} /></span></li>;
      })}</ul>
    </Section>
  );
  if (me === null) return <><Section title="家族"><Observer /></Section>{clans}</>;
  const partner = partnerOf(sim, me.id);
  const couple = world.couples.find((item) => item.a === me.id || item.b === me.id);
  const children = childrenOf(sim, me.id);
  const grandparents = me.parents.flatMap((id) => sim.person(id).parents);
  const siblings = world.people.filter((person) => person.id !== me.id && person.parents.some((id) => me.parents.includes(id)));
  const grandchildren = children.flatMap((child) => childrenOf(sim, child.id));
  const everyHeir = heirsOf(sim, me.id);
  const heirs = everyHeir.slice(0, 6);
  const { heir, will, charge } = world.player;
  const elder = isElder(sim, me);
  const key = (wish: Wish | null): string => (wish === null ? '' : `${wish.kind}:${wishTarget(wish)}`);
  const choices = elder ? wishChoices(sim, me) : [];
  const chosen = choices.find((wish) => key(wish) === (wished ?? key(will))) ?? null;
  const label = (wish: Wish): string => wishParts(names, wish.kind, wishTarget(wish)).map((part) => (typeof part === 'string' ? part : names.person((part as { person: number }).person))).join('');
  const said = (wish: Wish): JSX.Element => <Sentence parts={wishParts(names, wish.kind, wishTarget(wish))} />;
  const relation = (person: Person): string => {
    const [mine, theirs] = [sim.relation(me.id, person.id), sim.relation(person.id, me.id)];
    return `好感 ${mine.affection}/${theirs.affection}，信任 ${mine.trust}/${theirs.trust}`;
  };
  const suitors = partner !== null ? [] : sim.living.filter((person) => person.id !== me.id && person.loc === me.loc && present(person) && ageOf(world, person) >= 216 && partnerOf(sim, person.id) === null && !closeKin(sim, me, person)).sort((a, b) => sim.relation(b.id, me.id).affection - sim.relation(a.id, me.id).affection).slice(0, 8);
  const row = (title: string, ids: readonly number[]): JSX.Element => <div class="generation"><h3>{title}</h3>{ids.length === 0 ? <p class="muted">无</p> : <ul>{[...new Set(ids)].map((id) => {
    const person = sim.person(id);
    return <li key={id} class={person.died === null ? '' : 'gone'}><PersonLink id={id} /><small>{ageText(ageOf(world, person))}{person.died !== null && '，已故'}</small></li>;
  })}</ul>}</div>;
  return (
    <>
      <Section title="族谱">
        <div class="tree">{row('祖辈', grandparents)}{row('父母', me.parents)}{row('同辈', [me.id, ...siblings.map((item) => item.id)])}{row('子女', children.map((item) => item.id))}{row('孙辈', grandchildren.map((item) => item.id))}</div>
      </Section>
      <Section title="伴侣">
        {partner !== null && couple !== undefined ? (
          <>
            <p><PersonLink id={partner} />，自{monthText(couple.since)}起与你相伴。{couple.due !== null && `你们的孩子预计在${monthText(couple.due)}出生。`}</p>
            <Do command={{ type: 'endPartner' }} tone="bad" confirm="真的要分开吗？">分开</Do>
          </>
        ) : (
          <>
            <p class="muted">双方好感达到 3000、信任达到 2000、都年满十八岁且不是近亲，才会答应。多在一起消磨时间。</p>
            {suitors.length === 0 ? <p class="muted">此地没有合适的人。</p> : <ul class="rows">{suitors.map((person) => <li key={person.id}><span><PersonLink id={person.id} /><small>{relation(person)}（你对他人／他人对你）</small></span><span class="actions"><Do command={{ type: 'spendTime', target: person.id }}>一起消磨时间</Do><Do command={{ type: 'proposePartner', target: person.id }}>结为伴侣</Do></span></li>)}</ul>}
          </>
        )}
        <Check label="愿意要孩子" hint="有伴侣、双方都愿意且同在一地时，孩子才会到来。" value={me.willing} onChange={(willing) => void act({ type: 'setWilling', willing }, willing ? '你愿意要孩子。' : '你暂时不想要孩子。')} />
      </Section>
      <Section title="继承">
        <p>你去世后，故事由{heir === null ? '排在最前的在世者' : '指定的继承人'}继续：</p>
        {heir !== null && <p><PersonLink id={heir} />（已指定）</p>}
        {heirs.length === 0 ? <p class="muted">没有人可以继承。你去世后将成为旁观者。</p> : <ol class="heirs">{heirs.map((person) => <li key={person.id}><PersonLink id={person.id} /><small>{ageText(ageOf(world, person))}</small></li>)}</ol>}
        <h3>退隐</h3>
        <p class="muted">年满四十岁或重病时，可以把故事交给年满十二岁的继承人，自己以普通人的身份继续生活。</p>
        <div class="row">
          <Select label="交给" value={successor} options={[[-1, '无人，改为旁观'] as const, ...everyHeir.map((person) => [person.id, person.name] as const)]} onChange={setSuccessor} />
          <Do command={{ type: 'retire', successor: successor === -1 ? null : successor }} confirm="退隐后不能再操控此人。">退隐</Do>
        </div>
      </Section>
      <Section title="身后事">
        {charge !== null && <p>你身上的遗愿（{names.person(charge.from)}所托）：{said(charge.wish)}。</p>}
        {!elder ? <p class="muted">年满四十岁或重病时，可以指定继承人、立下遗愿。接手的人办成了，会添名声、解心结。</p> : (
          <>
            <p class="muted">指定继承人后，接手操控、文物和往事的就是对方；钱仍先归伴侣。晚年教人只要一半时间，还可以在对方的页面指名传一招。</p>
            <div class="row">
              <Select label="继承人" value={named ?? heir ?? -1} options={[[-1, '按继承顺序'] as const, ...everyHeir.map((person) => [person.id, person.name] as const)]} onChange={setNamed} />
              <Do command={{ type: 'setHeir', heir: (named ?? heir ?? -1) === -1 ? null : named ?? heir }}>指定</Do>
            </div>
            <p>{will === null ? '还没有立遗愿。' : <>已立遗愿：{said(will)}。</>}</p>
            <div class="row">
              <Select label="遗愿" value={key(chosen)} options={[['', '不立'] as const, ...choices.map((wish) => [key(wish), label(wish)] as const)]} onChange={setWished} />
              <Do command={{ type: 'setWill', wish: chosen }}>立下</Do>
            </div>
          </>
        )}
      </Section>
      {clans}
    </>
  );
}
