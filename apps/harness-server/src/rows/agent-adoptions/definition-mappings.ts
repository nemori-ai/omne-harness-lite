import { createHash } from 'node:crypto'
import { Service, type Context } from '@deepseek-ai/cordis'
import { canonicalRecordText } from '@omne-harness/canonical-json/record'
import type { AgentDefinition, AssetReference } from '@omne-harness/agent-contract'
import type { Access, TenantId } from '@omne-harness/legal-identity'
import type { Adoption, Modes, SavedModelSelection } from '@omne-harness/session-contract'

export type DefinitionAsker = Readonly<{
  tenant: TenantId
  turn?: Readonly<{ access: Access<unknown>; key: string }>
}>

export type DefinitionLookup =
  | Readonly<{ kind: 'found'; entry: DefinitionMappingEntry; side: AgentSide }>
  | Readonly<{ kind: 'absent'; reason: string; held?: true }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** A definition as one tenant sees it: of the deployment, held by the tenant, or carried by the workspace of a turn. */
export interface DefinitionReading {
  /** One the deployment brings, which no workspace has a part in, as the tenant reads it; undefined for a name it does not bring. */
  brought(tenant: TenantId, name: string): Promise<DefinitionLookup | undefined>
  named(asker: DefinitionAsker, name: string): Promise<DefinitionLookup>
  adopted(asker: DefinitionAsker, candidate: Adoption): Promise<DefinitionLookup>
  modesFor(name: string): Pick<DefinitionMappingEntry, 'name' | 'modes'>
}

export type AgentSide = Readonly<{
  definition: AgentDefinition
  references: readonly AssetReference[]
}>

export type DefinitionMappingEntry = Readonly<{
  name: string
  candidate: Adoption
  execution: Adoption
  entryContract: Adoption
  modes: Modes
  initialModelSelection?: SavedModelSelection
  residentReferences?: readonly ResidentReference[]
}>

/** A capability a definition keeps resident, by its category and name; a `spare` one is named as optional or taken in from what the tenant holds, and the session starts without it when it cannot be used. */
export type ResidentReference = Readonly<{
  category: string
  name: string
  spare?: true
}>

export interface DefinitionMappings {
  readonly identity: string
  /** The definition a new session takes when none is named. */
  readonly defaultDefinition: string | undefined
}

/**
 * The trusted service of the table. Only the producer provides it, and only the rows that the
 * assembly lists see it.
 *
 * @owner packages/access/server-entry
 */
export abstract class DefinitionMappingsService
  extends Service
  implements DefinitionMappings, DefinitionReading
{
  static readonly provide = 'definitionMappings'
  constructor(ctx: Context) {
    super(ctx, DefinitionMappingsService.provide)
  }
  abstract readonly identity: DefinitionMappings['identity']
  abstract readonly defaultDefinition: DefinitionMappings['defaultDefinition']
  abstract brought(tenant: TenantId, name: string): Promise<DefinitionLookup | undefined>
  abstract named(asker: DefinitionAsker, name: string): Promise<DefinitionLookup>
  abstract adopted(asker: DefinitionAsker, candidate: Adoption): Promise<DefinitionLookup>
  abstract modesFor(name: string): Pick<DefinitionMappingEntry, 'name' | 'modes'>
}
export const definitionMappingsKey = DefinitionMappingsService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    definitionMappings: DefinitionMappingsService
  }
}

const UNDEF_AS_NULL = { undefinedAsNull: true } as const
const frozenDigests = new WeakMap<object, string>()
const cachedModesAdoptions = new WeakMap<object, Adoption>()

export function canonicalText(value: unknown): string {
  return canonicalRecordText(value, UNDEF_AS_NULL)
}

export function contentDigest(value: unknown): string {
  if (typeof value === 'object' && value !== null && Object.isFrozen(value)) {
    const known = frozenDigests.get(value)
    if (known !== undefined) return known
    const computed = `sha256:${createHash('sha256').update(canonicalText(value)).digest('hex')}`
    frozenDigests.set(value, computed)
    return computed
  }
  return `sha256:${createHash('sha256').update(canonicalText(value)).digest('hex')}`
}

const OWNER = '@omne-harness/server-entry'

export function modesAdoptionOf(entry: Pick<DefinitionMappingEntry, 'name' | 'modes'>): Adoption {
  if (Object.isFrozen(entry) && Object.isFrozen(entry.modes)) {
    const known = cachedModesAdoptions.get(entry)
    if (known !== undefined) return known
    const created = Object.freeze({
      owner: OWNER,
      name: `${entry.name}/modes`,
      revision: '1',
      digest: contentDigest(entry.modes),
    })
    cachedModesAdoptions.set(entry, created)
    return created
  }
  return Object.freeze({
    owner: OWNER,
    name: `${entry.name}/modes`,
    revision: '1',
    digest: contentDigest(entry.modes),
  })
}

const PERMISSIONS: Readonly<Record<Modes['permission'], true>> = {
  never: true,
  auto_permission: true,
  'bypass-permissions': true,
}
const COLLABORATIONS: Readonly<Record<Modes['collaboration'], true>> = {
  'co-work': true,
  'auto-drive': true,
}
const modesByDigest = new WeakMap<Modes, ReadonlyMap<string, Modes>>()

/** Every set of modes the deployment could start sessions in, in this environment, by its digest. */
function startingModes(now: Modes): ReadonlyMap<string, Modes> {
  const known = modesByDigest.get(now)
  if (known !== undefined) return known
  const all = Object.keys(PERMISSIONS).flatMap(permission =>
    Object.keys(COLLABORATIONS).map(collaboration => {
      const modes = { ...now, permission, collaboration } as Modes
      return [contentDigest(modes), modes] as const
    }),
  )
  const found = new Map(all)
  modesByDigest.set(now, found)
  return found
}

/**
 * The modes a session was created in, by the adoption its log names. The log keeps no values, only their digest, and
 * the deployment may start sessions in other modes by now: those are not the modes of this session.
 */
export function adoptedModes(
  entry: Pick<DefinitionMappingEntry, 'name' | 'modes'>,
  adoption: Adoption,
): Modes | undefined {
  const modes = startingModes(entry.modes).get(adoption.digest)
  if (modes === undefined) return undefined
  const named = modesAdoptionOf({ name: entry.name, modes })
  const isNamed = named.owner === adoption.owner && named.name === adoption.name
  return isNamed && named.revision === adoption.revision ? modes : undefined
}

export type MappedDefinition = Readonly<{
  candidate: Adoption
  execution: Adoption
  entryContract: Adoption
  tenantDefaults: Adoption
  initialModelSelection?: SavedModelSelection
}>

function mappedOf({ entry }: Extract<DefinitionLookup, { kind: 'found' }>): MappedDefinition {
  return {
    candidate: entry.candidate,
    execution: entry.execution,
    entryContract: entry.entryContract,
    tenantDefaults: modesAdoptionOf(entry),
    ...(entry.initialModelSelection === undefined
      ? {}
      : { initialModelSelection: entry.initialModelSelection }),
  }
}

/** A definition by name as one asker sees it; `unavailable` while that cannot be read. */
export async function mappedDefinitionFor(
  reading: Pick<DefinitionReading, 'named'>,
  asker: DefinitionAsker,
  name: string,
): Promise<MappedDefinition | undefined | 'unavailable'> {
  const read = await reading.named(asker, name)
  if (read.kind === 'unavailable') return 'unavailable'
  return read.kind === 'found' ? mappedOf(read) : undefined
}

/** The same, with whether a person may start a session of it. */
export async function startableDefinitionFor(
  reading: Pick<DefinitionReading, 'named'>,
  asker: DefinitionAsker,
  name: string,
): Promise<(MappedDefinition & Pick<AgentDefinition, 'type'>) | undefined | 'unavailable'> {
  const read = await reading.named(asker, name)
  if (read.kind === 'unavailable') return 'unavailable'
  return read.kind === 'found' ? { type: read.side.definition.type, ...mappedOf(read) } : undefined
}
