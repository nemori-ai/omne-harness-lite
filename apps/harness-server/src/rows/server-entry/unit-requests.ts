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
}>

const HELD: UnitHold = { kind: 'held' }

type Surrounding = <T>(run: () => Promise<T>) => Promise<T>
type RequestHold = UnitHold | Readonly<{ kind: 'held'; within: Surrounding }>

export type RequestGates = Readonly<{
  unit(): UnitGate | undefined
  tenant(): TenantGate | undefined
}>

async function tenantHeld(gates: RequestGates, starts: boolean, input: Asked): Promise<UnitHold> {
  const tenant = tenantCallOf({ unit: undefined, starts }, input.headers, input.body)
  const stand = tenant === undefined ? undefined : gates.tenant()
  if (tenant === undefined || stand === undefined) return HELD
  return stand(tenant, input.headers[OWNER_GONE_HEADER] !== undefined)
}

/** Asks the gate of the unit a request names, else the gate of the tenant it is a call of; a request that names neither,
 *  or a process without that gate, passes. A call of a tenant is not the work of a unit: it is not noted. */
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
    const asked = gates.unit()
    if (asked === undefined) return HELD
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
