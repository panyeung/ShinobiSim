import { readFileSync } from 'node:fs';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openM5SaveStore } from '../../src/persistence/m5Store';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { rngSnapshotSchema, splitmix64Next } from '../../src/simulation/core/rng';
import type { M5ArchiveEvent, M5WorldState } from '../../src/simulation/core/m5Types';
import { M5EngineService } from '../../src/workers/m5EngineService';
import { m5RelevantEvents, type M5ClientPort } from '../../src/app/m5App';
import { mountM5Playtest } from '../../src/app/m5View';
import type { M5CommandResult } from '../../src/simulation/core/m5Commands';
import type {
  M5AdvanceCommand,
  M5AdvanceProgress,
  M5CharacterInspector,
  M5EngineQuery,
  M5EngineQueryResult,
  M5NonAdvanceCommand,
} from '../../src/workers/m5Protocol';

/* ------------------------------------------------------------------------- */
/* Minimal DOM                                                               */
/* ------------------------------------------------------------------------- */

interface FakeEventInit {
  readonly key?: string;
  readonly ctrlKey?: boolean;
  readonly target?: FakeElement;
}

interface FakeEvent extends FakeEventInit {
  readonly type: string;
  readonly target: FakeElement;
  defaultPrevented: boolean;
  preventDefault(): void;
}

type FakeListener = (event: FakeEvent) => void;

class FakeNode {
  readonly childNodes: FakeNode[] = [];
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, FakeListener[]>();
  ownText = '';
  className = '';
  id = '';
  hidden = false;
  disabled = false;
  parentNode: FakeNode | null = null;
  tabIndex = 0;

  constructor(
    readonly ownerDocument: FakeDocument,
    readonly nodeName: string,
    readonly nodeType: number,
  ) {}

  get children(): FakeElement[] {
    return this.childNodes.filter((node): node is FakeElement => node.nodeType === 1);
  }

  get textContent(): string {
    return this.ownText + this.childNodes.map((node) => node.textContent).join('');
  }

  set textContent(value: string) {
    this.ownText = value;
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes.length = 0;
  }

  append(...nodes: Array<FakeNode | string>): void {
    for (const raw of nodes) {
      const node = typeof raw === 'string'
        ? new FakeText(this.ownerDocument, raw)
        : raw;
      node.parentNode?.removeChild(node);
      node.parentNode = this;
      this.childNodes.push(node);
    }
  }

  removeChild(node: FakeNode): void {
    const index = this.childNodes.indexOf(node);
    if (index >= 0) this.childNodes.splice(index, 1);
    node.parentNode = null;
  }

  replaceChildren(...nodes: Array<FakeNode | string>): void {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes.length = 0;
    this.ownText = '';
    this.append(...nodes);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'id') this.id = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  addEventListener(type: string, listener: FakeListener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  dispatch(type: string, init: FakeEventInit = {}): FakeEvent {
    const event: FakeEvent = {
      type,
      target: init.target ?? (this as unknown as FakeElement),
      key: init.key,
      ctrlKey: init.ctrlKey,
      defaultPrevented: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
    };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }

  click(): void {
    this.dispatch('click');
  }

  focus(): void {
    this.ownerDocument.activeElement = this as unknown as FakeElement;
  }
}

class FakeText extends FakeNode {
  constructor(ownerDocument: FakeDocument, text: string) {
    super(ownerDocument, '#text', 3);
    this.ownText = text;
  }
}

class FakeElement extends FakeNode {
  readonly tagName: string;
  private _value = '';
  type = '';
  accept = '';
  autocomplete = '';
  min = '';
  max = '';
  step = '';
  placeholder = '';
  href = '';
  download = '';
  files: Array<{ text(): Promise<string> }> = [];
  multiple = false;
  size = 0;
  selected = false;
  checked = false;
  scrollLeft = 0;
  scrollTop = 0;

  constructor(ownerDocument: FakeDocument, tagName: string) {
    super(ownerDocument, tagName.toUpperCase(), 1);
    this.tagName = tagName.toUpperCase();
  }

  get options(): FakeOption[] {
    return this.children.filter((child): child is FakeOption => child.tagName === 'OPTION');
  }

  get selectedOptions(): FakeOption[] {
    return this.options.filter((option) => option.selected);
  }

  set value(value: string) {
    this._value = value;
  }

  get value(): string {
    if (this.tagName === 'SELECT') {
      const options = this.options;
      if (this._value.length > 0 && options.some((option) => option.value === this._value)) return this._value;
      return options[0]?.value ?? '';
    }
    return this._value;
  }
}

class FakeOption extends FakeElement {
  constructor(ownerDocument: FakeDocument) {
    super(ownerDocument, 'option');
  }
}

class FakeDocument {
  activeElement: FakeElement | null = null;

  createElement(tag: string): FakeElement {
    if (tag === 'option') return new FakeOption(this);
    return new FakeElement(this, tag);
  }
}

function byTestId(root: FakeNode, testId: string): FakeElement {
  const found = maybeTestId(root, testId);
  if (!found) throw new Error(`Missing test id ${testId}`);
  return found;
}

function maybeTestId(root: FakeNode, testId: string): FakeElement | null {
  if (root.nodeType === 1 && (root as FakeElement).dataset.testid === testId) return root as FakeElement;
  for (const child of root.children) {
    const found = maybeTestId(child, testId);
    if (found) return found;
  }
  return null;
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 60_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function click(element: FakeElement): void {
  element.dispatch('click');
}

/* ------------------------------------------------------------------------- */
/* Real M5 service fixtures                                                  */
/* ------------------------------------------------------------------------- */

interface PendingClientTracker {
  pending: number;
}

const REGISTRY = createM5ContentRegistry();
const openedServices: M5EngineService[] = [];
const activeClientTrackers: PendingClientTracker[] = [];

async function waitForClientIdle(tracker: PendingClientTracker): Promise<void> {
  let idleChecks = 0;
  await waitFor(() => {
    if (tracker.pending > 0) {
      idleChecks = 0;
      return false;
    }
    idleChecks += 1;
    return idleChecks >= 3;
  }, 'in-flight client work to settle', 90_000);
}

function trackClient(client: M5ClientPort, tracker: PendingClientTracker): M5ClientPort {
  const track = <Args extends unknown[], Result>(
    call: (...args: Args) => Promise<Result>,
  ): (...args: Args) => Promise<Result> => (...args) => {
    tracker.pending += 1;
    try {
      return call(...args).finally(() => {
        tracker.pending -= 1;
      });
    } catch (error) {
      tracker.pending -= 1;
      throw error;
    }
  };
  return {
    create: track((seed: string, professionId?: string | null) => client.create(seed, professionId)),
    load: track((worldId: string) => client.load(worldId)),
    listStored: track(() => client.listStored()),
    migrateStored: track((sourceWorldId: string) => client.migrateStored(sourceWorldId)),
    save: track(() => client.save()),
    command: track((command: M5NonAdvanceCommand) => client.command(command)),
    advance: track((command: M5AdvanceCommand, onProgress?: (progress: M5AdvanceProgress) => void) => (
      client.advance(command, onProgress)
    )),
    cancel: track((commandId: string) => client.cancel(commandId)),
    query: track((query: M5EngineQuery) => client.query(query)),
    exportPortable: track((worldId: string) => client.exportPortable(worldId)),
    importPortable: track((text: string) => client.importPortable(text)),
  };
}

afterEach(async () => {
  for (const tracker of activeClientTrackers.splice(0)) {
    await waitForClientIdle(tracker);
  }
  for (const service of openedServices.splice(0)) service.close();
  vi.unstubAllGlobals();
}, 120_000);

function createService(dbName: string): { service: M5EngineService; factory: IDBFactory } {
  const factory = new IDBFactory();
  const store = openM5SaveStore({ indexedDB: factory, dbName, now: () => 1_000 });
  const service = new M5EngineService({ store, registry: REGISTRY });
  openedServices.push(service);
  return { service, factory };
}

function clientFor(service: M5EngineService): M5ClientPort {
  return {
    create: (seed) => service.create(seed),
    load: (worldId) => service.load(worldId),
    listStored: () => service.listStored(),
    migrateStored: (sourceWorldId) => service.migrateStored(sourceWorldId),
    save: () => service.save(),
    command: async (command) => await service.execute(command) as M5CommandResult,
    advance: async (command, onProgress) => await service.advance(command, onProgress),
    cancel: async (commandId) => service.cancel(commandId),
    query: (query) => service.query(query) as Promise<M5EngineQueryResult>,
    exportPortable: (worldId) => service.exportPortable(worldId),
    importPortable: (text) => service.importPortable(text),
  };
}

function installDocument(): FakeDocument {
  const doc = new FakeDocument();
  vi.stubGlobal('document', doc);
  return doc;
}

async function mountWorld(
  client: M5ClientPort,
  state: M5WorldState,
): Promise<{ root: FakeElement; dispose: () => void; onBack: ReturnType<typeof vi.fn> }> {
  const doc = installDocument();
  const root = doc.createElement('div');
  const onBack = vi.fn();
  const tracker: PendingClientTracker = { pending: 0 };
  activeClientTrackers.push(tracker);
  const dispose = mountM5Playtest(root as unknown as HTMLElement, trackClient(client, tracker), state, onBack, {
    acquire: async () => 'owned',
    release: () => undefined,
  });
  await waitFor(() => maybeTestId(root, 'm5-summary-world-id')?.dataset.worldId === state.worldId, 'summary render');
  await waitFor(() => maybeTestId(root, 'm5-character-name') !== null, 'character panel render');
  await waitFor(() => maybeTestId(root, 'm5-status')?.textContent?.includes('M5 世界已就绪') === true, 'ready status');
  return { root, dispose, onBack };
}

function setLifeStreamRoll(
  state: M5WorldState,
  characterId: string,
  predicate: (roll: number) => boolean,
): void {
  const limit = 2 ** 53;
  const cutoff = limit - (limit % 10_000);
  let encoded: string | null = null;
  for (let candidate = 1n; candidate < 2_000_000n; candidate += 1n) {
    const next = splitmix64Next(candidate);
    const value = Number(next.value >> 11n);
    if (value >= cutoff) continue;
    if (predicate(value % 10_000)) {
      encoded = candidate.toString(16).padStart(16, '0');
      break;
    }
  }
  if (encoded === null) throw new Error('no RNG state found');
  state.rng = rngSnapshotSchema.parse({
    ...state.rng,
    streams: { ...state.rng.streams, [`character.life.${characterId}`]: encoded },
  });
}

function forceMortality(state: M5WorldState, dyingCharacterIds: readonly string[]): void {
  const dying = new Set(dyingCharacterIds);
  for (const character of state.characters) {
    setLifeStreamRoll(
      state,
      character.characterId,
      dying.has(character.characterId) ? (roll) => roll < 50 : (roll) => roll >= 9_000,
    );
  }
}

async function restageState(
  service: M5EngineService,
  factory: IDBFactory,
  dbName: string,
  worldId: string,
  mutate: (state: M5WorldState) => void,
): Promise<M5WorldState> {
  const store = openM5SaveStore({ indexedDB: factory, dbName, now: () => 1_000 });
  try {
    const loaded = await store.loadM5(worldId, REGISTRY);
    if (loaded.status !== 'loaded' && loaded.status !== 'recovered') {
      throw new Error(`Could not load fixture state: ${loaded.status}`);
    }
    const staged = structuredClone(loaded.state);
    mutate(staged);
    await store.save(staged, loaded.history.events, REGISTRY, {
      expectedPreviousRevision: loaded.state.revision,
    });
    return await service.load(worldId);
  } finally {
    store.close();
  }
}

async function issueContractForAcceptance(
  service: M5EngineService,
  factory: IDBFactory,
  dbName: string,
  created: M5WorldState,
): Promise<string> {
  const originalControlledId = created.politics.controlledCharacterId!;
  const issuerState = await restageState(service, factory, dbName, created.worldId, (state) => {
    const issuerOffice = state.politics.offices.find((office) => office.officeId === 'shinobi-m3:office-authority-s4')!;
    state.politics.controlledCharacterId = issuerOffice.holderId;
  });
  const issuerId = issuerState.politics.controlledCharacterId!;
  const account = issuerState.economy.accounts.find((entry) =>
    entry.kind === 'settlement'
    && entry.settlementId === 'shinobi-m3:settlement-s4'
    && entry.resourceId === 'shinobi-m3:resource-currency')!;
  const result = await service.execute({
    commandId: 'cmd-ui-fixture-contract',
    actorId: issuerId,
    expectedRevision: issuerState.revision,
    kind: 'create_contract',
    payload: {
      actingCharacterId: issuerId,
      issuerAccountId: account.accountId,
      objective: { kind: 'reach_province', targetProvinceId: 'shinobi-m1:location-river-crossing' },
      deadlineMonthIndex: 12,
      rewardResourceId: 'shinobi-m3:resource-currency',
      rewardQuantity: 1,
    },
  }) as M5CommandResult;
  if (result.status !== 'applied') throw new Error(`contract fixture rejected: ${result.status}`);
  const createdEvent = result.events.find((event) => event.type === 'contract_created');
  const payload = createdEvent?.payload as { readonly contractId?: string } | undefined;
  if (!payload?.contractId) throw new Error('contract fixture has no contractId');
  await restageState(service, factory, dbName, created.worldId, (state) => {
    state.politics.controlledCharacterId = originalControlledId;
  });
  return payload.contractId;
}

async function createBirth(service: M5EngineService, created: M5WorldState, commandId: string): Promise<string> {
  const actorId = created.politics.controlledCharacterId!;
  const result = await service.execute({
    commandId,
    actorId,
    expectedRevision: created.revision,
    kind: 'create_birth',
    payload: {
      templateId: 'shinobi-m5:character-01',
      locationId: 'shinobi-m1:location-hidden-leaf',
      biologicalParentIds: [actorId],
      socialParentIds: [],
    },
  }) as M5CommandResult;
  if (result.status !== 'applied') throw new Error(`birth fixture rejected: ${result.status}`);
  const born = result.events.find((event) => event.type === 'character_born');
  const payload = born?.payload as { readonly characterId?: string } | undefined;
  if (!payload?.characterId) throw new Error('birth fixture has no characterId');
  return payload.characterId;
}

function syntheticEvent(input: {
  readonly sequence: number;
  readonly monthIndex: number;
  readonly type: string;
  readonly participants: ReadonlyArray<{ readonly kind: string; readonly id: string }>;
  readonly payload: Readonly<Record<string, unknown>>;
}): M5ArchiveEvent {
  return {
    eventFormatVersion: 5,
    id: `fixture-event-${String(input.sequence).padStart(6, '0')}`,
    monthIndex: input.monthIndex,
    sequence: input.sequence,
    participants: input.participants,
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'player_action',
    commandExecutionId: null,
    type: input.type,
    payload: input.payload,
  } as unknown as M5ArchiveEvent;
}

function eventParticipants(event: M5ArchiveEvent): ReadonlyArray<{ readonly kind: string; readonly id: string }> {
  const participants = (event as { readonly participants?: ReadonlyArray<{ readonly kind: string; readonly id: string }> }).participants;
  return Array.isArray(participants) ? participants : [];
}

function forbiddenEnglishCopy(text: string): string[] {
  // Stable data identifiers are not UI copy; strip them before checking for leaked English labels.
  const copy = text.replace(/\b(?:world|contract|cmd|character|evt|goal|account|activity|ledger|player)_[0-9a-z]{4,}\b/g, '');
  const forbidden = [
    'Create M5', 'Open M5', 'Advance', 'Save', 'Export', 'Import', 'Character', 'Clan',
    'Sandbox', 'Recent', 'Activity', 'Goals', 'Relationships', 'Mentor', 'Succession',
    'Train', 'Travel', 'Teach', 'Fight', 'Avoid', 'Contract', 'Status', 'Observed',
    'Living', 'Deceased', 'Standard', 'Non-standard', 'Reason', 'Rejected', 'Success',
    'Stored', 'World control', 'Player actions', 'Event', 'Standalone', 'Apply', 'Cancel',
  ];
  return forbidden.filter((word) => new RegExp(`(?<![A-Za-z])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z])`, 'i').test(copy));
}

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

describe('M5 player app', () => {
  it('creates a fresh M5 world and renders Chinese content, character, clan, sandbox and event panels', async () => {
    const { service } = createService('m5-ui-fresh');
    const world = await service.create('m5-campaign-1');
    const { root } = await mountWorld(clientFor(service), world);

    const view = byTestId(root, 'm5-view');
    expect(byTestId(root, 'm5-content-named-npcs').textContent).toContain('72');
    expect(byTestId(root, 'm5-content-clans').textContent).toContain('4');
    expect(byTestId(root, 'm5-content-settlements').textContent).toContain('6');
    expect(byTestId(root, 'm5-content-bloodlines').textContent).toContain('4');
    expect(byTestId(root, 'm5-content-techniques').textContent).toContain('15');
    expect(byTestId(root, 'm5-content-professions').textContent).toContain('4');
    expect(byTestId(root, 'm5-character-name').textContent).toBe('第1席位持有者');
    expect(byTestId(root, 'm5-character-panel').textContent).toContain('所属家族');
    expect(byTestId(root, 'm5-character-panel').textContent).toContain('第一忍者集团');
    expect(byTestId(root, 'm5-character-panel').textContent).toContain('生命值');
    expect(byTestId(root, 'm5-character-panel').textContent).toContain('技术与掌握');
    expect(byTestId(root, 'm5-character-panel').textContent).toContain('继承与控制');
    expect(byTestId(root, 'm5-clan-panel').textContent).toContain('第一忍者集团');
    expect(byTestId(root, 'm5-clan-panel').textContent).toContain('第二忍者集团');
    expect(byTestId(root, 'm5-clan-panel').textContent).toContain('青岚一族');
    expect(byTestId(root, 'm5-clan-panel').textContent).toContain('赤羽一族');
    expect(byTestId(root, 'm5-clan-panel').textContent).toContain('当前首领');
    expect(byTestId(root, 'm5-sandbox-standard').textContent).toContain('10,000');
    expect(byTestId(root, 'm5-summary-world-id').textContent).toBe('M5 世界存档');
    expect(byTestId(root, 'm5-summary-world-id').textContent).not.toContain('world_');
    expect(byTestId(root, 'm5-summary-world-id').dataset.worldId).toBe(world.worldId);
    expect(byTestId(root, 'm5-sandbox-current').textContent).toContain('10000');
    expect(byTestId(root, 'm5-sandbox-current').textContent).toContain('当前寿命倍率');
    expect(byTestId(root, 'm5-sandbox-current').textContent).not.toContain('lifespanScaleBp');
    expect(byTestId(root, 'm5-sandbox-tag').textContent).toBe('（标准）');
    expect(byTestId(root, 'm5-back').textContent).toBe('返回主菜单');
    expect(byTestId(root, 'm5-advance-progress').textContent).toBe('尚未开始推进。');
    expect(byTestId(root, 'm5-event-panel').textContent).toContain('事件动态');
    expect(byTestId(root, 'm5-events').textContent.length).toBeGreaterThan(0);
    expect(byTestId(root, 'm5-events').textContent).toContain('世界创建');
    expect(byTestId(root, 'm5-events').textContent).not.toContain('世界升级');
    expect(byTestId(root, 'm5-events').textContent).not.toContain('来源世界');
    expect(byTestId(root, 'm5-events').textContent).not.toMatch(/world_/);
    expect(byTestId(root, 'm5-layout').className).toContain('m5-layout');
    expect(byTestId(root, 'm5-provinces').textContent).toContain('隐叶村');
    expect(byTestId(root, 'm5-provinces').textContent).toContain('受控角色所在省份');

    const leaked = forbiddenEnglishCopy(view.textContent);
    expect(leaked).toEqual([]);
    expect(view.textContent).toMatch(/[\u3400-\u9fff]/);
  });

  it('shows the selected starting profession on the controlled character and “无” when unset', async () => {
    const selectedSetup = createService('m5-ui-profession-selected');
    const selected = await selectedSetup.service.create('m5-ui-profession-selected', 'shinobi-m5:profession-2');
    const { root } = await mountWorld(clientFor(selectedSetup.service), selected);
    expect(byTestId(root, 'm5-character-profession').textContent).toBe('教师');
    await selectedSetup.service.save();
    const loaded = await selectedSetup.service.load(selected.worldId);
    const { root: reopenedRoot } = await mountWorld(clientFor(selectedSetup.service), loaded);
    expect(byTestId(reopenedRoot, 'm5-character-profession').textContent).toBe('教师');

    const defaultSetup = createService('m5-ui-profession-default');
    const fallback = await defaultSetup.service.create('m5-ui-profession-default');
    const { root: defaultRoot } = await mountWorld(clientFor(defaultSetup.service), fallback);
    expect(byTestId(defaultRoot, 'm5-character-profession').textContent).toBe('无');
  });

  it('runs train and travel through the worker client and shows activity, route, arrival and rejection reasons', { timeout: 120_000 }, async () => {
    const { service } = createService('m5-ui-train-travel');
    const world = await service.create('m5-ui-train-travel');
    const { root } = await mountWorld(clientFor(service), world);

    const trainSkill = byTestId(root, 'm5-train-skill');
    expect(trainSkill.options.length).toBe(3);
    trainSkill.value = 'taijutsu';
    trainSkill.dispatch('change');
    expect(byTestId(root, 'm5-train').disabled).toBe(false);
    click(byTestId(root, 'm5-train'));
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('已开始训练：体术') === true, 'train applied');
    await waitFor(() => byTestId(root, 'm5-character-activity').dataset.kind === 'train', 'training activity visible');
    expect(byTestId(root, 'm5-train-reason').textContent).toContain('受控角色正在进行其他活动');
    expect(byTestId(root, 'm5-train').disabled).toBe(true);

    const advanceMonths = byTestId(root, 'm5-advance-months');
    advanceMonths.value = '1';
    advanceMonths.dispatch('change');
    click(byTestId(root, 'm5-advance'));
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('已推进 1 个月') === true, 'one month advanced');
    await waitFor(() => byTestId(root, 'm5-character-activity').textContent === '空闲', 'training completed');

    const destination = byTestId(root, 'm5-travel-destination');
    expect(destination.options.length).toBe(8);
    destination.value = 'shinobi-m1:location-river-crossing';
    destination.dispatch('change');
    click(byTestId(root, 'm5-travel'));
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('已开始前往 河畔渡口 的旅行') === true, 'travel applied');
    await waitFor(() => byTestId(root, 'm5-character-activity').dataset.kind === 'travel', 'travel activity visible');
    expect(byTestId(root, 'm5-character-route').textContent).toContain('路线：共 1 段');
    expect(byTestId(root, 'm5-character-route').textContent).toContain('预计抵达：第 3 月');
    expect(byTestId(root, 'm5-character-route').textContent).toContain('河畔渡口');

    click(byTestId(root, 'm5-advance'));
    await waitFor(() => byTestId(root, 'm5-summary-month').textContent === '第 2 月', 'month two');
    click(byTestId(root, 'm5-advance'));
    await waitFor(() => byTestId(root, 'm5-summary-month').textContent === '第 3 月', 'travel arrival months');
    await waitFor(() => byTestId(root, 'm5-events').textContent.includes('行程抵达') === true, 'arrival event');
    await waitFor(() => byTestId(root, 'm5-character-panel').textContent.includes('河畔渡口') === true, 'location updated');
  });

  it('rejects a travel destination the engine does not allow with a readable Chinese reason', { timeout: 120_000 }, async () => {
    const { service } = createService('m5-ui-travel-reject');
    const world = await service.create('m5-ui-travel-reject');
    const { root } = await mountWorld(clientFor(service), world);
    const destination = byTestId(root, 'm5-travel-destination');
    destination.value = 'shinobi-m3:province-p4';
    destination.dispatch('change');
    click(byTestId(root, 'm5-travel'));
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('该地点不可用（LOCATION_NOT_ALLOWED）') === true, 'travel rejection');
    await waitFor(() => byTestId(root, 'm5-travel').disabled === false, 'travel controls settled');
    expect(byTestId(root, 'm5-status').dataset.tone).toBe('bad');
  });

  it('offers an actionable NPC-issued contract on a fresh world without staged data', { timeout: 120_000 }, async () => {
    const dbName = 'm5-ui-contract';
    const { service } = createService(dbName);
    const world = await service.create(dbName);
    const controlledId = world.politics.controlledCharacterId!;
    const offer = world.contracts.find((contract) =>
      contract.status === 'open' && contract.issuerCharacterId !== controlledId);
    expect(offer).toBeDefined();
    if (!offer) return;
    const contractId = offer.contractId;
    const { root } = await mountWorld(clientFor(service), world);

    await waitFor(() => byTestId(root, 'm5-contracts').textContent.includes('待接取') === true, 'contract listed');
    expect(byTestId(root, 'm5-contracts').textContent).toContain('前往 河畔渡口');
    expect(byTestId(root, 'm5-contracts').textContent).not.toContain('contract_');
    const contractSelect = byTestId(root, 'm5-contract-select');
    expect(contractSelect.value).toBe(contractId);
    const optionLabel = contractSelect.options[0]?.textContent ?? '';
    expect(optionLabel).toContain('前往 河畔渡口');
    expect(optionLabel).toContain('待接取');
    expect(optionLabel).not.toContain('contract_');
    expect(contractSelect.disabled).toBe(false);
    expect(byTestId(root, 'm5-accept-contract').disabled).toBe(false);
    click(byTestId(root, 'm5-accept-contract'));
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('已接受契约：前往 河畔渡口') === true, 'contract accepted');
    expect(byTestId(root, 'm5-status').textContent).not.toContain('contract_');
    await waitFor(() => byTestId(root, 'm5-contracts').textContent.includes('已接取') === true, 'contract status refreshed');
    expect(byTestId(root, 'm5-accept-contract').disabled).toBe(true);
    expect(byTestId(root, 'm5-contract-reason').textContent).toContain('当前没有可接受的契约');
  });

  it('disables every player action with the localized infant reason when the controlled character is under 12 months', { timeout: 120_000 }, async () => {
    const dbName = 'm5-ui-infant-actions';
    const { service, factory } = createService(dbName);
    const world = await service.create(dbName);
    const contractId = await issueContractForAcceptance(service, factory, dbName, world);
    expect(contractId.length).toBeGreaterThan(0);
    const loaded = await service.load(world.worldId);
    const base = clientFor(service);
    const infantClient: M5ClientPort = {
      ...base,
      query: async (query) => {
        const result = await base.query(query);
        if (query.kind === 'world_summary' && result.kind === 'world_summary'
          && result.value.controlledCharacter !== null) {
          return {
            kind: 'world_summary' as const,
            value: {
              ...result.value,
              controlledCharacter: { ...result.value.controlledCharacter, ageMonths: 10 },
            },
          };
        }
        return result;
      },
    };
    const { root } = await mountWorld(infantClient, loaded);
    const infantReason = '婴儿（未满 1 岁）不可行动';
    for (const [buttonId, reasonId] of [
      ['m5-train', 'm5-train-reason'],
      ['m5-travel', 'm5-travel-reason'],
      ['m5-start-combat', 'm5-fight-reason'],
      ['m5-teach', 'm5-teach-reason'],
    ] as const) {
      expect(byTestId(root, buttonId).disabled, buttonId).toBe(true);
      expect(byTestId(root, reasonId).textContent, reasonId).toContain(infantReason);
    }
    const avoidRows = byTestId(root, 'm5-avoid-list').children;
    expect(avoidRows.length).toBeGreaterThan(0);
    for (const row of avoidRows) {
      const button = row.children.find((child) => child.tagName === 'BUTTON');
      expect(button?.disabled).toBe(true);
    }
    expect(byTestId(root, 'm5-avoid-reason').textContent).toContain(infantReason);
    expect(byTestId(root, 'm5-accept-contract').disabled).toBe(true);
    expect(byTestId(root, 'm5-contract-reason').textContent).toContain(infantReason);
  });

  it('runs avoid conflict and an M4-style combat encounter through start_combat', { timeout: 120_000 }, async () => {
    const { service } = createService('m5-ui-avoid-fight');
    const world = await service.create('m5-ui-avoid-fight');
    const roster = await service.query({ kind: 'character_roster' });
    if (roster.kind !== 'character_roster') throw new Error('roster unavailable');
    const actor = roster.value.characters.find((entry) => entry.controlled)!;
    const opponent = roster.value.characters.find((entry) =>
      entry.status === 'living' && entry.locationId === actor.locationId && entry.characterId !== actor.characterId)!;
    const { root } = await mountWorld(clientFor(service), world);

    const avoidButton = byTestId(root, `m5-avoid-${opponent.characterId}`);
    expect(avoidButton.disabled).toBe(false);
    click(avoidButton);
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('已避免与') === true, 'avoid applied');
    await waitFor(() => byTestId(root, 'm5-events').textContent.includes('避免冲突') === true, 'avoid event');
    expect(byTestId(root, 'm5-character-activity').textContent).toBe('空闲');

    // M5 budget rules close combat during month 0; one month must be committed first.
    expect(byTestId(root, 'm5-start-combat').disabled).toBe(true);
    expect(byTestId(root, 'm5-fight-reason').textContent).toContain('第1月尚未结束');
    click(byTestId(root, 'm5-advance'));
    await waitFor(() => byTestId(root, 'm5-summary-month').textContent === '第 1 月', 'first month advanced');
    click(byTestId(root, 'm5-advance'));
    await waitFor(() => byTestId(root, 'm5-summary-month').textContent === '第 2 月', 'second month advanced');
    await waitFor(() => byTestId(root, 'm5-start-combat').disabled === false, 'combat enabled after second month');

    const mode = byTestId(root, 'm5-fight-mode');
    expect(mode.options.map((option) => option.value)).toEqual(['sparring', 'hostile']);
    const objective = byTestId(root, 'm5-fight-objective');
    expect(objective.options.map((option) => option.value)).toEqual(['defeat', 'escape', 'capture', 'protect']);
    const condition = byTestId(root, 'm5-fight-condition');
    condition.value = 'energy_below';
    condition.dispatch('change');
    expect(byTestId(root, 'm5-start-combat').disabled).toBe(false);
    click(byTestId(root, 'm5-start-combat'));
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('已提交战斗结算') === true, 'combat applied');
    await waitFor(() => byTestId(root, 'm5-events').textContent.includes('战斗结束') === true, 'combat event');
    expect(byTestId(root, 'm5-status').dataset.tone).toBe('good');
  });

  it('starts teaching with the player as teacher and as learner', { timeout: 120_000 }, async () => {
    const teacherSetup = createService('m5-ui-teach-teacher');
    const teacherWorld = await teacherSetup.service.create('m5-ui-teach-teacher');
    const teacherRoster = await teacherSetup.service.query({ kind: 'character_roster' });
    if (teacherRoster.kind !== 'character_roster') throw new Error('roster unavailable');
    const teacherActor = teacherRoster.value.characters.find((entry) => entry.controlled)!;
    let learnerId = '';
    for (const candidate of teacherRoster.value.characters) {
      if (candidate.status !== 'living' || candidate.locationId !== teacherActor.locationId
        || candidate.characterId === teacherActor.characterId || candidate.activity !== null) continue;
      const inspector = await teacherSetup.service.query({
        kind: 'character_inspector',
        payload: { characterId: candidate.characterId },
      });
      if (inspector.kind !== 'character_inspector' || 'error' in inspector.value) continue;
      const hasSkill = inspector.value.values.skills.taijutsu !== undefined;
      const hasGoal = inspector.value.goals.some((goal) =>
        goal.status === 'open' && goal.kind === 'improve_skill' && goal.targetId === 'taijutsu');
      if (hasSkill && hasGoal) {
        learnerId = candidate.characterId;
        break;
      }
    }
    if (learnerId.length === 0) throw new Error('no co-located learner fixture');
    const stagedTeacher = await restageState(
      teacherSetup.service,
      teacherSetup.factory,
      'm5-ui-teach-teacher',
      teacherWorld.worldId,
      (state) => {
        const actor = state.characters.find((character) => character.characterId === teacherActor.characterId)!;
        actor.skills.taijutsu = { xp: 150 };
      },
    );
    const { root: teacherRoot } = await mountWorld(clientFor(teacherSetup.service), stagedTeacher);
    await waitFor(() => byTestId(teacherRoot, 'm5-teach-other').options.some((option) => option.value === learnerId), 'teach learner option');
    const teacherOther = byTestId(teacherRoot, 'm5-teach-other');
    teacherOther.value = learnerId;
    teacherOther.dispatch('change');
    const teacherSkill = byTestId(teacherRoot, 'm5-teach-skill');
    teacherSkill.value = 'taijutsu';
    teacherSkill.dispatch('change');
    await waitFor(() => byTestId(teacherRoot, 'm5-teach-reason').textContent === '', 'teacher ready');
    expect(byTestId(teacherRoot, 'm5-teach').disabled).toBe(false);
    click(byTestId(teacherRoot, 'm5-teach'));
    await waitFor(() => byTestId(teacherRoot, 'm5-status').textContent?.includes('已开始教学') === true, 'teacher applied');
    await waitFor(() => byTestId(teacherRoot, 'm5-character-activity').dataset.kind === 'teach', 'teaching activity');

    const learnerSetup = createService('m5-ui-teach-learner');
    const learnerWorld = await learnerSetup.service.create('m5-ui-teach-learner');
    const learnerRoster = await learnerSetup.service.query({ kind: 'character_roster' });
    if (learnerRoster.kind !== 'character_roster') throw new Error('roster unavailable');
    const learnerActor = learnerRoster.value.characters.find((entry) => entry.controlled)!;
    let otherTeacherId = '';
    for (const candidate of learnerRoster.value.characters) {
      if (candidate.status !== 'living' || candidate.locationId !== learnerActor.locationId
        || candidate.characterId === learnerActor.characterId || candidate.activity !== null) continue;
      const inspector = await learnerSetup.service.query({
        kind: 'character_inspector',
        payload: { characterId: candidate.characterId },
      });
      if (inspector.kind !== 'character_inspector' || 'error' in inspector.value) continue;
      if (inspector.value.values.skills.ninjutsu !== undefined) {
        otherTeacherId = candidate.characterId;
        break;
      }
    }
    if (otherTeacherId.length === 0) throw new Error('no co-located teacher fixture');
    const stagedLearner = await restageState(
      learnerSetup.service,
      learnerSetup.factory,
      'm5-ui-teach-learner',
      learnerWorld.worldId,
      (state) => {
        const teacher = state.characters.find((character) => character.characterId === otherTeacherId)!;
        teacher.skills.ninjutsu = { xp: 150 };
      },
    );
    const { root: learnerRoot } = await mountWorld(clientFor(learnerSetup.service), stagedLearner);
    const learnerMode = byTestId(learnerRoot, 'm5-teach-mode');
    learnerMode.value = 'learner';
    learnerMode.dispatch('change');
    const learnerOther = byTestId(learnerRoot, 'm5-teach-other');
    learnerOther.value = otherTeacherId;
    learnerOther.dispatch('change');
    const learnerSkill = byTestId(learnerRoot, 'm5-teach-skill');
    learnerSkill.value = 'ninjutsu';
    learnerSkill.dispatch('change');
    await waitFor(() => byTestId(learnerRoot, 'm5-teach-reason').textContent === '', 'learner ready');
    click(byTestId(learnerRoot, 'm5-teach'));
    await waitFor(() => byTestId(learnerRoot, 'm5-status').textContent?.includes('已开始教学') === true, 'learner applied');
    await waitFor(() => byTestId(learnerRoot, 'm5-character-activity').dataset.kind === 'teach', 'learner teaching activity');
    expect(byTestId(learnerRoot, 'm5-character-activity').textContent).toContain('教师');
  });

  it('cancels an advance at a month boundary, resumes it, and handles controlled death pause with heir resume', { timeout: 120_000 }, async () => {
    const cancelSetup = createService('m5-ui-cancel');
    const cancelWorld = await cancelSetup.service.create('m5-ui-cancel');
    const cancelClient = clientFor(cancelSetup.service);
    const midCancelClient: M5ClientPort = {
      ...cancelClient,
      advance: async (command, onProgress) => await cancelSetup.service.advance(command, (progress) => {
        onProgress?.(progress);
        if (progress.completedMonths === 1) cancelSetup.service.cancel(command.commandId);
      }),
    };
    const { root } = await mountWorld(midCancelClient, cancelWorld);
    const monthsSelect = byTestId(root, 'm5-advance-months');
    expect(monthsSelect.options.map((option) => option.value)).toEqual(['1', '12', '60']);
    monthsSelect.value = '12';
    monthsSelect.dispatch('change');
    click(byTestId(root, 'm5-advance'));
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('已取消：完成 12 个月中的 1 个月') === true, 'advance cancelled');
    await waitFor(() => byTestId(root, 'm5-advance-pause').textContent.includes('推进已取消') === true, 'cancel pause line');
    expect(byTestId(root, 'm5-resume-advance').disabled).toBe(false);
    expect(byTestId(root, 'm5-advance-progress').textContent).toContain('1/12');

    const resumeSetup = createService('m5-ui-cancel-resume');
    const resumeWorld = await resumeSetup.service.create('m5-ui-cancel-resume');
    const { root: resumeRoot } = await mountWorld(clientFor(resumeSetup.service), resumeWorld);
    click(byTestId(resumeRoot, 'm5-advance'));
    click(byTestId(resumeRoot, 'm5-cancel-advance'));
    await waitFor(() => byTestId(resumeRoot, 'm5-status').textContent?.includes('已取消：完成 1 个月中的 0 个月') === true, 'cancelled at boundary zero');
    await waitFor(() => byTestId(resumeRoot, 'm5-advance-pause').textContent.includes('推进已取消') === true, 'resume pause line');
    expect(byTestId(resumeRoot, 'm5-resume-advance').disabled).toBe(false);
    click(byTestId(resumeRoot, 'm5-resume-advance'));
    await waitFor(() => byTestId(resumeRoot, 'm5-status').textContent?.includes('已推进 1 个月') === true, 'advance resumed');
    await waitFor(() => byTestId(resumeRoot, 'm5-summary-month').textContent === '第 1 月', 'month one');
    expect(byTestId(resumeRoot, 'm5-advance-pause').textContent).toBe('当前没有暂停或取消的推进。');

    const deathSetup = createService('m5-ui-death');
    const deathWorld = await deathSetup.service.create('m5-ui-death');
    const heirId = await createBirth(deathSetup.service, deathWorld, 'cmd-ui-death-birth');
    const beforeDeath = await deathSetup.service.load(deathWorld.worldId);
    const controlledId = beforeDeath.politics.controlledCharacterId!;
    const staged = await restageState(
      deathSetup.service,
      deathSetup.factory,
      'm5-ui-death',
      deathWorld.worldId,
      (state) => {
        state.sandbox.lifespanScaleBp = 1_000;
        forceMortality(state, [controlledId]);
      },
    );
    const recordedCommands: Array<{ commandId: string; actorId: string; months: number }> = [];
    const deathBaseClient = clientFor(deathSetup.service);
    const deathClient: M5ClientPort = {
      ...deathBaseClient,
      advance: async (command, onProgress) => {
        recordedCommands.push({ commandId: command.commandId, actorId: command.actorId, months: command.payload.months });
        // Keep the UI's requested total while bounding the real simulation work for this UI test.
        const realMonths = recordedCommands.length === 1 ? 2 : 1;
        return await deathSetup.service.advance({
          ...command,
          payload: { months: realMonths, interruptionPolicy: command.payload.interruptionPolicy },
        }, onProgress);
      },
    };
    const { root: deathRoot } = await mountWorld(deathClient, staged);
    await waitFor(
      () => maybeTestId(deathRoot, 'm5-successor-ranking')?.textContent?.includes('首选继承人') === true,
      'pre-death successor ranking',
    );
    expect(byTestId(deathRoot, 'm5-successor-ranking').textContent).toContain('后代');
    const deathMonths = byTestId(deathRoot, 'm5-advance-months');
    deathMonths.value = '12';
    deathMonths.dispatch('change');
    click(byTestId(deathRoot, 'm5-advance'));
    await waitFor(() => byTestId(deathRoot, 'm5-status').textContent?.includes('受控角色死亡') === true, 'death pause status');
    await waitFor(() => byTestId(deathRoot, 'm5-advance-pause').textContent.includes('受控角色死亡') === true, 'pause line');
    await waitFor(
      () => maybeTestId(deathRoot, 'm5-successor-ranking')?.textContent?.includes('暂无合格继承人') === true,
      'post-death successor ranking reflects the new controlled character',
    );
    expect(byTestId(deathRoot, 'm5-advance-pause').textContent).toContain('已完成 1/12 个月');
    await waitFor(() => byTestId(deathRoot, 'm5-clan-panel').textContent.includes('领导权变更历史') === true, 'leadership history heading');
    await waitFor(() => byTestId(deathRoot, 'm5-events').textContent.includes('角色死亡') === true, 'death event');
    await waitFor(() => byTestId(deathRoot, 'm5-events').textContent.includes('家族首领变更') === true, 'clan leader event');
    expect(byTestId(deathRoot, 'm5-clan-panel').textContent).toContain('继任');
    expect(byTestId(deathRoot, 'm5-clan-panel').textContent).toContain('→');
    expect(byTestId(deathRoot, 'm5-resume-advance').disabled).toBe(false);
    expect(byTestId(deathRoot, 'm5-resume-advance').textContent).toBe('以新受控角色继续推进');
    click(byTestId(deathRoot, 'm5-resume-advance'));
    await waitFor(() => byTestId(deathRoot, 'm5-summary-month').textContent === '第 2 月', 'resumed to month two');
    await waitFor(() => byTestId(deathRoot, 'm5-advance-pause').textContent === '当前没有暂停或取消的推进。', 'pause cleared');
    expect(recordedCommands).toHaveLength(2);
    expect(recordedCommands[0]).toMatchObject({ actorId: controlledId, months: 12 });
    expect(recordedCommands[1]).toMatchObject({ actorId: heirId, months: 11 });
    expect(recordedCommands[1]!.commandId).not.toBe(recordedCommands[0]!.commandId);
    const summary = await deathSetup.service.query({ kind: 'world_summary' });
    if (summary.kind !== 'world_summary') throw new Error('summary unavailable');
    expect(summary.value.controlledCharacterId).toBe(heirId);
    expect(byTestId(deathRoot, 'm5-summary-controlled').textContent).toContain('凌风');
  });

  it('edits lifespanScaleBp in sandbox settings, marks non-standard values and persists across save and reopen', { timeout: 120_000 }, async () => {
    const dbName = 'm5-ui-sandbox';
    const first = createService(dbName);
    const world = await first.service.create('m5-ui-sandbox');
    const { root, dispose } = await mountWorld(clientFor(first.service), world);

    const input = byTestId(root, 'm5-sandbox-input');
    expect(byTestId(root, 'm5-sandbox-apply').disabled).toBe(true);
    expect(byTestId(root, 'm5-sandbox-reason').textContent).toContain('与当前值相同，无需更改');
    input.value = '500';
    input.dispatch('input');
    expect(byTestId(root, 'm5-sandbox-apply').disabled).toBe(true);
    expect(byTestId(root, 'm5-sandbox-reason').textContent).toContain('1,000 至 10,000');
    input.value = '2500';
    input.dispatch('input');
    expect(byTestId(root, 'm5-sandbox-apply').disabled).toBe(false);
    click(byTestId(root, 'm5-sandbox-apply'));
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('沙盒设置已更新：10000 → 2500') === true, 'sandbox applied');
    await waitFor(() => byTestId(root, 'm5-sandbox-current').textContent?.includes('2500') === true, 'sandbox current updated');
    expect(byTestId(root, 'm5-sandbox-tag').textContent).toContain('非标准');
    expect(byTestId(root, 'm5-sandbox-nonstandard').textContent).toContain('标准规则未被改写');
    expect(byTestId(root, 'm5-sandbox-nonstandard').textContent).not.toContain('set_sandbox_settings');
    expect(byTestId(root, 'm5-sandbox-current').textContent).not.toContain('lifespanScaleBp');
    expect(byTestId(root, 'm5-sandbox-change').textContent).toContain('10000 → 2500');
    expect(byTestId(root, 'm5-sandbox-change').textContent).toContain('非标准寿命缩放设置变更');
    expect(byTestId(root, 'm5-events').textContent).toContain('沙盒设置变更');

    click(byTestId(root, 'm5-save'));
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('已保存修订版') === true, 'saved');
    dispose();

    const second = createService('m5-ui-sandbox-reopen');
    // Reopen the same stored database with a fresh service instance.
    const store = openM5SaveStore({ indexedDB: first.factory, dbName, now: () => 1_000 });
    const reopenedService = new M5EngineService({ store, registry: REGISTRY });
    openedServices.push(reopenedService);
    void second;
    const loaded = await reopenedService.load(world.worldId);
    const { root: reopenedRoot } = await mountWorld(clientFor(reopenedService), loaded);
    expect(byTestId(reopenedRoot, 'm5-sandbox-current').textContent).toContain('2500');
    expect(byTestId(reopenedRoot, 'm5-sandbox-tag').textContent).toContain('非标准');
    expect(byTestId(reopenedRoot, 'm5-sandbox-change').textContent).toContain('10000 → 2500');
    expect(byTestId(reopenedRoot, 'm5-sandbox-input').value).toBe('2500');
  });

  it('saves, exports, imports and reopens stored worlds from the UI', { timeout: 120_000 }, async () => {
    const dbName = 'm5-ui-save-export';
    const { service } = createService(dbName);
    const world = await service.create('m5-ui-save-export');
    const otherClientService = createService('m5-ui-import-source');
    const otherWorld = await otherClientService.service.create('m5-ui-import-source');
    const importText = await otherClientService.service.exportPortable(otherWorld.worldId);
    const { root } = await mountWorld(clientFor(service), world);

    click(byTestId(root, 'm5-save'));
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('已保存修订版') === true, 'world saved');
    const savedWorlds = await service.listStored();
    expect(savedWorlds.some((item) => item.worldId === world.worldId)).toBe(true);
    await waitFor(() => maybeTestId(root, `m5-load-world-${world.worldId}`) !== null, 'stored world button');
    expect(byTestId(root, 'm5-stored-worlds').textContent).not.toContain('world_');
    expect(byTestId(root, 'm5-stored-worlds').textContent).toContain('世界存档');

    click(byTestId(root, 'm5-export'));
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('已导出存档') === true, 'export status');

    click(byTestId(root, 'm5-import'));
    const importFile = byTestId(root, 'm5-import-file');
    importFile.files = [{ text: async () => importText }];
    importFile.dispatch('change');
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('已导入世界，修订版') === true, 'import status');
    expect(byTestId(root, 'm5-status').textContent).not.toMatch(/world_/);
    await waitFor(() => byTestId(root, 'm5-summary-world-id').dataset.worldId === otherWorld.worldId, 'imported world visible');
    expect(byTestId(root, 'm5-summary-world-id').textContent).not.toContain('world_');
    await waitFor(() => maybeTestId(root, `m5-load-world-${world.worldId}`) !== null, 'stored worlds listed after import');

    click(byTestId(root, `m5-load-world-${world.worldId}`));
    await waitFor(() => byTestId(root, 'm5-summary-world-id').dataset.worldId === world.worldId, 'reopened stored world');
    expect(byTestId(root, 'm5-status').textContent).toContain('已打开世界，修订版');
    expect(byTestId(root, 'm5-status').textContent).not.toMatch(/world_/);
  });

  it('exposes responsive layout and keyboard focus rules in CSS', () => {
    const css = readFileSync(new URL('../../src/app/styles.css', import.meta.url), 'utf8');
    expect(css).toContain('.m5-layout');
    expect(css).toMatch(/\.m5-layout\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/s);
    expect(css).toMatch(/@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*\.m5-layout\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(css).toMatch(/@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*min-height:\s*44px/);
    expect(css).toMatch(/\.m5-panel\s*\{[^}]*min-width:\s*0/);
    expect(css).toMatch(/\.m5-list,\s*\.m5-province-list,\s*\.m5-event-list,\s*\.m5-members\s*\{[^}]*padding-left:\s*2\.25rem/);
    expect(css).toContain('overflow-wrap: anywhere');
    expect(css).toContain(':focus-visible');
    expect(css).toContain('outline: 3px solid var(--accent)');
    const m5Block = css.slice(css.indexOf('.m5-entry'));
    expect(m5Block).not.toMatch(/(?<![A-Za-z-])(?:min-)?width:\s*(?:3[1-9]\d|[4-9]\d\d|\d{4,})px/);
  });

  it('keeps controls disabled with a Chinese reason during a post-command refresh and never sends a stale revision', { timeout: 120_000 }, async () => {
    const { service } = createService('m5-ui-stale-refresh');
    const world = await service.create('m5-ui-stale-refresh');
    const roster = await service.query({ kind: 'character_roster' });
    if (roster.kind !== 'character_roster') throw new Error('roster unavailable');
    const actor = roster.value.characters.find((entry) => entry.controlled)!;
    const opponent = roster.value.characters.find((entry) =>
      entry.status === 'living' && entry.locationId === actor.locationId && entry.characterId !== actor.characterId)!;
    const base = clientFor(service);
    const sent: Array<{ kind: string; expectedRevision: number }> = [];
    let holdRefresh = false;
    let refreshPending = false;
    let releaseRefresh: (() => void) | null = null;
    const delayedClient: M5ClientPort = {
      ...base,
      command: async (command) => {
        sent.push({ kind: command.kind, expectedRevision: command.expectedRevision });
        if (sent.length === 1) holdRefresh = true;
        return await base.command(command);
      },
      query: async (query) => {
        if (holdRefresh && query.kind === 'world_summary') {
          holdRefresh = false;
          refreshPending = true;
          await new Promise<void>((resolve) => { releaseRefresh = resolve; });
        }
        return await base.query(query);
      },
    };
    const { root } = await mountWorld(delayedClient, world);

    click(byTestId(root, `m5-avoid-${opponent.characterId}`));
    await waitFor(() => refreshPending, 'post-command refresh pending');
    const revisionBefore = byTestId(root, 'm5-summary-revision').textContent;
    const travelButton = byTestId(root, 'm5-travel');
    const travelReason = byTestId(root, 'm5-travel-reason');
    expect(travelButton.disabled).toBe(true);
    expect(travelReason.textContent).toMatch(/[\u3400-\u9fff]/);

    const destination = byTestId(root, 'm5-travel-destination');
    const nextProvince = destination.options
      .map((option) => option.value)
      .find((value) => value !== actor.locationId)!;
    destination.value = nextProvince;
    destination.dispatch('change');
    expect(travelButton.disabled).toBe(true);
    expect(travelReason.textContent).toMatch(/[\u3400-\u9fff]/);
    click(travelButton);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: 'avoid_conflict', expectedRevision: world.revision });
    expect(byTestId(root, 'm5-status').textContent).not.toContain('STALE_REVISION');

    expect(releaseRefresh).not.toBeNull();
    releaseRefresh!();
    await waitFor(() => byTestId(root, 'm5-summary-revision').textContent !== revisionBefore, 'refreshed revision rendered');
    await waitFor(() => travelButton.disabled === false, 'travel re-enabled after refresh');
    const refreshedRevision = Number(byTestId(root, 'm5-summary-revision').textContent);
    expect(refreshedRevision).toBeGreaterThan(world.revision);

    destination.value = nextProvince;
    destination.dispatch('change');
    click(travelButton);
    await waitFor(() => sent.length === 2, 'post-refresh travel command sent');
    expect(sent[1]).toMatchObject({ kind: 'start_free_travel', expectedRevision: refreshedRevision });
  });

  it('keeps controller events in the feed after more than 200 generic NPC activity events', { timeout: 120_000 }, async () => {
    const { service } = createService('m5-ui-event-feed');
    const world = await service.create('m5-ui-event-feed');
    const roster = await service.query({ kind: 'character_roster' });
    if (roster.kind !== 'character_roster') throw new Error('roster unavailable');
    const actor = roster.value.characters.find((entry) => entry.controlled)!;
    const npc = roster.value.characters.find((entry) =>
      entry.characterId !== actor.characterId && entry.status === 'living')!;
    const baseSequence = 100_000;
    const events: M5ArchiveEvent[] = [
      syntheticEvent({
        sequence: baseSequence,
        monthIndex: 0,
        type: 'training_started',
        participants: [{ kind: 'character', id: actor.characterId }],
        payload: { characterId: actor.characterId, activityId: 'act-player', goalId: 'goal-player', skillId: 'taijutsu' },
      }),
    ];
    for (let index = 0; index < 250; index += 1) {
      events.push(syntheticEvent({
        sequence: baseSequence + 1 + index,
        monthIndex: 1,
        type: 'activity_completed',
        participants: [{ kind: 'character', id: npc.characterId }],
        payload: { characterId: npc.characterId, activityId: `act-${index}`, goalId: `goal-${index}`, outcome: 'completed' },
      }));
    }
    events.push(syntheticEvent({
      sequence: baseSequence + 251,
      monthIndex: 2,
      type: 'conflict_avoided',
      participants: [
        { kind: 'character', id: actor.characterId },
        { kind: 'character', id: npc.characterId },
        { kind: 'province', id: actor.locationId },
      ],
      payload: { actingCharacterId: actor.characterId, opponentCharacterId: npc.characterId, provinceId: actor.locationId },
    }));
    events.push(syntheticEvent({
      sequence: baseSequence + 252,
      monthIndex: 2,
      type: 'sandbox_settings_changed',
      participants: [{ kind: 'character', id: actor.characterId }],
      payload: {
        actingCharacterId: actor.characterId,
        before: { lifespanScaleBp: 10000 },
        after: { lifespanScaleBp: 9000 },
      },
    }));
    events.push(syntheticEvent({
      sequence: baseSequence + 253,
      monthIndex: 2,
      type: 'activity_completed',
      participants: [{ kind: 'character', id: actor.characterId }],
      payload: { characterId: actor.characterId, activityId: 'act-player', goalId: 'goal-player', outcome: 'completed' },
    }));

    const base = clientFor(service);
    const feedClient: M5ClientPort = {
      ...base,
      query: async (query) => {
        if (query.kind === 'recent_events') {
          return { kind: 'recent_events', value: events.slice(-query.payload.limit) };
        }
        if (query.kind === 'archive_history') {
          const filters = query.payload.filters ?? {};
          const types = filters.types === undefined ? null : new Set(filters.types);
          const matched = events.filter((event) => {
            if (types !== null && !types.has(event.type)) return false;
            if (filters.participantId !== undefined
              && !eventParticipants(event).some((participant) => participant.id === filters.participantId)) return false;
            if (filters.monthFrom !== undefined && event.monthIndex < filters.monthFrom) return false;
            if (filters.monthTo !== undefined && event.monthIndex > filters.monthTo) return false;
            return true;
          });
          const pageSize = query.payload.pageSize;
          const offset = query.payload.pageIndex * pageSize;
          const pageEvents = matched.slice(offset, offset + pageSize);
          return {
            kind: 'archive_history',
            value: {
              worldId: world.worldId,
              revision: world.revision,
              totalArchiveEvents: events.length,
              matchedEventCount: matched.length,
              pageIndex: query.payload.pageIndex,
              pageSize,
              hasPrevious: query.payload.pageIndex > 0,
              hasNext: offset + pageSize < matched.length,
              events: pageEvents,
              archiveFloorSequence: 0,
              headSequence: baseSequence + 253,
              rollingWindowEventCount: 0,
            },
          };
        }
        return await base.query(query);
      },
    };
    const { root } = await mountWorld(feedClient, world);
    const feed = byTestId(root, 'm5-events');
    const items = feed.children.filter((child) => child.tagName === 'LI');
    const shownTypes = items.map((item) => item.dataset.eventType ?? '');
    expect(shownTypes).toContain('training_started');
    expect(shownTypes).toContain('conflict_avoided');
    expect(shownTypes).toContain('sandbox_settings_changed');
    expect(items.filter((item) => item.dataset.eventType === 'activity_completed')).toHaveLength(1);
    expect(items).toHaveLength(4);
  });

  it('filters generic NPC lifecycle events while always keeping controller-level events', () => {
    const actorId = 'character_actor';
    const npcId = 'character_npc';
    const events: M5ArchiveEvent[] = [
      syntheticEvent({
        sequence: 1,
        monthIndex: 1,
        type: 'activity_completed',
        participants: [{ kind: 'character', id: npcId }],
        payload: { characterId: npcId, activityId: 'a1', goalId: 'g1', outcome: 'completed' },
      }),
      syntheticEvent({
        sequence: 2,
        monthIndex: 1,
        type: 'activity_started',
        participants: [{ kind: 'character', id: npcId }],
        payload: { characterId: npcId, activityId: 'a2', goalId: 'g2', kind: 'train', targetId: 'taijutsu' },
      }),
      syntheticEvent({
        sequence: 3,
        monthIndex: 1,
        type: 'skill_progressed',
        participants: [{ kind: 'character', id: npcId }],
        payload: { characterId: npcId, activityId: 'a2', skillId: 'taijutsu', xpDelta: 5, xpTotal: 10 },
      }),
      syntheticEvent({
        sequence: 4,
        monthIndex: 1,
        type: 'education_started',
        participants: [{ kind: 'character', id: npcId }],
        payload: { activityId: 'a3', teacherId: npcId, learnerId: npcId, skillId: 'ninjutsu', durationMonths: 3 },
      }),
      syntheticEvent({
        sequence: 5,
        monthIndex: 1,
        type: 'activity_interrupted',
        participants: [{ kind: 'character', id: npcId }],
        payload: { activityId: 'a3', actorId: npcId, reason: 'teacher_died' },
      }),
      syntheticEvent({
        sequence: 6,
        monthIndex: 1,
        type: 'conflict_avoided',
        participants: [{ kind: 'character', id: actorId }, { kind: 'character', id: npcId }],
        payload: { actingCharacterId: actorId, opponentCharacterId: npcId, provinceId: 'province' },
      }),
      syntheticEvent({
        sequence: 7,
        monthIndex: 1,
        type: 'skill_progressed',
        participants: [{ kind: 'character', id: actorId }],
        payload: { characterId: actorId, activityId: 'a4', skillId: 'taijutsu', xpDelta: 5, xpTotal: 15 },
      }),
    ];
    const relevant = m5RelevantEvents(events, actorId, 40);
    expect(relevant.map((event) => event.sequence)).toEqual([7, 6]);
  });

  it('renders fresh-world creation labels and migrated-world wording in the event feed', async () => {
    const { service } = createService('m5-ui-world-marker-feed');
    const world = await service.create('m5-ui-world-marker-feed');
    const base = clientFor(service);
    const markerEvents: M5ArchiveEvent[] = [
      syntheticEvent({
        sequence: 1,
        monthIndex: 0,
        type: 'world_upgraded',
        participants: [],
        payload: { sourceWorldId: 'world_aaaaaaaaaaaa', targetOrigin: 'new' },
      }),
      syntheticEvent({
        sequence: 2,
        monthIndex: 1,
        type: 'world_upgraded',
        participants: [],
        payload: { sourceWorldId: 'world_bbbbbbbbbbbb', targetOrigin: 'migrated:fixture' },
      }),
    ];
    const client: M5ClientPort = {
      ...base,
      query: async (query) => query.kind === 'recent_events'
        ? { kind: 'recent_events', value: markerEvents }
        : await base.query(query),
    };
    const { root } = await mountWorld(client, world);
    await waitFor(() => {
      const feed = byTestId(root, 'm5-events').textContent;
      return feed.includes('世界创建') && feed.includes('来源世界已迁移');
    }, 'world marker feed labels');
    const feed = byTestId(root, 'm5-events').textContent;
    expect(feed).toContain('世界创建');
    expect(feed).not.toContain('来源世界 world_');
    expect(feed).not.toMatch(/world_[ab]+/);
  });

  it('shows ranked eligible successors with tier labels including disciples and a clear no-heir reason', async () => {
    const setup = createService('m5-ui-successor-ranking');
    const world = await setup.service.create('m5-campaign-1');
    const controlledId = world.politics.controlledCharacterId!;
    const candidates = world.characters
      .filter((character) => character.status === 'living' && character.characterId !== controlledId)
      .map((character) => character.characterId)
      .sort();
    const descendantId = candidates[0]!;
    const discipleId = candidates[1]!;
    const withSuccessors = (successors: M5CharacterInspector['succession']['successors']) => {
      const baseClient = clientFor(setup.service);
      const baseQuery = baseClient.query;
      return {
        ...baseClient,
        query: async (query: Parameters<M5ClientPort['query']>[0]) => {
          const result = await baseQuery(query);
          if (query.kind === 'character_inspector'
            && result.kind === 'character_inspector'
            && !('error' in result.value)) {
            return {
              kind: 'character_inspector' as const,
              value: {
                ...result.value,
                succession: { ...result.value.succession, successors },
              },
            };
          }
          return result;
        },
      };
    };
    const { root } = await mountWorld(withSuccessors([
      { characterId: descendantId, tier: 'descendant', distance: 1, wouldInherit: true },
      { characterId: discipleId, tier: 'disciple', distance: 0, wouldInherit: false },
    ]), world);
    await waitFor(
      () => maybeTestId(root, 'm5-successor-ranking')?.textContent?.includes('首选继承人') === true,
      'ranked successors rendered',
    );
    const ranking = byTestId(root, 'm5-successor-ranking').textContent;
    expect(ranking).toContain('继承顺位：');
    expect(ranking).toContain('1. ');
    expect(ranking).toContain('2. ');
    expect(ranking).toContain('后代');
    expect(ranking).toContain('弟子');
    expect(ranking.indexOf('后代')).toBeLessThan(ranking.indexOf('弟子'));

    const noHeirSetup = createService('m5-ui-successor-none');
    const noHeirWorld = await noHeirSetup.service.create('m5-campaign-1');
    const noHeirClient = clientFor(noHeirSetup.service);
    const noHeirBaseQuery = noHeirClient.query;
    const noHeirWrapped: M5ClientPort = {
      ...noHeirClient,
      query: async (query) => {
        const result = await noHeirBaseQuery(query);
        if (query.kind === 'character_inspector'
          && result.kind === 'character_inspector'
          && !('error' in result.value)) {
          return {
            kind: 'character_inspector' as const,
            value: {
              ...result.value,
              succession: { ...result.value.succession, successors: [] },
            },
          };
        }
        return result;
      },
    };
    const { root: noHeirRoot } = await mountWorld(noHeirWrapped, noHeirWorld);
    await waitFor(
      () => maybeTestId(noHeirRoot, 'm5-successor-ranking')?.textContent?.includes('暂无合格继承人') === true,
      'no-heir reason rendered',
    );
    expect(byTestId(noHeirRoot, 'm5-successor-ranking').textContent).toContain('已完成教学的弟子');
  }, 120_000);

  it('renders combat team multi-select as checkbox rows that meet the 44px mobile touch target', async () => {
    const { service } = createService('m5-ui-touch-rows');
    const world = await service.create('m5-ui-touch-rows');
    const { root } = await mountWorld(clientFor(service), world);

    const allyList = byTestId(root, 'm5-fight-allies');
    expect(allyList.tagName).toBe('DIV');
    expect(allyList.className).toContain('m5-check-list');
    const rows = allyList.children.filter((child) => child.className.includes('m5-check-option'));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const checkbox = row.children.find((child) => child.tagName === 'INPUT');
      expect(checkbox?.type).toBe('checkbox');
    }
    const opponentList = byTestId(root, 'm5-fight-opponents');
    expect(opponentList.tagName).toBe('DIV');
    expect(opponentList.children.some((child) => child.className.includes('m5-check-option'))).toBe(true);

    const css = readFileSync(new URL('../../src/app/styles.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.m5-check-option\s*\{[^}]*min-height:/s);
    expect(css).toMatch(/@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*\.m5-check-option\s*\{[^}]*min-height:\s*44px/);
  });
});

describe('M5 normal entry', () => {
  it('creates, loads and migrates M5 worlds from the dashboard and persists the last world id', async () => {
    vi.resetModules();
    const fakeClient = {
      create: vi.fn(async (seed: string, _professionId?: string | null) => ({ worldId: `world_from_${seed}`, revision: 0 })),
      load: vi.fn(async (worldId: string) => ({ worldId, revision: 0 })),
      migrateStored: vi.fn(async (sourceWorldId: string) => ({ worldId: `migrated_${sourceWorldId}`, revision: 0 })),
      close: vi.fn(),
    };
    const fakeWorldLock = {
      acquire: vi.fn(async () => 'owned'),
      release: vi.fn(),
    };
    const mountCalls: Array<{ state: { worldId: string }; onBack: () => void; worldLock: unknown }> = [];
    vi.doMock('../../src/app/styles.css', () => ({}));
    vi.doMock('../../src/workers/engineClient', () => ({
      createEngineClient: () => ({ close: vi.fn() }),
    }));
    vi.doMock('../../src/workers/m3EngineClient', () => ({
      createM3EngineClient: () => ({
        close: vi.fn(), create: vi.fn(), load: vi.fn(), query: vi.fn(), execute: vi.fn(), advance: vi.fn(),
      }),
    }));
    vi.doMock('../../src/workers/m5EngineClient', () => ({
      createM5EngineClient: () => fakeClient,
    }));
    vi.doMock('../../src/persistence/store', () => ({
      openSaveStore: () => ({ close: vi.fn() }),
    }));
    vi.doMock('../../src/persistence/worldLock', () => ({
      createWorldLock: () => fakeWorldLock,
    }));
    vi.doMock('../../src/app/diagnosticApp', () => ({
      DiagnosticApp: class { dispose(): void { /* noop */ } },
    }));
    vi.doMock('../../src/app/view', () => ({
      createM3ViewActions: () => ({}),
      mountDiagnosticApp: () => () => undefined,
    }));
    vi.doMock('../../src/app/m5View', () => ({
      mountM5Playtest: (
        _root: unknown,
        _client: unknown,
        state: { worldId: string },
        onBack: () => void,
        worldLock: unknown,
      ) => {
        mountCalls.push({ state, onBack, worldLock });
        return () => undefined;
      },
    }));

    const doc = new FakeDocument();
    const root = doc.createElement('div');
    const storage = new Map<string, string>();
    vi.stubGlobal('document', {
      querySelector: () => root,
      createElement: (tag: string) => doc.createElement(tag),
    });
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
      addEventListener: vi.fn(),
    });
    vi.stubGlobal('navigator', { locks: {} });

    await import('../../src/app/main');
    expect(root.textContent).toContain('M5 公开试玩');
    expect(root.textContent).toContain('创建 M5 世界');
    const professionSelect = byTestId(root, 'm5-profession');
    expect(professionSelect.tagName).toBe('SELECT');
    expect(professionSelect.options.map((option) => option.value)).toEqual([
      '',
      'shinobi-m5:profession-1',
      'shinobi-m5:profession-2',
      'shinobi-m5:profession-3',
      'shinobi-m5:profession-4',
    ]);
    expect(professionSelect.options.map((option) => option.textContent)).toEqual([
      '无（默认）', '忍者', '教师', '匠人', '学者',
    ]);
    expect(professionSelect.value).toBe('');

    const seedInput = byTestId(root, 'm5-seed');
    seedInput.value = 'm5-entry-seed';
    click(byTestId(root, 'm5-create'));
    await waitFor(() => mountCalls.length === 1, 'M5 create mount');
    expect(fakeClient.create).toHaveBeenCalledWith('m5-entry-seed', null);
    expect(storage.get('shinobi:m5-world')).toBe('world_from_m5-entry-seed');
    expect(mountCalls[0]!.state.worldId).toBe('world_from_m5-entry-seed');
    expect(mountCalls[0]!.worldLock).toBe(fakeWorldLock);

    mountCalls[0]!.onBack();
    await waitFor(() => maybeTestId(root, 'm5-profession') !== null, 'M5 entry after back');
    const professionSeedInput = byTestId(root, 'm5-seed');
    professionSeedInput.value = 'm5-entry-profession-seed';
    byTestId(root, 'm5-profession').value = 'shinobi-m5:profession-4';
    click(byTestId(root, 'm5-create'));
    await waitFor(() => mountCalls.length === 2, 'M5 selected profession create mount');
    expect(fakeClient.create).toHaveBeenLastCalledWith('m5-entry-profession-seed', 'shinobi-m5:profession-4');
    expect(storage.get('shinobi:m5-world')).toBe('world_from_m5-entry-profession-seed');
    expect(mountCalls[1]!.state.worldId).toBe('world_from_m5-entry-profession-seed');

    mountCalls[1]!.onBack();
    await waitFor(() => maybeTestId(root, 'm5-load') !== null, 'M5 entry after second back');
    const worldInput = byTestId(root, 'm5-world-id');
    worldInput.value = 'm5-saved-world';
    click(byTestId(root, 'm5-load'));
    await waitFor(() => mountCalls.length === 3, 'M5 load mount');
    expect(fakeClient.load).toHaveBeenCalledWith('m5-saved-world');
    expect(storage.get('shinobi:m5-world')).toBe('m5-saved-world');

    mountCalls[2]!.onBack();
    await waitFor(() => maybeTestId(root, 'm5-migrate') !== null, 'M5 entry after third back');
    const sourceInput = byTestId(root, 'm5-source-world-id');
    sourceInput.value = 'm4-source-world';
    click(byTestId(root, 'm5-migrate'));
    await waitFor(() => mountCalls.length === 4, 'M5 migrate mount');
    expect(fakeClient.migrateStored).toHaveBeenCalledWith('m4-source-world');
    expect(storage.get('shinobi:m5-world')).toBe('migrated_m4-source-world');
    expect(mountCalls[3]!.state.worldId).toBe('migrated_m4-source-world');

    vi.doUnmock('../../src/app/styles.css');
    vi.doUnmock('../../src/workers/engineClient');
    vi.doUnmock('../../src/workers/m3EngineClient');
    vi.doUnmock('../../src/workers/m5EngineClient');
    vi.doUnmock('../../src/persistence/store');
    vi.doUnmock('../../src/persistence/worldLock');
    vi.doUnmock('../../src/app/diagnosticApp');
    vi.doUnmock('../../src/app/view');
    vi.doUnmock('../../src/app/m5View');
  });
});
