import { canonicalText } from '@omne-harness/authorization'
import type { GovernanceContributionRef, GovernanceScope } from '@omne-harness/governance-contract'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import { access } from '@omne-harness/legal-identity'
import type { createStandaloneSettingsOwner } from '@omne-harness/settings-local'
import { canonicalDigest } from '@omne-harness/tool'
import type { GovernedCategoryCapability } from './governed-capabilities.ts'
import type { GovernanceService } from './tool-installation.ts'
import { installOrganizationSource } from './tool-installation-source.ts'

export const MAX_SCOPE_LEASES = 128
export const MAX_DECLARED_BYTES = 1024 * 1024
/** What one registration declares: its record is answered back whole, and one too long for an answer never ends. */
const REGISTERED_AT_ONCE = 384 * 1024
const SCOPE_ITEMS = 1024
const ONE_MORE = { leases: 8, items: 128, bytes: 256 * 1024 }

export type ToolPlaces = Readonly<{ leases: number; items: number }>
type Declaration = GovernedCategoryCapability['declaration']
export const itemsOf = ({ settings, permissions }: Declaration) =>
  settings.reduce((sum, { items }) => sum + items.length, 0) + permissions.length

export function isNearlyFull(
  leased: readonly Readonly<{ capability: GovernedCategoryCapability }>[],
  tools: ToolPlaces,
  unseen: number,
): boolean {
  const items = leased.map(({ capability }) => itemsOf(capability.declaration))
  const sizes = leased.map(({ capability }) => declaredBytes(capability))
  const coming = (each: readonly number[], spare: number) =>
    each.reduce((sum, one) => sum + one, unseen * Math.max(0, ...each) + spare)
  return (
    leased.length + tools.leases + unseen + ONE_MORE.leases > MAX_SCOPE_LEASES ||
    coming(items, tools.items + ONE_MORE.items) > SCOPE_ITEMS ||
    coming(sizes, ONE_MORE.bytes) > MAX_DECLARED_BYTES
  )
}

export type RegistrationOptions = Readonly<{
  scope: GovernanceScope
  principal: ActingForTenantPrincipal
  organizationId: string
  organizationTargets: ReturnType<typeof createStandaloneSettingsOwner>
}>
type Opened = Readonly<{ epoch: string; service: GovernanceService }>
export type RefusedCapability = Readonly<{
  category: string
  name: string
  reason: 'lease-budget' | 'item-budget' | 'registration'
}>

export const keyOf = (capability: GovernedCategoryCapability) =>
  canonicalText(capability.declaration.reference)

export const whoOf = (options: Pick<RegistrationOptions, 'principal'>) =>
  access(options.principal, options.principal.tenant)

type Asked = Readonly<{
  command: Parameters<GovernanceService['contribute']>[1]
  capabilities: readonly GovernedCategoryCapability[]
}>

async function sourced(
  options: RegistrationOptions,
  capability: GovernedCategoryCapability,
  epoch: string,
) {
  const [definition] = capability.declaration.settings
  if (definition === undefined) return false
  const source = await installOrganizationSource({
    owner: options.organizationTargets,
    organizationId: options.organizationId,
    definition,
    ownerRef: capability.template.ownerId,
    versionOfMeaning: true,
    epoch,
  })
  return source.kind === 'ready'
}

export function registrations(
  options: RegistrationOptions,
  released: ReadonlyMap<string, number>,
  lease: (capability: GovernedCategoryCapability, contribution: GovernanceContributionRef) => void,
) {
  // An outcome not known is asked again as it was, first, and never inside a new group.
  const pending = new Map<string, Asked>()
  /** Those the scope has no items left for, with the withdrawals there had been when that was first answered. */
  const overItems = new Map<string, number>()
  const withdrawals = () => [...released.values()].reduce((sum, each) => sum + each, 0)
  function asking(epoch: string, capabilities: readonly GovernedCategoryCapability[]): Asked {
    const command = {
      scope: options.scope,
      contributorId: capabilities[0]!.template.ownerId,
      generation: epoch,
      declarations: capabilities.map(capability => capability.declaration),
    }
    // A registration after a withdrawal of one of them is a new operation: `after` counts the withdrawals.
    const after = capabilities.map(capability => released.get(keyOf(capability)) ?? 0)
    const since = withdrawals()
    const isRoomier = capabilities.some(
      capability => (overItems.get(keyOf(capability)) ?? since) !== since,
    )
    return {
      command: {
        ...command,
        operationId: canonicalDigest({ command, after, ...(isRoomier ? { since } : {}) }),
      },
      capabilities,
    }
  }
  // What is too much together is asked again by halves, so that what fits is registered and only the rest is refused.
  async function askHalves(service: GovernanceService, { command, capabilities }: Asked) {
    const half = Math.ceil(capabilities.length / 2)
    const parts = [capabilities.slice(0, half), capabilities.slice(half)]
    const declined: GovernedCategoryCapability[] = []
    for (const part of parts)
      declined.push(...(await ask(service, asking(command.generation, part))))
    return declined
  }
  async function ask(
    service: GovernanceService,
    first: Asked,
  ): Promise<GovernedCategoryCapability[]> {
    const declined: GovernedCategoryCapability[] = []
    let asked = first
    for (;;) {
      const result = await service.contribute(whoOf(options), asked.command)
      if (result.kind === 'unknown') {
        pending.set(asked.command.operationId, asked)
        return [...declined, ...asked.capabilities]
      }
      pending.delete(asked.command.operationId)
      if (result.kind === 'registered') {
        const leases = result.contributions
        if (leases.length !== asked.capabilities.length) return [...declined, ...asked.capabilities]
        for (const [at, capability] of asked.capabilities.entries()) {
          const { state, contribution } = leases[at]!
          overItems.delete(keyOf(capability))
          if (state === 'active') lease(capability, contribution)
          else declined.push(capability)
        }
        return declined
      }
      if (result.kind === 'limited' && !('member' in result && result.member !== undefined)) {
        const [only, ...more] = asked.capabilities
        if (more.length > 0) return [...declined, ...(await askHalves(service, asked))]
        overItems.set(keyOf(only!), overItems.get(keyOf(only!)) ?? withdrawals())
        return [...declined, only!]
      }
      const member = 'member' in result ? result.member : undefined
      const named = member === undefined ? undefined : asked.capabilities[member]
      if (named === undefined) return [...declined, ...asked.capabilities]
      declined.push(named)
      const rest = asked.capabilities.filter(capability => capability !== named)
      if (rest.length === 0) return declined
      asked = asking(asked.command.generation, rest)
    }
  }
  return {
    overItems: (capability: GovernedCategoryCapability) => overItems.has(keyOf(capability)),
    unknown: () => new Set([...pending.values()].flatMap(each => each.capabilities.map(keyOf))),
    async again({ service }: Opened) {
      const asked = [...pending.values()]
      const declined: GovernedCategoryCapability[] = []
      for (const each of asked) declined.push(...(await ask(service, each)))
      return { asked: new Set(asked.flatMap(each => each.capabilities.map(keyOf))), declined }
    },
    async register(
      { service, epoch }: Opened,
      wanted: readonly GovernedCategoryCapability[],
      skip: (key: string) => boolean,
    ) {
      const declined: GovernedCategoryCapability[] = []
      const ready: GovernedCategoryCapability[] = []
      const keys = new Set(wanted.map(keyOf))
      for (const key of overItems.keys()) if (!keys.has(key)) overItems.delete(key)
      for (const capability of wanted) {
        if (skip(keyOf(capability))) continue
        if (await sourced(options, capability, epoch)) ready.push(capability)
        else declined.push(capability)
      }
      for (const group of grouped(ready))
        declined.push(...(await ask(service, asking(epoch, group))))
      return declined
    },
  }
}

const refusal = (
  capability: GovernedCategoryCapability,
  reason: RefusedCapability['reason'],
): RefusedCapability => ({
  category: capability.publication.reference.category,
  name: capability.publication.reference.name,
  reason,
})

const declaredBytes = ({ declaration }: GovernedCategoryCapability) =>
  Buffer.byteLength(JSON.stringify(declaration))

function grouped(ready: readonly GovernedCategoryCapability[]): GovernedCategoryCapability[][] {
  const groups: GovernedCategoryCapability[][] = []
  for (const own of Map.groupBy(ready, each => each.template.ownerId).values()) {
    let bytes = Number.POSITIVE_INFINITY
    for (const capability of own) {
      bytes += declaredBytes(capability)
      if (bytes > REGISTERED_AT_ONCE) {
        groups.push([])
        bytes = declaredBytes(capability)
      }
      groups.at(-1)!.push(capability)
    }
  }
  return groups
}

/** As many of them, in their order, as there are leases and room for; the others with why. */
export function fitting(wanted: readonly GovernedCategoryCapability[], tools: ToolPlaces) {
  const within: GovernedCategoryCapability[] = []
  const over: RefusedCapability[] = []
  let { items } = tools
  let bytes = 0
  for (const capability of wanted) {
    const size = declaredBytes(capability)
    const own = itemsOf(capability.declaration)
    if (within.length + tools.leases >= MAX_SCOPE_LEASES)
      over.push(refusal(capability, 'lease-budget'))
    else if (bytes + size > MAX_DECLARED_BYTES || items + own > SCOPE_ITEMS)
      over.push(refusal(capability, 'item-budget'))
    else {
      bytes += size
      items += own
      within.push(capability)
    }
  }
  return { within, over }
}

export function registrationRefusals(
  within: readonly GovernedCategoryCapability[],
  declined: ReadonlySet<string>,
  { unknown, overItems }: Pick<ReturnType<typeof registrations>, 'unknown' | 'overItems'>,
): RefusedCapability[] {
  const notKnown = unknown()
  return within
    .filter(capability => declined.has(keyOf(capability)) && !notKnown.has(keyOf(capability)))
    .map(capability => refusal(capability, overItems(capability) ? 'item-budget' : 'registration'))
}
