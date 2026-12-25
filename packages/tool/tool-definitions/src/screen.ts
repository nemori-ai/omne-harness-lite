import {
  screenFacility,
  type ScreenFrame,
  type ScreenInfo,
} from '@omne-harness/execution-environment-contract'
import { open, type ImageBudget } from '@omne-harness/image'
import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  ToolCallError,
  describedAdoption,
  type CallFailure,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'
import { oneProblem } from './argument-check.ts'
import { createAuthor, type CommandGates } from './author.ts'
import { screenCommands } from './commands.ts'
import type { ScreenAuthorEnvironment } from './environment.ts'
import { pictureFailure, storeFailure, type PictureSize } from './media-failures.ts'
import {
  imageBudgetFields,
  imageBudgetOf,
  limitField,
  pictureResult,
  type PictureAnswer,
} from './pictures.ts'
import { parseConstruction, type Arguments } from './protocol.ts'
import type { Answer, Failed } from './program-side.ts'
import type { Undone } from './text.ts'

type Limits = Readonly<{ longSide: number; budget: ImageBudget; picture: PictureSize }>

const SCREEN_GATES: CommandGates = {
  gates: [
    { id: 'read', title: '查看用法', default: 'auto' },
    { id: 'observe', title: '看屏幕', default: 'ask' },
  ],
  of: { help: 'read', screens: 'observe', capture: 'observe' },
}

const NOT_PERMITTED: CallFailure = {
  kind: 'denied',
  why: 'the system has not permitted reading the screen',
  change: [
    'Ask the person: on macOS the permission is Screen Recording (System Settings > Privacy & Security > Screen Recording),',
    'held by omne, or by the application that started this server: the terminal or editor it was started from (Terminal, iTerm, Visual Studio Code) or the app that runs it.',
    'They turn it on for the one of these that is listed there, and start it again',
  ].join(' '),
}

type Region = Readonly<{ x: number; y: number; width: number; height: number }>

const rectangle = ({ x, y, width, height }: Region) =>
  `${String(x)},${String(y)},${String(width)}x${String(height)}`

/** Reading a screen changes nothing, so a capture that gave no clear answer did nothing either. */
function refused(
  answer: Undone,
  named: string | null = null,
  region: Region | null = null,
): CallFailure {
  const reason = answer.kind === 'rejected' ? answer.reason : 'unavailable'
  if (reason === 'notAuthorized') return NOT_PERMITTED
  if (reason === 'invalidInput' && region !== null) {
    const takes = 'it is not inside the screen; Screen screens gives the pixels of each screen'
    return { kind: 'invalid', problems: oneProblem('region', rectangle(region), takes) }
  }
  if (reason === 'notFound' && named !== null) {
    const takes = 'it is not a screen of this machine; Screen screens lists them'
    return { kind: 'invalid', problems: oneProblem('screen', JSON.stringify(named), takes) }
  }
  return reason === 'unsupported' || reason === 'notFound'
    ? { kind: 'closed', why: 'this machine has no screen that can be read', instead: null }
    : { kind: 'fault', what: 'the screen could not be read', effect: 'none' }
}

const lineOf = ({ id, name, primary, pixels, scale, origin }: ScreenInfo) =>
  `screen=${JSON.stringify(id)} name=${JSON.stringify(name)} primary=${String(primary)} pixels=${pixels.width}x${pixels.height} scale=${scale} origin=${origin.x},${origin.y}`

async function listScreens(environment: ScreenAuthorEnvironment): Promise<Answer> {
  const answer = await environment.device(screenFacility).list({})
  return answer.kind === 'done'
    ? { text: ['done Screen screens', ...answer.value.map(lineOf)].join('\n') }
    : { failure: refused(answer) }
}

/** The size a frame is sent at: as it is within the limit, else smaller in proportion. */
function fitted(width: number, height: number, longSide: number) {
  const scale = Math.min(1, longSide / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    smaller: scale < 1,
  }
}

const NOT_SMALLER: Failed = {
  failure: { kind: 'fault', what: 'the picture could not be made smaller', effect: 'none' },
}

/** A frame within the image budget and the size limit, as PNG bytes; or why it is not. */
async function prepared(frame: ScreenFrame, limits: Limits, signal: AbortSignal) {
  const picture = await open({ bytes: frame.image.bytes, budget: limits.budget, signal })
  if (picture.kind !== 'opened')
    return { failure: pictureFailure(picture.reason, 'the picture of the screen', limits.picture) }
  try {
    const { orientedWidth, orientedHeight } = picture.declaration
    const { width, height, smaller } = fitted(orientedWidth, orientedHeight, limits.longSide)
    if (!smaller) return { bytes: picture.verifiedBytes, width, height }
    const encoded = await picture.handle.encode({ format: 'png', width, height })
    return encoded.kind === 'encoded' ? { bytes: encoded.bytes, width, height } : NOT_SMALLER
  } finally {
    await picture.handle.close()
  }
}

async function captureScreen(
  args: Arguments,
  environment: ScreenAuthorEnvironment,
  limits: Limits,
  signal: AbortSignal,
): Promise<PictureAnswer | Failed> {
  const named = args.optionalText('screen') ?? null
  const asked = args.region()
  const answer = await environment.device(screenFacility).capture({ screen: named, region: asked })
  if (answer.kind !== 'done') return { failure: refused(answer, named, asked) }
  const { screen, region, takenAt, leftOut } = answer.value
  const subject = `screen=${JSON.stringify(screen.id)}`
  const image = await prepared(answer.value, limits, signal)
  if ('failure' in image) return image
  const stored = await environment.media.put({ mediaType: 'image/png', bytes: image.bytes })
  if ('failure' in stored)
    return { failure: storeFailure(stored.failure, 'the picture of the screen') }
  const { pixels, scale, name } = screen
  return {
    text: `done Screen capture ${subject} name=${JSON.stringify(name)} screen_pixels=${pixels.width}x${pixels.height} scale=${scale} region=${rectangle(region)} image_pixels=${image.width}x${image.height} taken_at=${takenAt}${leftOut ? ` windows_left_out=${leftOut}` : ''}`,
    product: stored.ok,
  }
}

const GUIDE =
  'Screen reads what is on the screens of the machine the session works on; it changes nothing there. screens lists them. capture takes one frame of the primary screen, or of the screen named by its identifier, and returns it for the model to see; with a region it takes only that rectangle of the screen, which shows small things larger. The line after the picture gives the coordinate system: region=x,y,WxH is the rectangle of the screen the picture covers, and a point (px, py) of the picture is the point (x + px * W / image_pixels.width, y + py * H / image_pixels.height) of the screen, in its physical pixels; divided by scale and moved by the origin screens gives, it is a point of the desktop in logical points. An identifier that is not listed is refused, never replaced by the primary screen. windows_left_out=N at the end of that line: N windows of that part are not in the picture because you must not see them, and what is behind them shows in their place. The windows of omne itself, and notifications while they show, are never in it.'

export function createScreenAuthor(
  construction: JsonValue,
): ReturnType<
  ToolImplementationModule<ScreenAuthorEnvironment, ToolMessageContentBlock>['createAuthor']
> {
  const parsed = parseConstruction(construction, [
    limitField('resultMaxBytes', 'Required positive safe integer for the complete returned text.'),
    limitField(
      'captureMaxLongSide',
      'Required positive safe integer: the longer side of a sent frame.',
    ),
    ...imageBudgetFields,
  ])
  if ('failure' in parsed) return fail({ field: 'construction', reason: parsed.failure.reason })
  const number = (name: string, minimum: number) => parsed.ok.number(name, minimum)
  const limits: Limits = {
    longSide: number('captureMaxLongSide', 1),
    budget: imageBudgetOf(number),
    picture: { width: number('imageMaxWidth', 1), height: number('imageMaxHeight', 1) },
  }
  return succeed(
    createAuthor<ScreenAuthorEnvironment>(
      'Screen',
      'See what is on the screens of the machine: list the screens, or take a picture of one.',
      screenCommands,
      ['screen'],
      number('resultMaxBytes', 1),
      GUIDE,
      (_command, _args, environment) => listScreens(environment),
      {
        gates: SCREEN_GATES,
        structured: {
          capture: {
            modalities: ['image'],
            async execute(args, environment, execution) {
              const answer = await captureScreen(args, environment, limits, execution.signal)
              if ('failure' in answer) throw new ToolCallError(answer.failure)
              return pictureResult('Screen.capture', answer, 'image')
            },
          },
        },
      },
    ),
  )
}

export const screenToolModule: ToolImplementationModule<
  ScreenAuthorEnvironment,
  ToolMessageContentBlock
> = {
  executor: describedAdoption({
    owner: '@omne-harness/tool-definitions',
    name: 'Screen',
    revision: '1',
    returns: 'screens returns text; capture returns one picture reference and one line of text.',
    commands: screenCommands,
  }),
  createAuthor: createScreenAuthor,
}
