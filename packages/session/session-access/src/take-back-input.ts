import type { LoginIdentity } from '@omne-harness/access-cordis-contract'
import { fail, type Outcome } from '@omne-harness/operation-result'
import {
  sendAlongLine,
  takeBackOf,
  type CommitReceipt,
  type InputId,
  type SessionFailure,
  type SessionId,
} from '@omne-harness/session-contract'
import { commitCall, refused, type Answer, type Body } from './answers.ts'
import type { RetryRunPorts } from './retry-run.ts'

/** Takes back words that wait in a session, by the identity `read-pending` gives them, also when they went along with its work; Session says whether an agent read them. */
export async function takeBackInput(
  ports: Pick<RetryRunPorts, 'admit'>,
  login: LoginIdentity,
  body: Body<'take-back-input'>,
): Promise<Answer<'take-back-input'>> {
  const input = body.input as InputId
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const takeBackIn = async (
    session: SessionId,
  ): Promise<Outcome<CommitReceipt, SessionFailure>> => {
    const there =
      session === admitted.access.session
        ? admitted
        : await ports.admit(login, body.tenant, session)
    if ('outcome' in there) return fail({ kind: 'denied', action: 'takeBackInput' })
    const { access, faces } = there
    const operation = takeBackOf(access.tenant, access.session, input)
    const result = await commitCall(() => faces.work.takeBackInput({ ...access, operation, input }))
    return result === 'unknown' ? fail({ kind: 'commit-unknown', operation }) : result
  }
  const result = await sendAlongLine(admitted.access.session, takeBackIn)
  if ('ok' in result) return { outcome: 'succeeded', body: { recovered: result.ok.recovered } }
  return result.failure.kind === 'commit-unknown'
    ? { outcome: 'unknown' }
    : refused('take-back-input', result.failure)
}
