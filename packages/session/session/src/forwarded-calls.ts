import { succeed } from '@omne-harness/operation-result'
import type {
  ForwardedCall,
  Reply,
  SessionCallControl,
  SessionCallStates,
  SessionOperationId,
} from '@omne-harness/session-contract'
import type { Current } from './dependencies.ts'
import type { SessionRef } from './scheduling.ts'

/** What the called side says now; with nobody to ask there is no call to speak of. */
export async function forwardedCallsOf(
  states: Current<SessionCallStates>,
  session: SessionRef,
  scope: string,
): Reply<readonly ForwardedCall[]> {
  return (await states.current()?.forwarded({ ...session, scope })) ?? succeed([])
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
