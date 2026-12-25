import { expect, it } from 'vitest'
import { tenantCodec, tenantEquals } from '@omne-harness/legal-identity'
import {
  decodeProviderName,
  decodeRevision,
  chatNeedOf,
  meetsNeed,
  profileResolutionValue,
  readProfileResolution,
  supportedReasoningEfforts,
  type ModalityRequirement,
  type ModelNeed,
  type ModelProfileDefinition,
  type ProfileResolution,
} from '@omne-harness/model-contract'

function ok<T>(value: { ok: T } | { failure: unknown }): T {
  if ('failure' in value) throw new Error(JSON.stringify(value.failure))
  return value.ok
}
const tenant = tenantCodec.parse(
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000000"}',
)
if (!tenant.ok) throw new Error('tenant fixture')
const adopted = { owner: 'test', name: 'profile', revision: '1', digest: 'a'.repeat(64) }
const evidence = { owner: 'test', record: 'need', revision: '1', digest: 'n' }
const resolution: ProfileResolution = {
  kind: 'resolved',
  selectable: true,
  reasons: [],
  credential: 'available',
  shadowed: [],
  source: { owner: 'test', record: 'profiles/1', revision: '1', digest: 'source' },
  profile: {
    identity: { kind: 'llm', scope: { kind: 'tenant', tenant: tenant.value }, route: 'default' },
    adoption: adopted,
    revision: ok(decodeRevision('1')),
    updatedAt: '2026-11-16',
    availability: 'active',
    definition: {
      kind: 'llm',
      suppliers: [{ adoption: adopted, provider: ok(decodeProviderName('test')), model: 'test' }],
      fallback: false,
      input: ['text'],
      output: ['text'],
      context: {
        window: { provided: '1000', upstream: [] },
        input: null,
        output: { provided: '100', upstream: [] },
        compactionTriggerPercent: '80',
      },
      limits: [],
      parameters: [{ kind: 'temperature', value: 0.2 }],
      representation: adopted,
      meter: adopted,
      retryPolicy: adopted,
    },
  },
}

it('round trips a frozen profile through JSON and restores legal identity', () => {
  const value = ok(profileResolutionValue(resolution))
  const restored = ok(readProfileResolution(JSON.parse(JSON.stringify(value)), 'llm'))
  expect(restored).toEqual(resolution)
  if (restored.kind !== 'resolved' || restored.profile.identity.scope.kind !== 'tenant')
    throw new Error('scope changed')
  expect(tenantEquals(restored.profile.identity.scope.tenant, tenant.value)).toBe(true)
  expect(Object.isFrozen(restored.profile.definition)).toBe(true)
})

it('round trips a tenant default reasoning effort and a not-enabled reason, and omits an absent effort', () => {
  const configured: ProfileResolution = {
    ...resolution,
    selectable: false,
    reasons: ['not-enabled'],
    defaultReasoningEffort: 'medium',
  }
  const encoded = ok(profileResolutionValue(configured))
  const restored = ok(readProfileResolution(JSON.parse(JSON.stringify(encoded)), 'llm'))
  expect(restored).toEqual(configured)
  const plain = ok(
    readProfileResolution(
      JSON.parse(JSON.stringify(ok(profileResolutionValue(resolution)))),
      'llm',
    ),
  )
  expect(plain.kind === 'resolved' && Object.hasOwn(plain, 'defaultReasoningEffort')).toBe(false)
  const bad = JSON.parse(JSON.stringify(encoded))
  bad.defaultReasoningEffort = 'none'
  expect(readProfileResolution(bad, 'llm')).toHaveProperty('failure')
})

it('retains exactly the efforts a profile offers', () => {
  const value = JSON.parse(JSON.stringify(ok(profileResolutionValue(resolution))))
  value.profile.definition.reasoningEfforts = ['high', 'low', 'max']
  const decoded = ok(readProfileResolution(value, 'llm'))
  if (decoded.kind !== 'resolved') throw new Error('not resolved')
  expect(supportedReasoningEfforts(decoded.profile.definition)).toEqual(['low', 'high', 'max'])
  expect(ok(profileResolutionValue(decoded))).toEqual(value)
  expect(supportedReasoningEfforts({})).toEqual([])
  for (const invalid of [{ high: 'high' }, ['none'], ['low', 'low']]) {
    value.profile.definition.reasoningEfforts = invalid
    expect(readProfileResolution(value, 'llm')).toHaveProperty('failure')
  }
})

it('rejects invalid parameters, forged scope and unknown profile fields', () => {
  const value = JSON.parse(JSON.stringify(ok(profileResolutionValue(resolution))))
  value.profile.definition.parameters[0].value = 3
  expect(readProfileResolution(value, 'llm')).toHaveProperty('failure')
  value.profile.definition.parameters = []
  value.profile.identity.scope.tenant = { ...tenant.value }
  expect(readProfileResolution(value, 'llm')).toHaveProperty('failure')
  const extra = JSON.parse(JSON.stringify(ok(profileResolutionValue(resolution))))
  extra.profile.runtime = {}
  expect(readProfileResolution(extra, 'llm')).toHaveProperty('failure')
})

it('does not execute accessors while decoding external values', () => {
  let calls = 0
  const value = {
    get kind() {
      calls += 1
      return 'absent'
    },
    reason: 'withdrawn',
  }
  expect(readProfileResolution(value, 'llm')).toHaveProperty('failure')
  expect(calls).toBe(0)
})

const withFileTypes = (fileTypes: unknown): unknown => {
  const value = JSON.parse(JSON.stringify(ok(profileResolutionValue(resolution))))
  value.profile.definition.fileTypes = fileTypes
  return value
}

it('round trips the file types a profile takes natively, and leaves the member out when none are declared', () => {
  const restored = ok(
    readProfileResolution(withFileTypes(['application/pdf', 'application/json']), 'llm'),
  )
  if (restored.kind !== 'resolved') throw new Error('not resolved')
  expect(restored.profile.definition.fileTypes).toEqual(['application/pdf', 'application/json'])
  expect(ok(profileResolutionValue(restored))).toEqual(
    withFileTypes(['application/pdf', 'application/json']),
  )
  const plain = ok(readProfileResolution(ok(profileResolutionValue(resolution)), 'llm'))
  expect(plain.kind === 'resolved' && Object.hasOwn(plain.profile.definition, 'fileTypes')).toBe(
    false,
  )
})

it.each([
  ['a media type of a modality', ['image/png']],
  ['a media type that is not canonical', ['Application/PDF']],
  ['a media type with parameters', ['application/pdf; v=1']],
  ['something that is no media type', ['pdf']],
  ['a list that is no list', 'application/pdf'],
])('rejects file types with %s', (_, fileTypes) => {
  expect(readProfileResolution(withFileTypes(fileTypes), 'llm')).toHaveProperty('failure')
})

const definition = {
  kind: 'llm',
  input: ['text', 'image'],
  output: ['text'],
  fileTypes: ['application/pdf'],
} as unknown as ModelProfileDefinition
type Modality = ModalityRequirement['modalities'][number]
const need = (
  required: Readonly<{ modalities: readonly Modality[]; fileTypes?: readonly string[] }>,
): ModelNeed => ({
  kind: 'llm',
  modalities: { input: required.modalities },
  ...(required.fileTypes === undefined ? {} : { fileTypes: required.fileTypes }),
  source: evidence,
})

it.each([
  [{ modalities: ['text'] }, true],
  [{ modalities: ['text', 'image'] }, true],
  [{ modalities: ['text', 'voice'] }, false],
  [{ modalities: ['text', 'video'] }, false],
  [{ modalities: ['text'], fileTypes: [] }, true],
  [{ modalities: ['text'], fileTypes: ['application/pdf'] }, true],
  [{ modalities: ['text'], fileTypes: ['application/pdf', 'application/zip'] }, false],
  [{ modalities: ['voice'], fileTypes: ['application/pdf'] }, false],
] as const)('a profile of text, image and PDF meets %j: %s', (required, covered) => {
  expect(meetsNeed(definition, need(required))).toBe(covered)
})

it('a profile that declares no file types takes no file type', () => {
  const textOnly = {
    kind: 'llm',
    input: ['text'],
    output: ['text'],
  } as unknown as ModelProfileDefinition
  expect(meetsNeed(textOnly, need({ modalities: ['text'], fileTypes: ['application/pdf'] }))).toBe(
    false,
  )
})

it('the chat need of some content asks the model to take it, and states no file type it was not given', () => {
  expect(
    chatNeedOf({ modalities: ['text'], fileTypes: ['application/pdf'], source: evidence }),
  ).toStrictEqual({
    kind: 'llm',
    modalities: { input: ['text'] },
    fileTypes: ['application/pdf'],
    source: evidence,
  })
  expect(chatNeedOf({ modalities: ['text'], source: evidence })).toStrictEqual({
    kind: 'llm',
    modalities: { input: ['text'] },
    source: evidence,
  })
})

it('a decisions profile meets a decisions need of what it takes, and takes no file natively', () => {
  const judge = {
    kind: 'decisions',
    input: ['text'],
    output: ['text'],
  } as unknown as ModelProfileDefinition
  const asks = (over: Partial<ModelNeed>) =>
    ({ kind: 'decisions', source: evidence, ...over }) as ModelNeed
  expect(meetsNeed(judge, asks({ modalities: { input: ['text'] } }))).toBe(true)
  expect(meetsNeed(judge, asks({ modalities: { input: ['image'] } }))).toBe(false)
  expect(meetsNeed(judge, asks({ fileTypes: ['application/pdf'] }))).toBe(false)
  expect(meetsNeed(judge, { kind: 'llm', source: evidence })).toBe(false)
})

it('a need that asks for no modality is met by any profile of its kind', () => {
  expect(meetsNeed(definition, { kind: 'llm', source: evidence })).toBe(true)
  expect(meetsNeed(definition, { kind: 'llm', modalities: {}, source: evidence })).toBe(true)
})

it('a profile meets a need of its own kind only, and gives what the need asks it to give', () => {
  expect(meetsNeed(definition, { kind: 'decisions', source: evidence })).toBe(false)
  const gives = (output: readonly Modality[]) =>
    ({ kind: 'llm', modalities: { output }, source: evidence }) as ModelNeed
  expect(meetsNeed(definition, gives(['text']))).toBe(true)
  expect(meetsNeed(definition, gives(['image']))).toBe(false)
})
