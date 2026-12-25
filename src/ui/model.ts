/** 界面用到的引擎类型，集中转出，避免每个页面写一长串路径。 */
export type * from '../engine/types';
export type { CombatMode, Objective } from '../engine/systems/combat';
export type { Command, Protagonist } from '../engine/commands';
export type { Content } from '../engine/registry';
export type { Interrupt, PauseReason } from '../engine/advance';
