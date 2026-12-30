import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type {
  CommandTable,
  ToolCommandBackground,
  ToolGate,
  ToolProgramAccess,
} from '@omne-harness/tool-contract'
import { z } from 'zod'
import {
  commandGuide,
  ToolCallError,
  defineCommandTool,
  type CheckpointedToolExecutor,
  defineToolOperation,
  describedAdoption,
  type ToolExecutionContext,
  type ToolExecutor,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperation,
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import { callExecutor, generateExecutor } from './calling.ts'
import { callWait } from './contract.ts'
import { generatedCodec, generatedOutput, type Generated } from './generating.ts'
import { NOT_CONNECTED } from './listing.ts'
import { modelsOf } from './port.ts'
import {
  answerParts,
  answerReturns,
  programAccessOf,
  programContract,
  renderedReturns,
  said,
  type Said,
} from './program.ts'
import {
  CALL_COMMANDS,
  OWNER,
  modelsAdoption,
  modelsCommandNames,
  modelsContract,
  modelsParameterCodec,
  modelsSummaries,
  type ModelsArguments,
  type ModelsCommandName,
} from './protocol.ts'
import { inspectModel, listProviders, searchModels, type Answer } from './queries.ts'
import { modelsSettings } from './settings.ts'

const MODELS_GATES: readonly ToolGate[] = [
  { id: 'read', title: '查看模型', default: 'auto' },
  { id: 'call', title: '调用模型', default: 'ask' },
]
const MODELS_GATE_OF: Readonly<Record<ModelsCommandName, string>> = {
  help: 'read',
  providers: 'read',
  search: 'read',
  inspect: 'read',
  generate: 'call',
  chat: 'call',
  decide: 'call',
  embed: 'call',
  rerank: 'call',
}

const ENCODING = 'wrapped' as const
/** A generation takes long and its products come back to the session: it never holds the turn. */
const GENERATE_IN_BACKGROUND: ToolCommandBackground = { unless: [], start: 'launch' }
/** A question starts in front unless the call says otherwise, and may go on in the background. */
const BACKGROUND_OF: Readonly<Partial<Record<ModelsCommandName, ToolCommandBackground>>> = {
  generate: GENERATE_IN_BACKGROUND,
  chat: { unless: [] },
  decide: { unless: [] },
  embed: { unless: [] },
  rerank: { unless: [] },
}

const guide = [
  'Models reads the models of this tenant the way a person sees them in the model list: search lists the candidates of a kind with whether each can be used and why not; inspect gives the facts of one model; providers gives the providers and whether each has a usable key.',
  'A model you cannot use says why: not enabled, no key (no-key), a modality it does not take, locked, or out of your scope. The tenant turns models on and sets keys; Models only reads them.',
  'What a call will cost is not known before it: the prices in the card of a generation model are for an estimate, and the receipt gives what was spent. Live models are listed, but a live call is started by a live loop, not by Models.',
  'chat asks one model one question without tools. reasoningEffort sets how hard it thinks: search and inspect give the reasoningEfforts each model has, an empty list means it takes none, and one it lacks is refused with the ones it has. A higher one is slower and costs more. maxOutputTokens counts the reasoning of a reasoning model too: a small one can end the call before any text, and the result then says the model stopped at its limit. output is a JSON Schema the provider holds the reply to: the reply is then JSON text of that shape. Its keywords are type, properties, required, additionalProperties, items, enum and description; a model that takes no output schema refuses the call and says so.',
  'generate makes an image, a video or a recording with a generation model. search lists the tasks each model does. Inspect a model before your first call to it, and copy the example of the task: the card gives what each parameter takes, what each medium is for and how the prompt names it, what happens when a parameter is left out, how the prompt is written, what goes wrong, and prices. A call it refuses costs nothing and lists all that is wrong. Its media parameters take content references from a receipt, the conversation, or, with Files among your tools, its open. sourceVideo and sourceAudio are the one medium to work on: the video to edit, extend, dub, translate or lip-sync, the recording to split or transcribe. images, videos and audios are references a new product follows; firstFrame and lastFrame are the ends of a video. A model that edits pictures takes the one to edit in images. inspect says which a model takes, how many, how large, and which cannot be given together. It runs in the background from the start: give it an intent, then go on; its result wakes you as a reminder. The person sees the products; you get a receipt with the content reference and facts of each, and the usage and cost. Pass a reference on as media, for example to chat, to have a model look at it, or to another generate. Do not poll and do not generate the same thing again.',
  'When you ask several chats about the same material, put what they share in opening, word for word the same, and only what differs in prompt and media; keep the model and the system the same too, or nothing is shared. The opening must be long, more than about 1,000 tokens, to be kept at all. Set opening.again=true on every one of them when at least two more come after the first. What that is worth depends on the provider. One that keeps only what it is told to charges the first call about twice the plain price for the opening and the later ones about a tenth, and keeps it an hour after its last use: with one more call you lose, with two more you save, and an opening nobody asks again costs double. One that keeps every request by itself, for half a minute to some tens of minutes, charges the same with again or without: again only lets one of several calls sent at once go first, so that the others read what it left. went says what was read from the cache and what was written: written above 0 on every call of a set means the openings are not the same.',
  'decide asks a decision model typed questions about one material, for example {"model": "<a decisions model>", "ask": {"state": "The build passed on the last commit.", "questions": {"passed": {"type": "noul", "instructions": "Did the build pass?"}, "verdict": {"type": "choice", "instructions": "Is it ready to ship?", "criteria": {"ship": "safe to release", "hold": "needs more work"}}}}}. Each question needs instructions that say what to judge: decision models refuse a question without them. A noul question is answered with a probability that it holds, a choice question with one option name, a score question with a score.',
  'rerank puts documents in order by how well they match a query: use it to pick a few out of many before reading them. Its scores order one call; they are no measure of how good a match is. embed places items in a space where like is near like: the answer tells which items are nearest to each other, and only a program gets the vectors, as lists of numbers of length one, so that a sum of products is their likeness. Vectors of two calls compare only where both name the same space and dimensions. inspect says what a model takes: its kinds of items, how many, its purposes and what it does with a text that is too long.',
  'chat, decide, embed and rerank take an intent and wait in the foreground. Set run_in_background=true when the next step does not need the answer, or to ask several models at once. A call that has waited long, or that a new message overtakes, moves to the background by itself and goes on there: its answer comes as a system reminder, so do not ask the same question again. With BkgToolCalls among your tools, it lists these calls, reads them and stops them. The answer says in went how the question really went: which way gave it, how long it took and what it cost.',
  'A failure says first whether the call ran, then why, what it cost and what to do. Read that before you send a call again: every one of these commands is a new call each time.',
].join('\n\n')

const textBody = {
  kind: 'text',
  codec: describedAdoption({
    owner: OWNER,
    name: 'utf8-text-body',
    revision: '1',
    encoding: 'UTF-8',
  }),
} as const

const menu: CommandTable = {
  name: 'Models',
  encoding: ENCODING,
  guide,
  commands: modelsCommandNames.map(name => ({
    name,
    summary: modelsSummaries[name],
    parameters: { kind: 'declared', value: modelsContract(name) },
    returns: answerReturns(name, textBody),
  })),
}

async function answerOf(
  args: ModelsArguments,
  context: Pick<ToolExecutionContext, 'signal'>,
): Promise<Answer> {
  if (args.command === 'help')
    return succeed({
      head: `done Models help${args.params.name === undefined ? '' : ` ${args.params.name}`}\n${commandGuide(menu, args.params.name)}`,
      data: null,
    })
  const source = modelsOf(context)
  if (source === undefined) return fail(NOT_CONNECTED)
  switch (args.command) {
    case 'providers':
      return listProviders(source)
    case 'search':
      return searchModels(source, args.params)
    case 'inspect':
      return inspectModel(source, args.params)
    case 'generate':
    case 'chat':
    case 'decide':
    case 'embed':
    case 'rerank':
      return fail({ kind: 'fault', what: 'it runs in two segments, not in one', effect: 'none' })
  }
}

export const modelsExecutor = {
  async execute(
    args: ModelsArguments,
    _environment: null,
    context: ToolExecutionContext,
  ): Promise<Said> {
    const answer = await answerOf(args, context)
    if ('failure' in answer) throw new ToolCallError(answer.failure)
    if (args.command === 'help') return { text: answer.ok.head }
    return said(answer.ok.head, answer.ok.data, modelsOf(context)?.byProgram === true)
  },
}

/** An answer one result cannot hold is asked for again in parts. */
const held = (maximum: number): typeof modelsExecutor => ({
  async execute(args, environment, context) {
    const answer = await modelsExecutor.execute(args, environment, context)
    const size = Buffer.byteLength(answer.text)
    if (size <= maximum) return answer
    throw new ToolCallError({
      kind: 'ungiven',
      why: `it takes ${String(size)} bytes and one result holds ${String(maximum)}`,
      read: `Models ${args.command} narrowed: search takes kind, input and output; inspect takes kind and values`,
    })
  },
})

const constructionSchema = z.strictObject({ resultMaxBytes: z.int().min(64) })

type Operation = ToolOperation<null, ToolMessageContentBlock>
type Declared = Extract<ToolOperationParameters, { kind: 'declared' }>

const isCall = (name: ModelsCommandName) => CALL_COMMANDS.some(command => command === name)

/** generate renders its own result: the images go to the person as blocks, its receipt to the model. */
function generateOperation(maximum: number) {
  return defineToolOperation<ModelsArguments, Generated, null, ToolMessageContentBlock, Declared>({
    parameters: { kind: 'declared', value: modelsContract('generate') },
    returns: renderedReturns('generate', textBody, generatedCodec(maximum).adoption),
    author: {
      kind: 'structured',
      parameters: modelsParameterCodec('generate'),
      waits: [callWait],
      executor: generateExecutor as CheckpointedToolExecutor<ModelsArguments, Generated, null>,
      codec: generatedCodec(maximum),
      output: generatedOutput(maximum),
      program: programContract('generate'),
    },
  })
}

function operationOf(name: ModelsCommandName, maximum: number) {
  if (name === 'generate') return generateOperation(maximum)
  return defineToolOperation<ModelsArguments, Said, null, ToolMessageContentBlock, Declared>({
    parameters: { kind: 'declared', value: modelsContract(name) },
    returns: answerReturns(name, textBody),
    author: {
      kind: 'ordinary',
      parameters: modelsParameterCodec(name),
      waits: isCall(name) ? [callWait] : [],
      executor: (isCall(name) ? callExecutor(maximum) : held(maximum)) as ToolExecutor<
        ModelsArguments,
        Said,
        null
      >,
      ...answerParts(name, maximum),
    },
  })
}

export function createModelsAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const read = constructionSchema.safeParse(JSON.parse(writeJsonText(construction)))
  if (!read.success)
    return fail({ field: 'construction', reason: 'Models takes only resultMaxBytes, at least 64' })
  const operations: Record<
    string,
    {
      summary: string
      operation: Operation
      release: Readonly<{ gate: string }>
      background?: ToolCommandBackground
      program: ToolProgramAccess
      readOnly: boolean
    }
  > = {}
  for (const name of modelsCommandNames) {
    const operation = operationOf(name, read.data.resultMaxBytes)
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    const background = BACKGROUND_OF[name]
    operations[name] = {
      summary: modelsSummaries[name],
      operation: operation.ok,
      release: { gate: MODELS_GATE_OF[name] },
      program: programAccessOf(name),
      readOnly: MODELS_GATE_OF[name] === 'read',
      ...(background === undefined ? {} : { background }),
    }
  }
  const author = defineCommandTool({
    gates: MODELS_GATES,
    implementation: {
      description:
        'Discover and inspect the models of this tenant; ask a model a question, run structured decisions, rank or embed texts and media, or generate media (image, video, speech) with one.',
      backgroundAllowed: true,
      declarations: {
        adoption: modelsAdoption,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        // The images of generate are for the person: the model perceives only text from Models.
        outputModalities: ['text'],
        settings: modelsSettings,
      },
    },
    encoding: ENCODING,
    guide,
    commands: operations,
  })
  return 'failure' in author
    ? fail({ field: 'commands', reason: JSON.stringify(author.failure) })
    : author
}

export const modelsToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: OWNER,
    name: 'Models',
    revision: '1',
    changes:
      'Read the model view of the tenant of the call: providers, candidates by need, and the facts of one model.',
  }),
  createAuthor: createModelsAuthor,
}
