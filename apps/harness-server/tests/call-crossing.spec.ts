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
  toolProbing,
} from '../src/call-crossing.ts'
import { UNNAMED_CALL } from '../src/call-location.ts'

const TENANT_TEXT =
  '{"organization":"org_1agv4vfym4e07zx6k6nt7md0nr","account":"acc_znvan1y6t8hz4rr91pmkan1cx4"}'
const parsed = tenantCodec.parse(TENANT_TEXT)
if (!parsed.ok) throw new Error('tenant')
const TENANT = parsed.value
const WORK = { work: 'ses_1' }
const HERE = { principal: WORK, tenant: TENANT }
const THERE = { issuedBy: 'the slot process', work: 'ses_1' }
const REQUEST = { tool: 'Files', arguments: { command: 'list' } }
const REFERENCE = '["tool-invocation",2,"call-1","admit-1"]'
const sessionOf = (principal: unknown): string | undefined =>
  (principal as { work?: string } | null)?.work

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
      lookup: answer('lookup', succeed({ kind: 'found', state: 's' })),
      contact: answer('contact', succeed({ kind: 'holding' })),
      queryOperation: answer('queryOperation', succeed({ kind: 'not-committed' })),
      readOutput: answer('readOutput', succeed({ kind: 'text', text: 'line' })),
    },
    commands: {
      control: answer('control', { kind: 'committed', operation: 'op-1', receipt: { at: 1 } }),
      releaseDelivery: answer('releaseDelivery', { kind: 'released', receipt: { at: 2 } }),
    },
    content: { read: answer('readContent', succeed({ bytes: 'b' })) },
  } as unknown as CrossedTools
  return { tools, seen }
}

const callee = (over: Partial<CalleePorts> = {}): CalleePorts => ({
  tenantOf: text => {
    if (typeof text !== 'string') throw new Error('asked with what is no text')
    return text === TENANT_TEXT ? TENANT : undefined
  },
  holderOf: () => Promise.resolve({ owner: 'worker-1', live: true }),
  principalFor: () => Promise.resolve(THERE),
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
      sessionOf,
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

  it('stays in this process without asking where it is when the caller is not the work of a session', async () => {
    const places: unknown[] = []
    const { tools, here, asked } = crossed(scripted(), callee(), place => {
      places.push(place)
      return Promise.resolve('worker-2')
    })
    const person = { principal: { account: 'acc_1' }, tenant: TENANT }
    await tools.invoke({ ...person, request: REQUEST } as never)
    await tools.queries.contact({ ...person, reference: REFERENCE } as never)
    expect(here.seen.map(each => each.op)).toEqual(['invoke', 'contact'])
    expect([asked, places]).toEqual([[], []])
  })
})

describe('a tool call whose slot is in another process', () => {
  it('is asked of that process with the tenant as text, the session and no principal, and its answer comes back as it was given', async () => {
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
        {
          from: 'worker-1',
          tenant: TENANT_TEXT,
          session: 'ses_1',
          op: 'invoke',
          input: { request: REQUEST },
        },
      ],
    ])
    expect(here.seen).toEqual([])
    expect(slot.seen).toEqual([
      { op: 'invoke', input: { principal: THERE, tenant: TENANT, request: REQUEST } },
    ])
  })

  it('asks where the call is with the operation, the tenant, the session and what the call names, and not with the principal', async () => {
    const places: unknown[] = []
    const { tools } = crossed(scripted(), callee(), asked => {
      places.push(asked)
      return Promise.resolve('worker-2')
    })
    await tools.queries.contact({ ...HERE, reference: REFERENCE } as never)
    expect(places).toEqual([
      { op: 'contact', tenant: TENANT, session: 'ses_1', input: { reference: REFERENCE } },
    ])
    expect(TOOL_CALL_TOPIC).toBe('tool.call')
    expect(MALFORMED_CROSSING).toBe(
      'a tool call that crosses names who asks, a tenant, a session, an operation and its input',
    )
  })

  it('carries every operation that finds a call by its reference, each with what it names', async () => {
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
    expect(await tools.queries.lookup({ ...HERE, reference: REFERENCE } as never)).toEqual(
      succeed({ kind: 'found', state: 's' }),
    )
    expect(
      await tools.queries.readOutput({ ...HERE, reference: REFERENCE, after: null } as never),
    ).toEqual(succeed({ kind: 'text', text: 'line' }))
    expect(
      await tools.commands.releaseDelivery({
        ...HERE,
        reference: REFERENCE,
        delivery: 'd',
      } as never),
    ).toEqual({ kind: 'released', receipt: { at: 2 } })
    expect(await tools.content.read({ ...HERE, reference: REFERENCE } as never)).toEqual(
      succeed({ bytes: 'b' }),
    )
    const at = { principal: THERE, tenant: TENANT, reference: REFERENCE }
    expect(slot.seen).toEqual([
      { op: 'contact', input: at },
      { op: 'control', input: { ...at, intent: 'cancel' } },
      { op: 'queryOperation', input: { principal: THERE, tenant: TENANT, operation: 'op-1' } },
      { op: 'lookup', input: at },
      { op: 'readOutput', input: { ...at, after: null } },
      { op: 'releaseDelivery', input: { ...at, delivery: 'd' } },
      { op: 'readContent', input: at },
    ])
  })
})

describe('what the slot process checks before it does what it was asked', () => {
  const asking = (op: string, input: unknown, over: Record<string, unknown> = {}) => ({
    from: 'worker-1',
    tenant: TENANT_TEXT,
    session: 'ses_1',
    op,
    input,
    ...over,
  })
  const EVERY = [
    ['invoke', { request: REQUEST }],
    ['contact', { reference: REFERENCE }],
    ['control', { reference: REFERENCE, intent: 'cancel' }],
    ['queryOperation', { operation: 'op-1' }],
  ] as const

  it('asks who holds the session the call is said to be work of, and issues its own principal for that session', async () => {
    const slot = scripted()
    const looked: unknown[] = []
    const ports = callee({
      holderOf: (tenant, session) => {
        looked.push(['holder', tenant, session])
        return Promise.resolve({ owner: 'worker-1', live: true })
      },
      principalFor: (tenant, session) => {
        looked.push(['principal', tenant, session])
        return Promise.resolve(THERE)
      },
    })
    expect(
      await answerToolCalls(ports, slot.tools)(asking('contact', { reference: REFERENCE })),
    ).toEqual({ kind: 'done', answer: succeed({ kind: 'holding' }) })
    expect(looked).toEqual([
      ['holder', TENANT_TEXT, 'ses_1'],
      ['principal', TENANT, 'ses_1'],
    ])
  })

  it.each([
    ['another process holds the session', { owner: 'worker-3', live: true }],
    ['the one that asks held it and is not there any more', { owner: 'worker-1', live: false }],
    ['nobody holds it', null],
  ])(
    'refuses each of the four, issues no principal and does nothing, when %s',
    async (_, holder) => {
      const slot = scripted()
      const ports = callee({
        holderOf: () => Promise.resolve(holder),
        principalFor: () => Promise.reject(new Error('not asked')),
      })
      const answer = answerToolCalls(ports, slot.tools)
      for (const [op, input] of EVERY)
        expect(await answer(asking(op, input))).toEqual({ kind: 'refused', why: 'not-holder' })
      expect(slot.seen).toEqual([])
    },
  )

  it.each([
    [
      'who holds the session cannot be told',
      { holderOf: () => Promise.resolve(undefined) },
      'who holds the session cannot be told',
    ],
    [
      'this process has no principal for the session',
      { principalFor: () => Promise.resolve(undefined) },
      'this process has no principal for the session',
    ],
  ] as const)('says it cannot tell, and does nothing, when %s', async (_, over, diagnostic) => {
    const slot = scripted()
    const answer = answerToolCalls(callee(over), slot.tools)
    for (const [op, input] of EVERY)
      expect(await answer(asking(op, input))).toEqual({ kind: 'unavailable', diagnostic })
    expect(slot.seen).toEqual([])
  })

  it.each([
    ['nothing', null],
    ['a text', 'invoke'],
    ['a tenant that does not parse', asking('invoke', { request: REQUEST }, { tenant: 'nobody' })],
    ['a tenant that is no text', asking('invoke', { request: REQUEST }, { tenant: 7 })],
    ['a session that is no text', asking('invoke', { request: REQUEST }, { session: 7 })],
    ['nobody who asks', asking('invoke', { request: REQUEST }, { from: 7 })],
    ['an operation it does not carry', asking('inspect', { reference: REFERENCE })],
    ['no input', asking('invoke', null)],
    ['an input that is a text', asking('invoke', 'request')],
  ])(
    'throws at %s, saying what a crossing call names, and asks nothing of its ports',
    async (_, bad) => {
      const never = () => Promise.reject(new Error('not asked'))
      const slot = scripted()
      const answer = answerToolCalls(callee({ holderOf: never, principalFor: never }), slot.tools)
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
    ['the asking itself threw what is no error', 'broke', 'broke'],
  ] as const

  const asking = (answer: unknown) =>
    crossingTools(
      {
        self: 'worker-1',
        sessionOf,
        where: () => Promise.resolve('worker-2'),
        ask: () =>
          answer instanceof Error || answer === 'broke'
            ? Promise.reject(answer)
            : Promise.resolve(answer as never),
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
      expect(await tools.queries.lookup({ ...HERE, reference: REFERENCE } as never)).toEqual(
        fail(unavailable),
      )
      expect(
        await tools.commands.releaseDelivery({ ...HERE, reference: REFERENCE } as never),
      ).toEqual({ kind: 'rejected', failure: unavailable })
      expect(await tools.content.read({ ...HERE, reference: REFERENCE } as never)).toEqual(
        fail(unavailable),
      )
    },
  )

  it('where the call is cannot be told: nothing is asked and nothing runs here, and each operation answers as for an answer it did not get', async () => {
    const here = scripted()
    let asked = 0
    const tools = crossingTools(
      {
        self: 'worker-1',
        sessionOf,
        where: () => Promise.resolve({ unknown: 'worker-2 could not be reached' }),
        ask: () => {
          asked += 1
          return Promise.resolve({ kind: 'failed', diagnostic: 'not asked' })
        },
      },
      here.tools,
    )
    expect(await tools.invoke({ ...HERE, request: REQUEST } as never)).toEqual({
      kind: 'association-unknown',
    })
    expect(await tools.queries.contact({ ...HERE, reference: REFERENCE } as never)).toEqual(
      fail({
        kind: 'unavailable',
        dependency: 'tool-call-crossing',
        diagnostic: 'worker-2 could not be reached',
      }),
    )
    expect([asked, here.seen]).toEqual([0, []])
  })

  it('is denied when the slot process says the one that asks does not hold the session', async () => {
    const tools = asking({ kind: 'answered', answer: { kind: 'refused', why: 'not-holder' } })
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
  })

  it('does not cross with a tenant it cannot put in text: the call is unavailable and nothing is asked', async () => {
    let asked = 0
    const tools = crossingTools(
      {
        self: 'worker-1',
        sessionOf,
        where: () => Promise.resolve('worker-2'),
        ask: () => {
          asked += 1
          return Promise.resolve({ kind: 'failed', diagnostic: 'not reached' })
        },
      },
      scripted().tools,
    )
    const forged = { principal: WORK, tenant: JSON.parse(TENANT_TEXT) as never }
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

describe('how another slot is asked whether it took a tool call', () => {
  const CONSUMER = { owner: '@omne-harness/agent', work: 'exe_1', position: 'a1' }
  const foretold: unknown[] = []
  const probing = toolProbing((tenant, consumer) => {
    foretold.push([tenant, consumer])
    return (consumer as { position?: string }).position === 'a1' ? 'ref-foretold' : undefined
  })
  const asked = (op: string, input: Record<string, unknown>) => ({
    op,
    tenant: TENANT,
    session: 'ses_1',
    input,
  })

  it('asks after a hand-over by the reference the host foretells from its tenant and consumer, and names the call by it', () => {
    const handing = asked('invoke', { request: { consumer: CONSUMER, tool: 'Files' } })
    expect(probing.probe(handing)).toMatchObject({
      op: 'contact',
      input: { reference: 'ref-foretold' },
    })
    expect(probing.callOf?.(handing)).toBe('ref-foretold')
    expect(foretold.at(-1)).toEqual([TENANT, CONSUMER])
  })

  it('asks after a question or a control by the reference it carries, and names the call by it', () => {
    for (const op of ['contact', 'control']) {
      const about = asked(op, { reference: REFERENCE, intent: 'cancel' })
      expect(probing.probe(about)).toMatchObject({
        op: 'contact',
        input: { reference: REFERENCE },
      })
      expect(probing.callOf?.(about)).toBe(REFERENCE)
    }
  })

  it.each([
    ['a hand-over with no request', asked('invoke', {})],
    [
      'a hand-over the host foretells no reference for',
      asked('invoke', { request: { consumer: {} } }),
    ],
    ['a question whose reference is no text', asked('contact', { reference: 7 })],
  ])('cannot ask after %s, and names no call', (_, about) => {
    expect(() => probing.probe(about)).toThrow(new Error(UNNAMED_CALL))
    expect(probing.callOf?.(about)).toBeUndefined()
    expect(UNNAMED_CALL).toBe('the reference of the call cannot be worked out')
  })

  it('asks after an operation reference with the same question, as it came, and names no call', () => {
    const about = asked('queryOperation', { operation: 'op-ref' })
    expect(probing.probe(about)).toMatchObject({
      op: 'queryOperation',
      input: { operation: 'op-ref' },
    })
    expect(probing.callOf?.(about)).toBeUndefined()
  })

  it('reads the answers: taken unless the slot says it never took the call, or never committed the operation; untold for a failure or no outcome', () => {
    const contact = probing.probe(asked('contact', { reference: REFERENCE }))?.took
    const operation = probing.probe(asked('queryOperation', { operation: 'op-ref' }))?.took
    const kinds = (took: typeof contact, ...kinds: string[]) =>
      kinds.map(kind => took?.(succeed({ kind })))
    expect(
      kinds(contact, 'holding', 'settled', 'unknown', 'not-accepted', 'not-committed'),
    ).toEqual([true, true, true, false, true])
    expect(kinds(operation, 'committed', 'rolled-back', 'unknown', 'not-committed')).toEqual([
      true,
      true,
      true,
      false,
    ])
    for (const untold of [
      fail({ kind: 'unavailable' }),
      'holding',
      null,
      { ok: 'holding' },
      { ok: { kind: 7 } },
    ])
      expect([contact?.(untold), operation?.(untold)]).toEqual([undefined, undefined])
  })
})
