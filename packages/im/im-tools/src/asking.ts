import { hitlBackgroundWait } from '@omne-harness/human-intervention-tool'
import type { Preview } from '@omne-harness/im-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolDecision } from '@omne-harness/tool-contract'
import {
  describedAdoption,
  type CallFailure,
  type CheckpointedToolExecutor,
  type ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import { z } from 'zod'
import { OWNER, tree, type ArgumentsOf } from './protocol.ts'
import type { Reached } from './port.ts'
import { reach } from './reaching.ts'
import { refusalOf } from './refusals.ts'

const jobSchema = z.strictObject({
  wanted: z.string(),
  quoted: z.strictObject({ by: z.string(), text: z.string() }).nullable(),
  hasPlace: z.boolean(),
  isMadeThere: z.boolean().optional(),
})
type Job = Readonly<z.infer<typeof jobSchema>>
const askedSchema = z.strictObject({
  question: z.string(),
  options: z.array(z.string()),
  /** What a colleague wants made, where that is what is asked. */
  job: jobSchema.optional(),
})
type Asked = Readonly<z.infer<typeof askedSchema>>
const stateAdoption = describedAdoption({
  owner: OWNER,
  name: 'asked-state',
  revision: '1',
  changes: 'What a suspended call asked the person.',
})

const CARD = 'question'
const MINE = 'mine'
const START = 'start'
const NO = 'no'
const choice = (index: number): string => `choice-${String(index + 1)}`
const quoted = (text: string): string => JSON.stringify(text)

type Waits = Readonly<{ to: string; answers: string | null }>
type Option = Readonly<{ id: string; label: string; description: string }>
const startIt = (isMadeThere: boolean): Option => ({
  id: START,
  label: '开工',
  description: isMadeThere
    ? '助理另起一段对话，直接在这个工作区里做，做完先给你看，你放行了才交给他。这之前，看得到这个工作区的答话都先给你看，不自己回。'
    : '助理另起一段对话，在这个工作区的一份副本里做，做完先给你看。你放行了才交给他，改的文件也才合进工作区。',
})
const jobOptions = ({ hasPlace, isMadeThere = false }: Job): readonly Option[] => [
  ...(hasPlace ? [startIt(isMadeThere)] : []),
  { id: NO, label: '不做', description: '告诉他这份做不了。' },
]
const WITHOUT_PLACE = '代答说明里没选工作区，助理没有地方做：要做，请你自己安排。'

/** One question, whole by itself: the person may read it on a phone, without the conversation. */
function cardOf({ question, options, job }: Asked, { to, answers }: Waits) {
  const waits = answers === null ? `${to} 在等回话。` : `${to} 在等回话，说的是：${answers}`
  const wants = job && [`他要的是：${job.wanted}`, ...(job.hasPlace ? [] : [WITHOUT_PLACE])]
  return {
    cardId: CARD,
    kind: 'question',
    title: question,
    description: [waits, ...(wants ?? [])].join('\n'),
    declineConsequence: '助理不替你定，告诉他还说不准。',
    answerableOutside: true,
    options: [
      ...(job === undefined
        ? options.map((label, index) => ({ id: choice(index), label, description: label }))
        : jobOptions(job)),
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
const STARTED =
  'The user let it be made. That is done in a conversation of its own, and what comes of it comes back to this one by itself once the user let it go. Tell the colleagues that it is being made, and promise no time.'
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

type Given = z.infer<typeof responseSchema>['answers'][number]
/** What came back to this card; null: nobody answered; undefined: it is no answer to it. */
function givenIn(response: ToolDecision<unknown>): Given | null | undefined {
  if (response.kind !== 'answer') return null
  const parsed = responseSchema.safeParse(response.value)
  const given = parsed.success ? parsed.data.answers[0] : undefined
  return given?.kind === 'no-answer' ? null : given
}
const startsIt = ({ job }: Asked, given: Given | null | undefined): boolean =>
  job?.hasPlace === true && given?.kind === 'selection' && given.optionId === START

/** What the person answered, for the agent to tell on. Undefined: it is no answer to this card. */
export function answerText(
  { question, options, job }: Asked,
  response: ToolDecision<unknown>,
): string | undefined {
  const given = givenIn(response)
  if (given === undefined) return undefined
  if (given === null) return UNANSWERED
  const told = (answer: string): string =>
    `You asked the user ${quoted(question)}. They answered: ${quoted(answer)}. Tell the colleagues who wait, in your own words.`
  if (given.kind === 'no-answer') return UNANSWERED
  if (given.kind === 'text')
    return job === undefined
      ? told(given.text)
      : `${told(given.text)} Nothing was started by that: where they want it made as they wrote, ask again with work, in their words.`
  if (given.optionId === MINE)
    return `You asked the user ${quoted(question)}. They tell the colleagues themselves: say nothing more about it.`
  if (job !== undefined)
    return given.optionId === NO
      ? `You asked the user ${quoted(question)}. They do not want it made: tell the colleagues that you cannot do it.`
      : undefined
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

const NO_OPTIONS: CallFailure = {
  kind: 'invalid',
  problems: [
    {
      at: 'options',
      got: null,
      takes: 'nothing where work is given: the user picks whether it is made',
    },
  ],
}
const AWAY_NOW: CallFailure = {
  kind: 'fault',
  what: 'the IM cannot be reached now',
  effect: 'none',
}
const NOT_KNOWN_STARTED: CallFailure = {
  kind: 'unknown',
  what: 'it was started; asked again, it may be made twice',
  look: null,
}
/** What a colleague wants made, with their words and whether there is where to make it. */
async function jobOf(
  { im, tenant, session }: Reached,
  wanted: string,
  { answers, by = '' }: Preview,
): Promise<Outcome<Job, CallFailure>> {
  const place = await im.placeOf(tenant, session)
  if (place.kind === 'refused') return fail(refusalOf(place.reason, session))
  return place.kind === 'done'
    ? succeed({
        wanted,
        quoted: answers === null ? null : { by, text: answers },
        hasPlace: place.value !== 'none',
        ...(place.value === 'workspace' ? { isMadeThere: true } : {}),
      })
    : fail(AWAY_NOW)
}
async function starts(
  { wanted, quoted }: Job,
  context: ToolSegmentContext,
): Promise<Outcome<null, CallFailure>> {
  const reached = await reach(context)
  if ('failure' in reached) return reached
  const { im, tenant, session, call } = reached.ok
  const started = await im.start(tenant, { id: call, session, wanted, quoted }).catch(() => null)
  if (started === null) return fail(NOT_KNOWN_STARTED)
  if (started.kind === 'done') return succeed(null)
  return fail(started.kind === 'refused' ? refusalOf(started.reason, session) : AWAY_NOW)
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
    const { question, options = [], work } = params
    if (work !== undefined && options.length > 0) return fail(NO_OPTIONS)
    const waits = await im.preview(tenant, { text: question, answers: session })
    if (waits.kind === 'refused') return fail(refusalOf(waits.reason, session))
    if (waits.kind !== 'done') return fail(AWAY_NOW)
    const job = work === undefined ? null : await jobOf(reached.ok, work, waits.value)
    if (job !== null && 'failure' in job) return job
    const asked = { question, options: [...options], ...(job === null ? {} : { job: job.ok }) }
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
  async resume({ checkpoint, response }, _environment, context: ToolSegmentContext) {
    const asked = decoded(checkpoint)
    if (asked?.job !== undefined && startsIt(asked, givenIn(response))) {
      const started = await starts(asked.job, context)
      return 'failure' in started
        ? started
        : succeed({ kind: 'completed' as const, value: `done IM ask\n${STARTED}` })
    }
    const text = asked && answerText(asked, response)
    return text === undefined
      ? fail(NOT_AN_ANSWER)
      : succeed({ kind: 'completed' as const, value: `done IM ask\n${text}` })
  },
}
