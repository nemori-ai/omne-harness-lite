import type { LoginIdentity } from '@omne-harness/access-cordis-contract'
import { takeBackOf, type InputId } from '@omne-harness/session-contract'
import { commitCall, refused, type Answer, type Body } from './answers.ts'
import type { RetryRunPorts } from './retry-run.ts'

/** Takes back words that wait in a session, by the identity `read-pending` gives them; Session says whether an agent read them. */
export async function takeBackInput(
  ports: Pick<RetryRunPorts, 'admit'>,
  login: LoginIdentity,
  body: Body<'take-back-input'>,
): Promise<Answer<'take-back-input'>> {
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const { access, faces } = admitted
  const input = body.input as InputId
  const operation = takeBackOf(access.tenant, access.session, input)
  const result = await commitCall(() => faces.work.takeBackInput({ ...access, operation, input }))
  if (result === 'unknown') return { outcome: 'unknown' }
  if ('failure' in result) return refused('take-back-input', result.failure)
  return { outcome: 'succeeded', body: { recovered: result.ok.recovered } }
}
