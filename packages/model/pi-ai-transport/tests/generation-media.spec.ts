import { writeJsonText } from '@omne-harness/json-text'
import type { GenerationModelRequest, Supplier } from '@omne-harness/model-contract'
import { expect, it } from 'vitest'
import type { PiMediaReader } from '../src/config.ts'
import { recordAdoption, recordProvider } from '../src/family-table.ts'
import { bindGeneration } from '../src/images/binding.ts'
import { isLiveSend, sendOf } from '../src/send.ts'
import { LIMITS, REQUEST } from './support/test-family.ts'

const MODEL = 'lab/edit'
const RULE = {
  kind: 'media',
  modality: 'image',
  max: '3',
  maxBytes: '1048576',
  mediaTypes: ['image/png', 'image/jpeg', 'image/webp'],
} as const
const FRAME = {
  kind: 'media',
  modality: 'image',
  max: '1',
  maxBytes: '1048576',
  mediaTypes: ['image/png', 'image/jpeg', 'image/webp'],
} as const
const TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
const RECORD = {
  name: MODEL,
  revision: '1',
  route: { provider: 'openrouter', model: MODEL },
  status: 'current',
  generation: {
    output: 'video',
    maxProducts: '1',
    parameters: [
      { name: 'prompt', required: true, value: { kind: 'text', maxLength: '100' } },
      { name: 'images', required: false, value: RULE },
      { name: 'firstFrame', required: false, value: FRAME },
      { name: 'lastFrame', required: false, value: FRAME },
    ],
    wire: {
      prompt: { field: 'prompt' },
      images: { field: 'input_references', media: { entry: 'image_url' } },
      firstFrame: {
        field: 'frame_images',
        media: { entry: 'image_url', frame: 'first_frame' },
      },
      lastFrame: { field: 'frame_images', media: { entry: 'image_url', frame: 'last_frame' } },
    },
  },
} as const
const SUPPLIER: Supplier = {
  adoption: recordAdoption('test-media', RECORD),
  provider: recordProvider(RECORD),
  model: MODEL,
  credential: { layer: 'official' },
}

// A seeded generator, so a red run names the case that broke.
function random(seed: number) {
  let state = seed >>> 0
  return (below: number) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state % below
  }
}

type Ref = Readonly<{
  storage: string
  key: string
  mediaType: string
  bytes: string
  digest: string
}>
const bytesOf = (ref: Ref) => new TextEncoder().encode(`bytes of ${ref.key}`)

function caseOf(seed: number) {
  const next = random(seed)
  const pool = Array.from({ length: 4 }, (_, index) => {
    const key = `objects/${String(index)}`
    return {
      storage: 'media',
      key,
      mediaType: TYPES[next(3)] ?? 'image/png',
      bytes: '9',
      digest: `sha256:${key.padEnd(64, '0')}`,
    }
  })
  const pick = (count: number) =>
    Array.from({ length: count }, () => pool[next(pool.length)] as Ref)
  const parameters: { name: 'images' | 'firstFrame' | 'lastFrame' | 'prompt'; value: unknown }[] =
    []
  if (next(2) === 1) parameters.push({ name: 'firstFrame', value: pick(1) })
  if (next(2) === 1) parameters.push({ name: 'images', value: pick(1 + next(3)) })
  if (next(2) === 1) parameters.push({ name: 'lastFrame', value: pick(1) })
  parameters.push({ name: 'prompt', value: 'move' })
  const unreadable = new Set(pool.filter(() => next(5) === 0).map(ref => ref.key))
  return { parameters, unreadable }
}

function sendFor(parameters: GenerationModelRequest['parameters']) {
  const request: GenerationModelRequest = {
    kind: 'generation',
    profile: REQUEST.profile,
    suppliers: [SUPPLIER],
    fallback: false,
    retryPolicy: REQUEST.retryPolicy,
    parameters,
    sendBy: '2026-12-08T06:00:00.000Z',
    deadlineMs: '900000',
    source: REQUEST.source,
  }
  const paired = sendOf(bindGeneration('test-media', RECORD, SUPPLIER, 'videos'), request, 0, {
    maxDecisionBytes: undefined,
    maxProductBytes: 1_048_576,
    json: LIMITS.json,
  })
  if (!('ok' in paired) || isLiveSend(paired.ok)) throw new Error(JSON.stringify(paired))
  return paired.ok
}

const reader =
  (unreadable: ReadonlySet<string>): PiMediaReader =>
  async reference => {
    if (unreadable.has(reference.key)) return { failure: { kind: 'material-unavailable' } }
    const bytes = bytesOf(reference)
    const measurement = {
      reference,
      bytes: String(bytes.byteLength),
      mediaType: reference.mediaType,
      kind: 'image' as const,
      widthPixels: '2',
      heightPixels: '2',
    }
    return { ok: { mediaType: reference.mediaType, bytes, measurement } }
  }

/** The images of a body in the order they are written, as the references they came from. */
function writtenImages(body: Record<string, unknown>): readonly string[] {
  const entries = [
    ...((body['frame_images'] as { image_url: { url: string } }[] | undefined) ?? []),
    ...((body['input_references'] as { image_url: { url: string } }[] | undefined) ?? []),
  ]
  return entries.map(entry =>
    Buffer.from(entry.image_url.url.split(',')[1] ?? '', 'base64').toString(),
  )
}

/** The images a request gives, as the body has to carry them: frames by name, then the images, each as given. */
function givenImages(parameters: GenerationModelRequest['parameters']): readonly string[] {
  const of = (name: string) =>
    parameters.flatMap(each =>
      each.name === name && typeof each.value === 'object' ? each.value : [],
    )
  return [...of('firstFrame'), ...of('lastFrame'), ...of('images')].map(
    ref => `bytes of ${ref.key}`,
  )
}

it('sends every image of the request read from media, in its order, or fails before a body when one cannot be read', async () => {
  const seen = new Set<string>()
  let failed = 0
  for (let seed = 1; seed <= 400; seed += 1) {
    const { parameters, unreadable } = caseOf(seed)
    seen.add(JSON.stringify([parameters.map(each => [each.name, each.value]), [...unreadable]]))
    const fixed = parameters as GenerationModelRequest['parameters']
    const send = sendFor(fixed)
    const media = await send.media(reader(unreadable), new AbortController().signal)
    const wanted = send.references
    if (wanted.some(ref => unreadable.has(ref.key))) {
      expect(media, `seed ${String(seed)}`).toEqual({
        failure: { kind: 'media', reference: expect.anything(), reason: 'material-unavailable' },
      })
      failed += 1
      continue
    }
    if (!('ok' in media)) throw new Error(`seed ${String(seed)}: ${JSON.stringify(media)}`)
    expect(
      media.ok.map(each => each.reference),
      `seed ${String(seed)}`,
    ).toEqual(wanted)
    const encoded = send.encode(media.ok, [])
    if (!('ok' in encoded)) throw new Error(`seed ${String(seed)}: ${JSON.stringify(encoded)}`)
    const body = JSON.parse(writeJsonText(encoded.ok.body)) as Record<string, unknown>
    expect(writtenImages(body), `seed ${String(seed)}`).toEqual(givenImages(fixed))
  }
  console.log(
    `generation media: ${String(seen.size)} distinct cases, ${String(failed)} with an unreadable image`,
  )
  expect(seen.size).toBeGreaterThan(100)
  expect(failed).toBeGreaterThan(20)
})
