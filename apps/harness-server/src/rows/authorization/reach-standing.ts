import { reachGateOf, type ToolDefinition } from '@omne-harness/tool-contract'
import { toolCapability } from '../../entry/permission-declarations.ts'
import {
  stoodAt,
  type ActionStandingPorts,
  type ActionStands,
  type Asked,
} from './standing-judgement.ts'

/** A call that runs, as it was fixed when it was accepted. */
export type RunningCall = Readonly<{
  definition: ToolDefinition
  command: string | null
  effectiveArguments: string
}>
export type ReachStanding =
  /** `isKnown`: let through because the tool brings it along, not because somebody decided. */
  | Readonly<{ stands: 'allowed'; by: string; isKnown: boolean }>
  | Readonly<{ stands: Exclude<ActionStands, 'allowed'> }>

/** Whether what a running call started may connect to this destination: as if the call had named it. */
export const reachStandingOf =
  (ports: ActionStandingPorts) =>
  async (
    asked: Asked,
    { definition, command, effectiveArguments }: RunningCall,
    destination: string,
  ): Promise<ReachStanding> => {
    const found = reachGateOf(definition, command)
    if (found === undefined) return { stands: 'denied' }
    const { gate, under } = found
    const judged = {
      capability: toolCapability(definition.name),
      definition: definition.adoption,
      effectiveArguments,
      gate: { kind: 'gate', gate },
      ...(under === undefined ? {} : { under }),
    } as const
    const { stands, by } = await stoodAt(ports, asked, judged, destination)
    if (stands !== 'allowed') return { stands }
    const isKnown = by === 'verdict' && gate.known?.includes(destination) === true
    return { stands, by: by ?? 'rule', isKnown }
  }
