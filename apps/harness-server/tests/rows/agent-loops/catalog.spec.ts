import {
  capabilityId,
  readBodyText,
  type AssetEntry,
  type AssetLayerSource,
  type Candidate,
} from '@omne-harness/assets'
import { describe, expect, it } from 'vitest'
import { heldLoops, type LoopLayers, oneLoop } from '../../../src/rows/agent-loops/catalog.ts'
import { loopTarget } from '../../../src/rows/session-access/loops.ts'

type Held = Readonly<{ name: string; version?: string; body?: object | null; disabled?: boolean }>
type Fault = 'candidates' | 'list' | 'partial'

const definition = (name: string) => ({
  name,
  summary: `The ${name} loop.`,
  description: '',
  source: 'return finish("")\n',
  points: [],
})

const assetOf = (name: string) => `asset-${name}`

function idOf(name: string) {
  const id = capabilityId('LoopDefinition', name)
  if (!id.ok) throw new Error(id.rejected)
  return id.id
}

const LIMITS = {
  maxBytes: 100_000,
  maxDepth: 20,
  maxItems: 1000,
  maxMembers: 80,
  maxStringLength: 20_000,
  maxNumberLength: 100,
}

function stored(value: object) {
  const read = readBodyText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok') throw new Error(read.kind)
  return read.value
}

function layersOf(held: readonly Held[], fault?: Fault): LoopLayers {
  const versionOf = (one: Held) => one.version ?? 'sha256:v1'
  const candidateOf = (one: Held): Candidate => ({
    asset: assetOf(one.name),
    version: versionOf(one),
    disabled: one.disabled === true,
    immutable: false,
    replaceLocked: false,
  })
  const entryOf = (one: Held): AssetEntry => ({
    capability: idOf(one.name),
    layer: 'tenant',
    asset: assetOf(one.name),
    version: versionOf(one),
    selection: 'follow',
    enabled: one.disabled !== true,
  })
  const names = [...held].sort((a, b) => a.name.localeCompare(b.name))
  const source: AssetLayerSource = {
    layer: 'tenant',
    async list({ after }) {
      if (fault === 'list') return { layer: 'tenant', state: 'unavailable' }
      const rest = names.filter(one => after === null || one.name > after)
      const items = rest.slice(0, 2).map(entryOf)
      const next = rest.length > 2 ? (items.at(-1)?.capability.name ?? null) : null
      const completeness = fault === 'partial' ? 'partial' : 'complete'
      return { layer: 'tenant', state: 'read', page: { items, next, completeness } }
    },
    async candidates(capability) {
      if (fault === 'candidates') return { layer: 'tenant', state: 'unavailable' }
      const candidates = held.filter(one => one.name === capability.name).map(candidateOf)
      return { layer: 'tenant', state: 'read', candidates }
    },
  }
  return {
    sources: [source],
    async body(candidate) {
      const one = held.find(each => assetOf(each.name) === candidate.asset)
      if (one === undefined || one.body === null) return undefined
      return stored(one.body ?? definition(one.name))
    },
  }
}

describe('the loop definition of one name in force for a tenant', () => {
  it('is the held one, decoded from its stored body, with the version in force', async () => {
    const found = await oneLoop(layersOf([{ name: 'careful', version: 'sha256:v2' }]), 'careful')
    expect(found).toEqual({
      ok: {
        kind: 'held',
        name: 'careful',
        version: 'sha256:v2',
        definition: definition('careful'),
      },
    })
  })

  it('is disabled when the tenant turned it off, and none when nothing of that name is held', async () => {
    const layers = layersOf([{ name: 'careful', disabled: true }])
    expect(await oneLoop(layers, 'careful')).toEqual({ ok: { kind: 'disabled', name: 'careful' } })
    expect(await oneLoop(layers, 'other')).toEqual({ ok: null })
    expect(await oneLoop(layers, 'not a name')).toEqual({ ok: null })
  })

  it.each([
    ['its layer cannot be read', [{ name: 'careful' }], 'candidates'],
    ['its body is gone', [{ name: 'careful', body: null }], undefined],
    [
      'its body is not a loop definition',
      [{ name: 'careful', body: { name: 'careful' } }],
      undefined,
    ],
    ['its body names another loop', [{ name: 'careful', body: definition('other') }], undefined],
  ] as const)('is unknown when %s', async (_, held, fault) => {
    expect(await oneLoop(layersOf(held, fault), 'careful')).toEqual({ failure: 'unavailable' })
  })
})

describe('every loop definition the tenant holds', () => {
  it('lists each name once over every page, sorted, the disabled ones as disabled', async () => {
    const held = [{ name: 'gamma' }, { name: 'alpha', disabled: true }, { name: 'beta' }]
    const listed = await heldLoops(layersOf(held))
    expect('ok' in listed && listed.ok.map(one => [one.name, one.kind])).toEqual([
      ['alpha', 'disabled'],
      ['beta', 'held'],
      ['gamma', 'held'],
    ])
  })

  it.each([
    ['a layer cannot be listed', [{ name: 'beta' }], 'list'],
    ['the listing is partial', [{ name: 'beta' }], 'partial'],
    ['one definition cannot be read', [{ name: 'alpha' }, { name: 'beta', body: null }], undefined],
  ] as const)('is unknown as a whole when %s', async (_, held, fault) => {
    expect(await heldLoops(layersOf(held, fault))).toEqual({ failure: 'unavailable' })
  })
})

describe('whether a session may select a name', () => {
  it('answers selectable, the reason it may not, or unavailable', async () => {
    const layers = layersOf([{ name: 'careful' }, { name: 'off', disabled: true }])
    expect(await loopTarget(layers, 'careful')).toEqual({ kind: 'selectable' })
    expect(await loopTarget(layers, 'off')).toEqual({
      kind: 'refused',
      reason: 'disabled',
      detail: null,
    })
    expect(await loopTarget(layers, 'nope')).toEqual({
      kind: 'refused',
      reason: 'unknown-name',
      detail: null,
    })
    expect(await loopTarget(undefined, 'careful')).toEqual({ kind: 'unavailable' })
    expect(await loopTarget(layersOf([{ name: 'careful' }], 'candidates'), 'careful')).toEqual({
      kind: 'unavailable',
    })
  })
})
