/**
 * Generates the frozen M3/M4/M5 portable archive fixtures and the absolute
 * compatibility pins (`tests/fixtures/compat-expected.json`).
 *
 * Every fixture byte comes from the repository's real writers; no JSON is
 * hand-authored. Re-running the script is byte-reproducible because every
 * seed, export timestamp and month count is a fixed constant.
 *
 * Usage: npx tsx tools/gen-compat-fixtures.mts
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  createM6PortableArchive,
  parseM6PortableArchive,
  serializeM6PortableArchive,
} from '../src/persistence/m6Archive';
import { migrateM5WorldToM6 } from '../src/persistence/m6Migration';
import {
  createM3PortableArchive,
  parseM3PortableArchive,
  serializeM3PortableArchive,
} from '../src/persistence/archive';
import {
  createM4PortableArchive,
  parseM4PortableArchive,
  serializeM4PortableArchive,
} from '../src/persistence/m4Archive';
import {
  createM5PortableArchive,
  parseM5PortableArchive,
  serializeM5PortableArchive,
} from '../src/persistence/m5Archive';
import { validateM0Archive } from '../src/persistence/legacyM0';
import { validateM1Archive } from '../src/persistence/legacyM1';
import { createM4World } from '../src/persistence/m4Migration';
import {
  migrateM0ArchiveToM5,
  migrateM1ArchiveToM5,
  migrateM2SourceToM5,
  migrateM3WorldToM5,
  migrateM4WorldToM5,
} from '../src/persistence/m5Migration';
import { normalizeM2Source } from '../src/persistence/m3Source';
import {
  createM7PortableArchive,
  parseM7PortableArchive,
  serializeM7PortableArchive,
} from '../src/persistence/m7Archive';
import { migrateM6WorldToM7 } from '../src/persistence/m7Migration';
import { advanceM3Month, executeCommand, type M3ArchiveBudgetContext } from '../src/simulation/core/engine';
import { advanceM4Month, type M4ArchiveBudgetContext } from '../src/simulation/core/m4Engine';
import { advanceM5Month } from '../src/simulation/core/m5Engine';
import { advanceM6Month } from '../src/simulation/core/m6Engine';
import { advanceM7Month, executeM7Command, type M7ArchiveBudgetContext } from '../src/simulation/core/m7Engine';
import { hashCanonical } from '../src/simulation/core/hash';
import { compareStableIds, deriveStableId } from '../src/simulation/core/ids';
import { createM5ContentRegistry } from '../src/simulation/core/m5Content';
import { createM6ContentRegistry } from '../src/simulation/core/m6Content';
import { createM7ContentRegistry, m7Content } from '../src/simulation/core/m7Content';
import { hashM5WorldState, M5_OFFICE_PROVINCE_BY_ID } from '../src/simulation/core/m5State';
import { hashM6WorldState } from '../src/simulation/core/m6State';
import { hashM7WorldState } from '../src/simulation/core/m7State';
import { createM6World } from '../src/simulation/core/m6WorldCreation';
import { createM7World } from '../src/simulation/core/m7WorldCreation';
import { M6_EVENT_BUDGET_CLASSES } from '../src/simulation/core/m6Types';
import type { M5ArchiveEvent } from '../src/simulation/core/m5Types';
import type { M6ArchiveEvent } from '../src/simulation/core/m6Types';
import type { M7ArchiveEvent, M7WorldState } from '../src/simulation/core/m7Types';
import type { M7BudgetClass, M7BudgetEmission, M7BudgetSource } from '../src/simulation/core/m7Budget';
import { derivePoliticsAuthority } from '../src/simulation/politics/authority';
import { createM4Registry, m4Content } from '../src/simulation/core/m4Content';
import { createM1Registry, createM3MapRegistry } from '../src/simulation/core/registry';
import { createM3World, createWorld } from '../src/simulation/core/state';
import { createM5World } from '../src/simulation/core/m5WorldCreation';
import { M5RunArchiveTracker } from './m5-harness';
import { m6NextArchive } from './m6-harness';

const EXPORTED_AT_EPOCH_MS = 1_700_000_000_000;
const MONTHS = 3;
const M2_SEED = 'compat-m2-1';
const M3_SEED = 'compat-m3-1';
const M4_SEED = 'compat-m4-1';
const M5_SEED = 'compat-m5-1';
const M6_SEED = 'compat-m6-1';
const M6_MONTHS = 36;
const M7_SEED = 'compat-m7-6';
const M7_MONTHS = 36;
const FIXTURES_DIR = path.join(process.cwd(), 'tests', 'fixtures');

const M5_REGISTRY = createM5ContentRegistry();
const M5_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };
const M6_REGISTRY = createM6ContentRegistry();
const M6_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };
const M7_REGISTRY = createM7ContentRegistry();
const M7_OPTIONS = { content: m7Content(M7_REGISTRY) };
const M7_SETTLEMENT_IDS = ['shinobi-m3:settlement-s1', 'shinobi-m3:settlement-s2', 'shinobi-m3:settlement-s3',
  'shinobi-m3:settlement-s4', 'shinobi-m3:settlement-s5', 'shinobi-m3:settlement-s6'] as const;

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function frozenM4OfficeProvinces(): Readonly<Record<string, string>> {
  const registry = createM4Registry();
  const content = m4Content(registry);
  return Object.fromEntries(registry.m3Map().offices.map((office) => {
    const provinceId = content.combatProvinceByOffice(office.officeId);
    if (provinceId === null) throw new Error(`Frozen M4 content lacks a province for ${office.officeId}`);
    return [office.officeId, provinceId] as const;
  }));
}

function nextM3Archive(state: ReturnType<typeof createM3World>): M3ArchiveBudgetContext {
  const targetMonthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    }])),
    budget: {
      monthIndex: targetMonthIndex,
      targetMonthStatus: 'next',
      legacyEventCount: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger
        .filter((entry) => entry.monthIndex >= targetMonthIndex - 1).length,
    },
  };
}

function advanceM3Months(state: ReturnType<typeof createM3World>, months: number): ReturnType<typeof createM3World> {
  let current = state;
  for (let month = 0; month < months; month += 1) {
    const outcome = advanceM3Month({
      state: current,
      archive: nextM3Archive(current),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status !== 'applied') throw new Error(`M3 month did not apply: ${outcome.result.status}`);
    current = outcome.state;
  }
  return current;
}

function nextM4Archive(state: ReturnType<typeof createM4World>): M4ArchiveBudgetContext {
  const targetMonthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    }])) as unknown as M4ArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex: targetMonthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger
        .filter((entry) => entry.monthIndex >= targetMonthIndex - 1).length,
    },
  };
}

function advanceM4Months(state: ReturnType<typeof createM4World>, months: number): ReturnType<typeof createM4World> {
  let current = state;
  for (let month = 0; month < months; month += 1) {
    const outcome = advanceM4Month({
      state: current,
      archive: nextM4Archive(current),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status !== 'applied') throw new Error(`M4 month did not apply: ${outcome.result.status}`);
    current = outcome.state;
  }
  return current;
}

interface M5AdvanceResult {
  readonly state: ReturnType<typeof createM5World>;
  readonly events: M5ArchiveEvent[];
}

function advanceM5Months(state: ReturnType<typeof createM5World>, months: number): M5AdvanceResult {
  let current = state;
  const tracker = new M5RunArchiveTracker(current);
  for (let month = 0; month < months; month += 1) {
    const outcome = advanceM5Month({
      state: current,
      archive: tracker.nextArchive(current),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status !== 'applied') throw new Error(`M5 month did not apply: ${outcome.result.status}`);
    tracker.onAdvanceMonth(outcome.result.events);
    current = outcome.state;
  }
  return { state: current, events: tracker.events };
}

function buildM3FixtureText(): string {
  const registry = createM3MapRegistry();
  const fresh = createM3World({ seed: M3_SEED, registry });
  const state = advanceM3Months(fresh, MONTHS);
  const archive = createM3PortableArchive(state, EXPORTED_AT_EPOCH_MS, state.events, registry);
  return serializeM3PortableArchive(archive);
}

function buildM4FixtureText(): string {
  const registry = createM4Registry();
  const fresh = createM4World({ seed: M4_SEED, registry });
  const state = advanceM4Months(fresh, MONTHS);
  const archive = createM4PortableArchive(
    state,
    EXPORTED_AT_EPOCH_MS,
    state.events,
    { officeProvinceById: frozenM4OfficeProvinces() },
  );
  return serializeM4PortableArchive(archive);
}

function buildM5FixtureText(): { readonly text: string; readonly stateHash: string; readonly checksum: string; readonly eventCount: number } {
  const fresh = createM5World({ seed: M5_SEED, registry: M5_REGISTRY });
  const { state, events } = advanceM5Months(fresh, MONTHS);
  const archive = createM5PortableArchive(state, EXPORTED_AT_EPOCH_MS, events, M5_OPTIONS);
  return {
    text: serializeM5PortableArchive(archive),
    stateHash: hashM5WorldState(state),
    checksum: archive.checksum,
    eventCount: events.length,
  };
}

function buildM6FixtureText(): {
  readonly text: string;
  readonly stateHash: string;
  readonly checksum: string;
  readonly eventCount: number;
  readonly institutionCount: number;
  readonly knowledgeChangeCount: number;
} {
  let state = createM6World({ seed: M6_SEED, registry: M6_REGISTRY });
  // Keep the complete history from the archive floor: the rolling state window
  // drops old events, but the portable writer pins the v6 upgrade marker and
  // needs the full event list.
  const history: M6ArchiveEvent[] = [...(state.events as M6ArchiveEvent[])];
  for (let month = 0; month < M6_MONTHS; month += 1) {
    const outcome = advanceM6Month({
      state,
      archive: m6NextArchive(state),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status !== 'applied') throw new Error(`M6 month did not apply: ${outcome.result.status}`);
    history.push(...(outcome.result.events as M6ArchiveEvent[]));
    state = outcome.state;
  }
  const archive = createM6PortableArchive(state, EXPORTED_AT_EPOCH_MS, history, M6_OPTIONS);
  const knowledgeChangeCount = history.filter((event) =>
    event.type === 'knowledge_invented'
    || event.type === 'knowledge_lost'
    || event.type === 'knowledge_transmitted').length;
  return {
    text: serializeM6PortableArchive(archive),
    stateHash: hashM6WorldState(state),
    checksum: archive.checksum,
    eventCount: history.length,
    institutionCount: state.civics.institutions.length,
    knowledgeChangeCount,
  };
}

function m7ContractFactsFor(state: M7WorldState): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

function m7CurrentArchive(state: M7WorldState): M7ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m7-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const fieldsOf = (event: M7ArchiveEvent): { budgetClass: string; commandExecutionId: string | null } | null => {
    const candidate = event as { readonly budgetClass?: unknown; readonly commandExecutionId?: unknown };
    if (typeof candidate.budgetClass !== 'string') return null;
    return {
      budgetClass: candidate.budgetClass,
      commandExecutionId: typeof candidate.commandExecutionId === 'string' ? candidate.commandExecutionId : null,
    };
  };
  const groups = new Map<string, M7ArchiveEvent[]>();
  for (const event of current) {
    const entry = fieldsOf(event);
    if (!entry || entry.commandExecutionId === null) continue;
    const group = groups.get(entry.commandExecutionId) ?? [];
    group.push(event);
    groups.set(entry.commandExecutionId, group);
  }
  const emissions: M7BudgetEmission[] = [];
  for (const event of current) {
    const entry = fieldsOf(event);
    if (!entry || !(M6_EVENT_BUDGET_CLASSES as readonly string[]).includes(entry.budgetClass)) continue;
    const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
    let source: M7BudgetSource;
    if (entry.commandExecutionId === null) {
      source = entry.budgetClass === 'migration' ? 'migration' : 'initialization';
    } else if (entry.commandExecutionId === monthlyId) {
      source = 'advance';
    } else if (entry.budgetClass === 'player_action') {
      source = 'player_action_command';
    } else if (entry.budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (entry.budgetClass === 'captivity') {
      source = 'captivity_command';
    } else if (groups.get(entry.commandExecutionId)?.some((candidate) => candidate.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    const contractParticipant = ((event as { readonly participants?: readonly { readonly kind?: string; readonly id?: string }[] }).participants ?? [])
      .find((participant) => participant.kind === 'contract' && typeof participant.id === 'string');
    emissions.push({
      budgetClass: entry.budgetClass as M7BudgetClass,
      source,
      commandExecutionId: entry.commandExecutionId,
      contractId: entry.budgetClass === 'contract_monthly'
        ? (contractParticipant?.id ?? (typeof payload?.contractId === 'string' ? payload.contractId : null))
        : null,
      settlementId: entry.budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
        ? (typeof payload?.settlementId === 'string' ? payload.settlementId : null)
        : null,
    });
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: m7ContractFactsFor(state) as M7ArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents: 0,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

function m7NextArchive(state: M7WorldState): M7ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: m7ContractFactsFor(state) as M7ArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function m7PermissionsOf(state: M7WorldState, characterId: string): readonly string[] {
  return derivePoliticsAuthority({
    politics: state.politics,
    characters: state.characters.map((character) => ({
      characterId: character.characterId,
      status: character.status,
      birthMonthIndex: character.birthMonthIndex,
    })),
    characterId: characterId as Parameters<typeof derivePoliticsAuthority>[0]['characterId'],
    monthIndex: state.clock.monthIndex,
  }).permissions;
}

/**
 * Deterministic public-command M7 bot (fixed seed, 36 months): every month the
 * controlled character explores a home-province ruin, confronts an active
 * home creature, offers a spirit_covenant when the home ruin's ward is broken
 * and they hold spend authority, transfers a held artifact to another living
 * non-realm-bound character, enters/leaves an open home realm, then advances.
 * Run with `compat-m7-6` (no state staging) so the frozen M8 canary exercises
 * ruin exploration, artifact provenance transfer, an active pact, awakened
 * records and the full M7 archive writer on a purely command-driven run.
 */
function buildM7FixtureText(): {
  readonly text: string;
  readonly stateHash: string;
  readonly checksum: string;
  readonly eventCount: number;
  readonly ruinExplorationCount: number;
  readonly transferredArtifactCount: number;
  readonly activePactCount: number;
  readonly awakenedCount: number;
} {
  let state = createM7World({ seed: M7_SEED, registry: M7_REGISTRY });
  const history: M7ArchiveEvent[] = [...(state.events as M7ArchiveEvent[])];
  let counter = 0;
  for (let month = 0; month < M7_MONTHS; month += 1) {
    const issue = (kind: string, payload: Record<string, unknown>): void => {
      counter += 1;
      const outcome = executeM7Command(state, {
        commandId: `${M7_SEED}:${counter}`,
        actorId: state.politics.controlledCharacterId!,
        expectedRevision: state.revision,
        kind,
        payload,
      }, m7CurrentArchive(state));
      if (outcome.result.status === 'rejected') return;
      state = outcome.state;
      if (outcome.result.status === 'applied') history.push(...outcome.result.events);
    };
    const actor = (): string => state.politics.controlledCharacterId!;
    const actorChar = () => state.characters.find((character) => character.characterId === actor())!;
    const visitedRealm = state.supernatural.realms.find((realm) => realm.visitorCharacterId === actor());
    if (visitedRealm !== undefined) {
      issue('leave_realm', { actingCharacterId: actor(), realmId: visitedRealm.realmId });
    } else {
      const here = actorChar();
      const homeRuin = state.supernatural.ruins.find((ruin) => ruin.provinceId === here.locationId);
      if (homeRuin !== undefined) {
        issue('explore_ruin', {
          actingCharacterId: actor(),
          ruinId: homeRuin.ruinId,
          approach: month % 2 === 0 ? 'cautious' : 'bold',
        });
      }
      const homeCreature = state.supernatural.creatures.find((creature) =>
        creature.provinceId === here.locationId && creature.status === 'active');
      if (homeCreature !== undefined) {
        issue('confront_creature', {
          actingCharacterId: actor(),
          creatureId: homeCreature.creatureId,
          approach: month % 3 === 0 ? 'slay' : 'drive_off',
        });
      }
      const ownPact = state.supernatural.pacts.find((pact) => pact.partnerCharacterId === actor());
      if (ownPact === undefined) {
        const patron = state.supernatural.ruins.find((ruin) =>
          ruin.provinceId === actorChar().locationId && ruin.wardBroken);
        const settlementId = M7_SETTLEMENT_IDS.find((id) => m7PermissionsOf(state, actor()).includes(`account.spend:${id}`));
        if (patron !== undefined && settlementId !== undefined) {
          issue('offer_pact', {
            actingCharacterId: actor(),
            kind: 'spirit_covenant',
            patronRef: { kind: 'ruin', id: patron.ruinId },
            settlementId,
          });
        }
      }
      const held = state.supernatural.artifacts.find((artifact) =>
        artifact.holder.kind === 'character' && artifact.holder.id === actor());
      if (held !== undefined) {
        const recipient = state.characters.find((character) =>
          character.characterId !== actor()
          && character.status === 'living'
          && !state.supernatural.realms.some((realm) => realm.realmLocationId === character.locationId));
        if (recipient !== undefined) {
          issue('transfer_artifact', {
            actingCharacterId: actor(),
            artifactId: held.artifactId,
            recipientCharacterId: recipient.characterId,
          });
        }
      }
      const entryRealm = state.supernatural.realms.find((realm) => {
        const gate = state.supernatural.ruins.find((ruin) => ruin.ruinId === realm.gateRuinId);
        return gate !== undefined && gate.provinceId === actorChar().locationId
          && realm.status === 'open' && realm.visitorCharacterId === null;
      });
      if (entryRealm !== undefined) {
        issue('enter_realm', { actingCharacterId: actor(), realmId: entryRealm.realmId });
      }
    }
    const advanceOutcome = advanceM7Month({
      state,
      archive: m7NextArchive(state),
      interruptionPolicy: 'none',
    });
    if (advanceOutcome.result.status !== 'applied') {
      throw new Error(`M7 month ${month} did not apply: ${advanceOutcome.result.status}`);
    }
    history.push(...(advanceOutcome.result.events as M7ArchiveEvent[]));
    state = advanceOutcome.state;
  }
  const archive = createM7PortableArchive(state, EXPORTED_AT_EPOCH_MS, history, M7_OPTIONS);
  const text = serializeM7PortableArchive(archive);
  const ruinExplorationCount = history.filter((event) => event.type === 'ruin_explored').length;
  const transferredArtifactCount = history.filter((event) =>
    event.type === 'artifact_moved' && (event.payload as { reason?: string }).reason === 'gifted').length;
  return {
    text,
    stateHash: hashM7WorldState(state),
    checksum: archive.checksum,
    eventCount: history.length,
    ruinExplorationCount,
    transferredArtifactCount,
    activePactCount: state.supernatural.pacts.length,
    awakenedCount: state.supernatural.awakened.length,
  };
}

function chainPin(migration: ReturnType<typeof migrateM4WorldToM5>): {
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
  readonly hashM6WorldState: string;
  readonly hashM7WorldState: string;
} {
  const m6 = migrateM5WorldToM6(migration.state, migration.history.events, { registry: M6_REGISTRY });
  const m7 = migrateM6WorldToM7(m6.state, m6.history.events, { registry: M7_REGISTRY });
  return {
    hashM5WorldState: hashM5WorldState(migration.state),
    migrationId: migration.migrationId,
    eventCount: migration.history.events.length,
    hashM6WorldState: hashM6WorldState(m6.state),
    hashM7WorldState: hashM7WorldState(m7.state),
  };
}

function m0ChainPin(m0Text: string): {
  readonly inputSha256: string;
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
  readonly hashM6WorldState: string;
  readonly hashM7WorldState: string;
} {
  const raw: unknown = JSON.parse(m0Text);
  validateM0Archive(raw);
  return {
    inputSha256: sha256(m0Text),
    ...chainPin(migrateM0ArchiveToM5(raw, { registry: M5_REGISTRY })),
  };
}

function m1ChainPin(m1Text: string): {
  readonly inputSha256: string;
  readonly rebindNote: string;
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
  readonly hashM6WorldState: string;
  readonly hashM7WorldState: string;
} {
  const raw = JSON.parse(m1Text) as {
    engineVersion: string;
    contentManifestHash: string;
    checksum: string;
    state: {
      engineVersion: string;
      schemaVersion: number;
      content: unknown;
      seed: string;
      worldId: string;
      controllerId: string;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  // The frozen M1 fixture carries the m1test pack, which the frozen M2->M3
  // migration refuses. Re-bind the same state/events to the production M1
  // registry manifest exactly as tests/persistence/m5Migration.test.ts does.
  const content = createM1Registry().manifest();
  const state = structuredClone(raw.state);
  state.content = content;
  state.worldId = deriveStableId('world', `${state.engineVersion}|${state.schemaVersion}|${content.hash}|${state.seed}`);
  state.controllerId = deriveStableId('player', `${state.engineVersion}|${state.worldId}|controller|${state.seed}`);
  const archive: Record<string, unknown> = {
    ...raw,
    contentManifestHash: content.hash,
    state,
  };
  archive.checksum = hashCanonical(state);
  validateM1Archive(archive);
  return {
    inputSha256: sha256(m1Text),
    rebindNote: 'fixture state re-bound to the production M1 registry manifest (m1test pack is refused by frozen M2->M3)',
    ...chainPin(migrateM1ArchiveToM5(archive, { registry: M5_REGISTRY })),
  };
}

function m2ChainPin(): {
  readonly seed: string;
  readonly months: number;
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
  readonly hashM6WorldState: string;
  readonly hashM7WorldState: string;
} {
  const registry = createM1Registry();
  let state = createWorld({ seed: M2_SEED, registry });
  for (let month = 1; month <= MONTHS; month += 1) {
    const advanced = executeCommand(state, {
      commandId: `${M2_SEED}-advance-${month}`,
      actorId: state.controllerId,
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });
    if (advanced.result.status !== 'applied') throw new Error(`M2 month did not apply: ${advanced.result.status}`);
    state = advanced.state;
  }
  const snapshot = normalizeM2Source(state, state.events);
  return {
    seed: M2_SEED,
    months: MONTHS,
    ...chainPin(migrateM2SourceToM5(snapshot, { registry: M5_REGISTRY })),
  };
}

function m3FixtureChainPin(m3Text: string): {
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
  readonly hashM6WorldState: string;
  readonly hashM7WorldState: string;
} {
  const registry = createM3MapRegistry();
  const contents = parseM3PortableArchive(m3Text, registry);
  return chainPin(migrateM3WorldToM5(contents.state, contents.objectiveEvents, { registry: M5_REGISTRY }));
}

function m4FixtureChainPin(m4Text: string): {
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
  readonly hashM6WorldState: string;
  readonly hashM7WorldState: string;
} {
  const contents = parseM4PortableArchive(m4Text, { officeProvinceById: frozenM4OfficeProvinces() });
  return chainPin(migrateM4WorldToM5(contents.state, contents.objectiveEvents, { registry: M5_REGISTRY }));
}

function jsonText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function main(): void {
  const m0Text = readFileSync(path.join(FIXTURES_DIR, 'm0-v1-save.json'), 'utf8');
  const m1Text = readFileSync(path.join(FIXTURES_DIR, 'm1-v2-save.json'), 'utf8');

  const m3Text = `${buildM3FixtureText()}\n`;
  const m4Text = `${buildM4FixtureText()}\n`;
  const m5Fixture = buildM5FixtureText();
  const m5Text = `${m5Fixture.text}\n`;
  const parsedM5 = parseM5PortableArchive(m5Text, M5_OPTIONS);
  if (hashM5WorldState(parsedM5.state) !== m5Fixture.stateHash) {
    throw new Error('M5 fixture roundtrip changed its state hash');
  }
  const m5ToM6 = migrateM5WorldToM6(parsedM5.state, parsedM5.objectiveEvents, { registry: M6_REGISTRY });
  const m5ToM7 = migrateM6WorldToM7(m5ToM6.state, m5ToM6.history.events, { registry: M7_REGISTRY });
  const m6Fixture = buildM6FixtureText();
  const m6Text = `${m6Fixture.text}\n`;
  const parsedM6 = parseM6PortableArchive(m6Text, M6_OPTIONS);
  if (hashM6WorldState(parsedM6.state) !== m6Fixture.stateHash) {
    throw new Error('M6 fixture roundtrip changed its state hash');
  }
  const m6ToM7 = migrateM6WorldToM7(parsedM6.state, parsedM6.objectiveEvents, { registry: M7_REGISTRY });
  const m7Fixture = buildM7FixtureText();
  const m7Text = `${m7Fixture.text}\n`;
  const parsedM7 = parseM7PortableArchive(m7Text, M7_OPTIONS);
  if (hashM7WorldState(parsedM7.state) !== m7Fixture.stateHash) {
    throw new Error('M7 fixture roundtrip changed its state hash');
  }

  const expected = {
    schema: 'compat-expected/1',
    generator: 'tools/gen-compat-fixtures.mts',
    chains: {
      'm0-fixture': m0ChainPin(m0Text),
      'm1-fixture': m1ChainPin(m1Text),
      'm2-source': m2ChainPin(),
      'm3-portable': m3FixtureChainPin(m3Text),
      'm4-portable': m4FixtureChainPin(m4Text),
    },
    fixtures: {
      'm3-portable-archive.json': {
        seed: M3_SEED,
        monthsAdvanced: MONTHS,
        exportedAtEpochMs: EXPORTED_AT_EPOCH_MS,
        sha256: sha256(m3Text),
      },
      'm4-portable-archive.json': {
        seed: M4_SEED,
        monthsAdvanced: MONTHS,
        exportedAtEpochMs: EXPORTED_AT_EPOCH_MS,
        sha256: sha256(m4Text),
      },
      'm5-portable-archive.json': {
        seed: M5_SEED,
        monthsAdvanced: MONTHS,
        exportedAtEpochMs: EXPORTED_AT_EPOCH_MS,
        sha256: sha256(m5Text),
        hashM5WorldState: m5Fixture.stateHash,
        checksum: m5Fixture.checksum,
        eventCount: m5Fixture.eventCount,
        hashM6WorldState: hashM6WorldState(m5ToM6.state),
        hashM7WorldState: hashM7WorldState(m5ToM7.state),
      },
      'm6-portable-archive.json': {
        seed: M6_SEED,
        monthsAdvanced: M6_MONTHS,
        exportedAtEpochMs: EXPORTED_AT_EPOCH_MS,
        sha256: sha256(m6Text),
        hashM6WorldState: m6Fixture.stateHash,
        checksum: m6Fixture.checksum,
        eventCount: m6Fixture.eventCount,
        institutionCount: m6Fixture.institutionCount,
        knowledgeChangeCount: m6Fixture.knowledgeChangeCount,
        hashM7WorldState: hashM7WorldState(m6ToM7.state),
      },
      'm7-portable-archive.json': {
        seed: M7_SEED,
        monthsAdvanced: M7_MONTHS,
        exportedAtEpochMs: EXPORTED_AT_EPOCH_MS,
        sha256: sha256(m7Text),
        hashM7WorldState: m7Fixture.stateHash,
        checksum: m7Fixture.checksum,
        eventCount: m7Fixture.eventCount,
        ruinExplorationCount: m7Fixture.ruinExplorationCount,
        transferredArtifactCount: m7Fixture.transferredArtifactCount,
        activePactCount: m7Fixture.activePactCount,
        awakenedCount: m7Fixture.awakenedCount,
      },
    },
  };
  const expectedText = jsonText(expected);

  writeFileSync(path.join(FIXTURES_DIR, 'm3-portable-archive.json'), m3Text);
  writeFileSync(path.join(FIXTURES_DIR, 'm4-portable-archive.json'), m4Text);
  writeFileSync(path.join(FIXTURES_DIR, 'm5-portable-archive.json'), m5Text);
  writeFileSync(path.join(FIXTURES_DIR, 'm6-portable-archive.json'), m6Text);
  writeFileSync(path.join(FIXTURES_DIR, 'm7-portable-archive.json'), m7Text);
  writeFileSync(path.join(FIXTURES_DIR, 'compat-expected.json'), expectedText);

  process.stdout.write('compat fixtures written:\n');
  process.stdout.write(`  m3-portable-archive.json sha256=${sha256(m3Text)}\n`);
  process.stdout.write(`  m4-portable-archive.json sha256=${sha256(m4Text)}\n`);
  process.stdout.write(`  m5-portable-archive.json sha256=${sha256(m5Text)} hash=${m5Fixture.stateHash}\n`);
  process.stdout.write(`  m6-portable-archive.json sha256=${sha256(m6Text)} hash=${m6Fixture.stateHash} months=${M6_MONTHS} institutions=${m6Fixture.institutionCount} knowledgeChanges=${m6Fixture.knowledgeChangeCount} hashM7=${hashM7WorldState(m6ToM7.state)}\n`);
  process.stdout.write(`  m7-portable-archive.json sha256=${sha256(m7Text)} hash=${m7Fixture.stateHash} months=${M7_MONTHS} explorations=${m7Fixture.ruinExplorationCount} transferred=${m7Fixture.transferredArtifactCount} pacts=${m7Fixture.activePactCount} awakened=${m7Fixture.awakenedCount} events=${m7Fixture.eventCount}\n`);
  process.stdout.write(`  compat-expected.json sha256=${sha256(expectedText)}\n`);
}

main();
