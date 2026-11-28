import { z } from 'zod';

export const RNG_ALGORITHM = 'splitmix64' as const;
export const RNG_VERSION = 1 as const;

const MASK_64 = (1n << 64n) - 1n;
const GOLDEN_GAMMA = 0x9e3779b97f4a7c15n;
const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const HEX_64 = /^[0-9a-f]{16}$/;

export const rngSnapshotSchema = z
  .object({
    algorithm: z.literal(RNG_ALGORITHM),
    version: z.literal(RNG_VERSION),
    seedUint64: z.string().regex(HEX_64),
    streams: z.record(z.string().min(1), z.string().regex(HEX_64)),
  })
  .strict();

export type RngSnapshot = z.infer<typeof rngSnapshotSchema>;

/** Reference SplitMix64 step. Exported so the algorithm can be pinned in tests. */
export function splitmix64Next(state: bigint): { state: bigint; value: bigint } {
  const nextState = (state + GOLDEN_GAMMA) & MASK_64;
  let value = nextState;
  value = ((value ^ (value >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK_64;
  value = ((value ^ (value >> 27n)) * 0x94d049bb133111ebn) & MASK_64;
  value = (value ^ (value >> 31n)) & MASK_64;
  return { state: nextState, value };
}

export function fnv1a64(text: string): bigint {
  let hash = FNV_OFFSET;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * FNV_PRIME) & MASK_64;
  }
  return hash;
}

export function seedTextToUint64(seed: string): bigint {
  return fnv1a64(seed);
}

function toHex64(value: bigint): string {
  return (value & MASK_64).toString(16).padStart(16, '0');
}

function fromHex64(value: string): bigint {
  if (!HEX_64.test(value)) {
    throw new Error(`Invalid 64-bit hex value: ${value}`);
  }
  return BigInt(`0x${value}`);
}

function streamSeed(seedUint64: bigint, streamName: string): bigint {
  return (seedUint64 ^ fnv1a64(streamName)) & MASK_64;
}

/**
 * A versioned, serializable RNG split into named subsystem streams. The stream
 * set is stored explicitly so future subsystems can be added without shifting
 * draws already consumed by existing streams.
 */
export class RngStreams {
  private readonly seedUint64: bigint;
  private readonly streams: Map<string, bigint>;

  private constructor(seedUint64: bigint, streams: Map<string, bigint>) {
    this.seedUint64 = seedUint64;
    this.streams = streams;
  }

  static fromSeed(seed: string, streamNames: readonly string[]): RngStreams {
    const seedUint64 = seedTextToUint64(seed);
    const streams = new Map<string, bigint>();
    for (const name of streamNames) {
      if (name.length === 0) throw new Error('RNG stream name must not be empty');
      streams.set(name, streamSeed(seedUint64, name));
    }
    return new RngStreams(seedUint64, streams);
  }

  static fromSnapshot(snapshot: RngSnapshot): RngStreams {
    const parsed = rngSnapshotSchema.parse(snapshot);
    const streams = new Map<string, bigint>();
    for (const [name, value] of Object.entries(parsed.streams)) {
      streams.set(name, fromHex64(value));
    }
    return new RngStreams(fromHex64(parsed.seedUint64), streams);
  }

  nextUint64(streamName: string): bigint {
    const state = this.streams.get(streamName);
    if (state === undefined) {
      this.streams.set(streamName, streamSeed(this.seedUint64, streamName));
    }
    const current = this.streams.get(streamName) as bigint;
    const next = splitmix64Next(current);
    this.streams.set(streamName, next.state);
    return next.value;
  }

  /** Uniform integer in [0, maxExclusive) using unbiased rejection sampling. */
  nextInt(streamName: string, maxExclusive: number): number {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 0 || maxExclusive > 2 ** 32) {
      throw new RangeError(`Invalid exclusive bound: ${String(maxExclusive)}`);
    }
    const limit = 2 ** 53;
    const cutoff = limit - (limit % maxExclusive);
    for (;;) {
      const candidate = Number(this.nextUint64(streamName) >> 11n);
      if (candidate < cutoff) return candidate % maxExclusive;
    }
  }

  /** Uniform float in [0, 1) with 53 bits of precision. */
  nextFloat(streamName: string): number {
    return Number(this.nextUint64(streamName) >> 11n) / 2 ** 53;
  }

  snapshot(): RngSnapshot {
    const streams: Record<string, string> = {};
    for (const name of [...this.streams.keys()].sort()) {
      streams[name] = toHex64(this.streams.get(name) as bigint);
    }
    return {
      algorithm: RNG_ALGORITHM,
      version: RNG_VERSION,
      seedUint64: toHex64(this.seedUint64),
      streams,
    };
  }
}
