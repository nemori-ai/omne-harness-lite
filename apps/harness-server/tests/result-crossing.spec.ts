// A tool result that cannot be saved where its slot is, because the session it is for is held by another process.
import { describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  MALFORMED_RESULT,
  TOOL_RESULT_TOPIC,
  answerToolResults,
  crossingReceiver,
  type ResultReceiverPorts,
  type ResultSenderPorts,
} from '../src/result-crossing.ts'

const TENANT_TEXT =
  '{"organization":"org_1agv4vfym4e07zx6k6nt7md0nr","account":"acc_znvan1y6t8hz4rr91pmkan1cx4"}'
const parsed = tenantCodec.parse(TENANT_TEXT)
if (!parsed.ok) throw new Error('tenant')
const TENANT = parsed.value
const CONSUMER = {
  owner: '@omne-harness/agent',
  work: 'exe_1',
  position: 'act_1',
  purpose: 'action',
}
const KEY = { kind: 'result', producer: 'tool', reference: 'ref-1', result: 'r1' }
const DELIVERY = {
  kind: 'result',
  key: KEY,
  consumer: CONSUMER,
  delivery: 'd-1',
  value: { text: 'done' },
}
const RECEIPT = {
  key: KEY,
  evidence: { owner: '@omne-harness/agent', record: 'x', revision: '1', digest: 'd' },
}
const SAVED = succeed(RECEIPT)
const NOT_HERE = fail({ kind: 'unavailable', dependency: 'journal' })
const pushed = () => ({
  access: { principal: { issuedBy: 'the slot process' }, tenant: TENANT },
  delivery: DELIVERY,
  signal: new AbortController().signal,
})

type Receiver = NonNullable<Parameters<typeof crossingReceiver>[1]>

function receiverAnswering(answer: unknown) {
  const got: unknown[] = []
  const receiver = {
    push: (input: unknown) => {
      got.push(input)
      return Promise.resolve(answer)
    },
  } as unknown as Receiver
  return { receiver, got }
}

function sender(over: Partial<ResultSenderPorts> = {}, replies: readonly unknown[] = []) {
  const asked: unknown[] = []
  const looked: unknown[] = []
  const left = [...replies]
  const ports: ResultSenderPorts = {
    self: 'worker-2',
    sessionOf: (tenant, execution) => {
      looked.push(['session', tenant, execution])
      return Promise.resolve(succeed('ses_1'))
    },
    holderOf: (tenant, session) => {
      looked.push(['holder', tenant, session])
      return Promise.resolve({ owner: 'worker-1', live: true })
    },
    ask: (owner, topic, asking) => {
      asked.push([owner, topic, asking])
      const reply = left.shift()
      if (reply instanceof Error) return Promise.reject(reply)
      return Promise.resolve(reply as never)
    },
    ...over,
  }
  return { ports, asked, looked }
}

const done = (answer: unknown) => ({ kind: 'answered', answer: { kind: 'done', answer } })
const UNREACHED = fail({ kind: 'unavailable', dependency: 'tool-result-crossing' })

describe('a result the receiver of this process saved', () => {
  it('is answered with its receipt: nothing is looked up and nobody else is asked', async () => {
    const { ports, asked, looked } = sender()
    const { receiver, got } = receiverAnswering(SAVED)
    const input = pushed()
    expect(await crossingReceiver(ports, receiver).push(input as never)).toEqual(SAVED)
    expect(got).toEqual([input])
    expect([asked, looked]).toEqual([[], []])
  })
})

describe('a result the receiver of this process could not save', () => {
  it('goes to the process that holds the session now, with the tenant as text and no principal, and its receipt comes back', async () => {
    const { ports, asked, looked } = sender({}, [done(SAVED)])
    const { receiver } = receiverAnswering(NOT_HERE)
    expect(await crossingReceiver(ports, receiver).push(pushed() as never)).toEqual(SAVED)
    expect(looked).toEqual([
      ['session', TENANT_TEXT, 'exe_1'],
      ['holder', TENANT_TEXT, 'ses_1'],
    ])
    expect(asked).toEqual([
      ['worker-1', 'tool.result', { from: 'worker-2', tenant: TENANT_TEXT, delivery: DELIVERY }],
    ])
    expect(TOOL_RESULT_TOPIC).toBe('tool.result')
  })

  it('comes back with whatever the other process answered, a failure as well', async () => {
    const full = fail({ kind: 'backpressured', resource: 'records' })
    const { ports } = sender({}, [done(full)])
    expect(
      await crossingReceiver(ports, receiverAnswering(NOT_HERE).receiver).push(pushed() as never),
    ).toEqual(full)
  })

  it.each([
    [
      'this process holds the session',
      { holderOf: () => Promise.resolve({ owner: 'worker-2', live: true }) },
    ],
    [
      'the holder is not there any more',
      { holderOf: () => Promise.resolve({ owner: 'worker-1', live: false }) },
    ],
    ['nobody holds the session', { holderOf: () => Promise.resolve(null) }],
    ['who holds it cannot be told', { holderOf: () => Promise.resolve(undefined) }],
    [
      'the execution is in no index',
      { sessionOf: () => Promise.resolve(fail({ kind: 'absent' as const })) },
    ],
    [
      'the index cannot be read',
      { sessionOf: () => Promise.resolve(fail({ kind: 'unavailable' as const })) },
    ],
  ] as const)('keeps the answer of its own receiver when %s, and asks nobody', async (_, over) => {
    const { ports, asked } = sender(over)
    expect(
      await crossingReceiver(ports, receiverAnswering(NOT_HERE).receiver).push(pushed() as never),
    ).toEqual(NOT_HERE)
    expect(asked).toEqual([])
  })

  it('keeps the answer of its own receiver when the tenant has no text, and looks nothing up', async () => {
    const { ports, asked, looked } = sender()
    const forged = {
      ...pushed(),
      access: { principal: {}, tenant: JSON.parse(TENANT_TEXT) as never },
    }
    expect(
      await crossingReceiver(ports, receiverAnswering(NOT_HERE).receiver).push(forged as never),
    ).toEqual(NOT_HERE)
    expect([asked, looked]).toEqual([[], []])
  })

  it('follows once when the process it asked says the session is with another, and no further', async () => {
    const elsewhere = (owner: unknown) => ({
      kind: 'answered',
      answer: { kind: 'elsewhere', owner },
    })
    const once = sender({}, [elsewhere('worker-3'), done(SAVED)])
    const { receiver } = receiverAnswering(NOT_HERE)
    expect(await crossingReceiver(once.ports, receiver).push(pushed() as never)).toEqual(SAVED)
    expect(once.asked.map(each => (each as unknown[])[0])).toEqual(['worker-1', 'worker-3'])
    const twice = sender({}, [elsewhere('worker-3'), elsewhere('worker-4'), done(SAVED)])
    expect(await crossingReceiver(twice.ports, receiver).push(pushed() as never)).toEqual(UNREACHED)
    expect(twice.asked).toHaveLength(2)
    for (const back of ['worker-2', 'worker-1', 7, '']) {
      const loop = sender({}, [elsewhere(back), done(SAVED)])
      expect(await crossingReceiver(loop.ports, receiver).push(pushed() as never)).toEqual(
        UNREACHED,
      )
      expect(loop.asked).toHaveLength(1)
    }
  })

  it.each([
    [
      'the other process could not be reached',
      { kind: 'unknown', diagnostic: 'unit_holder_unreachable' },
    ],
    ['its answerer threw', { kind: 'failed', diagnostic: 'boom' }],
    ['it could not tell', { kind: 'answered', answer: { kind: 'unavailable', diagnostic: 'x' } }],
    ['its answer is none this process knows', { kind: 'answered', answer: { kind: 'other' } }],
    ['its answer is no object', { kind: 'answered', answer: 'saved' }],
    ['what it calls done is no outcome', done({ saved: true })],
    ['what it calls done is nothing', done(null)],
    [
      'it could not tell, though it sends an outcome along',
      { kind: 'answered', answer: { kind: 'unavailable', answer: SAVED } },
    ],
    [
      'it could not tell, though it names another process',
      { kind: 'answered', answer: { kind: 'unavailable', owner: 'worker-3' } },
    ],
    ['the asking itself threw', new Error('the link broke')],
  ])(
    'is not known to be saved when %s: unavailable, so the host pushes again later',
    async (_, reply) => {
      const { ports } = sender({}, [reply])
      expect(
        await crossingReceiver(ports, receiverAnswering(NOT_HERE).receiver).push(pushed() as never),
      ).toEqual(UNREACHED)
    },
  )
})

describe('a result for a consumer that has no receiver in this process', () => {
  it('still goes to the process that holds the session; where there is none, the receiver is unavailable', async () => {
    const held = sender({}, [done(SAVED)])
    expect(await crossingReceiver(held.ports, undefined).push(pushed() as never)).toEqual(SAVED)
    const here = sender({ holderOf: () => Promise.resolve({ owner: 'worker-2', live: true }) })
    expect(await crossingReceiver(here.ports, undefined).push(pushed() as never)).toEqual(
      fail({ kind: 'unavailable', dependency: 'tool-result-receiver' }),
    )
  })
})

describe('a result another process sends to this one', () => {
  const THERE = { issuedBy: 'the session process' }
  const asking = (over: Record<string, unknown> = {}) => ({
    from: 'worker-2',
    tenant: TENANT_TEXT,
    delivery: DELIVERY,
    ...over,
  })
  const holding = (over: Partial<ResultReceiverPorts> = {}): ResultReceiverPorts => ({
    self: 'worker-1',
    tenantOf: text => {
      if (typeof text !== 'string') throw new Error('asked with what is no text')
      return text === TENANT_TEXT ? TENANT : undefined
    },
    sessionOf: () => Promise.resolve(succeed('ses_1')),
    holderOf: () => Promise.resolve({ owner: 'worker-1', live: true }),
    principalFor: () => THERE,
    ...over,
  })

  it('is pushed to the receiver registered for its consumer, under a principal of this process, and the outcome is answered', async () => {
    const { receiver, got } = receiverAnswering(SAVED)
    const owners: string[] = []
    const looked: unknown[] = []
    const ports = holding({
      sessionOf: (tenant, execution) => {
        looked.push([tenant, execution])
        return Promise.resolve(succeed('ses_1'))
      },
      holderOf: (tenant, session) => {
        looked.push([tenant, session])
        return Promise.resolve({ owner: 'worker-1', live: true })
      },
    })
    const answer = answerToolResults(ports, owner => {
      owners.push(owner)
      return receiver
    })
    expect(await answer(asking())).toEqual({ kind: 'done', answer: SAVED })
    expect(owners).toEqual(['@omne-harness/agent'])
    expect(looked).toEqual([
      [TENANT_TEXT, 'exe_1'],
      [TENANT_TEXT, 'ses_1'],
    ])
    expect(got).toHaveLength(1)
    const input = got[0] as { access: unknown; delivery: unknown; signal: AbortSignal }
    expect([input.access, input.delivery]).toEqual([{ principal: THERE, tenant: TENANT }, DELIVERY])
    expect(input.signal.aborted).toBe(false)
  })

  it('answers where the session is when another process holds it, and pushes nothing', async () => {
    const { receiver, got } = receiverAnswering(SAVED)
    const ports = holding({ holderOf: () => Promise.resolve({ owner: 'worker-3', live: true }) })
    expect(await answerToolResults(ports, () => receiver)(asking())).toEqual({
      kind: 'elsewhere',
      owner: 'worker-3',
    })
    expect(got).toEqual([])
  })

  it.each([
    [
      'nobody holds the session',
      { holderOf: () => Promise.resolve(null) },
      'nobody holds the session',
    ],
    [
      'its holder is not there any more',
      { holderOf: () => Promise.resolve({ owner: 'worker-3', live: false }) },
      'nobody holds the session',
    ],
    [
      'this process held it and is said to be gone',
      { holderOf: () => Promise.resolve({ owner: 'worker-1', live: false }) },
      'nobody holds the session',
    ],
    [
      'who holds it cannot be told',
      { holderOf: () => Promise.resolve(undefined) },
      'who holds the session cannot be told',
    ],
    [
      'the execution is in no index yet',
      { sessionOf: () => Promise.resolve(fail({ kind: 'absent' as const })) },
      'the session of the execution is absent',
    ],
    [
      'this process has no principal for the tenant',
      { principalFor: () => undefined },
      'this process has no principal for the tenant',
    ],
  ] as const)('says it cannot tell, and pushes nothing, when %s', async (_, over, diagnostic) => {
    const { receiver, got } = receiverAnswering(SAVED)
    expect(await answerToolResults(holding(over), () => receiver)(asking())).toEqual({
      kind: 'unavailable',
      diagnostic,
    })
    expect(got).toEqual([])
  })

  it('says it cannot tell when no receiver is registered for the consumer', async () => {
    expect(await answerToolResults(holding(), () => undefined)(asking())).toEqual({
      kind: 'unavailable',
      diagnostic: 'no receiver is registered for the consumer',
    })
  })

  it.each([
    ['nothing', null],
    ['a tenant that does not parse', asking({ tenant: 'nobody' })],
    ['a tenant that is no text', asking({ tenant: 7 })],
    ['nobody who sends', asking({ from: 7 })],
    ['no delivery', asking({ delivery: null })],
    ['a delivery with no consumer', asking({ delivery: { kind: 'result' } })],
    ['a consumer with no owner', asking({ delivery: { consumer: { work: 'exe_1' } } })],
    ['a consumer with no execution', asking({ delivery: { consumer: { owner: 'a', work: 7 } } })],
  ])(
    'throws at %s, saying what a crossing result names, and asks nothing of its ports',
    async (_, bad) => {
      const never = () => Promise.reject(new Error('not asked'))
      const answer = answerToolResults(
        holding({ sessionOf: never, holderOf: never }),
        () => undefined,
      )
      await expect(answer(bad)).rejects.toThrow(new TypeError(MALFORMED_RESULT))
      expect(MALFORMED_RESULT).toBe(
        'a tool result that crosses names who sends it, a tenant, and a delivery with its consumer',
      )
    },
  )
})
