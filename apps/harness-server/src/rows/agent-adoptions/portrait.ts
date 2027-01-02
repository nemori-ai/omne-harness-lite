import type { Context } from '@deepseek-ai/cordis'
import {
  definitionListing,
  type AgentDefinition,
  type AssetReference,
} from '@omne-harness/agent-contract'
import { definitionPrompt } from '@omne-harness/agent-context'
import { agentPortrait, type AgentTexts, type HeldReference } from '@omne-harness/agent-host-local'
import {
  capabilityId,
  evaluate,
  layerInputsOf,
  type CategoryPortrait,
  type ReferenceState,
} from '@omne-harness/assets'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import { targetOf } from '@omne-harness/dispatch-tools'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { mcpEndpointGates } from '@omne-harness/mcp-contract'
import { assembleSystemPrompt, type Adoption } from '@omne-harness/request-context-contract'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import { residentSkillsText } from '@omne-harness/skill'
import { skillBodyContract } from '@omne-harness/skill-contract'
import { toolDeclarationTexts } from '@omne-harness/tool-definitions'
import { registrantOf, releaseCurrentDefinitions } from '../../entry/tool-release.ts'
import { SKILLS_SEGMENT } from '../adoption-sources/residents.ts'
import { sessionSkillsKey } from '../skills/session-skills.ts'
import { toolThere } from './definition-effect.ts'
import { definitionRulesOf } from './definition-rules.ts'
import type { DefinitionReading } from './definition-mappings.ts'
import { TOOL_CATEGORY } from './entry.ts'

const SKILL_CATEGORY = skillBodyContract().category
const SCOPE = decodeScopeRef({ ref: 'scope:asset-portrait' })
const FILTERED = { ineligible: '不符合用它的条件', blocked: '被上一层挡住' } as const

type Capability = Readonly<{ category: string; name: string }>

/** Where a capability stands for the tenant by the asset rules, held at whichever layer wins. */
function stateOf(
  ctx: Context,
  tenantRef: string,
  tenant: TenantId,
  of: Capability,
): ReferenceState {
  if (of.category === TOOL_CATEGORY) {
    const there = toolThere(ctx, tenant, of.name)
    return there === null ? { kind: 'unknown' } : { kind: there ? 'held' : 'absent' }
  }
  const id = capabilityId(of.category, of.name)
  if (!id.ok) return { kind: 'absent' }
  const reading = ctx.get(assetCategoriesKey)?.held(id.id, tenantRef)
  if (reading === undefined) return { kind: 'unknown' }
  const answer = evaluate({ layers: layerInputsOf(reading, tenantRef), eligible: () => 'yes' })
  if (answer.kind === 'unavailable') return { kind: 'unknown' }
  if (answer.kind === 'winner') return { kind: 'held' }
  const out = answer.filtered.find(entry => entry.layer === 'tenant') ?? answer.filtered[0]
  if (out === undefined) return { kind: 'absent' }
  if (out.reason === 'disabled') return { kind: 'disabled' }
  return {
    kind: 'not-in-effect',
    says: out.by === undefined ? FILTERED[out.reason] : `被 ${out.by} 挡住`,
  }
}

async function skillsOf(
  ctx: Context,
  tenant: TenantId,
  names: readonly string[],
): Promise<string | null | undefined> {
  if (names.length === 0) return null
  const skills = ctx.get(sessionSkillsKey)
  if (skills === undefined) return undefined
  const ids = names.flatMap(name => {
    const id = capabilityId(SKILL_CATEGORY, name)
    return id.ok ? [id.id] : []
  })
  const read = await skills.summaries(tenant, ids).catch(() => undefined)
  if (read === undefined || !('ok' in read)) return undefined
  const byName = new Map(read.ok.map(entry => [String(entry.name), entry]))
  const entries = names.flatMap(name => byName.get(name) ?? [])
  return entries.length === 0 ? null : residentSkillsText(entries)
}

function promptOf(
  candidate: Adoption,
  definition: AgentDefinition,
  skills: string | null,
): string | undefined {
  if (!('ok' in SCOPE)) return undefined
  const scope = SCOPE.ok
  const segments = skills === null ? [] : [{ key: SKILLS_SEGMENT, text: skills }]
  const set = definitionPrompt(candidate, scope, definition.instructions ?? null, segments)
  if (set === null) return ''
  const assembled = assembleSystemPrompt(set, {
    scope,
    definition: null,
    workspace: null,
    keys: {},
  })
  if (assembled.kind !== 'rendered') return undefined
  return assembled.blocks.map(block => (block.kind === 'text' ? block.text : '')).join('')
}

function titlesOf(ctx: Context, references: readonly HeldReference[]): Record<string, string> {
  const view = ctx.get(assetCategoriesKey)?.view
  const categories = new Set(references.map(one => one.capability.category))
  return Object.fromEntries(
    [...categories].map(category => {
      const described = view?.describe(category, null)
      return [
        category,
        described !== undefined && 'display' in described ? described.display.title : category,
      ]
    }),
  )
}

/** The portrait of an agent definition: its texts worked out with the functions a session's request uses. */
export function agentPortraitOf(
  ctx: Context,
  reading: Pick<DefinitionReading, 'named'>,
): CategoryPortrait {
  const tools = releaseCurrentDefinitions(ctx)
  async function declarationOf(tenant: TenantId, name: string) {
    const registrant = registrantOf(ctx)
    if (registrant === undefined) return undefined
    const current = await tools
      .current({ name, tenant, principal: registrant.principal })
      .catch(() => undefined)
    return current !== undefined && 'ok' in current && current.ok !== null
      ? toolDeclarationTexts(current.ok)
      : undefined
  }
  return agentPortrait({
    async factsOf(tenantRef, name) {
      const tenant = tenantCodec.parse(tenantRef)
      if (!tenant.ok) return undefined
      const read = await reading.named({ tenant: tenant.value }, name)
      if (read.kind !== 'found') return undefined
      const { definition } = read.side
      const held = (reference: AssetReference): HeldReference => ({
        ...reference,
        state: stateOf(ctx, tenantRef, tenant.value, reference.capability),
      })
      const references = definition.references.map(held)
      const resident = read.side.references.filter(one => one.resident === true).map(held)
      const namesOf = (category: string) =>
        resident.filter(one => one.capability.category === category).map(one => one.capability.name)
      const skills = await skillsOf(ctx, tenant.value, namesOf(SKILL_CATEGORY))
      const titles = titlesOf(ctx, references)
      const texts: AgentTexts = {
        prompt:
          skills === undefined ? undefined : promptOf(read.entry.candidate, definition, skills),
        skills,
        tools: await Promise.all(
          resident
            .filter(one => one.capability.category === TOOL_CATEGORY)
            .map(async reference => ({
              reference,
              declaration: await declarationOf(tenant.value, reference.capability.name),
            })),
        ),
        endpoints: namesOf(mcpEndpointGates.category).length,
        target: JSON.stringify(targetOf(definitionListing(definition))),
      }
      const rules = await definitionRulesOf(ctx, tenant.value, definition, held)
      return { definition, references, titles, texts, ...(rules === undefined ? {} : { rules }) }
    },
  })
}
