import type { LoginIdentity } from '@omne-harness/access-cordis-contract'
import { ingressOperations } from '@omne-harness/session-contract'
import { commitCall, refused, type Answer, type Body } from './answers.ts'
import type { RetryRunPorts } from './retry-run.ts'

/** Closes the admission of an input by its accept id; Session answers whether it already took it. */
export async function withdrawInput(
  ports: Pick<RetryRunPorts, 'admit'>,
  login: LoginIdentity,
  body: Body<'withdraw-input'>,
): Promise<Answer<'withdraw-input'>> {
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const { access, tenantText, faces } = admitted
  const { acceptId } = body
  const operation = ingressOperations(tenantText, access.session, acceptId).withdrawal
  const result = await commitCall(() =>
    faces.work.withdrawInput({ ...access, operation, acceptId }),
  )
  if (result === 'unknown') return { outcome: 'unknown' }
  if ('failure' in result) return refused('withdraw-input', result.failure)
  const { kind, receipt } = result.ok
  return { outcome: 'succeeded', body: { kind, recovered: receipt.recovered } }
}
