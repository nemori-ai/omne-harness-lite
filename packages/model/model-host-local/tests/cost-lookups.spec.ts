import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  decodeModelOperationId,
  type DispatchRecord,
  type ModelCallId,
} from '@omne-harness/model-contract'
import type { CostLookupAnswer, ModelCommands } from '@omne-harness/model-contract/provider'
import { createCostLookups, lookupSource } from '../src/plugins/cost-lookups.ts'
import { reportRuntimeEvent, type RuntimeEvent } from '../src/plugins/runtime.ts'

const ACCESS = { principal: 'host', tenant: 'tenant' as unknown as TenantId }
const CALL = 'mcall_one' as ModelCallId
const ENDED = '2026-12-22T00:00:00.000Z'
const SCHEDULE = [0, 60_000, 600_000]
const after = (ms: number) => new Date(Date.parse(ENDED) + ms).toISOString()
const op = (() => {
  let n = 0
  return () => {
    const decoded = decodeModelOperationId(`mop_lookup-${++n}`)
    if ('failure' in decoded) throw new Error('fixture operation')
    return decoded.ok
  }
})()

type Over = { readonly [K in keyof DispatchRecord]?: DispatchRecord[K] | undefined }

function dispatch(over: Over = {}): DispatchRecord {
  return {
    dispatch: 'mdisp_one',
    send: 'started',
    terminal: {
      kind: 'failed',
      fault: { cause: 'stream-lost', diagnostic: 'd', upstreamStatus: null },
    },
    account: null,
    request: 'gen-1',
    instants: {
      prepared: null,
      sent: null,
      responseStarted: null,
      firstContent: null,
      ended: ENDED,
    },
    ...over,
  } as DispatchRecord
}

/** The step over one dispatch record, a scripted answer and a late-fact entry that answers as told. */
function stepping(
  record: DispatchRecord,
  answer: CostLookupAnswer,
  refuse = false,
  given: Readonly<{
    records?: 'unavailable'
    lookup?: 'absent'
    now?: string
    drop?: 'dropped' | 'unavailable'
  }> = {},
) {
  const facts: Parameters<ModelCommands<unknown>['recordLateFact']>[0][] = []
  const asked: unknown[] = []
  const reports: RuntimeEvent[] = []
  const drops: unknown[] = []
  const lookups = createCostLookups({
    commands: {
      dispatches: input => {
        asked.push({ records: input })
        return Promise.resolve(
          given.records === 'unavailable'
            ? { failure: { kind: 'unavailable', dependency: 'model-records', diagnostic: 'd' } }
            : { ok: [record] },
        ) as never
      },
    },
    lookup:
      given.lookup === 'absent'
        ? undefined
        : input => {
            asked.push(input)
            return Promise.resolve(answer)
          },
    drop: input => {
      drops.push(input)
      return Promise.resolve(given.drop ?? 'dropped')
    },
    limits: { costLookupAfterMs: SCHEDULE },
    clock: { now: () => given.now ?? ENDED },
    report: event => reports.push(event),
    operation: op,
  })
  const recordLateFact: ModelCommands<unknown>['recordLateFact'] = input => {
    facts.push(input)
    return Promise.resolve(
      refuse
        ? { failure: { kind: 'unavailable', dependency: 'model-records', diagnostic: 'd' } }
        : { ok: { revision: '9', recovered: false } },
    ) as never
  }
  const step = (stopping = new AbortController().signal) =>
    lookups.step(CALL, ACCESS, recordLateFact, stopping)
  return { step, facts, asked, reports, drops }
}

const FOUND: CostLookupAnswer = {
  kind: 'found',
  cost: [{ state: 'known', lexeme: '0.0000916', unit: 'openrouter-credit', source: 'billable' }],
  place: 'openrouter/OpenAI',
}

describe('a batch dispatch of a settled call, kept by its upstream', () => {
  const job = { id: 'batch-1', poll: 'https://gateway/batch-1', result: null, cancel: null }
  const batch = { batch: true, job } as const
  const known = {
    account: { receipt: 'primary', cost: FOUND.kind === 'found' ? FOUND.cost : [] },
  } as unknown as Partial<DispatchRecord>
  const OWED = { ...ACCESS, call: CALL, dispatch: 'mdisp_one' }

  it('is dropped once its cost is known, found or given up, and not while a question is left', async () => {
    const taken = stepping(dispatch({ ...batch, ...known }), FOUND)
    expect(await taken.step()).toBeNull()
    expect([taken.drops, taken.facts]).toEqual([[OWED], []])
    const found = stepping(dispatch(batch), FOUND)
    expect(await found.step()).toBeNull()
    expect(found.drops).toEqual([OWED])
    const last = dispatch({ ...batch, lookup: { misses: 2, exhausted: false } })
    const given = stepping(last, { kind: 'missed' }, false, { now: after(600_000) })
    expect(await given.step()).toBeNull()
    expect(given.drops).toEqual([OWED])
    const waiting = stepping(dispatch(batch), { kind: 'missed' })
    expect(await waiting.step()).toBe(60_000)
    const refused = stepping(dispatch(batch), FOUND, true)
    expect(await refused.step()).toBe(0)
    expect([waiting.drops, refused.drops]).toEqual([[], []])
  })

  it('is asked nothing when it runs, never became a job, or was no batch', async () => {
    for (const over of [
      { ...batch, ...known, terminal: null },
      { batch: true, ...known },
      { job, ...known },
    ] as readonly Partial<DispatchRecord>[]) {
      const s = stepping(dispatch(over), FOUND)
      expect(await s.step()).toBeNull()
      expect(s.drops).toEqual([])
    }
  })

  it('that its upstream keeps all the same is told, and owes nothing', async () => {
    const s = stepping(dispatch({ ...batch, ...known }), FOUND, false, { drop: 'unavailable' })
    expect(await s.step()).toBeNull()
    expect(s.reports).toEqual([{ kind: 'job-kept', reason: 'unavailable' }])
  })
})

describe('the cost lookups of a settled call', () => {
  it('records a found cost where there was no account, with the rest unknown, from the request id, and owes nothing more', async () => {
    const s = stepping(dispatch(), FOUND)
    expect(await s.step()).toBeNull()
    expect(s.asked).toEqual([
      { records: { ...ACCESS, call: CALL } },
      { ...ACCESS, call: CALL, dispatch: 'mdisp_one' },
    ])
    expect(s.facts).toMatchObject([
      { call: CALL, dispatch: 'mdisp_one', source: lookupSource('gen-1') },
    ])
    expect(s.facts[0]?.fact).toEqual({
      kind: 'account',
      event: 'cost-lookup',
      value: {
        usage: [],
        cost: FOUND.kind === 'found' ? FOUND.cost : [],
        trimmed: { state: 'unknown', unit: 'token' },
        place: 'openrouter/OpenAI',
        duration: { state: 'unknown' },
        revision: '1',
      },
    })
    expect(lookupSource('gen-1')).toEqual({
      owner: 'model-cost-lookup',
      record: 'gen-1',
      revision: '1',
      digest: createHash('sha256').update('gen-1').digest('hex'),
    })
  })

  it('takes over what the account before it says besides the cost: the usage, what was trimmed and the time', async () => {
    const usage = [
      { name: 'input', state: 'known', lexeme: '900', unit: 'token' },
      { name: 'output', state: 'known', lexeme: '40', unit: 'token' },
    ] as const
    const before = {
      subject: { kind: 'model_call', id: CALL },
      usage,
      cost: [
        { state: 'provisional', lexeme: '0.1', unit: 'openrouter-credit', source: 'billable' },
      ],
      trimmed: { state: 'known', lexeme: '3', unit: 'token' },
      place: 'openrouter/unknown',
      duration: '1500',
      receipt: 'received',
      revision: '4',
    } as const
    const s = stepping(dispatch({ account: before }), FOUND)
    await s.step()
    expect(s.facts[0]?.fact).toEqual({
      kind: 'account',
      event: 'cost-lookup',
      value: {
        usage,
        cost: FOUND.kind === 'found' ? FOUND.cost : [],
        trimmed: before.trimmed,
        place: 'openrouter/OpenAI',
        duration: '1500',
        revision: '5',
      },
    })
  })

  it('counts a miss and owes a wake when the next lookup of the schedule is due', async () => {
    const first = stepping(dispatch(), { kind: 'missed' })
    expect(await first.step()).toBe(60_000)
    expect(first.facts[0]?.fact).toEqual({ kind: 'cost-miss', event: 'miss-1', final: false })
  })

  it('asks nothing before the next lookup is due, and names the time left until it is', async () => {
    const early = stepping(dispatch({ lookup: { misses: 1, exhausted: false } }), FOUND, false, {
      now: after(45_000),
    })
    expect(await early.step()).toBe(15_000)
    expect(early.asked).toEqual([{ records: { ...ACCESS, call: CALL } }])
    expect(early.facts).toEqual([])
  })

  it('asks once the lookup is due, and the miss at the last entry of the schedule gives up', async () => {
    const due = stepping(
      dispatch({ lookup: { misses: 1, exhausted: false } }),
      { kind: 'missed' },
      false,
      {
        now: after(60_000),
      },
    )
    expect(await due.step()).toBe(540_000)
    expect(due.facts[0]?.fact).toEqual({ kind: 'cost-miss', event: 'miss-2', final: false })
    const last = stepping(
      dispatch({ lookup: { misses: 2, exhausted: false } }),
      { kind: 'missed' },
      false,
      {
        now: after(600_000),
      },
    )
    expect(await last.step()).toBeNull()
    expect(last.facts[0]?.fact).toEqual({ kind: 'cost-miss', event: 'miss-3', final: true })
  })

  it('asks at once for a dispatch whose end is not known, and past the schedule only once more', async () => {
    const { instants: _instants, ...endless } = dispatch({
      lookup: { misses: 1, exhausted: false },
    })
    const unknownEnd = stepping(endless, { kind: 'missed' })
    expect(await unknownEnd.step()).toBe(0)
    expect(unknownEnd.facts[0]?.fact).toEqual({ kind: 'cost-miss', event: 'miss-2', final: false })
    const past = stepping(dispatch({ lookup: { misses: 5, exhausted: false } }), { kind: 'missed' })
    expect(await past.step()).toBeNull()
    expect(past.facts[0]?.fact).toEqual({ kind: 'cost-miss', event: 'miss-6', final: true })
  })

  it('gives up at once on a route that cannot look a cost up', async () => {
    const s = stepping(dispatch(), { kind: 'unsupported' })
    expect(await s.step()).toBeNull()
    expect(s.facts[0]?.fact).toEqual({ kind: 'cost-miss', event: 'miss-1', final: true })
  })

  it('records nothing for an unavailable answer, which does not count, and owes another wake', async () => {
    const s = stepping(dispatch(), { kind: 'unavailable', diagnostic: 'status-502' })
    expect(await s.step()).toBe(0)
    expect(s.facts).toEqual([])
    expect(s.reports).toEqual([{ kind: 'cost-lookup-pending', reason: 'unavailable status-502' }])
  })

  it('owes another wake when the found cost could not be recorded', async () => {
    const s = stepping(dispatch(), FOUND, true)
    expect(await s.step()).toBe(0)
    expect(s.reports).toEqual([{ kind: 'cost-lookup-pending', reason: 'unrecorded unavailable' }])
  })

  it('asks nothing for a dispatch whose lookup is not pending', async () => {
    for (const record of [
      (({ request: _request, ...rest }) => rest as DispatchRecord)(dispatch()),
      dispatch({ terminal: null }),
      dispatch({ lookup: { misses: 3, exhausted: true } }),
    ]) {
      const s = stepping(record, FOUND)
      expect(await s.step()).toBeNull()
      expect(s.asked).toEqual([{ records: { ...ACCESS, call: CALL } }])
    }
  })

  it('owes another wake when the records cannot be read or the wake is stopping, and nothing without a lookup', async () => {
    expect(await stepping(dispatch(), FOUND, false, { records: 'unavailable' }).step()).toBe(0)
    const stopped = new AbortController()
    stopped.abort()
    const s = stepping(dispatch(), FOUND)
    expect(await s.step(stopped.signal)).toBe(0)
    expect(s.facts).toEqual([])
    const none = stepping(dispatch(), FOUND, false, { lookup: 'absent' })
    expect(await none.step()).toBeNull()
    expect(none.asked).toEqual([])
  })
})

describe('the runtime events of the cost lookups and the late accounts', () => {
  it('logs a pending lookup and an unconfirmed late account as warnings with their reason', () => {
    const warned: string[] = []
    const ctx = { logger: { warn: (text: string) => warned.push(text), info: () => {} } }
    reportRuntimeEvent(ctx as never, { kind: 'cost-lookup-pending', reason: 'unavailable x' })
    reportRuntimeEvent(ctx as never, { kind: 'late-account-unconfirmed', failure: 'denied' })
    expect(warned).toEqual([
      'model result push: a cost lookup stays pending (unavailable x)',
      'model result push: a delivered late account is not confirmed (denied)',
    ])
  })
})
