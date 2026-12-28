import {
  M8_HISTORICAL_START_MONTHS,
  M8_MAX_BRANCH_LABEL_LENGTH,
  M8_MAX_BRANCHES_PER_WORLD,
  M8_MAX_SNAPSHOTS_PER_BRANCH,
  type M8LegendsKind,
  type M8WorldState,
} from '../simulation/core/m8Types';
import type { M8HistoricalStartMonths } from '../simulation/core/m8WorldCreation';
import type { M8CommandResult } from '../simulation/core/m8Engine';
import { m8CommandSchema } from '../simulation/core/m8Commands';
import type { M8LegendsOverviewResult } from '../simulation/core/m8Queries';
import { compareStableIds, deriveStableId } from '../simulation/core/ids';
import { historicalStartMonthOf } from '../simulation/history/selection';
import type { LegendsEntryDetail, LegendsListPage } from '../simulation/history/types';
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
  M8SaveOutcome,
  M8SnapshotSummary,
  M8WorldListItem,
} from '../persistence/m8Store';
import type { WorldLockState } from '../persistence/worldLock';
import type {
  M8AdvanceCommand,
  M8AdvanceProgress,
  M8AdvanceResult,
  M8CreateWorldResult,
  M8EngineQuery,
  M8EngineQueryResult,
  M8ExportResult,
  M8NonAdvanceCommand,
} from '../workers/m8Protocol';
import { bytesToBase64 } from '../workers/m8Protocol';
import { localizeM6CharacterTemplateName } from './m6Localization';
import { localizeM8Text, type M8UiTextKey } from './m8Localization';

/* ------------------------------------------------------------------------- */
/* Client port and view data                                                 */
/* ------------------------------------------------------------------------- */

export interface M8ClientPort {
  create(
    seed: string,
    professionId?: string | null,
    historicalStartMonths?: M8HistoricalStartMonths,
    onProgress?: (progress: M8AdvanceProgress) => void,
    commandId?: string,
  ): Promise<M8CreateWorldResult>;
  load(worldId: string, branchId: string): Promise<M8WorldState>;
  listStored(): Promise<M8WorldListItem[]>;
  save(): Promise<M8SaveOutcome>;
  command(command: M8NonAdvanceCommand): Promise<M8CommandResult>;
  advance(command: M8AdvanceCommand, onProgress?: (progress: M8AdvanceProgress) => void): Promise<M8AdvanceResult>;
  cancel(commandId: string): Promise<boolean>;
  query(query: M8EngineQuery): Promise<M8EngineQueryResult>;
  exportPortable(worldId: string, branchId: string): Promise<M8ExportResult>;
  importPortable(base64: string): Promise<M8WorldState>;
  createBranch(input: M8CreateBranchInput): Promise<M8BranchRecord>;
  listBranches(worldId: string): Promise<M8BranchListItem[]>;
  renameBranch(input: M8RenameBranchInput): Promise<M8BranchRecord>;
  deleteBranch(input: M8DeleteBranchInput): Promise<boolean>;
  createSnapshot(input: M8CreateSnapshotInput): Promise<M8SnapshotSummary>;
  listSnapshots(input: M8ListSnapshotsInput): Promise<M8SnapshotSummary[]>;
  deleteSnapshot(input: M8DeleteSnapshotInput): Promise<boolean>;
  restoreSnapshot(input: M8RestoreSnapshotInput): Promise<M8BranchRecord>;
}

/** Composite identity for every async operation: never a bare branchId. */
export interface M8Scope {
  readonly worldId: string;
  readonly branchId: string;
}

export interface M8StorageEstimate {
  readonly usage: number;
  readonly quota: number;
}

export interface M8ViewData {
  readonly state: M8WorldState;
  readonly branches: readonly M8BranchListItem[];
  readonly snapshots: readonly M8SnapshotSummary[];
  readonly legendsOverview: M8LegendsOverviewResult | null;
  readonly storageEstimate: M8StorageEstimate | null;
}

export type M8LockPhase = WorldLockState | 'pending';

export interface M8ActionFlags {
  readonly busy: boolean;
  readonly advancing: boolean;
  readonly refreshing: boolean;
  readonly lockState: M8LockPhase;
}

export interface M8Availability {
  readonly enabled: boolean;
  readonly reason: string;
}

export interface M8OptionSpec {
  readonly value: string;
  readonly label: string;
}

/* ------------------------------------------------------------------------- */
/* Data fetch helpers (scope captured by the caller)                         */
/* ------------------------------------------------------------------------- */

export async function m8FetchBranchData(
  client: M8ClientPort,
  scope: M8Scope,
): Promise<{ readonly branches: readonly M8BranchListItem[]; readonly snapshots: readonly M8SnapshotSummary[] }> {
  const branches = await client.listBranches(scope.worldId);
  const snapshots = await client.listSnapshots({ worldId: scope.worldId, branchId: scope.branchId });
  return { branches, snapshots };
}

export async function m8FetchLegendsOverview(client: M8ClientPort): Promise<M8LegendsOverviewResult> {
  const result = await client.query({ kind: 'legends_overview' });
  if (result.kind !== 'legends_overview') throw new Error(localizeM8Text('m8.error.generic'));
  return result.value;
}

export async function m8FetchLegendsList(
  client: M8ClientPort,
  kind: M8LegendsKind,
  page: number,
): Promise<LegendsListPage> {
  const result = await client.query({ kind: 'legends_list', payload: { kind, page } });
  if (result.kind !== 'legends_list') throw new Error(localizeM8Text('m8.error.generic'));
  return result.value;
}

export async function m8FetchLegendsEntry(client: M8ClientPort, entryId: string): Promise<LegendsEntryDetail> {
  const result = await client.query({ kind: 'legends_entry', payload: { entryId } });
  if (result.kind !== 'legends_entry') throw new Error(localizeM8Text('m8.error.generic'));
  return result.value;
}

export async function m8ReadStorageEstimate(): Promise<M8StorageEstimate | null> {
  try {
    const nav = typeof navigator === 'undefined'
      ? undefined
      : navigator as unknown as {
        readonly storage?: { estimate?: () => Promise<{ readonly usage?: unknown; readonly quota?: unknown }> };
      };
    const storage = nav?.storage;
    const estimate = storage?.estimate;
    if (typeof estimate !== 'function') return null;
    const result = await estimate.call(storage);
    if (typeof result.usage !== 'number' || typeof result.quota !== 'number') return null;
    return { usage: result.usage, quota: result.quota };
  } catch {
    return null;
  }
}

export async function m8FileToBase64(file: { arrayBuffer(): Promise<ArrayBuffer> }): Promise<string> {
  return bytesToBase64(new Uint8Array(await file.arrayBuffer()));
}

/* ------------------------------------------------------------------------- */
/* Content, menu and naming helpers                                          */
/* ------------------------------------------------------------------------- */

export const M8_ADVANCE_MONTH_OPTIONS = [1, 3, 12] as const;

export function m8HistoricalStartOptions(): readonly M8OptionSpec[] {
  return M8_HISTORICAL_START_MONTHS.map((months) => ({
    value: String(months),
    label: localizeM8Text(`m8.historicalStart.${months}` as M8UiTextKey),
  }));
}

export function m8HistoricalStartMonthsFromValue(value: string): M8HistoricalStartMonths | null {
  if (value.trim() === '') return null;
  const parsed = Number(value);
  return (M8_HISTORICAL_START_MONTHS as readonly number[]).includes(parsed)
    ? parsed as M8HistoricalStartMonths
    : null;
}

export function m8CommandId(
  worldId: string,
  branchId: string,
  revision: number,
  kind: string,
  sequence: number,
): string {
  return deriveStableId('cmd', `m8-ui|${worldId}|${branchId}|${revision}|${kind}|${sequence}`);
}

export function m8CreateCommandId(seed: string, months: number, sequence: number): string {
  return deriveStableId('cmd', `m8-ui-create|${seed}|${months}|${sequence}`);
}

/** D59 structural widening: only the fields these helpers read. */
type M8CharacterLike = {
  readonly characterId: string;
  readonly templateId: string;
  readonly status: string;
};

type M8CharacterState = { readonly characters: readonly M8CharacterLike[] };
type M8SnapshotLike = { readonly snapshotId: string };
type M8BranchLike = {
  readonly branchId: string;
  readonly label: string;
  readonly parentBranchId: string | null;
  readonly compatibility: string;
};

export function m8CharacterDisplayName(state: M8CharacterState, characterId: string | null | undefined): string {
  if (characterId === null || characterId === undefined) return localizeM8Text('m8.text.none');
  const character = state.characters.find((entry) => String(entry.characterId) === characterId);
  if (!character) return localizeM8Text('m8.character.unknown');
  const base = localizeM6CharacterTemplateName(character.templateId);
  const peers = state.characters
    .filter((entry) => localizeM6CharacterTemplateName(entry.templateId) === base)
    .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)));
  if (peers.length <= 1) return base;
  const index = peers.findIndex((entry) => String(entry.characterId) === characterId) + 1;
  return localizeM8Text('m8.character.nameDisambiguated', { name: base, index });
}

export function m8CharacterOptions(state: M8CharacterState): readonly M8OptionSpec[] {
  return state.characters
    .filter((character) => character.status === 'living')
    .slice()
    .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)))
    .map((character) => ({
      value: String(character.characterId),
      label: m8CharacterDisplayName(state, String(character.characterId)),
    }));
}

export function m8BranchLabel(branches: readonly M8BranchLike[], branchId: string | null): string {
  if (branchId === null) return localizeM8Text('m8.text.none');
  const branch = branches.find((entry) => entry.branchId === branchId);
  return branch === undefined ? localizeM8Text('m8.branches.unknown') : branch.label;
}

export function m8FormatTimestamp(epochMs: number): string {
  const date = new Date(epochMs);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/* ------------------------------------------------------------------------- */
/* Availability (pure gates rendered as disabled reasons)                    */
/* ------------------------------------------------------------------------- */

const ALLOWED: M8Availability = { enabled: true, reason: '' };

function blocked(key: M8UiTextKey): M8Availability {
  return { enabled: false, reason: localizeM8Text(key) };
}

function busyGate(flags: M8ActionFlags): M8Availability | null {
  if (flags.busy) return blocked('m8.reason.busy');
  if (flags.advancing) return blocked('m8.reason.busyAdvancing');
  if (flags.refreshing) return blocked('m8.reason.refreshing');
  return null;
}

function writeGate(flags: M8ActionFlags): M8Availability | null {
  if (flags.lockState === 'locked') return blocked('m8.lock.reasonLocked');
  if (flags.lockState === 'unavailable') return blocked('m8.lock.reasonUnavailable');
  if (flags.lockState === 'pending') return blocked('m8.lock.reasonPending');
  return busyGate(flags);
}

function labelIsValid(label: string): boolean {
  const trimmed = label.trim();
  return trimmed.length >= 1 && trimmed.length <= M8_MAX_BRANCH_LABEL_LENGTH;
}

function branchLabelTaken(
  branches: readonly M8BranchLike[],
  label: string,
  exceptBranchId?: string,
): boolean {
  const trimmed = label.trim();
  return branches.some((branch) => branch.branchId !== exceptBranchId && branch.label.trim() === trimmed);
}

export function m8HistoricalStartAvailability(
  seed: string,
  months: number | null,
  flags: M8ActionFlags,
): M8Availability {
  const gate = writeGate(flags);
  if (gate) return gate;
  if (seed.trim().length === 0) return blocked('m8.historicalStart.reason.needSeed');
  if (months === null || !(M8_HISTORICAL_START_MONTHS as readonly number[]).includes(months)) {
    return blocked('m8.historicalStart.reason.notMenu');
  }
  return ALLOWED;
}

export function m8CreateCancelAvailability(creating: boolean): M8Availability {
  return creating ? ALLOWED : blocked('m8.historicalStart.reason.cancelIdle');
}

export function m8AdvanceAvailability(
  state: (M8CharacterState & {
    readonly politics: { readonly controlledCharacterId: string | null };
  }) | null,
  months: number,
  flags: M8ActionFlags,
): M8Availability {
  const gate = writeGate(flags);
  if (gate) return gate;
  if (state === null) return blocked('m8.reason.noWorld');
  const controlled = state.politics.controlledCharacterId;
  const actor = controlled === null
    ? undefined
    : state.characters.find((character) => String(character.characterId) === String(controlled));
  if (actor === undefined || actor.status !== 'living') return blocked('m8.reason.noActor');
  if (!Number.isInteger(months) || months < 1) return blocked('m8.advance.rejected');
  return ALLOWED;
}

export function m8SelectStartCharacterAvailability(
  state: (M8CharacterState & {
    readonly origin: string;
    readonly clock: { readonly monthIndex: number };
    readonly events: readonly { readonly type: string }[];
  }) | null,
  selectedCharacterId: string,
  isMainBranch: boolean,
  flags: M8ActionFlags,
): M8Availability {
  const gate = writeGate(flags);
  if (gate) return gate;
  if (state === null) return blocked('m8.reason.noWorld');
  if (!isMainBranch) return blocked('m8.select.reason.closed');
  const startMonth = historicalStartMonthOf(state.origin);
  if (startMonth === null || state.clock.monthIndex !== startMonth) return blocked('m8.select.reason.closed');
  if (state.events.some((event) => event.type === 'historical_start_selected')) {
    return blocked('m8.select.reason.closed');
  }
  if (selectedCharacterId.length === 0) return blocked('m8.select.reason.noCandidate');
  const target = state.characters.find((character) => String(character.characterId) === selectedCharacterId);
  if (target === undefined || target.status !== 'living') return blocked('m8.select.reason.unavailable');
  return ALLOWED;
}

export function m8SnapshotCreateAvailability(
  snapshots: readonly M8SnapshotLike[],
  label: string,
  flags: M8ActionFlags,
): M8Availability {
  const gate = writeGate(flags);
  if (gate) return gate;
  if (snapshots.length >= M8_MAX_SNAPSHOTS_PER_BRANCH) return blocked('m8.snapshots.reason.limit');
  if (!labelIsValid(label)) return blocked('m8.snapshots.reason.labelInvalid');
  return ALLOWED;
}

export function m8SnapshotDeleteAvailability(
  snapshots: readonly M8SnapshotLike[],
  snapshotId: string,
  flags: M8ActionFlags,
): M8Availability {
  const gate = writeGate(flags);
  if (gate) return gate;
  if (!snapshots.some((snapshot) => snapshot.snapshotId === snapshotId)) {
    return blocked('m8.snapshots.reason.notFound');
  }
  return ALLOWED;
}

export function m8SnapshotRestoreAvailability(
  branches: readonly M8BranchLike[],
  snapshots: readonly M8SnapshotLike[],
  snapshotId: string,
  label: string,
  flags: M8ActionFlags,
): M8Availability {
  const gate = writeGate(flags);
  if (gate) return gate;
  if (snapshotId.length === 0) return blocked('m8.snapshots.reason.noSnapshot');
  if (!snapshots.some((snapshot) => snapshot.snapshotId === snapshotId)) {
    return blocked('m8.snapshots.reason.notFound');
  }
  if (branches.length >= M8_MAX_BRANCHES_PER_WORLD) return blocked('m8.snapshots.reason.branchLimit');
  if (!labelIsValid(label)) return blocked('m8.snapshots.reason.labelInvalid');
  if (branchLabelTaken(branches, label)) return blocked('m8.snapshots.reason.nameTaken');
  return ALLOWED;
}

export function m8BranchCreateAvailability(
  branches: readonly M8BranchLike[],
  label: string,
  fromSnapshotId: string | null,
  snapshots: readonly M8SnapshotLike[],
  flags: M8ActionFlags,
): M8Availability {
  const gate = writeGate(flags);
  if (gate) return gate;
  if (branches.length >= M8_MAX_BRANCHES_PER_WORLD) return blocked('m8.branches.reason.limit');
  if (!labelIsValid(label)) return blocked('m8.branches.reason.labelInvalid');
  if (branchLabelTaken(branches, label)) return blocked('m8.branches.reason.nameTaken');
  if (fromSnapshotId !== null && !snapshots.some((snapshot) => snapshot.snapshotId === fromSnapshotId)) {
    return blocked('m8.branches.reason.noSnapshot');
  }
  return ALLOWED;
}

export function m8BranchRenameAvailability(
  branches: readonly M8BranchLike[],
  branchId: string,
  label: string,
  flags: M8ActionFlags,
): M8Availability {
  const gate = writeGate(flags);
  if (gate) return gate;
  if (!branches.some((branch) => branch.branchId === branchId)) return blocked('m8.branches.reason.notFound');
  if (!labelIsValid(label)) return blocked('m8.branches.reason.labelInvalid');
  if (branchLabelTaken(branches, label, branchId)) return blocked('m8.branches.reason.nameTaken');
  return ALLOWED;
}

export function m8BranchDeleteAvailability(
  branches: readonly M8BranchLike[],
  branchId: string,
  flags: M8ActionFlags,
): M8Availability {
  const gate = writeGate(flags);
  if (gate) return gate;
  if (!branches.some((branch) => branch.branchId === branchId)) return blocked('m8.branches.reason.notFound');
  if (branchId === 'main') return blocked('m8.branches.reason.mainDelete');
  if (branches.some((branch) => branch.parentBranchId === branchId)) return blocked('m8.branches.reason.hasChildren');
  return ALLOWED;
}

export function m8BranchSwitchAvailability(
  branches: readonly M8BranchLike[],
  branchId: string,
  currentBranchId: string,
  flags: M8ActionFlags,
): M8Availability {
  const gate = writeGate(flags);
  if (gate) return gate;
  if (branchId === currentBranchId) return blocked('m8.branches.reason.alreadyCurrent');
  const target = branches.find((branch) => branch.branchId === branchId);
  if (target === undefined || target.compatibility !== 'current') return blocked('m8.branches.reason.unavailable');
  return ALLOWED;
}

export function m8ExportAvailability(state: object | null, flags: M8ActionFlags): M8Availability {
  const gate = busyGate(flags);
  if (gate) return gate;
  if (state === null) return blocked('m8.reason.noWorld');
  return ALLOWED;
}

export function m8ImportAvailability(flags: M8ActionFlags): M8Availability {
  const gate = busyGate(flags);
  if (gate) return gate;
  return ALLOWED;
}

/* ------------------------------------------------------------------------- */
/* Command builders                                                          */
/* ------------------------------------------------------------------------- */

export interface M8CommandInput {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
}

export function buildM8SelectStartCharacterCommand(input: {
  readonly commandId: string;
  readonly characterId: string;
}): M8NonAdvanceCommand {
  const parsed = m8CommandSchema.parse({
    kind: 'select_start_character',
    commandId: input.commandId,
    actorId: 'player',
    characterId: input.characterId,
  });
  if (parsed.kind !== 'select_start_character') throw new Error(localizeM8Text('m8.error.generic'));
  return parsed;
}

export function buildM8AdvanceCommand(input: M8CommandInput & { readonly months: number }): M8AdvanceCommand {
  const parsed = m8CommandSchema.parse({
    kind: 'advance',
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    payload: { months: input.months, interruptionPolicy: 'important-events' },
  });
  if (parsed.kind !== 'advance') throw new Error(localizeM8Text('m8.error.generic'));
  return parsed;
}
