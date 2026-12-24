import type { Context } from '@deepseek-ai/cordis'
import {
  capabilityId,
  collectCandidates,
  evaluate,
  listAssets,
  MAX_ASSET_PAGE,
} from '@omne-harness/assets'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  definitionListing,
  definitionLoopStanding,
  judgeAdoption,
  type AgentAdoptions,
  type AgentDefinitionListing,
  type LoopStanding,
} from '@omne-harness/agent-contract'
import { AgentAdoptionsService } from '@omne-harness/agent-cordis-contract/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  DefinitionMappingsService,
  type DefinitionAsker,
  type DefinitionMappingEntry,
  type DefinitionMappings,
  type DefinitionReading,
  type DefinitionLookup,
} from './definition-mappings.ts'
import { DEFINITION_CATEGORY, type DefinitionReadingInput } from './held-definitions.ts'
import { askerLayersOf } from '../tenant-assets/asker-layers.ts'
import { inWorkspace, type AssetLayers } from '../tenant-assets/layers.ts'
import { turnOfAccess } from '../tenant-assets/turn.ts'
import { tenantAssetsKey } from '../tenant-assets/service.ts'
import type { Adoption } from '@omne-harness/session-contract'
import {
  AgentDefinitionCatalogService,
  type DefinitionReferences,
  type UnusableDefinition,
} from './definition-catalog.ts'
import { officialAssetRef } from '../../assets/official-holdings.ts'
import type { MappingTable } from './table.ts'

export { DEFINITION_CATEGORY }

/** The layers a tenant reads a definition from, and with a turn the workspace as that turn adopted it. */
export function definitionLayersOf(ctx: Context): DefinitionReadingInput['layers'] {
  return askerLayersOf(ctx, DEFINITION_CATEGORY)
}

/** The names a tenant holds or the workspace of a turn carries in the definition category; undefined when a layer cannot be listed. */
async function heldNames(layers: AssetLayers): Promise<readonly string[] | undefined> {
  const names = new Set<string>()
  let after: string | null = null
  do {
    const answer = await listAssets(layers.sources, {
      category: DEFINITION_CATEGORY,
      after,
      limit: MAX_ASSET_PAGE,
    })
    if (answer.state !== 'read' || answer.page.completeness === 'partial') return undefined
    for (const item of answer.page.items) names.add(item.capability.name)
    after = answer.page.next
  } while (after !== null)
  return [...names]
}

export type Held = Readonly<{
  usable: readonly AgentDefinitionListing[]
  unusable: readonly UnusableDefinition[]
}>

export async function sortedHeld(
  names: readonly string[],
  read: (name: string) => Promise<DefinitionLookup>,
): Promise<Held | undefined> {
  const usable: AgentDefinitionListing[] = []
  const unusable: UnusableDefinition[] = []
  for (const name of names) {
    const found = await read(name)
    if (found.kind === 'unavailable') return undefined
    if (found.kind === 'found') usable.push(definitionListing(found.side.definition))
    else if (found.held === true) unusable.push({ name, reason: found.reason })
  }
  return { usable, unusable }
}

// Whether the release's definition of this name is the one the tenant's layers choose; undefined while they cannot be read.
async function officialStands(
  sources: Parameters<typeof collectCandidates>[0],
  name: string,
): Promise<boolean | undefined> {
  const capability = capabilityId(DEFINITION_CATEGORY, name)
  if (!capability.ok) return undefined
  const layers = await collectCandidates(sources, capability.id)
  const answer = evaluate({ layers, eligible: () => 'yes' })
  if (answer.kind === 'unavailable') return undefined
  return (
    answer.kind === 'winner' &&
    answer.candidate.asset === officialAssetRef(DEFINITION_CATEGORY, name)
  )
}

/** What a tenant can hand work to now: the definitions of the table in force for it, and the ones it holds or its turn's workspace carries. */
export class AgentDefinitionCatalogImpl extends AgentDefinitionCatalogService {
  private readonly listings: readonly AgentDefinitionListing[]
  private readonly reading: DefinitionReading
  private readonly layers: DefinitionReadingInput['layers']
  constructor(ctx: Context, table: MappingTable, reading: DefinitionReading) {
    super(ctx)
    this.listings = table.listings
    this.reading = reading
    this.layers = definitionLayersOf(ctx)
  }
  async visibleTo(
    tenant: TenantId,
    turn?: DefinitionAsker['turn'],
  ): Promise<readonly AgentDefinitionListing[] | undefined> {
    const encoded = tenantCodec.encode(tenant)
    const assets = this.ctx.get(tenantAssetsKey)
    if (!encoded.ok || assets === undefined) return undefined
    // A tenant whose domain was never registered has no assets, and that is known: nothing of its own
    // stands before a definition of the release. Its tenant layer cannot be read, which is not the same.
    if ((await assets.open(encoded.value)) === undefined)
      return (await assets.standing(encoded.value)) === 'unregistered' ? this.listings : undefined
    const sources = assets.layerSources(encoded.value)
    const seen: AgentDefinitionListing[] = []
    for (const listing of this.listings) {
      const stands = await officialStands(sources, listing.name)
      if (stands === undefined) return undefined
      if (stands) seen.push(listing)
    }
    const held = await this.heldBy({ tenant, ...(turn === undefined ? {} : { turn }) })
    return held === undefined ? undefined : [...seen, ...held.usable]
  }

  async listingOf(
    tenant: TenantId,
    name: string,
    turn?: DefinitionAsker['turn'],
  ): Promise<AgentDefinitionListing | null | undefined> {
    const listing = this.listings.find(each => each.name === name)
    if (listing === undefined) {
      const read = await this.reading.named(
        { tenant, ...(turn === undefined ? {} : { turn }) },
        name,
      )
      if (read.kind === 'unavailable') return undefined
      return read.kind === 'found' ? definitionListing(read.side.definition) : null
    }
    const encoded = tenantCodec.encode(tenant)
    const assets = this.ctx.get(tenantAssetsKey)
    if (!encoded.ok || assets === undefined) return undefined
    if ((await assets.open(encoded.value)) === undefined)
      return (await assets.standing(encoded.value)) === 'unregistered' ? listing : undefined
    const stands = await officialStands(assets.layerSources(encoded.value), name)
    return stands === undefined ? undefined : stands ? listing : null
  }

  async unusableTo(tenant: TenantId): Promise<readonly UnusableDefinition[] | undefined> {
    const encoded = tenantCodec.encode(tenant)
    const assets = this.ctx.get(tenantAssetsKey)
    if (!encoded.ok || assets === undefined) return undefined
    if ((await assets.open(encoded.value)) === undefined)
      return (await assets.standing(encoded.value)) === 'unregistered' ? [] : undefined
    return (await this.heldBy({ tenant }))?.unusable
  }

  async definitionReferences(
    tenant: TenantId,
  ): Promise<readonly DefinitionReferences[] | undefined> {
    const visible = await this.visibleTo(tenant)
    if (visible === undefined) return undefined
    const found: DefinitionReferences[] = []
    for (const { name } of visible) {
      const read = await this.reading.named({ tenant }, name)
      if (read.kind === 'unavailable') return undefined
      if (read.kind === 'found') found.push({ name, references: read.side.definition.references })
    }
    return found
  }

  async loopStandingOf(
    tenant: TenantId,
    name: string,
    turn?: DefinitionAsker['turn'],
  ): Promise<LoopStanding | null | undefined> {
    const read = await this.reading.named({ tenant, ...(turn === undefined ? {} : { turn }) }, name)
    if (read.kind === 'unavailable') return undefined
    return read.kind === 'found' ? definitionLoopStanding(read.side.definition) : null
  }

  private async heldBy(asker: DefinitionAsker): Promise<Held | undefined> {
    const layers = await this.layers(asker)
    const names = layers === undefined ? undefined : await heldNames(layers)
    if (names === undefined) return undefined
    const official = this.listings.map(listing => listing.name)
    return sortedHeld(
      names.filter(name => !official.includes(name)),
      name => this.reading.named(asker, name),
    )
  }
}

export class DefinitionMappingsImpl extends DefinitionMappingsService {
  readonly identity: string
  readonly table: DefinitionMappings
  readonly named: DefinitionReading['named']
  readonly adopted: DefinitionReading['adopted']
  readonly modesFor: DefinitionReading['modesFor']
  constructor(ctx: Context, table: DefinitionMappings, reading: DefinitionReading) {
    super(ctx)
    this.table = table
    this.identity = table.identity
    this.named = reading.named
    this.adopted = reading.adopted
    this.modesFor = reading.modesFor
  }
  entries(): readonly DefinitionMappingEntry[] {
    return this.table.entries()
  }
  byName(name: string): DefinitionMappingEntry | undefined {
    return this.table.byName(name)
  }
  byCandidate(candidate: Adoption): DefinitionMappingEntry | undefined {
    return this.table.byCandidate(candidate)
  }
}

type Resolved = Awaited<ReturnType<AgentAdoptions<unknown>['resolve']>>

const OWNER = '@omne-harness/harness-server'

export class AgentAdoptionsImpl extends AgentAdoptionsService<unknown> {
  readonly mappings: DefinitionMappings
  private readonly agentSideOf: MappingTable['agentSide']
  private readonly reading: DefinitionReading

  constructor(ctx: Context, table: MappingTable, reading: DefinitionReading) {
    super(ctx)
    this.mappings = table.mappings
    this.agentSideOf = table.agentSide
    this.reading = reading
  }

  readonly resolve: AgentAdoptions<unknown>['resolve'] = async (input): Promise<Resolved> => {
    const judged = judgeAdoption(input.adoption)
    if ('failure' in judged)
      return fail({ kind: 'invalid', field: 'adoption', reason: judged.failure.reason })
    const { tenant, principal } = input
    // A definition of a workspace is read as the turn that runs it adopted the workspace.
    const turn = inWorkspace(judged.ok.revision)
      ? await turnOfAccess(this.ctx, { principal, tenant })
      : null
    if (turn === undefined)
      return fail({
        kind: 'unavailable',
        owner: OWNER,
        diagnostic: 'the turn that runs this definition cannot be read',
      })
    const read = await this.reading.adopted(
      turn === null ? { tenant } : { tenant, turn },
      judged.ok,
    )
    if (read.kind === 'unavailable')
      return fail({ kind: 'unavailable', owner: OWNER, diagnostic: read.diagnostic })
    if (read.kind === 'absent')
      return fail({ kind: 'invalid', field: 'adoption', reason: read.reason })
    return succeed({
      definition: read.side.definition,
      extensions: read.side.extensions,
    })
  }
}
