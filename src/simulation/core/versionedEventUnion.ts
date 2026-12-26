import { z } from 'zod';

/** Options for {@link versionedArchiveUnion}. */
export interface VersionedArchiveUnionOptions<TOutput> {
  /** The original archive union: `z.union([lowerArchiveEventSchema, emittedEventSchema])`. */
  readonly original: z.ZodType<TOutput>;
  /** The current layer's emitted event schema (successful fast-path target). */
  readonly emitted: z.ZodType<TOutput>;
  /** The current layer's `M<N>_EVENT_FORMAT_VERSION` constant. */
  readonly eventFormatVersion: number;
}

/**
 * True only when `event` is a plain (JSON-like) object carrying an own data
 * property `eventFormatVersion` whose numeric value equals the layer version.
 * Anything else (arrays, null, class instances, prototype getters, accessors,
 * string/NaN/other versions, missing fields) stays on the original union path.
 */
function isSafeCurrentFormatEvent(event: unknown, eventFormatVersion: number): boolean {
  if (typeof event !== 'object' || event === null || Array.isArray(event)) return false;
  const prototype: unknown = Object.getPrototypeOf(event);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const descriptor = Object.getOwnPropertyDescriptor(event, 'eventFormatVersion');
  if (descriptor === undefined) return false;
  if (descriptor.get !== undefined || descriptor.set !== undefined) return false;
  if (!('value' in descriptor) || typeof descriptor.value !== 'number') return false;
  return descriptor.value === eventFormatVersion;
}

/**
 * Version-routed archive event schema: when the event is safely identified as
 * this layer's current format version, try `emitted` first and return its
 * result on success; for every other input, and whenever the fast path fails,
 * return the `original` union's own `safeParse` result (success output or
 * complete failure issues, untouched).
 */
export function versionedArchiveUnion<TOutput>(
  options: VersionedArchiveUnionOptions<TOutput>,
): z.ZodType<TOutput> {
  const { emitted, eventFormatVersion } = options;
  // `original` is the free-standing `z.union([lowerArchive, emitted])` created
  // for this wrapper. Attach a silent check so a non-aborting single-branch
  // failure still exposes the branch's parsed partial value (used by enclosing
  // object/array refinements such as the state validators). It adds no issues
  // and does not run when the union result is aborting.
  const captured: TOutput[] = [];
  const original = options.original.superRefine((value) => {
    captured.push(value);
  });
  return z.unknown().transform((event, ctx) => {
    if (isSafeCurrentFormatEvent(event, eventFormatVersion)) {
      const direct = emitted.safeParse(event);
      if (direct.success) return direct.data;
    }
    captured.length = 0;
    const fallback = original.safeParse(event);
    if (fallback.success) return fallback.data;
    // `safeParse` finalizes issues and strips their `continue` flag. Preserve
    // the original union's aborting/non-aborting result shape for enclosing
    // unions: a union combines branch issues into one `invalid_union` (an
    // aborting result) when zero or several branches survive; a returned
    // single-branch failure keeps its check issues non-aborting.
    const aborted = fallback.error.issues.length === 1
      && fallback.error.issues[0]!.code === 'invalid_union';
    for (const issue of fallback.error.issues) {
      ctx.addIssue(aborted ? { ...issue } : { ...issue, continue: true });
    }
    // Keep the same partial payload in enclosing objects/arrays/refinements:
    // the original union result value for a single surviving branch, or the
    // raw input for an aborting invalid_union result.
    return captured.length > 0 ? captured[0]! : (event as TOutput);
  });
}
