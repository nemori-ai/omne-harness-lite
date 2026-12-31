import { callFailureText } from '@omne-harness/tool-contract/provider'
import { describe, expect, it, vi } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  generated,
  generatedCodec,
  generatedOutput,
  generationRequest,
  type Generated,
} from '../src/generating.ts'
import type { ModelsCallSource } from '../src/index.ts'
import { createWorld, resolved, TENANT } from './world.ts'

const MODEL = 'openai/gpt-image-2.6-flare'
const FACTS = { kind: 'image', widthPixels: 1024, heightPixels: 1536 }
const refOf = (key: string) => ({
  storage: 'local',
  key: key.repeat(64),
  mediaType: 'image/png',
  bytes: '2048',
  digest: `sha256:${'d'.repeat(64)}`,
})
const USAGE = [{ name: 'output', state: 'known', lexeme: '4160', unit: 'token' }]
const COST = [{ state: 'known', lexeme: '0.04', unit: 'USD', source: 'billable' }]
const twoImages = JSON.stringify({
  products: [
    { kind: 'image', ref: refOf('a'), facts: FACTS },
    { kind: 'image', ref: refOf('b'), facts: FACTS },
  ],
  usage: USAGE,
  cost: COST,
})

type Hold = ModelsCallSource['media']['hold']
type Generations = NonNullable<ReturnType<ModelsCallSource['generations']>>

function sourceOf(
  given: Readonly<{ byProgram?: boolean; hold?: Hold; generations?: Generations }> = {},
): ModelsCallSource {
  return {
    principal: 'agent',
    tenant: TENANT,
    call: 'tcall_one',
    byProgram: given.byProgram ?? false,
    course: undefined,
    profiles: () => undefined,
    requirement: { modalities: ['text'], source: {} as never },
    runtime: () => undefined,
    requests: () => undefined,
    decisions: () => undefined,
    generations: () => given.generations,
    embeddings: () => undefined,
    reranks: () => undefined,
    media: { hold: given.hold ?? (async ({ ref }) => succeed({ ref, facts: FACTS as never })) },
    session: async () => 'ses_one',
  }
}

async function completed(source: ModelsCallSource, content: string | null): Promise<Generated> {
  const segment = await generated(source, MODEL, content)
  if (!('ok' in segment) || segment.ok.kind !== 'completed') throw new Error('completed')
  return segment.ok.value
}

const receiptOf = (result: Generated) => {
  const [first] = result.content
  if (first?.kind !== 'text') throw new Error('a receipt first')
  const [head, json] = first.text.split('\n')
  return { block: first, head, value: JSON.parse(json ?? '') as Record<string, unknown> }
}

describe('the result of a generate', () => {
  it('holds each product for this call and shows it only to the person; the model reads a receipt', async () => {
    const hold = vi.fn<Hold>(async ({ ref }) => succeed({ ref, facts: FACTS as never }))
    const result = await completed(sourceOf({ hold }), twoImages)
    expect(hold.mock.calls.map(([input]) => input.ref)).toEqual([refOf('a'), refOf('b')])
    expect(result.content.slice(1)).toEqual(
      ['a', 'b'].map((key, index) => ({
        kind: 'image',
        id: `Models.generate.${String(index)}`,
        visibility: { toHuman: true, toModel: false },
        ref: refOf(key),
        transcript: null,
        facts: FACTS,
      })),
    )
    const receipt = receiptOf(result)
    expect(receipt.block.visibility).toEqual({ toHuman: true, toModel: true })
    expect(receipt.head).toBe(`done Models generate ${MODEL}`)
    expect(receipt.value).toEqual({
      model: MODEL,
      products: [
        { kind: 'image', ref: refOf('a'), facts: FACTS },
        { kind: 'image', ref: refOf('b'), facts: FACTS },
      ],
      usage: USAGE,
      cost: COST,
    })
    expect(result.data).toEqual({ kind: 'none' })
    expect(result).toMatchObject({ original: { kind: 'none' }, attachments: [] })
  })

  it('writes each reference as the canonical JSON a canvas media.object identity is', async () => {
    const { storage, key, mediaType, bytes, digest } = refOf('a')
    const shuffled = JSON.stringify({
      products: [{ kind: 'image', ref: { digest, bytes, key, mediaType, storage }, facts: FACTS }],
    })
    const result = await completed(sourceOf(), shuffled)
    expect(receiptOf(result).block.text).toContain(
      `"ref":{"storage":"local","key":"${key}","mediaType":"image/png","bytes":"2048","digest":"${digest}"}`,
    )
  })

  it('gives a program the value the receipt shows', async () => {
    const result = await completed(sourceOf({ byProgram: true }), twoImages)
    if (result.data.kind !== 'json') throw new Error('a program value')
    expect(result.data.schema.id).toBe('@omne-harness/model-tools/program/generate')
    expect(result.data.contract).toMatchObject({ name: 'program-data-json' })
    expect(JSON.stringify(result.data.value)).toContain(refOf('b').key)
  })

  it('shows nothing when this call cannot hold a product, and the receipt says why', async () => {
    let asked = 0
    const hold: Hold = async ({ ref }) => {
      asked += 1
      return asked === 2
        ? fail({ kind: 'unavailable', operation: 'media.hold', reason: 'media is not there' })
        : succeed({ ref, facts: FACTS as never })
    }
    const result = await completed(sourceOf({ hold }), twoImages)
    expect(result.content).toHaveLength(1)
    expect(receiptOf(result).value).toMatchObject({
      products: [{ ref: refOf('a') }, { ref: refOf('b') }],
      notShown: 'the products were made but this call cannot keep them now: media is not there',
    })
  })

  it('says media did not answer when holding a product throws', async () => {
    let asked = 0
    const hold: Hold = async ({ ref }) => {
      asked += 1
      if (asked === 2) throw new Error('the media service went away')
      return succeed({ ref, facts: FACTS as never })
    }
    const result = await completed(sourceOf({ hold }), twoImages)
    expect(result.content).toHaveLength(1)
    expect(receiptOf(result).value).toMatchObject({
      notShown: 'the products were made but this call cannot keep them now: media did not answer',
    })
  })

  it.each([null, '', '{}', '{"products":[]}', '{"products":[{"kind":"image"}]}'])(
    'refuses %j as what the Model call gave',
    async content => {
      expect(await generated(sourceOf(), MODEL, content)).toEqual({
        failure: {
          kind: 'ungiven',
          why: 'omne cannot read what the model gave. The model finished and it is charged',
          read: null,
        },
      })
    },
  )
})

describe('the codec of a generate result', () => {
  it('reads back what it wrote, and refuses a result over the byte budget of a Models result', async () => {
    const result = await completed(sourceOf({ byProgram: true }), twoImages)
    const codec = generatedCodec(65_536)
    const written = codec.encode(result)
    if (!('ok' in written)) throw new Error('written')
    expect(codec.decode(written.ok)).toEqual({ ok: result })
    expect(generatedOutput(65_536).check({ value: result } as never)).toEqual({ ok: result })
    expect(generatedCodec(256).encode(result)).toEqual({
      failure: { reason: 'the Models result exceeds resultMaxBytes' },
    })
    expect(codec.decode(new TextEncoder().encode('not json'))).toEqual({
      failure: { reason: 'invalid-generate-result-json' },
    })
  })

  it('refuses an image carried inline: the Tool result policy takes only references', async () => {
    const result = await completed(sourceOf(), twoImages)
    const inline = {
      ...result,
      content: [
        ...result.content,
        {
          kind: 'image',
          id: 'inline',
          visibility: { toHuman: true, toModel: false },
          mediaType: 'image/png',
          inline: 'iVBORw0KGgo=',
        },
      ],
    }
    expect(JSON.stringify(generatedCodec(65_536).encode(inline as never))).toContain('inline-media')
  })
})

describe('the request of a generate', () => {
  const params = { model: MODEL, parameters: { prompt: 'a lighthouse at dusk' } }

  it('is formed by the generation preparation from the call, and nothing the model gave beyond its params', async () => {
    const prepare = vi.fn<Generations['prepare']>(async () =>
      succeed({ kind: 'generation' } as never),
    )
    expect(await generationRequest(sourceOf({ generations: { prepare } }), params)).toEqual({
      ok: { kind: 'generation' },
    })
    expect(prepare.mock.calls).toEqual([
      [
        {
          principal: 'agent',
          tenant: TENANT,
          model: MODEL,
          parameters: params.parameters,
          source: expect.objectContaining({ owner: '@omne-harness/model-tools' }),
        },
      ],
    ])
  })

  const toldOf = async (source: ModelsCallSource) => {
    const formed = await generationRequest(source, params)
    return 'failure' in formed ? callFailureText('Models generate', formed.failure) : 'formed'
  }
  const refusing = (failure: unknown): Generations => ({
    prepare: async () => fail(failure as never),
  })

  it('says it was free and may be sent again where the models cannot be reached', async () => {
    expect(await toldOf(sourceOf())).toBe(
      'Models generate did not run: the generation models cannot be reached now; nothing was sent and nothing is charged. Nothing was done; send the same call again in a minute.',
    )
  })

  it('lists every parameter to correct at once, says it was free, and gives the nearest example', async () => {
    const generations = refusing({
      kind: 'invalid',
      field: 'parameters/quality',
      reason: 'value',
      problems: [
        { parameter: 'quality', text: '-', given: 'best', takes: 'it takes one of low, high' },
        { parameter: 'images', text: '-', given: '/a.png', takes: 'it takes one picture' },
        { parameter: 'prompt', text: '-', given: null, takes: 'it is required: text' },
      ],
      example: { prompt: 'rain', quality: 'low' },
    })
    expect(await toldOf(sourceOf({ generations }))).toBe(
      'Models generate did not run: 3 things to correct. parameters.quality: it takes one of low, high; you gave best. parameters.images: it takes one picture; you gave /a.png. parameters.prompt: it is required: text. Nothing was sent and nothing is charged. An example it takes: {"prompt":"rain","quality":"low"}',
    )
  })

  it('says what a model it cannot use is, from the model list', async () => {
    const world = createWorld()
    world.state.profiles = [
      resolved('llm', MODEL),
      resolved('generation', 'openai/gpt-image-2.6', {
        selectable: false,
        reasons: ['not-enabled'],
      }),
    ]
    const generations = refusing({
      kind: 'invalid',
      field: 'model',
      reason: 'not-a-generation-model',
    })
    const source = { ...world.source(), generations: () => generations }
    expect(await toldOf(source)).toBe(
      `Models generate did not run: ${MODEL} is a chat model, not a generation model. Sending it again will not help. Instead: Models chat asks it, or Models search with kind "generation" lists all.`,
    )
  })
})
