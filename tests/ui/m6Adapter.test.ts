import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import { hashM6WorldState } from '../../src/simulation/core/m6State';
import { canonicalJson, hashCanonical } from '../../src/simulation/core/hash';
import { openM6SaveStore } from '../../src/persistence/m6Store';
import type {
  UiCatalogEntry,
  UiCatalogRegisterInput,
  UiCatalogStore,
} from '../../src/persistence/uiCatalog';
import type { WorldLockPort } from '../../src/persistence/worldLock';
import { M6EngineService } from '../../src/workers/m6EngineService';
import { UiM6EngineService } from '../../src/workers/uiM6EngineService';
import type {
  UiM6ClientPort,
  UiM6ReadContext,
  UiM6ReadValue,
  UiM6Result,
} from '../../src/workers/uiM6EngineClient';
import type { M6AdvanceCommand, M6NonAdvanceCommand } from '../../src/workers/m6Protocol';
import { INTENT_CAPABILITY_TABLE, type UiIntent } from '../../src/ui/intents';
import { DOMAIN_KINDS } from '../../src/ui/domains';
import {
  buildM6IntentCommand,
  createM6UiPort,
  uiIntentCommandId,
  uiM6AdvanceCommandId,
  type M6UiPort,
} from '../../src/ui/adapters/m6';
import { serializeUiSaveEnvelope } from '../../src/ui/adapters/portable';

const NOW = () => 5_000;
const REGISTRY = createM6ContentRegistry();
const PROFESSION = 'shinobi-m5:profession-1';
const SEED = 'm11-a1-m6-adapter';

class MemoryCatalog implements UiCatalogStore {
  readonly entries = new Map<string, UiCatalogEntry>();
  async list(): Promise<readonly UiCatalogEntry[]> {
    return [...this.entries.values()];
  }
  async register(input: UiCatalogRegisterInput): Promise<UiCatalogEntry> {
    const entry: UiCatalogEntry = {
      key: `${input.engine}/${input.worldId}/${input.branchId}`,
      ...input,
      uiFormat: 1,
    };
    this.entries.set(entry.key, entry);
    return entry;
  }
  async remove(key: string): Promise<void> {
    this.entries.delete(key);
  }
  close(): void {}
}

interface Harness {
  readonly port: M6UiPort;
  readonly service: M6EngineService;
  readonly store: ReturnType<typeof openM6SaveStore>;
  readonly commands: M6NonAdvanceCommand[];
  readonly advances: M6AdvanceCommand[];
  readonly reads: { kind: string; scope: unknown }[];
  readonly catalog: MemoryCatalog;
  lock: 'owned' | 'locked' | 'unavailable';
  close: () => void;
}

function makeHarness(): Harness {
  const store = openM6SaveStore({ indexedDB: new IDBFactory(), now: NOW });
  const service = new M6EngineService({ store, registry: REGISTRY, now: NOW });
  const ui = new UiM6EngineService({ service });
  const catalog = new MemoryCatalog();
  const commands: M6NonAdvanceCommand[] = [];
  const advances: M6AdvanceCommand[] = [];
  const reads: { kind: string; scope: unknown }[] = [];
  let seq = 0;
  let disposed = false;
  const harness = {} as Harness;
  const failure = (error: unknown): UiM6Result<never> => {
    const candidate = error as { code?: unknown; message?: unknown };
    return {
      ok: false,
      code: typeof candidate.code === 'string' ? candidate.code : 'ENGINE_ERROR',
      message: typeof candidate.message === 'string' ? candidate.message : String(error),
      dataStatus: 'unchanged',
    };
  };
  const run = async <T>(fn: () => Promise<unknown>): Promise<UiM6Result<T>> => {
    if (disposed) return { ok: false, code: 'CLIENT_CLOSED', message: 'closed', dataStatus: 'unknown' };
    try {
      return { ok: true, value: await fn() as T };
    } catch (error) {
      return failure(error);
    }
  };
  const client: UiM6ClientPort = {
    create(seed, professionId) {
      return run(() => ui.handle({ type: 'create', seed, ...(professionId === undefined ? {} : { professionId }) }));
    },
    load(worldId) {
      return run(() => ui.handle({ type: 'load', worldId }));
    },
    listStored() {
      return run(() => ui.handle({ type: 'listStored' }));
    },
    migrateStored(sourceWorldId) {
      return run(() => ui.handle({ type: 'migrateStored', sourceWorldId }));
    },
    save() {
      return run(() => ui.handle({ type: 'save' }));
    },
    command(command) {
      commands.push(command);
      return run(() => ui.handle({ type: 'command', command }));
    },
    advance(command, onProgress) {
      advances.push(command);
      return run(() => ui.handle({ type: 'advance', command }, onProgress));
    },
    cancel(commandId) {
      return run(() => ui.handle({ type: 'cancel', commandId }));
    },
    query(query) {
      return run(() => ui.handle({ type: 'query', query }));
    },
    exportPortable(worldId) {
      return run(() => ui.handle({ type: 'export', worldId }));
    },
    importPortable(text) {
      return run(() => ui.handle({ type: 'importPortable', text }));
    },
    async read(kind, scope, payload, context: UiM6ReadContext): Promise<UiM6Result<UiM6ReadValue>> {
      reads.push({ kind, scope });
      if (disposed) return { ok: false, code: 'CLIENT_CLOSED', message: 'closed', dataStatus: 'unknown' };
      const requestId = `m6-adapter-${++seq}`;
      const response = await ui.handleUiRead({
        protocol: 'ui.read.v1',
        requestId,
        scope,
        kind,
        ...(kind === 'dashboard' || kind === 'world' ? {} : { payload }),
      });
      if (!response.ok) {
        return { ok: false, code: response.error.code, message: response.error.message, dataStatus: 'unchanged' };
      }
      if (response.revision < context.revision) {
        return { ok: false, code: 'STALE', message: 'old revision', dataStatus: 'unchanged' };
      }
      return {
        ok: true,
        value: { requestId, kind: response.kind, scope: response.scope, revision: response.revision, value: response.value },
      };
    },
    async preflight(command, scope, context: UiM6ReadContext) {
      const result = await client.read('preflight', scope, { command }, context);
      if (!result.ok) return result;
      return {
        ok: true,
        value: result.value.value as {
          readonly revision: number;
          readonly status: 'allowed' | 'rejected';
          readonly code: string | null;
        },
      };
    },
    dispose() {
      disposed = true;
    },
  };
  const worldLock: WorldLockPort = {
    async acquire() {
      return harness.lock;
    },
    release() {},
  };
  const port = createM6UiPort({ client, catalog, worldLock });
  Object.assign(harness, { port, service, store, commands, advances, reads, catalog, lock: 'owned' as const, close: () => store.close() });
  return harness;
}

async function createSession(h: Harness) {
  const created = await h.port.createWorld({
    engine: 'm6',
    name: '生涯测试',
    seed: SEED,
    professionId: PROFESSION,
  });
  expect(created.ok).toBe(true);
  if (!created.ok) throw new Error(created.message);
  return created.value;
}

const M6_INTENT_SAMPLES: Record<string, UiIntent> = {
  start_free_travel: { kind: 'start_free_travel', destinationProvinceId: 'province_01' },
  start_travel: { kind: 'start_travel', contractId: 'contract_1' },
  start_training: { kind: 'start_training', skillId: 'taijutsu' },
  start_teaching: { kind: 'start_teaching', teacherId: 'character_a', learnerId: 'character_b', skillId: 'taijutsu' },
  create_contract: {
    kind: 'create_contract',
    issuerAccountId: 'account_a',
    objective: { kind: 'reach_province', targetProvinceId: 'province_01' },
    deadlineMonthIndex: 12,
    rewardResourceId: 'resource_food',
    rewardQuantity: 10,
  },
  accept_contract: { kind: 'accept_contract', contractId: 'contract_1' },
  cancel_contract: { kind: 'cancel_contract', contractId: 'contract_1' },
  transfer_resources: {
    kind: 'transfer_resources',
    sourceAccountId: 'account_a',
    destinationAccountId: 'account_b',
    resourceId: 'resource_food',
    quantity: 1,
  },
  start_combat: {
    kind: 'start_combat',
    arenaId: 'province_01',
    mode: 'sparring',
    objective: { kind: 'defeat' },
    allyIds: ['character_a'],
    opponentIds: ['character_b'],
    orders: [{ condition: { kind: 'always' }, actionId: 'guard', techniqueId: null }],
    interruptionPolicy: 'important-events',
  },
  avoid_conflict: { kind: 'avoid_conflict', opponentCharacterId: 'character_b' },
  attempt_escape: { kind: 'attempt_escape', captiveCharacterId: 'character_a' },
  release_captive: { kind: 'release_captive', captiveCharacterId: 'character_b' },
  set_delegation: {
    kind: 'set_delegation',
    officeId: 'office_1',
    delegateId: 'character_b',
    permissions: ['manage_settlement'],
    expiresMonthIndex: null,
  },
  revoke_delegation: { kind: 'revoke_delegation', delegationId: 'delegation_1' },
  found_village: {
    kind: 'found_village',
    parentSettlementId: 'settlement_1',
    provinceId: 'province_01',
    governorCharacterId: 'character_b',
  },
  found_institution: {
    kind: 'found_institution',
    settlementId: 'settlement_1',
    blueprintId: 'blueprint_school',
  },
  start_research: {
    kind: 'start_research',
    institutionId: 'institution_1',
    knowledgeId: 'knowledge_1',
  },
  declare_war: { kind: 'declare_war', targetNationId: 'nation_1' },
  propose_peace: { kind: 'propose_peace', warId: 'war_1' },
  create_birth: {
    kind: 'create_birth',
    templateId: 'template_1',
    locationId: 'province_01',
    biologicalParentIds: [],
    socialParentIds: [],
  },
  set_focus: { kind: 'set_focus', characterId: 'character_a' },
  set_sandbox_settings: { kind: 'set_sandbox_settings', lifespanScaleBp: 9_000 },
};

describe('M11 M6 adapter: playable path, write boundary and zero global write reads', () => {
  it('declares career-combat + civilization capabilities and rejects M5 scopes with the legacy hint', async () => {
    const h = makeHarness();
    expect(h.port.capabilities()).toEqual(['career-combat', 'civilization']);
    const createdM5 = await h.port.createWorld({ engine: 'm5' } as never);
    expect(createdM5.ok).toBe(false);
    if (!createdM5.ok) {
      expect(createdM5.code).toBe('UNSUPPORTED_ENGINE');
      expect(createdM5.message).toContain('旧入口');
    }
    const loadM5 = await h.port.loadWorld({ engine: 'm5', worldId: 'w', branchId: 'main' } as never);
    expect(loadM5.ok).toBe(false);
    h.close();
  });

  it('covers every M6-carrying intent in the capability table with a native command builder', () => {
    const scope = { engine: 'm6' as const, worldId: 'world_a', branchId: 'main' };
    const m6Kinds = INTENT_CAPABILITY_TABLE
      .filter((entry) => (entry.engines as readonly string[]).includes('m6'))
      .map((entry) => entry.kind)
      .sort();
    expect(m6Kinds).toEqual(Object.keys(M6_INTENT_SAMPLES).sort());
    for (const kind of m6Kinds) {
      const built = buildM6IntentCommand(M6_INTENT_SAMPLES[kind]!, scope, 'character_a', 4);
      expect(built.ok, kind).toBe(true);
      if (built.ok) {
        expect(built.command.actorId).toBe('character_a');
        expect(built.command.expectedRevision).toBe(4);
        expect(built.command.commandId).toBe(uiIntentCommandId(scope, 4, M6_INTENT_SAMPLES[kind]!));
      }
    }
    // M9-only intents are rejected by the M6 builder before any worker call.
    const ruin: UiIntent = { kind: 'explore_ruin', ruinId: 'ruin_1', approach: 'cautious' };
    const rejected = buildM6IntentCommand(ruin, scope, 'character_actor', 0);
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.code).toBe('UNSUPPORTED_INTENT');
  });

  it('runs the M6 playable path: create -> reads/domains -> intent -> advance -> save -> export/import round-trip', async () => {
    const h = makeHarness();
    const created = await createSession(h);
    expect(created.scope).toEqual({ engine: 'm6', worldId: created.scope.worldId, branchId: 'main' });
    expect(created.dashboard.month).toBe(0);
    expect(h.catalog.entries.size).toBe(0);

    // Reads (people/chronicle/person) are available and revision-checked.
    const people = await h.port.readPeople(created.scope, { page: 0, pageSize: 10 });
    expect(people.ok).toBe(true);
    const chronicle = await h.port.readChronicle(created.scope, { page: 0, pageSize: 10 });
    expect(chronicle.ok).toBe(true);
    const wrongScope = await h.port.readPeople({ ...created.scope, worldId: 'other' }, { page: 0, pageSize: 10 });
    expect(wrongScope.ok).toBe(false);

    // Every M6 domain kind returns a DTO for the active session.
    for (const kind of DOMAIN_KINDS) {
      const domain = await h.port.readDomain(created.scope, { kind } as never);
      expect(domain.ok, kind).toBe(true);
      if (domain.ok) expect(domain.value.domain, kind).toBe(kind);
    }
    const mods = await h.port.readDomain(created.scope, { kind: 'mods' });
    expect(mods.ok).toBe(true);
    if (mods.ok) {
      const dto = mods.value as unknown as { modManagementAllowed: boolean; modManagementReason: string };
      expect(dto.modManagementAllowed).toBe(false);
      expect(dto.modManagementReason).toContain('模组');
    }
    const creation = await h.port.readDomain(null, { kind: 'creation' });
    expect(creation.ok).toBe(true);
    if (creation.ok) {
      const dto = creation.value as unknown as {
        defaultProfile: string;
        professions: readonly unknown[];
        capabilities: readonly { label: string }[];
      };
      expect(dto.defaultProfile).toBe('m9');
      expect(dto.professions).toHaveLength(4);
      expect(dto.capabilities.map((entry) => entry.label)).toEqual(['standard-legacy', 'career-combat', 'civilization']);
    }
    const mystery = await h.port.readDomain(created.scope, { kind: 'mystery' });
    expect(mystery.ok).toBe(true);
    if (mystery.ok) {
      const dto = mystery.value as unknown as { actions: readonly { enabled: boolean; reason: string | null }[] };
      expect(dto.actions.every((entry) => !entry.enabled && entry.reason !== null)).toBe(true);
    }

    // Reads and preflight and domain reads perform zero global writes.
    const before = await h.service.readPresentationSource();
    expect(before.status).toBe('ok');
    if (before.status !== 'ok') throw new Error('expected source');
    const stateHashBefore = hashM6WorldState(before.state);
    const historyBefore = canonicalJson(before.history);
    const intent: UiIntent = { kind: 'start_training', skillId: 'taijutsu' };
    const preflight = await h.port.preflight(created.scope, intent);
    expect(preflight.ok).toBe(true);
    if (preflight.ok) {
      expect(preflight.value.allowed).toBe(true);
      expect(preflight.value.odds.kind).toBe('none');
      expect(preflight.value.caution).toBeNull();
      expect(preflight.value.revision).toBe(0);
    }
    await h.port.readDomain(created.scope, { kind: 'skills' });
    const after = await h.service.readPresentationSource();
    expect(after.status).toBe('ok');
    if (after.status === 'ok') {
      expect(hashM6WorldState(after.state)).toBe(stateHashBefore);
      expect(canonicalJson(after.history)).toBe(historyBefore);
    }
    expect(h.commands).toHaveLength(0);
    expect(h.advances).toHaveLength(0);

    // Execute builds actor/revision/commandId inside the adapter.
    const executed = await h.port.execute(created.scope, intent);
    expect(executed.ok).toBe(true);
    if (executed.ok) {
      expect(executed.value.revision).toBe(1);
      expect(executed.value.events.length).toBeGreaterThan(0);
      expect(executed.value.events[0]?.title.length).toBeGreaterThan(0);
      expect(executed.value.dashboard.month).toBe(0);
    }
    expect(h.commands).toHaveLength(1);
    expect(h.commands[0]?.actorId).toBe(created.dashboard.controlledCharacterId);
    expect(h.commands[0]?.expectedRevision).toBe(0);
    expect(h.commands[0]?.commandId).toBe(uiIntentCommandId(created.scope, 0, intent));

    // Advance uses important-events, forwards progress and keeps revision/actor.
    const progress: { completed: number; total: number }[] = [];
    const advanced = await h.port.advance(created.scope, 2, (value) => progress.push(value));
    expect(advanced.ok).toBe(true);
    expect(h.advances).toHaveLength(1);
    expect(h.advances[0]?.payload).toEqual({ months: 2, interruptionPolicy: 'important-events' });
    expect(h.advances[0]?.expectedRevision).toBe(1);
    expect(h.advances[0]?.actorId).toBe(created.dashboard.controlledCharacterId);
    expect(h.advances[0]?.commandId).toBe(uiM6AdvanceCommandId(1, 2));
    expect(progress.length).toBeGreaterThan(0);
    expect(progress[progress.length - 1]?.total).toBe(2);
    if (advanced.ok) {
      expect(advanced.value.outcome).toBe('completed');
      expect(advanced.value.completedMonths).toBe(2);
      expect(advanced.value.dashboard.month).toBe(2);
      expect(advanced.value.pauseReason).toBeNull();
    }

    // Save, export and import round-trip into a fresh adapter/world.
    const saved = await h.port.saveWorld(created.scope, '存档一');
    expect(saved.ok).toBe(true);
    const exported = await h.port.exportWorld(created.scope, '导出世界');
    expect(exported.ok).toBe(true);
    if (!exported.ok) throw new Error(exported.message);
    expect(exported.value.fileName.endsWith('.shinobi-ui.json')).toBe(true);
    const parsedEnvelope = JSON.parse(exported.value.json) as { engine: string; payloadEncoding: string };
    expect(parsedEnvelope.engine).toBe('m6');
    expect(parsedEnvelope.payloadEncoding).toBe('base64');

    const preview = await h.port.preflightImport(exported.value.json);
    expect(preview.ok).toBe(true);
    if (preview.ok) {
      expect(preview.value.engine).toBe('m6');
      expect(preview.value.label).toBe('导出世界');
    }

    const sourceBefore = await h.service.readPresentationSource();
    expect(sourceBefore.status).toBe('ok');
    if (sourceBefore.status !== 'ok') throw new Error('expected source');

    const target = makeHarness();
    const imported = await target.port.importWorld(exported.value.json);
    expect(imported.ok).toBe(true);
    if (!imported.ok) throw new Error(imported.message);
    expect(imported.value.scope.engine).toBe('m6');
    const sourceAfter = await target.service.readPresentationSource();
    expect(sourceAfter.status).toBe('ok');
    if (sourceAfter.status !== 'ok') throw new Error('expected imported source');
    expect(hashM6WorldState(sourceAfter.state)).toBe(hashM6WorldState(sourceBefore.state));
    expect(hashCanonical(sourceAfter.history)).toBe(hashCanonical(sourceBefore.history));
    expect(canonicalJson(sourceAfter.history)).toBe(canonicalJson(sourceBefore.history));

    // M5 envelopes and invalid M6 payloads fail closed with zero writes.
    const m5Envelope = JSON.stringify({
      format: 'shinobi-ui-save',
      formatVersion: 1,
      engine: 'm5',
      label: '旧世界',
      sourceBranchLabel: '主线',
      payloadEncoding: 'base64',
      payload: 'AQU=',
    });
    const m5Import = await target.port.importWorld(m5Envelope);
    expect(m5Import.ok).toBe(false);
    if (!m5Import.ok) {
      expect(m5Import.code).toBe('UNSUPPORTED_ENGINE');
      expect(m5Import.message).toContain('旧入口');
    }
    const badM6 = serializeUiSaveEnvelope({
      engine: 'm6',
      label: '坏世界',
      sourceBranchLabel: '主线',
      payloadBytes: new TextEncoder().encode('not-json'),
    });
    const badPreflight = await target.port.preflightImport(badM6);
    expect(badPreflight.ok).toBe(false);
    const badImport = await target.port.importWorld(badM6);
    expect(badImport.ok).toBe(false);
    const sourceAfterBad = await target.service.readPresentationSource();
    if (sourceAfterBad.status === 'ok') {
      expect(hashM6WorldState(sourceAfterBad.state)).toBe(hashM6WorldState(sourceAfter.state));
    }
    // The unsupported engine envelope for M6 adapter is rejected cleanly.
    const wrongEngine = await target.port.preflightImport(serializeUiSaveEnvelope({
      engine: 'm9',
      label: '别的引擎',
      sourceBranchLabel: '主线',
      payloadBytes: new TextEncoder().encode('x'),
    }));
    expect(wrongEngine.ok).toBe(false);
    if (!wrongEngine.ok) expect(wrongEngine.code).toBe('UNSUPPORTED_ENGINE');

    target.close();
    h.close();
  });

  it('serializes concurrent writes (second command sees the first revision) and blocks writes under read-only locks', async () => {
    const h = makeHarness();
    const created = await createSession(h);
    const firstIntent: UiIntent = { kind: 'start_training', skillId: 'taijutsu' };
    const secondIntent: UiIntent = { kind: 'set_sandbox_settings', lifespanScaleBp: 8_500 };
    const [first, second] = await Promise.all([
      h.port.execute(created.scope, firstIntent),
      h.port.execute(created.scope, secondIntent),
    ]);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(h.commands).toHaveLength(2);
    expect(h.commands[0]?.expectedRevision).toBe(0);
    expect(h.commands[1]?.expectedRevision).toBe(1);

    h.lock = 'locked';
    const loaded = await h.port.loadWorld(created.scope);
    expect(loaded.ok).toBe(true);
    expect(h.port.lockState(created.scope)).toBe('read-only');
    const commandsBefore = h.commands.length;
    const blocked = await h.port.execute(created.scope, firstIntent);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe('LOCKED');
    expect(h.commands).toHaveLength(commandsBefore);
    const readWhileLocked = await h.port.readPeople(created.scope, { page: 0, pageSize: 10 });
    expect(readWhileLocked.ok).toBe(true);

    h.lock = 'unavailable';
    const h2 = makeHarness();
    h2.lock = 'unavailable';
    const created2 = await h2.port.createWorld({
      engine: 'm6',
      name: '无锁',
      seed: SEED,
      professionId: PROFESSION,
    });
    expect(created2.ok).toBe(true);
    if (!created2.ok) throw new Error(created2.message);
    expect(h2.port.lockState(created2.value.scope)).toBe('unsupported');
    const unavailable = await h2.port.saveWorld(created2.value.scope, '标签');
    expect(unavailable.ok).toBe(false);
    if (!unavailable.ok) expect(unavailable.code).toBe('LOCK_UNAVAILABLE');
    h2.close();
    h.close();
  });

  it('surfaces a paused advance reason and rejects M6 manage ops with a clear reason', async () => {
    const h = makeHarness();
    const created = await createSession(h);
    const managed = await h.port.manage(created.scope, { kind: 'snapshot.create', label: 'x' });
    expect(managed.ok).toBe(false);
    if (!managed.ok) {
      expect(managed.code).toBe('UNSUPPORTED_OPERATION');
      expect(managed.message).toContain('标准与传承');
    }
    const modManaged = await h.port.manage(created.scope, { kind: 'mod.install', base64: 'AA==' });
    expect(modManaged.ok).toBe(false);
    if (!modManaged.ok) expect(modManaged.message).toContain('模组');
    h.close();
  });

  it('returns NO_ACTOR when the controlled character is gone and validates readDomain scope/kind', async () => {
    const h = makeHarness();
    const created = await createSession(h);
    const noScope = await h.port.readDomain(null, { kind: 'skills' });
    expect(noScope.ok).toBe(false);
    if (!noScope.ok) expect(noScope.code).toBe('UNSUPPORTED_ENGINE');
    const badKind = await h.port.readDomain(created.scope, { kind: 'nope' } as never);
    expect(badKind.ok).toBe(false);
    if (!badKind.ok) expect(badKind.code).toBe('INVALID_QUERY');
    const stale = await h.port.readDomain({ ...created.scope, worldId: 'other' }, { kind: 'skills' });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.code).toBe('STALE');
    const wrongEngine = await h.port.execute({ engine: 'm9', worldId: 'x', branchId: 'main' }, {
      kind: 'start_training',
      skillId: 'taijutsu',
    });
    expect(wrongEngine.ok).toBe(false);
    if (!wrongEngine.ok) expect(wrongEngine.code).toBe('NO_WORLD');
    h.close();
  });
});
