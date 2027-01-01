import { fail, succeed } from '@omne-harness/operation-result'
import type {
  ForwardedCall,
  Reply,
  SessionAccess,
  SessionCallControl,
  SessionCallerClass,
  SessionCallStates,
  SessionOperationId,
  SessionWork,
} from '@omne-harness/session-contract'
import type { Current } from './dependencies.ts'
import { messageOf, OWNERS, unavailable } from './failures.ts'
import type { Reads } from './reads.ts'
import type { SessionRef } from './scheduling.ts'

/** What the called side says now; with nobody to ask there is no call to speak of. */
export async function forwardedCallsOf(
  states: Current<SessionCallStates>,
  session: SessionRef,
  scope: string,
): Reply<readonly ForwardedCall[]> {
  try {
    return (await states.current()?.forwarded({ ...session, scope })) ?? succeed([])
  } catch (error) {
    return fail(unavailable(OWNERS.session, `callStates threw: ${messageOf(error)}`))
  }
}

/** Asks every call that was left under the scope to end; answers whether none is left. */
export async function withdrawForwarded(
  ports: Readonly<{ control: Current<SessionCallControl>; states: Current<SessionCallStates> }>,
  session: SessionRef,
  { archive, scope }: Readonly<{ archive: SessionOperationId; scope: string }>,
): Promise<boolean> {
  const left = await forwardedCallsOf(ports.states, session, scope)
  if ('failure' in left) return false
  const control = ports.control.current()
  await Promise.all(
    left.ok.map(({ producer }) =>
      control?.control({ ...session, control: archive, producer, intent: 'withdraw' }),
    ),
  )
  return left.ok.length === 0
}

export type LeftCalls<P> = (value: SessionAccess<P>) => Promise<readonly ForwardedCall[]>

/** The calls that were left under the present scope of the thread, as Tool tells of them now; none when it cannot. */
export function leftCallsOf<P>(
  reads: Reads<P>,
  caller: SessionCallerClass,
  states: Current<SessionCallStates>,
): LeftCalls<P> {
  return async ({ principal, tenant, session }) => {
    const access = { principal, tenant, session }
    const binding = await reads.session(caller, 'readBackgroundCalls', access, view =>
      view.readCurrentScope(access),
    )
    if ('failure' in binding || binding.ok === null) return []
    const left = await forwardedCallsOf(states, { tenant, session }, binding.ok.scope)
    return 'ok' in left ? left.ok : []
  }
}

/** The stop of a call the log does not know goes to Tool, when a call of the thread made it and left it. */
export function stoppingLeft<P>(
  stopCall: SessionWork<P>['stopCall'],
  leftCalls: LeftCalls<P>,
  control: Current<SessionCallControl>,
): SessionWork<P>['stopCall'] {
  return async value => {
    const answer = await stopCall(value)
    if ('failure' in answer || answer.ok.answer.kind !== 'not-found') return answer
    const { tenant, session, operation, producer } = value
    const left = (await leftCalls(value)).find(
      item => producer.kind === 'tool' && item.producer.call === producer.call,
    )
    if (left === undefined) return answer
    const sent = await control.current()?.control({
      tenant,
      session,
      control: operation,
      producer: left.producer,
      intent: 'stop',
    })
    if (sent === undefined || 'failure' in sent) return sent ?? answer
    return succeed({ ...answer.ok, answer: { kind: 'handed-to-tool' as const } })
  }
}
