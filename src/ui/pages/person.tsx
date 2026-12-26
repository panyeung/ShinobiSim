import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { ATTRS, AXES, CHAKRA_TRAITS, RELATION_DIMENSIONS, SKILLS, type Person, type Skill } from '../../engine/types';
import { ageOf, effective, energyCap, inRealm, masteryBP, present, traveling, vitalityCap } from '../../engine/sim';
import { chakraMax, geneCap } from '../../engine/systems/chakra';
import { childrenOf, partnerOf } from '../../engine/systems/family';
import { heldBy } from '../../engine/systems/supernatural';
import { treatmentChance, treatmentOptions } from '../../engine/systems/health';
import { lifeDef, lifeOption } from '../../engine/life';
import { beliefOf } from '../../engine/systems/beliefs';
import { biography, biographyText, lived } from '../biography';
import { poster } from '../poster';
import { look } from '../portrait';
import { Portrait } from '../doll';
import { TalkLine } from '../lines-view';
import { faceUrl } from '../images';
import { attempt, download, say, set } from '../store';
import { ageText, AREA, ATTR, AXIS, CHAKRA, CONDITION, confidenceText, fill, healthText, level, monthText, percent, RANK, RELATION, renownText, SKILL, activityText, plain } from '../text';
import type { Area, ConditionKind } from '../model';
import { Button, Dialog, Do, EventList, Facts, Meter, PersonLink, Section, Select, Sentence, Tabs, useWorld } from '../parts';

/** 「角色所知」视角下，能否直接看到此人。 */
export function useSight() {
  const view = useWorld();
  const { me, all, world, names, events } = view;
  const past = useMemo(() => lived(events), [events]);
  /** 自己，或自己曾经走完的一生。 */
  const knows = (person: Person): boolean => all || me === null || person.id === me.id || (person.died !== null && past.has(person.id));
  const sees = (person: Person): boolean => knows(person) || (me !== null && (person.loc === me.loc && !traveling(person) && !traveling(me) && person.died === null));
  const place = (person: Person): string => {
    if (sees(person)) return person.died !== null ? '已故' : traveling(person) ? `旅途中，${names.place(person.loc)}一带` : names.place(person.loc);
    const death = me === null ? undefined : beliefOf(me, 'alive', String(person.id));
    if (death?.value === 'no') return `据说已故（${confidenceText(death)}）`;
    const belief = me === null ? undefined : beliefOf(me, 'location', String(person.id));
    return belief === undefined ? '下落不明' : `据说在${names.place(belief.value)}（${confidenceText(belief)}，${monthText(belief.learned)}）`;
  };
  return { ...view, world, sees, knows, place };
}

export function PersonSheet({ id }: { id: number }): JSX.Element | null {
  const { world, content, sim, me, names, events, all, sees, knows, place } = useSight();
  const [lesson, setLesson] = useState<Skill>('taijutsu');
  const [secret, setSecret] = useState('');
  const person = world.people[id];
  const [tab, setTab] = useState<'facts' | 'story'>(person !== undefined && person.died !== null ? 'story' : 'facts');
  if (person === undefined) return null;
  const self = me?.id === id;
  const seen = sees(person);
  const exact = knows(person);
  const dead = seen ? person.died !== null : false;
  const partner = partnerOf(sim, id);
  const children = childrenOf(sim, id);
  const close = (): void => set({ person: null });
  const near = me !== null && !self && person.died === null && person.loc === me.loc && present(me);
  const office = world.offices.find((item) => item.holder === id);
  const history = events.filter((event) => event.who.includes(id) && (exact || (me !== null && event.who.includes(me.id)) || event.weight === 3)).slice(-40).reverse();
  // 别人的选择只有牵涉到你时才知道。
  const marks = person.life.filter((mark) => mark.from === null && (exact || (me !== null && mark.other === me.id)));
  const passable = me === null || self ? [] : content.techniques.filter((item) => item.skill === lesson && me.techniques.includes(item.id) && !person.techniques.includes(item.id) && item.minXp <= person.skills[lesson]);
  const relation = me === null || self ? null : { mine: sim.relation(me.id, id), theirs: sim.relation(id, me.id) };
  const awake = world.awakenings.find((item) => item.person === id && item.active);

  return (
    <Dialog title={person.name} onClose={close}>
      {exact && <Tabs label="看什么" value={tab} options={[['facts', '资料'], ['story', '小传']]} onChange={setTab} />}
      {exact && tab === 'story' ? <Story person={person} /> : <>
      <div class="with-doll"><Portrait person={person} size={132} seen={seen} exact={exact} />
      <Facts items={[
        ['年龄', `${ageText(ageOf(world, person))}${dead ? '（已故）' : ''}`],
        ['家族', names.clan(person.clan)],
        ['所在', place(person)],
        ['正在', seen ? (person.captive !== null ? '被囚' : inRealm(person) ? '在灵界中' : activityText(names, person.activity)) : '不清楚'],
        ['职业', person.careers.length === 0 ? '无资格' : person.careers.map((item) => `${RANK[item.rank]}${names.career(item.career)}`).join('、')],
        ['名声', exact ? `${renownText(person.renown)}（${person.renown}）` : renownText(person.renown)],
        ['伤病', seen ? healthText(person) : '不清楚'],
        ...(office !== undefined && (seen || me === null) ? [['职务', `主事${names.settlement(office.settlement)}`] as const] : []),
        ...(awake !== undefined && seen ? [['觉醒', names.path(awake.path)] as const] : []),
        ...(person.bloodline !== null && seen ? [['血脉', names.bloodline(person.bloodline)] as const] : []),
        ...(person.traits.length > 0 && seen ? [['特征', person.traits.map((trait) => content.traits.find((item) => item.id === trait)?.name ?? trait).join('、')] as const] : []),
        ...(exact ? [['钱币', String(person.coins)] as const, ['文物', heldBy(sim, id).map((item) => names.artifact(item.id)).join('、') || '无'] as const] : []),
      ]} /></div>

      <TalkLine person={person} />
      {near && (
        <Section title="你可以">
          <div class="actions">
            <Do command={{ type: 'spendTime', target: id }} tone="main">一起消磨时间</Do>
            <Do command={{ type: 'proposePartner', target: id }} confirm={`向${person.name}提出结为伴侣？`}>结为伴侣</Do>
            <Do command={{ type: 'fight', mode: 'sparring', objective: 'defeat', allies: [], enemies: [id] }}>切磋一场</Do>
            {person.captive !== null && <Do command={{ type: 'release', captive: id }}>释放</Do>}
          </div>
          <div class="row">
            <Select label="技能" value={lesson} options={SKILLS.map((skill) => [skill, SKILL[skill]] as const)} onChange={setLesson} />
            <Do command={{ type: 'requestLesson', teacher: id, skill: lesson }}>请求授课</Do>
            <Select label="指名传授" value={passable.some((item) => item.id === secret) ? secret : ''} options={[['', '不指名'] as const, ...passable.map((item) => [item.id, item.name] as const)]} onChange={setSecret} />
            <Do command={{ type: 'teach', student: id, skill: lesson, ...(passable.some((item) => item.id === secret) ? { technique: secret } : {}) }}>教对方</Do>
          </div>
          <p class="muted">对方对你的信任加上你的名声满一千时免费授课，否则学费三枚钱币。</p>
          {heldBy(sim, me!.id).length > 0 && <div class="actions">{heldBy(sim, me!.id).map((item) => <Do key={item.id} command={{ type: 'giveArtifact', artifact: item.id, to: id }} confirm={`把${names.artifact(item.id)}送出去？`}>赠送{names.artifact(item.id)}</Do>)}</div>}
        </Section>
      )}
      {me !== null && (near || self) && treatmentOptions(person).length > 0 && (
        <Section title="医治">
          <div class="actions">
            {treatmentOptions(person).map(({ target }) => (
              <Do key={target} command={{ type: 'treat', patient: id, target }}>
                {target.startsWith('injury:') ? `${AREA[target.slice(7) as Area]}伤势` : CONDITION[target as ConditionKind]}（成算 {percent(treatmentChance(me, person, target))}）
              </Do>
            ))}
          </div>
        </Section>
      )}

      {exact && (
        <Section title="能力">
          <Meter label="生命" value={person.vitality} max={vitalityCap(person)} warn={person.vitality < 400} />
          <Meter label="能量" value={person.energy} max={energyCap(person)} />
          <Meter label="查克拉" value={person.chakra} max={chakraMax(person)} />
          {ATTRS.map((attr) => <Meter key={attr} label={ATTR[attr]} value={effective(person, attr)} max={10000} />)}
          {CHAKRA_TRAITS.map((trait) => <Meter key={trait} label={CHAKRA[trait]} value={person[trait]} max={geneCap(person, trait)} />)}
          <p class="muted">查克拉量决定存得下多少、忍术与幻术打得多重；控制决定耗费多少、打得多准。修忍术主要长查克拉量，修幻术与医术主要长控制，实战两样都长，长到天生的上限为止。</p>
          <table class="table"><thead><tr><th>技能</th><th>经验</th><th>掌握</th></tr></thead>
            <tbody>{SKILLS.map((skill) => <tr key={skill}><td>{SKILL[skill]}</td><td>{person.skills[skill]}</td><td>{percent(masteryBP(person.skills[skill]))}</td></tr>)}</tbody></table>
        </Section>
      )}
      {(exact || (relation !== null && relation.mine.trust >= 1500)) && (
        <Section title="性情">
          <ul class="plain">{AXES.map((axis) => {
            const value = person.temper[axis];
            return <li key={axis}>{AXIS[axis][2]}：{value >= 6500 ? AXIS[axis][1] : value <= 3500 ? AXIS[axis][0] : '不偏不倚'}{exact && `（${value}）`}</li>;
          })}</ul>
        </Section>
      )}
      {relation !== null && (
        <Section title="你们之间">
          <table class="table"><thead><tr><th /><th>你对{person.name}</th><th>{person.name}对你</th></tr></thead>
            <tbody>{RELATION_DIMENSIONS.map((key) => <tr key={key}><td>{RELATION[key]}</td><td>{level(relation.mine[key])}（{relation.mine[key]}）</td><td>{all || seen ? `${level(relation.theirs[key])}（${relation.theirs[key]}）` : '不清楚'}</td></tr>)}</tbody></table>
        </Section>
      )}
      <Section title="亲人">
        <Facts items={[
          ['父母', person.parents.length === 0 ? '不详' : <span class="people">{person.parents.map((item) => <PersonLink key={item} id={item} />)}</span>],
          ['伴侣', partner === null ? '无' : <PersonLink id={partner} />],
          ['子女', children.length === 0 ? '无' : <span class="people">{children.map((item) => <PersonLink key={item.id} id={item.id} />)}</span>],
        ]} />
      </Section>
      {marks.length > 0 && (
        <Section title="走过的岔路">
          <ol class="marks">{marks.map((mark) => (
            <li key={`${mark.event}${mark.month}`}>
              <b>{ageText(mark.month - person.born)}</b>
              <span>{lifeDef(content, mark.event)!.title}：<Sentence parts={fill(lifeOption(content, mark.event, mark.option)!.past, { me: { person: id }, other: mark.other === null ? undefined : { person: mark.other }, thing: names.thing(mark.about) })} /></span>
            </li>
          ))}</ol>
        </Section>
      )}
      <Section title="生平"><EventList events={history} empty="你对此人的过去一无所知。" /></Section>
      </>}
    </Dialog>
  );
}

function Story({ person }: { person: Person }): JSX.Element {
  const { world, content, names, events } = useWorld();
  const bio = useMemo(() => biography(names, events, person), [names, events, person]);
  const choices = bio.thread.filter((item) => item === 'choice').length;
  const copy = (): void => {
    const done = navigator.clipboard?.writeText(biographyText(names, bio)) ?? Promise.reject(new Error('不支持'));
    done.then(() => say('小传的文字已复制。'), () => say('浏览器不允许复制。请直接选中文字，或保存成图片。', 'bad'));
  };
  const save = (): void => void attempt('画成图片', async () => {
    const paragraphs = bio.paragraphs.map((parts) => plain(names.world, parts));
    download(`${bio.name}的小传.png`, await poster({ ...bio, paragraphs, footer: '忍者编年史', doll: look(world, content, person, { seen: true, exact: true }), face: faceUrl(world, person) }), 'image/png');
  });
  return (
    <article class="story">
      <div class="with-doll"><Portrait person={person} size={96} seen exact /><div class="story-head">
      <p class="muted">{bio.years}</p>
      <div class="thread" role="img" aria-label={`一生 ${bio.thread.length} 年，其中 ${choices} 年做过重要的选择`}>{bio.thread.map((kind, index) => <i key={index} class={kind} />)}</div>
      <p class="legend">一针是一年。竖起的山吹色针是做过选择的年份，竖起的深色针是往事重来的年份。</p>
      </div></div>
      {bio.paragraphs.map((parts, index) => <p key={index}><Sentence parts={parts.map((part) => (typeof part === 'object' && part.person === person.id ? person.name : part))} /></p>)}
      <div class="actions"><Button tone="main" onClick={save}>保存成图片</Button><Button onClick={copy}>复制文字</Button></div>
    </article>
  );
}
