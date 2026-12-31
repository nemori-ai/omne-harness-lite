// The step that goes on asking after a job its deadline outlived: what it writes, when it asks again, and when
// it stops. The runtime around it is held by runtime-push.spec.ts.
import { describe, expect, it } from 'vitest'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  decodeModelOperationId,
  type AccountClosure,
  type DispatchRecord,
  type ModelBlock,
  type ModelCallId,
} from '@omne-harness/model-contract'
import type {
  JobAnswer,
  LateDispatchFact,
  TransportFact,
} from '@omne-harness/model-contract/provider'
import { lookupSource } from '../src/plugins/cost-lookups.ts'
import { createLateProducts, type ProductsDelivery } from '../src/plugins/late-products.ts'

const ACCESS = { principal: 'host', tenant: 'tenant' as unknown as TenantId }
const CALL = 'mcall_one' as ModelCallId
const ENDED = '2026-12-22T00:00:00.000Z'
const HORIZON = 86_400_000
const HOUR = 3_600_000
const CLIP = { kind: 'file', id: 'clip-0' } as unknown as ModelBlock
const ORIGIN = {
  reference: 'mref_one',
  consumer: { owner: 'models', work: 'ses_1', position: 'call_1', purpose: 'generate' },
} as unknown as Parameters<ReturnType<typeof createLateProducts>['step']>[0]['origin']
const SAVED = { kind: 'saved', receipt: {} } as AccountClosure
const FAILED = (diagnostic: string): TransportFact => ({
  kind: 'ended',
  termination: {
    kind: 'failed',
    fault: { cause: 'output-unavailable', diagnostic, upstreamStatus: null },
  },
})
const COMPLETED: TransportFact = {
  kind: 'ended',
  termination: { kind: 'completed', reason: 'stop' },
}
const SEALED: TransportFact = { kind: 'block-seal', index: '0', block: CLIP }
const REPORT: TransportFact = {
  kind: 'account',
  event: 'usage',
  value: { usage: [], cost: [], revision: '1' } as never,
}
const finished = (...facts: TransportFact[]): JobAnswer => ({
  kind: 'finished',
  facts: (async function* () {
    yield* facts
  })(),
})

const operation = (() => {
  let serial = 0
  return () => {
    const decoded = decodeModelOperationId(`mop_late-${++serial}`)
    if ('failure' in decoded) throw new Error('fixture operation')
    return decoded.ok
  }
})()

function outlived(over: Partial<DispatchRecord> = {}): DispatchRecord {
  return {
    dispatch: 'mdisp_one',
    send: 'started',
    terminal: {
      kind: 'failed',
      fault: { cause: 'upstream-unavailable', diagnostic: 'job-deadline', upstreamStatus: null },
    },
    account: null,
    request: 'job-1',
    job: { id: 'job-1', poll: 'https://up.invalid/1', result: null, cancel: null },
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

/** One dispatch whose record takes the facts written to it, as the store does. */
function world(
  given: Readonly<{
    record?: DispatchRecord
    answers?: readonly JobAnswer[]
    sinceMs?: number
    closure?: AccountClosure | null
    refuses?: LateDispatchFact['kind']
  }>,
) {
  let record = given.record ?? outlived()
  const answers = [...(given.answers ?? [])]
  const asked: unknown[] = []
  const facts: LateDispatchFact[] = []
  const sources: unknown[] = []
  const delivered: ProductsDelivery[] = []
  const reports: string[] = []
  const late = createLateProducts({
    commands: { dispatches: async () => ({ ok: [record] }) },
    follow: async input => {
      asked.push(input)
      return answers.shift() ?? { kind: 'running' }
    },
    limits: { costLookupAfterMs: [0, HOUR, HORIZON] },
    clock: { now: () => new Date(Date.parse(ENDED) + (given.sinceMs ?? 0)).toISOString() },
    report: event => reports.push(JSON.stringify(event)),
    operation,
  })
  const step = () =>
    late.step({
      call: CALL,
      access: ACCESS,
      origin: ORIGIN,
      async recordLateFact({ fact, source }) {
        if (fact.kind === given.refuses)
          return { failure: { kind: 'unavailable', dependency: 'records', diagnostic: 'd' } }
        facts.push(fact)
        sources.push(source)
        if (fact.kind === 'products')
          record = { ...record, late: { products: fact.products, delivered: false } }
        if (fact.kind === 'products-delivered')
          record = { ...record, late: { products: record.late!.products, delivered: true } }
        return { ok: { revision: '9' as never, recovered: false } }
      },
      async deliver(delivery) {
        delivered.push(delivery)
        return given.closure === undefined ? SAVED : given.closure
      },
      stopping: new AbortController().signal,
    })
  return { step, asked, facts, sources, delivered, reports }
}

describe('a job its deadline outlived', () => {
  it('writes what it gives on the dispatch, then delivers it, then writes that it was delivered', async () => {
    const w = world({ answers: [finished(SEALED, REPORT, COMPLETED)] })
    expect(await w.step()).toBeNull()
    expect(w.asked).toEqual([
      { ...ACCESS, call: CALL, dispatch: 'mdisp_one', consumer: ORIGIN.consumer },
    ])
    expect(w.facts.map(fact => fact.kind)).toEqual(['account', 'products', 'products-delivered'])
    expect(w.sources).toEqual(Array.from({ length: 3 }, () => lookupSource('job-1')))
    expect(w.delivered).toEqual([
      {
        kind: 'products',
        key: { kind: 'products', reference: ORIGIN.reference, dispatch: 'mdisp_one' },
        consumer: ORIGIN.consumer,
        products: [CLIP],
      },
    ])
    expect(await w.step()).toBeNull()
    expect(w.asked).toHaveLength(1)
    expect(w.delivered).toHaveLength(1)
  })

  it('asks again after a tenth of the time since the call ended, while it runs or cannot be asked', async () => {
    const unavailable: JobAnswer = { kind: 'unavailable', diagnostic: 'status-502' }
    for (const answer of [{ kind: 'running' } as JobAnswer, unavailable]) {
      const w = world({ answers: [answer], sinceMs: HOUR })
      expect(await w.step()).toBe(HOUR / 10)
      expect(w.facts).toEqual([])
    }
  })

  it('is not asked after when it was a batch given up: its question went out again as a normal request', async () => {
    const w = world({
      record: outlived({ batch: true }),
      answers: [finished(SEALED, REPORT, COMPLETED)],
    })
    expect(await w.step()).toBeNull()
    expect([w.asked, w.facts, w.delivered]).toEqual([[], [], []])
  })

  it.each([
    ['media could not keep now', { kind: 'unkept', diagnostic: 'media-down' } as const],
    ['there was no store for', finished(FAILED('product-store-absent'))],
  ])('asks again for a product %s, and never writes that there is none', async (_why, unkept) => {
    const w = world({
      answers: [unkept, finished(SEALED, COMPLETED)],
      sinceMs: HOUR,
    })
    expect(await w.step()).toBe(HOUR / 10)
    expect(w.facts).toEqual([])
    expect(await w.step()).toBeNull()
    expect(w.delivered).toHaveLength(1)
  })

  it('owes nothing more once the upstream ended without a product, and once the horizon passed after one last question', async () => {
    const failed = world({ answers: [finished(FAILED('job-expired'))] })
    expect(await failed.step()).toBeNull()
    expect(failed.facts).toEqual([{ kind: 'products', event: 'job', products: [] }])
    expect(failed.delivered).toEqual([])

    const over = world({ sinceMs: HORIZON })
    expect(await over.step()).toBeNull()
    expect(over.asked).toHaveLength(1)
    expect(over.facts).toEqual([{ kind: 'products', event: 'job', products: [] }])

    const last = world({ answers: [finished(SEALED, COMPLETED)], sinceMs: HORIZON * 3 })
    expect(await last.step()).toBeNull()
    expect(last.delivered).toHaveLength(1)
  })

  it('delivers again what it wrote and could not deliver, without asking the upstream again', async () => {
    const w = world({ answers: [finished(SEALED, COMPLETED)], closure: null })
    expect(await w.step()).toBe(0)
    expect(await w.step()).toBe(0)
    expect(w.asked).toHaveLength(1)
    expect(w.delivered).toHaveLength(2)
    expect(w.facts.map(fact => fact.kind)).toEqual(['products'])
    expect(w.reports).toEqual(
      Array.from({ length: 2 }, () =>
        JSON.stringify({ kind: 'late-products-pending', reason: 'undelivered' }),
      ),
    )
  })

  it('delivers nothing it could not write first', async () => {
    const w = world({ answers: [finished(SEALED, COMPLETED)], refuses: 'products' })
    expect(await w.step()).toBe(0)
    expect(w.delivered).toEqual([])
  })

  it('a refusal by the consumer closes the delivery, and other endings are never asked after', async () => {
    const refused = world({
      answers: [finished(SEALED, COMPLETED)],
      closure: { kind: 'refused', refusal: 'denied' },
    })
    expect(await refused.step()).toBeNull()
    expect(refused.facts.at(-1)?.kind).toBe('products-delivered')

    const fault = { cause: 'upstream-unavailable', diagnostic: 'status-500', upstreamStatus: 500 }
    for (const record of [
      outlived({ terminal: { kind: 'failed', fault } as never }),
      outlived({ terminal: { kind: 'completed', reason: 'stop' } as never }),
    ]) {
      const other = world({ record })
      expect(await other.step()).toBeNull()
      expect(other.asked).toEqual([])
    }
  })
})
