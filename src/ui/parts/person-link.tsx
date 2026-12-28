/**
 * PersonLink (design §6): shows the display name, never the raw character id;
 * missing names render 「未记录人物」 with an inline explanation; optional age
 * and location disambiguate duplicate names. Same-name disambiguation never
 * leaks a short id.
 */
import type { ComponentChildren, TargetedMouseEvent } from 'preact';

import { isValidCharacterId, routeHash } from '../routes';
import { cx } from './shared';

export interface PersonLinkProps {
  readonly characterId: string | null | undefined;
  readonly name?: string | null;
  readonly ageMonths?: number;
  readonly locationName?: string;
  readonly disambiguate?: boolean;
  readonly onSelect?: (characterId: string) => void;
  readonly href?: string;
  readonly class?: string;
}

export function PersonLink(props: PersonLinkProps): ComponentChildren {
  const trimmedName = typeof props.name === 'string' ? props.name.trim() : '';
  const missingName = trimmedName.length === 0 || trimmedName === '未记录人物';
  const displayName = missingName ? '未记录人物' : trimmedName;
  const validId = typeof props.characterId === 'string' && isValidCharacterId(props.characterId);
  const hash = validId
    ? (props.href ?? routeHash({ id: 'person', params: { characterId: props.characterId } }))
    : null;
  const ageYears = props.ageMonths !== undefined && Number.isFinite(props.ageMonths)
    ? Math.max(0, Math.floor(props.ageMonths / 12))
    : null;
  const location = typeof props.locationName === 'string' ? props.locationName.trim() : '';
  const metaParts: string[] = [];
  if (props.disambiguate === true) {
    if (ageYears !== null) metaParts.push(`${ageYears} 岁`);
    if (location.length > 0) metaParts.push(location);
  }

  const handleClick = (event: TargetedMouseEvent<HTMLAnchorElement>): void => {
    if (props.onSelect === undefined || props.characterId === null || props.characterId === undefined) return;
    event.preventDefault();
    props.onSelect(props.characterId);
  };

  return (
    <span class={cx('ui-person-link-wrap', props.class)}>
      {hash !== null ? (
        <a class="ui-person-link" href={hash} onClick={props.onSelect === undefined ? undefined : handleClick}>
          {displayName}
        </a>
      ) : (
        <span class="ui-person-link ui-person-link-plain">{displayName}</span>
      )}
      {metaParts.length > 0 ? <span class="ui-person-link-meta">（{metaParts.join(' · ')}）</span> : null}
      {missingName ? (
        <details class="ui-person-missing">
          <summary>说明</summary>
          <p>该人物记录缺少姓名，可能尚未命名或记录不完整。</p>
        </details>
      ) : null}
    </span>
  );
}
