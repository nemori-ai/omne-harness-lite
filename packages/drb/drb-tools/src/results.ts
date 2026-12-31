import type { Json, Outcome as DrbOutcome, Refusal } from '@omne-harness/drb-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { given, type CallFailure } from '@omne-harness/tool-contract/provider'
import type { DrbCommandName } from './protocol.ts'

export type Answer = Outcome<string, CallFailure>
/** The command that was called and what it was given: whether it named its act decides what a lost end allows. */
export type Called = Readonly<{ command: DrbCommandName; params: object }>

export const completed = (command: DrbCommandName, value: unknown): Answer =>
  succeed(`done DRB ${command}\n${JSON.stringify(value)}`)

const factsOf = (detail: Readonly<Record<string, Json>> | undefined) =>
  Object.entries(detail ?? {})
    .map(([name, value]) => `${name} ${given(value)}`)
    .join(', ')

/** The refusals whose next step is another than taking another way: what changed is read again, what is missing is done first, and another party has words of its own. */
const APART: Readonly<Record<string, (refusal: Refusal) => CallFailure>> = {
  'stale-revision': ({ reason, detail }) => ({
    kind: 'stale',
    why: reason,
    now: factsOf(detail) || null,
    read: 'DRB show',
  }),
  'impact-changed': ({ reason, detail }) => ({
    kind: 'stale',
    why: reason,
    now: factsOf(detail) || null,
    read: 'DRB impact',
  }),
  'changed-since': ({ reason }) => ({ kind: 'stale', why: reason, now: null, read: 'DRB show' }),
  'only-a-person': ({ reason, next }) => ({ kind: 'denied', why: reason, change: next }),
  'out-of-reach': ({ reason, next }) => ({ kind: 'needs', why: reason, first: next }),
  'refused-by-tool': ({ reason, next }) => ({
    kind: 'refused',
    by: 'the tool behind this member',
    words: reason,
    next,
  }),
  'refused-by-consumer': ({ reason, next }) => ({
    kind: 'refused',
    by: 'the session',
    words: reason,
    next,
  }),
}

/** A refusal of DRB says what, why and what to do next: the caller reads each in its place, with the facts that go with it. */
export function refusalOf(refusal: Refusal): CallFailure {
  const apart = APART[refusal.code]
  if (apart !== undefined) return apart(refusal)
  const facts = factsOf(refusal.detail)
  const why = facts === '' ? refusal.reason : `${refusal.reason} (${facts})`
  return { kind: 'closed', why, instead: refusal.next }
}

export const silent = (what: string): Answer => fail({ kind: 'fault', what, effect: 'none' })

const LOST: Readonly<Record<Exclude<DrbCommandName, 'help'>, readonly [string, string]>> = {
  show: ['the DRB was read', 'DRB show'],
  find: ['the DRBs were read', 'DRB find'],
  history: ['the records were read', 'DRB history'],
  impact: ['the impact was read', 'DRB impact'],
  do: ['the operation was done, or how it ended,', 'DRB history'],
  create: ['the DRB was made', 'DRB find'],
  derive: ['the DRB was made', 'DRB find'],
  handoff: ['the handoff arrived', 'DRB history'],
  note: ['the remark was recorded', 'DRB history'],
  use: ['this session uses it', 'DRB show without drb'],
  leave: ['this session left it', 'DRB show without drb'],
  adjust: ['the change was made', 'DRB show'],
  subscribe: ['the subscription was set', 'DRB show'],
  unsubscribe: ['the subscription was taken off', 'DRB show'],
  release: ['the DRB was released', 'DRB show'],
  delete: ['the DRB was deleted', 'DRB find'],
}

/** An act that carries a request key is recalled under it; any other is looked up. */
export function unsettled({ command, params }: Called): Answer {
  if (command === 'help') return silent(SERVICES_THREW)
  const [what, look] = LOST[command]
  return fail('request' in params ? { kind: 'resend', what } : { kind: 'unknown', what, look })
}

export function answered<T>(
  called: Called,
  outcome: DrbOutcome<T>,
  shown: (value: T) => unknown,
): Answer {
  switch (outcome.kind) {
    case 'done':
      return completed(called.command, shown(outcome.value))
    case 'refused':
      return fail(refusalOf(outcome.refusal))
    case 'basis-unavailable':
      return silent(
        outcome.lasting === true ? `${outcome.reason}; asking again does not help` : outcome.reason,
      )
    case 'unknown':
      return unsettled(called)
  }
}

export const SERVICES_THREW = 'the DRB services do not answer now'

/** A read that throws has no basis. */
export async function reading<T>(
  called: Called,
  call: () => Promise<DrbOutcome<T>>,
  shown: (value: T) => unknown,
): Promise<Answer> {
  try {
    return answered(called, await call(), shown)
  } catch {
    return silent(SERVICES_THREW)
  }
}

/** A write that throws has an unknown result. */
export async function writing<T>(
  called: Called,
  call: () => Promise<DrbOutcome<T>>,
  shown: (value: T) => unknown,
): Promise<Answer> {
  try {
    return answered(called, await call(), shown)
  } catch {
    return unsettled(called)
  }
}
