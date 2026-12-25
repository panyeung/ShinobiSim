import type { JSX } from 'preact';
import { useState } from 'preact/hooks';

const [W, H, LEFT, BOTTOM, TOP] = [320, 110, 34, 18, 10];

/** 单序列折线：悬停或方向键读数，附数据表。 */
export function LineChart({ title, values, months }: { title: string; values: readonly number[]; months: number }): JSX.Element {
  const [at, setAt] = useState<number | null>(null);
  const top = Math.max(10, Math.ceil(Math.max(...values) / 10) * 10);
  const x = (index: number): number => LEFT + (index / Math.max(1, values.length - 1)) * (W - LEFT - 12);
  const y = (value: number): number => TOP + (1 - value / top) * (H - TOP - BOTTOM);
  const step = Math.max(1, Math.floor(months / 24));
  const month = (index: number): number => (index === values.length - 1 ? months : index * step + 1);
  const index = at ?? values.length - 1;
  const pick = (event: PointerEvent): void => {
    const box = (event.currentTarget as SVGElement).getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * W;
    setAt(Math.min(values.length - 1, Math.max(0, Math.round(((px - LEFT) / (W - LEFT - 12)) * (values.length - 1)))));
  };
  return (
    <figure class="chart">
      <figcaption>{title}<output>第 {month(index)} 个月：{values[index]}</output></figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} tabindex={0} role="img" aria-label={`${title}，从 ${values[0]} 到 ${values.at(-1)!}`} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setAt(null)}
        onKeyDown={(event) => { if (event.key === 'ArrowLeft') setAt(Math.max(0, index - 1)); if (event.key === 'ArrowRight') setAt(Math.min(values.length - 1, index + 1)); }}>
        {[0, top / 2, top].map((value) => <g key={value}><line class="grid-line" x1={LEFT} x2={W - 12} y1={y(value)} y2={y(value)} /><text x={LEFT - 6} y={y(value) + 4} text-anchor="end">{value}</text></g>)}
        <polyline points={values.map((value, i) => `${x(i)},${y(value)}`).join(' ')} />
        {at !== null && <line class="cross" x1={x(index)} x2={x(index)} y1={TOP} y2={H - BOTTOM} />}
        <circle cx={x(index)} cy={y(values[index])} r="4" />
        <text x={LEFT} y={H - 3}>第 1 个月</text><text x={W - 12} y={H - 3} text-anchor="end">第 {months} 个月</text>
      </svg>
      <details><summary>数据</summary><div class="scroll"><table class="table"><thead><tr><th>月</th><th>{title}</th></tr></thead><tbody>{values.map((value, i) => <tr key={i}><td>{month(i)}</td><td>{value}</td></tr>)}</tbody></table></div></details>
    </figure>
  );
}
