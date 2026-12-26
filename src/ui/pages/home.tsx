import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { ATTRS, CHAKRA_TRAITS, SKILLS, type Skill } from '../../engine/types';
import { ageOf, ADULT, energyCap, present, traveling, vitalityCap } from '../../engine/sim';
import { chakraMax } from '../../engine/systems/chakra';
import { biography } from '../biography';
import { Portrait } from '../doll';
import { JobLine, SceneLine } from '../lines-view';
import { Picture } from '../picture';
import { contractOf } from '../../engine/systems/contracts';
import { livingCost, wage } from '../../engine/systems/economy';
import { nextStep } from '../../engine/systems/jobs';
import { heirsOf } from '../../engine/systems/death';
import { wishTarget } from '../../engine/systems/legacy';
import { CREATION_POINTS, creationCost, eligibleCouples, type Protagonist } from '../../engine/commands';
import { lifeDef } from '../../engine/life';
import { moot, topSkill } from '../../engine/systems/life';
import { ahead, LESSONS } from '../guide';
import { savePrefs, set, useStore } from '../store';
import { activityText, ageText, ATTR, CHAKRA, contractText, fill, goalText, healthText, lifeHint, monthText, PAUSE, plain, renownText, SKILL, spanText, wishParts } from '../text';
import { StoryPanel } from './story';
import { Button, Do, EventList, Facts, Meter, NumberField, Observer, PersonLink, Section, Select, Sentence, Stitches, Tabs, TextField, useWorld } from '../parts';
import { cuesFor } from '../cues';
import { momentOf, packOf } from '../image-spec';
import { imageUrl } from '../images';

function Report(): JSX.Element | null {
  const { report } = useStore();
  const { world, me } = useWorld();
  if (report === null) return null;
  const own = report.events.filter((event) => me !== null && event.who.includes(me.id));
  const moment = momentOf(cuesFor(report.events, me?.id ?? null), world.month, (id) => imageUrl('moments', id) !== null);
  const big = report.events.filter((event) => event.weight === 3 && !own.includes(event));
  return (
    <Section title={`过去的 ${spanText(report.months)}`} aside={<Button tone="plain" onClick={() => set({ report: null })}>收起</Button>}>
      {moment !== null && <Picture kind="moments" id={moment} />}
      {report.reasons.length > 0 && <p class="banner">停在这里，因为{report.reasons.map((reason) => PAUSE[reason]).join('；')}。</p>}
      {report.cancelled && <p class="banner">你中止了推进，已经过去的月份都保留了下来。</p>}
      {me !== null && <><h3>你经历的事</h3><EventList events={own.slice(-30).reverse()} empty="平静的日子，没有什么可说的。" /></>}
      <h3>传遍各地的大事</h3>
      <EventList events={big.slice(-20).reverse()} empty="天下无事。" />
    </Section>
  );
}

function Start(): JSX.Element | null {
  const { world, sim, content, names, all } = useWorld();
  const [mode, setMode] = useState<'pick' | 'random' | 'balanced' | 'unrestricted'>('pick');
  const couples = eligibleCouples(sim);
  const candidates = sim.living.filter((person) => present(person) && ageOf(world, person) >= ADULT && ageOf(world, person) <= 420).slice(0, 60);
  const [person, setPerson] = useState(world.player.id ?? candidates[0]?.id ?? 0);
  const [couple, setCouple] = useState<number>(-1);
  const [made, setMade] = useState({ name: '', clan: content.clans[0].id, age: 216, aptitude: 10000, attr: { str: 4000, agi: 4000, foc: 4000 }, chakra: { volume: 4000, control: 4000 }, skills: {} as Partial<Record<Skill, number>>, bloodline: null as string | null });
  if (world.month !== world.startMonth || world.player.chosen || world.scenario !== null) return null;
  const free = mode === 'unrestricted';
  const custom: Extract<Protagonist, { mode: 'balanced' | 'unrestricted' }> = { mode: free ? 'unrestricted' : 'balanced', ...made };
  return (
    <Section title="你是谁？">
      <p>只能在开局的这个月决定一次。{world.player.id === null ? '直接推进则一直旁观。' : `直接推进则由${names.person(world.player.id)}继续。`}</p>
      <Tabs label="开始方式" value={mode} options={[['pick', '选一个人'], ['random', '从出生开始'], ['balanced', '平衡自定'], ['unrestricted', '自由自定']]} onChange={setMode} />
      {mode === 'pick' && (
        <div class="with-doll">
          {world.people[person] !== undefined && <Portrait person={world.people[person]} size={96} seen={all} exact={all} />}
          <div class="row">
          <Select label="人物" value={person} options={candidates.map((item) => [item.id, `${item.name}，${ageText(ageOf(world, item))}，${names.clan(item.clan)}，${names.place(item.loc)}`] as const)} onChange={setPerson} />
          <Button tone="plain" onClick={() => set({ person })}>查看此人</Button>
          <Do command={{ type: 'selectStart', person }} tone="main">成为此人</Do>
          </div>
        </div>
      )}
      {mode === 'random' && (
        <div class="row">
          <Select label="父母" value={couple} options={[[-1, '交给命运'] as const, ...couples.map((item) => [item.a, `${names.person(item.a)}与${names.person(item.b)}`] as const)]} onChange={setCouple} />
          <Do command={{ type: 'createProtagonist', protagonist: { mode: 'random', couple: couple === -1 ? null : couple } }} tone="main">出生</Do>
        </div>
      )}
      {(mode === 'balanced' || free) && (
        <>
          {!free && <p>已用 {creationCost(custom)} / {CREATION_POINTS} 点。属性从 3000 起算，资质超过一万与血脉都要花费点数。</p>}
          {free && <p>不受点数限制，存档会永久标记为「自由自定」。</p>}
          <div class="grid">
            <TextField label="姓名" value={made.name} max={20} onChange={(name) => setMade({ ...made, name })} />
            <Select label="家族" value={made.clan} options={content.clans.map((item) => [item.id, item.name] as const)} onChange={(clan) => setMade({ ...made, clan })} />
            <Select label="血脉" value={made.bloodline ?? ''} options={[['', '无'] as const, ...content.bloodlines.map((item) => [item.id, item.name] as const)]} onChange={(value) => setMade({ ...made, bloodline: value === '' ? null : value })} />
            <NumberField label="年龄（月）" value={made.age} min={free ? 72 : 216} max={free ? 720 : 360} hint={ageText(made.age)} onChange={(age) => setMade({ ...made, age })} />
            <NumberField label="资质" value={made.aptitude} min={free ? 5000 : 10000} max={free ? 15000 : 12000} step={100} onChange={(aptitude) => setMade({ ...made, aptitude })} />
            {ATTRS.map((attr) => <NumberField key={attr} label={ATTR[attr]} value={made.attr[attr]} min={free ? 0 : 3000} max={free ? 10000 : 8000} step={100} onChange={(value) => setMade({ ...made, attr: { ...made.attr, [attr]: value } })} />)}
            {CHAKRA_TRAITS.map((trait) => <NumberField key={trait} label={`${CHAKRA[trait]}上限`} value={made.chakra[trait]} min={free ? 0 : 3000} max={free ? 10000 : 8000} step={100} onChange={(value) => setMade({ ...made, chakra: { ...made.chakra, [trait]: value } })} />)}
            {SKILLS.map((skill) => <NumberField key={skill} label={`${SKILL[skill]}经验`} value={made.skills[skill] ?? 0} min={0} max={free ? 10000 : 300} step={10} onChange={(value) => setMade({ ...made, skills: { ...made.skills, [skill]: value } })} />)}
          </div>
          <Do command={{ type: 'createProtagonist', protagonist: custom }} tone="main">创造此人</Do>
        </>
      )}
      <div class="actions"><Do command={{ type: 'observe' }} tone="plain">不扮演任何人，只做旁观者</Do></div>
    </Section>
  );
}

function Guide(): JSX.Element | null {
  const { prefs } = useStore();
  const next = ahead(prefs.learned);
  if (!prefs.guide || next.length === 0) return null;
  return (
    <Section title="头几步" aside={<Button tone="plain" onClick={() => savePrefs({ guide: false })}>不再显示</Button>}>
      <p class="muted">不必按顺序，做过就算。已经会了 {prefs.learned.length} 件，共 {LESSONS.length} 件。</p>
      <ul class="rows">{next.map((item) => (
        <li key={item.id}><span><strong>{item.title}</strong><small>{item.why}</small></span>{item.page === 'home' ? <small>{item.go}</small> : <Button onClick={() => set({ page: item.page })}>{item.go}</Button>}</li>
      ))}</ul>
    </Section>
  );
}

export function HomePage(): JSX.Element {
  const { world, content, sim, me, names, events } = useWorld();
  const scenario = content.scenarios.find((item) => item.id === world.scenario?.id);
  const pending = world.pending.filter((item) => item.person === me?.id);
  const roads = world.crossroads.filter((item) => item.person === me?.id && !moot(sim, item));
  const contract = me === null ? undefined : contractOf(sim, me.id);
  const step = me === null || contract === undefined ? null : nextStep(sim, me, contract);
  // 要捉拿的人就在眼前。
  const quarry = me !== null && contract?.goal.kind === 'capture' && world.people[contract.goal.person].loc === me.loc && !traveling(world.people[contract.goal.person]) && !traveling(me) ? contract.goal.person : null;
  const heirs = me === null ? [] : heirsOf(sim, me.id);
  const heir = heirs.find((person) => person.id === world.player.heir) ?? heirs[0];
  const { charge } = world.player;
  // 上一位主角去世后的一年里，提醒玩家可以读到其一生。
  const handed = events.findLast((event) => event.type === 'control_changed');
  const gone = handed === undefined || world.month - handed.month > 12 ? undefined : world.people[handed.who[0]];
  return (
    <>
      <Start />
      {gone !== undefined && gone.died !== null && (
        <Section title={`${gone.name}的一生`} aside={<Button onClick={() => set({ person: gone.id })}>读小传</Button>}>
          <p class="prose"><Sentence parts={biography(names, events, gone).paragraphs.at(-1)!} /></p>
        </Section>
      )}
      {pending.map((item) => {
        const rule = content.modRules.find((entry) => entry.id === item.rule)!;
        return (
          <Section key={item.id} title={rule.title}>
            <p class="prose">{rule.body}</p>
            <div class="actions">{rule.choices!.map((option) => <Do key={option.id} command={{ type: 'ruleChoice', choice: item.id, option: option.id }} tone="main">{option.label}</Do>)}</div>
            <p class="muted">{monthText(item.expires)}前没有决定，这件事就过去了。</p>
          </Section>
        );
      })}
      {roads.map((road) => {
        const def = lifeDef(content, road.event)!;
        const other = road.other === null ? null : world.people[road.other];
        const cast = { me: { person: me!.id }, other: other === null ? undefined : { person: other.id }, thing: names.thing(road.about) };
        return (
          <Section key={road.id} title={def.title}>
            <Picture kind="events" id={road.event} />
            <p class="prose"><Sentence parts={fill(def.body, cast)} /></p>
            <ul class="roads">{def.options.map((option) => (
              <li key={option.id}>
                <Do command={{ type: 'lifeChoice', choice: road.id, option: option.id }}>{plain(world, fill(option.label, cast))}</Do>
                <span>{lifeHint(option.effects, topSkill(me!), other === null ? null : topSkill(other), names.thing)}</span>
              </li>
            ))}</ul>
            <p class="muted">到 {monthText(road.expires)}还没有决定，{me!.name}会按自己的性情去做。有些后果要过很多年才看得到。</p>
          </Section>
        );
      })}
      <StoryPanel />
      <Report />
      {scenario !== undefined && (
        <Section title={scenario.title}>
          <Picture kind="packs" id={packOf(scenario.id)} />
          <p class="prose">{scenario.intro}</p>
          <ul class="goals">{scenario.objectives.map((goal, index) => {
            const at = world.scenario!.done[index];
            return <li key={goal.id} class={at === null ? '' : 'done'}>{goal.label}<small>{at === null ? '未达成' : `${monthText(at)}达成`}</small></li>;
          })}</ul>
        </Section>
      )}
      {me === null ? <Section title="旁观"><Observer /></Section> : (
        <Section title={me.name} aside={<Button tone="plain" onClick={() => set({ person: me.id })}>详细资料</Button>}>
          <SceneLine />
          <div class="with-doll"><Portrait person={me} size={132} seen exact />
          <div class="split">
            <div>
              <Meter label="生命" value={me.vitality} max={vitalityCap(me)} warn={me.vitality < 400} />
              <Meter label="能量" value={me.energy} max={energyCap(me)} />
              <Meter label="查克拉" value={me.chakra} max={chakraMax(me)} />
              <Meter label="压力" value={me.stress} max={1000} warn={me.stress >= 700} />
              {me.stress >= 300 && <p class="muted">休养、与合得来的人相处能减轻压力，苦修、战乱和手头拮据会加重。满 700 修习变慢，连着三个月满 900 会落下心病。</p>}
            </div>
            <Facts items={[
              ['年龄', ageText(ageOf(world, me))], ['所在', names.place(me.loc)], ['家族', names.clan(me.clan)], ['钱币', me.coins], ['每季', ageOf(world, me) < ADULT ? '还不用自己养活自己' : `开销 ${livingCost(sim, me)}，工钱至多 ${wage(sim, me)}`], ['名声', `${renownText(me.renown)}（${me.renown}）`], ['伤病', healthText(me)],
              ['继承人', heir === undefined ? '没有' : <PersonLink id={heir.id} />],
              ...(charge === null ? [] : [['遗愿', <Sentence parts={wishParts(names, charge.wish.kind, wishTarget(charge.wish))} />] as [string, JSX.Element]]),
            ]} />
          </div></div>
          <div class="now">
            <div><strong>{me.captive !== null ? `被${names.person(me.captive.by)}囚禁` : activityText(names, me.activity)}</strong>{me.activity !== null ? <Stitches left={me.activity.left} total={me.activity.total} /> : me.captive === null && <span>{world.player.assist.enabled ? '没有安排时，会按你定的方针行动。' : '先给自己安排点事，再推进时间。也可以在设置里开启代为打理。'}</span>}</div>
            <div class="actions">
              {me.captive !== null && <Do command={{ type: 'escape' }} tone="main">尝试逃脱</Do>}
              {me.activity !== null && <Do command={{ type: 'cancelActivity' }} confirm="放下手头的事？">停下</Do>}
              {me.activity === null && me.captive === null && <><Button onClick={() => set({ page: 'skills' })}>修行</Button><Button onClick={() => set({ page: 'map' })}>出行</Button><Button onClick={() => set({ page: 'contracts' })}>找活干</Button><Do command={{ type: 'rest', months: 3 }}>休养三个月</Do></>}
            </div>
          </div>
          {contract !== undefined && (
            <div class="now">
              <div><strong>{names.settlement(contract.issuer)}的{goalText(names, contract.goal)}合约</strong><span><Sentence parts={contractText(names, contract)} />。酬金 {contract.reward}，期限 {monthText(contract.deadline)}</span><JobLine contract={contract} /></div>
              <div class="actions">{step !== null && <Do command={{ type: 'pursueContract' }} tone="main">{step !== 'work' ? `动身去${names.place(step)}` : contract.goal.kind === 'patrol' ? '开始巡逻' : contract.goal.kind === 'mediate' ? '坐下来调解' : contract.goal.kind === 'errand' ? `开始${names.errand(contract.goal.errand)}` : '开始潜伏'}</Do>}{quarry !== null && <Do command={{ type: 'fight', mode: 'hostile', objective: 'capture', allies: [], enemies: [quarry] }} confirm={`动手捉拿${names.person(quarry)}？对方会记恨你。`} tone="main">动手捉拿</Do>}<Do command={{ type: 'abandonContract' }} confirm="放弃会失去发布方的信任。" tone="bad">放弃</Do></div>
            </div>
          )}
        </Section>
      )}
      <Guide />
      <Section title="最近" aside={<Button tone="plain" onClick={() => set({ page: 'chronicle' })}>翻开编年史</Button>}>
        <EventList events={events.filter((event) => (me === null ? event.weight >= 2 : event.who.includes(me.id) || event.weight === 3)).slice(-14).reverse()} />
      </Section>
    </>
  );
}
