import { tenantCodec } from '@omne-harness/legal-identity'
import type {
  CallAccess,
  Lookup,
  ModelDiagnosticCursor,
  ModelDiagnosticsPage,
  ModelReferenceAccess,
} from '@omne-harness/model-contract'
import { describe, expect, it } from 'vitest'
import type { Asked, SlotReads } from '../../src/locality/index.ts'
import {
  inspectOnSlots,
  modelSlotOps,
  modelSlotReads,
  type ModelLocalReads,
} from '../../src/model/slot-reads.ts'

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

const FOUND = { kind: 'found', state: { marker: 'found-state' } } as unknown as Lookup
const NOT_ACCEPTED = { kind: 'not-accepted', operation: 'op_1' } as unknown as Lookup
const REFERENCE = {
  principal: { who: 'p' },
  tenant: TENANT,
  reference: 'ref',
} as unknown as ModelReferenceAccess<unknown>

function slotsAnswering(
  table: Readonly<Record<string, Asked<unknown>>>,
): SlotReads<string> & { asked: Array<[string, string, unknown]> } {
  const asked: Array<[string, string, unknown]> = []
  return {
    asked,
    slots: () => ['worker-1', 'worker-2', 'worker-3'],
    self: () => 'worker-1',
    ask: async (slot, op, input) => {
      asked.push([slot, op, input])
      return table[slot] ?? { kind: 'unknown', diagnostic: 'no row' }
    },
    withdraw: () => undefined,
  }
}

const answered = (ok: unknown): Asked<unknown> => ({ kind: 'answered', answer: { ok } })

function page(next: string | null): ModelDiagnosticsPage {
  return {
    entries: [],
    next: next as ModelDiagnosticCursor | null,
  } as unknown as ModelDiagnosticsPage
}

function localReads(seen: Array<string | null>): ModelLocalReads {
  return {
    inspect: async () => ({ ok: NOT_ACCEPTED }),
    dispatches: async () => ({ ok: [] }),
    facts: {
      list: async () => ({ ok: { entries: [], undated: 0, next: null } }) as never,
      ofCall: async () => ({ ok: [] }),
    },
    diagnostics: {
      list: async input => {
        seen.push(input.after)
        return { ok: page('inner-next') }
      },
    },
  }
}

describe('a model call is found in whichever slot accepted it', () => {
  it('a reference not accepted here is answered by the slot that accepted it', async () => {
    const reads = slotsAnswering({
      'worker-2': answered(NOT_ACCEPTED),
      'worker-3': answered(FOUND),
    })
    const looked = await inspectOnSlots(reads, REFERENCE, async () => ({ ok: NOT_ACCEPTED }))
    expect(looked).toEqual({ ok: FOUND })
  })

  it('not accepted only when no slot accepted it', async () => {
    const reads = slotsAnswering({
      'worker-2': answered(NOT_ACCEPTED),
      'worker-3': answered(NOT_ACCEPTED),
    })
    const looked = await inspectOnSlots(reads, REFERENCE, async () => ({ ok: NOT_ACCEPTED }))
    expect(looked).toEqual({ ok: NOT_ACCEPTED })
  })

  it('a slot that cannot say makes the lookup unavailable, not "not accepted"', async () => {
    const reads = slotsAnswering({
      'worker-2': answered(NOT_ACCEPTED),
      'worker-3': { kind: 'unavailable', diagnostic: 'unit_holder_down' },
    })
    const looked = await inspectOnSlots(reads, REFERENCE, async () => ({ ok: NOT_ACCEPTED }))
    expect(looked).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: 'model-slot-reads',
        diagnostic: 'unit_holder_down',
      },
    })
  })
})

describe('a page of attempt diagnostics stays with the slot that wrote it', () => {
  const ATTEMPTS = { principal: { who: 'p' }, tenant: TENANT, call: 'mcall_1', limit: 5 }

  it('the next cursor names this slot, and a cursor naming another slot is refused here', async () => {
    const seen: Array<string | null> = []
    const ops = modelSlotOps(localReads(seen), () => 'worker-2')
    const first = (await ops['attempts']!({ ...ATTEMPTS, after: null })) as {
      ok: ModelDiagnosticsPage
    }
    const next = first.ok.next as string
    expect(next.startsWith('xs1d.')).toBe(true)
    expect(await ops['attempts']!({ ...ATTEMPTS, after: next })).toMatchObject({ ok: {} })
    expect(seen).toEqual([null, 'inner-next'])
    const elsewhere = modelSlotOps(localReads([]), () => 'worker-3')
    expect(await elsewhere['attempts']!({ ...ATTEMPTS, after: next })).toEqual({
      failure: { kind: 'invalid', field: 'after', reason: 'cursor' },
    })
  })

  it('the next page is asked of the slot the cursor names, and of no other', async () => {
    const seen: Array<string | null> = []
    const writer = modelSlotOps(localReads(seen), () => 'worker-2')
    const first = (await writer['attempts']!({ ...ATTEMPTS, after: null })) as {
      ok: ModelDiagnosticsPage
    }
    const reads = slotsAnswering({ 'worker-2': answered(page(null)) })
    const across = modelSlotReads(() => reads, localReads([]))
    const second = await across.diagnostics.list({
      ...(ATTEMPTS as unknown as CallAccess<unknown>),
      limit: 5,
      after: first.ok.next,
    })
    expect(second).toEqual({ ok: page(null) })
    expect(reads.asked.map(([slot, op]) => [slot, op])).toEqual([['worker-2', 'attempts']])
  })
})
