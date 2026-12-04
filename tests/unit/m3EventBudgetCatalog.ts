export type EventBundle = {
  readonly id: string;
  readonly events: readonly { readonly type: string; readonly budgetClass: string }[];
  readonly timeline?: readonly { readonly type: string; readonly budgetClass: string }[];
};

const bundle = (id: string, budgetClass: string, ...types: string[]): EventBundle => ({
  id,
  events: types.map((type) => ({ type, budgetClass })),
});

export const publicCommandBundles = [
  bundle('create_birth', 'public_command', 'character_born', 'parentage_established', 'character_initialized'),
  bundle('set_focus', 'public_command', 'legacy_focus_changed'),
  bundle('start_teaching', 'public_command', 'education_started'),
  bundle('start_travel', 'public_command', 'activity_started'),
  bundle('create_contract', 'public_command', 'contract_created'),
  bundle('accept_contract', 'public_command', 'contract_accepted'),
  bundle('accept_contract_at_target', 'public_command', 'contract_accepted', 'goal_cycle_completed', 'contract_completed', 'contract_settled'),
  bundle('generic_transfer', 'public_command', 'resources_transferred'),
  bundle('partial_linked_delivery', 'public_command', 'resources_transferred', 'contract_delivery_progressed'),
  bundle('final_linked_delivery', 'public_command', 'resources_transferred', 'contract_delivery_progressed', 'contract_completed', 'contract_settled'),
  bundle('cancel_contract', 'public_command', 'contract_cancelled', 'contract_settled'),
  bundle('cancel_contract_with_route', 'public_command', 'activity_interrupted', 'contract_cancelled', 'contract_settled'),
  bundle('set_delegation', 'public_command', 'delegation_granted'),
  bundle('replace_delegation', 'public_command', 'delegation_revoked', 'delegation_granted'),
  bundle('revoke_delegation', 'public_command', 'delegation_revoked'),
] as const;

export const monthlyContractBundles: readonly EventBundle[] = [
  bundle('npc_full_delivery', 'contract_monthly', 'contract_accepted', 'resources_transferred', 'contract_delivery_progressed', 'contract_completed', 'contract_settled'),
  bundle('npc_travel', 'contract_monthly', 'contract_accepted', 'activity_started'),
  bundle('npc_travel_at_target', 'contract_monthly', 'contract_accepted', 'goal_cycle_completed', 'contract_completed', 'contract_settled'),
  {
    id: 'bound_route_arrival',
    events: [
      ...['travel_edge_arrived', 'activity_completed', 'goal_cycle_completed'].map((type) => ({ type, budgetClass: 'inherited_pipeline' })),
      ...['contract_completed', 'contract_settled'].map((type) => ({ type, budgetClass: 'contract_monthly' })),
    ],
  },
  {
    id: 'late_arrival_then_failure',
    events: [
      ...['travel_edge_arrived', 'activity_completed', 'goal_cycle_completed'].map((type) => ({ type, budgetClass: 'inherited_pipeline' })),
      ...['contract_failed', 'contract_settled'].map((type) => ({ type, budgetClass: 'contract_monthly' })),
    ],
  },
  {
    id: 'npc_travel_interrupted_after_progress',
    events: [
      { type: 'travel_edge_arrived', budgetClass: 'inherited_pipeline' },
      ...['activity_interrupted', 'contract_failed', 'contract_settled'].map((type) => ({ type, budgetClass: 'contract_monthly' })),
    ],
    timeline: [
      { type: 'travel_edge_arrived', budgetClass: 'inherited_pipeline' },
      ...['activity_interrupted', 'contract_failed', 'contract_settled'].map((type) => ({ type, budgetClass: 'contract_monthly' })),
      { type: 'character_died', budgetClass: 'inherited_pipeline' },
    ],
  },
  bundle('npc_travel_interrupted_without_arrival', 'contract_monthly', 'activity_interrupted', 'contract_failed', 'contract_settled'),
  {
    id: 'npc_travel_and_same_month_death',
    events: ['contract_accepted', 'activity_started', 'activity_interrupted', 'contract_failed', 'contract_settled']
      .map((type) => ({ type, budgetClass: 'contract_monthly' })),
    timeline: [
      ...['contract_accepted', 'activity_started', 'activity_interrupted', 'contract_failed', 'contract_settled']
        .map((type) => ({ type, budgetClass: 'contract_monthly' })),
      { type: 'character_died', budgetClass: 'inherited_pipeline' },
    ],
  },
  bundle('expiry_without_route', 'contract_monthly', 'contract_failed', 'contract_settled'),
  bundle('no_feasible_npc', 'contract_monthly'),
] as const;
