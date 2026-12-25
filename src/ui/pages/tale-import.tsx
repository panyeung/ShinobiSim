import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { MOD_LIMITS, type Definition } from '../../mods/schema';
import type { Things } from '../../mods/things';
import { placeTales, readTales, taleName, type Tale, type TaleKind } from './tale-draft';
import { givesText, grantsText, pactText, percent, RESOURCE, SKILL } from '../text';
import { say } from '../store';
import { Button, Dialog } from '../parts';

const KIND: Record<TaleKind, { name: string; note: string; max: number; size: (item: Tale) => string }> = {
  story: {
    name: '连环故事', note: '分几步走的故事，由玩家扮演的人物经历。', max: MOD_LIMITS.stories,
    size: (item) => { const steps = Object.values((item as Extract<Tale, { type: 'story' }>).steps); return `${steps.length} 步，${steps.filter((step) => step.kind === 'end').length} 个结局`; },
  },
  errand: {
    name: '差事', note: '各地会发布的合约：要什么本领，去哪里办，办成和办砸各是什么结果。', max: MOD_LIMITS.errands,
    size: (item) => { const def = item as Extract<Tale, { type: 'errand' }>; return `要忙 ${def.months} 个月，酬金 ${def.reward} 起`; },
  },
  technique: {
    name: '招式', note: '添加新的技法。本领练到门槛自然领会，也可以由师父传授。', max: MOD_LIMITS.techniques,
    size: (item) => { const def = item as Extract<Tale, { type: 'technique' }>; return `${SKILL[def.skill]}满 ${def.minXp}，威力 ${def.power}，命中 ${percent(def.hit)}，耗能量 ${def.energy}`; },
  },
  creature: {
    name: '异兽', note: '添加新的传说生物。它会游荡、守着遗迹、寻人立约，也会袭击人。', max: MOD_LIMITS.creatures,
    size: (item) => `威势 ${(item as Extract<Tale, { type: 'creature' }>).might}`,
  },
  site: {
    name: '秘境', note: '添加一座遗迹、它通往的灵界，和藏在里外的文物。', max: MOD_LIMITS.sites,
    size: (item) => { const def = item as Extract<Tale, { type: 'site' }>; return `通往${def.realm.name}，藏着${[def.held, def.relic, def.realm.relic].flatMap((entry) => (entry === null ? [] : [entry.name])).join('、')}`; },
  },
  institution: {
    name: '制度', note: '添加各地能办的新机构。要用新学问的，先放进学问。', max: MOD_LIMITS.institutions,
    size: (item) => { const def = item as Extract<Tale, { type: 'institution' }>; return `${givesText(def.gives)}；维护粮食 ${def.upkeep}`; },
  },
  knowledge: {
    name: '学问', note: '添加要在学院研究出来的学问。它可以开出新制度，也可以让某种机构多给一份好处。', max: MOD_LIMITS.knowledge,
    size: (item) => { const def = item as Extract<Tale, { type: 'knowledge' }>; return `研究 ${def.points} 点${def.helps === null ? '' : `，${givesText(def.helps.gives)}`}`; },
  },
  place: {
    name: '地方', note: '添加一个新的省，连同通往各省的路和省里的镇子。由新家族当家的，与那个家族写在同一组里粘贴，各写上 type。', max: MOD_LIMITS.places,
    size: (item) => { const { terrain, roads, town } = item as Extract<Tale, { type: 'place' }>; return `${terrain}，${roads.length} 条路，${town === null ? '没有人住' : `镇子叫${town.name}`}`; },
  },
  clan: {
    name: '家族', note: '添加一个新的家族，连同它的血脉与秘传。在新镇子当家的，与那处地方写在同一组里粘贴，各写上 type。', max: MOD_LIMITS.clans,
    size: (item) => { const { bloodline, art } = item as Extract<Tale, { type: 'clan' }>; return `血脉${bloodline.name}，秘传「${art.name}」`; },
  },
  pact: {
    name: '契约', note: '添加能与异兽、遗迹之灵或灵界立的约：供奉什么，守约时回报什么。', max: MOD_LIMITS.pacts,
    size: (item) => { const def = item as Extract<Tale, { type: 'pact' }>; return `每月供奉${RESOURCE[def.resource]} ${def.tithe}，${pactText({ power: def.power, ...(def.gives === null ? {} : { gives: def.gives }) })}`; },
  },
  path: {
    name: '觉醒之路', note: '添加一条觉醒的路：要什么，给什么，鼎盛几个月。需要新契约或新文物的，先放进那一样，或写在同一组里。', max: MOD_LIMITS.paths,
    size: (item) => { const def = item as Extract<Tale, { type: 'path' }>; return `${def.asks.length} 样要求，${grantsText(def.grants)}，鼎盛 ${def.prime} 个月`; },
  },
  lore: {
    name: '风物志', note: '讲一处地方、一门手艺或一件东西，见识多了才看得到后面几段。写内置已有的东西，会换掉内置的那篇。', max: MOD_LIMITS.lore,
    size: (item) => { const { group, parts } = item as Extract<Tale, { type: 'lore' }>; return `${group}，${parts.length} 段`; },
  },
  lines: {
    name: '短句', note: '人物说的话、近况里此时此地的一句，或合约的缘由。一组一组地写，与内置的句子混在一起用。', max: MOD_LIMITS.lines,
    size: (item) => { const set = item as Extract<Tale, { type: 'lines' }>; return `${{ talk: '人物说的话', scenes: '此时此地', jobs: '委托缘由' }[set.for]}，${set.entries.flatMap((entry) => entry.lines).length} 句`; },
  },
};

function TaleDialog({ kind, definitions, lent, start, onAdd, onClose }: { kind: TaleKind; definitions: readonly Definition[]; lent: Things; start: string; onAdd: (items: readonly Tale[]) => void; onClose: () => void }): JSX.Element {
  const [text, setText] = useState(start);
  const { items, issues } = useMemo(() => (text.trim() === '' ? { items: [], issues: [] } : readTales(kind, text, definitions, lent)), [text]);
  const { name } = KIND[kind];
  return (
    <Dialog title={`${start === '' ? '粘贴' : '修改'}${name}`} onClose={onClose}>
      <label class="field"><span>{name}的 JSON</span><textarea rows={14} spellcheck={false} value={text} onInput={(event) => setText(event.currentTarget.value)} /><small>可以一次粘贴一组。编号与已有的相同时，会换掉那一个。</small></label>
      {issues.length > 0 && <ul class="plain error" role="alert">{issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
      {items.length > 0 && issues.length === 0 && <p class="good">{items.map((item) => `「${taleName(item)}」`).join('')}没有发现问题。</p>}
      <div class="actions"><Button tone="main" disabled={items.length === 0 || issues.length > 0} onClick={() => onAdd(items)}>放进模组</Button></div>
    </Dialog>
  );
}

/** 编辑器里的连环故事、风物志或短句：不做成表单，只收 JSON 并检查。 */
export function TaleList({ kind, definitions, lent, broken, onChange }: { kind: TaleKind; definitions: readonly Definition[]; lent: Things; broken: Definition | undefined; onChange: (next: Definition[]) => void }): JSX.Element {
  const [open, setOpen] = useState<Tale | 'new' | null>(null);
  const { name, note, max, size } = KIND[kind];
  const mine = definitions.filter((item): item is Tale => item.type === kind);
  const add = (items: readonly Tale[]): void => {
    const next = placeTales(definitions, items, open === 'new' ? null : open);
    if (next.filter((item) => item.type === kind).length > max) return say(`${name}最多 ${max} 个。`, 'bad');
    onChange(next);
    setOpen(null);
    say(`${items.map((item) => `「${taleName(item)}」`).join('')}已放进模组。`);
  };
  return (
    <>
      <h3>{name}</h3>
      <p class="muted">{note}用 JSON 写好再粘贴进来。</p>
      {mine.map((item) => (
        <div key={item.id} class="now">
          <div><strong>{taleName(item)}</strong><span class={broken === item ? 'error' : undefined}>{size(item)}</span></div>
          <div class="actions"><Button onClick={() => setOpen(item)}>修改</Button><Button tone="bad" onClick={() => onChange(definitions.filter((old) => old !== item))}>删除「{taleName(item)}」</Button></div>
        </div>
      ))}
      <Button disabled={mine.length >= max} onClick={() => setOpen('new')}>粘贴{name}</Button>
      {open !== null && <TaleDialog kind={kind} definitions={definitions} lent={lent} start={open === 'new' ? '' : JSON.stringify(open, null, 2)} onAdd={add} onClose={() => setOpen(null)} />}
    </>
  );
}
