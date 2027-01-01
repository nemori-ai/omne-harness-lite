import { hitlBackgroundWait } from '@omne-harness/human-intervention-tool'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolDecision } from '@omne-harness/tool-contract'
import {
  describedAdoption,
  type CallFailure,
  type CheckpointedToolExecutor,
  type ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import { z } from 'zod'
import { OWNER, tree, type ArgumentsOf } from './protocol.ts'
import { reach } from './reaching.ts'
import { refusalOf } from './refusals.ts'

const askedSchema = z.strictObject({ question: z.string(), options: z.array(z.string()) })
type Asked = Readonly<z.infer<typeof askedSchema>>
const stateAdoption = describedAdoption({
  owner: OWNER,
  name: 'asked-state',
  revision: '1',
  changes: 'What a suspended call asked the person.',
})

const CARD = 'question'
const MINE = 'mine'
const choice = (index: number): string => `choice-${String(index + 1)}`
const quoted = (text: string): string => JSON.stringify(text)

type Waits = Readonly<{ to: string; answers: string | null }>
/** One question, whole by itself: the person may read it on a phone, without the conversation. */
function cardOf({ question, options }: Asked, { to, answers }: Waits) {
  return {
    cardId: CARD,
    kind: 'question',
    title: question,
    description: answers === null ? `${to} 在等回话。` : `${to} 在等回话，说的是：${answers}`,
    declineConsequence: '助理不替你定，告诉他还说不准。',
    answerableOutside: true,
    options: [
      ...options.map((label, index) => ({
        id: choice(index),
        label,
        description: label,
      })),
      { id: MINE, label: '我自己跟他说', description: '助理不再答这一问。' },
    ],
  }
}

const NOT_AN_ANSWER: CallFailure = {
  kind: 'fault',
  what: 'what came back is not the answer to the question of this call',
  effect: 'done',
}
const UNANSWERED =
  'The user did not answer. If colleagues still wait, tell them you cannot say yet. Do not ask the same again right away.'
const responseSchema = z.object({
  answers: z
    .array(
      z.discriminatedUnion('kind', [
        z.object({ cardId: z.string(), kind: z.literal('selection'), optionId: z.string() }),
        z.object({ cardId: z.string(), kind: z.literal('text'), text: z.string() }),
        z.object({ cardId: z.string(), kind: z.literal('no-answer') }),
      ]),
    )
    .length(1),
})

/** What the person answered, for the agent to tell on. Undefined: it is no answer to this card. */
export function answerText(
  { question, options }: Asked,
  response: ToolDecision<unknown>,
): string | undefined {
  if (response.kind !== 'answer') return UNANSWERED
  const parsed = responseSchema.safeParse(response.value)
  const given = parsed.success ? parsed.data.answers[0] : undefined
  if (given === undefined) return undefined
  const told = (answer: string): string =>
    `You asked the user ${quoted(question)}. They answered: ${quoted(answer)}. Tell the colleagues who wait, in your own words.`
  if (given.kind === 'no-answer') return UNANSWERED
  if (given.kind === 'text') return told(given.text)
  if (given.optionId === MINE)
    return `You asked the user ${quoted(question)}. They tell the colleagues themselves: say nothing more about it.`
  const chosen = options.find((_label, index) => choice(index) === given.optionId)
  return chosen === undefined ? undefined : told(chosen)
}

function decoded(checkpoint: Uint8Array): Asked | undefined {
  try {
    return askedSchema.parse(JSON.parse(new TextDecoder().decode(checkpoint)))
  } catch {
    return undefined
  }
}

/** Puts a question before the person and waits for it in the background: the exchange goes on meanwhile, and an answer of the next day still counts. */
export const askingExecutor: CheckpointedToolExecutor<ArgumentsOf<'ask'>, string, null> = {
  checkpoint: {
    schema: { id: `${OWNER}/asked-state`, revision: '1', digest: stateAdoption.digest },
    codec: stateAdoption,
    maxBytes: 65_536,
  },
  async initial({ params }, _environment, context: ToolSegmentContext) {
    const reached = await reach(context)
    if ('failure' in reached) return reached
    const { im, tenant, session } = reached.ok
    const { question, options = [] } = params
    const waits = await im.preview(tenant, { text: question, answers: session })
    if (waits.kind === 'refused') return fail(refusalOf(waits.reason, session))
    if (waits.kind !== 'done')
      return fail({ kind: 'fault', what: 'the IM cannot be reached now', effect: 'none' })
    const asked = { question, options: [...options] }
    return succeed({
      kind: 'suspended' as const,
      state: new TextEncoder().encode(JSON.stringify(asked)),
      closedResult: UNANSWERED,
      wait: {
        kind: 'ask' as const,
        key: 'person',
        contract: hitlBackgroundWait,
        request: tree({ questions: [cardOf(asked, waits.value)] }),
      },
    })
  },
  async resume({ checkpoint, response }) {
    const asked = decoded(checkpoint)
    const text = asked && answerText(asked, response)
    return text === undefined
      ? fail(NOT_AN_ANSWER)
      : succeed({ kind: 'completed' as const, value: `done IM ask\n${text}` })
  },
}
