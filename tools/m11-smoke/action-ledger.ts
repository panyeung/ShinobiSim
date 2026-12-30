/**
 * M11 action ledger (D60; M11_PLAN §6 T1; A18).
 *
 * Single source mapping every engine intent, every ManageOp and every extra
 * session behaviour to a player profile, route, stable control locator name,
 * unit case and browser case. The sets are machine-checked against the C1
 * capability table (`INTENT_CAPABILITY_TABLE`) and the frozen `ManageOp` union.
 *
 * Rules enforced by `validateActionLedger`:
 *  - missing, duplicate or orphan entries fail (intent, manage op, session
 *    behaviour, and control locators across all three tables);
 *  - ManageOps are not intents and are never counted in the 30 engine actions;
 *    extra session behaviours (create/advance/save/load/catalog/mod validate)
 *    are listed separately and do not inflate the engine action count;
 *  - every case reference carries an explicit `planned` | `present` status;
 *    `present` browser cases must point at a scenario whose driver is
 *    implemented, and `present` unit cases must point at an existing test file;
 *  - T2 final check (`requirePresent`, `unitCaseExists`, `controlExists`): the
 *    final ledger rejects `planned` statuses, requires every unit case name to
 *    exist as a real `it(...)` case in its file, and requires every control
 *    locator to be declared by the UI page of its route — dangling references
 *    fail instead of passing as non-empty strings;
 *  - every entry's profiles must agree with the capability engines
 *    (m6 → career-civilization, m9 → standard-legacy).
 */
import { INTENT_CAPABILITY_TABLE, type IntentEngine, type IntentKind } from '../../src/ui/intents';
import type { ManageOp } from '../../src/ui/model';
import { M11_ROUTE_HASHES, type M11RouteId } from './route-hashes';
import { M11_ALLOWED_SCENARIO_IDS, m11ScenarioById, type M11ScenarioId } from './scenarios';

export type M11Profile = 'career-civilization' | 'standard-legacy';

export const M11_PROFILES: readonly M11Profile[] = Object.freeze([
  'career-civilization',
  'standard-legacy',
] as const);

export const ENGINE_TO_PROFILE: Readonly<Record<IntentEngine, M11Profile>> = Object.freeze({
  m6: 'career-civilization',
  m9: 'standard-legacy',
});

export type LedgerCaseStatus = 'planned' | 'present';

export interface LedgerUnitCaseRef {
  readonly file: string;
  readonly caseName: string;
  readonly status: LedgerCaseStatus;
}

export interface LedgerBrowserCaseRef {
  readonly scenario: M11ScenarioId;
  readonly status: LedgerCaseStatus;
}

export interface IntentLedgerEntry {
  readonly kind: IntentKind;
  readonly engines: readonly IntentEngine[];
  readonly developer: boolean;
  readonly profiles: readonly M11Profile[];
  readonly route: M11RouteId;
  readonly control: string;
  readonly unitCase: LedgerUnitCaseRef;
  readonly browserCase: LedgerBrowserCaseRef;
}

export type ManageOpKind = ManageOp['kind'];

export interface ManageOpLedgerEntry {
  readonly kind: ManageOpKind;
  readonly profiles: readonly M11Profile[];
  readonly route: M11RouteId;
  readonly control: string;
  readonly unitCase: LedgerUnitCaseRef;
  readonly browserCase: LedgerBrowserCaseRef;
}

export const M11_SESSION_BEHAVIOR_KINDS = Object.freeze([
  'world.create',
  'advance.run',
  'advance.cancel',
  'world.save',
  'world.open',
  'world.export',
  'world.import',
  'catalog.remove',
  'mod.validate',
] as const);

export type SessionBehaviorKind = (typeof M11_SESSION_BEHAVIOR_KINDS)[number];

export interface SessionBehaviorLedgerEntry {
  readonly behavior: SessionBehaviorKind;
  readonly profiles: readonly M11Profile[];
  readonly route: M11RouteId;
  readonly control: string;
  readonly unitCase: LedgerUnitCaseRef;
  readonly browserCase: LedgerBrowserCaseRef;
  readonly note: string;
}

export const M11_MANAGE_OP_KINDS = Object.freeze([
  'snapshot.create',
  'snapshot.delete',
  'snapshot.restore',
  'branch.create',
  'branch.rename',
  'branch.delete',
  'branch.open',
  'mod.install',
  'mod.enable',
  'mod.disable',
  'mod.remove',
  'mod.export',
] as const satisfies readonly ManageOpKind[]);

export interface ActionLedger {
  readonly intents: readonly IntentLedgerEntry[];
  readonly manageOps: readonly ManageOpLedgerEntry[];
  readonly sessionBehaviors: readonly SessionBehaviorLedgerEntry[];
}

export const M11_ENGINE_ACTION_COUNT = 30;
export const M11_ORDINARY_INTENT_COUNT = 27;
export const M11_DEVELOPER_INTENT_COUNT = 3;
export const M11_MANAGE_OP_COUNT = 12;

const INTENT_ENTRIES = [
  // M6 only — map
  {
    kind: 'start_free_travel', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'map', control: 'map.travel.free-submit',
    unitCase: { file: 'tests/ui/map.test.ts', caseName: 'confirm focus: free travel opens the shared intent dialog with cost/reason/odds and revision-checked confirm', status: 'present' },
    browserCase: { scenario: 'B03', status: 'present' },
  },
  {
    kind: 'start_travel', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'map', control: 'map.travel.contract-submit',
    unitCase: { file: 'tests/ui/map.test.ts', caseName: 'confirm focus: disabled DTO actions cannot be confirmed and contract travel builds the contract intent', status: 'present' },
    browserCase: { scenario: 'B04', status: 'present' },
  },
  // M6 only — skills
  {
    kind: 'start_training', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'skills', control: 'skills.training.submit',
    unitCase: { file: 'tests/ui/skills.test.ts', caseName: 'confirm focus: training shows duration before confirm and uses the shared dialog with revision check', status: 'present' },
    browserCase: { scenario: 'B02', status: 'present' },
  },
  {
    kind: 'start_teaching', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'skills', control: 'skills.teaching.submit',
    unitCase: { file: 'tests/ui/skills.test.ts', caseName: 'confirm focus: teaching builds teacher/learner intents in both directions with the 100 XP note', status: 'present' },
    browserCase: { scenario: 'B10', status: 'present' },
  },
  // M6 only — contracts
  {
    kind: 'create_contract', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'contracts', control: 'contracts.create.submit',
    unitCase: { file: 'tests/ui/contracts.test.ts', caseName: 'confirm focus: create contract shows deadline and cost before confirm and guards confirm by revision', status: 'present' },
    browserCase: { scenario: 'B05', status: 'present' },
  },
  {
    kind: 'accept_contract', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'contracts', control: 'contracts.accept.submit',
    unitCase: { file: 'tests/ui/contracts.test.ts', caseName: 'confirm focus: accept, cancel and transfer build the right intents and keep the form on execute rejection', status: 'present' },
    browserCase: { scenario: 'B04', status: 'present' },
  },
  {
    kind: 'cancel_contract', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'contracts', control: 'contracts.cancel.submit',
    unitCase: { file: 'tests/ui/contracts.test.ts', caseName: 'confirm focus: accept, cancel and transfer build the right intents and keep the form on execute rejection', status: 'present' },
    browserCase: { scenario: 'B05', status: 'present' },
  },
  {
    kind: 'transfer_resources', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'contracts', control: 'contracts.transfer.submit',
    unitCase: { file: 'tests/ui/contracts.test.ts', caseName: 'confirm focus: accept, cancel and transfer build the right intents and keep the form on execute rejection', status: 'present' },
    browserCase: { scenario: 'B05', status: 'present' },
  },
  // M6 only — combat
  {
    kind: 'start_combat', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'combat', control: 'combat.start.submit',
    unitCase: { file: 'tests/ui/combat.test.ts', caseName: 'start_combat validates opponents allies objectives and month zero', status: 'present' },
    browserCase: { scenario: 'B06', status: 'present' },
  },
  {
    kind: 'avoid_conflict', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'combat', control: 'combat.avoid.submit',
    unitCase: { file: 'tests/ui/combat.test.ts', caseName: 'avoid_conflict submits opponent and never invents combat odds', status: 'present' },
    browserCase: { scenario: 'B06', status: 'present' },
  },
  {
    kind: 'attempt_escape', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'combat', control: 'combat.escape.submit',
    unitCase: { file: 'tests/ui/combat.test.ts', caseName: 'attempt_escape shows preflight chance and submits captive', status: 'present' },
    browserCase: { scenario: 'B10', status: 'present' },
  },
  {
    kind: 'release_captive', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'combat', control: 'combat.release.submit',
    unitCase: { file: 'tests/ui/combat.test.ts', caseName: 'release_captive confirms and lists captive', status: 'present' },
    browserCase: { scenario: 'B10', status: 'present' },
  },
  // M6 only — family
  {
    kind: 'set_delegation', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'family', control: 'family.delegation.set-submit',
    unitCase: { file: 'tests/ui/family.test.ts', caseName: 'set_delegation sets permissions and expiry', status: 'present' },
    browserCase: { scenario: 'B11', status: 'present' },
  },
  {
    kind: 'revoke_delegation', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'family', control: 'family.delegation.revoke-submit',
    unitCase: { file: 'tests/ui/family.test.ts', caseName: 'revoke_delegation removes an active delegation', status: 'present' },
    browserCase: { scenario: 'B11', status: 'present' },
  },
  // M6 only — nations
  {
    kind: 'found_village', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'nations', control: 'nations.village.found-submit',
    unitCase: { file: 'tests/ui/nations.test.ts', caseName: 'found_village submits parent province and governor', status: 'present' },
    browserCase: { scenario: 'B12', status: 'present' },
  },
  {
    kind: 'found_institution', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'nations', control: 'nations.institution.found-submit',
    unitCase: { file: 'tests/ui/nations.test.ts', caseName: 'found_institution lists blueprint cost and slots', status: 'present' },
    browserCase: { scenario: 'B12', status: 'present' },
  },
  {
    kind: 'start_research', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'nations', control: 'nations.research.start-submit',
    unitCase: { file: 'tests/ui/nations.test.ts', caseName: 'start_research submits institution and knowledge', status: 'present' },
    browserCase: { scenario: 'B12', status: 'present' },
  },
  {
    kind: 'declare_war', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'nations', control: 'nations.war.declare-confirm',
    unitCase: { file: 'tests/ui/nations.test.ts', caseName: 'declare_war requires second confirmation', status: 'present' },
    browserCase: { scenario: 'B13', status: 'present' },
  },
  {
    kind: 'propose_peace', engines: ['m6'], developer: false,
    profiles: ['career-civilization'], route: 'nations', control: 'nations.peace.propose-submit',
    unitCase: { file: 'tests/ui/nations.test.ts', caseName: 'propose_peace explains truce block', status: 'present' },
    browserCase: { scenario: 'B13', status: 'present' },
  },
  // M9 only — mystery
  {
    kind: 'explore_ruin', engines: ['m9'], developer: false,
    profiles: ['standard-legacy'], route: 'mystery', control: 'mystery.ruin.explore-confirm',
    unitCase: { file: 'tests/ui/mystery.test.ts', caseName: 'explore_ruin shows outcome odds before confirmation', status: 'present' },
    browserCase: { scenario: 'B14', status: 'present' },
  },
  {
    kind: 'confront_creature', engines: ['m9'], developer: false,
    profiles: ['standard-legacy'], route: 'mystery', control: 'mystery.creature.confront-confirm',
    unitCase: { file: 'tests/ui/mystery.test.ts', caseName: 'confront_creature shows success chance before confirmation', status: 'present' },
    browserCase: { scenario: 'B15', status: 'present' },
  },
  {
    kind: 'offer_pact', engines: ['m9'], developer: false,
    profiles: ['standard-legacy'], route: 'mystery', control: 'mystery.pact.offer-confirm',
    unitCase: { file: 'tests/ui/mystery.test.ts', caseName: 'offer_pact picks patron and settlement', status: 'present' },
    browserCase: { scenario: 'B15', status: 'present' },
  },
  {
    kind: 'break_pact', engines: ['m9'], developer: false,
    profiles: ['standard-legacy'], route: 'mystery', control: 'mystery.pact.break-confirm',
    unitCase: { file: 'tests/ui/mystery.test.ts', caseName: 'break_pact confirms an active pact', status: 'present' },
    browserCase: { scenario: 'B15', status: 'present' },
  },
  {
    kind: 'transfer_artifact', engines: ['m9'], developer: false,
    profiles: ['standard-legacy'], route: 'mystery', control: 'mystery.artifact.transfer-confirm',
    unitCase: { file: 'tests/ui/mystery.test.ts', caseName: 'transfer_artifact picks holder and recipient', status: 'present' },
    browserCase: { scenario: 'B15', status: 'present' },
  },
  {
    kind: 'enter_realm', engines: ['m9'], developer: false,
    profiles: ['standard-legacy'], route: 'mystery', control: 'mystery.realm.enter-confirm',
    unitCase: { file: 'tests/ui/mystery.test.ts', caseName: 'enter_realm lists monthly risks before confirmation', status: 'present' },
    browserCase: { scenario: 'B15', status: 'present' },
  },
  {
    kind: 'leave_realm', engines: ['m9'], developer: false,
    profiles: ['standard-legacy'], route: 'mystery', control: 'mystery.realm.leave-confirm',
    unitCase: { file: 'tests/ui/mystery.test.ts', caseName: 'leave_realm confirms the exit', status: 'present' },
    browserCase: { scenario: 'B15', status: 'present' },
  },
  // M9 only — legacy
  {
    kind: 'select_start_character', engines: ['m9'], developer: false,
    profiles: ['standard-legacy'], route: 'legacy', control: 'legacy.start-character.select-confirm',
    unitCase: { file: 'tests/ui/legacy.test.ts', caseName: 'select_start_character closes the start window', status: 'present' },
    browserCase: { scenario: 'B14', status: 'present' },
  },
  // developer — shared + M6-only
  {
    kind: 'create_birth', engines: ['m6', 'm9'], developer: true,
    profiles: ['career-civilization', 'standard-legacy'], route: 'developer', control: 'developer.birth.create-confirm',
    unitCase: { file: 'tests/ui/developer.test.ts', caseName: 'create_birth submits the shared developer form for both engines', status: 'present' },
    browserCase: { scenario: 'B23', status: 'present' },
  },
  {
    kind: 'set_focus', engines: ['m6'], developer: true,
    profiles: ['career-civilization'], route: 'developer', control: 'developer.focus.set-confirm',
    unitCase: { file: 'tests/ui/developer.test.ts', caseName: 'set_focus selects or clears the focused character', status: 'present' },
    browserCase: { scenario: 'B23', status: 'present' },
  },
  {
    kind: 'set_sandbox_settings', engines: ['m6'], developer: true,
    profiles: ['career-civilization'], route: 'developer', control: 'developer.sandbox.set-confirm',
    unitCase: { file: 'tests/ui/developer.test.ts', caseName: 'set_sandbox_settings changes the lifespan scale and warns', status: 'present' },
    browserCase: { scenario: 'B23', status: 'present' },
  },
] as const satisfies readonly IntentLedgerEntry[];

const MANAGE_OP_ENTRIES = [
  // Snapshots (3)
  {
    kind: 'snapshot.create', profiles: ['standard-legacy'], route: 'legacy', control: 'legacy.snapshot.create-confirm',
    unitCase: { file: 'tests/ui/legacy.test.ts', caseName: 'snapshot.create records label and snapshot list', status: 'present' },
    browserCase: { scenario: 'B17', status: 'present' },
  },
  {
    kind: 'snapshot.delete', profiles: ['standard-legacy'], route: 'legacy', control: 'legacy.snapshot.delete-confirm',
    unitCase: { file: 'tests/ui/legacy.test.ts', caseName: 'snapshot.delete requires impact confirmation', status: 'present' },
    browserCase: { scenario: 'B17', status: 'present' },
  },
  {
    kind: 'snapshot.restore', profiles: ['standard-legacy'], route: 'legacy', control: 'legacy.snapshot.restore-confirm',
    unitCase: { file: 'tests/ui/legacy.test.ts', caseName: 'snapshot.restore opens a new branch without overwriting the source', status: 'present' },
    browserCase: { scenario: 'B17', status: 'present' },
  },
  // Branches (4)
  {
    kind: 'branch.create', profiles: ['standard-legacy'], route: 'legacy', control: 'legacy.branch.create-confirm',
    unitCase: { file: 'tests/ui/legacy.test.ts', caseName: 'branch.create enforces the four-branch limit', status: 'present' },
    browserCase: { scenario: 'B17', status: 'present' },
  },
  {
    kind: 'branch.rename', profiles: ['standard-legacy'], route: 'legacy', control: 'legacy.branch.rename-confirm',
    unitCase: { file: 'tests/ui/legacy.test.ts', caseName: 'branch.rename validates the label', status: 'present' },
    browserCase: { scenario: 'B17', status: 'present' },
  },
  {
    kind: 'branch.delete', profiles: ['standard-legacy'], route: 'legacy', control: 'legacy.branch.delete-confirm',
    unitCase: { file: 'tests/ui/legacy.test.ts', caseName: 'branch.delete refuses main and branches with children', status: 'present' },
    browserCase: { scenario: 'B17', status: 'present' },
  },
  {
    kind: 'branch.open', profiles: ['standard-legacy'], route: 'legacy', control: 'legacy.branch.open-submit',
    unitCase: { file: 'tests/ui/legacy.test.ts', caseName: 'branch.open switches epoch lock and catalog', status: 'present' },
    browserCase: { scenario: 'B17', status: 'present' },
  },
  // Mods (5)
  {
    kind: 'mod.install', profiles: ['standard-legacy'], route: 'mods', control: 'mods.mod.install-submit',
    unitCase: { file: 'tests/ui/mods.test.ts', caseName: 'mod.install rejects bad packages and installs valid ones', status: 'present' },
    browserCase: { scenario: 'B19', status: 'present' },
  },
  {
    kind: 'mod.enable', profiles: ['standard-legacy'], route: 'mods', control: 'mods.mod.enable-toggle',
    unitCase: { file: 'tests/ui/mods.test.ts', caseName: 'mod.enable disables before click when fixed and clears old errors', status: 'present' },
    browserCase: { scenario: 'B19', status: 'present' },
  },
  {
    kind: 'mod.disable', profiles: ['standard-legacy'], route: 'mods', control: 'mods.mod.disable-toggle',
    unitCase: { file: 'tests/ui/mods.test.ts', caseName: 'mod.disable explains a world-fixed mod before the click', status: 'present' },
    browserCase: { scenario: 'B19', status: 'present' },
  },
  {
    kind: 'mod.remove', profiles: ['standard-legacy'], route: 'mods', control: 'mods.mod.remove-confirm',
    unitCase: { file: 'tests/ui/mods.test.ts', caseName: 'mod.remove confirms impact and works without a session', status: 'present' },
    browserCase: { scenario: 'B19', status: 'present' },
  },
  {
    kind: 'mod.export', profiles: ['standard-legacy'], route: 'mods', control: 'mods.mod.export-submit',
    unitCase: { file: 'tests/ui/mods.test.ts', caseName: 'mod.export reuses existing actions without duplicating save logic', status: 'present' },
    browserCase: { scenario: 'B19', status: 'present' },
  },
] as const satisfies readonly ManageOpLedgerEntry[];

const SESSION_BEHAVIOR_ENTRIES = [
  {
    behavior: 'world.create', profiles: ['career-civilization', 'standard-legacy'], route: 'new', control: 'new.world-create-submit',
    unitCase: { file: 'tests/ui/new.test.ts', caseName: 'requires a profession for 生涯与天下 (M6) and builds the M6 create input', status: 'present' },
    browserCase: { scenario: 'B01', status: 'present' },
    note: '按引擎区分的新建输入；两种玩法差异可见',
  },
  {
    behavior: 'advance.run', profiles: ['career-civilization', 'standard-legacy'], route: 'home', control: 'home.advance-submit',
    unitCase: { file: 'tests/ui/home.test.ts', caseName: 'normal: exposes the advance confirmation summary and M11 control locators', status: 'present' },
    browserCase: { scenario: 'B02', status: 'present' },
    note: '带进度与结果的单会话推进（import-events 暂停）',
  },
  {
    behavior: 'advance.cancel', profiles: ['career-civilization', 'standard-legacy'], route: 'home', control: 'home.advance-cancel',
    unitCase: { file: 'tests/ui/home.test.ts', caseName: 'blocks advancing while an operation is running and reports progress/cancel from the operation', status: 'present' },
    browserCase: { scenario: 'B24', status: 'present' },
    note: '取消推进保留已提交月份',
  },
  {
    behavior: 'world.save', profiles: ['career-civilization', 'standard-legacy'], route: 'saves', control: 'saves.world-save-submit',
    unitCase: { file: 'tests/ui/saves.test.ts', caseName: 'defaults the save label so 存档页 can save without retyping, using the current world label', status: 'present' },
    browserCase: { scenario: 'B08', status: 'present' },
    note: '存读与目录登记',
  },
  {
    behavior: 'world.open', profiles: ['career-civilization', 'standard-legacy'], route: 'menu', control: 'menu.catalog-continue',
    unitCase: { file: 'tests/ui/menu.test.ts', caseName: 'targets the most recently opened entry and sorts descending by lastOpenedAt', status: 'present' },
    browserCase: { scenario: 'B08', status: 'present' },
    note: '目录“继续/打开”',
  },
  {
    behavior: 'world.export', profiles: ['career-civilization', 'standard-legacy'], route: 'saves', control: 'saves.world-export-submit',
    unitCase: { file: 'tests/ui/saves.test.ts', caseName: 'hands export text to the injected download handler and reports text-only status without one', status: 'present' },
    browserCase: { scenario: 'B08', status: 'present' },
    note: '存读导出（8 MiB / 16 MiB 上限不变）',
  },
  {
    behavior: 'world.import', profiles: ['career-civilization', 'standard-legacy'], route: 'saves', control: 'saves.world-import-submit',
    unitCase: { file: 'tests/ui/saves.test.ts', caseName: 'shows import preview details and keeps the session until confirmation', status: 'present' },
    browserCase: { scenario: 'B08', status: 'present' },
    note: '存读导入（预检 → 确认）',
  },
  {
    behavior: 'catalog.remove', profiles: ['career-civilization', 'standard-legacy'], route: 'menu', control: 'menu.catalog-remove',
    unitCase: { file: 'tests/ui/menu.test.ts', caseName: 'keeps the failed entry in the list with its reason and offers removal (typed action)', status: 'present' },
    browserCase: { scenario: 'B25', status: 'present' },
    note: '目录移除（仅移除登记元数据）',
  },
  {
    behavior: 'mod.validate', profiles: ['standard-legacy'], route: 'mods', control: 'mods.mod-validate-submit',
    unitCase: { file: 'tests/ui/mods.test.ts', caseName: 'mod validate is read-only through readDomain', status: 'present' },
    browserCase: { scenario: 'B19', status: 'present' },
    note: '只读走 readDomain，不是 ManageOp 写操作，不计入 12 类管理写',
  },
] as const satisfies readonly SessionBehaviorLedgerEntry[];

export const M11_ACTION_LEDGER = Object.freeze({
  intents: INTENT_ENTRIES,
  manageOps: MANAGE_OP_ENTRIES,
  sessionBehaviors: SESSION_BEHAVIOR_ENTRIES,
} as const) satisfies ActionLedger;

export interface LedgerValidationOptions {
  /** When provided, a `present` unitCase must point at an existing file. */
  readonly unitFileExists?: (file: string) => boolean;
  /**
   * T2 final check: when provided, a `present` unitCase must name a test case
   * that really exists inside that file (never just a non-empty string).
   */
  readonly unitCaseExists?: (file: string, caseName: string) => boolean;
  /**
   * T2 final check: when provided, the control locator must really be declared
   * by the UI page for that route (`data-m11-control` source literal).
   */
  readonly controlExists?: (route: string, control: string) => boolean;
  /** T2 final check: when true, `planned` statuses are rejected (no dangling/planned refs). */
  readonly requirePresent?: boolean;
}

const CONTROL_PATTERN = /^[a-z][a-z0-9]*(\.[a-z0-9-]+)+$/u;
const UNIT_FILE_PATTERN = /^tests\/ui\/[a-z][a-z0-9-]*\.test\.ts$/u;
const CASE_STATUSES: readonly string[] = Object.freeze(['planned', 'present']);
const ROUTE_ID_SET = new Set<string>(Object.keys(M11_ROUTE_HASHES));
const SCENARIO_ID_SET = new Set<string>(M11_ALLOWED_SCENARIO_IDS);
const TABLE_BY_KIND = new Map(INTENT_CAPABILITY_TABLE.map((entry) => [entry.kind, entry]));
const MANAGE_OP_KIND_SET = new Set<string>(M11_MANAGE_OP_KINDS);
const SESSION_BEHAVIOR_SET = new Set<string>(M11_SESSION_BEHAVIOR_KINDS);

function validateRouteAndCases(
  owner: string,
  route: string,
  control: string,
  unitCase: LedgerUnitCaseRef,
  browserCase: LedgerBrowserCaseRef,
  options: LedgerValidationOptions,
  errors: string[],
): void {
  if (!ROUTE_ID_SET.has(route)) errors.push(`${owner} has unknown route ${String(route)}`);
  if (typeof control !== 'string' || !CONTROL_PATTERN.test(control)) {
    errors.push(`${owner} has invalid control ${JSON.stringify(control)}`);
  }
  if (typeof unitCase.file !== 'string' || !UNIT_FILE_PATTERN.test(unitCase.file)) {
    errors.push(`${owner} has invalid unit case file ${JSON.stringify(unitCase.file)}`);
  }
  if (typeof unitCase.caseName !== 'string' || unitCase.caseName.trim().length === 0) {
    errors.push(`${owner} has an empty unit case name`);
  }
  if (!CASE_STATUSES.includes(unitCase.status)) {
    errors.push(`${owner} has invalid unit case status ${JSON.stringify(unitCase.status)}`);
  }
  if (!CASE_STATUSES.includes(browserCase.status)) {
    errors.push(`${owner} has invalid browser case status ${JSON.stringify(browserCase.status)}`);
  }
  if (options.requirePresent === true) {
    if (unitCase.status !== 'present') {
      errors.push(`${owner} unit case ${unitCase.file} is still ${String(unitCase.status)} (final ledger rejects planned)`);
    }
    if (browserCase.status !== 'present') {
      errors.push(`${owner} browserCase ${String(browserCase.scenario)} is still ${String(browserCase.status)} (final ledger rejects planned)`);
    }
  }
  if (options.controlExists !== undefined && !options.controlExists(route, control)) {
    errors.push(`${owner} control ${String(control)} is not declared by the ${String(route)} page`);
  }
  if (!SCENARIO_ID_SET.has(browserCase.scenario)) {
    errors.push(`${owner} has unknown browser scenario ${String(browserCase.scenario)}`);
  } else if (browserCase.status === 'present') {
    const spec = m11ScenarioById(browserCase.scenario);
    if (spec.driverStatus !== 'implemented') {
      errors.push(`${owner} browserCase ${spec.id} claims present but its driver is planned`);
    }
  }
  if (unitCase.status === 'present' && options.unitFileExists !== undefined && !options.unitFileExists(unitCase.file)) {
    errors.push(`${owner} unit case ${unitCase.file} claims present but the file is missing`);
  }
  if (
    unitCase.status === 'present'
    && options.unitCaseExists !== undefined
    && !options.unitCaseExists(unitCase.file, unitCase.caseName)
  ) {
    errors.push(`${owner} unit case "${unitCase.caseName}" does not exist in ${unitCase.file}`);
  }
}

function expectedProfiles(engines: readonly IntentEngine[]): readonly M11Profile[] {
  return [...new Set(engines.map((engine) => ENGINE_TO_PROFILE[engine]))];
}

export function validateActionLedger(
  ledger: ActionLedger,
  options: LedgerValidationOptions = {},
): readonly string[] {
  const errors: string[] = [];
  const seenIntentKinds = new Set<string>();
  const seenManageKinds = new Set<string>();
  const seenBehaviors = new Set<string>();
  const controlOwners = new Map<string, string>();

  const registerControl = (owner: string, control: string): void => {
    const existing = controlOwners.get(control);
    if (existing !== undefined) errors.push(`duplicate control: ${control} (${existing} and ${owner})`);
    else controlOwners.set(control, owner);
  };

  for (const entry of ledger.intents) {
    const owner = `intent ${String(entry.kind)}`;
    if (seenIntentKinds.has(entry.kind)) errors.push(`duplicate intent ledger entry: ${String(entry.kind)}`);
    seenIntentKinds.add(entry.kind);
    if (MANAGE_OP_KIND_SET.has(entry.kind)) {
      errors.push(`manage op kind ${String(entry.kind)} must not be counted as an intent`);
    }
    if (SESSION_BEHAVIOR_SET.has(entry.kind)) {
      errors.push(`session behavior ${String(entry.kind)} must not be counted as an intent`);
    }
    const tableEntry = TABLE_BY_KIND.get(entry.kind);
    if (tableEntry === undefined) {
      errors.push(`orphan intent ledger entry: ${String(entry.kind)}`);
    } else {
      const enginesMatch = entry.engines.length === tableEntry.engines.length
        && [...entry.engines].sort().every((engine, index) => engine === [...tableEntry.engines].sort()[index]);
      if (!enginesMatch) errors.push(`${owner} engines mismatch capability table`);
      if (entry.developer !== tableEntry.developer) errors.push(`${owner} developer flag mismatch capability table`);
      const required = expectedProfiles(tableEntry.engines);
      const profilesMatch = entry.profiles.length === required.length
        && [...entry.profiles].sort().every((profile, index) => profile === [...required].sort()[index]);
      if (!profilesMatch) errors.push(`${owner} profile mismatch with capability engines`);
    }
    validateRouteAndCases(owner, entry.route, entry.control, entry.unitCase, entry.browserCase, options, errors);
    registerControl(owner, entry.control);
  }
  for (const tableEntry of INTENT_CAPABILITY_TABLE) {
    if (!seenIntentKinds.has(tableEntry.kind)) errors.push(`missing intent ledger entry: ${tableEntry.kind}`);
  }
  const ordinaryCount = ledger.intents.filter((entry) => entry.developer === false).length;
  const developerCount = ledger.intents.filter((entry) => entry.developer === true).length;
  if (ordinaryCount !== M11_ORDINARY_INTENT_COUNT) {
    errors.push(`ordinary intent count ${ordinaryCount} does not match ${M11_ORDINARY_INTENT_COUNT}`);
  }
  if (developerCount !== M11_DEVELOPER_INTENT_COUNT) {
    errors.push(`developer intent count ${developerCount} does not match ${M11_DEVELOPER_INTENT_COUNT}`);
  }

  for (const entry of ledger.manageOps) {
    const owner = `manage op ${String(entry.kind)}`;
    if (seenManageKinds.has(entry.kind)) errors.push(`duplicate manage op ledger entry: ${String(entry.kind)}`);
    seenManageKinds.add(entry.kind);
    if (!MANAGE_OP_KIND_SET.has(entry.kind)) {
      errors.push(`orphan manage op ledger entry: ${String(entry.kind)}`);
    }
    if (seenIntentKinds.has(entry.kind)) {
      errors.push(`manage op ${String(entry.kind)} must not be counted as an intent`);
    }
    if (entry.profiles.length !== 1 || entry.profiles[0] !== 'standard-legacy') {
      errors.push(`${owner} must map only to the standard-legacy profile`);
    }
    validateRouteAndCases(owner, entry.route, entry.control, entry.unitCase, entry.browserCase, options, errors);
    registerControl(owner, entry.control);
  }
  for (const kind of M11_MANAGE_OP_KINDS) {
    if (!seenManageKinds.has(kind)) errors.push(`missing manage op ledger entry: ${kind}`);
  }

  for (const entry of ledger.sessionBehaviors) {
    const owner = `session behavior ${String(entry.behavior)}`;
    if (seenBehaviors.has(entry.behavior)) errors.push(`duplicate session behavior: ${String(entry.behavior)}`);
    seenBehaviors.add(entry.behavior);
    if (!SESSION_BEHAVIOR_SET.has(entry.behavior)) {
      errors.push(`orphan session behavior: ${String(entry.behavior)}`);
    }
    if (seenIntentKinds.has(entry.behavior) || MANAGE_OP_KIND_SET.has(entry.behavior)) {
      errors.push(`session behavior ${String(entry.behavior)} collides with an engine action kind`);
    }
    if (
      entry.profiles.length === 0
      || new Set(entry.profiles).size !== entry.profiles.length
      || entry.profiles.some((profile) => !M11_PROFILES.includes(profile))
    ) {
      errors.push(`${owner} has invalid profiles`);
    }
    validateRouteAndCases(owner, entry.route, entry.control, entry.unitCase, entry.browserCase, options, errors);
    registerControl(owner, entry.control);
  }
  for (const behavior of M11_SESSION_BEHAVIOR_KINDS) {
    if (!seenBehaviors.has(behavior)) errors.push(`missing session behavior: ${behavior}`);
  }

  return errors;
}

/** Declared stable control locator name for an engine intent, ManageOp or session behaviour. */
export function controlFor(kind: string): string {
  for (const entry of INTENT_ENTRIES) if (entry.kind === kind) return entry.control;
  for (const entry of MANAGE_OP_ENTRIES) if (entry.kind === kind) return entry.control;
  for (const entry of SESSION_BEHAVIOR_ENTRIES) if (entry.behavior === kind) return entry.control;
  throw new Error(`unknown ledger kind for control: ${kind}`);
}
