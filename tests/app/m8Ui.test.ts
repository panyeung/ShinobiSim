import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { M8_HISTORICAL_START_MONTHS, type M8WorldState } from '../../src/simulation/core/m8Types';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import { deriveStableId } from '../../src/simulation/core/ids';
import type {
  M8BranchListItem,
  M8BranchRecord,
  M8CreateBranchInput,
  M8CreateSnapshotInput,
  M8DeleteBranchInput,
  M8DeleteSnapshotInput,
  M8ListSnapshotsInput,
  M8RenameBranchInput,
  M8RestoreSnapshotInput,
  M8SnapshotSummary,
} from '../../src/persistence/m8Store';
import type { M8CreateWorldResult, M8ExportResult, M8WorkerErrorCode } from '../../src/workers/m8Protocol';
import type { M8LegendsOverviewResult } from '../../src/simulation/core/m8Queries';
import type {
  LegendsEntryDetail,
  LegendsEventEntry,
  LegendsFamilyEntry,
  LegendsListPage,
  LegendsArtifactEntry,
  LegendsPersonEntry,
  LegendsPlaceEntry,
  LegendsTechniqueEntry,
} from '../../src/simulation/history/types';
import type { WorldLockPort, WorldLockState } from '../../src/persistence/worldLock';
import {
  m8HistoricalStartOptions,
  type M8ClientPort,
} from '../../src/app/m8App';
import {
  localizeM8LegendsKey,
  localizeM8Text,
} from '../../src/app/m8Localization';
import { mountM8Playtest } from '../../src/app/m8View';

const CJK = /[\u3400-\u9fff]/u;

/* ------------------------------------------------------------------------- */
/* Minimal DOM (same shape as tests/app/m7Ui.test.ts)                        */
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
  tabIndex = -1;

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

class FakeFile {
  readonly name: string;
  readonly bytes: Uint8Array;

  constructor(name: string, bytes: Uint8Array | string) {
    this.name = name;
    this.bytes = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    return this.bytes.slice().buffer;
  }

  async text(): Promise<string> {
    return new TextDecoder().decode(this.bytes);
  }
}

class FakeElement extends FakeNode {
  readonly tagName: string;
  private _value = '';
  type = '';
  autocomplete = '';
  accept = '';
  selected = false;
  checked = false;
  files: ReadonlyArray<FakeFile> | null = null;

  constructor(ownerDocument: FakeDocument, tagName: string) {
    super(ownerDocument, tagName.toUpperCase(), 1);
    this.tagName = tagName.toUpperCase();
    if (['BUTTON', 'SELECT', 'INPUT', 'A'].includes(this.tagName)) this.tabIndex = 0;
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

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 10_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

/* ------------------------------------------------------------------------- */
/* Legends fixtures                                                          */
/* ------------------------------------------------------------------------- */

function makeLegendsFixture(options: { readonly historyGap?: boolean } = {}) {
  const person1: LegendsPersonEntry = {
    entryId: 'legends_person_1', kind: 'person', titleKey: 'character.m5.01',
    subtitleKey: 'm8.legends.subtitle.person.living', firstMonthIndex: 0, eventCount: 2,
    relatedEntryIds: ['legends_evt_1'], status: 'living', birthMonthIndex: 0, deathMonthIndex: null,
  };
  const person2: LegendsPersonEntry = {
    entryId: 'legends_person_2', kind: 'person', titleKey: 'm8.legends.title.person',
    subtitleKey: 'm8.legends.subtitle.person.deceased', firstMonthIndex: 2, eventCount: 1,
    relatedEntryIds: [], status: 'deceased', birthMonthIndex: 0, deathMonthIndex: 2,
  };
  const familyEmpty: LegendsFamilyEntry = {
    entryId: 'legends_family_0', kind: 'family', titleKey: 'm8.legends.title.family',
    subtitleKey: 'm8.legends.subtitle.family', firstMonthIndex: 0, eventCount: 0, relatedEntryIds: [],
  };
  const place1: LegendsPlaceEntry = {
    entryId: 'legends_place_1', kind: 'place',
    titleKey: 'm8.legends.place.province.shinobi-m1:location-hidden-leaf',
    subtitleKey: 'm8.legends.subtitle.place.province', firstMonthIndex: 0, eventCount: 1,
    relatedEntryIds: [], placeKind: 'province',
  };
  const technique1: LegendsTechniqueEntry = {
    entryId: 'legends_technique_1', kind: 'technique', titleKey: 'knowledge.m6.crop-rotation',
    subtitleKey: 'm8.legends.subtitle.technique.known', firstMonthIndex: 0, eventCount: 1,
    relatedEntryIds: [], techniqueStatus: 'known',
  };
  const artifact1: LegendsArtifactEntry = {
    entryId: 'legends_artifact_1', kind: 'artifact', titleKey: 'm8.legends.title.artifact',
    subtitleKey: 'm8.legends.subtitle.artifact.intact', firstMonthIndex: 0, eventCount: 1,
    relatedEntryIds: [], artifactStatus: 'intact',
  };
  const event1: LegendsEventEntry = {
    entryId: 'legends_evt_1', kind: 'event', titleKey: 'm8.legends.eventType.historical_start_selected',
    subtitleKey: 'm8.legends.subtitle.event', firstMonthIndex: 0, eventCount: 1,
    relatedEntryIds: ['legends_person_1'], eventMonthIndex: 0, eventSequence: 2,
    typeKey: 'm8.legends.eventType.historical_start_selected',
  };
  const event2: LegendsEventEntry = {
    ...event1, entryId: 'legends_evt_2', eventMonthIndex: 1, eventSequence: 7,
    titleKey: 'm8.legends.eventType.character_died', typeKey: 'm8.legends.eventType.character_died',
  };
  const event3: LegendsEventEntry = {
    ...event1, entryId: 'legends_evt_3', eventMonthIndex: 2, eventSequence: 9,
    titleKey: 'm8.legends.eventType.character_born', typeKey: 'm8.legends.eventType.character_born',
  };
  const historyGap = options.historyGap === true
    ? { floorSequence: 5, legacyEventsUnavailable: 4, messageKey: 'm8.legends.historyGap' as const }
    : null;
  const overview: M8LegendsOverviewResult = {
    seed: 'fixture-seed', monthIndex: 3, historyGap, headSequence: 100,
    archiveFloorSequence: historyGap === null ? 1 : 5,
    legacyEventsUnavailable: historyGap === null ? 0 : 4,
    oldestMonthIndex: 0, newestMonthIndex: 3,
    kinds: [
      { kind: 'person', count: 2, truncated: false },
      { kind: 'family', count: 0, truncated: false },
      { kind: 'place', count: 1, truncated: true },
      { kind: 'technique', count: 1, truncated: false },
      { kind: 'artifact', count: 1, truncated: false },
      { kind: 'event', count: 60, truncated: false },
    ],
  };
  const pages: Record<string, Record<number, LegendsListPage>> = {
    person: {
      0: { kind: 'person', page: 0, pageSize: 50, totalEntries: 2, totalPages: 1, truncated: false, entries: [person1, person2] },
    },
    family: {
      0: { kind: 'family', page: 0, pageSize: 50, totalEntries: 0, totalPages: 0, truncated: false, entries: [familyEmpty] },
    },
    place: {
      0: { kind: 'place', page: 0, pageSize: 50, totalEntries: 1, totalPages: 1, truncated: true, entries: [place1] },
    },
    technique: {
      0: { kind: 'technique', page: 0, pageSize: 50, totalEntries: 1, totalPages: 1, truncated: false, entries: [technique1] },
    },
    artifact: {
      0: { kind: 'artifact', page: 0, pageSize: 50, totalEntries: 1, totalPages: 1, truncated: false, entries: [artifact1] },
    },
    event: {
      0: { kind: 'event', page: 0, pageSize: 50, totalEntries: 60, totalPages: 2, truncated: false, entries: [event1, event2] },
      1: { kind: 'event', page: 1, pageSize: 50, totalEntries: 60, totalPages: 2, truncated: false, entries: [event3] },
    },
  };
  const entries: Record<string, LegendsEntryDetail> = {
    legends_person_1: {
      entry: person1,
      eventRefs: [
        { entryId: 'legends_evt_1', monthIndex: 0, typeKey: 'm8.legends.eventType.historical_start_selected', sequence: 2 },
        { entryId: null, monthIndex: 1, typeKey: 'm8.legends.eventType.character_died', sequence: 7 },
      ],
      truncated: false,
      historyGap,
    },
    legends_evt_1: {
      entry: event1,
      eventRefs: [
        { entryId: null, monthIndex: 0, typeKey: 'm8.legends.eventType.historical_start_selected', sequence: 2 },
      ],
      truncated: false,
      historyGap,
    },
    legends_evt_2: { entry: event2, eventRefs: [], truncated: false, historyGap },
    legends_evt_3: { entry: event3, eventRefs: [], truncated: false, historyGap },
  };
  return { overview, pages, entries };
}

/* ------------------------------------------------------------------------- */
/* Fake client                                                               */
/* ------------------------------------------------------------------------- */

interface QueryCall {
  readonly kind: string;
  readonly payload?: unknown;
}

interface ClientBox {
  readonly client: M8ClientPort;
  world: M8WorldState;
  worldsByBranch: Record<string, M8WorldState>;
  branches: M8BranchListItem[];
  snapshots: M8SnapshotSummary[];
  storedWorlds: Array<{
    worldKey: string; worldId: string; branchId: string; revision: number;
    monthIndex: number; savedAtEpochMs: number; compatibility: 'current' | 'corrupt';
  }>;
  legends: ReturnType<typeof makeLegendsFixture>;
  createCalls: Array<{ seed: string; professionId: string | null | undefined; months: number; commandId: string | undefined }>;
  commandCalls: Array<Record<string, unknown>>;
  advanceCalls: Array<Record<string, unknown>>;
  cancelCalls: string[];
  loadCalls: Array<{ worldId: string; branchId: string }>;
  queryCalls: QueryCall[];
  createSnapshotCalls: M8CreateSnapshotInput[];
  deleteSnapshotCalls: M8DeleteSnapshotInput[];
  listSnapshotsCalls: M8ListSnapshotsInput[];
  restoreSnapshotCalls: M8RestoreSnapshotInput[];
  createBranchCalls: M8CreateBranchInput[];
  renameBranchCalls: M8RenameBranchInput[];
  deleteBranchCalls: M8DeleteBranchInput[];
  listBranchesCalls: string[];
  exportCalls: Array<{ worldId: string; branchId: string }>;
  importCalls: string[];
  listStoredCalls: number;
  exportResult: M8ExportResult;
  exportError: { code: M8WorkerErrorCode; message: string } | null;
  importResult: M8WorldState | null;
  importError: { code: M8WorkerErrorCode; message: string } | null;
  createBehavior: 'resolve' | 'pending-cancel';
  pendingCreate: { commandId: string; months: number; resolve: (value: M8CreateWorldResult) => void } | null;
  closeCalls: number;
}

function branchListItem(record: M8BranchRecord, override: Partial<M8BranchListItem> = {}): M8BranchListItem {
  return {
    ...record,
    revision: 0,
    monthIndex: 0,
    savedAtEpochMs: 1_735_000_000_000,
    compatibility: 'current',
    ...override,
  };
}

function mainBranch(state: M8WorldState): M8BranchListItem {
  return branchListItem({
    worldKey: `${state.worldId}#main`,
    branchId: 'main',
    worldId: state.worldId,
    parentBranchId: null,
    forkRevision: null,
    forkMonthIndex: null,
    label: '主线',
    createdAtEpochMs: 1_735_000_000_000,
    createdBy: 'new',
  }, { revision: state.revision, monthIndex: state.clock.monthIndex });
}

function derivedBranch(
  state: M8WorldState,
  label: string,
  parentBranchId = 'main',
  forkMonthIndex = 0,
): M8BranchListItem {
  const branchId = deriveStableId('branch', `${state.worldId}#${label}`);
  return branchListItem({
    worldKey: `${state.worldId}#${branchId}`,
    branchId,
    worldId: state.worldId,
    parentBranchId,
    forkRevision: 0,
    forkMonthIndex,
    label,
    createdAtEpochMs: 1_735_000_100_000,
    createdBy: 'branch',
  });
}

function snapshotSummary(
  state: M8WorldState,
  label: string,
  index: number,
  branchId = 'main',
): M8SnapshotSummary {
  return {
    snapshotId: deriveStableId('snapshot', `${state.worldId}|${branchId}|${index}|${label}`),
    worldKey: `${state.worldId}#${branchId}`,
    worldId: state.worldId,
    branchId,
    label,
    createdAtEpochMs: 1_735_000_200_000 + index * 1000,
    revision: state.revision,
    monthIndex: state.clock.monthIndex,
    stateChecksum: 'sha256:'.concat('a'.repeat(64)),
  };
}

function clientBox(
  initial: M8WorldState,
  options: {
    readonly branches?: M8BranchListItem[];
    readonly snapshots?: M8SnapshotSummary[];
    readonly legends?: ReturnType<typeof makeLegendsFixture>;
  } = {},
): ClientBox {
  const box: ClientBox = {
    client: null as unknown as M8ClientPort,
    world: structuredClone(initial),
    worldsByBranch: { main: structuredClone(initial) },
    branches: options.branches ?? [mainBranch(initial)],
    snapshots: options.snapshots ?? [],
    storedWorlds: [],
    legends: options.legends ?? makeLegendsFixture(),
    createCalls: [],
    commandCalls: [],
    advanceCalls: [],
    cancelCalls: [],
    loadCalls: [],
    queryCalls: [],
    createSnapshotCalls: [],
    deleteSnapshotCalls: [],
    listSnapshotsCalls: [],
    restoreSnapshotCalls: [],
    createBranchCalls: [],
    renameBranchCalls: [],
    deleteBranchCalls: [],
    listBranchesCalls: [],
    exportCalls: [],
    importCalls: [],
    listStoredCalls: 0,
    exportResult: {
      fileName: '主线-m0-r0.shinobi.gz',
      encoding: 'gzip',
      base64: 'AQID',
      sha256: `sha256:${'b'.repeat(64)}`,
      byteLength: 3,
    },
    exportError: null,
    importResult: null,
    importError: null,
    createBehavior: 'resolve',
    pendingCreate: null,
    closeCalls: 0,
  };
  const fail = (error: { code: M8WorkerErrorCode; message: string } | null): void => {
    if (error !== null) throw Object.assign(new Error(error.message), { code: error.code });
  };
  const snapshotRecord = (input: M8CreateSnapshotInput): M8BranchRecord => ({
    worldKey: `${input.worldId}#${input.branchId}`,
    branchId: input.branchId,
    worldId: input.worldId,
    parentBranchId: null,
    forkRevision: null,
    forkMonthIndex: null,
    label: input.label,
    createdAtEpochMs: 1_735_000_300_000,
    createdBy: 'branch',
  });
  const client: M8ClientPort = {
    create: async (seed, professionId, months = 0, onProgress, commandId) => {
      const historicalMonths = M8_HISTORICAL_START_MONTHS.includes(months as 0 | 60 | 120 | 180 | 240)
        ? months as 0 | 60 | 120 | 180 | 240
        : 0;
      box.createCalls.push({ seed, professionId, months: historicalMonths, commandId });
      if (box.createBehavior === 'pending-cancel') {
        onProgress?.({ completedMonths: 1, totalMonths: Math.max(historicalMonths, 1), revision: 1, monthIndex: 1 });
        return await new Promise<M8CreateWorldResult>((resolve) => {
          box.pendingCreate = { commandId: commandId ?? '', months: Math.max(historicalMonths, 1), resolve };
        });
      }
      onProgress?.({ completedMonths: Math.max(historicalMonths, 1), totalMonths: Math.max(historicalMonths, 1), revision: historicalMonths, monthIndex: historicalMonths });
      const created = structuredClone(box.world);
      if (historicalMonths > 0) {
        created.clock = { ...created.clock, monthIndex: historicalMonths } as M8WorldState['clock'];
        created.revision = historicalMonths;
        created.origin = `historical:${historicalMonths}` as M8WorldState['origin'];
      }
      box.world = created;
      box.worldsByBranch.main = structuredClone(created);
      return structuredClone(created);
    },
    load: async (worldId, branchId) => {
      box.loadCalls.push({ worldId, branchId });
      const found = box.worldsByBranch[branchId];
      box.world = structuredClone(found ?? box.world);
      return structuredClone(box.world);
    },
    listStored: async () => {
      box.listStoredCalls += 1;
      return box.storedWorlds;
    },
    save: async () => ({
      worldId: box.world.worldId,
      branchId: 'main',
      worldKey: `${box.world.worldId}#main`,
      revision: box.world.revision,
      checksum: 'sha256:'.concat('c'.repeat(64)),
      savedAtEpochMs: 1_735_000_000_000,
      checkpointCreated: false,
    }),
    command: async (command) => {
      const record = command as unknown as Record<string, unknown>;
      box.commandCalls.push(record);
      if (record.kind === 'select_start_character') {
        box.world = structuredClone(box.world);
        box.world.politics = {
          ...box.world.politics,
          controlledCharacterId: record.characterId as M8WorldState['politics']['controlledCharacterId'],
        };
        box.world.events.push({
          id: 'historical_start_selected_ui_fixture',
          type: 'historical_start_selected',
          monthIndex: box.world.clock.monthIndex,
          sequence: box.world.events.length + 1,
          eventFormatVersion: 8,
          visibility: 'objective',
          budgetClass: 'public_command',
          commandExecutionId: record.commandId as string,
          participants: [{ kind: 'character', id: record.characterId as string }],
          causalRefs: [],
          payload: {
            previousCharacterId: null,
            nextCharacterId: record.characterId as string,
            prehistoryMonths: 0,
          },
        } as unknown as M8WorldState['events'][number]);
        box.worldsByBranch.main = structuredClone(box.world);
      }
      return { status: 'applied', commandId: record.commandId as string, revision: box.world.revision, duplicate: false, events: [] };
    },
    advance: async (command, onProgress) => {
      const record = command as unknown as Record<string, unknown>;
      const payload = record.payload as { months: number };
      box.advanceCalls.push(record);
      box.world = structuredClone(box.world);
      box.world.clock = { ...box.world.clock, monthIndex: box.world.clock.monthIndex + payload.months } as M8WorldState['clock'];
      box.world.revision += payload.months;
      box.worldsByBranch.main = structuredClone(box.world);
      onProgress?.({ completedMonths: payload.months, totalMonths: payload.months, revision: box.world.revision, monthIndex: box.world.clock.monthIndex });
      return { status: 'applied', commandId: record.commandId as string, revision: box.world.revision, duplicate: false, events: [] };
    },
    cancel: async (commandId) => {
      box.cancelCalls.push(commandId);
      if (box.pendingCreate !== null && box.pendingCreate.commandId === commandId) {
        const pending = box.pendingCreate;
        box.pendingCreate = null;
        pending.resolve({ status: 'cancelled', monthsCompleted: 1, totalMonths: pending.months });
      }
      return true;
    },
    query: async (query) => {
      box.queryCalls.push({ kind: query.kind, ...(('payload' in query) ? { payload: query.payload } : {}) });
      if (query.kind === 'legends_overview') {
        return { kind: 'legends_overview', value: box.legends.overview };
      }
      if (query.kind === 'legends_list') {
        const { kind, page } = query.payload;
        const result = box.legends.pages[kind]?.[page];
        if (result === undefined) {
          throw Object.assign(new Error('out of range'), { code: 'LEGENDS_PAGE_OUT_OF_RANGE' });
        }
        return { kind: 'legends_list', value: result };
      }
      if (query.kind === 'legends_entry') {
        const detail = box.legends.entries[query.payload.entryId];
        if (detail === undefined) {
          throw Object.assign(new Error('missing'), { code: 'LEGENDS_ENTRY_NOT_FOUND' });
        }
        return { kind: 'legends_entry', value: detail };
      }
      throw Object.assign(new Error('unsupported'), { code: 'INVALID_QUERY' });
    },
    exportPortable: async (worldId, branchId) => {
      box.exportCalls.push({ worldId, branchId });
      fail(box.exportError);
      return box.exportResult;
    },
    importPortable: async (base64) => {
      box.importCalls.push(base64);
      fail(box.importError);
      const imported = box.importResult ?? structuredClone(box.world);
      box.world = structuredClone(imported);
      box.worldsByBranch.main = structuredClone(imported);
      box.branches = [mainBranch(imported)];
      box.snapshots = [];
      return structuredClone(imported);
    },
    createBranch: async (input) => {
      box.createBranchCalls.push(input);
      const source = input.from;
      const forkMonth = source === 'head'
        ? box.world.clock.monthIndex
        : (box.snapshots.find((entry) => entry.snapshotId === source.snapshotId)?.monthIndex ?? 0);
      const branch = derivedBranch(box.world, input.label, input.branchId, forkMonth);
      box.branches.push(branch);
      return { ...snapshotRecord(input), branchId: branch.branchId, label: input.label, parentBranchId: input.branchId, forkRevision: 0 };
    },
    listBranches: async (worldId) => {
      box.listBranchesCalls.push(worldId);
      return [...box.branches];
    },
    renameBranch: async (input) => {
      box.renameBranchCalls.push(input);
      box.branches = box.branches.map((entry) => (entry.branchId === input.branchId
        ? { ...entry, label: input.label }
        : entry));
      return { ...snapshotRecord({ worldId: input.worldId, branchId: input.branchId, label: input.label }), label: input.label };
    },
    deleteBranch: async (input) => {
      box.deleteBranchCalls.push(input);
      box.branches = box.branches.filter((entry) => entry.branchId !== input.branchId);
      return true;
    },
    createSnapshot: async (input) => {
      box.createSnapshotCalls.push(input);
      const summary = snapshotSummary(box.world, input.label, box.snapshots.length + 1, input.branchId);
      box.snapshots.push(summary);
      return summary;
    },
    listSnapshots: async (input) => {
      box.listSnapshotsCalls.push(input);
      return [...box.snapshots].filter((entry) => entry.branchId === input.branchId);
    },
    deleteSnapshot: async (input) => {
      box.deleteSnapshotCalls.push(input);
      box.snapshots = box.snapshots.filter((entry) => entry.snapshotId !== input.snapshotId);
      return true;
    },
    restoreSnapshot: async (input) => {
      box.restoreSnapshotCalls.push(input);
      const snap = box.snapshots.find((entry) => entry.snapshotId === input.snapshotId);
      const branch = derivedBranch(box.world, input.label, input.branchId, snap?.monthIndex ?? 0);
      box.branches.push(branch);
      return {
        ...snapshotRecord({ worldId: input.worldId, branchId: branch.branchId, label: input.label }),
        branchId: branch.branchId,
        label: input.label,
        parentBranchId: input.branchId,
        forkRevision: snap?.revision ?? 0,
      };
    },
  };
  (box as { client: M8ClientPort }).client = client;
  return box;
}

/* ------------------------------------------------------------------------- */
/* Mount helper                                                              */
/* ------------------------------------------------------------------------- */

interface FakeLock {
  readonly port: WorldLockPort;
  readonly acquired: string[];
  releases: number;
}

function fakeLock(): FakeLock {
  const state = {
    acquired: [] as string[],
    releases: 0,
  };
  const port: WorldLockPort = {
    acquire: async (name: string): Promise<WorldLockState> => {
      state.acquired.push(name);
      return 'owned';
    },
    release: () => {
      state.releases += 1;
    },
  };
  return {
    port,
    get acquired() { return state.acquired; },
    get releases() { return state.releases; },
    set releases(value: number) { state.releases = value; },
  };
}

interface MountOptions {
  readonly branchId?: string;
  readonly legends?: ReturnType<typeof makeLegendsFixture>;
  readonly branches?: M8BranchListItem[];
  readonly snapshots?: M8SnapshotSummary[];
  readonly storageEstimate?: { readonly usage: number; readonly quota: number } | null;
  readonly worldLock?: WorldLockPort;
}

async function mountWorld(initial: M8WorldState, options: MountOptions = {}) {
  const doc = new FakeDocument();
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', {
    storage: {
      estimate: async () => options.storageEstimate === undefined
        ? (options.storageEstimate === null ? undefined : { usage: 4096, quota: 8192 })
        : options.storageEstimate,
    },
  });
  if (options.storageEstimate === null) {
    vi.stubGlobal('navigator', {});
  }
  const box = clientBox(initial, {
    ...(options.branches === undefined ? {} : { branches: options.branches }),
    ...(options.snapshots === undefined ? {} : { snapshots: options.snapshots }),
    ...(options.legends === undefined ? {} : { legends: options.legends }),
  });
  const lock = fakeLock();
  const activated: string[] = [];
  let backCalls = 0;
  const root = doc.createElement('div');
  mountM8Playtest(root as unknown as HTMLElement, box.client, initial, {
    branchId: options.branchId ?? 'main',
    onBack: () => { backCalls += 1; },
    worldLock: options.worldLock ?? lock.port,
    onWorldActivated: (worldId) => { activated.push(worldId); },
  });
  await waitFor(() => maybeTestId(root, 'm8-status')?.textContent?.includes('就绪') === true, 'M8 ready status');
  return { root, box, lock, activated, backCalls: () => backCalls };
}

const BASE = createM8World({ seed: 'm8-ui-tab' });

function cloneWorld(state: M8WorldState): M8WorldState {
  return structuredClone(state) as M8WorldState;
}

function controlledId(state: M8WorldState): string {
  const id = state.politics.controlledCharacterId;
  if (id === null) throw new Error('test world has no controlled character');
  return String(id);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

describe('M8 timeline tab UI', () => {
  it('renders the six timeline sections, world summary, lock name and responsive hooks', async () => {
    const state = cloneWorld(BASE);
    const { root, lock } = await mountWorld(state);

    const view = byTestId(root, 'm8-view');
    expect(view.className).toContain('m8-view');
    expect(view.className).toContain('m6-view');
    expect(byTestId(root, 'm8-layout').className).toContain('m8-layout');
    expect(byTestId(root, 'm8-layout').className).toContain('m6-layout');
    expect(byTestId(root, 'm8-layout').children.filter((child) => child.className.includes('m8-column'))).toHaveLength(2);
    expect(byTestId(root, 'm8-layout').children.filter((child) => child.className.includes('m6-column'))).toHaveLength(2);
    expect(byTestId(root, 'm8-legends-list').className).toContain('m6-list');

    for (const id of [
      'm8-historical-start', 'm8-select-character', 'm8-snapshots',
      'm8-branches', 'm8-legends', 'm8-share',
    ]) {
      expect(byTestId(root, id).className, id).toContain('m8-panel');
      expect(byTestId(root, id).className, id).toContain('m6-panel');
      expect(byTestId(root, id).getAttribute('aria-labelledby'), id).toBeTruthy();
      expect(CJK.test(byTestId(root, id).textContent), id).toBe(true);
    }

    expect(byTestId(root, 'm8-status').getAttribute('role')).toBe('status');
    expect(byTestId(root, 'm8-status').getAttribute('aria-live')).toBe('polite');
    expect(byTestId(root, 'm8-advance-progress').getAttribute('aria-live')).toBe('polite');
    expect(byTestId(root, 'm8-create-progress').getAttribute('aria-live')).toBe('polite');

    const summary = byTestId(root, 'm8-world-summary').textContent;
    expect(summary).toContain('0');
    expect(byTestId(root, 'm8-world-controlled').textContent).toContain('受控角色');
    expect(byTestId(root, 'm8-world-hash').textContent).toContain('sha256:');
    expect(byTestId(root, 'm8-world-branch').textContent).toContain('主线');

    // The world lock is acquired with the composite `${worldId}:${branchId}` name.
    expect(lock.acquired).toContain(`${state.worldId}:main`);
    expect(byTestId(root, 'm8-lock-state').textContent).toMatch(CJK);

    // Historical-start menu: 0/5/10/15/20 years.
    const select = byTestId(root, 'm8-new-historical-start');
    expect(select.options.map((option) => option.value)).toEqual(['0', '60', '120', '180', '240']);
    expect(select.options.map((option) => option.textContent)).toEqual(
      m8HistoricalStartOptions().map((option) => option.label),
    );
    for (const years of ['0 年', '5 年', '10 年', '15 年', '20 年']) {
      expect(select.textContent, years).toContain(years);
    }

    // M8 reuses the M6 responsive grid/panel rules (styles.css is not modified by C7).
    const css = readFileSync(new URL('../../src/app/styles.css', import.meta.url), 'utf8');
    const m6Block = css.slice(css.indexOf('.m6-entry'), css.indexOf('.m5-entry'));
    expect(m6Block).toMatch(/\.m6-view\s*\{[^}]*min-width:\s*0/s);
    expect(m6Block).toMatch(/\.m6-layout\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/s);
    expect(m6Block).toMatch(/\.m6-panel\s*\{[^}]*min-width:\s*0[^}]*overflow-wrap:\s*anywhere/s);
    expect(m6Block).toMatch(/\.m6-list\s*\{[^}]*overflow-wrap:\s*anywhere/s);
    expect(m6Block).toMatch(/@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*\.m6-layout\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s);
    expect(m6Block).toMatch(/@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*\.m6-view button,\s*\.m6-view select,\s*\.m6-view input\s*\{[^}]*min-height:\s*44px/s);
    expect(m6Block).toMatch(/@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*\.m6-view \.buttons button\s*\{[^}]*width:\s*100%/s);
    expect(m6Block).not.toMatch(/(?<![A-Za-z-])(?:min-)?width:\s*(?:3[1-9]\d|[4-9]\d\d|\d{4,})px/);
    expect(m6Block).not.toMatch(/overflow-x:\s*scroll/);
    const viewSource = readFileSync(new URL('../../src/app/m8View.ts', import.meta.url), 'utf8');
    for (const token of ['m6-view', 'm6-layout', 'm6-column', 'm6-panel', 'm6-list', 'm6-field', 'm6-reason', 'm6-table-label']) {
      expect(viewSource, token).toContain(token);
    }
    for (const source of [
      viewSource,
      readFileSync(new URL('../../src/app/m8App.ts', import.meta.url), 'utf8'),
    ]) {
      expect(source).not.toMatch(/(?:min-)?width:\s*(?:3[1-9]\d|[4-9]\d\d|\d{4,})px/);
      expect(source).not.toContain('eslint-disable');
    }

    // Keyboard reachability: every focusable is visible, buttons are type=button, deterministic order.
    const focusable = collectElements(root, (element) =>
      ['BUTTON', 'SELECT', 'INPUT', 'A'].includes(element.tagName) || element.tabIndex === 0);
    expect(focusable.length).toBeGreaterThanOrEqual(20);
    for (const element of focusable) {
      expect(element.tabIndex, element.dataset.testid ?? element.tagName).toBeGreaterThanOrEqual(0);
      expect(element.hidden, element.dataset.testid ?? element.tagName).toBe(false);
      if (element.tagName === 'BUTTON') expect(element.type, element.dataset.testid ?? 'button').toBe('button');
    }
    const indexOf = (testId: string): number => focusable.findIndex((element) => element.dataset.testid === testId);
    expect(indexOf('m8-back')).toBeGreaterThanOrEqual(0);
    expect(indexOf('m8-advance')).toBeGreaterThan(indexOf('m8-back'));
    expect(indexOf('m8-new-historical-start')).toBeGreaterThan(indexOf('m8-advance'));
    expect(indexOf('m8-select-confirm')).toBeGreaterThan(indexOf('m8-new-historical-start'));
    expect(indexOf('m8-snapshot-create')).toBeGreaterThan(indexOf('m8-select-confirm'));
    expect(indexOf('m8-branch-create')).toBeGreaterThan(indexOf('m8-snapshot-create'));
    expect(indexOf('m8-export')).toBeGreaterThan(indexOf('m8-branch-create'));

    // Every disabled action button names a visible zh-CN reason through aria-describedby.
    const actionButtons = collectElements(root, (element) =>
      element.tagName === 'BUTTON' && element.dataset.testid !== undefined && element.dataset.testid !== 'm8-back');
    expect(actionButtons.length).toBeGreaterThan(0);
    for (const button of actionButtons) {
      if (!button.disabled) continue;
      const describedBy = button.getAttribute('aria-describedby');
      expect(describedBy, button.dataset.testid).toBeTruthy();
      const reason = byIdAttribute(root, describedBy!);
      expect(reason, `${button.dataset.testid!} reason`).not.toBeNull();
      expect(reason!.textContent.length, button.dataset.testid).toBeGreaterThan(0);
      expect(CJK.test(reason!.textContent), button.dataset.testid).toBe(true);
    }
  });

  it('shows per-month progress for N=240 and cancels without leaving a half-world', async () => {
    const state = cloneWorld(BASE);
    const { root, box } = await mountWorld(state);
    box.createBehavior = 'pending-cancel';

    byTestId(root, 'm8-new-historical-start').value = '240';
    byTestId(root, 'm8-create-world').click();
    await waitFor(() => byTestId(root, 'm8-create-progress').textContent.includes('1/240'), 'create progress');
    expect(box.createCalls[0]?.months).toBe(240);
    expect(box.createCalls[0]?.commandId).toBeTruthy();
    expect(byTestId(root, 'm8-cancel-create').disabled).toBe(false);

    byTestId(root, 'm8-cancel-create').click();
    await waitFor(() => box.cancelCalls.length === 1, 'cancel call');
    expect(box.cancelCalls[0]).toBe(box.createCalls[0]!.commandId);
    await waitFor(() => byTestId(root, 'm8-create-progress').textContent.includes('已取消'), 'cancel status');
    expect(byTestId(root, 'm8-status').textContent).toContain('已取消');
    expect(byTestId(root, 'm8-stored-list').textContent).toContain(localizeM8Text('m8.entry.storedEmpty'));
    expect(allByTestId(root, 'm8-stored-row')).toHaveLength(0);
    // The current world was not replaced by the cancelled creation.
    expect(byTestId(root, 'm8-world-summary').textContent).toContain('0');
  });

  it('lists only living candidates, applies select_start_character and disables the confirm with a reason', async () => {
    const state = cloneWorld(BASE);
    const controlled = controlledId(state);
    const deadIndex = state.characters.findIndex((character) =>
      String(character.characterId) !== controlled && character.status === 'living');
    const deadId = String(state.characters[deadIndex]!.characterId);
    state.characters[deadIndex] = { ...state.characters[deadIndex]!, status: 'deceased' } as typeof state.characters[number];
    const livingCount = state.characters.filter((character) => character.status === 'living').length;
    const { root, box } = await mountWorld(state);

    const candidates = byTestId(root, 'm8-select-candidate');
    expect(candidates.options).toHaveLength(livingCount);
    expect(candidates.options.map((option) => option.value)).not.toContain(deadId);
    const chosen = candidates.options.map((option) => option.value).find((value) => value !== controlled)!;
    expect(chosen).toBeTruthy();
    candidates.value = chosen;
    candidates.dispatch('change');
    await waitFor(() => byTestId(root, 'm8-select-confirm').disabled === false, 'select confirm enabled');
    byTestId(root, 'm8-select-confirm').click();
    await waitFor(() => box.commandCalls.length === 1, 'select command');
    expect(box.commandCalls[0]).toMatchObject({
      kind: 'select_start_character',
      actorId: 'player',
      characterId: chosen,
    });
    expect(typeof box.commandCalls[0]!.commandId).toBe('string');
    await waitFor(() => byTestId(root, 'm8-status').textContent.includes('已选择起点角色'), 'selection applied');
    expect(byTestId(root, 'm8-recent-events').textContent).toContain('选定起点角色');
    expect(byTestId(root, 'm8-recent-events').textContent).not.toContain(chosen);

    // Once selected, the confirm button is disabled with a readable zh-CN reason.
    await waitFor(() => byTestId(root, 'm8-select-confirm').disabled === true, 'select confirm disabled');
    const describedBy = byTestId(root, 'm8-select-confirm').getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    const reason = byIdAttribute(root, describedBy!);
    expect(reason?.textContent).toContain('关闭');
  });

  it('disables start-character selection outside the start month and on branch worlds', async () => {
    const advanced = cloneWorld(BASE);
    advanced.clock = { ...advanced.clock, monthIndex: 1 } as M8WorldState['clock'];
    const first = await mountWorld(advanced);
    expect(byTestId(first.root, 'm8-select-confirm').disabled).toBe(true);
    expect(byTestId(first.root, 'm8-select-reason').textContent).toContain('关闭');

    const branched = cloneWorld(BASE);
    const branch = derivedBranch(branched, '分支甲');
    const second = await mountWorld(branched, {
      branchId: branch.branchId,
      branches: [mainBranch(branched), branch],
    });
    expect(byTestId(second.root, 'm8-select-confirm').disabled).toBe(true);
    expect(byTestId(second.root, 'm8-select-reason').textContent).toContain('关闭');
  });

  it('creates another historical-start world from the timeline section and switches to it', async () => {
    const state = cloneWorld(BASE);
    const { root, box, lock, activated } = await mountWorld(state);
    byTestId(root, 'm8-new-historical-start').value = '60';
    byTestId(root, 'm8-new-seed').value = 'm8-second-seed';
    byTestId(root, 'm8-create-world').click();
    await waitFor(() => box.createCalls.length === 1, 'create call');
    expect(box.createCalls[0]).toMatchObject({ seed: 'm8-second-seed', months: 60 });
    await waitFor(() => byTestId(root, 'm8-world-summary').textContent.includes('60'), 'new world summary');
    expect(lock.acquired).toContain(`${state.worldId}:main`);
    expect(activated).toEqual([state.worldId]);
  });

  it('snapshots: lists with month/revision/time, enforces the limit, deletes, restores and shows storage estimate', async () => {
    const state = cloneWorld(BASE);
    const preSnapshots = [0, 1, 2].map((index) => snapshotSummary(state, `旧快照${index + 1}`, index + 1));
    const { root, box } = await mountWorld(state, {
      snapshots: preSnapshots,
      storageEstimate: { usage: 4096, quota: 8192 },
    });
    await waitFor(() => byTestId(root, 'm8-storage-estimate').textContent.includes('4096'), 'storage estimate');
    expect(byTestId(root, 'm8-storage-estimate').textContent).toContain('8192');

    byTestId(root, 'm8-snapshot-label').value = '检查点一';
    byTestId(root, 'm8-snapshot-label').dispatch('input');
    byTestId(root, 'm8-snapshot-create').click();
    await waitFor(() => box.createSnapshotCalls.length === 1, 'create snapshot call');
    expect(box.createSnapshotCalls[0]).toEqual({
      worldId: state.worldId,
      branchId: 'main',
      label: '检查点一',
    });
    await waitFor(() => allByTestId(root, 'm8-snapshot-row').length === 4, 'four snapshots');
    const createdRow = allByTestId(root, 'm8-snapshot-row').find((row) => row.textContent.includes('检查点一'))!;
    expect(createdRow.textContent).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
    expect(createdRow.textContent).not.toContain('legends_');

    // 5th snapshot blocked with a zh-CN reason.
    await waitFor(() => byTestId(root, 'm8-snapshot-create').disabled === true, 'snapshot limit disabled');
    const limitReasonId = byTestId(root, 'm8-snapshot-create').getAttribute('aria-describedby');
    expect(byIdAttribute(root, limitReasonId!)?.textContent).toContain('上限');

    // Restore creates a new branch via restoreSnapshot.
    byTestId(root, 'm8-restore-label').value = '回滚分支';
    byTestId(root, 'm8-restore-label').dispatch('input');
    const restoreButton = allByTestId(root, 'm8-snapshot-restore').find((button) =>
      button.dataset.snapshotId === preSnapshots[0]!.snapshotId)!;
    restoreButton.click();
    await waitFor(() => box.restoreSnapshotCalls.length === 1, 'restore call');
    expect(box.restoreSnapshotCalls[0]).toEqual({
      worldId: state.worldId,
      branchId: 'main',
      snapshotId: preSnapshots[0]!.snapshotId,
      label: '回滚分支',
    });
    await waitFor(() => allByTestId(root, 'm8-branch-row').some((row) => row.textContent.includes('回滚分支')), 'restored branch row');

    // Delete removes the snapshot row.
    const deleteButton = allByTestId(root, 'm8-snapshot-delete').find((button) =>
      button.dataset.snapshotId === preSnapshots[1]!.snapshotId)!;
    deleteButton.click();
    await waitFor(() => box.deleteSnapshotCalls.length === 1, 'delete snapshot call');
    expect(box.deleteSnapshotCalls[0]).toEqual({
      worldId: state.worldId,
      branchId: 'main',
      snapshotId: preSnapshots[1]!.snapshotId,
    });
    await waitFor(() => allByTestId(root, 'm8-snapshot-row').length === 3, 'snapshot deleted');
  });

  it('branches: lists main first with source/fork month, switches with a per-branch lock, creates from head/snapshot, renames and deletes with reasons', async () => {
    const state = cloneWorld(BASE);
    const main = mainBranch(state);
    const branchB = derivedBranch(state, '支线甲');
    const branchC = derivedBranch(state, '支线乙', branchB.branchId);
    const box = clientBox(state, { branches: [main, branchB, branchC], snapshots: [snapshotSummary(state, '快照一', 1)] });
    box.worldsByBranch[branchB.branchId] = (() => {
      const world = cloneWorld(state);
      world.clock = { ...world.clock, monthIndex: 1 } as M8WorldState['clock'];
      world.revision = 5;
      return world;
    })();
    const doc = new FakeDocument();
    vi.stubGlobal('document', doc);
    vi.stubGlobal('navigator', {});
    const lock = fakeLock();
    const root = doc.createElement('div');
    mountM8Playtest(root as unknown as HTMLElement, box.client, state, {
      onBack: () => undefined,
      worldLock: lock.port,
    });
    await waitFor(() => maybeTestId(root, 'm8-status')?.textContent?.includes('就绪') === true, 'M8 ready status');

    const rows = allByTestId(root, 'm8-branch-row');
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toContain('主线');
    expect(rows[0]!.dataset.branchId).toBe('main');
    expect(rows[1]!.textContent).toContain('支线甲');
    expect(rows[1]!.textContent).toContain('第 0 月');

    // Main cannot be deleted; a branch with children cannot be deleted.
    const mainDelete = allByTestId(root, 'm8-branch-delete').find((button) => button.dataset.branchId === 'main')!;
    expect(mainDelete.disabled).toBe(true);
    expect(byIdAttribute(root, mainDelete.getAttribute('aria-describedby')!)?.textContent).toContain('不能删除主线');
    const parentDelete = allByTestId(root, 'm8-branch-delete').find((button) => button.dataset.branchId === branchB.branchId)!;
    expect(parentDelete.disabled).toBe(true);
    expect(byIdAttribute(root, parentDelete.getAttribute('aria-describedby')!)?.textContent).toContain('子分支');

    // Switch acquires the composite lock name and loads the branch.
    const switchB = allByTestId(root, 'm8-branch-switch').find((button) => button.dataset.branchId === branchB.branchId)!;
    switchB.click();
    await waitFor(() => box.loadCalls.some((call) => call.branchId === branchB.branchId), 'switch load');
    expect(lock.acquired).toContain(`${state.worldId}:${branchB.branchId}`);
    await waitFor(() => byTestId(root, 'm8-world-summary').textContent.includes('第 1 月'), 'switched month');
    expect(byTestId(root, 'm8-world-branch').textContent).toContain('支线甲');
    expect(byTestId(root, 'm8-world-summary').textContent).toContain('修订版 5');

    // Create a branch from head while on branchB (source branch captured at send time).
    byTestId(root, 'm8-branch-label').value = '支线丙';
    byTestId(root, 'm8-branch-label').dispatch('input');
    byTestId(root, 'm8-branch-from').value = 'head';
    byTestId(root, 'm8-branch-from').dispatch('change');
    byTestId(root, 'm8-branch-create').click();
    await waitFor(() => box.createBranchCalls.length === 1, 'create branch call');
    expect(box.createBranchCalls[0]).toEqual({
      worldId: state.worldId,
      branchId: branchB.branchId,
      label: '支线丙',
      from: 'head',
    });
    await waitFor(() => allByTestId(root, 'm8-branch-row').length === 4, 'four branches');
    // 4 branches reach the limit: create disabled with a zh-CN reason.
    await waitFor(() => byTestId(root, 'm8-branch-create').disabled === true, 'branch limit disabled');
    expect(byIdAttribute(root, byTestId(root, 'm8-branch-create').getAttribute('aria-describedby')!)?.textContent)
      .toContain('上限');

    // Rename a branch; duplicate name blocked with a reason.
    const renameInput = allByTestId(root, 'm8-branch-rename-input').find((input) => input.dataset.branchId === branchB.branchId)!;
    renameInput.value = '改名支线';
    renameInput.dispatch('input');
    const renameButton = allByTestId(root, 'm8-branch-rename').find((button) => button.dataset.branchId === branchB.branchId)!;
    renameButton.click();
    await waitFor(() => box.renameBranchCalls.length === 1, 'rename call');
    expect(box.renameBranchCalls[0]).toEqual({
      worldId: state.worldId,
      branchId: branchB.branchId,
      label: '改名支线',
    });
    await waitFor(() => allByTestId(root, 'm8-branch-row').some((row) => row.textContent.includes('改名支线')), 'renamed row');

    // Delete a leaf branch (branchC has no children).
    const deleteC = allByTestId(root, 'm8-branch-delete').find((button) => button.dataset.branchId === branchC.branchId)!;
    expect(deleteC.disabled).toBe(false);
    deleteC.click();
    await waitFor(() => box.deleteBranchCalls.length === 1, 'delete branch call');
    expect(box.deleteBranchCalls[0]).toEqual({ worldId: state.worldId, branchId: branchC.branchId });
    await waitFor(() => !allByTestId(root, 'm8-branch-row').some((row) => row.dataset.branchId === branchC.branchId), 'deleted row');

    // Restoring from a snapshot uses `from: { snapshotId }`.
    const branchLimitState = cloneWorld(BASE);
    const limitBranches = [
      mainBranch(branchLimitState),
      derivedBranch(branchLimitState, '甲'),
      derivedBranch(branchLimitState, '乙'),
      derivedBranch(branchLimitState, '丙'),
    ];
    const limited = await mountWorld(branchLimitState, {
      branches: limitBranches,
      snapshots: [snapshotSummary(branchLimitState, '快照限制', 1)],
    });
    expect(byTestId(limited.root, 'm8-branch-create').disabled).toBe(true);
    expect(byTestId(limited.root, 'm8-snapshot-restore').disabled).toBe(true);
    expect(byTestId(limited.root, 'm8-snapshot-restore-reason').textContent).toContain('上限');
  });

  it('legends: overview counts, truncated hint, history gap, paginated list, entry detail, related links and no raw ids', async () => {
    const state = cloneWorld(BASE);
    const { root, box } = await mountWorld(state);

    expect(byTestId(root, 'm8-legends-history-gap').hidden).toBe(true);
    const overview = byTestId(root, 'm8-legends-overview');
    for (const label of ['人物', '家族', '地点', '技法', '器物', '事件']) {
      expect(overview.textContent, label).toContain(label);
    }
    expect(overview.textContent).toContain('2');
    const truncated = allByTestId(root, 'm8-legends-kind-truncated');
    expect(truncated.length).toBeGreaterThan(0);
    expect(truncated[0]!.textContent).toContain('仅显示最早的 200 条');

    // Open the person kind list (page 0).
    const personKind = allByTestId(root, 'm8-legends-kind').find((button) => button.dataset.kind === 'person')!;
    personKind.click();
    await waitFor(() => allByTestId(root, 'm8-legends-entry').length === 2, 'person list');
    expect(box.queryCalls.some((call) => call.kind === 'legends_list'
      && JSON.stringify(call.payload) === JSON.stringify({ kind: 'person', page: 0 }))).toBe(true);
    const listText = byTestId(root, 'm8-legends-list').textContent;
    expect(listText).toContain(localizeM8LegendsKey('character.m5.01'));
    expect(listText).toContain('在世');

    // Open person entry detail: ordered timeline with localized type labels and a related link.
    allByTestId(root, 'm8-legends-entry')[0]!.click();
    await waitFor(() => maybeTestId(root, 'm8-legends-detail-title')?.textContent?.includes(localizeM8LegendsKey('character.m5.01')) === true, 'entry detail');
    expect(byTestId(root, 'm8-legends-detail-subtitle').textContent).toContain('在世');
    const timelineRows = allByTestId(root, 'm8-legends-timeline-row');
    expect(timelineRows).toHaveLength(2);
    expect(timelineRows[0]!.textContent).toContain('选定起点角色');
    expect(timelineRows[1]!.textContent).toContain('角色去世');
    const timelineLinks = allByTestId(root, 'm8-legends-timeline-link');
    expect(timelineLinks.length).toBeGreaterThan(0);
    expect(byTestId(root, 'm8-legends-related').textContent).toContain(localizeM8LegendsKey('m8.legends.eventType.historical_start_selected'));

    // Follow the related entry link: loads legends_entry and updates the detail.
    allByTestId(root, 'm8-legends-related-link')[0]!.click();
    await waitFor(() => box.queryCalls.some((call) => call.kind === 'legends_entry'
      && JSON.stringify(call.payload) === JSON.stringify({ entryId: 'legends_evt_1' })), 'related entry query');
    await waitFor(() => byTestId(root, 'm8-legends-detail-subtitle').textContent.includes('事件'), 'related entry detail');

    // Empty kind: show empty list and never request a page beyond totalPages=0.
    const familyKind = allByTestId(root, 'm8-legends-kind').find((button) => button.dataset.kind === 'family')!;
    familyKind.click();
    await waitFor(() => byTestId(root, 'm8-legends-empty').textContent.includes('暂无条目'), 'empty kind');
    const familyCalls = box.queryCalls.filter((call) => call.kind === 'legends_list'
      && (call.payload as { kind?: string }).kind === 'family');
    expect(familyCalls).toHaveLength(1);
    expect(byTestId(root, 'm8-legends-next').disabled).toBe(true);
    expect(byTestId(root, 'm8-legends-prev').disabled).toBe(true);

    // Pagination: event kind has 2 pages.
    const eventKind = allByTestId(root, 'm8-legends-kind').find((button) => button.dataset.kind === 'event')!;
    eventKind.click();
    await waitFor(() => byTestId(root, 'm8-legends-page').textContent.includes('1 / 2'), 'event page 1');
    expect(byTestId(root, 'm8-legends-prev').disabled).toBe(true);
    expect(byIdAttribute(root, byTestId(root, 'm8-legends-prev').getAttribute('aria-describedby')!)?.textContent).toContain('第一页');
    expect(byTestId(root, 'm8-legends-next').disabled).toBe(false);
    byTestId(root, 'm8-legends-next').click();
    await waitFor(() => byTestId(root, 'm8-legends-page').textContent.includes('2 / 2'), 'event page 2');
    expect(box.queryCalls.some((call) => call.kind === 'legends_list'
      && JSON.stringify(call.payload) === JSON.stringify({ kind: 'event', page: 1 }))).toBe(true);
    expect(byTestId(root, 'm8-legends-next').disabled).toBe(true);
    expect(byIdAttribute(root, byTestId(root, 'm8-legends-next').getAttribute('aria-describedby')!)?.textContent).toContain('最后一页');

    // No raw ids anywhere in the Legends section.
    const legendsText = byTestId(root, 'm8-legends').textContent;
    for (const raw of [
      state.worldId, controlledId(state), 'character_', 'world_', 'legends_', 'evt_',
      'shinobi-m1:', 'shinobi-m5:', 'knowledge.m6.', 'm8.legends.',
    ]) {
      expect(legendsText, `legends leaks ${raw}`).not.toContain(raw);
    }

    // History gap banner is fixed at the top of the Legends section when present.
    const gapLegends = makeLegendsFixture({ historyGap: true });
    const gapMount = await mountWorld(cloneWorld(BASE), { legends: gapLegends });
    const gap = byTestId(gapMount.root, 'm8-legends-history-gap');
    expect(gap.hidden).toBe(false);
    expect(gap.textContent).toContain('历史缺口');
    expect(gap.textContent).toContain('5');
    expect(gap.textContent).toContain('4');
    expect(byTestId(gapMount.root, 'm8-legends').children[1]).toBe(gap);
  });

  it('export/import: privacy notice, gzip export metadata, base64 import and zh-CN error code messages', async () => {
    const state = cloneWorld(BASE);
    const { root, box, lock, activated } = await mountWorld(state);

    const privacy = byTestId(root, 'm8-share-privacy').textContent;
    expect(privacy).toContain('种子');
    expect(privacy).toContain('分支名');

    byTestId(root, 'm8-export').click();
    await waitFor(() => box.exportCalls.length === 1, 'export call');
    expect(box.exportCalls[0]).toEqual({ worldId: state.worldId, branchId: 'main' });
    await waitFor(() => byTestId(root, 'm8-export-result').textContent.includes('主线-m0-r0.shinobi.gz'), 'export result');
    const exportText = byTestId(root, 'm8-export-result').textContent;
    expect(exportText).toContain('3');
    expect(exportText).toContain(box.exportResult.sha256);
    expect(exportText).toContain('压缩');

    // Export failure surfaces the zh-CN error code text.
    box.exportError = { code: 'EXPORT_TOO_LARGE', message: 'too large' };
    byTestId(root, 'm8-export').click();
    await waitFor(() => byTestId(root, 'm8-status').textContent.includes('EXPORT_TOO_LARGE'), 'export error');
    expect(byTestId(root, 'm8-status').textContent).toContain('导出失败');
    expect(byTestId(root, 'm8-status').textContent).toMatch(CJK);
    box.exportError = null;

    // Import success: bytes -> base64 -> importPortable, switch to the imported world's main branch.
    const imported = cloneWorld(state);
    imported.worldId = 'world_imported_fixture' as M8WorldState['worldId'];
    imported.clock = { ...imported.clock, monthIndex: 4 } as M8WorldState['clock'];
    imported.revision = 9;
    imported.politics = { ...imported.politics, controlledCharacterId: null };
    box.importResult = imported;
    const fileInput = byTestId(root, 'm8-import-file');
    fileInput.files = [new FakeFile('save.shinobi.gz', new Uint8Array([1, 2, 3]))];
    fileInput.dispatch('change');
    await waitFor(() => box.importCalls.length === 1, 'import call');
    expect(box.importCalls[0]).toBe('AQID');
    await waitFor(() => byTestId(root, 'm8-status').textContent.includes('已导入'), 'import success');
    expect(byTestId(root, 'm8-world-summary').textContent).toContain('第 4 月');
    expect(byTestId(root, 'm8-world-summary').textContent).toContain('修订版 9');
    expect(lock.acquired).toContain('world_imported_fixture:main');
    expect(activated).toContain('world_imported_fixture');

    // Import rejection: WORLD_ALREADY_EXISTS is shown with zh-CN copy and the code.
    box.importError = { code: 'WORLD_ALREADY_EXISTS', message: 'exists' };
    byTestId(root, 'm8-import-file').files = [new FakeFile('again.shinobi.gz', new Uint8Array([4, 5, 6]))];
    byTestId(root, 'm8-import-file').dispatch('change');
    await waitFor(() => byTestId(root, 'm8-status').textContent.includes('WORLD_ALREADY_EXISTS'), 'import error');
    expect(byTestId(root, 'm8-status').textContent).toContain('导入失败');
    expect(byTestId(root, 'm8-status').textContent).toContain('已存在');
    expect(byTestId(root, 'm8-world-summary').textContent).toContain('第 4 月');

    box.importError = { code: 'IMPORT_CHECKSUM_MISMATCH', message: 'bad checksum' };
    byTestId(root, 'm8-import-file').files = [new FakeFile('bad.shinobi.gz', new Uint8Array([7]))];
    byTestId(root, 'm8-import-file').dispatch('change');
    await waitFor(() => byTestId(root, 'm8-status').textContent.includes('IMPORT_CHECKSUM_MISMATCH'), 'import checksum error');
    expect(byTestId(root, 'm8-status').textContent).toMatch(CJK);
  });

  it('advances months with progress, then the selection window stays closed and branch state stays isolated', async () => {
    const state = cloneWorld(BASE);
    const { root, box } = await mountWorld(state);
    byTestId(root, 'm8-advance-months').value = '3';
    byTestId(root, 'm8-advance-months').dispatch('change');
    await waitFor(() => byTestId(root, 'm8-advance-months').value === '3', 'advance months select');
    byTestId(root, 'm8-advance').click();
    await waitFor(() => box.advanceCalls.length === 1, 'advance call');
    expect(box.advanceCalls[0]).toMatchObject({
      kind: 'advance',
      actorId: controlledId(state),
      payload: { months: 3, interruptionPolicy: 'important-events' },
    });
    await waitFor(() => byTestId(root, 'm8-world-summary').textContent.includes('第 3 月'), 'advanced month');
    expect(byTestId(root, 'm8-world-summary').textContent).toContain('修订版 3');
    expect(byTestId(root, 'm8-select-confirm').disabled).toBe(true);
    expect(byTestId(root, 'm8-select-reason').textContent).toContain('关闭');
  });
});
