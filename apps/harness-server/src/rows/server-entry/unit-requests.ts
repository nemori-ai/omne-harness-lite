import type { ChannelHandler } from '../../control-channel.ts'
import { addressOf, unitNamed, unitOf } from '../../route-request.ts'
import type { UnitGate, UnitHold } from '../../unit-gate.ts'
import type { Declarations } from './daemon-routes.ts'

type Asked = Readonly<{
  path: string
  headers: Readonly<Record<string, string | string[] | undefined>>
  body: unknown
}>

const HELD: UnitHold = { kind: 'held' }

/** Asks the gate for the unit a request names; a request that names none, or a process without a gate, passes. */
export function holdForRequest(
  gate: () => UnitGate | undefined,
  declarations: () => Declarations,
): (input: Asked) => Promise<UnitHold> {
  return async input => {
    const asked = gate()
    if (asked === undefined) return HELD
    const address = addressOf(input.path)
    const declaration = address === undefined ? undefined : declarations().at(address)
    if (declaration === undefined) return HELD
    const unit = unitOf(declaration, input.headers, input.body)
    return unit === undefined ? HELD : asked.hold(unit)
  }
}

/** Claims the unit the daemon names, and tells it who holds the unit when another process does. */
export function adoptWhenAsked(gate: () => UnitGate | undefined): ChannelHandler {
  return async (asking, tell) => {
    const unit = unitNamed(Reflect.get(Object(asking), 'adopt'))
    const answer = unit === undefined ? undefined : await gate()?.hold(unit)
    if (answer?.kind === 'elsewhere') tell({ kind: 'unit', owner: answer.owner })
  }
}
