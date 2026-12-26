import { describe, expect, it } from 'vitest'
import type { CompactionTaskId, ConsumptionId, ActionId } from '@omne-harness/agent-contract'
import {
  DONE,
  driveOver,
  inline,
  taken,
  target,
  type DriveWorld,
  type Entries,
} from './drive-support.ts'
import { observed } from './extension-support.ts'
import { adoption, evidence, execution, operation } from './journal-support.ts'

const NEEDS = 'needs-compaction'
const PREPARED = {
  kind: NEEDS,
  calledFor: 'budget',
  id: 'loop-call-2' as ActionId,
  purpose: 'main',
  position: { owner: 'agent', work: execution(), position: 'I3', purpose: 'main' },
  source: evidence('preparation'),
  state: { kind: 'string', value: 'too long' },
  schema: adoption('preparation'),
  original: { input: evidence('input'), alterations: [], beforeModelCall: null },
  input: { source: evidence('input'), schema: adoption('input'), digest: 'sha256:input' },
} as const
const CONSUMPTION = 'compaction/c1' as ConsumptionId
const TASK = {
  task: { authority: 'compaction', task: 'compaction/t1' as CompactionTaskId, requestDigest: 'd' },
  consumption: CONSUMPTION,
  consumer: { owner: 'agent', work: execution(), position: 'C1', purpose: 'compaction' },
} as const

const HANDED_OFF: Entries = [
  ...taken('continue'),
  { kind: 'asked', call: 2, target: target('model', 2), request: null },
  { kind: 'blocked', call: 2, target: target('model', 2), by: NEEDS, reason: 'too long' },
  { kind: 'compaction-needed', call: 2, preparation: PREPARED },
  inline(2, { ok: false, blocked: NEEDS, text: 'too long' }),
  { kind: 'pass-opened', call: 3, point: 'default.before_compaction', object: {}, chain: [] },
  inline(3, { ok: true }),
  { kind: 'asked', call: 4, target: target('compact', 4), request: null },
  { kind: 'issued', call: 4, target: target('compact', 4) },
  { kind: 'compacting', call: 4, task: TASK },
  {
    kind: 'fed',
    call: 4,
    answer: { kind: 'handed-off', consumption: CONSUMPTION, diagnostic: 'saturated' },
  },
]
const CANCEL = {
  operation: operation('cancel-1'),
  command: { kind: 'cancel' },
  stages: {
    'intent-established': { state: 'reached' },
    'qualification-revoked': { state: 'reached' },
  },
}

async function driven(world: DriveWorld) {
  const { run, seen } = driveOver(world)
  expect(await run()).toBeNull()
  return seen()
}

describe('the end of a run whose compaction advised a handoff', () => {
  it('asks no member before the end whether the work is done, and ends complete; the members after the end observe it', async () => {
    const { asked, ends, vetoes } = await driven({ before: HANDED_OFF })
    expect(ends).toEqual([{ kind: 'complete' }])
    expect(asked).toEqual(['observer'])
    expect(vetoes).toEqual([])
  })

  it('is not held by a member before the end that has no conclusion', async () => {
    const recovery = evidence('recovery')
    const member = () =>
      ({ kind: 'invocationUnresolved', start: { kind: 'unknown' }, recovery }) as never
    const { asked, ends } = await driven({ before: HANDED_OFF, member })
    expect(ends).toEqual([{ kind: 'complete' }])
    expect(asked).toEqual(['observer'])
  })

  it('leaves the input the session still holds to the session, and ends', async () => {
    const { ends, vetoes } = await driven({ before: HANDED_OFF, waiting: ['input-2'] })
    expect(ends).toEqual([{ kind: 'complete' }])
    expect(vetoes).toEqual([])
  })
})

describe('the ends beside it', () => {
  it('an ordinary complete is asked before the end, and its veto is fed back in place of an end', async () => {
    const { asked, ends, vetoes } = await driven({ before: DONE })
    expect(asked).toEqual(['is-it-done'])
    expect(vetoes).toEqual([{ veto: 'the work is not done' }])
    expect(ends).toEqual([])
  })

  it('an ordinary complete no member vetoes ends complete after both points', async () => {
    const { asked, ends } = await driven({ before: DONE, member: () => observed })
    expect(asked).toEqual(['is-it-done', 'observer'])
    expect(ends).toEqual([{ kind: 'complete' }])
  })

  it('a cancel asks no member before the end, handed off or not', async () => {
    for (const before of [DONE, HANDED_OFF]) {
      const { asked, ends } = await driven({ before, controls: [CANCEL] })
      expect(asked).not.toContain('is-it-done')
      expect(ends).toEqual([{ kind: 'cancelled' }])
    }
  })
})
