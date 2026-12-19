import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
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
import type { M6WorldState } from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { M5_PROVINCE_IDS } from '../../src/simulation/core/m5Types';
import type {
  M6EngineQueryResult,
  M6NonAdvanceCommand,
} from '../../src/workers/m6Protocol';
import { M6EngineService } from '../../src/workers/m6EngineService';
import {
  m6ActiveAcademies,
  m6EligibleGovernors,
  m6FoundVillageAvailability,
  m6ResearchableKnowledge,
  m6StartResearchAvailability,
  type M6ClientPort,
  type M6ViewData,
} from '../../src/app/m6App';
import {
  localizeM6ProvinceId,
  localizeM6Text,
} from '../../src/app/m6Localization';
import { mountM6Playtest } from '../../src/app/m6View';

/* ------------------------------------------------------------------------- */
/* Minimal DOM                                                               */
/* ------------------------------------------------------------------------- */

type FakeListener = (event: {
  readonly type: string;
  readonly target: FakeElement;
  defaultPrevented: boolean;
  preventDefault(): void;
}) => void;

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

  dispatch(type: string): void {
    const event = {
      type,
      target: this as unknown as FakeElement,
      defaultPrevented: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
    };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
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
  href = '';
  download = '';
  files: Array<{ text(): Promise<string> }> = [];
  selected = false;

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

async function waitForState<T>(
  probe: () => Promise<T | null | undefined | false>,
  label: string,
  timeoutMs = 20_000,
): Promise<T> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const value = await probe();
    if (value !== null && value !== undefined && value !== false) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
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

function rawIdFree(text: string): boolean {
  return !/shinobi-m\d:|world_|evt_|nation_\d|institution_\d|war_\d|project_\d/.test(text);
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
): Promise<{ root: FakeElement; dispose: () => void }> {
  const doc = installDocument();
  const root = doc.createElement('div');
  const dispose = mountM6Playtest(root as unknown as HTMLElement, client, state, () => undefined);
  await waitFor(() => maybeTestId(root, 'm6-status')?.textContent?.includes('就绪') === true, 'ready status');
  return { root, dispose };
}

function cloneWorld(seed: string): M6WorldState {
  return structuredClone(createM6World({ seed }));
}

function controlledActor(state: M6WorldState): M6WorldState['characters'][number] {
  const actorId = state.politics.controlledCharacterId;
  if (actorId === null) throw new Error('Missing controlled character');
  const actor = state.characters.find((character) => character.characterId === actorId);
  if (!actor) throw new Error('Controlled character not found');
  return actor;
}

function skillXpSum(state: M6WorldState): number {
  const actor = controlledActor(state);
  const skills = actor.skills as unknown as Record<string, { readonly xp?: number } | undefined>;
  return ['taijutsu', 'ninjutsu', 'genjutsu']
    .reduce((total, skillId) => total + (skills[skillId]?.xp ?? 0), 0);
}

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

describe('M6 civilization actions (travel, training, save/export/import)', () => {
  it('renders the actions block with travel/training/world controls, zh-CN options and aria-describedby', async () => {
    const service = createService('m6-actions-render');
    const world = await service.create('m6-actions-render');
    const { root } = await mountWorld(clientFor(service), world);

    const actions = byTestId(root, 'm6-actions');
    expect(actions.textContent).toContain(localizeM6Text('m6.actions.heading'));
    expect(rawIdFree(actions.textContent)).toBe(true);

    const destination = byTestId(actions, 'm6-travel-destination');
    expect(destination.tagName).toBe('SELECT');
    expect(destination.options.map((option) => option.value)).toEqual([...M5_PROVINCE_IDS]);
    for (const option of destination.options) {
      expect(option.textContent).toBe(localizeM6ProvinceId(option.value));
      expect(/[\u3400-\u9fff]/.test(option.textContent)).toBe(true);
      expect(option.textContent).not.toContain('shinobi-m');
    }
    expect(destination.value).not.toBe(controlledActor(world).locationId);

    const travel = byTestId(actions, 'm6-travel');
    expect(travel.tagName).toBe('BUTTON');
    expect(travel.type).toBe('button');
    expect(travel.disabled).toBe(false);
    const travelReason = byTestId(actions, 'm6-travel-reason');
    expect(byIdAttribute(actions, travel.getAttribute('aria-describedby') ?? '')).toBe(travelReason);

    const trainSkill = byTestId(actions, 'm6-train-skill');
    expect(trainSkill.tagName).toBe('SELECT');
    expect(trainSkill.options.map((option) => option.value)).toEqual(['taijutsu', 'ninjutsu', 'genjutsu']);
    for (const option of trainSkill.options) {
      expect(/[\u3400-\u9fff]/.test(option.textContent)).toBe(true);
      expect(option.textContent).not.toMatch(/[a-z]/);
    }
    const train = byTestId(actions, 'm6-train');
    expect(train.tagName).toBe('BUTTON');
    expect(train.type).toBe('button');
    expect(train.disabled).toBe(false);
    expect(byIdAttribute(actions, train.getAttribute('aria-describedby') ?? '')).toBe(byTestId(actions, 'm6-train-reason'));

    const worldActionReason = byTestId(actions, 'm6-world-action-reason');
    for (const testId of ['m6-save', 'm6-export', 'm6-import']) {
      const button = byTestId(actions, testId);
      expect(button.tagName, testId).toBe('BUTTON');
      expect(button.type, testId).toBe('button');
      expect(button.disabled, testId).toBe(false);
      expect(byIdAttribute(actions, button.getAttribute('aria-describedby') ?? ''), testId).toBe(worldActionReason);
    }

    const fileInput = byTestId(actions, 'm6-import-file');
    expect(fileInput.tagName).toBe('INPUT');
    expect(fileInput.type).toBe('file');
    expect(fileInput.accept).toBe('application/json,.json');
    expect(fileInput.className).toContain('m6-visually-hidden');
    expect(fileInput.hidden).toBe(false);

    const exportOutput = byTestId(actions, 'm6-export-output');
    expect(exportOutput.textContent).toBe('');
  });

  it('travels through the real engine, updates the location and lifts the village location block', { timeout: 120_000 }, async () => {
    const service = createService('m6-actions-travel');
    const world = await service.create('m6-actions-travel');
    const { root } = await mountWorld(clientFor(service), world);

    const destination = byTestId(root, 'm6-travel-destination');
    destination.value = 'shinobi-m1:location-river-crossing';
    destination.dispatch('change');
    expect(byTestId(root, 'm6-travel').disabled).toBe(false);
    click(byTestId(root, 'm6-travel'));
    await waitFor(() => byTestId(root, 'm6-status').textContent?.includes(localizeM6Text('m6.status.commandApplied')) === true
      && byTestId(root, 'm6-train').disabled === true
      && byTestId(root, 'm6-train-reason').textContent === localizeM6Text('m6.reason.actorBusy'), 'travel applied and actor busy');

    let loaded = await service.load(world.worldId);
    let actor = controlledActor(loaded);
    let guard = 0;
    while (actor.locationId !== 'shinobi-m1:location-river-crossing' && guard < 12) {
      const monthBefore = loaded.clock.monthIndex;
      const advanceMonths = byTestId(root, 'm6-advance-months');
      advanceMonths.value = '1';
      advanceMonths.dispatch('change');
      click(byTestId(root, 'm6-advance'));
      loaded = await waitForState(async () => {
        const next = await service.load(world.worldId);
        return next.clock.monthIndex > monthBefore ? next : null;
      }, 'travel month advanced');
      await waitFor(() => byTestId(root, 'm6-world-summary').textContent
        === localizeM6Text('m6.world.summary', { month: loaded.clock.monthIndex, revision: loaded.revision }), 'travel month rendered');
      actor = controlledActor(loaded);
      guard += 1;
    }
    expect(actor.locationId).toBe('shinobi-m1:location-river-crossing');

    const view = viewDataFor(loaded);
    const governor = m6EligibleGovernors(view, 'shinobi-m3:settlement-s1', 'shinobi-m1:location-river-crossing')[0];
    expect(governor).toBeTruthy();
    const availability = m6FoundVillageAvailability(view, 'shinobi-m3:settlement-s1', 'shinobi-m1:location-river-crossing', governor ?? null);
    expect(availability.reason).not.toBe(localizeM6Text('m6.reason.notAtProvince'));
    expect(availability.reason).not.toBe(localizeM6Text('m6.reason.foundingSiteInvalid'));
    expect(availability.enabled).toBe(true);
    await waitFor(() => byTestId(root, 'm6-village-found').disabled === false, 'village founding enabled after arrival');
    expect(byTestId(root, 'm6-village-reason').textContent).not.toBe(localizeM6Text('m6.reason.notAtProvince'));
  });

  it('trains through the real engine, grows skill XP and unlocks research at 60 scholar skill XP', { timeout: 120_000 }, async () => {
    const service = createService('m6-actions-train');
    const world = await service.create('m6-actions-train');
    const { root } = await mountWorld(clientFor(service), world);
    const controlledId = world.politics.controlledCharacterId!;

    const skillSelect = byTestId(root, 'm6-train-skill');
    skillSelect.value = 'taijutsu';
    skillSelect.dispatch('change');
    expect(byTestId(root, 'm6-train').disabled).toBe(false);

    let loaded = await service.load(world.worldId);
    let guard = 0;
    while (skillXpSum(loaded) < 60 && guard < 12) {
      const actor = loaded.characters.find((character) => character.characterId === controlledId)!;
      if (actor.activeActivityId === null) {
        await waitFor(() => byTestId(root, 'm6-train').disabled === false, 'train enabled');
        click(byTestId(root, 'm6-train'));
        await waitFor(() => byTestId(root, 'm6-train').disabled === true
          && byTestId(root, 'm6-train-reason').textContent === localizeM6Text('m6.reason.actorBusy'), 'training applied');
      }
      const monthBefore = loaded.clock.monthIndex;
      const advanceMonths = byTestId(root, 'm6-advance-months');
      advanceMonths.value = '1';
      advanceMonths.dispatch('change');
      click(byTestId(root, 'm6-advance'));
      loaded = await waitForState(async () => {
        const next = await service.load(world.worldId);
        return next.clock.monthIndex > monthBefore ? next : null;
      }, 'training month advanced');
      await waitFor(() => byTestId(root, 'm6-world-summary').textContent
        === localizeM6Text('m6.world.summary', { month: loaded.clock.monthIndex, revision: loaded.revision }), 'training month rendered');
      guard += 1;
      if (guard === 1) expect(skillXpSum(loaded)).toBeGreaterThan(0);
    }
    expect(skillXpSum(loaded)).toBeGreaterThanOrEqual(60);

    const withAcademy = structuredClone(loaded);
    const academyId = 'institution_000099';
    withAcademy.civics.institutions.push({
      institutionId: academyId,
      blueprintId: 'shinobi-m6:blueprint-academy',
      settlementId: 'shinobi-m3:settlement-s1',
      status: 'active',
      foundedMonthIndex: 0,
      roles: { 'scholar-1': controlledId, 'scholar-2': null },
      unpaidMonths: 0,
      vacantMonths: 0,
      decliningMonths: 0,
    });
    const academyView = viewDataFor(withAcademy);
    expect(m6ActiveAcademies(academyView).some((academy) => academy.institutionId === academyId)).toBe(true);
    const researchable = m6ResearchableKnowledge(academyView)
      .filter((entry) => !academyView.research.some((project) => project.knowledgeId === entry.knowledgeId));
    expect(researchable.length).toBeGreaterThan(0);
    const research = m6StartResearchAvailability(academyView, academyId, researchable[0]!.knowledgeId);
    expect(research.enabled).toBe(true);
    expect(research.reason).toBe('');
  });

  it('saves, exports and imports a real portable archive from the UI and localizes import failures', { timeout: 120_000 }, async () => {
    const service = createService('m6-actions-portable');
    const world = await service.create('m6-actions-portable');
    const { root } = await mountWorld(clientFor(service), world);

    click(byTestId(root, 'm6-save'));
    await waitFor(() => byTestId(root, 'm6-status').textContent?.includes('已保存') === true, 'save status');
    expect(byTestId(root, 'm6-status').dataset.tone).toBe('good');

    click(byTestId(root, 'm6-export'));
    await waitFor(() => byTestId(root, 'm6-export-output').textContent.length > 0, 'export output');
    const exportText = byTestId(root, 'm6-export-output').textContent;
    const bytes = new TextEncoder().encode(exportText).byteLength;
    expect(byTestId(root, 'm6-status').textContent).toBe(localizeM6Text('m6.status.exported', { bytes }));
    expect(byTestId(root, 'm6-status').dataset.tone).toBe('good');
    const parsed = JSON.parse(exportText) as { state: { worldId: string } };
    expect(parsed.state.worldId).toBe(world.worldId);

    const fileInput = byTestId(root, 'm6-import-file');
    fileInput.files = [{ text: async () => exportText }];
    fileInput.dispatch('change');
    await waitFor(() => byTestId(root, 'm6-status').textContent?.includes('已导入 M6 世界') === true, 'import status');
    expect(byTestId(root, 'm6-status').dataset.tone).toBe('good');
    const loaded = await service.load(world.worldId);
    expect(loaded.worldId).toBe(world.worldId);

    fileInput.files = [{ text: async () => 'not a portable archive' }];
    fileInput.dispatch('change');
    await waitFor(() => byTestId(root, 'm6-status').dataset.tone === 'bad'
      && /[\u3400-\u9fff]/.test(byTestId(root, 'm6-status').textContent), 'import failure status');
    expect(byTestId(root, 'm6-status').textContent).toContain(localizeM6Text('m6.workerError.IMPORT_INVALID_JSON'));
    expect(byTestId(root, 'm6-status').textContent).toContain('IMPORT_INVALID_JSON');
  });

  it('disables travel with a zh-CN already-at-destination reason and links it with aria-describedby', async () => {
    const state = cloneWorld('m6-actions-at-destination');
    const location = controlledActor(state).locationId;
    const { root } = await mountWorld(staticClient(state), state);
    const destination = byTestId(root, 'm6-travel-destination');
    destination.value = location;
    destination.dispatch('change');
    const travel = byTestId(root, 'm6-travel');
    expect(travel.disabled).toBe(true);
    const reason = byTestId(root, 'm6-travel-reason');
    expect(reason.textContent).toBe(localizeM6Text('m6.reason.alreadyAtDestination'));
    expect(/[\u3400-\u9fff]/.test(reason.textContent)).toBe(true);
    expect(byIdAttribute(root, travel.getAttribute('aria-describedby') ?? '')).toBe(reason);
  });

  it('keeps every province option but disables P7 with a zh-CN no-template reason and enables P2', async () => {
    const state = cloneWorld('m6-actions-p7-destination');
    const actor = controlledActor(state);
    actor.locationId = 'shinobi-m1:location-hidden-leaf';
    actor.activeActivityId = null;
    const { root } = await mountWorld(staticClient(state), state);
    const destination = byTestId(root, 'm6-travel-destination');
    expect(destination.options.map((option) => option.value)).toEqual([...M5_PROVINCE_IDS]);

    destination.value = 'shinobi-m3:province-p7';
    destination.dispatch('change');
    const travel = byTestId(root, 'm6-travel');
    expect(travel.disabled).toBe(true);
    const reason = byTestId(root, 'm6-travel-reason');
    expect(reason.textContent).toBe(localizeM6Text('m6.reason.noTravelGoalTemplate'));
    expect(/[\u3400-\u9fff]/.test(reason.textContent)).toBe(true);
    expect(byIdAttribute(root, travel.getAttribute('aria-describedby') ?? '')).toBe(reason);

    destination.value = 'shinobi-m1:location-river-crossing';
    destination.dispatch('change');
    expect(byTestId(root, 'm6-travel').disabled).toBe(false);
    expect(byTestId(root, 'm6-travel-reason').textContent).toBe('');
  });

  it('does not submit travel for a disabled destination and submits the enabled P2 command', async () => {
    const state = cloneWorld('m6-actions-p7-submit');
    const actor = controlledActor(state);
    actor.locationId = 'shinobi-m1:location-hidden-leaf';
    actor.activeActivityId = null;
    const commands: M6NonAdvanceCommand[] = [];
    const base = staticClient(state);
    const client: M6ClientPort = {
      ...base,
      command: async (command) => {
        commands.push(command);
        return await base.command(command);
      },
    };
    const { root } = await mountWorld(client, state);
    const destination = byTestId(root, 'm6-travel-destination');

    destination.value = 'shinobi-m3:province-p7';
    destination.dispatch('change');
    expect(byTestId(root, 'm6-travel').disabled).toBe(true);
    click(byTestId(root, 'm6-travel'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(commands).toHaveLength(0);

    destination.value = 'shinobi-m1:location-river-crossing';
    destination.dispatch('change');
    expect(byTestId(root, 'm6-travel').disabled).toBe(false);
    click(byTestId(root, 'm6-travel'));
    await waitFor(() => commands.length === 1, 'enabled travel command submitted');
    expect(commands[0]).toMatchObject({
      kind: 'start_free_travel',
      payload: { destinationProvinceId: 'shinobi-m1:location-river-crossing' },
    });
  });

  it('disables travel and training with a zh-CN actor-busy reason when the controlled actor has an activity', async () => {
    const state = cloneWorld('m6-actions-busy');
    controlledActor(state).activeActivityId = 'activity_000001';
    const { root } = await mountWorld(staticClient(state), state);

    const travel = byTestId(root, 'm6-travel');
    expect(travel.disabled).toBe(true);
    expect(byTestId(root, 'm6-travel-reason').textContent).toBe(localizeM6Text('m6.reason.actorBusy'));
    expect(byIdAttribute(root, travel.getAttribute('aria-describedby') ?? '')).toBe(byTestId(root, 'm6-travel-reason'));

    const train = byTestId(root, 'm6-train');
    expect(train.disabled).toBe(true);
    expect(byTestId(root, 'm6-train-reason').textContent).toBe(localizeM6Text('m6.reason.actorBusy'));
    expect(byIdAttribute(root, train.getAttribute('aria-describedby') ?? '')).toBe(byTestId(root, 'm6-train-reason'));
  });

  it('disables training with a zh-CN missing-skill reason when the actor lacks the selected skill', async () => {
    const state = cloneWorld('m6-actions-no-skill');
    const actor = controlledActor(state);
    const skills = actor.skills as unknown as Record<string, unknown>;
    delete skills.taijutsu;
    const { root } = await mountWorld(staticClient(state), state);
    const skillSelect = byTestId(root, 'm6-train-skill');
    skillSelect.value = 'taijutsu';
    skillSelect.dispatch('change');
    const train = byTestId(root, 'm6-train');
    expect(train.disabled).toBe(true);
    const reason = byTestId(root, 'm6-train-reason');
    expect(reason.textContent).toBe(localizeM6Text('m6.reason.noSkill'));
    expect(byIdAttribute(root, train.getAttribute('aria-describedby') ?? '')).toBe(reason);
  });

  it('disables cancel advance with a zh-CN reason when idle and enables it while an advance is running', async () => {
    const state = cloneWorld('m6-actions-cancel-idle');
    let releaseAdvance: () => void = () => undefined;
    const advanceGate = new Promise<void>((resolve) => {
      releaseAdvance = resolve;
    });
    const base = staticClient(state);
    const client: M6ClientPort = {
      ...base,
      advance: async (command) => {
        await advanceGate;
        return { status: 'applied', commandId: command.commandId, revision: state.revision, duplicate: false, events: [] };
      },
    };
    const { root } = await mountWorld(client, state);

    const cancel = byTestId(root, 'm6-cancel-advance');
    expect(cancel.disabled).toBe(true);
    const describedBy = cancel.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    const reason = byIdAttribute(root, describedBy!);
    expect(reason).not.toBeNull();
    expect(reason!.textContent).toBe(localizeM6Text('m6.reason.cancelNotRunning'));
    expect(/[\u3400-\u9fff]/.test(reason!.textContent)).toBe(true);

    click(byTestId(root, 'm6-advance'));
    await waitFor(() => byTestId(root, 'm6-cancel-advance').disabled === false, 'cancel enabled while advancing');
    expect(byIdAttribute(root, byTestId(root, 'm6-cancel-advance').getAttribute('aria-describedby') ?? '')!.textContent).toBe('');

    releaseAdvance();
    await waitFor(() => byTestId(root, 'm6-cancel-advance').disabled === true, 'cancel disabled after advance finishes');
    expect(byTestId(root, 'm6-cancel-advance-reason').textContent).toBe(localizeM6Text('m6.reason.cancelNotRunning'));
  });

  it('keeps cancel advance disabled with its zh-CN reason for every freshly mounted world (fast-check)', async () => {
    await fc.assert(fc.asyncProperty(fc.string({ maxLength: 24 }), async (seed) => {
      const state = createM6World({ seed: `m6-actions-cancel-prop-${seed}` });
      const { root, dispose } = await mountWorld(staticClient(state), state);
      try {
        const cancel = byTestId(root, 'm6-cancel-advance');
        expect(cancel.disabled).toBe(true);
        const describedBy = cancel.getAttribute('aria-describedby');
        expect(describedBy).toBeTruthy();
        const reason = byIdAttribute(root, describedBy!);
        expect(reason).not.toBeNull();
        expect(reason!.textContent).toBe(localizeM6Text('m6.reason.cancelNotRunning'));
        expect(/[\u3400-\u9fff]/.test(reason!.textContent)).toBe(true);
      } finally {
        dispose();
      }
    }), { numRuns: 8, seed: 20261218 });
  });

  it('disables save, export, import, travel and training with zh-CN reasons before a world is loaded', () => {
    const doc = installDocument();
    const root = doc.createElement('div');
    const initialState = cloneWorld('m6-actions-no-world');
    const pending = new Promise<never>(() => undefined);
    const client: M6ClientPort = {
      ...staticClient(initialState),
      load: async () => await pending,
      query: async () => await pending,
    };
    mountM6Playtest(root as unknown as HTMLElement, client, initialState, () => undefined);

    for (const testId of ['m6-save', 'm6-export', 'm6-import']) {
      const button = byTestId(root, testId);
      expect(button.disabled, testId).toBe(true);
      const reason = byIdAttribute(root, button.getAttribute('aria-describedby') ?? '');
      expect(reason, testId).toBe(byTestId(root, 'm6-world-action-reason'));
      expect(reason!.textContent, testId).toBe(localizeM6Text('m6.reason.noWorld'));
      expect(/[\u3400-\u9fff]/.test(reason!.textContent), testId).toBe(true);
    }
    for (const testId of ['m6-travel', 'm6-train']) {
      const button = byTestId(root, testId);
      expect(button.disabled, testId).toBe(true);
      const reason = byIdAttribute(root, button.getAttribute('aria-describedby') ?? '');
      expect(reason, testId).not.toBeNull();
      expect(reason!.textContent, testId).toBe(localizeM6Text('m6.reason.noActor'));
      expect(/[\u3400-\u9fff]/.test(reason!.textContent), testId).toBe(true);
    }
  });
});
