import type { Mood } from './audio-spec';
import type { Cue } from './cues';

/** content/audio/ 里实际有的文件。只记下网址，用到时才下载。 */
const FILES = import.meta.glob<string>('../../content/audio/{cues,music}/*.mp3', { eager: true, query: '?url', import: 'default' });
const URLS = new Map(Object.entries(FILES).map(([path, url]) => [path.split('/audio/')[1].replace(/\.mp3$/u, ''), url]));

export const cueUrl = (cue: Cue): string | null => URLS.get(`cues/${cue}`) ?? null;
export const musicUrl = (mood: Mood): string | null => URLS.get(`music/${mood}`) ?? null;
/** 有没有任何一首音乐。没有时设置页不提音乐。 */
export const HAS_MUSIC = [...URLS.keys()].some((path) => path.startsWith('music/'));
