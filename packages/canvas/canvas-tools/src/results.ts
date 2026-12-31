import type {
  BasisUnavailable,
  ChangeAnswer,
  ConflictReason,
  Entry,
  InvalidWhere,
  PlaceAnswer,
  ReadAnswer,
  RequestInvalid,
  RequestInvalidWhere,
} from '@omne-harness/canvas-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { argumentProblems, given, type CallFailure } from '@omne-harness/tool-contract/provider'
import type { CanvasCommandName } from './protocol.ts'

export type Answer = Outcome<string, CallFailure>
/** The command that was called and what it was given: a refusal says which value it is about. */
export type Called = Readonly<{ command: CanvasCommandName; params: object }>

const completed = ({ command }: Called, value: unknown): Answer =>
  succeed(`done Canvas ${command}\n${JSON.stringify(value)}`)

const unchanged = ({ command }: Called, value: unknown): Answer =>
  succeed(`no-change Canvas ${command}\n${JSON.stringify(value)}`)

const WHERE: Readonly<Record<Exclude<RequestInvalidWhere, 'canvas'>, string>> = {
  request: 'it is out of range',
  spot: 'it is off the sheet; Canvas look gives its width and height',
  size: 'it is out of bounds; Canvas look gives the least and most size, or leave size out and the drawing takes its own',
  repeated: 'it is named twice in one batch; name each once',
  batch: 'the batch is longer than the canvas takes; split it',
}

const SILENT: CallFailure = {
  kind: 'fault',
  what: 'the canvas does not answer now',
  effect: 'none',
}
export const silent = (): Answer => fail(SILENT)

function notFitting(
  { params }: Called,
  where: InvalidWhere | RequestInvalidWhere,
  path: RequestInvalid['path'],
): Answer {
  if (where === 'canvas')
    return fail({
      kind: 'fault',
      what: 'the canvas of the tenant is not one the canvas services know',
      effect: 'none',
    })
  const problems = argumentProblems([{ path, message: WHERE[where] }], params)
  return fail({ kind: 'invalid', problems })
}

export const denied = (): Answer =>
  fail({
    kind: 'denied',
    why: 'this session may not act on the canvas of this tenant',
    change: null,
  })

const unwritten = (said: string, lasting = false): Answer =>
  fail({
    kind: 'fault',
    what: `the canvas was not written: ${said}${lasting ? '; asking again does not help' : ''}`,
    effect: 'none',
  })

function basisUnavailable(answer: BasisUnavailable): Answer {
  if (answer.conflict === undefined)
    return answer.said === undefined ? silent() : unwritten(answer.said, answer.lasting)
  const { name, by } = answer.conflict
  return fail({
    kind: 'closed',
    why: `the kind ${name} is declared twice, by ${by.join(' and ')}, and neither counts until one is withdrawn`,
    instead: 'tell the person which two it is',
  })
}

/** Every write says how the canvas should be, so looking tells whether it is so. */
export const unsettled = (): Answer =>
  fail({ kind: 'unknown', what: 'the canvas was changed', look: 'Canvas look' })

const nameOf = (entry: Entry | undefined) =>
  entry === undefined ? 'it' : 'item' in entry ? `item ${entry.item}` : `pile ${entry.pile}`

const CONFLICTS: Readonly<Record<ConflictReason, (called: Called, name: string) => CallFailure>> = {
  locked: (_called, name) => ({
    kind: 'denied',
    why: `${name} is locked`,
    change: 'A person locks and unlocks: ask them to unlock it',
  }),
  taken: (_called, name) => ({
    kind: 'needs',
    why: `${name} is taken off the canvas`,
    first: 'put it back with Canvas place, by its reference',
  }),
  'in-pile': (_called, name) => ({
    kind: 'needs',
    why: `${name} is in a pile`,
    first: 'take it out with Canvas arrange, giving it pile null',
  }),
  full: () => ({
    kind: 'needs',
    why: 'the canvas holds as many items as it may',
    first: 'take some off with Canvas take',
  }),
  'kind-undeclared': ({ params }) => ({
    kind: 'invalid',
    problems: argumentProblems(
      [
        {
          path: ['reference', 'kind'],
          message: 'there is no such kind now; Canvas kinds lists them',
        },
      ],
      params,
    ),
  }),
  'not-admitted': ({ params }) => ({
    kind: 'invalid',
    problems: argumentProblems(
      [
        {
          path: ['reference', 'ref'],
          message:
            'the owner of this kind does not know it, or does not give it out; Canvas kinds says how its ref is written',
        },
      ],
      params,
    ),
  }),
}

const conflict = (called: Called, reason: ConflictReason, entry: Entry | undefined): Answer =>
  fail(CONFLICTS[reason](called, nameOf(entry)))

function notFound(entry: Entry): Answer {
  const [at, id] =
    'item' in entry ? (['item', entry.item] as const) : (['pile', entry.pile] as const)
  const takes = `there is no such ${at} on this canvas; Canvas look lists them`
  return fail({ kind: 'invalid', problems: [{ at, got: given(id), takes }] })
}

export function readAnswer<T>(
  called: Called,
  answer: ReadAnswer<T> | RequestInvalid | Readonly<{ kind: 'invalid'; where: InvalidWhere }>,
  done: (value: T) => unknown,
): Answer {
  switch (answer.kind) {
    case 'done':
      return completed(called, done(answer.value))
    case 'invalid':
      return notFitting(called, answer.where, 'path' in answer ? answer.path : [])
    case 'denied':
      return denied()
    case 'basis-unavailable':
      return silent()
  }
}

export function placeAnswer(called: Called, answer: PlaceAnswer): Answer {
  switch (answer.kind) {
    case 'done':
      return completed(called, answer.value)
    case 'no-change':
      return unchanged(called, { item: answer.item })
    case 'conflict':
      return conflict(called, answer.reason, undefined)
    case 'invalid':
      return notFitting(called, answer.where, answer.path)
    case 'denied':
      return denied()
    case 'basis-unavailable':
      return basisUnavailable(answer)
    case 'unknown':
      return unsettled()
  }
}

export function changeAnswer(called: Called, answer: ChangeAnswer): Answer {
  switch (answer.kind) {
    case 'done':
      return completed(called, answer.value)
    case 'no-change':
      return unchanged(called, {})
    case 'not-found':
      return notFound(answer.entry)
    case 'conflict':
      return conflict(called, answer.reason, answer.entry)
    case 'invalid':
      return notFitting(called, answer.where, answer.path)
    case 'denied':
      return denied()
    case 'basis-unavailable':
      return basisUnavailable(answer)
    case 'unknown':
      return unsettled()
  }
}
