import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import { describe as describeShape } from '@omne-harness/shape'
import type { CommandTable, ToolCommandRelease, ToolGate } from '@omne-harness/tool-contract'
import { z } from 'zod'
import {
  ToolCallError,
  commandGuide,
  defineCommandTool,
  defineToolOperation,
  describedAdoption,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperation,
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import {
  HANDLERS,
  facesOf,
  revisionOf,
  type Handler,
  type Reaching,
  type Ready,
} from './commands.ts'
import { extensionsSourceOf, type ExtensionsCallSource } from './port.ts'
import {
  extensionsAdoption,
  extensionsCommandNames,
  extensionsContract,
  extensionsParameterCodec,
  extensionsSummaries,
  tree,
  type ArgumentsOf,
  type ExtensionsArguments,
  type ExtensionsCommandName,
} from './protocol.ts'
import { describeWrite } from './release.ts'
import { TOOL, closed, done, silent, wrong, type Answer } from './results.ts'
import { HOW, noCategory } from './text.ts'

const GATES: readonly ToolGate[] = [
  { id: 'read', title: '查看', default: 'auto' },
  { id: 'change', title: '改动', default: 'auto' },
  { id: 'run-code', title: '装上会运行的代码', default: 'auto' },
  { id: 'connect-source', title: '接入一个信源', default: 'ask' },
  { id: 'change-let-through', title: '改一份你放行过的', default: 'ask', ceiling: 'ask' },
  { id: 'export', title: '取到工作区', default: 'auto' },
  { id: 'configure', title: '改设置', default: 'ask' },
  { id: 'clear-data', title: '清数据', default: 'ask' },
]
/** Export changes no asset but writes into the workspace: it has a gate of its own. */
type WritingGate = 'change' | 'run-code' | 'export' | 'configure' | 'clear-data'
const GATE_OF: Readonly<Partial<Record<ExtensionsCommandName, WritingGate>>> = {
  publish: 'change',
  install: 'run-code',
  enable: 'change',
  disable: 'change',
  remove: 'change',
  export: 'export',
  configure: 'configure',
  'clear-data': 'clear-data',
}
/** A publish or an enable goes through the gate of what brings says it brings; unsaid, the gate written first (AS-31). */
const BY_BRINGS: ToolCommandRelease = {
  gates: ['connect-source', 'change-let-through', 'run-code', 'change'],
  select: {
    field: 'brings',
    cases: [
      { value: 'leave', gate: 'change-let-through' },
      { value: 'source', gate: 'connect-source' },
      { value: 'code', gate: 'run-code' },
      { value: 'data', gate: 'change' },
    ],
    otherwise: 'connect-source',
  },
}
const RELEASE_OF = (name: ExtensionsCommandName, gate: string): ToolCommandRelease =>
  name === 'publish' || name === 'enable' ? BY_BRINGS : { gate }
const ENCODING = 'wrapped' as const
const encoder = new TextEncoder()
const utf8 = (text: string) => encoder.encode(text)

const description =
  "Manage what extends this system for the acting tenant, in every category the system has now: publish one from a directory or a body, ask what it would change, see whether it is in effect, enable, disable, remove. Some extensions came with this deployment, ready to install: when a kind of file cannot be drawn here, or something is missing, look there first, with list, available true and the file ending as key. Write the files in a directory first, then publish here; the app's own files are not edited."

const guide = [
  'Give every publish, install, enable, disable and remove an id of your own. The same id with the same input is one change, however often you send it; result says what became of it.',
  'Categories come and go while the system runs. They are not listed in this text; categories reads what exists now.',
  'Before you write one, or say that there is none, ask list with available true and a key, such as .drawio, for what came with this deployment. install takes one of those by its name.',
  'After an install, publish or enable, ask show before you say it is done: each place in effect, and nothing that went wrong. While a client has not told yet, it is not known; ask again in a moment.',
  'Read impact before you publish: a new holding is enabled when it is made, so publishing takes effect at once.',
  'Give publish and enable brings, what this one brings: source for an outside event or service source, code for code that runs, data for neither. Without brings it counts as source, and the user is asked first, unless the user chose otherwise. A brings below what it brings is refused. Publishing again one on which the user let something through unasked takes leave, and the user is asked every time.',
  'To change an extension that is already held: export it to a directory, edit the files there, ask impact with that directory, then publish from it. The held version is the source; the directory is your working copy.',
  'dir is a path from the working directory of this session, or an absolute path. It reaches as far as the file tools of this call do.',
  'You act for the acting tenant: what you publish is held by this tenant and changes only what this tenant sees.',
  'settings reads the settings of a held extension and configure writes one. Give configure an id of your own. The user is asked before a setting is written, unless the user chose otherwise.',
  'show tells how much an extension keeps as data, and clear-data deletes all of it. The user is asked before it is deleted, unless the user chose otherwise.',
].join('\n\n')

const returns = {
  kind: 'ordinary',
  value: {
    kind: 'encoded-value',
    codec: extensionsAdoption,
    value: {
      identity: {
        id: '@omne-harness/assets-tools/text',
        revision: '1',
        digest: describedAdoption({
          owner: '@omne-harness/assets-tools',
          name: 'text',
          revision: '1',
          schema: { type: 'string' },
        }).digest,
      },
      definition: {
        schema: tree({ type: 'string' }),
        vocabulary: extensionsAdoption,
        descriptions: [],
      },
    },
  },
  program: { kind: 'none' },
  body: {
    kind: 'text',
    codec: describedAdoption({
      owner: '@omne-harness/assets-tools',
      name: 'utf8-text-body',
      revision: '1',
      encoding: 'UTF-8',
    }),
  },
  offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
} as const

const menu: CommandTable = {
  name: TOOL,
  encoding: ENCODING,
  guide,
  commands: extensionsCommandNames.map(name => ({
    name,
    summary: extensionsSummaries[name],
    parameters: { kind: 'declared', value: extensionsContract(name) },
    returns,
  })),
}

const NOT_SET_UP = closed(
  'extensions are not set up for this session',
  'go on without them, and tell the person',
)
const FIRST_HELP_BYTES = 5120

function capHelp(lines: readonly string[], category: string, kept?: string): readonly string[] {
  const room = FIRST_HELP_BYTES - 160 - (kept === undefined ? 0 : utf8(kept).byteLength + 1)
  const shown: string[] = []
  let size = 0
  for (const line of lines) {
    const next = size + utf8(line).byteLength + 1
    if (next > room) {
      const whole = shown.includes('takes:') ? shown.slice(0, shown.indexOf('takes:')) : shown
      whole.push(
        `… ${String(lines.length - whole.length)} more lines. Ask for one place on its own: help with category ${category}/<name>.`,
      )
      return kept === undefined ? whole : [...whole, kept]
    }
    shown.push(line)
    size = next
  }
  return shown
}

function categoryPlace(
  faces: NonNullable<ReturnType<typeof facesOf>>,
  asked: string,
): string[] | undefined {
  const slash = asked.search(/[/.]/u)
  if (slash <= 0) return undefined
  const base = asked.slice(0, slash)
  const listing = faces.categories.describe(base)
  if (listing === undefined || 'unusable' in listing) return undefined
  const named = listing.display.places?.[asked.slice(slash + 1)]
  if (named !== undefined)
    return [
      `category ${base}   ${asked.slice(slash + 1)}`,
      ...named.split('\n'),
      `the whole category: help with category ${base}`,
    ]
  const shape = faces.categories.lookup(base)?.shape
  if (shape === undefined)
    return [
      `category ${base} declares no shape to look inside: help with category ${base} says all there is.`,
    ]
  const rest = asked.slice(slash + 1)
  const at = rest.split(rest.includes('/') ? '/' : '.').filter(step => step !== '')
  return [
    `category ${base}   one place inside`,
    ...describeShape(shape, { depth: 4, at }),
    `the whole category: help with category ${base}`,
  ]
}

function categoryOverview(
  faces: NonNullable<ReturnType<typeof facesOf>>,
  category: string,
  listing: Extract<
    ReturnType<NonNullable<ReturnType<typeof facesOf>>['categories']['describe']>,
    { creation: unknown }
  >,
  name: ArgumentsOf<'help'>['params']['name'],
): readonly string[] {
  const { creation: how, authoring, when, trial } = listing.display
  const line = `category ${category}: ${HOW[listing.creation]}.${how === undefined ? '' : ` ${how}`}`
  const shape = faces.categories.lookup(category)?.shape
  const usageLine = commandGuide(menu, name ?? 'publish').split('\n')[0]!
  return capHelp(
    [
      usageLine,
      line,
      ...(when === undefined ? [] : [`when to use: ${when}`]),
      ...(authoring === undefined ? [] : authoring.split('\n')),
      ...(shape === undefined ? [] : ['takes:', ...describeShape(shape, { depth: 1 })]),
      ...(trial === undefined ? [] : [`how to try one: ${trial}`]),
    ],
    category,
    trial === undefined ? undefined : `how to try one: ${trial}`,
  )
}

/** Help reads no asset; with a category it reads how that category is made, as its owner registered it. */
function help(
  source: ExtensionsCallSource | undefined,
  params: ArgumentsOf<'help'>['params'],
): Answer {
  const { name, category } = params
  const head = `help${name === undefined ? '' : ` ${name}`}`
  const revision = source === undefined ? null : revisionOf(source)
  if (category === undefined) return done(head, [commandGuide(menu, name)], revision)
  const faces = source === undefined ? undefined : facesOf(source)
  if (faces === undefined) return source === undefined ? NOT_SET_UP : silent()
  const listing = faces.categories.describe(category)
  if (listing === undefined) {
    const place = categoryPlace(faces, category)
    return place === undefined
      ? noCategory(faces.categories, category)
      : done(head, capHelp(place, category), revision)
  }
  if ('unusable' in listing) return silent(`category ${category} cannot be used now`)
  return done(head, categoryOverview(faces, category, listing, name), revision)
}

async function answerFrom(
  source: ExtensionsCallSource | undefined,
  args: ExtensionsArguments,
): Promise<Answer> {
  if (args.command === 'help') return help(source, args.params)
  if (source === undefined) return NOT_SET_UP
  const faces = facesOf(source)
  if (faces === undefined) return silent()
  const ready: Ready = {
    source,
    faces,
    scope: { tenant: source.tenant, principal: source.principal },
  }
  const handler = HANDLERS[args.command] as Handler<Reaching>
  return handler(ready, args.params)
}

/** One call is one read or one write of the assets as they are now. */
export const answerExtensions = (
  args: ExtensionsArguments,
  execution: Pick<ToolExecutionContext, 'signal'>,
): Promise<Answer> => answerFrom(extensionsSourceOf(execution), args)

/** The answer the tool gives, to an asker that makes no tool call: the same arguments, the same words. */
export async function askExtensions(
  source: ExtensionsCallSource,
  command: ExtensionsReading,
  params: JsonValue,
): Promise<Answer> {
  const text = writeJsonText(params)
  const read = extensionsParameterCodec(command).parse({
    original: text,
    effective: text,
    complete: true,
  })
  if (!('failure' in read)) return answerFrom(source, read.ok)
  const { problems } = read.failure
  return problems === undefined
    ? wrong('params', text, 'an object of the arguments of this command')
    : fail({ kind: 'invalid', problems })
}

export const extensionsExecutor = {
  async execute(args: ExtensionsArguments, _environment: null, context: ToolExecutionContext) {
    const answer = await answerExtensions(args, context)
    if ('failure' in answer) throw new ToolCallError(answer.failure)
    return answer.ok
  },
}

/** The commands that change nothing and write nowhere. */
export type ExtensionsReading = Extract<
  ExtensionsCommandName,
  'help' | 'categories' | 'list' | 'show' | 'impact' | 'result'
>

const constructionSchema = z.strictObject({ resultMaxBytes: z.int().min(64) })

type Operation = ToolOperation<null, ToolMessageContentBlock>

function operationOf(name: ExtensionsCommandName, maximum: number) {
  return defineToolOperation<
    ExtensionsArguments,
    string,
    null,
    ToolMessageContentBlock,
    Extract<ToolOperationParameters, { kind: 'declared' }>
  >({
    parameters: { kind: 'declared', value: extensionsContract(name) },
    returns,
    author: {
      kind: 'ordinary',
      parameters: extensionsParameterCodec(name),
      waits: [],
      executor: extensionsExecutor,
      codec: {
        adoption: extensionsAdoption,
        encode: (value: unknown) =>
          typeof value === 'string' ? succeed(utf8(value)) : fail({ reason: 'text-required' }),
        decode(bytes) {
          try {
            return succeed(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
          } catch {
            return fail({ reason: 'invalid-utf8' })
          }
        },
      },
      output: {
        adoption: extensionsAdoption,
        check: ({ value }: { value: unknown }) =>
          typeof value === 'string' && utf8(value).byteLength <= maximum
            ? succeed(value)
            : fail({ reason: 'the OmneExtensions result exceeds resultMaxBytes' }),
      },
      renderer: { render: (value: string) => succeed(value) },
      program: { kind: 'none' },
    },
    ...(GATE_OF[name] === undefined ? {} : { describeRelease: describeWrite }),
  })
}

export function createExtensionsAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const read = constructionSchema.safeParse(JSON.parse(writeJsonText(construction)))
  if (!read.success)
    return fail({
      field: 'construction',
      reason: 'OmneExtensions takes only resultMaxBytes, at least 64',
    })
  const operations: Record<
    string,
    {
      summary: string
      operation: Operation
      release: ToolCommandRelease
      readOnly: boolean
    }
  > = {}
  for (const name of extensionsCommandNames) {
    const operation = operationOf(name, read.data.resultMaxBytes)
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    const gate = GATE_OF[name] ?? 'read'
    operations[name] = {
      summary: extensionsSummaries[name],
      operation: operation.ok,
      release: RELEASE_OF(name, gate),
      readOnly: gate === 'read',
    }
  }
  const author = defineCommandTool({
    gates: GATES,
    implementation: {
      description,
      backgroundAllowed: false,
      declarations: {
        adoption: extensionsAdoption,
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

export const extensionsToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/assets-tools',
    name: 'OmneExtensions',
    revision: '1',
    changes:
      'Commands over the management and publishing services of the assets, for the tenant and principal of the call.',
  }),
  createAuthor: createExtensionsAuthor,
}
