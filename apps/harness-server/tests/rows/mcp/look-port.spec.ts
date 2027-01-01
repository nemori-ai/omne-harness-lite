// #2687: what the code of a plugin may ask of an endpoint it brings itself, row by row of the table on the card.
import { bindPorts, type PortAnswer, type PortData } from '@omne-harness/plugin-protocol'
import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import {
  WIRE_LIMITS,
  type CallOutcome,
  type InvokeRequest,
  type InvokeResult,
  type NotSentReason,
} from '@omne-harness/mcp-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { describe, expect, it } from 'vitest'
import {
  LOOK_PORT,
  lookPort,
  type GateLevel,
  type LookDeps,
} from '../../../src/rows/mcp/look-port.ts'

const TENANT =
  '{"organization":"org_0123456789abcdefghjkmnpqrs","account":"acc_0123456789abcdefghjkmnpqrs"}'
const CALLER = { principal: 'alice-login', tenant: TENANT, plugin: 'life' }

const json = (value: unknown): JsonValue => {
  const read = readJsonText(JSON.stringify(value), WIRE_LIMITS)
  if (read.kind !== 'ok') throw new TypeError('bad sample')
  return read.value
}
const GATES = [
  { id: 'look', title: '查', actions: ['order-state', 'menu'] },
  { id: 'costly', title: '贵的查', actions: ['report'], ceiling: 'ask' },
  { id: 'invoke', title: '下单', ceiling: 'ask' },
]
const body = (gates?: unknown) =>
  json({
    name: 'shop',
    transport: 'streamable-http',
    auth: 'none',
    ...(gates === undefined ? {} : { gates }),
  })
const text = (words: string) => ({ kind: 'block', block: { kind: 'text', text: words } })
const complete = (words: string, structured?: unknown): InvokeResult =>
  ({
    kind: 'sent',
    outcome: {
      kind: 'complete',
      content: [text(words)],
      output: { kind: 'no-schema' },
      ...(structured === undefined ? {} : { structured: json(structured) }),
    },
  }) as unknown as InvokeResult

type Given = Readonly<{
  level?: GateLevel
  answer?: InvokeResult
  gates?: unknown
  adopted?: 'not-adopted' | 'unknown' | undefined
  actions?: readonly string[] | 'never' | 'later'
  /** The endpoint was lost, and its actions marked so; `back` when it can be reached again. */
  lost?: 'back' | 'away' | 'silent' | 'kept' | 'signed-out'
  levels?: Readonly<Record<string, GateLevel>>
  held?: Awaited<ReturnType<LookDeps['held']>>
  onRefresh?: () => void
}>

function shop(given: Given = {}) {
  const sent: InvokeRequest[] = []
  const asked: string[] = []
  const cancelled: unknown[] = []
  let now = 1_000
  let lost = given.lost
  let refreshed = 0
  let listed = given.actions !== 'never' && given.actions !== 'later'
  const names = Array.isArray(given.actions)
    ? given.actions
    : ['order-state', 'menu', 'report', 'order']
  const availability = () =>
    lost === undefined
      ? { kind: 'available' }
      : {
          kind: 'unavailable',
          reason: lost === 'signed-out' ? 'authorization-required' : 'connection-unavailable',
        }
  const deps: LookDeps = {
    adoption: () => ({
      endpoint: async (_access, ref) => {
        if (given.adopted === 'unknown') return fail('unknown')
        const mine = String(ref.holding) === 'plugin:life@held-1/shop'
        return given.adopted === 'not-adopted' || !mine
          ? succeed('not-adopted')
          : succeed({ ref, body: body(given.gates ?? GATES) } as never)
      },
    }),
    held: async () => (given.held === undefined ? succeed('held-1') : given.held),
    async level(_tenant, plugin, gate) {
      asked.push(`${plugin}:${gate}`)
      return given.levels?.[gate] ?? given.level ?? 'auto'
    },
    discovery: {
      current: async () =>
        succeed(
          listed
            ? {
                kind: 'acquired',
                actions: names.map(name => ({
                  name,
                  definitionDigest: `d-${name}`,
                  availability: availability(),
                })),
              }
            : { kind: 'not-acquired' },
        ) as never,
      refresh: async () => {
        refreshed += 1
        given.onRefresh?.()
        if (lost === 'silent') return fail({ kind: 'effect-unknown' }) as never
        if (given.actions === 'never' || lost === 'away')
          return fail({ kind: 'connection-unavailable' })
        if (lost === 'kept') return succeed({ kind: 'kept' }) as never
        ;[listed, lost] = [true, undefined]
        return succeed({ kind: 'published' }) as never
      },
    },
    invoker: {
      async invoke(_access, request) {
        sent.push(request)
        return given.answer ?? complete('{"state":"paid"}')
      },
      async cancelTask(_access, task) {
        cancelled.push(task)
        return succeed('requested')
      },
    },
    connectBound: 5_000 as never,
    timeoutMs: 1_000,
    maxBytes: 200,
    everyMs: 5_000,
    now: () => now,
  }
  const factory = lookPort(deps)
  const look = (input: unknown, caller = CALLER): Promise<PortAnswer> =>
    bindPorts({ [LOOK_PORT]: () => factory }, caller).ports[LOOK_PORT]!['look']!(input as PortData)
  return {
    look,
    sent,
    asked,
    cancelled,
    refreshes: () => refreshed,
    pass: (ms: number) => (now += ms),
  }
}
const ORDER = { endpoint: 'shop', action: 'order-state', arguments: { order: '7' } }
const refused = (reason: string) => ({ outcome: 'refused', reason })

const NEEDS_PERSON = {
  outcome: 'refused',
  reason: expect.stringMatching(/^needs-person: .*the endpoint/u),
}

describe('the port mcp: a plugin asks an endpoint it brings itself', () => {
  it('answers the words of the peer as they are, and its structured content as data', async () => {
    const plain = shop()
    expect(await plain.look(ORDER)).toEqual({
      outcome: 'done',
      value: { text: '{"state":"paid"}', structured: null },
    })
    expect(plain.sent).toHaveLength(1)
    expect(plain.sent[0]).toMatchObject({
      ref: { name: 'shop', holding: 'plugin:life@held-1/shop' },
      action: 'order-state',
      args: json({ order: '7' }),
      expectedDefinition: 'd-order-state',
    })
    const both = shop({ answer: complete('on its way', { statusCode: 1 }) })
    expect(await both.look({ endpoint: 'shop', action: 'menu' })).toEqual({
      outcome: 'done',
      value: { text: 'on its way', structured: { statusCode: 1 } },
    })
    expect(both.sent[0]?.args).toEqual(json({}))
  })

  it('reaches only what this plugin put: another name, another plugin and a tenant that cannot be read get nothing sent', async () => {
    const { look, sent } = shop()
    expect(await look({ ...ORDER, endpoint: 'mail' })).toEqual(refused('not-yours'))
    expect(await look(ORDER, { ...CALLER, plugin: 'other' })).toEqual(refused('not-yours'))
    expect(await look({ ...ORDER, endpoint: '../shop' })).toEqual(refused('not-yours'))
    expect(await shop({ held: succeed('held-2') }).look(ORDER)).toEqual(refused('not-yours'))
    expect(await shop({ held: succeed('absent') }).look(ORDER)).toEqual(refused('not-yours'))
    expect(await shop({ held: fail('unavailable') }).look(ORDER)).toMatchObject({
      outcome: 'unavailable',
    })
    expect(await look(ORDER, { ...CALLER, tenant: 'nobody' })).toMatchObject({
      outcome: 'unavailable',
    })
    expect(sent).toEqual([])
    expect(await shop({ adopted: 'unknown' }).look(ORDER)).toMatchObject({ outcome: 'unavailable' })
  })

  it('never sends what no gate names, nor what is under a ceiling, whatever the person set', async () => {
    for (const level of ['auto', 'ask', 'deny', 'unknown'] as const) {
      const { look, sent, asked } = shop({ level })
      for (const action of ['order', 'report', 'added-later'])
        expect(await look({ ...ORDER, action })).toEqual(refused('not-a-look'))
      expect([sent, asked]).toEqual([[], []])
    }
    const undivided = shop({ gates: [{ id: 'invoke', title: '全部' }] })
    expect(await undivided.look(ORDER)).toEqual(refused('not-a-look'))
  })

  it('sends for every division exactly the actions a gate without a ceiling names', async () => {
    const names = ['a', 'b', 'c', 'd']
    const kinds = ['look', 'costly', 'invoke']
    const divisions = names.reduce<string[][]>(
      all => all.flatMap(under => kinds.map(kind => [...under, kind])),
      [[]],
    )
    expect(divisions).toHaveLength(81)
    for (const under of divisions) {
      const of = (gate: string) => names.filter((_, at) => under[at] === gate)
      const gates = [
        { id: 'look', title: '查', actions: of('look') },
        { id: 'costly', title: '贵', actions: of('costly'), ceiling: 'ask' },
        { id: 'invoke', title: '其余' },
      ].filter(gate => gate.actions === undefined || gate.actions.length > 0)
      const { look, sent } = shop({ gates, actions: names })
      for (const action of names) await look({ endpoint: 'shop', action })
      expect(sent.map(each => String(each.action))).toEqual(of('look'))
    }
  })

  it('goes by the gate as the person set it, that of the plugin for this member', async () => {
    const told = {
      auto: 'done',
      ask: 'asks-person',
      deny: 'denied',
      unknown: 'unavailable',
    } as const
    for (const [level, end] of Object.entries(told)) {
      const { look, sent, asked } = shop({ level: level as GateLevel })
      const answer = await look(ORDER)
      expect(answer.outcome === 'refused' ? answer.reason : answer.outcome).toBe(end)
      expect(sent).toHaveLength(level === 'auto' ? 1 : 0)
      expect(new Set(asked)).toEqual(new Set(['life:mcp-shop-look']))
    }
  })

  it('asks the same question again only after a while, and another question at once', async () => {
    const { look, sent, pass } = shop()
    expect((await look(ORDER)).outcome).toBe('done')
    pass(2_000)
    expect(await look(ORDER)).toEqual(refused('too-soon: wait 3000 ms'))
    expect((await look({ ...ORDER, arguments: { order: '8' } })).outcome).toBe('done')
    const neighbour = TENANT.replace('acc_0', 'acc_1')
    expect((await look(ORDER, { ...CALLER, tenant: neighbour })).outcome).toBe('done')
    pass(3_000)
    expect((await look(ORDER)).outcome).toBe('done')
    expect(sent).toHaveLength(4)
  })

  it('a refused question does not hold back the next one', async () => {
    const levels: Record<string, GateLevel> = { 'mcp-shop-look': 'ask' }
    const { look } = shop({ levels })
    expect(await look(ORDER)).toEqual(refused('asks-person'))
    levels['mcp-shop-look'] = 'auto'
    expect((await look(ORDER)).outcome).toBe('done')
  })

  it('takes the list of actions when it is not there yet; one it does not list is not sent', async () => {
    expect((await shop({ actions: 'later' }).look(ORDER)).outcome).toBe('done')
    expect(await shop({ actions: 'never' }).look(ORDER)).toMatchObject({ outcome: 'unavailable' })
    const gone = shop({ actions: ['menu'] })
    expect(await gone.look(ORDER)).toEqual(refused('no-such-action'))
    expect(gone.sent).toEqual([])
  })

  it('takes the actions anew once the endpoint was lost, and goes on when it is back', async () => {
    const back = shop({ lost: 'back' })
    expect((await back.look(ORDER)).outcome).toBe('done')
    back.pass(5_000)
    expect((await back.look(ORDER)).outcome).toBe('done')
    expect([back.refreshes(), back.sent.length]).toEqual([1, 2])
    for (const lost of ['away', 'silent', 'kept'] as const) {
      const { look, sent } = shop({ lost })
      expect(await look(ORDER)).toMatchObject({ outcome: 'unavailable' })
      expect(sent).toEqual([])
    }
  })

  it('asks an endpoint that lost its sign-in, which then says what the person does', async () => {
    const answer: InvokeResult = {
      kind: 'not-sent',
      reason: { kind: 'authorization-required' } as never,
    }
    const { look, refreshes, sent } = shop({ lost: 'signed-out', answer })
    expect(await look(ORDER)).toMatchObject(NEEDS_PERSON)
    expect([refreshes(), sent.length]).toEqual([0, 1])
  })

  it('does not try an endpoint that is away more often than the question may be asked', async () => {
    const { look, refreshes, pass } = shop({ actions: 'never' })
    expect(await look(ORDER)).toMatchObject({ outcome: 'unavailable' })
    expect(await look(ORDER)).toEqual(refused('too-soon: wait 5000 ms'))
    pass(5_000)
    expect(await look(ORDER)).toMatchObject({ outcome: 'unavailable' })
    expect(refreshes()).toBe(2)
  })

  it('does not send when the person set it otherwise while the actions were being taken', async () => {
    const levels: Record<string, GateLevel> = { 'mcp-shop-look': 'auto' }
    const { look, sent } = shop({
      levels,
      lost: 'back',
      onRefresh: () => (levels['mcp-shop-look'] = 'ask'),
    })
    expect(await look(ORDER)).toEqual(refused('asks-person'))
    expect(sent).toEqual([])
  })

  // Each row holds together with every row below it that can: the upper one is what is told.
  it('judges in the order of the table', async () => {
    const all = { adopted: 'not-adopted', level: 'deny', actions: [] } as const
    const report = { ...ORDER, action: 'report' }
    expect(await shop(all).look(report)).toEqual(refused('not-yours'))
    expect(await shop({ ...all, adopted: undefined }).look(report)).toEqual(refused('not-a-look'))
    const levels: Record<string, GateLevel> = { 'mcp-shop-look': 'auto' }
    const { look } = shop({ levels, actions: [] })
    expect(await look(ORDER)).toEqual(refused('no-such-action'))
    expect(await look(ORDER)).toEqual(refused('too-soon: wait 5000 ms'))
    levels['mcp-shop-look'] = 'deny'
    expect(await look(ORDER)).toEqual(refused('denied'))
  })

  it.each<[NotSentReason['kind'] | string, NotSentReason, object]>([
    ['no credential', { kind: 'config-missing', item: 'credential' }, NEEDS_PERSON],
    ['a key refused', { kind: 'credential-unavailable', cause: 'rejected' }, NEEDS_PERSON],
    [
      'a key unread',
      { kind: 'credential-unavailable', cause: 'unknown' },
      { outcome: 'unavailable' },
    ],
    ['no sign-in', { kind: 'authorization-required' } as never, NEEDS_PERSON],
    ['disabled', { kind: 'blocked', reason: 'disabled' }, refused('denied')],
    ['not eligible', { kind: 'not-available-to-you' }, refused('denied')],
    ['not reached', { kind: 'connection-unavailable' }, { outcome: 'unavailable' }],
    ['gone meanwhile', { kind: 'action-unavailable' }, refused('no-such-action')],
    ['changed meanwhile', { kind: 'definition-changed' }, { outcome: 'unavailable' }],
  ])('not sent, %s', async (_name, reason, end) => {
    const answer = await shop({ answer: { kind: 'not-sent', reason } }).look(ORDER)
    expect(answer).toMatchObject(end)
  })

  const outcome = (given: unknown): InvokeResult => ({
    kind: 'sent',
    outcome: given as CallOutcome,
  })
  it('does not tell a question without an answer as a failure, nor asks it again', async () => {
    const { look, sent } = shop({ answer: outcome({ kind: 'unknown', cause: 'stream-broken' }) })
    expect(await look(ORDER)).toEqual({ outcome: 'unknown' })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.signal?.aborted).toBe(false)
  })

  it('gives what the peer said when it did not do it', async () => {
    const said = outcome({ kind: 'toolError', content: [text('订单不存在')] })
    expect(await shop({ answer: said }).look(ORDER)).toEqual(refused('peer-refused: 订单不存在'))
    const code = outcome({
      kind: 'protocolError',
      fault: { kind: 'peer-error', code: -32031, message: '订单未支付' },
    })
    expect(await shop({ answer: code }).look(ORDER)).toEqual(
      refused('peer-refused: (code -32031) 订单未支付'),
    )
    const torn = outcome({ kind: 'protocolError', fault: { kind: 'result-malformed' } })
    expect(await shop({ answer: torn }).look(ORDER)).toMatchObject({ outcome: 'unavailable' })
  })

  it('does not wait on a person or a task of the peer, and lets the task go', async () => {
    const more = shop({ answer: outcome({ kind: 'inputRequired', issuedAt: 1 }) })
    expect(await more.look(ORDER)).toEqual(refused('not-answered-at-once'))
    const task = shop({ answer: outcome({ kind: 'task', taskId: 't-1', issuedAt: 4 }) })
    expect(await task.look(ORDER)).toEqual(refused('not-answered-at-once'))
    expect(task.cancelled).toMatchObject([{ taskId: 't-1', issuedAt: 4 }])
  })

  it('does not cut an answer over the bound: it says so', async () => {
    expect(await shop({ answer: complete('长'.repeat(80)) }).look(ORDER)).toEqual(
      refused('too-large'),
    )
    const said = outcome({ kind: 'toolError', content: [text('错'.repeat(80))] })
    expect(await shop({ answer: said }).look(ORDER)).toEqual(refused('too-large'))
    const fault = { kind: 'peer-error', code: 1, message: '错'.repeat(80) }
    const code = outcome({ kind: 'protocolError', fault })
    expect(await shop({ answer: code }).look(ORDER)).toEqual(refused('too-large'))
  })
})
