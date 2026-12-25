import { Component, render, type ComponentChildren, type JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import './style.css';
import { moodsFor } from './audio-spec';
import { INTRO } from './guide';
import { hear } from './music';
import { advance, getState, learn, type Page, PAGES, savePrefs, service, set, useStore } from './store';
import { monthText } from './text';
import { Button, NumberField, Observer, useWorld } from './parts';
import { HomePage } from './pages/home';
import { MapPage } from './pages/map';
import { PeoplePage } from './pages/people';
import { PersonSheet } from './pages/person';
import { SkillsPage } from './pages/skills';
import { ContractsPage } from './pages/contracts';
import { CombatPage } from './pages/combat';
import { FamilyPage } from './pages/family';
import { NationsPage } from './pages/nations';
import { MysteryPage } from './pages/mystery';
import { IntelPage } from './pages/intel';
import { ChroniclePage } from './pages/chronicle';
import { LorePage } from './pages/lore';
import { SavesPage } from './pages/saves';
import { SettingsPage } from './pages/settings';
import { MenuPage, NewPage } from './pages/menu';
import { ModsPage } from './pages/mods';
import { EditorScreen } from './pages/editor-screen';

const PAGE: Record<Page, () => JSX.Element | null> = {
  home: HomePage, map: MapPage, people: PeoplePage, skills: SkillsPage, contracts: ContractsPage, combat: CombatPage, family: FamilyPage, nations: NationsPage, mystery: MysteryPage, intel: IntelPage, chronicle: ChroniclePage, lore: LorePage, saves: SavesPage, settings: SettingsPage,
};

/** 某一页出错时仍能去别的页，世界本身不受影响。 */
class Guard extends Component<{ children: ComponentChildren }, { message: string | null }> {
  override state = { message: null as string | null };
  static override getDerivedStateFromError(error: unknown): { message: string } {
    return { message: error instanceof Error ? error.message : String(error) };
  }
  override render(): ComponentChildren {
    if (this.state.message === null) return this.props.children;
    return <section class="section"><h2>这一页显示不出来</h2><p>存档没有受影响。请换到别的页面，或重新打开世界。</p><p class="error">{this.state.message}</p></section>;
  }
}

function Advance(): JSX.Element {
  const { busy } = useStore();
  const [open, setOpen] = useState(false);
  const [months, setMonths] = useState(60);
  const go = (count: number): void => { setOpen(false); void advance(count); };
  return (
    <div class="advance" role="group" aria-label="推进时间">
      <Button tone="main" disabled={busy !== null} onClick={() => go(1)}>过一个月</Button>
      <Button disabled={busy !== null} onClick={() => go(12)}>过一年</Button>
      <Button tone="plain" disabled={busy !== null} onClick={() => setOpen(!open)}>更久</Button>
      {open && <div class="popover"><NumberField label="月数" value={months} min={1} max={600} onChange={setMonths} /><div class="actions"><Button tone="main" onClick={() => go(months)}>推进 {months} 个月</Button><Button tone="plain" onClick={() => setOpen(false)}>算了</Button></div><p class="muted">遇到要紧的事会先停下。可以在设置里调整。</p></div>}
    </div>
  );
}

/** 初次来到一页时的说明，离开这一页就算看过。 */
function Intro({ page }: { page: Page }): JSX.Element | null {
  const { prefs } = useStore();
  const [fresh] = useState(prefs.guide && !prefs.seen.includes(page));
  useEffect(() => {
    if (page === 'family') learn('family');
    return () => {
      const { guide, seen } = getState().prefs;
      if (guide && INTRO[page] !== undefined && !seen.includes(page)) savePrefs({ seen: [...seen, page] });
    };
  }, []);
  return fresh && prefs.guide && INTRO[page] !== undefined ? <p class="banner intro">{INTRO[page]}</p> : null;
}

const GROUPS: Page[][] = [['home', 'skills', 'contracts', 'combat', 'family'], ['map', 'people', 'nations', 'mystery', 'intel', 'chronicle', 'lore'], ['saves', 'settings']];
const PRIMARY: Page[] = ['home', 'map', 'skills', 'people'];

function GameShell(): JSX.Element {
  const { page, person, game } = useStore();
  const { world, me, all } = useWorld();
  const [more, setMore] = useState(false);
  const main = useRef<HTMLElement>(null);
  const Current = PAGE[page];
  const go = (next: Page): void => { setMore(false); set({ page: next }); };
  useEffect(() => { main.current?.scrollTo(0, 0); window.scrollTo(0, 0); }, [page]);
  const link = (id: Page, extra = ''): JSX.Element => <button key={id} type="button" class={extra} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>{PAGES[id]}</button>;
  return (
    <div class="shell">
      <header class="top">
        <div class="when"><strong>{monthText(world.month)}</strong><span>{me === null ? '旁观' : me.name}，{game!.branch.name}{all && me !== null && '，全知视角'}</span></div>
        <Advance />
      </header>
      <nav class={`rail${more ? ' open' : ''}`} aria-label="页面">
        <span class="brand">忍者编年史</span>
        {GROUPS.flatMap((group) => group.map((id, index) => link(id, `${PRIMARY.includes(id) ? 'primary' : ''}${index === 0 ? ' first' : ''}`)))}
        <button type="button" class="more" aria-expanded={more} onClick={() => setMore(!more)}>{PRIMARY.includes(page) ? '更多' : PAGES[page]}</button>
      </nav>
      <main ref={main} class="page" key={page}>
        <h1 class="hidden">{PAGES[page]}</h1>
        <Guard key={page}><Intro page={page} /><Current /></Guard>
        {page === 'home' && me === null && world.people.every((item) => item.died !== null) && <Observer />}
      </main>
      {person !== null && <Guard key={`person-${person}`}><PersonSheet key={person} id={person} /></Guard>}
    </div>
  );
}

function BusyBar(): JSX.Element | null {
  const { busy } = useStore();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (busy === null) return undefined;
    const timer = setTimeout(() => setSlow(true), 200);
    return () => clearTimeout(timer);
  }, [busy === null]);
  if (busy === null || !slow) return null;
  return (
    <div class="busy" role="status"><span>{busy.label}{busy.total > 0 && `，${busy.done} / ${busy.total} 个月`}</span>
      {busy.total > 0 && <progress value={busy.done} max={busy.total} />}{busy.cancel && <Button onClick={() => void service.cancel()}>中止</Button>}</div>
  );
}

function App(): JSX.Element {
  const { screen, game, notice, prefs, draft } = useStore();
  useEffect(() => {
    document.documentElement.classList.toggle('still', !prefs.motion);
  }, [prefs.motion]);
  useEffect(() => hear(moodsFor(screen, game)), [screen, game]);
  return (
    <>
      <Guard key={screen}>
        {screen === 'menu' && <MenuPage />}{screen === 'new' && <NewPage />}{screen === 'mods' && <ModsPage />}{screen === 'editor' && draft !== null && <EditorScreen />}{screen === 'game' && game !== null && <GameShell />}
      </Guard>
      <BusyBar />
      <div class="notices" aria-live="polite">{notice !== null && <div class={`notice ${notice.kind}`} role={notice.kind === 'bad' ? 'alert' : undefined}><span>{notice.text}</span><Button tone="plain" onClick={() => set({ notice: null })}>知道了</Button></div>}</div>
    </>
  );
}

window.addEventListener('beforeunload', (event) => {
  if (getState().busy !== null) event.preventDefault();
});
render(<App />, document.getElementById('app')!);
