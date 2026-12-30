import { judgeContentBlock } from '@omne-harness/content-block'
import { describe, expect, it } from 'vitest'
import type { MessageId } from '@omne-harness/message'
import {
  decodeDispatchId,
  type ContinuedCall,
  type DispatchRecord,
  type WireRecord,
} from '@omne-harness/model-contract'
import {
  judgeFixedModelRequest,
  type CallAccountReport,
  type ModelCommands,
  type TransportFact,
  type TransportTermination,
} from '@omne-harness/model-contract/provider'
import { basisFor, chainBasisOf, chainedOf, dispatchFactOf } from '@omne-harness/model/commands'
import { entryOf, ownPrefixOf } from '../src/cache/continued.ts'
import { createMemoryModelCommands } from '@omne-harness/model/testing'
import { withCache } from '../src/cache/record.ts'
import { callId, fixture, instance, op, proof, request, unbox } from './memory-fixture.ts'

function textBlock(text: string) {
  const judged = judgeContentBlock({
    kind: 'text',
    id: 'text-one',
    visibility: { toHuman: true, toModel: true },
    text,
  })
  if ('rejected' in judged) throw new Error('fixture block')
  return judged.ok
}
const DONE: TransportTermination = { kind: 'completed', reason: 'stop' }
const LOST: TransportTermination = {
  kind: 'failed',
  fault: { cause: 'stream-lost', diagnostic: 'socket closed', upstreamStatus: null },
}
const MARK = { blocks: 2, digest: 'a'.repeat(64) }
const WIRE: WireRecord = {
  prefix: {
    blocks: 9,
    whole: 'b'.repeat(64),
    tools: MARK,
    system: MARK,
    marks: [{ at: 9, digest: 'b'.repeat(64), lifetime: '300' }],
    bytes: '9000',
  },
  relation: { kind: 'first', why: 'declared' },
}
const PREVIOUS = callId('previous')
const CONTINUED: ContinuedCall = {
  call: PREVIOUS,
  cached: '1000',
  total: '1000',
  bytes: '10000',
  lifetime: '300',
  at: '2026-10-19T00:00:00.000Z',
}

function usage(amounts: Readonly<Record<string, string>>, revision = '1'): CallAccountReport {
  return {
    usage: Object.entries(amounts).map(([name, lexeme]) => ({
      name,
      state: 'known',
      lexeme,
      unit: 'token',
    })),
    cost: [],
    trimmed: { state: 'unknown', unit: 'token' },
    place: 'test',
    duration: { state: 'unknown' },
    revision,
  }
}
const account = (amounts: Readonly<Record<string, string>>): TransportFact => ({
  kind: 'account',
  event: 'usage',
  value: usage(amounts),
})
const READ_ALL = account({ input: '5', 'cache-read': '1000', 'cache-write': '195' })

/** One call whose only dispatch went out with this fingerprint, received these facts, and is read back. */
async function sent(
  input: Readonly<{
    wire?: WireRecord
    continued?: ContinuedCall
    change?: 'none' | 'compaction'
    facts: readonly TransportFact[]
  }>,
) {
  const f = fixture()
  const chain = { followUp: 'expected', change: input.change ?? 'none' }
  const fixed = unbox(judgeFixedModelRequest({ ...request, chain }))
  if (fixed.kind !== 'llm') throw new Error('fixture request')
  const admit = { ...f.admit, request: fixed }
  const { commands } = createMemoryModelCommands(f.options)
  unbox(await commands.admit(admit))
  const execution = unbox(
    await commands.claim({
      ...admit,
      operation: op('claim'),
      instance: instance(),
      continuity: proof(admit.call),
    }),
  )
  let serial = 0
  const write = async () => ({
    ...execution,
    operation: op(`write-${String(++serial)}`),
    expected: unbox(await commands.loadRecovery(admit)).state.revision,
  })
  const dispatch = unbox(decodeDispatchId('mdisp_one'))
  const [supplier] = fixed.suppliers
  unbox(
    await commands.prepareDispatch({
      ...(await write()),
      dispatch,
      supplier,
      policyDecision: null,
    }),
  )
  unbox(
    await commands.recordMaterialization({
      ...(await write()),
      dispatch,
      receipt: {
        supplier: supplier.adoption,
        representation: fixed.representation,
        payloadDigest: 'a'.repeat(64),
        ...(input.wire === undefined ? {} : { wire: input.wire }),
      },
      window: 'w-1',
      ...(input.continued === undefined ? {} : { continued: input.continued }),
    }),
  )
  unbox(await commands.recordSend({ ...(await write()), dispatch, state: 'started' }))
  unbox(
    await commands.preserve({ ...(await write()), dispatch, window: 'w-1', facts: input.facts }),
  )
  const [record] = unbox(await commands.dispatches(admit))
  if (record === undefined) throw new Error('fixture dispatch')
  return record
}

const ended = (termination: TransportTermination): readonly TransportFact[] => [
  { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
  { kind: 'block-delta', index: '0', delta: 'done' },
  { kind: 'block-seal', index: '0', block: textBlock('done') },
  { kind: 'ended', termination },
]

describe('the cache account in the record of a dispatch', () => {
  it('is that of a first request when the dispatch continues no call', async () => {
    const record = await sent({ wire: WIRE, facts: [READ_ALL, ...ended(DONE)] })
    expect(record.cache).toEqual({
      kind: 'measured',
      read: '1000',
      fresh: '0',
      first: '200',
      lost: [],
    })
    expect(record.continued).toBeUndefined()
  })

  it('compares with the call the dispatch continues, kept as it stood when the dispatch was sent', async () => {
    const wire: WireRecord = { ...WIRE, relation: { kind: 'extends' } }
    const record = await sent({
      wire,
      continued: CONTINUED,
      facts: [account({ input: '5', 'cache-read': '300', 'cache-write': '895' }), ...ended(DONE)],
    })
    expect(record.continued).toEqual(CONTINUED)
    expect(record.cache).toEqual({
      kind: 'measured',
      read: '300',
      fresh: '200',
      first: '0',
      lost: [{ cause: 'upstream', tokens: '700', change: null }],
    })
  })

  it('measures the lifetime of what it continues up to the moment the dispatch was sent', async () => {
    const record = await sent({
      wire: { ...WIRE, relation: { kind: 'extends' } },
      continued: { ...CONTINUED, at: '2026-10-18T23:00:00.000Z' },
      facts: [account({ input: '5', 'cache-read': '300', 'cache-write': '895' }), ...ended(DONE)],
    })
    expect(record.instants?.sent).toBeTypeOf('string')
    expect(record.cache).toMatchObject({ lost: [{ cause: 'expired', tokens: '700' }] })
  })

  it('stays what it was when a later revision of the account brings the cost', async () => {
    const amounts = { input: '5', 'cache-read': '300', 'cache-write': '895' }
    const wire: WireRecord = { ...WIRE, relation: { kind: 'extends' } }
    const facts = [account(amounts), ...ended(DONE)]
    const cost = [
      { state: 'known', lexeme: '0.01', unit: 'openrouter-credit', source: 'billable' },
    ] as const
    const found: TransportFact = {
      kind: 'account',
      event: 'cost-lookup',
      value: { ...usage(amounts), cost, revision: '2' },
    }
    const [before, after] = await Promise.all(
      [facts, [facts[0]!, found, ...facts.slice(1)]].map(given =>
        sent({ wire, continued: CONTINUED, facts: given }),
      ),
    )
    expect(after?.account).toMatchObject({ cost, revision: '2' })
    expect(after?.cache).toMatchObject({ kind: 'measured', read: '300' })
    expect(after?.cache).toEqual(before?.cache)
  })

  it('charges what lies after the change to the reason the request states', async () => {
    const record = await sent({
      wire: {
        ...WIRE,
        relation: { kind: 'diverges', layer: 'history', kept: 4, keptBytes: '4000' },
      },
      continued: CONTINUED,
      change: 'compaction',
      facts: [account({ input: '5', 'cache-read': '400', 'cache-write': '795' }), ...ended(DONE)],
    })
    expect(record.cache).toMatchObject({
      lost: [{ cause: 'declared', tokens: '600', change: 'compaction' }],
    })
  })

  it('is unmeasured when the upstream reported no cache usage, or the dispatch has no fingerprint', async () => {
    const silent = await sent({ wire: WIRE, facts: [account({ input: '1200' }), ...ended(DONE)] })
    expect(silent.cache).toEqual({ kind: 'unmeasured', why: 'usage-absent' })
    const blind = await sent({ facts: [READ_ALL, ...ended(DONE)] })
    expect(blind.cache).toEqual({ kind: 'unmeasured', why: 'no-fingerprint' })
  })

  it('is absent while the usage is not known, and for a dispatch that did not complete', async () => {
    expect((await sent({ wire: WIRE, facts: ended(DONE) })).cache).toBeUndefined()
    expect((await sent({ wire: WIRE, facts: [READ_ALL, ...ended(LOST)] })).cache).toBeUndefined()
  })

  it('is never given to a dispatch of a request that is not for a language model, nor without a request', () => {
    const record = {
      materialization: { receipt: { wire: WIRE } },
      account: { usage: usage({ input: '5', 'cache-read': '1000' }).usage },
      terminal: null,
      instants: { sent: '2026-10-19T00:00:01.000Z' },
      cache: { kind: 'unmeasured', why: 'usage-absent' },
    } as unknown as DispatchRecord
    expect(withCache({ kind: 'generation' } as never, record)).not.toHaveProperty('cache')
    expect(withCache(null, record)).toBe(record)
  })

  it('goes into the fact of the dispatch', async () => {
    const record = await sent({ wire: WIRE, facts: [READ_ALL, ...ended(DONE)] })
    const f = fixture()
    const fact = dispatchFactOf(
      { state: { call: f.admit.call, consumer: f.admit.consumer }, request: null } as never,
      { record, logicalTerminal: null } as never,
    )
    expect(fact.cache).toEqual(record.cache)
  })
})

describe('what a request carries of the call it continues', () => {
  const f = fixture()
  const [supplier] = request.suppliers
  const access = { principal: f.admit.principal, tenant: f.admit.tenant }
  const settled = (over: Partial<DispatchRecord> = {}): DispatchRecord =>
    ({
      materialization: {
        receipt: {
          supplier: supplier.adoption,
          representation: request.representation,
          payloadDigest: 'a'.repeat(64),
          wire: WIRE,
        },
      },
      account: { usage: usage({ input: '5', 'cache-read': '600', 'cache-write': '395' }).usage },
      instants: { sent: '2026-10-19T00:00:01.000Z' },
      ...over,
    }) as unknown as DispatchRecord
  const reading = (
    answer: unknown,
  ): Pick<ModelCommands<typeof f.admit.principal>, 'dispatches'> => ({
    dispatches: async input => {
      expect(input).toEqual({ ...access, call: PREVIOUS })
      if (answer instanceof Error) throw answer
      return answer as Awaited<ReturnType<ModelCommands<unknown>['dispatches']>>
    },
  })
  const KNOWN = {
    kind: 'known',
    supplier: supplier.adoption,
    prefix: WIRE.prefix,
    continued: {
      call: PREVIOUS,
      cached: '995',
      total: '1000',
      bytes: '9000',
      lifetime: '300',
      at: '2026-10-19T00:00:01.000Z',
    },
  } as const

  it('is its supplier, its fingerprint, what it left in the cache, when it was sent and how long its marks live', async () => {
    expect(await chainBasisOf(reading({ ok: [settled()] }), access, PREVIOUS)).toEqual(KNOWN)
  })

  it('takes all of its input as left in the cache when the upstream reports no write', async () => {
    const implicit = settled({
      account: { usage: usage({ input: '400', 'cache-read': '600' }).usage },
    } as never)
    expect(await chainBasisOf(reading({ ok: [implicit] }), access, PREVIOUS)).toMatchObject({
      continued: { cached: '1000', total: '1000' },
    })
  })

  it.each([
    [
      'what the call changed of its own history, where it changed something',
      { own: ['replay-dropped'] },
    ],
    ['the reasoning effort of the call, where its request told one', { effort: 'low' }],
    ['that the call named no effort, where its request told that', { effort: null }],
  ])('tells %s', async (_what, told) => {
    const dropped = settled({
      materialization: {
        receipt: {
          supplier: supplier.adoption,
          representation: request.representation,
          payloadDigest: 'a'.repeat(64),
          wire: { ...WIRE, ...told },
        },
      },
    } as never)
    expect(await chainBasisOf(reading({ ok: [dropped] }), access, PREVIOUS)).toEqual({
      ...KNOWN,
      continued: { ...KNOWN.continued, ...told },
    })
  })

  const A = 'msg_aaaaaaaaaaaaaaaaaaaaaa' as MessageId
  const B = 'msg_bbbbbbbbbbbbbbbbbbbbbb' as MessageId

  it('carries what the receiver does not accept on this chain: what the call left out and what it was told (C4)', async () => {
    const told = settled({ unaccepted: [A], notAccepted: [B, A] })
    expect(await chainBasisOf(reading({ ok: [told] }), access, PREVIOUS)).toEqual({
      ...KNOWN,
      continued: { ...KNOWN.continued, unaccepted: [A] },
      unaccepted: [A, B],
    })
    expect(await chainBasisOf(reading({ ok: [settled()] }), access, PREVIOUS)).not.toHaveProperty(
      'unaccepted',
    )
  })

  it('is fixed with the request keeping, of what is not accepted, only messages the request still has', () => {
    const basis = { ...KNOWN, unaccepted: [A, B] }
    expect(basisFor(basis, [{ id: B }])).toEqual({ ...KNOWN, unaccepted: [B] })
    expect(basisFor(basis, [])).toEqual(KNOWN)
    expect(basisFor(KNOWN, [{ id: A }])).toBe(KNOWN)
    expect(basisFor({ kind: 'unreadable' }, [{ id: A }])).toEqual({ kind: 'unreadable' })
  })

  const unmarked = (kept?: string | null): DispatchRecord =>
    settled({
      materialization: {
        receipt: {
          supplier: supplier.adoption,
          representation: request.representation,
          payloadDigest: 'a'.repeat(64),
          wire: {
            ...WIRE,
            prefix: { ...WIRE.prefix, marks: [] },
            ...(kept === undefined ? {} : { kept }),
          },
        },
      },
    } as never)

  it('takes the time an upstream that caches by itself keeps what the call left, where no mark tells a lifetime', async () => {
    const lifetimeOf = async (record: DispatchRecord) => {
      const basis = await chainBasisOf(reading({ ok: [record] }), access, PREVIOUS)
      return basis.kind === 'known' ? basis.continued.lifetime : basis.kind
    }
    expect(await lifetimeOf(unmarked('600'))).toBe('600')
    // Not measured, and a record that does not cache so: neither tells a lifetime.
    expect(await lifetimeOf(unmarked(null))).toBeNull()
    expect(await lifetimeOf(unmarked())).toBeNull()
    // A request with marks is kept as long as its marks say.
    expect(await lifetimeOf(settled())).toBe('300')
  })

  it('lets a dispatch that read less call it expired past that time, and the upstream within it or where the time was not measured', async () => {
    const causeAfter = async (kept: string | null, at: string | null) => {
      const basis = await chainBasisOf(reading({ ok: [unmarked(kept)] }), access, PREVIOUS)
      if (basis.kind !== 'known') throw new Error('fixture basis')
      const record = await sent({
        wire: {
          ...WIRE,
          prefix: { ...WIRE.prefix, marks: [] },
          relation: { kind: 'extends' },
          kept,
        },
        continued: { ...basis.continued, at: at ?? basis.continued.at },
        facts: [account({ input: '700', 'cache-read': '300' }), ...ended(DONE)],
      })
      return record.cache?.kind === 'measured' ? record.cache.lost.map(part => part.cause) : null
    }
    // The clock of the fixture stands at the first second of 2026-10-19.
    const [hourBefore, justBefore] = ['2026-10-18T23:00:00.000Z', CONTINUED.at]
    expect(await causeAfter('600', hourBefore)).toEqual(['expired'])
    expect(await causeAfter('600', justBefore)).toEqual(['upstream'])
    expect(await causeAfter(null, hourBefore)).toEqual(['upstream'])
  })

  it('leaves as null what the call did not report: amounts the upstream did not give, a lifetime no mark had', async () => {
    const silent = settled({
      account: { usage: usage({ output: '7' }).usage },
      materialization: {
        receipt: {
          supplier: supplier.adoption,
          wire: {
            ...WIRE,
            prefix: { ...WIRE.prefix, marks: [{ at: 9, digest: 'b'.repeat(64), lifetime: null }] },
          },
        },
      },
    } as never)
    expect(await chainBasisOf(reading({ ok: [silent] }), access, PREVIOUS)).toMatchObject({
      kind: 'known',
      continued: { cached: null, total: null, bytes: '9000', lifetime: null },
    })
    const longest = settled({
      materialization: {
        receipt: {
          supplier: supplier.adoption,
          wire: {
            ...WIRE,
            prefix: {
              ...WIRE.prefix,
              marks: [
                { at: 2, digest: 'a'.repeat(64), lifetime: '3600' },
                { at: 9, digest: 'b'.repeat(64), lifetime: '300' },
              ],
            },
          },
        },
      },
    } as never)
    expect(await chainBasisOf(reading({ ok: [longest] }), access, PREVIOUS)).toMatchObject({
      continued: { lifetime: '3600' },
    })
  })

  it('is the last real dispatch, not a keep-alive after it: a keep-alive changes what the chain left, not what it continues', async () => {
    const kept = settled({ keepAlive: true } as never)
    const basis = await chainBasisOf(reading({ ok: [settled(), kept] }), access, PREVIOUS)
    expect(basis).toEqual(KNOWN)
    // A chain of keep-alives alone is no chain to continue.
    expect(await chainBasisOf(reading({ ok: [kept] }), access, PREVIOUS)).toEqual({
      kind: 'unreadable',
    })
  })

  it('counts the life of what the chain left from the last keep-alive that reported: reading an entry renews it', async () => {
    const LATER = '2026-10-19T00:58:05.000Z'
    const kept = settled({ keepAlive: true, instants: { sent: LATER } } as never)
    const read = await chainBasisOf(reading({ ok: [settled(), kept] }), access, PREVIOUS)
    expect(read).toEqual({ ...KNOWN, continued: { ...KNOWN.continued, at: LATER } })
    // One that went out and reported nothing proves no read: the life is counted from where it was.
    const silent = settled({ keepAlive: true, account: null, instants: { sent: LATER } } as never)
    expect(await chainBasisOf(reading({ ok: [settled(), silent] }), access, PREVIOUS)).toEqual(
      KNOWN,
    )
  })

  it('gives a keep-alive the entry its own call left: the marks of the last dispatch before it, aged from when that went', () => {
    const own = settled({ dispatch: 'mdisp_real' } as never)
    const self = settled({ dispatch: 'mdisp_kept', keepAlive: true } as never)
    expect(ownPrefixOf([own, self], self)).toEqual({
      kind: 'known',
      prefix: WIRE.prefix,
      sentAt: '2026-10-19T00:00:01.000Z',
    })
    // The second keep-alive reads what the first one touched.
    const first = settled({
      dispatch: 'mdisp_first',
      keepAlive: true,
      instants: { sent: '2026-10-19T00:58:05.000Z' },
    } as never)
    expect(ownPrefixOf([own, first, self], self)).toMatchObject({
      sentAt: '2026-10-19T00:58:05.000Z',
    })
    // Nothing went before it with a shape on the wire: what it would read cannot be told.
    expect(ownPrefixOf([self], self)).toEqual({ kind: 'unreadable' })
    // It leaves out what that dispatch left out (D11).
    const left = settled({ dispatch: 'mdisp_left', unaccepted: [A] } as never)
    expect(ownPrefixOf([left, self], self)).toMatchObject({ unaccepted: [A] })
    expect(
      ownPrefixOf([settled({ dispatch: 'x', materialization: null } as never), self], self),
    ).toEqual({
      kind: 'unreadable',
    })
  })

  it('is the last dispatch that was both materialized and reported, not a later one that was only reported', async () => {
    const reportedOnly = settled({ materialization: null })
    expect(
      await chainBasisOf(reading({ ok: [settled(), reportedOnly] }), access, PREVIOUS),
    ).toEqual(KNOWN)
  })

  it('reads no amount from a usage item that is not a known decimal, nor without the input', async () => {
    const nulls = { kind: 'known', continued: { cached: null, total: null } }
    const withUsage = (items: CallAccountReport['usage']) =>
      settled({ account: { usage: items } } as never)
    const item = (name: string, lexeme: string, state = 'known') => ({
      name,
      state,
      lexeme,
      unit: 'token',
    })
    const written = item('cache-write', '395')
    for (const items of [
      [item('input', 'x5'), item('cache-read', '600'), written],
      [item('input', '5x'), item('cache-read', '600'), written],
      [item('input', '5'), item('cache-read', '600', 'unknown'), written],
      [item('cache-read', '600'), written],
    ])
      expect(
        await chainBasisOf(reading({ ok: [withUsage(items as never)] }), access, PREVIOUS),
      ).toMatchObject(nulls)
  })

  it('knows no instant for a call whose sending was not recorded', async () => {
    const unsent = settled({ instants: undefined } as never)
    expect(await chainBasisOf(reading({ ok: [unsent] }), access, PREVIOUS)).toMatchObject({
      kind: 'known',
      continued: { at: null },
    })
  })

  it('is unreadable, never a failure, when the record cannot be read, has no usage or has no fingerprint', async () => {
    const unreadable = { kind: 'unreadable' }
    const denied = { failure: { kind: 'denied', action: 'read-account' } }
    expect(await chainBasisOf(reading(denied), access, PREVIOUS)).toEqual(unreadable)
    expect(await chainBasisOf(reading(new Error('storage')), access, PREVIOUS)).toEqual(unreadable)
    expect(await chainBasisOf(reading({ ok: [] }), access, PREVIOUS)).toEqual(unreadable)
    const unsettled = settled({ account: null })
    expect(await chainBasisOf(reading({ ok: [unsettled] }), access, PREVIOUS)).toEqual(unreadable)
    const blind = settled({
      materialization: { receipt: { supplier: supplier.adoption } },
    } as never)
    expect(await chainBasisOf(reading({ ok: [blind] }), access, PREVIOUS)).toEqual(unreadable)
  })

  const fixedWith = (chain: unknown) => {
    const fixed = unbox(judgeFixedModelRequest({ ...request, chain }))
    if (fixed.kind !== 'llm') throw new Error('fixture request')
    return fixed
  }
  const CHAIN = { followUp: 'expected', change: 'none', continues: PREVIOUS }

  it('tells a dispatch to the same supplier the fingerprint and the call it continues', () => {
    expect(chainedOf(fixedWith({ ...CHAIN, basis: KNOWN }), supplier)).toEqual({
      prefix: { kind: 'known', prefix: WIRE.prefix, sentAt: KNOWN.continued.at },
      call: KNOWN.continued,
    })
  })

  it('tells a dispatch what the request it continues left out as not accepted (D11)', () => {
    const left = { ...KNOWN, continued: { ...KNOWN.continued, unaccepted: [A] } }
    expect(chainedOf(fixedWith({ ...CHAIN, basis: left }), supplier).prefix).toEqual({
      kind: 'known',
      prefix: WIRE.prefix,
      sentAt: KNOWN.continued.at,
      unaccepted: [A],
    })
  })

  it('tells a dispatch nothing when the request continues no call, or the call went to another receiver', () => {
    const none = { prefix: { kind: 'none' } }
    expect(chainedOf(fixedWith({ followUp: 'expected', change: 'none' }), supplier)).toEqual(none)
    const elsewhere = { ...supplier, adoption: { ...supplier.adoption, name: 'other' } }
    expect(chainedOf(fixedWith({ ...CHAIN, basis: KNOWN }), elsewhere)).toEqual(none)
  })

  it('tells a dispatch the continued call was unreadable when the request says so', () => {
    expect(chainedOf(fixedWith({ ...CHAIN, basis: { kind: 'unreadable' } }), supplier)).toEqual({
      prefix: { kind: 'unreadable' },
    })
  })

  describe('what the entry it left can still give', () => {
    const SENT = Date.parse('2026-10-19T00:00:01.000Z')
    const at = (records: readonly DispatchRecord[], after: number) =>
      entryOf(PREVIOUS, records, SENT + after)
    const kept = (after: number, over: object = {}): DispatchRecord =>
      settled({
        keepAlive: true,
        instants: { sent: new Date(SENT + after).toISOString() },
        ...over,
      } as never)

    it('lives for the longest lifetime of its marks from the moment its request was sent, and is quiet from then on', () => {
      expect(at([settled()], 0)).toEqual({ alive: true, quietMs: 0 })
      expect(at([settled()], 299_999)).toEqual({ alive: true, quietMs: 299_999 })
      expect(at([settled()], 300_000)).toEqual({ alive: false, quietMs: 300_000 })
    })

    it('a keep-alive that read it lets it live from then, and leaves the quiet of the call as it is', () => {
      const records = [settled(), kept(200_000)]
      expect(at(records, 499_999)).toEqual({ alive: true, quietMs: 499_999 })
      expect(at(records, 500_000)).toEqual({ alive: false, quietMs: 500_000 })
      const lost = [settled(), kept(200_000, { account: null })]
      expect(at(lost, 499_999)).toEqual({ alive: false, quietMs: 499_999 })
    })

    it('tells what it can: no clock or no moment tells neither, no lifetime leaves only the quiet', () => {
      const neither = { alive: null, quietMs: null }
      expect(entryOf(PREVIOUS, [settled()], undefined)).toEqual(neither)
      expect(entryOf(PREVIOUS, [settled()], Number.NaN)).toEqual(neither)
      expect(at([settled({ instants: { sent: null } } as never)], 5)).toEqual(neither)
      const unmarked = {
        ...WIRE,
        prefix: { ...WIRE.prefix, marks: [{ at: 9, digest: 'b'.repeat(64), lifetime: null }] },
      }
      const receipt = { supplier: supplier.adoption, wire: unmarked }
      const implicit = settled({ materialization: { receipt } } as never)
      expect(at([implicit], 5)).toEqual({ alive: null, quietMs: 5 })
    })

    it('answers nothing for a call that left no record that reads', () => {
      expect(at([], 5)).toBeNull()
      expect(at([kept(1)], 5)).toBeNull()
      expect(at([settled({ account: null } as never)], 5)).toBeNull()
    })
  })
})

describe('the chain a fixed request states', () => {
  const judged = (chain: unknown) => judgeFixedModelRequest({ ...request, chain })
  const basis = { kind: 'unreadable' }

  it('names a continued call with what was read of it, or neither', () => {
    expect(judged({ followUp: 'none', change: 'none' })).toMatchObject({ ok: {} })
    expect(
      judged({ followUp: 'expected', change: 'compaction', continues: PREVIOUS, basis }),
    ).toMatchObject({ ok: { chain: { continues: PREVIOUS, basis } } })
    expect(judged({ followUp: 'expected', change: 'none', continues: PREVIOUS })).toMatchObject({
      failure: { field: '/chain/basis', reason: 'missing' },
    })
    expect(judged({ followUp: 'expected', change: 'none', basis })).toMatchObject({
      failure: { field: '/chain/basis', reason: 'missing' },
    })
  })

  it('refuses a chain without its two statements, and a value outside them', () => {
    expect(judged({ change: 'none' })).toMatchObject({ failure: { field: '/chain/followUp' } })
    expect(judged({ followUp: 'expected' })).toMatchObject({ failure: { field: '/chain/change' } })
    expect(judged({ followUp: 'maybe', change: 'none' })).toMatchObject({
      failure: { field: '/chain/followUp', reason: 'value' },
    })
    expect(judged({ followUp: 'none', change: 'model-changed' })).toMatchObject({
      failure: { field: '/chain/change', reason: 'value' },
    })
  })

  it('refuses a basis that is not a fingerprint of fixed size', () => {
    const known = {
      kind: 'known',
      supplier: request.suppliers[0].adoption,
      prefix: WIRE.prefix,
      continued: CONTINUED,
    }
    const withBasis = (value: unknown) =>
      judged({ followUp: 'expected', change: 'none', continues: PREVIOUS, basis: value })
    expect(withBasis(known)).toMatchObject({ ok: { chain: { basis: known } } })
    const marks = Array.from({ length: 17 }, () => WIRE.prefix.marks[0])
    expect(withBasis({ ...known, prefix: { ...WIRE.prefix, marks } })).toMatchObject({
      failure: { field: '/chain/basis/prefix/marks' },
    })
    expect(withBasis({ ...known, prefix: { ...WIRE.prefix, whole: 'short' } })).toMatchObject({
      failure: { field: '/chain/basis/prefix' },
    })
    expect(withBasis({ kind: 'unreadable', prefix: WIRE.prefix })).toMatchObject({
      failure: { field: '/chain/basis', reason: 'unknown-field' },
    })
  })
})
