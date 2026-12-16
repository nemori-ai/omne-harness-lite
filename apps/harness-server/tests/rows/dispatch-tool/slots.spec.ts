import type { CallWaits } from '@omne-harness/dispatch-tool'
import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import type { Asked, SlotReads } from '../../../src/locality/index.ts'
import {
  dispatchCallOps,
  dispatchCallsOver,
  type DispatchCallPorts,
} from '../../../src/rows/dispatch-tool/slots.ts'

const TENANT_TEXT =
  '{"organization":"org_1agv4vfym4e07zx6k6nt7md0nr","account":"acc_znvan1y6t8hz4rr91pmkan1cx4"}'
if (!tenantCodec.parse(TENANT_TEXT).ok) throw new Error('bad tenant fixture')

/** The caller record as Dispatch hands it: it names its tenant as text beside the call. */
const CALLER = { tenant: TENANT_TEXT, dispatcher: 'ses_parent', call: 'call-1' } as never
const WAITS: Extract<CallWaits, { kind: 'read' }>['value'] = { settled: false, waits: [] }

type Seen = Array<[string, string, string]>

/** The Tool of one slot: it has the calls of the table, and records what it was asked to read and drive. */
function slotOf(
  calls: Readonly<Record<string, CallWaits>>,
  seen: Seen,
  name: string,
): DispatchCallPorts {
  return {
    async callOf(tenant, dispatch) {
      seen.push([name, 'waits', tenant])
      return calls[dispatch.call] ?? { kind: 'read', value: null }
    },
    async schedule(tenant) {
      seen.push([name, 'schedule', tenant])
      return { queued: true }
    },
  }
}

/** Three slots: this process is worker-1; the others answer with their own ops, as over the unit port. */
function across(
  table: Readonly<Record<string, Readonly<Record<string, CallWaits>> | 'silent'>>,
  seen: Seen,
): SlotReads<'waits' | 'schedule'> {
  return {
    slots: () => ['worker-1', 'worker-2', 'worker-3'],
    self: () => 'worker-1',
    async ask(slot, op, input): Promise<Asked<unknown>> {
      const calls = table[slot] ?? {}
      if (calls === 'silent') return { kind: 'unavailable', diagnostic: 'unit_holder_down' }
      const ops = dispatchCallOps(slotOf(calls, seen, slot))
      return { kind: 'answered', answer: JSON.parse(JSON.stringify(await ops[op](input))) }
    },
    withdraw: () => undefined,
  }
}

describe('a dispatching call is read and driven on the slot that ran it', () => {
  it('the slot that has the call answers its waits, read under the tenant as a tenant', async () => {
    const seen: Seen = []
    const reads = across({ 'worker-3': { 'call-1': { kind: 'read', value: WAITS } } }, seen)
    const here = dispatchCallOps(slotOf({}, seen, 'worker-1'))
    const calls = dispatchCallsOver(
      () => reads,
      here,
      () => 'dispatch',
    )
    expect(await calls.callOf(TENANT_TEXT, CALLER)).toEqual({ kind: 'read', value: WAITS })
    expect(seen.every(([, , tenant]) => tenant === TENANT_TEXT)).toBe(true)
    expect(seen.map(([slot]) => slot)).toContain('worker-3')
  })

  it('the call is driven on its own slot, and on no other', async () => {
    const seen: Seen = []
    const reads = across({ 'worker-2': { 'call-1': { kind: 'read', value: WAITS } } }, seen)
    const calls = dispatchCallsOver(
      () => reads,
      dispatchCallOps(slotOf({}, seen, 'worker-1')),
      () => 'dispatch',
    )
    expect(await calls.schedule(TENANT_TEXT, CALLER)).toEqual({ ok: 'scheduled' })
    expect(seen.filter(([, op]) => op === 'schedule').map(([slot]) => slot)).toEqual(['worker-2'])
  })

  it('no call only when every slot says so; a slot that cannot say makes the waits unreadable', async () => {
    const here = dispatchCallOps(slotOf({}, [], 'worker-1'))
    const none = dispatchCallsOver(
      () => across({}, []),
      here,
      () => 'dispatch',
    )
    expect(await none.callOf(TENANT_TEXT, CALLER)).toEqual({ kind: 'read', value: null })
    const silent = dispatchCallsOver(
      () => across({ 'worker-3': 'silent' }, []),
      here,
      () => 'd',
    )
    expect(await silent.callOf(TENANT_TEXT, CALLER)).toEqual({ kind: 'unavailable' })
  })

  it('one process alone reads and drives the call here', async () => {
    const seen: Seen = []
    const here = dispatchCallOps(slotOf({ 'call-1': { kind: 'read', value: WAITS } }, seen, 'here'))
    const calls = dispatchCallsOver(
      () => undefined,
      here,
      () => 'dispatch',
    )
    expect(await calls.callOf(TENANT_TEXT, CALLER)).toEqual({ kind: 'read', value: WAITS })
    expect(await calls.schedule(TENANT_TEXT, CALLER)).toEqual({ ok: 'scheduled' })
    expect(seen).toEqual([
      ['here', 'waits', TENANT_TEXT],
      ['here', 'waits', TENANT_TEXT],
      ['here', 'schedule', TENANT_TEXT],
    ])
  })
})
