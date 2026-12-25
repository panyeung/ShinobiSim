import type { Province } from '../engine/content';

/** 地图的画框与省份可以落在哪里：四周留出圆圈与字的位置。 */
const BOX = { left: 100, right: 740, top: 75, bottom: 400, step: 10 } as const;
type Road = { a: string; b: string; months: number };
type Spot = Pick<Province, 'x' | 'y'>;
const APART = 92;
/** 省名与国名写在圆圈下面，上下要隔得比左右远。 */
const apart = (a: Spot, b: Spot): number => Math.hypot(a.x - b.x, (a.y - b.y) * 0.75);

/** 一点到一段路的距离。 */
function off(p: Spot, a: Spot, b: Spot): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/**
 * 由内容写成的省没有写画在哪里，这里替它找位置：离相通的省不远不近，路越长越远，不压住别的省，也不压在别的路上。
 * 自带的八省位置不变。同样的省与路，每次算出来的都一样。
 */
export function placed(provinces: readonly Province[], routes: readonly Road[]): readonly Province[] {
  const fixed = (item: Province): boolean => item.x !== 0 || item.y !== 0;
  if (provinces.every(fixed)) return provinces;
  const at = new Map<string, Spot>(provinces.filter(fixed).map((item) => [item.id, item]));
  for (const item of provinces) {
    if (at.has(item.id)) continue;
    const near = routes.flatMap((road) => (road.a === item.id ? [{ spot: at.get(road.b), months: road.months }] : road.b === item.id ? [{ spot: at.get(road.a), months: road.months }] : [])).filter((road) => road.spot !== undefined) as { spot: Spot; months: number }[];
    const roads = routes.flatMap((road) => { const [a, b] = [at.get(road.a), at.get(road.b)]; return a === undefined || b === undefined ? [] : [[a, b] as const]; });
    let best: { spot: Spot; cost: number } | undefined;
    for (let x: number = BOX.left; x <= BOX.right; x += BOX.step) for (let y: number = BOX.top; y <= BOX.bottom; y += BOX.step) {
      const spot = { x, y };
      const crowd = [...at.values()].reduce((sum, other) => sum + Math.max(0, APART - apart(other, spot)) * 40, 0);
      const covered = roads.reduce((sum, [a, b]) => sum + Math.max(0, 48 - off(spot, a, b)) * 4, 0);
      // 自己的路从别的省身上穿过，也难看清。
      const through = near.reduce((sum, road) => sum + [...at.values()].reduce((more, other) => more + (other === road.spot ? 0 : Math.max(0, 48 - off(other, spot, road.spot)) * 6), 0), 0);
      const stretch = near.reduce((sum, road) => sum + Math.abs(Math.hypot(road.spot.x - x, road.spot.y - y) - (80 + 30 * road.months)), 0);
      const cost = crowd + covered + through + stretch;
      if (best === undefined || cost < best.cost - 1e-6) best = { spot, cost };
    }
    at.set(item.id, best!.spot);
  }
  return provinces.map((item) => (fixed(item) ? item : { ...item, ...at.get(item.id)! }));
}
