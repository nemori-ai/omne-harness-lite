import { judgeContentBlock } from '@omne-harness/content-block'
import { imageBudget, open, type ImageBudget } from '@omne-harness/image'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail } from '@omne-harness/operation-result'
import { createToolMessageResultCodec } from '@omne-harness/tool'
import type { ToolGate, ToolResult } from '@omne-harness/tool-contract'
import {
  defineCommandTool,
  defineToolOperation,
  describedAdoption,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMediaProduct,
  type ToolMessageContentBlock,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'
import { z } from 'zod'
import { appViewOf, type LookAsked, type Looked, type NowAsked, type Nowed } from './port.ts'
import {
  actContract,
  actParameterCodec,
  appViewAdoption,
  lookContract,
  lookParameterCodec,
  modeOfArguments,
  nowContract,
  nowParameterCodec,
  untilOf,
  type ActArguments,
  type LookArguments,
  type NowArguments,
  type NowCommand,
} from './protocol.ts'
import { structureLines, waitedLine } from './structure.ts'

export const APP_VIEW = 'AppView'

const GATES: readonly ToolGate[] = [
  { id: 'invoke', title: '看界面', default: 'auto' },
  { id: 'inspect', title: '看此刻', default: 'auto' },
  { id: 'shot', title: '截此刻', default: 'auto' },
  { id: 'act', title: '试用自己做的界面', default: 'auto' },
]

const GUIDE = [
  'AppView look takes a picture of one page of this app, as it would be drawn for this tenant in the mode you name, in a place nobody sees: the page the person is on, what they typed and their own choices do not change. It needs the desktop app to be open; when it is not, it says so and gives no picture.',
  'A page is named by its id, never by its title: OmneExtensionPoints show shell.pages lists the ids, a page a plugin brings among them, and a look at an id no page has answers no-page with every page there is. subject opens a page on one thing, as that page reads it, such as the id of a session. Not giving a mode is the light theme, the standard text size, the built-in look, 1280 by 800.',
  'The line after the picture names the page and the mode. When the app cannot draw it, the line says why: no-page, no-skin, bad-mode, not-settled (the page did not finish drawing in time) or unsupported.',
  'AppView inspect reads what the person sees right now, in the window they use: each part drawn with its text and its box, and any dialog, alert or menu open on top. AppView shot is a picture of that window now; with part, of that part only. Neither changes the page, the focus or what the person typed.',
  'AppView act tries out UI drawn by a plugin this tenant holds, on the same offscreen page: up to 20 steps (click, type, key), each naming a data-omne-part. The code in that part runs for real, while the window the person uses does not move. A part may hold a page of its own, such as something a tool drew in the conversation: look and inspect list it under the part with its text, its controls and any failure of its script, and a step works one of those controls when it names it in control (type sets a slider or a field). Such a page can take a moment to answer; wait_for waits for parts, not for what is in such a page. If any step lands on built-in or restyled UI, the whole tryout is refused with reason=not-yours and zero steps run; if a part is not drawn, it answers reason=not-drawn and lists the drawn parts; if a handler throws, or no control has the name given, the picture still comes with a line saying so; if the outcome is unavailable after sending, do not repeat act blindly—look first.',
  'Every command takes part, to keep to one part and what is in it, and wait_for (with wait_text and wait, in seconds), to wait until a part is drawn before answering; when it does not come in time, the answer says so and shows what was drawn then.',
].join('\n\n')

const VISIBLE = { toHuman: true, toModel: true }
type OffscreenCommand = 'look' | 'act'

function block(value: unknown): ToolMessageContentBlock {
  const judged = judgeContentBlock(value)
  if ('rejected' in judged) throw new TypeError(`Invalid AppView block: ${judged.rejected}`)
  return judged.ok as ToolMessageContentBlock
}

function resultOf(
  text: string,
  product?: ToolMediaProduct,
  command: OffscreenCommand | NowCommand = 'look',
): ToolResult<ToolMessageContentBlock> {
  const line = block({ kind: 'text', id: `AppView.${command}.text`, visibility: VISIBLE, text })
  const picture =
    product === undefined
      ? []
      : [
          block({
            kind: 'image',
            id: `AppView.${command}.image`,
            visibility: VISIBLE,
            ref: product.ref,
            transcript: null,
            facts: product.facts,
          }),
        ]
  return {
    content: [line, ...picture],
    data: { kind: 'none' },
    original: { kind: 'none' },
    attachments: [],
  }
}

const subjectOf = (asked: LookAsked): string => {
  const { theme, size, look, width, height } = asked.mode
  const skin = look.kind === 'skin' ? ` skin=${JSON.stringify(look.name)}` : ''
  const subject = asked.subject === undefined ? '' : ` subject=${JSON.stringify(asked.subject)}`
  const steps = asked.steps === undefined ? '' : ` steps=${String(asked.steps.length)}`
  return `page=${JSON.stringify(asked.page)}${subject} theme=${theme} size=${size}${skin} viewport=${String(width)}x${String(height)}${steps}`
}

function cannotLine(
  looked: Extract<Looked, { kind: 'cannot' }>,
  subject: string,
  controlled: boolean,
): string {
  if (looked.tryout === 'not-yours')
    return `rejected reason=not-yours ${subject} act only touches parts drawn by a plugin this tenant holds; built-in or restyled parts can only be inspected`
  if (looked.tryout === 'not-drawn') {
    const listed =
      looked.parts === undefined || looked.parts.length === 0 ? 'none' : looked.parts.join(', ')
    return controlled
      ? `rejected reason=not-drawn ${subject} no page drawn inside that part answers for controls now (parts holding such a page: ${listed})`
      : `rejected reason=not-drawn ${subject} that part is not drawn on this page now (drawn parts: ${listed})`
  }
  if (looked.reason === 'no-page' && looked.pages !== undefined) {
    const listed = looked.pages.map(({ id, title }) => `${id} (${title})`).join(', ')
    return `rejected reason=no-page ${subject} no page has that id; the pages now: ${listed || 'none'}`
  }
  return `rejected reason=${looked.reason} ${subject}`
}

function offscreenRefusal(
  command: OffscreenCommand,
  looked: Exclude<Looked, { kind: 'image' }>,
  asked: LookAsked,
): ToolResult<ToolMessageContentBlock> {
  const subject = subjectOf(asked)
  const controlled = asked.steps?.some(step => step.control !== undefined) === true
  if (looked.kind === 'client-absent')
    return resultOf(
      `unavailable reason=client-absent ${subject} no desktop app of this tenant is open; ask the person to open it`,
      undefined,
      command,
    )
  if (looked.kind === 'unavailable') {
    const tail =
      command === 'act'
        ? 'whether the actions ran is unknown; inspect with look before repeating'
        : 'the app gave no picture; asking again is safe'
    return resultOf(`unavailable reason=${looked.why} ${subject} ${tail}`, undefined, command)
  }
  if (looked.kind === 'cancelled') return resultOf(`cancelled ${subject}`, undefined, command)
  return resultOf(cannotLine(looked, subject, controlled), undefined, command)
}

function imageReadLines(
  asked: LookAsked,
  image: Extract<Looked, { kind: 'image' }>['image'],
): readonly string[] {
  const thrown = image.threw === undefined ? [] : [`while the steps ran: ${image.threw}`]
  const { structure } = image
  if (structure === undefined) return thrown
  const met = structure.parts.some(each => each.part === asked.until?.part)
  return [...thrown, ...waitedLine(asked.until, met), ...structureLines(structure, asked.part)]
}

/** The answer of the application, as the line the model reads and, for a picture within the budget, the picture kept as a product. */
async function answered(
  command: OffscreenCommand,
  looked: Looked,
  asked: LookAsked,
  budget: ImageBudget,
  media: NonNullable<ReturnType<typeof appViewOf>>['media'],
  signal: AbortSignal,
): Promise<ToolResult<ToolMessageContentBlock>> {
  const subject = subjectOf(asked)
  if (looked.kind !== 'image') return offscreenRefusal(command, looked, asked)
  const picture = await open({ bytes: looked.image.bytes, budget, signal })
  if (picture.kind !== 'opened')
    return resultOf(
      picture.reason === 'cancelled'
        ? `cancelled ${subject}`
        : `rejected reason=over-budget ${subject} ${picture.reason}`,
      undefined,
      command,
    )
  try {
    const stored = await media.put({ mediaType: 'image/png', bytes: picture.verifiedBytes })
    if ('failure' in stored)
      return resultOf(
        `unavailable reason=unstored ${subject} the picture was not kept: ${stored.failure.reason}`,
        undefined,
        command,
      )
    const { width, height } = looked.image
    const head = `done AppView ${command} ${subject} image_pixels=${String(width)}x${String(height)}`
    return resultOf([head, ...imageReadLines(asked, looked.image)].join('\n'), stored.ok, command)
  } finally {
    await picture.handle.close()
  }
}

function buildLookAsked(args: LookArguments | ActArguments): LookAsked | string {
  const mode = modeOfArguments(args.params)
  const { page, subject, part } = args.params
  if (mode === 'bad-mode')
    return `rejected reason=bad-mode page=${JSON.stringify(page)} width is 320 to 2560 and height 240 to 2560, whole pixels`
  const until = untilOf(args.params)
  if (typeof until === 'string') return `rejected reason=bad-wait ${until}`
  const steps = args.command === 'act' ? args.params.steps : undefined
  return {
    page,
    mode,
    ...(subject !== undefined && { subject }),
    ...(part !== undefined && { part }),
    ...(until !== undefined && { until }),
    ...(steps !== undefined && { steps }),
  }
}

async function offscreen(
  args: LookArguments | ActArguments,
  execution: ToolExecutionContext,
  budget: ImageBudget,
): Promise<ToolResult<ToolMessageContentBlock>> {
  const { command } = args
  const asked = buildLookAsked(args)
  if (typeof asked === 'string') return resultOf(asked, undefined, command)
  const source = appViewOf(execution)
  if (source === undefined)
    return resultOf(`unavailable reason=unbound ${subjectOf(asked)}`, undefined, command)
  return answered(
    command,
    await source.look(asked, execution.signal),
    asked,
    budget,
    source.media,
    execution.signal,
  )
}

const nowSubjectOf = (asked: NowAsked): string =>
  [
    ...(asked.part === undefined ? [] : [`part=${JSON.stringify(asked.part)}`]),
    ...(asked.until === undefined ? [] : [`wait_for=${JSON.stringify(asked.until.part)}`]),
  ].join(' ')

/** Why a question of now has no answer, as the line the model reads. */
function unanswered(command: NowCommand, nowed: Exclude<Nowed, { kind: 'seen' }>, subject: string) {
  const said = (text: string) => resultOf(text, undefined, command)
  if (nowed.kind === 'client-absent')
    return said(
      `unavailable reason=client-absent ${subject} no desktop app of this tenant is open; ask the person to open it`.trim(),
    )
  if (nowed.kind === 'unavailable')
    return said(
      `unavailable reason=${nowed.why} ${subject} the app gave no answer; asking again is safe`,
    )
  if (nowed.kind === 'cancelled') return said(`cancelled ${subject}`.trim())
  if (nowed.reason === 'unsupported')
    return said(
      `rejected reason=unsupported ${subject} the open app cannot answer this: it is older than this command, or no window of it is in use`,
    )
  return said(`rejected reason=${nowed.reason} ${subject}`.trim())
}

/** What the person sees now: its structure for inspect, a picture of the window or of one part for shot. */
async function now(
  args: NowArguments,
  execution: ToolExecutionContext,
  budget: ImageBudget,
): Promise<ToolResult<ToolMessageContentBlock>> {
  const { command } = args
  const source = appViewOf(execution)
  const until = untilOf(args.params)
  if (typeof until === 'string')
    return resultOf(`rejected reason=bad-wait ${until}`, undefined, command)
  const { part } = args.params
  const asked: NowAsked = {
    want: command === 'inspect' ? 'structure' : 'image',
    ...(part !== undefined && { part }),
    ...(until !== undefined && { until }),
  }
  const subject = nowSubjectOf(asked)
  if (source === undefined)
    return resultOf(`unavailable reason=unbound ${subject}`.trim(), undefined, command)
  const nowed = await source.now(asked, execution.signal)
  if (nowed.kind !== 'seen') return unanswered(command, nowed, subject)
  const waited = waitedLine(asked.until, nowed.met)
  if (command === 'inspect') {
    const { structure } = nowed
    if (structure === undefined)
      return resultOf(`rejected reason=not-settled ${subject}`.trim(), undefined, command)
    const lines = [`done AppView inspect ${subject}`.trim(), ...waited]
    return resultOf([...lines, ...structureLines(structure, part)].join('\n'), undefined, command)
  }
  if (nowed.image === undefined)
    return resultOf(`rejected reason=not-settled ${subject}`.trim(), undefined, command)
  const picture = await open({ bytes: nowed.image.bytes, budget, signal: execution.signal })
  if (picture.kind !== 'opened')
    return resultOf(
      picture.reason === 'cancelled'
        ? `cancelled ${subject}`.trim()
        : `rejected reason=over-budget ${subject} ${picture.reason}`,
      undefined,
      command,
    )
  try {
    const stored = await source.media.put({ mediaType: 'image/png', bytes: picture.verifiedBytes })
    if ('failure' in stored)
      return resultOf(
        `unavailable reason=unstored ${subject} the picture was not kept: ${stored.failure.reason}`,
        undefined,
        command,
      )
    const missing =
      part !== undefined && nowed.structure?.parts.length === 0
        ? [`there is no part ${JSON.stringify(part)} drawn now: this is the whole window`]
        : []
    const { width, height } = nowed.image
    const head = `done AppView shot ${subject} image_pixels=${String(width)}x${String(height)}`
    return resultOf([head.replace('  ', ' '), ...waited, ...missing].join('\n'), stored.ok, command)
  } finally {
    await picture.handle.close()
  }
}

const constructionSchema = z.strictObject({
  resultMaxBytes: z.int().min(64),
  imageMaxWidth: z.int().min(1),
  imageMaxHeight: z.int().min(1),
  imageMaxDecodedBytes: z.int().min(1),
  imageConcurrency: z.int().min(1),
})

const textBody = {
  kind: 'text',
  codec: describedAdoption({
    owner: '@omne-harness/interface-tools',
    name: 'utf8-text-body',
    revision: '1',
    encoding: 'UTF-8',
  }),
} as const

export function createAppViewAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const read = constructionSchema.safeParse(JSON.parse(writeJsonText(construction)))
  if (!read.success)
    return fail({
      field: 'construction',
      reason:
        'AppView takes resultMaxBytes and the image budget: imageMaxWidth, imageMaxHeight, imageMaxDecodedBytes, imageConcurrency',
    })
  const { resultMaxBytes, imageMaxWidth, imageMaxHeight, imageMaxDecodedBytes, imageConcurrency } =
    read.data
  const created = imageBudget({
    formats: ['image/png'],
    maxWidth: imageMaxWidth,
    maxHeight: imageMaxHeight,
    maxDecodedBytes: imageMaxDecodedBytes,
    maxConcurrentDecodes: imageConcurrency,
    maxInFlightBytes: imageMaxDecodedBytes * imageConcurrency,
  })
  if (created.kind !== 'budget')
    return fail({ field: 'construction', reason: `image budget: ${created.reason}` })
  const codec = createToolMessageResultCodec(resultMaxBytes)
  const operationOf = <A>(
    contract: ReturnType<typeof lookContract>,
    parameters: ParameterCodec<A>,
    execute: (
      args: A,
      execution: ToolExecutionContext,
    ) => Promise<ToolResult<ToolMessageContentBlock>>,
  ) =>
    defineToolOperation({
      parameters: { kind: 'declared', value: contract },
      returns: {
        kind: 'structured',
        value: { kind: 'tool-result', contract: codec.adoption },
        program: { kind: 'none' },
        body: textBody,
        offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
      },
      author: {
        kind: 'structured',
        parameters,
        waits: [],
        codec,
        output: {
          adoption: appViewAdoption,
          check: ({ value }: { value: unknown }) => {
            const encoded = codec.encode(value)
            return 'failure' in encoded ? encoded : codec.decode(encoded.ok)
          },
        },
        program: { kind: 'none' },
        executor: {
          execute: (args: A, _environment: null, execution: ToolExecutionContext) =>
            execute(args, execution),
        },
      },
    })
  const operations = {
    look: operationOf(lookContract(), lookParameterCodec(), (args, execution) =>
      offscreen(args, execution, created.budget),
    ),
    act: operationOf(actContract(), actParameterCodec(), (args, execution) =>
      offscreen(args, execution, created.budget),
    ),
    inspect: operationOf(nowContract(), nowParameterCodec('inspect'), (args, execution) =>
      now(args, execution, created.budget),
    ),
    shot: operationOf(nowContract(), nowParameterCodec('shot'), (args, execution) =>
      now(args, execution, created.budget),
    ),
  }
  const broken = Object.values(operations).find(each => 'failure' in each)
  if (broken !== undefined)
    return fail({ field: 'commands', reason: JSON.stringify(broken.failure) })
  const author = defineCommandTool({
    gates: GATES,
    implementation: {
      description:
        'See this app or try out UI your tenant plugin brings: a page as a picture in a mode you name, actions inside your plugin’s parts on an offscreen page, or what the person sees now.',
      backgroundAllowed: false,
      declarations: {
        adoption: appViewAdoption,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
      },
    },
    encoding: 'wrapped',
    guide: GUIDE,
    commands: {
      look: {
        summary:
          'Render a named page offscreen in a specified mode (theme, size, skin, width, height) as a picture and part tree.',
        operation: (operations.look as Extract<typeof operations.look, { ok: unknown }>).ok,
        release: { gate: 'invoke' },
        readOnly: true,
        modalities: ['image'],
      },
      inspect: {
        summary:
          'What the person sees in the live window now: parts, text, boxes, and open dialogs.',
        operation: (operations.inspect as Extract<typeof operations.inspect, { ok: unknown }>).ok,
        release: { gate: 'inspect' },
        readOnly: true,
        modalities: ['text'],
      },
      shot: {
        summary:
          "Capture a picture of this app's live window as the person sees it now (or of one part only).",
        operation: (operations.shot as Extract<typeof operations.shot, { ok: unknown }>).ok,
        release: { gate: 'shot' },
        readOnly: true,
        modalities: ['image'],
      },
      act: {
        summary:
          'Click, type or press keys inside parts drawn by a plugin this tenant holds, on an offscreen page, and get the resulting picture and structure.',
        operation: (operations.act as Extract<typeof operations.act, { ok: unknown }>).ok,
        release: { gate: 'act' },
        readOnly: false,
        modalities: ['image'],
      },
    },
  })
  return 'failure' in author
    ? fail({ field: 'commands', reason: JSON.stringify(author.failure) })
    : author
}

export const appViewToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/interface-tools',
    name: APP_VIEW,
    revision: '5',
    changes:
      'Three read-only commands (look, inspect, shot) and act for interface tryout inside parts drawn by plugins this tenant holds, and on the controls of a page drawn inside such a part; pictures are kept as products of the call.',
  }),
  createAuthor: createAppViewAuthor,
}
