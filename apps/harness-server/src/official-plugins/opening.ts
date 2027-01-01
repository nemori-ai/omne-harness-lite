import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Modes, SessionCreation, SessionManagement } from '@omne-harness/session-contract'
import { contextInitialization } from '../assembly/session-context-initialization.ts'
import {
  definitionMappingsKey,
  mappedDefinitionFor,
  type MappedDefinition,
} from '../rows/agent-adoptions/definition-mappings.ts'

type Create = Parameters<SessionManagement<unknown>['create']>[0]
type AgentNow = Readonly<{
  mapped: Omit<MappedDefinition, 'tenantDefaults'>
  modes: Modes | undefined
}>

/** What an official Plugin makes a session of its own with. */
export const opening = {
  async agentNow(ctx: Context, tenant: TenantId, name: string): Promise<AgentNow | undefined> {
    const mappings = ctx.get(definitionMappingsKey, false)
    if (mappings === undefined) return undefined
    const mapped = await mappedDefinitionFor(mappings, { tenant }, name)
    if (mapped === undefined || mapped === 'unavailable') return undefined
    const { tenantDefaults: _defaults, ...rest } = mapped
    return { mapped: rest, modes: mappings.modesFor(name)?.modes }
  },
  initialization: (input: Create): NonNullable<SessionCreation['initialization']> =>
    contextInitialization(input).initialization,
}
