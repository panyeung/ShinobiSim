import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Camera, OrthographicCamera, Scene, Vector3 } from 'three';

import {
  mapEntityKey,
  mountMapRenderer,
  type MapRenderDevice,
  type MapRendererHandle,
  type MapRendererOptions,
} from '../../src/app/mapRenderer';
import { projectM3Map } from '../../src/simulation/core/queries';
import type { M3MapProjection } from '../../src/simulation/core/queries';
import { createM3MapRegistry } from '../../src/simulation/core/registry';
import { createM3World } from '../../src/simulation/core/state';

const registry = createM3MapRegistry();
const projection = projectM3Map(createM3World({ seed: 'map-renderer-mount', registry }), registry);

class FakeDevice implements MapRenderDevice {
  readonly renders: Array<{ scene: Scene; camera: Camera }> = [];
  readonly sizes: Array<{ width: number; height: number; updateStyle: boolean | undefined }> = [];
  readonly pixelRatios: number[] = [];
  readonly lifecycle: string[] = [];
  disposeCalls = 0;
  forceContextLossCalls = 0;

  setSize(width: number, height: number, updateStyle?: boolean): void {
    this.sizes.push({ width, height, updateStyle });
  }

  setPixelRatio(value: number): void {
    this.pixelRatios.push(value);
  }

  render(scene: Scene, camera: Camera): void {
    this.renders.push({ scene, camera });
  }

  forceContextLoss(): void {
    this.forceContextLossCalls += 1;
    this.lifecycle.push('context-loss');
  }

  dispose(): void {
    this.disposeCalls += 1;
    this.lifecycle.push('dispose');
  }
}

class FakeCanvas {
  width = 0;
  height = 0;
  style: Record<string, string> = {};
  readonly listeners = new Map<string, Array<(event: Event) => void>>();

  readonly addEventListener = vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
    const entries = this.listeners.get(type) ?? [];
    if (typeof listener === 'function') entries.push(listener as (event: Event) => void);
    this.listeners.set(type, entries);
  });

  readonly removeEventListener = vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
    const entries = this.listeners.get(type) ?? [];
    this.listeners.set(type, entries.filter((entry) => entry !== listener));
  });

  readonly setAttribute = vi.fn();
  readonly getContext = vi.fn((_contextId: string, _attributes?: unknown) => null);

  readonly getBoundingClientRect = vi.fn(() => ({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 640,
    bottom: 480,
    width: 640,
    height: 480,
    toJSON: () => ({}),
  }) as DOMRect);

  dispatch(type: string, event: Event): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  asCanvas(): HTMLCanvasElement {
    return this as unknown as HTMLCanvasElement;
  }
}

class FakeResizeObserver {
  static readonly instances: FakeResizeObserver[] = [];
  readonly observed: Element[] = [];
  disconnectCalls = 0;

  constructor(private readonly callback: () => void) {
    FakeResizeObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.observed.push(target);
  }

  disconnect(): void {
    this.disconnectCalls += 1;
  }

  trigger(): void {
    this.callback();
  }
}

function createHost() {
  return {
    clientWidth: 640,
    clientHeight: 480,
    appendChild: vi.fn(),
    removeChild: vi.fn(),
  } as unknown as HTMLElement;
}

function mount(
  options: MapRendererOptions = {},
  host: HTMLElement = createHost(),
  canvas: FakeCanvas = new FakeCanvas(),
  device: FakeDevice = new FakeDevice(),
): { handle: MapRendererHandle; host: HTMLElement; canvas: FakeCanvas; device: FakeDevice } {
  const handle = mountMapRenderer(host, projection, {
    createCanvas: () => canvas.asCanvas(),
    createDevice: () => device,
    ...options,
  });
  if (!handle) throw new Error('Expected the map renderer to mount');
  return { handle, host, canvas, device };
}

function updatedProjection(): M3MapProjection {
  return {
    ...projection,
    revision: projection.revision + 1,
    provinces: projection.provinces.map((province, index) => index === 0
      ? { ...province, controlledByClanId: 'shinobi-m3:clan-updated' }
      : province),
  };
}

function cameraOf(device: FakeDevice): OrthographicCamera {
  return device.renders.at(-1)!.camera as OrthographicCamera;
}

function pointerFor(canvas: FakeCanvas, camera: Camera, world: Vector3): PointerEvent {
  const projected = world.clone().project(camera);
  const rect = canvas.getBoundingClientRect();
  return {
    clientX: rect.left + ((projected.x + 1) / 2) * rect.width,
    clientY: rect.top + ((1 - projected.y) / 2) * rect.height,
  } as PointerEvent;
}

afterEach(() => {
  FakeResizeObserver.instances.length = 0;
  vi.unstubAllGlobals();
});

describe('mountMapRenderer', () => {
  it('returns null and reports WEBGL2_UNAVAILABLE without mounting DOM when WebGL2 is absent', () => {
    const host = createHost();
    const canvas = new FakeCanvas();
    const onUnavailable = vi.fn();

    const handle = mountMapRenderer(host, projection, {
      createCanvas: () => canvas.asCanvas(),
      onUnavailable,
    });

    expect(handle).toBeNull();
    expect(onUnavailable).toHaveBeenCalledWith('WEBGL2_UNAVAILABLE');
    expect(canvas.getContext).toHaveBeenCalledWith('webgl2', expect.any(Object));
    expect(host.appendChild).not.toHaveBeenCalled();
  });

  it('reports WEBGL2_UNAVAILABLE when the device factory throws', () => {
    const host = createHost();
    const canvas = new FakeCanvas();
    const onUnavailable = vi.fn();

    const handle = mountMapRenderer(host, projection, {
      createCanvas: () => canvas.asCanvas(),
      createDevice: () => {
        throw new Error('GPU driver exploded');
      },
      onUnavailable,
    });

    expect(handle).toBeNull();
    expect(onUnavailable).toHaveBeenCalledWith('WEBGL2_UNAVAILABLE');
    expect(host.appendChild).not.toHaveBeenCalled();
  });

  it('rolls back canvas, observer and device when mounting fails after device creation', () => {
    fc.assert(fc.property(
      fc.constantFrom('pixelRatio', 'appendChild', 'observe', 'setSize', 'render'),
      (failurePoint) => {
        vi.stubGlobal('ResizeObserver', class extends FakeResizeObserver {
          override observe(target: Element): void {
            super.observe(target);
            if (failurePoint === 'observe') throw new Error('injected mount failure');
          }
        });
        const host = createHost();
        const canvas = new FakeCanvas();
        const device = new FakeDevice();
        const onSelect = vi.fn();
        vi.spyOn(device, 'setPixelRatio').mockImplementation(() => {
          if (failurePoint === 'pixelRatio') throw new Error('injected mount failure');
        });
        vi.spyOn(device, 'setSize').mockImplementation(() => {
          if (failurePoint === 'setSize') throw new Error('injected mount failure');
        });
        vi.spyOn(device, 'render').mockImplementation(() => {
          if (failurePoint === 'render') throw new Error('injected mount failure');
        });
        if (failurePoint === 'appendChild') {
          vi.mocked(host.appendChild).mockImplementation(() => {
            throw new Error('injected mount failure');
          });
        }

        expect(() => mountMapRenderer(host, projection, {
          createCanvas: () => canvas.asCanvas(),
          createDevice: () => device,
          onSelect,
        })).toThrow('injected mount failure');
        expect(device.forceContextLossCalls).toBe(1);
        expect(device.disposeCalls).toBe(1);
        expect(host.removeChild).toHaveBeenCalledWith(canvas.asCanvas());
        expect(canvas.width).toBe(0);
        expect(canvas.height).toBe(0);
        expect(canvas.listeners.get('pointerdown') ?? []).toHaveLength(0);
        for (const observer of FakeResizeObserver.instances) {
          expect(observer.disconnectCalls).toBe(1);
        }
      },
    ), {
      seed: 20261206,
      numRuns: 20,
      examples: [['pixelRatio'], ['appendChild'], ['observe'], ['setSize'], ['render']],
    });
  });

  it('mounts a canvas, renders the initial projection and updates on demand', () => {
    const { handle, host, canvas, device } = mount({ pixelRatio: 2 });

    expect(host.appendChild).toHaveBeenCalledWith(canvas.asCanvas());
    expect(handle.scene.entities.size).toBe(
      projection.provinces.length
        + projection.routes.length
        + projection.settlements.length
        + projection.characters.length,
    );
    expect(device.pixelRatios).toEqual([2]);
    expect(device.sizes).toEqual([{ width: 640, height: 480, updateStyle: true }]);
    expect(device.renders.length).toBe(1);
    expect(canvas.addEventListener.mock.calls.some(([type]) => type === 'pointerdown')).toBe(false);
    expect(canvas.setAttribute).toHaveBeenCalledWith('aria-hidden', 'true');
    expect(canvas.style.pointerEvents).toBe('none');

    handle.update(updatedProjection());

    expect(device.renders.length).toBe(2);
    const provinceId = updatedProjection().provinces[0]!.provinceId;
    const province = handle.scene.entities.get(mapEntityKey('province', provinceId));
    expect(province?.object.userData.controlledByClanId).toBe('shinobi-m3:clan-updated');
  });

  it('builds the default canvas from the host ownerDocument', () => {
    const host = createHost();
    const canvas = new FakeCanvas();
    const documentRef = { createElement: vi.fn(() => canvas.asCanvas()) };
    (host as unknown as { ownerDocument: unknown }).ownerDocument = documentRef;
    const device = new FakeDevice();

    const handle = mountMapRenderer(host, projection, { createDevice: () => device });

    expect(handle).not.toBeNull();
    expect(documentRef.createElement).toHaveBeenCalledWith('canvas');
    expect(host.appendChild).toHaveBeenCalledWith(canvas.asCanvas());
    handle!.dispose();
  });

  it('resizes through the device without changing entity identity', () => {
    const { handle, device } = mount();
    const provinceId = projection.provinces[0]!.provinceId;
    const provinceBefore = handle.scene.entities.get(mapEntityKey('province', provinceId))?.object;

    handle.resize(800, 600);

    expect(device.sizes.at(-1)).toEqual({ width: 800, height: 600, updateStyle: true });
    expect(device.renders.length).toBe(2);
    expect(handle.scene.entities.get(mapEntityKey('province', provinceId))?.object).toBe(provinceBefore);
  });

  it('keeps the whole map, including P3 and P7, inside a 360x640 viewport', () => {
    const { handle, device } = mount();
    handle.resize(360, 640);
    const camera = cameraOf(device);

    expect(camera.right).toBeGreaterThanOrEqual(9.9);
    expect(camera.left).toBeLessThanOrEqual(-9.9);
    for (const provinceIndex of [2, 6]) {
      const provinceId = projection.provinces[provinceIndex]!.provinceId;
      const object = handle.scene.entities.get(mapEntityKey('province', provinceId))!.object;
      const projected = object.position.clone().project(camera);
      expect(Math.abs(projected.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(projected.y)).toBeLessThanOrEqual(1);
    }
    handle.dispose();
  });

  it('fits the content width across generated viewport aspect ratios', () => {
    const { handle, device } = mount();
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 4_000 }),
        fc.integer({ min: 1, max: 4_000 }),
        (width, height) => {
          handle.resize(width, height);
          expect(device.sizes.at(-1)).toEqual({ width, height, updateStyle: true });
          const camera = cameraOf(device);
          expect(camera.right).toBeGreaterThanOrEqual(9.9 - 1e-9);
          expect(camera.left).toBeLessThanOrEqual(-9.9 + 1e-9);
          expect(camera.top).toBeGreaterThanOrEqual(10.5);
          expect(camera.right).toBeCloseTo(camera.top * (width / height), 8);
          for (const province of projection.provinces) {
            const object = handle.scene.entities.get(mapEntityKey('province', province.provinceId))!.object;
            const projected = object.position.clone().project(camera);
            expect(Math.abs(projected.x)).toBeLessThanOrEqual(1);
            expect(Math.abs(projected.y)).toBeLessThanOrEqual(1);
          }
        },
      ),
      { seed: 20261204, numRuns: 64 },
    );
    handle.dispose();
  });

  it('normalizes zero, negative, fractional and non-finite resize dimensions', () => {
    const { handle, device } = mount();
    const cases = [0, -5, 1.9, Number.NaN, Number.POSITIVE_INFINITY];

    for (const value of cases) {
      handle.resize(value, value);
      const size = device.sizes.at(-1)!;
      expect(Number.isInteger(size.width)).toBe(true);
      expect(Number.isInteger(size.height)).toBe(true);
      expect(size.width).toBeGreaterThanOrEqual(1);
      expect(size.height).toBeGreaterThanOrEqual(1);
    }
    expect(device.sizes.slice(-2)).toEqual([
      { width: 1, height: 1, updateStyle: true },
      { width: 1, height: 1, updateStyle: true },
    ]);
    handle.dispose();
  });

  it('observes the host through ResizeObserver, resizes on callback and disconnects', () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const { handle, host, device } = mount();
    const observer = FakeResizeObserver.instances.at(-1)!;

    expect(observer.observed).toEqual([host]);
    const rendersBefore = device.renders.length;
    (host as unknown as { clientWidth: number }).clientWidth = 400;
    (host as unknown as { clientHeight: number }).clientHeight = 300;
    observer.trigger();

    expect(device.sizes.at(-1)).toEqual({ width: 400, height: 300, updateStyle: true });
    expect(device.renders.length).toBe(rendersBefore + 1);

    handle.dispose();
    expect(observer.disconnectCalls).toBe(1);
  });

  it('calls forceContextLoss before device disposal and only once', () => {
    const { handle, host, canvas, device } = mount();

    handle.dispose();

    expect(device.forceContextLossCalls).toBe(1);
    expect(device.disposeCalls).toBe(1);
    expect(device.lifecycle).toEqual(['context-loss', 'dispose']);
    expect(host.removeChild).toHaveBeenCalledWith(canvas.asCanvas());

    handle.dispose();
    expect(device.forceContextLossCalls).toBe(1);
    expect(device.disposeCalls).toBe(1);
  });

  it('forces exactly one context loss per handle across repeated disposal', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 4 }),
        fc.integer({ min: 1, max: 6 }),
        (handleCount, disposeAttempts) => {
          const mounts = Array.from({ length: handleCount }, () => mount());
          for (const { handle } of mounts) {
            for (let attempt = 0; attempt < disposeAttempts; attempt += 1) handle.dispose();
          }
          expect(mounts.reduce((sum, entry) => sum + entry.device.forceContextLossCalls, 0)).toBe(handleCount);
          expect(mounts.reduce((sum, entry) => sum + entry.device.disposeCalls, 0)).toBe(handleCount);
        },
      ),
      { seed: 20261204, numRuns: 16 },
    );
  });

  it('survives a host that already detached the canvas during disposal', () => {
    const { handle, host, device } = mount();
    (host.removeChild as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error('node is not a child');
    });

    expect(() => handle.dispose()).not.toThrow();
    expect(device.forceContextLossCalls).toBe(1);
    expect(device.disposeCalls).toBe(1);
  });

  it('disposes the scene, device and canvas once, and ignores later updates', () => {
    const { handle, host, canvas, device } = mount();

    const rendersBeforeDispose = device.renders.length;
    handle.dispose();

    expect(device.disposeCalls).toBe(1);
    expect(host.removeChild).toHaveBeenCalledWith(canvas.asCanvas());
    expect(handle.scene.entities.size).toBe(0);

    handle.update(updatedProjection());
    handle.resize(1024, 768);
    handle.dispose();

    expect(device.renders.length).toBe(rendersBeforeDispose);
    expect(device.disposeCalls).toBe(1);
    expect(host.removeChild).toHaveBeenCalledTimes(1);
  });

  it('does not mutate the frozen projection during mount or update', () => {
    const before = JSON.stringify(projection);
    const { handle } = mount();

    handle.update(updatedProjection());

    expect(JSON.stringify(projection)).toBe(before);
    expect(Object.isFrozen(projection)).toBe(true);
    handle.dispose();
  });
});

describe('map selection callback', () => {
  it('reports a province hit through a real pointer raycast and removes the listener on dispose', () => {
    const onSelect = vi.fn();
    const { handle, canvas, device } = mount({ onSelect });
    const pointerCall = canvas.addEventListener.mock.calls.find(([type]) => type === 'pointerdown');
    expect(pointerCall).toBeDefined();
    expect(canvas.style.pointerEvents).toBe('auto');
    const listener = pointerCall![1];

    const province = projection.provinces[0]!;
    const object = handle.scene.entities.get(mapEntityKey('province', province.provinceId))!.object;
    canvas.dispatch('pointerdown', pointerFor(canvas, cameraOf(device), object.position));

    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'province', entityId: province.provinceId });

    handle.dispose();
    expect(canvas.removeEventListener).toHaveBeenCalledWith('pointerdown', listener);
    expect(canvas.listeners.get('pointerdown') ?? []).toHaveLength(0);
  });

  it('selects settlements and characters, and reports null on a miss', () => {
    const onSelect = vi.fn();
    const { handle, canvas, device } = mount({ onSelect });
    const camera = cameraOf(device);

    const settlement = projection.settlements[0]!;
    const settlementObject = handle.scene.entities.get(mapEntityKey('settlement', settlement.settlementId))!.object;
    canvas.dispatch('pointerdown', pointerFor(canvas, camera, settlementObject.position));
    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'settlement', entityId: settlement.settlementId });

    const character = projection.characters[0]!;
    const characterObject = handle.scene.entities.get(mapEntityKey('character', character.characterId))!.object;
    canvas.dispatch('pointerdown', pointerFor(canvas, camera, characterObject.position));
    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'character', entityId: character.characterId });

    canvas.dispatch('pointerdown', { clientX: 1, clientY: 1 } as PointerEvent);
    expect(onSelect).toHaveBeenLastCalledWith(null);

    handle.dispose();
  });

  it('selects every generated province index deterministically', () => {
    const onSelect = vi.fn();
    const { handle, canvas, device } = mount({ onSelect });
    const camera = cameraOf(device);

    fc.assert(
      fc.property(fc.integer({ min: 0, max: projection.provinces.length - 1 }), (index) => {
        onSelect.mockClear();
        const province = projection.provinces[index]!;
        const object = handle.scene.entities.get(mapEntityKey('province', province.provinceId))!.object;
        canvas.dispatch('pointerdown', pointerFor(canvas, camera, object.position));
        expect(onSelect).toHaveBeenLastCalledWith({ kind: 'province', entityId: province.provinceId });
      }),
      { seed: 20261204, numRuns: 16 },
    );

    handle.dispose();
  });
});
