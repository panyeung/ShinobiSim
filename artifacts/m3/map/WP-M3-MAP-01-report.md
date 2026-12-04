# WP-M3-MAP-01 evidence — map renderer

Branch: `panyeung/m3-map-renderer`
Base commit: `1093911` (`m3: expose immutable map projection`)
Status: implementation complete, focused and full regression green; independent review is
still required and was not performed by this implementer.

## Entry API

```ts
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

`null` means no canvas or no WebGL2 device was obtainable. The host application then keeps
its accessible DOM view. `MapRendererOptions.createDevice` is the only test seam; production
uses `WebGLRenderer` with an explicit `webgl2` context. The renderer reads only the frozen
`M3MapProjection`; it installs no canvas event listeners, mutates no world state and exposes
no command path.

## What is rendered

Deterministic, content-driven scene graph keyed by stable IDs:

| Projection field | Scene object | Evidence in `userData` |
|---|---|---|
| `provinces` | Cylinder disc on a stable-ID-ordered ring | `entityId`, `label` (`P1`–`P8`), `displayKey`, `controlledByClanId` |
| `routes` | Directed line plus arrowhead child | `entityId`, `fromProvinceId`, `toProvinceId`, `durationMonths` |
| `settlements` | Box marker orbiting its province | `entityId`, `label` (`S1`–`S6`), `provinceId`, `population`, `authorityOfficeId`, `officeHolderCharacterId`, `stocks` |
| `characters` | Sphere marker orbiting its province | `entityId`, `provinceId`, `status`, `controlled`, `clanId`, `displayNameKey` |

- Province fill color is derived from `controlledByClanId` with a locale-independent FNV-1a
  hash; uncontrolled provinces share one neutral color.
- Route width/color intensity encodes `durationMonths`; the arrow child encodes direction.
- Settlement scale encodes population on a bounded log scale.
- The controlled character is enlarged and gold; deceased characters are muted and smaller.
- The canvas draws no text, carries `aria-hidden="true"`, and installs no event listeners.
  Approved abstract labels exist only as metadata; the DOM remains authoritative and
  accessible, and no geographic names are invented.

## Determinism and lifecycle

- Province order, labels, and orbits use `compareStableIds`; identical projections produce an
  identical scene signature.
- `updateMapScene` reconciles by stable key: surviving entities keep the same `Object3D`,
  geometry, and material instances while control, population, status, and positions update.
  Removed entities are detached and their GPU resources disposed.
- `disposeMapScene` disposes every geometry and material once, clears the entity map and root,
  and is idempotent.
- `mountMapRenderer` owns the canvas it creates, the bounded `ResizeObserver`, the Three.js
  scene, and the device. `dispose()` disconnects the observer, clears the graph, disposes the
  device, detaches the canvas, and makes later `update`/`resize` calls no-ops.

## Verification

| Command | Result |
|---|---|
| `npx vitest run tests/app/m3MapRenderer.test.ts tests/unit/map` | 2 files, 18 tests pass |
| `npm test` | 40 files, 427 tests pass |
| `npx tsc --noEmit` | pass |
| `npx eslint src/app/mapRenderer.ts tests/app/m3MapRenderer.test.ts tests/unit/map` | pass |
| `npm run build` | pass; `dist/assets/index-CrnPaQsj.js` 279.30 kB (gzip 73.59 kB) |

Tests include a generated fast-check property (seed 20261203, 32 runs) over generated clan
control, populations, and living/deceased statuses. It asserts rebuild determinism, stable
object identity across updates, and updated settlement metadata. Lifecycle tests use a fake
`MapRenderDevice` because a real WebGL2 context is unavailable in Node.

## Bundle impact

`artifacts/m3/map/bundle-impact.json` (produced by `node artifacts/m3/map/measure-bundle.mjs`):

- Isolated production library chunk for `src/app/mapRenderer.ts`, ES2022, esbuild-minified,
  Three.js tree-shaken: **666,562 bytes**, **147,127 bytes gzip**.
- The current app does not import `mapRenderer.ts`; `dist/assets/index-CrnPaQsj.js` remains
  279,296 bytes and the app bundle is unchanged by this work package. WP-M3-UI-01 wiring will
  add the renderer chunk to the app.
- Only named Three.js imports are used. `WebGLRenderer` pulls in much of Three's core, so the
  gzip cost is dominated by Three, not by renderer code.

## Limitations and residuals

- Browser WebGL2 smoke, real GPU rendering, anisotropy, DPR, context-loss recovery, and
  cross-browser behavior remain for later integration QA. Node tests prove scene-graph
  behavior through the fake device boundary only; they do not claim GPU support.
- The renderer deliberately emits no pointer/keyboard actions. Selection and any command flow
  belong to DOM controls owned by WP-M3-UI-01.
- Responsive sizing relies on `ResizeObserver`; hosts without it get the initial mount size
  and explicit `resize()` calls.
- Mobile, non-Chromium, screen-reader, and reduced-motion behavior were not exercised.
