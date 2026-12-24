import { createModelProfiles } from '@omne-harness/model'
import {
  generationExample,
  generationGuideProblems,
  type GenerationParameterDeclaration,
  type GenerationRule,
  type ModelProfileDefinition,
} from '@omne-harness/model-contract'
import { attachModels, modelsExecutor } from '@omne-harness/model-tools'
import { NO_LENGTH } from '@omne-harness/pi-ai-transport/family-kit'
import { describe, expect, it } from 'vitest'
import { createGenerationPreparation } from '../src/generation-preparation.ts'
import { officialGuides, officialProfiles } from '../src/official-profiles.ts'
import { createOfficialProfileSource } from '../src/profile-source.ts'
import { ACCESS } from './support/line-assembly.ts'

const RETRY = { owner: 'tests', name: 'retry', revision: '1', digest: '0'.repeat(64) }
const definitions = officialProfiles({ retryPolicy: RETRY, compactionTriggerPercent: '80' }).filter(
  (each): each is ModelProfileDefinition<'generation'> => each.kind === 'generation',
)
const routeOf = (definition: ModelProfileDefinition) => definition.suppliers[0].model
const MODELS = definitions.map(each => [routeOf(each), each] as const)
const INPUT = { definitions, updatedAt: '2026-12-24T00:00:00Z' }

function guideOf(route: string) {
  const guide = officialGuides[route]
  if (guide === undefined) throw new Error(`${route} has no guide`)
  return guide
}

function desk() {
  const dispatched: unknown[] = []
  const profiles = createModelProfiles(
    createOfficialProfileSource<string>({ ...INPUT, guides: officialGuides }),
  )
  const preparation = createGenerationPreparation<string>({
    profiles,
    supplierOf: ({ supplier }) => {
      dispatched.push(supplier.model)
      return { ok: { ...supplier, credential: { layer: 'official' } } as never }
    },
    now: () => '2026-12-24T03:00:00.000Z',
    deadlineMs: 600_000,
    sendWithinMs: 900_000,
  })
  return {
    dispatched,
    prepare: (model: string, parameters: Readonly<Record<string, unknown>>) =>
      preparation.prepare({
        principal: 'alice',
        tenant: ACCESS.tenant,
        model,
        parameters,
        source: RETRY,
      }),
  }
}

/** The card a caller reads: what inspect answers, whole. */
async function cardOf(model: string): Promise<string> {
  type Context = Parameters<typeof modelsExecutor.execute>[2]
  const context = { signal: new AbortController().signal } as Context
  const profiles = createModelProfiles(
    createOfficialProfileSource<unknown>({ ...INPUT, guides: officialGuides }),
  )
  const scope = { context, limits: {}, finish: async () => ({ ok: undefined }) }
  attachModels(
    scope as never,
    {
      principal: 'alice',
      tenant: ACCESS.tenant,
      profiles: () => profiles,
      requirement: {
        modalities: ['text'],
        source: { owner: 'tests', record: 'need', revision: '1', digest: 'x' },
      },
    } as never,
  )
  const said = await modelsExecutor.execute(
    { command: 'inspect', params: { model, kind: 'generation' } },
    null,
    context,
  )
  return said.text
}

const medium = ({ name, value }: GenerationParameterDeclaration, index: number, type?: string) => ({
  storage: 'content',
  key: `${name}-${String(index)}`,
  mediaType: type ?? (value.kind === 'media' ? value.mediaTypes[0] : ''),
  bytes: '1',
  digest: `sha256:${'0'.repeat(64)}`,
})

/** A value a declaration takes. */
function taken(declared: GenerationParameterDeclaration): unknown {
  const { value } = declared
  switch (value.kind) {
    case 'text':
      return 'x'.repeat(Number(value.minLength ?? 1))
    case 'integer':
    case 'decimal':
      return Number(value.min)
    case 'pairs':
      return 'one = other'
    case 'choice':
      return value.values[0]
    case 'switch':
      return true
    case 'media':
      return value.max === '1' ? medium(declared, 0) : [medium(declared, 0)]
  }
}

/** The values just past a declaration: over each bound it has, and of another kind. */
function past(declared: GenerationParameterDeclaration): readonly unknown[] {
  const { value } = declared
  switch (value.kind) {
    case 'text':
      return ['', 'x'.repeat(Number(value.maxLength) + 1), 7]
    case 'integer':
    case 'decimal':
      return [Number(value.min) - 1, Number(value.max) + 1, 'x']
    case 'pairs':
      return ['no pair', `a = ${'x'.repeat(Number(value.maxLength) + 1)}`, 7]
    case 'choice':
      return ['no-such-value', true]
    case 'switch':
      return ['true', 1]
    case 'media': {
      const many = Array.from({ length: Number(value.max) + 1 }, (_, n) => medium(declared, n))
      const heavy = { ...medium(declared, 0), bytes: String(BigInt(value.maxBytes) + 1n) }
      const strange = medium(declared, 0, 'application/pdf')
      const list = value.max === '1' ? (each: unknown) => each : (each: unknown) => [each]
      return [many, 'x', ...(value.modality === 'image' ? [] : [list(heavy)]), list(strange)]
    }
  }
}

/** The names a rule is broken with, given and left out. */
function against(
  rule: GenerationRule,
): Readonly<{ given: Record<string, unknown>; out: string[] }> {
  switch (rule.kind) {
    case 'apart':
      return { given: { [rule.one[0] as string]: null, [rule.other[0] as string]: null }, out: [] }
    case 'needs':
      return { given: { [rule.given]: null }, out: [rule.also] }
    case 'some':
      return { given: {}, out: [...rule.of] }
    case 'when':
      return { given: { [rule.given]: rule.is, [rule.limits]: undefined }, out: [] }
  }
}

function filled(definition: ModelProfileDefinition<'generation'>) {
  const required = definition.parameters.filter(each => each.required)
  return Object.fromEntries(required.map(each => [each.name, taken(each)]))
}

function breaking(definition: ModelProfileDefinition<'generation'>, rule: GenerationRule) {
  const { given, out } = against(rule)
  const values = Object.entries(given).map(([name, value]) => {
    const declared = definition.parameters.find(each => each.name === name)
    if (declared === undefined) throw new Error(`${name} is not declared`)
    if (value !== undefined && value !== null) return [name, value]
    const other =
      rule.kind === 'when' && value === undefined && declared.value.kind === 'choice'
        ? declared.value.values.find(each => !rule.among.includes(each))
        : undefined
    return [name, other ?? taken(declared)]
  })
  const all = { ...filled(definition), ...(Object.fromEntries(values) as object) }
  return Object.fromEntries(Object.entries(all).filter(([name]) => !out.includes(name)))
}

describe('the guides of the official generation models', () => {
  it('covers every generation model, and no route that is none', () => {
    expect(Object.keys(officialGuides).toSorted()).toEqual(
      MODELS.map(([route]) => route).toSorted(),
    )
  })

  it.each(MODELS)('%s has a guide its profile takes', (route, definition) => {
    expect(generationGuideProblems(definition, guideOf(route))).toEqual([])
  })

  it.each(MODELS)('%s prepares every example of its guide', async (route, definition) => {
    const { prepare, dispatched } = desk()
    const { tasks } = guideOf(route)
    for (const { parameters } of tasks) {
      const given = Object.fromEntries(
        Object.entries(generationExample(definition, parameters)).map(([name, value]) => {
          const declared = definition.parameters.find(each => each.name === name)
          if (declared?.value.kind !== 'media') return [name, value]
          if (!Array.isArray(value)) return [name, medium(declared, 0)]
          return [name, value.map((_, index) => medium(declared, index))]
        }),
      )
      expect(await prepare(route, given)).toHaveProperty('ok')
    }
    expect(dispatched).toHaveLength(tasks.length)
  })

  it.each(MODELS)(
    '%s refuses every parameter past its declaration and every rule broken, with an example, before anything goes out',
    async (route, definition) => {
      const { prepare, dispatched } = desk()
      const cases = [
        ...definition.parameters.flatMap(declared =>
          past(declared).map(value => ({ ...filled(definition), [declared.name]: value })),
        ),
        ...(definition.rules ?? []).map(rule => breaking(definition, rule)),
      ]
      for (const parameters of cases) {
        const answered = await prepare(route, parameters)
        expect(answered, JSON.stringify(parameters).slice(0, 200)).toMatchObject({
          failure: { kind: 'invalid', example: expect.any(Object) as object },
        })
      }
      expect(dispatched).toEqual([])
    },
  )

  it.each(MODELS)('%s has a card of at most 5,000 characters, about 1,200 tokens', async model => {
    const text = await cardOf(model)
    expect(text).toContain('"tasks"')
    expect(text.length).toBeLessThanOrEqual(5_000)
  })

  it.each(MODELS)(
    '%s says no count or length twice: what is declared is not in a note',
    (route, one) => {
      const { media, own = {}, prompt } = guideOf(route)
      for (const { name, value } of one.parameters) {
        const notes = [...(media[name] ?? []), ...(own[name] ?? []), ...prompt].map(
          ({ says }) => says,
        )
        const declared =
          value.kind === 'media' ? value.max : value.kind === 'text' ? value.maxLength : null
        if (declared === null || declared === '1') continue
        const twice = new RegExp(
          `(?:up to|at most|to) ${Number(declared).toLocaleString('en-US')}(?! seconds)\\b`,
          'iu',
        )
        expect(notes.filter(says => twice.test(says))).toEqual([])
      }
    },
  )

  it.each(MODELS)(
    '%s says of every parameter of its own that no call has tried it',
    (route, one) => {
      const { own = {}, notMeasured = [] } = guideOf(route)
      const untried = notMeasured.map(({ says }) => says).join('\n')
      const names = one.parameters.map(({ name }) => name).filter(name => name.startsWith('x-'))
      const silent = names.filter(
        name =>
          !untried.includes(name) &&
          !(own[name] ?? []).some(({ basis }) => basis.kind === 'measured'),
      )
      expect(silent).toEqual([])
    },
  )

  it('leaves room beside the media of a request for its words, under the ceiling of a deployment', () => {
    for (const [route, { parameters, inlineBytes }] of MODELS) {
      if (inlineBytes === undefined) continue
      const media = parameters.reduce(
        (sum, { value }) =>
          value.kind === 'media' && value.modality !== 'image'
            ? sum + Number(value.max) * Number(value.maxBytes)
            : sum,
        0,
      )
      const words = parameters.reduce(
        (sum, { value }) => (value.kind === 'text' ? sum + 3 * Number(value.maxLength) : sum),
        4_096,
      )
      const encoded = 4 * Math.ceil(Math.min(media, Number(inlineBytes)) / 3)
      expect(encoded + words, route).toBeLessThan(33_554_432)
    }
  })

  it.each(MODELS)(
    '%s says the length its maker gives, or that none is given, where only the ceiling of this host is declared',
    (route, one) => {
      const own = one.parameters.some(
        ({ value }) => value.kind === 'text' && value.maxLength === '65536',
      )
      const { prompt, notFound = [] } = guideOf(route)
      const given = prompt.some(({ says }) =>
        /\d (?:English )?(?:words|tokens|characters)/u.test(says),
      )
      expect(!own || given || notFound.includes(NO_LENGTH)).toBe(true)
    },
  )

  it('stays out of the identity of a profile and stands on what it resolves to', async () => {
    const access = { principal: 'alice', tenant: ACCESS.tenant }
    const guides = MODELS.map(([route]) => officialGuides[route])
    const guided = await createOfficialProfileSource<string>({
      ...INPUT,
      guides: officialGuides,
    }).read(access)
    const bare = await createOfficialProfileSource<string>(INPUT).read(access)
    if (!('ok' in guided) || !('ok' in bare)) throw new Error('no profiles')
    expect(guided.ok.candidates.map(each => each.profile)).toEqual(
      bare.ok.candidates.map(each => each.profile),
    )
    expect(guided.ok.source).toEqual(bare.ok.source)
    expect(guided.ok.candidates.map(each => each.guide)).toEqual(guides)
    const keyed = await createOfficialProfileSource<string>(
      { ...INPUT, guides: officialGuides },
      () => ({
        layerOf: () => ({ failure: { kind: 'denied' } }),
        resolve: () => {
          throw new Error('presence must not read secrets')
        },
      }),
    ).read(access)
    expect('ok' in keyed && keyed.ok.candidates.map(each => each.guide)).toEqual(guides)
    expect(bare.ok.candidates.some(each => 'guide' in each)).toBe(false)
  })

  it('does not assemble with a guide its profile would refuse', () => {
    const [route] = MODELS[0] as (typeof MODELS)[number]
    const guides = { [route]: { ...guideOf(route), cost: [] } }
    expect(() => createOfficialProfileSource<string>({ ...INPUT, guides })).toThrow(
      `the guide of ${route} does not fit its profile: no cost is given`,
    )
  })
})
