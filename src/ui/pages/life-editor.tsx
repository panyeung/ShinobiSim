import type { JSX } from 'preact';
import { AXES, SKILLS } from '../../engine/types';
import { CASTS, type Cast } from '../../engine/life';
import type { LifeDraft, LifeDraftEffects } from '../../mods/schema';
import { ageText, AXIS, fill, lifeHint, SKILL, spanText } from '../text';
import { Button, Check, NumberField, Select, TextField } from '../parts';

type Option = LifeDraft['options'][number];
type Echo = NonNullable<Option['echo']>;

export const CAST_NAMES: Record<Cast, string> = {
  child_nearby: '身边的孩子', master: '本领高出一倍的长辈', own_child: '自己的孩子', fallen: '伤病在身的生人', enemy: '有旧怨的人', pupil: '想学艺的少年', neighbour: '同省的任何成年人', friend: '信得过的成年人', successor: '子女、弟子或同族后辈',
};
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
function preview({ xp, teach, ...rest }: LifeDraftEffects): string {
  const known = lifeHint({ ...rest, ...(xp === undefined || xp.skill === 'best' || xp.skill === 'theirs' ? {} : { xp }) }, 'taijutsu', null);
  return [known, xp?.skill === 'best' ? '最好的技能有长进' : '', xp?.skill === 'theirs' ? '对方最好的那项技能，自己也有长进' : '', teach === undefined ? '' : '对方在你最好的技能上有长进'].filter(Boolean).join('，') || '没有直接的后果';
}

function Outcomes({ value, onChange, other }: { value: LifeDraftEffects; onChange: (value: LifeDraftEffects) => void; other: boolean }): JSX.Element {
  const used = SLOTS.filter((slot) => read(value, slot.path) !== undefined);
  const free = SLOTS.filter((slot) => !used.includes(slot) && (other || !slot.other));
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
      <li><Select label="加一个后果" value="" options={[['', '选一种…'] as const, ...free.map((slot) => [slot.key, slot.label] as const)]} onChange={(key) => { const slot = SLOTS.find((item) => item.key === key); if (slot !== undefined) onChange(write(value, slot, slot.start)); }} /></li>
    </ul>
  );
}

function EchoEditor({ echo, onChange, other, chains }: { echo: Echo; onChange: (echo: Echo) => void; other: boolean; chains: readonly LifeDraft[] }): JSX.Element {
  const edit = (patch: Partial<Echo>): void => onChange(Object.fromEntries(Object.entries({ ...echo, ...patch }).filter(([, value]) => value !== undefined)) as unknown as Echo);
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
      {involved && <Check label="对方已经去世时，改用另一段" hint="不勾选则不再发生" value={echo.alone !== undefined} onChange={(on) => edit({ alone: on ? { text: '{me}想起了{other}。', effects: { stress: 60 } } : undefined })} />}
      {echo.alone !== undefined && <><TextField label="对方已故时的文字" value={echo.alone.text} max={300} long onChange={(text) => edit({ alone: { ...echo.alone!, text } })} /><Outcomes value={echo.alone.effects} onChange={(effects) => edit({ alone: { ...echo.alone!, effects } })} other={false} /></>}
    </div></div>
  );
}

export function LifeEditor({ item, events, onChange }: { item: LifeDraft; events: readonly LifeDraft[]; onChange: (item: LifeDraft) => void }): JSX.Element {
  const edit = (patch: Partial<LifeDraft>): void => onChange({ ...item, ...patch });
  // 后续事件沿用原来那个人；是否真的牵涉别人由检查把关。
  const other = item.cast !== null || item.kind === 'chain';
  const chains = events.filter((entry) => entry.kind === 'chain' && entry.id !== item.id);
  const change = (index: number, patch: Partial<Option>): void => edit({ options: item.options.map((option, i) => (i === index ? (Object.fromEntries(Object.entries({ ...option, ...patch }).filter(([, value]) => value !== undefined)) as unknown as Option) : option)) });
  return (
    <div class="rule-editor">
      <p class="banner">{fill(item.body, { me: '你', other: '某人' }).join('')}</p>
      <TextField label="标题" value={item.title} max={40} onChange={(title) => edit({ title })} />
      <TextField label="正文" value={item.body} max={500} long hint={`对着玩家说话。${other ? '用 {other} 指牵涉的人。' : ''}`} onChange={(body) => edit({ body })} />
      <div class="row">
        <Select label="怎样遇到" value={item.kind} options={[['stage', '到了年纪就可能遇到'], ['chain', '由另一件事的回响引出']]} onChange={(kind) => edit(kind === 'chain' ? { kind, cast: null } : { kind })} />
        {item.kind === 'stage' && <Select label="牵涉谁" value={item.cast ?? ''} options={[['', '只关自己'] as const, ...CASTS.map((id) => [id, CAST_NAMES[id]] as const)]} onChange={(cast) => edit({ cast: cast === '' ? null : cast })} />}
      </div>
      <div class="row">
        <NumberField label="最小年龄（月）" value={item.from} min={84} max={1200} hint={ageText(item.from)} onChange={(from) => edit({ from })} />
        <NumberField label="最大年龄（月）" value={item.to} min={84} max={9999} hint={item.to >= 1200 ? '不限' : ageText(item.to)} onChange={(to) => edit({ to })} />
        <Check label="一生只有一次" value={item.every === null} onChange={(once) => edit({ every: once ? null : 120 })} />
        {item.every !== null && <NumberField label="至少相隔（月）" value={item.every} min={12} max={1200} onChange={(every) => edit({ every })} />}
      </div>
      {item.options.map((option, index) => (
        <fieldset key={option.id}><legend>选项 {index + 1}</legend>
          <div class="row"><TextField label="选项文字" value={option.label} max={40} onChange={(label) => change(index, { label })} /><Button tone="plain" disabled={item.options.length <= 2} onClick={() => edit({ options: item.options.filter((_, i) => i !== index) })}>删除选项</Button></div>
          <TextField label="记进编年史的话" value={option.past} max={200} hint={`用 {me} 指做选择的人${other ? '，{other} 指牵涉的人' : ''}`} onChange={(past) => change(index, { past })} />
          <p class="muted">玩家会看到：{preview(option.effects)}。</p>
          <Outcomes value={option.effects} onChange={(effects) => change(index, { effects })} other={other} />
          <details><summary>旁人更可能在什么性情下选它</summary><div class="grid">{AXES.map((axis) => <NumberField key={axis} label={`${AXIS[axis][0]}到${AXIS[axis][1]}`} value={option.lean[axis] ?? 0} min={-1600} max={1600} step={100} onChange={(value) => change(index, { lean: Object.fromEntries(Object.entries({ ...option.lean, [axis]: value }).filter(([, entry]) => entry !== 0)) })} />)}</div></details>
          <Check label="多年后有回响" value={option.echo !== undefined} onChange={(on) => change(index, { echo: on ? { after: 60, spread: 60, text: '{me}又想起了那件事。', effects: { stress: -60 } } : undefined })} />
          {option.echo !== undefined && <EchoEditor echo={option.echo} onChange={(echo) => change(index, { echo })} other={other} chains={chains} />}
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
