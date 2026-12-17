import type { AnyWorldEvent } from '../core/types';

export interface M3ArchivedContractFacts {
  readonly headRevision: number;
  readonly terminalSettlement: Extract<AnyWorldEvent, { type: 'contract_settled' }> | null;
  readonly deliveryReceipt: Extract<AnyWorldEvent, { type: 'resources_transferred' }> | null;
}
