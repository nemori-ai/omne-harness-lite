import {
  isImpliedKey,
  openGap,
  progressSummary,
  renderBody,
  sessionOfKey,
  type GoalCaller,
  type GoalKey,
  type GoalRecord,
} from '@omne-harness/goal-contract'
import { done, notWritten, refused, UNAVAILABLE, UNKNOWN, type Answer } from './answers.ts'
import { closureOf, settlesDebt, withClosure } from './closures.ts'
import type { Decided, Rules } from './decide.ts'
import { barredFrom } from './entrance.ts'
import type { GoalsDependencies } from './goals.ts'
import { createHanding } from './handing.ts'
import { dueNow } from './interruptions.ts'
import type { GoalAction } from './ports.ts'
import { createCardClosing } from './proposals.ts'

/** A decision made on a version somebody else wrote over is made again, this many times at most. */
const ATTEMPTS = 3

type Committed =
  | 'stale'
  | typeof UNAVAILABLE
  | typeof UNKNOWN
  | (ReturnType<typeof done<GoalRecord>> & Readonly<{ left: GoalRecord }>)

/** What every operation of the registry is made of: asking the authority, reading the session, and the write that stands on a version. */
export function createWriting(deps: GoalsDependencies) {
  const closeCards = createCardClosing(deps)
  const { store, sessions } = deps
  const barred = (caller: GoalCaller, session: string, action: GoalAction) =>
    barredFrom(deps.authority, caller, session, action)
  const handing = createHanding(deps, {
    commit: (tenant, before, next) => commit(tenant, before, next),
  })

  /** Sends the reminder a record owes, then clears the debt. An unknown send stays owed. */
  async function deliver(tenant: string, record: GoalRecord): Promise<GoalRecord> {
    if (record.wake === null) return record
    const due = await dueNow(deps, tenant, record)
    if (due === 'later') return record
    if (due === 'dropped') return saved(tenant, record, { ...record, wake: null })
    if (due !== 'now') {
      const written = await commit(tenant, record, due)
      return written === 'stale' || written.kind !== 'done' ? record : written.left
    }
    const { body, readings, state } = record
    const open = openGap(body, readings, state.rounds)
    const implied = isImpliedKey(record.session)
    const wake = {
      kind: record.wake.kind,
      request: implied ? `implied/${record.wake.request}` : record.wake.request,
      session: sessionOfKey(record.session),
      rendered: renderBody(body),
      open,
      implied,
      left: deps.limits.stall - ('stalled' in state ? state.stalled : 0),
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
    return saved(tenant, record, { ...record, wake: null })
  }

  async function saved(tenant: string, record: GoalRecord, next: GoalRecord): Promise<GoalRecord> {
    const { session, version: expected } = record
    const answer = await store.commit(tenant, { session, expected, next })
    const written = answer.kind === 'committed' && answer.value.kind === 'written'
    return written ? answer.value.record : record
  }

  async function tellClosure(tenant: string, record: GoalRecord): Promise<GoalRecord> {
    const closure = closureOf(record, deps.limits)
    if (closure === null) return record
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
      deps.changes?.changed(tenant, sessionOfKey(key))
    } catch {
      return
    }
  }

  /** Writes a decision on the record it was made on. `stale`: somebody wrote meanwhile, decide again. `left`: the record once what it owed was handed over. */
  async function commit(
    tenant: string,
    before: GoalRecord | null,
    next: GoalRecord,
  ): Promise<Committed> {
    const expected = before?.version ?? 0
    const owed = withClosure(before, next, deps.clock.now())
    const answer = await store.commit(tenant, { session: next.session, expected, next: owed })
    if (answer.kind === 'unknown') return UNKNOWN
    if (answer.kind === 'rolled-back') return notWritten(answer)
    if (answer.value.kind === 'stale') return 'stale'
    const { record } = answer.value
    told(tenant, next.session)
    await handing.released(tenant, before, record)
    const deliveredRecord = await deliver(tenant, record)
    const latest = await tellClosure(tenant, await closeCards(tenant, deliveredRecord))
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
  async function factsOf(tenant: string, session: string) {
    const unread = () => ({ kind: 'unavailable' }) as const
    const [facts, settings, examined] = await Promise.all([
      sessions.facts(tenant, session),
      Promise.resolve()
        .then(() => deps.judging.examination(tenant))
        .catch(unread),
      store.examinedBy(tenant, session),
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
  return { barred, settle, factsOf, written, deliver, closeCards, tellClosure, commit, ...owed }
}
