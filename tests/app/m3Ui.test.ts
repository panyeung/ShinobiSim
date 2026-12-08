import { describe, expect, it, vi } from 'vitest';

import {
  M2_VIEW_TEMPLATE,
  createM3ViewActions,
  mountM3View,
  type M3ViewActions,
  type M3ViewOptions,
  type M3ViewStatusNotice,
} from '../../src/app/view';
import { localizeResourceId } from '../../src/app/localization';
import type { MapRendererHandle } from '../../src/app/mapRenderer';
import { executeM3Command, type M3ArchiveBudgetContext, type M3CommandResult } from '../../src/simulation/core/engine';
import { projectM3Map } from '../../src/simulation/core/queries';
import { createM3MapRegistry } from '../../src/simulation/core/registry';
import { createM3World } from '../../src/simulation/core/state';
import type { M3PublicCommand, M3RejectionCode } from '../../src/simulation/core/commands';
import type { M3WorldState } from '../../src/simulation/core/types';
import type { M3EngineQuery, M3EngineQueryResult } from '../../src/workers/m3Protocol';

/* ------------------------------------------------------------------------- */
/* Minimal DOM                                                               */
/* ------------------------------------------------------------------------- */

interface FakeEventInit {
  readonly key?: string;
  readonly ctrlKey?: boolean;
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
  parentNode: FakeNode | null = null;

  constructor(
    readonly ownerDocument: FakeDocument,
    readonly nodeName: string,
    readonly nodeType: number,
  ) {}

  get children(): FakeElement[] {
    return this.childNodes.filter((node): node is FakeElement => node.nodeType === 1);
  }

  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): FakeNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }

  get textContent(): string {
    return this.ownText + this.childNodes.map((node) => node.textContent).join('');
  }

  set textContent(value: string) {
    this.ownText = value;
    this.childNodes.length = 0;
  }

  append(...nodes: FakeNode[]): void {
    for (const node of nodes) {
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

  replaceChildren(...nodes: FakeNode[]): void {
    for (const node of this.childNodes) node.parentNode = null;
    this.childNodes.length = 0;
    this.append(...nodes);
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'id') this.id = value;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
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
      ctrlKey: init.ctrlKey,
      defaultPrevented: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
    };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }

  focus(): void {
    this.ownerDocument.activeElement = this as unknown as FakeElement;
  }
}

class FakeElement extends FakeNode {
  readonly tagName: string;

  constructor(ownerDocument: FakeDocument, tagName: string) {
    super(ownerDocument, tagName.toUpperCase(), 1);
    this.tagName = tagName.toUpperCase();
  }
}

class FakeSelect extends FakeElement {
  disabled = false;
  private selectedValue = '';

  constructor(ownerDocument: FakeDocument) {
    super(ownerDocument, 'select');
  }

  get options(): FakeElement[] {
    return this.children.filter((child) => child.tagName === 'OPTION');
  }

  get value(): string {
    if (this.selectedValue.length > 0 && this.options.some((option) => (option as FakeOption).value === this.selectedValue)) {
      return this.selectedValue;
    }
    return (this.options[0] as FakeOption | undefined)?.value ?? '';
  }

  set value(value: string) {
    this.selectedValue = value;
  }
}

class FakeOption extends FakeElement {
  value = '';

  constructor(ownerDocument: FakeDocument) {
    super(ownerDocument, 'option');
  }
}

class FakeInput extends FakeElement {
  type = 'text';
  min = '';
  max = '';
  step = '';
  value = '';
  checked = false;
  disabled = false;

  constructor(ownerDocument: FakeDocument) {
    super(ownerDocument, 'input');
  }
}

class FakeButton extends FakeElement {
  type = 'button';
  disabled = false;

  constructor(ownerDocument: FakeDocument) {
    super(ownerDocument, 'button');
  }
}

class FakeDocument {
  activeElement: FakeElement | null = null;

  createElement(tag: string): FakeElement {
    switch (tag) {
      case 'select':
        return new FakeSelect(this);
      case 'option':
        return new FakeOption(this);
      case 'input':
        return new FakeInput(this);
      case 'button':
        return new FakeButton(this);
      default:
        return new FakeElement(this, tag);
    }
  }

  createTextNode(text: string): FakeNode {
    const node = new FakeNode(this, '#text', 3);
    node.ownText = text;
    return node;
  }
}

function findByTestId(root: FakeNode, testId: string): FakeElement | null {
  if (root instanceof FakeElement && root.dataset.testid === testId) return root;
  for (const child of root.children) {
    const found = findByTestId(child, testId);
    if (found) return found;
  }
  return null;
}

function click(element: FakeElement): void {
  element.dispatch('click');
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

/* ------------------------------------------------------------------------- */
/* Deterministic M3 fixtures                                                 */
/* ------------------------------------------------------------------------- */

function budgetContext(state: M3WorldState): M3ArchiveBudgetContext {
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    budget: {
      monthIndex: state.clock.monthIndex,
      targetMonthStatus: 'current',
      legacyEventCount: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === state.clock.monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

function issueTravelContract(state: M3WorldState, seed: string): { state: M3WorldState; contractId: string } {
  const controlledCharacterId = state.politics.controlledCharacterId!;
  const issuerOffice = state.politics.offices.find((office) => office.holderId !== controlledCharacterId)!;
  const issuerCharacterId = issuerOffice.holderId!;
  const issuerAccount = state.economy.accounts.find((account) => account.kind === 'settlement'
    && account.settlementId === issuerOffice.settlementId
    && account.resourceId === 'shinobi-m3:resource-currency')!;
  const issuerWorld: M3WorldState = {
    ...state,
    politics: { ...state.politics, controlledCharacterId: issuerCharacterId },
  };
  const issued = executeM3Command(issuerWorld, {
    commandId: `ui-issue-${seed}`,
    actorId: issuerWorld.controllerId,
    expectedRevision: issuerWorld.revision,
    kind: 'create_contract',
    payload: {
      actingCharacterId: issuerCharacterId,
      issuerAccountId: issuerAccount.accountId,
      objective: { kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p8' },
      deadlineMonthIndex: 24,
      rewardResourceId: issuerAccount.resourceId,
      rewardQuantity: 1,
    },
  }, budgetContext(issuerWorld));
  if (issued.result.status !== 'applied') throw new Error(`Fixture could not issue a contract: ${issued.result.status}`);
  return {
    state: {
      ...issued.state,
      politics: { ...issued.state.politics, controlledCharacterId },
    },
    contractId: issued.state.contracts.at(-1)!.contractId,
  };
}

function acceptContractFixture(state: M3WorldState, contractId: string): M3WorldState {
  const accepted = executeM3Command(state, {
    commandId: `ui-accept-${contractId}`,
    actorId: state.controllerId,
    expectedRevision: state.revision,
    kind: 'accept_contract',
    payload: { actingCharacterId: state.politics.controlledCharacterId!, contractId },
  }, budgetContext(state));
  if (accepted.result.status !== 'applied') throw new Error(`Fixture could not accept the contract: ${accepted.result.status}`);
  return accepted.state;
}

function buildFixture(seed = 'm3-ui-01'): {
  openWorld: M3WorldState;
  openContractId: string;
  acceptedWorld: M3WorldState;
  acceptedContractId: string;
  registry: ReturnType<typeof createM3MapRegistry>;
} {
  const registry = createM3MapRegistry();
  const base = createM3World({ seed, registry });
  const open = issueTravelContract(base, seed);
  const acceptedWorld = acceptContractFixture(open.state, open.contractId);
  return {
    openWorld: open.state,
    openContractId: open.contractId,
    acceptedWorld,
    acceptedContractId: open.contractId,
    registry,
  };
}

/* ------------------------------------------------------------------------- */
/* Mount harness                                                             */
/* ------------------------------------------------------------------------- */

interface Harness {
  readonly root: FakeElement;
  readonly tracker: {
    notices: M3ViewStatusNotice[];
    clear(): void;
    waitForTone(tone: M3ViewStatusNotice['tone']): Promise<M3ViewStatusNotice>;
  };
  readonly mount: () => void;
  readonly dispose: () => void;
  readonly acts: {
    acceptContract: ReturnType<typeof vi.fn>;
    startTravel: ReturnType<typeof vi.fn>;
    createContract: ReturnType<typeof vi.fn>;
    transferResources: ReturnType<typeof vi.fn>;
    setDelegation: ReturnType<typeof vi.fn>;
  };
}

function appliedResult(revision = 1): M3CommandResult {
  return { status: 'applied', commandId: 'ui-test', revision, duplicate: false, events: [] };
}

function rejectedResult(code: M3RejectionCode, message: string): M3CommandResult {
  return { status: 'rejected', commandId: 'ui-test', revision: 1, code, message };
}

function mountHarness(
  world: M3WorldState,
  registry: ReturnType<typeof createM3MapRegistry>,
  overrides: Partial<M3ViewActions> = {},
  onAdvance: M3ViewOptions['onAdvance'] = vi.fn(),
  queryOverride?: M3ViewOptions['query'],
): Harness {
  const document = new FakeDocument();
  const root = document.createElement('div');

  const currentWorld = world;
  const query = {
    query: vi.fn(async (request: M3EngineQuery): Promise<M3EngineQueryResult> => {
      if (request.kind === 'm3_map') {
        return { kind: 'm3_map', value: projectM3Map(currentWorld, registry) };
      }
      if (request.kind === 'snapshot') {
        return { kind: 'snapshot', value: { state: currentWorld, hash: 'sha256:fixture' } };
      }
      throw new Error(`Unexpected query ${request.kind}`);
    }),
  };

  const notices: M3ViewStatusNotice[] = [];
  const waiters: Array<{
    tone: M3ViewStatusNotice['tone'];
    resolve: (notice: M3ViewStatusNotice) => void;
  }> = [];
  const onStatus = (notice: M3ViewStatusNotice): void => {
    notices.push(notice);
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      if (waiters[index]!.tone !== notice.tone) continue;
      waiters[index]!.resolve(notice);
      waiters.splice(index, 1);
    }
  };
  const tracker = {
    notices,
    clear(): void {
      notices.length = 0;
    },
    waitForTone(tone: M3ViewStatusNotice['tone']): Promise<M3ViewStatusNotice> {
      const existing = notices.find((notice) => notice.tone === tone);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve) => waiters.push({ tone, resolve }));
    },
  };

  const acts = {
    acceptContract: vi.fn(async () => appliedResult()),
    startTravel: vi.fn(async () => appliedResult()),
    createContract: vi.fn(async () => appliedResult()),
    transferResources: vi.fn(async () => appliedResult()),
    setDelegation: vi.fn(async () => appliedResult()),
    ...overrides,
  } as Record<keyof M3ViewActions, ReturnType<typeof vi.fn>>;

  let dispose: () => void = () => undefined;
  const options: M3ViewOptions = {
    query: queryOverride ?? query,
    actions: acts as unknown as M3ViewActions,
    onAdvance,
    mountMap: () => ({
      scene: {} as MapRendererHandle['scene'],
      update: () => undefined,
      resize: () => undefined,
      dispose: () => undefined,
    }),
    onStatus,
  };

  const mount = (): void => {
    dispose = mountM3View(root as unknown as HTMLElement, options);
  };
  return { root, tracker, mount, dispose: () => dispose(), acts };
}

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

describe('M3 public view', () => {
  it('renders the world summary, roster, offices and settlement balances from the read-only snapshot', async () => {
    const fixture = buildFixture();
    const harness = mountHarness(fixture.openWorld, fixture.registry);
    harness.mount();
    await harness.tracker.waitForTone('ok');

    expect(findByTestId(harness.root, 'm3-summary-world')!.textContent).toBe(fixture.openWorld.worldId);
    expect(findByTestId(harness.root, 'm3-summary-controlled')!.textContent)
      .toBe(fixture.openWorld.politics.controlledCharacterId);
    expect(findByTestId(harness.root, 'm3-summary-calendar')!.textContent).toContain('Year 1');

    const controlledId = fixture.openWorld.politics.controlledCharacterId!;
    expect(findByTestId(harness.root, `m3-roster-${controlledId}`)!.textContent).toContain('CONTROLLED');

    const office = fixture.openWorld.politics.offices.find((candidate) => candidate.holderId === controlledId)!;
    expect(findByTestId(harness.root, `m3-office-${office.officeId}`)!.textContent).toContain('account.spend:');

    const settlementAccount = fixture.openWorld.economy.accounts.find((account) => account.kind === 'settlement' && account.settlementId === office.settlementId)!;
    expect(findByTestId(harness.root, `m3-account-${settlementAccount.accountId}`)!.textContent)
      .toContain(`balance ${settlementAccount.balance}`);
    expect(findByTestId(harness.root, `m3-account-${settlementAccount.accountId}`)!.textContent)
      .toContain(localizeResourceId(settlementAccount.resourceId));

    expect(harness.root.textContent).not.toContain('Not loaded');
    harness.dispose();
  });

  it('reports an unavailable world and disables every command when the query fails', async () => {
    const fixture = buildFixture();
    const harness = mountHarness(fixture.openWorld, fixture.registry, {}, vi.fn(), {
      query: vi.fn(async () => {
        throw new Error('worker is not ready');
      }),
    });
    harness.mount();
    const unavailable = await harness.tracker.waitForTone('bad');

    expect(unavailable.text).toContain('worker is not ready');
    expect((findByTestId(harness.root, 'm3-advance') as FakeButton).disabled).toBe(true);
    expect((findByTestId(harness.root, 'm3-contract-submit') as FakeButton).disabled).toBe(true);
    expect((findByTestId(harness.root, 'm3-transfer-submit') as FakeButton).disabled).toBe(true);
    expect((findByTestId(harness.root, 'm3-delegation-submit') as FakeButton).disabled).toBe(true);
    expect(findByTestId(harness.root, 'm3-map-fallback')!.textContent).toContain('No M3 map projection');
    harness.dispose();
  });

  it('keeps the M2 diagnostic template and does not disturb existing root content', async () => {
    expect(M2_VIEW_TEMPLATE).toContain('Seed');
    expect(M2_VIEW_TEMPLATE).toContain('Advance');

    const fixture = buildFixture();
    const harness = mountHarness(fixture.openWorld, fixture.registry);
    const marker = harness.root.ownerDocument.createElement('div');
    marker.dataset.testid = 'm2-marker';
    harness.root.append(marker);
    harness.mount();
    await harness.tracker.waitForTone('ok');
    expect(findByTestId(harness.root, 'm2-marker')).not.toBeNull();
    harness.dispose();
  });

  it('disables travel for an open contract and explains that acceptance must come first', async () => {
    const fixture = buildFixture();
    const harness = mountHarness(fixture.openWorld, fixture.registry);
    harness.mount();
    await harness.tracker.waitForTone('ok');

    const travel = findByTestId(harness.root, `m3-travel-${fixture.openContractId}`) as FakeButton;
    const accept = findByTestId(harness.root, `m3-accept-${fixture.openContractId}`) as FakeButton;
    expect(travel.disabled).toBe(true);
    expect(accept.disabled).toBe(false);
    expect(findByTestId(harness.root, `m3-travel-reason-${fixture.openContractId}`)!.textContent)
      .toContain('Accept this contract first');
    harness.dispose();
  });

  it('enables travel only for an accepted, bound reach-province contract', async () => {
    const fixture = buildFixture();
    const harness = mountHarness(fixture.acceptedWorld, fixture.registry);
    harness.mount();
    await harness.tracker.waitForTone('ok');

    const travel = findByTestId(harness.root, `m3-travel-${fixture.acceptedContractId}`) as FakeButton;
    expect(travel.disabled).toBe(false);
    click(travel);
    await harness.tracker.waitForTone('ok');

    expect(harness.acts.startTravel).toHaveBeenCalledTimes(1);
    expect(harness.acts.startTravel.mock.calls[0]![0]).toMatchObject({
      actorId: fixture.acceptedWorld.controllerId,
      expectedRevision: fixture.acceptedWorld.revision,
      actingCharacterId: fixture.acceptedWorld.politics.controlledCharacterId,
      contractId: fixture.acceptedContractId,
    });
    harness.dispose();
  });

  it('reports a rejected command as an error and never as success', async () => {
    const fixture = buildFixture();
    const harness = mountHarness(fixture.openWorld, fixture.registry, {
      acceptContract: vi.fn(async () => rejectedResult(
        'UNAUTHORIZED_ACTOR',
        'The command envelope is not authorized by the world controller',
      )),
    });
    harness.mount();
    await harness.tracker.waitForTone('ok');
    harness.tracker.clear();

    click(findByTestId(harness.root, `m3-accept-${fixture.openContractId}`)!);
    const rejected = await harness.tracker.waitForTone('bad');

    expect(rejected.text).toContain('UNAUTHORIZED_ACTOR');
    expect(harness.tracker.notices.filter((notice) => notice.tone === 'ok')).toEqual([]);
    harness.dispose();
  });

  it('shows success only after the injected action returns an applied result', async () => {
    const fixture = buildFixture();
    let resolveAction: (result: M3CommandResult) => void = () => undefined;
    const harness = mountHarness(fixture.openWorld, fixture.registry, {
      acceptContract: vi.fn(() => new Promise<M3CommandResult>((resolve) => {
        resolveAction = resolve;
      })),
    });
    harness.mount();
    await harness.tracker.waitForTone('ok');
    harness.tracker.clear();

    click(findByTestId(harness.root, `m3-accept-${fixture.openContractId}`)!);
    await flushMicrotasks();
    expect(harness.tracker.notices.filter((notice) => notice.tone === 'ok')).toEqual([]);

    resolveAction(appliedResult(fixture.openWorld.revision + 1));
    const applied = await harness.tracker.waitForTone('ok');
    expect(applied.text).toContain('Accepted the contract');
    harness.dispose();
  });

  it('supports keyboard map navigation and Escape to clear the selection', async () => {
    const fixture = buildFixture();
    const harness = mountHarness(fixture.openWorld, fixture.registry);
    harness.mount();
    await harness.tracker.waitForTone('ok');

    const listbox = findByTestId(harness.root, 'm3-map-fallback')!;
    const options = listbox.children.filter((child) => child.getAttribute('role') === 'option');
    expect(options.length).toBeGreaterThan(1);

    listbox.dispatch('keydown', { key: 'Home' });
    expect(harness.root.ownerDocument.activeElement).toBe(options[0]);

    listbox.dispatch('keydown', { key: 'ArrowDown', target: options[0] as FakeElement });
    expect(harness.root.ownerDocument.activeElement).toBe(options[1]);

    click(options[1]!);
    expect(options[1]!.getAttribute('aria-selected')).toBe('true');
    expect(findByTestId(harness.root, 'm3-map-selection')!.textContent).not.toContain('Nothing selected');

    findByTestId(harness.root, 'm3-view')!.dispatch('keydown', { key: 'Escape' });
    expect(findByTestId(harness.root, 'm3-map-selection')!.textContent).toContain('Nothing selected');
    harness.dispose();
  });

  it('creates a contract from the selected issuer account through the injected action', async () => {
    const fixture = buildFixture();
    const harness = mountHarness(fixture.openWorld, fixture.registry);
    harness.mount();
    await harness.tracker.waitForTone('ok');

    const issuer = findByTestId(harness.root, 'm3-contract-issuer') as unknown as FakeSelect;
    const funded = fixture.openWorld.economy.accounts.find((account) => account.kind === 'settlement'
      && account.balance >= 1
      && issuer.options.some((option) => (option as FakeOption).value === account.accountId));
    expect(funded).toBeDefined();
    issuer.value = funded!.accountId;
    issuer.dispatch('change');

    const target = findByTestId(harness.root, 'm3-contract-target') as unknown as FakeSelect;
    expect(target.options.length).toBeGreaterThan(0);
    findByTestId(harness.root, 'm3-contract-controls')!.dispatch('submit');
    await harness.tracker.waitForTone('ok');

    expect(harness.acts.createContract).toHaveBeenCalledWith(expect.objectContaining({
      actingCharacterId: fixture.openWorld.politics.controlledCharacterId,
      expectedRevision: fixture.openWorld.revision,
      issuerAccountId: funded!.accountId,
      objective: { kind: 'reach_province', targetProvinceId: target.value },
      rewardResourceId: funded!.resourceId,
      rewardQuantity: 1,
    }));
    harness.dispose();
  });

  it('transfers a resource between settlement accounts of the same resource', async () => {
    const fixture = buildFixture();
    const harness = mountHarness(fixture.openWorld, fixture.registry);
    harness.mount();
    await harness.tracker.waitForTone('ok');

    const source = findByTestId(harness.root, 'm3-transfer-source') as unknown as FakeSelect;
    const destination = findByTestId(harness.root, 'm3-transfer-destination') as unknown as FakeSelect;
    expect(source.options.length).toBeGreaterThan(0);
    expect(destination.options.length).toBeGreaterThan(0);
    const resourceId = fixture.openWorld.economy.accounts.find((account) => account.accountId === source.value)!.resourceId;
    expect(findByTestId(harness.root, 'm3-transfer-resource')!.textContent)
      .toContain(localizeResourceId(resourceId));
    (findByTestId(harness.root, 'm3-transfer-quantity') as unknown as FakeInput).value = '2';

    findByTestId(harness.root, 'm3-transfer-controls')!.dispatch('submit');
    await harness.tracker.waitForTone('ok');

    expect(harness.acts.transferResources).toHaveBeenCalledWith(expect.objectContaining({
      actingCharacterId: fixture.openWorld.politics.controlledCharacterId,
      expectedRevision: fixture.openWorld.revision,
      sourceAccountId: source.value,
      destinationAccountId: destination.value,
      resourceId,
      quantity: 2,
    }));
    harness.dispose();
  });

  it('delegates a held office permission to another living character', async () => {
    const fixture = buildFixture();
    const harness = mountHarness(fixture.openWorld, fixture.registry);
    harness.mount();
    await harness.tracker.waitForTone('ok');

    const office = findByTestId(harness.root, 'm3-delegation-office') as unknown as FakeSelect;
    const delegate = findByTestId(harness.root, 'm3-delegation-delegate') as unknown as FakeSelect;
    expect(office.options.length).toBe(1);
    expect(delegate.options.length).toBeGreaterThan(0);

    const permission = findByTestId(harness.root, 'm3-delegation-permission-0') as unknown as FakeInput;
    expect(permission.value).toContain('account.spend:');
    permission.checked = true;

    findByTestId(harness.root, 'm3-delegation-controls')!.dispatch('submit');
    await harness.tracker.waitForTone('ok');

    expect(harness.acts.setDelegation).toHaveBeenCalledWith(expect.objectContaining({
      actingCharacterId: fixture.openWorld.politics.controlledCharacterId,
      expectedRevision: fixture.openWorld.revision,
      officeId: office.value,
      delegateId: delegate.value,
      permissions: [permission.value],
      expiresMonthIndex: null,
    }));
    harness.dispose();
  });

  it('routes the injected advance callback and refreshes the view', async () => {
    const fixture = buildFixture();
    const advance = vi.fn(async () => undefined);
    const harness = mountHarness(fixture.openWorld, fixture.registry, {}, advance);
    harness.mount();
    await harness.tracker.waitForTone('ok');
    harness.tracker.clear();

    click(findByTestId(harness.root, 'm3-advance')!);
    await flushMicrotasks();
    expect(advance).toHaveBeenCalledTimes(1);
    harness.dispose();
  });
});

describe('createM3ViewActions', () => {
  it('wraps every intent in a frozen-schema command with the acting character and expected revision', async () => {
    const seen: M3PublicCommand[] = [];
    const actions = createM3ViewActions({
      execute: async (command) => {
        seen.push(command);
        return appliedResult();
      },
    });

    await actions.acceptContract({
      actorId: 'player_000000000001',
      expectedRevision: 7,
      actingCharacterId: 'character_000000000001',
      contractId: 'contract_000000000001',
    });
    await actions.startTravel({
      actorId: 'player_000000000001',
      expectedRevision: 8,
      actingCharacterId: 'character_000000000001',
      contractId: 'contract_000000000001',
    });
    await actions.transferResources({
      actorId: 'player_000000000001',
      expectedRevision: 9,
      actingCharacterId: 'character_000000000001',
      sourceAccountId: 'account_000000000001',
      destinationAccountId: 'account_000000000002',
      resourceId: 'shinobi-m3:resource-food',
      quantity: 5,
    });
    await actions.setDelegation({
      actorId: 'player_000000000001',
      expectedRevision: 10,
      actingCharacterId: 'character_000000000001',
      officeId: 'office_000000000001',
      delegateId: 'character_000000000002',
      permissions: ['account.spend:shinobi-m3:settlement-s1'],
      expiresMonthIndex: null,
    });

    expect(seen.map((command) => command.kind)).toEqual([
      'accept_contract',
      'start_travel',
      'transfer_resources',
      'set_delegation',
    ]);
    for (const command of seen) {
      expect(command.actorId).toBe('player_000000000001');
      expect(command.expectedRevision).toBeGreaterThanOrEqual(7);
      expect(command.commandId.startsWith('ui-')).toBe(true);
    }
  });

  it('generates a stable command id for an identical retry and a different id for another payload', async () => {
    const seen: M3PublicCommand[] = [];
    const actions = createM3ViewActions({
      execute: async (command) => {
        seen.push(command);
        return appliedResult();
      },
    });
    const intent = {
      actorId: 'player_000000000001',
      expectedRevision: 3,
      actingCharacterId: 'character_000000000001',
      contractId: 'contract_000000000001',
    };
    await actions.acceptContract(intent);
    await actions.acceptContract(intent);
    await actions.acceptContract({ ...intent, contractId: 'contract_000000000002' });
    await actions.acceptContract({ ...intent, expectedRevision: intent.expectedRevision + 1 });

    expect(seen[0]!.commandId).toBe(seen[1]!.commandId);
    expect(seen[0]!.commandId).not.toBe(seen[2]!.commandId);
    expect(seen[2]!.commandId).not.toBe(seen[3]!.commandId);
  });
});
