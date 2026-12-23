import { describe, expect, it } from 'vitest'
import type { Adoption, InstructionSection } from '@omne-harness/agent-contract'
import type { ModelProfile, ProfileResolution } from '@omne-harness/model-contract'
import { profilesLookup } from '../src/previous-model.ts'
import {
  createWorld,
  meterBy,
  owner,
  type World,
  type WorldOptions,
} from './fixtures/context-world.ts'

type Lookup = NonNullable<WorldOptions['models']>
type Asked = Parameters<Lookup>[0]

// The session chose another model since the request before: the same profile reached by another route here, so
// that what the summary request is frozen for tells which of the two it goes to.
const OTHER_ROUTE = 'other-route'
const TEMPERATE = [{ kind: 'temperature', value: 0.5 }] as const
// The definition of the session, published twice: the second time its rules read otherwise.
const coding = (revision: string): Adoption => ({
  owner: 'tenant',
  name: 'coding',
  revision,
  digest: `sha256:coding-${revision}`,
})
const PUBLISHED: Readonly<Record<string, readonly InstructionSection[]>> = {
  '1': [{ id: 'rules', text: '# Rules' }],
  '2': [{ id: 'rules', text: '# Rules, said otherwise' }],
}

async function switched(
  models: ((w: () => World) => Lookup) | undefined,
  options: Readonly<{ entry?: 'due'; requested?: boolean; rewritten?: true }> = {},
) {
  let world: World | undefined
  const w = await createWorld({
    meter: meterBy(1),
    definitions: async ({ definition }) => ({
      kind: 'value',
      value: PUBLISHED[definition.revision] ?? null,
    }),
    ...(models === undefined ? {} : { models: models(() => world as World) }),
    ...(options.entry === undefined
      ? {}
      : { rewrite: { lineOf: async () => ({ unusedMinutes: 55, sharePercent: 0 }) } }),
  })
  world = w
  const first = await w.requests.prepare(
    w.prepareInput({ beforeModelCall: w.passed, definition: coding('1') }),
  )
  if (!('ok' in first) || first.ok.kind !== 'ready')
    throw new Error('the first request is not fixed')
  const frame = w.candidates.at(-1)?.assembled
  const call = w.adoptState(first.ok.state)
  const selection = {
    ...w.selection,
    recipient: { ...w.selection.recipient, route: OTHER_ROUTE },
    resolution: { ...w.selection.resolution, reasons: [] as const, shadowed: [owner] },
    parameters: TEMPERATE,
  }
  const conditions =
    options.requested === false
      ? w.conditions
      : { ...w.conditions, compactionRequested: true as const }
  const definition = coding(options.rewritten === true ? '2' : '1')
  const result = await w.requests.prepare(w.prepareInput({ selection, conditions, definition }))
  if (!('ok' in result)) throw new Error(JSON.stringify(result).slice(0, 300))
  return { w, call, frame, selection, result: result.ok, frozen: w.frozen.at(-1) }
}

const resolves =
  (over: (found: World['selection']['resolution']) => ProfileResolution<'llm'>) =>
  (w: () => World): Lookup =>
  async () =>
    over(w().selection.resolution)
const asIs = resolves(found => found)

describe('a summary request made where the model changed since the request before', () => {
  it('goes to the model before, with its parameters and its two layers, and continues the call before as it was', async () => {
    const asked: Asked[] = []
    const { w, call, frame, result, frozen } = await switched(w => async input => {
      asked.push(input)
      return w().selection.resolution
    })
    expect(result).toMatchObject({ kind: 'needs-compaction', calledFor: 'requested' })
    expect(asked.map(each => each.route)).toEqual(['route'])
    expect(asked[0]?.principal).toBe(w.access.principal)
    expect(frozen?.target.profile).toEqual(w.selection.resolution)
    expect(frozen?.target.parameters).toEqual([])
    expect(frozen?.target.measurement).toEqual(w.selection.resolution.profile.definition.meter)
    expect(frozen?.continues).toEqual({ call, change: 'none' })
    expect(frozen?.frame).toEqual({ system: frame?.system, tools: frame?.tools })
  })

  const gone: readonly (readonly [string, ((w: () => World) => Lookup) | undefined])[] = [
    ['no route resolves here', undefined],
    ['its route names no model now', resolves(() => ({ kind: 'absent', reason: 'unknown-name' }))],
    ['it may not be selected now', resolves(found => ({ ...found, selectable: false }))],
    [
      'its route resolves to another profile now',
      resolves(found => {
        const adoption = { ...found.profile.adoption, revision: 'another' }
        return { ...found, profile: { ...found.profile, adoption } as ModelProfile<'llm'> }
      }),
    ],
    ['the profiles cannot be asked', () => () => Promise.reject(new Error('down'))],
    ['the profiles answer nothing', () => async () => null],
  ]

  it.each(gone)(
    "is the candidate's own where the model before is not to be had: %s",
    async (_case, models) => {
      const { selection, result, frozen, w } = await switched(models)
      expect(result).toMatchObject({ kind: 'needs-compaction', calledFor: 'requested' })
      expect(frozen?.target.profile).toEqual(selection.resolution)
      expect(frozen?.target.parameters).toEqual(TEMPERATE)
      expect(frozen).not.toHaveProperty('continues')
      const candidate = w.candidates.at(-1)?.assembled
      expect(frozen?.frame).toEqual({ system: candidate?.system, tools: candidate?.tools })
    },
  )

  it('keeps the frame with the model: the layers of the call before go to the model before, and the new model gets its own', async () => {
    const back = await switched(asIs, { rewritten: true })
    expect(back.frozen?.frame).toEqual({ system: back.frame?.system, tools: back.frame?.tools })
    expect(JSON.stringify(back.frozen?.frame)).not.toContain('said otherwise')
    const on = await switched(undefined, { rewritten: true })
    const candidate = on.w.candidates.at(-1)?.assembled
    expect(on.frozen?.frame).toEqual({ system: candidate?.system, tools: candidate?.tools })
    expect(JSON.stringify(on.frozen?.frame)).toContain('said otherwise')
  })

  it('compacts before the change for the model before, where the request is at its share of the window', async () => {
    const { w, call, result, frozen } = await switched(asIs, { entry: 'due', requested: false })
    expect(result).toMatchObject({ kind: 'needs-compaction', calledFor: 'before-rewrite' })
    expect(frozen?.target.profile).toEqual(w.selection.resolution)
    expect(frozen?.continues).toEqual({ call, change: 'none' })
  })

  it.each(gone)(
    'compacts before the change for the new model where the model before is not to be had: %s',
    async (_case, models) => {
      const { result, frozen, selection } = await switched(models, {
        entry: 'due',
        requested: false,
      })
      expect(result).toMatchObject({ kind: 'needs-compaction', calledFor: 'before-rewrite' })
      expect(frozen?.target.profile).toEqual(selection.resolution)
      expect(frozen).not.toHaveProperty('continues')
    },
  )
})

describe('the lookup of a model before over the profiles of a deployment', () => {
  it('asks the service there is at each call, and takes no service or a failure of it as no answer', async () => {
    const w = await createWorld()
    const asked = {
      ...w.access,
      route: 'route',
      required: { kind: 'llm' as const, source: w.conditions.source },
    }
    const seen: unknown[] = []
    const answers = (reply: unknown) =>
      ({
        resolve: async (input: unknown) => {
          seen.push(input)
          return reply
        },
      }) as never
    let service: unknown
    const lookup = profilesLookup<string>(() => service as never)
    expect(await lookup(asked)).toBeNull()
    service = answers({ ok: w.selection.resolution })
    expect(await lookup(asked)).toEqual(w.selection.resolution)
    expect(seen).toEqual([asked])
    service = answers({
      failure: { kind: 'unavailable', dependency: 'profiles', diagnostic: 'down' },
    })
    expect(await lookup(asked)).toBeNull()
    expect(seen).toEqual([asked, asked])
  })
})
