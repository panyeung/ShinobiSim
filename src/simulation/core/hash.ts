import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

export const HASH_VERSION = 'canonical-json-sha256-v1' as const;

/**
 * Deterministic JSON serialization used for state hashes, fingerprints and
 * checksums. Object keys are sorted by UTF-16 code units, array order is
 * preserved, and non-JSON values are rejected rather than silently dropped.
 */
export function canonicalJson(value: unknown): string {
  return serialize(value, new Set<object>());
}

function serialize(value: unknown, ancestors: Set<object>): string {
  if (value === null) return 'null';

  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) {
        throw new TypeError(`Cannot canonicalize non-finite number: ${String(value)}`);
      }
      return Object.is(value, -0) ? '0' : JSON.stringify(value);
    case 'object': {
      if (ancestors.has(value)) {
        throw new TypeError('Cannot canonicalize a cyclic value');
      }
      ancestors.add(value);
      try {
        if (Array.isArray(value)) {
          return `[${value.map((entry) => serialize(entry, ancestors)).join(',')}]`;
        }
        const record = value as Record<string, unknown>;
        const keys = Object.keys(record).sort();
        const parts: string[] = [];
        for (const key of keys) {
          const entry = record[key];
          if (entry === undefined) {
            throw new TypeError(`Cannot canonicalize undefined property: ${key}`);
          }
          parts.push(`${JSON.stringify(key)}:${serialize(entry, ancestors)}`);
        }
        return `{${parts.join(',')}}`;
      } finally {
        ancestors.delete(value);
      }
    }
    default:
      throw new TypeError(`Cannot canonicalize value of type ${typeof value}`);
  }
}

export function sha256Hex(text: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(text)));
}

export function hashCanonical(value: unknown): string {
  return `sha256:${sha256Hex(canonicalJson(value))}`;
}
