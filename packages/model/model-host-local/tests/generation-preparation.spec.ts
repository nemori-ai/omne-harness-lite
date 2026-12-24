import { accountCodec, organizationCodec, tenant as tenantOf } from '@omne-harness/legal-identity'
import { NO_RESEND_RETRY_POLICY } from '@omne-harness/model'
import {
  decodeProviderName,
  type ModelFailure,
  type ModelNeed,
  type ModelProfile,
  type ProfileResolution,
} from '@omne-harness/model-contract'
import { judgeFixedModelRequest } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import { createGenerationPreparation } from '../src/generation-preparation.ts'

const organization = organizationCodec.parse('org_00000000000000000000000001')
const account = accountCodec.parse('acc_00000000000000000000000001')
if (!organization.ok || !account.ok) throw new Error('no tenant for the tests')
const tenant = tenantOf(organization.value, account.value)
const adoption = (name: string, digit: string) => ({
  owner: 'tests',
  name,
  revision: '1',
  digest: digit.repeat(64),
})
const SOURCE = adoption('model-tools', '2')
const named = decodeProviderName('openrouter')
if (!('ok' in named)) throw new Error('no provider name')
const OPENROUTER = named.ok
const NOW = '2026-12-03T03:00:00.000Z'
const PROFILE: ModelProfile<'generation'> = {
  identity: { scope: { kind: 'factory' }, kind: 'generation', route: 'lab/draw' },
  adoption: adoption('lab/draw', '4'),
  revision: '1' as never,
  updatedAt: '2026-12-03T00:00:00Z',
  availability: 'active',
  definition: {
    kind: 'generation',
    suppliers: [{ adoption: adoption('supplier', '5'), provider: OPENROUTER, model: 'lab/draw' }],
    fallback: false,
    input: ['text'],
    output: ['image'],
    retryPolicy: adoption('retry', '3'),
    maxProducts: '2',
    parameters: [
      { name: 'prompt', required: true, value: { kind: 'text', maxLength: '20' } },
      { name: 'count', required: false, value: { kind: 'integer', min: '1', max: '4' } },
      { name: 'quality', required: false, value: { kind: 'choice', values: ['low', 'high'] } },
      { name: 'audio', required: false, value: { kind: 'switch' } },
    ],
  },
}

type Scene = Readonly<{
  resolution?: ProfileResolution
  profilesFailure?: ModelFailure
  now?: string | null
}>
function scene({ resolution, profilesFailure, now = NOW }: Scene = {}) {
  const resolved: ProfileResolution = resolution ?? {
    kind: 'resolved',
    profile: PROFILE,
    source: adoption('profiles', '6') as never,
    selectable: true,
    reasons: [],
    credential: 'available',
    shadowed: [],
  }
  const preparation = createGenerationPreparation<string>({
    profiles: {
      resolve: async (input: Readonly<{ required: ModelNeed }>) => {
        expect(input.required.kind).toBe('generation')
        return profilesFailure === undefined ? { ok: resolved } : { failure: profilesFailure }
      },
    } as never,
    supplierOf: ({ supplier }) => ({
      ok: { ...supplier, credential: { layer: 'official' } } as never,
    }),
    now: () => now,
    deadlineMs: 600_000,
    sendWithinMs: 900_000,
  })
  return (parameters: Readonly<Record<string, unknown>>, model = 'lab/draw') =>
    preparation.prepare({ principal: 'alice', tenant, model, parameters, source: SOURCE })
}

describe('the fixed request of a generation call', () => {
  it('holds the parameters given, sorted by name, sent once, sent by a moment from the clock, with the upstream span as given', async () => {
    const prepared = await scene()({
      quality: 'low',
      prompt: 'a red square',
      count: 2,
      audio: true,
    })
    if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared))
    const request = prepared.ok
    expect(request.parameters).toEqual([
      { name: 'audio', value: true },
      { name: 'count', value: '2' },
      { name: 'prompt', value: 'a red square' },
      { name: 'quality', value: 'low' },
    ])
    expect(request.sendBy).toBe('2026-12-03T03:15:00.000Z')
    expect(request.deadlineMs).toBe('600000')
    expect(request.retryPolicy).toEqual(NO_RESEND_RETRY_POLICY)
    expect(request.profile).toEqual(PROFILE.adoption)
    expect(request.source).toEqual(SOURCE)
    expect(judgeFixedModelRequest(request)).toEqual({ ok: request })
  })

  it('takes the upstream span its profile names over the deployment one', async () => {
    const own: ModelProfile<'generation'> = {
      ...PROFILE,
      definition: { ...PROFILE.definition, deadlineMs: '3600000' },
    }
    const prepared = await scene({
      resolution: {
        kind: 'resolved',
        profile: own,
        source: adoption('profiles', '6') as never,
        selectable: true,
        reasons: [],
        credential: 'available',
        shadowed: [],
      },
    })({ prompt: 'a long shot' })
    if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared))
    expect(prepared.ok.deadlineMs).toBe('3600000')
  })

  const invalid = (field: string, reason: string) => ({
    kind: 'invalid',
    field,
    reason,
    problems: [
      expect.objectContaining({
        parameter: field.replace('parameters/', ''),
        reason,
        text: expect.any(String) as string,
        takes: expect.any(String) as string,
      }) as unknown,
    ],
  })
  it.each([
    [
      'a name off the vocabulary',
      { prompt: 'x', style: 'oil' },
      invalid('parameters/style', 'unknown-parameter'),
    ],
    [
      'a name the model does not take',
      { prompt: 'x', seed: 7 },
      invalid('parameters/seed', 'not-taken'),
    ],
    ['a text too long', { prompt: 'x'.repeat(21) }, invalid('parameters/prompt', 'value')],
    ['an empty text', { prompt: '' }, invalid('parameters/prompt', 'value')],
    ['a number out of its range', { prompt: 'x', count: 9 }, invalid('parameters/count', 'value')],
    [
      'more products than the model makes',
      { prompt: 'x', count: 3 },
      invalid('parameters/count', 'over-max-products'),
    ],
    [
      'a choice not offered',
      { prompt: 'x', quality: 'max' },
      invalid('parameters/quality', 'value'),
    ],
    [
      'a switch that is no boolean',
      { prompt: 'x', audio: 'yes' },
      invalid('parameters/audio', 'value'),
    ],
    ['a required one left out', { count: 1 }, invalid('parameters/prompt', 'missing')],
  ])(
    'answers %s with the failure that names the field and why',
    async (_case, parameters, failure) => {
      expect(await scene()(parameters)).toEqual({ failure })
    },
  )

  it('names every parameter that is not as declared at once, the first of them as the field', async () => {
    const answered = await scene()({ count: 9, quality: 'max', seed: 1 })
    expect(answered).toMatchObject({
      failure: { kind: 'invalid', field: 'parameters/count', reason: 'value' },
    })
    expect(
      'failure' in answered && 'problems' in answered.failure
        ? answered.failure.problems.map(each => `${each.parameter} ${each.reason}`)
        : [],
    ).toEqual(['count value', 'quality value', 'seed not-taken', 'prompt missing'])
  })

  it('answers that its basis is unavailable when the clock cannot be read, and sends nothing', async () => {
    expect(await scene({ now: null })({ prompt: 'x' })).toEqual({
      failure: { kind: 'unavailable', dependency: 'model-clock', diagnostic: 'unreadable' },
    })
  })

  it('answers what the profiles answer: a name that is no generation model, a model turned off, a failure', async () => {
    const absent = scene({ resolution: { kind: 'absent', reason: 'unknown-name' } })
    expect(await absent({ prompt: 'x' })).toEqual({
      failure: { kind: 'invalid', field: 'model', reason: 'not-a-generation-model' },
    })
    const off = scene({
      resolution: {
        kind: 'resolved',
        profile: PROFILE,
        source: adoption('profiles', '6') as never,
        selectable: false,
        reasons: ['not-enabled'],
        credential: 'available',
        shadowed: [],
      },
    })
    expect(await off({ prompt: 'x' })).toEqual({
      failure: { kind: 'invalid', field: 'model', reason: 'not-enabled' },
    })
    const away = { kind: 'unavailable', dependency: 'model-profiles', diagnostic: 'x' } as const
    expect(await scene({ profilesFailure: away })({ prompt: 'x' })).toEqual({ failure: away })
  })
})

const IMAGE = Object.freeze({
  storage: 'media',
  key: 'objects/aa/bike.png',
  mediaType: 'image/png',
  bytes: '1523492',
  digest: `sha256:${'a'.repeat(64)}`,
})
const SECOND = Object.freeze({ ...IMAGE, key: 'objects/bb/boat.jpg', mediaType: 'image/jpeg' })
const VOICE = Object.freeze({ ...IMAGE, key: 'objects/cc/voice.wav', mediaType: 'audio/wav' })
const MEDIA_PROFILE: ModelProfile<'generation'> = {
  ...PROFILE,
  definition: {
    ...PROFILE.definition,
    input: ['text', 'image'],
    parameters: [
      { name: 'prompt', required: true, value: { kind: 'text', maxLength: '20' } },
      {
        name: 'images',
        required: false,
        value: {
          kind: 'media',
          modality: 'image',
          max: '2',
          maxBytes: '10485760',
          mediaTypes: ['image/png'],
        },
      },
      {
        name: 'firstFrame',
        required: false,
        value: {
          kind: 'media',
          modality: 'image',
          max: '1',
          maxBytes: '10485760',
          mediaTypes: ['image/png'],
        },
      },
    ],
  },
}
const mediaScene = () =>
  scene({
    resolution: {
      kind: 'resolved',
      profile: MEDIA_PROFILE,
      source: adoption('profiles', '6') as never,
      selectable: true,
      reasons: [],
      credential: 'available',
      shadowed: [],
    },
  })

describe('the media parameters of a generation call', () => {
  it('holds one reference as a list of one, and a list in the order given, references only', async () => {
    const prepared = await mediaScene()({
      prompt: 'make it blue',
      firstFrame: IMAGE,
      images: [SECOND, IMAGE],
    })
    if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared))
    expect(prepared.ok.parameters).toEqual([
      { name: 'firstFrame', value: [IMAGE] },
      { name: 'images', value: [SECOND, IMAGE] },
      { name: 'prompt', value: 'make it blue' },
    ])
    expect(judgeFixedModelRequest(prepared.ok)).toEqual({ ok: prepared.ok })
  })

  it('takes the same image twice: each is one image to the upstream', async () => {
    const prepared = await mediaScene()({ prompt: 'x', images: [IMAGE, IMAGE] })
    expect(prepared).toMatchObject({
      ok: { parameters: [{ name: 'images', value: [IMAGE, IMAGE] }, { name: 'prompt' }] },
    })
  })

  it.each([
    ['no reference at all', [], 'value'],
    ['a text instead of a reference', 'objects/aa/bike.png', 'value'],
    ['a reference without its digest', { ...IMAGE, digest: undefined }, 'value'],
    [
      'a reference with a field of its own',
      { ...IMAGE, url: 'https://example.com/x.png' },
      'value',
    ],
    ['more images than the model takes', [IMAGE, SECOND, IMAGE], 'too-many'],
    ['a medium of another modality', [IMAGE, VOICE], 'modality'],
  ])('answers %s with invalid, naming the parameter and why', async (_case, images, reason) => {
    expect(await mediaScene()({ prompt: 'x', images })).toMatchObject({
      failure: { kind: 'invalid', field: 'parameters/images', reason },
    })
  })

  it('answers a media parameter the model does not take with invalid, and reads nothing', async () => {
    expect(await scene()({ prompt: 'x', images: IMAGE })).toMatchObject({
      failure: { kind: 'invalid', field: 'parameters/images', reason: 'not-taken' },
    })
    expect(await mediaScene()({ prompt: 'x', lastFrame: IMAGE })).toMatchObject({
      failure: { kind: 'invalid', field: 'parameters/lastFrame', reason: 'not-taken' },
    })
  })
})
