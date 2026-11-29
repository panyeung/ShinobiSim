import {
  ArchiveError,
  MAX_ARCHIVE_BYTES,
  createArchive,
  parseArchive,
  serializeArchive,
} from '../persistence/archive';
import {
  requestPersistentStorage,
  type PersistentStoragePort,
} from '../persistence/persistentStorage';
import { SaveConflictError, type SaveStore, type WorldListItem } from '../persistence/store';
import type { WorldLockPort, WorldLockState } from '../persistence/worldLock';
import type { CommandResult } from '../simulation/core/commands';
import type { CharacterInspectorProjection, CharacterRosterProjection, Query, QueryResult, WorldSummary } from '../simulation/core/queries';
import type { WorldEvent, WorldState } from '../simulation/core/types';
import type { AdvanceRequest } from '../workers/engineClient';
import type { ProgressMessage, ReadyMessage } from '../workers/protocol';
import { validateM0Archive } from '../persistence/legacyM0';

export interface EnginePort {
  initNew(seed: string): Promise<ReadyMessage>;
  initLoaded(state: WorldState): Promise<ReadyMessage>;
  advance(
    request: AdvanceRequest,
    onProgress?: (progress: ProgressMessage) => void,
  ): Promise<CommandResult>;
  cancel(commandId: string): void;
  query(requestId: string, query: Query): Promise<QueryResult>;
  dispose(): void;
}

export type StatusTone = 'idle' | 'ok' | 'warn' | 'bad';

export interface LogEntry {
  readonly tone: StatusTone;
  readonly text: string;
}

export interface ProgressView {
  readonly completedMonths: number;
  readonly totalMonths: number;
}

export interface DiagnosticState {
  readonly busy: boolean;
  readonly activeCommandId: string | null;
  readonly progress: ProgressView | null;
  readonly summary: WorldSummary | null;
  readonly events: readonly WorldEvent[];
  readonly savedWorlds: readonly WorldListItem[];
  readonly migrationAvailability: Readonly<Record<string, 'available' | 'locked' | 'unavailable' | 'target_conflict'>>;
  readonly characterRoster: CharacterRosterProjection | null;
  readonly characterInspector: CharacterInspectorProjection | null;
  readonly selectedCharacterId: string | null;
  readonly pendingLegacyArchiveText: string | null;
  readonly status: LogEntry;
  readonly log: readonly LogEntry[];
  readonly lastExportText: string | null;
  readonly readOnly: boolean;
  readonly lockState: WorldLockState | 'none';
}

export interface DiagnosticAppOptions {
  readonly client: EnginePort;
  readonly store: SaveStore;
  readonly now?: () => number;
  readonly logLimit?: number;
  /** Omit to use `navigator.storage`; pass null to record it as unavailable. */
  readonly storage?: PersistentStoragePort | null;
  /** Omit to run without cross-tab ownership, as in the headless tests. */
  readonly worldLock?: WorldLockPort | null;
}

const RECENT_EVENT_LIMIT = 20;
const MAX_MONTHS = 600;

const INITIAL_STATE: DiagnosticState = {
  busy: false,
  activeCommandId: null,
  progress: null,
  summary: null,
  events: [],
  savedWorlds: [],
  migrationAvailability: {},
  characterRoster: null,
  characterInspector: null,
  selectedCharacterId: null,
  pendingLegacyArchiveText: null,
  status: { tone: 'idle', text: 'Ready. Create a world to begin.' },
  log: [],
  lastExportText: null,
  readOnly: false,
  lockState: 'none',
};

function describeError(error: unknown): string {
  if (error instanceof ArchiveError) return `${error.code}: ${error.message}`;
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * M1-CORE-08 context for a failed command: the seed, the revision involved, the
 * command that failed and the subsystem that produced it. Nothing else belongs
 * in a diagnostic log line.
 */
function failureContext(
  subsystem: 'simulation' | 'persistence',
  seed: string,
  revision: number,
  commandId: string,
): string {
  return `seed=${seed} revision=${revision} command=${commandId} subsystem=${subsystem}`;
}

function isWorldSummary(result: QueryResult): result is Extract<QueryResult, { kind: 'world_summary' }> {
  return result.kind === 'world_summary';
}

function isRecentEvents(result: QueryResult): result is Extract<QueryResult, { kind: 'recent_events' }> {
  return result.kind === 'recent_events';
}

function isSnapshot(result: QueryResult): result is Extract<QueryResult, { kind: 'snapshot' }> {
  return result.kind === 'snapshot';
}

function isCharacterRoster(result: QueryResult): result is Extract<QueryResult, { kind: 'character_roster' }> {
  return result.kind === 'character_roster';
}

function isCharacterInspector(result: QueryResult): result is Extract<QueryResult, { kind: 'character_inspector' }> {
  return result.kind === 'character_inspector';
}

/**
 * UI-facing controller for the M0 diagnostic surface. It owns no simulation
 * state: every world fact comes from a worker query, and every save goes
 * through validated archives.
 */
export class DiagnosticApp {
  private readonly client: EnginePort;
  private readonly store: SaveStore;
  private readonly now: () => number;
  private readonly logLimit: number;
  private readonly storage: PersistentStoragePort | null | undefined;
  private readonly worldLock: WorldLockPort | null;
  private readonly listeners = new Set<(state: DiagnosticState) => void>();
  /** Last head revision this session knows it wrote per world. */
  private readonly persistedRevisions = new Map<string, number>();
  private state: DiagnosticState = INITIAL_STATE;
  private counter = 0;
  private cancelRequested = false;

  constructor(options: DiagnosticAppOptions) {
    this.client = options.client;
    this.store = options.store;
    this.now = options.now ?? (() => Date.now());
    this.logLimit = options.logLimit ?? 30;
    this.storage = options.storage;
    this.worldLock = options.worldLock ?? null;
  }

  getState(): DiagnosticState {
    return this.state;
  }

  subscribe(listener: (state: DiagnosticState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async initialize(): Promise<void> {
    try {
      const savedWorlds = await this.store.listWorlds();
      await this.updateSavedWorlds(savedWorlds);
    } catch (error) {
      this.setStatus('bad', `Could not list saves: ${describeError(error)}`);
    }
    await this.requestPersistence();
  }

  async createWorld(seedInput: string): Promise<void> {
    const seed = seedInput.trim();
    if (seed.length === 0) {
      this.setStatus('warn', 'A seed is required to create a world.');
      return;
    }
    await this.run(async () => {
      const ready = await this.client.initNew(seed);
      await this.claimWorld(ready.worldId);
      await this.syncPersistedRevision(ready.worldId);
      await this.refreshWorld();
      const notice = this.lockNotice();
      if (notice) {
        this.setStatus('warn', notice);
        return;
      }
      this.setStatus('ok', `Created ${ready.worldId}.`);
    });
  }

  async loadWorld(worldId: string): Promise<void> {
    await this.run(async () => {
      const result = await this.store.load(worldId);
      switch (result.status) {
        case 'loaded':
        case 'recovered': {
          await this.claimWorld(worldId);
          this.persistedRevisions.set(worldId, result.revision);
          await this.client.initLoaded(result.state);
          await this.refreshWorld();
          const notice = this.lockNotice();
          if (notice) {
            this.setStatus('warn', notice);
            return;
          }
          if (result.status === 'recovered') {
            const suffix = result.quarantined ? ' The damaged head was quarantined.' : '';
            this.setStatus(
              'warn',
              `Recovered revision ${result.revision} from a checkpoint.${suffix}`,
            );
          } else {
            this.setStatus('ok', `Loaded ${result.worldId} at revision ${result.revision}.`);
          }
          return;
        }
        case 'corrupt':
          this.setStatus('bad', `Save is corrupt: ${result.problems.join('; ')}`);
          return;
        case 'incompatible':
          this.setStatus('warn', `This save uses engine ${result.storedEngineVersion}, schema ${result.storedSchemaVersion}. Export its legacy backup or migrate it to M1.`);
          return;
        case 'empty':
          this.setStatus('warn', `No local save exists for ${worldId}.`);
          return;
      }
    });
  }

  async advance(monthsInput: number): Promise<void> {
    if (this.state.readOnly) {
      this.setStatus('warn', this.readOnlyWarning('Advancing'));
      return;
    }
    if (!Number.isInteger(monthsInput) || monthsInput < 1 || monthsInput > MAX_MONTHS) {
      this.setStatus('warn', `Months must be a whole number from 1 to ${MAX_MONTHS}.`);
      return;
    }
    if (!this.state.summary) {
      this.setStatus('warn', 'Create or load a world before advancing time.');
      return;
    }

    await this.run(async () => {
      const summary = this.state.summary as WorldSummary;
      const totalMonths = monthsInput;
      const baseCommandId = this.nextCommandId(summary, totalMonths);
      this.cancelRequested = false;
      this.update({
        activeCommandId: baseCommandId,
        progress: { completedMonths: 0, totalMonths },
      });

      let completed = 0;
      let cancelled = false;
      let revision = summary.revision;

      while (completed < totalMonths) {
        if (this.cancelRequested) {
          cancelled = true;
          break;
        }
        const commandId = `${baseCommandId}#${completed}`;
        this.update({ activeCommandId: commandId });
        let result: CommandResult;
        try {
          result = await this.client.advance({
            commandId,
            actorId: summary.controllerId,
            expectedRevision: revision,
            months: 1,
          });
        } catch (error) {
          throw new Error(
            `${describeError(error)} (${failureContext('simulation', summary.seed, revision, commandId)})`,
            { cause: error },
          );
        }

        if (result.status === 'rejected') {
          await this.refreshWorld();
          this.reportCommandResult(
            result,
            failureContext('simulation', summary.seed, revision, result.commandId),
          );
          return;
        }
        if (result.status === 'cancelled') {
          cancelled = true;
          break;
        }

        completed += 1;
        revision = result.revision;

        // A month is not real to the user until it is durable. Publish the
        // progress only after this revision has been stored, and stop before
        // the next month when the store rejects the write.
        try {
          await this.saveSnapshot('auto');
        } catch (error) {
          // Report the month this save attempted, not the durable head that
          // recovery will restore afterwards.
          const context = failureContext('persistence', summary.seed, revision, commandId);
          await this.restoreDurableHead(summary);
          if (error instanceof SaveConflictError) {
            this.setStatus(
              'warn',
              `Autosave conflict: ${error.message}. Load the newer save before continuing. (${context})`,
            );
            return;
          }
          throw new Error(`${describeError(error)} (${context})`, { cause: error });
        }
        this.update({ progress: { completedMonths: completed, totalMonths } });
      }

      await this.refreshWorld();
      if (cancelled) {
        this.setStatus('warn', `Cancelled after ${completed} of ${totalMonths} months.`);
        return;
      }
      this.setStatus('ok', `Advanced ${completed} months.`);
    });
  }

  cancelActive(): void {
    const commandId = this.state.activeCommandId;
    if (!commandId) {
      this.setStatus('warn', 'No advance is running.');
      return;
    }
    this.cancelRequested = true;
    this.client.cancel(commandId);
    this.setStatus('warn', 'Cancellation requested at the next committed month.');
  }

  async saveWorld(): Promise<void> {
    if (this.state.readOnly) {
      this.setStatus('warn', this.readOnlyWarning('Saving'));
      return;
    }
    if (!this.state.summary) {
      this.setStatus('warn', 'Create or load a world before saving.');
      return;
    }
    await this.run(async () => {
      await this.saveSnapshot('manual');
    });
  }

  async exportWorld(): Promise<string | undefined> {
    if (!this.state.summary) {
      this.setStatus('warn', 'Create or load a world before exporting.');
      return undefined;
    }
    return await this.run(async () => {
      const snapshot = await this.client.query(this.nextRequestId(), { kind: 'snapshot' });
      if (!isSnapshot(snapshot)) throw new Error('Worker returned an unexpected snapshot result');
      const text = serializeArchive(createArchive(snapshot.value.state, this.now()));
      this.update({ lastExportText: text });
      this.setStatus('ok', `Exported revision ${snapshot.value.state.revision}.`);
      return text;
    });
  }

  async importFile(file: { readonly size: number; text(): Promise<string> }): Promise<void> {
    if (file.size > MAX_ARCHIVE_BYTES) {
      this.setStatus(
        'bad',
        `IMPORT_TOO_LARGE: Save is ${file.size} bytes; the import limit is ${MAX_ARCHIVE_BYTES} bytes.`,
      );
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch (error) {
      this.setStatus('bad', `Could not read the save file: ${describeError(error)}`);
      return;
    }
    await this.importWorld(text);
  }

  async importWorld(text: string): Promise<void> {
    await this.run(async () => {
      let state: WorldState;
      try {
        state = parseArchive(text);
      } catch (error) {
        let raw: unknown;
        try { raw = JSON.parse(text); } catch { throw error; }
        const legacy = validateM0Archive(raw);
        this.update({ pendingLegacyArchiveText: text });
        this.setStatus('warn', `Validated M0 archive from engine ${legacy.engineVersion}. Choose “Migrate imported archive” to create a new M1 timeline.`);
        return;
      }
      await this.claimWorld(state.worldId);
      await this.client.initLoaded(state);
      await this.syncPersistedRevision(state.worldId);
      await this.refreshWorld();
      const notice = this.lockNotice();
      if (notice) {
        this.setStatus('warn', notice);
        return;
      }
      this.setStatus('ok', `Imported ${state.worldId} at revision ${state.revision}.`);
    });
  }

  async inspectCharacter(characterId: string): Promise<void> {
    try {
      const result = await this.client.query(this.nextRequestId(), { kind: 'character_inspector', payload: { characterId } });
      if (!isCharacterInspector(result) || 'error' in result.value) throw new Error('Character inspector could not load this character.');
      this.update({ selectedCharacterId: characterId, characterInspector: result.value });
    } catch (error) {
      this.setStatus('bad', describeError(error));
    }
  }

  async exportLegacyWorld(worldId: string): Promise<string | undefined> {
    try {
      const text = await this.store.exportLegacyArchive(worldId);
      this.update({ lastExportText: text });
      this.setStatus('ok', `Exported original M0 archive for ${worldId}.`);
      return text;
    } catch (error) {
      this.setStatus('bad', describeError(error));
      return undefined;
    }
  }

  async exportRawBackup(worldId: string): Promise<string | undefined> {
    try {
      const text = await this.store.exportRawBackup(worldId);
      this.update({ lastExportText: text });
      this.setStatus('warn', 'Exported raw backup without integrity verification.');
      return text;
    } catch (error) {
      this.setStatus('bad', describeError(error));
      return undefined;
    }
  }

  async migrateLegacyWorld(worldId: string): Promise<void> {
    await this.run(async () => {
      if (this.worldLock) {
        const availability = await this.worldLock.inspect?.(worldId);
        if (availability === 'locked') {
          this.setStatus('warn', 'Another tab owns this timeline; close or switch it before migration.');
          return;
        }
        if (availability === 'unavailable') {
          this.setStatus('warn', 'Timeline locking is unavailable in this browser; migration is disabled.');
          return;
        }
        const lock = await this.worldLock.acquire(worldId);
        if (lock === 'locked') {
          this.update({ lockState: 'locked', readOnly: true });
          this.setStatus('warn', 'Another tab owns this timeline; close or switch it before migration.');
          return;
        }
        if (lock === 'unavailable') {
          this.update({ lockState: 'unavailable', readOnly: true });
          this.setStatus('warn', 'Timeline locking is unavailable in this browser; migration is disabled.');
          return;
        }
        this.update({ lockState: 'owned', readOnly: false });
      }
      let migrated;
      try {
        migrated = await this.store.migrateLegacyWorld(worldId);
      } catch (error) {
        if (error instanceof Error && /Migration conflict/i.test(error.message)) {
          this.setStatus('warn', 'A different M1 world already uses this identity; the M0 source is preserved.');
          return;
        }
        throw error;
      }
      await this.claimWorld(migrated.worldId);
      this.persistedRevisions.set(migrated.worldId, migrated.state.revision);
      await this.client.initLoaded(migrated.state);
      await this.refreshWorld();
      await this.syncPersistedRevision(migrated.worldId);
      const notice = this.lockNotice();
      if (notice) this.setStatus('warn', notice);
      else this.setStatus('ok', migrated.alreadyMigrated ? 'Open migrated world.' : `Migrated ${worldId} to ${migrated.worldId}.`);
    });
  }

  async migrateImportedLegacyArchive(): Promise<void> {
    const text = this.state.pendingLegacyArchiveText;
    if (!text) return;
    await this.run(async () => {
      const migrated = await this.store.migrateLegacyArchive(text);
      await this.claimWorld(migrated.worldId);
      this.persistedRevisions.set(migrated.worldId, migrated.state.revision);
      await this.client.initLoaded(migrated.state);
      await this.refreshWorld();
      await this.syncPersistedRevision(migrated.worldId);
      this.update({ pendingLegacyArchiveText: null });
      this.setStatus('ok', `Migrated imported M0 world to ${migrated.worldId}.`);
    });
  }

  dispose(): void {
    this.worldLock?.release();
    this.client.dispose();
  }

  private async run<T>(task: () => Promise<T>): Promise<T | undefined> {
    if (this.state.busy) {
      this.setStatus('warn', 'Another action is still running.');
      return undefined;
    }
    this.update({ busy: true });
    try {
      return await task();
    } catch (error) {
      this.setStatus('bad', describeError(error));
      return undefined;
    } finally {
      this.update({ busy: false, activeCommandId: null, progress: null });
    }
  }

  private async refreshWorld(): Promise<void> {
    const summary = await this.client.query(this.nextRequestId(), { kind: 'world_summary' });
    if (!isWorldSummary(summary)) throw new Error('Worker returned an unexpected summary result');
    const events = await this.client.query(this.nextRequestId(), {
      kind: 'recent_events',
      payload: { limit: RECENT_EVENT_LIMIT },
    });
    if (!isRecentEvents(events)) throw new Error('Worker returned an unexpected event result');
    const roster = await this.client.query(this.nextRequestId(), { kind: 'character_roster' });
    if (!isCharacterRoster(roster)) throw new Error('Worker returned an unexpected character roster result');
    const selectedCharacterId = roster.value.characters.some((item) => item.characterId === this.state.selectedCharacterId)
      ? this.state.selectedCharacterId
      : roster.value.characters[0]?.characterId ?? null;
    let characterInspector: CharacterInspectorProjection | null = null;
    if (selectedCharacterId) {
      const inspector = await this.client.query(this.nextRequestId(), { kind: 'character_inspector', payload: { characterId: selectedCharacterId } });
      if (isCharacterInspector(inspector) && !('error' in inspector.value)) characterInspector = inspector.value;
    }
    this.update({ summary: summary.value, events: events.value, characterRoster: roster.value, selectedCharacterId, characterInspector });
  }

  private async saveSnapshot(mode: 'manual' | 'auto'): Promise<void> {
    const snapshot = await this.client.query(this.nextRequestId(), { kind: 'snapshot' });
    if (!isSnapshot(snapshot)) throw new Error('Worker returned an unexpected snapshot result');
    const state = snapshot.value.state;
    const outcome = await this.store.save(state, {
      expectedPreviousRevision: this.persistedRevisions.get(state.worldId) ?? null,
    });
    this.persistedRevisions.set(state.worldId, outcome.revision);
    const savedWorlds = await this.store.listWorlds();
    await this.updateSavedWorlds(savedWorlds);
    if (mode === 'manual') {
      this.setStatus(
        'ok',
        `Saved revision ${outcome.revision}.${outcome.checkpointCreated ? ' Previous head kept as a checkpoint.' : ''}`,
      );
      return;
    }
    this.note('ok', `Autosaved revision ${outcome.revision}.`);
  }

  /**
   * Returns the engine to the last durable head after a monthly save fails, so
   * the UI never shows a revision that storage did not accept. If nothing was
   * ever stored, the same deterministic seed restarts at revision 0.
   */
  private async restoreDurableHead(summary: WorldSummary): Promise<void> {
    let restored = false;
    try {
      const result = await this.store.load(summary.worldId);
      if (result.status === 'loaded' || result.status === 'recovered') {
        this.persistedRevisions.set(summary.worldId, result.revision);
        await this.client.initLoaded(result.state);
        restored = true;
      }
    } catch {
      restored = false;
    }
    if (!restored) {
      await this.client.initNew(summary.seed);
      await this.syncPersistedRevision(summary.worldId);
    }
    await this.refreshWorld();
  }

  private async claimWorld(worldId: string): Promise<void> {
    if (!this.worldLock) {
      this.update({ lockState: 'none', readOnly: false });
      return;
    }
    const lockState = await this.worldLock.acquire(worldId);
    this.update({ lockState, readOnly: lockState !== 'owned' });
  }

  private lockNotice(): string | null {
    if (this.state.lockState === 'locked') {
      return 'This timeline is read-only because another tab owns it. Advance and save are disabled here.';
    }
    if (this.state.lockState === 'unavailable') {
      return 'Timeline locking is unavailable in this browser. This tab is read-only so two tabs cannot write the same world.';
    }
    return null;
  }

  private readOnlyWarning(action: string): string {
    return `${action} is disabled: ${this.lockNotice() ?? 'this tab does not own the active timeline.'}`;
  }

  /** Aligns the conflict guard with the stored head without overwriting it. */
  private async syncPersistedRevision(worldId: string): Promise<void> {
    const savedWorlds = await this.store.listWorlds();
    const head = savedWorlds.find((world) => world.worldId === worldId);
    if (head) this.persistedRevisions.set(worldId, head.revision);
    else this.persistedRevisions.delete(worldId);
    await this.updateSavedWorlds(savedWorlds);
  }

  private async updateSavedWorlds(savedWorlds: WorldListItem[]): Promise<void> {
    const migrationAvailability: Record<string, 'available' | 'locked' | 'unavailable' | 'target_conflict'> = {};
    for (const world of savedWorlds) {
      if (world.compatibility !== 'incompatible' || world.legacyM0 === false) continue;
      const inspection = await this.store.inspectLegacyMigration?.(world.worldId);
      if (inspection === 'target_conflict') {
        migrationAvailability[world.worldId] = 'target_conflict';
        continue;
      }
      migrationAvailability[world.worldId] = this.worldLock
        ? await this.worldLock.inspect?.(world.worldId) ?? 'unavailable'
        : 'available';
    }
    this.update({ savedWorlds, migrationAvailability });
  }

  private async requestPersistence(): Promise<void> {
    const outcome = await requestPersistentStorage(this.storage);
    if (outcome === 'granted') {
      this.note(
        'ok',
        'Persistent storage granted; the browser may still evict saved worlds under storage pressure.',
      );
      return;
    }
    if (outcome === 'denied') {
      this.note('warn', 'Persistent storage was not granted; the browser may evict saved worlds.');
      return;
    }
    this.note(
      'warn',
      'Persistent storage is unavailable here; export a backup for long-term safety.',
    );
  }

  private reportCommandResult(result: CommandResult, context: string): void {
    switch (result.status) {
      case 'applied':
        this.setStatus('ok', `Advanced ${result.monthsCompleted} months.`);
        return;
      case 'duplicate':
        this.setStatus('warn', `Command already applied; revision stays at ${result.revision}.`);
        return;
      case 'cancelled':
        this.setStatus(
          'warn',
          `Cancelled after ${result.monthsCompleted} of ${result.monthsRequested} months.`,
        );
        return;
      case 'rejected':
        this.setStatus('bad', `${result.code}: ${result.message} (${context})`);
        return;
    }
  }

  private update(patch: Partial<DiagnosticState>): void {
    this.state = { ...this.state, ...patch };
    this.notify();
  }

  private setStatus(tone: StatusTone, text: string): void {
    const entry = { tone, text };
    this.state = {
      ...this.state,
      status: entry,
      log: [entry, ...this.state.log].slice(0, this.logLimit),
    };
    this.notify();
  }

  private note(tone: StatusTone, text: string): void {
    this.state = {
      ...this.state,
      log: [{ tone, text }, ...this.state.log].slice(0, this.logLimit),
    };
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) listener(this.state);
  }

  /**
   * Deterministic for the same world and action sequence, so the hashed command
   * log is reproducible across fresh runs with different wall clocks. A
   * committed month always changes the revision, so the next id differs, and a
   * retry from the same revision repeats the same intent and deduplicates.
   */
  private nextCommandId(summary: WorldSummary, months: number): string {
    return `ui-${summary.worldId}-${summary.revision}-${months}`;
  }

  private nextRequestId(): string {
    this.counter += 1;
    return `req-${this.counter.toString(36)}`;
  }
}
