import type { AgentDefinition, CapabilityRef } from '@omne-harness/agent-contract'
import type { OfficialAsset } from '@omne-harness/assets'
import type { Adoption } from '@omne-harness/session-contract'
import { DEFINITION_CATEGORY, writtenDefinitionOf } from './entry.ts'
import type { ServedDefinitions } from './served-definitions.ts'

/** The owner of the candidate of a definition the deployment brings. */
export const OFFICIAL_DEFINITION_OWNER = '@omne-harness/official-definitions'

export type OfficialDefinition = Readonly<{ candidate: Adoption; definition: AgentDefinition }>

/** What the official layer holds at one moment: every capability on it, and the definitions among them, by name. */
export type OfficialDefinitions = Readonly<{
  capabilities: readonly CapabilityRef[]
  definitions: ReadonlyMap<string, OfficialDefinition>
}>

/** Reads the definitions of the official layer as it is now, each judged once and kept past the release that brings it; undefined while the layer cannot be read. One that does not hold stops whoever asks, naming it. */
export type OfficialNow = () => Promise<OfficialDefinitions | undefined>

export function createOfficialDefinitions(ports: {
  official(): readonly OfficialAsset[] | 'unavailable'
  served: ServedDefinitions
}): OfficialNow {
  let known:
    | Readonly<{ of: readonly OfficialAsset[]; read: Promise<OfficialDefinitions> }>
    | undefined

  async function read(held: readonly OfficialAsset[]): Promise<OfficialDefinitions> {
    const definitions = new Map<string, OfficialDefinition>()
    for (const { capability, version, body } of held) {
      if (capability.category !== DEFINITION_CATEGORY) continue
      const { name } = capability
      const definition = await writtenDefinitionOf(body)
      if (typeof definition === 'string')
        throw new Error(`the official definition ${name} is not used: ${definition}`)
      if (definition.name !== name)
        throw new Error(`the official definition ${name} names ${definition.name} in its body`)
      const candidate = Object.freeze({
        owner: OFFICIAL_DEFINITION_OWNER,
        name,
        revision: '1',
        digest: version,
      })
      definitions.set(name, { candidate, definition })
    }
    await ports.served.keep([...definitions.values()])
    const capabilities = held.map(({ capability: { category, name } }) => ({ category, name }))
    return { capabilities, definitions }
  }

  return async () => {
    const held = ports.official()
    if (held === 'unavailable') return undefined
    if (known?.of !== held) {
      const reading = { of: held, read: read(held) }
      known = reading
      reading.read.catch(() => {
        if (known === reading) known = undefined
      })
    }
    return known.read
  }
}
