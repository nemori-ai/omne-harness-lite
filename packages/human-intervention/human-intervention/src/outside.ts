import { z } from 'zod'
import { byQuestionKind } from './kinds.ts'
import type { Question, Reply } from './values.ts'

/** Where an answer came from when it was not given in the application. Only the assembly writes it into a command. */
export const AnsweredFromSchema = z
  .strictObject({ kind: z.literal('outside'), platform: z.string().min(1).max(256) })
  .readonly()
export type AnsweredFrom = z.infer<typeof AnsweredFromSchema>

const never = (): boolean => false

/** Whether an answer may come from outside: the card says so, and a release goes no further than this one call. */
export const mayAnswerOutside = (question: Question, reply: Reply): boolean =>
  byQuestionKind(question, {
    question: ({ answerableOutside }) => answerableOutside === true && reply.kind !== 'form',
    release: ({ answerableOutside, options }) =>
      answerableOutside === true &&
      reply.kind === 'selection' &&
      options.some(({ id, lasting }) => id === reply.optionId && !lasting),
    extension: never,
    form: never,
  })
