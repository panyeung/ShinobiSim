import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { AXES, SKILLS } from '../../engine/types';
import { CASTS, OCCASION_OF } from '../../engine/life';
import { involving, naming, sampleThing } from '../../mods/life';
import { MOD_LIMITS, type Definition, type LifeDraft, type LifeDraftEffects } from '../../mods/schema';
import { existing, GIFT_FIELDS, GIFTS, giftsIn, thingName, type Gift, type Things } from '../../mods/things';
import { say } from '../store';
import { ageText, AXIS, fill, lifeHint, percent, SKILL, spanText } from '../text';
import { Button, Check, Dialog, NumberField, Select, TextField } from '../parts';
import { CAST_NAMES, compact, lifeJson, lifeText, OCCASION_OPTIONS, readPaste, STAGE_FROM, withKind, withOccasion } from './life-draft';
import { ConditionEditor, ThingSelect, type Vocabulary } from './rules';

type Option = LifeDraft['options'][number];
type Echo = NonNullable<Option['echo']>;

const BONDS = [['trust', '信任'], ['affection', '好感'], ['obligation', '亏欠'], ['rivalry', '怨怼'], ['fear', '畏惧']] as const;

/** 每一种后果：名称、是否需要牵涉别人、范围、初值，以及在数据里的位置。 */
interface Slot { key: string; label: string; other: boolean; min: number; max: number; start: number; path: [keyof LifeDraftEffects, string?] }
const SLOTS: Slot[] = [
  { key: 'renown', label: '名声增减', other: false, min: -100, max: 100, start: 20, path: ['renown'] },
  { key: 'stress', label: '压力增减', other: false, min: -300, max: 300, start: -100, path: ['stress'] },
  { key: 'energy', label: '耗费能量', other: false, min: 1, max: 400, start: 200, path: ['energy'] },
  { key: 'hurt', label: '损失生命', other: false, min: 1, max: 200, start: 80, path: ['hurt'] },
  { key: 'xp', label: '技能经验', other: false, min: 1, max: 200, start: 60, path: ['xp', 'amount'] },
  { key: 'coins', label: '付出钱币（负数为得到）', other: false, min: -5, max: 5, start: 2, path: ['coins', 'pay'] },
  ...AXES.map((axis): Slot => ({ key: `temper.${axis}`, label: `性情：${AXIS[axis][0]}到${AXIS[axis][1]}`, other: false, min: -400, max: 400, start: 200, path: ['temper', axis] })),
  ...BONDS.map(([id, name]): Slot => ({ key: `theirs.${id}`, label: `对方对我的${name}`, other: true, min: -3000, max: 3000, start: 800, path: ['theirs', id] })),
  ...BONDS.map(([id, name]): Slot => ({ key: `mine.${id}`, label: `我对对方的${name}`, other: true, min: -3000, max: 3000, start: 800, path: ['mine', id] })),
  { key: 'teach', label: '对方在我最好的技能上长进', other: true, min: 1, max: 240, start: 80, path: ['teach'] },
  { key: 'care', label: '对方恢复生命', other: true, min: 1, max: 300, start: 150, path: ['care'] },
];
const GIFT_LABELS: Record<Gift, string> = { learn: '学会一招', artifact: '得到一件文物', news: '听对方说起一处遗迹' };
const read = (effects: LifeDraftEffects, [group, field]: Slot['path']): number | undefined => {
  const value = effects[group] as unknown;
  return field === undefined ? (value as number | undefined) : (value as Record<string, number> | undefined)?.[field];
};
function write(effects: LifeDraftEffects, { path: [group, field] }: Slot, value: number | null): LifeDraftEffects {
  const next: Record<string, unknown> = { ...effects };
  if (field === undefined || group === 'xp' || group === 'coins') {
    if (value === null) delete next[group];
    else next[group] = field === undefined ? value : { ...(group === 'xp' ? { skill: 'best' } : { with: 'town' }), ...(effects[group] as object | undefined), [field]: value };
  } else {
    const inner = Object.fromEntries(Object.entries({ ...(effects[group] as object | undefined), [field]: value }).filter(([, entry]) => entry !== null));
    if (Object.keys(inner).length === 0) delete next[group];
    else next[group] = inner;
  }
  return next as LifeDraftEffects;
}

/** 玩家看到的后果。「最好的技能」要到游戏里才知道是哪一项，这里照实说。 */
function preview({ xp, teach, ...rest }: LifeDraftEffects, own: Things): string {
  const known = lifeHint({ ...rest, ...(xp === undefined || xp.skill === 'best' || xp.skill === 'theirs' ? {} : { xp }) }, 'taijutsu', null, (id) => thingName(id, own));
  return [known, xp?.skill === 'best' ? '最好的技能有长进' : '', xp?.skill === 'theirs' ? '对方最好的那项技能，自己也有长进' : '', teach === undefined ? '' : '对方在你最好的技能上有长进'].filter(Boolean).join('，') || '没有直接的后果';
}

/** give 只在选项里有：回响不能给招式、文物或消息。 */
function Outcomes({ value, onChange, other, give }: { value: LifeDraftEffects; onChange: (value: LifeDraftEffects) => void; other: boolean; give?: Things }): JSX.Element {
  const used = SLOTS.filter((slot) => read(value, slot.path) !== undefined);
  const free = SLOTS.filter((slot) => !used.includes(slot) && (other || !slot.other));
  const gifts = give === undefined ? [] : GIFT_FIELDS.filter((field) => value[field] === undefined && (other || field !== 'news'));
  return (
    <ul class="conditions">
      {used.map((slot) => (
        <li key={slot.key} class="condition"><div class="row">
          <NumberField label={slot.label} value={read(value, slot.path)!} min={slot.min} max={slot.max} onChange={(next) => onChange(write(value, slot, next))} />
          {slot.key === 'xp' && <Select label="技能" value={value.xp!.skill} options={[['best', '自己最好的'] as const, ...(other ? [['theirs', '对方最好的'] as const] : []), ...SKILLS.map((id) => [id, SKILL[id]] as const)]} onChange={(skill) => onChange({ ...value, xp: { ...value.xp!, skill } })} />}
          {slot.key === 'coins' && <Select label="与谁往来" value={value.coins!.with} options={[['town', '当地定居点'] as const, ...(other ? [['other', '对方'] as const] : [])]} onChange={(partner) => onChange({ ...value, coins: { ...value.coins!, with: partner } })} />}
          <Button tone="plain" onClick={() => onChange(write(value, slot, null))}>删除</Button>
        </div></li>
      ))}
      {give !== undefined && giftsIn(value).map(({ field, kind, id }) => (
        <li key={field} class="condition"><div class="row">
          <span>{GIFT_LABELS[field]}</span>
          <ThingSelect kind={kind} own={give} value={id} onChange={(next) => onChange({ ...value, [field]: next })} />
          <Button tone="plain" onClick={() => onChange(compact({ ...value, [field]: undefined }))}>删除</Button>
        </div></li>
      ))}
      <li><Select label="加一个后果" value="" options={[['', '选一种…'] as const, ...free.map((slot) => [slot.key, slot.label] as const), ...gifts.map((field) => [field, GIFT_LABELS[field]] as const)]} onChange={(key) => {
        const gift = gifts.find((field) => field === key);
        if (gift !== undefined) return onChange({ ...value, [gift]: existing(GIFTS[gift], give!)[0].id });
        const slot = SLOTS.find((item) => item.key === key); if (slot !== undefined) onChange(write(value, slot, slot.start)); }} /></li>
    </ul>
  );
}

function EchoEditor({ echo, onChange, other, dead, chains }: { echo: Echo; onChange: (echo: Echo) => void; other: boolean; dead: boolean; chains: readonly LifeDraft[] }): JSX.Element {
  const edit = (patch: Partial<Echo>): void => onChange(compact({ ...echo, ...patch }));
  const involved = other && echo.aside !== true;
  return (
    <div class="condition"><div class="rule-editor">
      <div class="row">
        <NumberField label="至少过多少个月" value={echo.after} min={1} max={240} hint={spanText(echo.after)} onChange={(after) => edit({ after })} />
        <NumberField label="最多再晚几个月" value={echo.spread} min={0} max={240} onChange={(spread) => edit({ spread })} />
        {chains.length > 0 && <Select label="怎样回响" value={echo.next ?? ''} options={[['', '发生一件事'] as const, ...chains.map((item) => [item.id, `引出「${item.title}」`] as const)]} onChange={(next) => edit(next === '' ? { next: undefined } : { next, text: '', effects: {}, aside: undefined, legacy: undefined })} />}
      </div>
      {echo.next === undefined && (
        <>
          <TextField label="那时的文字" value={echo.text} max={300} long onChange={(text) => edit({ text })} />
          <Outcomes value={echo.effects} onChange={(effects) => edit({ effects })} other={involved} />
          {other && <Check label="与当初那个人无关" value={echo.aside === true} onChange={(on) => edit(on ? { aside: true, alone: undefined } : { aside: undefined })} />}
          <Check label="自己先去世时，由继承人遇到" hint="文字里可用 {from} 指留下这段往事的先人" value={echo.legacy !== undefined} onChange={(on) => edit({ legacy: on ? '{me}听人说起{from}当年的事。' : undefined })} />
          {echo.legacy !== undefined && <TextField label="继承人遇到时的文字" value={echo.legacy} max={300} long onChange={(legacy) => edit({ legacy })} />}
        </>
      )}
      {involved && (!dead || echo.alone !== undefined) && <Check label="对方已经去世时，改用另一段" hint="不勾选则不再发生" value={echo.alone !== undefined} onChange={(on) => edit({ alone: on ? { text: '{me}想起了{other}。', effects: { stress: 60 } } : undefined })} />}
      {echo.alone !== undefined && <><TextField label="对方已故时的文字" value={echo.alone.text} max={300} long onChange={(text) => edit({ alone: { ...echo.alone!, text } })} /><Outcomes value={echo.alone.effects} onChange={(effects) => edit({ alone: { ...echo.alone!, effects } })} other={false} /></>}
    </div></div>
  );
}

/** 例子里的名字，只用来看文字读起来怎样。 */
const EXAMPLE = { me: '佐仓千寻', other: '石田隼人', from: '佐仓静' };

/** 玩家会看到的样子。选一项，可以接着看编年史怎样记、日后有什么回响。 */
export function LifePreview({ item, events, own, onClose }: { item: LifeDraft; events: readonly LifeDraft[]; own: Things; onClose: () => void }): JSX.Element {
  const [picked, pick] = useState<string | null>(null);
  const thing = sampleThing(events, item, own);
  const example = (text: string): string => fill(text, { ...EXAMPLE, thing }).join('');
  const option = item.options.find((entry) => entry.id === picked);
  const echo = option?.echo;
  const next = events.find((entry) => entry.id === echo?.next);
  return (
    <Dialog title={example(item.title)} onClose={onClose}>
      <p class="prose">{example(item.body)}</p>
      <ul class="roads">{item.options.map((entry) => <li key={entry.id}><span><Button tone={entry.id === picked ? 'main' : undefined} onClick={() => pick(entry.id)}>{example(entry.label)}</Button></span><span>{preview(entry.effects, own)}</span></li>)}</ul>
      {option === undefined ? <p class="muted">人物用的是例子里的名字。选一项，看看之后会发生什么。</p> : (
        <div aria-live="polite">
          <h3>编年史会这样记</h3>
          <p class="prose">{example(option.past)}</p>
          {echo === undefined ? <p class="muted">这个选项没有回响。</p> : (
            <>
              <h3>{spanText(echo.after)}{echo.spread > 0 ? `到 ${spanText(echo.after + echo.spread)}` : ''}之后</h3>
              <p class="prose">{echo.next === undefined ? example(echo.text) : `引出「${next?.title ?? echo.next}」。`}</p>
              {echo.next === undefined && <p class="muted">{preview(echo.effects, own)}</p>}
              {echo.alone !== undefined && <><h4>如果{EXAMPLE.other}已经去世</h4><p class="prose">{example(echo.alone.text)}</p><p class="muted">{preview(echo.alone.effects, own)}</p></>}
              {echo.legacy !== undefined && <><h4>如果由后人遇到</h4><p class="prose">{fill(echo.legacy, { ...EXAMPLE, thing, me: EXAMPLE.from, from: EXAMPLE.me }).join('')}</p></>}
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}

/** 粘贴别处写好的事件，逐件列出问题，一次加入所有没有问题的。 */
export function LifeImport({ definitions, lent, onAdd, onClose }: { definitions: readonly Definition[]; lent: Things; onAdd: (items: LifeDraft[]) => void; onClose: () => void }): JSX.Element {
  const [text, setText] = useState('');
  const result = useMemo(() => (text.trim() === '' ? null : readPaste(text, definitions, lent)), [text, definitions, lent]);
  const list = result === null || typeof result === 'string' ? [] : result;
  const good = list.flatMap((entry) => (entry.item !== null && entry.issues.length === 0 ? [entry.item] : []));
  const total = definitions.filter((entry) => entry.type === 'life').length + good.length;
  const full = total > MOD_LIMITS.life;
  return (
    <Dialog title="粘贴人生事件" onClose={onClose}>
      <label class="field"><span>事件的 JSON</span><textarea rows={10} spellcheck={false} value={text} onInput={(event) => setText(event.currentTarget.value)} /><small>一件事，或者放在方括号里的几件事。前后多出的说明会自动忽略。</small></label>
      {typeof result === 'string' && <p class="error" role="alert">{result}</p>}
      {list.length > 0 && (
        <ul class="conditions pasted" aria-live="polite">{list.map((entry, index) => (
          <li key={index} class="condition"><strong>{entry.title}</strong>
            {entry.was !== null && <p class="muted">编号 {entry.was} 已经有了，改为 {entry.id}。</p>}
            {entry.issues.length === 0 ? <p class="good">没有发现问题。</p> : <ul class="plain error">{entry.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
          </li>
        ))}</ul>
      )}
      {full && <p class="error" role="alert">加入后共有 {total} 件，超过了 {MOD_LIMITS.life} 件的上限。</p>}
      <div class="actions"><Button tone="main" disabled={good.length === 0 || full} onClick={() => onAdd(good)}>{good.length === 0 ? '加入' : good.length < list.length ? `只加入没有问题的 ${good.length} 件` : `加入 ${good.length} 件`}</Button></div>
    </Dialog>
  );
}

/** 一件事下面的几个动作。剪贴板不可用时，把文字摆出来让人自己复制。 */
export function LifeActions({ item, events, own, onDuplicate, onRemove }: { item: LifeDraft; events: readonly LifeDraft[]; own: Things; onDuplicate: () => void; onRemove: () => void }): JSX.Element {
  const [open, setOpen] = useState<'preview' | 'json' | null>(null);
  const copy = (): void => {
    const done = navigator.clipboard?.writeText(lifeJson(item)) ?? Promise.reject(new Error('不支持'));
    void done.then(() => say(`已复制「${item.title}」的 JSON。`), () => setOpen('json'));
  };
  return (
    <div class="actions">
      <Button tone="main" onClick={() => setOpen('preview')}>试一试</Button><Button onClick={onDuplicate}>再做一份</Button><Button onClick={copy}>复制为 JSON</Button><Button tone="bad" onClick={onRemove}>删除这件事</Button>
      {open === 'preview' && <LifePreview item={item} events={events} own={own} onClose={() => setOpen(null)} />}
      {open === 'json' && <Dialog title="复制为 JSON" onClose={() => setOpen(null)}><label class="field"><span>选中全部文字再复制</span><textarea rows={16} readOnly value={lifeJson(item)} onFocus={(event) => event.currentTarget.select()} /></label></Dialog>}
    </div>
  );
}

export function LifeEditor({ item, events, words, onChange }: { item: LifeDraft; events: readonly LifeDraft[]; words: Vocabulary; onChange: (item: LifeDraft) => void }): JSX.Element {
  const edit = (patch: Partial<LifeDraft>): void => onChange(compact({ ...item, ...patch }));
  const other = involving(events, item);
  const orphan = item.kind === 'chain' && !events.some((entry) => entry.options.some((option) => option.echo?.next === item.id));
  const about = item.on === undefined ? undefined : OCCASION_OF[item.on];
  const thing = naming(events, item) !== null;
  const least = item.kind === 'stage' ? STAGE_FROM : 0;
  const chains = events.filter((entry) => entry.kind === 'chain' && entry.id !== item.id);
  const change = (index: number, patch: Partial<Option>): void => edit({ options: item.options.map((option, i) => (i === index ? compact({ ...option, ...patch }) : option)) });
  return (
    <div class="rule-editor">
      <p class="banner">{lifeText(item, words.things)}。</p>
      <TextField label="标题" value={item.title} max={40} onChange={(title) => edit({ title })} />
      <TextField label="正文" value={item.body} max={500} long hint={`对着玩家说话。${other ? '用 {other} 指牵涉的人。' : ''}${thing ? '用 {thing} 说出是哪一样。' : ''}`} onChange={(body) => edit({ body })} />
      <div class="row">
        <Select label="怎样遇到" value={item.kind} options={[['stage', '到了年纪就可能遇到'], ['moment', '某件事发生的当月'], ['chain', '由另一件事的回响引出']]} onChange={(kind) => onChange(withKind(item, kind, events))} />
        {item.kind === 'moment' && <Select label="时机" value={item.on ?? ''} options={OCCASION_OPTIONS} onChange={(on) => { if (on !== '') onChange(withOccasion(item, on)); }} />}
        {about !== undefined && <Check label="只限某一个" value={item.of !== undefined} onChange={(on) => edit({ of: on ? existing(about, words.things)[0].id : undefined })} />}
        {about !== undefined && item.of !== undefined && <ThingSelect kind={about} own={words.things} value={item.of} onChange={(of) => edit({ of })} />}
        {item.kind === 'stage' && <Select label="牵涉谁" value={item.cast ?? ''} options={[['', '只关自己'] as const, ...CASTS.map((id) => [id, CAST_NAMES[id]] as const)]} onChange={(cast) => edit({ cast: cast === '' ? null : cast })} />}
      </div>
      {item.dead === true && <p class="muted">对方已经去世，写在对方身上的后果不会生效。</p>}
      {orphan && <p class="muted">还没有回响引到这件事。在另一件事的选项里勾选「多年后有回响」，再把「怎样回响」选成引出它。</p>}
      <div class="row">
        <NumberField label="最小年龄（月）" value={item.from} min={least} max={1200} hint={ageText(item.from)} onChange={(from) => edit({ from })} />
        <NumberField label="最大年龄（月）" value={item.to} min={least} max={9999} hint={item.to >= 1200 ? '不限' : ageText(item.to)} onChange={(to) => edit({ to })} />
        <Check label="一生只有一次" value={item.every === null} onChange={(once) => edit({ every: once ? null : 120 })} />
        {item.every !== null && <NumberField label="至少相隔（月）" value={item.every} min={12} max={1200} onChange={(every) => edit({ every })} />}
      </div>
      <div class="row">
        <Check label="不一定会遇到" value={item.chance !== undefined} onChange={(on) => edit({ chance: on ? 5000 : undefined })} />
        {item.chance !== undefined && <NumberField label="概率（%）" value={Math.max(1, Math.round(item.chance / 100))} min={1} max={100} hint={`其余都合适时，有 ${percent(item.chance)} 的可能`} onChange={(value) => edit({ chance: value * 100 })} />}
      </div>
      <h4>条件</h4>
      <ConditionEditor value={item.when ?? null} onChange={(when) => edit({ when: when ?? undefined })} words={words} person />
      {item.options.map((option, index) => (
        <fieldset key={option.id}><legend>选项 {index + 1}</legend>
          <div class="row"><TextField label="选项文字" value={option.label} max={40} onChange={(label) => change(index, { label })} /><Button tone="plain" disabled={item.options.length <= 2} onClick={() => edit({ options: item.options.filter((_, i) => i !== index) })}>删除选项</Button></div>
          <TextField label="记进编年史的话" value={option.past} max={200} hint={`用 {me} 指做选择的人${other ? '，{other} 指牵涉的人' : ''}${thing ? '，{thing} 指说的那一样' : ''}`} onChange={(past) => change(index, { past })} />
          <p class="muted">玩家会看到：{preview(option.effects, words.things)}。</p>
          <Outcomes value={option.effects} onChange={(effects) => change(index, { effects })} other={other} give={words.things} />
          <details><summary>旁人更可能在什么性情下选它</summary><div class="grid">{AXES.map((axis) => <NumberField key={axis} label={`${AXIS[axis][0]}到${AXIS[axis][1]}`} value={option.lean[axis] ?? 0} min={-1600} max={1600} step={100} onChange={(value) => change(index, { lean: Object.fromEntries(Object.entries({ ...option.lean, [axis]: value }).filter(([, entry]) => entry !== 0)) })} />)}</div></details>
          <Check label="多年后有回响" value={option.echo !== undefined} onChange={(on) => change(index, { echo: on ? { after: 60, spread: 60, text: '{me}又想起了那件事。', effects: { stress: -60 } } : undefined })} />
          {option.echo !== undefined && <EchoEditor echo={option.echo} onChange={(echo) => change(index, { echo })} other={other} dead={item.dead === true} chains={chains} />}
        </fieldset>
      ))}
      <Button disabled={item.options.length >= 4} onClick={() => { let n = 1; while (item.options.some((option) => option.id === `choice-${n}`)) n += 1; edit({ options: [...item.options, { id: `choice-${n}`, label: '新的选项', past: '{me}做了选择。', lean: {}, effects: {} }] }); }}>加一个选项</Button>
    </div>
  );
}

export const newLife = (id: string): LifeDraft => ({
  type: 'life', id, title: '新的事件', body: '有一件事需要你拿主意。', kind: 'stage', from: 216, to: 9999, every: null, cast: null,
  options: [
    { id: 'yes', label: '去做', past: '{me}去做了。', lean: { ambition: 1000 }, effects: { renown: 20, stress: 60 } },
    { id: 'no', label: '算了', past: '{me}想了想，算了。', lean: { caution: 1000 }, effects: { stress: -60 } },
  ],
});
