import { describe, expect, it, vi } from 'vitest';
import type { Camera, Scene } from 'three';

import {
  mapEntityKey,
  mountMapRenderer,
  type MapRenderDevice,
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
  disposeCalls = 0;

  setSize(width: number, height: number, updateStyle?: boolean): void {
    this.sizes.push({ width, height, updateStyle });
  }

  setPixelRatio(value: number): void {
    this.pixelRatios.push(value);
  }

  render(scene: Scene, camera: Camera): void {
    this.renders.push({ scene, camera });
  }

  dispose(): void {
    this.disposeCalls += 1;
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

function createCanvas() {
  return {
    width: 0,
    height: 0,
    style: {},
    addEventListener: vi.fn(),
    setAttribute: vi.fn(),
    getContext: vi.fn(() => null),
  } as unknown as HTMLCanvasElement;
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

describe('mountMapRenderer', () => {
  it('returns null and reports WEBGL2_UNAVAILABLE without mounting DOM when WebGL2 is absent', () => {
    const host = createHost();
    const canvas = createCanvas();
    const onUnavailable = vi.fn();

    const handle = mountMapRenderer(host, projection, {
      createCanvas: () => canvas,
      onUnavailable,
    });

    expect(handle).toBeNull();
    expect(onUnavailable).toHaveBeenCalledWith('WEBGL2_UNAVAILABLE');
    expect(canvas.getContext).toHaveBeenCalledWith('webgl2', expect.any(Object));
    expect(host.appendChild).not.toHaveBeenCalled();
  });

  it('reports WEBGL2_UNAVAILABLE when the device factory throws', () => {
    const host = createHost();
    const canvas = createCanvas();
    const onUnavailable = vi.fn();

    const handle = mountMapRenderer(host, projection, {
      createCanvas: () => canvas,
      createDevice: () => {
        throw new Error('GPU driver exploded');
      },
      onUnavailable,
    });

    expect(handle).toBeNull();
    expect(onUnavailable).toHaveBeenCalledWith('WEBGL2_UNAVAILABLE');
    expect(host.appendChild).not.toHaveBeenCalled();
  });

  it('mounts a canvas, renders the initial projection and updates on demand', () => {
    const host = createHost();
    const canvas = createCanvas();
    const device = new FakeDevice();

    const handle = mountMapRenderer(host, projection, {
      createCanvas: () => canvas,
      createDevice: () => device,
      pixelRatio: 2,
    });

    expect(handle).not.toBeNull();
    expect(host.appendChild).toHaveBeenCalledWith(canvas);
    expect(handle!.scene.entities.size).toBe(
      projection.provinces.length
        + projection.routes.length
        + projection.settlements.length
        + projection.characters.length,
    );
    expect(device.pixelRatios).toEqual([2]);
    expect(device.sizes).toEqual([{ width: 640, height: 480, updateStyle: true }]);
    expect(device.renders.length).toBe(1);
    expect(canvas.addEventListener).not.toHaveBeenCalled();
    expect(canvas.setAttribute).toHaveBeenCalledWith('aria-hidden', 'true');

    handle!.update(updatedProjection());

    expect(device.renders.length).toBe(2);
    const provinceId = updatedProjection().provinces[0]!.provinceId;
    const province = handle!.scene.entities.get(mapEntityKey('province', provinceId));
    expect(province?.object.userData.controlledByClanId).toBe('shinobi-m3:clan-updated');
  });

  it('resizes through the device without changing entity identity', () => {
    const host = createHost();
    const canvas = createCanvas();
    const device = new FakeDevice();

    const handle = mountMapRenderer(host, projection, {
      createCanvas: () => canvas,
      createDevice: () => device,
    });
    const provinceId = projection.provinces[0]!.provinceId;
    const provinceBefore = handle!.scene.entities.get(mapEntityKey('province', provinceId))?.object;

    handle!.resize(800, 600);

    expect(device.sizes.at(-1)).toEqual({ width: 800, height: 600, updateStyle: true });
    expect(device.renders.length).toBe(2);
    expect(handle!.scene.entities.get(mapEntityKey('province', provinceId))?.object).toBe(provinceBefore);
  });

  it('disposes the scene, device and canvas once, and ignores later updates', () => {
    const host = createHost();
    const canvas = createCanvas();
    const device = new FakeDevice();
    const handle = mountMapRenderer(host, projection, {
      createCanvas: () => canvas,
      createDevice: () => device,
    });

    expect(handle).not.toBeNull();
    const rendersBeforeDispose = device.renders.length;
    handle!.dispose();

    expect(device.disposeCalls).toBe(1);
    expect(host.removeChild).toHaveBeenCalledWith(canvas);
    expect(handle!.scene.entities.size).toBe(0);

    handle!.update(updatedProjection());
    handle!.resize(1024, 768);
    handle!.dispose();

    expect(device.renders.length).toBe(rendersBeforeDispose);
    expect(device.disposeCalls).toBe(1);
    expect(host.removeChild).toHaveBeenCalledTimes(1);
  });

  it('does not mutate the frozen projection during mount or update', () => {
    const host = createHost();
    const canvas = createCanvas();
    const device = new FakeDevice();
    const before = JSON.stringify(projection);

    const handle = mountMapRenderer(host, projection, {
      createCanvas: () => canvas,
      createDevice: () => device,
    });
    handle!.update(updatedProjection());

    expect(JSON.stringify(projection)).toBe(before);
    expect(Object.isFrozen(projection)).toBe(true);
    handle!.dispose();
  });
});
