import { misfit, withheldMisfit, type Misfit, type Shape } from '@omne-harness/shape'
// What went wrong at one moment in one member, kept so the tenant's own agent can read it back instead of "unknown".
export type FailureMoment = 'load' | 'call' | 'return' | 'draw' | 'event' | 'port'

export type Failure = Readonly<{
  member: Readonly<{ point: string; key: string; id: string }>
  version: string
  moment: FailureMoment
  when: string
  says: string
}>

export const FAILURE_SAYS_LIMIT = 240
export const FAILURES_KEPT = 20

export function failureSays(says: string): string {
  const one = says.replace(/\s+/gu, ' ').trim()
  return one.length <= FAILURE_SAYS_LIMIT ? one : `${one.slice(0, FAILURE_SAYS_LIMIT - 1)}…`
}

/** The newest first, at most twenty: a reader sees what just happened, not a log that grows without end. */
export function recentFailures(kept: readonly Failure[], added?: Failure): readonly Failure[] {
  const all = added === undefined ? [...kept] : [added, ...kept]
  return all.slice(0, FAILURES_KEPT)
}

/** What a guest threw, as one record: anything can be thrown, so anything is read into one line. */
export function failureOf(
  member: Failure['member'],
  version: string,
  moment: FailureMoment,
  when: string,
  thrown: unknown,
): Failure {
  const said =
    thrown instanceof Error
      ? thrown.message === ''
        ? thrown.name
        : `${thrown.name}: ${thrown.message}`
      : typeof thrown === 'string'
        ? thrown
        : safely(thrown)
  return { member, version, moment, when, says: failureSays(said) }
}

function safely(thrown: unknown): string {
  try {
    return JSON.stringify(thrown) ?? String(thrown)
  } catch {
    return 'something that cannot be written down'
  }
}

export type Recorder = (failure: Failure) => void

export type GuestCall = Readonly<{
  member: Failure['member']
  version: string
  now: () => string
  record: Recorder
}>

/** One guest function as the host may call it: it answers, or it leaves a reason and answers nothing. */
export function wrapGuest(
  call: GuestCall,
  at: readonly (string | number)[],
  returns: (answered: unknown) => string | null,
  fn: (...args: never[]) => unknown,
): (...args: never[]) => unknown {
  const where = {
    ...call.member,
    id: `${call.member.id}${at.length === 0 ? '' : `/${at.join('/')}`}`,
  }
  return (...args: never[]) => {
    let answered: unknown
    try {
      answered = fn(...args)
    } catch (thrown) {
      call.record(failureOf(where, call.version, 'call', call.now(), thrown))
      return undefined
    }
    if (answered instanceof Promise)
      return answered.then(
        value => kept(call, where, returns, value),
        thrown => {
          call.record(failureOf(where, call.version, 'call', call.now(), thrown))
          return undefined
        },
      )
    return kept(call, where, returns, answered)
  }
}

function kept(
  call: GuestCall,
  where: Failure['member'],
  returns: (answered: unknown) => string | null,
  answered: unknown,
): unknown {
  const wrong = returns(answered)
  if (wrong === null) return answered
  call.record({
    member: where,
    version: call.version,
    moment: 'return',
    when: call.now(),
    says: failureSays(wrong),
  })
  return undefined
}

export type PortGuard = Readonly<{ takes?: Shape; carriesCredential?: true }>

// What a guest hands a port is checked before the port is entered: the lender never sees an argument of the
// wrong shape, and a call that carries a credential is refused without the refusal repeating it.
export function portMisfit(method: PortGuard, input: unknown): Misfit | null {
  if (method.takes === undefined) return null
  const found = misfit(method.takes, input)
  if (found === null) return null
  return method.carriesCredential === true ? withheldMisfit(found) : found
}

// The access layer does not know the loader. It is handed one callback and says what went wrong through it;
// the loader decides where that goes. A handler that throws or answers off its rules reports through the same way.
export type Reporting = Readonly<{
  failed: (moment: FailureMoment, says: string, at?: readonly (string | number)[]) => void
}>

export function reportingTo(
  member: Failure['member'],
  version: string,
  now: () => string,
  record: Recorder,
): Reporting {
  return {
    failed: (moment, says, at) =>
      record({
        member:
          at === undefined || at.length === 0
            ? member
            : { ...member, id: `${member.id}/${at.join('/')}` },
        version,
        moment,
        when: now(),
        says: failureSays(says),
      }),
  }
}
