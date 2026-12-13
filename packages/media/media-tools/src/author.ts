import {
  judgeContentBlock,
  type ReferenceContentBlock,
  type SliceOrigin,
} from '@omne-harness/content-block'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { videoReadHeader } from '@omne-harness/model-contract'
import { fail } from '@omne-harness/operation-result'
import { createToolMessageResultCodec } from '@omne-harness/tool'
import type { ToolGate, ToolResult } from '@omne-harness/tool-contract'
import {
  defineCommandTool,
  defineToolOperation,
  describedAdoption,
  type ParameterCodec,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMediaProduct,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'
import type { ReadRequest, VideoRefusal } from '@omne-harness/video'
import { z } from 'zod'
import { videoOf, type VideoSource } from './port.ts'
import {
  OWNER,
  metadataContract,
  metadataParameterCodec,
  readContract,
  readParameterCodec,
  videoAdoption,
  type MetadataArguments,
  type ReadArguments,
} from './protocol.ts'

export const VIDEO = 'Video'

const GATES: readonly ToolGate[] = [{ id: 'read', title: '看视频', default: 'auto' }]

const GUIDE = [
  'Video reads a video of this conversation (one the person attached, one opened from the workspace, or one a tool made), named by the content reference written after it. Nothing is changed and nothing leaves this server.',
  'Video metadata gives its length in seconds, its width and height, its frame rate and whether it has sound. Ask it first when you do not know how long the video is.',
  'Video read takes one interval [start_seconds, end_seconds): frames at frames.fps (with an optional size and crop), its sound as one recording, or both. The answer is a line of JSON with the time of each frame and the start of the sound, then the frames in that order, then the sound.',
  'Read a long video in steps: a few frames a second over all of it first, then a closer look at the seconds that matter.',
].join('\n\n')

const VISIBLE = { toHuman: true, toModel: true }

function block(value: unknown): ToolMessageContentBlock {
  const judged = judgeContentBlock(value)
  if ('rejected' in judged) throw new TypeError(`Invalid Video block: ${judged.rejected}`)
  return judged.ok as ToolMessageContentBlock
}

function media(
  kind: 'image' | 'voice',
  id: string,
  product: ToolMediaProduct,
  slice: SliceOrigin,
): ReferenceContentBlock {
  const made = block({
    kind,
    id,
    visibility: VISIBLE,
    ref: product.ref,
    transcript: null,
    facts: product.facts,
    slice,
  })
  if (!('ref' in made)) throw new TypeError('a product block names its reference')
  return made
}

function result(content: readonly ToolMessageContentBlock[]): ToolResult<ToolMessageContentBlock> {
  return {
    content: [...content],
    data: { kind: 'none' },
    original: { kind: 'none' },
    attachments: [],
  }
}

const said = (command: string, text: string) =>
  result([block({ kind: 'text', id: `Video.${command}.text`, visibility: VISIBLE, text })])

function refusalLine(refusal: VideoRefusal): string {
  switch (refusal.kind) {
    case 'invalid':
      return `rejected reason=invalid ${refusal.reason}`
    case 'outside':
      return `rejected reason=outside the video is ${String(refusal.durationSeconds)} seconds long`
    case 'too-large':
      return `rejected reason=too-large ${refusal.reason}; ask for a shorter interval, fewer frames a second or smaller frames`
    case 'unreadable':
      return 'rejected reason=unreadable the video could not be decoded'
    case 'timeout':
      return 'unavailable reason=timeout reading took too long; ask for a shorter interval'
    case 'cancelled':
      return 'cancelled'
  }
}

type Opened = Readonly<{
  source: VideoSource & { reader: NonNullable<VideoSource['reader']> }
  bytes: Uint8Array
}>

/** The source of the call and the bytes of the video, or the line that says why there are none. */
async function opened(
  command: string,
  execution: ToolExecutionContext,
  video: Parameters<VideoSource['media']['read']>[0]['ref'],
): Promise<Opened | ToolResult<ToolMessageContentBlock>> {
  const source = videoOf(execution)
  if (source === undefined) return said(command, 'unavailable reason=unbound')
  const { reader } = source
  if (reader === null)
    return said(
      command,
      'unavailable reason=no-decoder this server was given no ffmpeg; the operator sets OMNE_FFMPEG and OMNE_FFPROBE',
    )
  const original = await source.media.read({ ref: video })
  if ('failure' in original)
    return said(
      command,
      `rejected reason=no-video ${original.failure.kind}: there is no such video of this tenant`,
    )
  if (!original.ok.mediaType.startsWith('video/'))
    return said(command, `rejected reason=not-video the medium is ${original.ok.mediaType}`)
  return { source: { ...source, reader }, bytes: original.ok.bytes }
}

async function metadata(
  args: MetadataArguments,
  execution: ToolExecutionContext,
): Promise<ToolResult<ToolMessageContentBlock>> {
  const open = await opened('metadata', execution, args.params.video)
  if (!('source' in open)) return open
  const answer = await open.source.reader.metadata(open.bytes, execution.signal)
  if (answer.kind !== 'ok') return said('metadata', refusalLine(answer.refusal))
  const header = videoReadHeader({ kind: 'metadata', metadata: answer.value })
  return said('metadata', header)
}

async function read(
  args: ReadArguments,
  execution: ToolExecutionContext,
): Promise<ToolResult<ToolMessageContentBlock>> {
  const { params } = args
  const wantsFrames = params.modalities.includes('frames')
  if (wantsFrames && params.frames === undefined)
    return said('read', 'rejected reason=invalid frames are asked for: give frames.fps')
  const open = await opened('read', execution, params.video)
  if (!('source' in open)) return open
  const request: ReadRequest = {
    start: params.start_seconds,
    end: params.end_seconds,
    frames:
      wantsFrames && params.frames !== undefined
        ? {
            fps: params.frames.fps,
            size: params.frames.size ?? null,
            crop: params.frames.crop ?? null,
          }
        : null,
    audio: params.modalities.includes('audio'),
  }
  const answer = await open.source.reader.read(open.bytes, request, execution.signal)
  if (answer.kind !== 'ok') return said('read', refusalLine(answer.refusal))
  const { frames, audio } = answer.value
  if (frames.length === 0 && audio === null)
    return said('read', 'rejected reason=silent the video has no sound')
  const kept: { timestampSeconds: number; block: ReferenceContentBlock }[] = []
  for (const [index, frame] of frames.entries()) {
    const stored = await open.source.media.put({ mediaType: 'image/jpeg', bytes: frame.jpeg })
    if ('failure' in stored)
      return said(
        'read',
        `unavailable reason=unstored a frame was not kept: ${stored.failure.kind}`,
      )
    const at = { start: frame.timestampSeconds, end: frame.timestampSeconds }
    kept.push({
      timestampSeconds: frame.timestampSeconds,
      block: media('image', `Video.read.frame.${String(index)}`, stored.ok, {
        of: params.video,
        at,
      }),
    })
  }
  let sound: { startSeconds: number; block: ReferenceContentBlock } | null = null
  if (audio !== null) {
    const stored = await open.source.media.put({ mediaType: 'audio/wav', bytes: audio.wav })
    if ('failure' in stored)
      return said(
        'read',
        `unavailable reason=unstored the sound was not kept: ${stored.failure.kind}`,
      )
    const { facts } = stored.ok
    const end =
      facts.kind === 'voice'
        ? audio.startSeconds + facts.durationMs / 1000
        : Math.max(audio.startSeconds, params.end_seconds)
    sound = {
      startSeconds: audio.startSeconds,
      block: media('voice', 'Video.read.audio', stored.ok, {
        of: params.video,
        at: { start: audio.startSeconds, end },
      }),
    }
  }
  const header = videoReadHeader({ kind: 'read', frames: kept, audio: sound })
  const text = block({ kind: 'text', id: 'Video.read.header', visibility: VISIBLE, text: header })
  return result([text, ...kept.map(each => each.block), ...(sound === null ? [] : [sound.block])])
}

const constructionSchema = z.strictObject({ resultMaxBytes: z.int().min(64) })

const textBody = {
  kind: 'text',
  codec: describedAdoption({
    owner: OWNER,
    name: 'utf8-text-body',
    revision: '1',
    encoding: 'UTF-8',
  }),
} as const

export function createVideoAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const parsed = constructionSchema.safeParse(JSON.parse(writeJsonText(construction)))
  if (!parsed.success) return fail({ field: 'construction', reason: 'Video takes resultMaxBytes' })
  const codec = createToolMessageResultCodec(parsed.data.resultMaxBytes)
  const operationOf = <A>(
    contract: ReturnType<typeof readContract>,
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
          adoption: videoAdoption,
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
  const describing = operationOf(metadataContract(), metadataParameterCodec(), metadata)
  const reading = operationOf(readContract(), readParameterCodec(), read)
  if ('failure' in describing)
    return fail({ field: 'commands', reason: JSON.stringify(describing.failure) })
  if ('failure' in reading)
    return fail({ field: 'commands', reason: JSON.stringify(reading.failure) })
  const author = defineCommandTool({
    gates: GATES,
    implementation: {
      description:
        'Look at a video the person attached: its length and size, or the frames and sound of one interval.',
      backgroundAllowed: false,
      declarations: {
        adoption: videoAdoption,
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
      metadata: {
        summary: 'The length, size and frame rate of a video, and whether it has sound.',
        operation: describing.ok,
        release: { gate: 'read' },
        readOnly: true,
        modalities: ['text'],
      },
      read: {
        summary: 'The frames and the sound of one interval of a video.',
        operation: reading.ok,
        release: { gate: 'read' },
        readOnly: true,
        modalities: ['image', 'voice'],
        slices: true,
      },
    },
  })
  return 'failure' in author
    ? fail({ field: 'commands', reason: JSON.stringify(author.failure) })
    : author
}

export const videoToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: OWNER,
    name: VIDEO,
    revision: '1',
    changes:
      'Two read-only commands on a video of the tenant of the call: its metadata, and the frames and sound of an interval, kept as products of the call.',
  }),
  createAuthor: createVideoAuthor,
}
