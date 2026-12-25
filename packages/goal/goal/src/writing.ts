import {
  isImpliedKey,
  openGap,
  progressSummary,
  renderBody,
  sessionOfKey,
  STALL_LIMIT,
  type GoalCaller,
  type GoalRecord,
  type GoalRefusal,
  type Outcome,
} from '@omne-harness/goal-contract'
import { closureOf, settlesDebt, withClosure } from './closures.ts'
import type { Decided, Rules } from './decide.ts'
import type { GoalsDependencies } from './goals.ts'
import { createHanding } from './handing.ts'
import { ask, type GoalAction } from './ports.ts'

export type Answer<T> = Outcome<T, GoalRefusal>
export const UNAVAILABLE = { kind: 'basis-unavailable' } as const
export const UNKNOWN = { kind: 'unknown' } as const
export const refused = (reason: GoalRefusal) => ({ kind: 'refused', reason }) as const
export const done = <T>(value: T, recalled = false) => ({ kind: 'done', value, recalled }) as const
/** A decision made on a version somebody else wrote over is made again, this many times at most. */
const ATTEMPTS = 3

/** What every operation of the registry is made of: asking the authority, reading the session, and the write that stands on a version. */
export function createWriting(deps: GoalsDependencies) {
  const { store, sessions } = deps
  const handing = createHanding(deps, (tenant, before, next) => commit(tenant, before, next))

  async function permitted(caller: GoalCaller, session: string, action: GoalAction) {
    const answer = await ask(deps.authority, caller, session, action)
    if (answer === 'unavailable') return UNAVAILABLE
    return answer === 'denied' ? refused({ kind: 'denied' }) : null
  }

  /** Hands the reminder a record owes to its session, then clears the debt. An unknown send stays owed. */
  async function deliver(tenant: string, record: GoalRecord): Promise<GoalRecord> {
    if (record.wake === null) return record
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
    const closure = closureOf(record)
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

  function told(tenant: string, key: string): void {
    if (isImpliedKey(key)) return
    try {
      deps.changes?.changed(tenant, key)
    } catch {
      return
    }
  }

  /** Writes a decision on the record it was made on. `stale`: somebody wrote meanwhile, decide again. `left`: the record once what it owed was handed over. */
  async function commit(tenant: string, before: GoalRecord | null, next: GoalRecord) {
    const expected = before?.version ?? 0
    const owed = withClosure(before, next, deps.clock.now())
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
    session: string,
    decide: (current: GoalRecord | null) => Promise<Decided | Answer<never> | null>,
  ): Promise<Answer<GoalRecord | null>> {
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const read = await store.latest(tenant, session)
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
  return { permitted, settle, factsOf, written, deliver, tellClosure, commit, ...owed }
}
