// A tool call that crosses from the process that holds a session to the one that holds the slot, and back.
import { describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  MALFORMED_CROSSING,
  TOOL_CALL_TOPIC,
  answerToolCalls,
  crossingTools,
  type CalleePorts,
  type CallerPorts,
  type CrossedTools,
} from '../src/call-crossing.ts'

const TENANT_TEXT =
  '{"organization":"org_1agv4vfym4e07zx6k6nt7md0nr","account":"acc_znvan1y6t8hz4rr91pmkan1cx4"}'
const parsed = tenantCodec.parse(TENANT_TEXT)
if (!parsed.ok) throw new Error('tenant')
const TENANT = parsed.value
const HERE = { principal: { issuedBy: 'the session process' }, tenant: TENANT }
const THERE = { issuedBy: 'the slot process' }
const CONSUMER = {
  owner: '@omne-harness/agent',
  work: 'exe_1',
  position: 'act_1',
  purpose: 'action',
}
const REQUEST = { consumer: CONSUMER, tool: 'Files', arguments: { command: 'list' } }
const REFERENCE = '["tool-invocation",2,"call-1","admit-1"]'

type Seen = { op: string; input: Record<string, unknown> }

/** The runtime of one process: it records what it was asked and answers by the script. */
function scripted(answers: Partial<Record<string, unknown>> = {}) {
  const seen: Seen[] = []
  const answer = (op: string, fallback: unknown) => (input: Record<string, unknown>) => {
    seen.push({ op, input })
    return Promise.resolve(Object.hasOwn(answers, op) ? answers[op] : fallback)
  }
  const tools = {
    invoke: answer('invoke', {
      kind: 'accepted',
      reference: REFERENCE,
      state: 's',
      recovered: false,
    }),
    queries: {
      contact: answer('contact', succeed({ kind: 'holding' })),
      queryOperation: answer('queryOperation', succeed({ kind: 'not-committed' })),
    },
    commands: {
      control: answer('control', { kind: 'committed', operation: 'op-1', receipt: { at: 1 } }),
    },
  } as unknown as CrossedTools
  return { tools, seen }
}

const callee = (over: Partial<CalleePorts> = {}): CalleePorts => ({
  tenantOf: text => {
    if (typeof text !== 'string') throw new Error('asked with what is no text')
    return text === TENANT_TEXT ? TENANT : undefined
  },
  consumerOf: () => Promise.resolve(succeed(CONSUMER)),
  sessionOf: () => Promise.resolve(succeed('ses_1')),
  holderOf: () => Promise.resolve({ owner: 'worker-1', live: true }),
  principalFor: () => THERE,
  ...over,
})

/** The session process asks; the slot process answers through its own ports, as over the wire. */
function crossed(
  slot: ReturnType<typeof scripted>,
  ports: CalleePorts = callee(),
  where: CallerPorts['where'] = () => Promise.resolve('worker-2'),
) {
  const asked: unknown[] = []
  const answerer = answerToolCalls(ports, slot.tools)
  const here = scripted()
  const tools = crossingTools(
    {
      self: 'worker-1',
      where,
      ask: async (owner, topic, asking) => {
        asked.push([owner, topic, asking])
        return { kind: 'answered', answer: JSON.parse(JSON.stringify(await answerer(asking))) }
      },
    },
    here.tools,
  )
  return { tools, here, asked }
}

describe('a tool call whose slot is in this process', () => {
  it('goes to the runtime of this process as it came, and nothing is asked of another', async () => {
    const slot = scripted()
    const { tools, here, asked } = crossed(slot, callee(), () => Promise.resolve(undefined))
    const invoked = await tools.invoke({ ...HERE, request: REQUEST } as never)
    await tools.queries.contact({ ...HERE, reference: REFERENCE } as never)
    await tools.commands.control({ ...HERE, reference: REFERENCE, intent: 'cancel' } as never)
    await tools.queries.queryOperation({ ...HERE, operation: 'op-1' } as never)
    expect(invoked).toEqual({
      kind: 'accepted',
      reference: REFERENCE,
      state: 's',
      recovered: false,
    })
    expect(here.seen.map(each => each.op)).toEqual([
      'invoke',
      'contact',
      'control',
      'queryOperation',
    ])
    expect(here.seen[0]?.input).toEqual({ ...HERE, request: REQUEST })
    expect([asked, slot.seen]).toEqual([[], []])
    const own = crossed(slot, callee(), () => Promise.resolve('worker-1'))
    await own.tools.invoke({ ...HERE, request: REQUEST } as never)
    expect([own.here.seen.length, own.asked]).toEqual([1, []])
  })
})

describe('a tool call whose slot is in another process', () => {
  it('is asked of that process with the tenant as text and no principal, and its answer comes back as it was given', async () => {
    const slot = scripted()
    const { tools, here, asked } = crossed(slot)
    expect(await tools.invoke({ ...HERE, request: REQUEST } as never)).toEqual({
      kind: 'accepted',
      reference: REFERENCE,
      state: 's',
      recovered: false,
    })
    expect(asked).toEqual([
      [
        'worker-2',
        'tool.call',
        { from: 'worker-1', tenant: TENANT_TEXT, op: 'invoke', input: { request: REQUEST } },
      ],
    ])
    expect(here.seen).toEqual([])
    expect(slot.seen).toEqual([
      { op: 'invoke', input: { principal: THERE, tenant: TENANT, request: REQUEST } },
    ])
  })

  it('asks where the call is with the operation, the tenant and what the call names, and not with the principal', async () => {
    const places: unknown[] = []
    const { tools } = crossed(scripted(), callee(), asked => {
      places.push(asked)
      return Promise.resolve('worker-2')
    })
    await tools.queries.contact({ ...HERE, reference: REFERENCE } as never)
    expect(places).toEqual([{ op: 'contact', tenant: TENANT, input: { reference: REFERENCE } }])
    expect(TOOL_CALL_TOPIC).toBe('tool.call')
    expect(MALFORMED_CROSSING).toBe(
      'a tool call that crosses names who asks, a tenant, an operation and what it is about',
    )
  })

  it('carries each of the four operations, each with what it names', async () => {
    const slot = scripted()
    const { tools } = crossed(slot)
    expect(await tools.queries.contact({ ...HERE, reference: REFERENCE } as never)).toEqual(
      succeed({ kind: 'holding' }),
    )
    expect(
      await tools.commands.control({ ...HERE, reference: REFERENCE, intent: 'cancel' } as never),
    ).toEqual({ kind: 'committed', operation: 'op-1', receipt: { at: 1 } })
    expect(await tools.queries.queryOperation({ ...HERE, operation: 'op-1' } as never)).toEqual(
      succeed({ kind: 'not-committed' }),
    )
    expect(slot.seen).toEqual([
      { op: 'contact', input: { principal: THERE, tenant: TENANT, reference: REFERENCE } },
      {
        op: 'control',
        input: { principal: THERE, tenant: TENANT, reference: REFERENCE, intent: 'cancel' },
      },
      { op: 'queryOperation', input: { principal: THERE, tenant: TENANT, operation: 'op-1' } },
    ])
  })
})

describe('what the slot process checks before it does what it was asked', () => {
  const asking = (op: string, input: unknown, from = 'worker-1') => ({
    from,
    tenant: TENANT_TEXT,
    op,
    input,
  })

  it('takes the session of the call from its own record of the call, not from the one who asks', async () => {
    const slot = scripted()
    const looked: unknown[] = []
    const ports = callee({
      consumerOf: (tenant, reference) => {
        looked.push(['consumer', tenant, reference])
        return Promise.resolve(succeed(CONSUMER))
      },
      sessionOf: (tenant, execution) => {
        looked.push(['session', tenant, execution])
        return Promise.resolve(succeed('ses_1'))
      },
      holderOf: (tenant, session) => {
        looked.push(['holder', tenant, session])
        return Promise.resolve({ owner: 'worker-1', live: true })
      },
    })
    const answer = answerToolCalls(ports, slot.tools)
    await answer(asking('invoke', { request: REQUEST }))
    await answer(asking('contact', { reference: REFERENCE }))
    expect(looked).toEqual([
      ['session', TENANT_TEXT, 'exe_1'],
      ['holder', TENANT_TEXT, 'ses_1'],
      ['consumer', TENANT, REFERENCE],
      ['session', TENANT_TEXT, 'exe_1'],
      ['holder', TENANT_TEXT, 'ses_1'],
    ])
  })

  it.each([
    ['another process holds the session', { owner: 'worker-3', live: true }],
    ['the one that asks held it and is not there any more', { owner: 'worker-1', live: false }],
    ['nobody holds it', null],
  ])('refuses, and does nothing, when %s', async (_, holder) => {
    const slot = scripted()
    const answer = answerToolCalls(callee({ holderOf: () => Promise.resolve(holder) }), slot.tools)
    for (const [op, input] of [
      ['invoke', { request: REQUEST }],
      ['contact', { reference: REFERENCE }],
      ['control', { reference: REFERENCE, intent: 'cancel' }],
    ] as const)
      expect(await answer(asking(op, input))).toEqual({ kind: 'refused', why: 'not-holder' })
    expect(slot.seen).toEqual([])
  })

  it.each([
    [
      'who holds the session cannot be told',
      { holderOf: () => Promise.resolve(undefined) },
      'who holds the session cannot be told',
    ],
    [
      'the session of the execution cannot be read',
      { sessionOf: () => Promise.resolve(fail({ kind: 'unavailable' as const })) },
      'the session of the execution is unavailable',
    ],
    [
      'the execution is not in the index yet',
      { sessionOf: () => Promise.resolve(fail({ kind: 'absent' as const })) },
      'the session of the execution is absent',
    ],
    [
      'this process has no principal for the tenant',
      { principalFor: () => undefined },
      'this process has no principal for the tenant',
    ],
    [
      'its own record of the call cannot be read',
      { consumerOf: () => Promise.resolve(fail({ kind: 'unavailable' as const })) },
      'the record of the call is not readable',
    ],
  ] as const)('says it cannot tell, and does nothing, when %s', async (_, over, diagnostic) => {
    const slot = scripted()
    const answer = answerToolCalls(callee(over), slot.tools)
    expect(await answer(asking('contact', { reference: REFERENCE }))).toEqual({
      kind: 'unavailable',
      diagnostic,
    })
    expect(slot.seen).toEqual([])
  })

  it('answers a question about a call it has no record of as not accepted, and refuses to control one', async () => {
    const slot = scripted()
    const unknown = callee({
      consumerOf: () => Promise.resolve(fail({ kind: 'not-accepted' as const })),
    })
    const answer = answerToolCalls(unknown, slot.tools)
    expect(await answer(asking('contact', { reference: REFERENCE }))).toEqual({
      kind: 'done',
      answer: succeed({ kind: 'not-accepted' }),
    })
    expect(await answer(asking('control', { reference: REFERENCE, intent: 'cancel' }))).toEqual({
      kind: 'refused',
      why: 'not-known',
    })
    expect(slot.seen).toEqual([])
  })

  it('asks about an operation by its reference alone: whoever has the reference was given it by this slot', async () => {
    const slot = scripted()
    const never = callee({
      sessionOf: () => Promise.reject(new Error('not asked')),
      holderOf: () => Promise.reject(new Error('not asked')),
    })
    expect(
      await answerToolCalls(never, slot.tools)(asking('queryOperation', { operation: 'op-1' })),
    ).toEqual({ kind: 'done', answer: succeed({ kind: 'not-committed' }) })
  })

  it.each([
    ['nothing', null],
    ['a text', 'invoke'],
    [
      'a tenant that does not parse',
      { ...asking('invoke', { request: REQUEST }), tenant: 'nobody' },
    ],
    ['a tenant that is no text', { ...asking('invoke', { request: REQUEST }), tenant: 7 }],
    ['an operation it does not carry', asking('readResult', { reference: REFERENCE })],
    ['no input', asking('invoke', null)],
    ['nobody who asks', { ...asking('invoke', { request: REQUEST }), from: 7 }],
    ['a hand-over with no request', asking('invoke', {})],
    ['a hand-over whose request has no consumer', asking('invoke', { request: { tool: 'Files' } })],
    [
      'a hand-over whose consumer names no execution',
      asking('invoke', { request: { consumer: { owner: 'a', work: 7 } } }),
    ],
    ['a question with no reference', asking('contact', {})],
    ['a question whose reference is no text', asking('contact', { reference: 7 })],
    ['a question about no operation', asking('queryOperation', { reference: REFERENCE })],
  ])(
    'throws at %s, saying what a crossing call names, and asks nothing of its ports',
    async (_, bad) => {
      const never = () => Promise.reject(new Error('not asked'))
      const slot = scripted()
      const answer = answerToolCalls(
        callee({ consumerOf: never, sessionOf: never, holderOf: never }),
        slot.tools,
      )
      await expect(answer(bad)).rejects.toThrow(new TypeError(MALFORMED_CROSSING))
      expect(slot.seen).toEqual([])
    },
  )
})

describe('what the session process makes of an answer it did not get', () => {
  const NONE = 'the answer is none this process knows'
  const lost = [
    [
      'the slot process could not be reached',
      { kind: 'unknown', diagnostic: 'unit_holder_unreachable' },
      'unit_holder_unreachable',
    ],
    ['the answerer threw', { kind: 'failed', diagnostic: 'boom' }, 'boom'],
    [
      'the slot process could not tell',
      { kind: 'answered', answer: { kind: 'unavailable', diagnostic: 'x' } },
      'x',
    ],
    ['the answer is none it knows', { kind: 'answered', answer: { kind: 'other' } }, NONE],
    ['the answer is no object', { kind: 'answered', answer: 'done' }, NONE],
    ['the asking itself threw', new Error('the link broke'), 'the link broke'],
  ] as const

  const asking = (answer: unknown) =>
    crossingTools(
      {
        self: 'worker-1',
        where: () => Promise.resolve('worker-2'),
        ask: () =>
          answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer as never),
      },
      scripted().tools,
    )

  it.each(lost)(
    '%s: a hand-over is not known to be associated, so it is sent again as it was',
    async (_, answer) => {
      expect(await asking(answer).invoke({ ...HERE, request: REQUEST } as never)).toEqual({
        kind: 'association-unknown',
      })
    },
  )

  it.each(lost)(
    '%s: a question and a control are answered as unavailable, never as done or not done',
    async (_, answer, diagnostic) => {
      const tools = asking(answer)
      const unavailable = { kind: 'unavailable', dependency: 'tool-call-crossing', diagnostic }
      expect(await tools.queries.contact({ ...HERE, reference: REFERENCE } as never)).toEqual(
        fail(unavailable),
      )
      expect(await tools.queries.queryOperation({ ...HERE, operation: 'op-1' } as never)).toEqual(
        fail(unavailable),
      )
      expect(
        await tools.commands.control({ ...HERE, reference: REFERENCE, intent: 'cancel' } as never),
      ).toEqual({ kind: 'rejected', failure: unavailable })
    },
  )

  it('is denied when the slot process says the one that asks does not hold the session, or has no record to control', async () => {
    for (const why of ['not-holder', 'not-known']) {
      const tools = asking({ kind: 'answered', answer: { kind: 'refused', why } })
      const denied = { kind: 'denied', action: 'tool-call-crossing' }
      expect(await tools.invoke({ ...HERE, request: REQUEST } as never)).toEqual({
        kind: 'rejected',
        failure: denied,
      })
      expect(await tools.queries.contact({ ...HERE, reference: REFERENCE } as never)).toEqual(
        fail(denied),
      )
      expect(
        await tools.commands.control({ ...HERE, reference: REFERENCE, intent: 'cancel' } as never),
      ).toEqual({ kind: 'rejected', failure: denied })
    }
  })

  it('does not cross with a tenant it cannot put in text: the call is unavailable and nothing is asked', async () => {
    let asked = 0
    const tools = crossingTools(
      {
        self: 'worker-1',
        where: () => Promise.resolve('worker-2'),
        ask: () => {
          asked += 1
          return Promise.resolve({ kind: 'failed', diagnostic: 'not reached' })
        },
      },
      scripted().tools,
    )
    const forged = { principal: {}, tenant: JSON.parse(TENANT_TEXT) as never }
    expect(await tools.invoke({ ...forged, request: REQUEST } as never)).toEqual({
      kind: 'association-unknown',
    })
    expect(await tools.queries.contact({ ...forged, reference: REFERENCE } as never)).toEqual(
      fail({
        kind: 'unavailable',
        dependency: 'tool-call-crossing',
        diagnostic: 'the tenant has no text',
      }),
    )
    expect(asked).toBe(0)
  })
})
