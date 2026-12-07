import {
  capabilityId,
  readBodyText,
  type AssetEntry,
  type AssetLayerSource,
  type Candidate,
} from '@omne-harness/assets'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import type { LoopLayers } from '../../../src/rows/agent-loops/catalog.ts'

export type Held = Readonly<{
  name: string
  version?: string
  body?: object | null
  disabled?: boolean
}>
export type Fault = 'candidates' | 'list' | 'partial'

export const definition = (name: string) => ({
  name,
  summary: `The ${name} loop.`,
  description: '',
  graph: straightLoop(['take', 'model']),
  points: [],
})

const assetOf = (name: string) => `asset-${name}`

function idOf(name: string, category: string) {
  const id = capabilityId(category, name)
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

/** A tenant's loop layers holding these definitions; a fault makes one read of them fail. */
export function layersOf(
  held: readonly Held[],
  fault?: Fault,
  category = 'LoopDefinition',
): LoopLayers {
  const versionOf = (one: Held) => one.version ?? 'sha256:v1'
  const candidateOf = (one: Held): Candidate => ({
    asset: assetOf(one.name),
    version: versionOf(one),
    disabled: one.disabled === true,
    immutable: false,
    replaceLocked: false,
  })
  const entryOf = (one: Held): AssetEntry => ({
    capability: idOf(one.name, category),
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
