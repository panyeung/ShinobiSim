import {
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  Raycaster,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import type { Camera, Material, Object3D } from 'three';

import { compareStableIds } from '../simulation/core/ids';
import type { M3MapProjection } from '../simulation/core/queries';

/**
 * Public entry API:
 *
 *   mountMapRenderer(host, projection, options?) -> MapRendererHandle | null
 *
 * The handle exposes `scene` plus `update(projection)`, `resize(width, height)`
 * and `dispose()`. `null` means the DOM app must keep its accessible fallback
 * because WebGL2 is unavailable. The renderer only reads the frozen
 * `M3MapProjection`; it never mutates simulation state. When `onSelect` is
 * supplied, one `pointerdown` listener raycasts the canvas and reports a
 * stable kind/id; the caller routes that through the query/command boundary.
 */
export interface MapRendererHandle {
  readonly scene: MapScene;
  update(projection: M3MapProjection): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

export type MapRendererUnavailableReason = 'WEBGL2_UNAVAILABLE';

/** A display-only pointer hit. The caller decides which query or command follows. */
export type MapSelectableKind = 'province' | 'settlement' | 'character';

export interface MapSelection {
  readonly kind: MapSelectableKind;
  readonly entityId: string;
}

export interface MapRendererOptions {
  /** Test seam; defaults to `host.ownerDocument.createElement('canvas')`. */
  readonly createCanvas?: () => HTMLCanvasElement;
  /** Test seam; defaults to a WebGL2 `WebGLRenderer`, or `null` when unavailable. */
  readonly createDevice?: (canvas: HTMLCanvasElement) => MapRenderDevice | null;
  readonly onUnavailable?: (reason: MapRendererUnavailableReason) => void;
  /** Receives a stable map hit, or `null` when a pointerdown misses every map entity. */
  readonly onSelect?: (selection: MapSelection | null) => void;
  readonly pixelRatio?: number;
}

/** Minimal device boundary so scene-graph tests need no WebGL context. */
export interface MapRenderDevice {
  setSize(width: number, height: number, updateStyle?: boolean): void;
  setPixelRatio?(value: number): void;
  render(scene: Scene, camera: Camera): void;
  /** `WebGLRenderer.forceContextLoss`; releases the GPU context deterministically. */
  forceContextLoss?(): void;
  dispose(): void;
}

export type MapEntityKind = 'province' | 'route' | 'settlement' | 'character';

export interface MapSceneEntity {
  readonly kind: MapEntityKind;
  readonly entityId: string;
  readonly object: Object3D;
}

/** Pure Three.js scene graph; no GPU or DOM resources. */
export interface MapScene {
  readonly root: Group;
  readonly entities: ReadonlyMap<string, MapSceneEntity>;
}

export function mapEntityKey(kind: MapEntityKind, entityId: string): string {
  return `${kind}:${entityId}`;
}

interface PlanarPoint {
  readonly x: number;
  readonly z: number;
}

const LAYER_NAMES: Record<MapEntityKind, string> = {
  province: 'provinces',
  route: 'routes',
  settlement: 'settlements',
  character: 'characters',
};

const PROVINCE_RADIUS = 7;
const SETTLEMENT_RADIUS = 1.55;
const CHARACTER_RADIUS = 2.55;
const VIEW_HALF_HEIGHT = 10.5;
const CONTENT_RADIUS = PROVINCE_RADIUS + CHARACTER_RADIUS + 0.35;
const ROUTE_Y = 0.035;

const NEUTRAL_PROVINCE_COLOR = 0x38424e;
const SETTLEMENT_COLOR = 0xd7c48c;
const CONTROLLED_CHARACTER_COLOR = 0xf2c14e;
const LIVING_CHARACTER_COLOR = 0x7fb3d5;
const DECEASED_CHARACTER_COLOR = 0x6c757d;

const sceneLayers = new WeakMap<MapScene, Record<MapEntityKind, Group>>();

function createLayers(root: Group): Record<MapEntityKind, Group> {
  const layers = {} as Record<MapEntityKind, Group>;
  for (const kind of Object.keys(LAYER_NAMES) as MapEntityKind[]) {
    const layer = new Group();
    layer.name = `m3-map-${LAYER_NAMES[kind]}`;
    root.add(layer);
    layers[kind] = layer;
  }
  return layers;
}

function layersOf(scene: MapScene): Record<MapEntityKind, Group> {
  const existing = sceneLayers.get(scene);
  if (existing) return existing;
  const created = createLayers(scene.root);
  sceneLayers.set(scene, created);
  return created;
}

/** FNV-1a over UTF-16 code units: stable across hosts and locales. */
function stableHash(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function controlColor(clanId: string | null): number {
  if (clanId === null) return NEUTRAL_PROVINCE_COLOR;
  const hue = (stableHash(clanId) % 360) / 360;
  return new Color().setHSL(hue, 0.55, 0.52).getHex();
}

function routeColor(durationMonths: number): number {
  const ratio = Math.min(Math.max(durationMonths, 0), 12) / 12;
  return new Color(0x3d5566).lerp(new Color(0x9dd3e8), ratio).getHex();
}

function populationScale(population: number): number {
  const bounded = Math.max(0, finitePopulation(population));
  return 0.7 + Math.min(1.4, Math.log10(bounded + 1) * 0.3);
}

function finitePopulation(population: number): number {
  return Number.isFinite(population) ? population : 1_000;
}

function normalizeDimension(value: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 1;
}

/**
 * Fits the orthographic frustum so the full map content radius stays visible.
 * The ground plane maps directly to screen X, so narrow/tall viewports must
 * grow the vertical half-height to keep the horizontal half-width at or above
 * `CONTENT_RADIUS`.
 */
function fitCamera(camera: OrthographicCamera, width: number, height: number): void {
  const aspect = width / height;
  const halfHeight = Math.max(VIEW_HALF_HEIGHT, CONTENT_RADIUS / aspect);
  camera.left = -halfHeight * aspect;
  camera.right = halfHeight * aspect;
  camera.top = halfHeight;
  camera.bottom = -halfHeight;
  camera.updateProjectionMatrix();
}

function provincePositions(provinces: M3MapProjection['provinces']): Map<string, PlanarPoint> {
  const ordered = [...provinces].sort((left, right) => compareStableIds(left.provinceId, right.provinceId));
  const points = new Map<string, PlanarPoint>();
  const count = ordered.length;
  if (count === 0) return points;
  const step = (Math.PI * 2) / count;
  ordered.forEach((province, index) => {
    const angle = -Math.PI / 2 + step * index;
    points.set(province.provinceId, {
      x: Math.cos(angle) * PROVINCE_RADIUS,
      z: Math.sin(angle) * PROVINCE_RADIUS,
    });
  });
  return points;
}

function orbitPositions<T>(
  items: readonly T[],
  provinceOf: (item: T) => string,
  idOf: (item: T) => string,
  provincePoint: (provinceId: string) => PlanarPoint | undefined,
  radius: number,
  baseAngle: number,
): Map<string, PlanarPoint> {
  const groups = new Map<string, string[]>();
  for (const item of items) {
    const provinceId = provinceOf(item);
    const ids = groups.get(provinceId) ?? [];
    ids.push(idOf(item));
    groups.set(provinceId, ids);
  }
  const positions = new Map<string, PlanarPoint>();
  for (const [provinceId, ids] of groups) {
    const origin = provincePoint(provinceId) ?? { x: 0, z: 0 };
    const ordered = [...ids].sort(compareStableIds);
    const step = (Math.PI * 2) / Math.max(ordered.length, 1);
    ordered.forEach((id, index) => {
      const angle = baseAngle + step * index;
      positions.set(id, {
        x: origin.x + Math.cos(angle) * radius,
        z: origin.z + Math.sin(angle) * radius,
      });
    });
  }
  return positions;
}

function labels(ids: readonly string[], prefix: string): Map<string, string> {
  const ordered = [...new Set(ids)].sort(compareStableIds);
  return new Map(ordered.map((id, index) => [id, `${prefix}${index + 1}`]));
}

/** Builds a fresh deterministic scene for one immutable map projection. */
export function buildMapScene(projection: M3MapProjection): MapScene {
  const root = new Group();
  root.name = 'm3-map-scene';
  const entities = new Map<string, MapSceneEntity>();
  const scene: MapScene = { root, entities };
  sceneLayers.set(scene, createLayers(root));
  updateMapScene(scene, projection);
  return scene;
}

/** Reconciles the existing scene with a newer projection, preserving stable object identity. */
export function updateMapScene(scene: MapScene, projection: M3MapProjection): void {
  const entities = scene.entities as Map<string, MapSceneEntity>;
  const layers = layersOf(scene);
  const points = provincePositions(projection.provinces);
  const provinceLabels = labels(projection.provinces.map(({ provinceId }) => provinceId), 'P');
  const settlementLabels = labels(projection.settlements.map(({ settlementId }) => settlementId), 'S');
  const settlementPoints = orbitPositions(
    projection.settlements,
    (settlement) => settlement.provinceId,
    (settlement) => settlement.settlementId,
    (provinceId) => points.get(provinceId),
    SETTLEMENT_RADIUS,
    -Math.PI / 4,
  );
  const characterPoints = orbitPositions(
    projection.characters,
    (character) => character.provinceId,
    (character) => character.characterId,
    (provinceId) => points.get(provinceId),
    CHARACTER_RADIUS,
    Math.PI / 4,
  );

  upsertEntities(
    entities,
    layers.province,
    'province',
    projection.provinces,
    ({ provinceId }) => provinceId,
    () => new Mesh(
      new CylinderGeometry(0.95, 0.95, 0.18, 32, 1, false),
      new MeshBasicMaterial({ color: NEUTRAL_PROVINCE_COLOR }),
    ),
    (object, province) => {
      const mesh = object as Mesh<CylinderGeometry, MeshBasicMaterial>;
      const point = points.get(province.provinceId) ?? { x: 0, z: 0 };
      mesh.position.set(point.x, 0.09, point.z);
      mesh.material.color.setHex(controlColor(province.controlledByClanId));
      mesh.userData = {
        kind: 'province',
        entityId: province.provinceId,
        label: provinceLabels.get(province.provinceId) ?? province.provinceId,
        displayKey: province.displayKey,
        controlledByClanId: province.controlledByClanId,
      };
    },
  );

  upsertEntities(
    entities,
    layers.route,
    'route',
    projection.routes,
    ({ edgeId }) => edgeId,
    (route) => {
      const group = new Group();
      const line = new Line(
        new BufferGeometry(),
        new LineBasicMaterial({ color: routeColor(route.durationMonths) }),
      );
      line.name = `${route.edgeId}:line`;
      const arrow = new Mesh(
        new ConeGeometry(0.16, 0.45, 6),
        new MeshBasicMaterial({ color: routeColor(route.durationMonths) }),
      );
      arrow.name = `${route.edgeId}:direction`;
      group.add(line, arrow);
      return group;
    },
    (object, route) => {
      const group = object as Group;
      const line = group.children[0] as Line<BufferGeometry, LineBasicMaterial>;
      const arrow = group.children[1] as Mesh<ConeGeometry, MeshBasicMaterial>;
      const from = points.get(route.fromProvinceId);
      const to = points.get(route.toProvinceId);
      group.userData = {
        kind: 'route',
        entityId: route.edgeId,
        fromProvinceId: route.fromProvinceId,
        toProvinceId: route.toProvinceId,
        durationMonths: route.durationMonths,
      };
      if (!from || !to) {
        group.visible = false;
        return;
      }
      group.visible = true;
      line.geometry.setFromPoints([
        new Vector3(from.x, ROUTE_Y, from.z),
        new Vector3(to.x, ROUTE_Y, to.z),
      ]);
      line.geometry.computeBoundingSphere();
      const color = routeColor(route.durationMonths);
      line.material.color.setHex(color);
      arrow.material.color.setHex(color);
      const deltaX = to.x - from.x;
      const deltaZ = to.z - from.z;
      const reach = Math.hypot(deltaX, deltaZ);
      arrow.visible = reach > 0;
      if (reach === 0) return;
      arrow.position.set(
        from.x + deltaX * 0.68,
        ROUTE_Y + 0.05,
        from.z + deltaZ * 0.68,
      );
      arrow.quaternion.setFromUnitVectors(
        new Vector3(0, 1, 0),
        new Vector3(deltaX, 0, deltaZ).normalize(),
      );
    },
  );

  upsertEntities(
    entities,
    layers.settlement,
    'settlement',
    projection.settlements,
    ({ settlementId }) => settlementId,
    () => new Mesh(
      new BoxGeometry(0.6, 0.6, 0.6),
      new MeshBasicMaterial({ color: SETTLEMENT_COLOR }),
    ),
    (object, settlement) => {
      const mesh = object as Mesh<BoxGeometry, MeshBasicMaterial>;
      const point = settlementPoints.get(settlement.settlementId) ?? { x: 0, z: 0 };
      mesh.position.set(point.x, 0.34, point.z);
      const scale = populationScale(settlement.population);
      mesh.scale.set(scale, scale, scale);
      mesh.material.color.setHex(SETTLEMENT_COLOR);
      mesh.userData = {
        kind: 'settlement',
        entityId: settlement.settlementId,
        label: settlementLabels.get(settlement.settlementId) ?? settlement.settlementId,
        provinceId: settlement.provinceId,
        population: settlement.population,
        authorityOfficeId: settlement.authorityOfficeId,
        officeHolderCharacterId: settlement.officeHolderCharacterId,
        stocks: settlement.stocks,
      };
    },
  );

  upsertEntities(
    entities,
    layers.character,
    'character',
    projection.characters,
    ({ characterId }) => characterId,
    () => new Mesh(
      new SphereGeometry(0.17, 12, 8),
      new MeshBasicMaterial({ color: LIVING_CHARACTER_COLOR }),
    ),
    (object, character) => {
      const mesh = object as Mesh<SphereGeometry, MeshBasicMaterial>;
      const point = characterPoints.get(character.characterId) ?? { x: 0, z: 0 };
      mesh.position.set(point.x, 0.62, point.z);
      const color = character.controlled
        ? CONTROLLED_CHARACTER_COLOR
        : character.status === 'deceased'
          ? DECEASED_CHARACTER_COLOR
          : character.clanId !== null
            ? controlColor(character.clanId)
            : LIVING_CHARACTER_COLOR;
      mesh.material.color.setHex(color);
      mesh.scale.setScalar(character.controlled ? 1.8 : character.status === 'deceased' ? 0.85 : 1);
      mesh.userData = {
        kind: 'character',
        entityId: character.characterId,
        provinceId: character.provinceId,
        status: character.status,
        controlled: character.controlled,
        clanId: character.clanId,
        displayNameKey: character.displayNameKey,
      };
    },
  );
}

function upsertEntities<T>(
  entities: Map<string, MapSceneEntity>,
  layer: Group,
  kind: MapEntityKind,
  items: readonly T[],
  idOf: (item: T) => string,
  create: (item: T) => Object3D,
  apply: (object: Object3D, item: T) => void,
): void {
  const seen = new Set<string>();
  for (const item of items) {
    const entityId = idOf(item);
    if (seen.has(entityId)) continue;
    seen.add(entityId);
    const key = mapEntityKey(kind, entityId);
    let record = entities.get(key);
    if (!record) {
      const object = create(item);
      object.name = `${kind}:${entityId}`;
      layer.add(object);
      record = { kind, entityId, object };
      entities.set(key, record);
    }
    apply(record.object, item);
  }
  for (const [key, record] of entities) {
    if (record.kind !== kind || seen.has(record.entityId)) continue;
    record.object.removeFromParent();
    disposeObject3D(record.object);
    entities.delete(key);
  }
}

function disposeObject3D(object: Object3D): void {
  object.traverse((child) => {
    const candidate = child as {
      geometry?: BufferGeometry;
      material?: Material | Material[];
    };
    candidate.geometry?.dispose();
    if (Array.isArray(candidate.material)) {
      for (const material of candidate.material) material.dispose();
    } else {
      candidate.material?.dispose();
    }
  });
}

/** Releases every geometry and material owned by the scene. Safe to call twice. */
export function disposeMapScene(scene: MapScene): void {
  const entities = scene.entities as Map<string, MapSceneEntity>;
  for (const record of entities.values()) {
    record.object.removeFromParent();
    disposeObject3D(record.object);
  }
  entities.clear();
  scene.root.clear();
  sceneLayers.delete(scene);
}

function defaultPixelRatio(): number {
  if (typeof window === 'undefined') return 1;
  return Math.min(window.devicePixelRatio || 1, 2);
}

function defaultCreateDevice(canvas: HTMLCanvasElement): MapRenderDevice | null {
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true, depth: true });
  if (!context) return null;
  try {
    return new WebGLRenderer({ canvas, context, antialias: true, alpha: true });
  } catch {
    context.getExtension('WEBGL_lose_context')?.loseContext();
    return null;
  }
}

function canvasFor(host: HTMLElement): HTMLCanvasElement | null {
  const documentRef = (host as { ownerDocument?: Document | null }).ownerDocument;
  return documentRef?.createElement('canvas') ?? null;
}

interface ResizeObserverLike {
  observe(target: Element): void;
  disconnect(): void;
}

/**
 * Mounts a display-only Three.js map canvas into `host`.
 *
 * @returns a handle, or `null` when no canvas/WebGL2 device is available so the
 *          surrounding accessible DOM remains the authoritative view.
 */
export function mountMapRenderer(
  host: HTMLElement,
  projection: M3MapProjection,
  options: MapRendererOptions = {},
): MapRendererHandle | null {
  const canvas = options.createCanvas ? options.createCanvas() : canvasFor(host);
  if (!canvas) return null;

  const createDevice = options.createDevice ?? defaultCreateDevice;
  let device: MapRenderDevice | null;
  try {
    device = createDevice(canvas);
  } catch {
    device = null;
  }
  if (!device) {
    options.onUnavailable?.('WEBGL2_UNAVAILABLE');
    return null;
  }

  let scene: MapScene | undefined;
  let threeScene: Scene | undefined;
  let observer: ResizeObserverLike | null = null;
  let selectListener: ((event: PointerEvent) => void) | null = null;
  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    const errors: unknown[] = [];
    const attempt = (operation: () => void): void => {
      try {
        operation();
      } catch (error) {
        errors.push(error);
      }
    };
    if (selectListener) attempt(() => canvas.removeEventListener('pointerdown', selectListener!));
    if (observer) attempt(() => observer!.disconnect());
    observer = null;
    if (scene && threeScene) {
      attempt(() => threeScene!.remove(scene!.root));
      attempt(() => disposeMapScene(scene!));
    }
    attempt(() => device.forceContextLoss?.());
    attempt(() => device.dispose());
    try {
      host.removeChild(canvas);
    } catch {
      // The host may already have detached the canvas.
    }
    canvas.width = 0;
    canvas.height = 0;
    if (errors.length > 0) throw errors[0];
  };

  let camera: OrthographicCamera;

  const render = (): void => {
    if (disposed || !threeScene) return;
    threeScene.updateMatrixWorld(true);
    device.render(threeScene, camera);
  };

  const resize = (width: number, height: number): void => {
    if (disposed) return;
    const safeWidth = normalizeDimension(width);
    const safeHeight = normalizeDimension(height);
    fitCamera(camera, safeWidth, safeHeight);
    device.setSize(safeWidth, safeHeight, true);
    render();
  };

  try {
    device.setPixelRatio?.(options.pixelRatio ?? defaultPixelRatio());
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.display = 'block';
    canvas.style.pointerEvents = options.onSelect ? 'auto' : 'none';
    host.appendChild(canvas);

    scene = buildMapScene(projection);
    threeScene = new Scene();
    threeScene.add(scene.root);
    camera = new OrthographicCamera();
    camera.position.set(0, 16, 12);
    camera.lookAt(0, 0, 0);
    camera.near = 0.1;
    camera.far = 100;
    camera.updateMatrixWorld();

    const raycaster = new Raycaster();
    const pointer = new Vector2();
    const onSelect = options.onSelect;
    selectListener = onSelect
      ? (event: PointerEvent): void => {
        if (disposed || !scene) return;
        const rect = canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const pickable: Object3D[] = [];
        for (const record of scene.entities.values()) {
          if (record.kind !== 'route') pickable.push(record.object);
        }
        const hit = raycaster.intersectObjects(pickable, false)[0];
        if (!hit) {
          onSelect(null);
          return;
        }
        const { kind, entityId } = hit.object.userData as { kind?: unknown; entityId?: unknown };
        if ((kind === 'province' || kind === 'settlement' || kind === 'character')
          && typeof entityId === 'string') {
          onSelect({ kind, entityId });
        } else {
          onSelect(null);
        }
      }
      : null;
    if (selectListener) canvas.addEventListener('pointerdown', selectListener);

    const ResizeObserverImpl = (globalThis as {
      ResizeObserver?: new (callback: () => void) => ResizeObserverLike;
    }).ResizeObserver;
    if (ResizeObserverImpl) {
      observer = new ResizeObserverImpl(() => resize(host.clientWidth, host.clientHeight));
      observer.observe(host);
    }

    resize(host.clientWidth, host.clientHeight);
  } catch (error) {
    try {
      dispose();
    } catch {
      // Preserve the mount error after attempting every cleanup operation.
    }
    throw error;
  }

  if (!scene) throw new Error('Map scene was not initialized');
  return {
    scene,
    update(next) {
      if (disposed) return;
      updateMapScene(scene!, next);
      render();
    },
    resize,
    dispose,
  };
}
