import { ESLint, type Linter } from 'eslint';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

interface RuleCase {
  readonly filePath: string;
  readonly code: string;
  readonly violated: boolean;
}

// Positive/negative table from docs/M5_5_V2_DESIGN.md §7. A violated case needs at
// least one `[v2/` message; a clean case needs none. `filePath` need not exist.
const CASES: readonly RuleCase[] = [
  // --- v2/no-math-random ---
  { filePath: 'src/simulation/core/x.ts', code: 'const x = Math.random();', violated: true },
  { filePath: 'src/simulation/core/x.ts', code: "const x = Math['random']();", violated: true },
  { filePath: 'src/simulation/core/x.ts', code: 'const x = globalThis.Math.random();', violated: true },
  { filePath: 'src/simulation/core/x.ts', code: 'const { random } = Math;', violated: true },
  { filePath: 'src/simulation/core/x.ts', code: 'const M = Math; M.random();', violated: true },
  { filePath: 'src/simulation/core/x.ts', code: 'f(Math);', violated: true },
  { filePath: 'src/simulation/core/x.ts', code: 'const y = Math.floor(2.5) + Math.max(1, 2);', violated: false },
  { filePath: 'tools/x.mts', code: 'const r = Math.random();', violated: true },
  { filePath: 'tests/unit/x.test.ts', code: 'const r = Math.random();', violated: true },
  { filePath: 'tests/integration/determinism.test.ts', code: 'Math.random = () => 1;', violated: false },

  // --- v2/sim-no-wallclock + v2/no-entropy ---
  { filePath: 'src/simulation/core/x.ts', code: 'const t = Date.now();', violated: true },
  { filePath: 'src/simulation/core/x.ts', code: 'const t = new Date(5);', violated: true },
  { filePath: 'src/simulation/core/x.ts', code: 'const t = performance.now();', violated: true },
  { filePath: 'src/simulation/core/x.ts', code: 'crypto.getRandomValues(new Uint8Array(4));', violated: true },
  { filePath: 'src/simulation/core/x.ts', code: 'globalThis.crypto.randomUUID();', violated: true },
  { filePath: 'src/simulation/core/x.ts', code: 'setTimeout(() => 1, 0);', violated: true },
  { filePath: 'src/simulation/core/x.ts', code: 'const D = Date;', violated: true },
  { filePath: 'src/simulation/core/x.ts', code: 'const e: Date = null as never;', violated: false },
  { filePath: 'tools/x.mts', code: 'const s = performance.now(); const d = Date.now();', violated: false },

  // --- v2/clock-owner ---
  { filePath: 'src/persistence/x.ts', code: 'const t = Date.now();', violated: true },
  { filePath: 'src/persistence/m5Store.ts', code: 'const t = Date.now(); const d = new Date();', violated: false },
  { filePath: 'src/persistence/m5Store.ts', code: 'const t = Math.random();', violated: true },
  { filePath: 'src/persistence/m6Store.ts', code: 'const t = Date.now(); const d = new Date();', violated: false },
  { filePath: 'src/persistence/m6Store.ts', code: 'const t = Math.random();', violated: true },
  { filePath: 'src/persistence/m7Store.ts', code: 'const t = Date.now(); const d = new Date();', violated: false },
  { filePath: 'src/persistence/m7Store.ts', code: 'const t = Math.random();', violated: true },
  { filePath: 'src/persistence/m7Other.ts', code: 'const t = Date.now();', violated: true },
  { filePath: 'src/app/main.ts', code: 'const a = Date.now();', violated: false },
  { filePath: 'src/app/m6App.ts', code: 'const a = Date.now();', violated: false },
  { filePath: 'src/app/m7App.ts', code: 'const a = Date.now(); const d = new Date();', violated: false },
  { filePath: 'src/app/m7App.ts', code: 'const a = Math.random();', violated: true },
  { filePath: 'src/app/m7View.ts', code: 'const a = Date.now();', violated: true },
  { filePath: 'src/app/x.ts', code: 'el.dataset.worldId = id; const a = Date.now();', violated: true },
  { filePath: 'src/persistence/m8Store.ts', code: 'const t = Date.now(); const d = new Date();', violated: false },
  { filePath: 'src/persistence/m8Store.ts', code: 'const t = Math.random();', violated: true },
  { filePath: 'src/persistence/m8Other.ts', code: 'const t = Date.now();', violated: true },
  { filePath: 'src/app/m8App.ts', code: 'const a = Date.now(); const d = new Date();', violated: false },
  { filePath: 'src/app/m8App.ts', code: 'const a = Math.random();', violated: true },
  { filePath: 'src/app/m8View.ts', code: 'const a = Date.now();', violated: true },

  // --- v2/layer: civics import boundary (M6 design §8) ---
  { filePath: 'src/simulation/civics/war.ts', code: "import { x } from '../core/m6Engine';", violated: true },
  { filePath: 'src/simulation/civics/war.ts', code: "import { x } from '../core/m5Engine';", violated: true },
  { filePath: 'src/simulation/civics/war.ts', code: "import type { x } from '../core/m6Engine';", violated: true },
  { filePath: 'src/simulation/civics/war.ts', code: "import { x } from '../core/m6Types';", violated: true },
  { filePath: 'src/simulation/civics/war.ts', code: "import { x } from '../core/m6State';", violated: true },
  { filePath: 'src/simulation/civics/war.ts', code: "import { x } from '../core/m6WorldCreation';", violated: true },
  { filePath: 'src/simulation/civics/war.ts', code: "import { x } from '../../persistence/m6Store';", violated: true },
  { filePath: 'src/simulation/civics/war.ts', code: "import { x } from '../../workers/m6EngineClient';", violated: true },
  { filePath: 'src/simulation/civics/war.ts', code: "import { x } from '../../app/m6App';", violated: true },
  { filePath: 'src/simulation/civics/war.ts', code: "import { x } from '../../../tools/m6-harness';", violated: true },
  { filePath: 'src/simulation/civics/war.ts', code: "import { splitmix64Next } from '../core/rng';", violated: true },
  {
    filePath: 'src/simulation/civics/war.ts',
    code: "import { compareStableIds } from '../core/ids'; import { z } from 'zod'; import { A } from './types';",
    violated: false,
  },
  {
    filePath: 'src/simulation/civics/monthly.ts',
    code: "import { resolveWarMonth } from './war'; import { RngStreams } from '../core/rng';",
    violated: false,
  },
  { filePath: 'src/simulation/civics/war.ts', code: 'const x = Math.random();', violated: true },
  { filePath: 'src/simulation/civics/war.ts', code: 'const t = Date.now();', violated: true },
  { filePath: 'src/simulation/civics/war.ts', code: 'const t = performance.now();', violated: true },
  { filePath: 'src/simulation/civics/war.ts', code: 'state.schemaVersion = 8;', violated: true },
  { filePath: 'src/simulation/civics/war.ts', code: "const r = RngStreams.fromSeed('x', ['a']);", violated: true },
  { filePath: 'src/simulation/civics/war.ts', code: "const m = await import('./y');", violated: true },

  // --- v2/layer: supernatural import boundary (M7 design §2.5, §7) ---
  { filePath: 'src/simulation/supernatural/ruins.ts', code: "import { x } from '../core/m7Engine';", violated: true },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: "import { x } from '../core/m6Engine';", violated: true },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: "import { x } from '../core/m5Engine';", violated: true },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: "import type { x } from '../core/m7Types';", violated: true },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: "import { x } from '../core/m7Budget';", violated: true },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: "import { x } from '../core/m7WorldCreation';", violated: true },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: "import { x } from '../../persistence/m7Archive';", violated: true },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: "import { x } from '../../workers/m7EngineClient';", violated: true },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: "import { x } from '../../app/m7App';", violated: true },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: "import { x } from '../../../tools/m7-harness';", violated: true },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: "import { splitmix64Next } from '../core/rng';", violated: true },
  {
    filePath: 'src/simulation/supernatural/ruins.ts',
    code: "import { compareStableIds } from '../core/ids'; import type { M7SupernaturalRuinView } from './types'; import { RngStreams } from '../core/rng';",
    violated: false,
  },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: 'const x = Math.random();', violated: true },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: 'const t = Date.now();', violated: true },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: 'const t = performance.now();', violated: true },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: 'crypto.getRandomValues(new Uint8Array(4));', violated: true },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: 'state.schemaVersion = 9;', violated: true },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: "const r = RngStreams.fromSeed('x', ['a']);", violated: true },
  { filePath: 'src/simulation/supernatural/ruins.ts', code: "const m = await import('./y');", violated: true },

  // --- v2/layer: history import boundary (M8 design §2.5) ---
  { filePath: 'src/simulation/history/legends.ts', code: "import { x } from '../core/m8Engine';", violated: true },
  { filePath: 'src/simulation/history/legends.ts', code: "import { x } from '../core/m7Engine';", violated: true },
  { filePath: 'src/simulation/history/legends.ts', code: "import type { x } from '../core/m8Types';", violated: true },
  { filePath: 'src/simulation/history/legends.ts', code: "import { x } from '../core/m8WorldCreation';", violated: true },
  { filePath: 'src/simulation/history/legends.ts', code: "import { x } from '../../persistence/m8Archive';", violated: true },
  { filePath: 'src/simulation/history/legends.ts', code: "import { x } from '../../workers/m8EngineClient';", violated: true },
  { filePath: 'src/simulation/history/legends.ts', code: "import { x } from '../../app/m8App';", violated: true },
  { filePath: 'src/simulation/history/legends.ts', code: "import { x } from '../../../tools/m8-harness';", violated: true },
  { filePath: 'src/simulation/history/legends.ts', code: "import { splitmix64Next } from '../core/rng';", violated: true },
  {
    filePath: 'src/simulation/history/legends.ts',
    code: "import { deepFreeze } from '../core/freeze'; import { compareStableIds } from '../core/ids'; import type { LegendsKind } from './types'; import { RngStreams } from '../core/rng';",
    violated: false,
  },
  { filePath: 'src/simulation/history/selection.ts', code: "import { x } from '../core/m8Engine';", violated: true },
  { filePath: 'src/simulation/history/selection.ts', code: "import { evaluateHistoricalSelection } from './selection';", violated: false },
  { filePath: 'src/simulation/history/legends.ts', code: 'const x = Math.random();', violated: true },
  { filePath: 'src/simulation/history/legends.ts', code: 'const t = Date.now();', violated: true },
  { filePath: 'src/simulation/history/legends.ts', code: 'const t = performance.now();', violated: true },
  { filePath: 'src/simulation/history/legends.ts', code: 'crypto.getRandomValues(new Uint8Array(4));', violated: true },
  { filePath: 'src/simulation/history/legends.ts', code: 'state.schemaVersion = 10;', violated: true },
  { filePath: 'src/simulation/history/legends.ts', code: "const r = RngStreams.fromSeed('x', ['a']);", violated: true },
  { filePath: 'src/simulation/history/legends.ts', code: "const m = await import('./y');", violated: true },

  // --- v2/no-seed-bypass ---
  { filePath: 'src/simulation/core/engine.ts', code: "const r = RngStreams.fromSeed('x', ['a']);", violated: true },
  { filePath: 'src/simulation/core/state.ts', code: "const r = RngStreams.fromSeed('x', ['a']);", violated: false },
  { filePath: 'src/simulation/core/m5WorldCreation.ts', code: "const r = RngStreams.fromSeed('x', ['a']);", violated: false },
  { filePath: 'src/simulation/core/m7WorldCreation.ts', code: "const r = RngStreams.fromSeed('x', ['a']);", violated: false },
  { filePath: 'src/simulation/core/m8WorldCreation.ts', code: "const r = RngStreams.fromSeed('x', ['a']);", violated: false },
  { filePath: 'src/simulation/core/m8Engine.ts', code: "const r = RngStreams.fromSeed('x', ['a']);", violated: true },
  { filePath: 'src/simulation/core/m7Engine.ts', code: "const r = RngStreams.fromSeed('x', ['a']);", violated: true },
  { filePath: 'src/simulation/core/m5Engine.ts', code: 'const r = RngStreams.fromSnapshot(s);', violated: false },
  { filePath: 'src/workers/x.ts', code: "const r = RngStreams.fromSeed('x', ['a']);", violated: true },
  { filePath: 'src/simulation/core/m5Engine.ts', code: "import { splitmix64Next } from './rng';", violated: true },
  { filePath: 'src/simulation/combat/resolver.ts', code: "import { fnv1a64 } from '../core/rng';", violated: true },
  { filePath: 'src/simulation/core/m5Engine.ts', code: "import { RngStreams } from './rng';", violated: false },
  { filePath: 'src/persistence/legacyM0.ts', code: "import { RNG_ALGORITHM, rngSnapshotSchema } from '../simulation/core/rng';", violated: false },
  { filePath: 'tests/unit/rng.test.ts', code: "import { splitmix64Next } from '../../src/simulation/core/rng';", violated: false },

  // --- v2/layer ---
  { filePath: 'src/simulation/core/x.ts', code: "import { openM5SaveStore } from '../../persistence/m5Store';", violated: true },
  { filePath: 'src/simulation/core/x.ts', code: "import type { A } from '../../persistence/m3Store';", violated: true },
  { filePath: 'src/simulation/core/x.ts', code: "export { A } from '../../workers/m5Protocol';", violated: true },
  { filePath: 'src/simulation/core/x.ts', code: "import { A } from '../../app/view';", violated: true },
  { filePath: 'src/simulation/core/x.ts', code: "import { A } from '../../../tools/foo';", violated: true },
  {
    filePath: 'src/simulation/core/x.ts',
    code: "import { z } from 'zod'; import { a } from './rng'; import { b } from '../economy/x';",
    violated: false,
  },
  { filePath: 'src/simulation/core/x.ts', code: "const m = await import('./y');", violated: true },
  {
    filePath: 'src/simulation/core/m5WorldCreation.ts',
    code: "import { createM4World } from '../../persistence/m4Migration';",
    violated: false,
  },
  {
    filePath: 'src/simulation/core/m5WorldCreation.ts',
    code: "import { migrateM3WorldToM4 } from '../../persistence/m4Migration';",
    violated: true,
  },
  { filePath: 'src/persistence/x.ts', code: "import { A } from '../workers/m5Protocol';", violated: true },
  { filePath: 'src/persistence/x.ts', code: "import { A } from '../app/view';", violated: true },
  {
    filePath: 'src/persistence/x.ts',
    code: "import { A } from '../simulation/core/hash'; import { b } from './archive';",
    violated: false,
  },
  { filePath: 'src/persistence/x.ts', code: "const m = await import('./y');", violated: true },
  { filePath: 'src/workers/x.ts', code: "import { A } from '../app/view';", violated: true },
  { filePath: 'src/app/main.ts', code: "const m = await import('../workers/m5EngineClient');", violated: false },

  // --- v2/archive-internals ---
  {
    filePath: 'src/workers/x.ts',
    code: "import { createM5DurableHeaderV4 } from '../persistence/m5Archive';",
    violated: true,
  },
  {
    filePath: 'src/workers/x.ts',
    code: "import { SAVE_FORMAT, ArchiveError } from '../persistence/archive';",
    violated: false,
  },
  { filePath: 'src/workers/x.ts', code: "import * as arch from '../persistence/m5Archive';", violated: true },
  { filePath: 'src/workers/x.ts', code: "import { openM5SaveStore } from '../persistence/m5Store';", violated: false },
  {
    filePath: 'src/app/x.ts',
    code: "import { validateM5ArchiveState } from '../persistence/m5Archive';",
    violated: true,
  },
  {
    filePath: 'src/app/x.ts',
    code: "import { createPortableArchive, parsePortableArchive } from '../persistence/archive';",
    violated: false,
  },
  { filePath: 'src/app/x.ts', code: "import { A } from '../simulation/core/ids';", violated: false },

  // --- v2/archive-internals: M6/M7 archive + migration public surface (M7 design §2.5) ---
  {
    filePath: 'src/workers/x.ts',
    code: "import { createM6PortableArchive, serializeM6PortableArchive } from '../persistence/m6Archive';",
    violated: false,
  },
  {
    filePath: 'src/workers/x.ts',
    code: "import type { M6WorldUpgradedEvent } from '../persistence/m6Archive';",
    violated: false,
  },
  {
    filePath: 'src/workers/x.ts',
    code: "import { validateM6ArchiveState } from '../persistence/m6Archive';",
    violated: true,
  },
  {
    filePath: 'src/workers/x.ts',
    code: "import { createM6DurableHeaderV5 } from '../persistence/m6Archive';",
    violated: true,
  },
  {
    filePath: 'src/workers/x.ts',
    code: "import { migrateM5WorldToM6, type M6MigrationResult } from '../persistence/m6Migration';",
    violated: false,
  },
  {
    filePath: 'src/workers/x.ts',
    code: "import { M6MigrationConflictError } from '../persistence/m6Store';",
    violated: false,
  },
  {
    filePath: 'src/workers/x.ts',
    code: "import { computeM6MigrationId } from '../persistence/m6Migration';",
    violated: true,
  },
  {
    filePath: 'src/app/x.ts',
    code: "import { createM7PortableArchive, parseM7PortableArchive, serializeM7PortableArchive } from '../persistence/m7Archive';",
    violated: false,
  },
  {
    filePath: 'src/app/x.ts',
    code: "import type { M7PortableArchive } from '../persistence/m7Archive';",
    violated: false,
  },
  {
    filePath: 'src/app/x.ts',
    code: "import { migrateM6WorldToM7, migrateM6PortableWorldToM7 } from '../persistence/m7Migration';",
    violated: false,
  },
  {
    filePath: 'src/app/x.ts',
    code: "import { validateM7ArchiveState } from '../persistence/m7Archive';",
    violated: true,
  },
  {
    filePath: 'src/app/x.ts',
    code: "import { computeM7MigrationId } from '../persistence/m7Archive';",
    violated: true,
  },
  {
    filePath: 'src/workers/x.ts',
    code: "import { createM7PortableHistoryV6 } from '../persistence/m7Archive';",
    violated: true,
  },

  // --- v2/archive-internals: M8 archive + migration public surface (M8 design §2.5) ---
  {
    filePath: 'src/workers/x.ts',
    code: "import { createM8PortableArchive, encodeM8PortableArchive, decodeM8PortableArchive, parseM8PortableArchive } from '../persistence/m8Archive';",
    violated: false,
  },
  {
    filePath: 'src/app/x.ts',
    code: "import type { M8PortableArchive, M8PortableArchiveContents, M8DurableHeaderV7, M8PortableHistoryV7, M8ArchiveValidationOptions, M8WorldUpgradedEvent } from '../persistence/m8Archive';",
    violated: false,
  },
  {
    filePath: 'src/workers/x.ts',
    code: "import { M8ArchiveError } from '../persistence/m8Archive';",
    violated: false,
  },
  {
    filePath: 'src/workers/x.ts',
    code: "import { m8PortableFileName } from '../persistence/m8Archive';",
    violated: false,
  },
  {
    filePath: 'src/app/x.ts',
    code: "import { migrateM7WorldToM8, migrateM7PortableWorldToM8, type M8MigrationResult, type MigrateM8Options } from '../persistence/m8Migration';",
    violated: false,
  },
  {
    filePath: 'src/app/x.ts',
    code: "import { migrateM0ArchiveToM8, migrateM1ArchiveToM8, migrateM2SourceToM8, migrateM3WorldToM8, migrateM4WorldToM8, migrateM5WorldToM8, migrateM6WorldToM8, migrateM3PortableWorldToM8, migrateM4PortableWorldToM8, migrateM5PortableWorldToM8, migrateM6PortableWorldToM8 } from '../persistence/m8Migration';",
    violated: false,
  },
  {
    filePath: 'src/workers/x.ts',
    code: "import { validateM8ArchiveState } from '../persistence/m8Archive';",
    violated: true,
  },
  {
    filePath: 'src/workers/x.ts',
    code: "import { createM8DurableHeaderV7 } from '../persistence/m8Archive';",
    violated: true,
  },
  {
    filePath: 'src/workers/x.ts',
    code: "import * as arch from '../persistence/m8Archive';",
    violated: true,
  },
  {
    filePath: 'src/workers/x.ts',
    code: "import { computeM8MigrationId } from '../persistence/m8Migration';",
    violated: true,
  },
  {
    filePath: 'src/app/x.ts',
    code: "import { computeM8MigrationId } from '../persistence/m8Archive';",
    violated: true,
  },

  // --- v2/layer: M9 rule DSL import boundary (M9 design §2.5, §9) ---
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { x } from '../core/m9Engine';", violated: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { x } from '../core/m9State';", violated: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import type { x } from '../core/m9State';", violated: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { x } from '../core/m9WorldCreation';", violated: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { x } from '../core/m8Engine';", violated: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { x } from '../../persistence/m9Store';", violated: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { x } from '../../workers/m9EngineClient';", violated: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { x } from '../../app/m9App';", violated: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { x } from '../../../tools/m9-harness';", violated: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { splitmix64Next } from '../core/rng';", violated: true },
  {
    filePath: 'src/simulation/rules/evaluate.ts',
    code: "import { z } from 'zod'; import { compareStableIds } from '../core/ids'; import type { M9RuleDefinition } from './types';",
    violated: false,
  },
  { filePath: 'src/simulation/rules/score.ts', code: 'const x = Math.random();', violated: true },
  { filePath: 'src/simulation/rules/score.ts', code: 'const t = Date.now();', violated: true },
  { filePath: 'src/simulation/rules/score.ts', code: 'const t = new Date();', violated: true },
  { filePath: 'src/simulation/rules/score.ts', code: 'const t = performance.now();', violated: true },
  { filePath: 'src/simulation/rules/score.ts', code: 'state.schemaVersion = 11;', violated: true },
  { filePath: 'src/simulation/rules/score.ts', code: "const r = RngStreams.fromSeed('x', ['a']);", violated: true },
  { filePath: 'src/simulation/rules/score.ts', code: "const m = await import('./y');", violated: true },

  // --- v2/layer: M9 modding import boundary (M9 design §2.5, §9) ---
  { filePath: 'src/modding/m9Package.ts', code: "import { x } from '../persistence/m9Archive';", violated: true },
  { filePath: 'src/modding/m9Package.ts', code: "import { x } from '../persistence/m9Store';", violated: true },
  { filePath: 'src/modding/m9Package.ts', code: "import { x } from '../workers/m9EngineClient';", violated: true },
  { filePath: 'src/modding/m9Package.ts', code: "import { x } from '../app/m9App';", violated: true },
  { filePath: 'src/modding/m9Package.ts', code: "import { x } from '../simulation/core/m9Engine';", violated: true },
  { filePath: 'src/modding/m9Package.ts', code: "import { x } from '../simulation/core/m8Engine';", violated: true },
  { filePath: 'src/modding/m9Package.ts', code: "import { x } from '../simulation/core/m9Types';", violated: true },
  { filePath: 'src/modding/m9ModResolution.ts', code: "import { x } from '../simulation/core/m9Content';", violated: true },
  { filePath: 'src/modding/m9ModResolution.ts', code: "import { x } from '../../tests/unit/x';", violated: true },
  { filePath: 'src/modding/m9ModResolution.ts', code: "import { splitmix64Next } from '../simulation/core/rng';", violated: true },
  {
    filePath: 'src/modding/m9ModResolution.ts',
    code: "import { sha256 } from '@noble/hashes/sha2.js'; import { compareStableIds } from '../simulation/core/ids'; import type { ContentPack } from '../simulation/core/registry'; import type { M9RuleDefinition } from '../simulation/rules/types';",
    violated: false,
  },
  { filePath: 'src/modding/m9Package.ts', code: 'const x = Math.random();', violated: true },
  { filePath: 'src/modding/m9Package.ts', code: 'const t = Date.now();', violated: true },
  { filePath: 'src/modding/m9Package.ts', code: 'const t = new Date();', violated: true },
  { filePath: 'src/modding/m9Package.ts', code: 'const t = performance.now();', violated: true },
  { filePath: 'src/modding/m9Package.ts', code: 'state.schemaVersion = 11;', violated: true },
  { filePath: 'src/modding/m9Package.ts', code: "const r = RngStreams.fromSeed('x', ['a']);", violated: true },
  { filePath: 'src/modding/m9Package.ts', code: "const m = await import('./y');", violated: true },

  // --- v2/no-seed-bypass: SEED exemption for m9WorldCreation.ts (M9 design §2.5) ---
  { filePath: 'src/simulation/core/m9WorldCreation.ts', code: "const r = RngStreams.fromSeed('x', ['a']);", violated: false },
  { filePath: 'src/simulation/core/m9Engine.ts', code: "const r = RngStreams.fromSeed('x', ['a']);", violated: true },
  { filePath: 'src/simulation/core/m9State.ts', code: "const r = RngStreams.fromSeed('x', ['a']);", violated: true },

  // --- v2/clock-owner: m9Store.ts / m9App.ts are clock owners (M9 design §2.5) ---
  { filePath: 'src/persistence/m9Store.ts', code: 'const t = Date.now(); const d = new Date();', violated: false },
  { filePath: 'src/persistence/m9Store.ts', code: 'const t = Math.random();', violated: true },
  { filePath: 'src/persistence/m9Archive.ts', code: 'const t = Date.now();', violated: true },
  { filePath: 'src/app/m9App.ts', code: 'const t = Date.now(); const d = new Date();', violated: false },
  { filePath: 'src/app/m9App.ts', code: 'const t = Math.random();', violated: true },
  { filePath: 'src/app/m9View.ts', code: 'const t = Date.now();', violated: true },

  // --- v2/archive-internals: M9 archive + migration public surface (M9 design §2.5) ---
  {
    filePath: 'src/workers/m9EngineService.ts',
    code: "import { M9ArchiveError, createM9PortableArchive, encodeM9PortableArchive, m9PortableFileName } from '../persistence/m9Archive';",
    violated: false,
  },
  {
    filePath: 'src/workers/m9EngineService.ts',
    code: "import type { M9PortableArchive, M9PortableArchiveContents, M9DurableHeaderV8, M9PortableHistoryV8, M9ArchiveValidationOptions, M9WorldUpgradedEvent, M9ArchiveErrorCode } from '../persistence/m9Archive';",
    violated: false,
  },
  {
    filePath: 'src/app/m9App.ts',
    code: "import { decodeM9PortableArchive, parseM9PortableArchive, migrateM8WorldToM9, migrateM8PortableWorldToM9, type MigrateM9Options, type M9MigrationResult, M9MigrationConflictError } from '../persistence/m9Migration';",
    violated: false,
  },
  {
    filePath: 'src/app/m9App.ts',
    code: "import { migrateM0ArchiveToM9, migrateM1ArchiveToM9, migrateM2SourceToM9, migrateM3WorldToM9, migrateM4WorldToM9, migrateM5WorldToM9, migrateM6WorldToM9, migrateM7WorldToM9, migrateM3PortableWorldToM9, migrateM4PortableWorldToM9, migrateM5PortableWorldToM9, migrateM6PortableWorldToM9, migrateM7PortableWorldToM9 } from '../persistence/m9Migration';",
    violated: false,
  },
  {
    filePath: 'src/workers/m9EngineService.ts',
    code: "import { validateM9ArchiveState } from '../persistence/m9Archive';",
    violated: true,
  },
  {
    filePath: 'src/workers/m9EngineService.ts',
    code: "import { computeM9MigrationId } from '../persistence/m9Archive';",
    violated: true,
  },
  {
    filePath: 'src/app/m9App.ts',
    code: "import { computeM9SourceHistoryDigest } from '../persistence/m9Archive';",
    violated: true,
  },
  {
    filePath: 'src/app/m9App.ts',
    code: "import * as arch from '../persistence/m9Archive';",
    violated: true,
  },

  // --- v2/archive-envelope-write / v2/archive-events-write ---
  { filePath: 'src/workers/x.ts', code: 'state.checksum = "x";', violated: true },
  { filePath: 'src/workers/x.ts', code: 'delete archive.checksum;', violated: true },
  { filePath: 'src/workers/x.ts', code: 'state.schemaVersion++;', violated: true },
  { filePath: 'src/workers/x.ts', code: 'state.events.push(e);', violated: true },
  { filePath: 'src/workers/x.ts', code: 'state.events[3] = e;', violated: true },
  { filePath: 'src/workers/x.ts', code: 'const next = [...state.events, e];', violated: false },
];

// M9-C9b architect ruling (t_0c72a2c7 #750): exact module/symbol allowlists for the two M9 layers.
interface LayerCase {
  readonly filePath: string;
  readonly code: string;
  readonly restricted: boolean;
}

const M9_LAYER_RULING_CASES: readonly LayerCase[] = [
  // --- rules/** positive: explicit type-only imports/re-exports from core/m9Types ---
  { filePath: 'src/simulation/rules/effects.ts', code: "import type { M9MonthFailureCode, M9RulesState } from '../core/m9Types';", restricted: false },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import type { M9RulesState } from '../core/m9Types';", restricted: false },
  { filePath: 'src/simulation/rules/monthly.ts', code: "import type { M9RulesState, RuleFiredEvent } from '../core/m9Types';", restricted: false },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { type M9RulesState } from '../core/m9Types';", restricted: false },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "export type { M9RulesState } from '../core/m9Types';", restricted: false },
  { filePath: 'src/simulation/rules/nested/evaluate.ts', code: "import type { RuleFiredEvent } from '../../core/m9Types';", restricted: false },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import type { RuleFiredEvent } from '../../../simulation/core/m9Types';", restricted: false },
  // --- rules/** negative: runtime/mixed imports, non-type-only re-exports, bypass forms ---
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { M9_SCHEMA_VERSION } from '../core/m9Types';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { M9RulesState } from '../core/m9Types';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { type M9RulesState, M9_SCHEMA_VERSION } from '../core/m9Types';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { M9_ENGINE_VERSION } from '../core/m9Types';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import '../core/m9Types';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import * as contract from '../core/m9Types';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import contract from '../core/m9Types';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "export * from '../core/m9Types';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "export { M9RulesState } from '../core/m9Types';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "const contract = await import('../core/m9Types');", restricted: true },
  // --- rules/** negative: every other M9 core module (even type-only) and suffix paths ---
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import type { x } from '../core/m9Engine';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import type { x } from '../core/m9State';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import type { x } from '../core/m9WorldCreation';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import type { x } from '../core/m9Queries';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import type { x } from '../core/m9Budget';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import type { x } from '../core/m9Commands';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import type { x } from '../core/m9Content';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import type { x } from '../core/m9TypesX';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import type { x } from '../core/m9Types.ts';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import type { x } from '../core/m9Types/extra';", restricted: true },
  // --- modding/** positive: only the documented contract symbols from m9Types/m9Content ---
  { filePath: 'src/modding/m9Package.ts', code: "import { M9_ENGINE_VERSION, M9_MOD_ERROR_CODES, type M9ModErrorCode } from '../simulation/core/m9Types';", restricted: false },
  { filePath: 'src/modding/m9Package.ts', code: "import type { M9ModErrorCode } from '../simulation/core/m9Types';", restricted: false },
  { filePath: 'src/modding/m9ModResolution.ts', code: "import { createM9ContentRegistry, M9_STANDARD_SCENARIO_ID } from '../simulation/core/m9Content';", restricted: false },
  { filePath: 'src/modding/m9Package.ts', code: "import { M9_ENGINE_VERSION as engineVersion } from '../simulation/core/m9Types';", restricted: false },
  { filePath: 'src/modding/m9Package.ts', code: "export { M9_ENGINE_VERSION } from '../simulation/core/m9Types';", restricted: false },
  { filePath: 'src/modding/m9ModResolution.ts', code: "export { createM9ContentRegistry } from '../simulation/core/m9Content';", restricted: false },
  { filePath: 'src/modding/nested/m9ModResolution.ts', code: "import { M9_STANDARD_SCENARIO_ID } from '../../simulation/core/m9Content';", restricted: false },
  // --- modding/** negative: unpermitted real exports, alias bypasses, suffix paths ---
  { filePath: 'src/modding/m9Package.ts', code: "import { M9_SCHEMA_VERSION } from '../simulation/core/m9Types';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "import { M9_CONTENT_HASH } from '../simulation/core/m9Content';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "import type { M9_SCHEMA_VERSION } from '../simulation/core/m9Types';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "import { M9_SCHEMA_VERSION as version } from '../simulation/core/m9Types';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "import { M9_SCHEMA_VERSION as M9_ENGINE_VERSION } from '../simulation/core/m9Types';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "import { M9_ENGINE_VERSION } from '../simulation/core/m9TypesX';", restricted: true },
  { filePath: 'src/modding/m9ModResolution.ts', code: "import { createM9ContentRegistry } from '../simulation/core/m9Content2';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "import { M9_ENGINE_VERSION } from '../simulation/core/m9Types.ts';", restricted: true },
  { filePath: 'src/modding/m9ModResolution.ts', code: "import { createM9ContentRegistry } from '../simulation/core/m9Content/extra';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "import type { x } from '../simulation/core/m9Engine';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "import { M9_ENGINE_VERSION } from '../simulation/core/m9Engine';", restricted: true },
  // --- modding/** negative: namespace/default/side-effect/export-*/dynamic import bypasses ---
  { filePath: 'src/modding/m9Package.ts', code: "import * as contract from '../simulation/core/m9Types';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "import contract from '../simulation/core/m9Types';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "import '../simulation/core/m9Types';", restricted: true },
  { filePath: 'src/modding/m9ModResolution.ts', code: "import '../simulation/core/m9Content';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "export * from '../simulation/core/m9Types';", restricted: true },
  { filePath: 'src/modding/m9ModResolution.ts', code: "export * from '../simulation/core/m9Content';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "export { M9_SCHEMA_VERSION } from '../simulation/core/m9Types';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "export { M9_SCHEMA_VERSION as M9_ENGINE_VERSION } from '../simulation/core/m9Types';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "export {} from '../simulation/core/m9Types';", restricted: true },
  { filePath: 'src/modding/m9ModResolution.ts', code: "const contract = await import('../simulation/core/m9Content');", restricted: true },
  // --- retained layer negatives: engine / persistence / workers / app stay banned ---
  { filePath: 'src/modding/m9Package.ts', code: "import { x } from '../simulation/core/m9Engine';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "import { x } from '../persistence/m9Store';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "import { x } from '../workers/m9EngineClient';", restricted: true },
  { filePath: 'src/modding/m9Package.ts', code: "import { x } from '../app/m9App';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { x } from '../../persistence/m9Store';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { x } from '../../workers/m9EngineClient';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import { x } from '../../app/m9App';", restricted: true },
];

// M10 design §3.1: src/ui/** may not reach engines/legacy app/tools; only adapters and
// actions may import workers/persistence; lower layers never import src/ui/**.
const UI_LAYER_CASES: readonly LayerCase[] = [
  // --- src/ui/** positive: typed DTO/port/parts/preact imports stay allowed ---
  { filePath: 'src/ui/shell.tsx', code: "import { useState } from 'preact/hooks'; import type { UiStore } from './model';", restricted: false },
  { filePath: 'src/ui/shell.tsx', code: "import { createUiStore } from './store'; import { guardRoute } from './routes';", restricted: false },
  { filePath: 'src/ui/model.ts', code: "import type { UiActions } from './adapters/port';", restricted: false },
  { filePath: 'src/ui/parts/button.tsx', code: "import type { JSX } from 'preact'; import { Button } from './button';", restricted: false },
  { filePath: 'src/ui/pages/home.tsx', code: "import type { PageProps } from '../model'; import { Button } from '../parts/button';", restricted: false },
  // --- src/ui/** negative: engine, legacy app, workers, persistence, tools, tests ---
  { filePath: 'src/ui/model.ts', code: "import { M9_SCHEMA_VERSION } from '../simulation/core/m9Types';", restricted: true },
  { filePath: 'src/ui/model.ts', code: "import { run } from '../app/m9App';", restricted: true },
  { filePath: 'src/ui/shell.tsx', code: "import { createM9EngineClient } from '../workers/m9EngineClient';", restricted: true },
  { filePath: 'src/ui/shell.tsx', code: "import { openSaveStore } from '../persistence/store';", restricted: true },
  { filePath: 'src/ui/shell.tsx', code: "import { x } from '../../tools/m9-package-check.mts';", restricted: true },
  { filePath: 'src/ui/shell.tsx', code: "import { x } from '../../tests/ui/contract.test';", restricted: true },
  { filePath: 'src/ui/parts/button.tsx', code: "import { x } from '../../workers/m9EngineService';", restricted: true },
  { filePath: 'src/ui/parts/button.tsx', code: "import { x } from '../../persistence/m9Store';", restricted: true },
  { filePath: 'src/ui/parts/button.tsx', code: "import { x } from '../../app/m9Editor';", restricted: true },
  { filePath: 'src/ui/parts/button.tsx', code: "import { x } from '../../simulation/core/m9Engine';", restricted: true },
  { filePath: 'src/ui/pages/home.tsx', code: "import { x } from '../../workers/m9EngineClient';", restricted: true },
  { filePath: 'src/ui/pages/home.tsx', code: "import { x } from '../../persistence/m9Store';", restricted: true },
  { filePath: 'src/ui/pages/home.tsx', code: "import { x } from '../../app/m9App';", restricted: true },
  { filePath: 'src/ui/pages/home.tsx', code: "import { x } from '../../../tools/x';", restricted: true },
  // --- src/ui/adapters/** and src/ui/actions.ts: workers/persistence allowed, engine/app/tools still banned ---
  { filePath: 'src/ui/adapters/m9.ts', code: "import { createM9EngineClient } from '../../workers/m9EngineClient'; import { openSaveStore } from '../../persistence/store';", restricted: false },
  { filePath: 'src/ui/adapters/m9.ts', code: "import type { UiPort } from './port'; import type { SessionScope } from '../model';", restricted: false },
  // --- D59/A15: only the 11 DOM-free src/app helpers are importable from src/ui/adapters/** ---
  { filePath: 'src/ui/adapters/m9.ts', code: "import { localizeM9Text } from '../../app/localization'; import { m5CharacterName } from '../../app/m5App'; import { m5HistoryNewestFirst } from '../../app/m5History'; import { m6CharacterDisplayName } from '../../app/m6App'; import { localizeM6Text } from '../../app/m6Localization'; import { m7CharacterDisplayName } from '../../app/m7App'; import { localizeM7Text } from '../../app/m7Localization'; import { m8CharacterDisplayName } from '../../app/m8App'; import { localizeM8Text } from '../../app/m8Localization'; import { m9CharacterDisplayName } from '../../app/m9App'; import { localizeM9Text as l9 } from '../../app/m9Localization';", restricted: false },
  { filePath: 'src/ui/adapters/m9.ts', code: "import type { M9UiTextKey } from '../../app/m9Localization';", restricted: false },
  { filePath: 'src/ui/adapters/m9.ts', code: "import { x } from '../../app/m9View';", restricted: true },
  { filePath: 'src/ui/adapters/m9.ts', code: "import { x } from '../../app/main';", restricted: true },
  { filePath: 'src/ui/adapters/m9.ts', code: "import { x } from '../../app/diagnosticApp';", restricted: true },
  { filePath: 'src/ui/adapters/m9.ts', code: "import { x } from '../../app/m4Playtest';", restricted: true },
  { filePath: 'src/ui/adapters/m9.ts', code: "import { x } from '../../app/mapRenderer';", restricted: true },
  { filePath: 'src/ui/adapters/m9.ts', code: "import { x } from '../../app/m9Editor';", restricted: true },
  { filePath: 'src/ui/adapters/m9.ts', code: "import { x } from '../../app';", restricted: true },
  { filePath: 'src/ui/adapters/m9.ts', code: "import { x } from '../../app/';", restricted: true },
  { filePath: 'src/ui/adapters/m9.ts', code: "import { x } from '../../app/m9App/nested';", restricted: true },
  { filePath: 'src/ui/adapters/m9.ts', code: "import { x } from '../../simulation/core/m9Engine';", restricted: true },
  { filePath: 'src/ui/adapters/m9.ts', code: "import { x } from '../../../tools/x';", restricted: true },
  { filePath: 'src/ui/actions.ts', code: "import { createM9EngineClient } from '../workers/m9EngineClient'; import { openUiCatalog } from '../persistence/uiCatalog';", restricted: false },
  { filePath: 'src/ui/actions.ts', code: "import { x } from '../simulation/core/m9Engine';", restricted: true },
  { filePath: 'src/ui/actions.ts', code: "import { x } from '../app/m9App';", restricted: true },
  { filePath: 'src/ui/actions.ts', code: "import { x } from '../tests/ui/contract.test';", restricted: true },
  // --- D59/A15: non-adapter src/ui/** stays banned from every src/app module ---
  { filePath: 'src/ui/pages/home.tsx', code: "import { x } from '../../app/m9Localization';", restricted: true },
  { filePath: 'src/ui/shell.tsx', code: "import { x } from '../app/m9App';", restricted: true },
  // --- lower layers must not import src/ui/** (reverse NOT_UI) ---
  { filePath: 'src/simulation/core/x.ts', code: "import type { UiSnapshot } from '../../ui/model';", restricted: true },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "import type { UiSnapshot } from '../../ui/model';", restricted: true },
  { filePath: 'src/persistence/x.ts', code: "import { createUiStore } from '../ui/store';", restricted: true },
  { filePath: 'src/workers/uiReadQueries.ts', code: "import type { UiSnapshot } from '../ui/model';", restricted: true },
  { filePath: 'src/workers/m9EngineService.ts', code: "import type { UiStore } from '../ui/store';", restricted: true },
  { filePath: 'src/app/main.ts', code: "import { GameShell } from '../ui/shell';", restricted: true },
  { filePath: 'src/app/m9App.ts', code: "import { guardRoute } from '../ui/routes';", restricted: true },
  // --- retained existing imports and non-ui neighbours stay allowed in lower layers ---
  { filePath: 'src/app/main.ts', code: "import { createM9EngineClient } from '../workers/m9EngineClient';", restricted: false },
  { filePath: 'src/workers/uiReadQueries.ts', code: "import { z } from 'zod'; import { compareStableIds } from '../simulation/core/ids';", restricted: false },
  { filePath: 'src/simulation/core/x.ts', code: "import { compareStableIds } from './ids'; import { RngStreams } from './rng';", restricted: false },
];

const eslint = new ESLint({ overrideConfigFile: 'eslint.config.js', cwd: process.cwd() });

const M8_ARCHIVE_PUBLIC_IMPORT_NAMES = ['M8ArchiveError', 'm8PortableFileName'] as const;
const M8_ARCHIVE_PRIVATE_IMPORT_PROBES = ['validateM8ArchiveState', 'computeM8MigrationId'] as const;
// M9 design §2.5: C1 minimum public name tables plus the explicit lint helper m9PortableFileName (C6 export naming); the two sets are not claimed to be equal.
const M9_ARCHIVE_PUBLIC_IMPORT_NAMES = [
  'M9ArchiveError', 'M9ArchiveErrorCode', 'M9PortableArchive', 'M9PortableArchiveContents',
  'M9DurableHeaderV8', 'M9PortableHistoryV8', 'createM9PortableArchive', 'encodeM9PortableArchive',
  'decodeM9PortableArchive', 'parseM9PortableArchive', 'M9ArchiveValidationOptions', 'M9WorldUpgradedEvent',
  'm9PortableFileName',
  'migrateM8WorldToM9', 'migrateM8PortableWorldToM9', 'migrateM0ArchiveToM9', 'migrateM1ArchiveToM9',
  'migrateM2SourceToM9', 'migrateM3WorldToM9', 'migrateM4WorldToM9', 'migrateM5WorldToM9',
  'migrateM6WorldToM9', 'migrateM7WorldToM9', 'migrateM3PortableWorldToM9', 'migrateM4PortableWorldToM9',
  'migrateM5PortableWorldToM9', 'migrateM6PortableWorldToM9', 'migrateM7PortableWorldToM9',
  'MigrateM9Options', 'M9MigrationResult', 'M9MigrationConflictError',
] as const;
const M9_ARCHIVE_PRIVATE_IMPORT_PROBES = [
  'validateM9ArchiveState', 'createM9DurableHeaderV8', 'm9DurableHeaderChecksum',
  'computeM9MigrationId', 'computeM9SourceHistoryDigest', 'createM9ByteGuard',
] as const;
const M9_ARCHIVE_MODULE_SPECIFIERS = ['../persistence/m9Archive', '../persistence/m9Migration'] as const;
// Positive/negative examples for the M9 design §2.5 dynamic-code prohibition (core rules, not [v2/]).
const DYNAMIC_CODE_CASES: readonly { readonly filePath: string; readonly code: string; readonly ruleId: string | null }[] = [
  { filePath: 'src/modding/m9Package.ts', code: "const value = eval('1 + 1');", ruleId: 'no-eval' },
  { filePath: 'src/modding/m9ModResolution.ts', code: "const run = new Function('return 1');", ruleId: 'no-new-func' },
  { filePath: 'src/simulation/rules/evaluate.ts', code: "const value = eval('2 * 2');", ruleId: 'no-eval' },
  { filePath: 'src/simulation/rules/monthly.ts', code: "const run = new Function('return 2');", ruleId: 'no-new-func' },
  { filePath: 'tests/tools/lintRules.test.ts', code: "const value = eval('3 + 3');", ruleId: 'no-eval' },
  { filePath: 'tests/tools/lintRules.test.ts', code: "const run = new Function('return 3');", ruleId: 'no-new-func' },
  { filePath: 'tools/mutation-run.mts', code: "const value = eval('4 + 4');", ruleId: 'no-eval' },
  { filePath: 'tools/mutation-run.mts', code: "const run = new Function('return 4');", ruleId: 'no-new-func' },
  { filePath: 'src/modding/m9Package.ts', code: "const parsed = JSON.parse('{}');", ruleId: null },
  { filePath: 'src/simulation/rules/score.ts', code: 'const score = Math.floor(needProduct / 10_000);', ruleId: null },
  { filePath: 'tests/tools/lintRules.test.ts', code: 'const parsed = JSON.parse(\'{}\');', ruleId: null },
  { filePath: 'tools/mutation-run.mts', code: 'const value = Number(\'1\');', ruleId: null },
];
// Binding names that would make `import { <name> } from` a parse error instead of a lint decision.
const JS_RESERVED_BINDING_NAMES = new Set([
  'arguments', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
  'delete', 'do', 'else', 'enum', 'eval', 'export', 'extends', 'false', 'finally', 'for', 'function',
  'if', 'implements', 'import', 'in', 'instanceof', 'interface', 'let', 'new', 'null', 'package',
  'private', 'protected', 'public', 'return', 'static', 'super', 'switch', 'this', 'throw', 'true',
  'try', 'typeof', 'var', 'void', 'while', 'with', 'yield',
]);
// The generator mixes the two public names under test, two known-internal probes, and arbitrary
// valid identifiers, so the property reaches both the allow and the restrict branch across runs.
const m8ArchiveImportName = fc.oneof(
  fc.constantFrom(...M8_ARCHIVE_PUBLIC_IMPORT_NAMES),
  fc.constantFrom(...M8_ARCHIVE_PRIVATE_IMPORT_PROBES),
  fc.stringMatching(/^[A-Za-z_$][A-Za-z0-9_$]{3,15}$/).filter((name) => !JS_RESERVED_BINDING_NAMES.has(name)),
);
// The generator mixes M9 public/private names, both archive modules and arbitrary identifiers so
// the property reaches both the allow and the restrict branch across runs.
const m9ArchiveImportName = fc.oneof(
  fc.constantFrom(...M9_ARCHIVE_PUBLIC_IMPORT_NAMES),
  fc.constantFrom(...M9_ARCHIVE_PRIVATE_IMPORT_PROBES),
  fc.stringMatching(/^[A-Za-z_$][A-Za-z0-9_$]{3,15}$/).filter((name) => !JS_RESERVED_BINDING_NAMES.has(name)),
);
const m9ArchiveModuleSpecifier = fc.constantFrom(...M9_ARCHIVE_MODULE_SPECIFIERS);
// Identifiers used as eval() members / Function() arguments: any non-reserved identifier is valid.
const dynamicCodeIdentifier = fc.stringMatching(/^[A-Za-z_$][A-Za-z0-9_$]{2,12}$/)
  .filter((name) => !JS_RESERVED_BINDING_NAMES.has(name) && name !== 'undefined');
// Identifiers used by the M9 layer-allowlist properties; excludes contextual keywords that
// would turn a generated import/export into a parse error instead of a lint decision.
const LAYER_RULE_IDS = new Set(['no-restricted-imports', 'no-restricted-syntax']);
const PROPERTY_IDENTIFIER_EXCLUDED = new Set([...JS_RESERVED_BINDING_NAMES, 'as', 'async', 'from', 'get', 'of', 'set', 'type']);
const propertyIdentifier = fc.stringMatching(/^[A-Za-z_$][A-Za-z0-9_$]{2,14}$/)
  .filter((name) => !PROPERTY_IDENTIFIER_EXCLUDED.has(name) && name !== 'undefined');
const relativeUpPrefix = fc.constantFrom('../', '../../', '../../../');
const M9_MODDING_ALLOWED_SYMBOLS: Readonly<Record<'m9Types' | 'm9Content', readonly string[]>> = {
  m9Types: ['M9_ENGINE_VERSION', 'M9_MOD_ERROR_CODES', 'M9ModErrorCode'],
  m9Content: ['createM9ContentRegistry', 'M9_STANDARD_SCENARIO_ID'],
};
const rulesBannedM9Leaf = fc.oneof(
  fc.constantFrom('Engine', 'State', 'WorldCreation', 'Queries', 'Budget', 'Commands', 'Content', 'TypesX', 'Content2', 'Types.ts', 'Types/extra'),
  fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{1,10}$/).filter((suffix) => suffix !== 'Types'),
);
const moddingBannedM9Leaf = fc.oneof(
  fc.constantFrom('Engine', 'State', 'WorldCreation', 'Queries', 'Budget', 'Commands', 'TypesX', 'Content2', 'Types.ts', 'Content/extra'),
  fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{1,10}$/).filter((suffix) => suffix !== 'Types' && suffix !== 'Content'),
);
const moddingExemptLeaf = fc.constantFrom('m9Types', 'm9Content');
const moddingSymbol = fc.oneof(
  fc.constantFrom(...M9_MODDING_ALLOWED_SYMBOLS.m9Types, ...M9_MODDING_ALLOWED_SYMBOLS.m9Content),
  fc.constantFrom('M9_SCHEMA_VERSION', 'M9_CONTENT_HASH', 'M9_RULES_STATE', 'M9_STANDARD_SCENARIO_ID2', 'validateM9ModPackage'),
  propertyIdentifier,
);

function v2Messages(messages: readonly Linter.LintMessage[]): Linter.LintMessage[] {
  return messages.filter((message) => message.message.includes('[v2/'));
}

async function lintV2(filePath: string, code: string): Promise<Linter.LintMessage[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return v2Messages(result?.messages ?? []);
}

// Only layer-rule reports with the [v2/layer] code count as layer-boundary evidence; a parse or
// unrelated lint error must never pass as a layer decision.
async function lintLayer(filePath: string, code: string): Promise<Linter.LintMessage[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).filter(
    (message) =>
      message.ruleId !== null &&
      LAYER_RULE_IDS.has(message.ruleId) &&
      message.message.includes('[v2/layer]'),
  );
}

async function lintRuleIds(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).map((message) => message.ruleId ?? '');
}

describe('v2 layer-2 lint rules', () => {
  for (const { filePath, code, violated } of CASES) {
    it(`${violated ? 'rejects' : 'allows'} ${filePath}: ${code}`, async () => {
      const hits = await lintV2(filePath, code);
      if (violated) {
        expect(hits.length).toBeGreaterThan(0);
      } else {
        expect(hits.map((hit) => hit.message)).toEqual([]);
      }
    });
  }

  for (const { filePath, code, restricted } of M9_LAYER_RULING_CASES) {
    it(`M9 layer ruling ${restricted ? 'restricts' : 'allows'} ${filePath}: ${code}`, async () => {
      const hits = await lintLayer(filePath, code);
      if (restricted) {
        expect(hits.length, 'expected [v2/layer] from no-restricted-imports/no-restricted-syntax').toBeGreaterThan(0);
      } else {
        expect(hits.map((hit) => hit.message)).toEqual([]);
      }
    });
  }

  for (const { filePath, code, restricted } of UI_LAYER_CASES) {
    it(`M10 UI layer ${restricted ? 'restricts' : 'allows'} ${filePath}: ${code}`, async () => {
      const hits = await lintLayer(filePath, code);
      if (restricted) {
        expect(hits.length, 'expected [v2/layer] from no-restricted-imports').toBeGreaterThan(0);
      } else {
        expect(hits.map((hit) => hit.message)).toEqual([]);
      }
    });
  }

  it('covers .tsx files with JSX parsing, browser globals and tseslint rules', async () => {
    const source = "export function Sample(): unknown {\n  const node = document.createElement('div');\n  return <button type=\"button\">{node.tagName}</button>;\n}\n";
    const [result] = await eslint.lintText(source, { filePath: 'src/ui/parts/button.tsx' });
    expect(result?.messages ?? []).toEqual([]);
  });

  it('property: lower layers reject arbitrary src/ui subpaths and src/ui rejects arbitrary engine/app subpaths (fast-check)', { timeout: 60_000 }, async () => {
    const leaf = fc.stringMatching(/^[A-Za-z][A-Za-z0-9_]{1,16}$/);
    await fc.assert(
      fc.asyncProperty(leaf, async (name) => {
        const lower = await lintLayer('src/simulation/core/x.ts', `import type { T } from '../../ui/${name}';`);
        expect(lower.length, `expected lower layer import of ui/${name} to be restricted`).toBeGreaterThan(0);
        const ui = await lintLayer('src/ui/pages/home.tsx', `import { x } from '../../simulation/core/${name}';`);
        expect(ui.length, `expected ui import of simulation/core/${name} to be restricted`).toBeGreaterThan(0);
        const adapter = await lintLayer('src/ui/adapters/m9.ts', `import { x } from '../../simulation/core/${name}';`);
        expect(adapter.length, `expected adapter import of simulation/core/${name} to be restricted`).toBeGreaterThan(0);
      }),
      { seed: 20261226, numRuns: 20 },
    );
  });

  it('property: m8Archive imports allow only the documented public names (fast-check)', { timeout: 60_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(m8ArchiveImportName, async (name) => {
        const hits = await lintV2('src/workers/x.ts', `import { ${name} } from '../persistence/m8Archive';`);
        const restricted = hits.filter((hit) => hit.message.includes('[v2/archive-internals]'));
        if ((M8_ARCHIVE_PUBLIC_IMPORT_NAMES as readonly string[]).includes(name)) {
          expect(restricted, `expected '${name}' from m8Archive to be allowed`).toEqual([]);
        } else {
          expect(restricted.length, `expected '${name}' from m8Archive to be restricted`).toBeGreaterThan(0);
        }
      }),
      { seed: 20261222, numRuns: 60 },
    );
  });

  it('property: m9Archive/m9Migration imports allow only the documented public names (fast-check)', { timeout: 60_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(m9ArchiveModuleSpecifier, m9ArchiveImportName, async (moduleSpecifier, name) => {
        const hits = await lintV2('src/workers/m9EngineService.ts', `import { ${name} } from '${moduleSpecifier}';`);
        const restricted = hits.filter((hit) => hit.message.includes('[v2/archive-internals]'));
        if ((M9_ARCHIVE_PUBLIC_IMPORT_NAMES as readonly string[]).includes(name)) {
          expect(restricted, `expected '${name}' from ${moduleSpecifier} to be allowed`).toEqual([]);
        } else {
          expect(restricted.length, `expected '${name}' from ${moduleSpecifier} to be restricted`).toBeGreaterThan(0);
        }
      }),
      { seed: 20261225, numRuns: 80 },
    );
  });

  for (const { filePath, code, ruleId } of DYNAMIC_CODE_CASES) {
    it(`${ruleId === null ? 'allows clean code' : `reports ${ruleId}`} in ${filePath}: ${code}`, async () => {
      const ids = await lintRuleIds(filePath, code);
      if (ruleId === null) {
        expect(ids).not.toContain('no-eval');
        expect(ids).not.toContain('no-new-func');
      } else {
        expect(ids).toContain(ruleId);
      }
    });
  }

  it('property: no-eval and no-new-func reject dynamic code for arbitrary identifiers (fast-check)', { timeout: 60_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(dynamicCodeIdentifier, async (name) => {
        const evalIds = await lintRuleIds('src/modding/m9Package.ts', `const v = eval(${name});`);
        expect(evalIds).toContain('no-eval');
        const funcIds = await lintRuleIds('src/modding/m9Package.ts', `const f = new Function(${name});`);
        expect(funcIds).toContain('no-new-func');
      }),
      { seed: 20261225, numRuns: 30 },
    );
  });

  it('property: rules/** allows only explicit type-only core/m9Types imports across path depths (fast-check)', { timeout: 60_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(relativeUpPrefix, propertyIdentifier, async (prefix, name) => {
        const source = `${prefix}core/m9Types`;
        const typeOnly = await lintLayer('src/simulation/rules/evaluate.ts', `import type { ${name} } from '${source}';`);
        expect(typeOnly, `expected type-only '${name}' from ${source} to be allowed`).toEqual([]);
        const inlineType = await lintLayer('src/simulation/rules/evaluate.ts', `import { type ${name} } from '${source}';`);
        expect(inlineType, `expected inline type '${name}' from ${source} to be allowed`).toEqual([]);
        const typeReExport = await lintLayer('src/simulation/rules/evaluate.ts', `export type { ${name} } from '${source}';`);
        expect(typeReExport, `expected type re-export '${name}' from ${source} to be allowed`).toEqual([]);
        const runtime = await lintLayer('src/simulation/rules/evaluate.ts', `import { ${name} } from '${source}';`);
        expect(runtime.length, `expected runtime '${name}' from ${source} to be restricted`).toBeGreaterThan(0);
      }),
      { seed: 20261225, numRuns: 25 },
    );
  });

  it('property: other core/m9* modules stay banned in rules/** and modding/** (fast-check)', { timeout: 60_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(relativeUpPrefix, rulesBannedM9Leaf, propertyIdentifier, async (prefix, leaf, name) => {
        const rulesSource = `${prefix}core/m9${leaf}`;
        const rulesTypeOnly = await lintLayer('src/simulation/rules/evaluate.ts', `import type { ${name} } from '${rulesSource}';`);
        expect(rulesTypeOnly.length, `expected rules type-only from ${rulesSource} to be restricted`).toBeGreaterThan(0);
        const rulesRuntime = await lintLayer('src/simulation/rules/evaluate.ts', `import { ${name} } from '${rulesSource}';`);
        expect(rulesRuntime.length, `expected rules runtime from ${rulesSource} to be restricted`).toBeGreaterThan(0);
      }),
      { seed: 20261225, numRuns: 25 },
    );
    await fc.assert(
      fc.asyncProperty(relativeUpPrefix, moddingBannedM9Leaf, propertyIdentifier, async (prefix, leaf, name) => {
        const moddingSource = `${prefix}simulation/core/m9${leaf}`;
        const moddingRuntime = await lintLayer('src/modding/m9Package.ts', `import { ${name} } from '${moddingSource}';`);
        expect(moddingRuntime.length, `expected modding runtime from ${moddingSource} to be restricted`).toBeGreaterThan(0);
        const moddingTypeOnly = await lintLayer('src/modding/m9Package.ts', `import type { ${name} } from '${moddingSource}';`);
        expect(moddingTypeOnly.length, `expected modding type-only from ${moddingSource} to be restricted`).toBeGreaterThan(0);
      }),
      { seed: 20261225, numRuns: 25 },
    );
  });

  it('property: modding/** allows only the documented contract symbols from m9Types/m9Content (fast-check)', { timeout: 60_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(relativeUpPrefix, moddingExemptLeaf, moddingSymbol, propertyIdentifier, async (prefix, leaf, symbol, alias) => {
        const source = `${prefix}simulation/core/${leaf}`;
        const allowed = M9_MODDING_ALLOWED_SYMBOLS[leaf].includes(symbol);
        const named = await lintLayer('src/modding/m9Package.ts', `import { ${symbol} } from '${source}';`);
        const aliased = await lintLayer('src/modding/m9Package.ts', `import { ${symbol} as ${alias} } from '${source}';`);
        const reExported = await lintLayer('src/modding/m9Package.ts', `export { ${symbol} as ${alias} } from '${source}';`);
        const typeOnly = await lintLayer('src/modding/m9Package.ts', `import type { ${symbol} } from '${source}';`);
        if (allowed) {
          expect(named, `expected '${symbol}' from ${source} to be allowed`).toEqual([]);
          expect(aliased, `expected alias of '${symbol}' from ${source} to be allowed`).toEqual([]);
          expect(reExported, `expected re-export of '${symbol}' from ${source} to be allowed`).toEqual([]);
          expect(typeOnly, `expected type-only '${symbol}' from ${source} to be allowed`).toEqual([]);
        } else {
          expect(named.length, `expected '${symbol}' from ${source} to be restricted`).toBeGreaterThan(0);
          expect(aliased.length, `expected alias of '${symbol}' from ${source} to be restricted`).toBeGreaterThan(0);
          expect(reExported.length, `expected re-export of '${symbol}' from ${source} to be restricted`).toBeGreaterThan(0);
          expect(typeOnly.length, `expected type-only '${symbol}' from ${source} to be restricted`).toBeGreaterThan(0);
        }
      }),
      { seed: 20261225, numRuns: 30 },
    );
  });

  it('property: rules/** namespace/default/side-effect/export-*/dynamic-import bypasses stay restricted (fast-check)', { timeout: 60_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(relativeUpPrefix, propertyIdentifier, async (prefix, name) => {
        const source = `${prefix}core/m9Types`;
        const snippets = [
          `import * as ${name} from '${source}';`,
          `import ${name} from '${source}';`,
          `import '${source}';`,
          `export * from '${source}';`,
          `export { ${name} } from '${source}';`,
          `const ${name} = await import('${source}');`,
        ];
        for (const code of snippets) {
          const hits = await lintLayer('src/simulation/rules/evaluate.ts', code);
          expect(hits.length, `expected [v2/layer] for: ${code}`).toBeGreaterThan(0);
        }
      }),
      { seed: 20261225, numRuns: 20 },
    );
  });

  it('property: modding/** namespace/default/side-effect/export-*/dynamic-import bypasses stay restricted (fast-check)', { timeout: 60_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(relativeUpPrefix, moddingExemptLeaf, propertyIdentifier, async (prefix, leaf, name) => {
        const source = `${prefix}simulation/core/${leaf}`;
        const snippets = [
          `import * as ${name} from '${source}';`,
          `import ${name} from '${source}';`,
          `import '${source}';`,
          `export * from '${source}';`,
          `export {} from '${source}';`,
          `const ${name} = await import('${source}');`,
        ];
        for (const code of snippets) {
          const hits = await lintLayer('src/modding/m9Package.ts', code);
          expect(hits.length, `expected [v2/layer] for: ${code}`).toBeGreaterThan(0);
        }
      }),
      { seed: 20261225, numRuns: 20 },
    );
  });

  it('enables no-eval and no-new-func as errors for src, tests and tools', async () => {
    const severityOf = (entry: unknown): number => (Array.isArray(entry) ? Number(entry[0]) : Number(entry));
    for (const filePath of [
      'src/simulation/rules/evaluate.ts',
      'src/modding/m9Package.ts',
      'tests/tools/lintRules.test.ts',
      'tools/mutation-run.mts',
    ]) {
      const config = await eslint.calculateConfigForFile(filePath);
      const rules = config?.rules;
      expect(severityOf(rules?.['no-eval']), `${filePath} no-eval`).toBe(2);
      expect(severityOf(rules?.['no-new-func']), `${filePath} no-new-func`).toBe(2);
    }
  });

  it('reports zero [v2/ violations across the real repository (src, tools, tests)', async () => {
    const results = await eslint.lintFiles(['src', 'tools', 'tests']);
    expect(results.length).toBeGreaterThan(0);
    const hits = results.flatMap((result) =>
      v2Messages(result.messages).map((message) => `${result.filePath}:${message.line} ${message.message}`),
    );
    expect(hits).toEqual([]);
  });
});
