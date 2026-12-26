import { describe, expect, it } from 'vitest'
import {
  readBodyText,
  type AssetLayer,
  type JsonValue,
  type AssetLayerSource,
  type Candidate,
  type LayerInput,
} from '@omne-harness/assets'
import {
  createConverterDefinitions,
  type ConverterChoices,
  type ConverterLayers,
} from '@omne-harness/media-adapters'
import { T1 } from './world.ts'

const LIMITS = {
  maxBytes: 4096,
  maxDepth: 8,
  maxItems: 64,
  maxMembers: 32,
  maxStringLength: 512,
  maxNumberLength: 20,
}
function read(body: unknown): JsonValue {
  const text = readBodyText(JSON.stringify(body), LIMITS)
  if (text.kind !== 'ok') throw new Error(text.kind)
  return text.value
}
const bodyOf = (kind: string, engine: string) =>
  read({ kind, engine, parameters: { language: 'en' }, egress: { kind: 'in-process' } })

type Held = Readonly<{ version: string; body: JsonValue; disabled?: boolean }>
/** One layer: per asset name what it holds, or that it cannot be read. */
type Layer = Readonly<Record<string, Held>> | 'unreadable'

function source(layer: AssetLayer, held: Layer, asked: string[]): AssetLayerSource {
  return {
    layer,
    list: async () => ({ layer, state: 'not-applicable' }),
    async candidates(capability): Promise<LayerInput> {
      asked.push(`${layer}:${capability.category}/${capability.name}`)
      if (held === 'unreadable') return { layer, state: 'unavailable' }
      const one = held[capability.name]
      if (one === undefined) return { layer, state: 'read', candidates: [] }
      const candidate: Candidate = {
        asset: `${layer}/${capability.category}/${capability.name}`,
        version: one.version,
        disabled: one.disabled ?? false,
        immutable: false,
        replaceLocked: false,
      }
      return { layer, state: 'read', candidates: [candidate] }
    },
  }
}

type Asked = Readonly<{ named?: ConverterChoices | 'unread'; unreadableBodies?: readonly string[] }>

function definitions(
  official: Layer,
  tenant: Layer,
  { named = {}, unreadableBodies = [] }: Asked = {},
) {
  const asked: string[] = []
  const all = { official, tenant }
  const layers: ConverterLayers = {
    sources: [source('official', official, asked), source('tenant', tenant, asked)],
    async body(candidate) {
      if (unreadableBodies.includes(candidate.asset)) return undefined
      const [layer, , name] = candidate.asset.split('/') as [keyof typeof all, string, string]
      const held = all[layer]
      return held === 'unreadable' ? undefined : held[name]?.body
    },
  }
  const choicesOf = async () => (named === 'unread' ? undefined : named)
  return { asked, port: createConverterDefinitions({ layersOf: async () => layers, choicesOf }) }
}
const resolve = (port: ReturnType<typeof definitions>['port'], mediaType = 'audio/wav') =>
  port.resolve({ tenant: T1, mediaType })
const resolved = (name: string, revision: string, engine: string) => ({
  ok: {
    kind: 'resolved',
    definition: { name, revision },
    engine,
    parameters: { language: 'en' },
    egress: { kind: 'in-process' },
  },
})

const OFFICIAL: Layer = { voice: { version: 'o1', body: bodyOf('voice', 'voice.transcribe') } }
const MINE = { 'my-ears': { version: 't1', body: bodyOf('voice', 'voice.other') } } satisfies Layer
const NAMED = { named: { voice: 'my-ears' } }
const unavailable = (saying: string) => ({
  failure: { kind: 'unavailable', diagnostic: expect.stringContaining(saying) },
})

describe('which converter definition a medium goes through', () => {
  it('neither layer holds one: none, after asking the type and then the modality', async () => {
    const { port, asked } = definitions({}, {})
    expect(await resolve(port)).toEqual({ ok: { kind: 'none' } })
    expect(asked).toEqual([
      'official:converter/audio-wav',
      'tenant:converter/audio-wav',
      'official:converter/voice',
      'tenant:converter/voice',
    ])
  })

  it('with none named, the official one, whatever the tenant holds for the same kind', async () => {
    for (const tenant of [{}, MINE])
      expect(await resolve(definitions(OFFICIAL, tenant).port)).toEqual(
        resolved('voice', 'o1', 'voice.transcribe'),
      )
  })

  it('one of the tenant does nothing until it is named, also under the name of a kind nothing official converts', async () => {
    const image = { image: { version: 't4', body: bodyOf('image', 'image.describe') } }
    expect(await resolve(definitions(OFFICIAL, image).port, 'image/png')).toEqual({
      ok: { kind: 'none' },
    })
    const named = definitions(OFFICIAL, image, { named: { image: 'image' } })
    expect(await resolve(named.port, 'image/png')).toEqual(
      resolved('image', 't4', 'image.describe'),
    )
  })

  it('the one named for the kind, over the official one and with none', async () => {
    for (const official of [OFFICIAL, {}])
      expect(await resolve(definitions(official, MINE, NAMED).port)).toEqual(
        resolved('my-ears', 't1', 'voice.other'),
      )
  })

  it('one named and disabled, gone, of another kind, unreadable or broken is no basis: the official one does not step in', async () => {
    const held: Held = MINE['my-ears']
    const at = (body: JsonValue) => ({ 'my-ears': { ...held, body } })
    const cases: readonly (readonly [string, Layer, readonly string[]])[] = [
      ['is not there or is disabled', { 'my-ears': { ...held, disabled: true } }, []],
      ['is not there or is disabled', {}, []],
      ['converts video, not voice', at(bodyOf('video', 'voice.other')), []],
      ['cannot be read', MINE, ['tenant/converter/my-ears']],
      ['invalid-engine', at(read({ kind: 'voice', engine: 'Bad Name' })), []],
    ]
    for (const [saying, tenant, unreadableBodies] of cases)
      expect(
        await resolve(definitions(OFFICIAL, tenant, { ...NAMED, unreadableBodies }).port),
      ).toEqual(unavailable(saying))
  })

  it('the kind of the type before the kind of the modality, each by what is named for it', async () => {
    const wav = { 'wav-ears': { version: 't2', body: bodyOf('audio-wav', 'wav.only') } }
    const named = { named: { 'audio-wav': 'wav-ears', voice: 'my-ears' } }
    const { port } = definitions(OFFICIAL, { ...wav, ...MINE }, named)
    expect(await resolve(port)).toEqual(resolved('wav-ears', 't2', 'wav.only'))
    expect(await resolve(port, 'audio/mpeg')).toEqual(resolved('my-ears', 't1', 'voice.other'))
  })

  it('a setting that cannot be read is no basis, and is not taken as naming none', async () => {
    expect(await resolve(definitions(OFFICIAL, MINE, { named: 'unread' }).port)).toEqual(
      unavailable('cannot be read'),
    )
  })

  it('a layer that cannot be read is the basis unavailable, not skipped', async () => {
    expect(await resolve(definitions(OFFICIAL, 'unreadable').port)).toEqual(
      unavailable('the tenant layer of audio-wav cannot be read'),
    )
  })

  it('a tenant whose assets cannot be had, or a lookup that throws, is the basis unavailable', async () => {
    const choicesOf = async () => ({})
    const none = createConverterDefinitions({ layersOf: async () => undefined, choicesOf })
    expect(await resolve(none)).toEqual(unavailable('the assets of the tenant cannot be had'))
    const throwing = createConverterDefinitions({
      layersOf: () => Promise.reject(new Error('boom')),
      choicesOf,
    })
    expect(await resolve(throwing)).toMatchObject({ failure: { kind: 'unavailable' } })
  })
})
