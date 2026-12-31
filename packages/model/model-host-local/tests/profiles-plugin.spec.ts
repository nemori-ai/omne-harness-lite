import { Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { Adoption, ModalityRequirement, ModelNeed } from '@omne-harness/model-contract'
import type { ModelChoices } from '@omne-harness/model-contract/provider'
import { createScriptedModelProfiles } from '@omne-harness/model-contract/testing'
import { ModelProfilesService } from '@omne-harness/model-cordis-contract/cordis'
import { officialOpenAiProfiles, OPENAI_RECORDS } from '@omne-harness/pi-ai-openai'
import { ANTHROPIC_RECORDS, officialAnthropicProfiles } from '@omne-harness/pi-ai-anthropic'
import { DEEPSEEK_RECORDS, officialDeepSeekProfiles } from '@omne-harness/pi-ai-deepseek'
import { GLM_RECORDS, officialGlmProfiles } from '@omne-harness/pi-ai-glm'
import { GOOGLE_RECORDS, officialGoogleProfiles } from '@omne-harness/pi-ai-google'
import { officialKimiProfiles, KIMI_RECORDS } from '@omne-harness/pi-ai-kimi'
import { MINIMAX_RECORDS, officialMiniMaxProfiles } from '@omne-harness/pi-ai-minimax'
import { XIAOMI_RECORDS, officialXiaomiProfiles } from '@omne-harness/pi-ai-xiaomi'
import { officialQwenProfiles, QWEN_RECORDS } from '@omne-harness/pi-ai-qwen'
import { officialXaiProfiles, XAI_RECORDS } from '@omne-harness/pi-ai-xai'
import { expect, it } from 'vitest'
import { serveModelCredential } from '../src/cordis.ts'
import { ModelProfilesLocalPlugin } from '../src/cordis.ts'

const principal = { owner: 'model-host-local-tests', subject: 'reader' }

function tenantOf(organization: string, account: string): TenantId {
  const parsed = tenantCodec.parse(
    JSON.stringify({
      organization: `org_${organization.padStart(26, '0')}`,
      account: `acc_${account.padStart(26, '0')}`,
    }),
  )
  if (!parsed.ok) throw new Error('fixture tenant')
  return parsed.value
}

const TENANT = tenantOf('1', '1')

const RETRY: Adoption = {
  owner: 'model-host-local-tests',
  name: 'retry',
  revision: '1',
  digest: '0'.repeat(64),
}
const CONFIG = {
  retryPolicy: RETRY,
  compactionTriggerPercent: '80',
  updatedAt: '2026-11-01T00:00:00Z',
} as const

const MODALITY_SOURCE = {
  owner: 'model-host-local-tests',
  record: 'modality',
  revision: '1',
  digest: 'digest-modality',
}
const requirement = (modalities: ModalityRequirement['modalities']): ModelNeed<'llm'> => ({
  kind: 'llm',
  modalities: { input: modalities },
  source: MODALITY_SOURCE,
})

const ROUTES = [
  ...OPENAI_RECORDS,
  ...ANTHROPIC_RECORDS,
  ...QWEN_RECORDS,
  ...KIMI_RECORDS,
  ...DEEPSEEK_RECORDS,
  ...GLM_RECORDS,
  ...MINIMAX_RECORDS,
  ...XIAOMI_RECORDS,
  ...GOOGLE_RECORDS,
  ...XAI_RECORDS,
]
  .filter(record => record.status === 'current')
  .map(record => record.name)

const OFFICIAL = (() => {
  const input = { retryPolicy: RETRY, compactionTriggerPercent: CONFIG.compactionTriggerPercent }
  return [
    ...officialOpenAiProfiles(input),
    ...officialAnthropicProfiles(input),
    ...officialQwenProfiles(input),
    ...officialKimiProfiles(input),
    ...officialDeepSeekProfiles(input),
    ...officialGlmProfiles(input),
    ...officialMiniMaxProfiles(input),
    ...officialXiaomiProfiles(input),
    ...officialGoogleProfiles(input),
    ...officialXaiProfiles(input),
  ]
})()
const DEFINITION_OF = new Map(ROUTES.map((route, index) => [route, OFFICIAL[index]]))

function takes(route: string, modality: 'voice' | 'image'): boolean {
  return DEFINITION_OF.get(route)?.input.includes(modality) ?? false
}

async function loaded() {
  const ctx = new Context()
  const fiber = await ctx.plugin(ModelProfilesLocalPlugin, CONFIG)
  return { ctx, fiber }
}

function must<T>(outcome: { ok: T } | { failure: unknown }): T {
  if ('ok' in outcome) return outcome.ok
  throw new Error(`expected success, got ${JSON.stringify(outcome.failure)}`)
}

it('serves the official profiles as the modelProfiles service', async () => {
  const { ctx } = await loaded()
  expect(ctx.modelProfiles).toBeInstanceOf(ModelProfilesService)
  expect(ctx.modelProfiles?.list).toEqual(expect.any(Function))
  expect(ctx.modelProfiles?.resolve).toEqual(expect.any(Function))
})

it('resolves every official route of the installed families to the profile definition its family publishes', async () => {
  const { ctx } = await loaded()
  const service = ctx.modelProfiles
  if (service === undefined) throw new Error('no modelProfiles service')
  const official = OFFICIAL
  expect(official).toHaveLength(ROUTES.length)
  for (const [index, route] of ROUTES.entries()) {
    const resolved = must(
      await service.resolve({
        principal,
        tenant: TENANT,
        route,
        required: requirement(['text']),
      }),
    )
    if (resolved.kind !== 'resolved') throw new Error(`route ${route} is ${resolved.kind}`)
    expect(resolved.profile.definition).toEqual(official[index])
    expect(resolved.profile.identity).toEqual({ scope: { kind: 'factory' }, kind: 'llm', route })
  }
})

it('lists every current record as a selectable choice, all with an unavailable credential', async () => {
  const { ctx } = await loaded()
  const service = ctx.modelProfiles
  if (service === undefined) throw new Error('no modelProfiles service')
  const choices: ModelChoices<'llm'> = must(
    await service.list({
      principal,
      tenant: TENANT,
      selected: null,
      required: requirement(['text']),
    }),
  )
  expect(choices.choices).toHaveLength(ROUTES.length)
  expect(choices.selected).toBeNull()
  for (const choice of choices.choices) {
    if (choice.kind !== 'resolved') throw new Error(`a choice is ${choice.kind}`)
    expect(choice.selectable).toBe(true)
    expect(choice.credential).toBe('unavailable')
  }
  expect(
    new Set(
      choices.choices.map(choice =>
        choice.kind === 'resolved' ? choice.profile.identity.route : '',
      ),
    ),
  ).toEqual(new Set(ROUTES))
})

it('answers a voice requirement as unselectable with only the modality reason, on the same profile, on every route that takes no voice', async () => {
  const { ctx } = await loaded()
  const service = ctx.modelProfiles
  if (service === undefined) throw new Error('no modelProfiles service')
  for (const route of ROUTES.filter(route => !takes(route, 'voice'))) {
    const plain = must(
      await service.resolve({
        principal,
        tenant: TENANT,
        route,
        required: requirement(['text']),
      }),
    )
    const voice = must(
      await service.resolve({
        principal,
        tenant: TENANT,
        route,
        required: requirement(['text', 'voice']),
      }),
    )
    if (plain.kind !== 'resolved' || voice.kind !== 'resolved') throw new Error('expected resolved')
    expect(voice.selectable, route).toBe(false)
    expect(voice.reasons, route).toEqual(['modality'])
    expect(voice.profile, route).toBe(plain.profile)
  }
})

it('serves every official profile that takes voice as selectable for a voice requirement', async () => {
  const { ctx } = await loaded()
  const service = ctx.modelProfiles
  if (service === undefined) throw new Error('no modelProfiles service')
  for (const route of ROUTES.filter(route => takes(route, 'voice'))) {
    const voice = must(
      await service.resolve({
        principal,
        tenant: TENANT,
        route,
        required: requirement(['text', 'voice']),
      }),
    )
    if (voice.kind !== 'resolved') throw new Error(`the route ${route} is ${voice.kind}`)
    expect(voice.selectable, route).toBe(true)
    expect(voice.profile.definition.input, route).toEqual(DEFINITION_OF.get(route)?.input)
  }
})

it('offers image input on exactly the routes whose profile takes an image, when an image is required', async () => {
  const { ctx, fiber } = await loaded()
  try {
    const service = ctx.modelProfiles
    if (service === undefined) throw new Error('no modelProfiles service')
    const choices = must(
      await service.list({
        principal,
        tenant: TENANT,
        selected: null,
        required: requirement(['text', 'image']),
      }),
    )
    const selectable = choices.choices.flatMap(choice =>
      choice.kind === 'resolved' && choice.selectable ? [choice.profile.identity.route] : [],
    )
    expect(selectable.toSorted()).toEqual(ROUTES.filter(route => takes(route, 'image')).toSorted())
  } finally {
    await fiber.dispose()
  }
})

it('publishes modelProfiles while it lives and withdraws it when disposed', async () => {
  const { ctx, fiber } = await loaded()
  expect(ctx.modelProfiles).toBeInstanceOf(ModelProfilesService)
  await fiber.dispose()
  expect(ctx.modelProfiles).toBeUndefined()
})

it('answers unavailable through a handle kept past removal, instead of the old snapshot', async () => {
  const { ctx, fiber } = await loaded()
  const handle = ctx.modelProfiles
  if (handle === undefined) throw new Error('no modelProfiles service')
  await fiber.dispose()
  const answer = await handle.list({
    principal,
    tenant: TENANT,
    selected: null,
    required: requirement(['text']),
  })
  expect(answer).toEqual({
    failure: {
      kind: 'unavailable',
      dependency: 'model-profiles',
      diagnostic: 'plugin-removed',
    },
  })
})

it('reads one snapshot at construction: every read of the plugin sees the same profiles', async () => {
  const { ctx } = await loaded()
  const service = ctx.modelProfiles
  if (service === undefined) throw new Error('no modelProfiles service')
  const first = must(
    await service.resolve({
      principal,
      tenant: TENANT,
      route: ROUTES[0] ?? '',
      required: requirement(['text']),
    }),
  )
  const second = must(
    await service.resolve({
      principal,
      tenant: TENANT,
      route: ROUTES[0] ?? '',
      required: requirement(['text']),
    }),
  )
  if (first.kind !== 'resolved' || second.kind !== 'resolved') throw new Error('expected resolved')
  expect(second.profile).toBe(first.profile)
})

it('fails to load on a configuration it cannot accept, and publishes nothing', async () => {
  const invalid: readonly unknown[] = [
    {},
    { ...CONFIG, retryPolicy: undefined },
    { ...CONFIG, retryPolicy: { ...RETRY, owner: '' } },
    { ...CONFIG, retryPolicy: 'retry' },
    { ...CONFIG, compactionTriggerPercent: 80 },
    { ...CONFIG, compactionTriggerPercent: '0' },
    { ...CONFIG, compactionTriggerPercent: '101' },
    { ...CONFIG, compactionTriggerPercent: '80.0' },
    { ...CONFIG, updatedAt: '2026-11-01 00:00:00' },
    { ...CONFIG, updatedAt: 1_790_000_000 },
  ]
  for (const config of invalid) {
    const ctx = new Context()
    await expect(
      ctx.plugin(ModelProfilesLocalPlugin, config as Parameters<typeof ctx.plugin>[1]),
    ).rejects.toThrow()
    expect(ctx.modelProfiles, JSON.stringify(config)).toBeUndefined()
  }
})

async function failsToLoad(updatedAt: string) {
  const ctx = new Context()
  await expect(ctx.plugin(ModelProfilesLocalPlugin, { ...CONFIG, updatedAt })).rejects.toThrow(
    /updatedAt/u,
  )
  expect(ctx.modelProfiles).toBeUndefined()
}

it('refuses an updatedAt that has the instant shape but is not on the calendar', async () => {
  await failsToLoad('2026-13-45T99:99:99Z')
  await failsToLoad('2026-02-30T00:00:00Z')
})

it('refuses an updatedAt with a numeric offset, even one that names the same instant', async () => {
  await failsToLoad('2026-11-01T08:00:00+08:00')
  await failsToLoad('2026-11-01T00:00:00-00:00')
})

it('passes the configuration through to the profiles it publishes', async () => {
  const ctx = new Context()
  await ctx.plugin(ModelProfilesLocalPlugin, { ...CONFIG, compactionTriggerPercent: '55' })
  const service = ctx.modelProfiles
  if (service === undefined) throw new Error('no modelProfiles service')
  const resolved = must(
    await service.resolve({
      principal,
      tenant: TENANT,
      route: ROUTES[0] ?? '',
      required: requirement(['text']),
    }),
  )
  if (resolved.kind !== 'resolved') throw new Error('expected resolved')
  expect(resolved.profile.definition.context.compactionTriggerPercent).toBe('55')
  expect(resolved.profile.definition.retryPolicy).toEqual(RETRY)
  expect(resolved.profile.updatedAt).toBe(CONFIG.updatedAt)
})

it('agrees with the scripted double on the answers it can register, and on the tenant denial', async () => {
  const { ctx } = await loaded()
  const service = ctx.modelProfiles
  if (service === undefined) throw new Error('no modelProfiles service')
  const route = ROUTES[0] ?? ''
  const required = requirement(['text'])
  const real = must(await service.resolve({ principal, tenant: TENANT, route, required }))
  const realList = must(
    await service.list({ principal, tenant: TENANT, selected: route, required }),
  )

  const scripted = createScriptedModelProfiles()
  scripted.setAccess({ principal, tenant: TENANT }, 'allow')
  scripted.setResolution({ principal, tenant: TENANT, route, required }, { ok: real })
  scripted.setList({ principal, tenant: TENANT, selected: route, required }, { ok: realList })
  expect(await scripted.profiles.resolve({ principal, tenant: TENANT, route, required })).toEqual({
    ok: real,
  })
  expect(
    await scripted.profiles.list({
      principal,
      tenant: TENANT,
      selected: route,
      required,
    }),
  ).toEqual({ ok: realList })

  const unscripted = { ...principal, subject: 'other' }
  expect(
    await scripted.profiles.resolve({
      principal: unscripted,
      tenant: TENANT,
      route,
      required,
    }),
  ).toEqual({
    failure: { kind: 'denied', action: 'profiles.resolve' },
  })
  expect(
    must(
      await service.resolve({
        principal: unscripted,
        tenant: TENANT,
        route,
        required,
      }),
    ).kind,
  ).toBe('resolved')

  const copied = structuredClone(TENANT)
  expect(await scripted.profiles.resolve({ principal, tenant: copied, route, required })).toEqual({
    failure: { kind: 'denied', action: 'tenant' },
  })
  expect(await service.resolve({ principal, tenant: copied, route, required })).toEqual({
    failure: { kind: 'denied', action: 'tenant' },
  })
})

it('serves a reloaded plugin from its own snapshot while the removed handle stays unavailable', async () => {
  const ctx = new Context()
  const first = await ctx.plugin(ModelProfilesLocalPlugin, CONFIG)
  const oldHandle = ctx.modelProfiles
  if (oldHandle === undefined) throw new Error('no modelProfiles service')
  await first.dispose()
  await ctx.plugin(ModelProfilesLocalPlugin, { ...CONFIG, compactionTriggerPercent: '90' })
  const route = ROUTES[0] ?? ''
  const served = must(
    await ctx.modelProfiles!.resolve({
      principal,
      tenant: TENANT,
      route,
      required: requirement(['text']),
    }),
  )
  if (served.kind !== 'resolved') throw new Error('expected resolved')
  expect(served.profile.definition.context.compactionTriggerPercent).toBe('90')
  expect(
    await oldHandle.resolve({
      principal,
      tenant: TENANT,
      route,
      required: requirement(['text']),
    }),
  ).toEqual({
    failure: { kind: 'unavailable', dependency: 'model-profiles', diagnostic: 'plugin-removed' },
  })
})

it('reads the current trusted credential service for the caller without consuming a secret', async () => {
  const ctx = new Context()
  let configured = false
  const reads: string[] = []
  serveModelCredential(ctx, {
    layerOf: query => {
      reads.push(query.provider)
      expect(query.access).toEqual({ principal, tenant: TENANT })
      expect(query.official).toBe(true)
      return configured ? { ok: { layer: 'official' } } : { failure: { kind: 'missing' } }
    },
    resolve: () => {
      throw new Error('listing must not resolve a secret')
    },
  })
  await ctx.plugin(ModelProfilesLocalPlugin, CONFIG)
  try {
    const service = ctx.modelProfiles
    if (service === undefined) throw new Error('profiles not installed')
    const input = {
      principal,
      tenant: TENANT,
      selected: null,
      required: requirement(['text']),
    } as const
    const first = must(await service.list(input))
    expect(
      first.choices.every(
        choice =>
          choice.kind === 'resolved' && choice.selectable && choice.credential === 'missing',
      ),
    ).toBe(true)
    // One read per provider of the official profiles, each once.
    expect(reads.toSorted()).toEqual(['fal', 'jina', 'openai', 'openrouter'])
    configured = true
    const second = must(await service.list(input))
    expect(
      second.choices.every(
        choice =>
          choice.kind === 'resolved' && choice.selectable && choice.credential === 'available',
      ),
    ).toBe(true)
    expect(reads.toSorted()).toEqual([
      'fal',
      'fal',
      'jina',
      'jina',
      'openai',
      'openai',
      'openrouter',
      'openrouter',
    ])
  } finally {
    await ctx.fiber.dispose()
  }
})
