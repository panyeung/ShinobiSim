import type { JSX } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { ModInfo, TimelineInfo } from '../../store/service';
import { BASE } from '../../engine/content';
import { START_MONTHS } from '../../engine/worldgen';
import { buildContent, modKey } from '../../mods/build';
import { attempt, enter, errorText, openBranch, progress, say, service, set } from '../store';
import { monthText, spanText, START_NAMES } from '../text';
import { Button, Check, Field, Section, Select, TextField } from '../parts';
import { packBytes, usePacks } from '../packs';
import { StitchMap } from './map';
import { Ask, dateText } from './saves';
import { Picture } from '../picture';
import { packOf } from '../image-spec';
import { imageUrl } from '../images';

export const readFile = async (file: File): Promise<Uint8Array> => new Uint8Array(await file.arrayBuffer());

export function MenuPage(): JSX.Element {
  const [list, setList] = useState<TimelineInfo[] | null>(null);
  const load = (): void => void service.list().then(setList).catch((error: unknown) => { setList([]); say(`读不到存档：${errorText(error)}`, 'bad'); });
  useEffect(load, []);
  const importFile = (file: File | undefined): void => {
    if (file === undefined) return;
    void attempt('导入', async () => {
      if (file.size > 16 * 1024 * 1024) throw new Error('文件超过 16 MiB');
      enter(await service.importWorld(await readFile(file)));
      say('世界已导入。');
    });
  };
  const cover = imageUrl('cover', 'menu');
  const latest = list?.[0]?.branches.reduce((a, b) => (b.updated > a.updated ? b : a));
  return (
    <div class="menu">
      <div class={cover === null ? 'cover' : 'cover painted'}>
        {cover !== null && <img src={cover} alt="" />}
        <h1 aria-label="忍者编年史">{[...'忍者编年史'].map((char) => <span key={char} aria-hidden="true">{char}</span>)}</h1>
        {cover === null && <StitchMap provinces={BASE.provinces} routes={BASE.routes} />}
        <p>一个人的一生，和它之后的许多代。</p>
      </div>
      <main class="menu-main">
        <div class="actions big">
          {latest !== undefined && <Button tone="main" onClick={() => void openBranch(latest.key)}>继续「{list![0].name}」</Button>}
          <Button tone={latest === undefined ? 'main' : undefined} onClick={() => set({ screen: 'new' })}>开始新的世界</Button>
          <label class="button file">导入世界文件<input type="file" accept=".shinobi,application/gzip" onChange={(event) => { importFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} /></label>
          <Button onClick={() => set({ screen: 'mods' })}>模组</Button>
        </div>
        <Section title="已有的世界">
          {list === null ? <p class="muted">正在读取…</p> : list.length === 0 ? <p class="muted">还没有世界。从一个种子开始，看它长成什么样。</p> : list.map((timeline) => (
            <div key={timeline.key} class="block">
              <h3>{timeline.name}<Ask question={`永久删除「${timeline.name}」及其全部分支？`} tone="bad" onYes={() => void attempt('删除', async () => { await service.deleteTimeline(timeline.key); load(); })}>删除</Ask></h3>
              <ul class="rows">{timeline.branches.map((branch) => (
                <li key={branch.key}><span><strong>{branch.name}</strong><small>{monthText(branch.summary.month)}，{branch.summary.player ?? '旁观'}，在世 {branch.summary.living} 人{branch.summary.sandboxed && '，沙盒'}{branch.summary.mods.length > 0 && `，模组：${branch.summary.mods.join('、')}`}</small><small>{dateText(branch.updated)}</small></span><Button onClick={() => void openBranch(branch.key)}>打开</Button></li>
              ))}</ul>
            </div>
          ))}
        </Section>
      </main>
    </div>
  );
}

const randomSeed = (): string => Array.from(crypto.getRandomValues(new Uint8Array(6)), (value) => value.toString(36).padStart(2, '0')).join('');

export function NewPage(): JSX.Element {
  const [name, setName] = useState('');
  const [seed, setSeed] = useState(randomSeed);
  const [start, setStart] = useState<number>(0);
  const [mods, setMods] = useState<ModInfo[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [scenario, setScenario] = useState('');
  useEffect(() => void service.listMods().then(setMods).catch(() => undefined), []);
  const packs = usePacks();
  // 自带的包不必先安装，创建时再装；已经装过的不重复列出。
  const extra = useMemo(() => packs.map((mod) => ({ key: modKey(mod), mod })).filter((item) => !mods.some((other) => other.key === item.key)), [packs, mods]);
  const listed = [...mods, ...extra];
  const choose = (key: string, on: boolean): void => {
    setChosen(on ? [...chosen, key] : chosen.filter((item) => item !== key));
    const mod = listed.find((item) => item.key === key)!.mod;
    const first = mod.definitions.find((item) => item.type === 'scenario');
    if (on && scenario === '' && first !== undefined) setScenario(`${mod.manifest.id}:${first.id}`);
    if (!on && scenario.startsWith(`${mod.manifest.id}:`)) setScenario('');
  };
  const built = useMemo(() => {
    try {
      const { content, changes } = buildContent([...mods, ...extra].filter((item) => chosen.includes(item.key)).map((item) => item.mod));
      return { content, changes, error: null };
    } catch (error) {
      return { content: null, changes: [], error: errorText(error) };
    }
  }, [mods, extra, chosen]);
  const story = built.content?.scenarios.find((item) => item.id === scenario);
  const create = (): void => void attempt('世界正在成形', async () => {
    for (const item of extra) if (chosen.includes(item.key)) await service.installMod(packBytes(item.mod));
    if (chosen.length > 0) await service.checkSet(chosen);
    const opened = await service.create({ name, seed, start, scenario: story?.id ?? null, mods: chosen }, progress);
    if (opened === null) say('已取消创建。');
    else enter(opened);
  }, true);
  return (
    <main class="page narrow">
      <Section title="开始新的世界" aside={<Button tone="plain" onClick={() => set({ screen: 'menu' })}>返回</Button>}>
        <TextField label="世界的名字（可不填）" value={name} max={40} onChange={setName} />
        <div class="row">
          <Field label="种子" hint={story?.seed != null ? `剧本固定为「${story.seed}」` : '同一颗种子总会长出同一个世界'}><input type="text" maxLength={128} disabled={story?.seed != null} value={seed} onInput={(event) => setSeed(event.currentTarget.value)} /></Field>
          <Button onClick={() => setSeed(randomSeed())}>换一颗</Button>
        </div>
        {story === undefined && <Select label="从何时开始" value={start} options={START_MONTHS.map((month, index) => [month, START_NAMES[index]] as const)} onChange={setStart} hint={start === 0 ? '两个国家，四个家族，六十八个人。' : `先由世界自行演变 ${spanText(start)}，再由你接手。`} />}
        {listed.length > 0 && (
          <fieldset><legend>模组与剧本包</legend>{listed.map((item) => <Check key={item.key} label={`${item.mod.manifest.title} ${item.mod.manifest.version}`} hint={item.mod.manifest.summary} value={chosen.includes(item.key)} onChange={(on) => choose(item.key, on)} />)}
            {built.error !== null ? <p class="error" role="alert">{built.error}</p> : chosen.length > 0 && <p class="muted">共改动 {built.changes.length} 处内容，新增 {built.content!.modRules.length} 条规则、{built.content!.life.length} 件人生事件。</p>}</fieldset>
        )}
        {built.content !== null && built.content.scenarios.length > 0 && <Select label="剧本" value={scenario} options={[['', '不使用剧本'] as const, ...built.content.scenarios.map((item) => [item.id, item.title] as const)]} onChange={setScenario} hint={story?.intro} />}
        {story !== undefined && <Picture kind="packs" id={packOf(story.id)} />}
        <div class="actions"><Button tone="main" disabled={built.error !== null || seed.trim() === ''} onClick={create}>创建世界</Button></div>
      </Section>
    </main>
  );
}
