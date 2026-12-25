import { afterAll, expect, it, vi } from 'vitest';

vi.stubGlobal('Worker', class { addEventListener(): void {} postMessage(): void {} });
afterAll(() => vi.unstubAllGlobals());
const { getState, set } = await import('../../src/ui/store');

it('换页时没有带目标，就不留着上一页没有取走的目标', () => {
  set({ page: 'family', focus: 'clans:c3' });
  expect(getState().focus).toBe('clans:c3');
  set({ person: 1 });
  expect(getState().focus).toBe('clans:c3');
  set({ page: 'lore' });
  expect(getState().focus).toBeNull();
});
