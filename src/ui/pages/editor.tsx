import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { BASE, type Collection } from '../../engine/content';
import { START_MONTHS } from '../../engine/worldgen';
import type { TrialReport } from '../../mods/trial';
import type { Definition, LifeDraft, Mod, ModDraft, OverrideDef } from '../../mods/schema';
import { buildContent, checkMod, finishMod, fitManifest, ModError, usedPermissions, withNeeds } from '../../mods/load';
import { COLLECTION_NAMES, FIELDS, type Field as FieldDef } from '../../mods/fields';
import { PERMISSION_NAMES } from '../../mods/schema';
import { attempt, download, errorText, say, service, set, useStore } from '../store';
import { AREA, CAPABILITY, monthText, SKILL, START_NAMES } from '../text';
import type { Area, Skill } from '../model';
import { Button, Check, Facts, NumberField, Section, Select, Tabs, TextField } from '../parts';
import { LineChart } from './chart';
import { KIND } from './mods';
import { ConditionEditor, RuleEditor, type RuleDraft, type Vocabulary } from './rules';
import { LifeActions, LifeEditor, LifeImport, newLife } from './life-editor';
import { TaleList } from './tale-import';
import { duplicate, lifeText } from './life-draft';
import { newRule, ruleText } from './rule-text';
import { borrowable, thingsOf } from '../../mods/borrow';
import { join, ownThings } from '../../mods/things';

type Tab = 'about' | 'people' | 'blood' | 'techniques' | 'rules' | 'life' | 'civics' | 'world';
const TABS: [Tab, string][] = [['about', '基本信息'], ['people', '家族与职业'], ['blood', '血脉与特征'], ['techniques', '技法'], ['rules', '规则事件'], ['life', '人生事件'], ['civics', '制度与知识'], ['world', '世界与剧本']];
const COLLECTIONS: Record<Tab, Collection[]> = {
  about: [], people: ['clans', 'careers'], blood: ['bloodlines'], techniques: ['techniques'], rules: [], life: [], civics: ['blueprints', 'knowledge'],
  world: ['rules', 'provinces', 'routes', 'settlements', 'ruins', 'artifacts', 'creatures', 'pacts', 'realms', 'paths'],
};
const tabOf = (item: Definition | undefined): Tab => {
  if (item === undefined) return 'about';
  if (item.type === 'trait') return 'blood';
  if (item.type === 'rule') return 'rules';
  if (item.type === 'life' || item.type === 'story' || item.type === 'errand') return 'life';
  if (item.type === 'technique') return 'techniques';
  if (item.type === 'institution' || item.type === 'knowledge') return 'civics';
  if (item.type === 'clan') return 'people';
  if (item.type === 'scenario' || item.type === 'place' || item.type === 'creature' || item.type === 'site' || item.type === 'pact' || item.type === 'path' || item.type === 'lore' || item.type === 'lines') return 'world';
  return TABS.find(([tab]) => COLLECTIONS[tab].includes(item.target.split(':')[0] as Collection))?.[0] ?? 'world';
};
const labelOf = (kind: Collection, item: { id: string; name?: string; a?: string; b?: string }): string =>
  item.name ?? (kind === 'routes' ? `${BASE.provinces.find((entry) => entry.id === item.a)!.name}至${BASE.provinces.find((entry) => entry.id === item.b)!.name}` : COLLECTION_NAMES[kind]);
const enumText = (value: string): string => SKILL[value as Skill] ?? AREA[value as Area] ?? CAPABILITY[value] ?? value;
const DISTANCES = ['贴身', '近处', '远处'];
const show = (value: unknown): string => (Array.isArray(value) ? value.map((item) => DISTANCES[Number(item)]).join('、') : enumText(String(value)));

function ContentFields({ draft, tab, onChange }: { draft: ModDraft; tab: Tab; onChange: (definitions: Definition[]) => void }): JSX.Element {
  const kinds = COLLECTIONS[tab];
  const [kind, setKind] = useState(kinds[0]);
  const active = kinds.includes(kind) ? kind : kinds[0];
  const items = BASE[active] as readonly ({ id: string; name?: string } & Record<string, unknown>)[];
  const [picked, setPicked] = useState(items[0].id);
  const item = items.find((entry) => entry.id === picked) ?? items[0];
  const target = `${active}:${item.id}`;
  const overrides = draft.definitions.filter((entry): entry is OverrideDef => entry.type === 'override');
  const changed = (id: string): number => overrides.filter((entry) => entry.target === `${active}:${id}`).length;
  const write = (field: FieldDef, value: OverrideDef['value'] | null): void => {
    const rest = draft.definitions.filter((entry) => !(entry.type === 'override' && entry.target === target && entry.path === field.path));
    onChange(value === null || JSON.stringify(value) === JSON.stringify(item[field.path]) ? rest : [...rest, { type: 'override', target, path: field.path, value }]);
  };
  return (
    <>
      {kinds.length > 1 && <Tabs label="类别" value={active} options={kinds.map((entry) => [entry, COLLECTION_NAMES[entry]] as const)} onChange={setKind} />}
      {items.length > 1 && <Select label={COLLECTION_NAMES[active]} value={item.id} options={items.map((entry) => [entry.id, `${labelOf(active, entry)}${changed(entry.id) > 0 ? `（改了 ${changed(entry.id)} 处）` : ''}`] as const)} onChange={setPicked} />}
      <div class="grid">
        {FIELDS[active].map((field) => {
          const base = item[field.path];
          const override = overrides.find((entry) => entry.target === target && entry.path === field.path);
          const value = override?.value ?? base;
          const label = field.label;
          return (
            <div key={target + field.path} class={`override${override === undefined ? '' : ' changed'}`}>
              {field.kind === 'int' && <NumberField label={label} value={Number(value)} min={field.min} max={field.max} onChange={(next) => write(field, next)} />}
              {field.kind === 'text' && <TextField label={label} value={String(value)} max={field.max} long={field.max > 60} onChange={(next) => write(field, next)} />}
              {field.kind === 'enum' && <Select label={label} value={String(value)} options={field.values.map((entry) => [entry, enumText(entry)] as const)} onChange={(next) => write(field, typeof base === 'number' ? Number(next) : next)} />}
              {field.kind === 'distances' && <fieldset><legend>{label}</legend>{DISTANCES.map((name, distance) => <Check key={name} label={name} value={(value as number[]).includes(distance)} onChange={(on) => { const next = on ? [...(value as number[]), distance].sort() : (value as number[]).filter((entry) => entry !== distance); if (next.length > 0) write(field, next); }} />)}</fieldset>}
              {override !== undefined && <div class="restore"><span class="muted">原为 {show(base)}</span><Button tone="plain" onClick={() => write(field, null)}>恢复</Button></div>}
            </div>
          );
        })}
      </div>
    </>
  );
}

function freeId(definitions: readonly Definition[], prefix: string): string {
  const used = new Set(definitions.flatMap((item) => ('id' in item ? [item.id] : [])));
  let n = 1;
  while (used.has(`${prefix}-${n}`)) n += 1;
  return `${prefix}-${n}`;
}

function Scenario({ item, words, onChange, onRemove }: { item: Extract<Definition, { type: 'scenario' }>; words: Vocabulary; onChange: (item: Definition) => void; onRemove: () => void }): JSX.Element {
  const goals = item.objectives;
  const edit = (index: number, patch: Partial<(typeof goals)[number]>): void => onChange({ ...item, objectives: goals.map((goal, i) => (i === index ? { ...goal, ...patch } : goal)) });
  return (
    <fieldset><legend>剧本：{item.title}</legend>
      <TextField label="标题" value={item.title} max={80} onChange={(title) => onChange({ ...item, title })} />
      <TextField label="开场文字" value={item.intro} max={2000} long onChange={(intro) => onChange({ ...item, intro })} />
      <div class="row">
        <Select label="从何时开始" value={item.start} options={START_MONTHS.map((month, index) => [month, START_NAMES[index]] as const)} onChange={(start) => onChange({ ...item, start })} />
        <Select label="主角出身" value={item.clan ?? ''} options={[['', '不限'] as const, ...BASE.clans.map((clan) => [clan.id, clan.name] as const)]} onChange={(clan) => onChange({ ...item, clan: clan === '' ? null : clan })} />
        <TextField label="固定种子（留空则由玩家决定）" value={item.seed ?? ''} max={128} onChange={(seed) => onChange({ ...item, seed: seed === '' ? null : seed })} />
      </div>
      {goals.map((goal, index) => (
        <div key={goal.id} class="block"><div class="row"><TextField label={`目标 ${index + 1}`} value={goal.label} max={120} onChange={(label) => edit(index, { label })} /><Button tone="plain" disabled={goals.length === 1} onClick={() => onChange({ ...item, objectives: goals.filter((_, i) => i !== index) })}>删除目标</Button></div>
          <ConditionEditor value={goal.when} words={words} person onChange={(when) => edit(index, { when: when ?? { month_index: { op: 'gte', value: 12 } } })} /></div>
      ))}
      <div class="actions"><Button disabled={goals.length >= 8} onClick={() => { let n = 1; while (goals.some((goal) => goal.id === `goal-${n}`)) n += 1; onChange({ ...item, objectives: [...goals, { id: `goal-${n}`, label: '新的目标', when: { month_index: { op: 'gte', value: 60 } } }] }); }}>加一个目标</Button><Button tone="bad" onClick={onRemove}>删除剧本</Button></div>
    </fieldset>
  );
}

function References({ label, value, onChange }: { label: string; value: string[]; onChange: (value: string[]) => void }): JSX.Element {
  const [text, setText] = useState(value.join(' '));
  return <TextField label={label} value={text} max={900} hint="模组编号，用空格分开" onChange={(next) => { setText(next); onChange([...new Set(next.split(/[\s,，、]+/u).filter(Boolean))]); }} />;
}

export function EditorPage(): JSX.Element {
  const { draft: opened } = useStore();
  const key = opened!.key;
  const [draft, setDraft] = useState(opened!.draft);
  const [tab, setTab] = useState<Tab>('about');
  const [past, setPast] = useState<ModDraft[]>([]);
  const [future, setFuture] = useState<ModDraft[]>([]);
  const [saved, setSaved] = useState('尚未改动');
  const [trial, setTrial] = useState<TrialReport | null>(null);
  const [months, setMonths] = useState(12);
  const [installed, setInstalled] = useState<Mod[]>([]);
  const [pasting, setPasting] = useState(false);
  const first = useRef(true);
  const { manifest, definitions } = draft;

  useEffect(() => void service.listMods().then((list) => setInstalled(list.map((item) => item.mod))).catch(() => undefined), []);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return undefined;
    }
    setSaved('正在保存…');
    const timer = setTimeout(() => void service.saveDraft(key, draft).then(() => setSaved('已保存到本机'), (error: unknown) => setSaved(`没有保存：${errorText(error)}`)), 500);
    return () => clearTimeout(timer);
  }, [draft]);

  const change = (next: ModDraft): void => {
    setPast([...past.slice(-49), draft]);
    setFuture([]);
    setDraft(next);
  };
  const about = (patch: Partial<ModDraft['manifest']>): void => change({ ...draft, manifest: { ...manifest, ...patch } });
  const define = (next: Definition[]): void => change({ ...draft, definitions: next });
  const replace = (index: number, item: Definition): void => define(definitions.map((old, i) => (i === index ? item : old)));
  const remove = (index: number): void => define(definitions.filter((_, i) => i !== index));
  const undo = (): void => { const last = past.at(-1); if (last !== undefined) { setPast(past.slice(0, -1)); setFuture([draft, ...future]); setDraft(last); } };
  const redo = (): void => { const [next, ...rest] = future; if (next !== undefined) { setFuture(rest); setPast([...past, draft]); setDraft(next); } };

  // 依赖的模组里的东西也可以选。
  const lent = useMemo(() => borrowable(manifest, installed), [manifest.dependencies, installed]);
  const words: Vocabulary = {
    modId: manifest.id, things: join(ownThings(definitions), lent), traits: definitions.flatMap((item) => (item.type === 'trait' ? [item.id] : [])),
    counters: [...new Set([...JSON.stringify(definitions).matchAll(new RegExp(`"${manifest.id.replace(/[^a-z0-9-]/g, '')}:([a-z0-9-]+)","amount"`, 'g'))].map((match) => match[1]))],
  };
  const problem = useMemo(() => {
    if (definitions.length === 0) return { text: '还没有任何改动。', at: '' };
    try {
      checkMod({ ...draft, manifest: fitManifest(draft) }, join(lent, thingsOf(draft)));
      const mod = finishMod(draft);
      buildContent(withNeeds(mod, installed));
      return null;
    } catch (error) {
      return { text: errorText(error), at: error instanceof ModError ? error.at : '' };
    }
  }, [draft, installed]);
  const broken = problem === null ? undefined : definitions[Number(/definitions[[.](\d+)/.exec(problem.at)?.[1] ?? NaN)];
  const permissions = usedPermissions(definitions);
  const lives = definitions.filter((item): item is LifeDraft => item.type === 'life');

  const exportMod = (): void => void attempt('导出', async () => {
    const { mod, text } = await service.exportDraft(draft);
    download(`${mod.manifest.id}-${mod.manifest.version}.shinobimod.json`, text, 'application/json');
    say(`已导出「${mod.manifest.title}」。在模组页安装它，就能用来创建世界。`);
  });
  const installMod = (): void => void attempt('安装', async () => {
    const { text } = await service.exportDraft(draft);
    const { mod, already } = await service.installMod(new TextEncoder().encode(text));
    say(already ? '这个版本已经安装过。' : `已安装「${mod.manifest.title}」${mod.manifest.version}。`);
  });

  return (
    <main class="page">
      <Section title={manifest.title || '未命名模组'} aside={<span class="actions"><Button tone="plain" disabled={past.length === 0} onClick={undo}>撤销</Button><Button tone="plain" disabled={future.length === 0} onClick={redo}>重做</Button><Button tone="plain" onClick={() => void service.saveDraft(key, draft).catch(() => undefined).then(() => set({ screen: 'mods', draft: null }))}>返回</Button></span>}>
        <p class="muted" aria-live="polite">{saved}</p>
        <Tabs label="编辑内容" value={tab} options={TABS} onChange={setTab} />
      </Section>
      <div class="editor">
        <Section title={TABS.find(([id]) => id === tab)![1]}>
          {tab === 'about' && (
            <>
              <div class="grid">
                <TextField label="标题" value={manifest.title} max={80} onChange={(title) => about({ title })} />
                <TextField label="编号" value={manifest.id} max={48} hint="以 mod- 开头，只用小写字母、数字和连字符" onChange={(id) => { const next = id.toLowerCase().replace(/[^a-z0-9-]/g, ''); change(JSON.parse(JSON.stringify({ ...draft, manifest: { ...manifest, id: next } }).replaceAll(`"${manifest.id}:`, `"${next}:`)) as ModDraft); }} />
                <TextField label="版本" value={manifest.version} max={11} hint="形如 1.0.0" onChange={(version) => about({ version })} />
                <TextField label="作者" value={manifest.author} max={80} onChange={(author) => about({ author })} />
                <TextField label="许可" value={manifest.license} max={40} onChange={(license) => about({ license })} />
                <Select label="类型" value={manifest.kind} options={Object.entries(KIND) as [ModDraft['manifest']['kind'], string][]} onChange={(kind) => about({ kind })} hint={manifest.kind === 'total_conversion' ? '总转换必须替换所有名称' : undefined} />
              </div>
              <TextField label="简介" value={manifest.summary} max={500} long onChange={(summary) => about({ summary })} />
              <References label="须先加载" value={manifest.loadAfter} onChange={(loadAfter) => about({ loadAfter })} />
              <References label="互斥" value={manifest.conflicts} onChange={(conflicts) => about({ conflicts })} />
              {installed.length > 0 && <fieldset><legend>依赖</legend>{installed.filter((item) => item.manifest.id !== manifest.id).map((item) => <Check key={item.contentHash} label={`${item.manifest.title} ${item.manifest.version}`} value={manifest.dependencies.some((need) => need.id === item.manifest.id)} onChange={(on) => about({ dependencies: on ? [...manifest.dependencies, { id: item.manifest.id, min: item.manifest.version, below: `${Number(item.manifest.version.split('.')[0]) + 1}.0.0` }] : manifest.dependencies.filter((need) => need.id !== item.manifest.id) })} />)}</fieldset>}
            </>
          )}
          {COLLECTIONS[tab].length > 0 && <ContentFields key={tab} draft={draft} tab={tab} onChange={define} />}
          {tab === 'techniques' && <TaleList kind="technique" definitions={definitions} lent={lent} broken={broken} onChange={define} />}
          {tab === 'blood' && (
            <>
              <h3>特征</h3>
              <p class="muted">特征本身没有效果，由规则赋予与检查。</p>
              {definitions.map((item, index) => item.type === 'trait' && <div key={index} class="row"><TextField label="名称" value={item.name} max={20} onChange={(name) => replace(index, { ...item, name })} /><TextField label="描述" value={item.desc} max={200} onChange={(desc) => replace(index, { ...item, desc })} /><Button tone="plain" onClick={() => remove(index)}>删除</Button></div>)}
              <Button onClick={() => define([...definitions, { type: 'trait', id: freeId(definitions, 'trait'), name: '新的特征', desc: '' }])}>添加特征</Button>
            </>
          )}
          {tab === 'rules' && (
            <>
              {definitions.map((item, index) => item.type === 'rule' && <details key={index} open={broken === item || definitions.filter((entry) => entry.type === 'rule').length === 1}><summary><strong>{item.title}</strong><small>{ruleText(item, words.things)}</small></summary><RuleEditor rule={item} words={words} onChange={(next: RuleDraft) => replace(index, next)} /><Button tone="bad" onClick={() => remove(index)}>删除这条规则</Button></details>)}
              <Button tone="main" onClick={() => define([...definitions, newRule(freeId(definitions, 'rule'))])}>添加规则</Button>
            </>
          )}
          {tab === 'life' && (
            <>
              <p class="muted">人生中要自己拿主意的事。旁人也会遇到，按性情决定；多年后的回响让一次选择有始有终。</p>
              {definitions.map((item, index) => item.type === 'life' && (
                <details key={item.id} open={broken === item || lives.length === 1}><summary><strong>{item.title}</strong><small>{lifeText(item, words.things)}</small></summary>
                  <LifeEditor item={item} events={lives} words={words} onChange={(next) => replace(index, next)} />
                  <LifeActions item={item} events={lives} own={words.things} onDuplicate={() => { define(definitions.toSpliced(index + 1, 0, duplicate(item, definitions))); say('已在下面添了一份。'); }} onRemove={() => remove(index)} />
                </details>
              ))}
              <div class="actions"><Button tone="main" onClick={() => define([...definitions, newLife(freeId(definitions, 'life'))])}>添加人生事件</Button><Button onClick={() => setPasting(true)}>粘贴 JSON</Button></div>
              {pasting && <LifeImport definitions={definitions} lent={lent} onClose={() => setPasting(false)} onAdd={(items) => { define([...definitions, ...items]); setPasting(false); say(`已加入 ${items.length} 件人生事件。`); }} />}
              <TaleList kind="story" definitions={definitions} lent={lent} broken={broken} onChange={define} />
              <TaleList kind="errand" definitions={definitions} lent={lent} broken={broken} onChange={define} />
            </>
          )}
          {tab === 'people' && <TaleList kind="clan" definitions={definitions} lent={lent} broken={broken} onChange={define} />}
          {tab === 'civics' && (
            <>
              <TaleList kind="knowledge" definitions={definitions} lent={lent} broken={broken} onChange={define} />
              <TaleList kind="institution" definitions={definitions} lent={lent} broken={broken} onChange={define} />
            </>
          )}
          {tab === 'world' && (
            <>
              <h3>剧本</h3>
              {definitions.map((item, index) => item.type === 'scenario' && <Scenario key={index} item={item} words={words} onChange={(next) => replace(index, next)} onRemove={() => remove(index)} />)}
              <Button onClick={() => define([...definitions, { type: 'scenario', id: freeId(definitions, 'scenario'), title: '新的剧本', intro: '', seed: null, start: 0, clan: null, objectives: [{ id: 'goal-1', label: '撑过五年', when: { month_index: { op: 'gte', value: 60 } } }] }])}>添加剧本</Button>
              <TaleList kind="place" definitions={definitions} lent={lent} broken={broken} onChange={define} />
              <TaleList kind="creature" definitions={definitions} lent={lent} broken={broken} onChange={define} />
              <TaleList kind="site" definitions={definitions} lent={lent} broken={broken} onChange={define} />
              <TaleList kind="pact" definitions={definitions} lent={lent} broken={broken} onChange={define} />
              <TaleList kind="path" definitions={definitions} lent={lent} broken={broken} onChange={define} />
              <TaleList kind="lore" definitions={definitions} lent={lent} broken={broken} onChange={define} />
              <TaleList kind="lines" definitions={definitions} lent={lent} broken={broken} onChange={define} />
            </>
          )}
        </Section>
        <div>
          <Section title="检查">
            {problem === null ? <p class="good">没有发现问题，可以导出。</p> : <><p class="error" role="alert">{problem.text}</p>{broken !== undefined && <Button onClick={() => setTab(tabOf(broken))}>去修改</Button>}</>}
            <Facts items={[['改动', `${definitions.filter((item) => item.type === 'override').length} 处`], ['规则', String(definitions.filter((item) => item.type === 'rule').length)], ['人生事件', String(lives.length)], ['连环故事', String(definitions.filter((item) => item.type === 'story').length)], ['风物志', String(definitions.filter((item) => item.type === 'lore').length)], ['权限', permissions.map((item) => PERMISSION_NAMES[item]).join('、') || '不需要']]} />
            <div class="actions"><Button tone="main" disabled={problem !== null} onClick={exportMod}>导出模组</Button><Button disabled={problem !== null} onClick={installMod}>安装到本机</Button></div>
          </Section>
          <Section title="试运行">
            <p class="muted">在内存里建一个世界推进一段时间，不会留下存档。</p>
            <div class="row"><Select label="时长" value={months} options={[[12, '1 年'], [60, '5 年'], [120, '10 年']]} onChange={setMonths} /><Button disabled={problem !== null} onClick={() => void attempt('试运行', async () => setTrial(await service.tryDraft(draft, months)))}>试运行</Button></div>
            {trial !== null && (
              <>
                <Facts items={[['出生', String(trial.births)], ['去世', String(trial.deaths)], ['国家', String(trial.nations)], ...trial.objectives.map((month, index) => [`目标 ${index + 1}`, month === null ? '未达成' : `${monthText(month)}达成`] as const)]} />
                <h4>规则触发次数</h4>
                {definitions.some((item) => item.type === 'rule') ? <ul class="plain">{definitions.map((item) => item.type === 'rule' && <li key={item.id}>{item.title}：{trial.firings[`${manifest.id}:${item.id}`] ?? 0}</li>)}</ul> : <p class="muted">没有规则。</p>}
                {lives.length > 0 && <><h4>人生事件被遇到的次数</h4><ul class="plain">{lives.map((item) => <li key={item.id}>{item.title}：{trial.firings[`${manifest.id}:${item.id}`] ?? 0}</li>)}</ul></>}
                <LineChart title="在世人数" values={trial.living} months={trial.months} /><LineChart title="全世界粮食" values={trial.food} months={trial.months} /><LineChart title="全世界材料" values={trial.materials} months={trial.months} />
              </>
            )}
          </Section>
        </div>
      </div>
    </main>
  );
}
