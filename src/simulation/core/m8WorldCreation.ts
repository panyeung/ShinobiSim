import { canonicalJson, sha256Hex } from './hash';
import { formatSequenceId } from './ids';
import { createM7World } from './m7WorldCreation';
import { M7_ENGINE_VERSION, M7_SCHEMA_VERSION, type M7WorldState } from './m7Types';
import { createM8ContentRegistry, m8Content } from './m8Content';
import {
  deriveM8ControllerId,
  deriveM8WorldId,
} from './m8State';
import {
  M8_CONTENT_PACK_VERSION,
  M8_ENGINE_VERSION,
  M8_EVENT_FORMAT_VERSION,
  M8_MAX_EVENTS,
  M8_SCHEMA_VERSION,
  m8EmittedEventSchema,
  type M8Origin,
  type M8WorldState,
} from './m8Types';
import { validateM8WorldState } from './m8Engine';
import type { ContentRegistry } from './registry';

export interface CreateM8WorldOptions {
  readonly seed: string;
  readonly registry?: ContentRegistry;
  readonly professionId?: string | null;
}

/**
 * Target origin for the M7→M8 upgrade:
 *   - `new` / `historical:<N>` are passed through to the v8 marker and identity;
 *   - `migrated` derives `migrated:<migrationId>` with the frozen M7 formula
 *     (M7→M8 migration precedent; also the default when no origin is given).
 */
export type UpgradeM7StateToM8Origin = M8Origin | 'migrated';

export interface UpgradeM7StateToM8Options {
  readonly registry?: ContentRegistry;
  /** Target origin (default `migrated`, matching `upgradeM6StateToM7`). */
  readonly origin?: UpgradeM7StateToM8Origin;
  /** Optional precomputed history digest; otherwise derived from the M7 archive window. */
  readonly sourceHistoryDigest?: string;
}

function assertM7Source(m7State: M7WorldState): void {
  const view = m7State as unknown as { readonly schemaVersion?: unknown; readonly engineVersion?: unknown };
  if (view.schemaVersion !== M7_SCHEMA_VERSION || view.engineVersion !== M7_ENGINE_VERSION) {
    throw new Error(`M8 upgrade requires an M7 schema-9 source (got schema ${String(view.schemaVersion)}, engine ${String(view.engineVersion)})`);
  }
}

/**
 * Pure M7→M8 upgrade shared by fresh M8 world creation, historical-start
 * creation and the C5b M7→M8 migration (design §2.2, §4.2 I-22).
 *
 * Only the version literals, identity (`worldId`/`controllerId`), `origin`,
 * `content`, the appended v8 `world_upgraded` marker, `eventSequence`,
 * `worldUpgradedSequence`, `diagnostics` and `currentMonthEventCount` change.
 * Every M7 state slice (`characters`, `economy`, `politics`, `civics`,
 * `supernatural`, `relationships`, `memories`, ...) is kept byte-for-byte and
 * the source state is never mutated. The result is validated by the strict
 * schema-10 checker (transient prehistory months of a `historical:<N>` world
 * are the single documented exception).
 */
export function upgradeM7StateToM8(
  m7State: M7WorldState,
  options: UpgradeM7StateToM8Options = {},
): M8WorldState {
  assertM7Source(m7State);
  const registry = options.registry ?? createM8ContentRegistry();
  m8Content(registry);
  const manifest = registry.manifest();
  const origin = options.origin ?? 'migrated';

  const historyEvents = m7State.events.filter((event) =>
    event.sequence >= m7State.archiveFloorSequence && event.sequence <= m7State.eventSequence);
  const sourceHistoryDigest = options.sourceHistoryDigest
    ?? sha256Hex(canonicalJson({
      archiveFloorSequence: m7State.archiveFloorSequence,
      legacyEventsUnavailable: m7State.legacyEventsUnavailable,
      events: historyEvents,
    }));
  const migrationId = sha256Hex(canonicalJson([
    m7State.worldId,
    m7State.archiveFloorSequence,
    m7State.legacyEventsUnavailable,
    sourceHistoryDigest,
    manifest.hash,
  ]));
  const targetOrigin = origin === 'migrated' ? `migrated:${migrationId}` : origin;
  const worldId = deriveM8WorldId({ contentHash: manifest.hash, seed: m7State.seed, origin: targetOrigin });
  const controllerId = deriveM8ControllerId(worldId, m7State.seed);
  const monthIndex = m7State.clock.monthIndex;
  const markerSequence = m7State.eventSequence + 1;

  const marker = m8EmittedEventSchema.parse({
    eventFormatVersion: M8_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', markerSequence),
    monthIndex,
    sequence: markerSequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId: m7State.worldId,
      sourceEngineVersion: M7_ENGINE_VERSION,
      sourceSchemaVersion: M7_SCHEMA_VERSION,
      sourceArchiveFloorSequence: m7State.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m7State.legacyEventsUnavailable,
      sourceHistoryDigest,
      targetEngineVersion: M8_ENGINE_VERSION,
      targetSchemaVersion: M8_SCHEMA_VERSION,
      targetOrigin,
      targetContentVersion: M8_CONTENT_PACK_VERSION,
      targetContentHash: manifest.hash,
      migrationId,
    },
  });

  const allEvents = [
    ...(m7State.events as unknown as M8WorldState['events']),
    marker,
  ];
  const retained = allEvents.slice(-M8_MAX_EVENTS);
  const retainedCurrentMonth = retained.filter((event) => event.monthIndex === monthIndex);
  const candidate = {
    ...(structuredClone(m7State) as unknown as Record<string, unknown>),
    schemaVersion: M8_SCHEMA_VERSION,
    engineVersion: M8_ENGINE_VERSION,
    worldId,
    controllerId,
    origin: targetOrigin,
    content: manifest,
    events: retained,
    eventSequence: markerSequence,
    worldUpgradedSequence: markerSequence,
    diagnostics: {
      ...m7State.diagnostics,
      eventsDropped: markerSequence - retained.length,
    },
    currentMonthEventCount: retainedCurrentMonth.length,
  } as unknown as M8WorldState;

  const problems = validateM8WorldState(candidate);
  if (problems !== null) {
    throw new Error(`M8 world is invalid: ${problems
      .map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`).join('; ')}`);
  }
  return candidate;
}

/**
 * Creates a fresh schema-10 M8 world with `origin: 'new'`: the frozen M7
 * bootstrap chain (M5 self-bootstrap + v4…v7 marker chain + 12 M7 init events)
 * plus the single v8 `world_upgraded` marker. Role IDs stay the base-derived
 * strings; the M8 identity is re-derived from the M8 manifest and origin.
 */
export function createM8World(options: CreateM8WorldOptions): M8WorldState {
  const seed = options.seed.trim();
  if (seed.length === 0 || seed.length > 128) {
    throw new Error('World seed must contain between 1 and 128 characters');
  }
  const registry = options.registry ?? createM8ContentRegistry();
  const m7 = createM7World({
    seed,
    registry,
    ...(options.professionId === undefined ? {} : { professionId: options.professionId }),
  });
  return upgradeM7StateToM8(m7, { registry, origin: 'new' });
}
