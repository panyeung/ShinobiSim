# M7 CPU profile conclusion (C13)

- Profile: `CPU.20261219.101519.27029.0.001.cpuprofile` sha256 `ecc7ffc528991d1242b98e3aa7f17f7a29318d1d49b9b9144aa05970a6ad366a`
- Samples: 532 / total sampled 2946.67 ms
- Target: tools/m7-performance-baseline.ts (seed m7-campaign-1, 3 measured months, staged coverage fixture)
- Command: `node --cpu-prof --cpu-prof-dir <scratch>/cpu-prof --import <tsx loader> tools/m7-performance-baseline.ts --seeds m7-campaign-1 --months 3`

## Category self time

| Category | ms | % |
| --- | --- | --- |
| zod_schema_validation | 2139.56 | 72.61% |
| hash_canonical | 92.7 | 3.15% |
| structured_clone_gc | 103.03 | 3.5% |
| other | 611.38 | 20.75% |

## Top self-time functions

| Function | Self ms | % |
| --- | --- | --- |
| `(anonymous) schemas.js:1238` | 408.84 | 13.87% |
| `finalizeIssue util.js:572` | 345.27 | 11.72% |
| `runChecks schemas.js:33` | 307.02 | 10.42% |
| `(anonymous) :2` | 279.49 | 9.48% |
| `inst._zod.run schemas.js:96` | 268.9 | 9.13% |
| `inst._zod.parse schemas.js:1198` | 260.34 | 8.84% |
| `serialize hash.ts:0` | 92.7 | 3.15% |
| `(garbage collector) :-1` | 86.75 | 2.94% |
| `inst._zod.parse schemas.js:2043` | 72.55 | 2.46% |
| `handleCatchall schemas.js:950` | 67.39 | 2.29% |
| `joinValues util.js:23` | 54.56 | 1.85% |
| `(program) :-1` | 48.66 | 1.65% |
| `(anonymous) en.js:58` | 39.24 | 1.33% |
| `compileSourceTextModule utils:337` | 34.76 | 1.18% |
| `getTypeName en.js:52` | 26.82 | 0.91% |

## Conclusion

Zod schema validation dominates sampled self time (72.61% across zod schema runs, issue finalization and checks); hash canonical serialization is 3.15% and structuredClone/GC is 3.5%. No bounded optimization was applied in this card: the M7-C13 file scope forbids edits under src/**, the measured baseline vs M6 p50 already passes D33 (see m7-performance-baseline.json), and reducing per-month schema validation would require an engine/persistence-boundary decision registered by an architect card (evidence: m7-performance-baseline.json comparison).
