import {
  askIdOf,
  short,
  type Ask,
  type AskId,
  type Let,
  type Replied,
} from '@omne-harness/long-run-contract'
import type { ToolDecision } from '@omne-harness/tool-contract'
import { z } from 'zod'
import type { ArgumentsOf } from './protocol.ts'

/** What a suspended call keeps to read the answer by: which asks its cards are about, and what each choice meant. */
const askedSchema = z.strictObject({
  asks: z.array(
    z.strictObject({
      ask: z.templateLiteral(['R', z.int().positive()]),
      options: z.array(z.string()),
      ifNoAnswer: z.string(),
      lets: z.boolean(),
    }),
  ),
  /** What the call did before it began to wait. */
  before: z.string(),
})
export type Asked = Readonly<z.infer<typeof askedSchema>>
type AskedOne = Asked['asks'][number]

const LET = 'let'
const KEEP = 'keep'
const choice = (index: number): string => `choice-${String(index + 1)}`
const TITLE = 256

type Question = Extract<ArgumentsOf<'wait'>['params']['for'], { person: unknown }>['person']

/** The question of the agent, as it wrote it; the card also says which ask it is about. */
export function questionCard(ask: Ask, { question, options, ifNoAnswer }: Question) {
  const card = {
    cardId: askIdOf(ask.no),
    kind: 'question',
    title: question,
    description: `关系到这一条：${ask.says}`,
    declineConsequence: ifNoAnswer,
    options: options.map((label, index) => ({
      id: choice(index),
      label,
      description: '照这个办。',
    })),
  } as const
  return {
    card,
    asked: { ask: askIdOf(ask.no), options, ifNoAnswer, lets: false } satisfies AskedOne,
  }
}

/** What only the person lets happen, with what stands beside what would: they see both before they choose. */
export function letCard(ask: Ask, lets: Let) {
  const id = askIdOf(ask.no)
  const isDrop = lets.kind === 'drop'
  const title = isDrop ? `这条不要了：${ask.says}` : `这条放宽：${ask.says}`
  const card = {
    cardId: id,
    kind: 'question',
    title: short(title, TITLE),
    description: isDrop
      ? `原来要的：${ask.says}\n\n拿掉之后，不再做，也不再核。`
      : `原来要的：${ask.says}\n\n改成：${lets.says}`,
    declineConsequence: '不改，照原来要的做。',
    options: [
      { id: KEEP, label: '不改', description: '照原来要的做。' },
      {
        id: LET,
        label: isDrop ? '不要了' : '照新的来',
        description: isDrop ? '这条拿掉。' : '以后照改过的做。',
      },
    ],
  } as const
  return { card, asked: { ask: id, options: [], ifNoAnswer: '', lets: true } satisfies AskedOne }
}

const answerOf = <S extends z.ZodRawShape>(shape: S) => z.object({ cardId: z.string(), ...shape })
const responseSchema = z.object({
  answers: z.array(
    z.discriminatedUnion('kind', [
      answerOf({ kind: z.literal('selection'), optionId: z.string() }),
      answerOf({ kind: z.literal('text'), text: z.string() }),
      answerOf({ kind: z.literal('no-answer') }),
    ]),
  ),
})
type Given = z.infer<typeof responseSchema>['answers'][number]

function replyOf(one: AskedOne, given: Given | undefined): Replied['reply'] {
  if (given?.kind === 'text') return { kind: 'said', what: given.text }
  if (one.lets)
    return { kind: given?.kind === 'selection' && given.optionId === LET ? 'let' : 'kept' }
  const chosen =
    given?.kind === 'selection'
      ? one.options.find((_label, index) => choice(index) === given.optionId)
      : undefined
  return {
    kind: 'said',
    what: chosen ?? `They did not answer. You said what you would then do: ${one.ifNoAnswer}`,
  }
}

/** What the person answered, ask by ask. Undefined: this is no answer to these cards. */
export function repliesOf(
  { asks }: Asked,
  response: ToolDecision<unknown>,
): readonly Replied[] | undefined {
  if (response.kind !== 'answer')
    return asks.map(one => ({ ask: one.ask, reply: replyOf(one, undefined) }))
  const parsed = responseSchema.safeParse(response.value)
  if (!parsed.success) return undefined
  const { answers } = parsed.data
  return asks.map(one => ({
    ask: one.ask,
    reply: replyOf(
      one,
      answers.find(({ cardId }) => cardId === one.ask),
    ),
  }))
}

export const answeredLine = (ask: AskId, reply: Replied['reply']): string =>
  reply.kind === 'said'
    ? `${ask}: the person answered: ${reply.what}`
    : `${ask}: the person ${reply.kind === 'let' ? 'let it be so' : 'keeps it as it was'}.`

export const encodeAsked = (asked: Asked): Uint8Array =>
  new TextEncoder().encode(JSON.stringify(asked))
export function decodeAsked(checkpoint: Uint8Array): Asked | undefined {
  try {
    return askedSchema.parse(JSON.parse(new TextDecoder().decode(checkpoint)))
  } catch {
    return undefined
  }
}
