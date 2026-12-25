import { expectedRevision } from '@omne-harness/session-contract'
import { evidence, operationId, succeeded } from '@omne-harness/session-contract/testing'
import { TENANT_A, type Harness } from './harness.ts'

/** The Run of `session-1` ends as its execution reports it, or a person stops it. */
export async function endRun(
  h: Harness,
  how: 'completed' | 'stopped' = 'completed',
): Promise<void> {
  const snapshot = succeeded(await h.backend.transactions.readWork(h.access()), 'read')
  if (snapshot.run.kind !== 'active') throw new Error('expected an active Run')
  const { run } = snapshot.run
  const asked = { ...h.access(), operation: operationId('end'), run }
  if (how === 'stopped') {
    succeeded(await h.faces('maintainer').work.cancelRun({ ...asked, urgency: 'graceful' }), how)
    return
  }
  const { receipt } = succeeded(
    await h.faces('coordinator').work.finishRun({
      ...asked,
      expected: expectedRevision(snapshot, 'finishRun'),
      bounded: { kind: 'uninterpretable', evidence: evidence('uninterpretable') },
    }),
    how,
  )
  h.instance.committed({
    tenant: TENANT_A,
    session: h.access().session,
    revision: receipt.revision,
    source: receipt.source,
    kinds: ['run.terminal'],
  })
}
