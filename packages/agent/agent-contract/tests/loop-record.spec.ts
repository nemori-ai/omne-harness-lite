import { describe, expect, it } from 'vitest'
import {
  decodeLoopRecordEntry,
  extendLoopRecord,
  foldLoopRecord,
  loopObligations,
  type ActionId,
  type AgentOperationId,
  type ConsumptionId,
  type InputBatchId,
  type LoopEffectTarget,
  type LoopRecordEntry,
  type LoopRecordView,
} from '@omne-harness/agent-contract'

const action = (text: string) => text as ActionId
const ADOPTED: LoopRecordEntry = {
  kind: 'adopted',
  adoption: { name: 'careful', version: 'sha256:v1', startedAt: 1_700_000_000_000, seed: 7 },
}
const taken = (call: number): LoopRecordEntry => ({
  kind: 'taken',
  call,
  batch: `batch-${call}` as InputBatchId,
})
const toolTarget = (call: number): LoopEffectTarget => ({
  kind: 'tool',
  tool: 'Files',
  action: action(`tool-${call}`),
})
const asked = (call: number, target: LoopEffectTarget = toolTarget(call)): LoopRecordEntry => ({
  kind: 'asked',
  call,
  target,
  request: { call },
})
const issued = (call: number, target: LoopEffectTarget): LoopRecordEntry[] => [
  asked(call, target),
  { kind: 'issued', call, target },
]
const model = (call: number) => issued(call, { kind: 'model', action: action(`model-${call}`) })
const tool = (call: number) => issued(call, toolTarget(call))
const finishing = (call: number): LoopRecordEntry => ({
  kind: 'issued',
  call,
  target: { kind: 'finish', outcome: { kind: 'complete' } },
})
const blocked = (call: number): LoopRecordEntry[] => {
  const target: LoopEffectTarget = { kind: 'act', action: action(`act-${call}`) }
  return [asked(call, target), { kind: 'blocked', call, target, by: 'admission', reason: 'denied' }]
}
const pass = (call: number, chain = ['a', 'b']): LoopRecordEntry => ({
  kind: 'pass-opened',
  call,
  point: 'careful.review',
  chain,
})
const member = (call: number, index: number): LoopRecordEntry => ({
  kind: 'member',
  call,
  index,
  conclusion: { go: true },
})
const fed = (call: number): LoopRecordEntry => ({
  kind: 'fed',
  call,
  answer: { kind: 'received', consumption: `c-${call}` as ConsumptionId },
})
const custody = (call: number, why: 'background' | 'cancel'): LoopRecordEntry => ({
  kind: 'custody',
  call,
  why,
})
const CANCELLED: LoopRecordEntry = { kind: 'cancelled', control: 'op-cancel' as AgentOperationId }
const FAILURE = {
  category: 'rejected',
  failureKind: 'invalid',
  diagnostic: 'x',
  at: '2026-11-28T09:00:00.000Z',
} as const
const finished = (outcome: 'complete' | 'cancelled' | 'fail'): LoopRecordEntry => ({
  kind: 'finished',
  outcome: outcome === 'fail' ? { kind: 'fail', failure: FAILURE } : { kind: outcome },
})

const view = (entries: readonly LoopRecordEntry[]): LoopRecordView => {
  const folded = foldLoopRecord(entries)
  if (!('ok' in folded)) throw new Error(JSON.stringify(folded.failure))
  return folded.ok
}
const breaks = (entries: readonly LoopRecordEntry[]) => {
  const folded = foldLoopRecord(entries)
  return 'failure' in folded ? folded.failure : null
}

describe('folding a loop execution record', () => {
  it('reads the adoption, the calls in order, the order they were fed and the state', () => {
    const read = view([ADOPTED, taken(1), fed(1), ...model(2), ...tool(3), fed(3), fed(2)])
    expect(read.adoption).toEqual(ADOPTED.kind === 'adopted' ? ADOPTED.adoption : null)
    expect(read.calls.map(call => [call.call, call.kind, call.fed, call.held])).toEqual([
      [1, 'taken', true, false],
      [2, 'issued', true, false],
      [3, 'issued', true, false],
    ])
    expect(read.fed).toEqual([1, 3, 2])
    expect(read.state).toEqual({ kind: 'open' })
    expect(read.length).toBe(9)
  })

  it('starts with the adoption and holds it once', () => {
    expect(breaks([])).toEqual({ at: 0, rule: 'not-adopted' })
    expect(breaks([taken(1)])).toEqual({ at: 0, rule: 'not-adopted' })
    expect(breaks([ADOPTED, ADOPTED])).toEqual({ at: 1, rule: 'adopted-again' })
  })

  it('opens each call with the next number', () => {
    expect(breaks([ADOPTED, ...model(2)])).toEqual({ at: 1, rule: 'call-out-of-order' })
    expect(breaks([ADOPTED, ...model(1), ...tool(1)])).toEqual({ at: 3, rule: 'call-out-of-order' })
    for (const open of [[taken(2)], blocked(2), [pass(2)], [finishing(2)]])
      expect(breaks([ADOPTED, ...model(1), ...open])).toBeNull()
  })

  it('issues or blocks a call to the outside only as admission answers the request recorded under its number', () => {
    const answer = (call: number): LoopRecordEntry => ({
      kind: 'issued',
      call,
      target: toolTarget(call),
    })
    expect(view([ADOPTED, ...tool(1)]).calls[0]).toMatchObject({
      kind: 'issued',
      request: { call: 1 },
    })
    expect(breaks([ADOPTED, answer(1)])).toEqual({ at: 1, rule: 'unknown-call' })
    expect(breaks([ADOPTED, taken(1), answer(1)])).toEqual({ at: 2, rule: 'not-asked' })
    expect(breaks([ADOPTED, ...tool(1), answer(1)])).toEqual({ at: 3, rule: 'not-asked' })
    expect(breaks([ADOPTED, asked(1, toolTarget(2)), answer(1)])).toEqual({
      at: 2,
      rule: 'not-asked',
    })
    expect(breaks([ADOPTED, asked(1), CANCELLED, answer(1)])).toEqual({
      at: 3,
      rule: 'after-cancel',
    })
    expect(breaks([ADOPTED, asked(1), fed(1)])).toEqual({ at: 2, rule: 'unanswered' })
  })

  it('opens no call and no pass once cancelled, and takes nothing once finished', () => {
    for (const open of [[taken(1)], model(1), blocked(1), [pass(1)]])
      expect(breaks([ADOPTED, CANCELLED, ...open])).toEqual({ at: 2, rule: 'after-cancel' })
    expect(breaks([ADOPTED, CANCELLED, finished('cancelled'), fed(1)])).toEqual({
      at: 3,
      rule: 'after-finish',
    })
    expect(breaks([ADOPTED, finished('fail'), ...model(1)])).toEqual({
      at: 2,
      rule: 'after-finish',
    })
  })

  it('records the members of an open pass in order and within its chain', () => {
    expect(breaks([ADOPTED, pass(1), member(1, 0), member(1, 1), fed(1)])).toBeNull()
    expect(breaks([ADOPTED, pass(1), member(1, 1)])).toEqual({ at: 2, rule: 'member-out-of-order' })
    expect(breaks([ADOPTED, pass(1, ['a']), member(1, 0), member(1, 1)])).toEqual({
      at: 3,
      rule: 'member-out-of-order',
    })
    expect(breaks([ADOPTED, ...model(1), member(1, 0)])).toEqual({ at: 3, rule: 'not-a-pass' })
    expect(breaks([ADOPTED, member(1, 0)])).toEqual({ at: 1, rule: 'unknown-call' })
    expect(breaks([ADOPTED, pass(1), fed(1), member(1, 0)])).toEqual({ at: 3, rule: 'settled' })
  })

  it('feeds a call once, also one handed over to the background; after a cancel it still records an answer', () => {
    expect(breaks([ADOPTED, fed(1)])).toEqual({ at: 1, rule: 'unknown-call' })
    expect(breaks([ADOPTED, ...model(1), fed(1), fed(1)])).toEqual({ at: 4, rule: 'settled' })
    expect(view([ADOPTED, ...model(1), custody(1, 'background'), fed(1)]).calls[0]).toMatchObject({
      fed: true,
      held: true,
    })
    expect(view([ADOPTED, ...model(1), CANCELLED, fed(1)]).calls[0]?.fed).toBe(true)
    expect(breaks([ADOPTED, ...blocked(1), fed(1)])).toBeNull()
  })

  it('hands to the custodian only an open call to the outside, for the cancel only once cancelled', () => {
    expect(view([ADOPTED, ...tool(1), custody(1, 'background')]).calls[0]?.held).toBe(true)
    expect(view([ADOPTED, pass(1), CANCELLED, custody(1, 'cancel')]).calls[0]?.held).toBe(true)
    expect(
      breaks([ADOPTED, ...tool(1), custody(1, 'background'), custody(1, 'background')]),
    ).toEqual({ at: 4, rule: 'settled' })
    expect(breaks([ADOPTED, ...tool(1), custody(1, 'cancel')])).toEqual({
      at: 3,
      rule: 'custody-reason',
    })
    for (const own of [[taken(1)], [asked(1)], blocked(1), [finishing(1)]])
      expect(breaks([ADOPTED, ...own, custody(1, 'background')])).toEqual({
        at: own.length + 1,
        rule: 'not-external',
      })
    expect(breaks([ADOPTED, ...tool(1), fed(1), custody(1, 'background')])).toEqual({
      at: 4,
      rule: 'settled',
    })
  })

  it('is cancelled once', () => {
    expect(view([ADOPTED, CANCELLED]).state).toEqual({ kind: 'cancelled', control: 'op-cancel' })
    expect(breaks([ADOPTED, CANCELLED, CANCELLED])).toEqual({ at: 2, rule: 'already-cancelled' })
  })

  it('finishes only with every responsibility handed over, and only as its state allows', () => {
    expect(view([ADOPTED, finishing(1), finished('complete')]).state).toEqual({
      kind: 'finished',
      outcome: { kind: 'complete' },
    })
    expect(breaks([ADOPTED, finished('complete')])).toEqual({ at: 1, rule: 'finish-outcome' })
    expect(breaks([ADOPTED, finishing(1), fed(1), finished('complete')])).toEqual({
      at: 3,
      rule: 'finish-outcome',
    })
    expect(breaks([ADOPTED, finished('cancelled')])).toEqual({ at: 1, rule: 'finish-outcome' })
    expect(breaks([ADOPTED, CANCELLED, finished('fail')])).toEqual({
      at: 2,
      rule: 'finish-outcome',
    })
    expect(breaks([ADOPTED, ...model(1), finishing(2), finished('complete')])).toEqual({
      at: 4,
      rule: 'obligations-open',
    })
    expect(breaks([ADOPTED, ...model(1), CANCELLED, finished('cancelled')])).toEqual({
      at: 4,
      rule: 'obligations-open',
    })
    expect(
      breaks([ADOPTED, ...model(1), CANCELLED, custody(1, 'cancel'), finished('cancelled')]),
    ).toBeNull()
    expect(breaks([ADOPTED, asked(1), CANCELLED, finished('cancelled')])).toBeNull()
    expect(breaks([ADOPTED, finished('fail')])).toBeNull()
    const failing: LoopRecordEntry = {
      kind: 'issued',
      call: 1,
      target: { kind: 'finish', outcome: { kind: 'fail', failure: FAILURE } },
    }
    expect(breaks([ADOPTED, failing, finished('complete')])).toEqual({
      at: 2,
      rule: 'finish-outcome',
    })
  })

  it('extends a folded record with the same rules, counting entries from where it stands', () => {
    const base = view([ADOPTED, ...model(1)])
    const extended = extendLoopRecord(base, [fed(1), ...tool(2)])
    expect('ok' in extended && extended.ok.calls.map(call => call.call)).toEqual([1, 2])
    expect(extendLoopRecord(base, tool(3))).toEqual({
      failure: { at: 3, rule: 'call-out-of-order' },
    })
    expect(base.calls.map(call => call.fed)).toEqual([false])
    const fedBefore = view([ADOPTED, taken(1), fed(1)])
    const fedAfter = extendLoopRecord(fedBefore, [taken(2), fed(2)])
    expect('ok' in fedAfter && fedAfter.ok.fed).toEqual([1, 2])
  })
})

describe('the responsibilities a loop execution still holds', () => {
  it('are its open calls to the outside: models, actions, tools and passes; a call only asked has not gone out', () => {
    const read = view([
      ADOPTED,
      taken(1),
      ...model(2),
      ...tool(3),
      ...blocked(4),
      pass(5),
      finishing(6),
      asked(7),
    ])
    expect(loopObligations(read)).toEqual([
      { call: 2, kind: 'model' },
      { call: 3, kind: 'tool' },
      { call: 5, kind: 'pass' },
    ])
  })

  it('leave a call once it is fed or with the custodian', () => {
    const read = view([ADOPTED, ...model(1), ...tool(2), fed(1), custody(2, 'background')])
    expect(loopObligations(read)).toEqual([])
  })

  it('keep a call whose result is not known: it is neither fed nor handed over, so nothing ends', () => {
    const read = view([ADOPTED, ...model(1), CANCELLED])
    expect(loopObligations(read)).toEqual([{ call: 1, kind: 'model' }])
    expect(extendLoopRecord(read, [finished('cancelled')])).toEqual({
      failure: { at: 4, rule: 'obligations-open' },
    })
  })
})

describe('reading a stored entry', () => {
  it('reads back every kind of entry as written', () => {
    const entries = [
      ADOPTED,
      taken(1),
      fed(1),
      ...model(2),
      ...tool(3),
      ...blocked(4),
      pass(5),
      member(5, 0),
      { kind: 'fed', call: 4, answer: { kind: 'inline', value: { blocked: 'denied' } } },
      custody(2, 'background'),
      finishing(6),
      CANCELLED,
      finished('fail'),
    ] satisfies LoopRecordEntry[]
    for (const entry of entries)
      expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(entry)))).toEqual({ ok: entry })
  })

  it.each([
    ['not an object', 3],
    ['an unknown kind', { kind: 'later' }],
    ['a call that is not a positive whole number', { kind: 'fed', call: 0, answer: {} }],
    ['a field it does not know', { ...ADOPTED, extra: true }],
    ['an empty chain', { kind: 'pass-opened', call: 1, point: 'p', chain: [] }],
    ['an unknown target', { kind: 'issued', call: 1, target: { kind: 'later' } }],
    [
      'a request it does not carry',
      { kind: 'asked', call: 1, target: { kind: 'act', action: 'a' } },
    ],
    ['an unknown custody reason', { kind: 'custody', call: 1, why: 'later' }],
  ])('refuses %s', (_, value) => {
    expect(decodeLoopRecordEntry(value)).toMatchObject({ failure: expect.any(String) })
  })
})
