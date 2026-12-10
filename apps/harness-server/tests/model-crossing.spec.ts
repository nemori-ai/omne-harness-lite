// A model call that crosses to the process of its slot, and its result that crosses back: the same way as a tool's, in the model's words.
import { describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ModelRuntime } from '@omne-harness/model-contract'
import {
  MALFORMED_MODEL_CROSSING,
  MALFORMED_MODEL_RESULT,
  MODEL_CALL_TOPIC,
  MODEL_RESULT_TOPIC,
  answerModelCalls,
  answerModelResults,
  crossingModelCalls,
  crossingModelReceiver,
  modelProbing,
} from '../src/model-crossing.ts'
import { UNNAMED_CALL } from '../src/call-location.ts'
import { encodeModelInvocationRef } from '@omne-harness/model-contract'

const TENANT_TEXT =
  '{"organization":"org_1agv4vfym4e07zx6k6nt7md0nr","account":"acc_znvan1y6t8hz4rr91pmkan1cx4"}'
const parsed = tenantCodec.parse(TENANT_TEXT)
if (!parsed.ok) throw new Error('tenant')
const TENANT = parsed.value
const HERE = { principal: { work: 'ses_1' }, tenant: TENANT }
const THERE = { issuedBy: 'the slot process', work: 'ses_1' }
const sessionOf = (principal: unknown): string | undefined =>
  (principal as { work?: string } | null)?.work
const OPS = ['admit', 'inspect', 'contact', 'dispatches', 'cancel'] as const
type Calls = ModelRuntime<unknown>['calls']

function scripted() {
  const seen: unknown[] = []
  const calls = Object.fromEntries(
    OPS.map(op => [
      op,
      (input: unknown) => {
        seen.push([op, input])
        return Promise.resolve(succeed({ answered: op }))
      },
    ]),
  ) as unknown as Calls
  return { calls, seen }
}

const holding = { owner: 'worker-1', live: true }
const callee = (holder: unknown = holding) => ({
  tenantOf: (text: string) => (text === TENANT_TEXT ? TENANT : undefined),
  holderOf: () => Promise.resolve(holder as never),
  principalFor: () => Promise.resolve(THERE),
})

function crossed(reply?: unknown, where: string | null = 'worker-2') {
  const slot = scripted()
  const here = scripted()
  const asked: unknown[] = []
  const answerer = answerModelCalls(callee(), slot.calls)
  const calls = crossingModelCalls(
    {
      self: 'worker-1',
      sessionOf,
      where: () => Promise.resolve(where ?? undefined),
      ask: async (owner, topic, asking) => {
        asked.push([owner, topic, asking])
        if (reply !== undefined) return reply as never
        return { kind: 'answered', answer: JSON.parse(JSON.stringify(await answerer(asking))) }
      },
    },
    here.calls,
  )
  return { calls, slot, here, asked }
}

describe('a model call whose slot is in another process', () => {
  it('carries each of the five operations by its name, with the tenant as text, the session and no principal', async () => {
    const { calls, slot, here, asked } = crossed()
    for (const op of OPS)
      expect(await calls[op]({ ...HERE, at: op } as never)).toEqual(succeed({ answered: op }))
    expect(asked[0]).toEqual([
      'worker-2',
      'model.call',
      {
        from: 'worker-1',
        tenant: TENANT_TEXT,
        session: 'ses_1',
        op: 'admit',
        input: { at: 'admit' },
      },
    ])
    expect(slot.seen).toEqual(OPS.map(op => [op, { principal: THERE, tenant: TENANT, at: op }]))
    expect(here.seen).toEqual([])
    expect(MODEL_CALL_TOPIC).toBe('model.call')
  })

  it('stays with the runtime of this process when its slot is here', async () => {
    const { calls, here, asked } = crossed(undefined, null)
    for (const op of OPS) await calls[op]({ ...HERE, at: op } as never)
    expect(here.seen).toEqual(OPS.map(op => [op, { ...HERE, at: op }]))
    expect(asked).toEqual([])
  })

  it('answers every operation as unavailable when the answer did not come, and as denied when the one that asks does not hold the session', async () => {
    const lost = crossed({ kind: 'unknown', diagnostic: 'unit_holder_unreachable' })
    const denied = crossed({ kind: 'answered', answer: { kind: 'refused', why: 'not-holder' } })
    for (const op of OPS) {
      expect(await lost.calls[op](HERE as never)).toEqual(
        fail({
          kind: 'unavailable',
          dependency: 'model-call-crossing',
          diagnostic: 'unit_holder_unreachable',
        }),
      )
      expect(await denied.calls[op](HERE as never)).toEqual(
        fail({ kind: 'denied', action: 'model-call-crossing' }),
      )
    }
  })
})

describe('what the slot process does with a model call another process sends', () => {
  const asking = (op: unknown) => ({
    from: 'worker-1',
    tenant: TENANT_TEXT,
    session: 'ses_1',
    op,
    input: {},
  })

  it('refuses when the one that asks does not hold the session, and does nothing', async () => {
    const slot = scripted()
    const answer = answerModelCalls(callee({ owner: 'worker-3', live: true }), slot.calls)
    for (const op of OPS)
      expect(await answer(asking(op))).toEqual({ kind: 'refused', why: 'not-holder' })
    expect(slot.seen).toEqual([])
  })

  it.each(['invoke', 'constructor', 'toString', '', 7, null, ['admit']])(
    'throws at the operation %j, which is none a model call carries',
    async op => {
      const slot = scripted()
      await expect(answerModelCalls(callee(), slot.calls)(asking(op))).rejects.toThrow(
        new TypeError(MALFORMED_MODEL_CROSSING),
      )
      expect(slot.seen).toEqual([])
      expect(MALFORMED_MODEL_CROSSING).toBe(
        'a model call that crosses names who asks, a tenant, a session, an operation and its input',
      )
    },
  )
})

describe('a model result its own process cannot save', () => {
  const CONSUMER = { owner: '@omne-harness/agent', work: 'exe_1', position: 'c1', purpose: 'model' }
  const DELIVERY = { kind: 'result', key: { kind: 'result', call: 'm1' }, consumer: CONSUMER }
  const SAVED = succeed({ key: DELIVERY.key, evidence: { owner: 'x' } })
  const NOT_HERE = fail({ kind: 'unavailable', dependency: 'journal' })
  const pushed = { access: HERE, delivery: DELIVERY, signal: new AbortController().signal }
  const receiverAnswering = (answer: unknown) => {
    const got: unknown[] = []
    const receiver = { push: (input: unknown) => (got.push(input), Promise.resolve(answer)) }
    return { receiver: receiver as never, got }
  }
  const sender = (reply: unknown) => {
    const asked: unknown[] = []
    return {
      asked,
      ports: {
        self: 'worker-2',
        sessionOf: (told: { principal: unknown }) => sessionOf(told.principal),
        holderOf: () => Promise.resolve(holding),
        ask: (owner: string, topic: string, asking: unknown) => {
          asked.push([owner, topic, asking])
          return Promise.resolve(reply as never)
        },
      },
    }
  }

  it('goes to the process that holds the session on the topic of model results, and its receipt comes back', async () => {
    const { ports, asked } = sender({ kind: 'answered', answer: { kind: 'done', answer: SAVED } })
    const { receiver } = receiverAnswering(NOT_HERE)
    expect(await crossingModelReceiver(ports, receiver).push(pushed as never)).toEqual(SAVED)
    expect(asked).toEqual([
      [
        'worker-1',
        'model.result',
        { from: 'worker-2', tenant: TENANT_TEXT, session: 'ses_1', delivery: DELIVERY },
      ],
    ])
    expect(MODEL_RESULT_TOPIC).toBe('model.result')
  })

  it('is unavailable to the host, in the name of the model crossing, when the other process was not reached', async () => {
    const { ports } = sender({ kind: 'unknown', diagnostic: 'unit_holder_unreachable' })
    expect(
      await crossingModelReceiver(ports, receiverAnswering(NOT_HERE).receiver).push(
        pushed as never,
      ),
    ).toEqual(fail({ kind: 'unavailable', dependency: 'model-result-crossing' }))
  })

  it('is saved by the receiver of its consumer in the process that holds the session; a result that names no consumer is thrown at', async () => {
    const { receiver, got } = receiverAnswering(SAVED)
    const ports = { self: 'worker-1', ...callee() }
    const answer = answerModelResults(ports, owner =>
      owner === CONSUMER.owner ? receiver : undefined,
    )
    const sent = { from: 'worker-2', tenant: TENANT_TEXT, session: 'ses_1', delivery: DELIVERY }
    expect(await answer(sent)).toEqual({ kind: 'done', answer: SAVED })
    expect((got[0] as { access: unknown }).access).toEqual({ principal: THERE, tenant: TENANT })
    await expect(answer({ ...sent, delivery: {} })).rejects.toThrow(
      new TypeError(MALFORMED_MODEL_RESULT),
    )
    expect(MALFORMED_MODEL_RESULT).toBe(
      'a model result that crosses names who sends it, a tenant, a session, and a delivery with its consumer',
    )
  })
})

describe('how another slot is asked whether it admitted a model call', () => {
  const asked = (op: string, input: Record<string, unknown>) => ({
    op,
    tenant: TENANT,
    session: 'ses_1',
    input,
  })
  const minted = encodeModelInvocationRef({
    tenant: TENANT,
    call: 'mcall_1' as never,
    admission: 'mop_1' as never,
  })
  if (!('ok' in minted)) throw new Error('reference')
  const MINTED = minted.ok

  it('asks after an admission by the reference its call and operation make, and names the call', () => {
    const admitting = asked('admit', { call: 'mcall_1', operation: 'mop_1', request: {} })
    expect(modelProbing.probe(admitting)).toMatchObject({
      op: 'contact',
      input: { reference: MINTED },
    })
    expect(modelProbing.callOf?.(admitting)).toBe('mcall_1')
  })

  it('asks after a look or a question by the reference it carries, and names the call that reference is of', () => {
    for (const op of ['inspect', 'contact']) {
      const about = asked(op, { reference: MINTED })
      expect(modelProbing.probe(about)).toMatchObject({
        op: 'contact',
        input: { reference: MINTED },
      })
      expect(modelProbing.callOf?.(about)).toBe('mcall_1')
    }
    expect(modelProbing.callOf?.(asked('inspect', { reference: 'no reference' }))).toBeUndefined()
  })

  it('asks nobody for a cancel or the records of dispatches, which name only the call', () => {
    for (const op of ['cancel', 'dispatches']) {
      const about = asked(op, { call: 'mcall_1', operation: 'mop_c' })
      expect(modelProbing.probe(about)).toBeUndefined()
      expect(modelProbing.callOf?.(about)).toBe('mcall_1')
    }
  })

  it.each([
    [
      'an admission whose call and operation make no reference',
      asked('admit', { call: 'x y', operation: 7 }),
    ],
    ['a look whose reference is no text', asked('inspect', { reference: 7 })],
  ])('cannot ask after %s', (_, about) => {
    expect(() => modelProbing.probe(about)).toThrow(new Error(UNNAMED_CALL))
  })

  it('reads the answer: admitted unless the slot says it never admitted the call; untold for a failure', () => {
    const took = modelProbing.probe(asked('contact', { reference: MINTED }))?.took
    expect(
      ['holding', 'settled', 'lost', 'unknown', 'not-accepted'].map(kind =>
        took?.(succeed({ kind })),
      ),
    ).toEqual([true, true, true, true, false])
    expect(took?.(fail({ kind: 'unavailable' }))).toBeUndefined()
  })
})
