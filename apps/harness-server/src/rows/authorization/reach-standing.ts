import type { ReviewFact, ReviewSubject } from '@omne-harness/authorization'
import { reachGateOf, type ToolDefinition } from '@omne-harness/tool-contract'
import { toolCapability } from '../../entry/permission-declarations.ts'
import { reviewedCall } from '../../entry/reviewed-call.ts'
import { UNTOLD, type Reviewed } from './reviewing.ts'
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
  | Readonly<{ stands: Exclude<ActionStands, 'allowed'>; said?: string }>

/** For whom somebody looks at a destination while a connection waits. `raising`: the running call; the same destination again in it is the same. */
export type ReachWaiting = Readonly<{ session: string; raising: string; signal: AbortSignal }>

/** What runs, as whoever looks at where it connects is told. */
function runningOf({ definition, effectiveArguments }: RunningCall): string {
  const call = reviewedCall(definition, effectiveArguments)
  const given = call === null ? undefined : (JSON.parse(call.arguments) as { script?: unknown })
  if (typeof given?.script === 'string') return given.script
  return [definition.name, call?.command, call?.arguments].filter(Boolean).join(' ')
}

/** Whether what a running call started may connect to this destination: as if the call had named it. */
export function reachStandingOf(
  ports: ActionStandingPorts,
  look?: (subject: ReviewSubject) => Promise<Reviewed>,
) {
  async function stands(asked: Asked, call: RunningCall, to: string, review?: ReviewFact) {
    const { definition, command, effectiveArguments } = call
    const found = reachGateOf(definition, command)
    if (found === undefined) return null
    const { gate, under } = found
    const judged = {
      capability: toolCapability(definition.name),
      definition: definition.adoption,
      effectiveArguments,
      gate: { kind: 'gate', gate },
      ...(under === undefined ? {} : { under }),
    } as const
    return { gate, standing: await stoodAt(ports, asked, judged, to, review) }
  }

  async function looked(
    subject: ReviewSubject,
    signal: AbortSignal,
  ): Promise<ReviewFact | 'let-go'> {
    const { promise: gone, resolve } = Promise.withResolvers<void>()
    const leave = () => resolve()
    signal.addEventListener('abort', leave, { once: true })
    try {
      while (!signal.aborted) {
        const answer = (await look?.(subject)) ?? UNTOLD
        if (answer.kind !== 'reviewing') return answer
        await Promise.race([answer.settled, gone])
      }
      return 'let-go'
    } finally {
      signal.removeEventListener('abort', leave)
    }
  }

  /** `waiting` left out: nobody looks for it, and it is answered that somebody would. */
  return async (
    asked: Asked,
    call: RunningCall,
    destination: string,
    waiting?: ReachWaiting,
  ): Promise<ReachStanding> => {
    let found = await stands(asked, call, destination)
    if (found?.standing.stands === 'reviews' && waiting !== undefined) {
      const { session, raising, signal } = waiting
      const { gate, standing } = found
      if (standing.gate === null) return { stands: 'unavailable' }
      const fact = await looked(
        {
          tenant: asked.tenant,
          session,
          raising,
          gate: standing.gate,
          title: gate.title,
          tool: call.definition.name,
          command: call.command,
          arguments: '{}',
          target: destination,
          where: 'sandbox',
          running: runningOf(call),
        },
        signal,
      )
      if (fact === 'let-go') return { stands: 'unavailable' }
      found = await stands(asked, call, destination, fact)
    }
    if (found === null) return { stands: 'denied' }
    const { gate, standing } = found
    const { stands: now, by, said } = standing
    if (now !== 'allowed') return { stands: now, ...(said === undefined ? {} : { said }) }
    const isKnown = by === 'verdict' && gate.known?.includes(destination) === true
    return { stands: now, by: by ?? 'rule', isKnown }
  }
}
