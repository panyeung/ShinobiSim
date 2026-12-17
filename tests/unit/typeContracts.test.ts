import { describe, expect, expectTypeOf, it } from 'vitest';

import type { M5LoadResult } from '../../src/persistence/m5Store';
import type { M5CommandResult, M5RejectionCode } from '../../src/simulation/core/m5Commands';
import type { EventId } from '../../src/simulation/core/types';
import type { M5WorkerResponse } from '../../src/workers/m5Protocol';

// Compile-time exhaustiveness guards (docs/M5_5_V2_DESIGN.md §6). Each switch has a
// `default: assertNever(...)` so adding a branch to the union fails `tsc --noEmit`
// until this file is updated. Runtime coverage is placeholder assertions only.
function assertNever(value: never): never {
  throw new Error(`Unhandled variant: ${JSON.stringify(value)}`);
}

function loadStatusOf(result: M5LoadResult): M5LoadResult['status'] {
  switch (result.status) {
    case 'loaded':
      return 'loaded';
    case 'recovered':
      return 'recovered';
    case 'corrupt':
      return 'corrupt';
    case 'empty':
      return 'empty';
    default:
      return assertNever(result);
  }
}

function commandStatusOf(result: M5CommandResult): M5CommandResult['status'] {
  switch (result.status) {
    case 'applied':
      return 'applied';
    case 'duplicate':
      return 'duplicate';
    case 'rejected':
      return 'rejected';
    case 'interrupted':
      return 'interrupted';
    default:
      return assertNever(result);
  }
}

function workerOkOf(response: M5WorkerResponse): boolean {
  switch (response.ok) {
    case true:
      return true;
    case false:
      return false;
    default:
      return assertNever(response);
  }
}

describe('M5 discriminated-union type contracts', () => {
  it('locks M5LoadResult (T-3) status branches exhaustively', () => {
    expectTypeOf<M5LoadResult['status']>().toEqualTypeOf<'loaded' | 'recovered' | 'corrupt' | 'empty'>();
    expectTypeOf<Extract<M5LoadResult, { status: 'loaded' }>>().not.toBeNever();
    expectTypeOf<Extract<M5LoadResult, { status: 'recovered' }>>().not.toBeNever();
    expectTypeOf<Extract<M5LoadResult, { status: 'corrupt' }>>().not.toBeNever();
    expectTypeOf<Extract<M5LoadResult, { status: 'empty' }>>().not.toBeNever();
    expectTypeOf(loadStatusOf).toBeFunction();
    expect(loadStatusOf({ status: 'empty' })).toBe('empty');
  });

  it('locks M5CommandResult (T-4) status branches exhaustively', () => {
    expectTypeOf<M5CommandResult['status']>().toEqualTypeOf<'applied' | 'duplicate' | 'rejected' | 'interrupted'>();
    expectTypeOf<Extract<M5CommandResult, { status: 'applied' }>>().not.toBeNever();
    expectTypeOf<Extract<M5CommandResult, { status: 'duplicate' }>>().not.toBeNever();
    expectTypeOf<Extract<M5CommandResult, { status: 'rejected' }>>().not.toBeNever();
    expectTypeOf<Extract<M5CommandResult, { status: 'interrupted' }>>().not.toBeNever();
    expectTypeOf<Extract<M5CommandResult, { status: 'applied' }>['duplicate']>().toEqualTypeOf<false>();
    expectTypeOf<Extract<M5CommandResult, { status: 'duplicate' }>['duplicate']>().toEqualTypeOf<true>();
    expectTypeOf<Extract<M5CommandResult, { status: 'rejected' }>['code']>().toEqualTypeOf<M5RejectionCode>();
    expectTypeOf<Extract<M5CommandResult, { status: 'interrupted' }>['eventId']>().toEqualTypeOf<EventId>();
    expectTypeOf(commandStatusOf).toBeFunction();
  });

  it('locks M5WorkerResponse (T-5) ok branches exhaustively', () => {
    expectTypeOf<M5WorkerResponse['ok']>().toEqualTypeOf<boolean>();
    expectTypeOf<Extract<M5WorkerResponse, { ok: true }>>().not.toBeNever();
    expectTypeOf<Extract<M5WorkerResponse, { ok: false }>>().not.toBeNever();
    expectTypeOf<Extract<M5WorkerResponse, { ok: true }>['value']>().toEqualTypeOf<unknown>();
    expectTypeOf<Extract<M5WorkerResponse, { ok: false }>['error']>().not.toBeNever();
    expectTypeOf(workerOkOf).toBeFunction();
    expect(workerOkOf({ requestId: 'r', ok: true, value: null })).toBe(true);
  });
});
