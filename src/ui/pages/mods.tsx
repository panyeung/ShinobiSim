import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { ModInfo } from '../../store/service';
import type { SetRecord } from '../../store/db';
import type { ModDraft } from '../../mods/schema';
import { PERMISSION_NAMES } from '../../mods/limits';
import { modKey, type Change } from '../../mods/build';
import { ENGINE_VERSION } from '../../engine/types';
import { attempt, download, say, service, set } from '../store';
import { Button, Check, Facts, Section, TextField } from '../parts';
import { modText, packBytes, usePacks } from '../packs';
import { readFile } from './menu';
import { Ask, dateText } from './saves';

export const KIND = { addon: '附加内容', scenario: '剧本', total_conversion: '总转换' } as const;
export const blankDraft = (id: string): ModDraft => ({
  format: 'shinobi-mod', formatVersion: 1,
  manifest: { id, version: '1.0.0', title: '未命名模组', summary: '', author: '佚名', license: 'CC-BY-4.0', kind: 'addon', engine: { min: ENGINE_VERSION, below: '2.0.0' }, dependencies: [], conflicts: [], loadAfter: [], permissions: [] },
  definitions: [],
});
const show = (value: unknown): string => (Array.isArray(value) ? value.join('、') : String(value));

export function ModsPage(): JSX.Element {
  const [mods, setMods] = useState<ModInfo[]>([]);
  const [sets, setSets] = useState<SetRecord[]>([]);
  const [drafts, setDrafts] = useState<{ key: string; draft: ModDraft; updated: number }[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [report, setReport] = useState<{ order: string[]; changes: Change[] } | null>(null);
  const [name, setName] = useState('');
  const packs = usePacks();
  const load = async (): Promise<void> => {
    setMods(await service.listMods());
    setSets(await service.listSets());
    setDrafts(await service.listDrafts());
  };
  useEffect(() => void load(), []);
  const install = (read: () => Uint8Array | Promise<Uint8Array>): void => void attempt('检查模组', async () => {
    const { mod, already } = await service.installMod(await read());
    await load();
    say(already ? `「${mod.manifest.title}」已经安装过。` : `已安装「${mod.manifest.title}」。`);
  });
  const installFile = (file: File | undefined): void => {
    if (file !== undefined) install(() => { if (file.size > 1024 * 1024) throw new Error('模组文件超过 1 MiB'); return readFile(file); });
  };
  const edit = (key: string, draft: ModDraft): void => set({ screen: 'editor', draft: { key, draft } });
  const freshId = (): string => { const used = new Set([...drafts.map((item) => item.draft.manifest.id), ...mods.map((item) => item.mod.manifest.id)]); let n = 1; while (used.has(`mod-draft-${n}`)) n += 1; return `mod-draft-${n}`; };
  return (
    <main class="page">
      <Section title="模组" aside={<Button tone="plain" onClick={() => set({ screen: 'menu' })}>返回</Button>}>
        <p>模组只含数据，不含程序：可以改数值、名称，添加特征、规则事件与剧本，但不能运行代码，也不能联网。</p>
        <div class="actions"><label class="button main file">安装模组文件<input type="file" accept=".json,.shinobimod" onChange={(event) => { installFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} /></label></div>
        {mods.length === 0 ? <p class="muted">还没有安装模组。</p> : mods.map((item) => {
          const { manifest } = item.mod;
          return (
            <details key={item.key} class="block"><summary><Check label={`${manifest.title} ${manifest.version}`} value={chosen.includes(item.key)} onChange={(on) => { setChosen(on ? [...chosen, item.key] : chosen.filter((key) => key !== item.key)); setReport(null); }} /></summary>
              <p>{manifest.summary}</p>
              <Facts items={[['作者', manifest.author], ['许可', manifest.license], ['类型', KIND[manifest.kind]], ['编号', manifest.id], ['权限', manifest.permissions.map((entry) => PERMISSION_NAMES[entry]).join('、') || '不需要'], ['依赖', manifest.dependencies.map((entry) => `${entry.id} ${entry.min} 起`).join('、') || '无'], ['使用中', item.usedBy.join('、') || '没有世界在用']]} />
              <div class="actions">
                <Button onClick={() => { const id = freshId(); edit(crypto.randomUUID(), JSON.parse(JSON.stringify({ format: item.mod.format, formatVersion: 1, manifest: { ...manifest, id, title: `${manifest.title}（副本）`.slice(0, 80) }, definitions: item.mod.definitions }).replaceAll(`"${manifest.id}:`, `"${id}:`)) as ModDraft); }}>复制为草稿</Button>
                <Button onClick={() => download(`${manifest.id}-${manifest.version}.shinobimod.json`, modText(item.mod), 'application/json')}>导出</Button>
                <Ask question="卸载这个模组？" tone="bad" onYes={() => void attempt('卸载', async () => { await service.removeMod(item.key); setChosen(chosen.filter((key) => key !== item.key)); await load(); })}>卸载</Ask>
              </div></details>
          );
        })}
      </Section>
      {packs.length > 0 && (
        <Section title="自带的剧本包">
          <p class="muted">随游戏附带，不必下载。安装后与别的模组一样使用；新建世界时也可以直接选。</p>
          <ul class="rows">{packs.map((mod) => (
            <li key={mod.manifest.id}><span><strong>{mod.manifest.title}</strong><small>{mod.manifest.summary}</small></span>
              {mods.some((item) => item.key === modKey(mod)) ? <Button disabled>已安装</Button> : <Button label={`安装「${mod.manifest.title}」`} onClick={() => install(() => packBytes(mod))}>安装</Button>}</li>
          ))}</ul>
        </Section>
      )}
      {mods.length > 0 && (
        <Section title="组合">
          <p class="muted">勾选上面的模组，检查它们能否一起使用。检查会真的建一个世界并推进一年。</p>
          <div class="actions">
            <Button disabled={chosen.length === 0} onClick={() => void attempt('检查组合', async () => { const result = await service.checkSet(chosen); setReport({ order: result.order.map((mod) => mod.manifest.title), changes: result.changes }); say('这些模组可以一起使用。'); })}>检查所选 {chosen.length} 个模组</Button>
          </div>
          {report !== null && <><p>加载顺序：{report.order.join('，然后 ')}</p>{report.changes.length > 0 && <div class="scroll"><table class="table wide"><thead><tr><th>改动</th><th>原值</th><th>新值</th><th>来自</th></tr></thead><tbody>{report.changes.map((item) => <tr key={item.target + item.path}><td>{item.target} {item.label}</td><td>{show(item.from)}</td><td>{show(item.to)}</td><td>{item.mod}</td></tr>)}</tbody></table></div>}</>}
          <div class="row"><TextField label="组合名称" value={name} max={40} onChange={setName} /><Button disabled={chosen.length === 0} onClick={() => void attempt('保存组合', async () => { setSets(await service.saveSet(name, chosen)); setName(''); say('组合已保存。'); })}>保存组合</Button></div>
          {sets.length > 0 && <ul class="rows">{sets.map((item) => <li key={item.key}><span><strong>{item.name}</strong><small>{item.mods.length} 个模组</small></span><span class="actions"><Button onClick={() => { setChosen(item.mods); setReport(null); }}>选用</Button><Ask question="删除这个组合？" onYes={() => void attempt('删除', async () => setSets(await service.deleteSet(item.key)))}>删除</Ask></span></li>)}</ul>}
        </Section>
      )}
      <Section title="草稿" aside={<Button onClick={() => edit(crypto.randomUUID(), blankDraft(freshId()))}>新建模组</Button>}>
        {drafts.length === 0 ? <p class="muted">自己做一个：改几个名字，或者写一条「每逢霜月，霜岭粮食减少」的规则。</p> : <ul class="rows">{drafts.map((item) => <li key={item.key}><span><strong>{item.draft.manifest.title}</strong><small>{item.draft.manifest.id}，改于 {dateText(item.updated)}</small></span><span class="actions"><Button onClick={() => edit(item.key, item.draft)}>编辑</Button><Ask question="删除这份草稿？" tone="bad" onYes={() => void attempt('删除', async () => { await service.deleteDraft(item.key); await load(); })}>删除</Ask></span></li>)}</ul>}
      </Section>
    </main>
  );
}
