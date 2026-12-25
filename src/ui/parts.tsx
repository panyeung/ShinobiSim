import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';
import { Sim } from '../engine/sim';
import type { Command, GameEvent } from './model';
import { play } from './sound';
import { act, problem, set, useGame, useStore } from './store';
import { eventText, monthText, Names, type Part } from './text';

/** 当前世界的只读视图。Sim 只用于复用引擎的查询函数，界面从不修改它。 */
export function useWorld() {
  const game = useGame();
  const { world, content, events } = game;
  const { prefs } = useStore();
  return useMemo(() => {
    const sim = new Sim(world, content);
    const me = world.player.id === null ? null : world.people[world.player.id];
    // 往下都用收窄到这个世界的内容，别的世界才有的地方与家族不会列出来。
    const { c } = sim;
    return { game, world, content: c, events, sim, me, names: new Names(world, c), all: prefs.view === 'all' || me === null };
  }, [game, prefs.view]);
}

export function Button({ children, onClick, tone, disabled, type = 'button', label }: { children: ComponentChildren; onClick?: () => void; tone?: 'main' | 'bad' | 'plain'; disabled?: boolean; type?: 'button' | 'submit'; label?: string }): JSX.Element {
  return <button type={type} class={`button ${tone ?? ''}`} disabled={disabled} aria-label={label} onClick={onClick}>{children}</button>;
}

/** 直接对应一条命令的按钮。不能执行时说明原因，而不是点了才报错。 */
export function Do({ command, children, tone, confirm, done, onDone }: { command: Command; children: ComponentChildren; tone?: 'main' | 'bad' | 'plain'; confirm?: string; done?: string; onDone?: () => void }): JSX.Element {
  const game = useGame();
  const { busy } = useStore();
  const [asking, ask] = useState(false);
  const id = useId();
  const reason = useMemo(() => problem(game, command), [game, JSON.stringify(command)]);
  const run = (): void => void act(command, done).then((ok) => {
    ask(false);
    if (ok) onDone?.();
  });
  if (asking && reason === null) {
    return (
      <span class="confirm" role="group" aria-label="确认">
        <span>{confirm}</span>
        <Button tone={tone === 'bad' ? 'bad' : 'main'} onClick={run}>确定</Button>
        <Button tone="plain" onClick={() => ask(false)}>算了</Button>
      </span>
    );
  }
  return (
    <span class="do">
      <button type="button" class={`button ${tone ?? ''}`} aria-disabled={reason !== null} aria-describedby={reason === null ? undefined : id} disabled={busy !== null && reason === null}
        onClick={() => { if (reason !== null) play('refuse'); else if (confirm === undefined) run(); else ask(true); }}>{children}</button>
      {reason !== null && <small id={id}>{reason}</small>}
    </span>
  );
}

export function PersonLink({ id }: { id: number }): JSX.Element {
  const { world } = useGame();
  const person = world.people[id];
  if (person === undefined) return <span>某人</span>;
  return <button type="button" class={`person${id === world.player.id ? ' self' : ''}`} onClick={() => set({ person: id })}>{person.name}</button>;
}

export const Sentence = ({ parts }: { parts: readonly Part[] }): JSX.Element => <>{parts.map((part, index) => (typeof part === 'string' ? part : <PersonLink key={index} id={part.person} />))}</>;

export function EventList({ events, empty = '还没有记录。', dated = true }: { events: readonly GameEvent[]; empty?: string; dated?: boolean }): JSX.Element {
  const { names } = useWorld();
  if (events.length === 0) return <p class="muted">{empty}</p>;
  return (
    <ol class="events">
      {events.map((event) => (
        <li key={event.id} class={`weight-${event.weight}`}>{dated && <time>{monthText(event.month)}</time>}<span><Sentence parts={eventText(names, event)} /></span></li>
      ))}
    </ol>
  );
}

/** 针脚：一针一个月。已过去的月份用山吹色线。 */
export function Stitches({ left, total }: { left: number; total: number }): JSX.Element {
  const shown = Math.min(total, 24);
  const done = Math.round(((total - left) / total) * shown);
  return <span class="stitches" role="img" aria-label={`共 ${total} 个月，还剩 ${left} 个月`}>{Array.from({ length: shown }, (_, index) => <i key={index} class={index < done ? 'done' : ''} />)}</span>;
}

export function Meter({ label, value, max, warn = false }: { label: string; value: number; max: number; warn?: boolean }): JSX.Element {
  return (
    <div class="meter">
      <span>{label}</span>
      <span class="track" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}><i class={warn ? 'warn' : ''} style={{ width: `${Math.min(100, (value / Math.max(1, max)) * 100)}%` }} /></span>
      <b>{value}</b>
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ComponentChildren }): JSX.Element {
  return <label class="field"><span>{label}</span>{children}{hint !== undefined && <small>{hint}</small>}</label>;
}

export function Select<T extends string | number>({ label, value, options, onChange, hint }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void; hint?: string }): JSX.Element {
  const known = options.some(([key]) => key === value);
  return (
    <Field label={label} hint={hint}>
      <select value={known ? String(options.findIndex(([key]) => key === value)) : ''} onChange={(event) => onChange(options[Number(event.currentTarget.value)][0])}>
        {!known && <option value="" disabled>请选择</option>}
        {options.map(([key, text], index) => <option key={String(key)} value={String(index)}>{text}</option>)}
      </select>
    </Field>
  );
}

export function NumberField({ label, value, min, max, step = 1, onChange, hint }: { label: string; value: number; min: number; max: number; step?: number; onChange: (value: number) => void; hint?: string }): JSX.Element {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = (raw: string): void => {
    const parsed = Math.round(Number(raw));
    const next = raw.trim() === '' || !Number.isFinite(parsed) ? value : Math.min(max, Math.max(min, parsed));
    setText(String(next));
    if (next !== value) onChange(next);
  };
  return (
    <Field label={label} hint={hint ?? `${min} 到 ${max}`}>
      <input type="number" inputMode="numeric" min={min} max={max} step={step} value={text} onInput={(event) => {
        const raw = event.currentTarget.value;
        setText(raw);
        const parsed = Number(raw);
        if (raw !== '' && Number.isInteger(parsed) && parsed >= min && parsed <= max) onChange(parsed);
      }} onBlur={(event) => commit(event.currentTarget.value)} />
    </Field>
  );
}

export function TextField({ label, value, max, onChange, hint, long = false }: { label: string; value: string; max: number; onChange: (value: string) => void; hint?: string; long?: boolean }): JSX.Element {
  return (
    <Field label={label} hint={hint}>
      {long ? <textarea rows={3} maxLength={max} value={value} onInput={(event) => onChange(event.currentTarget.value)} /> : <input type="text" maxLength={max} value={value} onInput={(event) => onChange(event.currentTarget.value)} />}
    </Field>
  );
}

export function Check({ label, value, onChange, hint }: { label: string; value: boolean; onChange: (value: boolean) => void; hint?: string }): JSX.Element {
  return <label class="check"><input type="checkbox" checked={value} onChange={(event) => onChange(event.currentTarget.checked)} /><span>{label}{hint !== undefined && <small>{hint}</small>}</span></label>;
}

/** 原生 dialog：焦点陷阱、Esc 关闭与遮罩都由浏览器负责。 */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === ref.current) onClose(); }}>
      <div class="dialog-body">
        <header><h2>{title}</h2><Button tone="plain" onClick={onClose}>关闭</Button></header>
        {children}
      </div>
    </dialog>
  );
}

export function Tabs<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }): JSX.Element {
  return (
    <div class="tabs" role="group" aria-label={label}>
      {options.map(([key, text]) => <button key={key} type="button" aria-pressed={key === value} onClick={() => onChange(key)}>{text}</button>)}
    </div>
  );
}

export const Section = ({ title, children, aside }: { title: string; children: ComponentChildren; aside?: ComponentChildren }): JSX.Element => (
  <section class="section"><header><h2>{title}</h2>{aside}</header>{children}</section>
);

export function Facts({ items }: { items: readonly (readonly [string, ComponentChildren])[] }): JSX.Element {
  return <dl class="facts">{items.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}

export const Observer = (): JSX.Element => <p class="muted">你现在是旁观者，没有可以操控的角色。可以继续推进，看这个世界如何延续；也可以在存档页回到较早的恢复点。</p>;
