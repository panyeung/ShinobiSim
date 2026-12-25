import type { JSX } from 'preact';
import { findPath, traveling } from '../../engine/sim';
import { roleIn, storyDef, storyStep, type StoryDef, type StoryEffects, type StoryStep } from '../../engine/story';
import { goal, isAttr, testOdds } from '../../engine/systems/story';
import { topSkill } from '../../engine/systems/life';
import type { StoryState } from '../../engine/types';
import { ATTR, epilogueText, eventText, fill, lifeHint, monthText, percent, plain, SKILL, spanText, storyCast, storyEnd } from '../text';
import { Picture } from '../picture';
import { Do, EventList, Section, Sentence, useWorld } from '../parts';

type Of<K extends StoryStep['kind']> = Extract<StoryStep, { kind: K }>;
const LATE = '还没有动静，这件事就会自己过去。';

function useStory(state: StoryState, def: StoryDef) {
  const view = useWorld();
  const { world, names } = view;
  const roles = Object.keys(def.roles);
  const parts = storyCast(def.id, [state.person, ...roles.map((name) => state.roles[name])], state.place, names);
  const hint = (effects: StoryEffects | undefined, role: string | undefined): string => {
    const other = role ?? (roles.length === 1 ? roles[0] : undefined);
    return lifeHint(effects ?? {}, topSkill(view.me!), other === undefined ? null : topSkill(world.people[state.roles[other]]), names.thing);
  };
  return { ...view, hint, tell: (text: string) => fill(text, parts), label: (text: string): string => plain(world, fill(text, parts)) };
}

function Choice({ state, def, step }: { state: StoryState; def: StoryDef; step: Of<'choice'> }): JSX.Element {
  const { hint, label } = useStory(state, def);
  return (
    <ul class="roads">{step.options.map((option) => (
      <li key={option.id}><Do command={{ type: 'storyChoice', step: state.step, option: option.id }}>{label(option.label)}</Do><span>{hint(option.effects, option.with)}</span></li>
    ))}</ul>
  );
}

function Journey({ state, def, step }: { state: StoryState; def: StoryDef; step: Of<'travel'> }): JSX.Element {
  const { sim, me, content, names, tell } = useStory(state, def);
  const to = goal(sim, state)!;
  const role = roleIn(step.to);
  const place = names.place(to);
  const route = findPath(content, me!.loc, to);
  const activity = me!.activity;
  const going = activity?.kind === 'travel' && activity.path.at(-1) === to;
  return (
    <div class="now">
      <div>
        <strong>去{place}</strong>
        <span>{role !== null && <><Sentence parts={tell(`{${role}}`)} />眼下在{place}。</>}{going ? `已经在路上，还要 ${spanText(activity.left)}。` : role !== null && traveling(sim.person(state.roles[role])) ? '对方正在赶路，等到了再去更稳妥。' : me!.loc === to ? '你已经在这里，下个月就会有进展。' : route === null ? '眼下没有路可走。' : `路上要走 ${spanText(route.months)}。`}</span>
      </div>
      {!going && me!.loc !== to && <div class="actions"><Do command={{ type: 'travel', to }} tone="main">动身去{place}</Do></div>}
    </div>
  );
}

function Test({ state, def, step }: { state: StoryState; def: StoryDef; step: Of<'test'> }): JSX.Element {
  const { me, label } = useStory(state, def);
  return (
    <div class="now">
      <div><strong>把握 {percent(testOdds(me!, step.use, step.hard))}</strong><span>看你的{isAttr(step.use) ? ATTR[step.use] : SKILL[step.use]}。只能试一次，可以先准备好再来。</span></div>
      <div class="actions"><Do command={{ type: 'storyAttempt', step: state.step }} tone="main">{label(step.label)}</Do></div>
    </div>
  );
}

function Duel({ state, def, step }: { state: StoryState; def: StoryDef; step: Of<'fight'> }): JSX.Element {
  const { world, me, names, tell } = useStory(state, def);
  const other = world.people[state.roles[step.role]];
  const hostile = step.mode === 'hostile';
  return (
    <div class="now">
      <div><strong>与<Sentence parts={tell(`{${step.role}}`)} />{hostile ? '动手' : '切磋'}</strong><span>{other.loc === me!.loc ? '对方就在这里。' : `对方眼下在${names.place(other.loc)}，要先过去。`}{hostile ? '这会结仇，也可能重伤或被俘。' : '点到为止。'}想带同伴，可以到「交锋」页动手，同样算数。</span></div>
      <div class="actions">
        {other.loc !== me!.loc && <Do command={{ type: 'travel', to: other.loc }}>动身去{names.place(other.loc)}</Do>}
        <Do command={{ type: 'fight', mode: step.mode, objective: 'defeat', allies: [], enemies: [other.id] }} tone={hostile ? 'bad' : 'main'} {...(hostile ? { confirm: '这会结下仇怨，确定动手？' } : {})}>{hostile ? '动手' : '开始切磋'}</Do>
      </div>
    </div>
  );
}

function Current({ state, def, step }: { state: StoryState; def: StoryDef; step: StoryStep }): JSX.Element {
  const { world, events, tell } = useStory(state, def);
  const past = events.filter((event) => event.type === 'story_step' && event.data.story === state.story && event.month >= state.begun);
  const left = Math.max(1, state.expires - world.month);
  return (
    <Section title={def.title} aside={<Do command={{ type: 'storyDrop' }} tone="plain" confirm="放下以后不会再遇到。">放下这件事</Do>}>
      <Picture kind="stories" id={def.id} />
      {past.length > 0 && <><h3>到目前为止</h3><EventList events={past} /></>}
      <p class="prose"><Sentence parts={tell(step.text)} /></p>
      {step.kind === 'choice' && <Choice state={state} def={def} step={step} />}
      {step.kind === 'travel' && <Journey state={state} def={def} step={step} />}
      {step.kind === 'test' && <Test state={state} def={def} step={step} />}
      {step.kind === 'fight' && <Duel state={state} def={def} step={step} />}
      <p class="muted">{step.kind === 'wait' ? `眼下没有要做的，大约 ${spanText(left)}后会有下文。` : `还有 ${spanText(left)}。到 ${monthText(state.expires)}${LATE}`}</p>
    </Section>
  );
}

/** 近况页的连环故事：正在经历的一段，或刚刚走到的结局。 */
export function StoryPanel(): JSX.Element | null {
  const { world, content, me, events, names } = useWorld();
  const { story } = world;
  if (me === null) return null;
  if (story !== null) return <Current state={story} def={storyDef(content, story.story)!} step={storyStep(content, story)!} />;
  const ended = events.findLast((event) => event.type === 'story_ended' && event.who[0] === me.id);
  if (ended === undefined || world.month - ended.month > 1) return null;
  const epilogue = epilogueText(ended, names);
  return (
    <Section title={`${storyDef(content, String(ended.data.story))!.title}：${storyEnd(ended, names)!.title}`}>
      <p class="prose"><Sentence parts={eventText(names, ended)} /></p>
      {epilogue.length > 0 && <p class="prose"><Sentence parts={epilogue} /></p>}
    </Section>
  );
}
