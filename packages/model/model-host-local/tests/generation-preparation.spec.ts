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
  })
  return (parameters: Readonly<Record<string, unknown>>, model = 'lab/draw') =>
    preparation.prepare({ principal: 'alice', tenant, model, parameters, source: SOURCE })
}

describe('the fixed request of a generation call', () => {
  it('holds the parameters given, sorted by name, sent once, with a deadline from the clock', async () => {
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
    expect(request.deadline).toBe('2026-12-03T03:10:00.000Z')
    expect(request.retryPolicy).toEqual(NO_RESEND_RETRY_POLICY)
    expect(request.profile).toEqual(PROFILE.adoption)
    expect(request.source).toEqual(SOURCE)
    expect(judgeFixedModelRequest(request)).toEqual({ ok: request })
  })

  it.each([
    ['a name off the vocabulary', { prompt: 'x', style: 'oil' }, 'invalid', 'parameters/style'],
    ['a name the model does not take', { prompt: 'x', seed: 7 }, 'unsupported', 'parameters/seed'],
    ['a text too long', { prompt: 'x'.repeat(21) }, 'invalid', 'parameters/prompt'],
    ['an empty text', { prompt: '' }, 'invalid', 'parameters/prompt'],
    ['a number out of its range', { prompt: 'x', count: 9 }, 'invalid', 'parameters/count'],
    [
      'more products than the model makes',
      { prompt: 'x', count: 3 },
      'invalid',
      'parameters/count',
    ],
    ['a choice not offered', { prompt: 'x', quality: 'max' }, 'invalid', 'parameters/quality'],
    ['a switch that is no boolean', { prompt: 'x', audio: 'yes' }, 'invalid', 'parameters/audio'],
    ['a required one left out', { count: 1 }, 'invalid', 'parameters/prompt'],
  ])('answers %s with %s, naming the field', async (_case, parameters, kind, field) => {
    expect(await scene()(parameters)).toMatchObject({ failure: { kind, field } })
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
