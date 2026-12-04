# WP-M3-MAP-01 evidence — map renderer

Branch: `panyeung/m3-map-renderer`
Base commit: `1093911` (`m3: expose immutable map projection`)
Repair base: `027d16d` (`feat(map): add deterministic Three.js M3 map renderer`)
Status: review fixes F1–F6 implemented and green; independent source/test review passed. Real browser/WebGL2 validation remains open.
This repair changed only the four authorized path groups: `src/app/mapRenderer.ts`,
`tests/app/m3MapRenderer.test.ts`, `tests/unit/map/**` and `artifacts/m3/map/**`.

## Entry API

```ts
export interface MapSelection {
  readonly kind: 'province' | 'settlement' | 'character';
  readonly entityId: string;
}

export interface MapRendererOptions {
  readonly createCanvas?: () => HTMLCanvasElement;                 // test seam
  readonly createDevice?: (canvas: HTMLCanvasElement) => MapRenderDevice | null; // test seam
  readonly onUnavailable?: (reason: 'WEBGL2_UNAVAILABLE') => void;
  readonly onSelect?: (selection: MapSelection | null) => void;
  readonly pixelRatio?: number;
}

export function mountMapRenderer(
  host: HTMLElement,
  projection: M3MapProjection,
  options?: MapRendererOptions,
): MapRendererHandle | null;

export interface MapRendererHandle {
  readonly scene: MapScene;
  update(projection: M3MapProjection): void;
  resize(width: number, height: number): void;
  dispose(): void;
}
```

`null` means no canvas or no WebGL2 device was obtainable; the host then keeps its accessible
DOM view. When `onSelect` is supplied, the renderer installs one `pointerdown` listener and
raycasts provinces, settlements and characters. It returns only a stable `kind` plus
`entityId` (or `null` on a miss); routing that through the existing query/command boundary
belongs to `view.ts`. The renderer never writes world state and exposes no command path.

## Fixed review findings

### F1 — camera fit at narrow aspect ratios

`fitCamera` now requires the horizontal half-width to cover `CONTENT_RADIUS = 9.9`
(province ring 7 + character orbit 2.55 + marker margin 0.35):

```ts
const halfHeight = Math.max(VIEW_HALF_HEIGHT, CONTENT_RADIUS / aspect);
```

At `360x640` the old frustum half-width was `10.5 * 0.5625 = 5.90625`; it now reaches
`9.9`. A regression projects P3 and P7 province centres into NDC and requires
`|x| <= 1` and `|y| <= 1`. A fast-check property (seed `20261204`, 64 runs) generates
positive viewport widths/heights up to 4000, asserts `right >= 9.55`, `top >= 10.5`, and
`right ≈ top * aspect`. Red evidence before the fix: 360x640 gave `5.90625 < 9.55`; the
generated property failed at `[1, 2]` with `5.25 < 9.549999999`.

### F2 — explicit WebGL context release

`MapRenderDevice` gained optional `forceContextLoss()`. `dispose()` removes the pointer
listener, disconnects the observer, detaches and disposes the scene graph, then calls
`forceContextLoss()` before `device.dispose()`, removes the canvas and zeroes its size.
Disposal stays idempotent through the `disposed` guard. `WebGLRenderer.forceContextLoss()`
matches the optional method, so production uses Three's context-loss extension.
Red evidence before the fix: `forceContextLossCalls` was `0` where `1` was required; the
generated multi-handle property failed at `[1, 1]`. A fixed regression asserts the
`context-loss` → `dispose` call order and a one-context-loss-per-handle property covers
repeated disposal.

### F3 — real selection callback

The canvas listener raycasts against the live scene after `updateMatrixWorld(true)`.
Province discs, settlement boxes and character spheres report `{ kind, entityId }`;
empty space reports `null`; routes are not pickable. Tests dispatch real `pointerdown`
events at camera-projected entity centres, cover province/settlement/character hits plus a
miss, assert listener removal on dispose, and run a generated property over every province
index. Red evidence before the fix: no `pointerdown` listener was registered and the
callback was never invoked. The canvas is `pointer-events: none` without `onSelect` and
`pointer-events: auto` with it, so a display-only map does not swallow DOM pointer input.

### F4 — asserted visual semantics

- Deceased characters use a colour distinct from living characters and scale `0.85`;
  the controlled character scale is exactly `1.8`.
- Route colour changes with `durationMonths`; line endpoints equal the projected province
  centres; the arrowhead's `+Y` axis rotates to the from→to direction and sits at 68% of
  the segment.
- `P1..P8` and `S1..S6` labels map to sorted stable content IDs, not merely to a regex.

The report no longer claims route width encodes duration; only colour and the arrow encode
it.

### F5 — production branches covered

Tests now exercise the default `ownerDocument.createElement('canvas')` path, the host
`ResizeObserver` observe/callback/disconnect path, zero/negative/fractional/NaN/Infinity
resize normalization (`1x1`, integers, finite), and the `host.removeChild` throw path
during disposal.

## Determinism and lifecycle

- Province order, labels and orbits use `compareStableIds`; identical projections produce an
  identical scene signature.
- `updateMapScene` reconciles by stable key: surviving entities keep the same `Object3D`,
  geometry and material instances while control, population, status and positions update.
  Removed entities are detached and their GPU resources disposed.
- `disposeMapScene` disposes every geometry and material once, clears the entity map and
  root, and is idempotent.
- `mountMapRenderer` owns the canvas it creates, the bounded `ResizeObserver`, the Three.js
  scene, the selection listener and the device.

## Verification

| Command | Result |
|---|---|
| `npx vitest run tests/app/m3MapRenderer.test.ts tests/unit/map` | 2 files, 32 tests pass |
| `npx vitest run tests/app/m3MapRenderer.test.ts tests/unit/map/mapScene.test.ts` | 2 files, 33 tests pass after F6 mount-failure rollback |
| `npm test` | 40 files, 441 tests pass |
| `npx tsc --noEmit` | pass |
| `npx eslint src/app/mapRenderer.ts tests/app/m3MapRenderer.test.ts tests/unit/map` | pass |
| `npm run lint` | pass (whole repository) |
| `npm run build` | pass; `dist/assets/index-CrnPaQsj.js` 279,296 B (gzip 72,922 B) |

Generated fast-check coverage uses fixed seeds `20261203` (scene reconciliation) and
`20261204` (viewport fit, repeated disposal, province selection). Lifecycle and pointer
tests use `FakeDevice`/`FakeCanvas` because Node has no WebGL2 context.
F6 uses seed `20261206` to inject failures at pixel-ratio setup, canvas append, observer
registration, initial sizing and first render. Before the fix it failed at
`["pixelRatio"]` because the device was not disposed; after the fix all 33 map tests pass.

## Bundle impact

`artifacts/m3/map/bundle-impact.json` (produced by `node artifacts/m3/map/measure-bundle.mjs`):

- Isolated production library chunk for `src/app/mapRenderer.ts`, ES2022, esbuild-minified,
  Three.js tree-shaken: **669,091 bytes**, **147,894 bytes gzip** (Raycaster and pointer
  selection added 2,529 bytes / 767 bytes gzip over `027d16d`).
- The app does not import `mapRenderer.ts` yet; `dist/assets/index-CrnPaQsj.js` remains
  279,296 bytes, so this work package does not change the application bundle.
- Only named Three.js imports are used. `WebGLRenderer` pulls in much of Three's core, so
  the gzip cost is dominated by Three, not by renderer code.

## Limitations and residuals

- No real WebGL2/GPU, browser, DPR-change, context-loss-recovery, touch, mobile or
  cross-browser verification was performed. Node tests prove scene-graph, camera, selection
  and teardown logic through the fake device boundary only; they do not claim GPU support.
- The default `WebGLRenderer` registers its own `webglcontextlost`/`webglcontextrestored`/
  `webglcontextcreationerror` listeners and removes them in `dispose()`. The fake-device
  test proving "no pointer listener without `onSelect`" says nothing about that production
  listener set.
- WP-M3-UI-01 still decides whether to import the renderer statically or as a conditional
  dynamic chunk. The measured 147,894-byte gzip addition is the input to that decision.
- `ResizeObserver` drives host resizing; hosts without it keep the initial mount size plus
  explicit `resize()` calls. DPR changes are not re-applied after mount.
- `CHANGELOG.md` and the shared design/test-plan files are outside this task's writable
  paths and were not edited; the lead should record the accepted renderer API before UI-01.
