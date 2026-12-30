import { NO_STANDING } from '@omne-harness/agent-contract/testing'
import { describe, expect, it } from 'vitest'
import {
  awaitsOutcome,
  decodeLoopRecordEntry,
  foldLoopRecord,
  loopObligations,
  memberActAction,
  memberActPlace,
  type ActionId,
  type AgentOperationId,
  type ConsumptionId,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'

const END = 1
const named = (member = 0, ordinal = 0, call = END): ActionId => {
  const action = memberActAction({ call, member, ordinal })
  if ('failure' in action) throw new Error('no action')
  return action.ok
}
const ACT = named()
const pass = (point: 'before_terminal' | 'before_action' | 'after_action', chain: string[] = []) =>
  ({
    kind: 'agent-pass',
    call: END,
    point,
    action: point === 'before_terminal' ? null : ACT,
    chain,
  }) as const
const passed = (point: 'before_terminal' | 'before_action' | 'after_action') =>
  ({
    kind: 'agent-passed',
    call: END,
    point,
    action: point === 'before_terminal' ? null : ACT,
    outcome: 'go',
    effect: null,
  }) as const
const member = (index = 0): LoopRecordEntry => ({
  kind: 'agent-member',
  call: END,
  point: 'before_terminal',
  action: null,
  index,
  conclusion: null,
})
const asks = (action = ACT, use: 'run' | 'judge' = 'run'): LoopRecordEntry => ({
  kind: 'member-asked',
  call: END,
  action,
  use,
  request: { tool: 'Shell', arguments: { command: 'execute' } },
})
const ADMITTED = {
  evidence: { owner: 'agent', record: 'yes', revision: '1', digest: 'sha256:yes' },
  notice: null,
}
const judged = (kind: 'allowed' | 'denied'): LoopRecordEntry => ({
  kind: 'judged',
  call: END,
  action: ACT,
  verdict:
    kind === 'allowed'
      ? { kind, concurrent: false, request: null, admission: ADMITTED }
      : { kind, by: 'admission', reason: 'no', category: null, admission: null },
})
const sent: LoopRecordEntry = { kind: 'sent', call: END, action: ACT }
const stopping: LoopRecordEntry = { kind: 'stopping', call: END, action: ACT }
const received: LoopRecordEntry = {
  kind: 'slot',
  call: END,
  action: ACT,
  slot: { kind: 'received', consumption: 'c-1' as ConsumptionId },
}
const vetoed: LoopRecordEntry = {
  kind: 'fed',
  call: END,
  answer: { kind: 'inline', value: { veto: 'the session holds input not taken' } },
}
const OPENED: readonly LoopRecordEntry[] = [
  {
    kind: 'adopted',
    adoption: { name: 'careful', version: 'sha256:v1', attendance: 'attended', closing: 'custody' },
  },
  { kind: 'issued', call: END, target: { kind: 'finish', outcome: { kind: 'complete' } } },
  pass('before_terminal', ['first', 'second']),
]
const JUDGED = [...OPENED, asks(), pass('before_action'), passed('before_action')]
const OUT = [...JUDGED, judged('allowed'), sent]
const BACK = [...OUT, pass('after_action'), passed('after_action'), received]

const ruleOf = (entries: readonly LoopRecordEntry[]) => {
  const folded = foldLoopRecord(entries)
  return 'ok' in folded ? null : folded.failure.rule
}
const viewOf = (entries: readonly LoopRecordEntry[]) => {
  const folded = foldLoopRecord(entries)
  if ('failure' in folded) throw new Error(folded.failure.rule)
  return folded.ok
}

describe('what a member of the end has done for it, on a loop execution record', () => {
  it('is asked for, judged, sent and answered before the member concludes, and then the end can come', () => {
    const finished: LoopRecordEntry = {
      kind: 'finished',
      outcome: { kind: 'complete' },
      standing: NO_STANDING,
    }
    expect(ruleOf([...BACK, member(0), member(1), passed('before_terminal'), finished])).toBeNull()
    expect(loopObligations(viewOf(OUT))).toEqual([{ call: END, kind: 'act', action: ACT }])
    expect(loopObligations(viewOf(BACK))).toEqual([])
  })

  it.each([
    ['before it was judged', [...OPENED, asks()]],
    ['while it is out', OUT],
  ])('holds the conclusion of the member %s', (_when, entries) => {
    expect(ruleOf([...entries, member()])).toBe('member-waits')
  })

  // An extension at a point of the action concludes while the action is still open: the action waits for the point, not
  // the other way round.
  it('lets the extensions at the points of the action itself conclude', () => {
    const own = (point: 'before_action' | 'after_action', index = 0): LoopRecordEntry => ({
      ...(member(index) as Extract<LoopRecordEntry, { kind: 'agent-member' }>),
      point,
      action: ACT,
    })
    const released = [
      ...OPENED,
      asks(),
      pass('before_action', ['guard']),
      own('before_action'),
      passed('before_action'),
      judged('allowed'),
      sent,
    ]
    expect(ruleOf(released)).toBeNull()
    const viewed = [
      ...released,
      pass('after_action', ['view', 'log']),
      own('after_action'),
      own('after_action', 1),
      passed('after_action'),
      received,
    ]
    expect(ruleOf(viewed)).toBeNull()
    expect(ruleOf([...viewed.slice(0, -1), member()])).toBe('member-waits')
    expect(ruleOf([...viewed, member(0), member(1), passed('before_terminal')])).toBeNull()
  })

  it('goes on once it was denied, or only judged where no more was asked for', () => {
    const denied: LoopRecordEntry = {
      kind: 'slot',
      call: END,
      action: ACT,
      slot: { kind: 'denied' },
    }
    expect(ruleOf([...JUDGED, judged('denied'), denied, member()])).toBeNull()
    const onlyJudged = [
      ...OPENED,
      asks(ACT, 'judge'),
      pass('before_action'),
      passed('before_action'),
      judged('allowed'),
    ]
    expect(ruleOf([...onlyJudged, member()])).toBeNull()
    expect(ruleOf([...onlyJudged, sent])).toBe('not-allowed')
  })

  it.each([
    ['a member that is not the one the pass is at', [asks(named(1))], 'member-out-of-order'],
    ['a member that is done', [member(), asks()], 'member-out-of-order'],
    ['one ahead of its turn', [asks(named(0, 1))], 'out-of-order'],
    ['the same one again', [asks(), asks()], 'out-of-order'],
    ['another call', [asks(named(0, 0, 2))], 'not-a-pass'],
    ['an action of another kind', [asks('loop-call-1' as ActionId)], 'not-a-pass'],
  ])('is not asked for by %s', (_who, entries, rule) => {
    expect(ruleOf([...OPENED, ...entries])).toBe(rule)
  })

  it('is asked for only while the pass is open and nothing was cancelled', () => {
    const cancelled: LoopRecordEntry = { kind: 'cancelled', control: 'c' as AgentOperationId }
    expect(ruleOf(OPENED.slice(0, 2).concat(asks()))).toBe('not-a-pass')
    expect(ruleOf([...OPENED, cancelled, asks()])).toBe('after-cancel')
    const over = [...OPENED, member(0), member(1), passed('before_terminal')]
    expect(ruleOf([...over, asks(named(2))])).toBe('settled')
  })

  it('is taken back for a reason on record, and the end is not vetoed while it is out', () => {
    expect(ruleOf([...OUT, vetoed])).toBe('unanswered')
    expect(ruleOf([...OUT, stopping, stopping])).toBe('stopping-again')
    expect(viewOf([...OUT, stopping]).stopping).toEqual([ACT])
    const back = [...OUT, stopping, ...BACK.slice(OUT.length)]
    expect(ruleOf([...back, vetoed])).toBeNull()
  })

  it('reads back as written, and only as one of the two uses', () => {
    for (const entry of [asks(), asks(ACT, 'judge'), sent, { ...sent, untilMs: 5 }])
      expect(decodeLoopRecordEntry(JSON.parse(JSON.stringify(entry)))).toEqual({ ok: entry })
    expect(decodeLoopRecordEntry({ ...asks(), use: 'try' })).toHaveProperty('failure')
    expect(decodeLoopRecordEntry({ ...sent, untilMs: 'soon' })).toHaveProperty('failure')
    expect(viewOf([...JUDGED, judged('allowed'), { ...sent, untilMs: 5 }]).acts).toMatchObject([
      { untilMs: 5 },
    ])
    const { request: _request, ...without } = asks() as Extract<
      LoopRecordEntry,
      { kind: 'member-asked' }
    >
    expect(decodeLoopRecordEntry(without)).toHaveProperty('failure')
  })
})

it('its action tells the call, the member and the place, and its outcome is waited for where it is', () => {
  expect(ACT).toBe('loop-member-1-0-0')
  expect(memberActPlace(named(3, 12, 7))).toEqual({ call: 7, member: 3, ordinal: 12 })
  expect(awaitsOutcome(ACT)).toBe(true)
  for (const other of [
    'loop-call-1',
    'loop-member-0-0-0',
    'loop-member-1-0',
    'loop-member-1-0-0/x',
  ])
    expect([other, memberActPlace(other)]).toEqual([other, null])
  expect(memberActAction({ call: -1, member: 0, ordinal: 0 })).toHaveProperty('failure')
})
