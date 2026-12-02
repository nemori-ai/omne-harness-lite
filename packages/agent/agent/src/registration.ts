import type {
  Access,
  AgentOperationId,
  AgentRegistrationHandle,
  DurableEvidence,
  Failure,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'

const left = (diagnostic: string): Failure => ({
  kind: 'unavailable',
  owner: 'agentRegistration',
  diagnostic,
})

/** Withdraws the registration of a drained instance: a refusal or a dependency away passes on, any other answer left it registered. */
export async function withdrawRegistration<P>(
  registration: AgentRegistrationHandle<P> | null,
  input: Access<P> & Readonly<{ operation: AgentOperationId; reason: DurableEvidence }>,
): Promise<Outcome<null, Failure>> {
  if (registration === null) return succeed(null)
  let answer: Awaited<ReturnType<AgentRegistrationHandle<P>['withdraw']>>
  try {
    answer = await registration.withdraw(input)
  } catch {
    return fail(left('withdraw threw'))
  }
  if ('failure' in answer) {
    const { failure } = answer
    if (failure.kind === 'denied' || failure.kind === 'unavailable') return answer
    return fail(left(`withdraw answered ${failure.kind}`))
  }
  if (answer.ok === null || answer.ok.state === 'withdrawn') return succeed(null)
  return fail(left(`withdraw left the registration ${answer.ok.state}`))
}
