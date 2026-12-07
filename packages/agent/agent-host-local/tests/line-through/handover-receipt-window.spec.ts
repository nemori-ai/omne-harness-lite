// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import {
  creation,
  operationId,
  ordinaryInput,
  sessionId,
} from '@omne-harness/session-contract/testing'
import {
  SESSION,
  TENANT,
  INPUT_TEXT,
  intakeAccess,
  ok,
  openLineWorld,
  withAd02AndHandoff,
  type LineWorld,
  type LineWorldOptions,
} from './world.ts'
import { sessionOnlyRollbackExplained } from './cp3-rollbacks.ts'

const worlds: LineWorld[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

async function until(probe: () => boolean | Promise<boolean>, ms = 20_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await probe())) {
    if (Date.now() > end) throw new Error('the condition never held')
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

type Storage = Parameters<NonNullable<LineWorldOptions['wrapStorage']>>[0]

/**
 * Orders two commits without load: the receipt of the hand-over is kept back until the first
 * interpretation of an Agent event is on its way, and that interpretation is kept back until the
 * receipt was answered once. So the receipt lands after the Agent took the input and before the
 * Session read that it did.
 */
function receiptInTheWindow() {
  const interpreting = Promise.withResolvers<void>()
  const answered = Promise.withResolvers<void>()
  const offers: { operation: string; kind: string }[] = []
  let opened = false
  let receipt: string | null = null
  const wrapStorage = (storage: Storage): Storage => ({
    ...storage,
    commit: async (request, options) => {
      const operation = String(request.identity.operation)
      const participants = request.commands.map(item => item.participant)
      const forward = () => storage.commit(request, options)
      if (operation.startsWith('ad02_') && receipt !== null && offers.length === 0) {
        interpreting.resolve()
        await answered.promise
        return forward()
      }
      const sessionOnly = !participants.includes('execution-record')
      const isReceipt = sessionOnly && operation.startsWith('sop_') && opened
      if (isReceipt && (receipt === null || receipt === operation)) {
        if (receipt === null) {
          receipt = operation
          await interpreting.promise
        }
        const result = await forward()
        offers.push({ operation, kind: result.kind })
        answered.resolve()
        return result
      }
      const result = await forward()
      if (participants.includes('execution-record') && participants.includes('session'))
        opened = opened || result.kind === 'committed'
      return result
    },
  })
  return { wrapStorage, offers }
}

describe('the receipt of a hand-over that lands after the Agent took the input and before the Session read it', () => {
  it('is rolled back for now; once the Session read that the input was taken the receipt is void, and nobody commits again for it', async () => {
    const ordering = receiptInTheWindow()
    const w = await openLineWorld({ ...withAd02AndHandoff(), wrapStorage: ordering.wrapStorage })
    worlds.push(w)
    w.bindings.controls.bind(TENANT, sessionId(SESSION))
    ok(
      await w.intake.management.create({
        ...intakeAccess,
        operation: operationId('window-create'),
        creation: creation(),
      }),
    )
    ok(
      await w.intake.work.accept({
        ...intakeAccess,
        operation: operationId('window-accept'),
        value: ordinaryInput('window-input', INPUT_TEXT),
      }),
    )

    await until(() => ordering.offers.length >= 1)
    expect(ordering.offers[0]?.kind).toBe('rolled_back')
    const first = w.commits.findIndex(seen => seen.handover?.input === 'window-input')
    expect(w.commits[first]?.result.kind).toBe('rolled_back')
    expect(JSON.stringify(w.commits[first]?.result)).toContain(
      'committedConsequences: required original material is missing',
    )

    const pendingNow = async () => ok(await w.transactions.readWork(intakeAccess)).pending
    await until(async () => !(await pendingNow()).some(input => String(input) === 'window-input'))
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(ordering.offers).toHaveLength(1)
    expect(
      sessionOnlyRollbackExplained(
        w.commits,
        first,
        () => null,
        () => false,
      ),
    ).toBe(true)
    expect(
      sessionOnlyRollbackExplained(
        w.commits,
        first,
        () => null,
        () => true,
      ),
    ).toBe(false)
  })
})
