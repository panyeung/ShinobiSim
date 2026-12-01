import {
  ArchiveError,
  MAX_ARCHIVE_BYTES,
  createPortableArchive,
  parsePortableArchive,
  serializePortableArchive,
} from '../persistence/archive';
import {
  requestPersistentStorage,
  type PersistentStoragePort,
} from '../persistence/persistentStorage';
import {
  PortableImportConflictError,
  SaveConflictError,
  validateLegacyArchive,
  type SaveOutcome,
  type SaveStore,
  type WorldListItem,
} from '../persistence/store';
import type { WorldLockPort, WorldLockState } from '../persistence/worldLock';
import type { Command, CommandResult } from '../simulation/core/commands';
import type { CharacterInspectorProjection, CharacterRosterProjection, Query, QueryResult, WorldSummary } from '../simulation/core/queries';
import { actorIdSchema, commandIdSchema, type WorldEvent, type WorldState } from '../simulation/core/types';
import type { AdvanceRequest } from '../workers/engineClient';
import type { ProgressMessage, ReadyMessage } from '../workers/protocol';

export interface EnginePort {
  initNew(seed: string): Promise<ReadyMessage>;
  initLoaded(state: WorldState): Promise<ReadyMessage>;
  advance(
    request: AdvanceRequest,
    onProgress?: (progress: ProgressMessage) => void,
  ): Promise<CommandResult>;
  cancel(commandId: string): void;
  /** Applies one typed non-advance M2 command (focus, birth, teaching start). */
  command(command: Command): Promise<CommandResult>;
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

export interface PersistenceFailureResult {
  readonly status: 'rejected';
  readonly code: 'PERSISTENCE_FAILED';
  readonly commandId: string | null;
  readonly revision: number;
  readonly message: string;
  readonly monthsCompleted?: number;
  readonly monthsRequested?: number;
}

/**
 * Plain-string prompts from the debug form. The controller parses the actor
 * ids at its boundary before building a typed command envelope.
 */
export interface BirthPrompt {
  readonly templateId: string;
  readonly locationId: string;
  readonly biologicalParentIds: readonly string[];
  readonly socialParentIds: readonly string[];
}

export interface TeachingPrompt {
  readonly teacherId: string;
  readonly learnerId: string;
  readonly skillId: string;
}

/**
 * An advance paused by an important event. It keeps the request identity and
 * the authoritative revision so Resume continues from the next uncommitted
 * month instead of retrying the committed death month.
 */
export interface PendingAdvance {
  readonly baseCommandId: string;
  readonly actorId: string;
  readonly monthsRequested: number;
  readonly monthsCompleted: number;
  readonly revision: number;
  readonly pauseReason: 'FOCUSED_CHARACTER_DIED';
  readonly eventId: string;
}

export interface DiagnosticState {
  readonly busy: boolean;
  readonly activeCommandId: string | null;
  readonly progress: ProgressView | null;
  readonly pendingAdvance: PendingAdvance | null;
  readonly lastPersistenceFailure: PersistenceFailureResult | null;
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
  pendingAdvance: null,
  lastPersistenceFailure: null,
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

interface AdvanceRun {
  readonly summary: WorldSummary;
  readonly baseCommandId: string;
  readonly actorId: string;
  readonly totalMonths: number;
  readonly completed: number;
  readonly revision: number;
}

function describeError(error: unknown): string {
  if (error instanceof ArchiveError) return `${error.code}: ${error.message}`;
  if (error instanceof PortableImportConflictError) return `${error.code}: ${error.message}`;
  if (error instanceof Error) return error.message;
  return String(error);
}

class DurableSaveError extends Error {
  constructor(cause: unknown) {
    super(describeError(cause), { cause });
    this.name = 'DurableSaveError';
  }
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
 * Mirrors the engine's inspector filter for archived events, which the worker
 * cannot see: version-2 events name participants explicitly, while migrated
 * version-1 events only carry the character id in their payload.
 */
function eventNamesCharacter(event: WorldEvent, characterId: string): boolean {
  const participants = (event as { participants?: readonly string[] }).participants;
  if (participants?.includes(characterId)) return true;
  const payload = event.payload as Record<string, unknown>;
  for (const field of ['characterId', 'childId', 'teacherId', 'learnerId', 'fromId', 'toId', 'previousId', 'currentId']) {
    if (payload[field] === characterId) return true;
  }
  return false;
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
      this.update({ pendingAdvance: null });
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
      this.update({ pendingAdvance: null });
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
          this.setStatus('warn', `This save uses engine ${result.storedEngineVersion}, schema ${result.storedSchemaVersion}. Export its legacy backup or migrate it to M2.`);
          return;
        case 'empty':
          this.setStatus('warn', `No local save exists for ${worldId}.`);
          return;
      }
    });
  }

  async advance(monthsInput: number): Promise<void> {
    const pending = this.state.pendingAdvance;
    if (pending) {
      this.setStatus(
        'warn',
        `Advance is paused at ${pending.pauseReason} after ${pending.monthsCompleted} of ${pending.monthsRequested} months. Choose Resume to continue the paused request.`,
      );
      return;
    }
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
      this.update({ pendingAdvance: null });
      await this.advanceFrom({
        summary,
        baseCommandId,
        actorId: summary.controllerId,
        totalMonths,
        completed: 0,
        revision: summary.revision,
      });
    });
  }

  /**
   * Continues a paused advance only when the user asks. It reuses the paused
   * request identity, starts at the first uncommitted month and passes the
   * interrupted revision as the authoritative precondition, so the engine
   * never retries the committed death month.
   */
  async resumeAdvance(): Promise<void> {
    const pending = this.state.pendingAdvance;
    if (!pending) {
      this.setStatus('warn', 'No paused advance to resume.');
      return;
    }
    if (this.state.readOnly) {
      this.setStatus('warn', this.readOnlyWarning('Resuming'));
      return;
    }
    const summary = this.state.summary;
    if (!summary) {
      this.setStatus('warn', 'Create or load a world before resuming.');
      return;
    }
    await this.run(async () => {
      const current = this.state.pendingAdvance;
      if (!current) return;
      this.update({ pendingAdvance: null });
      if (current.monthsCompleted >= current.monthsRequested) return;
      await this.advanceFrom({
        summary,
        baseCommandId: current.baseCommandId,
        actorId: current.actorId,
        totalMonths: current.monthsRequested,
        completed: current.monthsCompleted,
        revision: current.revision,
      });
    });
  }

  /**
   * One committed month per request. An important event stops the run after
   * saving its month, and only an explicit `resumeAdvance` continues it.
   */
  private async advanceFrom(run: AdvanceRun): Promise<void> {
    const { summary, baseCommandId, actorId, totalMonths } = run;
    let completed = run.completed;
    let revision = run.revision;
    let cancelled = false;
    let paused: { eventId: string } | null = null;
    this.cancelRequested = false;
    this.update({
      activeCommandId: baseCommandId,
      progress: { completedMonths: completed, totalMonths },
    });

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
          actorId,
          expectedRevision: revision,
          months: 1,
          interruptionPolicy: 'important-events',
        });
      } catch (error) {
        throw new Error(
          `${describeError(error)} (${failureContext('simulation', summary.seed, revision, commandId)})`,
          { cause: error },
        );
      }

      if (result.status === 'rejected') {
        this.update({ pendingAdvance: null });
        await this.refreshWorld();
        this.reportCommandResult(
          result,
          failureContext('simulation', summary.seed, revision, result.commandId),
        );
        return;
      }
      if (result.status === 'cancelled') {
        cancelled = true;
        this.update({ pendingAdvance: null });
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
        this.update({ pendingAdvance: null });
        if (!(await this.restoreDurableHead(summary))) return;
        if (error instanceof SaveConflictError) {
          this.setStatus(
            'warn',
            `Autosave conflict: ${error.message}. Load the newer save before continuing. (${context})`,
          );
          return;
        }
        if (!(error instanceof DurableSaveError)) throw error;
        const message = describeError(error);
        const durableRevision = result.revision - 1;
        const failure: PersistenceFailureResult = {
          status: 'rejected',
          code: 'PERSISTENCE_FAILED',
          commandId,
          revision: durableRevision,
          monthsCompleted: completed - 1,
          monthsRequested: totalMonths,
          message,
        };
        this.update({ lastPersistenceFailure: failure });
        this.setStatus(
          'bad',
          `PERSISTENCE_FAILED after ${failure.monthsCompleted} of ${totalMonths} months: ${message} (revision=${revision}; ${context})`,
        );
        return;
      }
      this.update({ progress: { completedMonths: completed, totalMonths } });

      if (result.status === 'interrupted') {
        paused = { eventId: result.eventId };
        break;
      }
    }

    await this.refreshWorld();
    if (paused) {
      this.update({
        pendingAdvance: {
          baseCommandId,
          actorId,
          monthsRequested: totalMonths,
          monthsCompleted: completed,
          revision,
          pauseReason: 'FOCUSED_CHARACTER_DIED',
          eventId: paused.eventId,
        },
      });
      this.setStatus(
        'warn',
        `Paused: FOCUSED_CHARACTER_DIED after ${completed} of ${totalMonths} months. Resume to continue.`,
      );
      return;
    }
    if (cancelled) {
      this.setStatus('warn', `Cancelled after ${completed} of ${totalMonths} months.`);
      return;
    }
    this.update({ pendingAdvance: null });
    this.setStatus('ok', `Advanced ${completed} months.`);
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

  /** Selects the living NPC under observation, or clears focus to observer mode. */
  async setFocus(characterId: string | null): Promise<void> {
    if (!this.m2WriteGuard('Focus changes')) return;
    await this.run(async () => {
      const summary = this.state.summary as WorldSummary;
      const command: Command = {
        commandId: commandIdSchema.parse(this.nextM2CommandId(summary, 'set-focus')),
        actorId: actorIdSchema.parse(summary.controllerId),
        expectedRevision: summary.revision,
        kind: 'set_focus',
        payload: { characterId: characterId === null ? null : actorIdSchema.parse(characterId) },
      };
      await this.applyNonMonthCommand(
        summary,
        command,
        characterId === null ? 'Returned to observer mode.' : `Focused ${characterId}.`,
      );
    });
  }

  /** Creates an explicitly requested child through the deterministic M2 birth command. */
  async createBirth(prompt: BirthPrompt): Promise<void> {
    if (!this.m2WriteGuard('Explicit births')) return;
    await this.run(async () => {
      const summary = this.state.summary as WorldSummary;
      const command: Command = {
        commandId: commandIdSchema.parse(this.nextM2CommandId(summary, 'create-birth')),
        actorId: actorIdSchema.parse(summary.controllerId),
        expectedRevision: summary.revision,
        kind: 'create_birth',
        payload: {
          templateId: prompt.templateId,
          locationId: prompt.locationId,
          biologicalParentIds: prompt.biologicalParentIds.map((id) => actorIdSchema.parse(id)),
          socialParentIds: prompt.socialParentIds.map((id) => actorIdSchema.parse(id)),
        },
      };
      await this.applyNonMonthCommand(summary, command, `Created a child from ${prompt.templateId}.`);
    });
  }

  /** Starts one paired teaching activity through the deterministic M2 command. */
  async startTeaching(prompt: TeachingPrompt): Promise<void> {
    if (!this.m2WriteGuard('Teaching')) return;
    await this.run(async () => {
      const summary = this.state.summary as WorldSummary;
      const command: Command = {
        commandId: commandIdSchema.parse(this.nextM2CommandId(summary, 'start-teaching')),
        actorId: actorIdSchema.parse(summary.controllerId),
        expectedRevision: summary.revision,
        kind: 'start_teaching',
        payload: {
          teacherId: actorIdSchema.parse(prompt.teacherId),
          learnerId: actorIdSchema.parse(prompt.learnerId),
          skillId: prompt.skillId,
        },
      };
      await this.applyNonMonthCommand(
        summary,
        command,
        `Started teaching ${prompt.skillId} from ${prompt.teacherId} to ${prompt.learnerId}.`,
      );
    });
  }

  private m2WriteGuard(action: string): boolean {
    if (this.state.readOnly) {
      this.setStatus('warn', this.readOnlyWarning(action));
      return false;
    }
    if (!this.state.summary) {
      this.setStatus('warn', 'Create or load a world before using the scenario controls.');
      return false;
    }
    return true;
  }

  /**
   * A non-month command is only real to the user once it is durable. The new
   * head is stored before the world summary is refreshed, and a failed save
   * restores the previous durable head instead of showing an unsaved change.
   */
  private async applyNonMonthCommand(
    summary: WorldSummary,
    command: Command,
    successText: string,
  ): Promise<void> {
    let result: CommandResult;
    try {
      result = await this.client.command(command);
    } catch (error) {
      throw new Error(
        `${describeError(error)} (${failureContext('simulation', summary.seed, summary.revision, command.commandId)})`,
        { cause: error },
      );
    }

    if (result.status === 'rejected') {
      await this.refreshWorld();
      this.setStatus(
        'bad',
        `${result.code}: ${result.message} (${failureContext('simulation', summary.seed, summary.revision, command.commandId)})`,
      );
      return;
    }
    if (result.status === 'duplicate') {
      await this.refreshWorld();
      this.setStatus('warn', `Command already applied; revision stays at ${result.revision}.`);
      return;
    }
    if (result.status !== 'applied') {
      await this.refreshWorld();
      this.setStatus('warn', `Unexpected ${result.status} result for ${command.kind}.`);
      return;
    }

    try {
      await this.saveSnapshot('auto');
    } catch (error) {
      const context = failureContext('persistence', summary.seed, result.revision, command.commandId);
      if (!(await this.restoreDurableHead(summary))) return;
      if (error instanceof SaveConflictError) {
        this.setStatus(
          'warn',
          `Autosave conflict: ${error.message}. Load the newer save before continuing. (${context})`,
        );
        return;
      }
      if (!(error instanceof DurableSaveError)) throw error;
      const message = describeError(error);
      const failure: PersistenceFailureResult = {
        status: 'rejected',
        code: 'PERSISTENCE_FAILED',
        commandId: command.commandId,
        revision: summary.revision,
        message,
      };
      this.update({ lastPersistenceFailure: failure });
      this.setStatus('bad', `PERSISTENCE_FAILED: ${message} (revision=${result.revision}; ${context})`);
      return;
    }

    await this.refreshWorld();
    this.setStatus('ok', successText);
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
      const summary = this.state.summary as WorldSummary;
      try {
        await this.saveSnapshot('manual');
      } catch (error) {
        if (error instanceof SaveConflictError) {
          this.setStatus('bad', `Save conflict: ${error.message}`);
          return;
        }
        if (!(error instanceof DurableSaveError)) throw error;
        if (!(await this.restoreDurableHead(summary))) return;
        const message = describeError(error);
        const failure: PersistenceFailureResult = {
          status: 'rejected',
          code: 'PERSISTENCE_FAILED',
          commandId: null,
          revision: summary.revision,
          message,
        };
        this.update({ lastPersistenceFailure: failure });
        this.setStatus('bad', `PERSISTENCE_FAILED: ${message} (revision=${summary.revision}; subsystem=persistence)`);
      }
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
      const state = snapshot.value.state;
      // Export always carries the complete durable history, not just the rolling
      // 1,000-event window. A world that was never saved has no durable archive
      // yet; its state window is the complete history because a fresh M2 world
      // retains fewer than the rolling cap.
      const archived = await this.store.readArchivedObjectiveEvents?.(state.worldId);
      const durableEvents =
        archived === undefined || (archived.length === 0 && state.eventSequence > 0)
          ? state.events
          : archived;
      const archive = createPortableArchive(state, this.now(), durableEvents);
      const text = serializePortableArchive(archive);
      this.update({ lastExportText: text });
      this.setStatus('ok', `Exported revision ${state.revision}.`);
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
      let objectiveEvents: readonly WorldEvent[];
      try {
        const portable = parsePortableArchive(text);
        state = portable.state;
        objectiveEvents = portable.objectiveEvents;
      } catch (error) {
        // A too-large or non-JSON import is refused before any parse fallback.
        if (
          error instanceof ArchiveError &&
          (error.code === 'IMPORT_TOO_LARGE' || error.code === 'IMPORT_INVALID_JSON')
        ) {
          throw error;
        }
        // Legacy M0/M1 saves have no M2 objectiveHistory; classify them through
        // their frozen validators instead of pretending they are incomplete M2
        // exports. A malformed M2 save keeps its original diagnostic.
        let legacy;
        try {
          legacy = validateLegacyArchive(JSON.parse(text));
        } catch {
          throw error;
        }
        this.update({ pendingLegacyArchiveText: text });
        this.setStatus('warn', `Validated ${legacy.format.toUpperCase()} archive from engine ${legacy.archive.engineVersion}. Choose “Migrate imported archive” to create a new M2 timeline.`);
        return;
      }

      // The engine adopts the imported world only after the state and its whole
      // durable history commit together. A conflicting existing world rejects
      // here and nothing in the active session changes.
      const install = this.store.installPortableWorld;
      if (!install) throw new Error('This save store cannot install a portable archive');
      const previousWorldId = this.state.summary?.worldId;
      await this.claimWorld(state.worldId);
      const targetLockState = this.state.lockState;
      const lockNotice = this.lockNotice();
      if (lockNotice) {
        const importedTimelineNotice = targetLockState === 'locked'
          ? 'The imported timeline is read-only because another tab owns it.'
          : 'The imported timeline cannot be safely written because timeline locking is unavailable.';
        if (previousWorldId && previousWorldId !== state.worldId) {
          await this.claimWorld(previousWorldId);
          if (this.state.lockState !== 'owned') {
            this.setStatus('warn', `Import cancelled: ${importedTimelineNotice} Previous world lock restoration failed (${this.state.lockState}); the active world is read-only.`);
            return;
          }
          this.setStatus('warn', `Import cancelled: ${importedTimelineNotice} The previous world remains writable.`);
          return;
        } else if (!previousWorldId) {
          this.worldLock?.release();
          this.update({ lockState: 'none', readOnly: false });
          this.setStatus('warn', `Import cancelled: ${importedTimelineNotice} No world was changed.`);
          return;
        }
        this.setStatus('warn', `Import cancelled: ${importedTimelineNotice} The active world remains read-only.`);
        return;
      }

      let installed: Awaited<ReturnType<NonNullable<typeof install>>>;
      try {
        installed = await install.call(this.store, state, objectiveEvents);
      } catch (error) {
        if (previousWorldId && previousWorldId !== state.worldId) {
          await this.claimWorld(previousWorldId);
          if (this.state.lockState !== 'owned') {
            throw new Error(
              `${describeError(error)}. Previous world lock restoration failed (${this.state.lockState}); the active world is read-only.`,
              { cause: error },
            );
          }
        } else if (!previousWorldId) {
          this.worldLock?.release();
          this.update({ lockState: 'none', readOnly: false });
        }
        throw error;
      }

      this.update({ pendingAdvance: null });
      this.persistedRevisions.set(state.worldId, installed.revision);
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
      const worldId = this.state.summary?.worldId;
      const inspector = worldId === undefined
        ? result.value
        : await this.withArchivedHistory(worldId, result.value);
      this.update({ selectedCharacterId: characterId, characterInspector: inspector });
    } catch (error) {
      this.setStatus('bad', describeError(error));
    }
  }

  async exportLegacyWorld(worldId: string): Promise<string | undefined> {
    try {
      const text = await this.store.exportLegacyArchive(worldId);
      this.update({ lastExportText: text });
      this.setStatus('ok', `Exported original legacy archive for ${worldId}.`);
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
          this.setStatus('warn', 'A different legacy world already uses this identity; the source is preserved.');
          return;
        }
        throw error;
      }
      await this.claimWorld(migrated.worldId);
      this.update({ pendingAdvance: null });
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
      this.update({ pendingAdvance: null });
      this.persistedRevisions.set(migrated.worldId, migrated.state.revision);
      await this.client.initLoaded(migrated.state);
      await this.refreshWorld();
      await this.syncPersistedRevision(migrated.worldId);
      this.update({ pendingLegacyArchiveText: null });
      this.setStatus('ok', `Migrated imported legacy world to ${migrated.worldId}.`);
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
    this.update({ busy: true, lastPersistenceFailure: null });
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
      if (isCharacterInspector(inspector) && !('error' in inspector.value)) {
        characterInspector = await this.withArchivedHistory(summary.value.worldId, inspector.value);
      }
    }
    this.update({ summary: summary.value, events: events.value, characterRoster: roster.value, selectedCharacterId, characterInspector });
  }

  /**
   * The inspector's durable history. The rolling state window only retains the
   * newest 1,000 events, so events it already evicted are merged back from the
   * archive. Both sources are filtered to this character, deduplicated by
   * event id and ordered by sequence ascending.
   */
  private async withArchivedHistory(
    worldId: string,
    projection: CharacterInspectorProjection,
  ): Promise<CharacterInspectorProjection> {
    let archived: readonly WorldEvent[] = [];
    try {
      archived = (await this.store.readArchivedObjectiveEvents?.(worldId)) ?? [];
    } catch (error) {
      this.note('warn', `Archived history is unavailable: ${describeError(error)}`);
    }
    const characterId = projection.character.characterId;
    const byId = new Map<string, WorldEvent>();
    for (const event of archived) {
      if (eventNamesCharacter(event, characterId)) byId.set(event.id, event);
    }
    for (const event of projection.history) {
      if (eventNamesCharacter(event, characterId)) byId.set(event.id, event);
    }
    return {
      ...projection,
      history: [...byId.values()].sort((left, right) => left.sequence - right.sequence),
    };
  }

  private async saveSnapshot(mode: 'manual' | 'auto'): Promise<void> {
    const snapshot = await this.client.query(this.nextRequestId(), { kind: 'snapshot' });
    if (!isSnapshot(snapshot)) throw new Error('Worker returned an unexpected snapshot result');
    const state = snapshot.value.state;
    let outcome: SaveOutcome;
    try {
      outcome = await this.store.save(state, {
        expectedPreviousRevision: this.persistedRevisions.get(state.worldId) ?? null,
      });
    } catch (error) {
      if (error instanceof SaveConflictError) throw error;
      throw new DurableSaveError(error);
    }
    this.persistedRevisions.set(state.worldId, outcome.revision);
    try {
      const savedWorlds = await this.store.listWorlds();
      await this.updateSavedWorlds(savedWorlds);
    } catch (error) {
      this.note('warn', `Could not refresh saved worlds after saving: ${describeError(error)}`);
    }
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
  private async restoreDurableHead(summary: WorldSummary): Promise<boolean> {
    try {
      const result = await this.store.load(summary.worldId);
      if (result.status === 'loaded' || result.status === 'recovered') {
        this.persistedRevisions.set(summary.worldId, result.revision);
        await this.client.initLoaded(result.state);
      } else if (result.status === 'empty') {
        await this.client.initNew(summary.seed);
        await this.syncPersistedRevision(summary.worldId);
      } else {
        const reason = result.status === 'corrupt'
          ? result.problems.join('; ')
          : `incompatible engine ${result.storedEngineVersion}, schema ${result.storedSchemaVersion}`;
        throw new Error(reason);
      }
      await this.refreshWorld();
      return true;
    } catch (error) {
      this.update({
        summary: null,
        events: [],
        characterRoster: null,
        characterInspector: null,
        selectedCharacterId: null,
        pendingAdvance: null,
        lastPersistenceFailure: null,
      });
      this.setStatus('bad', `RECOVERY_FAILED: could not verify the durable head; the active world is blocked. ${describeError(error)}. Reload or switch worlds.`);
      return false;
    }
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
      if (world.compatibility !== 'incompatible' || (world.legacyM0 !== true && world.legacyM1 !== true)) continue;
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

  /**
   * A scenario command id is derived from the world, the authoritative
   * revision and its kind, so an identical retry from the same revision
   * deduplicates while a committed command always takes a fresh id.
   */
  private nextM2CommandId(summary: WorldSummary, kind: 'set-focus' | 'create-birth' | 'start-teaching'): string {
    return `ui-${summary.worldId}-${summary.revision}-${kind}`;
  }

  private nextRequestId(): string {
    this.counter += 1;
    return `req-${this.counter.toString(36)}`;
  }
}
