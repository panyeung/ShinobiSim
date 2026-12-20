# M7 CPU profile conclusion (C13)

- Profile: `CPU.20261219.182200.93491.0.001.cpuprofile` sha256 `8f95c79570e1bbe52f2fc8420f691e8d4385a45774895185cc6da463fb26e149`
- Samples: 499 / total sampled 2822.58 ms
- Target: tools/m7-performance-baseline.ts (seed m7-campaign-1, 3 measured months, staged coverage fixture)
- Command: `node --cpu-prof --cpu-prof-dir <scratch>/cpu-prof --import tsx tools/m7-performance-baseline.ts --seeds m7-campaign-1 --months 3`

## Category self time

| Category | ms | % |
| --- | --- | --- |
| zod_schema_validation | 2029.5 | 71.9% |
| hash_canonical | 134.54 | 4.77% |
| structured_clone_gc | 76.3 | 2.7% |
| other | 582.24 | 20.63% |

## Top self-time functions

| Function | Self ms | % |
| --- | --- | --- |
| `(anonymous) schemas.js:1238` | 406.47 | 14.4% |
| `(anonymous)` | 324.69 | 11.5% |
| `finalizeIssue util.js:572` | 293.97 | 10.42% |
| `inst._zod.run schemas.js:96` | 275.09 | 9.75% |
| `runChecks schemas.js:33` | 246.48 | 8.73% |
| `inst._zod.parse schemas.js:1198` | 161.41 | 5.72% |
| `serialize hash.ts:0` | 134.54 | 4.77% |
| `handleCatchall schemas.js:950` | 115.27 | 4.08% |
| `joinValues util.js:23` | 81.24 | 2.88% |
| `(garbage collector)` | 67.52 | 2.39% |
| `(anonymous) en.js:58` | 50.8 | 1.8% |
| `inst._zod.parse schemas.js:855` | 44.55 | 1.58% |
| `inst._zod.parse schemas.js:2043` | 33.17 | 1.18% |
| `inst._zod.parse schemas.js:1264` | 31.49 | 1.12% |
| `inst._zod.parse schemas.js:158` | 28.47 | 1.01% |

## Conclusion

Zod schema validation dominates sampled self time (71.9% across zod schema runs, issue finalization and checks); hash canonical serialization is 4.77% and structuredClone/GC is 2.7%. No bounded optimization was applied in this card: the M7-C13 file scope forbids edits under src/**, the measured baseline vs M6 p50 already passes D33 (see m7-performance-baseline.json), and reducing per-month schema validation would require an engine/persistence-boundary decision registered by an architect card (evidence: m7-performance-baseline.json comparison).
