// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import { sessionTransactionsKey } from '@omne-harness/session-cordis-contract/cordis'
import type { InputId, SessionTransactionPort } from '@omne-harness/session-contract'
import { operationId } from '@omne-harness/session-contract/testing'
import { cancelRun, openLoop } from './loop-world.ts'
import { replyText, type W2World } from './w2-world.ts'
import { intakeAccess, ok } from './world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const INPUT = 'in-1' as InputId
type CommitLog = NonNullable<SessionTransactionPort<unknown>['commitLog']>

async function pauseRun(w: W2World) {
  const { run } = ok(await w.transactions.readWork(intakeAccess))
  if (run.kind !== 'active') throw new Error(`the Run is ${run.kind}`)
  ok(
    await w.transactions.commit({
      access: intakeAccess,
      command: {
        kind: 'finishRun',
        input: {
          ...intakeAccess,
          operation: operationId('pause-1'),
          run: run.run,
          expected: run.revision,
          bounded: { kind: 'unit-paused', interruptions: 3, traced: null },
        },
      },
      guards: [],
    }),
  )
}

const ENDS = { cancelled: (w: W2World) => cancelRun(w, 'cancel-1'), paused: pauseRun } as const

/** Session ends the Run by itself between the commit that took the input and the one that tells of it. */
async function told(
  name: string,
  end: keyof typeof ENDS,
  { replied, attendance }: Readonly<{ replied: boolean; attendance: 'attended' | 'unattended' }>,
) {
  let answer = () => {}
  const held = new Promise<void>(resolve => (answer = resolve))
  const w = await openLoop(worlds, straightLoop(['take', 'model'], { finish: 'end' }), {
    model: () => ({
      parts: [replyText('said', 'an answer')],
      reason: 'stop',
      ...(replied ? {} : { hold: held }),
    }),
    tool: () => ({ content: [] }),
  })
  const port = w.ctx.get(sessionTransactionsKey) as unknown as { commitLog: CommitLog }
  const commitLog = port.commitLog.bind(port)
  const standing = async () => {
    const fate = ok(await w.intake.work.readInputFate({ ...intakeAccess, input: INPUT }))
    const { pending } = ok(await w.transactions.readWork(intakeAccess))
    return { fate, waits: pending.includes(INPUT) }
  }
  const before: { at?: Awaited<ReturnType<typeof standing>> } = {}
  port.commitLog = async input => {
    const tells = input.observation.consequences.some(({ kind }) => kind === 'input-taken')
    if (tells && before.at === undefined) {
      if (replied) await w.until(async () => (await w.logOf(['message.assistant'])).length > 0)
      await ENDS[end](w)
      before.at = await standing()
    }
    return commitLog(input)
  }
  await w.createSession(name, { attendance })
  await w.accept('in-1', 'say something')
  await w.until(async () => (await w.logOf(['run.batch-taken'])).length > 0)
  const after = await standing()
  answer()
  return { before: before.at, after }
}

describe('a take that the log tells after Session ended the Run by itself (#2873 N4-9, SE-33)', () => {
  const answered = (terminal: string) => ({ fate: { kind: 'answered', terminal }, waits: false })
  const gone = { fate: { kind: 'settled', by: 'cancelled' }, waits: false }
  const back = { fate: { kind: 'pending', returnedFrom: expect.any(String) }, waits: true }
  it.each([
    ['cancelled', false, 'attended', gone],
    ['cancelled', true, 'attended', answered('cancelled')],
    ['paused', false, 'attended', back],
    ['paused', true, 'attended', answered('failed')],
    ['paused', false, 'unattended', answered('failed')],
  ] as const)(
    '%s, answered: %s, %s: the input stays where the end put it',
    async (end, replied, attendance, expected) => {
      const name = `told-late-${end}-${String(replied)}-${attendance}`
      const { before, after } = await told(name, end, { replied, attendance })
      expect(after).toMatchObject(expected)
      expect(after).toEqual(before)
    },
  )
})
