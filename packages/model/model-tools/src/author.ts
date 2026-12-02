import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { CommandTable, ToolGate, ToolProgramAccess } from '@omne-harness/tool-contract'
import { z } from 'zod'
import {
  commandGuide,
  defineCommandTool,
  defineToolOperation,
  describedAdoption,
  type ToolExecutionContext,
  type ToolExecutor,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperation,
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import { callExecutor } from './calling.ts'
import { callWait } from './contract.ts'
import { modelsOf } from './port.ts'
import { answerParts, answerReturns, programAccessOf, said, type Said } from './program.ts'
import {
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

const MODELS_GATES: readonly ToolGate[] = [
  { id: 'read', title: '查看模型', default: 'auto' },
  { id: 'call', title: '调用模型', default: 'ask' },
]
const MODELS_GATE_OF: Readonly<Record<ModelsCommandName, string>> = {
  help: 'read',
  providers: 'read',
  search: 'read',
  inspect: 'read',
  chat: 'call',
  decide: 'call',
}

const ENCODING = 'wrapped' as const
const UNREACHABLE =
  'the models of this tenant cannot be reached from this call now. Try again later.'

const guide = [
  'Models reads the models of this tenant the way a person sees them in the model list: search lists the candidates of a kind with whether each can be used and why not; inspect gives the facts of one model; providers gives the providers and whether each has a usable key.',
  'A model you cannot use says why: not enabled, no key, a modality it does not take, locked, or out of your scope. The tenant turns models on and sets keys; Models only reads them.',
  'The price of a call is not known before it: its cost is recorded after it. Live models are listed, but a live call is started by a live loop, not by Models.',
  'chat asks one model one question without tools. maxOutputTokens counts the reasoning of a reasoning model too: a small one can end the call before any text, and the result then says the model stopped at its limit.',
  'decide asks a decision model typed questions about one material, for example {"model": "<a decisions model>", "ask": {"state": "The build passed on the last commit.", "questions": {"passed": {"type": "noul"}, "verdict": {"type": "choice", "criteria": {"ship": "safe to release", "hold": "needs more work"}}}}}. A noul question is answered with a probability that it holds, a choice question with one option name, a score question with a score.',
  'A failure starts with its reason, then says what to do.',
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
  if (source === undefined) return fail({ reason: UNREACHABLE })
  switch (args.command) {
    case 'providers':
      return listProviders(source)
    case 'search':
      return searchModels(source, args.params)
    case 'inspect':
      return inspectModel(source, args.params)
    case 'chat':
    case 'decide':
      return fail({ reason: `${args.command} runs through its checkpoint executor` })
  }
}

/** A failed answer is thrown with its reason: the call fails with that reason as its result. */
export const modelsExecutor = {
  async execute(
    args: ModelsArguments,
    _environment: null,
    context: ToolExecutionContext,
  ): Promise<Said> {
    const answer = await answerOf(args, context)
    if ('failure' in answer) throw new Error(answer.failure.reason)
    if (args.command === 'help') return { text: answer.ok.head }
    return said(answer.ok.head, answer.ok.data, modelsOf(context)?.byProgram === true)
  },
}

const constructionSchema = z.strictObject({ resultMaxBytes: z.int().min(64) })

type Operation = ToolOperation<null, ToolMessageContentBlock>
type Declared = Extract<ToolOperationParameters, { kind: 'declared' }>

const isCall = (name: ModelsCommandName) => name === 'chat' || name === 'decide'

function operationOf(name: ModelsCommandName, maximum: number) {
  return defineToolOperation<ModelsArguments, Said, null, ToolMessageContentBlock, Declared>({
    parameters: { kind: 'declared', value: modelsContract(name) },
    returns: answerReturns(name, textBody),
    author: {
      kind: 'ordinary',
      parameters: modelsParameterCodec(name),
      waits: isCall(name) ? [callWait] : [],
      executor: (isCall(name) ? callExecutor : modelsExecutor) as ToolExecutor<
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
      program: ToolProgramAccess
      readOnly: boolean
    }
  > = {}
  for (const name of modelsCommandNames) {
    const operation = operationOf(name, read.data.resultMaxBytes)
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    operations[name] = {
      summary: modelsSummaries[name],
      operation: operation.ok,
      release: { gate: MODELS_GATE_OF[name] },
      program: programAccessOf(name),
      readOnly: MODELS_GATE_OF[name] === 'read',
    }
  }
  const author = defineCommandTool({
    gates: MODELS_GATES,
    implementation: {
      description:
        'Find the models of this tenant and what each takes, gives and costs to count; see whether each can be used now.',
      backgroundAllowed: false,
      declarations: {
        adoption: modelsAdoption,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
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
