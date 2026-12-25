/** 文风：不用性别代词、箭头、英文和半角标点。 */
export function style(value: string): string[] {
  const text = value.replace(/\{\w+\}/g, '人');
  const out: string[] = [];
  if (/她|(?<![其吉])他(?![人乡日处年国])/u.test(text)) out.push('不要用「他」「她」，改用 {me}、{other}、「对方」或省去主语');
  if (/[→←·•—]{1}/u.test(text)) out.push('不要用箭头、圆点或破折号');
  if (/[A-Za-z]/.test(text)) out.push('不要夹英文');
  if (/[,.;:!?"']/.test(text)) out.push('标点要用全角');
  return out;
}
