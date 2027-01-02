import { textBody } from './returns.ts'
import type { JsonValue } from '@omne-harness/json-text'
import { judgeMediaType, judgeModalities } from '@omne-harness/modality'
import { fail, succeed } from '@omne-harness/operation-result'
import { createToolMessageResultCodec } from '@omne-harness/tool'
import {
  toolsCapabilityOf,
  type CommandTable,
  type ToolCommandRelease,
  type ToolFailure,
  type ToolGate,
  type ToolResult,
} from '@omne-harness/tool-contract'
import {
  ToolCallError,
  commandGuide,
  defineCommandTool,
  defineToolOperation,
  describedAdoption,
  given,
  type CallFailure,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperation,
} from '@omne-harness/tool-contract/provider'
import { parseConstruction } from './protocol.ts'
import {
  presentInspection,
  presentSearch,
  presentUnfinished,
  tooLarge,
  toolsText,
} from './tools-presentation.ts'
import { oneProblem } from './argument-check.ts'
import { notTakenInTime, toolsFailure, uncarried, UNSHOWN } from './tools-failures.ts'
import {
  toolsCommands,
  toolsParameterCodec,
  toolsParameterContract,
  toolsProtocol,
  type ParsedToolsCommand,
} from './tools-protocol.ts'

const TOOLS_GATES: readonly ToolGate[] = [
  { id: 'discover', title: '发现', default: 'auto' },
  { id: 'forward', title: '转调', default: 'auto' },
]
const TOOLS_GATE_OF: Readonly<Record<(typeof toolsCommands)[number]['name'], string>> = {
  help: 'discover',
  search: 'discover',
  inspect: 'discover',
  read_result: 'discover',
  execute: 'forward',
}

const carrying = (command: string): { carries?: true } =>
  command === 'execute' ? { carries: true } : {}

const GUIDE =
  'Use one wrapped call: {"command":"search","params":{"query":"read files"}}. Search finds currently lawful nonresident tools. Ranking uses BM25 without historical call counts. With programmable set to true, search lists instead the tools a program can call now, for an agent with Code among its tools, the tools in your list too, and shows the functions of each. What a program can call and how is told here and nowhere else: search this way, or inspect one tool, before you write a call in a program. Resident tools require direct calls and cannot be executed through Tools. Inspect can describe either kind. Inspect the target command when you need its full parameter or return schema before execute. Pass only its business parameters as arguments. Execute calls a nonresident target through the tool runtime. Discovery and execution never add that target to the model tool list. A pending or unknown execute response is not completion: copy its recovery call exactly and do not execute a replacement. read_result result/body/attachment uses fixed tr1/tb1/ta1 references and tc1 next; invocation queries a target; forwarding recovers an existing original slot and may continue its original admission. Both search and read_result start at the beginning when after is left out or null. next=null ends only that traversal. Offloaded bodies use kind=body and return UTF-8 text pages. Native attachments use kind=attachment and return base64 bytes. A body may expire; not-found body/expired means its retained text is no longer readable. References grant no access. Ending observation does not cancel an execute request already accepted by the provider; its original preparation and admission can still finish. The target runtime owns admitted targets.'

export function createToolsAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<unknown, ToolMessageContentBlock>['createAuthor']> {
  const parsed = parseConstruction(construction, [
    {
      name: 'resultMaxBytes',
      kind: 'positive',
      required: true,
      description: 'Complete structured result UTF-8 JSON byte budget; no silent truncation.',
    },
    {
      name: 'outputModalities',
      kind: 'strings',
      required: true,
      description: 'Trusted adopted output modalities. The text release supplies ["text"].',
    },
  ])
  if ('failure' in parsed) return fail({ field: 'construction', reason: parsed.failure.reason })
  const modalities = judgeModalities(parsed.ok.strings('outputModalities'))
  if ('rejected' in modalities || !modalities.ok.includes('text'))
    return fail({
      field: 'outputModalities',
      reason: 'unique-supported-modalities-including-text-required',
    })
  const maximum = parsed.ok.number('resultMaxBytes', 0)
  const codec = createToolMessageResultCodec(maximum)
  const compatible = (value: ToolResult<ToolMessageContentBlock>) =>
    value.content.every(block => {
      if (block.kind === 'text') return true
      const media = judgeMediaType(block.ref.mediaType)
      return (
        'ok' in media && media.ok.modality !== null && modalities.ok.includes(media.ok.modality)
      )
    })
  const fits = (value: unknown) => {
    const encoded = codec.encode(value)
    return 'failure' in encoded ? encoded : codec.decode(encoded.ok)
  }
  // What a target gave back is carried as it is: its own declaration says which modalities it carries, and a
  // model that reads none of them was not offered it. A kept result read by its reference is judged here.
  const finish = ({ value, carried, unshown = UNSHOWN }: Executed) => {
    const fit = fits(value)
    if ('failure' in fit || !(carried || compatible(fit.ok))) throw new ToolCallError(unshown)
    return value
  }
  const returns = {
    kind: 'structured',
    value: { kind: 'tool-result', contract: codec.adoption },
    program: { kind: 'none' },
    body: textBody,
    offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
  } as const
  const menu: CommandTable = {
    name: 'Tools',
    encoding: 'wrapped',
    guide: GUIDE,
    commands: toolsCommands.map(command => ({
      name: command.name,
      summary: command.summary,
      parameters: { kind: 'declared', value: toolsParameterContract(command) },
      returns,
      ...carrying(command.name),
    })),
  }
  const commands: Record<
    string,
    {
      summary: string
      operation: ToolOperation<unknown, ToolMessageContentBlock>
      release: ToolCommandRelease
      readOnly: boolean
      carries?: true
    }
  > = {}
  for (const command of toolsCommands) {
    const made = defineToolOperation({
      parameters: { kind: 'declared', value: toolsParameterContract(command) },
      returns,
      author: {
        kind: 'structured',
        parameters: toolsParameterCodec(command.name),
        waits: [],
        codec,
        output: {
          adoption: toolsProtocol,
          check: ({ value }: { value: unknown }) => fits(value),
        },
        program: { kind: 'none' },
        executor: {
          execute: async (
            args: ParsedToolsCommand,
            _environment: unknown,
            context: ToolExecutionContext,
          ) => finish(await execute(args, context, menu, value => !('failure' in fits(value)))),
        },
      },
    })
    if ('failure' in made) return fail({ field: 'commands', reason: 'Tools operation rejected' })
    commands[command.name] = {
      summary: command.summary,
      operation: made.ok,
      release: { gate: TOOLS_GATE_OF[command.name] },
      // execute carries another call: whether it is read-only is read from its target.
      readOnly: command.name !== 'execute',
      ...carrying(command.name),
    }
  }
  const made = defineCommandTool({
    encoding: 'wrapped',
    guide: GUIDE,
    gates: TOOLS_GATES,
    commands,
    implementation: {
      description:
        'Discover, inspect, and invoke nonresident tools (your tool list shows only resident tools; additional capabilities, integrations, and external endpoints are only visible through Tools search), and read fixed tool results. Use help for exact parameters.',
      backgroundAllowed: false,
      declarations: {
        adoption: toolsProtocol,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: modalities.ok,
        settings: null,
      },
    },
  })
  return 'failure' in made
    ? fail({ field: 'commands', reason: 'Tools registration rejected' })
    : succeed(made.ok)
}

type Executed = Readonly<{
  value: ToolResult<ToolMessageContentBlock>
  carried: boolean
  /** Why there is no answer when the value cannot be shown. */
  unshown?: CallFailure
}>
const FIXED_READS: readonly string[] = ['result', 'body', 'attachment']

async function searchBounded(
  capability: NonNullable<ReturnType<typeof toolsCapabilityOf>>,
  asked: Extract<ParsedToolsCommand, { kind: 'search' }>,
  fitsResult: (value: ToolResult<ToolMessageContentBlock>) => boolean,
): Promise<ToolResult<ToolMessageContentBlock>> {
  const { limit: most, programmable } = asked.arguments
  const functions = programmable === true
  for (let limit = most; ; limit = Math.max(1, Math.floor(limit / 2))) {
    const answer = await capability.search({ ...asked.arguments, limit })
    if ('failure' in answer) throw new ToolCallError(toolsFailure(answer.failure, asked))
    const shown = presentSearch(answer.ok, functions, limit < most ? most : undefined)
    if (fitsResult(shown)) return shown
    const only = answer.ok.entries[0]
    if (limit === 1)
      return only === undefined ? shown : tooLarge(only.definition.name, answer.ok.next)
  }
}

async function execute(
  args: ParsedToolsCommand,
  context: ToolExecutionContext,
  menu: CommandTable,
  fitsResult: (value: ToolResult<ToolMessageContentBlock>) => boolean,
): Promise<Executed> {
  const own = (value: ToolResult<ToolMessageContentBlock>): Executed => ({ value, carried: false })
  if (args.kind === 'help') {
    if (args.command !== null && !menu.commands.some(command => command.name === args.command)) {
      const names = menu.commands.map(command => command.name).join(', ')
      const takes = `it takes one of ${names}; Tools inspect shows the commands of another tool`
      const problems = oneProblem('command', given(args.command), takes)
      throw new ToolCallError({ kind: 'invalid', problems })
    }
    return own(toolsText(commandGuide(menu, args.command ?? undefined)))
  }
  const refuse = (failure: ToolFailure): never => {
    throw new ToolCallError(toolsFailure(failure, args))
  }
  const capability = toolsCapabilityOf(context)
  if (capability === undefined)
    return refuse({
      kind: 'unavailable',
      dependency: 'tools-capability',
      diagnostic: 'the tools of this session cannot be reached from this call',
    })
  switch (args.kind) {
    case 'search':
      return own(await searchBounded(capability, args, fitsResult))
    case 'inspect': {
      const answer = await capability.inspect(args.arguments)
      return 'failure' in answer ? refuse(answer.failure) : own(presentInspection(answer.ok))
    }
    case 'execute': {
      const answer = await capability.execute(args.arguments)
      if (answer.kind === 'rejected') return refuse(answer.failure)
      if (answer.kind === 'not-executed')
        throw new ToolCallError(notTakenInTime(args.arguments.name))
      if (answer.kind !== 'completed') return { value: presentUnfinished(answer), carried: true }
      return {
        value: answer.value,
        carried: true,
        unshown: uncarried(args.arguments.name, answer),
      }
    }
    case 'read_result':
      return {
        value: await capability.readResult(args.arguments),
        carried: !FIXED_READS.includes(args.arguments.kind),
      }
  }
}

export const toolsToolModule: ToolImplementationModule<unknown, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/tool-definitions',
    name: 'Tools',
    revision: '2',
    returns: 'Published raw value, model body and system offloading policy.',
    commands: toolsCommands,
  }),
  createAuthor: createToolsAuthor,
}
