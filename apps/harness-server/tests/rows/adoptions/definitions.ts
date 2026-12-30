import {
  capabilityId,
  readBodyText,
  type AssetLayer,
  type JsonValue,
  type OfficialAsset,
} from '@omne-harness/assets'
import type { AgentDefinition, CapabilityRef } from '@omne-harness/agent-contract'
import { DEFINITION_CATEGORY } from '../../../src/rows/agent-adoptions/entry.ts'
import type { AgentAdoptionsConfig } from '../../../src/rows/agent-adoptions/config.ts'
import {
  contentDigest,
  type DefinitionMappings,
  type DefinitionReading,
} from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import {
  createDefinitionReading,
  type DefinitionReadingInput,
} from '../../../src/rows/agent-adoptions/held-definitions.ts'
import {
  createOfficialDefinitions,
  OFFICIAL_DEFINITION_OWNER,
} from '../../../src/rows/agent-adoptions/official-definitions.ts'
import type { ServedDefinitions } from '../../../src/rows/agent-adoptions/served-definitions.ts'
import type { AssetLayers } from '../../../src/rows/tenant-assets/layers.ts'
import type { Adoption } from '@omne-harness/session-contract'

export const adoptionOf = (owner: string, name: string): Adoption => ({
  owner,
  name,
  revision: '1',
  digest: `sha256:${name}`,
})

export const execution = adoptionOf('test-agent', 'generic')
export const entryContract = adoptionOf('test-entry', 'chat')
export const environment = adoptionOf('test-env', 'local')
export const modesOf = (collaboration: 'co-work' | 'auto-drive' = 'co-work') =>
  ({ permission: 'never', environment, collaboration }) as const

/** What the deployment says of every definition alike. */
export const adoptionsConfig = (
  patch: Partial<AgentAdoptionsConfig> = {},
): AgentAdoptionsConfig => ({
  runtime: { execution, entryContract, modes: modesOf() },
  ...patch,
})

type Written = Partial<Omit<AgentDefinition, 'category' | 'name'>>

/** A definition the deployment brings: its body, and the version it is brought at. */
export type Brought = Readonly<{ name: string; version: string; written: Written }>

export const brought = (
  name: string,
  written: Written = {},
  version = `sha256:${name}`,
): Brought => ({
  name,
  version,
  written,
})

/** The adoption that names a definition as the deployment brings it. */
export const candidateOf = (name: string, version = `sha256:${name}`): Adoption => ({
  owner: OFFICIAL_DEFINITION_OWNER,
  name,
  revision: '1',
  digest: version,
})

const LIMITS = {
  maxBytes: 100_000,
  maxDepth: 20,
  maxItems: 1000,
  maxMembers: 80,
  maxStringLength: 20_000,
  maxNumberLength: 100,
}

export function bodyOf(value: object): JsonValue {
  const read = readBodyText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok') throw new Error(read.kind)
  return read.value
}

const writtenBody = ({ name, written }: Brought): JsonValue =>
  bodyOf({
    type: 'master',
    summary: 'Works on what the person asks for.',
    references: [],
    attributes: [],
    ...written,
    name,
  })

const assetOf = (capability: CapabilityRef, version: string, body: JsonValue): OfficialAsset => ({
  capability: capability as OfficialAsset['capability'],
  asset: `official/${capability.category}/${capability.name}`,
  version,
  body,
})

/** The official layer that holds these definitions and, beside them, these other capabilities. */
export const officialLayer = (
  definitions: readonly Brought[],
  others: readonly CapabilityRef[] = [],
): readonly OfficialAsset[] => [
  ...definitions.map(each =>
    assetOf({ category: DEFINITION_CATEGORY, name: each.name }, each.version, writtenBody(each)),
  ),
  ...others.map(each => assetOf(each, 'sha256:other', bodyOf({}))),
]

/** The layers of a tenant that holds these, each written `<layer>/<category>/<name>`, `!` after one that is switched off. */
export function holding(held: readonly string[], unlisted?: string): AssetLayers {
  const entries = held.map(each => {
    const [layer = '', category = '', name = ''] = each.replace('!', '').split('/')
    const capability = capabilityId(category, name)
    if (!capability.ok) throw new Error(each)
    return {
      capability: capability.id,
      layer: layer as AssetLayer,
      asset: `asset/${each}`,
      version: 'sha256:v1',
      selection: 'pinned',
      enabled: !each.endsWith('!'),
    } as const
  })
  return {
    sources: (['organization', 'tenant'] as const).map(layer => ({
      layer,
      async list({ category }) {
        if (category === unlisted) return { layer, state: 'unavailable' }
        const items = entries.filter(
          each => each.layer === layer && each.capability.category === category,
        )
        return { layer, state: 'read', page: { items, next: null, completeness: 'complete' } }
      },
      candidates: async () => ({ layer, state: 'read', candidates: [] }),
    })),
    body: async () => undefined,
    readerOf: () => {
      throw new Error('not read')
    },
  }
}

export function servedInMemory(): ServedDefinitions {
  const kept = new Map<string, AgentDefinition>()
  return {
    async keep(served) {
      for (const { candidate, definition } of served) kept.set(contentDigest(candidate), definition)
    },
    async read(candidate) {
      const definition = kept.get(contentDigest(candidate))
      return definition === undefined ? { kind: 'never' } : { kind: 'served', definition }
    },
  }
}

type World = Partial<Pick<DefinitionReadingInput, 'layers' | 'served'>> &
  Readonly<{
    config?: Partial<AgentAdoptionsConfig>
    others?: readonly CapabilityRef[]
    /** The categories that cannot be read. */
    unread?: readonly string[]
    /** The categories the deployment does not have. */
    absent?: readonly string[]
    /** The official layer at each reading, in place of the definitions given. */
    official?: () => readonly OfficialAsset[] | 'unavailable'
  }>

/** The reading of the definitions a deployment brings, as its row makes it, over the layers the case gives. */
export function readingOf(
  definitions: readonly Brought[],
  {
    config: patch,
    others,
    unread = [],
    absent = [],
    official,
    layers,
    served = servedInMemory(),
  }: World = {},
): DefinitionMappings & DefinitionReading {
  const config = adoptionsConfig(patch)
  const layer = officialLayer(definitions, others)
  const reading = createDefinitionReading({
    config,
    official: createOfficialDefinitions({ official: official ?? (() => layer), served }),
    standing: category =>
      unread.includes(category) ? 'unread' : absent.includes(category) ? 'absent' : 'there',
    layers: layers ?? (async () => undefined),
    served,
  })
  return {
    ...reading,
    identity: contentDigest(config),
    defaultDefinition: config.defaultDefinition,
  }
}
