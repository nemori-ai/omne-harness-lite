import {
  compactedNote,
  goalKey,
  impliedBody,
  impliedKey,
  impliedRecord,
  observe,
  pausedNote,
  takenOverNote,
  type Check,
  type CheckAnswer,
  type GoalCaller,
  type GoalChecking,
  type GoalRecord,
  type ObservedAt,
} from '@omne-harness/goal-contract'
import type { GoalsDependencies } from './goals.ts'
import { createJudging, lastWrite } from './judging.ts'
import type { WorkLine } from './lines-port.ts'
import type { Driven } from './sessions-port.ts'
import { done, UNAVAILABLE, type Answer } from './answers.ts'
import { createWriting } from './writing.ts'

/** An observation made on a goal somebody changed meanwhile is made again, this many times at most. */
const OBSERVATIONS = 3
const PASS: CheckAnswer = { kind: 'pass' }

const atOf = ({ state }: GoalRecord, written: string): ObservedAt => ({
  generation: state.generation,
  revision: state.revision,
  rounds: state.rounds,
  written,
})

function answered(record: GoalRecord): CheckAnswer {
  const answer = record.observed?.answer ?? 'pass'
  if (answer === 'tell') return { kind: 'tell', note: pausedNote(record) ?? '' }
  return answer === 'continue' ? { kind: 'continue' } : PASS
}

function answeredOnceDelivered(
  record: GoalRecord,
  left: GoalRecord,
  recalled = false,
): Answer<CheckAnswer> {
  return left.wake === null ? done(answered(record), recalled) : UNAVAILABLE
}

export function createObserving(
  deps: GoalsDependencies,
): Pick<GoalChecking, 'observe' | 'compacted' | 'begun'> {
  const { store } = deps
  const { entered, deliver, commit } = createWriting(deps)
  const judge = createJudging(deps)

  async function judged(
    caller: GoalCaller,
    work: WorkLine,
    record: GoalRecord,
    call: string,
  ): Promise<Answer<CheckAnswer> | 'again'> {
    const found = await judge(caller, work, record)
    if (found === null) return UNAVAILABLE
    const made = await deps.history.calls(caller.tenant, work, record.since)
    if (made.kind === 'unavailable') return UNAVAILABLE
    const at = atOf(record, found.written)
    const { written: _written, ...read } = found
    const step = observe(record, { call, at, written: lastWrite(made.value), ...read })
    if (step.kind === 'pass') return done(PASS)
    if (step.kind === 'reobserve') return 'again'
    const written = await commit(caller.tenant, record, step.record)
    if (written === 'stale') return 'again'
    return written.kind === 'done' ? answeredOnceDelivered(written.value, written.left) : written
  }

  /** The goal the line implies for the round in progress, begun when the round has none yet. Null: it implies none. */
  async function impliedOf(
    tenant: string,
    work: WorkLine,
  ): Promise<Answer<GoalRecord | null> | 'again'> {
    const [facts, kept] = await Promise.all([
      deps.sessions.facts(tenant, work),
      store.latest(tenant, impliedKey(work.line)),
    ])
    if (facts.kind === 'unavailable' || kept.kind === 'unavailable') return UNAVAILABLE
    const drive = facts.value?.drive ?? null
    if (drive === null) return done(null)
    return kept.value?.since === drive.since
      ? done(kept.value)
      : implied(tenant, work, drive, kept.value)
  }

  /** Begins the implied goal of a round over the one of the round before. Null: the input has no words to judge by. */
  async function implied(
    tenant: string,
    work: WorkLine,
    drive: Driven,
    before: GoalRecord | null,
  ): Promise<Answer<GoalRecord | null> | 'again'> {
    const body = impliedBody(drive.text)
    if (body === null) return done(null)
    const start = { line: work.line, body, since: drive.since, at: deps.clock.now() }
    const written = await commit(tenant, before, impliedRecord(before, start))
    return written === 'stale' ? 'again' : written
  }

  /** One look at the goal under a key for a round about to end. `none`: no goal in progress stands under it. */
  async function looked(
    caller: GoalCaller,
    work: WorkLine,
    check: Check,
    record: GoalRecord | null,
  ): Promise<Answer<CheckAnswer> | 'again' | 'none'> {
    if (record?.observed?.call === check.call) {
      return answeredOnceDelivered(record, await deliver(caller.tenant, record), true)
    }
    if (check.candidate === 'failed') return done(PASS)
    if (record?.state.status === 'paused') return done(PASS)
    if (record?.state.status !== 'active') return 'none'
    return judged(caller, work, record, check.call)
  }

  /** One check on what stands now: the goal of the line of work, or else the one it implies. */
  async function checked(
    caller: GoalCaller,
    work: WorkLine,
    check: Check,
  ): Promise<Answer<CheckAnswer> | 'again'> {
    const read = await store.latest(caller.tenant, goalKey(work.line))
    if (read.kind === 'unavailable') return UNAVAILABLE
    const own = await looked(caller, work, check, read.value)
    if (own !== 'none') return own
    const found = await impliedOf(caller.tenant, work)
    if (found === 'again' || found.kind !== 'done') return found
    const answer = await looked(caller, work, check, found.value)
    return answer === 'none' ? done(PASS) : answer
  }

  /** The line of work a check is of. Null: the work of that session goes on in another one, so a round of it stands under no goal. */
  async function checkedWork(caller: GoalCaller, session: string) {
    const at = await entered(caller, session, 'observe')
    return 'kind' in at && at.kind === 'refused' && at.reason.kind === 'continued' ? null : at
  }

  return {
    async observe(caller, check: Check) {
      const at = await checkedWork(caller, check.session)
      if (at === null) return done(PASS)
      if ('kind' in at) return at
      for (let attempt = 0; attempt < OBSERVATIONS; attempt += 1) {
        const answer = await checked(caller, at.work, check)
        if (answer !== 'again') return answer
      }
      return UNAVAILABLE
    },

    async compacted(caller, session) {
      const at = await checkedWork(caller, session)
      if (at === null) return done(null)
      if ('kind' in at) return at
      const read = await store.latest(caller.tenant, goalKey(at.work.line))
      if (read.kind === 'unavailable') return UNAVAILABLE
      return done(read.value === null ? null : compactedNote(read.value))
    },

    async begun(caller, session) {
      const at = await checkedWork(caller, session)
      if (at === null) return done(null)
      if ('kind' in at) return at
      if (at.work.segments.length === 1) return done(null)
      const read = await store.latest(caller.tenant, goalKey(at.work.line))
      if (read.kind === 'unavailable') return UNAVAILABLE
      const note = read.value === null ? null : takenOverNote(read.value)
      if (note === null) return done(null)
      const first = await deps.sessions.begins(caller.tenant, at.work)
      if (first.kind === 'unavailable') return UNAVAILABLE
      return done(first.value ? note : null)
    },
  }
}
