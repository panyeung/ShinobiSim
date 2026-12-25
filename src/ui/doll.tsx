import type { JSX } from 'preact';
import { useId, useMemo } from 'preact/hooks';
import type { Person } from './model';
import { useWorld } from './parts';
import { ageOf } from '../engine/sim';
import { faceUrl } from './images';
import { IMAGE_KINDS } from './image-spec';
import { CANVAS, look } from './portrait';
import { ageText } from './text';

/** 一个人的样子：有画像用画像，没有则用木偶像。seen 与 exact 由页面按「角色所知」给出，看不到的伤与觉醒不会画出来。size 是宽度。 */
export function Portrait({ person, size, crop, seen, exact }: { person: Person; size: number; crop?: 'head'; seen: boolean; exact: boolean }): JSX.Element {
  const { world, content } = useWorld();
  const id = `doll${useId()}`;
  const { shapes, body, head, label } = useMemo(() => look(world, content, person, { seen, exact }), [world, content, person, seen, exact]);
  const face = faceUrl(world, person);
  if (face !== null) {
    const height = crop === 'head' ? size : (size * IMAGE_KINDS.people.height) / IMAGE_KINDS.people.width;
    return <img class={`doll face${crop === 'head' ? ' head' : ''}`} src={face} alt={`${person.name}的画像，${ageText(ageOf(world, person))}`} width={size} height={height} loading="lazy" decoding="async" />;
  }
  const side = 90 * head.scale;
  const view = crop === 'head' ? `${60 - side / 2} ${head.y - 47 * head.scale} ${side} ${side}` : `0 0 ${CANVAS.width} ${CANVAS.height}`;
  const inside = `url(#${id})`;
  return (
    <svg class={`doll${crop === 'head' ? ' head' : ''}`} role="img" aria-label={label} viewBox={view} width={size} height={crop === 'head' ? size : (size * CANVAS.height) / CANVAS.width}>
      <clipPath id={id}><path d={body} /></clipPath>
      {shapes.map(({ d, fill, stroke, width, dash, clip, at: [sx, sy, dx, dy] }, index) => {
        const path = <path d={d} transform={sx === 1 && sy === 1 && dx === 0 && dy === 0 ? undefined : `translate(${dx} ${dy}) scale(${sx} ${sy})`} fill={fill ?? 'none'} stroke={stroke} stroke-width={stroke === undefined ? undefined : width} stroke-dasharray={dash?.join(' ')} />;
        return clip ? <g key={index} clip-path={inside}>{path}</g> : path;
      })}
    </svg>
  );
}
