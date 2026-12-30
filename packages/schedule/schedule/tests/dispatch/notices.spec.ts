import {
  ScheduleInstantSchema,
  type ScheduleNotice,
  type ScheduleNoticeAnswer,
  type ScheduleNoticeSink,
  type ScheduleNoticeStanding,
  type ScheduleNoticeState,
} from '@omne-harness/schedule-contract'
import { describe, expect, it } from 'vitest'
import { createDispatcher } from '../../src/dispatch/dispatcher.ts'
import type { JobFacts, JobState } from '../../src/dispatch/job.ts'
import {
  advanceNotice,
  handNotice,
  noticesOf,
  type DispatchNotice,
  type NoticeFacts,
} from '../../src/dispatch/notices.ts'
import type { DispatchCommand } from '../../src/dispatch/types.ts'

const owner = { kind: 'tenant', tenantId: 't', ownerId: 'o' } as const
const at = ScheduleInstantSchema.parse('2026-12-01T00:00:00.000Z')
const job = (state: JobState, change: Partial<JobFacts> = {}): JobFacts => ({
  state,
  stopState: 'none',
  executionRef: null,
  outcome: null,
  reason: null,
  ...change,
})
const ended = (outcome: 'succeeded' | 'failed' | 'cancelled') =>
  job('concluded', { outcome, reason: outcome })

describe('the events one step of a Job makes happen', () => {
  it('names every progression of the Job table', () => {
    const steps: [JobFacts, JobFacts][] = [
      [job('waiting'), job('accepted')],
      [job('accepted'), job('startPending')],
      [job('startPending'), job('running', { executionRef: 'x' })],
      [job('blocked'), job('running', { executionRef: 'x' })],
      [job('accepted'), job('blocked', { reason: 'busy' })],
      [job('startPending'), job('blocked', { reason: 'busy' })],
      [job('blocked'), job('blocked', { reason: 'again' })],
      [job('running'), ended('succeeded')],
      [job('running'), ended('failed')],
      [job('waiting'), ended('cancelled')],
      [job('running'), job('running', { stopState: 'requested' })],
      [ended('failed'), ended('failed')],
    ]
    expect(steps.map(([before, after]) => noticesOf(before, after))).toEqual([
      [],
      [],
      ['started'],
      ['started'],
      ['blocked'],
      ['blocked'],
      [],
      ['succeeded'],
      ['failed'],
      ['cancelled'],
      [],
      [],
    ])
  })
})

const facts = (state: ScheduleNoticeState, change: Partial<NoticeFacts> = {}): NoticeFacts => ({
  state,
  ref: null,
  refusal: null,
  ...change,
})

describe('the table of one notice', () => {
  const signals: (ScheduleNoticeAnswer | ScheduleNoticeStanding)[] = [
    { kind: 'taken', ref: 'n1' },
    { kind: 'refused', reason: 'muted' },
    { kind: 'unavailable' },
    { kind: 'unknown' },
    { kind: 'absent' },
  ]
  const same = { kind: 'same' }
  const handed = { kind: 'move', next: facts('handed', { ref: 'n1' }) }
  const refused = { kind: 'move', next: facts('refused', { refusal: 'muted' }) }

  it('answers every state for every signal', () => {
    const states: ScheduleNoticeState[] = ['pending', 'unknown', 'handed', 'refused']
    const table = states.map(state => signals.map(signal => advanceNotice(facts(state), signal)))
    expect(table).toEqual([
      [handed, refused, same, { kind: 'move', next: facts('unknown') }, same],
      [handed, refused, same, same, { kind: 'move', next: facts('pending') }],
      [same, same, same, same, same],
      [same, same, same, same, same],
    ])
  })
})

const notice: ScheduleNotice = {
  owner,
  jobId: 'job-1' as never,
  scheduleId: null,
  label: null,
  event: 'succeeded',
  at,
  reason: null,
  content: null,
  session: null,
}
const item = (state: ScheduleNoticeState): DispatchNotice => ({ notice, facts: facts(state) })

function sink(answer: () => Promise<ScheduleNoticeAnswer | ScheduleNoticeStanding>) {
  const calls: string[] = []
  const value: ScheduleNoticeSink = {
    hand: async given => (calls.push(`hand:${given.event}`), answer() as never),
    query: async given => (calls.push(`query:${given.event}`), answer() as never),
  }
  return { value, calls }
}

function ports(given: ScheduleNoticeSink | undefined, committed = true) {
  const commits: DispatchCommand[] = []
  return {
    commits,
    value: {
      owner,
      notices: () => given,
      commit: async (command: DispatchCommand) => (commits.push(command), committed),
    },
  }
}
const command = (from: NoticeFacts, next: NoticeFacts): DispatchCommand => ({
  kind: 'notice',
  owner,
  jobId: notice.jobId,
  event: 'succeeded',
  from,
  next,
  at,
})

describe('handing one event over', () => {
  it('does nothing while no one tells people: the event waits', async () => {
    const p = ports(undefined)
    expect(await handNotice(p.value, item('pending'), at)).toBe(0)
    expect(p.commits).toEqual([])
  })

  it('does nothing where the deployment gives no way to tell people at all', async () => {
    const p = ports(undefined)
    expect(await handNotice({ ...p.value, notices: undefined }, item('pending'), at)).toBe(0)
    expect(p.commits).toEqual([])
  })

  it('never asks about an event that was handed or refused for good', async () => {
    const s = sink(async () => ({ kind: 'taken', ref: 'again' }))
    const p = ports(s.value)
    expect([
      await handNotice(p.value, item('handed'), at),
      await handNotice(p.value, item('refused'), at),
    ]).toEqual([0, 0])
    expect([s.calls, p.commits]).toEqual([[], []])
  })

  it('hands a pending event and records that it was taken', async () => {
    const s = sink(async () => ({ kind: 'taken', ref: 'n1' }))
    const p = ports(s.value)
    expect(await handNotice(p.value, item('pending'), at)).toBe(1)
    expect(s.calls).toEqual(['hand:succeeded'])
    expect(p.commits).toEqual([command(facts('pending'), facts('handed', { ref: 'n1' }))])
  })

  it('records an unknown answer, and the next time asks before handing again', async () => {
    const first = sink(async () => ({ kind: 'unknown' }))
    const p = ports(first.value)
    expect(await handNotice(p.value, item('pending'), at)).toBe(1)
    const second = sink(async () => ({ kind: 'taken', ref: 'n1' }))
    const q = ports(second.value)
    expect(await handNotice(q.value, item('unknown'), at)).toBe(1)
    expect([...first.calls, ...second.calls]).toEqual(['hand:succeeded', 'query:succeeded'])
    expect([...p.commits, ...q.commits]).toEqual([
      command(facts('pending'), facts('unknown')),
      command(facts('unknown'), facts('handed', { ref: 'n1' })),
    ])
  })

  it('puts an unknown event back to pending when the notice is absent', async () => {
    const s = sink(async () => ({ kind: 'absent' }))
    const p = ports(s.value)
    expect(await handNotice(p.value, item('unknown'), at)).toBe(1)
    expect(s.calls).toEqual(['query:succeeded'])
    expect(p.commits).toEqual([command(facts('unknown'), facts('pending'))])
  })

  it('records a refusal with its reason', async () => {
    const s = sink(async () => ({ kind: 'refused', reason: 'muted' }))
    const p = ports(s.value)
    expect(await handNotice(p.value, item('pending'), at)).toBe(1)
    expect(p.commits).toEqual([command(facts('pending'), facts('refused', { refusal: 'muted' }))])
  })

  it('takes a throwing sink as unknown', async () => {
    const s = sink(async () => {
      throw new Error('lost')
    })
    const p = ports(s.value)
    expect(await handNotice(p.value, item('pending'), at)).toBe(1)
    expect(p.commits).toEqual([command(facts('pending'), facts('unknown'))])
  })

  it('commits nothing when the answer changes nothing', async () => {
    const s = sink(async () => ({ kind: 'unavailable' }))
    const p = ports(s.value)
    expect(await handNotice(p.value, item('pending'), at)).toBe(0)
    expect(p.commits).toEqual([])
  })

  it('answers 0 when the commit does not land', async () => {
    const s = sink(async () => ({ kind: 'taken', ref: 'n1' }))
    const p = ports(s.value, false)
    expect(await handNotice(p.value, item('pending'), at)).toBe(0)
    expect(p.commits).toEqual([command(facts('pending'), facts('handed', { ref: 'n1' }))])
  })
})

describe('a round of the dispatcher', () => {
  const concluding = {
    jobId: notice.jobId,
    scheduleId: null,
    slotAt: null,
    acceptedAt: at,
    work: null,
    facts: job('waiting'),
    revision: 1,
    quietBefore: true,
  }
  function round(given: ScheduleNoticeSink | undefined) {
    const commits: DispatchCommand[] = []
    let reads = 0
    const empty = {
      stale: [],
      due: [],
      active: false,
      watch: null,
      earliest: null,
      jobs: [],
      deliveries: [],
    }
    const dispatcher = createDispatcher({
      owner,
      store: {
        async pending() {
          reads += 1
          const jobs = reads === 1 ? [concluding] : []
          const notices = reads === 2 ? [item('pending')] : []
          return { kind: 'ok', value: { ...empty, jobs, notices } }
        },
        commit: async (command: DispatchCommand) => {
          commits.push(command)
          return { kind: 'committed', replayed: false }
        },
        job: async () => ({ kind: 'ok', value: null }),
      },
      notices: () => given,
      time: { now: () => Date.parse(at), after: () => () => {}, at: () => () => {} },
      policy: {
        intervalMs: 1000,
        gapMs: 1000,
        roundLimit: 5,
        classifyPages: 1,
        busyWaitMs: 1_800_000,
      },
    } as never)
    return { dispatcher, commits, reads: () => reads }
  }

  it('hands over in the same round the events a step of it made happen', async () => {
    const s = sink(async () => ({ kind: 'taken', ref: 'n1' }))
    const w = round(s.value)
    expect(await w.dispatcher.round()).toEqual({ kind: 'done', refreshed: 0, disposed: 0 })
    expect(s.calls).toEqual(['hand:succeeded'])
    expect(w.commits.map(c => c.kind)).toEqual(['beat', 'step', 'notice'])
    expect(w.commits.filter(c => c.kind === 'notice')).toEqual([
      command(facts('pending'), facts('handed', { ref: 'n1' })),
    ])
  })

  it('ends the round as usual while no one tells people', async () => {
    const w = round(undefined)
    expect(await w.dispatcher.round()).toEqual({ kind: 'done', refreshed: 0, disposed: 0 })
    expect(w.commits.map(c => c.kind)).toEqual(['beat', 'step'])
    expect(w.reads()).toBe(2)
  })
})
