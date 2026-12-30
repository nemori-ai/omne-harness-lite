import {
  adoptedReferences,
  judgeAgentDefinition,
  refusalText,
  type AgentDefinition,
  type AssetReference,
  type CapabilityRef,
} from '@omne-harness/agent-contract'
import type { JsonValue } from '@omne-harness/assets'
import { writeJsonText } from '@omne-harness/json-text'
import { mcpEndpointGates } from '@omne-harness/mcp-contract'
import type { Adoption, SavedModelSelection } from '@omne-harness/session-contract'
import { skillBodyContract } from '@omne-harness/skill-contract'
import type { AgentAdoptionsConfig } from './config.ts'
import {
  contentDigest,
  type AgentSide,
  type DefinitionMappingEntry,
  type ResidentReference,
} from './definition-mappings.ts'

export const DEFINITION_CATEGORY = 'AgentDefinition'

/** The category of a tool, as a reference of a definition writes it: the name the tool category is registered under. */
export const TOOL_CATEGORY = 'tool'

/** The categories a definition can keep resident: a tool, a Skill, an MCP endpoint. */
export const RESIDENT_CATEGORIES: readonly string[] = Object.freeze([
  TOOL_CATEGORY,
  skillBodyContract().category,
  mcpEndpointGates.category,
])

/** What the references of a definition keep resident, in their order; a resident reference of another category plans nothing. */
export const residentReferencesOf = (
  references: readonly AssetReference[],
): readonly ResidentReference[] =>
  references.flatMap(({ capability: { category, name }, resident }) =>
    resident === true && RESIDENT_CATEGORIES.includes(category) ? [{ category, name }] : [],
  )

/** The same, those a definition only takes in from what the tenant holds marked as ones it can go without. */
function residentsOf(
  { references: named, inherit }: AgentDefinition,
  references: readonly AssetReference[],
): readonly ResidentReference[] {
  const residents = residentReferencesOf(references)
  if (inherit?.from !== 'tenant') return residents
  const isNamed = ({ category, name }: ResidentReference) =>
    named.some(({ capability: one }) => one.category === category && one.name === name)
  return residents.map(each => (isNamed(each) ? each : { ...each, spare: true }))
}

/** The definition a body writes, whoever brings it; a text says why it is not used. */
export async function writtenDefinitionOf(body: JsonValue): Promise<AgentDefinition | string> {
  const { manifest: _manifest, ...fields } = JSON.parse(writeJsonText(body)) as Record<
    string,
    unknown
  >
  const judged = await judgeAgentDefinition({ category: DEFINITION_CATEGORY, ...fields })
  return judged.kind === 'refused' ? `its body is refused (${refusalText(judged)})` : judged.value
}

const DEPLOYMENT = '@omne-harness/server-entry'

/** The model a session of a definition starts with when its maker names none, and who says so: the definition, or else the deployment. */
function startingModelOf(
  config: Pick<AgentAdoptionsConfig, 'initialModelSelection'>,
  candidate: Adoption,
  definition: AgentDefinition,
): SavedModelSelection | undefined {
  const own = definition.defaultModel
  const selection = own ?? config.initialModelSelection
  if (selection === undefined) return undefined
  const { owner, name, revision, digest } = candidate
  const basis =
    own === undefined
      ? {
          owner: DEPLOYMENT,
          record: 'agent-adoptions/initialModelSelection',
          revision: '1',
          digest: contentDigest(selection),
        }
      : { owner, record: `${name}#defaultModel`, revision, digest }
  return Object.freeze({ ...selection, basis }) as SavedModelSelection
}

/** How a definition runs in this deployment, with what it stands for while the layer it inherits from holds `held`. */
export function definitionEntry(
  config: Pick<AgentAdoptionsConfig, 'runtime' | 'initialModelSelection'>,
  candidate: Adoption,
  definition: AgentDefinition,
  held: readonly CapabilityRef[],
): Readonly<{ entry: DefinitionMappingEntry; side: AgentSide }> {
  const references = adoptedReferences(definition, held)
  const residents = residentsOf(definition, references)
  const initialModelSelection = startingModelOf(config, candidate, definition)
  const entry: DefinitionMappingEntry = Object.freeze({
    name: definition.name,
    candidate,
    ...config.runtime,
    ...(initialModelSelection === undefined ? {} : { initialModelSelection }),
    ...(residents.length === 0 ? {} : { residentReferences: residents }),
  })
  return { entry, side: { definition, references } }
}
