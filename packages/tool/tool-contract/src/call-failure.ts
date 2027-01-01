import type { PersonText } from './person-text.ts'
type Some<T> = readonly [T, ...(readonly T[])]

export type CallProblem = Readonly<{ at: string; got: string | null; takes: string }>

/** Why a call did not do what it was asked: one kind for each next step of the caller. SPEC.md tells which cause is which. */
export type CallFailure =
  | Readonly<{ kind: 'invalid'; problems: Some<CallProblem> }>
  | Readonly<{ kind: 'needs'; why: string; first: string }>
  | Readonly<{ kind: 'closed'; why: string; instead: string | null }>
  /** `read` is null where `now` shows all there is to know: the caller need not read it again. */
  | Readonly<{ kind: 'stale'; why: string; now: string | null; read: string | null }>
  | Readonly<{ kind: 'denied'; why: string; change: string | null }>
  /** Known to pass by itself. A cause that is not known is no reason to say this. */
  | Readonly<{ kind: 'busy'; why: string; again: 'now' | 'later' }>
  | Readonly<{ kind: 'refused'; by: string; words: string; next: string | null; effect?: 'none' }>
  | Readonly<{ kind: 'unknown'; what: string; look: string | null }>
  | Readonly<{ kind: 'resend'; what: string }>
  | Readonly<{ kind: 'ungiven'; why: string; read: string | null }>
  /** A failure with a form of its own, such as the error of a program with its console: `text` answers for itself what happened, what stands and what to do. */
  | Readonly<{ kind: 'reported'; text: string; forPerson?: PersonText }>
  | Readonly<{ kind: 'fault'; what: string; effect: 'none' | 'done' | 'unknown' }>

const sentence = (text: string): string => (/[.!?]$/u.test(text) ? text : `${text}.`)

const problemText = ({ at, got, takes }: CallProblem): string =>
  sentence(`${at}: ${takes}${got === null ? '' : `; you gave ${got}`}`)

const EFFECT = {
  none: 'Nothing was done.',
  done: 'What it was asked to do is done: do not send it again.',
  unknown: 'Whether part of it was done is not known: check before you send it again.',
} as const

function told(failure: Exclude<CallFailure, { kind: 'reported' }>): readonly string[] {
  switch (failure.kind) {
    case 'invalid': {
      const { problems } = failure
      const count = problems.length === 1 ? 'one thing' : `${String(problems.length)} things`
      return [` did not run: ${count} to correct.`, ...problems.map(problemText)]
    }
    case 'needs':
      return [
        ` did not run: ${sentence(failure.why)}`,
        `First ${sentence(failure.first)}`,
        'Then send the same call again.',
      ]
    case 'closed':
      return [
        ` did not run: ${sentence(failure.why)}`,
        'Sending it again will not help.',
        ...(failure.instead === null ? [] : [`Instead: ${sentence(failure.instead)}`]),
      ]
    case 'stale':
      return [
        ` changed nothing: ${sentence(failure.why)}`,
        ...(failure.now === null ? [] : [`Now: ${sentence(failure.now)}`]),
        failure.read === null
          ? 'Decide from what is shown here: there is no need to read it again.'
          : `Read it again with ${failure.read}, then decide.`,
      ]
    case 'denied':
      return [
        ` did not run: ${sentence(failure.why)}`,
        failure.change === null
          ? 'Nothing in this call changes that: take another way, or tell the person.'
          : sentence(failure.change),
      ]
    case 'busy':
      return [
        ` did not run: ${sentence(failure.why)}`,
        failure.again === 'now'
          ? 'Nothing was done; send the same call again.'
          : 'Nothing was done; send the same call again in a minute.',
      ]
    case 'refused':
      return [
        `: ${failure.by} refused it. Its words: ${sentence(failure.words)}`,
        ...(failure.next === null ? [] : [sentence(failure.next)]),
      ]
    case 'unknown':
      return [
        `: whether ${failure.what} is not known.`,
        failure.look === null
          ? 'Nothing here can tell, and sending it again may do it twice.'
          : `Look with ${failure.look} before you send it again.`,
      ]
    case 'resend':
      return [
        `: whether ${failure.what} is not known.`,
        'Send the same call again, unchanged: what took effect is recalled, not done twice.',
      ]
    case 'ungiven':
      return [
        ` ran to its end and its effects stand, but its result cannot be given: ${sentence(failure.why)}`,
        failure.read === null
          ? 'Do not send it again for the result.'
          : `Do not send it again; read it with ${failure.read}.`,
      ]
    case 'fault':
      return [
        ` broke inside: ${sentence(failure.what)}`,
        'This is a fault of the tool, not of your call.',
        EFFECT[failure.effect],
      ]
  }
}

/** The one wording of a failed call, for whoever made it: `subject` is the tool, with its command when it has one. */
export function callFailureText(subject: string, failure: CallFailure): string {
  if (failure.kind === 'reported') return failure.text
  const [head = '', ...rest] = told(failure)
  return [`${subject}${head}`, ...rest].join(' ')
}

const WORDS_KEPT = 300
export function given(value: unknown): string {
  const text = JSON.stringify(value) ?? String(value)
  return text.length <= WORDS_KEPT
    ? text
    : `${text.slice(0, WORDS_KEPT)}… (${String(text.length)} characters)`
}

/** Thrown by an executor that knows why it failed; anything else it throws is a fault of the tool. */
export class ToolCallError extends Error {
  readonly failure: CallFailure
  readonly failed: 'executor' | 'result'
  constructor(failure: CallFailure, failed: ToolCallError['failed'] = 'executor') {
    super(failure.kind)
    this.name = 'ToolCallError'
    this.failure = failure
    this.failed = failed
  }
}
