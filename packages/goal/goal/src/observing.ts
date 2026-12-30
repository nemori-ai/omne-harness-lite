import {
  compactedNote,
  goalKey,
  handedNote,
  impliedBody,
  impliedKey,
  impliedRecord,
  isImpliedKey,
  observe,
  takenOverNote,
  type Check,
  type CheckAnswer,
  type GoalCaller,
  type GoalChecking,
  type GoalRecord,
  type ObservedAt,
} from '@omne-harness/goal-contract'
import type { GoalsDependencies } from './goals.ts'
import { failed } from './interruptions.ts'
import { createJudging, lastWrite } from './judging.ts'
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

export function createObserving(
  deps: GoalsDependencies,
): Pick<GoalChecking, 'observe' | 'compacted' | 'begun'> {
  const { store } = deps
  const { barred, deliver, commit } = createWriting(deps)
  const judge = createJudging(deps)

  function answered(record: GoalRecord): CheckAnswer {
    const answer = record.observed?.answer ?? 'pass'
    if (answer === 'tell') return { kind: 'tell', note: handedNote(record, deps.limits) ?? '' }
    return answer === 'continue' ? { kind: 'continue' } : PASS
  }

  /** A round is sent on once its reminder is there. One that broke off is let go of now, and its reminder goes out later. */
  function answeredOnceDelivered(
    record: GoalRecord,
    left: GoalRecord,
    recalled = false,
  ): Answer<CheckAnswer> {
    const owes = left.wake !== null && left.wake.kind !== 'again'
    return owes ? UNAVAILABLE : done(answered(record), recalled)
  }

  async function judged(
    caller: GoalCaller,
    session: string,
    record: GoalRecord,
    { call, execution }: Check,
  ): Promise<Answer<CheckAnswer> | 'again'> {
    const found = await judge(caller, session, record)
    if (found === null) return UNAVAILABLE
    const made = await deps.history.calls(caller.tenant, session, record.since)
    if (made.kind === 'unavailable') return UNAVAILABLE
    const at = atOf(record, found.written)
    const { written: _written, ...read } = found
    // What a session implies ends with its round: nothing sends it on once the judge keeps silent.
    const limits = isImpliedKey(record.session) ? { ...deps.limits, againAfterMs: [] } : deps.limits
    const how = { call, execution, now: deps.clock.now(), limits }
    const step = observe(record, { ...how, at, written: lastWrite(made.value), ...read })
    if (step.kind === 'pass') return done(PASS)
    if (step.kind === 'reobserve') return 'again'
    const written = await commit(caller.tenant, record, step.record)
    if (written === 'stale') return 'again'
    return written.kind === 'done' ? answeredOnceDelivered(written.value, written.left) : written
  }

  /** The goal the session implies for the round in progress, begun when the round has none yet. Null: it implies none. */
  async function impliedOf(
    tenant: string,
    session: string,
  ): Promise<Answer<GoalRecord | null> | 'again'> {
    const [facts, kept] = await Promise.all([
      deps.sessions.facts(tenant, session),
      store.latest(tenant, impliedKey(session)),
    ])
    if (facts.kind === 'unavailable' || kept.kind === 'unavailable') return UNAVAILABLE
    const drive = facts.value?.drive ?? null
    if (drive === null) return done(null)
    return kept.value?.since === drive.since
      ? done(kept.value)
      : implied(tenant, session, drive, kept.value)
  }

  /** Begins the implied goal of a round over the one of the round before. Null: the input has no words to judge by. */
  async function implied(
    tenant: string,
    session: string,
    drive: Driven,
    before: GoalRecord | null,
  ): Promise<Answer<GoalRecord | null> | 'again'> {
    const body = impliedBody(drive.text)
    if (body === null) return done(null)
    const start = { session, body, since: drive.since, at: deps.clock.now() }
    const written = await commit(tenant, before, impliedRecord(before, start))
    return written === 'stale' ? 'again' : written
  }

  /** One look at the goal under a key for a round about to end. `none`: no goal in progress stands under it. */
  async function looked(
    caller: GoalCaller,
    session: string,
    check: Check,
    record: GoalRecord | null,
  ): Promise<Answer<CheckAnswer> | 'again' | 'none'> {
    if (record?.observed?.call === check.call) {
      return answeredOnceDelivered(record, await deliver(caller.tenant, record), true)
    }
    if (check.candidate === 'failed') return failed(commit, deps, caller.tenant, record, check)
    if (record?.state.status === 'paused') return done(PASS)
    if (record?.state.status !== 'active') return 'none'
    return judged(caller, session, record, check)
  }

  /** One check on what stands now: the goal of the session, or else the one it implies. */
  async function checked(caller: GoalCaller, check: Check): Promise<Answer<CheckAnswer> | 'again'> {
    const { session } = check
    const read = await store.latest(caller.tenant, goalKey(session))
    if (read.kind === 'unavailable') return UNAVAILABLE
    const own = await looked(caller, session, check, read.value)
    if (own !== 'none') return own
    const found = await impliedOf(caller.tenant, session)
    if (found === 'again' || found.kind !== 'done') return found
    const answer = await looked(caller, session, check, found.value)
    return answer === 'none' ? done(PASS) : answer
  }

  return {
    async observe(caller, check: Check) {
      const stop = await barred(caller, check.session, 'observe')
      if (stop !== null) return stop
      for (let attempt = 0; attempt < OBSERVATIONS; attempt += 1) {
        const answer = await checked(caller, check)
        if (answer !== 'again') return answer
      }
      return UNAVAILABLE
    },

    async compacted(caller, session) {
      const stop = await barred(caller, session, 'observe')
      if (stop !== null) return stop
      const read = await store.latest(caller.tenant, goalKey(session))
      if (read.kind === 'unavailable') return UNAVAILABLE
      return done(read.value === null ? null : compactedNote(read.value))
    },

    async begun(caller, session) {
      const stop = await barred(caller, session, 'observe')
      if (stop !== null) return stop
      const first = await deps.sessions.begins(caller.tenant, session)
      if (first.kind === 'unavailable') return UNAVAILABLE
      if (!first.value) return done(null)
      const read = await store.latest(caller.tenant, goalKey(session))
      if (read.kind === 'unavailable') return UNAVAILABLE
      return done(read.value === null ? null : takenOverNote(read.value))
    },
  }
}
