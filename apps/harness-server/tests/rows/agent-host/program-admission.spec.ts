import type { NestedActionAdmission, NestedActionVerdict } from '@omne-harness/agent-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import type { Asked, SessionCalls, SlotAccess } from '../../../src/locality/index.ts'
import {
  admitThrough,
  madeBy,
  nestedOps,
  type NestedOp,
} from '../../../src/rows/agent-host/program-admission.ts'

const TENANT = (() => {
  const parsed = tenantCodec.parse(
    JSON.stringify({
      organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
      account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
    }),
  )
  if (!parsed.ok) throw new Error('bad tenant fixture')
  return parsed.value
})()

const ASKED = {
  principal: { who: 'work' },
  tenant: TENANT,
  session: 'ses_1',
  execution: 'exe_1',
  parent: 'act_1',
  ordinal: 2,
  target: {
    definition: { owner: 'o', name: 'n' },
    name: 'Files',
    command: 'read',
    arguments: '{}',
  },
}

type Waiting = { signal: AbortSignal; answer(verdict: NestedActionVerdict): void }

/** The Agent of the holding process: each ask waits until the test answers it, and sees its own wait. */
function agent() {
  const asked: Waiting[] = []
  const nested: NestedActionAdmission<unknown> = {
    admit: input =>
      new Promise(answer => {
        asked.push({ signal: input.signal, answer })
      }),
  }
  return { nested, asked }
}

/** Session calls that hand each call to the ops of the holder as they come, or answer as told. */
function callsOver(
  ops: ReturnType<typeof nestedOps>,
  over?: (op: NestedOp) => Asked<unknown> | undefined,
): SessionCalls<NestedOp> & { sent: NestedOp[] } {
  const sent: NestedOp[] = []
  return {
    sent,
    async call(op, input) {
      sent.push(op)
      const told = over?.(op)
      if (told !== undefined) return told
      return { kind: 'answered', answer: await ops[op](input as SlotAccess) }
    },
    withdraw: () => undefined,
  }
}

const flush = () => new Promise(done => setTimeout(done, 0))

describe('a nested action of a program on another slot is judged where its session is held', () => {
  it('the verdict of the holding Agent comes back as it was given', async () => {
    const { nested, asked } = agent()
    const calls = callsOver(nestedOps(() => nested))
    const verdict = admitThrough(calls, ASKED as never, new AbortController().signal)
    await flush()
    asked[0]!.answer({ kind: 'allowed', releaseTarget: 'here' })
    expect(await verdict).toEqual({ kind: 'allowed', releaseTarget: 'here' })
    expect(calls.sent).toEqual(['admit'])
  })

  it('a program that stops waiting tells the holder, whose wait for that position is withdrawn', async () => {
    const { nested, asked } = agent()
    const calls = callsOver(nestedOps(() => nested))
    const program = new AbortController()
    const verdict = admitThrough(calls, ASKED as never, program.signal)
    await flush()
    expect(asked[0]!.signal.aborted).toBe(false)
    program.abort()
    expect(await verdict).toMatchObject({ kind: 'unanswerable' })
    await flush()
    expect(calls.sent).toEqual(['admit', 'withdraw'])
    expect(asked[0]!.signal.aborted).toBe(true)
  })

  it('asking the same position again keeps one wait, so a withdraw reaches it', async () => {
    const { nested, asked } = agent()
    const ops = nestedOps(() => nested)
    const first = ops.admit(ASKED as never)
    const again = ops.admit(ASKED as never)
    await flush()
    expect(asked[1]!.signal).toBe(asked[0]!.signal)
    await ops.withdraw(ASKED as never)
    expect(asked[0]!.signal.aborted).toBe(true)
    asked[0]!.answer({ kind: 'denied', reason: 'r' })
    asked[1]!.answer({ kind: 'denied', reason: 'r' })
    expect([await first, await again]).toEqual([
      { kind: 'denied', reason: 'r' },
      { kind: 'denied', reason: 'r' },
    ])
  })

  it('a holder that cannot be asked, or an answer that is no verdict, is judged later, never allowed', async () => {
    const { nested } = agent()
    for (const told of [
      { kind: 'unavailable', diagnostic: 'unit_holder_down' },
      { kind: 'unknown', diagnostic: 'unit_holder_unreachable' },
      { kind: 'answered', answer: { kind: 'maybe' } },
    ] as const) {
      const calls = callsOver(
        nestedOps(() => nested),
        () => told,
      )
      expect(await admitThrough(calls, ASKED as never, new AbortController().signal)).toMatchObject(
        { kind: 'unanswerable' },
      )
    }
  })

  it('a holder with no Agent host now answers that it cannot judge', async () => {
    const ops = nestedOps(() => undefined)
    expect(await ops.admit(ASKED as never)).toMatchObject({ kind: 'unanswerable' })
  })
})

describe('whose action a program acts as', () => {
  const consumer = {
    owner: '@omne-harness/agent',
    work: 'exe_1',
    position: 'act_1',
    purpose: 'action',
  }
  const program = { principal: {}, tenant: TENANT, call: 'call-program', request: {} } as never
  const answering = (answer: unknown) => ({ ownerOf: async () => answer as never })

  it('is the action its source finds, and only while that one waits', async () => {
    const found = answering({ ok: { kind: 'waits', consumer } })
    expect(await madeBy(found, program)).toEqual(consumer)
    expect(await madeBy(answering({ ok: { kind: 'ended' } }), program)).toEqual({
      kind: 'denied',
      reason: expect.stringContaining('has answered already'),
    })
  })

  it('is nobody when the source refuses, and is asked again later when it cannot tell', async () => {
    expect(
      await madeBy(answering({ failure: { kind: 'denied', action: 'admit' } }), program),
    ).toMatchObject({ kind: 'denied' })
    const away = { kind: 'unavailable', dependency: 'd', diagnostic: 'down' }
    expect(await madeBy(answering({ failure: away }), program)).toMatchObject({
      kind: 'unanswerable',
    })
    expect(await madeBy(undefined, program)).toMatchObject({ kind: 'unanswerable' })
  })
})
