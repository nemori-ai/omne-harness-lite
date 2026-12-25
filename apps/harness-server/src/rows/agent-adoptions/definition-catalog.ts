import { Service, type Context } from '@deepseek-ai/cordis'
import type {
  AgentDefinitionListing,
  AssetReference,
  LoopStanding,
} from '@omne-harness/agent-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { DefinitionAsker } from './definition-mappings.ts'

export type UnusableDefinition = Readonly<{ name: string; reason: string }>

/** One definition the tenant can see, with the capabilities it names. */
export type DefinitionReferences = Readonly<{ name: string; references: readonly AssetReference[] }>

export interface AgentDefinitionCatalog {
  /** The definitions the tenant can see now, with a turn also those of its workspace; undefined while that cannot be known. */
  visibleTo(
    tenant: TenantId,
    turn?: DefinitionAsker['turn'],
  ): Promise<readonly AgentDefinitionListing[] | undefined>
  /** The one definition of this name the tenant can see now, read for that name alone: what `visibleTo` would list for it, null when it lists none. */
  listingOf(
    tenant: TenantId,
    name: string,
    turn?: DefinitionAsker['turn'],
  ): Promise<AgentDefinitionListing | null | undefined>
  unusableTo(tenant: TenantId): Promise<readonly UnusableDefinition[] | undefined>
  /** What each definition the tenant can see now names, without a turn; undefined while that cannot be known. */
  definitionReferences(tenant: TenantId): Promise<readonly DefinitionReferences[] | undefined>
  /** How the definition of this name stands to loops, as the asker sees it; null: it sees none of that name; undefined while that cannot be known. */
  loopStandingOf(
    tenant: TenantId,
    name: string,
    turn?: DefinitionAsker['turn'],
  ): Promise<LoopStanding | null | undefined>
}

/** @owner apps/harness-server/src/rows/agent-adoptions */
export abstract class AgentDefinitionCatalogService
  extends Service
  implements AgentDefinitionCatalog
{
  static readonly provide = 'agentDefinitionCatalog'
  constructor(ctx: Context) {
    super(ctx, AgentDefinitionCatalogService.provide)
  }
  abstract visibleTo(
    tenant: TenantId,
    turn?: DefinitionAsker['turn'],
  ): Promise<readonly AgentDefinitionListing[] | undefined>
  abstract listingOf(
    tenant: TenantId,
    name: string,
    turn?: DefinitionAsker['turn'],
  ): Promise<AgentDefinitionListing | null | undefined>
  abstract unusableTo(tenant: TenantId): Promise<readonly UnusableDefinition[] | undefined>
  abstract definitionReferences(
    tenant: TenantId,
  ): Promise<readonly DefinitionReferences[] | undefined>
  abstract loopStandingOf(
    tenant: TenantId,
    name: string,
    turn?: DefinitionAsker['turn'],
  ): Promise<LoopStanding | null | undefined>
}
export const agentDefinitionCatalogKey = AgentDefinitionCatalogService.provide

/** What each definition the tenant behind `tenantRef` can see names; undefined for a malformed tenant or while the catalog is not there. */
export async function definitionReferencesOf(
  ctx: Context,
  tenantRef: string,
): Promise<readonly DefinitionReferences[] | undefined> {
  const tenant = tenantCodec.parse(tenantRef)
  const catalog = ctx.get(agentDefinitionCatalogKey)
  return tenant.ok && catalog !== undefined ? catalog.definitionReferences(tenant.value) : undefined
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    agentDefinitionCatalog: AgentDefinitionCatalogService
  }
}
