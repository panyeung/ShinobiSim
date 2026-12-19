import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openM6SaveStore } from '../../src/persistence/m6Store';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import type { M6CommandResult } from '../../src/simulation/core/m6Engine';
import {
  listInstitutions,
  listKnowledge,
  listNations,
  listResearch,
  listSettlementsCivics,
  listWars,
} from '../../src/simulation/core/m6Queries';
import type { M6ArchiveEvent, M6WorldState } from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import type { M6EngineQueryResult } from '../../src/workers/m6Protocol';
import { M6EngineService } from '../../src/workers/m6EngineService';
import {
  buildM6AdvanceCommand,
  buildM6DeclareWarCommand,
  buildM6FoundInstitutionCommand,
  buildM6FoundVillageCommand,
  buildM6ProposePeaceCommand,
  buildM6StartResearchCommand,
  m6CommandId,
  m6ActiveAcademies,
  m6AdjacentProvinces,
  m6CharacterDisplayName,
  m6CharacterInspector,
  m6DeclareWarAvailability,
  m6EligibleGovernors,
  m6EventNamingFor,
  m6EventSummary,
  m6FoundInstitutionAvailability,
  m6FoundVillageAvailability,
  m6ProposePeaceAvailability,
  m6ResearchableKnowledge,
  m6StartResearchAvailability,
  type M6ClientPort,
  type M6ViewData,
} from '../../src/app/m6App';
import {
  localizeM6NationName,
  localizeM6SettlementId,
  localizeM6Text,
} from '../../src/app/m6Localization';
import { mountM6Playtest } from '../../src/app/m6View';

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

function allByTestId(root: FakeNode, testId: string): FakeElement[] {
  const found: FakeElement[] = [];
  const walk = (node: FakeNode): void => {
    if (node.nodeType === 1 && (node as FakeElement).dataset.testid === testId) found.push(node as FakeElement);
    for (const child of node.children) walk(child);
  };
  walk(root);
  return found;
}

function byIdAttribute(root: FakeNode, id: string): FakeElement | null {
  let found: FakeElement | null = null;
  const walk = (node: FakeNode): void => {
    if (found) return;
    if (node.nodeType === 1) {
      const element = node as FakeElement;
      if (element.getAttribute('id') === id || element.id === id) {
        found = element;
        return;
      }
    }
    for (const child of node.children) walk(child);
  };
  walk(root);
  return found;
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 20_000): Promise<void> {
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

function installDocument(): FakeDocument {
  const doc = new FakeDocument();
  vi.stubGlobal('document', doc);
  return doc;
}

/* ------------------------------------------------------------------------- */
/* Real M6 service fixtures                                                  */
/* ------------------------------------------------------------------------- */

const REGISTRY = createM6ContentRegistry();
const openedServices: M6EngineService[] = [];

afterEach(() => {
  for (const service of openedServices.splice(0)) service.close();
  vi.unstubAllGlobals();
});

function createService(dbName: string): M6EngineService {
  const factory = new IDBFactory();
  const store = openM6SaveStore({ indexedDB: factory, dbName, now: () => 1_000 });
  const service = new M6EngineService({ store, registry: REGISTRY });
  openedServices.push(service);
  return service;
}

function clientFor(service: M6EngineService): M6ClientPort {
  return {
    create: (seed, professionId) => service.create(seed, professionId),
    load: (worldId) => service.load(worldId),
    listStored: () => service.listStored(),
    migrateStored: (sourceWorldId) => service.migrateStored(sourceWorldId),
    save: () => service.save(),
    command: async (command) => await service.execute(command) as M6CommandResult,
    advance: async (command, onProgress) => await service.advance(command, onProgress),
    cancel: async (commandId) => service.cancel(commandId),
    query: (query) => service.query(query) as Promise<M6EngineQueryResult>,
    exportPortable: (worldId) => service.exportPortable(worldId),
    importPortable: (text) => service.importPortable(text),
  };
}

function viewDataFor(state: M6WorldState): M6ViewData {
  return {
    state,
    nations: listNations(state),
    settlements: listSettlementsCivics(state),
    institutions: listInstitutions(state),
    knowledge: listKnowledge(state),
    research: listResearch(state),
    wars: listWars(state),
  };
}

function staticClient(state: M6WorldState): M6ClientPort {
  const data = viewDataFor(state);
  return {
    create: async () => state,
    load: async () => state,
    listStored: async () => [],
    migrateStored: async () => state,
    save: async () => ({ worldId: state.worldId, revision: state.revision, checksum: 'x', savedAtEpochMs: 0, checkpointCreated: false }),
    command: async (command) => ({ status: 'applied', commandId: command.commandId, revision: state.revision, duplicate: false, events: [] }),
    advance: async (command) => ({ status: 'applied', commandId: command.commandId, revision: state.revision, duplicate: false, events: [] }),
    cancel: async () => true,
    query: async (query) => {
      if (query.kind === 'list_nations') return { kind: 'list_nations', value: data.nations };
      if (query.kind === 'list_settlements_civics') return { kind: 'list_settlements_civics', value: data.settlements };
      if (query.kind === 'list_institutions') return { kind: 'list_institutions', value: data.institutions };
      if (query.kind === 'list_knowledge') return { kind: 'list_knowledge', value: data.knowledge };
      if (query.kind === 'list_research') return { kind: 'list_research', value: data.research };
      return { kind: 'list_wars', value: data.wars };
    },
    exportPortable: async () => '',
    importPortable: async () => state,
  };
}

async function mountWorld(
  client: M6ClientPort,
  state: M6WorldState,
  onWorldActivated?: (worldId: string) => void,
): Promise<{ root: FakeElement; dispose: () => void; onBack: ReturnType<typeof vi.fn> }> {
  const doc = installDocument();
  const root = doc.createElement('div');
  const onBack = vi.fn();
  const dispose = mountM6Playtest(root as unknown as HTMLElement, client, state, onBack, onWorldActivated);
  await waitFor(() => maybeTestId(root, 'm6-status')?.textContent?.includes('就绪') === true, 'ready status');
  return { root, dispose, onBack };
}

function importClient(
  initial: M6WorldState,
  imported: M6WorldState,
  options: { readonly importFailure?: Error; readonly activationFailure?: Error } = {},
): { client: M6ClientPort; queryKinds: string[] } {
  let active = initial;
  let importedOnce = false;
  const queryKinds: string[] = [];
  const data = () => viewDataFor(active);
  return {
    queryKinds,
    client: {
      create: async () => active,
      load: async () => active,
      listStored: async () => [],
      migrateStored: async () => active,
      save: async () => ({
        worldId: active.worldId,
        revision: active.revision,
        checksum: 'x',
        savedAtEpochMs: 0,
        checkpointCreated: false,
      }),
      command: async (command) => ({
        status: 'applied',
        commandId: command.commandId,
        revision: active.revision,
        duplicate: false,
        events: [],
      }),
      advance: async (command) => ({
        status: 'applied',
        commandId: command.commandId,
        revision: active.revision,
        duplicate: false,
        events: [],
      }),
      cancel: async () => true,
      query: async (query) => {
        queryKinds.push(query.kind);
        if (importedOnce && options.activationFailure !== undefined) throw options.activationFailure;
        const view = data();
        if (query.kind === 'list_nations') return { kind: 'list_nations', value: view.nations };
        if (query.kind === 'list_settlements_civics') return { kind: 'list_settlements_civics', value: view.settlements };
        if (query.kind === 'list_institutions') return { kind: 'list_institutions', value: view.institutions };
        if (query.kind === 'list_knowledge') return { kind: 'list_knowledge', value: view.knowledge };
        if (query.kind === 'list_research') return { kind: 'list_research', value: view.research };
        return { kind: 'list_wars', value: view.wars };
      },
      exportPortable: async () => '',
      importPortable: async (text) => {
        if (options.importFailure !== undefined) throw options.importFailure;
        expect(text).toContain('portable');
        active = imported;
        importedOnce = true;
        return active;
      },
    },
  };
}

function settlementBlock(root: FakeNode, settlementId: string): FakeElement {
  const block = allByTestId(root, 'm6-institution-settlement')
    .find((candidate) => candidate.dataset.settlementId === settlementId);
  if (!block) throw new Error(`Missing institution block for ${settlementId}`);
  return block;
}

function cloneWorld(seed = 'm6-ui-clone'): M6WorldState {
  return structuredClone(createM6World({ seed }));
}

function actorWithoutOffice(state: M6WorldState): string {
  const holders = new Set(state.politics.offices.map((office) => office.holderId));
  const leaders = new Set(state.politics.clans.map((clan) => clan.leaderCharacterId));
  const actor = state.characters.find((character) =>
    character.status === 'living'
    && !holders.has(character.characterId)
    && !leaders.has(character.characterId));
  if (!actor) throw new Error('No plain actor found');
  return actor.characterId;
}

function addAcademy(state: M6WorldState): M6WorldState {
  const controlled = state.politics.controlledCharacterId!;
  const other = actorWithoutOffice(state);
  const controlledCharacter = state.characters.find((character) => character.characterId === controlled)!;
  controlledCharacter.skills = { ninjutsu: { xp: 30 }, taijutsu: { xp: 20 }, genjutsu: { xp: 10 } };
  state.civics.institutions.push({
    institutionId: 'institution_000001',
    blueprintId: 'shinobi-m6:blueprint-academy',
    settlementId: 'shinobi-m3:settlement-s1',
    status: 'active',
    foundedMonthIndex: 0,
    roles: { 'scholar-1': controlled, 'scholar-2': other },
    unpaidMonths: 0,
    vacantMonths: 0,
    decliningMonths: 0,
  });
  return state;
}

function rawIdFree(text: string): boolean {
  return !/shinobi-m\d:|world_|evt_|nation_\d|institution_\d|war_\d|project_\d/.test(text);
}

/* ------------------------------------------------------------------------- */
/* Fixtures for the 18 dedicated M6 events                                   */
/* ------------------------------------------------------------------------- */

function syntheticEvent(sequence: number, type: string, payload: Record<string, unknown>): M6ArchiveEvent {
  return {
    eventFormatVersion: 6,
    id: `evt_fixture_${String(sequence).padStart(6, '0')}`,
    monthIndex: 2,
    sequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'nation_monthly',
    commandExecutionId: 'cmd_fixture',
    type,
    payload,
  } as unknown as M6ArchiveEvent;
}

function fixtureEvents(state: M6WorldState): M6ArchiveEvent[] {
  const controlled = state.politics.controlledCharacterId!;
  const nation = 'nation_000001';
  const settlement = 'shinobi-m3:settlement-s1';
  const institution = 'institution_000001';
  const knowledge = 'shinobi-m6:knowledge-05';
  const war = 'war_000001';
  const project = 'project_000001';
  const clan = 'shinobi-m3:clan-s1-s3';
  const payloads: Array<[string, Record<string, unknown>]> = [
    ['world_upgraded', {
      sourceWorldId: 'world_source0001', sourceEngineVersion: '0.7.0', sourceSchemaVersion: 7,
      sourceArchiveFloorSequence: 1, sourceLegacyEventsUnavailable: 0, sourceHistoryDigest: 'a'.repeat(64),
      targetEngineVersion: '0.8.0', targetSchemaVersion: 8, targetOrigin: 'new',
      targetContentVersion: 'shinobi-m6@1.0.0', targetContentHash: `sha256:${'b'.repeat(64)}`, migrationId: 'c'.repeat(64),
    }],
    ['institution_founded', {
      institutionId: institution, blueprintId: 'shinobi-m6:blueprint-granary', settlementId: settlement,
      founderCharacterId: controlled, trigger: 'player', cost: { food: 10, materials: 0 },
    }],
    ['institution_role_changed', {
      institutionId: institution, slotId: 'steward', previousHolderId: null, holderId: controlled, reason: 'assigned',
    }],
    ['institution_status_changed', {
      institutionId: institution, from: 'active', to: 'declining', reason: 'upkeep_unpaid',
    }],
    ['village_founded', {
      settlementId: 'shinobi-m6:settlement-v1', parentSettlementId: settlement, provinceId: 'shinobi-m3:province-p4',
      governorCharacterId: controlled, officeId: 'shinobi-m6:office-authority-v1', nationId: nation,
      migrants: 200, transferred: { currency: 12, food: 12 }, trigger: 'player',
    }],
    ['nation_formed', { nationId: nation, capitalSettlementId: settlement, rulingClanId: clan, memberSettlementIds: [settlement], reason: 'initial' }],
    ['nation_dissolved', { nationId: nation, reason: 'annexed' }],
    ['settlement_nation_changed', { settlementId: settlement, fromNationId: null, toNationId: nation, reason: 'founding' }],
    ['nation_ruler_changed', { nationId: nation, previousRulerId: null, rulerId: controlled }],
    ['research_started', { projectId: project, institutionId: institution, knowledgeId: knowledge, scholarIds: [controlled], trigger: 'player' }],
    ['research_cancelled', { projectId: project, reason: 'stalled' }],
    ['knowledge_invented', { knowledgeId: knowledge, origin: 'research', inventorId: controlled, projectId: project, carrierIds: [controlled] }],
    ['knowledge_transmitted', { knowledgeId: knowledge, learnerId: controlled, teacherId: null, via: 'academy' }],
    ['knowledge_lost', { knowledgeId: knowledge, reason: 'carriers_dead' }],
    ['war_declared', { warId: war, aggressorNationId: nation, defenderNationId: 'nation_000002', reason: 'player' }],
    ['war_campaign_resolved', {
      warId: war, advantageNationId: nation, frontSettlementId: settlement, strengthA: 12, strengthD: 10,
      rollBP: 5000, casualtiesA: 3, casualtiesD: 30, scoreAfter: 1,
    }],
    ['war_supply_shortage', { warId: war, nationId: nation, foodShort: true, materialsShort: false }],
    ['war_ended', {
      warId: war, outcome: 'victory', winnerNationId: nation, transferredSettlementId: settlement,
      indemnityCurrency: 6, truceUntilMonthIndex: 25,
      cost: { foodA: 16, matsA: 4, foodD: 16, matsD: 4, casualtiesA: 3, casualtiesD: 30 },
    }],
  ];
  return payloads.map(([type, payload], index) => syntheticEvent(100_000 + index, type, payload));
}

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

describe('M6 civilization UI', () => {
  it('renders the five sections, world controls and character/history pages for a fresh world', async () => {
    const service = createService('m6-ui-fresh');
    const world = await service.create('m6-ui-fresh');
    const { root } = await mountWorld(clientFor(service), world);

    expect(byTestId(root, 'm6-view').textContent).toContain('文明');
    for (const [sectionId, heading] of [
      ['m6-nations', '国家'],
      ['m6-institutions', '制度'],
      ['m6-knowledge', '知识'],
      ['m6-wars', '战争'],
      ['m6-settlements', '定居点'],
      ['m6-character', '角色检查器'],
      ['m6-history', '历史记录'],
    ] as const) {
      expect(byTestId(root, sectionId).textContent, sectionId).toContain(heading);
    }

    const nationRows = allByTestId(root, 'm6-nation-row');
    expect(nationRows).toHaveLength(2);
    expect(nationRows[0]!.textContent).toContain('第一国');
    expect(nationRows[0]!.textContent).toContain(localizeM6Text('m6.nations.legitimacy', { value: 6000 }));
    expect(nationRows[0]!.textContent).toContain(localizeM6Text('m6.nations.ruler', { name: '第1席位持有者' }));
    expect(nationRows[0]!.textContent).toContain(localizeM6Text('m6.nations.capital', { settlement: '第1聚落' }));
    expect(nationRows[0]!.textContent).toContain(localizeM6Text('m6.nations.peace'));
    expect(nationRows[1]!.textContent).toContain('第二国');

    expect(allByTestId(root, 'm6-knowledge-row')).toHaveLength(12);
    const knowledgeRows = allByTestId(root, 'm6-knowledge-row');
    expect(knowledgeRows[0]!.textContent).toContain(localizeM6Text('knowledge.m6.crop-rotation'));
    expect(knowledgeRows[0]!.textContent).toContain(localizeM6Text('m6.knowledge.statusKnown'));
    expect(knowledgeRows[4]!.textContent).toContain(localizeM6Text('knowledge.m6.irrigation'));
    expect(knowledgeRows[4]!.textContent).toContain(localizeM6Text('m6.knowledge.statusUnknown'));

    expect(byTestId(root, 'm6-wars').textContent).toContain(localizeM6Text('m6.wars.empty'));
    expect(allByTestId(root, 'm6-settlement-row')).toHaveLength(6);
    expect(allByTestId(root, 'm6-settlement-row')[0]!.textContent).toContain('人口：1000');
    expect(allByTestId(root, 'm6-institution-settlement')).toHaveLength(6);

    const s1 = settlementBlock(root, 'shinobi-m3:settlement-s1');
    expect(byTestId(s1, 'm6-institution-found').disabled).toBe(false);
    const s2 = settlementBlock(root, 'shinobi-m3:settlement-s2');
    expect(byTestId(s2, 'm6-institution-found').disabled).toBe(true);
    expect(byTestId(s2, 'm6-institution-reason').textContent).toBe(localizeM6Text('m6.reason.officePermission'));
    expect(byTestId(s1, 'm6-institution-found').type).toBe('button');

    expect(byTestId(root, 'm6-research-start').disabled).toBe(true);
    expect(byTestId(root, 'm6-research-reason').textContent.length).toBeGreaterThan(0);

    expect(byTestId(root, 'm6-character-name').textContent).toContain('第1席位持有者');
    expect(byTestId(root, 'm6-character-roles').textContent).toBe(localizeM6Text('m6.character.roles', { roles: localizeM6Text('m6.character.none') }));
    expect(byTestId(root, 'm6-character-carrier').textContent).toBe(localizeM6Text('m6.character.carrier', { value: localizeM6Text('m6.text.no') }));
    expect(byTestId(root, 'm6-character-ruler').textContent)
      .toBe(localizeM6Text('m6.character.ruler', { value: localizeM6Text('m6.character.rulerYes', { nation: localizeM6NationName('nation_000001') }) }));

    expect(byTestId(root, 'm6-history-table-label').textContent).toBe(byTestId(root, 'm6-history-scroll').getAttribute('aria-label'));
    expect(rawIdFree(root.textContent)).toBe(true);
    expect(root.textContent).not.toContain('shinobi-m3:settlement-s1');
  });

  it('shows a zh-CN reason for every disabled action in the DOM and links it with aria-describedby', async () => {
    const state = cloneWorld('m6-ui-disabled');
    state.politics.controlledCharacterId = actorWithoutOffice(state) as M6WorldState['politics']['controlledCharacterId'];
    state.civics.wars.push({
      warId: 'war_000001',
      aggressorNationId: 'nation_000001',
      defenderNationId: 'nation_000002',
      declaredMonthIndex: 0,
      score: 0,
      cost: { foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 },
      vacantMonthsA: 0,
      vacantMonthsD: 0,
    });
    const { root } = await mountWorld(staticClient(state), state);

    const disabledCases: Array<[FakeElement, string]> = [];
    const s1 = settlementBlock(root, 'shinobi-m3:settlement-s1');
    disabledCases.push([byTestId(s1, 'm6-institution-found'), localizeM6Text('m6.reason.officePermission')]);
    disabledCases.push([byTestId(root, 'm6-research-start'), localizeM6Text('m6.reason.noAcademy')]);
    disabledCases.push([byTestId(root, 'm6-war-declare'), localizeM6Text('m6.reason.notNationRuler')]);
    disabledCases.push([byTestId(root, 'm6-village-found'), localizeM6Text('m6.reason.officePermission')]);
    disabledCases.push([byTestId(byTestId(root, 'm6-war-row'), 'm6-war-peace'), localizeM6Text('m6.reason.notNationRuler')]);

    for (const [button, expectedReason] of disabledCases) {
      expect(button.disabled).toBe(true);
      expect(button.type).toBe('button');
      const describedBy = button.getAttribute('aria-describedby');
      expect(describedBy).toBeTruthy();
      const reason = byIdAttribute(root, describedBy!);
      expect(reason, `reason target for ${describedBy ?? ''}`).not.toBeNull();
      expect(reason!.textContent).toBe(expectedReason);
      expect(/[\u3400-\u9fff]/.test(reason!.textContent)).toBe(true);
    }
    expect(byTestId(root, 'm6-village-reason').textContent).toBe(localizeM6Text('m6.reason.officePermission'));
    expect(byTestId(root, 'm6-war-declare-reason').textContent).toBe(localizeM6Text('m6.reason.notNationRuler'));
    expect(byTestId(root, 'm6-war-declare-reason').textContent).not.toContain('NOT_NATION_RULER');
  });

  it('computes institution availability reasons for permission, lock, duplicate, cap and stock', () => {
    const fresh = viewDataFor(cloneWorld('m6-ui-inst-avail'));
    expect(m6FoundInstitutionAvailability(fresh, 'shinobi-m3:settlement-s1', 'shinobi-m6:blueprint-granary').enabled).toBe(true);
    expect(m6FoundInstitutionAvailability(fresh, 'shinobi-m3:settlement-s2', 'shinobi-m6:blueprint-granary').reason)
      .toBe(localizeM6Text('m6.reason.officePermission'));

    const lockedState = cloneWorld('m6-ui-inst-locked');
    const k03 = lockedState.civics.knowledge.find((entry) => entry.knowledgeId === 'shinobi-m6:knowledge-03')!;
    k03.status = 'unknown';
    expect(m6FoundInstitutionAvailability(viewDataFor(lockedState), 'shinobi-m3:settlement-s1', 'shinobi-m6:blueprint-archive').reason)
      .toBe(localizeM6Text('m6.reason.blueprintLocked'));

    const existsState = cloneWorld('m6-ui-inst-exists');
    existsState.civics.institutions.push({
      institutionId: 'institution_000001',
      blueprintId: 'shinobi-m6:blueprint-granary',
      settlementId: 'shinobi-m3:settlement-s1',
      status: 'active',
      foundedMonthIndex: 0,
      roles: { steward: null },
      unpaidMonths: 0,
      vacantMonths: 0,
      decliningMonths: 0,
    });
    expect(m6FoundInstitutionAvailability(viewDataFor(existsState), 'shinobi-m3:settlement-s1', 'shinobi-m6:blueprint-granary').reason)
      .toBe(localizeM6Text('m6.reason.institutionExists'));

    const capState = cloneWorld('m6-ui-inst-cap');
    capState.civics.institutions = Array.from({ length: 30 }, (_, index) => ({
      institutionId: `institution_${String(index + 1).padStart(6, '0')}`,
      blueprintId: index % 2 === 0 ? 'shinobi-m6:blueprint-granary' : 'shinobi-m6:blueprint-workshop',
      settlementId: 'shinobi-m3:settlement-s2',
      status: 'active',
      foundedMonthIndex: 0,
      roles: { steward: null },
      unpaidMonths: 0,
      vacantMonths: 0,
      decliningMonths: 0,
    }));
    expect(m6FoundInstitutionAvailability(viewDataFor(capState), 'shinobi-m3:settlement-s1', 'shinobi-m6:blueprint-granary').reason)
      .toBe(localizeM6Text('m6.reason.institutionCap'));

    const poorState = cloneWorld('m6-ui-inst-poor');
    const food = poorState.economy.accounts.find((account) =>
      account.kind === 'settlement' && account.settlementId === 'shinobi-m3:settlement-s1'
      && account.resourceId === 'shinobi-m3:resource-food')!;
    food.balance = 0;
    expect(m6FoundInstitutionAvailability(viewDataFor(poorState), 'shinobi-m3:settlement-s1', 'shinobi-m6:blueprint-granary').reason)
      .toBe(localizeM6Text('m6.reason.insufficientStock'));

    const noActorState = cloneWorld('m6-ui-inst-no-actor');
    noActorState.politics.controlledCharacterId = null;
    for (const availability of [
      m6FoundInstitutionAvailability(viewDataFor(noActorState), 'shinobi-m3:settlement-s1', 'shinobi-m6:blueprint-granary'),
      m6StartResearchAvailability(viewDataFor(noActorState), 'institution_000001', 'shinobi-m6:knowledge-05'),
      m6DeclareWarAvailability(viewDataFor(noActorState), 'nation_000002'),
      m6ProposePeaceAvailability(viewDataFor(noActorState), 'war_000001'),
      m6FoundVillageAvailability(viewDataFor(noActorState), 'shinobi-m3:settlement-s1', 'shinobi-m3:province-p4', 'x'),
    ]) {
      expect(availability.enabled).toBe(false);
      expect(availability.reason).toBe(localizeM6Text('m6.reason.noActor'));
    }
  });

  it('computes research availability reasons for academy, scholar, prerequisites, busy slot and stock', () => {
    const fresh = viewDataFor(cloneWorld('m6-ui-research-fresh'));
    expect(m6ActiveAcademies(fresh)).toHaveLength(0);
    expect(m6ResearchableKnowledge(fresh).map((entry) => entry.knowledgeId)).toContain('shinobi-m6:knowledge-05');
    expect(m6StartResearchAvailability(fresh, 'institution_000001', 'shinobi-m6:knowledge-05').reason)
      .toBe(localizeM6Text('m6.reason.noAcademy'));

    const academyState = addAcademy(cloneWorld('m6-ui-academy'));
    const academyView = viewDataFor(academyState);
    expect(m6ActiveAcademies(academyView)).toHaveLength(1);
    expect(m6StartResearchAvailability(academyView, 'institution_000001', 'shinobi-m6:knowledge-05').enabled).toBe(true);

    const wrongScholar = cloneWorld('m6-ui-research-scholar');
    wrongScholar.civics.institutions.push({
      ...addAcademy(cloneWorld('m6-ui-research-scholar-base')).civics.institutions[0]!,
      roles: { 'scholar-1': actorWithoutOffice(wrongScholar), 'scholar-2': null },
    });
    expect(m6StartResearchAvailability(viewDataFor(wrongScholar), 'institution_000001', 'shinobi-m6:knowledge-05').reason)
      .toBe(localizeM6Text('m6.reason.scholarOnly'));

    const lowSkill = addAcademy(cloneWorld('m6-ui-research-skill'));
    const controlledLow = lowSkill.characters.find((character) => character.characterId === lowSkill.politics.controlledCharacterId)!;
    controlledLow.skills = { ninjutsu: { xp: 0 }, taijutsu: { xp: 10 }, genjutsu: { xp: 10 } };
    expect(m6StartResearchAvailability(viewDataFor(lowSkill), 'institution_000001', 'shinobi-m6:knowledge-05').reason)
      .toBe(localizeM6Text('m6.reason.skillTooLow', { min: 60 }));

    const highSkill = addAcademy(cloneWorld('m6-ui-research-high'));
    const controlledHigh = highSkill.characters.find((character) => character.characterId === highSkill.politics.controlledCharacterId)!;
    controlledHigh.skills = { ninjutsu: { xp: 30 }, taijutsu: { xp: 30 }, genjutsu: { xp: 10 } };
    expect(m6StartResearchAvailability(viewDataFor(highSkill), 'institution_000001', 'shinobi-m6:knowledge-01').reason)
      .toBe(localizeM6Text('m6.reason.knowledgeKnown'));

    const prereqState = structuredClone(highSkill);
    const k01 = prereqState.civics.knowledge.find((entry) => entry.knowledgeId === 'shinobi-m6:knowledge-01')!;
    k01.status = 'unknown';
    expect(m6StartResearchAvailability(viewDataFor(prereqState), 'institution_000001', 'shinobi-m6:knowledge-05').reason)
      .toBe(localizeM6Text('m6.reason.prerequisites'));

    const busyState = structuredClone(highSkill);
    busyState.civics.research.push({
      projectId: 'project_000001', institutionId: 'institution_000001', knowledgeId: 'shinobi-m6:knowledge-05',
      startedMonthIndex: 0, points: 0, stalledMonths: 0, overshootMonths: 0,
    });
    expect(m6StartResearchAvailability(viewDataFor(busyState), 'institution_000001', 'shinobi-m6:knowledge-05').reason)
      .toBe(localizeM6Text('m6.reason.researchSlotBusy'));

    const poorState = structuredClone(highSkill);
    for (const account of poorState.economy.accounts) {
      if (account.kind === 'settlement' && account.settlementId === 'shinobi-m3:settlement-s1'
        && account.resourceId === 'shinobi-m3:resource-materials') account.balance = 0;
    }
    expect(m6StartResearchAvailability(viewDataFor(poorState), 'institution_000001', 'shinobi-m6:knowledge-05').reason)
      .toBe(localizeM6Text('m6.reason.insufficientStock'));

    expect(m6StartResearchAvailability(viewDataFor(highSkill), 'institution_999999', 'shinobi-m6:knowledge-05').reason)
      .toBe(localizeM6Text('m6.reason.noAcademy'));
  });

  it('computes war availability reasons for ruler, target, war state, truce, adjacency and stock', () => {
    const fresh = viewDataFor(cloneWorld('m6-ui-war'));
    expect(m6DeclareWarAvailability(fresh, 'nation_000002').enabled).toBe(true);
    expect(m6DeclareWarAvailability(fresh, 'nation_000001').reason).toBe(localizeM6Text('m6.reason.invalidTarget'));

    const nonRulerState = cloneWorld('m6-ui-war-nonruler');
    nonRulerState.politics.controlledCharacterId = actorWithoutOffice(nonRulerState) as M6WorldState['politics']['controlledCharacterId'];
    expect(m6DeclareWarAvailability(viewDataFor(nonRulerState), 'nation_000002').reason).toBe(localizeM6Text('m6.reason.notNationRuler'));

    const atWarState = cloneWorld('m6-ui-war-atwar');
    atWarState.civics.wars.push({
      warId: 'war_000001', aggressorNationId: 'nation_000001', defenderNationId: 'nation_000002',
      declaredMonthIndex: 0, score: 0,
      cost: { foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 },
      vacantMonthsA: 0, vacantMonthsD: 0,
    });
    expect(m6DeclareWarAvailability(viewDataFor(atWarState), 'nation_000002').reason).toBe(localizeM6Text('m6.reason.nationAtWar'));

    const truceState = cloneWorld('m6-ui-war-truce');
    truceState.civics.truces.push({ nationIdLow: 'nation_000001', nationIdHigh: 'nation_000002', untilMonthIndex: 12 });
    expect(m6DeclareWarAvailability(viewDataFor(truceState), 'nation_000002').reason).toBe(localizeM6Text('m6.reason.warTruceActive'));

    const distantState = cloneWorld('m6-ui-war-distant');
    const nation2 = distantState.civics.nations.find((nation) => nation.nationId === 'nation_000002')!;
    nation2.memberSettlementIds = ['shinobi-m3:settlement-s6'];
    const nation1 = distantState.civics.nations.find((nation) => nation.nationId === 'nation_000001')!;
    nation1.memberSettlementIds = ['shinobi-m3:settlement-s2'];
    expect(m6DeclareWarAvailability(viewDataFor(distantState), 'nation_000002').reason).toBe(localizeM6Text('m6.reason.nationsNotAdjacent'));

    const poorState = cloneWorld('m6-ui-war-poor');
    for (const account of poorState.economy.accounts) {
      if (account.kind === 'settlement' && account.settlementId === 'shinobi-m3:settlement-s1'
        && account.resourceId === 'shinobi-m3:resource-food') account.balance = 3;
    }
    expect(m6DeclareWarAvailability(viewDataFor(poorState), 'nation_000002').reason).toBe(localizeM6Text('m6.reason.insufficientStock'));

    expect(m6ProposePeaceAvailability(fresh, 'war_000001').reason).toBe(localizeM6Text('m6.reason.warNotFound'));
    expect(m6ProposePeaceAvailability(viewDataFor(atWarState), 'war_000001').enabled).toBe(true);
    const nonRulerWar = cloneWorld('m6-ui-war-peace-nonruler');
    nonRulerWar.civics.wars.push(structuredClone(atWarState.civics.wars[0]!));
    nonRulerWar.politics.controlledCharacterId = actorWithoutOffice(nonRulerWar) as M6WorldState['politics']['controlledCharacterId'];
    expect(m6ProposePeaceAvailability(viewDataFor(nonRulerWar), 'war_000001').reason).toBe(localizeM6Text('m6.reason.notNationRuler'));
  });

  it('computes village founding availability reasons and eligible governors', () => {
    const fresh = viewDataFor(cloneWorld('m6-ui-village'));
    expect(m6AdjacentProvinces('shinobi-m1:location-hidden-leaf')).toContain('shinobi-m3:province-p4');
    expect(m6FoundVillageAvailability(fresh, 'shinobi-m3:settlement-s2', 'shinobi-m3:province-p4', 'x').reason)
      .toBe(localizeM6Text('m6.reason.officePermission'));
    expect(m6FoundVillageAvailability(fresh, 'shinobi-m3:settlement-s1', 'shinobi-m1:location-hidden-leaf', 'x').reason)
      .toBe(localizeM6Text('m6.reason.foundingSiteInvalid'));
    expect(m6FoundVillageAvailability(fresh, 'shinobi-m3:settlement-s1', 'shinobi-m3:province-p5', 'x').reason)
      .toBe(localizeM6Text('m6.reason.notAtProvince'));

    const state = cloneWorld('m6-ui-village-enable');
    const actor = state.politics.controlledCharacterId!;
    const s2Office = state.politics.offices.find((office) => office.settlementId === 'shinobi-m3:settlement-s2')!;
    s2Office.holderId = actor;
    const governor = m6EligibleGovernors(viewDataFor(state), 'shinobi-m3:settlement-s2', 'shinobi-m1:location-hidden-leaf')[0]!;
    expect(governor).toBeTruthy();
    const enabledView = viewDataFor(state);
    expect(m6FoundVillageAvailability(enabledView, 'shinobi-m3:settlement-s2', 'shinobi-m1:location-hidden-leaf', governor).enabled).toBe(true);
    expect(m6FoundVillageAvailability(enabledView, 'shinobi-m3:settlement-s2', 'shinobi-m1:location-hidden-leaf', actor).reason)
      .toBe(localizeM6Text('m6.reason.noEligibleGovernor'));

    const siteState = structuredClone(state);
    const siteActor = siteState.characters.find((character) => character.characterId === actor)!;
    siteActor.locationId = 'shinobi-m3:province-p5';
    expect(m6FoundVillageAvailability(viewDataFor(siteState), 'shinobi-m3:settlement-s2', 'shinobi-m3:province-p5', governor).reason)
      .toBe(localizeM6Text('m6.reason.foundingSiteInvalid'));

    const provinceCap = structuredClone(state);
    provinceCap.economy.settlements.push({ settlementId: 'shinobi-m6:settlement-v1', provinceId: 'shinobi-m1:location-hidden-leaf', population: 200 });
    expect(m6FoundVillageAvailability(viewDataFor(provinceCap), 'shinobi-m3:settlement-s2', 'shinobi-m1:location-hidden-leaf', governor).reason)
      .toBe(localizeM6Text('m6.reason.provinceCap'));

    const cooldown = structuredClone(state);
    cooldown.civics.parentCooldowns.push({ settlementId: 'shinobi-m3:settlement-s2', untilMonthIndex: 12 });
    expect(m6FoundVillageAvailability(viewDataFor(cooldown), 'shinobi-m3:settlement-s2', 'shinobi-m1:location-hidden-leaf', governor).reason)
      .toBe(localizeM6Text('m6.reason.foundingCooldown'));

    const spawn = structuredClone(state);
    const parentRow = spawn.economy.settlements.find((settlement) => settlement.settlementId === 'shinobi-m3:settlement-s2')!;
    spawn.economy.settlements = spawn.economy.settlements.map((settlement) =>
      settlement.settlementId === parentRow.settlementId ? { ...settlement, population: 500 } : settlement);
    expect(m6FoundVillageAvailability(viewDataFor(spawn), 'shinobi-m3:settlement-s2', 'shinobi-m1:location-hidden-leaf', governor).reason)
      .toBe(localizeM6Text('m6.reason.foundingPopulationTooLow'));

    const poor = structuredClone(state);
    for (const account of poor.economy.accounts) {
      if (account.kind === 'settlement' && account.settlementId === 'shinobi-m3:settlement-s2'
        && account.resourceId === 'shinobi-m3:resource-currency') account.balance = 0;
    }
    expect(m6FoundVillageAvailability(viewDataFor(poor), 'shinobi-m3:settlement-s2', 'shinobi-m1:location-hidden-leaf', governor).reason)
      .toBe(localizeM6Text('m6.reason.insufficientStock'));

    const cap = structuredClone(state);
    cap.civics.villages = Array.from({ length: 4 }, (_, index) => ({
      settlementId: `shinobi-m6:settlement-v${index + 1}`,
      serial: index + 1,
      parentSettlementId: 'shinobi-m3:settlement-s1',
      provinceId: 'shinobi-m3:province-p7',
      officeId: `shinobi-m6:office-authority-v${index + 1}`,
      governorCharacterId: null,
      foundedMonthIndex: 0,
    }));
    expect(m6FoundVillageAvailability(viewDataFor(cap), 'shinobi-m3:settlement-s2', 'shinobi-m1:location-hidden-leaf', governor).reason)
      .toBe(localizeM6Text('m6.reason.settlementCap'));
  });

  it('inspects a character for institution roles, knowledge carriers and nation rulership', () => {
    const state = cloneWorld('m6-ui-character');
    const controlled = state.politics.controlledCharacterId!;
    const fresh = viewDataFor(state);
    const freshInspection = m6CharacterInspector(fresh, controlled);
    expect(freshInspection.roleCount).toBe(0);
    expect(freshInspection.isCarrier).toBe(false);
    expect(freshInspection.isRuler).toBe(true);
    expect(freshInspection.ruler).toBe(localizeM6Text('m6.character.rulerYes', { nation: localizeM6NationName('nation_000001') }));
    expect(freshInspection.carrier).toBe(localizeM6Text('m6.text.no'));

    const staged = cloneWorld('m6-ui-character-staged');
    const actor = staged.politics.controlledCharacterId!;
    staged.civics.institutions.push({
      institutionId: 'institution_000001',
      blueprintId: 'shinobi-m6:blueprint-granary',
      settlementId: 'shinobi-m3:settlement-s1',
      status: 'active',
      foundedMonthIndex: 0,
      roles: { steward: actor },
      unpaidMonths: 0, vacantMonths: 0, decliningMonths: 0,
    });
    const known = staged.civics.knowledge.find((entry) => entry.knowledgeId === 'shinobi-m6:knowledge-01')!;
    known.carrierIds = [actor];
    const inspection = m6CharacterInspector(viewDataFor(staged), actor);
    expect(inspection.roleCount).toBe(1);
    expect(inspection.roles).toContain(localizeM6Text('blueprint.m6.granary'));
    expect(inspection.roles).toContain(localizeM6Text('role.m6.steward'));
    expect(inspection.isCarrier).toBe(true);
    expect(inspection.carrier).toContain(localizeM6Text('m6.text.yes'));
    expect(inspection.carrier).toContain(localizeM6Text('knowledge.m6.crop-rotation'));
  });

  it('renders a disabled reason for the research button when an academy exists but the actor is not a scholar', async () => {
    const state = addAcademy(cloneWorld('m6-ui-academy'));
    const { root } = await mountWorld(staticClient(state), state);
    expect(allByTestId(root, 'm6-institution-row')).toHaveLength(1);
    expect(byTestId(root, 'm6-institution-row').textContent).toContain(localizeM6Text('blueprint.m6.academy'));
    expect(byTestId(root, 'm6-research-start').disabled).toBe(false);

    const staged = addAcademy(cloneWorld('m6-ui-research-ui-scholar'));
    staged.civics.institutions[0] = {
      ...staged.civics.institutions[0]!,
      roles: { 'scholar-1': actorWithoutOffice(staged), 'scholar-2': null },
    };
    const second = await mountWorld(staticClient(staged), staged);
    expect(byTestId(second.root, 'm6-research-start').disabled).toBe(true);
    expect(byTestId(second.root, 'm6-research-reason').textContent).toBe(localizeM6Text('m6.reason.scholarOnly'));
  });

  it('issues real commands through the client, refreshes the view, and completes the war/peace and institution UI path', async () => {
    const service = createService('m6-ui-actions');
    const world = await service.create('m6-ui-actions');
    const { root } = await mountWorld(clientFor(service), world);

    const s1 = settlementBlock(root, 'shinobi-m3:settlement-s1');
    click(byTestId(s1, 'm6-institution-found'));
    await waitFor(() => {
      const rows = allByTestId(root, 'm6-institution-row');
      return rows.length === 1 && rows[0]!.dataset.blueprintId === 'shinobi-m6:blueprint-granary';
    }, 'institution row after founding');
    expect(byTestId(root, 'm6-institution-row').textContent).toContain(localizeM6Text('blueprint.m6.granary'));
    expect(byTestId(root, 'm6-institution-row').textContent).toContain(localizeM6Text('m6.institutions.statusActive'));
    expect(byTestId(root, 'm6-status').textContent).toContain(localizeM6Text('m6.status.commandApplied'));
    expect((await service.query({ kind: 'list_institutions' }) as { value: readonly { blueprintId: string; settlementId: string }[] }).value)
      .toMatchObject([{ blueprintId: 'shinobi-m6:blueprint-granary', settlementId: 'shinobi-m3:settlement-s1' }]);

    const declare = byTestId(root, 'm6-war-declare');
    expect(declare.disabled).toBe(false);
    click(declare);
    await waitFor(() => maybeTestId(root, 'm6-war-row') !== null, 'war row after declare');
    expect(byTestId(root, 'm6-war-line').textContent).toContain('第一国');
    expect(byTestId(root, 'm6-war-line').textContent).toContain('第二国');
    expect(byTestId(root, 'm6-war-cost-monthly').textContent).toBe(localizeM6Text('m6.wars.costMonthly'));
    expect(byTestId(root, 'm6-war-cost-total').textContent).toContain(localizeM6Text('m6.wars.costTotal', { food: 0, materials: 0, casualties: 0 }));
    expect(byTestId(root, 'm6-war-score').textContent).toBe(localizeM6Text('m6.wars.score', { score: 0 }));

    const peace = byTestId(byTestId(root, 'm6-war-row'), 'm6-war-peace');
    expect(peace.disabled).toBe(false);
    click(peace);
    await waitFor(() => maybeTestId(root, 'm6-war-row') === null, 'war row removed after peace');
    expect(byTestId(root, 'm6-nation-row').textContent).toContain(localizeM6Text('m6.nations.truce', { month: 12 }));
    expect(byTestId(root, 'm6-status').textContent).toContain(localizeM6Text('m6.status.commandApplied'));
    expect((await service.query({ kind: 'list_wars' }) as { value: readonly unknown[] }).value).toHaveLength(0);

    click(byTestId(root, 'm6-advance'));
    await waitFor(() => byTestId(root, 'm6-world-summary').textContent.includes('第 1 月'), 'month 1 after advance');
    expect(byTestId(root, 'm6-advance-progress').textContent).toContain(localizeM6Text('m6.status.advanceApplied', { months: 1 }));
  });

  it('renders all 18 M6 event types on the history page in zh-CN without raw identifiers', async () => {
    const state = cloneWorld('m6-ui-history');
    const events = fixtureEvents(state);
    state.events = [...state.events, ...events];
    const { root } = await mountWorld(staticClient(state), state);

    const history = byTestId(root, 'm6-history');
    const naming = m6EventNamingFor(state);
    for (const event of events) {
      const summary = m6EventSummary(event, naming);
      expect(summary.length).toBeGreaterThan(0);
      expect(history.textContent, event.type).toContain(summary);
    }
    const rows = allByTestId(root, 'm6-history-row');
    expect(rows.length).toBeGreaterThanOrEqual(18);
    for (const event of events) {
      expect(rows.some((row) => row.dataset.type === event.type), event.type).toBe(true);
    }
    expect(rawIdFree(history.textContent)).toBe(true);
    expect(history.textContent).not.toContain('shinobi-m6:');
    expect(history.textContent).not.toContain('world_');
    expect(history.textContent).not.toContain('evt_');
  });

  it('builds strict M6 commands and ids deterministically', () => {
    const state = cloneWorld('m6-ui-commands');
    const actorId = state.politics.controlledCharacterId!;
    const revision = state.revision;
    expect(m6CommandId(state.worldId, revision, 'found_institution', 1))
      .toBe(m6CommandId(state.worldId, revision, 'found_institution', 1));
    expect(m6CommandId(state.worldId, revision, 'found_institution', 1))
      .not.toBe(m6CommandId(state.worldId, revision, 'found_institution', 2));

    const institution = buildM6FoundInstitutionCommand({
      commandId: m6CommandId(state.worldId, revision, 'found_institution', 1),
      actorId, expectedRevision: revision, settlementId: 'shinobi-m3:settlement-s1', blueprintId: 'shinobi-m6:blueprint-granary',
    });
    expect(institution.kind).toBe('found_institution');
    const research = buildM6StartResearchCommand({
      commandId: m6CommandId(state.worldId, revision, 'start_research', 2),
      actorId, expectedRevision: revision, institutionId: 'institution_000001', knowledgeId: 'shinobi-m6:knowledge-05',
    });
    expect(research.kind).toBe('start_research');
    const war = buildM6DeclareWarCommand({
      commandId: m6CommandId(state.worldId, revision, 'declare_war', 3),
      actorId, expectedRevision: revision, targetNationId: 'nation_000002',
    });
    expect(war.kind).toBe('declare_war');
    const peace = buildM6ProposePeaceCommand({
      commandId: m6CommandId(state.worldId, revision, 'propose_peace', 4),
      actorId, expectedRevision: revision, warId: 'war_000001',
    });
    expect(peace.kind).toBe('propose_peace');
    const village = buildM6FoundVillageCommand({
      commandId: m6CommandId(state.worldId, revision, 'found_village', 5),
      actorId, expectedRevision: revision,
      parentSettlementId: 'shinobi-m3:settlement-s1', provinceId: 'shinobi-m3:province-p4', governorCharacterId: actorWithoutOffice(state),
    });
    expect(village.kind).toBe('found_village');
    const advance = buildM6AdvanceCommand({
      commandId: m6CommandId(state.worldId, revision, 'advance', 6),
      actorId, expectedRevision: revision, months: 1,
    });
    expect(advance.kind).toBe('advance');
  });

  it('names characters without leaking stable IDs and disambiguates duplicate template names', () => {
    const state = cloneWorld('m6-ui-names');
    const first = state.characters[0]!;
    const name = m6CharacterDisplayName(state, first.characterId);
    expect(name.length).toBeGreaterThan(0);
    expect(name).not.toContain(first.characterId);
    expect(m6CharacterDisplayName(state, null)).toBe(localizeM6Text('m6.text.none'));
    expect(m6CharacterDisplayName(state, 'missing')).toBe(localizeM6Text('m6.character.unknown'));
    expect(localizeM6SettlementId('shinobi-m6:settlement-v2')).toBe('第 2 新村');
  });

  it('[M7-U2] notifies onWorldActivated with the actual imported world id after view data installs', async () => {
    const state = cloneWorld('m6-ui-import-base');
    const imported = cloneWorld('m6-ui-import-target');
    imported.revision = state.revision + 7;
    const { client, queryKinds } = importClient(state, imported);
    let queryCountAtCallback = -1;
    let worldIdAtCallback = '';
    const onWorldActivated = vi.fn((worldId: string) => {
      queryCountAtCallback = queryKinds.length;
      worldIdAtCallback = worldId;
    });
    const { root } = await mountWorld(client, state, onWorldActivated);
    const queriesBefore = queryKinds.length;
    expect(imported.worldId).not.toBe(state.worldId);

    const importFile = byTestId(root, 'm6-import-file');
    importFile.files = [{ text: async () => '{"portable":true}' }];
    importFile.dispatch('change');
    await waitFor(() => onWorldActivated.mock.calls.length === 1, 'import activation callback');

    expect(worldIdAtCallback).toBe(imported.worldId);
    expect(queryCountAtCallback).toBe(queriesBefore + 6);
    expect(byTestId(root, 'm6-status').dataset.tone).toBe('good');
    expect(byTestId(root, 'm6-status').textContent).toBe(localizeM6Text('m6.status.imported', { revision: imported.revision }));
    expect(byTestId(root, 'm6-world-summary').textContent).toContain(`修订版 ${imported.revision}`);
  });

  it('[M7-U2] keeps the previous world when import fails, activation fails or the file selection is cancelled', async () => {
    const state = cloneWorld('m6-ui-import-fail-base');

    const importFailure = new Error('archive rejected');
    const failedImport = importClient(state, cloneWorld('m6-ui-import-fail-target'), { importFailure });
    const importCallback = vi.fn();
    const failedImportMount = await mountWorld(failedImport.client, state, importCallback);
    const failedImportFile = byTestId(failedImportMount.root, 'm6-import-file');
    failedImportFile.files = [{ text: async () => '{"portable":true}' }];
    failedImportFile.dispatch('change');
    await waitFor(
      () => byTestId(failedImportMount.root, 'm6-status').dataset.tone === 'bad',
      'import failure status',
    );
    expect(importCallback).not.toHaveBeenCalled();
    expect(byTestId(failedImportMount.root, 'm6-status').textContent).toBe(localizeM6Text('m6.status.importFailed', { message: importFailure.message }));
    expect(byTestId(failedImportMount.root, 'm6-world-summary').textContent).toContain(`修订版 ${state.revision}`);

    const activationFailure = new Error('view data unavailable');
    const failedActivation = importClient(state, cloneWorld('m6-ui-import-activation-target'), { activationFailure });
    const activationCallback = vi.fn();
    const failedActivationMount = await mountWorld(failedActivation.client, state, activationCallback);
    const failedActivationFile = byTestId(failedActivationMount.root, 'm6-import-file');
    failedActivationFile.files = [{ text: async () => '{"portable":true}' }];
    failedActivationFile.dispatch('change');
    await waitFor(
      () => byTestId(failedActivationMount.root, 'm6-status').dataset.tone === 'bad',
      'activation failure status',
    );
    expect(activationCallback).not.toHaveBeenCalled();
    expect(byTestId(failedActivationMount.root, 'm6-status').textContent).toBe(localizeM6Text('m6.status.importFailed', { message: activationFailure.message }));
    expect(byTestId(failedActivationMount.root, 'm6-world-summary').textContent).toContain(`修订版 ${state.revision}`);

    const cancelled = importClient(state, cloneWorld('m6-ui-import-cancel-target'));
    const cancelCallback = vi.fn();
    const cancelledMount = await mountWorld(cancelled.client, state, cancelCallback);
    const cancelledFile = byTestId(cancelledMount.root, 'm6-import-file');
    cancelledFile.files = [];
    cancelledFile.dispatch('change');
    await Promise.resolve();
    await Promise.resolve();
    expect(cancelCallback).not.toHaveBeenCalled();
    expect(byTestId(cancelledMount.root, 'm6-status').textContent).toBe(localizeM6Text('m6.status.ready'));
  });

  it('[M7-U2] shows a recoverable warning when the shell could not remember the opened import', async () => {
    const state = cloneWorld('m6-ui-import-remember-base');
    const imported = cloneWorld('m6-ui-import-remember-target');
    imported.revision = state.revision + 3;
    const { client } = importClient(state, imported);
    const onWorldActivated = vi.fn((_worldId: string) => {
      throw new Error(localizeM6Text('m6.entry.worldUnremembered'));
    });
    const { root } = await mountWorld(client, state, onWorldActivated);
    const importFile = byTestId(root, 'm6-import-file');
    importFile.files = [{ text: async () => '{"portable":true}' }];
    importFile.dispatch('change');
    await waitFor(
      () => byTestId(root, 'm6-status').dataset.tone === 'warn',
      'unremembered warning status',
    );
    expect(onWorldActivated).toHaveBeenCalledWith(imported.worldId);
    expect(byTestId(root, 'm6-status').textContent).toBe(localizeM6Text('m6.status.importedUnremembered', {
      revision: imported.revision,
      worldId: imported.worldId,
      message: localizeM6Text('m6.entry.worldUnremembered'),
    }));
    expect(byTestId(root, 'm6-status').textContent).not.toContain('导入 M6 世界失败');
    expect(byTestId(root, 'm6-world-summary').textContent).toContain(`修订版 ${imported.revision}`);
  });
});
