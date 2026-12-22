import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { formatSequenceId } from '../../src/simulation/core/ids';
import { M6_RESOURCE_IDS } from '../../src/simulation/core/m6Types';
import { M7_PACT_KINDS } from '../../src/simulation/supernatural/types';
import {
  M7_ARTIFACT_BLUEPRINT_IDS,
  M7_BREAKTHROUGH_PATH_IDS,
  M7_CREATURE_SPECIES_IDS,
  M7_REALM_BLUEPRINT_IDS,
  M7_RUIN_BLUEPRINT_IDS,
} from '../../src/simulation/core/m7Content';
import {
  listArtifacts,
  listBreakthroughs,
  listCreatures,
  listPacts,
  listRealms,
  listRuins,
} from '../../src/simulation/core/m7Queries';
import type { M7ArchiveEvent, M7WorldState } from '../../src/simulation/core/m7Types';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import type { M7NonAdvanceCommand } from '../../src/workers/m7Protocol';
import { localizeM6ProvinceId } from '../../src/app/m6Localization';
import { m7BirthTemplateOptions, type M7ClientPort } from '../../src/app/m7App';
import {
  localizeM7Approach,
  localizeM7ArtifactName,
  localizeM7CapabilityName,
  localizeM7ConfrontApproach,
  localizeM7CreatureName,
  localizeM7CreatureStatus,
  localizeM7EventType,
  localizeM7PactKindName,
  localizeM7PathName,
  localizeM7Rejection,
  localizeM7RealmName,
  localizeM7RealmStatus,
  localizeM7RuinName,
  localizeM7RuinStatus,
  localizeM7Text,
} from '../../src/app/m7Localization';
import { mountM7Playtest } from '../../src/app/m7View';

const CJK = /[\u3400-\u9fff]/u;

/* ------------------------------------------------------------------------- */
/* Minimal DOM                                                               */
/* ------------------------------------------------------------------------- */

interface FakeEventInit {
  readonly key?: string;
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
      const node = typeof raw === 'string' ? new FakeText(this.ownerDocument, raw) : raw;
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
  autocomplete = '';
  selected = false;
  checked = false;
  files: ReadonlyArray<{ text(): Promise<string> }> | null = null;

  constructor(ownerDocument: FakeDocument, tagName: string) {
    super(ownerDocument, tagName.toUpperCase(), 1);
    this.tagName = tagName.toUpperCase();
  }

  get options(): FakeElement[] {
    return this.children.filter((child) => child.tagName === 'OPTION');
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

class FakeDocument {
  activeElement: FakeElement | null = null;

  createElement(tag: string): FakeElement {
    return new FakeElement(this, tag);
  }
}

function maybeTestId(root: FakeNode, testId: string): FakeElement | null {
  if (root.nodeType === 1 && (root as FakeElement).dataset.testid === testId) return root as FakeElement;
  for (const child of root.children) {
    const found = maybeTestId(child, testId);
    if (found) return found;
  }
  return null;
}

function byTestId(root: FakeNode, testId: string): FakeElement {
  const found = maybeTestId(root, testId);
  if (!found) throw new Error(`Missing test id ${testId}`);
  return found;
}

function collectElements(node: FakeNode, predicate: (element: FakeElement) => boolean, out: FakeElement[] = []): FakeElement[] {
  if (node.nodeType === 1 && predicate(node as FakeElement)) out.push(node as FakeElement);
  for (const child of node.children) collectElements(child, predicate, out);
  return out;
}

function allByTestId(root: FakeNode, testId: string): FakeElement[] {
  return collectElements(root, (element) => element.dataset.testid === testId);
}

function byIdAttribute(root: FakeNode, id: string): FakeElement | null {
  return collectElements(root, (element) => element.getAttribute('id') === id || element.id === id)[0] ?? null;
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 20_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

/* ------------------------------------------------------------------------- */
/* Client and staged worlds                                                  */
/* ------------------------------------------------------------------------- */

interface ClientBox {
  readonly client: M7ClientPort;
  readonly commands: M7NonAdvanceCommand[];
  readonly advances: M7NonAdvanceCommand[];
  readonly calls: { command: number; advance: number; load: number; query: number };
  setCommandResult(result: 'applied' | 'rejected'): void;
  setState(next: M7WorldState): void;
}

function clientFor(initial: M7WorldState): ClientBox {
  let state = initial;
  let mode: 'applied' | 'rejected' = 'applied';
  const commands: M7NonAdvanceCommand[] = [];
  const advances: M7NonAdvanceCommand[] = [];
  const calls = { command: 0, advance: 0, load: 0, query: 0 };
  const client: M7ClientPort = {
    create: async () => state,
    load: async () => {
      calls.load += 1;
      return state;
    },
    listStored: async () => [],
    migrateStored: async () => state,
    save: async () => ({
      worldId: state.worldId,
      revision: state.revision,
      checksum: '0'.repeat(64),
      savedAtEpochMs: 0,
      checkpointCreated: false,
    }),
    command: async (command) => {
      calls.command += 1;
      commands.push(command);
      if (mode === 'rejected') {
        return { status: 'rejected', commandId: command.commandId, revision: state.revision, code: 'NOT_AT_RUIN_PROVINCE', message: 'rejected' };
      }
      return { status: 'applied', commandId: command.commandId, revision: state.revision, duplicate: false, events: [] };
    },
    advance: async (command) => {
      calls.advance += 1;
      advances.push(command as unknown as M7NonAdvanceCommand);
      return { status: 'applied', commandId: command.commandId, revision: state.revision, duplicate: false, events: [] };
    },
    cancel: async () => true,
    query: async (query) => {
      calls.query += 1;
      if (query.kind === 'list_ruins') return { kind: 'list_ruins', value: listRuins(state) };
      if (query.kind === 'list_artifacts') return { kind: 'list_artifacts', value: listArtifacts(state) };
      if (query.kind === 'list_creatures') return { kind: 'list_creatures', value: listCreatures(state) };
      if (query.kind === 'list_pacts') return { kind: 'list_pacts', value: listPacts(state) };
      if (query.kind === 'list_realms') return { kind: 'list_realms', value: listRealms(state) };
      return { kind: 'list_breakthroughs', value: listBreakthroughs(state) };
    },
    exportPortable: async () => '',
    importPortable: async () => state,
  };
  return {
    client,
    commands,
    advances,
    calls,
    setCommandResult(result) { mode = result; },
    setState(next) { state = next; },
  };
}

const BASE = createM7World({ seed: 'm7-ui-tab' });

function cloneWorld(state: M7WorldState): M7WorldState {
  return structuredClone(state) as M7WorldState;
}

function controlledId(state: M7WorldState): string {
  const id = state.politics.controlledCharacterId;
  if (id === null) throw new Error('test world has no controlled character');
  return String(id);
}

function otherLivingId(state: M7WorldState, actorId: string): string {
  const other = state.characters.find((character) =>
    String(character.characterId) !== actorId && character.status === 'living');
  if (other === undefined) throw new Error('test world has no second living character');
  return String(other.characterId);
}

interface Mounted {
  readonly root: FakeElement;
  readonly box: ClientBox;
  readonly back: () => number;
}

async function mountWorld(state: M7WorldState): Promise<Mounted> {
  const doc = new FakeDocument();
  vi.stubGlobal('document', doc);
  const box = clientFor(state);
  let backCalls = 0;
  const root = doc.createElement('div');
  mountM7Playtest(
    root as unknown as HTMLElement,
    box.client,
    state,
    () => { backCalls += 1; },
  );
  await waitFor(() => maybeTestId(root, 'm7-status')?.textContent?.includes('就绪') === true, 'M7 ready status');
  return { root, box, back: () => backCalls };
}

function pinOtherProvince(state: M7WorldState, actorId: string, avoid: string): string {
  const provinces = ['shinobi-m1:location-hidden-leaf', 'shinobi-m1:location-river-crossing', 'shinobi-m1:location-training-ground',
    'shinobi-m3:province-p4', 'shinobi-m3:province-p5', 'shinobi-m3:province-p6', 'shinobi-m3:province-p7', 'shinobi-m3:province-p8'];
  const province = provinces.find((entry) => entry !== avoid)!;
  state.characters.find((character) => String(character.characterId) === actorId)!.locationId = province as never;
  return province;
}

function stageActorAtRuin(state: M7WorldState): { readonly actorId: string; readonly ruinIndex: number } {
  const actorId = controlledId(state);
  const ruin = state.supernatural.ruins[0]!;
  const actor = state.characters.find((character) => String(character.characterId) === actorId)!;
  actor.locationId = ruin.provinceId;
  state.supernatural.realms.forEach((realm) => { realm.visitorCharacterId = null; realm.trapMonths = 0; });
  return { actorId, ruinIndex: 0 };
}

interface StagePactOptions {
  readonly realmVisitor?: string | null;
}

function stageActorWithPact(state: M7WorldState, options: StagePactOptions = {}): {
  readonly actorId: string;
  readonly settlementId: string;
} {
  const actorId = controlledId(state);
  const settlement = state.economy.settlements[0]!;
  const settlementId = String(settlement.settlementId);
  const office = state.politics.offices.find((entry) => String(entry.settlementId) === settlementId)!;
  office.holderId = actorId as never;
  const actor = state.characters.find((character) => String(character.characterId) === actorId)!;
  actor.locationId = settlement.provinceId;
  actor.activeActivityId = null;
  state.contracts = state.contracts.filter((contract) =>
    !(contract.status === 'accepted' && String(contract.recipientCharacterId) === actorId));
  state.supernatural.realms.forEach((realm) => { realm.visitorCharacterId = null; realm.trapMonths = 0; });
  if (options.realmVisitor !== undefined) {
    const targetRealm = state.supernatural.realms.find((realm) => realm.blueprintId === M7_REALM_BLUEPRINT_IDS[0])
      ?? state.supernatural.realms[0]!;
    targetRealm.visitorCharacterId = options.realmVisitor as never;
    if (options.realmVisitor !== null) actor.locationId = targetRealm.realmLocationId;
  }
  state.supernatural.artifacts[0]!.holder = { kind: 'character', id: actorId as never };
  const ruin = state.supernatural.ruins[0]!;
  ruin.heldArtifactId = null;
  ruin.wardBroken = true;
  state.supernatural.pacts = [{
    pactId: formatSequenceId('pact', 1) as never,
    kind: 'spirit_covenant',
    patronRef: { kind: 'ruin', id: ruin.ruinId as never },
    partnerCharacterId: actorId as never,
    settlementId: settlementId as never,
    titheResourceId: 'materials',
    titheAmount: 2,
    startedMonthIndex: 0,
    termMonths: 12,
    breachCount: 0,
    trigger: 'player',
  }];
  state.supernatural.nextPactSerial = 2;
  state.supernatural.awakened = [{
    breakthroughId: formatSequenceId('breakthrough', 1) as never,
    characterId: actorId as never,
    pathId: M7_BREAKTHROUGH_PATH_IDS[0] as never,
    tier: 1,
    achievedMonthIndex: 0,
    wearMonths: 1,
    status: 'active',
    endedMonthIndex: null,
    endReason: null,
  }];
  return { actorId, settlementId };
}

function stageRealmEntry(state: M7WorldState): {
  readonly actorId: string;
  readonly realmId: string;
  readonly otherId: string;
} {
  const actorId = controlledId(state);
  const otherId = otherLivingId(state, actorId);
  const realm = state.supernatural.realms[0]!;
  const gate = state.supernatural.ruins.find((ruin) => ruin.ruinId === realm.gateRuinId)!;
  const settlement = state.economy.settlements[0]!;
  const settlementId = String(settlement.settlementId);
  const office = state.politics.offices.find((entry) => String(entry.settlementId) === settlementId)!;
  office.holderId = actorId as never;
  const actor = state.characters.find((character) => String(character.characterId) === actorId)!;
  actor.locationId = settlement.provinceId;
  actor.activeActivityId = null;
  state.contracts = state.contracts.filter((contract) =>
    !(contract.status === 'accepted' && String(contract.recipientCharacterId) === actorId));
  state.supernatural.pacts = [];
  state.supernatural.realms.forEach((entry) => { entry.visitorCharacterId = null; entry.trapMonths = 0; });
  gate.provinceId = settlement.provinceId;
  realm.status = 'open';
  const materials = M6_RESOURCE_IDS[1];
  const account = state.economy.accounts.find((entry) =>
    entry.kind === 'settlement' && String(entry.settlementId) === settlementId && entry.resourceId === materials);
  if (account !== undefined && account.balance < 4) account.balance = 10;
  return { actorId, realmId: realm.realmId, otherId };
}

function syntheticEvent(type: string, payload: Record<string, unknown>, sequence: number): M7ArchiveEvent {
  return { type, payload, sequence, monthIndex: 0 } as unknown as M7ArchiveEvent;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

describe('M7 supernatural tab rendering', () => {
  it('renders the six supernatural sections, world controls, character inspector and history in zh-CN', async () => {
    const { root } = await mountWorld(BASE);
    const ruinRows = listRuins(BASE);
    const artifactRows = listArtifacts(BASE);
    const creatureRows = listCreatures(BASE);
    const realmRows = listRealms(BASE);

    expect(byTestId(root, 'm7-view').className).toContain('m7-view');
    expect(byTestId(root, 'm7-view').className).toContain('m6-view');
    for (const id of [
      'm7-world', 'm7-ruins', 'm7-artifacts', 'm7-creatures', 'm7-pacts',
      'm7-realms', 'm7-breakthroughs', 'm7-character', 'm7-history',
    ]) {
      expect(byTestId(root, id).className, id).toContain('m6-panel');
    }
    const headings: ReadonlyArray<readonly [string, string]> = [
      ['m7-ruins', '遗迹'],
      ['m7-artifacts', '文物'],
      ['m7-creatures', '生物'],
      ['m7-pacts', '契约（Pacts）'],
      ['m7-realms', '灵界'],
      ['m7-breakthroughs', '突破'],
    ];
    for (const [testId, heading] of headings) {
      const section = byTestId(root, testId);
      expect(section.children[0]?.tagName, testId).toBe('H2');
      expect(section.children[0]?.textContent, testId).toBe(heading);
    }
    expect(byTestId(root, 'm7-status').getAttribute('role')).toBe('status');
    expect(byTestId(root, 'm7-status').getAttribute('aria-live')).toBe('polite');
    expect(byTestId(root, 'm7-advance-progress').getAttribute('aria-live')).toBe('polite');
    expect(byTestId(root, 'm7-world-summary').textContent).toContain(`第 ${BASE.clock.monthIndex} 月`);
    expect(byTestId(root, 'm7-world-controlled').textContent).toContain('受控角色：');
    expect(byTestId(root, 'm7-world-controlled').textContent).not.toContain('未知角色');

    const ruinElements = allByTestId(root, 'm7-ruin-row');
    expect(ruinElements).toHaveLength(4);
    ruinRows.forEach((ruin, index) => {
      const text = ruinElements[index]!.textContent;
      expect(text).toContain(localizeM7RuinName(ruin.blueprintId));
      expect(text).toContain(localizeM7RuinStatus(ruin.status));
      expect(text).toContain(`探索次数：${ruin.explorationCount}/${ruin.maxExplorations}`);
      expect(text).toContain(ruin.wardBroken ? localizeM7Text('m7.ruins.wardBroken') : localizeM7Text('m7.ruins.wardIntact'));
      expect(text).toContain('省份：');
      expect(text).toContain('侵蚀月数：');
    });

    const artifactElements = allByTestId(root, 'm7-artifact-row');
    expect(artifactElements).toHaveLength(4);
    artifactRows.forEach((artifact, index) => {
      const text = artifactElements[index]!.textContent;
      expect(text).toContain(localizeM7ArtifactName(artifact.blueprintId));
      expect(text).toContain(localizeM7CapabilityName(artifact.capability));
      expect(text).toContain(`强度带：${artifact.bandBP} BP`);
      expect(text).toContain('流传记录：');
      expect(text).toContain(localizeM7Text('m7.provenanceKind.recorded'));
      expect(text).toContain('第 ');
    });

    const creatureElements = allByTestId(root, 'm7-creature-row');
    expect(creatureElements).toHaveLength(4);
    creatureRows.forEach((creature, index) => {
      const text = creatureElements[index]!.textContent;
      expect(text).toContain(localizeM7CreatureName(creature.speciesId));
      expect(text).toContain(localizeM7CreatureStatus(creature.status));
      expect(text).toContain('栖地：');
      expect(text).toContain('当前目标：');
      expect(text).toContain('记忆：');
      expect(text).toContain('义务：');
    });

    expect(allByTestId(root, 'm7-pact-row')).toHaveLength(0);
    expect(byTestId(root, 'm7-pacts').textContent).toContain('当前没有活跃契约。');

    const realmElements = allByTestId(root, 'm7-realm-row');
    expect(realmElements).toHaveLength(4);
    realmRows.forEach((realm, index) => {
      const text = realmElements[index]!.textContent;
      expect(text).toContain(localizeM7RealmName(realm.blueprintId));
      expect(text).toContain(localizeM7RealmStatus(realm.status));
      expect(text).toContain('访客：无');
      expect(text).toContain(`已停留：0/${realm.maxStayMonths} 月`);
      expect(text).toContain(`试炼进度：0/${realm.trialsToBlessing}`);
      expect(text).toContain('隐藏文物：');
    });

    expect(allByTestId(root, 'm7-breakthrough-row')).toHaveLength(0);
    expect(byTestId(root, 'm7-breakthroughs').textContent).toContain('尚无觉醒记录。');
    expect(byTestId(root, 'm7-breakthroughs').textContent).toContain('escalationTotalBP');
    expect(byTestId(root, 'm7-character').textContent).toContain('持有文物：');
    expect(byTestId(root, 'm7-character').textContent).toContain('是否觉醒者：否');
    expect(byTestId(root, 'm7-character').textContent).toContain('是否灵界访客：否');
    expect(byTestId(root, 'm7-character').textContent).toContain('是否契约伙伴：否');
  });

  it('renders the minimal birth controls and follows template-to-location linkage', async () => {
    const { root } = await mountWorld(BASE);
    const templates = m7BirthTemplateOptions();
    expect(templates.length).toBeGreaterThan(1);
    const actorId = controlledId(BASE);
    const actorLocation = String(BASE.characters.find((character) => String(character.characterId) === actorId)!.locationId);
    const first = templates[0]!;
    const expectedDefault = first.locationIds.includes(actorLocation) ? actorLocation : first.locationIds[0]!;
    const templateSelect = byTestId(root, 'm7-birth-template');
    expect(templateSelect.tagName).toBe('SELECT');
    expect(templateSelect.options.map((option) => option.value)).toEqual(templates.map((template) => template.templateId));
    expect(templateSelect.value).toBe(first.templateId);
    const locationSelect = byTestId(root, 'm7-birth-location');
    expect(locationSelect.tagName).toBe('SELECT');
    expect(locationSelect.options.map((option) => option.value)).toEqual([...first.locationIds]);
    expect(locationSelect.options.map((option) => option.textContent))
      .toEqual(first.locationIds.map((locationId) => localizeM6ProvinceId(locationId)));
    expect(locationSelect.value).toBe(expectedDefault);
    const birthButton = byTestId(root, 'm7-birth');
    expect(birthButton.tagName).toBe('BUTTON');
    expect(birthButton.type).toBe('button');
    expect(birthButton.textContent).toBe(localizeM7Text('m7.birth.action'));
    expect(birthButton.textContent).toContain('生育子嗣');
    expect(birthButton.disabled).toBe(false);
    expect(birthButton.getAttribute('aria-describedby')).toBe('m7-birth-reason');
    const reason = byTestId(root, 'm7-birth-reason');
    expect(reason.getAttribute('id')).toBe('m7-birth-reason');
    expect(reason.textContent).toBe('');
  });

  it('disables the birth button with a zh-CN reason when there is no living controlled actor', async () => {
    const staged = cloneWorld(BASE);
    staged.politics.controlledCharacterId = null;
    const { root } = await mountWorld(staged);
    const birthButton = byTestId(root, 'm7-birth');
    expect(birthButton.disabled).toBe(true);
    const describedBy = birthButton.getAttribute('aria-describedby');
    expect(describedBy).toBe('m7-birth-reason');
    const reason = byIdAttribute(root, describedBy!);
    expect(reason).not.toBeNull();
    expect(reason!.textContent).toBe(localizeM7Text('m7.reason.noActor'));
  });

  it('shows zh-CN disabled reasons through aria-describedby and never exposes raw ids', async () => {
    const actorId = controlledId(BASE);
    const staged = cloneWorld(BASE);
    const ruin = staged.supernatural.ruins[0]!;
    pinOtherProvince(staged, actorId, ruin.provinceId);
    staged.supernatural.realms.forEach((realm) => { realm.visitorCharacterId = null; });
    const stagedActor = staged.characters.find((character) => String(character.characterId) === actorId)!;
    stagedActor.activeActivityId = null;
    staged.contracts = staged.contracts.filter((contract) =>
      !(contract.status === 'accepted' && String(contract.recipientCharacterId) === actorId));
    const { root } = await mountWorld(staged);

    const actionButtons = collectElements(root, (element) =>
      element.tagName === 'BUTTON' && element.dataset.testid !== undefined
      && element.dataset.testid !== 'm7-back');
    expect(actionButtons.length).toBeGreaterThan(10);
    for (const button of actionButtons) {
      const describedBy = button.getAttribute('aria-describedby');
      expect(describedBy, button.dataset.testid).toBeTruthy();
      const reason = byIdAttribute(root, describedBy!);
      expect(reason, `${button.dataset.testid} reason`).not.toBeNull();
      if (button.disabled) {
        expect(reason!.textContent.length, button.dataset.testid).toBeGreaterThan(0);
        expect(CJK.test(reason!.textContent), `${button.dataset.testid} -> ${reason!.textContent}`).toBe(true);
      }
    }

    const exploreButton = byTestId(root, 'm7-ruin-explore');
    expect(exploreButton.disabled).toBe(true);
    const exploreReason = byIdAttribute(root, exploreButton.getAttribute('aria-describedby')!);
    expect(exploreReason!.textContent).toBe(localizeM7Text('m7.reason.notAtRuinProvince'));

    const giftButton = byTestId(root, 'm7-artifact-gift');
    expect(giftButton.disabled).toBe(true);
    const giftReason = byIdAttribute(root, giftButton.getAttribute('aria-describedby')!);
    expect(giftReason!.textContent).toBe(localizeM7Text('m7.reason.artifactNotHeld'));

    const leaveButton = byTestId(root, 'm7-realm-leave');
    expect(leaveButton.disabled).toBe(true);
    expect(byIdAttribute(root, leaveButton.getAttribute('aria-describedby')!)!.textContent)
      .toBe(localizeM7Text('m7.reason.notRealmVisitor'));

    const realm = listRealms(staged)[0]!;
    const enterButton = allByTestId(root, 'm7-realm-enter')[0]!;
    const enterReason = byIdAttribute(root, enterButton.getAttribute('aria-describedby')!);
    expect(enterButton.disabled).toBe(true);
    expect(enterReason!.textContent).toBe(localizeM7Text('m7.reason.realmSealed'));
    expect(realm.status).toBe('sealed');

    const rawIds = [
      String(staged.worldId), actorId,
      ...staged.supernatural.ruins.map((entry) => String(entry.ruinId)),
      ...staged.supernatural.artifacts.map((entry) => String(entry.artifactId)),
      ...staged.supernatural.creatures.map((entry) => String(entry.creatureId)),
      ...staged.supernatural.realms.map((entry) => String(entry.realmId)),
      'shinobi-m7:', 'shinobi-m1:', 'shinobi-m3:', 'pact_', 'breakthrough_',
      'ruin_', 'artifact_', 'creature_', 'realm_', 'character_', 'world_',
    ];
    const viewText = byTestId(root, 'm7-view').textContent;
    for (const raw of rawIds) {
      expect(viewText, `raw id ${raw}`).not.toContain(raw);
    }
    expect(viewText).not.toContain('undefined');
    expect(viewText).not.toContain('null');
  });

  it('displays escalationTotalBP composition with 2800/2200 cap hints and pact/awakened rows without raw ids', async () => {
    const staged = cloneWorld(BASE);
    const { actorId } = stageActorWithPact(staged);
    const artifactRow = listArtifacts(staged)[0]!;
    const expectedTotal = 600 + artifactRow.bandBP + 400;
    const { root } = await mountWorld(staged);

    const escalation = byTestId(root, 'm7-escalation');
    const text = escalation.textContent;
    expect(text).toContain('escalationTotalBP');
    expect(text).toContain(`总升级值 ${expectedTotal} BP`);
    expect(text).toContain('上限 2800 BP');
    expect(text).toContain('awakened 加成 600');
    expect(text).toContain(`持有文物 ${artifactRow.bandBP}`);
    expect(text).toContain('有效契约授予 400');
    expect(byTestId(root, 'm7-escalation-cap-hint').textContent).toContain('2800');
    expect(byTestId(root, 'm7-escalation-cap-hint').textContent).toContain('2200');

    const pactRows = allByTestId(root, 'm7-pact-row');
    expect(pactRows).toHaveLength(1);
    const pactText = pactRows[0]!.textContent;
    expect(pactText).toContain(localizeM7PactKindName('spirit_covenant'));
    expect(pactText).toContain('每月什一税：材料 2');
    expect(pactText).toContain('违约计数：0/3');
    expect(pactText).toContain('期限：第 0 月 → 第 12 月（12 月）');
    expect(pactText).toContain('授予加成：400 BP');
    expect(pactText).toContain('契约 1');
    expect(pactText).not.toContain('pact_');

    const breakthroughRows = allByTestId(root, 'm7-breakthrough-row');
    expect(breakthroughRows).toHaveLength(1);
    const breakthroughText = breakthroughRows[0]!.textContent;
    expect(breakthroughText).toContain('突破 1');
    expect(breakthroughText).toContain(localizeM7PathName(M7_BREAKTHROUGH_PATH_IDS[0]));
    expect(breakthroughText).toContain('觉醒中');
    expect(breakthroughText).toContain('磨损：1/60 月');
    expect(breakthroughText).toContain('有效加成：600 BP');
    expect(breakthroughText).not.toContain('breakthrough_');

    const characterText = byTestId(root, 'm7-character').textContent;
    expect(characterText).toContain(`持有文物：${localizeM7ArtifactName(artifactRow.blueprintId)}`);
    expect(characterText).toContain('是否觉醒者：是');
    expect(characterText).toContain('是否契约伙伴：是（契约 1）');
    expect(characterText).toContain('是否灵界访客：否');

    const visitorState = cloneWorld(BASE);
    stageActorWithPact(visitorState, { realmVisitor: actorId });
    const visitor = await mountWorld(visitorState);
    expect(byTestId(visitor.root, 'm7-character').textContent).toContain('是否灵界访客：是（余烬之护）');
    const visitedRealm = visitorState.supernatural.realms.find((realm) => realm.blueprintId === M7_REALM_BLUEPRINT_IDS[0])!;
    const realmRow = collectElements(visitor.root, (element) =>
      element.dataset.testid === 'm7-realm-row' && element.dataset.realmId === String(visitedRealm.realmId))[0]!;
    expect(realmRow.textContent).toContain('访客：');
    expect(realmRow.textContent).not.toContain('访客：无');
  });

  it('renders history rows in zh-CN for all 23 new event types and labels the focusable scroll region', async () => {
    const staged = cloneWorld(BASE);
    const actorId = controlledId(staged);
    const ruin = staged.supernatural.ruins[0]!;
    const artifact = staged.supernatural.artifacts[0]!;
    const creature = staged.supernatural.creatures[0]!;
    const realm = staged.supernatural.realms[0]!;
    const settlementId = String(staged.economy.settlements[0]!.settlementId);
    const pactId = formatSequenceId('pact', 1);
    const breakthroughId = formatSequenceId('breakthrough', 1);
    const payloads: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
      ['ruin_discovered', { ruinId: ruin.ruinId, blueprintId: ruin.blueprintId, provinceId: ruin.provinceId }],
      ['ruin_opened', { ruinId: ruin.ruinId, provinceId: ruin.provinceId, explorerCharacterId: actorId }],
      ['ruin_explored', { ruinId: ruin.ruinId, explorerCharacterId: actorId, approach: 'bold', rollBP: 9000, outcome: 'ward_strike', vitalityAfter: 50 }],
      ['ruin_collapsed', { ruinId: ruin.ruinId, provinceId: ruin.provinceId, destroyedArtifactIds: [] }],
      ['artifact_recorded', { artifactId: artifact.artifactId, blueprintId: artifact.blueprintId, origin: 'initial', holderRef: { kind: 'ruin', id: ruin.ruinId }, bandBP: 300, capability: 'sealing' }],
      ['artifact_moved', { artifactId: artifact.artifactId, fromRef: { kind: 'ruin', id: ruin.ruinId }, toRef: { kind: 'character', id: actorId }, reason: 'inherited' }],
      ['artifact_destroyed', { artifactId: artifact.artifactId, reason: 'ruin_collapsed' }],
      ['creature_sighted', { creatureId: creature.creatureId, speciesId: creature.speciesId, provinceId: creature.provinceId }],
      ['creature_goal_changed', { creatureId: creature.creatureId, fromKind: 'wander', toKind: 'hunt', reason: 'decided' }],
      ['creature_encounter_resolved', { creatureId: creature.creatureId, characterId: actorId, source: 'hunt', approach: 'hunt', outcome: 'mauled', vitalityAfter: 70 }],
      ['creature_died', { creatureId: creature.creatureId, killerCharacterId: actorId, approach: 'slay' }],
      ['pact_formed', { pactId, kind: 'guardian_ward', patronRef: { kind: 'creature', id: creature.creatureId }, partnerCharacterId: actorId, settlementId, titheResourceId: 'food', titheAmount: 1, termMonths: 12, trigger: 'npc' }],
      ['pact_tithe_shortfall', { pactId, settlementId, resourceId: 'food', required: 1, available: 0, breachCount: 1 }],
      ['pact_breached', { pactId, reason: 'tithe_shortfall', breachCount: 2 }],
      ['pact_ended', { pactId, reason: 'partner_died', endedMonthIndex: 5 }],
      ['realm_gate_opened', { realmId: realm.realmId, gateRuinId: ruin.ruinId, provinceId: ruin.provinceId }],
      ['realm_entered', { realmId: realm.realmId, visitorCharacterId: actorId, settlementId, costMaterials: 4 }],
      ['realm_trial_resolved', { realmId: realm.realmId, visitorCharacterId: actorId, outcome: 'blessing', trialPasses: 3, fails: 1 }],
      ['realm_trapped', { realmId: realm.realmId, visitorCharacterId: actorId, trapMonths: 2 }],
      ['realm_exited', { realmId: realm.realmId, visitorCharacterId: actorId, reason: 'timeout' }],
      ['breakthrough_achieved', { breakthroughId, characterId: actorId, pathId: M7_BREAKTHROUGH_PATH_IDS[1], achievedMonthIndex: 0 }],
      ['breakthrough_weakened', { breakthroughId, characterId: actorId, wearMonths: 60, effectiveTierBP: 0 }],
      ['breakthrough_ended', { breakthroughId, characterId: actorId, reason: 'deceased', endedMonthIndex: 61 }],
    ];
    const baseSequence = Math.max(...staged.events.map((event) => event.sequence));
    staged.events = [
      ...staged.events,
      ...payloads.map(([type, payload], index) => syntheticEvent(type, payload, baseSequence + index + 1)),
    ] as M7WorldState['events'];
    const { root } = await mountWorld(staged);

    const scroll = byTestId(root, 'm7-history-scroll');
    expect(scroll.className).toContain('m6-table-scroll');
    expect(scroll.tabIndex).toBe(0);
    expect(scroll.getAttribute('role')).toBe('region');
    const ariaLabel = scroll.getAttribute('aria-label') ?? '';
    expect(ariaLabel).toContain('横向滚动');
    expect(byTestId(root, 'm7-history-table-label').textContent).toBe(ariaLabel);

    const rows = allByTestId(root, 'm7-history-row');
    expect(rows.length).toBeGreaterThanOrEqual(23);
    expect(rows.length).toBeLessThanOrEqual(200);
    for (const [type] of payloads) {
      const row = rows.find((candidate) => candidate.dataset.type === type);
      expect(row, `history row ${type}`).toBeDefined();
      const eventCell = row!.children[2]?.textContent ?? '';
      expect(eventCell, type).toContain(localizeM7EventType(type));
      expect(CJK.test(eventCell), `${type} -> ${eventCell}`).toBe(true);
    }
    const historyText = byTestId(root, 'm7-history').textContent;
    for (const raw of [actorId, settlementId, pactId, breakthroughId, String(ruin.ruinId), 'shinobi-m7:', 'pact_', 'breakthrough_']) {
      expect(historyText, `history leaks ${raw}`).not.toContain(raw);
    }
  });

  it('reuses mobile-safe layout classes, has no wide fixed widths and exposes a deterministic tab order', async () => {
    const css = readFileSync(new URL('../../src/app/styles.css', import.meta.url), 'utf8');
    const m6Block = css.slice(css.indexOf('.m6-entry'), css.indexOf('.m5-entry'));
    expect(m6Block).toMatch(/\.m6-view\s*\{[^}]*min-width:\s*0/s);
    expect(m6Block).toMatch(/\.m6-layout\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/s);
    expect(m6Block).toMatch(/\.m6-panel\s*\{[^}]*min-width:\s*0[^}]*overflow-wrap:\s*anywhere/s);
    expect(m6Block).toMatch(/\.m6-table-scroll\s*\{[^}]*max-width:\s*100%[^}]*overflow-x:\s*auto/s);
    expect(m6Block).toMatch(/@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*\.m6-layout\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s);
    expect(m6Block).toMatch(/@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*\.m6-view button,\s*\.m6-view select,\s*\.m6-view input\s*\{[^}]*min-height:\s*44px/s);
    expect(m6Block).not.toMatch(/(?<![A-Za-z-])(?:min-)?width:\s*(?:3[1-9]\d|[4-9]\d\d|\d{4,})px/);
    expect(m6Block).not.toMatch(/overflow-x:\s*scroll/);

    const viewSource = readFileSync(new URL('../../src/app/m7View.ts', import.meta.url), 'utf8');
    const appSource = readFileSync(new URL('../../src/app/m7App.ts', import.meta.url), 'utf8');
    for (const source of [viewSource, appSource]) {
      expect(source).not.toMatch(/(?:min-)?width:\s*(?:3[1-9]\d|[4-9]\d\d|\d{4,})px/);
      expect(source).not.toMatch(/overflow-x:\s*scroll/);
      expect(source).not.toContain('eslint-disable');
    }
    expect(viewSource).toContain('m6-view');
    expect(viewSource).toContain('m6-layout');
    expect(viewSource).toContain('m6-panel');
    expect(viewSource).toContain('m6-table-scroll');

    const { root } = await mountWorld(BASE);
    expect(byTestId(root, 'm7-view').className).toContain('m6-view');
    expect(byTestId(root, 'm7-layout').className).toContain('m6-layout');
    expect(byTestId(root, 'm7-layout').children.filter((child) => child.className.includes('m6-column'))).toHaveLength(2);

    const focusable = collectElements(root, (element) =>
      ['BUTTON', 'SELECT', 'INPUT', 'A'].includes(element.tagName) || element.tabIndex === 0);
    expect(focusable.length).toBeGreaterThanOrEqual(20);
    for (const element of focusable) {
      expect(element.tabIndex, element.dataset.testid ?? element.tagName).toBeGreaterThanOrEqual(0);
      expect(element.hidden, element.dataset.testid ?? element.tagName).toBe(false);
      if (element.tagName === 'BUTTON') expect(element.type, element.dataset.testid ?? 'button').toBe('button');
    }
    const indexOf = (testId: string): number => focusable.findIndex((element) => element.dataset.testid === testId);
    for (const testId of [
      'm7-back', 'm7-advance-months', 'm7-advance', 'm7-cancel-advance',
      'm7-birth-template', 'm7-birth-location', 'm7-birth',
      'm7-ruin-approach', 'm7-ruin-explore', 'm7-artifact-recipient', 'm7-artifact-gift',
      'm7-creature-approach', 'm7-creature-confront', 'm7-pact-kind', 'm7-pact-patron',
      'm7-pact-settlement', 'm7-pact-offer', 'm7-realm-enter', 'm7-realm-leave',
      'm7-character-select', 'm7-history-scroll',
    ]) {
      expect(indexOf(testId), testId).toBeGreaterThanOrEqual(0);
    }
    const ordered = [
      'm7-back', 'm7-advance-months', 'm7-advance', 'm7-cancel-advance',
      'm7-birth-template', 'm7-birth-location', 'm7-birth',
      'm7-ruin-approach', 'm7-ruin-explore', 'm7-artifact-recipient', 'm7-artifact-gift',
      'm7-creature-approach', 'm7-creature-confront', 'm7-pact-kind', 'm7-pact-patron',
      'm7-pact-settlement', 'm7-pact-offer', 'm7-character-select', 'm7-history-scroll',
    ];
    for (let index = 1; index < ordered.length; index += 1) {
      expect(indexOf(ordered[index]!), `${ordered[index - 1]} < ${ordered[index]}`)
        .toBeGreaterThan(indexOf(ordered[index - 1]!));
    }
    expect(allByTestId(root, 'm7-ruin-explore')).toHaveLength(4);
    expect(allByTestId(root, 'm7-creature-confront')).toHaveLength(4);
    expect(allByTestId(root, 'm7-artifact-gift')).toHaveLength(4);
    expect(allByTestId(root, 'm7-realm-enter')).toHaveLength(4);
    expect(allByTestId(root, 'm7-realm-leave')).toHaveLength(4);

    const approachOptions = byTestId(root, 'm7-ruin-approach').options;
    expect(approachOptions.map((option) => option.value)).toEqual(['cautious', 'bold']);
    expect(approachOptions[0]!.textContent).toBe(localizeM7Approach('cautious'));
    const confrontOptions = byTestId(root, 'm7-creature-approach').options;
    expect(confrontOptions.map((option) => option.value)).toEqual(['drive_off', 'slay']);
    expect(confrontOptions[1]!.textContent).toBe(localizeM7ConfrontApproach('slay'));
    expect(byTestId(root, 'm7-pact-kind').options.map((option) => option.value)).toEqual([...M7_PACT_KINDS]);
    expect(M7_RUIN_BLUEPRINT_IDS).toHaveLength(4);
    expect(M7_ARTIFACT_BLUEPRINT_IDS).toHaveLength(8);
    expect(M7_CREATURE_SPECIES_IDS).toHaveLength(4);
    expect(M7_REALM_BLUEPRINT_IDS).toHaveLength(4);
  });
});

describe('M7 action wiring through the worker client', () => {
  it('routes explore_ruin and reports rejected codes in zh-CN', async () => {
    const staged = cloneWorld(BASE);
    const { actorId } = stageActorAtRuin(staged);
    const ruin = listRuins(staged)[0]!;
    const { root, box } = await mountWorld(staged);
    box.setCommandResult('rejected');
    const explore = allByTestId(root, 'm7-ruin-explore')[0]!;
    expect(explore.disabled).toBe(false);
    explore.click();
    await waitFor(() => box.commands.length === 1, 'explore command');
    const command = box.commands[0]!;
    expect(command.kind).toBe('explore_ruin');
    expect(command.actorId).toBe(actorId);
    expect(command.expectedRevision).toBe(staged.revision);
    if (command.kind === 'explore_ruin') {
      expect(command.payload).toEqual({ actingCharacterId: actorId, ruinId: ruin.ruinId, approach: 'cautious' });
    }
    expect(command.commandId).toMatch(/^cmd_/);
    await waitFor(() => (maybeTestId(root, 'm7-status')?.textContent ?? '').includes(localizeM7Rejection('NOT_AT_RUIN_PROVINCE')), 'rejected status');
    expect(byTestId(root, 'm7-status').dataset.tone).toBe('bad');

    box.setCommandResult('applied');
    explore.click();
    await waitFor(() => box.commands.length === 2, 'second explore command');
    await waitFor(() => (maybeTestId(root, 'm7-status')?.textContent ?? '').includes('已提交'), 'applied status');
    expect(box.calls.load).toBeGreaterThanOrEqual(1);
  });

  it('wires the remaining six M7 commands and advance to the worker client', async () => {
    const run = async (build: (state: M7WorldState) => {
      readonly state: M7WorldState;
      readonly find: (root: FakeNode) => FakeElement;
    }, assert: (command: M7NonAdvanceCommand, context: { actorId: string }) => void): Promise<void> => {
      const staged = build(cloneWorld(BASE));
      const { root, box } = await mountWorld(staged.state);
      const button = build(cloneWorld(BASE)).find(root);
      expect(button.disabled).toBe(false);
      button.click();
      await waitFor(() => box.commands.length === 1, 'command dispatched');
      assert(box.commands[0]!, { actorId: controlledId(staged.state) });
    };

    const rowButton = (root: FakeNode, rowTestId: string, attribute: string, value: string, buttonTestId: string): FakeElement => {
      const row = collectElements(root, (element) => element.dataset.testid === rowTestId && element.dataset[attribute] === value)[0];
      if (row === undefined) throw new Error(`Missing row ${rowTestId}[${attribute}=${value}]`);
      return byTestId(row, buttonTestId);
    };

    // confront_creature
    await run((state) => {
      const actorId = controlledId(state);
      const creature = state.supernatural.creatures[0]!;
      state.characters.find((character) => String(character.characterId) === actorId)!.locationId = creature.provinceId;
      state.supernatural.realms.forEach((realm) => { realm.visitorCharacterId = null; });
      return {
        state,
        find: (root) => rowButton(root, 'm7-creature-row', 'creatureId', String(creature.creatureId), 'm7-creature-confront'),
      };
    }, (command, { actorId }) => {
      expect(command.kind).toBe('confront_creature');
      if (command.kind === 'confront_creature') {
        expect(command.payload).toEqual({ actingCharacterId: actorId, creatureId: BASE.supernatural.creatures[0]!.creatureId, approach: 'drive_off' });
      }
    });

    // transfer_artifact
    await run((state) => {
      const actorId = controlledId(state);
      const artifact = state.supernatural.artifacts[0]!;
      artifact.holder = { kind: 'character', id: actorId as never };
      state.supernatural.realms.forEach((realm) => { realm.visitorCharacterId = null; });
      return {
        state,
        find: (root) => rowButton(root, 'm7-artifact-row', 'artifactId', String(artifact.artifactId), 'm7-artifact-gift'),
      };
    }, (command, { actorId }) => {
      expect(command.kind).toBe('transfer_artifact');
      if (command.kind === 'transfer_artifact') {
        expect(command.payload.actingCharacterId).toBe(actorId);
        expect(command.payload.artifactId).toBe(BASE.supernatural.artifacts[0]!.artifactId);
        expect(command.payload.recipientCharacterId).toBe(otherLivingId(BASE, actorId));
      }
    });

    // offer_pact (default selection: first kind + first matching patron + authorised settlement)
    await run((state) => {
      const { settlementId } = stageActorWithPact(state);
      const actorId = controlledId(state);
      const settlement = state.economy.settlements.find((entry) => String(entry.settlementId) === settlementId)!;
      state.supernatural.pacts = [];
      state.supernatural.awakened = [];
      state.supernatural.artifacts.forEach((artifact) => { artifact.holder = { kind: 'ruin', id: state.supernatural.ruins[0]!.ruinId as never }; });
      const actor = state.characters.find((character) => String(character.characterId) === actorId)!;
      actor.locationId = settlement.provinceId;
      const creature = state.supernatural.creatures[0]!;
      creature.provinceId = settlement.provinceId;
      creature.goals = [{
        goalId: 'goal_seek_pact_000001' as never,
        kind: 'seek_pact',
        targetRef: null,
        startedMonthIndex: 0,
        expiresMonthIndex: null,
      }];
      return { state, find: (root) => byTestId(root, 'm7-pact-offer') };
    }, (command, { actorId }) => {
      expect(command.kind).toBe('offer_pact');
      if (command.kind === 'offer_pact') {
        expect(command.payload.actingCharacterId).toBe(actorId);
        expect(command.payload.kind).toBe('beast_bond');
        expect(command.payload.patronRef).toEqual({ kind: 'creature', id: BASE.supernatural.creatures[0]!.creatureId });
        expect(command.payload.settlementId).toBe(BASE.economy.settlements[0]!.settlementId);
      }
    });

    // break_pact
    await run((state) => {
      stageActorWithPact(state);
      const pactId = formatSequenceId('pact', 1);
      return {
        state,
        find: (root) => rowButton(root, 'm7-pact-row', 'pactId', pactId, 'm7-pact-break'),
      };
    }, (command) => {
      expect(command.kind).toBe('break_pact');
      if (command.kind === 'break_pact') {
        expect(command.payload.pactId).toBe(formatSequenceId('pact', 1));
      }
    });

    // enter_realm
    await run((state) => {
      const { realmId } = stageRealmEntry(state);
      return {
        state,
        find: (root) => rowButton(root, 'm7-realm-row', 'realmId', realmId, 'm7-realm-enter'),
      };
    }, (command, { actorId }) => {
      expect(command.kind).toBe('enter_realm');
      if (command.kind === 'enter_realm') {
        expect(command.payload.actingCharacterId).toBe(actorId);
        expect(command.payload.realmId).toBe(BASE.supernatural.realms[0]!.realmId);
      }
    });

    // leave_realm
    await run((state) => {
      const { realmId } = stageRealmEntry(state);
      const actorId = controlledId(state);
      state.supernatural.realms[0]!.visitorCharacterId = actorId as never;
      state.supernatural.realms[0]!.trapMonths = 0;
      return {
        state,
        find: (root) => rowButton(root, 'm7-realm-row', 'realmId', realmId, 'm7-realm-leave'),
      };
    }, (command, { actorId }) => {
      expect(command.kind).toBe('leave_realm');
      if (command.kind === 'leave_realm') {
        expect(command.payload.actingCharacterId).toBe(actorId);
        expect(command.payload.realmId).toBe(BASE.supernatural.realms[0]!.realmId);
      }
    });

    // advance
    {
      const { root, box } = await mountWorld(cloneWorld(BASE));
      const advanceButton = byTestId(root, 'm7-advance');
      expect(advanceButton.disabled).toBe(false);
      advanceButton.click();
      await waitFor(() => box.advances.length === 1, 'advance command');
      expect(box.advances[0]).toMatchObject({
        kind: 'advance',
        actorId: controlledId(BASE),
        payload: { months: 1, interruptionPolicy: 'important-events' },
      });
    }
  });

  it('submits create_birth bound to the controlled actor, links location to template and reloads after success', async () => {
    const staged = cloneWorld(BASE);
    const actorId = controlledId(staged);
    const actorLocation = String(staged.characters.find((character) => String(character.characterId) === actorId)!.locationId);
    const templates = m7BirthTemplateOptions();
    const { root, box } = await mountWorld(staged);
    const templateSelect = byTestId(root, 'm7-birth-template');
    const chosen = templates.find((template) => template.templateId !== templates[0]!.templateId
      && (template.locationIds.length !== templates[0]!.locationIds.length
        || template.locationIds.join('|') !== templates[0]!.locationIds.join('|')))!;
    expect(chosen).toBeDefined();
    templateSelect.value = chosen.templateId;
    templateSelect.dispatch('change');
    await waitFor(() => byTestId(root, 'm7-birth-template').value === chosen.templateId, 'birth template switch');
    const locationSelect = byTestId(root, 'm7-birth-location');
    expect(locationSelect.options.map((option) => option.value)).toEqual([...chosen.locationIds]);
    const expectedLocation = chosen.locationIds.includes(actorLocation) ? actorLocation : chosen.locationIds[0]!;
    expect(locationSelect.value).toBe(expectedLocation);

    const birthButton = byTestId(root, 'm7-birth');
    expect(birthButton.disabled).toBe(false);
    birthButton.click();
    await waitFor(() => box.commands.length === 1, 'create_birth command');
    const command = box.commands[0]!;
    expect(command.kind).toBe('create_birth');
    expect(command.actorId).toBe(actorId);
    expect(command.expectedRevision).toBe(staged.revision);
    if (command.kind === 'create_birth') {
      expect(command.payload).toEqual({
        templateId: chosen.templateId,
        locationId: expectedLocation,
        biologicalParentIds: [actorId],
        socialParentIds: [],
      });
    }
    await waitFor(() => (maybeTestId(root, 'm7-status')?.textContent ?? '').includes('已提交'), 'birth applied status');
    expect(box.calls.load).toBeGreaterThanOrEqual(1);
  });
});
