import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'
import { z } from 'zod'

export const OWNER = '@omne-harness/media-tools'

export const videoAdoption = describedAdoption({
  owner: OWNER,
  name: 'video-protocol',
  revision: '1',
  changes:
    'Two commands on a video the tenant keeps, named by its content reference: its metadata, and the frames and sound of one interval.',
})
const vocabulary = describedAdoption({
  owner: OWNER,
  name: 'json-schema',
  revision: '2020-12',
  dialect: 'https://json-schema.org/draft/2020-12/schema',
})
const limits = {
  maxBytes: 65_536,
  maxDepth: 16,
  maxItems: 1024,
  maxMembers: 32,
  maxStringLength: 1024,
  maxNumberLength: 32,
}

export function tree(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new TypeError('Video JSON is not bounded')
  return read.value
}

const reference = z
  .strictObject({
    storage: z.string().min(1),
    key: z.string().min(1),
    mediaType: z.string().min(1),
    bytes: z.string().min(1),
    digest: z.string().min(1),
  })
  .describe(
    'The content reference of the video, as the line after it in the conversation writes it.',
  )

const metadataShape = z.strictObject({ video: reference })

const pixels = z.int().min(1)
const readShape = z.strictObject({
  video: reference,
  start_seconds: z
    .number()
    .min(0)
    .describe('Where the interval starts, in seconds from the start of the video.'),
  end_seconds: z
    .number()
    .positive()
    .describe('Where it ends, exclusive; cut at the length of the video.'),
  modalities: z
    .array(z.enum(['frames', 'audio']))
    .min(1)
    .max(2)
    .describe('frames, audio or both.'),
  frames: z
    .strictObject({
      fps: z.number().positive().max(30).describe('Frames a second to take from the interval.'),
      size: z
        .strictObject({ width: pixels, height: pixels })
        .optional()
        .describe('The size of each frame.'),
      crop: z
        .strictObject({ x: z.int().min(0), y: z.int().min(0), width: pixels, height: pixels })
        .optional()
        .describe(
          'A rectangle of the source, in its pixels from the top left, cut before the frame is sized.',
        ),
    })
    .optional()
    .describe('How to take the frames; needed when frames are asked for.'),
})

export type MetadataArguments = Readonly<{
  command: 'metadata'
  params: z.output<typeof metadataShape>
}>
export type ReadArguments = Readonly<{ command: 'read'; params: z.output<typeof readShape> }>

const contractOf = (of: z.ZodType): ParameterContract => {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(of) as Record<string, unknown>
  return { schema: tree(schema), vocabulary, descriptions: [] }
}

export const metadataContract = (): ParameterContract => contractOf(metadataShape)
export const readContract = (): ParameterContract => contractOf(readShape)

const strictJson = createDefaultParameterCodec(limits)

function parameterCodec<A>(of: z.ZodType, made: (params: never) => A): ParameterCodec<A> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption: videoAdoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const parsed = of.safeParse(JSON.parse(writeJsonText(read.ok)))
      if (!parsed.success) {
        const problems = parsed.error.issues.map(({ path, message }) =>
          path.length === 0 ? message : `${path.join('.')}: ${message}`,
        )
        return fail({ kind: 'invalid', reason: problems.join('; ') })
      }
      return succeed(made(parsed.data as never))
    },
  }
}

export const metadataParameterCodec = (): ParameterCodec<MetadataArguments> =>
  parameterCodec(metadataShape, params => ({ command: 'metadata', params }))

export const readParameterCodec = (): ParameterCodec<ReadArguments> =>
  parameterCodec(readShape, params => ({ command: 'read', params }))
