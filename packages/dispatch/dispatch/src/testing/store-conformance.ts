import type {
  AskedIsolation,
  Dispatch,
  DispatchEvent,
  DispatchId,
  Instant,
  SessionRef,
  TenantId,
} from '@omne-harness/dispatch-contract'
import type { DispatchStore, StoreAnswer, StoreRead } from '../store.ts'

export type StoreConformanceCase = Readonly<{
  name: string
  /** Runs the case against a store of its own; rejects with what did not hold. */
  run(open: () => Promise<DispatchStore>): Promise<void>
}>

const T1 = 'conformance-tenant-1' as TenantId
const T2 = 'conformance-tenant-2' as TenantId
const PARENT = 'conformance-parent' as SessionRef
const at = (second: number) => `2026-11-20T00:00:${String(second).padStart(2, '0')}.000Z` as Instant

const LOOP_BASIS = { owner: 'loops', record: 'careful', revision: '1', digest: 'sha256:loop' }
const NO_NODES = { done: [], stopped: [] }
const ENDED = { done: ['take'], stopped: ['hold'] }

/** An accepted dispatch of the conformance parent, numbered so that identities and times differ. */
export function acceptedDispatch(number: number, change: Partial<Dispatch> = {}): Dispatch {
  return {
    id: `dsp_${String(number).padStart(64, '0')}` as DispatchId,
    tenant: T1,
    dispatcher: PARENT,
    call: `call-${number}`,
    callId: null,
    mode: 'delegate',
    agent: 'helper',
    name: null,
    instruction: `work ${number}`,
    expectation: null,
    shape: null,
    context: null,
    place: null,
    isolation: null,
    allow: [],
    session: `conformance-child-${number}` as SessionRef,
    state: 'accepted',
    report: null,
    failure: null,
    landing: null,
    stop: null,
    delivery: null,
    notice: null,
    isInnerStep: false,
    loop: null,
    model: null,
    interrupted: null,
    acceptedAt: at(number),
    changedAt: at(number),
    ...change,
  }
}

function same(actual: unknown, expected: unknown, what: string): void {
  const left = JSON.stringify(actual)
  const right = JSON.stringify(expected)
  if (left !== right) throw new Error(`${what}: expected ${right}, got ${left}`)
}

function committed<T>(answer: StoreAnswer<T>, what: string): T {
  if (answer.kind !== 'committed') throw new Error(`${what}: the commit answered ${answer.kind}`)
  return answer.value
}

function read<T>(answer: StoreRead<T>, what: string): T {
  if (answer.kind !== 'read') throw new Error(`${what}: the read answered ${answer.kind}`)
  return answer.value
}

const ids = (rows: readonly Dispatch[]) => rows.map(row => row.id)

async function accept(
  store: DispatchStore,
  dispatch: Dispatch,
  maxOpen = 8,
  tenant = T1,
  asked: AskedIsolation = 'shared',
) {
  return committed(await store.accept(tenant, { dispatch, asked, maxOpen }), 'accept')
}

async function apply(store: DispatchStore, id: DispatchId, event: DispatchEvent, second = 30) {
  return committed(await store.apply(T1, { of: { id }, event, at: at(second) }), event.kind)
}

/** A dispatch taken to `reported` with its delivery pending. */
async function reported(store: DispatchStore, number: number): Promise<Dispatch> {
  const dispatch = acceptedDispatch(number)
  await accept(store, dispatch)
  await apply(store, dispatch.id, { kind: 'session-created' })
  const result = await apply(store, dispatch.id, { kind: 'report', text: `report ${number}` })
  if (result.kind !== 'changed') throw new Error(`report: ${result.kind}`)
  return result.dispatch
}

const IN_COPIES: Partial<Dispatch> = {
  name: '运费',
  place: 'shop',
  isolation: {
    roots: [
      {
        at: 'main',
        name: 'shop',
        workspace: 'wsp_1',
        instance: 'wsi_1',
        directory: '/src/shop',
        writable: true,
      },
    ],
    without: [],
    notes: [],
    copies: { kind: 'unlaid' },
    kept: null,
  },
}

export const storeConformanceCases: readonly StoreConformanceCase[] = [
  {
    name: 'judges the name of work with what is open beside it in one commit',
    async run(open) {
      const store = await open()
      const refusal = (reason: string) => ({ kind: 'refused', reason })
      const own = (number: number, change: Partial<Dispatch> = {}) =>
        accept(store, acceptedDispatch(number, { ...IN_COPIES, ...change }), 8, T1, 'own')
      same((await own(1)).kind, 'accepted', 'the first of the name')
      same((await own(1)).kind, 'recalled', 'the same again')
      same(await own(2), refusal('name-taken'), 'another of the name')
      same((await own(3, { name: '优惠券' })).kind, 'accepted', 'another name')
      const named = acceptedDispatch(4, { name: '别的', place: 'shop' })
      same(await accept(store, named, 8, T1, 'unsaid'), refusal('isolation-unsaid'), 'unsaid')
      same((await accept(store, named)).kind, 'accepted', 'said to share')
      await apply(store, acceptedDispatch(1).id, { kind: 'withdraw', by: 'dispatcher' })
      same((await own(5)).kind, 'accepted', 'the name of one that ended')
    },
  },
  {
    name: 'keeps a dispatch among the unfinished until its copies are discarded',
    async run(open) {
      const store = await open()
      const dispatch = acceptedDispatch(1, IN_COPIES)
      await accept(store, dispatch, 8, T1, 'own')
      await apply(store, dispatch.id, {
        kind: 'session-failed',
        cause: 'copies-not-laid',
        detail: 'full',
      })
      await store.recordDelivery(T1, {
        id: dispatch.id,
        handed: 'failed',
        delivery: { kind: 'wait-closed' },
        at: at(31),
      })
      const left = async () => read(await store.unfinished(T1), 'unfinished').length
      same(await left(), 1, 'the copies are still to go')
      const dropped = { id: dispatch.id, at: at(32) }
      const gone = committed(await store.dropCopies(T1, dropped), 'drop')
      same(gone?.isolation?.copies, { kind: 'dropped' }, 'the copies')
      same(await left(), 0, 'nothing is left to do')
      same(committed(await store.dropCopies(T1, dropped), 'again')?.changedAt, at(32), 'once')
    },
  },
  {
    name: 'registers a dispatch once, recalls the same request and refuses another under its identity',
    async run(open) {
      const store = await open()
      const dispatch = acceptedDispatch(1)
      same(await accept(store, dispatch), { kind: 'accepted', dispatch }, 'the first acceptance')
      same(await accept(store, dispatch), { kind: 'recalled', dispatch }, 'the same request again')
      const others: Partial<Dispatch>[] = [
        { dispatcher: 'another-parent' as SessionRef },
        { call: 'another-call' },
        { mode: 'spawn' },
        { agent: 'another-agent' },
        { instruction: 'something else' },
        { expectation: 'three bullets' },
        { loop: { name: 'careful', basis: LOOP_BASIS } },
      ]
      for (const change of others)
        same(
          await accept(store, { ...dispatch, ...change }),
          { kind: 'conflict' },
          JSON.stringify(change),
        )
      same(read(await store.dispatch(T1, dispatch.id), 'read'), dispatch, 'the stored dispatch')
      // The loop of a request is its name: the judgment it was accepted by stays the first one.
      const named = { ...acceptedDispatch(2), loop: { name: 'careful', basis: LOOP_BASIS } }
      const later = { name: 'careful', basis: { ...LOOP_BASIS, revision: '2' } }
      same(await accept(store, named), { kind: 'accepted', dispatch: named }, 'with a loop')
      same(
        await accept(store, { ...named, loop: later }),
        { kind: 'recalled', dispatch: named },
        'the same loop judged again',
      )
      same(await accept(store, { ...named, loop: null }), { kind: 'conflict' }, 'without its loop')
      // The loop of a workflow is its graph: the same graph is the same request, and is read back whole.
      const graph = {
        start: 'take',
        nodes: { take: { kind: 'take', exits: { taken: { to: 'end' } } } },
      }
      const run = acceptedDispatch(3, { mode: 'workflow', agent: 'coding', loop: { graph } })
      same(await accept(store, run), { kind: 'accepted', dispatch: run }, 'with a graph')
      same(
        await accept(store, { ...run, loop: { graph: structuredClone(graph) } }),
        { kind: 'recalled', dispatch: run },
        'the same graph again',
      )
      same(
        await accept(store, { ...run, loop: { graph: { ...graph, start: 'end' } } }),
        { kind: 'conflict' },
        'another graph',
      )
      same(read(await store.dispatch(T1, run.id), 'read'), run, 'the stored workflow')
      const model = { name: 'gpt-x', reasoningEffort: 'high', basis: LOOP_BASIS } as const
      const chosen = acceptedDispatch(4, { mode: 'spawn', model })
      same(await accept(store, chosen), { kind: 'accepted', dispatch: chosen }, 'with a model')
      same(read(await store.dispatch(T1, chosen.id), 'read'), chosen, 'the stored model')
    },
  },
  {
    name: 'registers what a workflow dispatches as its inner steps, at every depth, and recalls it as registered',
    async run(open) {
      const store = await open()
      const by = (dispatcher: Dispatch, number: number, mode: Dispatch['mode'] = 'delegate') =>
        acceptedDispatch(number, { dispatcher: dispatcher.session, mode })
      const registered = async (dispatch: Dispatch, isInnerStep: boolean, what: string) => {
        const wanted = { ...dispatch, isInnerStep }
        same(await accept(store, dispatch), { kind: 'accepted', dispatch: wanted }, what)
        same(
          await accept(store, dispatch),
          { kind: 'recalled', dispatch: wanted },
          `${what}, again`,
        )
        same(read(await store.dispatch(T1, dispatch.id), 'read'), wanted, `${what}, stored`)
      }
      const graph = { start: 'end', nodes: {} }
      const workflow = acceptedDispatch(1, { mode: 'workflow', loop: { graph } })
      const step = by(workflow, 2)
      const handedOff = by(step, 4, 'handoff')
      const plain = acceptedDispatch(6)
      await registered(workflow, false, 'the workflow')
      await registered(step, true, 'its step')
      await registered(by(step, 3, 'spawn'), true, 'a step of the step')
      await registered(handedOff, true, 'work the step hands off')
      await registered(by(handedOff, 5), false, 'what the session handed to dispatches')
      await registered(plain, false, 'a dispatch outside a workflow')
      await registered(by(plain, 7), false, 'one below it')
    },
  },
  {
    name: 'judges the count of open dispatches in the commit that registers one',
    async run(open) {
      const store = await open()
      await accept(store, acceptedDispatch(1), 2)
      await accept(store, acceptedDispatch(2), 2)
      same(
        await accept(store, acceptedDispatch(3), 2),
        { kind: 'refused', reason: 'too-many-open' },
        'the third',
      )
      same(read(await store.dispatch(T1, acceptedDispatch(3).id), 'read'), null, 'not registered')
      same(read(await store.openOf(T1, PARENT), 'openOf'), 2, 'two open')
      same((await accept(store, acceptedDispatch(1), 2)).kind, 'recalled', 'a recall at the limit')
      await apply(store, acceptedDispatch(1).id, { kind: 'withdraw', by: 'dispatcher' })
      same(read(await store.openOf(T1, PARENT), 'openOf'), 1, 'one open after an end')
      same((await accept(store, acceptedDispatch(3), 2)).kind, 'accepted', 'the third after an end')
      const elsewhere = acceptedDispatch(4, { dispatcher: 'another-parent' as SessionRef })
      same((await accept(store, elsewhere, 1)).kind, 'accepted', 'the count is per dispatcher')
    },
  },
  {
    name: 'applies an event to the row it reads, and writes the next row in the same commit',
    async run(open) {
      const store = await open()
      const dispatch = acceptedDispatch(1)
      await accept(store, dispatch)
      const started = await apply(store, dispatch.id, { kind: 'session-created' }, 31)
      same(started.kind, 'changed', 'session-created')
      const stored = read(await store.dispatch(T1, dispatch.id), 'read')
      same(stored, { ...dispatch, state: 'started', changedAt: at(31) }, 'the started row')
      same((await apply(store, dispatch.id, { kind: 'session-created' })).kind, 'recalled', 'again')
      const bySession = committed(
        await store.apply(T1, {
          of: { session: dispatch.session },
          event: { kind: 'report', text: 'done' },
          at: at(32),
        }),
        'report by session',
      )
      same(bySession.kind, 'changed', 'the report of the dispatched session')
      const after = read(await store.ofSession(T1, dispatch.session), 'ofSession')
      same(after?.report, { text: 'done', origin: 'report' }, 'the report')
      same(after?.delivery, { kind: 'pending' }, 'the delivery')
    },
  },
  {
    name: 'leaves the row as it is when the event is refused or changes nothing, and answers absent for no row',
    async run(open) {
      const store = await open()
      const before = await reported(store, 1)
      const refused = await apply(store, before.id, { kind: 'withdraw', by: 'dispatcher' })
      same(refused, { kind: 'refused', reason: 'already-reported', dispatch: before }, 'withdraw')
      const unchanged = await apply(store, before.id, {
        kind: 'run-failed',
        detail: 'x',
      })
      same(unchanged, { kind: 'unchanged', dispatch: before }, 'a late failure')
      same(read(await store.dispatch(T1, before.id), 'read'), before, 'the row')
      same(
        await apply(store, acceptedDispatch(9).id, { kind: 'withdraw', by: 'dispatcher' }),
        { kind: 'absent' },
        'no row',
      )
      const noSession = await store.apply(T1, {
        of: { session: 'nobody' as SessionRef },
        event: { kind: 'report', text: 'x' },
        at: at(40),
      })
      same(committed(noSession, 'report'), { kind: 'absent' }, 'no dispatch of that session')
    },
  },
  {
    name: 'records the place of a pending delivery once and never replaces it',
    async run(open) {
      const store = await open()
      const before = await reported(store, 1)
      const result = { kind: 'delivered', to: 'result' } as const
      const first = committed(
        await store.recordDelivery(T1, {
          id: before.id,
          handed: 'reported',
          delivery: result,
          at: at(41),
        }),
        'recordDelivery',
      )
      same(first.kind, 'recorded', 'the first record')
      const again = committed(
        await store.recordDelivery(T1, {
          id: before.id,
          handed: 'reported',
          delivery: result,
          at: at(42),
        }),
        'recordDelivery',
      )
      same(again.kind, 'recalled', 'the same place again')
      for (const delivery of [
        { kind: 'delivered', to: 'input' },
        { kind: 'undeliverable' },
        { kind: 'wait-closed' },
      ] as const) {
        const other = committed(
          await store.recordDelivery(T1, {
            id: before.id,
            handed: 'reported',
            delivery,
            at: at(43),
          }),
          'recordDelivery',
        )
        same(other.kind, 'conflict', `another place: ${JSON.stringify(delivery)}`)
      }
      const stored = read(await store.dispatch(T1, before.id), 'read')
      same(stored?.delivery, result, 'the recorded place')
      same(stored?.changedAt, at(41), 'the time of the record')
      const absent = await store.recordDelivery(T1, {
        id: acceptedDispatch(9).id,
        handed: 'reported',
        delivery: result,
        at: at(44),
      })
      same(committed(absent, 'recordDelivery'), { kind: 'absent' }, 'no row')
      const lost = await reported(store, 3)
      const undeliverable = { kind: 'undeliverable' } as const
      const closed = { kind: 'wait-closed' } as const
      const placed = async (delivery: typeof undeliverable | typeof closed) =>
        committed(
          await store.recordDelivery(T1, {
            id: lost.id,
            handed: 'reported',
            delivery,
            at: at(46),
          }),
          'recordDelivery',
        ).kind
      same(await placed(undeliverable), 'recorded', 'a place that is not a delivery')
      same(await placed(undeliverable), 'recalled', 'the same place again')
      same(await placed(closed), 'conflict', 'another place that is not a delivery')
      const started = acceptedDispatch(2)
      await accept(store, started)
      const early = committed(
        await store.recordDelivery(T1, {
          id: started.id,
          handed: 'accepted',
          delivery: result,
          at: at(45),
        }),
        'recordDelivery',
      )
      same(early.kind, 'conflict', 'a dispatch without an outcome has no delivery to record')
    },
  },
  {
    name: 'confirms a stop that was asked for, once, and nothing else',
    async run(open) {
      const store = await open()
      const dispatch = acceptedDispatch(1)
      await accept(store, dispatch)
      await apply(store, dispatch.id, { kind: 'session-created' })
      const before = committed(
        await store.confirmStop(T1, {
          id: dispatch.id,
          at: at(50),
          nodes: NO_NODES,
          landing: null,
        }),
        'stop',
      )
      same(before?.stop, null, 'no stop was asked for')
      await apply(store, dispatch.id, { kind: 'withdraw', by: 'dispatcher' })
      const confirmed = committed(
        await store.confirmStop(T1, {
          id: dispatch.id,
          at: at(51),
          nodes: NO_NODES,
          landing: null,
        }),
        'stop',
      )
      same([confirmed?.stop, confirmed?.changedAt], ['confirmed', at(51)], 'confirmed')
      const again = committed(
        await store.confirmStop(T1, {
          id: dispatch.id,
          at: at(52),
          nodes: NO_NODES,
          landing: null,
        }),
        'stop',
      )
      same(again?.changedAt, at(51), 'confirmed once')
      const none = await store.confirmStop(T1, {
        id: acceptedDispatch(9).id,
        at: at(53),
        nodes: NO_NODES,
        landing: null,
      })
      same(committed(none, 'stop'), null, 'no row')
    },
  },
  {
    name: 'confirms the stop of an interrupted workflow with the nodes its run ended on, and its outcome is due from then',
    async run(open) {
      const store = await open()
      const dispatch = acceptedDispatch(1, { mode: 'workflow' })
      await accept(store, dispatch)
      await apply(store, dispatch.id, { kind: 'session-created' })
      await apply(store, dispatch.id, { kind: 'withdraw', by: 'call-stopped' })
      const asked = read(await store.dispatch(T1, dispatch.id), 'read')
      same(
        [asked?.interrupted, asked?.delivery],
        [{ by: 'call-stopped', nodes: null }, null],
        'asked',
      )
      committed(
        await store.confirmStop(T1, { id: dispatch.id, at: at(60), nodes: ENDED, landing: null }),
        'stop',
      )
      const stopped = read(await store.dispatch(T1, dispatch.id), 'read')
      same(
        [stopped?.stop, stopped?.interrupted, stopped?.delivery],
        ['confirmed', { by: 'call-stopped', nodes: ENDED }, { kind: 'pending' }],
        'confirmed with its nodes',
      )
    },
  },
  {
    name: 'lists by dispatcher and by session in the order of acceptance, and filters by state',
    async run(open) {
      const store = await open()
      const third = acceptedDispatch(3)
      const first = acceptedDispatch(1)
      const second = acceptedDispatch(2, { dispatcher: 'another-parent' as SessionRef })
      for (const dispatch of [third, first, second]) await accept(store, dispatch)
      await apply(store, first.id, { kind: 'withdraw', by: 'dispatcher' })
      const list = async (query: Parameters<DispatchStore['list']>[1]) =>
        ids(read(await store.list(T1, query), 'list'))
      same(await list({ by: { dispatcher: PARENT } }), [first.id, third.id], 'by dispatcher')
      same(
        await list({ by: { dispatcher: PARENT }, states: ['withdrawn'] }),
        [first.id],
        'by state',
      )
      same(await list({ by: { dispatcher: PARENT }, states: [] }), [], 'no state named')
      same(
        await list({ by: { sessions: [third.session, second.session, 'nobody' as SessionRef] } }),
        [second.id, third.id],
        'by sessions',
      )
      same(await list({ by: { sessions: [] } }), [], 'no session named')
      same(await list({ by: { dispatcher: 'nobody' as SessionRef } }), [], 'an unknown dispatcher')
    },
  },
  {
    name: 'owes the event of a report in the commit that records the report, and settles it once',
    async run(open) {
      const store = await open()
      const before = await reported(store, 1)
      same(before.notice, 'pending', 'owed by the report')
      same(read(await store.dispatch(T1, before.id), 'read'), before, 'stored with the report')
      const settle = async (notice: 'taken' | 'refused', second: number) =>
        committed(
          await store.recordNotice(T1, { id: before.id, notice, at: at(second) }),
          'recordNotice',
        )
      const after = { ...before, notice: 'taken', changedAt: at(41) }
      same(await settle('taken', 41), { kind: 'recorded', dispatch: after }, 'the first end')
      same(await settle('taken', 42), { kind: 'recalled', dispatch: after }, 'the same end again')
      same(await settle('refused', 43), { kind: 'conflict', dispatch: after }, 'another end')
      same(read(await store.dispatch(T1, before.id), 'read'), after, 'the stored end')
      const absent = await store.recordNotice(T1, {
        id: acceptedDispatch(9).id,
        notice: 'taken',
        at: at(44),
      })
      same(committed(absent, 'recordNotice'), { kind: 'absent' }, 'no row')
    },
  },
  {
    name: 'gives the dispatches that still have a step to take, and no others',
    async run(open) {
      const store = await open()
      const accepted = acceptedDispatch(1)
      await accept(store, accepted)
      const pending = await reported(store, 2)
      const delivered = await reported(store, 3)
      await store.recordDelivery(T1, {
        id: delivered.id,
        handed: 'reported',
        delivery: { kind: 'delivered', to: 'result' },
        at: at(41),
      })
      await store.recordNotice(T1, { id: delivered.id, notice: 'refused', at: at(41) })
      const owing = await reported(store, 6)
      const result = { kind: 'delivered', to: 'result' } as const
      await store.recordDelivery(T1, {
        id: owing.id,
        handed: 'reported',
        delivery: result,
        at: at(41),
      })
      const stopping = acceptedDispatch(4)
      await accept(store, stopping)
      await apply(store, stopping.id, { kind: 'session-created' })
      await apply(store, stopping.id, { kind: 'withdraw', by: 'dispatcher' })
      await store.recordDelivery(T1, {
        id: stopping.id,
        handed: 'withdrawn',
        delivery: { kind: 'wait-closed' },
        at: at(42),
      })
      const unfinished = async () => ids(read(await store.unfinished(T1), 'unfinished'))
      same(await unfinished(), [accepted.id, pending.id, stopping.id, owing.id], 'four unfinished')
      await store.confirmStop(T1, { id: stopping.id, at: at(43), nodes: NO_NODES, landing: null })
      same(await unfinished(), [accepted.id, pending.id, owing.id], 'the stop is finished')
      await store.recordNotice(T1, { id: owing.id, notice: 'taken', at: at(44) })
      same(await unfinished(), [accepted.id, pending.id], 'the told event is finished')
    },
  },
  {
    name: 'keeps the dispatches of one tenant out of every read and every commit of another',
    async run(open) {
      const store = await open()
      const dispatch = acceptedDispatch(1)
      await accept(store, dispatch)
      same(read(await store.dispatch(T2, dispatch.id), 'read'), null, 'by identity')
      same(read(await store.ofSession(T2, dispatch.session), 'read'), null, 'by session')
      same(read(await store.openOf(T2, PARENT), 'read'), 0, 'the count')
      same(read(await store.list(T2, { by: { dispatcher: PARENT } }), 'read'), [], 'the list')
      same(read(await store.unfinished(T2), 'read'), [], 'the unfinished')
      const event = { kind: 'withdraw', by: 'dispatcher' } as const
      const applied = await store.apply(T2, { of: { id: dispatch.id }, event, at: at(40) })
      same(committed(applied, 'apply'), { kind: 'absent' }, 'an event of another tenant')
      const theirs = { ...dispatch, tenant: T2 }
      same((await accept(store, theirs, 8, T2)).kind, 'accepted', 'the same identity elsewhere')
      same(read(await store.dispatch(T1, dispatch.id), 'read'), dispatch, 'the first is untouched')
    },
  },
]
