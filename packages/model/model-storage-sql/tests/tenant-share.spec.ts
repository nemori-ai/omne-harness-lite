// The tenant share counts the calls whose result no consumer has acknowledged yet (packages/model/SPEC.md,
// 受理与调用身份), as the stored rows count it: what admission and the slot quota read (#2403).
import { describe, expect, it } from 'vitest'
import { decodeDispatchId, type Termination } from '@omne-harness/model-contract'
import type { WriteContext } from '@omne-harness/model-contract/provider'
import { HELD_CALLS_SQL } from '../src/reads.ts'
import { callId, instanceId, opId, proof, sqlCommands, tenantOf, textOf, unbox } from './fixture.ts'

const A = tenantOf('a')
const CALL = callId('unknown')
const LIMITS = {
  scanPageCalls: 2,
  resultPageParts: 1,
  resultPageTargetBytes: 1024,
  readIdleMs: 1000,
  unacknowledgedResults: 1,
}
// What the driver of the next process settles a call with whose transport is gone.
const RUNTIME_LOST: Termination = {
  kind: 'failed',
  fault: {
    cause: 'runtime-lost',
    diagnostic: 'transport-gone-with-its-process',
    upstreamStatus: null,
  },
}

describe('the tenant share in the stored rows', () => {
  it('counts a call whose sending stayed unknown no more once it ended as lost and its result was acknowledged', async () => {
    const { commands, sqlite, core, domain } = sqlCommands([A], { limits: LIMITS })
    const held = () => sqlite.rows(domain, HELD_CALLS_SQL, [textOf(A)])
    const admit = core.admitOf(A, CALL, opId('admit'))
    unbox(await commands.admit(admit))
    const access = { principal: admit.principal, tenant: A, call: CALL }
    const claim = (name: string) =>
      commands.claim({
        ...access,
        instance: instanceId(name),
        operation: opId(`claim-${name}`),
        continuity: proof(CALL),
      })
    let serial = 0
    const write = async (execution: Awaited<ReturnType<typeof claim>>): Promise<WriteContext> => ({
      ...unbox(execution),
      operation: opId(`write-${++serial}`),
      expected: unbox(await commands.loadRecovery(access)).state.revision,
    })
    const first = await claim('first')
    const dispatch = unbox(decodeDispatchId('mdisp_unknown'))
    const supplier = admit.request.suppliers[0]
    unbox(
      await commands.prepareDispatch({
        ...(await write(first)),
        dispatch,
        supplier,
        policyDecision: null,
      }),
    )
    unbox(
      await commands.recordMaterialization({
        ...(await write(first)),
        dispatch,
        receipt: {
          supplier: supplier.adoption,
          representation: admit.request.representation,
          payloadDigest: 'a'.repeat(64),
        },
        window: 'w-1',
      }),
    )
    unbox(await commands.recordSend({ ...(await write(first)), dispatch, state: 'unknown' }))
    expect(held()).toEqual([[1n]])
    const next = await claim('next')
    const settlement = unbox(
      await commands.settle({ ...(await write(next)), termination: RUNTIME_LOST }),
    )
    unbox(
      await commands.handoff({
        ...access,
        operation: opId('ack'),
        result: settlement.version,
        evidence: {
          kind: 'processed',
          completion: proof(`${CALL}/${settlement.version}`, 'consumer'),
        },
      }),
    )
    unbox(await commands.releaseWarmth({ ...access, operation: opId('cool') }))
    const cleaned = unbox(
      await commands.advanceCleanup({ ...unbox(next), operation: opId('cleanup') }),
    )
    expect(held()).toEqual([[0n]])
    expect(cleaned).toMatchObject({ cleanup: 'released' })
    const second = core.admitOf(A, callId('second'), opId('admit-second'))
    expect(unbox(await commands.admit(second)).call).toBe(callId('second'))
  })
})
