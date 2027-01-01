import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  definitionListing,
  definitionLoopStanding,
  judgeAdoption,
  type AgentAdoptions,
  type AgentDefinition,
  type AgentDefinitionListing,
  type EnabledExtension,
  type LoopStanding,
} from '@omne-harness/agent-contract'
import { AgentAdoptionsService } from '@omne-harness/agent-cordis-contract/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  DefinitionMappingsService,
  type AgentSide,
  type DefinitionAsker,
  type DefinitionMappings,
  type DefinitionReading,
  type DefinitionLookup,
} from './definition-mappings.ts'
import { DEFINITION_CATEGORY, type DefinitionReadingInput } from './held-definitions.ts'
import { askerLayersOf } from '../tenant-assets/asker-layers.ts'
import { inWorkspace, type AssetLayers } from '../tenant-assets/layers.ts'
import { turnOfAccess } from '../tenant-assets/turn.ts'
import { tenantAssetsKey } from '../tenant-assets/service.ts'
import {
  AgentDefinitionCatalogService,
  type DefinitionReferences,
  type UnusableDefinition,
} from './definition-catalog.ts'
import { entriesOf } from './held-names.ts'
import { namedChecksIn, refusalOf, standsOverOthers } from './named-checks.ts'
import { superiorsOf } from '../tenant-assets/lineage.ts'
import type { OfficialDefinitions } from './official-definitions.ts'

export { DEFINITION_CATEGORY }

/** The layers a tenant reads a definition from, and with a turn the workspace as that turn adopted it. */
export function definitionLayersOf(ctx: Context): DefinitionReadingInput['layers'] {
  return askerLayersOf(ctx, DEFINITION_CATEGORY)
}

/** The names a tenant holds or the workspace of a turn carries in the definition category; undefined when a layer cannot be listed. */
async function heldNames(layers: AssetLayers): Promise<readonly string[] | undefined> {
  const entries = await entriesOf(layers, DEFINITION_CATEGORY)
  return entries && [...new Set(entries.map(({ capability }) => capability.name))]
}

/** A definition with the references it stands for now in place of the ones it writes. */
const standsFor = ({ definition, references }: AgentSide): AgentDefinition => ({
  ...definition,
  references,
})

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

type OfficialNow = () => Promise<OfficialDefinitions | undefined>

/** What a tenant can hand work to now: the definitions the deployment brings, and the ones it holds or its turn's workspace carries under other names. */
export class AgentDefinitionCatalogImpl extends AgentDefinitionCatalogService {
  private readonly official: OfficialNow
  private readonly reading: DefinitionReading
  private readonly layers: DefinitionReadingInput['layers']
  constructor(ctx: Context, official: OfficialNow, reading: DefinitionReading) {
    super(ctx)
    this.official = official
    this.reading = reading
    this.layers = definitionLayersOf(ctx)
  }
  /** Whether a tenant has assets of its own to read. One whose domain was never registered has none, and that is known; a tenant layer that cannot be read is not the same. */
  private async holds(tenant: TenantId): Promise<boolean | undefined> {
    const encoded = tenantCodec.encode(tenant)
    const assets = this.ctx.get(tenantAssetsKey)
    if (!encoded.ok || assets === undefined) return undefined
    if ((await assets.open(encoded.value)) !== undefined) return true
    return (await assets.standing(encoded.value)) === 'unregistered' ? false : undefined
  }
  async visibleTo(
    tenant: TenantId,
    turn?: DefinitionAsker['turn'],
  ): Promise<readonly AgentDefinitionListing[] | undefined> {
    const official = await this.official().catch(() => undefined)
    const holds = await this.holds(tenant)
    if (official === undefined || holds === undefined) return undefined
    const brought = [...official.definitions.values()].map(each =>
      definitionListing(each.definition),
    )
    if (!holds) return brought
    const held = await this.heldBy({ tenant, ...(turn === undefined ? {} : { turn }) })
    return held === undefined ? undefined : [...brought, ...held.usable]
  }

  async listingOf(
    tenant: TenantId,
    name: string,
    turn?: DefinitionAsker['turn'],
  ): Promise<AgentDefinitionListing | null | undefined> {
    const read = await this.reading.named({ tenant, ...(turn === undefined ? {} : { turn }) }, name)
    if (read.kind === 'unavailable') return undefined
    return read.kind === 'found' ? definitionListing(read.side.definition) : null
  }

  async unusableTo(tenant: TenantId): Promise<readonly UnusableDefinition[] | undefined> {
    const holds = await this.holds(tenant)
    if (holds !== true) return holds === false ? [] : undefined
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
      if (read.kind === 'found') found.push({ name, references: read.side.references })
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
    return read.kind === 'found' ? definitionLoopStanding(standsFor(read.side)) : null
  }

  private async heldBy(asker: DefinitionAsker): Promise<Held | undefined> {
    const layers = await this.layers(asker)
    const names = layers === undefined ? undefined : await heldNames(layers)
    const official = await this.official().catch(() => undefined)
    if (names === undefined || official === undefined) return undefined
    return sortedHeld(
      names.filter(name => !official.definitions.has(name)),
      name => this.reading.named(asker, name),
    )
  }
}

export class DefinitionMappingsImpl extends DefinitionMappingsService {
  readonly identity: DefinitionMappings['identity']
  readonly defaultDefinition: DefinitionMappings['defaultDefinition']
  readonly brought: DefinitionReading['brought']
  readonly named: DefinitionReading['named']
  readonly adopted: DefinitionReading['adopted']
  readonly modesFor: DefinitionReading['modesFor']
  constructor(ctx: Context, mappings: DefinitionMappings, reading: DefinitionReading) {
    super(ctx)
    this.identity = mappings.identity
    this.defaultDefinition = mappings.defaultDefinition
    this.brought = reading.brought
    this.named = reading.named
    this.adopted = reading.adopted
    this.modesFor = reading.modesFor
  }
}

type Resolved = Awaited<ReturnType<AgentAdoptions<unknown>['resolve']>>

const OWNER = '@omne-harness/harness-server'
const ABOVE_UNREAD = 'the sessions above this one cannot be read'

export class AgentAdoptionsImpl extends AgentAdoptionsService<unknown> {
  private readonly reading: DefinitionReading
  constructor(ctx: Context, reading: DefinitionReading) {
    super(ctx)
    this.reading = reading
  }

  override readonly named: AgentAdoptionsService<unknown>['named'] = async input => {
    const resolved = await this.resolve(input)
    if ('failure' in resolved) return resolved
    const own = {
      definition: resolved.ok.definition,
      carried: inWorkspace(input.adoption.revision),
    }
    const above = await superiorsOf(this.ctx, input)
    if (above === undefined)
      return fail({ kind: 'unavailable', owner: OWNER, diagnostic: ABOVE_UNREAD })
    const members: EnabledExtension[] = []
    for (const { definition, carried } of [...above.toReversed(), own]) {
      const { name, references } = definition
      const checks = await namedChecksIn(this.ctx)(input, { name, references, carried })
      if (checks.kind === 'refused')
        return fail({ kind: 'invalid', field: 'extensions', reason: refusalOf(checks) })
      if (checks.kind === 'unavailable')
        return fail({ kind: 'unavailable', owner: OWNER, diagnostic: checks.diagnostic })
      members.push(
        ...(definition === own.definition
          ? checks.members
          : checks.members.filter(standsOverOthers)),
      )
    }
    return succeed(members)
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
    return succeed({ definition: standsFor(read.side) })
  }
}
