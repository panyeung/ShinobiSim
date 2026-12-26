import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { localizeM9Text } from '../../src/app/m9Localization';
import { mountM9Extensions } from '../../src/app/m9View';
import type { M9ClientPort } from '../../src/app/m9App';
import { createM9World } from '../../src/simulation/core/m9WorldCreation';
import { rulesOverviewQuery } from '../../src/simulation/core/m9Queries';
import type { M9RulesOverview } from '../../src/simulation/core/m9Queries';
import type { M9WorldState } from '../../src/simulation/core/m9Types';
import type { M9ModListItem } from '../../src/workers/m9Protocol';
import type { M9ScenarioListItem, M9WorldListItem } from '../../src/persistence/m9Store';
import type { M9ValidateModResult } from '../../src/workers/m9Protocol';

const CJK = /[\u3400-\u9fff]/u;
const RAW_DEFINITION_ID = /(?:m9-view:|m9-editor-draft:|m9\.(?:editor|mods|scenarios|rules)\.[A-Za-z0-9_.:]+)/u;

/* ------------------------------------------------------------------------- */
/* Minimal fake DOM (node environment; same shape as tests/app/m8Entry)      */
/* ------------------------------------------------------------------------- */

interface FakeFile {
  readonly name?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

class FakeElement {
  readonly childNodes: Array<FakeElement | string> = [];
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, Array<(event?: unknown) => void>>();
  className = '';
  id = '';
  hidden = false;
  disabled = false;
  type = '';
  accept = '';
  autocomplete = '';
  tabIndex = 0;
  checked = false;
  href = '';
  download = '';
  private ownText = '';
  tagName = '';
  readonly style: Record<string, string> = {};
  files: readonly FakeFile[] | null = null;
  private _value = '';

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get textContent(): string {
    return this.ownText + this.children.map((child) => child.textContent).join('');
  }

  set textContent(value: string) {
    this.ownText = value;
    this.childNodes.length = 0;
  }

  get text(): string {
    return this.textContent;
  }

  get children(): FakeElement[] {
    return this.childNodes.filter((node): node is FakeElement => typeof node !== 'string');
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

  append(...nodes: Array<FakeElement | string>): void {
    for (const node of nodes) this.childNodes.push(node);
  }

  replaceChildren(...nodes: Array<FakeElement | string>): void {
    this.childNodes.length = 0;
    this.append(...nodes);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'id') this.id = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(type: string, listener: (event?: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  dispatch(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ type, target: this, preventDefault() { /* noop */ } });
    }
  }

  click(): void {
    if (this.disabled) return;
    this.dispatch('click');
  }

  allByTestId(testId: string): FakeElement[] {
    const out: FakeElement[] = [];
    if (this.dataset.testid === testId) out.push(this);
    for (const child of this.children) out.push(...child.allByTestId(testId));
    return out;
  }

  collect(predicate: (element: FakeElement) => boolean): FakeElement[] {
    const out: FakeElement[] = [];
    if (predicate(this)) out.push(this);
    for (const child of this.children) out.push(...child.collect(predicate));
    return out;
  }
}

function makeElement(tag: string): FakeElement {
  return new FakeElement(tag);
}

async function flush(): Promise<void> {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const end = Date.now() + 15_000;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function byTestId(root: FakeElement, testId: string): FakeElement {
  const found = root.allByTestId(testId)[0];
  if (found === undefined) throw new Error(`Missing element [data-testid="${testId}"]`);
  return found;
}

function byIdAttribute(root: FakeElement, id: string): FakeElement | null {
  return root.collect((element) => element.attributes.get('id') === id)[0] ?? null;
}

function utf8Base64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

function fileOf(name: string, bytes: Uint8Array): FakeFile {
  return {
    name,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  };
}

/* ------------------------------------------------------------------------- */
/* Fake client                                                               */
/* ------------------------------------------------------------------------- */

const VIEW_PACKAGE_DOC = {
  format: 'shinobi-mod',
  formatVersion: 1,
  manifest: {
    id: 'm9-view',
    version: '1.0.0',
    nameKey: 'm9-view:name.label',
    descriptionKey: 'm9-view:desc.label',
  },
  text: [
    { locale: 'zh-CN', key: 'm9-view:name.label', value: '视图示例模组' },
    { locale: 'zh-CN', key: 'm9-view:desc.label', value: '视图测试模组说明' },
    { locale: 'zh-CN', key: 'm9-view:scn.label', value: '视图场景' },
    { locale: 'zh-CN', key: 'm9-view:scn.desc', value: '视图测试场景说明' },
    { locale: 'zh-CN', key: 'm9-view:rule.label', value: '视图规则' },
    { locale: 'zh-CN', key: 'm9-view:choice.label', value: '视图选择' },
    { locale: 'zh-CN', key: 'm9-view:trait.label', value: '视图特质' },
    { locale: 'zh-CN', key: 'm9-view:meter.label', value: '视图计量' },
  ],
  content: {
    packs: [{
      id: 'm9-view',
      version: '1.0.0',
      definitions: [
        { id: 'm9-view:rule-a', kind: 'm9_rule', version: '1.0.0', data: { labelKey: 'm9-view:rule.label' } },
        { id: 'm9-view:trait-a', kind: 'm9_trait', version: '1.0.0', data: { labelKey: 'm9-view:trait.label' } },
        { id: 'm9-view:meter-a', kind: 'm9_meter', version: '1.0.0', data: { labelKey: 'm9-view:meter.label' } },
        { id: 'm9-view:scenario-a', kind: 'm9_scenario', version: '1.0.0', data: { labelKey: 'm9-view:scn.label' } },
      ],
    }],
  },
};

interface FakeClientBox {
  client: M9ClientPort;
  readonly calls: Record<string, unknown[][]>;
  readonly mods: M9ModListItem[];
  readonly stored: M9WorldListItem[];
  state: M9WorldState;
  overview: M9RulesOverview;
  characterRules: unknown;
  packageBase64: string;
  initPackage: string;
}

function makeFakeClient(): FakeClientBox {
  const state = createM9World({ seed: 'm9-view-world' });
  const overview: M9RulesOverview = {
    ...rulesOverviewQuery(state),
    scenarioLabelKey: 'm9-view:scn.label',
    baseRules: 'exclude',
    modClosure: ['m9-view'],
    ruleCount: 1,
    traitDefinitionCount: 1,
    meterDefinitionCount: 1,
    firesThisMonth: 1,
    fireCounts: [{ ruleId: 'm9-view:rule-a', labelKey: 'm9-view:rule.label', fires: 1, maxFiresPerWorld: 6 }],
    activeTraits: ['m9-view:trait-a'],
  };
  const calls: Record<string, unknown[][]> = {};
  const record = (name: string, args: unknown[]): void => {
    calls[name] ??= [];
    calls[name]!.push(args);
  };
  const packageBase64 = utf8Base64(JSON.stringify(VIEW_PACKAGE_DOC));
  const modRow = (modId: string, enabled: boolean): M9ModListItem => ({
    modId,
    version: '1.0.0',
    mode: 'total-conversion',
    manifest: {
      id: modId,
      version: '1.0.0',
      nameKey: 'm9-view:name.label',
      descriptionKey: 'm9-view:desc.label',
      mode: 'total-conversion',
      compatibleEngineRange: '>=0.11.0 <0.12.0',
      dependencies: [],
      conflicts: [],
      contentPackIds: [modId],
      capabilities: ['rules', 'traits', 'meters', 'scenarios'],
      overrides: [],
      files: [],
    },
    packageHash: 'ab'.repeat(32),
    packageByteLength: 1234,
    contentHash: `sha256:${'cd'.repeat(32)}`,
    enabled,
    installedAtEpochMs: 1_735_000_000_000,
    fileName: `${modId}-1.0.0.shinobi-mod.json`,
  });
  const mods: M9ModListItem[] = [modRow('m9-view', true)];
  const stored: M9WorldListItem[] = [{
    worldKey: `${state.worldId}#main`,
    worldId: state.worldId,
    branchId: 'main',
    revision: state.revision,
    monthIndex: state.clock.monthIndex,
    savedAtEpochMs: 1_735_000_000_000,
    compatibility: 'current',
  }];
  const scenarios: M9ScenarioListItem[] = [
    {
      scenarioId: 'shinobi-m9:scenario-standard',
      labelKey: 'm9.scenarios.standard.label',
      descriptionKey: 'm9.scenarios.standard.description',
      iconAssetPath: null,
      mode: 'standard',
      modIds: [],
      modClosureReady: true,
      baseRules: 'include',
    },
    {
      scenarioId: 'm9-view:scenario-a',
      labelKey: 'm9-view:scn.label',
      descriptionKey: 'm9-view:scn.desc',
      iconAssetPath: null,
      mode: 'total-conversion',
      modIds: ['m9-view'],
      modClosureReady: true,
      baseRules: 'exclude',
    },
    {
      scenarioId: 'm9-view:scenario-broken',
      labelKey: 'm9-view:scn.label',
      descriptionKey: 'm9-view:scn.desc',
      iconAssetPath: null,
      mode: 'scenario',
      modIds: ['m9-view'],
      modClosureReady: false,
      reasonCode: 'MOD_DEPENDENCY_MISSING',
      baseRules: 'include',
    },
  ];
  const box: FakeClientBox = {
    client: undefined as unknown as M9ClientPort,
    calls,
    mods,
    stored,
    state,
    overview,
    characterRules: {
      traits: [{ traitId: 'm9-view:trait-a', labelKey: 'm9-view:trait.label' }],
      meters: [{ meterId: 'm9-view:meter-a', labelKey: 'm9-view:meter.label', value: 3, min: 0, max: 10, initial: 5 }],
    },
    packageBase64,
    initPackage: utf8Base64('not a valid package'),
  };
  const operations: Record<string, (...args: never[]) => unknown> = {
    create: (seed: unknown, _profession?: unknown, _months?: unknown, _onProgress?: unknown, _commandId?: unknown, scenarioId?: unknown) => {
      record('create', [seed, scenarioId]);
      return Promise.resolve(state);
    },
    load: (worldId: unknown, branchId: unknown) => {
      record('load', [worldId, branchId]);
      return Promise.resolve(state);
    },
    listStored: () => Promise.resolve([...stored]),
    save: () => {
      record('save', []);
      return Promise.resolve({
        worldId: state.worldId,
        branchId: 'main',
        worldKey: `${state.worldId}#main`,
        revision: state.revision,
        checksum: `sha256:${'ef'.repeat(32)}`,
        savedAtEpochMs: 1_735_000_000_000,
        checkpointCreated: true,
      });
    },
    advance: (command: { commandId: string }, onProgress?: (progress: unknown) => void) => {
      record('advance', [command]);
      onProgress?.({ completedMonths: 1, totalMonths: 3, revision: state.revision + 1, monthIndex: 1 });
      return Promise.resolve({
        status: 'applied',
        commandId: command.commandId,
        revision: state.revision + 1,
        duplicate: false,
        events: [],
      });
    },
    cancel: (commandId: unknown) => {
      record('cancel', [commandId]);
      return Promise.resolve(true);
    },
    query: (query: { kind: string; payload?: { characterId?: string } }) => {
      record('query', [query]);
      if (query.kind === 'rules_overview') return Promise.resolve({ kind: 'rules_overview', value: overview });
      if (query.kind === 'character_rules') return Promise.resolve({ kind: 'character_rules', value: box.characterRules });
      throw new Error(`unexpected query ${query.kind}`);
    },
    exportPortable: (worldId: unknown, branchId: unknown) => {
      record('exportPortable', [worldId, branchId]);
      return Promise.resolve({
        fileName: 'm9-view-world.gzip.shinobi.gz',
        encoding: 'gzip',
        base64: utf8Base64('gzip-bytes'),
        sha256: `sha256:${'11'.repeat(32)}`,
        byteLength: 10,
      });
    },
    importPortable: (base64: unknown) => {
      record('importPortable', [base64]);
      return Promise.resolve(state);
    },
    validateMod: (base64: unknown) => {
      record('validateMod', [base64]);
      if (base64 === box.initPackage) {
        return Promise.resolve({
          ok: false,
          code: 'MOD_RULE_INVALID',
          message: 'MOD_RULE_INVALID: raw',
        } satisfies M9ValidateModResult);
      }
      return Promise.resolve({
        ok: true,
        manifest: modRow('m9-view', true).manifest,
        packageHash: 'ab'.repeat(32),
        contentHash: `sha256:${'cd'.repeat(32)}`,
        closure: ['m9-view'],
        dependencyOrder: ['m9-view'],
        sanitizedCount: 1,
        warnings: ['1 text value(s) were sanitized'],
      } satisfies M9ValidateModResult);
    },
    installMod: (base64: unknown, fileName: unknown) => {
      record('installMod', [base64, fileName]);
      const added = modRow('m9-view-2', true);
      if (!mods.some((mod) => mod.modId === added.modId)) mods.push(added);
      return Promise.resolve({ modId: added.modId });
    },
    listMods: () => Promise.resolve([...mods]),
    removeMod: (modId: unknown) => {
      record('removeMod', [modId]);
      if (modId === 'm9-view') {
        return Promise.reject(Object.assign(new Error('MOD_IN_USE: pinned'), { code: 'MOD_IN_USE' }));
      }
      const index = mods.findIndex((mod) => mod.modId === modId);
      if (index >= 0) mods.splice(index, 1);
      return Promise.resolve(true);
    },
    setModEnabled: (modId: unknown, enabled: unknown) => {
      record('setModEnabled', [modId, enabled]);
      if (modId === 'm9-view' && enabled === false) {
        return Promise.reject(Object.assign(new Error('MOD_IN_USE: pinned'), { code: 'MOD_IN_USE' }));
      }
      return Promise.resolve({ modId, enabled });
    },
    exportMod: (modId: unknown) => {
      record('exportMod', [modId]);
      return Promise.resolve({
        fileName: `${String(modId)}-1.0.0.shinobi-mod.json`,
        base64: box.packageBase64,
        sha256: `sha256:${'22'.repeat(32)}`,
        byteLength: 100,
      });
    },
    listScenarios: () => Promise.resolve([...scenarios]),
    close: () => undefined,
  };
  const proxy = new Proxy(operations, {
    get: (target, property) => target[String(property)],
  });
  box.client = proxy as unknown as M9ClientPort;
  return box;
}

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

afterEach(() => {
  vi.unstubAllGlobals();
});

interface Mounted {
  readonly root: FakeElement;
  readonly box: FakeClientBox;
  readonly downloads: Array<{ fileName: string; bytes: Uint8Array }>;
  readonly backCalls: number[];
  readonly dispose: () => void;
}

async function mountView(): Promise<Mounted> {
  const box = makeFakeClient();
  const root = makeElement('div');
  const downloads: Array<{ fileName: string; bytes: Uint8Array }> = [];
  const backCalls: number[] = [];
  vi.stubGlobal('document', {
    createElement: (tag: string) => makeElement(tag),
    querySelector: () => null,
  });
  const dispose = mountM9Extensions(root as unknown as HTMLElement, box.client, {
    onBack: () => { backCalls.push(1); },
    downloadFile: (fileName, bytes) => { downloads.push({ fileName, bytes }); },
  });
  await waitFor(() => byTestId(root, 'm9-status').textContent === localizeM9Text('m9.status.ready'), 'ready');
  await flush();
  return { root, box, downloads, backCalls, dispose };
}

describe('M9 extensions tab view', () => {
  it('renders all sections, zh-CN copy, responsive hooks and keyboard-reachable controls', async () => {
    const { root } = await mountView();
    const view = byTestId(root, 'm9-view');
    expect(view.className).toContain('m9-view');
    expect(view.className).toContain('m6-view');
    const layout = byTestId(root, 'm9-layout');
    expect(layout.className).toContain('m6-layout');
    expect(layout.children.filter((child) => child.className.includes('m6-column'))).toHaveLength(2);
    for (const testId of [
      'm9-mods', 'm9-scenarios', 'm9-world', 'm9-rules',
      'm9-rules-history', 'm9-character-rules', 'm9-editor',
    ]) {
      const panel = byTestId(root, testId);
      expect(panel.className, testId).toContain('m9-panel');
      expect(panel.className, testId).toContain('m6-panel');
      expect(panel.getAttribute('aria-labelledby'), testId).toBeTruthy();
      expect(CJK.test(panel.textContent), testId).toBe(true);
    }
    // Installed mods and scenarios are listed with resolved zh-CN labels.
    expect(byTestId(root, 'm9-mods-list').text).toContain('视图示例模组');
    expect(byTestId(root, 'm9-mods-list').text).toContain('总转换');
    expect(byTestId(root, 'm9-mods-list').text).toContain('已启用');
    expect(byTestId(root, 'm9-scenarios-list').text).toContain('视图场景');
    expect(byTestId(root, 'm9-scenarios-list').text).toContain('标准场景');
    expect(byTestId(root, 'm9-scenarios-list').text).toContain('视图示例模组');
    // No raw package hash or definition ids in visible text.
    expect(root.text).not.toContain('ab'.repeat(32));
    expect(root.text).not.toContain('m9-view:');
    expect(root.text).not.toMatch(RAW_DEFINITION_ID);

    // Status region and progress live regions.
    expect(byTestId(root, 'm9-status').getAttribute('role')).toBe('status');
    expect(byTestId(root, 'm9-status').getAttribute('aria-live')).toBe('polite');
    expect(byTestId(root, 'm9-world-progress').getAttribute('aria-live')).toBe('polite');

    // Keyboard reachability: visible focusables, type=button on every button, deterministic order.
    const focusable = root.collect((element) =>
      ['BUTTON', 'SELECT', 'INPUT', 'A'].includes(element.tagName) || element.tabIndex === 0);
    expect(focusable.length).toBeGreaterThanOrEqual(20);
    for (const element of focusable) {
      expect(element.tabIndex, element.dataset.testid ?? element.tagName).toBeGreaterThanOrEqual(0);
      expect(element.hidden, element.dataset.testid ?? element.tagName).toBe(false);
      if (element.tagName === 'BUTTON') expect(element.type, element.dataset.testid ?? 'button').toBe('button');
    }
    const indexOf = (testId: string): number => focusable.findIndex((element) => element.dataset.testid === testId);
    expect(indexOf('m9-back')).toBeGreaterThanOrEqual(0);
    expect(indexOf('m9-mod-import')).toBeGreaterThan(indexOf('m9-back'));
    expect(indexOf('m9-scenario-seed')).toBeGreaterThan(indexOf('m9-mod-validate'));
    expect(indexOf('m9-scenario-create')).toBeGreaterThan(indexOf('m9-scenario-seed'));
    expect(indexOf('m9-editor-validate')).toBeGreaterThan(indexOf('m9-editor-mod-id'));
    expect(indexOf('m9-editor-export')).toBeGreaterThan(indexOf('m9-editor-validate'));

    // Every disabled action during initial state names a visible zh-CN reason through aria-describedby.
    const assertDisabledReasons = (): void => {
      const buttons = root.collect((element) => element.tagName === 'BUTTON' && element.dataset.testid !== 'm9-back');
      expect(buttons.length).toBeGreaterThan(10);
      for (const button of buttons) {
        if (!button.disabled) continue;
        const describedBy = button.getAttribute('aria-describedby');
        expect(describedBy, button.dataset.testid).toBeTruthy();
        const reason = byIdAttribute(root, describedBy!);
        expect(reason, `${button.dataset.testid!} reason`).not.toBeNull();
        expect(reason!.textContent.length, button.dataset.testid).toBeGreaterThan(0);
        expect(CJK.test(reason!.textContent), `${button.dataset.testid!} -> ${reason!.textContent}`).toBe(true);
      }
    };
    assertDisabledReasons();

    // World actions start disabled with the no-world reason.
    expect(byTestId(root, 'm9-world-advance').disabled).toBe(true);
    expect(byIdAttribute(root, byTestId(root, 'm9-world-advance').getAttribute('aria-describedby')!)!.textContent)
      .toBe(localizeM9Text('m9.world.reason.noWorld'));
    // The broken scenario's create button is disabled with the closure reason (including the code).
    const scenarioRows = root.allByTestId('m9-scenario-row');
    const brokenRow = scenarioRows.find((row) => row.dataset.scenarioId === 'm9-view:scenario-broken')!;
    const brokenButton = brokenRow.allByTestId('m9-scenario-create')[0]!;
    expect(brokenButton.disabled).toBe(true);
    const brokenReason = byIdAttribute(root, brokenButton.getAttribute('aria-describedby')!)!;
    expect(brokenReason.textContent).toContain('MOD_DEPENDENCY_MISSING');
    expect(CJK.test(brokenReason.textContent)).toBe(true);
    // Ready scenario create is enabled; clearing the seed disables it with a zh-CN reason.
    const readyRow = scenarioRows.find((row) => row.dataset.scenarioId === 'm9-view:scenario-a')!;
    const readyButton = readyRow.allByTestId('m9-scenario-create')[0]!;
    expect(readyButton.disabled).toBe(false);
    byTestId(root, 'm9-scenario-seed').value = '   ';
    byTestId(root, 'm9-scenario-seed').dispatch('input');
    expect(readyButton.disabled).toBe(true);
    expect(byIdAttribute(root, readyButton.getAttribute('aria-describedby')!)!.textContent)
      .toBe(localizeM9Text('m9.scenarios.reason.needSeed'));
    assertDisabledReasons();

    // Back button wiring.
    byTestId(root, 'm9-back').click();
    expect(root.allByTestId('m9-view')).toHaveLength(1);

    // Source-level guarantees: textContent only, responsive class reuse, no fixed wide widths.
    const viewSource = readFileSync(new URL('../../src/app/m9View.ts', import.meta.url), 'utf8');
    for (const token of ['m6-view', 'm6-layout', 'm6-column', 'm6-panel', 'm6-list', 'm6-field', 'm6-reason', 'm6-visually-hidden']) {
      expect(viewSource, token).toContain(token);
    }
    for (const source of [
      viewSource,
      readFileSync(new URL('../../src/app/m9App.ts', import.meta.url), 'utf8'),
      readFileSync(new URL('../../src/app/m9Editor.ts', import.meta.url), 'utf8'),
    ]) {
      expect(source).not.toContain('innerHTML');
      expect(source).not.toContain('outerHTML');
      expect(source).not.toContain('insertAdjacentHTML');
      expect(source).not.toContain('eslint-disable');
      expect(source).not.toMatch(/(?:min-)?width:\s*(?:3[1-9]\d|[4-9]\d\d|\d{4,})px/);
    }
    const css = readFileSync(new URL('../../src/app/styles.css', import.meta.url), 'utf8');
    const m6Block = css.slice(css.indexOf('.m6-entry'), css.indexOf('.m5-entry'));
    expect(m6Block).toMatch(/\.m6-view\s*\{[^}]*min-width:\s*0/s);
    expect(m6Block).toMatch(/\.m6-layout\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/s);
    expect(m6Block).toMatch(/\.m6-panel\s*\{[^}]*min-width:\s*0[^}]*overflow-wrap:\s*anywhere/s);
    expect(m6Block).not.toMatch(/(?<![A-Za-z-])(?:min-)?width:\s*(?:3[1-9]\d|[4-9]\d\d|\d{4,})px/);
    expect(m6Block).not.toMatch(/overflow-x:\s*scroll/);
  });

  it('creates a custom scenario world, shows rule history and the character rules inspector, then advances/saves/exports/imports', async () => {
    const { root, box } = await mountView();
    const scenarioRows = root.allByTestId('m9-scenario-row');
    const readyRow = scenarioRows.find((row) => row.dataset.scenarioId === 'm9-view:scenario-a')!;
    readyRow.allByTestId('m9-scenario-create')[0]!.click();
    await waitFor(() => root.allByTestId('m9-world-summary-text').length === 1, 'world summary');
    expect(box.calls.create?.[0]).toEqual(['m9-campaign-1', 'm9-view:scenario-a']);
    await waitFor(() => byTestId(root, 'm9-rules-scenario').textContent.includes('视图场景'), 'rules overview');
    expect(root.text).toContain(localizeM9Text('m9.scenarios.created', {
      month: box.state.clock.monthIndex,
      revision: box.state.revision,
    }));
    expect(byTestId(root, 'm9-world-summary-text').textContent).toContain('视图场景');
    expect(byTestId(root, 'm9-world-closure').textContent).toContain('视图示例模组');
    expect(byTestId(root, 'm9-world-hash').textContent).toContain('sha256:');

    // Rules overview: fire counts + active traits resolved in zh-CN.
    await waitFor(() => byTestId(root, 'm9-rules-fire-row').textContent.includes('视图规则'), 'fire row');
    expect(byTestId(root, 'm9-rules-fire-row').textContent).toContain('1');
    expect(byTestId(root, 'm9-rules-fire-row').textContent).toContain('6');
    expect(byTestId(root, 'm9-rules-active-traits').textContent).toContain('视图特质');
    expect(byTestId(root, 'm9-rules-fires').textContent).toContain('1');

    // Character rules inspector renders the traits/meter section in zh-CN.
    expect(byTestId(root, 'm9-character-traits').text).toContain('视图特质');
    expect(byTestId(root, 'm9-character-meters').text).toContain('视图计量');
    expect(byTestId(root, 'm9-character-meters').text).toContain('3');
    expect(byTestId(root, 'm9-character-meters').text).toContain('10');
    const characterSelect = byTestId(root, 'm9-character-select');
    expect(characterSelect.options.length).toBeGreaterThan(0);
    for (const option of characterSelect.options) expect(CJK.test(option.textContent)).toBe(true);
    const other = characterSelect.options[characterSelect.options.length - 1]!;
    characterSelect.value = other.value;
    characterSelect.dispatch('change');
    await waitFor(() => (box.calls.query ?? []).some((args) =>
      (args[0] as { kind?: string; payload?: { characterId?: string } }).kind === 'character_rules'
      && (args[0] as { payload?: { characterId?: string } }).payload?.characterId === other.value), 'character query');
  });

  it('advances months through the worker, saves, exports gzip, imports and opens stored worlds', async () => {
    const { root, box, downloads } = await mountView();
    const readyRow = root.allByTestId('m9-scenario-row').find((row) => row.dataset.scenarioId === 'm9-view:scenario-a')!;
    readyRow.allByTestId('m9-scenario-create')[0]!.click();
    await waitFor(() => root.allByTestId('m9-world-summary-text').length === 1, 'world summary');

    // Advance 3 months: command built, progress shown, then saved+reloaded and queries refreshed.
    byTestId(root, 'm9-world-months').value = '3';
    byTestId(root, 'm9-world-months').dispatch('change');
    byTestId(root, 'm9-world-advance').click();
    await waitFor(() => (box.calls.advance ?? []).length === 1, 'advance call');
    const command = box.calls.advance![0]![0] as { payload: { months: number; interruptionPolicy: string }; kind: string };
    expect(command.kind).toBe('advance');
    expect(command.payload).toEqual({ months: 3, interruptionPolicy: 'important-events' });
    await waitFor(() => byTestId(root, 'm9-world-progress').textContent.includes('已推进 3 个月'), 'advance progress');
    await waitFor(() => byTestId(root, 'm9-world-advance').disabled === false, 'advance finished');
    expect((box.calls.save ?? []).length).toBeGreaterThanOrEqual(1);
    expect((box.calls.load ?? []).length).toBeGreaterThanOrEqual(1);
    expect(root.text).toContain(localizeM9Text('m9.world.advanced', { months: 3 }));

    // Explicit save.
    const savesBefore = (box.calls.save ?? []).length;
    byTestId(root, 'm9-world-save').click();
    await waitFor(() => (box.calls.save ?? []).length === savesBefore + 1, 'save call');
    await waitFor(() => byTestId(root, 'm9-world-save').disabled === false, 'save finished');
    expect(root.text).toContain(localizeM9Text('m9.world.saved', {
      revision: box.state.revision,
      checkpoint: localizeM9Text('m9.world.checkpointCreated'),
    }));

    // Export gzip portable archive.
    byTestId(root, 'm9-world-export').click();
    await waitFor(() => downloads.length === 1, 'world export');
    expect(downloads[0]!.fileName).toBe('m9-view-world.gzip.shinobi.gz');
    expect(new TextDecoder().decode(downloads[0]!.bytes)).toBe('gzip-bytes');
    expect(byTestId(root, 'm9-world-export-result').text).toContain('m9-view-world.gzip.shinobi.gz');
    expect(byTestId(root, 'm9-world-export-result').text).toContain('gzip');
    expect(root.text).not.toContain('11'.repeat(32));

    // Import portable archive from a file.
    const importInput = byTestId(root, 'm9-world-import-file') as unknown as FakeElement & { files: FakeFile[] };
    importInput.files = [fileOf('world.shinobi.gz', new TextEncoder().encode('import-bytes'))];
    importInput.dispatch('change');
    await waitFor(() => (box.calls.importPortable ?? []).length === 1, 'import call');
    expect(box.calls.importPortable![0]![0]).toBe(utf8Base64('import-bytes'));
    await waitFor(() => byTestId(root, 'm9-world-import').disabled === false, 'import finished');
    expect(root.text).toContain(localizeM9Text('m9.world.imported', {
      month: box.state.clock.monthIndex,
      revision: box.state.revision,
    }));

    // Open a stored world from the list.
    const loadsBefore = (box.calls.load ?? []).length;
    byTestId(root, 'm9-stored-open').click();
    await waitFor(() => (box.calls.load ?? []).length === loadsBefore + 1, 'stored open');
    await waitFor(() => byTestId(root, 'm9-stored-open').disabled === false, 'stored open finished');
    expect(root.text).toContain(localizeM9Text('m9.world.opened', {
      month: box.state.clock.monthIndex,
      revision: box.state.revision,
    }));
  });

  it('manages mods: validate (fail/ok), import, export, toggle, remove and pin rejection messages', async () => {
    const { root, box, downloads } = await mountView();
    // Validate a bad package: closed code, no raw detail.
    const validateInput = byTestId(root, 'm9-mod-validate-file') as unknown as FakeElement & { files: FakeFile[] };
    validateInput.files = [fileOf('bad.json', new TextEncoder().encode('not a valid package'))];
    validateInput.dispatch('change');
    await waitFor(() => byTestId(root, 'm9-mod-validate-result').text.includes('MOD_RULE_INVALID'), 'validate failure');
    expect(byTestId(root, 'm9-mod-validate-result').text).not.toContain('raw');
    expect(CJK.test(byTestId(root, 'm9-mod-validate-result').text)).toBe(true);

    // Validate a good package: name + hashes + sanitize warning.
    validateInput.files = [fileOf('good.json', new TextEncoder().encode('good-package'))];
    validateInput.dispatch('change');
    await waitFor(() => byTestId(root, 'm9-mod-validate-result').text.includes(localizeM9Text('m9.mods.validateOk').slice(0, 4)), 'validate ok');
    expect(byTestId(root, 'm9-mod-validate-result').text).toContain('视图示例模组');
    expect(byTestId(root, 'm9-mod-validate-result').text).toContain(localizeM9Text('m9.mods.sanitizedWarning', { count: 1 }));

    // Import a package file: list refreshes with the new mod.
    const importInput = byTestId(root, 'm9-mod-import-file') as unknown as FakeElement & { files: FakeFile[] };
    importInput.files = [fileOf('m9-view-2.shinobi-mod.json', new TextEncoder().encode('good'))];
    importInput.dispatch('change');
    await waitFor(() => (box.calls.installMod ?? []).length === 1, 'install call');
    expect(box.calls.installMod![0]![1]).toBe('m9-view-2.shinobi-mod.json');
    await waitFor(() => root.allByTestId('m9-mod-row').length === 2, 'mods refreshed');
    expect(root.text).toContain(localizeM9Text('m9.mods.imported', { name: '视图示例模组' }));

    // Export the first mod.
    const firstRow = root.allByTestId('m9-mod-row')[0]!;
    firstRow.allByTestId('m9-mod-export')[0]!.click();
    await waitFor(() => downloads.length === 1, 'mod export');
    expect(downloads[0]!.fileName).toBe('m9-view-1.0.0.shinobi-mod.json');
    expect(root.text).toContain('视图示例模组');

    // Disabling a pinned mod shows the zh-CN MOD_IN_USE reason and keeps it enabled.
    byTestId(root, 'm9-mod-toggle').click();
    await waitFor(() => byTestId(root, 'm9-status').textContent.includes('MOD_IN_USE'), 'toggle rejection');
    expect(CJK.test(byTestId(root, 'm9-status').textContent)).toBe(true);
    expect(byTestId(root, 'm9-status').textContent).toContain(localizeM9Text('m9.mods.failed').slice(0, 4));
    expect(root.allByTestId('m9-mod-row')[0]!.dataset.enabled).toBe('true');

    // Removing a pinned mod is rejected with the same closed reason; the row stays.
    byTestId(root, 'm9-mod-remove').click();
    await waitFor(() => (box.calls.removeMod ?? []).length === 1, 'remove attempt');
    await waitFor(() => byTestId(root, 'm9-status').textContent.includes('MOD_IN_USE'), 'remove rejection');
    expect(root.allByTestId('m9-mod-row')).toHaveLength(2);

    // Removing the unpinned extra mod succeeds.
    const secondRow = root.allByTestId('m9-mod-row')[1]!;
    const removeButtons = secondRow.allByTestId('m9-mod-remove');
    removeButtons[0]!.click();
    await waitFor(() => root.allByTestId('m9-mod-row').length === 1, 'mod removed');
  });

  it('runs the editor four actions: preview, validate (pass/fail), isolated sandbox and package export', async () => {
    const { root, box, downloads } = await mountView();
    const callsBefore = Object.values(box.calls).reduce((sum, entries) => sum + entries.length, 0);

    byTestId(root, 'm9-editor-preview').click();
    const preview = byTestId(root, 'm9-editor-preview-result');
    expect(preview.text).toContain('编辑器场景');
    expect(preview.text).toContain('灵力突破');
    expect(preview.text).toContain('觉醒印记');
    expect(preview.text).not.toContain('m9-editor-draft:');
    expect(preview.text).not.toMatch(RAW_DEFINITION_ID);

    byTestId(root, 'm9-editor-validate').click();
    const validate = byTestId(root, 'm9-editor-validate-result');
    expect(validate.text).toContain(localizeM9Text('m9.editor.validateOk').slice(0, 4));
    expect(validate.text).toContain('编辑器场景');
    expect(validate.text).not.toContain('m9-editor-draft:');

    // Invalid weights 6000/5000 fail validation with the closed MOD_RULE_INVALID code.
    const needInput = root.allByTestId('m9-editor-choice-need')[0]!;
    const costInput = root.allByTestId('m9-editor-choice-cost')[0]!;
    needInput.value = '6000';
    costInput.value = '5000';
    byTestId(root, 'm9-editor-validate').click();
    expect(byTestId(root, 'm9-editor-validate-result').text).toContain('MOD_RULE_INVALID');
    expect(CJK.test(byTestId(root, 'm9-editor-validate-result').text)).toBe(true);
    // Restore valid weights.
    needInput.value = '7000';
    costInput.value = '3000';
    byTestId(root, 'm9-editor-validate').click();
    expect(byTestId(root, 'm9-editor-validate-result').text).toContain(localizeM9Text('m9.editor.validateOk').slice(0, 4));

    // Isolated sandbox: 12 monthly rows + total + final hash; no worker calls while running.
    const callsBeforeSandbox = Object.values(box.calls).reduce((sum, entries) => sum + entries.length, 0);
    byTestId(root, 'm9-editor-sandbox').click();
    await waitFor(() => byTestId(root, 'm9-editor-sandbox-result').text.includes('合计规则触发'), 'sandbox result');
    const sandboxText = byTestId(root, 'm9-editor-sandbox-result').text;
    expect(sandboxText).toContain('第 1 月');
    expect(sandboxText).toContain('第 12 月');
    expect(sandboxText).toContain('最终');
    expect(CJK.test(sandboxText)).toBe(true);
    expect(sandboxText).not.toContain('m9-editor-draft:');
    const callsAfterSandbox = Object.values(box.calls).reduce((sum, entries) => sum + entries.length, 0);
    expect(callsAfterSandbox).toBe(callsBeforeSandbox);
    expect(callsBeforeSandbox).toBe(callsBefore);

    // Export package: downloads the canonical file name and re-validatable bytes.
    byTestId(root, 'm9-editor-export').click();
    await waitFor(() => downloads.length === 1, 'editor export');
    expect(downloads[0]!.fileName).toBe('m9-editor-draft-0.1.0.shinobi-mod.json');
    expect(byTestId(root, 'm9-editor-export-result').text).toContain('m9-editor-draft-0.1.0.shinobi-mod.json');
    expect(downloads[0]!.bytes.byteLength).toBeGreaterThan(100);
  });
});
