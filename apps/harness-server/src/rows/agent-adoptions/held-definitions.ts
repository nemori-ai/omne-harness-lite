import {
  INHERITED_CATEGORIES,
  type AgentDefinition,
  type CapabilityRef,
  type Inheritance,
  type InheritedCategory,
} from '@omne-harness/agent-contract'
import { capabilityId, collectCandidates, evaluate, type Candidate } from '@omne-harness/assets'
import type { Adoption } from '@omne-harness/session-contract'
import {
  candidateOfRevision,
  inWorkspace,
  revisionOf,
  type AssetLayers,
} from '../tenant-assets/layers.ts'
import type { TenantId } from '@omne-harness/legal-identity'
import type { AgentAdoptionsConfig } from './config.ts'
import type { DefinitionAsker, DefinitionLookup, DefinitionReading } from './definition-mappings.ts'
import { DEFINITION_CATEGORY, definitionEntry, writtenDefinitionOf } from './entry.ts'
import { entriesOf } from './held-names.ts'
import type { OfficialDefinitions } from './official-definitions.ts'
import type { ServedDefinitions } from './served-definitions.ts'

export { DEFINITION_CATEGORY, writtenDefinitionOf } from './entry.ts'

/** The owner of the candidate of a definition that a tenant holds or a workspace carries. */
export const HELD_DEFINITION_OWNER = '@omne-harness/assets'

export type CategoryStanding = 'there' | 'absent' | 'unread'

export type DefinitionReadingInput = Readonly<{
  config: Pick<AgentAdoptionsConfig, 'runtime' | 'initialModelSelection'>
  official(): Promise<OfficialDefinitions | undefined>
  /** `absent`: the deployment has no such category. `unread`: whether it has one cannot be told now. */
  standing(category: string): CategoryStanding
  /** The layers of the asker for the definition category; undefined while they cannot be read. */
  layers(asker: DefinitionAsker): Promise<AssetLayers | undefined>
  served: ServedDefinitions
}>

type Official = OfficialDefinitions &
  Readonly<{ standing: Readonly<Record<InheritedCategory, CategoryStanding>> }>

const absent = (reason: string): DefinitionLookup => ({ kind: 'absent', reason })
/** The name is held in force, and the version held under it cannot be used. */
const unusable = (reason: string): DefinitionLookup => ({ kind: 'absent', reason, held: true })
const unavailable = (diagnostic: string): DefinitionLookup => ({ kind: 'unavailable', diagnostic })

function candidateOf(name: string, held: Candidate): Adoption {
  return Object.freeze({
    owner: HELD_DEFINITION_OWNER,
    name,
    revision: revisionOf(held),
    digest: held.version,
  })
}

const heldOf = (candidate: Adoption): Candidate =>
  candidateOfRevision(candidate.revision, candidate.digest)

export function createDefinitionReading(input: DefinitionReadingInput): DefinitionReading {
  const { config } = input
  const officialNow = async (): Promise<Official | string> => {
    const standing = Object.fromEntries(
      INHERITED_CATEGORIES.map(category => [category, input.standing(category)]),
    ) as Official['standing']
    try {
      const official = await input.official()
      if (official === undefined) return 'the definitions the deployment brings cannot be read'
      return { ...official, standing }
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }
  /** What the layer the definition inherits from holds of its categories now; a text names the category that cannot be read. */
  async function inheritedNow(
    official: Official,
    tenant: TenantId,
    inherit: Inheritance | undefined,
  ): Promise<readonly CapabilityRef[] | string> {
    if (inherit === undefined) return []
    const { from, categories } = inherit
    const { standing } = official
    const unread = categories.find(each => standing[each] === 'unread')
    if (unread !== undefined) return unread
    const absent = categories.find(each => standing[each] === 'absent')
    if (from === 'official') return absent ?? official.capabilities
    const layers = await input.layers({ tenant })
    const held: CapabilityRef[] = []
    for (const category of categories.filter(each => standing[each] === 'there')) {
      const entries = layers && (await entriesOf(layers, category))
      if (entries === undefined) return category
      const names = new Set(
        entries.flatMap(({ layer, enabled, capability }) =>
          layer !== 'official' && enabled ? [capability.name] : [],
        ),
      )
      held.push(...[...names].map(name => ({ category, name })))
    }
    return held.filter(
      each =>
        !official.capabilities.some(
          one => one.category === each.category && one.name === each.name,
        ),
    )
  }
  const found = async (
    official: Official,
    tenant: TenantId,
    candidate: Adoption,
    definition: AgentDefinition,
  ): Promise<DefinitionLookup> => {
    const { inherit, name } = definition
    const inherited = await inheritedNow(official, tenant, inherit)
    if (typeof inherited === 'string')
      return unavailable(
        `the definition ${name} inherits every ${inherit?.from} ${inherited}, and those cannot be read now`,
      )
    return { kind: 'found', ...definitionEntry(config, candidate, definition, inherited) }
  }

  async function heldFound(
    official: Official,
    tenant: TenantId,
    layers: AssetLayers,
    name: string,
    held: Candidate,
  ): Promise<DefinitionLookup> {
    const body = await layers.body(held)
    if (body === undefined) return unavailable(`the definition ${name} is held and cannot be read`)
    const definition = await writtenDefinitionOf(body)
    if (typeof definition === 'string')
      return unusable(`the definition ${name} is not used: ${definition}`)
    if (definition.name !== name)
      return unusable(`the definition ${name} is not used: its body names ${definition.name}`)
    return found(official, tenant, candidateOf(name, held), definition)
  }

  // The official layer keeps its names: no other layer is asked for one it holds.
  const broughtIn = async (
    official: Official,
    tenant: TenantId,
    name: string,
  ): Promise<DefinitionLookup | undefined> => {
    const own = official.definitions.get(name)
    return own && found(official, tenant, own.candidate, own.definition)
  }

  return {
    modesFor: name => ({ name, modes: config.runtime.modes }),
    async brought(tenant, name) {
      const official = await officialNow()
      return typeof official === 'string'
        ? unavailable(official)
        : broughtIn(official, tenant, name)
    },
    async named(asker, name) {
      const official = await officialNow()
      if (typeof official === 'string') return unavailable(official)
      const own = await broughtIn(official, asker.tenant, name)
      if (own !== undefined) return own
      const capability = capabilityId(DEFINITION_CATEGORY, name)
      if (!capability.ok) return absent('a definition has a name')
      const layers = await input.layers(asker)
      if (layers === undefined) return unavailable('the assets of the tenant cannot be read')
      const answer = evaluate({
        layers: await collectCandidates(layers.sources, capability.id),
        eligible: () => 'yes',
      })
      if (answer.kind === 'unavailable')
        return unavailable(`the ${answer.layer} layer cannot be read`)
      if (answer.kind === 'none') return absent(`no definition is named ${name}`)
      return heldFound(official, asker.tenant, layers, name, answer.candidate)
    },
    async adopted(asker, candidate) {
      const official = await officialNow()
      if (typeof official === 'string') return unavailable(official)
      if (candidate.owner !== HELD_DEFINITION_OWNER) {
        const served = await input.served.read(candidate)
        if (served.kind === 'unavailable') return unavailable(served.diagnostic)
        return served.kind === 'served'
          ? found(official, asker.tenant, candidate, served.definition)
          : absent('the deployment brings no definition of this version, and brought none before')
      }
      if (inWorkspace(candidate.revision) && asker.turn === undefined)
        return unavailable('a definition of a workspace is read in the turn that adopted it')
      const layers = await input.layers(asker)
      if (layers === undefined) return unavailable('the assets of the tenant cannot be read')
      return heldFound(official, asker.tenant, layers, candidate.name, heldOf(candidate))
    },
  }
}
