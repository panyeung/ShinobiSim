import { sha256Hex } from './hash';

const PREFIX_PATTERN = /^[a-z][a-z0-9]*$/;
const BASE36_PATTERN = /^[0-9a-z]+$/;

/** Compares identifiers by UTF-16 code units, independent of runtime locale. */
export function compareStableIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function assertPrefix(prefix: string): void {
  if (!PREFIX_PATTERN.test(prefix)) {
    throw new Error(`Invalid id prefix: ${prefix}`);
  }
}

/** Formats a never-reused runtime id such as `evt_00000a`. */
export function formatSequenceId(prefix: string, sequence: number): string {
  assertPrefix(prefix);
  if (!Number.isInteger(sequence) || sequence < 0) {
    throw new Error(`Invalid id sequence: ${String(sequence)}`);
  }
  return `${prefix}_${sequence.toString(36).padStart(6, '0')}`;
}

export function isSequenceId(id: string, prefix: string): boolean {
  if (!PREFIX_PATTERN.test(prefix)) return false;
  const head = `${prefix}_`;
  if (!id.startsWith(head)) return false;
  const tail = id.slice(head.length);
  return tail.length >= 6 && BASE36_PATTERN.test(tail) && Number.isFinite(Number.parseInt(tail, 36));
}

/**
 * Derives a stable id from immutable material. Used for seed-derived world and
 * controller identities so creation is reproducible without shared counters.
 */
export function deriveStableId(prefix: string, material: string): string {
  assertPrefix(prefix);
  if (material.length === 0) {
    throw new Error('Stable id material must not be empty');
  }
  return `${prefix}_${sha256Hex(material).slice(0, 12)}`;
}
