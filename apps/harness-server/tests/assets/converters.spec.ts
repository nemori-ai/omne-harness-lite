import { capabilityId, type AssetLayerSource } from '@omne-harness/assets'
import { broughtDefinitionsPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { parseConverterBody } from '@omne-harness/media-adapters'
import { converterCategoryPlugin } from '@omne-harness/media-adapters/cordis'
import { mediaConvertersPoint } from '@omne-harness/media-cordis-contract/cordis'
import { skillCategoryPlugin } from '@omne-harness/skill-host-local/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import {
  converterLayersOf,
  officialConverterBody,
  officialConverterItems,
  releaseConverters,
} from '../../src/assets/converters.ts'
import { heldRegistry } from '../support/held-registry.ts'

const id = (category: string, name: string) => {
  const made = capabilityId(category, name)
  if (!made.ok) throw new Error(name)
  return made.id
}

it('the release carries three converter definitions: voice, PDF and video, each judged sound', () => {
  expect(
    releaseConverters().map(item => [item.name, parseConverterBody(item.body, item.name)]),
  ).toEqual([
    ['voice', { ok: expect.objectContaining({ kind: 'voice', engine: 'voice.transcribe' }) }],
    [
      'application-pdf',
      { ok: expect.objectContaining({ kind: 'application-pdf', engine: 'pdf.extract-text' }) },
    ],
    ['video', { ok: expect.objectContaining({ kind: 'video', engine: 'video.transcribe' }) }],
  ])
  for (const item of releaseConverters()) expect(item.version).toMatch(/^[0-9a-f]{64}$/u)
})

it('brings the video definition only where the release has a video decoder (C8)', () => {
  const names = (decoder: boolean) => officialConverterItems(decoder).map(item => item.name)
  expect(names(false)).toEqual(['voice', 'application-pdf'])
  expect(names(true)).toEqual(['voice', 'application-pdf', 'video'])
})

/** The official layer one tenant reads, on a tree where the release has brought its converters as the row does. */
async function officialLayer(): Promise<AssetLayerSource> {
  const registry = await heldRegistry([converterCategoryPlugin, skillCategoryPlugin])
  const brought = officialConverterItems(false)
  await registry.root.plugin(
    broughtDefinitionsPlugin('media-converters', mediaConvertersPoint.name, brought),
  )
  const [official] = registry.held.sourcesOf(async () => undefined)('tenant-a')
  if (official === undefined) throw new Error('no official layer')
  return official
}

it('the official layer offers them as candidates that are never disabled, and nothing else', async () => {
  const source = await officialLayer()
  expect(source.layer).toBe('official')
  const voice = await source.candidates(id('converter', 'voice'))
  expect(voice).toEqual({
    layer: 'official',
    state: 'read',
    candidates: [
      {
        asset: 'official/converter/voice',
        version: releaseConverters()[0]!.version,
        disabled: false,
        immutable: false,
        replaceLocked: false,
      },
    ],
  })
  expect(await source.candidates(id('converter', 'image'))).toEqual({
    layer: 'official',
    state: 'read',
    candidates: [],
  })
  expect(await source.candidates(id('skill', 'voice'))).toEqual({
    layer: 'official',
    state: 'read',
    candidates: [],
  })
})

it('reads the body of an official candidate, and nothing for any other', () => {
  const [voice] = releaseConverters()
  expect(officialConverterBody('official/converter/voice')).toBe(voice!.body)
  expect(officialConverterBody('official/converter/image')).toBeUndefined()
  expect(officialConverterBody('tenant/converter/voice')).toBeUndefined()
})

describe('the layers of one tenant', () => {
  const tenantText = JSON.stringify({
    organization: 'org_0123456789abcdefghjkmnpqrs',
    account: 'acc_0123456789abcdefghjkmnpqrs',
  })
  const tenant = (() => {
    const parsed = tenantCodec.parse(tenantText)
    if (!parsed.ok) throw new Error('the test tenant text is not legal')
    return parsed.value
  })()
  const mine = { kind: 'object', entries: [] } as const
  const layer = (name: 'official' | 'tenant'): AssetLayerSource => ({
    layer: name,
    list: async () => ({ layer: name, state: 'not-applicable' }),
    candidates: async () => ({ layer: name, state: 'read', candidates: [] }),
  })
  const twoLayers = () => [layer('official'), layer('tenant')]
  /** The layers a tenant reads converters from, as the server's one place for every category gives them. */
  function layers(read: (candidate: unknown) => unknown) {
    const asked: unknown[] = []
    const askers: unknown[] = []
    const layersOf = async (asker: unknown) => {
      askers.push(asker)
      return {
        sources: twoLayers(),
        body: async (candidate: unknown) => {
          asked.push(candidate)
          return read(candidate) as never
        },
      }
    }
    return { asked, askers, layersOf }
  }

  it('asks the layers of the tenant, and answers nothing while they cannot be read', async () => {
    const askers: unknown[] = []
    const none = converterLayersOf(async asker => {
      askers.push(asker)
      return undefined
    })
    expect(await none(tenant)).toBeUndefined()
    expect(askers).toEqual([{ tenant }])
  })

  it('puts the official layer before the tenant one, and reads an official body without the layers', async () => {
    const { asked, layersOf } = layers(() => undefined)
    const read = await converterLayersOf(layersOf)(tenant)
    expect(read?.sources.map(source => source.layer)).toEqual(['official', 'tenant'])
    const voice = releaseConverters()[0]!
    const official = { asset: 'official/converter/voice', version: voice.version }
    expect(
      await read?.body({ ...official, disabled: false, immutable: false, replaceLocked: false }),
    ).toBe(voice.body)
    expect(asked).toEqual([])
  })

  it("reads a tenant's body as the layers read it: a version, or a value inside a plugin's package", async () => {
    const candidate = {
      asset: 'tenant-asset-1',
      version: 'v1',
      disabled: false,
      immutable: false,
      replaceLocked: false,
    }
    const placed = { ...candidate, asset: 'plugin-asset-1', valueAt: 'converters/notes' }
    const { asked, layersOf } = layers(each => (each === placed ? mine : undefined))
    const read = await converterLayersOf(layersOf)(tenant)
    expect(await read?.body(placed)).toBe(mine)
    expect(await read?.body(candidate)).toBeUndefined()
    expect(asked).toEqual([placed, candidate])
  })
})
