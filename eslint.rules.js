// Layer-2 static rules (M5.5). Built-in ESLint rules only: no local plugin, no new dependency.
// Every message starts with a stable code so tests/tools/lintRules.test.ts can assert by code.
const m = (code, text) => `[${code}] ${text}`;

// ---------- syntax selectors (no-restricted-syntax) ----------
const bareMath = "Identifier[name='Math']:not(MemberExpression[object.name='Math'] > Identifier.object)";
const RANDOM = [
  { selector: "MemberExpression[object.name='Math'][property.name='random']", message: m('v2/no-math-random', 'Math.random is forbidden; draw from RngStreams (src/simulation/core/rng.ts).') },
  { selector: "MemberExpression[object.name='Math'][property.value='random']", message: m('v2/no-math-random', "Math['random'] is forbidden.") },
  { selector: "MemberExpression[object.property.name='Math']", message: m('v2/no-math-random', 'Use Math directly, not through globalThis/window/self.') },
  { selector: bareMath, message: m('v2/no-math-random', 'Do not alias, destructure or pass Math around; call Math.<fn>() directly.') },
];
const SIM_TIME = [
  { selector: "NewExpression[callee.name='Date']", message: m('v2/sim-no-wallclock', 'Date is forbidden in src/simulation; time is the world clock.') },
  { selector: "CallExpression[callee.name='Date']", message: m('v2/sim-no-wallclock', 'Date() is forbidden in src/simulation.') },
  { selector: "MemberExpression[object.name='Date']", message: m('v2/sim-no-wallclock', 'Date.* is forbidden in src/simulation.') },
  { selector: 'VariableDeclarator[init.name=/^(Date|performance|crypto)$/]', message: m('v2/sim-no-wallclock', 'Do not alias Date/performance/crypto.') },
  { selector: 'MemberExpression[object.name=/^(globalThis|window|self)$/][property.name=/^(Date|performance|crypto)$/]', message: m('v2/sim-no-wallclock', 'Do not reach Date/performance/crypto through a global object.') },
  { selector: 'CallExpression[callee.name=/^(setTimeout|setInterval|setImmediate|requestAnimationFrame|queueMicrotask)$/]', message: m('v2/sim-no-wallclock', 'Timers are forbidden in src/simulation.') },
];
const ENTROPY = [
  { selector: "MemberExpression[object.name='performance']", message: m('v2/no-entropy', 'performance.* is forbidden in src.') },
  { selector: "MemberExpression[object.name='crypto']", message: m('v2/no-entropy', 'crypto.* is forbidden in src; hash with src/simulation/core/hash.ts.') },
  { selector: 'MemberExpression[object.property.name=/^(performance|crypto)$/]', message: m('v2/no-entropy', 'Do not reach performance/crypto through a global object.') },
];
const WALL_CLOCK = [
  { selector: "MemberExpression[object.name='Date'][property.name='now']", message: m('v2/clock-owner', 'Date.now() only in the clock-owner files; inject a `now` option instead.') },
  { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: m('v2/clock-owner', 'new Date() only in the clock-owner files; inject a `now` option instead.') },
  { selector: "CallExpression[callee.name='Date']", message: m('v2/clock-owner', 'Date() only in the clock-owner files.') },
];
const SEED = [
  { selector: "CallExpression[callee.object.name='RngStreams'][callee.property.name='fromSeed']", message: m('v2/no-seed-bypass', 'RngStreams.fromSeed only in world creation (src/simulation/core/state.ts, m5WorldCreation.ts, m7WorldCreation.ts, m8WorldCreation.ts, m9WorldCreation.ts); everything else resumes from state.rng via fromSnapshot.') },
];
const DYNAMIC_IMPORT = [
  { selector: 'ImportExpression', message: m('v2/layer', 'Dynamic import() is forbidden in src/simulation and src/persistence; layer rules are static.') },
];
const ENVELOPE = /^(checksum|formatVersion|saveFormat|eventFormatVersion|schemaVersion|engineVersion|savedAtEpochMs|migrationId|contentHash|archiveFloorSequence|legacyEventsUnavailable)$/.source;
const ENVELOPE_WRITE = [
  { selector: `AssignmentExpression[left.type='MemberExpression'][left.property.name=/${ENVELOPE}/]`, message: m('v2/archive-envelope-write', 'Persisted envelope fields are written only inside src/persistence.') },
  { selector: `UpdateExpression[argument.type='MemberExpression'][argument.property.name=/${ENVELOPE}/]`, message: m('v2/archive-envelope-write', 'Persisted envelope fields are written only inside src/persistence.') },
  { selector: `UnaryExpression[operator='delete'][argument.property.name=/${ENVELOPE}/]`, message: m('v2/archive-envelope-write', 'Persisted envelope fields are never deleted outside src/persistence.') },
];
const EVENTS_WRITE = [
  { selector: "CallExpression[callee.property.name=/^(push|splice|pop|shift|unshift|sort|reverse|fill|copyWithin)$/][callee.object.property.name='events']", message: m('v2/archive-events-write', 'History `.events` is append-only inside the engine; no in-place mutation in src/app or src/workers.') },
  { selector: "AssignmentExpression[left.type='MemberExpression'][left.object.property.name='events']", message: m('v2/archive-events-write', 'Do not write into `.events[...]` outside the engine.') },
];

// ---------- import patterns (no-restricted-imports) ----------
const ban = (group, message, extra = {}) => ({ group, message, ...extra });
const NOT_APP = ban(['**/app', '**/app/**'], m('v2/layer', 'Only src/app may import src/app.'));
const NOT_WORKERS = ban(['**/workers', '**/workers/**'], m('v2/layer', 'src/simulation and src/persistence must not import src/workers.'));
const NOT_PERSISTENCE = ban(['**/persistence', '**/persistence/**'], m('v2/layer', 'src/simulation must not import src/persistence (engine first, storage second).'));
const NOT_TOOLS = ban(['**/tools/**', '**/tests/**'], m('v2/layer', 'src must not import tools or tests.'));
// M10 design §3.1: lower layers never import the UI layer.
const NOT_UI = ban(['**/ui', '**/ui/**'], m('v2/layer', 'Lower layers (simulation, persistence, workers, app) must not import src/ui.'));
// M10 design §3.1: UI pages/components consume typed ports only; only adapters/actions talk to workers/persistence.
const NOT_UI_SIMULATION = ban(['**/simulation', '**/simulation/**'], m('v2/layer', 'src/ui must not import src/simulation; consume typed DTOs through adapters.'));
const NOT_UI_APP = ban(['**/app', '**/app/**'], m('v2/layer', 'src/ui must not import legacy src/app views.'));
// D59: src/ui/adapters may import only these DOM-free src/app modules. Views,
// main, diagnosticApp, m4Playtest, mapRenderer and m9Editor stay banned.
const UI_ADAPTER_APP_ALLOWLIST = [
  'localization', 'm5App', 'm5History', 'm6App', 'm6Localization', 'm7App',
  'm7Localization', 'm8App', 'm8Localization', 'm9App', 'm9Localization',
];
const NOT_UI_APP_ADAPTER = {
  regex: `(?:^|/)app$|(?:^|/)app/(?!(?:${UI_ADAPTER_APP_ALLOWLIST.join('|')})$)`,
  message: m('v2/layer', 'src/ui/adapters may import only the D59 allowlist of DOM-free src/app modules; views/main/diagnosticApp/m4Playtest/mapRenderer/m9Editor stay banned.'),
};
const NOT_UI_WORKERS = ban(['**/workers', '**/workers/**'], m('v2/layer', 'Only src/ui/adapters and src/ui/actions may import src/workers.'));
const NOT_UI_PERSISTENCE = ban(['**/persistence', '**/persistence/**'], m('v2/layer', 'Only src/ui/adapters and src/ui/actions may import src/persistence.'));
const NOT_UI_TOOLS = ban(['**/tools/**', '**/tests/**'], m('v2/layer', 'src/ui must not import tools or tests.'));
const NOT_RNG_INTERNALS = ban(['**/rng'], m('v2/no-seed-bypass', 'RNG primitives (splitmix64Next, fnv1a64, seedTextToUint64) are private to src/simulation/core/rng.ts; use RngStreams.'), { importNames: ['splitmix64Next', 'fnv1a64', 'seedTextToUint64'] });
// M6 design §8 layer 1: civics rules stay engine-agnostic (types live in civics; m6Types imports civics).
const NOT_CIVICS_CORE = ban(
  ['**/core/m*Engine*', '**/core/m6*'],
  m('v2/layer', 'src/simulation/civics must stay engine-agnostic: no core m*Engine* or m6* imports (state and content are injected).'),
);
// M7 design §2.5 layer 1: supernatural pure rules never import an engine or M7 core module.
const NOT_SUPERNATURAL_CORE = ban(
  ['**/core/m*Engine*', '**/core/m7*'],
  m('v2/layer', 'src/simulation/supernatural must stay engine-agnostic: no core m*Engine* or m7* imports (state, content and rules are injected).'),
);
// M8 design §2.5 layer 1: history pure rules never import an engine or M8 core module.
const NOT_HISTORY_CORE = ban(
  ['**/core/m*Engine*', '**/core/m8*'],
  m('v2/layer', 'src/simulation/history must stay engine-agnostic: no core m*Engine* or m8* imports (state, history and content are injected).'),
);
// M9 design §2.5 layer 1 (architect ruling t_0c72a2c7 #750): rule DSL pure modules never import
// an engine or any M9 core module, except explicit type-only imports/re-exports from core/m9Types.
const NOT_RULES_CORE = ban(
  ['**/core/m*Engine*'],
  m('v2/layer', 'src/simulation/rules must stay engine-agnostic: no core m*Engine* imports (state, content and rules are injected).'),
);
const NOT_RULES_M9 = {
  regex: 'core/m9(?!Types$)',
  message: m('v2/layer', 'src/simulation/rules must stay engine-agnostic: no core/m9* imports except explicit type-only imports from core/m9Types.'),
};
const RULES_M9_TYPES_TYPE_ONLY = {
  group: ['**/core/m9Types'],
  allowTypeImports: true,
  message: m('v2/layer', 'src/simulation/rules may import core/m9Types only as explicit type-only imports/re-exports.'),
};
// M9 design §2.5 layer 1 (architect ruling t_0c72a2c7 #750): modding pure modules never import
// persistence, workers, app, an engine, or M9 core modules except the documented contract symbols.
const NOT_MODDING_LAYERS = ban(
  ['**/persistence', '**/persistence/**', '**/workers', '**/workers/**', '**/app', '**/app/**', '**/core/m*Engine*'],
  m('v2/layer', 'src/modding must stay pure: no persistence, workers, app or core m*Engine* imports.'),
);
const NOT_MODDING_M9 = {
  regex: 'core/m9(?!Types$|Content$)',
  message: m('v2/layer', 'src/modding must stay pure: no core/m9* imports except the documented contract symbols from core/m9Types/core/m9Content.'),
};
const MODDING_M9_TYPES_SYMBOLS = {
  group: ['**/core/m9Types'],
  allowImportNames: ['M9_ENGINE_VERSION', 'M9_MOD_ERROR_CODES', 'M9ModErrorCode'],
  message: m('v2/layer', 'src/modding may import only M9_ENGINE_VERSION, M9_MOD_ERROR_CODES and M9ModErrorCode from core/m9Types.'),
};
const MODDING_M9_CONTENT_SYMBOLS = {
  group: ['**/core/m9Content'],
  allowImportNames: ['createM9ContentRegistry', 'M9_STANDARD_SCENARIO_ID'],
  message: m('v2/layer', 'src/modding may import only createM9ContentRegistry and M9_STANDARD_SCENARIO_ID from core/m9Content.'),
};
// no-restricted-imports with allowImportNames never inspects specifier-less imports, so the two
// exempt modules also need a syntax guard for side-effect imports and empty re-exports.
const M9_EXEMPT_SIDE_EFFECT = [
  { selector: 'ImportDeclaration[specifiers.length=0][source.value=/core\\/m9(Types|Content)$/]', message: m('v2/layer', 'Side-effect imports of M9 core contract modules are forbidden.') },
  { selector: 'ExportNamedDeclaration[specifiers.length=0][source.value=/core\\/m9(Types|Content)$/]', message: m('v2/layer', 'Empty re-exports of M9 core contract modules are forbidden.') },
];
const ARCHIVE_MODULES = [
  '**/persistence/archive', '**/persistence/m4Archive', '**/persistence/m5Archive', '**/persistence/m3Source',
  '**/persistence/m3Migration', '**/persistence/m4Migration', '**/persistence/m5Migration',
  '**/persistence/m6Archive', '**/persistence/m6Migration',
  '**/persistence/m7Archive', '**/persistence/m7Migration',
  '**/persistence/m8Archive', '**/persistence/m8Migration',
  '**/persistence/m9Archive', '**/persistence/m9Migration',
  '**/persistence/migration', '**/persistence/legacyM0', '**/persistence/legacyM1',
];
const ARCHIVE_PUBLIC_NAMES = [
  'ArchiveError', 'MAX_ARCHIVE_BYTES', 'SAVE_FORMAT',
  'createPortableArchive', 'parsePortableArchive', 'serializePortableArchive',
  'createM5PortableArchive', 'serializeM5PortableArchive', 'parseM5PortableArchive',
  'M5PortableArchive', 'M5PortableArchiveContents',
  'migrateM0ArchiveToM5', 'migrateM1ArchiveToM5', 'migrateM2SourceToM5', 'M5MigrationResult',
  'parseM2PortableSource', 'createM4World', 'migrateM3WorldToM4',
  'createM6PortableArchive', 'serializeM6PortableArchive', 'parseM6PortableArchive',
  'M6PortableArchive', 'M6PortableArchiveContents', 'M6WorldUpgradedEvent', 'M6ArchiveValidationOptions',
  'M6DurableHeaderV5', 'M6PortableHistoryV5',
  'migrateM0ArchiveToM6', 'migrateM1ArchiveToM6', 'migrateM2SourceToM6',
  'migrateM3WorldToM6', 'migrateM4WorldToM6', 'migrateM5WorldToM6',
  'migrateM3PortableWorldToM6', 'migrateM4PortableWorldToM6', 'MigrateM6Options', 'M6MigrationResult',
  'createM7PortableArchive', 'serializeM7PortableArchive', 'parseM7PortableArchive',
  'M7PortableArchive', 'M7PortableArchiveContents', 'M7WorldUpgradedEvent', 'M7ArchiveValidationOptions',
  'M7DurableHeaderV6', 'M7PortableHistoryV6',
  'migrateM0ArchiveToM7', 'migrateM1ArchiveToM7', 'migrateM2SourceToM7',
  'migrateM3PortableWorldToM7', 'migrateM4PortableWorldToM7', 'migrateM5PortableWorldToM7',
  'migrateM6PortableWorldToM7', 'migrateM6WorldToM7', 'MigrateM7Options', 'M7MigrationResult',
  'createM8PortableArchive', 'encodeM8PortableArchive', 'decodeM8PortableArchive', 'parseM8PortableArchive',
  'M8ArchiveError', 'm8PortableFileName',
  'M8PortableArchive', 'M8PortableArchiveContents', 'M8WorldUpgradedEvent', 'M8ArchiveValidationOptions',
  'M8DurableHeaderV7', 'M8PortableHistoryV7',
  'migrateM7WorldToM8', 'migrateM7PortableWorldToM8',
  'migrateM0ArchiveToM8', 'migrateM1ArchiveToM8', 'migrateM2SourceToM8',
  'migrateM3WorldToM8', 'migrateM4WorldToM8', 'migrateM5WorldToM8', 'migrateM6WorldToM8',
  'migrateM3PortableWorldToM8', 'migrateM4PortableWorldToM8', 'migrateM5PortableWorldToM8',
  'migrateM6PortableWorldToM8', 'MigrateM8Options', 'M8MigrationResult',
  'M9ArchiveError', 'M9ArchiveErrorCode', 'M9PortableArchive', 'M9PortableArchiveContents',
  'M9DurableHeaderV8', 'M9PortableHistoryV8', 'createM9PortableArchive', 'encodeM9PortableArchive',
  'decodeM9PortableArchive', 'parseM9PortableArchive', 'M9ArchiveValidationOptions', 'M9WorldUpgradedEvent',
  'm9PortableFileName',
  'migrateM8WorldToM9', 'migrateM8PortableWorldToM9',
  'migrateM0ArchiveToM9', 'migrateM1ArchiveToM9', 'migrateM2SourceToM9', 'migrateM3WorldToM9',
  'migrateM4WorldToM9', 'migrateM5WorldToM9', 'migrateM6WorldToM9', 'migrateM7WorldToM9',
  'migrateM3PortableWorldToM9', 'migrateM4PortableWorldToM9', 'migrateM5PortableWorldToM9',
  'migrateM6PortableWorldToM9', 'migrateM7PortableWorldToM9',
  'MigrateM9Options', 'M9MigrationResult', 'M9MigrationConflictError',
];
const ARCHIVE_INTERNALS = ban(ARCHIVE_MODULES, m('v2/archive-internals', 'Archive/migration internals belong to src/persistence; import only the public surface.'), { allowImportNames: ARCHIVE_PUBLIC_NAMES });

const imports = (patterns) => ({ 'no-restricted-imports': ['error', { patterns }] });
const syntax = (...lists) => ({ 'no-restricted-syntax': ['error', ...lists.flat()] });

export const CLOCK_OWNER_FILES = [
  'src/persistence/{store,m3Store,m4Store,m5Store,m6Store,m7Store,m8Store,m9Store}.ts',
  'src/app/{main,diagnosticApp,m4Playtest,m6App,m7App,m8App,m9App}.ts',
];

// NOTE: flat config REPLACES (does not merge) a rule's options when a later block sets the same rule,
// so every file is covered by exactly one block per rule; exemptions are disjoint `ignores`.
export const v2Rules = [
  { files: ['src/simulation/**/*.{ts,mts}'], ignores: ['src/simulation/core/m5WorldCreation.ts', 'src/simulation/core/m7WorldCreation.ts', 'src/simulation/core/m8WorldCreation.ts', 'src/simulation/core/m9WorldCreation.ts', 'src/simulation/core/state.ts', 'src/simulation/core/rng.ts'],
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_PERSISTENCE, NOT_TOOLS, NOT_UI, NOT_RNG_INTERNALS]), ...syntax(RANDOM, SIM_TIME, ENTROPY, ENVELOPE_WRITE, SEED, DYNAMIC_IMPORT) } },
  // world-creation owners: may call RngStreams.fromSeed
  { files: ['src/simulation/core/state.ts'],
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_PERSISTENCE, NOT_TOOLS, NOT_UI, NOT_RNG_INTERNALS]), ...syntax(RANDOM, SIM_TIME, ENTROPY, ENVELOPE_WRITE, DYNAMIC_IMPORT) } },
  { files: ['src/simulation/core/m7WorldCreation.ts'],
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_PERSISTENCE, NOT_TOOLS, NOT_UI, NOT_RNG_INTERNALS]), ...syntax(RANDOM, SIM_TIME, ENTROPY, ENVELOPE_WRITE, DYNAMIC_IMPORT) } },
  { files: ['src/simulation/core/m8WorldCreation.ts'],
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_PERSISTENCE, NOT_TOOLS, NOT_UI, NOT_RNG_INTERNALS]), ...syntax(RANDOM, SIM_TIME, ENTROPY, ENVELOPE_WRITE, DYNAMIC_IMPORT) } },
  { files: ['src/simulation/core/m9WorldCreation.ts'],
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_PERSISTENCE, NOT_TOOLS, NOT_UI, NOT_RNG_INTERNALS]), ...syntax(RANDOM, SIM_TIME, ENTROPY, ENVELOPE_WRITE, DYNAMIC_IMPORT) } },
  { files: ['src/simulation/core/m5WorldCreation.ts'],
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_TOOLS, NOT_UI, NOT_RNG_INTERNALS, ban(['**/persistence/**'], m('v2/layer', 'Debt: only createM4World may still come from src/persistence (see docs/M5_5_V2_DESIGN.md).'), { allowImportNames: ['createM4World'] })]), ...syntax(RANDOM, SIM_TIME, ENTROPY, ENVELOPE_WRITE, DYNAMIC_IMPORT) } },
  // the RNG module itself: the only place the primitives may live
  { files: ['src/simulation/core/rng.ts'],
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_PERSISTENCE, NOT_TOOLS, NOT_UI]), ...syntax(RANDOM, SIM_TIME, ENTROPY, ENVELOPE_WRITE, DYNAMIC_IMPORT) } },
  // civics pure rules: same simulation bans plus the M6 engine/m6-core import boundary (M6 design §8)
  { files: ['src/simulation/civics/**/*.{ts,mts}'],
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_PERSISTENCE, NOT_TOOLS, NOT_UI, NOT_RNG_INTERNALS, NOT_CIVICS_CORE]), ...syntax(RANDOM, SIM_TIME, ENTROPY, ENVELOPE_WRITE, SEED, DYNAMIC_IMPORT) } },
  // supernatural pure rules: same simulation bans plus the M7 engine/m7-core import boundary (M7 design §2.5)
  { files: ['src/simulation/supernatural/**/*.{ts,mts}'],
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_PERSISTENCE, NOT_TOOLS, NOT_UI, NOT_RNG_INTERNALS, NOT_SUPERNATURAL_CORE]), ...syntax(RANDOM, SIM_TIME, ENTROPY, ENVELOPE_WRITE, SEED, DYNAMIC_IMPORT) } },
  // history pure rules: same simulation bans plus the M8 engine/m8-core import boundary (M8 design §2.5)
  { files: ['src/simulation/history/**/*.{ts,mts}'],
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_PERSISTENCE, NOT_TOOLS, NOT_UI, NOT_RNG_INTERNALS, NOT_HISTORY_CORE]), ...syntax(RANDOM, SIM_TIME, ENTROPY, ENVELOPE_WRITE, SEED, DYNAMIC_IMPORT) } },
  // rule DSL pure modules: same simulation bans plus the M9 engine/m9-core import boundary (M9 design §2.5)
  { files: ['src/simulation/rules/**/*.{ts,mts}'],
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_PERSISTENCE, NOT_TOOLS, NOT_UI, NOT_RNG_INTERNALS, NOT_RULES_CORE, NOT_RULES_M9, RULES_M9_TYPES_TYPE_ONLY]), ...syntax(RANDOM, SIM_TIME, ENTROPY, ENVELOPE_WRITE, SEED, DYNAMIC_IMPORT) } },
  // modding package/resolution pure modules: no persistence/workers/app/engine and only the documented M9 contract symbols
  { files: ['src/modding/**/*.{ts,mts}'],
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_PERSISTENCE, NOT_TOOLS, NOT_RNG_INTERNALS, NOT_MODDING_LAYERS, NOT_MODDING_M9, MODDING_M9_TYPES_SYMBOLS, MODDING_M9_CONTENT_SYMBOLS]), ...syntax(RANDOM, SIM_TIME, ENTROPY, ENVELOPE_WRITE, SEED, DYNAMIC_IMPORT, M9_EXEMPT_SIDE_EFFECT) } },
  { files: ['src/persistence/**/*.{ts,mts}'], ignores: CLOCK_OWNER_FILES,
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_TOOLS, NOT_UI, NOT_RNG_INTERNALS]), ...syntax(RANDOM, ENTROPY, WALL_CLOCK, SEED, DYNAMIC_IMPORT) } },
  { files: ['src/workers/**/*.{ts,mts}'],
    rules: { ...imports([NOT_APP, NOT_TOOLS, NOT_UI, NOT_RNG_INTERNALS, ARCHIVE_INTERNALS]), ...syntax(RANDOM, ENTROPY, WALL_CLOCK, ENVELOPE_WRITE, EVENTS_WRITE, SEED) } },
  { files: ['src/app/**/*.{ts,mts}'], ignores: CLOCK_OWNER_FILES,
    rules: { ...imports([NOT_TOOLS, NOT_UI, NOT_RNG_INTERNALS, ARCHIVE_INTERNALS]), ...syntax(RANDOM, ENTROPY, WALL_CLOCK, ENVELOPE_WRITE, EVENTS_WRITE, SEED) } },
  // clock-owner files: only the wall-clock rule is lifted
  { files: CLOCK_OWNER_FILES.filter((f) => f.startsWith('src/persistence')),
    rules: { ...imports([NOT_APP, NOT_WORKERS, NOT_TOOLS, NOT_UI, NOT_RNG_INTERNALS]), ...syntax(RANDOM, ENTROPY, SEED, DYNAMIC_IMPORT) } },
  { files: CLOCK_OWNER_FILES.filter((f) => f.startsWith('src/app')),
    rules: { ...imports([NOT_TOOLS, NOT_UI, NOT_RNG_INTERNALS, ARCHIVE_INTERNALS]), ...syntax(RANDOM, ENTROPY, ENVELOPE_WRITE, EVENTS_WRITE, SEED) } },
  // M10 design §3.1: UI pages/components consume typed ports only. Only adapters and
  // actions may import worker clients and persistence metadata; engine, legacy app and
  // tools/tests stay banned across src/ui (including adapters).
  { files: ['src/ui/**/*.{ts,tsx}'], ignores: ['src/ui/adapters/**', 'src/ui/actions.ts'],
    rules: imports([NOT_UI_SIMULATION, NOT_UI_APP, NOT_UI_WORKERS, NOT_UI_PERSISTENCE, NOT_UI_TOOLS]) },
  { files: ['src/ui/adapters/**/*.{ts,tsx}'],
    rules: imports([NOT_UI_SIMULATION, NOT_UI_APP_ADAPTER, NOT_UI_TOOLS]) },
  { files: ['src/ui/actions.ts'],
    rules: imports([NOT_UI_SIMULATION, NOT_UI_APP, NOT_UI_TOOLS]) },
  { files: ['tools/**/*.{ts,mts,mjs}', 'tests/**/*.ts'], ignores: ['tests/integration/determinism.test.ts'],
    rules: syntax(RANDOM) },
  // M9 design §2.5: no dynamic code execution anywhere (no eval, no new Function).
  { files: ['**/*.{ts,mts,tsx,js,mjs}'],
    rules: { 'no-eval': 'error', 'no-new-func': 'error' } },
];
