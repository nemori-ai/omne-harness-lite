import type { ChannelHandler } from '../../control-channel.ts'
import {
  addressOf,
  OWNER_GONE_HEADER,
  tenantCallOf,
  unitNamed,
  unitOf,
} from '../../route-request.ts'
import { unitKeyOf, type UnitActivity } from '../../unit-activity.ts'
import { onUnit } from '../../unit-context.ts'
import type { TenantGate, UnitGate, UnitHold } from '../../unit-gate.ts'
import type { Declarations } from './daemon-routes.ts'

type Asked = Readonly<{
  path: string
  headers: Readonly<Record<string, string | string[] | undefined>>
  body: unknown
  actsFor?: ((tenant: string) => Promise<'yes' | 'no' | 'unknown'>) | undefined
}>

const HELD: UnitHold = { kind: 'held' }
const NOT_FOR: UnitHold = { kind: 'refused' }
const UNREAD: UnitHold = { kind: 'unavailable', diagnostic: 'acting_unknown' }
/** The row that holds the gate is not up yet: the request is not passed without it. */
const GATE_AWAY: UnitHold = { kind: 'unavailable', diagnostic: 'unit_gate_unavailable' }

/** A call names a tenant its login may not act for: refused before any unit is held for it. */
async function actingRefusal(input: Asked, tenant: string): Promise<UnitHold | undefined> {
  const acts = await input.actsFor?.(tenant)
  return acts === 'no' ? NOT_FOR : acts === 'unknown' ? UNREAD : undefined
}

type Surrounding = <T>(run: () => Promise<T>) => Promise<T>
type RequestHold = UnitHold | Readonly<{ kind: 'held'; within: Surrounding }>

export type RequestGates = Readonly<{
  unit(): UnitGate | undefined
  tenant(): TenantGate | undefined
}>

async function tenantHeld(gates: RequestGates, starts: boolean, input: Asked): Promise<UnitHold> {
  const tenant = tenantCallOf({ unit: undefined, starts }, input.headers, input.body)
  if (tenant === undefined) return HELD
  const refusal = await actingRefusal(input, tenant)
  if (refusal !== undefined) return refusal
  const stand = gates.tenant()
  if (stand === undefined) return GATE_AWAY
  return stand(tenant, input.headers[OWNER_GONE_HEADER] !== undefined)
}

/** Asks the gate of the unit a request names, else the gate of the tenant it is a call of; a request that names neither
 *  passes, and one whose gate is not up yet is answered unavailable. A call of a tenant is not the work of a unit: it is not noted. */
export function holdForRequest(
  gates: RequestGates,
  declarations: () => Declarations,
  activity?: UnitActivity,
): (input: Asked) => Promise<RequestHold> {
  return async input => {
    const address = addressOf(input.path)
    if (address === undefined) return HELD
    const declared = declarations()
    const declaration = declared.at(address)
    const unit =
      declaration === undefined ? undefined : unitOf(declaration, input.headers, input.body)
    if (unit === undefined) return tenantHeld(gates, declared.starts(address), input)
    const refusal = await actingRefusal(input, unit.tenant)
    if (refusal !== undefined) return refusal
    const asked = gates.unit()
    if (asked === undefined) return GATE_AWAY
    const answer = await asked.hold(unit)
    if (answer.kind !== 'held') return answer
    const key = unitKeyOf(unit.tenant, unit.session)
    activity?.touched(key)
    return { kind: 'held', within: run => onUnit(key, run) }
  }
}

/** Claims the unit the daemon names, and tells it who holds the unit when another process does. */
export function adoptWhenAsked(
  gate: () => UnitGate | undefined,
  activity?: UnitActivity,
): ChannelHandler {
  return async (asking, tell) => {
    const unit = unitNamed(Reflect.get(Object(asking), 'adopt'))
    if (unit === undefined) return
    const key = unitKeyOf(unit.tenant, unit.session)
    const answer = await onUnit(key, async () => gate()?.hold(unit))
    if (answer?.kind === 'held') activity?.touched(key)
    if (answer?.kind === 'elsewhere') tell({ kind: 'unit', owner: answer.owner })
  }
}
