import { z } from 'zod';
import { ID_MAX } from './things';
import { ATTRS, CAPABILITIES, SKILLS } from '../engine/types';
import type { Condition } from '../engine/systems/rules';

const reference = z.string().regex(/^mod-[a-z0-9-]+:[a-z0-9-]{1,48}$/);
const op = z.enum(['lt', 'lte', 'eq', 'gte', 'gt']);
const value = z.int().min(-1_000_000).max(1_000_000);
/** 招式、异兽、省份、家族等可以由内容和模组新添，是否存在留到 missingThings 里查。 */
const thing = z.string().min(1).max(ID_MAX);
const none = z.strictObject({});
const skill = z.enum(SKILLS);
const stock = z.enum(['food', 'materials']);

/** 规则、剧本目标和人生事件共用的条件。 */
export const conditionSchema: z.ZodType<Condition> = z.lazy(() => z.union([
  z.strictObject({ all: z.array(conditionSchema).min(1).max(8) }),
  z.strictObject({ any: z.array(conditionSchema).min(1).max(8) }),
  z.strictObject({ not: conditionSchema }),
  z.strictObject({ age_months: z.strictObject({ op, value }) }),
  z.strictObject({ attribute: z.strictObject({ attribute: z.enum(ATTRS), op, value }) }),
  z.strictObject({ skill_xp: z.strictObject({ skill, op, value }) }),
  z.strictObject({ vitality: z.strictObject({ op, value }) }),
  z.strictObject({ energy: z.strictObject({ op, value }) }),
  z.strictObject({ stress: z.strictObject({ op, value }) }),
  z.strictObject({ in_province: z.strictObject({ province: thing }) }),
  z.strictObject({ in_clan: z.strictObject({ clan: thing }) }),
  z.strictObject({ holds_office: none }),
  z.strictObject({ has_bloodline: z.strictObject({ bloodline: thing }) }),
  z.strictObject({ has_trait: z.strictObject({ trait: reference }) }),
  z.strictObject({ holds_artifact: z.strictObject({ capability: z.enum(CAPABILITIES) }) }),
  z.strictObject({ renown: z.strictObject({ op, value }) }),
  z.strictObject({ coins: z.strictObject({ op, value }) }),
  z.strictObject({ has_partner: none }),
  z.strictObject({ has_child: none }),
  z.strictObject({ at_war: none }),
  z.strictObject({ season: z.strictObject({ from: z.int().min(1).max(12), to: z.int().min(1).max(12) }) }),
  z.strictObject({ is_awakened: none }),
  z.strictObject({ is_controlled: none }),
  z.strictObject({ counter: z.strictObject({ counter: reference, op, value }) }),
  z.strictObject({ month_index: z.strictObject({ op, value }) }),
  z.strictObject({ knowledge_known: z.strictObject({ knowledge: thing }) }),
  z.strictObject({ province_stock: z.strictObject({ province: thing, resource: stock, op, value }) }),
  z.strictObject({ knows_technique: z.strictObject({ technique: thing }) }),
  z.strictObject({ owns_artifact: z.strictObject({ artifact: thing }) }),
  z.strictObject({ in_realm: z.strictObject({ realm: thing }) }),
  z.strictObject({ near_creature: z.strictObject({ creature: thing }) }),
  z.strictObject({ pact_with: z.strictObject({ creature: thing }) }),
  z.strictObject({ has_pact: z.strictObject({ pact: thing }) }),
  z.strictObject({ has_path: z.strictObject({ path: thing }) }),
  z.strictObject({ near_institution: z.strictObject({ institution: thing }) }),
  z.strictObject({ near_ruin: z.strictObject({ ruin: thing }) }),
  z.strictObject({ creature_alive: z.strictObject({ creature: thing }) }),
  z.strictObject({ ruin_status: z.strictObject({ ruin: thing, status: z.enum(['sealed', 'open', 'depleted', 'collapsed']) }) }),
]));
