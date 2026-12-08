import type { ChannelHandler } from '../../control-channel.ts'
import { addressOf, unitNamed, unitOf } from '../../route-request.ts'
import { unitKeyOf, type UnitActivity } from '../../unit-activity.ts'
import { onUnit } from '../../unit-context.ts'
import type { UnitGate, UnitHold } from '../../unit-gate.ts'
import type { Declarations } from './daemon-routes.ts'

type Asked = Readonly<{
  path: string
  headers: Readonly<Record<string, string | string[] | undefined>>
  body: unknown
}>

const HELD: UnitHold = { kind: 'held' }

type Surrounding = <T>(run: () => Promise<T>) => Promise<T>
type RequestHold = UnitHold | Readonly<{ kind: 'held'; within: Surrounding }>

/** Asks the gate for the unit a request names; a request that names none, or a process without a gate, passes. */
export function holdForRequest(
  gate: () => UnitGate | undefined,
  declarations: () => Declarations,
  activity?: UnitActivity,
): (input: Asked) => Promise<RequestHold> {
  return async input => {
    const asked = gate()
    if (asked === undefined) return HELD
    const address = addressOf(input.path)
    const declaration = address === undefined ? undefined : declarations().at(address)
    if (declaration === undefined) return HELD
    const unit = unitOf(declaration, input.headers, input.body)
    if (unit === undefined) return HELD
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
    const key: unknown = Reflect.get(Object(asking), 'adopt')
    const unit = unitNamed(key)
    if (unit === undefined || typeof key !== 'string') return
    const answer = await onUnit(key, async () => gate()?.hold(unit))
    if (answer?.kind === 'held') activity?.touched(key)
    if (answer?.kind === 'elsewhere') tell({ kind: 'unit', owner: answer.owner })
  }
}
