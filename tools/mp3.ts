import type { Mp3 } from '../src/ui/audio-spec';

/** 只读 MP3 的帧头，算出长度、采样率和平均比特率。不解码。 */
const KBPS = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
} as const;
const RATES = [44100, 48000, 32000];

interface Frame { bytes: number; samples: number; rate: number; side: number }
function frameAt(data: Uint8Array, at: number): Frame | null {
  if (at + 4 > data.length || data[at] !== 0xff || (data[at + 1] & 0xe0) !== 0xe0) return null;
  const version = (data[at + 1] >> 3) & 3; // 3 是 MPEG 1，2 是 MPEG 2，0 是 MPEG 2.5
  const [bitrate, rate] = [data[at + 2] >> 4, (data[at + 2] >> 2) & 3];
  if (version === 1 || ((data[at + 1] >> 1) & 3) !== 1 || bitrate === 0 || bitrate === 15 || rate === 3) return null;
  const first = version === 3;
  const hertz = RATES[rate] / (first ? 1 : version === 2 ? 2 : 4);
  const mono = data[at + 3] >> 6 === 3;
  const bytes = Math.floor(((first ? 144_000 : 72_000) * KBPS[first ? 1 : 2][bitrate]) / hertz) + ((data[at + 2] >> 1) & 1);
  return { bytes, samples: first ? 1152 : 576, rate: hertz, side: first ? (mono ? 17 : 32) : mono ? 9 : 17 };
}
const word = (data: Uint8Array, at: number, length: number): string => String.fromCharCode(...data.subarray(at, at + length));

/** 不是 MP3 时返回 null。 */
export function readMp3(data: Uint8Array): Mp3 | null {
  let at = 0;
  // 开头的标签里可能有封面图，整段跳过。
  while (word(data, at, 3) === 'ID3' && at + 10 <= data.length) at += 10 + ((data[at + 6] & 127) << 21) + ((data[at + 7] & 127) << 14) + ((data[at + 8] & 127) << 7) + (data[at + 9] & 127) + ((data[at + 5] & 16) === 0 ? 0 : 10);
  // 两帧首尾相接才算数，免得把别的数据认成帧头。
  const solid = (from: number): Frame | null => {
    const frame = frameAt(data, from);
    if (frame === null) return null;
    const next = frameAt(data, from + frame.bytes);
    return next !== null && next.rate === frame.rate ? frame : null;
  };
  const seek = (from: number): number => {
    for (let index = from; index < data.length - 4; index += 1) if (solid(index) !== null) return index;
    return -1;
  };
  at = seek(at);
  if (at < 0) return null;
  const { rate, side } = frameAt(data, at)!;
  // 编码器写的说明帧没有声音。
  const info = ['Xing', 'Info'].includes(word(data, at + 4 + side, 4)) || word(data, at + 36, 4) === 'VBRI';
  // 说明帧里写着总共几帧；实际少了一截，就是没有下载完整。
  const flags = at + 8 + side;
  const told = info && flags + 8 <= data.length && word(data, at + 36, 4) !== 'VBRI' && (data[flags + 3] & 1) === 1 ? new DataView(data.buffer, data.byteOffset).getUint32(flags + 4) : 0;
  if (info) at += frameAt(data, at)!.bytes;
  let samples = 0;
  let frames = 0;
  let bytes = 0;
  let damaged = false;
  while (at >= 0) {
    const frame = frameAt(data, at);
    if (frame !== null) {
      samples += frame.samples;
      frames += 1;
      bytes += frame.bytes;
      at += frame.bytes;
    } else {
      // 结尾的标签和补白后面不会再有声音。
      at = at >= data.length ? -1 : seek(at);
      if (at >= 0) damaged = true;
    }
  }
  if (samples === 0) return null;
  if (frames < told * 0.98) damaged = true;
  const seconds = samples / rate;
  return { seconds, rate, kbps: Math.round((bytes * 8) / seconds / 1000), damaged };
}

/** 从开头几个字节认出别的格式。 */
export function otherFormat(data: Uint8Array): string | null {
  const head = word(data, 0, 4);
  return head === 'RIFF' ? 'wav' : head === 'OggS' ? 'ogg' : head === 'fLaC' ? 'flac' : word(data, 4, 4) === 'ftyp' ? 'm4a' : null;
}
