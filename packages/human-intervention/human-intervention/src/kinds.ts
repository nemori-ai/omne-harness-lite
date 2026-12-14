import type { Question, Reply } from './values.ts'

type Cases<Union extends Readonly<{ kind: string }>, Result> = {
  readonly [Kind in Union['kind']]: (value: Extract<Union, Readonly<{ kind: Kind }>>) => Result
}

/** Branches on the kind of a card. A kind without a case does not compile. */
export function byQuestionKind<Result>(question: Question, cases: Cases<Question, Result>): Result {
  return (cases[question.kind] as (value: Question) => Result)(question)
}

/** Branches on the kind of a reply. A kind without a case does not compile. */
export function byReplyKind<Result>(reply: Reply, cases: Cases<Reply, Result>): Result {
  return (cases[reply.kind] as (value: Reply) => Result)(reply)
}
