# M0 dependency baseline

Checked from installed package metadata on 2026-11-28. All dependencies are
permissive and compatible with static, local-first hosting. Versions are pinned
by `package-lock.json`.

| Package | Version | License | Purpose / fit |
|---|---|---|---|
| `@noble/hashes` | 2.4.0 | MIT | Audited SHA-256 in browser and Node; canonical state hashing |
| `zod` | 4.6.7 | MIT | Runtime validation at command, archive and worker boundaries |
| `vite` | 8.4.0 | MIT | TypeScript build, dev server and worker bundling |
| `vitest` | 5.1.2 | MIT | Unit and integration tests |
| `typescript` | 5.9.3 | Apache-2.0 | Strict type checking |
| `eslint` | 10.16.0 | MIT | Flat-config lint gate |
| `typescript-eslint` | 8.74.0 | MIT | Type-aware lint rules |
| `@eslint/js` | 10.0.1 | MIT | Base recommended rules |
| `fake-indexeddb` | 6.2.8 | Apache-2.0 | Deterministic IndexedDB tests in Node |
| `playwright-core` | 1.65.1 | Apache-2.0 | Browser smoke against the installed Chrome/Edge; no browser download |
| `tsx` | 4.23.15 | MIT | Runs the TypeScript headless smoke script |
| `@types/node` | 26.6.11 | MIT | Node typings for tools and tests |

## Why custom core code

The command/query envelope, revision checks, canonical hashing and RNG stream
rules are the product contract. Reusing a state library would hide ordering and
serialization details that determinism depends on, so those pieces are small and
custom. IndexedDB uses the platform API directly; Dexie is deferred until a
query need justifies it.

Rejected for M0: React (no UI complexity yet), Zustand (state is owned by the
worker), Playwright full package (downloads browsers), and any network, LLM or
cloud dependency (outside local-first scope).

## M2 property-test candidate (reviewed 2026-11-29)

`fast-check` 4.11.0 is an MIT-licensed JavaScript/TypeScript property-testing
library. Its official documentation describes generated inputs and shrinking
failing cases; its package metadata supports Node 12.17+, so it fits this
repository's Node 22.12+ test environment. The candidate is a development-only
dependency for bounded graph and invariant properties. Keep named example tests
for exact mechanics and deterministic seeds; property cases supplement them.
When imported only by tests, it does not enter the browser bundle. That bundling
claim depends on keeping all imports out of production source.

Approved by the director on 2026-11-29 and installed as a dev dependency for M2
property tests. No runtime or paid service is included. Sources: [fast-check package metadata](https://github.com/dubzzz/fast-check/blob/main/packages/fast-check/package.json),
[MIT license](https://github.com/dubzzz/fast-check/blob/main/LICENSE), and
[property-testing introduction](https://fast-check.dev/docs/introduction/).

## M3 map renderer research (not installed)

The director selected Three.js for the web map. The official installation guide
recommends the npm package with a build tool and explicitly documents Vite; this
fits the existing local Vite build without a CDN or new UI framework. As checked
on 2026-12-01, npm lists `three` 0.187.0 as MIT. TypeScript declarations are
published separately as `@types/three`; npm lists 0.187.0 as MIT. Pin both versions and verify production bundle size and WebGL2 support in production Chromium when the isolated map implementation task is ready. Neither package
is installed by this research step. Sources: [Three.js installation guide](https://threejs.org/manual/pages/installation.html),
[three package metadata](https://www.npmjs.com/package/three),
[@types/three package metadata](https://www.npmjs.com/package/@types/three).
