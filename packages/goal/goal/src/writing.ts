import {
  isImpliedKey,
  openGap,
  progressSummary,
  renderBody,
  lineOfKey,
  STALL_LIMIT,
  type GoalKey,
  type GoalRecord,
} from '@omne-harness/goal-contract'
import { done, refused, UNAVAILABLE, UNKNOWN, type Answer } from './answers.ts'
import { closureOf, settlesDebt, withClosure } from './closures.ts'
import type { Decided, Rules } from './decide.ts'
import { createEntrance } from './entrance.ts'
import type { GoalsDependencies } from './goals.ts'
import { createHanding } from './handing.ts'
import { headOf, type WorkLine, type WorkSession } from './lines-port.ts'

/** A decision made on a version somebody else wrote over is made again, this many times at most. */
const ATTEMPTS = 3

/** What every operation of the registry is made of: asking the authority, reading the session, and the write that stands on a version. */
export function createWriting(deps: GoalsDependencies) {
  const { store, sessions } = deps
  const { permitted, entered, workOf, addressed } = createEntrance(deps)
  const handing = createHanding(deps, {
    commit: (tenant, before, next) => commit(tenant, before, next),
    workOf,
  })

  /** Sends the reminder a record owes, then clears the debt. An unknown send stays owed. */
  async function deliver(tenant: string, record: GoalRecord): Promise<GoalRecord> {
    if (record.wake?.to === undefined) return record
    const { body, readings, state } = record
    const open = openGap(body, readings, state.rounds)
    const implied = isImpliedKey(record.session)
    const wake = {
      kind: record.wake.kind,
      request: implied ? `implied/${record.wake.request}` : record.wake.request,
      session: record.wake.to as WorkSession,
      rendered: renderBody(body),
      open,
      implied,
      left: STALL_LIMIT - ('stalled' in state ? state.stalled : 0),
      ...(!implied && record.wake.kind === 'continue'
        ? { progress: progressSummary(body, readings, state) }
        : {}),
      ...(record.wake.priorContext === undefined ? {} : { priorContext: record.wake.priorContext }),
    }
    const unknown = () => 'unknown' as const
    const answer = await Promise.resolve()
      .then(() => sessions.wake(tenant, wake))
      .catch(unknown)
    if (answer === 'unknown') {
      deps.hints.wake(tenant)
      return record
    }
    const next = { ...record, wake: null }
    const saved = await store.commit(tenant, {
      session: record.session,
      expected: record.version,
      next,
    })
    return saved.kind === 'committed' && saved.value.kind === 'written'
      ? saved.value.record
      : record
  }

  async function tellClosure(tenant: string, record: GoalRecord): Promise<GoalRecord> {
    if (record.closure === null) return record
    const work = await workOf(tenant, record)
    const closure = work === null ? null : closureOf(record, headOf(work))
    if (closure === null) {
      deps.hints.wake(tenant)
      return record
    }
    const unknown = () => ({ kind: 'unknown' }) as const
    const answer = await Promise.resolve()
      .then(() => deps.closures?.told(tenant, closure) ?? ({ kind: 'unavailable' } as const))
      .catch(unknown)
    if (!settlesDebt(answer)) {
      deps.hints.wake(tenant)
      return record
    }
    await store.closureTold(tenant, record.session, record.state.generation)
    return { ...record, closure: null }
  }

  function told(tenant: string, key: GoalKey): void {
    if (isImpliedKey(key)) return
    try {
      deps.changes?.changed(tenant, lineOfKey(key))
    } catch {
      return
    }
  }

  /** Writes a decision on the record it was made on. `stale`: somebody wrote meanwhile, decide again. `left`: the record once what it owed was handed over. */
  async function commit(tenant: string, before: GoalRecord | null, next: GoalRecord) {
    const expected = before?.version ?? 0
    const sent = await addressed(tenant, next)
    if (sent === null) return UNAVAILABLE
    const owed = withClosure(before, sent, deps.clock.now())
    const answer = await store.commit(tenant, { session: next.session, expected, next: owed })
    if (answer.kind === 'unknown') return UNKNOWN
    if (answer.kind === 'rolled-back') return UNAVAILABLE
    if (answer.value.kind === 'stale') return 'stale'
    const { record } = answer.value
    told(tenant, next.session)
    await handing.released(tenant, before, record)
    const deliveredRecord = await deliver(tenant, record)
    const latest = await tellClosure(tenant, deliveredRecord)
    if ((await deps.hands?.(tenant)) !== false) await handing.hand(tenant, latest)
    if (latest.examination.arrived) deps.hints.wake(tenant)
    return { ...done(record), left: latest }
  }

  /** Decides on what stands and writes on that version; a version written over meanwhile is decided again. */
  async function settle(
    tenant: string,
    key: GoalKey,
    decide: (current: GoalRecord | null) => Promise<Decided | Answer<never> | null>,
  ): Promise<Answer<GoalRecord | null>> {
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const read = await store.latest(tenant, key)
      if (read.kind === 'unavailable') return UNAVAILABLE
      const decided = await decide(read.value)
      if (decided === null) return done(null)
      if (decided.kind === 'recalled') return done(decided.record, true)
      if (decided.kind === 'unchanged') return done(decided.record)
      if (decided.kind !== 'next') return decided
      const answer = await commit(tenant, read.value, decided.record)
      if (answer !== 'stale') return answer
    }
    return UNAVAILABLE
  }

  /** The facts of the session and the rules a body is checked against there, or the answer that ends the operation when one of them cannot be stood on. Settings that cannot be read are no basis, never their defaults. */
  async function factsOf(tenant: string, work: WorkLine) {
    const unread = () => ({ kind: 'unavailable' }) as const
    const [facts, settings, examined] = await Promise.all([
      sessions.facts(tenant, work),
      Promise.resolve()
        .then(() => deps.judging.examination(tenant))
        .catch(unread),
      store.examinedBy(tenant, headOf(work)),
    ])
    if (facts.kind === 'unavailable') return UNAVAILABLE
    if (facts.value === null) return refused({ kind: 'no-such-session' })
    if (settings.kind === 'unavailable' || examined.kind === 'unavailable') return UNAVAILABLE
    const rules: Rules = { ...settings.value, examining: examined.value !== null }
    return { ...facts.value, rules }
  }

  const written = (answer: Answer<GoalRecord | null>): Answer<GoalRecord> =>
    answer.kind === 'done' && answer.value === null ? UNAVAILABLE : (answer as Answer<GoalRecord>)

  const { briefOf, standingOf, hand, watch, settleOwed } = handing
  const owed = { briefOf, standingOf, hand, watch, settleOwed }
  return { permitted, entered, settle, factsOf, written, deliver, tellClosure, commit, ...owed }
}
