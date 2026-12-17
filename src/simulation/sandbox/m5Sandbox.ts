import { z } from 'zod';

import {
  M5_SANDBOX_COMMAND_SCALE_BOUNDS,
  setSandboxSettingsCommandSchema,
  type M5RejectionCode,
} from '../core/m5Commands';
import {
  M5_DEFAULT_SANDBOX_SETTINGS,
  M5_SANDBOX_SETTINGS_VERSION,
  m5ScaledMortalityBands,
  type M5SandboxSettings,
} from '../core/m5Types';
import type { M3EntityRef } from '../core/types';

/**
 * M5 sandbox settings domain slice (DATA_SCHEMA.md section G; DECISIONS.md D25).
 *
 * Pure rules only: the engine (M5-16) owns persistence, budget checks, event
 * append and revision commits. Standard M2/M3/M4 monthly code is never edited;
 * M5 worlds pass these scaled thresholds to their own mortality pass.
 */

export type M5MortalityBand = {
  readonly maxAgeMonthsExclusive: number | null;
  readonly hazardBP: number;
};

export type M5MortalityRules = {
  readonly mortalityBands: readonly M5MortalityBand[];
};

export type M5SandboxSettingsValidation =
  | { readonly ok: true; readonly settings: M5SandboxSettings }
  | {
      readonly ok: false;
      readonly code: Extract<M5RejectionCode, 'INVALID_COMMAND' | 'SANDBOX_SETTING_OUT_OF_RANGE'>;
      readonly message: string;
    };

/**
 * Settings shape with the lifespan range deferred so out-of-range integers get
 * the contract's dedicated SANDBOX_SETTING_OUT_OF_RANGE rejection.
 */
const m5SandboxSettingsInputSchema = z.object({
  settingsVersion: z.literal(M5_SANDBOX_SETTINGS_VERSION),
  lifespanScaleBp: z.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
}).strict();

const setSandboxSettingsPayloadSchema = setSandboxSettingsCommandSchema.shape.payload;

/** Default sandbox settings equal standard rules (lifespanScaleBp = 10000). */
export function defaultM5SandboxSettings(): M5SandboxSettings {
  return { ...M5_DEFAULT_SANDBOX_SETTINGS };
}

/** Validates settings input without throwing; range errors use the M5 command code. */
export function validateM5SandboxSettings(settings: unknown): M5SandboxSettingsValidation {
  const parsed = m5SandboxSettingsInputSchema.safeParse(settings);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'INVALID_COMMAND',
      message: 'Sandbox settings must be {settingsVersion: 1, lifespanScaleBp: integer}',
    };
  }
  const { lifespanScaleBp } = parsed.data;
  if (lifespanScaleBp < M5_SANDBOX_COMMAND_SCALE_BOUNDS.min
    || lifespanScaleBp > M5_SANDBOX_COMMAND_SCALE_BOUNDS.max) {
    return {
      ok: false,
      code: 'SANDBOX_SETTING_OUT_OF_RANGE',
      message: `lifespanScaleBp must be ${M5_SANDBOX_COMMAND_SCALE_BOUNDS.min}..${M5_SANDBOX_COMMAND_SCALE_BOUNDS.max}`,
    };
  }
  return {
    ok: true,
    settings: { settingsVersion: M5_SANDBOX_SETTINGS_VERSION, lifespanScaleBp },
  };
}

/**
 * Scales each numeric M2 mortality threshold by floor(maxAgeMonthsExclusive *
 * lifespanScaleBp / 10000). The open-ended null band and all hazardBP values
 * stay unchanged. Callers pass validated settings; invalid settings throw.
 */
export function scaleMortalityBandsForM5(
  bands: readonly M5MortalityBand[],
  settings: M5SandboxSettings,
): M5MortalityBand[] {
  const validated = validateM5SandboxSettings(settings);
  if (!validated.ok) throw new RangeError(validated.message);
  return m5ScaledMortalityBands(bands, validated.settings.lifespanScaleBp);
}

/**
 * Pure mortality hazard lookup over scaled M2 bands. The band walk mirrors the
 * frozen M2 `mortalityHazardBP` exactly, so at lifespanScaleBp 10000 it returns
 * the same hazard as monthly.ts for every age without editing M2 code.
 */
export function mortalityHazardBpWithSandbox(
  ageMonths: number,
  rules: M5MortalityRules,
  settings: M5SandboxSettings,
): number {
  for (const band of scaleMortalityBandsForM5(rules.mortalityBands, settings)) {
    if (band.maxAgeMonthsExclusive === null || ageMonths < band.maxAgeMonthsExclusive) return band.hazardBP;
  }
  return 0;
}

/** Minimal state view the pure command reducer needs; M5WorldState satisfies it. */
export interface M5SandboxCommandState {
  readonly revision: number;
  readonly sandbox: M5SandboxSettings;
  readonly politics: { readonly controlledCharacterId: string | null };
  readonly characters: readonly {
    readonly characterId: string;
    readonly status: string;
  }[];
}

/** Event draft handed to the M5 engine for v5 envelope append and commit. */
export type M5SandboxEventDraft = {
  readonly type: 'sandbox_settings_changed';
  readonly budgetClass: 'sandbox';
  readonly participants: readonly M3EntityRef[];
  readonly causalRefs: readonly string[];
  readonly payload: {
    readonly actingCharacterId: string;
    readonly before: { readonly lifespanScaleBp: number };
    readonly after: { readonly lifespanScaleBp: number };
  };
};

export type M5SandboxOperation = {
  readonly kind: 'set_sandbox_settings';
  readonly sandbox: M5SandboxSettings;
};

export type SetSandboxSettingsResult =
  | {
      readonly ok: true;
      readonly revision: number;
      readonly operations: readonly M5SandboxOperation[];
      readonly events: readonly M5SandboxEventDraft[];
    }
  | {
      readonly ok: false;
      readonly code: M5RejectionCode;
      readonly message: string;
    };

/**
 * Pure validator/reducer for the M5 public command `set_sandbox_settings`.
 * Rejections are atomic (no operations, no events, no revision change) and use
 * the frozen m5Commands rejection literals. A changed value returns one
 * `set_sandbox_settings` operation and one `sandbox_settings_changed` event
 * draft with the audited before/after pair (D25), and advances revision once.
 */
export function reduceSetSandboxSettings(input: {
  readonly state: M5SandboxCommandState;
  readonly payload: unknown;
}): SetSandboxSettingsResult {
  const parsed = setSandboxSettingsPayloadSchema.safeParse(input.payload);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'INVALID_COMMAND',
      message: `Invalid set_sandbox_settings payload: ${parsed.error.issues
        .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
        .join('; ')}`,
    };
  }
  const { actingCharacterId, lifespanScaleBp } = parsed.data;
  const { state } = input;
  const controlledCharacterId = state.politics.controlledCharacterId;
  const controlledCharacter = controlledCharacterId === null
    ? undefined
    : state.characters.find((character) => character.characterId === controlledCharacterId);
  if (controlledCharacterId === null
    || actingCharacterId !== controlledCharacterId
    || controlledCharacter?.status !== 'living') {
    return {
      ok: false,
      code: 'UNAUTHORIZED_ACTOR',
      message: 'The acting character must be the living controlled character',
    };
  }
  if (lifespanScaleBp < M5_SANDBOX_COMMAND_SCALE_BOUNDS.min
    || lifespanScaleBp > M5_SANDBOX_COMMAND_SCALE_BOUNDS.max) {
    return {
      ok: false,
      code: 'SANDBOX_SETTING_OUT_OF_RANGE',
      message: `lifespanScaleBp must be ${M5_SANDBOX_COMMAND_SCALE_BOUNDS.min}..${M5_SANDBOX_COMMAND_SCALE_BOUNDS.max}`,
    };
  }
  const before = state.sandbox.lifespanScaleBp;
  if (lifespanScaleBp === before) {
    return {
      ok: false,
      code: 'SANDBOX_SETTING_UNCHANGED',
      message: 'The lifespan scale already has this value',
    };
  }
  const sandbox: M5SandboxSettings = {
    settingsVersion: M5_SANDBOX_SETTINGS_VERSION,
    lifespanScaleBp,
  };
  const event: M5SandboxEventDraft = {
    type: 'sandbox_settings_changed',
    budgetClass: 'sandbox',
    participants: [{ kind: 'character', id: actingCharacterId }],
    causalRefs: [],
    payload: {
      actingCharacterId,
      before: { lifespanScaleBp: before },
      after: { lifespanScaleBp },
    },
  };
  return {
    ok: true,
    revision: state.revision + 1,
    operations: [{ kind: 'set_sandbox_settings', sandbox }],
    events: [event],
  };
}
