/** 由内容新添的几类东西。单放着，界面打开世界时用到它，不必带上校验格式的库。 */

/** 定义的种类、目录名与说法对照。 */
export const ADD_KINDS = { techniques: { type: 'technique', label: '招式' }, creatures: { type: 'creature', label: '异兽' }, sites: { type: 'site', label: '秘境' }, institutions: { type: 'institution', label: '制度' }, knowledge: { type: 'knowledge', label: '学问' }, places: { type: 'place', label: '地方' }, clans: { type: 'clan', label: '家族' }, pacts: { type: 'pact', label: '契约' }, paths: { type: 'path', label: '觉醒之路' } } as const;
/** 合在一起的说法。 */
export const ADD_NAMES = '招式、异兽、秘境、制度、学问、地方、家族、契约与觉醒之路';
export type AddKind = keyof typeof ADD_KINDS;
export const ADD_IDS = Object.keys(ADD_KINDS) as AddKind[];
export const addKindOf = (type: string): AddKind | undefined => ADD_IDS.find((kind) => ADD_KINDS[kind].type === type);
