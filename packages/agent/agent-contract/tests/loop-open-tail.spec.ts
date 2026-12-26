import { lastingCopy } from '@omne-harness/canonical-json/record'
import * as fc from 'fast-check'
import { expect, it } from 'vitest'
import {
  foldLoopRecord,
  loopObligations,
  loopOpenTail,
  type ActionId,
  type ConsumptionId,
  type InputBatchId,
  type LoopObligation,
  type LoopRecordEntry,
  type LoopRecordView,
} from '@omne-harness/agent-contract'

const CALLS = 7
const model = (call: number) => ({ kind: 'model', action: `model-${call}` as ActionId }) as const
const point = 'before_model_call' as const
const ADOPTED: LoopRecordEntry = {
  kind: 'adopted',
  adoption: { name: 'careful', version: 'sha256:v1', attendance: 'attended', closing: 'custody' },
}

const entryAt = (call: number): readonly LoopRecordEntry[] => [
  { kind: 'taken', call, batch: `batch-${call}` as InputBatchId },
  { kind: 'fed', call, answer: { kind: 'inline', value: null } },
  { kind: 'asked', call, target: model(call), request: null },
  { kind: 'agent-pass', call, point, action: null, chain: [] },
  { kind: 'agent-passed', call, point, action: null, outcome: 'go', effect: null },
  { kind: 'issued', call, target: model(call) },
  {
    kind: 'fed',
    call,
    answer: { kind: 'received', consumption: `reply-${call}` as ConsumptionId },
  },
  { kind: 'custody', call, action: null, why: 'background' },
  { kind: 'pass-opened', call, point: 'heard', object: null, chain: [] },
]

const entries = fc.array(
  fc.integer({ min: 1, max: CALLS }).chain(call => fc.constantFrom(...entryAt(call))),
  { minLength: 20, maxLength: 120 },
)

/** What is owed, read off the whole view: the rule without where it may start. */
const owedOf = (view: LoopRecordView): readonly LoopObligation[] =>
  view.calls.flatMap((call): LoopObligation[] => {
    if (call.held || (call.fed && !view.openLive.includes(call.call))) return []
    if (call.kind === 'pass') return [{ call: call.call, kind: 'pass' }]
    return call.kind === 'issued' && call.target.kind !== 'finish'
      ? [{ call: call.call, kind: call.target.kind, action: call.target.action }]
      : []
  })

it('owes the same whether the record was folded step by step or at once, and starts at the first call still open', () => {
  fc.assert(
    fc.property(entries, offered => {
      let record: readonly LoopRecordEntry[] = [lastingCopy(structuredClone(ADOPTED))]
      for (const entry of offered) {
        const longer = [...record, lastingCopy(structuredClone(entry))]
        const folded = foldLoopRecord(longer)
        if (!('ok' in folded)) continue
        record = longer
        const view = folded.ok
        expect(loopObligations(view)).toEqual(owedOf(view))
        expect(loopObligations({ ...view })).toEqual(owedOf(view))
        const [first] = loopOpenTail(view).calls
        expect(first?.call).toBe(view.calls.find(call => !call.fed && !call.held)?.call)
      }
    }),
  )
})
