import { NO_STANDING } from '@omne-harness/agent-contract/testing'
import { describe, expect, it } from 'vitest'
import type { ModelCallId, ModelFault } from '@omne-harness/model-contract'
import {
  decodeLoopRecordEntry,
  extendLoopRecord,
  foldLoopRecord,
  loopHumanWaits,
  loopObligations,
  loopSendable,
  NEEDS_COMPACTION,
  type ActionId,
  type AgentOperationId,
  type CompactionTaskId,
  type CardRoundId,
  type DurableEvidence,
  type PassageId,
  type ConsumptionId,
  type InputBatchId,
  type LoopEffectTarget,
  type LoopIssueTarget,
  type LoopLiveTarget,
  type LoopReadTarget,
  type LoopRecordEntry,
  type LoopRecordView,
  type LoopSlot,
  type LoopVerdict,
  type NeededCompaction,
} from '@omne-harness/agent-contract'

const action = (text: string) => text as ActionId
const EVIDENCE = { owner: 'agent', record: 'admitted', revision: '1', digest: 'sha256:admitted' }
const ADMITTED = { evidence: EVIDENCE, notice: null }
const ADOPTED: LoopRecordEntry = {
  kind: 'adopted',
  adoption: { name: 'careful', version: 'sha256:v1', attendance: 'attended', closing: 'custody' },
}
const taken = (call: number): LoopRecordEntry => ({
  kind: 'taken',
  call,
  batch: `batch-${call}` as InputBatchId,
})
const toolTarget = (call: number): LoopIssueTarget => ({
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
type Point = Extract<LoopRecordEntry, { kind: 'agent-pass' }>['point']
const agentPass = (
  call: number,
  point: Point,
  chain: string[] = [],
  serves: string | null = null,
): LoopRecordEntry => ({
  kind: 'agent-pass',
  call,
  point,
  action: serves === null ? null : action(serves),
  chain,
})
const agentPassed = (
  call: number,
  point: Point,
  outcome: 'go' | 'veto' = 'go',
  serves: string | null = null,
): LoopRecordEntry => ({
  kind: 'agent-passed',
  call,
  point,
  action: serves === null ? null : action(serves),
  outcome,
  effect: null,
})
const agentMember = (
  call: number,
  point: Point,
  index: number,
  serves: string | null = null,
): LoopRecordEntry => ({
  kind: 'agent-member',
  call,
  point,
  action: serves === null ? null : action(serves),
  index,
  conclusion: { output: 'observed' },
})
const beforeOf = (target: LoopIssueTarget): Point =>
  target.kind === 'model' ? 'before_model_call' : 'before_action'
const issued = (call: number, target: LoopIssueTarget): LoopRecordEntry[] => [
  asked(call, target),
  agentPass(call, beforeOf(target)),
  agentPassed(call, beforeOf(target)),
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
  const target = { kind: 'tool', tool: 'Files', action: action(`tool-${call}`) } as const
  return [asked(call, target), { kind: 'blocked', call, target, by: 'admission', reason: 'denied' }]
}
const pass = (call: number, chain = ['a', 'b']): LoopRecordEntry => ({
  kind: 'pass-opened',
  call,
  point: 'careful.review',
  object: { text: 'draft' },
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
  action: null,
  why,
})
const CANCELLED: LoopRecordEntry = { kind: 'cancelled', control: 'op-cancel' as AgentOperationId }
const FAILURE = {
  kind: 'node-failed',
  category: 'rejected',
  failureKind: 'invalid',
  diagnostic: 'x',
  at: '2026-11-28T09:00:00.000Z',
  cause: { owner: 'agent', record: 'run/loop/stopped', revision: '1', digest: 'sha256:stopped' },
} as const
const FAULT: ModelFault = {
  cause: 'upstream-unavailable',
  diagnostic: 'connect-timeout',
  upstreamStatus: null,
}
const finished = (outcome: 'complete' | 'cancelled' | 'fail'): LoopRecordEntry => ({
  kind: 'finished',
  standing: NO_STANDING,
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
    expect(read.length).toBe(13)
  })

  it('starts with the adoption and holds it once', () => {
    expect(breaks([])).toEqual({ at: 0, rule: 'not-adopted' })
    expect(breaks([taken(1)])).toEqual({ at: 0, rule: 'not-adopted' })
    expect(breaks([ADOPTED, ADOPTED])).toEqual({ at: 1, rule: 'adopted-again' })
  })

  it('opens each call with the next number', () => {
    expect(breaks([ADOPTED, ...model(2)])).toEqual({ at: 1, rule: 'call-out-of-order' })
    expect(breaks([ADOPTED, ...model(1), ...tool(1)])).toEqual({ at: 5, rule: 'call-out-of-order' })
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
    expect(breaks([ADOPTED, ...tool(1), answer(1)])).toEqual({ at: 5, rule: 'not-asked' })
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
    expect(breaks([ADOPTED, ...model(1), member(1, 0)])).toEqual({ at: 5, rule: 'not-a-pass' })
    expect(breaks([ADOPTED, member(1, 0)])).toEqual({ at: 1, rule: 'unknown-call' })
    expect(breaks([ADOPTED, pass(1), fed(1), member(1, 0)])).toEqual({ at: 3, rule: 'settled' })
    expect(breaks([ADOPTED, pass(1, []), fed(1)])).toBeNull()
    expect(breaks([ADOPTED, pass(1, []), member(1, 0)])).toEqual({
      at: 2,
      rule: 'member-out-of-order',
    })
  })

  it('opens a withdrawal of a call still waited on at a call of its own, and feeds it only an inline answer (C208)', () => {
    const withdrawing = (call: number, of: number): LoopRecordEntry => ({
      kind: 'withdrawing',
      call,
      of,
    })
    const receipt = (call: number): LoopRecordEntry => ({
      kind: 'fed',
      call,
      answer: { kind: 'inline', value: { withdrawn: 1 } },
    })
    const open = [ADOPTED, ...tool(1)]
    expect(breaks([...open, withdrawing(2, 1), receipt(2)])).toBeNull()
    expect(view([...open, withdrawing(2, 1), receipt(2)]).fed).toEqual([2])
    expect(decodeLoopRecordEntry(withdrawing(2, 1))).toEqual({ ok: withdrawing(2, 1) })
    expect(decodeLoopRecordEntry({ kind: 'withdrawing', call: 2, of: 0 })).toMatchObject({
      failure: expect.stringContaining('the withdrawn call'),
    })
    expect(view([...open, withdrawing(2, 1), receipt(2)]).calls[1]).toEqual({
      kind: 'withdrawal',
      call: 2,
      of: 1,
      fed: true,
      held: false,
    })
    expect(breaks([...open, withdrawing(2, 1), fed(2)])).toMatchObject({ rule: 'answer-shape' })
    expect(breaks([...open, withdrawing(2, 3)])).toMatchObject({ rule: 'withdrawn-unwaited' })
    expect(breaks([...open, fed(1), withdrawing(2, 1)])).toMatchObject({
      rule: 'withdrawn-unwaited',
    })
    expect(breaks([...open, withdrawing(2, 2)])).toMatchObject({ rule: 'withdrawn-unwaited' })
  })

  it('feeds a call once, also one handed over to the background; after a cancel it still records an answer', () => {
    expect(breaks([ADOPTED, fed(1)])).toEqual({ at: 1, rule: 'unknown-call' })
    expect(breaks([ADOPTED, ...model(1), fed(1), fed(1)])).toEqual({ at: 6, rule: 'settled' })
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
    ).toEqual({ at: 6, rule: 'settled' })
    expect(breaks([ADOPTED, ...tool(1), custody(1, 'cancel')])).toEqual({
      at: 5,
      rule: 'custody-reason',
    })
    for (const own of [[taken(1)], [asked(1)], blocked(1), [finishing(1)]])
      expect(breaks([ADOPTED, ...own, custody(1, 'background')])).toEqual({
        at: own.length + 1,
        rule: 'not-external',
      })
    expect(breaks([ADOPTED, ...tool(1), fed(1), custody(1, 'background')])).toEqual({
      at: 6,
      rule: 'settled',
    })
  })

  it('records why a withdrawing cancel stops a call: once, only once cancelled, only while the call is owed (AG-54)', () => {
    const stopping = (call: number): LoopRecordEntry => ({
      kind: 'stopping',
      call,
      action: action(`tool-${call}`),
    })
    expect(view([ADOPTED, ...tool(1), CANCELLED, stopping(1)]).stopping).toEqual([action('tool-1')])
    expect(breaks([ADOPTED, ...tool(1), stopping(1)])).toEqual({
      at: 5,
      rule: 'stopping-before-cancel',
    })
    expect(breaks([ADOPTED, ...tool(1), CANCELLED, stopping(1), stopping(1)])).toEqual({
      at: 7,
      rule: 'stopping-again',
    })
    for (const done of [fed(1), custody(1, 'cancel')])
      expect(breaks([ADOPTED, ...tool(1), CANCELLED, done, stopping(1)])).toEqual({
        at: 7,
        rule: 'settled',
      })
    expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(stopping(1))))).toEqual({
      ok: stopping(1),
    })
    expect(decodeLoopRecordEntry({ kind: 'stopping', call: 1 })).toMatchObject({
      failure: expect.stringContaining('action'),
    })
  })

  it('is cancelled once', () => {
    expect(view([ADOPTED, CANCELLED]).state).toEqual({ kind: 'cancelled', control: 'op-cancel' })
    expect(breaks([ADOPTED, CANCELLED, CANCELLED])).toEqual({ at: 2, rule: 'already-cancelled' })
  })

  it('finishes only with every responsibility handed over, and only as its state allows', () => {
    expect(view([ADOPTED, finishing(1), finished('complete')]).state).toEqual({
      kind: 'finished',
      standing: NO_STANDING,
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
      at: 6,
      rule: 'obligations-open',
    })
    expect(breaks([ADOPTED, ...model(1), CANCELLED, finished('cancelled')])).toEqual({
      at: 6,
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
      failure: { at: 5, rule: 'call-out-of-order' },
    })
    expect(base.calls.map(call => call.fed)).toEqual([false])
    const fedBefore = view([ADOPTED, taken(1), fed(1)])
    const fedAfter = extendLoopRecord(fedBefore, [taken(2), fed(2)])
    expect('ok' in fedAfter && fedAfter.ok.fed).toEqual([1, 2])
  })
})

describe("Agent's points on a loop execution record", () => {
  const issue = (call: number): LoopRecordEntry => ({
    kind: 'issued',
    call,
    target: toolTarget(call),
  })
  const block: LoopRecordEntry = {
    kind: 'blocked',
    call: 1,
    target: toolTarget(1),
    by: 'extension',
    reason: 'vetoed',
  }
  const before = 'before_action' as const
  const started = 'execution_started' as const

  it('hang under the call they serve and take no call number', () => {
    const read = view([ADOPTED, agentPass(0, started), agentPassed(0, started), taken(1)])
    expect(read.calls.map(call => [call.call, call.kind])).toEqual([[1, 'taken']])
    expect(read.passes).toEqual([
      {
        call: 0,
        point: started,
        action: null,
        chain: [],
        members: 0,
        outcome: 'go',
        effect: null,
        reminded: [],
      },
    ])
  })

  it('let a call out only after its before-call pass went on with every member concluded', () => {
    expect(breaks([ADOPTED, asked(1), issue(1)])).toEqual({ at: 2, rule: 'not-passed' })
    const opened = [ADOPTED, asked(1), agentPass(1, before, ['m'])]
    expect(breaks([...opened, agentPassed(1, before)])).toEqual({ at: 3, rule: 'members-open' })
    expect(breaks([...opened, agentPassed(1, before, 'veto')])).toEqual({
      at: 3,
      rule: 'members-open',
    })
    const concluded = [...opened, agentMember(1, before, 0)]
    expect(breaks([...concluded, agentPassed(1, before), issue(1)])).toBeNull()
    expect(breaks([...concluded, agentPassed(1, before, 'veto'), issue(1)])).toEqual({
      at: 5,
      rule: 'not-passed',
    })
    expect(breaks([...concluded, agentPassed(1, before, 'veto'), block])).toBeNull()
    const model = { kind: 'model' as const, action: action('model-1') }
    const wrongPoint = [ADOPTED, asked(1, model), agentPass(1, before), agentPassed(1, before)]
    expect(breaks([...wrongPoint, { kind: 'issued', call: 1, target: model }])).toEqual({
      at: 4,
      rule: 'not-passed',
    })
  })

  it('let a model call a node asked by the name of the model out after the pass of the action it is judged as', () => {
    // Which kind of call it is stands in the target: a fold of the shapes alone, the request blanked, judges the same.
    const model = { kind: 'model' as const, action: action('model-1'), named: 'chat' as const }
    const named: LoopRecordEntry = { kind: 'asked', call: 1, target: model, request: null }
    const issue: LoopRecordEntry = { kind: 'issued', call: 1, target: model }
    const judged = [ADOPTED, named, agentPass(1, before), agentPassed(1, before)]
    expect(breaks([...judged, issue])).toBeNull()
    const conversing = 'before_model_call' as const
    const prepared = [ADOPTED, named, agentPass(1, conversing), agentPassed(1, conversing)]
    expect(breaks([...prepared, issue])).toEqual({ at: 4, rule: 'not-passed' })
    expect(breaks([ADOPTED, named, issue])).toEqual({ at: 2, rule: 'not-passed' })
  })

  it('open once per call and point, conclude in order, and keep the execution from ending while open', () => {
    expect(breaks([ADOPTED, asked(1), agentPass(1, before), agentPass(1, before)])).toEqual({
      at: 3,
      rule: 'pass-again',
    })
    expect(breaks([ADOPTED, agentPass(1, before)])).toEqual({ at: 1, rule: 'unknown-call' })
    expect(
      breaks([ADOPTED, asked(1), agentPass(1, before, ['m']), agentMember(1, before, 1)]),
    ).toEqual({ at: 3, rule: 'member-out-of-order' })
    expect(breaks([ADOPTED, agentMember(0, started, 0)])).toEqual({ at: 1, rule: 'not-a-pass' })
    const passed = [ADOPTED, agentPass(0, started), agentPassed(0, started)]
    expect(breaks([...passed, agentPassed(0, started)])).toEqual({ at: 3, rule: 'settled' })
    const noted = [ADOPTED, agentPass(0, started, ['m']), agentMember(0, started, 0)]
    const reminded: LoopRecordEntry = {
      kind: 'reminded',
      call: 0,
      point: started,
      action: null,
      index: 0,
    }
    expect(breaks([...noted, reminded])).toEqual({ at: 3, rule: 'member-out-of-order' })
    expect(breaks([...noted, agentPassed(0, started), reminded])).toBeNull()
    expect(breaks([...noted, agentPassed(0, started), reminded, reminded])).toEqual({
      at: 5,
      rule: 'settled',
    })
    expect(breaks([ADOPTED, reminded])).toEqual({ at: 1, rule: 'not-a-pass' })
  })

  it("keeps the reminders a loop point's pass wrote, each once, after the decider is answered", () => {
    const concluded = [ADOPTED, pass(1, ['a']), member(1, 0)]
    const answered: LoopRecordEntry = {
      kind: 'fed',
      call: 1,
      answer: { kind: 'inline', value: { object: {} } },
    }
    const remind: LoopRecordEntry = {
      kind: 'reminded',
      call: 1,
      point: 'careful.review',
      action: null,
      index: 0,
    }
    expect(breaks([...concluded, remind])).toEqual({ at: 3, rule: 'member-out-of-order' })
    expect(view([...concluded, answered, remind]).calls[0]).toMatchObject({ reminded: [0] })
    expect(breaks([...concluded, answered, remind, remind])).toEqual({ at: 5, rule: 'settled' })
    expect(breaks([...concluded, answered, { ...remind, point: 'other' }])).toEqual({
      at: 4,
      rule: 'not-a-pass',
    })
    expect(breaks([...concluded, answered, { ...remind, index: 1 }])).toEqual({
      at: 4,
      rule: 'member-out-of-order',
    })
    expect(breaks([ADOPTED, CANCELLED, agentPass(0, started)])).toEqual({
      at: 2,
      rule: 'after-cancel',
    })
    expect(
      breaks([ADOPTED, agentPass(0, started, ['m']), finishing(1), finished('complete')]),
    ).toEqual({ at: 3, rule: 'obligations-open' })
  })

  it('let the observers of the end conclude after it, and nothing else', () => {
    const after = 'after_terminal' as const
    const ended = [ADOPTED, finishing(1), agentPass(1, after, ['m', 'n']), finished('complete')]
    expect(view(ended).state).toEqual({
      kind: 'finished',
      standing: NO_STANDING,
      outcome: { kind: 'complete' },
    })
    const observed = [...ended, agentMember(1, after, 0), agentMember(1, after, 1)]
    expect(breaks([...observed, agentPassed(1, after)])).toBeNull()
    expect(view([...observed, agentPassed(1, after)]).passes.at(-1)?.outcome).toBe('go')
    expect(breaks([...ended, agentPassed(1, after)])).toEqual({ at: 4, rule: 'members-open' })
    expect(breaks([...ended, agentPass(1, after)])).toEqual({ at: 4, rule: 'after-finish' })
    expect(breaks([...ended, agentMember(1, 'before_terminal', 0)])).toEqual({
      at: 4,
      rule: 'after-finish',
    })
    expect(breaks([...ended, taken(2)])).toEqual({ at: 4, rule: 'after-finish' })
    const awaited = [ADOPTED, finishing(1), agentPass(1, 'before_terminal', ['m'])]
    expect(breaks([...awaited, finished('complete')])).toEqual({ at: 3, rule: 'obligations-open' })
  })

  it('take a pass before the end as over once that end was vetoed, whatever its members concluded', () => {
    const point = 'before_terminal' as const
    const vetoed: LoopRecordEntry = {
      kind: 'fed',
      call: 1,
      answer: { kind: 'inline', value: { veto: 'an input came' } },
    }
    const opened = [ADOPTED, finishing(1), agentPass(1, point, ['m', 'n'])]
    const again = [finishing(2), agentPass(2, point, ['m', 'n'])]
    const concluded = [
      agentMember(2, point, 0),
      agentMember(2, point, 1),
      agentPassed(2, point),
      finished('complete'),
    ]
    for (const before of [opened, [...opened, agentMember(1, point, 0)]]) {
      const left = [...before, vetoed]
      expect(view([...left, ...again, ...concluded]).state.kind).toBe('finished')
      expect(breaks([...left, ...again, finished('complete')])).toEqual({
        at: left.length + 2,
        rule: 'obligations-open',
      })
    }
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
      { call: 2, kind: 'model', action: 'model-2' },
      { call: 3, kind: 'tool', action: 'tool-3' },
      { call: 5, kind: 'pass' },
    ])
  })

  it('leave a call once it is fed or with the custodian', () => {
    const read = view([ADOPTED, ...model(1), ...tool(2), fed(1), custody(2, 'background')])
    expect(loopObligations(read)).toEqual([])
  })

  it("let a cancel end with a pass at Agent's point still open: the pass is void with the call it guarded", () => {
    const open = [
      ADOPTED,
      asked(1),
      agentPass(1, 'before_action', ['a', 'b']),
      agentMember(1, 'before_action', 0),
    ]
    expect(breaks([...open, CANCELLED, finished('cancelled')])).toBeNull()
    expect(breaks([...open, finishing(2), finished('complete')])).toMatchObject({
      rule: 'obligations-open',
    })
  })

  it('keep a call whose result is not known: it is neither fed nor handed over, so nothing ends', () => {
    const read = view([ADOPTED, ...model(1), CANCELLED])
    expect(loopObligations(read)).toEqual([{ call: 1, kind: 'model', action: 'model-1' }])
    expect(extendLoopRecord(read, [finished('cancelled')])).toEqual({
      failure: { at: 6, rule: 'obligations-open' },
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
      agentPass(0, 'execution_started', ['m']),
      agentMember(0, 'execution_started', 0),
      agentPassed(6, 'before_terminal', 'veto'),
      { kind: 'reminded', call: 0, point: 'execution_started', action: null, index: 0 },
      ...BATCH_ENTRIES,
      {
        kind: 'judged',
        call: 3,
        action: action('kept'),
        verdict: {
          kind: 'allowed',
          concurrent: false,
          request: { owner: 'agent', record: 'kept', revision: '1', digest: 'sha256:kept' },
          admission: { evidence: EVIDENCE, notice: 'counts once' },
        },
      },
      {
        kind: 'asked',
        call: 7,
        target: { kind: 'model', action: action('named-7'), named: 'decide' },
        request: { model: 'd-1' },
      },
      {
        kind: 'issued',
        call: 7,
        target: { kind: 'model', action: action('named-7'), named: 'chat' },
      },
      CANCELLED,
      finished('fail'),
    ] satisfies LoopRecordEntry[]
    for (const entry of entries)
      expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(entry)))).toEqual({ ok: entry })
  })

  it('reads a read of the runtime context or of a medium as asked, or blocked, then fed; it never goes out (C215)', () => {
    const target = (call: number, from: 'runtime_context' | 'media'): LoopReadTarget => ({
      kind: 'read',
      from,
      action: action(`loop-read-${call}`),
    })
    const entries = [
      ADOPTED,
      { kind: 'asked', call: 1, target: target(1, 'runtime_context'), request: { blocks: ['b'] } },
      {
        kind: 'fed',
        call: 1,
        answer: { kind: 'inline', value: { values: { b: 1 }, missing: [] } },
      },
      { kind: 'asked', call: 2, target: target(2, 'media'), request: { as: 'text' } },
      { kind: 'blocked', call: 2, target: target(2, 'media'), by: 'assembly', reason: 'none' },
      { kind: 'fed', call: 2, answer: { kind: 'inline', value: { ok: false, text: 'none' } } },
    ] satisfies LoopRecordEntry[]
    for (const entry of entries)
      expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(entry)))).toEqual({ ok: entry })
    expect(view(entries).fed).toEqual([1, 2])
    expect(loopObligations(view(entries.slice(0, 2)))).toEqual([])
    const issued = { kind: 'issued', call: 1, target: target(1, 'media') }
    expect(decodeLoopRecordEntry(issued)).toMatchObject({ failure: expect.any(String) })
    const elsewhere = { kind: 'read', from: 'disk', action: 'loop-read-1' }
    expect(
      decodeLoopRecordEntry({ kind: 'asked', call: 1, target: elsewhere, request: null }),
    ).toMatchObject({
      failure: expect.stringContaining('what the read reads'),
    })
  })

  it('reads a blocked model call or compaction, and no target with a field of another kind (C215)', () => {
    const blockedOf = (target: object) => ({
      kind: 'blocked',
      call: 1,
      target,
      by: 'admission',
      reason: 'denied',
    })
    for (const kind of ['model', 'compact']) {
      const entry = blockedOf({ kind, action: 'loop-call-1' })
      expect(decodeLoopRecordEntry(entry)).toEqual({ ok: entry })
    }
    const strayed = blockedOf({ kind: 'compact', from: 'media', action: 'loop-call-1' })
    expect(decodeLoopRecordEntry(strayed)).toMatchObject({
      failure: expect.stringContaining('the field "from"'),
    })
  })

  it('reads a live call opened by its name, and a say or an end of it as asked then fed, never issued (C216)', () => {
    const live = (call: number, act: 'say' | 'end'): LoopLiveTarget => ({
      kind: 'live',
      act,
      action: action(`loop-live-${call}`),
    })
    const opening = { kind: 'model', action: action('loop-call-1'), named: 'live' } as const
    const entries = [
      ADOPTED,
      { kind: 'asked', call: 1, target: opening, request: { model: 'v-1', instructions: 'hi' } },
      agentPass(1, 'before_action'),
      agentPassed(1, 'before_action'),
      { kind: 'issued', call: 1, target: opening },
      { kind: 'fed', call: 1, answer: { kind: 'inline', value: { opened: { call: 'ref-1' } } } },
      { kind: 'asked', call: 2, target: live(2, 'say'), request: { use: 'speak', content: 'hi' } },
      { kind: 'fed', call: 2, answer: { kind: 'inline', value: { taken: true } } },
      { kind: 'asked', call: 3, target: live(3, 'end'), request: { call: 'ref-1' } },
      { kind: 'fed', call: 3, answer: { kind: 'inline', value: { requested: true } } },
    ] satisfies LoopRecordEntry[]
    for (const entry of entries)
      expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(entry)))).toEqual({ ok: entry })
    expect(view(entries).fed).toEqual([1, 2, 3])
    expect(
      decodeLoopRecordEntry({ kind: 'issued', call: 2, target: live(2, 'say') }),
    ).toMatchObject({ failure: expect.any(String) })
    const humming = { kind: 'live', act: 'hum', action: 'loop-live-2' }
    expect(
      decodeLoopRecordEntry({ kind: 'asked', call: 2, target: humming, request: null }),
    ).toMatchObject({ failure: expect.stringContaining('what is done to the live call') })
  })

  it('keeps a live call an obligation from its opening until its end is recorded; nothing finishes or hands it over before (C216)', () => {
    const opening = { kind: 'model', action: action('loop-call-1'), named: 'live' } as const
    const opened: LoopRecordEntry = {
      kind: 'fed',
      call: 1,
      answer: { kind: 'inline', value: { ok: true } },
    }
    const ended: LoopRecordEntry = { kind: 'live-ended', call: 1 }
    const issuing: LoopRecordEntry[] = [
      { kind: 'asked', call: 1, target: opening, request: { model: 'v-1', instructions: 'hi' } },
      agentPass(1, 'before_action'),
      agentPassed(1, 'before_action'),
      { kind: 'issued', call: 1, target: opening },
    ]
    const open = [ADOPTED, ...issuing, opened]
    expect(loopObligations(view(open))).toEqual([{ call: 1, kind: 'model', action: 'loop-call-1' }])
    expect(breaks([...open, finishing(2), finished('complete')])).toEqual({
      at: 7,
      rule: 'obligations-open',
    })
    expect(breaks([...open, CANCELLED, custody(1, 'cancel')])).toEqual({ at: 7, rule: 'settled' })
    expect(view(open).openLive).toEqual([1])
    const extended = extendLoopRecord(view(open), [])
    expect('ok' in extended && extended.ok.openLive).toEqual([1])
    const unopened: LoopRecordEntry = {
      kind: 'fed',
      call: 1,
      answer: {
        kind: 'failed',
        consumption: null,
        cause: { kind: 'message-rejected' },
        diagnostic: 'x',
      },
    }
    expect(view([ADOPTED, ...issuing, unopened]).openLive).toEqual([])
    expect(view([ADOPTED, ...tool(1), fed(1)]).openLive).toEqual([])
    expect(view([...open, ended]).openLive).toEqual([])
    expect(loopObligations(view([...open, ended]))).toEqual([])
    expect(breaks([...open, ended, finishing(2), finished('complete')])).toBeNull()
    expect(breaks([...open, CANCELLED, ended, finished('cancelled')])).toBeNull()
    expect(breaks([...open, ended, ended])).toEqual({ at: 7, rule: 'settled' })
    expect(breaks([ADOPTED, ...issuing, ended])).toEqual({ at: 5, rule: 'unanswered' })
    expect(breaks([ADOPTED, ...model(1), fed(1), ended])).toEqual({ at: 6, rule: 'not-live' })
    expect(breaks([ADOPTED, ended])).toEqual({ at: 1, rule: 'unknown-call' })
    expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(ended)))).toEqual({ ok: ended })
    expect(decodeLoopRecordEntry({ ...ended, consumption: 'c-1' })).toMatchObject({
      failure: expect.any(String),
    })
  })

  it('reads no command of a named call that is none a loop makes, and none on a target that is no model call', () => {
    const target = (over: object) => ({ kind: 'model', action: 'loop-call-1', ...over })
    const asked = (aimed: object) => ({ kind: 'asked', call: 1, target: aimed, request: null })
    for (const named of ['chat', 'decide', 'generate', 'embed', 'rerank', 'live'])
      expect(decodeLoopRecordEntry(asked(target({ named })))).toEqual({
        ok: {
          kind: 'asked',
          call: 1,
          target: { kind: 'model', action: 'loop-call-1', named },
          request: null,
        },
      })
    expect(decodeLoopRecordEntry(asked(target({ named: 'sing' })))).toMatchObject({
      failure: expect.stringContaining('the command of the named call'),
    })
    expect(decodeLoopRecordEntry(asked(target({ named: 'chat', more: 1 })))).toMatchObject({
      failure: expect.stringContaining('the target has the field "more"'),
    })
    expect(decodeLoopRecordEntry(asked({ kind: 'model', action: 7, named: 'chat' }))).toMatchObject(
      { failure: expect.stringContaining('the action') },
    )
    expect(
      decodeLoopRecordEntry(asked({ kind: 'compact', action: 'loop-call-1', named: 'chat' })),
    ).toMatchObject({ failure: expect.stringContaining('the target') })
  })

  it.each([
    ['not an object', 3],
    ['an unknown kind', { kind: 'later' }],
    ['a call that is not a positive whole number', { kind: 'fed', call: 0, answer: {} }],
    ['a field it does not know', { ...ADOPTED, extra: true }],
    [
      'a pass without the object it was handed',
      { kind: 'pass-opened', call: 1, point: 'p', chain: [] },
    ],
    ['an unknown target', { kind: 'issued', call: 1, target: { kind: 'later' } }],
    [
      'a request it does not carry',
      { kind: 'asked', call: 1, target: { kind: 'act', action: 'a' } },
    ],
    ["a point that is not Agent's", { kind: 'agent-pass', call: 0, point: 'p.q', chain: [] }],
    [
      'an Agent pass outcome it does not know',
      { kind: 'agent-passed', call: 0, point: 'after_action', outcome: 'maybe', effect: null },
    ],
    ['an unknown custody reason', { kind: 'custody', call: 1, why: 'later' }],
  ])('refuses %s', (_, value) => {
    expect(decodeLoopRecordEntry(value)).toMatchObject({ failure: expect.any(String) })
  })

  it('keeps the name, the version and the attendance of the adopted loop and nothing else: a start time or a seed is refused by its name (D5)', () => {
    const adoption = {
      name: 'careful',
      version: 'sha256:v1',
      attendance: 'attended',
      closing: 'custody',
    }
    expect(decodeLoopRecordEntry({ kind: 'adopted', adoption })).toEqual({ ok: ADOPTED })
    for (const field of ['startedAt', 'seed']) {
      const old = { kind: 'adopted', adoption: { ...adoption, [field]: 7 } }
      expect(decodeLoopRecordEntry(old)).toMatchObject({
        failure: expect.stringContaining(`the adoption has the field "${field}"`),
      })
    }
    const named = (name: unknown, version: unknown) =>
      decodeLoopRecordEntry({ kind: 'adopted', adoption: { ...adoption, name, version } })
    expect(named('', 'sha256:v1')).toMatchObject({
      failure: expect.stringContaining('the loop name is not text'),
    })
    expect(named('careful', 7)).toMatchObject({
      failure: expect.stringContaining('the loop version is not text'),
    })
  })

  it('pins whether a person attends the execution: attended or unattended, and nothing is assumed when it is not said', () => {
    const pinned = (attendance?: unknown) => ({
      kind: 'adopted',
      adoption: {
        name: 'careful',
        version: 'sha256:v1',
        ...(attendance === undefined ? {} : { attendance }),
        closing: 'custody',
      },
    })
    for (const attendance of ['attended', 'unattended'])
      expect(decodeLoopRecordEntry(pinned(attendance))).toEqual({ ok: pinned(attendance) })
    for (const other of [undefined, 'sometimes', true, null])
      expect(decodeLoopRecordEntry(pinned(other)), String(other)).toMatchObject({
        failure: expect.stringContaining('the attendance is unknown'),
      })
  })

  it('pins what a cancel does with the calls still out: custody or withdraw, and nothing is assumed when it is not said', () => {
    const pinned = (closing?: unknown) => ({
      kind: 'adopted',
      adoption: {
        name: 'careful',
        version: 'sha256:v1',
        attendance: 'unattended',
        ...(closing === undefined ? {} : { closing }),
      },
    })
    for (const closing of ['custody', 'withdraw'])
      expect(decodeLoopRecordEntry(pinned(closing))).toEqual({ ok: pinned(closing) })
    for (const other of [undefined, 'keep', true, null])
      expect(decodeLoopRecordEntry(pinned(other)), String(other)).toMatchObject({
        failure: expect.stringContaining('the closing disposition is unknown'),
      })
  })

  it('pins a graph handed in with the session by its digest, which is its version; a pin names a loop or a digest, never both or neither', () => {
    const standing = { attendance: 'unattended', closing: 'withdraw' } as const
    const delivered: LoopRecordEntry = {
      kind: 'adopted',
      adoption: { digest: 'sha256:graph', ...standing },
    }
    expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(delivered)))).toEqual({ ok: delivered })
    expect(view([delivered]).adoption).toEqual({ digest: 'sha256:graph', ...standing })
    const named = { name: 'careful', version: 'sha256:v1' }
    for (const adoption of [
      { ...named, digest: 'sha256:graph', ...standing },
      { ...standing },
      { name: 'careful', ...standing },
      { digest: '', ...standing },
    ])
      expect(
        decodeLoopRecordEntry({ kind: 'adopted', adoption }),
        JSON.stringify(adoption),
      ).toMatchObject({
        failure: expect.any(String),
      })
    expect(
      decodeLoopRecordEntry({ kind: 'adopted', adoption: { digest: '', ...standing } }),
    ).toEqual({
      failure: 'the graph digest is not text',
    })
  })
})

// A batch of actions: the actions of one reply, each judged, sent and slotted on its own.
const act = (call: number, ...names: string[]): LoopRecordEntry =>
  asked(call, { kind: 'act', actions: names.map(action) })
const beforeAct = (call: number, name: string) => [
  agentPass(call, 'before_action', [], name),
  agentPassed(call, 'before_action', 'go', name),
]
const vetoed = (call: number, name: string) => [
  agentPass(call, 'before_action', ['m'], name),
  agentMember(call, 'before_action', 0, name),
  agentPassed(call, 'before_action', 'veto', name),
]
const afterAct = (call: number, name: string) => [
  agentPass(call, 'after_action', [], name),
  agentPassed(call, 'after_action', 'go', name),
]
const allowed = (call: number, name: string, concurrent = false): LoopRecordEntry => ({
  kind: 'judged',
  call,
  action: action(name),
  verdict: { kind: 'allowed', concurrent, request: null, admission: ADMITTED },
})
const denied = (call: number, name: string): LoopRecordEntry => ({
  kind: 'judged',
  call,
  action: action(name),
  verdict: {
    kind: 'denied',
    by: 'admission',
    reason: 'not here',
    category: 'rule',
    admission: ADMITTED,
  },
})
const sent = (call: number, name: string): LoopRecordEntry => ({
  kind: 'sent',
  call,
  action: action(name),
})
const RECEIVED: LoopSlot = { kind: 'received', consumption: 'c-a' as ConsumptionId }
const slot = (call: number, name: string, filled: LoopSlot = RECEIVED): LoopRecordEntry => ({
  kind: 'slot',
  call,
  action: action(name),
  slot: filled,
})
const result = (call: number, name: string) => [...afterAct(call, name), slot(call, name)]
const SLOTS: LoopRecordEntry = { kind: 'fed', call: 1, answer: { kind: 'slots' } }
const said = (call: number, name: string): LoopRecordEntry => ({
  kind: 'said',
  call,
  action: action(name),
})
const REJECTED: LoopRecordEntry = {
  kind: 'fed',
  call: 1,
  answer: {
    kind: 'failed',
    consumption: null,
    cause: { kind: 'message-rejected' },
    diagnostic: 'rejected',
  },
}
const roundOf = (round: string) => round as CardRoundId
const CARD: DurableEvidence = {
  owner: 'cards',
  record: 'card-1',
  revision: '1',
  digest: 'sha256:c',
}
const opened = (
  round: string,
  name: string | null = 'a',
  point = 'admission',
): LoopRecordEntry => ({
  kind: 'card-opened',
  call: 1,
  action: name === null ? null : action(name),
  point,
  passage: `passage-${round}` as PassageId,
  round: roundOf(round),
  request: { ask: round },
})
const presented = (round: string): LoopRecordEntry => ({
  kind: 'card-presented',
  round: roundOf(round),
  cards: [CARD],
})
const answeredCard = (round: string): LoopRecordEntry => ({
  kind: 'card-answered',
  round: roundOf(round),
  answer: { allow: true },
})
const URGENT = 'op-urgent' as AgentOperationId
const closed = (
  round: string,
  why: Extract<LoopRecordEntry, { kind: 'card-closed' }>['why'],
): LoopRecordEntry =>
  why === 'released'
    ? { kind: 'card-closed', round: roundOf(round), why, control: URGENT }
    : { kind: 'card-closed', round: roundOf(round), why }
const BATCH_ENTRIES = [
  act(1, 'a', 'b'),
  allowed(1, 'a', true),
  denied(1, 'b'),
  sent(1, 'a'),
  slot(1, 'a'),
  slot(1, 'b', { kind: 'denied' }),
  slot(1, 'a', { kind: 'background' }),
  slot(1, 'a', { kind: 'refused', reason: 'no such tool' }),
  said(1, 'a'),
  SLOTS,
  REJECTED,
  opened('r1'),
  opened('r2', null, 'careful.review'),
  presented('r1'),
  answeredCard('r1'),
  closed('r2', 'superseded'),
  { kind: 'custody', call: 1, action: action('a'), why: 'cancel' },
  asked(2, { kind: 'compact', action: action('compact-2') }),
] satisfies LoopRecordEntry[]

describe('a batch of actions on a loop execution record', () => {
  const twoJudged = [ADOPTED, act(1, 'a', 'b'), ...beforeAct(1, 'a'), ...beforeAct(1, 'b')]

  it('names each action of one reply once, and acts an action in one batch only', () => {
    expect(breaks([ADOPTED, act(1)])).toEqual({ at: 1, rule: 'batch-shape' })
    expect(breaks([ADOPTED, act(1, 'a', 'a')])).toEqual({ at: 1, rule: 'batch-shape' })
    expect(breaks([ADOPTED, act(1, 'a'), act(2, 'b', 'a')])).toEqual({ at: 2, rule: 'acted-again' })
    expect(view([ADOPTED, act(1, 'a', 'b')]).acts).toEqual([
      { call: 1, action: 'a', verdict: null, sent: false, slot: null, held: false, said: false },
      { call: 1, action: 'b', verdict: null, sent: false, slot: null, held: false, said: false },
    ])
  })

  it('passes Agent at an action of a batch by its action, and outside a batch by none', () => {
    expect(breaks([ADOPTED, act(1, 'a'), agentPass(1, 'before_action')])).toEqual({
      at: 2,
      rule: 'not-in-batch',
    })
    expect(breaks([ADOPTED, act(1, 'a'), agentPass(1, 'before_action', [], 'z')])).toEqual({
      at: 2,
      rule: 'not-in-batch',
    })
    expect(breaks([ADOPTED, asked(1), agentPass(1, 'before_action', [], 'a')])).toEqual({
      at: 2,
      rule: 'not-in-batch',
    })
    expect(breaks([ADOPTED, act(1, 'a'), ...afterAct(1, 'a')])).toEqual({ at: 2, rule: 'not-sent' })
    const deniedA = [ADOPTED, act(1, 'a'), ...beforeAct(1, 'a'), denied(1, 'a')]
    expect(breaks([...deniedA, ...afterAct(1, 'a')])).toEqual({ at: 5, rule: 'not-sent' })
    expect(breaks([...deniedA, slot(1, 'a', { kind: 'denied' }), ...afterAct(1, 'a')])).toBeNull()
    expect(breaks([...twoJudged])).toBeNull()
    expect(breaks([...twoJudged, agentPass(1, 'before_action', [], 'a')])).toEqual({
      at: 6,
      rule: 'pass-again',
    })
  })

  it('judges an action once, allowed only after its pass before it went on, never with its own card open', () => {
    expect(breaks([ADOPTED, act(1, 'a'), allowed(1, 'a')])).toEqual({ at: 2, rule: 'not-passed' })
    expect(breaks([ADOPTED, act(1, 'a'), ...vetoed(1, 'a'), allowed(1, 'a')])).toEqual({
      at: 5,
      rule: 'not-passed',
    })
    expect(breaks([ADOPTED, act(1, 'a'), ...vetoed(1, 'a'), denied(1, 'a')])).toBeNull()
    expect(breaks([ADOPTED, act(1, 'a'), denied(1, 'a')])).toBeNull()
    expect(breaks([ADOPTED, act(1, 'a'), denied(1, 'a'), denied(1, 'a')])).toEqual({
      at: 3,
      rule: 'judged-again',
    })
    expect(breaks([ADOPTED, act(1, 'a'), denied(1, 'z')])).toEqual({ at: 2, rule: 'not-in-batch' })
    expect(breaks([ADOPTED, act(1, 'a'), opened('r1'), denied(1, 'a')])).toEqual({
      at: 3,
      rule: 'card-open',
    })
    expect(breaks([ADOPTED, act(1, 'a'), CANCELLED, denied(1, 'a')])).toEqual({
      at: 3,
      rule: 'after-cancel',
    })
  })

  // BarrierBeforeDispatch: no action of a batch goes out before every action has its verdict and no card is open.
  it('sends nothing before every action of the batch is judged and none of its cards is open', () => {
    const aAllowed = [...twoJudged, allowed(1, 'a', true)]
    expect(breaks([...aAllowed, sent(1, 'a')])).toEqual({ at: 7, rule: 'barrier-closed' })
    expect(breaks([...aAllowed, opened('r1', 'b'), sent(1, 'a')])).toEqual({
      at: 8,
      rule: 'barrier-closed',
    })
    expect(breaks([...aAllowed, denied(1, 'b'), opened('r9', null, 'p'), sent(1, 'a')])).toEqual({
      at: 9,
      rule: 'barrier-closed',
    })
    expect(breaks([...aAllowed, slot(1, 'b', { kind: 'denied' })])).toEqual({
      at: 7,
      rule: 'not-denied',
    })
    expect(breaks([...twoJudged, denied(1, 'b'), slot(1, 'b', { kind: 'denied' })])).toEqual({
      at: 7,
      rule: 'barrier-closed',
    })
    expect(breaks([...aAllowed, denied(1, 'b'), sent(1, 'a')])).toBeNull()
    expect(breaks([...aAllowed, denied(1, 'b'), sent(1, 'b')])).toEqual({
      at: 8,
      rule: 'not-allowed',
    })
    expect(breaks([...aAllowed, denied(1, 'b'), sent(1, 'a'), sent(1, 'a')])).toEqual({
      at: 9,
      rule: 'sent-again',
    })
  })

  // OrderRule: allowed actions start in the order named; one with an effect waits for every earlier slot.
  it('sends the allowed actions in the order they were named, an exclusive one only after the earlier ended', () => {
    const both = (a: boolean, b: boolean) => [...twoJudged, allowed(1, 'a', a), allowed(1, 'b', b)]
    expect(breaks([...both(true, true), sent(1, 'b')])).toEqual({ at: 8, rule: 'out-of-order' })
    expect(breaks([...both(true, true), sent(1, 'a'), sent(1, 'b')])).toBeNull()
    expect(breaks([...both(false, true), sent(1, 'a'), sent(1, 'b')])).toEqual({
      at: 9,
      rule: 'out-of-order',
    })
    expect(breaks([...both(true, false), sent(1, 'a'), sent(1, 'b')])).toEqual({
      at: 9,
      rule: 'out-of-order',
    })
    expect(
      breaks([...both(false, false), sent(1, 'a'), ...result(1, 'a'), sent(1, 'b')]),
    ).toBeNull()
    const background = slot(1, 'a', { kind: 'background' })
    expect(breaks([...both(false, false), sent(1, 'a'), background, sent(1, 'b')])).toBeNull()
    const first = [...twoJudged, denied(1, 'a'), allowed(1, 'b')]
    expect(breaks([...first, sent(1, 'b')])).toBeNull()
  })

  it('tells the engine which allowed actions the barrier and the order let out now, by the same rule', () => {
    const sendable = (entries: readonly LoopRecordEntry[]) => loopSendable(view(entries), 1)
    const both = (a: boolean, b: boolean) => [...twoJudged, allowed(1, 'a', a), allowed(1, 'b', b)]
    expect(sendable([...twoJudged, allowed(1, 'a')])).toEqual([])
    expect(sendable(both(false, false))).toEqual(['a'])
    expect(sendable([...both(false, false), sent(1, 'a')])).toEqual([])
    expect(sendable([...both(false, false), sent(1, 'a'), ...result(1, 'a')])).toEqual(['b'])
    expect(sendable([...both(true, true), sent(1, 'a')])).toEqual(['b'])
    expect(sendable([...twoJudged, denied(1, 'a'), allowed(1, 'b')])).toEqual(['b'])
  })

  it('slots a sent action by its result only after its pass after it, and by a placeholder or refusal', () => {
    const going = [ADOPTED, act(1, 'a'), ...beforeAct(1, 'a'), allowed(1, 'a')]
    expect(breaks([...going, slot(1, 'a')])).toEqual({ at: 5, rule: 'not-sent' })
    expect(breaks([...going, sent(1, 'a'), slot(1, 'a')])).toEqual({ at: 6, rule: 'not-passed' })
    expect(
      breaks([...going, sent(1, 'a'), agentPass(1, 'after_action', ['m'], 'a'), slot(1, 'a')]),
    ).toEqual({
      at: 7,
      rule: 'not-passed',
    })
    expect(breaks([...going, sent(1, 'a'), ...result(1, 'a')])).toBeNull()
    expect(breaks([...going, sent(1, 'a'), slot(1, 'a', { kind: 'background' })])).toBeNull()
    const refused = slot(1, 'a', { kind: 'refused', reason: 'gone' })
    expect(breaks([...going, sent(1, 'a'), refused, refused])).toEqual({ at: 7, rule: 'settled' })
  })

  it('says its tool messages in the order named once every action has a slot, then is fed by its slots', () => {
    const going = [ADOPTED, act(1, 'a', 'b'), ...beforeAct(1, 'a'), allowed(1, 'a'), denied(1, 'b')]
    const sentA = [...going, sent(1, 'a')]
    expect(breaks([...sentA, SLOTS])).toEqual({ at: 7, rule: 'unanswered' })
    expect(breaks([...sentA, said(1, 'a')])).toEqual({ at: 7, rule: 'unslotted' })
    const all = [...sentA, ...result(1, 'a'), slot(1, 'b', { kind: 'denied' })]
    expect(breaks([...all, fed(1)])).toEqual({ at: 11, rule: 'answer-shape' })
    expect(breaks([...all, SLOTS])).toEqual({ at: 11, rule: 'unsaid' })
    expect(breaks([...all, said(1, 'b')])).toEqual({ at: 11, rule: 'out-of-order' })
    expect(breaks([...all, said(1, 'a'), said(1, 'a')])).toEqual({ at: 12, rule: 'said-again' })
    expect(view([...all, said(1, 'a'), said(1, 'b'), SLOTS]).fed).toEqual([1])
    expect(view([...all, said(1, 'a'), REJECTED]).fed).toEqual([1])
    expect(breaks([ADOPTED, taken(1), SLOTS])).toEqual({ at: 2, rule: 'answer-shape' })
  })

  it('takes a rejected reply as the answer of a model call only', () => {
    const rejected = (call: number): LoopRecordEntry => ({
      kind: 'fed',
      call,
      answer: { kind: 'rejected', consumption: `c-${call}` as ConsumptionId, reason: 'shape' },
    })
    expect(view([ADOPTED, ...model(1), rejected(1)]).fed).toEqual([1])
    expect(breaks([ADOPTED, ...tool(1), rejected(1)])).toEqual({ at: 5, rule: 'answer-shape' })
    const entry = rejected(1)
    expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(entry)))).toEqual({ ok: entry })
  })

  it('takes a truncated reply as the answer of a model call only, with where it was cut and what was left out', () => {
    const consumption = (call: number) => `c-${call}` as ConsumptionId
    const truncated = (call: number): LoopRecordEntry => ({
      kind: 'fed',
      call,
      answer: {
        kind: 'truncated',
        consumption: consumption(call),
        source: 'output-budget',
        dropped: [{ kind: 'thinking' }, { kind: 'tool-call', name: 'Files' }],
      },
    })
    expect(view([ADOPTED, ...model(1), truncated(1)]).fed).toEqual([1])
    expect(breaks([ADOPTED, ...tool(1), truncated(1)])).toEqual({ at: 5, rule: 'answer-shape' })
    const entry = truncated(1)
    expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(entry)))).toEqual({ ok: entry })
    const none: LoopRecordEntry = {
      kind: 'fed',
      call: 1,
      answer: {
        kind: 'truncated',
        consumption: consumption(1),
        source: 'buffer-budget',
        dropped: [],
      },
    }
    expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(none)))).toEqual({ ok: none })
  })

  it('keeps with a cut that nothing of the reply was kept, and says nothing of it otherwise', () => {
    const lost: LoopRecordEntry = {
      kind: 'fed',
      call: 1,
      answer: {
        kind: 'truncated',
        consumption: 'c-1' as ConsumptionId,
        source: 'stream-broken',
        dropped: [{ kind: 'text' }],
        nothingKept: true,
      },
    }
    expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(lost)))).toEqual({ ok: lost })
    expect(view([ADOPTED, ...model(1), lost]).cuts).toEqual([
      {
        call: 1,
        source: 'stream-broken',
        dropped: [{ kind: 'text' }],
        nothingKept: true,
        reminded: false,
      },
    ])
  })

  it('owes a truncation reminder for each truncated answer until the record says it was written, once', () => {
    const dropped = [{ kind: 'tool-call', name: 'Files' }] as const
    const fed = (call: number, kind: 'truncated' | 'received'): LoopRecordEntry => ({
      kind: 'fed',
      call,
      answer:
        kind === 'received'
          ? { kind, consumption: `c-${call}` as ConsumptionId }
          : { kind, consumption: `c-${call}` as ConsumptionId, source: 'buffer-budget', dropped },
    })
    const written = (call: number): LoopRecordEntry => ({ kind: 'truncation-reminded', call })
    const cut = [ADOPTED, ...model(1), fed(1, 'truncated')]
    expect(view(cut).cuts).toEqual([{ call: 1, source: 'buffer-budget', dropped, reminded: false }])
    expect(view([...cut, written(1)]).cuts).toEqual([
      { call: 1, source: 'buffer-budget', dropped, reminded: true },
    ])
    expect(view([ADOPTED, ...model(1), fed(1, 'received')]).cuts).toEqual([])
    expect(breaks([...cut, written(1), written(1)])).toEqual({
      at: cut.length + 1,
      rule: 'settled',
    })
    const whole = [ADOPTED, ...model(1), fed(1, 'received')]
    expect(breaks([...whole, written(1)])).toEqual({ at: whole.length, rule: 'not-truncated' })
    const open = [ADOPTED, ...model(1)]
    expect(breaks([...open, written(1)])).toEqual({ at: open.length, rule: 'not-truncated' })
    expect(breaks([...cut, written(2)])).toEqual({ at: cut.length, rule: 'not-truncated' })
    expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(written(1))))).toEqual({
      ok: written(1),
    })
    expect(decodeLoopRecordEntry({ ...written(1), index: 0 })).toHaveProperty('failure')
  })

  it.each([
    ['a source that is no budget', { source: 'length' }],
    ['a dropped block of an unknown kind', { dropped: [{ kind: 'image' }] }],
    ['a dropped tool call without its name', { dropped: [{ kind: 'tool-call' }] }],
    [
      'a name on a dropped block that is no tool call',
      { dropped: [{ kind: 'text', name: 'Files' }] },
    ],
    ['dropped blocks that are no list', { dropped: 'thinking' }],
    ['a claim that something was kept', { nothingKept: false }],
  ])('refuses a truncated answer with %s', (_, wrong) => {
    const answer = { kind: 'truncated', consumption: 'c-1', source: 'output-budget', dropped: [] }
    const entry = { kind: 'fed', call: 1, answer: { ...answer, ...wrong } }
    expect(decodeLoopRecordEntry(entry)).toHaveProperty('failure')
  })

  // ObligationsClosed: no end while an action is out without a slot or a card is open.
  it('owes each sent action without a slot and each open card, and ends only once they are settled', () => {
    const going = [ADOPTED, act(1, 'a'), ...beforeAct(1, 'a'), allowed(1, 'a'), sent(1, 'a')]
    expect(loopObligations(view(going))).toEqual([{ call: 1, kind: 'act', action: 'a' }])
    expect(breaks([...going, finishing(2), finished('complete')])).toEqual({
      at: 7,
      rule: 'obligations-open',
    })
    const waiting = [ADOPTED, act(1, 'a'), opened('r1'), presented('r1')]
    expect(loopObligations(view(waiting))).toEqual([{ call: 1, kind: 'card', round: 'r1' }])
    expect(breaks([...waiting, CANCELLED, finished('cancelled')])).toEqual({
      at: 5,
      rule: 'obligations-open',
    })
    expect(
      breaks([...waiting, CANCELLED, closed('r1', 'cancelled'), finished('cancelled')]),
    ).toBeNull()
    const held = { kind: 'custody', call: 1, action: action('a'), why: 'cancel' } as const
    expect(breaks([...going, held])).toEqual({ at: 6, rule: 'custody-reason' })
    expect(breaks([...going, CANCELLED, held, finished('cancelled')])).toBeNull()
    expect(breaks([ADOPTED, act(1, 'a'), CANCELLED, held])).toEqual({ at: 3, rule: 'not-sent' })
  })
})

describe('cards on a loop execution record', () => {
  it('open each round once and one at a time per call, action and point', () => {
    expect(breaks([ADOPTED, opened('r1')])).toEqual({ at: 1, rule: 'unknown-call' })
    expect(breaks([ADOPTED, act(1, 'a'), opened('r1'), opened('r1', 'a', 'other')])).toEqual({
      at: 3,
      rule: 'round-again',
    })
    expect(breaks([ADOPTED, act(1, 'a'), opened('r1'), opened('r2')])).toEqual({
      at: 3,
      rule: 'card-open',
    })
    expect(breaks([ADOPTED, act(1, 'a'), opened('r1', 'z')])).toEqual({
      at: 2,
      rule: 'not-in-batch',
    })
    expect(
      breaks([ADOPTED, act(1, 'a'), opened('r1'), closed('r1', 'superseded'), opened('r2')]),
    ).toBeNull()
    expect(breaks([ADOPTED, act(1, 'a'), CANCELLED, opened('r1')])).toEqual({
      at: 3,
      rule: 'after-cancel',
    })
  })

  it("hold a program's own tool call until its admission card settles", () => {
    const [ask, pass, passed, issue] = tool(1)
    const asking = [ADOPTED, ask!, pass!, passed!, opened('r1', null)]
    expect(breaks([...asking, presented('r1'), issue!])).toEqual({ at: 6, rule: 'card-open' })
    expect(breaks([...asking, presented('r1'), answeredCard('r1'), issue!])).toBeNull()
  })

  // AnsweredNotRepresented: a round answered or closed is not presented or answered again.
  it('are presented, then answered or closed, each at most once', () => {
    const open = [ADOPTED, act(1, 'a'), opened('r1')]
    expect(breaks([...open, answeredCard('r1')])).toEqual({ at: 3, rule: 'not-presented' })
    expect(breaks([...open, presented('r1'), presented('r1')])).toEqual({ at: 4, rule: 'settled' })
    const answered = [...open, presented('r1'), answeredCard('r1')]
    expect(view(answered).cards).toEqual([
      {
        call: 1,
        action: 'a',
        point: 'admission',
        passage: 'passage-r1',
        round: 'r1',
        state: 'answered',
        closing: null,
        cards: [CARD],
      },
    ])
    expect(view([...open, closed('r1', 'superseded')]).cards).toMatchObject([
      { state: 'closed', closing: 'superseded' },
    ])
    for (const again of [presented('r1'), answeredCard('r1'), closed('r1', 'invalidated')])
      expect(breaks([...answered, again])).toEqual({ at: 5, rule: 'settled' })
    expect(breaks([...open, closed('r1', 'refused'), presented('r1')])).toEqual({
      at: 4,
      rule: 'settled',
    })
    expect(breaks([ADOPTED, act(1, 'a'), presented('r9')])).toEqual({ at: 2, rule: 'unknown-card' })
  })

  it('present and answer nothing once cancelled, and close for the cancel only then', () => {
    const open = [ADOPTED, act(1, 'a'), opened('r1')]
    expect(breaks([...open, CANCELLED, presented('r1')])).toEqual({ at: 4, rule: 'after-cancel' })
    expect(breaks([...open, presented('r1'), CANCELLED, answeredCard('r1')])).toEqual({
      at: 5,
      rule: 'after-cancel',
    })
    expect(breaks([...open, closed('r1', 'cancelled')])).toEqual({ at: 3, rule: 'closing-reason' })
    expect(breaks([...open, CANCELLED, closed('r1', 'released')])).toEqual({
      at: 4,
      rule: 'closing-reason',
    })
  })

  it('keep the urgent input that closed a card, and let no other closing name one', () => {
    const released = closed('r1', 'released')
    expect(breaks([ADOPTED, act(1, 'a'), opened('r1'), presented('r1'), released])).toBeNull()
    expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(released)))).toEqual({ ok: released })
    const { control: _, ...bare } = released as Extract<LoopRecordEntry, { why: 'released' }>
    expect(decodeLoopRecordEntry(bare)).toMatchObject({ failure: expect.any(String) })
    expect(decodeLoopRecordEntry({ ...closed('r1', 'superseded'), control: URGENT })).toMatchObject(
      { failure: expect.any(String) },
    )
  })

  it('tell Session what the execution waits on a person for: the cards presented and not settled', () => {
    const read = view([
      ADOPTED,
      act(1, 'a', 'b'),
      opened('r1'),
      opened('r2', 'b'),
      presented('r2'),
      opened('r3', null, 'careful.review'),
      presented('r3'),
    ])
    expect(loopHumanWaits(read)).toEqual([
      {
        call: 1,
        action: 'b',
        point: 'admission',
        passage: 'passage-r2',
        round: 'r2',
        cards: [CARD],
      },
      {
        call: 1,
        action: null,
        point: 'careful.review',
        passage: 'passage-r3',
        round: 'r3',
        cards: [CARD],
      },
    ])
  })
})

// CompactOnce: one preparation compacts at most once.
describe('compaction on a loop execution record', () => {
  const COMPACT = { kind: 'compact', action: action('compact-2') } as const
  const MODEL = (call: number) => ({ kind: 'model', action: action(`model-${call}`) }) as const
  const EVIDENCE: DurableEvidence = {
    owner: 'test',
    record: 'r',
    revision: '1',
    digest: 'sha256:e',
  }
  const ADOPTION = { owner: 'test', name: 'preparation', revision: '1', digest: 'd' }
  const PREPARED: NeededCompaction = {
    kind: 'needs-compaction',
    calledFor: 'budget',
    id: action('model-1'),
    purpose: 'main',
    position: { owner: 'agent', work: 'exec-1', position: 'model-1', purpose: 'main' },
    source: EVIDENCE,
    state: { kind: 'string', value: 'nine tokens' },
    schema: ADOPTION,
    original: { input: EVIDENCE, alterations: [], beforeModelCall: null },
    input: { source: EVIDENCE, schema: ADOPTION, digest: 'sha256:input' },
  }
  const blockedFor = (call: number): LoopRecordEntry => ({
    kind: 'blocked',
    call,
    target: MODEL(call),
    by: NEEDS_COMPACTION,
    reason: 'too long',
  })
  const saved = (call: number): LoopRecordEntry => ({
    kind: 'compaction-needed',
    call,
    preparation: PREPARED,
  })
  const needs = (call: number): LoopRecordEntry[] => [
    asked(call, MODEL(call)),
    blockedFor(call),
    saved(call),
    fed(call),
  ]
  const TASK = {
    task: {
      authority: 'test-compaction',
      task: 'compaction/t1' as CompactionTaskId,
      requestDigest: 'sha256:r',
    },
    consumption: 'compaction/c1' as ConsumptionId,
    consumer: { owner: 'agent', work: 'exec-1', position: 'C1', purpose: 'compaction' },
  }
  const asking = (call: number): LoopRecordEntry => ({ kind: 'compacting', call, task: TASK })
  const adopted = (call: number): LoopRecordEntry => ({
    kind: 'compacted',
    call,
    transition: EVIDENCE,
  })
  const compact = (call: number): LoopRecordEntry[] => [
    asked(call, { kind: 'compact', action: action(`compact-${call}`) }),
    { kind: 'issued', call, target: { kind: 'compact', action: action(`compact-${call}`) } },
  ]

  it('compacts only after the model call that needed it, its preparation saved', () => {
    expect(breaks([ADOPTED, ...model(1), fed(1), ...compact(2)])).toEqual({
      at: 7,
      rule: 'not-compactable',
    })
    const unsaved = [ADOPTED, asked(1, MODEL(1)), blockedFor(1), fed(1)]
    expect(breaks([...unsaved, ...compact(2)])).toEqual({ at: 5, rule: 'not-compactable' })
    expect(breaks([ADOPTED, ...compact(1)])).toEqual({ at: 2, rule: 'not-compactable' })
    expect(breaks([ADOPTED, ...needs(1), ...compact(2)])).toBeNull()
    const refused: LoopRecordEntry = {
      kind: 'blocked',
      call: 2,
      target: COMPACT,
      by: 'preparation',
      reason: 'nothing to compact',
    }
    expect(breaks([ADOPTED, asked(2 - 1, COMPACT), { ...refused, call: 1 }])).toBeNull()
  })

  it('does not compact twice for one preparation, and the request prepared after it needs none', () => {
    const once = [ADOPTED, ...needs(1), ...compact(2), fed(2)]
    expect(breaks([...once, ...compact(3)])).toEqual({ at: 9, rule: 'not-compactable' })
    expect(breaks([...once, ...needs(3)])).toEqual({ at: 9, rule: 'compacted-already' })
    expect(breaks([...once, ...model(3)])).toBeNull()
    expect(loopObligations(view([ADOPTED, ...needs(1), ...compact(2)]))).toEqual([
      { call: 2, kind: 'compact', action: 'compact-2' },
    ])
  })

  it('compacts only for the preparation of the model call right before it, not an earlier one', () => {
    const unsaved = [asked(4, MODEL(4)), blockedFor(4), fed(4)]
    const earlier = [ADOPTED, ...needs(1), ...compact(2), asking(2), adopted(2), fed(2)]
    expect(breaks([...earlier, ...model(3), fed(3), ...unsaved, ...compact(5)])).toEqual({
      at: 19,
      rule: 'not-compactable',
    })
  })

  it('saves a preparation only for a model call blocked because it needs compaction, once', () => {
    expect(breaks([ADOPTED, ...model(1), saved(1)])).toEqual({ at: 5, rule: 'not-compactable' })
    expect(breaks([ADOPTED, asked(1, MODEL(1)), blockedFor(1), saved(1), saved(1)])).toEqual({
      at: 4,
      rule: 'compacted-already',
    })
  })

  it('records the transition the history adopted on the compact call, once', () => {
    const compacting = [ADOPTED, ...needs(1), ...compact(2), asking(2)]
    expect(view([...compacting, adopted(2), fed(2)]).compactions).toEqual([
      { call: 1, preparation: PREPARED, compact: 2, task: TASK, transition: EVIDENCE },
    ])
    expect(breaks([...compacting, adopted(2), adopted(2)])).toEqual({
      at: 9,
      rule: 'compacted-already',
    })
    expect(breaks([ADOPTED, ...needs(1), ...compact(2), adopted(2)])).toEqual({
      at: 7,
      rule: 'not-compacting',
    })
    expect(breaks([...compacting, asking(2)])).toEqual({ at: 8, rule: 'compacted-already' })
    expect(breaks([ADOPTED, ...needs(1), asking(2)])).toEqual({ at: 5, rule: 'not-compacting' })
  })

  it('lets the request resumed after a compaction carry the before_model_call pass its preparation went through', () => {
    const passedBefore = {
      ...PREPARED,
      original: { ...PREPARED.original, beforeModelCall: ['passage-1' as PassageId] },
    }
    const resumed = (preparation: NeededCompaction): LoopRecordEntry[] => [
      ADOPTED,
      asked(1, MODEL(1)),
      blockedFor(1),
      { kind: 'compaction-needed', call: 1, preparation },
      fed(1),
      ...compact(2),
      asking(2),
      adopted(2),
      fed(2),
      asked(3, MODEL(3)),
      { kind: 'issued', call: 3, target: MODEL(3) },
    ]
    expect(breaks(resumed(passedBefore))).toBeNull()
    expect(breaks(resumed(PREPARED))).toEqual({ at: 11, rule: 'not-passed' })
  })

  it('takes a failure as the answer of a model or compact call only', () => {
    const failed = (call: number): LoopRecordEntry => ({
      kind: 'fed',
      call,
      answer: {
        kind: 'failed',
        consumption: null,
        cause: { kind: 'cannot-fit', reason: 'fixed' },
        diagnostic: 'cannot fit',
      },
    })
    expect(breaks([ADOPTED, asked(1, MODEL(1)), blockedFor(1), failed(1)])).toBeNull()
    expect(breaks([ADOPTED, ...needs(1), ...compact(2), failed(2)])).toBeNull()
    expect(breaks([ADOPTED, ...tool(1), failed(1)])).toEqual({ at: 5, rule: 'answer-shape' })
  })

  it('takes a handoff as the answer of a compact call only, and reads it back as written', () => {
    const handed = (call: number): LoopRecordEntry => ({
      kind: 'fed',
      call,
      answer: {
        kind: 'handed-off',
        consumption: 'compaction/c1' as ConsumptionId,
        diagnostic: 'hot-state-saturation(D=0.244,k=14)',
      },
    })
    expect(breaks([ADOPTED, ...needs(1), ...compact(2), handed(2)])).toBeNull()
    expect(breaks([ADOPTED, asked(1, MODEL(1)), blockedFor(1), handed(1)])).toEqual({
      at: 3,
      rule: 'answer-shape',
    })
    expect(breaks([ADOPTED, ...tool(1), handed(1)])).toEqual({ at: 5, rule: 'answer-shape' })
    const entry = handed(2)
    expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(entry)))).toEqual({ ok: entry })
    for (const answer of [
      { kind: 'handed-off', consumption: 'compaction/c1' },
      { kind: 'handed-off', consumption: 'compaction/c1', diagnostic: 7 },
      { kind: 'handed-off', consumption: 12, diagnostic: 'x' },
      { kind: 'handed-off', consumption: 'compaction/c1', diagnostic: 'x', extra: true },
    ])
      expect(decodeLoopRecordEntry({ kind: 'fed', call: 2, answer })).toHaveProperty('failure')
  })

  it('reads back the saved preparation, the adopted transition and a failure as written', () => {
    const entries: LoopRecordEntry[] = [
      saved(1),
      asking(2),
      adopted(2),
      {
        kind: 'fed',
        call: 2,
        answer: {
          kind: 'failed',
          consumption: null,
          cause: { kind: 'cannot-fit', reason: 'after-compaction' },
          diagnostic: 'cannot fit',
        },
      },
      {
        kind: 'fed',
        call: 3,
        answer: {
          kind: 'failed',
          consumption: 'c-3' as ConsumptionId,
          cause: {
            kind: 'no-reply',
            call: 'mcall_3' as ModelCallId,
            fault: FAULT,
          },
          diagnostic: 'unavailable',
        },
      },
      {
        kind: 'fed',
        call: 4,
        answer: {
          kind: 'failed',
          consumption: null,
          cause: { kind: 'no-reply', call: 'mcall_4' as ModelCallId, fault: null },
          diagnostic: 'cut off',
        },
      },
      {
        kind: 'fed',
        call: 5,
        answer: {
          kind: 'failed',
          consumption: null,
          cause: { kind: 'cannot-fit', reason: 'protected-floor' },
          diagnostic: 'the floor alone is too large',
        },
      },
      {
        kind: 'fed',
        call: 6,
        answer: {
          kind: 'failed',
          consumption: null,
          cause: { kind: 'compaction-failed', reason: 'invalid-output' },
          diagnostic: 'rejected',
        },
      },
      {
        kind: 'finished',
        standing: NO_STANDING,
        outcome: {
          kind: 'fail',
          failure: {
            kind: 'guard',
            limit: 'calls',
            diagnostic: 'call 200: the execution reached its limit of 200 calls',
            at: FAILURE.at,
            cause: FAILURE.cause,
          },
        },
      },
    ]
    for (const entry of entries)
      expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(entry)))).toEqual({ ok: entry })
    const told = (cause: unknown) =>
      decodeLoopRecordEntry({
        kind: 'fed',
        call: 3,
        answer: { kind: 'failed', consumption: null, cause, diagnostic: 'x' },
      })
    for (const cause of [
      'unavailable',
      { kind: 'no-reply', call: 'mcall_3', fault: { ...FAULT, cause: 'no-such-cause' } },
      { kind: 'no-reply', call: 'mcall_3', fault: null, truncated: true },
      { kind: 'cannot-fit', reason: 'too-big' },
      { kind: 'compaction-failed' },
      { kind: 'compaction-failed', reason: 'it broke' },
    ])
      expect(told(cause)).toHaveProperty('failure')
    expect(
      decodeLoopRecordEntry({ ...saved(1), preparation: { ...PREPARED, kind: 'ready' } }),
    ).toMatchObject({ failure: expect.any(String) })
  })
})

describe('nested actions on a loop execution record', () => {
  const NESTED = action('a/nested/1')
  const nestedAsked = (parent = 'a', ordinal = 1): LoopRecordEntry => ({
    kind: 'nested-asked',
    call: 1,
    parent: action(parent),
    ordinal,
    request: { name: 'read_file', arguments: '{}' },
  })
  const nestedJudged = (verdict: LoopVerdict, ordinal = 1): LoopRecordEntry => ({
    kind: 'nested-judged',
    call: 1,
    parent: action('a'),
    ordinal,
    verdict,
  })
  const ALLOW: LoopVerdict = {
    kind: 'allowed',
    concurrent: false,
    request: null,
    admission: ADMITTED,
  }
  const DENY: LoopVerdict = {
    kind: 'denied',
    by: 'admission',
    reason: 'no',
    category: 'rule',
    admission: null,
  }
  const out = [ADOPTED, act(1, 'a'), ...beforeAct(1, 'a'), allowed(1, 'a'), sent(1, 'a')]
  const nestedPass = [
    agentPass(1, 'before_action', [], 'a/nested/1'),
    agentPassed(1, 'before_action', 'go', 'a/nested/1'),
  ]

  // AG-31: one conclusion a position, kept after its request; AG-32: only under an action still out.
  it('keep a position asked under an action still out, and its one conclusion', () => {
    const judged = view([...out, nestedAsked(), ...nestedPass, nestedJudged(ALLOW)])
    expect(judged.nested).toEqual([
      { call: 1, parent: 'a', ordinal: 1, action: NESTED, verdict: ALLOW },
    ])
    expect(
      breaks([...out, nestedAsked(), ...nestedPass, nestedJudged(ALLOW), nestedJudged(DENY)]),
    ).toEqual({
      at: 10,
      rule: 'judged-again',
    })
    expect(breaks([...out, nestedAsked(), nestedAsked()])).toEqual({ at: 7, rule: 'nested-again' })
    expect(breaks([...out, nestedJudged(DENY)])).toEqual({ at: 6, rule: 'not-asked' })
  })

  it('refuse a position under an action not out, and allow none without its pass or after a cancel', () => {
    const notSent = [ADOPTED, act(1, 'a'), ...beforeAct(1, 'a'), allowed(1, 'a')]
    expect(breaks([...notSent, nestedAsked()])).toEqual({ at: 5, rule: 'parent-settled' })
    expect(breaks([...out, slot(1, 'a'), nestedAsked()])).toMatchObject({
      rule: expect.any(String),
    })
    expect(breaks([...out, nestedAsked('b')])).toEqual({ at: 6, rule: 'not-in-batch' })
    expect(breaks([...out, nestedAsked(), nestedJudged(ALLOW)])).toEqual({
      at: 7,
      rule: 'not-passed',
    })
    expect(breaks([...out, nestedAsked(), ...nestedPass, CANCELLED, nestedJudged(ALLOW)])).toEqual({
      at: 10,
      rule: 'after-cancel',
    })
    expect(breaks([...out, nestedAsked(), CANCELLED, nestedJudged(DENY)])).toBeNull()
  })

  it('let a nested action have its pass and admission card, as an action of the batch does', () => {
    const card: LoopRecordEntry = {
      kind: 'card-opened',
      call: 1,
      action: NESTED,
      point: 'admission',
      passage: 'passage-n' as PassageId,
      round: roundOf('rn'),
      request: { ask: 'rn' },
    }
    expect(breaks([...out, nestedAsked(), ...nestedPass, card])).toBeNull()
    expect(breaks([...out, nestedAsked(), ...nestedPass, card, nestedJudged(DENY)])).toEqual({
      at: 10,
      rule: 'card-open',
    })
    expect(breaks([...out, ...nestedPass])).toEqual({ at: 6, rule: 'not-in-batch' })
    for (const entry of [nestedAsked(), nestedJudged(DENY)])
      expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(entry)))).toEqual({ ok: entry })
  })
})

describe('a voided model intent on a loop execution record', () => {
  const voided = (
    call: number,
    cause: 'not-accepted' | 'lost',
    again: ActionId | null = null,
  ): Extract<LoopRecordEntry, { kind: 'voided' }> => ({
    kind: 'voided',
    call,
    action: action(`model-${call}`),
    cause,
    again,
    basis: { owner: 'model', record: `answer-${call}`, revision: '1', digest: 'sha256:a' },
  })
  const target = { kind: 'model', action: action('model-1') } as const
  const next = { kind: 'model', action: action('model-1-a1') } as const

  it('sends again what the Model took no call of: the call is asked again under its next action, its pass kept', () => {
    const sent = voided(1, 'not-accepted', next.action)
    const again = view([ADOPTED, ...model(1), sent])
    expect(again.calls[0]).toMatchObject({ kind: 'asked', fed: false, target: next })
    expect(again.voided).toEqual([{ call: 1, action: action('model-1'), cause: 'not-accepted' }])
    const reissued = view([ADOPTED, ...model(1), sent, { kind: 'issued', call: 1, target: next }])
    expect(reissued.calls[0]).toMatchObject({ kind: 'issued', target: next })
    expect(loopObligations(reissued)).toEqual([
      { call: 1, kind: 'model', action: action('model-1-a1') },
    ])
    expect(breaks([ADOPTED, ...model(1), sent, model(1).at(-1)!])).toMatchObject({
      rule: 'not-asked',
    })
  })

  it('feeds next a void with no next attempt, as when a closing execution answers a call not taken', () => {
    const closing = view([ADOPTED, ...model(1), voided(1, 'not-accepted'), fed(1)])
    expect(closing.calls[0]).toMatchObject({ kind: 'issued', fed: true, target })
  })

  it('ends a lost call with its answer: the void is written before the answer it goes with', () => {
    const lost = view([ADOPTED, ...model(1), voided(1, 'lost'), fed(1)])
    expect(lost.calls[0]).toMatchObject({ kind: 'issued', fed: true })
    expect(lost.voided).toEqual([{ call: 1, action: action('model-1'), cause: 'lost' }])
  })

  it('voids only a model call sent and not answered, under the action it was sent with', () => {
    expect(breaks([ADOPTED, ...tool(1), voided(1, 'lost')])).toEqual({
      at: 5,
      rule: 'not-voidable',
    })
    expect(breaks([ADOPTED, asked(1, target), voided(1, 'lost')])).toEqual({
      at: 2,
      rule: 'not-voidable',
    })
    expect(breaks([ADOPTED, ...model(1), fed(1), voided(1, 'lost')])).toEqual({
      at: 6,
      rule: 'not-voidable',
    })
    expect(
      breaks([ADOPTED, ...model(1), { ...voided(1, 'lost'), action: action('model-9') }]),
    ).toEqual({
      at: 5,
      rule: 'not-voidable',
    })
  })

  it('voids a tool call or an action Tool refused for good, in the commit that answers it', () => {
    const toolVoid = (
      call: number,
      name: string,
      cause: 'not-accepted' | 'lost' = 'not-accepted',
    ) => ({ ...voided(call, cause), action: action(name) }) as const
    const program = view([ADOPTED, ...tool(1), toolVoid(1, 'tool-1'), fed(1)])
    expect(program.voided).toEqual([{ call: 1, action: action('tool-1'), cause: 'not-accepted' }])
    const batch = [ADOPTED, act(1, 'a'), ...beforeAct(1, 'a'), allowed(1, 'a'), sent(1, 'a')]
    expect(view([...batch, toolVoid(1, 'a')]).voided).toEqual([
      { call: 1, action: action('a'), cause: 'not-accepted' },
    ])
    expect(breaks([...batch, toolVoid(1, 'a', 'lost')])).toMatchObject({ rule: 'not-voidable' })
    expect(breaks([...batch, { ...toolVoid(1, 'a'), again: action('a-a1') }])).toMatchObject({
      rule: 'not-voidable',
    })
    const refused = slot(1, 'a', { kind: 'refused', reason: 'no such tool' })
    expect(breaks([...batch, refused, toolVoid(1, 'a')])).toMatchObject({ rule: 'not-voidable' })
  })

  it('sends again only what the Model took no call of, and under another action', () => {
    expect(breaks([ADOPTED, ...model(1), voided(1, 'lost', next.action)])).toEqual({
      at: 5,
      rule: 'not-voidable',
    })
    expect(breaks([ADOPTED, ...model(1), voided(1, 'not-accepted', target.action)])).toEqual({
      at: 5,
      rule: 'not-voidable',
    })
  })

  it('reads back a void and a refusal of the Model as written', () => {
    const refused: LoopRecordEntry = {
      kind: 'fed',
      call: 1,
      answer: {
        kind: 'failed',
        consumption: null,
        cause: { kind: 'model-refused', failure: 'unsupported' },
        diagnostic: 'the model refused the call',
      },
    }
    const written = [voided(1, 'not-accepted', next.action), voided(2, 'lost'), refused]
    for (const entry of written)
      expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(entry)))).toEqual({ ok: entry })
    expect(decodeLoopRecordEntry({ ...voided(1, 'lost'), cause: 'gone' })).toHaveProperty('failure')
    const { again: _again, ...unnamed } = voided(1, 'lost')
    expect(decodeLoopRecordEntry(unnamed)).toHaveProperty('failure')
  })
})
