import type { JSX } from 'preact';
import { IMAGE_KINDS, type ImageKindId } from './image-spec';
import { imageUrl } from './images';

/** 有图就显示，没有就什么也不显示。alt 写图里是什么；旁边的文字已经说清楚时留空。 */
export function Picture({ kind, id, alt = '' }: { kind: Exclude<ImageKindId, 'people'>; id: string; alt?: string }): JSX.Element | null {
  const url = imageUrl(kind, id);
  if (url === null) return null;
  const { width, height } = IMAGE_KINDS[kind];
  return <img class={width > height ? 'scene' : 'thumb'} src={url} alt={alt} width={width} height={height} loading="lazy" decoding="async" />;
}
