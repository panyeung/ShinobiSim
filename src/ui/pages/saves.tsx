import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { PointInfo, TimelineInfo } from '../../store/service';
import { MAX_BRANCHES, MAX_SNAPSHOTS } from '../../store/service';
import { attempt, download, enter, leave, openBranch, say, service, useGame } from '../store';
import { monthText } from '../text';
import { Button, Check, Section, TextField } from '../parts';

export const dateText = (time: number): string => new Date(time).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

/** 需要二次确认的本地操作按钮。 */
export function Ask({ children, question, onYes, tone }: { children: string; question: string; onYes: () => void; tone?: 'bad' }): JSX.Element {
  const [open, setOpen] = useState(false);
  if (!open) return <Button tone={tone} onClick={() => setOpen(true)}>{children}</Button>;
  return <span class="confirm" role="group" aria-label="确认"><span>{question}</span><Button tone={tone ?? 'main'} onClick={() => { setOpen(false); onYes(); }}>确定</Button><Button tone="plain" onClick={() => setOpen(false)}>算了</Button></span>;
}

export function SavesPage(): JSX.Element {
  const game = useGame();
  const [points, setPoints] = useState<PointInfo[]>([]);
  const [timeline, setTimeline] = useState<TimelineInfo | null>(null);
  const [name, setName] = useState('');
  const [embed, setEmbed] = useState(true);
  const load = async (): Promise<void> => {
    setPoints(await service.points());
    setTimeline((await service.list()).find((item) => item.key === game.branch.timeline) ?? null);
  };
  useEffect(() => void load().catch(() => undefined), [game.branch.key, game.world.month, game.branch.name]);
  const branch = (point: string | null): void => void attempt('建立分支', async () => {
    const opened = await service.branch(point, name);
    setName('');
    enter(opened, 'saves');
    say(`已建立并打开分支「${opened.branch.name}」。`);
  });
  const share = (): void => void attempt('导出', async () => {
    const bytes = await service.exportWorld(embed);
    const file = `${(timeline?.name ?? game.world.seed).replace(/[\\/:*?"<>|\s]+/gu, '-')}-${game.world.month}.shinobi`;
    download(file, bytes as BlobPart, 'application/gzip');
    say(`已导出「${file}」。`);
  });
  const row = (point: PointInfo): JSX.Element => (
    <li key={point.key}><span><strong>{point.name}</strong><small>{monthText(point.month)}，保存于 {dateText(point.created)}</small></span>
      <span class="actions"><Button onClick={() => branch(point.key)}>由此另开分支</Button>
        <Ask question="之后的历史会被抹去。" onYes={() => void attempt('回到过去', async () => enter(await service.rewind(point.key), 'saves'))} tone="bad">回到此刻</Ask>
        <Ask question="删除这个存档点？" onYes={() => void attempt('删除', async () => setPoints(await service.deletePoint(point.key)))}>删除</Ask></span></li>
  );
  const snapshots = points.filter((item) => item.kind === 'snapshot');
  const recoveries = points.filter((item) => item.kind === 'recovery');
  return (
    <>
      <Section title="存档" aside={<Button onClick={leave}>回到主菜单</Button>}>
        <p>每次行动和推进都会自动保存在这台设备的浏览器里。清除浏览器数据会一并清掉存档，重要的世界请导出一份。</p>
        <TextField label="给新的快照或分支起名（可不填）" value={name} max={40} onChange={setName} />
        <div class="actions">
          <Button tone="main" disabled={snapshots.length >= MAX_SNAPSHOTS} onClick={() => void attempt('保存快照', async () => { setPoints(await service.snapshot(name)); setName(''); say('快照已保存。'); })}>保存快照</Button>
          <Button disabled={(timeline?.branches.length ?? 0) >= MAX_BRANCHES} onClick={() => branch(null)}>从现在另开分支</Button>
          <span class="muted">快照 {snapshots.length}/{MAX_SNAPSHOTS}，分支 {timeline?.branches.length ?? 1}/{MAX_BRANCHES}</span>
        </div>
      </Section>
      <Section title="快照">{snapshots.length === 0 ? <p class="muted">还没有快照。做重大决定之前，不妨存一个。</p> : <ul class="rows">{snapshots.map(row)}</ul>}</Section>
      <Section title="自动恢复点">{recoveries.length === 0 ? <p class="muted">每次推进前会自动留下一个，最多三个。</p> : <ul class="rows">{recoveries.map(row)}</ul>}</Section>
      <Section title="这条时间线的分支">
        <ul class="rows">{timeline?.branches.map((item) => (
          <li key={item.key}><span><strong>{item.name}</strong>{item.key === game.branch.key && '（正在进行）'}<small>{monthText(item.summary.month)}，{item.summary.player ?? '旁观'}{item.from !== null && `，自${monthText(item.from.month)}分出`}</small></span>
            {item.key !== game.branch.key && <span class="actions"><Button onClick={() => void openBranch(item.key)}>切换到此</Button><Ask question="永久删除这条分支？" tone="bad" onYes={() => void attempt('删除分支', async () => { await service.deleteBranch(item.key); await load(); })}>删除</Ask></span>}</li>
        ))}</ul>
      </Section>
      <Section title="分享">
        <p>导出的文件包含整个世界与全部历史，别人可以在主菜单导入。其中不含你的任何个人信息。</p>
        {game.mods.length > 0 && <Check label="附带所用模组" hint="分享前请确认模组许可允许再分发。不附带时，对方须先自行安装。" value={embed} onChange={setEmbed} />}
        <Button tone="main" onClick={share}>导出世界文件</Button>
      </Section>
    </>
  );
}
