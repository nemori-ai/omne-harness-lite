import { describe, expect, it } from 'vitest'
import type {
  ScheduleExecutorCheck,
  ScheduleExecutorStart,
  ScheduleInstant,
  ScheduleJobExecutor,
} from '@omne-harness/schedule-contract'
import { coordinateJob } from '../../src/dispatch/coordinate.ts'
import { advanceJob, type JobEvent, type JobFacts, type JobState } from '../../src/dispatch/job.ts'
import { noticesOf } from '../../src/dispatch/notices.ts'
import type { DispatchCommand, DispatchJob } from '../../src/dispatch/types.ts'

const LIMIT = 30 * 60_000
const T0 = Date.parse('2027-01-01T09:00:00.000Z')
const at = (ms: number) => new Date(T0 + ms).toISOString() as ScheduleInstant
const job = (state: JobState, change: Partial<JobFacts> = {}): JobFacts => ({
  state,
  stopState: 'none',
  executionRef: null,
  outcome: null,
  reason: null,
  ...change,
})
const busy = (ms: number): JobEvent => ({
  kind: 'notStarted',
  recoverable: true,
  reason: 'the session is busy',
  busy: { at: at(ms), limitMs: LIMIT },
})
const intent: JobEvent = { kind: 'startIntent' }
const cancel: JobEvent = { kind: 'cancel' }
const waited = 'the session stayed busy past the wait limit of 30 min'

describe('a Job whose session is busy waits for it: the cells of the table', () => {
  it.each([
    [
      'the first busy answer: it waits from then, and says why',
      job('startPending'),
      busy(0),
      job('waiting', { busySince: at(0), reason: 'session-busy' }),
    ],
    [
      'still busy under the limit: it goes on waiting from the first time',
      job('startPending', { busySince: at(0), reason: 'session-busy' }),
      busy(LIMIT - 1),
      job('waiting', { busySince: at(0), reason: 'session-busy' }),
    ],
    [
      'still busy at the limit: blocked, saying how long it waited',
      job('startPending', { busySince: at(0), reason: 'session-busy' }),
      busy(LIMIT),
      job('blocked', { busySince: at(0), reason: waited }),
    ],
    [
      'asked again after it was blocked by the wait: blocked as before',
      job('startPending', { busySince: at(0), reason: waited }),
      busy(LIMIT + 15_000),
      job('blocked', { busySince: at(0), reason: waited }),
    ],
    [
      'while waiting for the session it may be asked to start',
      job('waiting', { busySince: at(0), reason: 'session-busy' }),
      intent,
      job('startPending', { busySince: at(0), reason: 'session-busy' }),
    ],
    [
      'cancelled while waiting for the session: cancelled before the start',
      job('waiting', { busySince: at(0), reason: 'session-busy' }),
      cancel,
      job('concluded', {
        busySince: at(0),
        outcome: 'cancelled',
        reason: 'cancelled-before-start',
      }),
    ],
    [
      'a recoverable answer that is no busy session: blocked at once, as before',
      job('startPending', { busySince: at(0), reason: 'session-busy' }),
      { kind: 'notStarted', recoverable: true, reason: 'a goal is in progress' },
      job('blocked', { reason: 'a goal is in progress' }),
    ],
    [
      'a stop asked before the busy answer: cancelled before the start',
      job('startPending', { stopState: 'requested' }),
      busy(0),
      job('concluded', {
        stopState: 'requested',
        outcome: 'cancelled',
        reason: 'cancelled-before-start',
      }),
    ],
    [
      'it started after all: nothing of the wait is left',
      job('startPending', { busySince: at(0), reason: 'session-busy' }),
      { kind: 'taken', executionRef: 'x', running: true },
      job('running', { executionRef: 'x' }),
    ],
  ] as const)('%s', (_name, before, event, next) => {
    const step = advanceJob(before, event)
    expect(step.kind === 'move' ? step.next : step).toEqual(next)
  })

  it('a wait for the session is not a wait for an earlier Job: quiet predecessors do not end it, and one waiting for an earlier Job is not asked to start', () => {
    const forSession = job('waiting', { busySince: at(0), reason: 'session-busy' })
    expect([
      advanceJob(forSession, { kind: 'predecessorsQuiet' }),
      advanceJob(job('waiting'), intent),
    ]).toEqual([{ kind: 'same' }, { kind: 'refuse' }])
  })
})

/** A generator that repeats for the same seed. */
function random(seed: number) {
  let state = seed
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 4_294_967_296
  }
}

describe('the wait for a busy session, over random runs (CV-2)', () => {
  it('never reports blocked before the limit, reports it once the limit is reached, and a cancel before the start is one', () => {
    const seen = new Set<string>()
    let earlyBlocks = 0
    let lateWaits = 0
    let wrongCancels = 0
    for (let seed = 1; seed <= 400; seed += 1) {
      const next = random(seed)
      let facts = job('accepted')
      let clock = 0
      const trace: string[] = []
      for (let turn = 0; turn < 40 && facts.state !== 'concluded'; turn += 1) {
        clock += Math.floor(next() * 4 * 60_000)
        const pick = next()
        const event: JobEvent =
          facts.state === 'startPending'
            ? pick < 0.85
              ? busy(clock)
              : pick < 0.95
                ? cancel
                : { kind: 'taken', executionRef: 'x', running: true }
            : pick < 0.9
              ? intent
              : cancel
        const before = facts
        const step = advanceJob(before, event)
        if (step.kind !== 'move') continue
        facts = step.next
        trace.push(`${String(Math.floor(clock / 60_000))}m ${event.kind}>${facts.state}`)
        if (event.kind !== 'notStarted' || event.busy === undefined) {
          const early =
            event.kind === 'cancel' && before.state !== 'running' && facts.state === 'concluded'
          if (early && facts.reason !== 'cancelled-before-start') wrongCancels += 1
          continue
        }
        const since = Date.parse(facts.busySince ?? '')
        const over = clock - (since - T0) >= LIMIT
        if (noticesOf(before, facts).includes('blocked') && !over) earlyBlocks += 1
        if (facts.state === 'waiting' && over) lateWaits += 1
      }
      seen.add(trace.join(' '))
    }
    console.log(`distinct runs: ${String(seen.size)} of 400`)
    expect([earlyBlocks, lateWaits, wrongCancels, seen.size > 300]).toEqual([0, 0, 0, true])
  })
})

const owner = { kind: 'tenant', tenantId: 't', ownerId: 'o' } as const
const work = { kind: 'program', programRef: 'probe', input: {} } as const

describe('rounds of a Job whose session is busy', () => {
  /** A session that is busy until `freeAt`; every call and commit is logged with the round it came in. */
  function world(freeAt: number) {
    const log: string[] = []
    let now = 0
    const free = () => now >= freeAt
    const executor: ScheduleJobExecutor = {
      check: async (): Promise<ScheduleExecutorCheck> =>
        free() ? { kind: 'ready' } : { kind: 'unavailable', reason: 'the session is busy' },
      start: async (): Promise<ScheduleExecutorStart> =>
        free()
          ? { kind: 'started', executionRef: 'run-1', running: true }
          : { kind: 'notStarted', recoverable: true, reason: 'the session is busy', busy: true },
      inspect: async () => ({ kind: 'running', executionRef: 'run-1' }),
      requestStop: async () => ({ kind: 'sent' }),
    }
    let open: DispatchJob = {
      jobId: 'job-1',
      scheduleId: null,
      slotAt: null,
      acceptedAt: at(0),
      work,
      facts: job('accepted'),
      revision: 1,
      quietBefore: true,
    } as DispatchJob
    const ports = {
      owner,
      executor: () => executor,
      busyWaitMs: LIMIT,
      commit: async (command: DispatchCommand) => {
        if (command.kind !== 'step') throw new Error('step expected')
        const told = noticesOf(open.facts, command.next)
        log.push(
          `${String(now / 60_000)}m ${command.event.kind}>${command.next.state}${told.length > 0 ? ` !${told.join(',')}` : ''}`,
        )
        open = { ...open, facts: command.next, revision: command.revision + 1 }
        return true
      },
    }
    const rounds = async (untilMs: number, everyMs = 5 * 60_000) => {
      for (; now <= untilMs; now += everyMs) await coordinateJob(ports, open, at(now))
    }
    return { log, rounds, facts: () => open.facts }
  }

  it('waits without a commit a round while the session is busy, and starts when it is quiet', async () => {
    const w = world(20 * 60_000)
    await w.rounds(25 * 60_000)
    expect(w.log).toEqual([
      '0m startIntent>startPending',
      '0m notStarted>waiting',
      '20m startIntent>startPending',
      '20m taken>running !started',
    ])
  })

  it('is blocked once the limit is reached, and not before', async () => {
    const w = world(Number.POSITIVE_INFINITY)
    await w.rounds(30 * 60_000)
    expect(w.log).toEqual([
      '0m startIntent>startPending',
      '0m notStarted>waiting',
      '30m startIntent>startPending',
      '30m notStarted>blocked !blocked',
    ])
    expect(w.facts().reason).toBe(waited)
  })
})
