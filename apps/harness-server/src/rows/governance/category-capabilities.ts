import { randomUUID } from 'node:crypto'
import { assetsPublicationCommand } from '@omne-harness/assets-local'
import { canonicalText } from '@omne-harness/authorization'
import {
  GovernanceDefinitionIdentitySchema,
  type GovernanceContributionRef,
  type GovernanceDefinitionSource,
  type GovernanceScope,
} from '@omne-harness/governance-contract'
import type {
  GovernanceAdmissionGrant,
  GovernanceCollectionMember,
} from '@omne-harness/governance-local'
import { standingPrincipalRef, type ActingForTenantPrincipal } from '@omne-harness/identity'
import { access } from '@omne-harness/legal-identity'
import {
  SettingsProjectionBindingSchema,
  type createStandaloneSettingsOwner,
} from '@omne-harness/settings-local'
import type { DomainRef, SqlStorage } from '@omne-harness/sql-contract'
import type { AssetTarget } from '@omne-harness/settings'
import { canonicalDigest } from '@omne-harness/tool'
import { templateNamed, type CategoryGateTemplate } from '../../entry/category-gates.ts'
import type {
  DeclarationStateRead,
  PermissionDeclaration,
} from '../../entry/permission-declarations.ts'
import {
  GOVERNED_PARTICIPANT,
  governedCategoryCapabilitiesSchema,
  type GovernedCategoryCapability,
} from './governed-capabilities.ts'
import { NAMED_TARGETS, type GovernedCapture } from './governed-capture.ts'
import { readProjection, type ProjectionRead } from './projection-read.ts'
import {
  adoptMembers,
  type GovernanceService,
  type ToolInstallationResult,
} from './tool-installation.ts'
import { installOrganizationSource } from './tool-installation-source.ts'
import type { GovernedToolSettings } from './tool-settings-rebase.ts'
import { unendedAgain } from './unended-again.ts'

export const MAX_SCOPE_LEASES = 128

type ContributeOwners = Extract<GovernanceAdmissionGrant, { action: 'contribute' }>['owners']

export type CategoryCapabilitiesOptions = Readonly<{
  templates: readonly CategoryGateTemplate[]
  scope: GovernanceScope
  domain: DomainRef
  storage: Pick<SqlStorage, 'read'>
  read: ProjectionRead | undefined
  capture: GovernedCapture
  principal: ActingForTenantPrincipal
  organizationId: string
  organizationTargets: ReturnType<typeof createStandaloneSettingsOwner>
  declare(declaration: PermissionDeclaration): () => void
  /** Brings the stored values of one adopted, declared capability onto its current settings definition. */
  settle(settings: GovernedToolSettings): Promise<void>
  heldAt?(named: Readonly<{ category: string; name: string }>): Promise<AssetTarget | undefined>
  warn(message: string): void
}>

type Opened = Readonly<{
  epoch: string
  service: GovernanceService
  tools: readonly GovernanceCollectionMember[]
}>
type Leased = Readonly<{
  capability: GovernedCategoryCapability
  contribution: GovernanceContributionRef
}>
export type RefusedCapability = Readonly<{
  category: string
  name: string
  reason: 'lease-budget' | 'registration'
}>

const keyOf = (capability: GovernedCategoryCapability) =>
  canonicalText(capability.declaration.reference)

const whoOf = (options: CategoryCapabilitiesOptions) =>
  access(options.principal, options.principal.tenant)

// What the tenant holds now, as the storage participant derives it in one projection read.
async function heldBy(
  options: CategoryCapabilitiesOptions,
  target?: AssetTarget,
): Promise<readonly GovernedCategoryCapability[] | undefined> {
  if (options.read === undefined) return undefined
  const capture = SettingsProjectionBindingSchema.parse({
    domain: {
      scope: { kind: 'tenant', tenant: options.scope.tenantRef },
      transactionDomain: options.domain.transactionDomain,
    },
    principalRef: standingPrincipalRef(options.principal),
    captureId: randomUUID(),
    request: {
      deploymentRef: options.scope.deploymentId,
      mode: 'management',
      targets: target === undefined ? [] : [target],
      selectionRef: null,
    },
  })
  const read = await readProjection(options.storage, options.domain, options.read, [
    assetsPublicationCommand(capture, target === undefined ? options.capture() : NAMED_TARGETS),
    { participant: GOVERNED_PARTICIPANT, facts: {} },
  ])
  if (read.kind !== 'completed') return undefined
  const parsed = governedCategoryCapabilitiesSchema.safeParse(read.response)
  return parsed.success ? parsed.data : undefined
}

function namedBy(
  templates: ReadonlyMap<string, CategoryGateTemplate>,
  all: readonly GovernedCategoryCapability[],
) {
  return all
    .filter(capability => capability.enabled && templateNamed(templates, capability.template))
    .toSorted((left, right) =>
      left.declaration.reference.definitionId.localeCompare(
        right.declaration.reference.definitionId,
      ),
    )
}

type Asked = Readonly<{
  command: Parameters<GovernanceService['contribute']>[1]
  capabilities: readonly GovernedCategoryCapability[]
}>

async function sourced(
  options: CategoryCapabilitiesOptions,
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
    epoch,
  })
  return source.kind === 'ready'
}

function registrations(
  options: CategoryCapabilitiesOptions,
  released: ReadonlyMap<string, number>,
  lease: (capability: GovernedCategoryCapability, contribution: GovernanceContributionRef) => void,
) {
  // An outcome not known is asked again as it was, first, and never inside a new group.
  const pending = new Map<string, Asked>()
  function asking(epoch: string, capabilities: readonly GovernedCategoryCapability[]): Asked {
    const command = {
      scope: options.scope,
      contributorId: capabilities[0]!.template.ownerId,
      generation: epoch,
      declarations: capabilities.map(capability => capability.declaration),
    }
    // A registration after a withdrawal of one of them is a new operation: `after` counts the withdrawals.
    const after = capabilities.map(capability => released.get(keyOf(capability)) ?? 0)
    return {
      command: { ...command, operationId: canonicalDigest({ command, after }) },
      capabilities,
    }
  }
  async function ask(service: GovernanceService, first: Asked) {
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
          if (state === 'active') lease(capability, contribution)
          else declined.push(capability)
        }
        return declined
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
      for (const capability of wanted) {
        if (skip(keyOf(capability))) continue
        if (await sourced(options, capability, epoch)) ready.push(capability)
        else declined.push(capability)
      }
      for (const group of Map.groupBy(ready, capability => capability.template.ownerId).values())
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

function definitionsOf(
  desired: () => readonly GovernedCategoryCapability[],
): GovernanceDefinitionSource {
  return {
    async resolve(identity) {
      const parsed = GovernanceDefinitionIdentitySchema.safeParse(identity)
      if (!parsed.success) return { kind: 'unavailable' }
      const found = desired().find(({ declaration: { reference } }) => {
        return (
          reference.ownerId === parsed.data.ownerId &&
          reference.definitionId === parsed.data.definitionId &&
          reference.version === parsed.data.version
        )
      })
      return found === undefined
        ? { kind: 'unavailable' }
        : { kind: 'definition', declaration: structuredClone(found.declaration) }
    },
  }
}

// A definition whose content changed leaves the stored values behind until its owner rebases them.
async function settleAdopted(
  options: CategoryCapabilitiesOptions,
  unsettled: Set<string>,
  adopted: ReadonlySet<string>,
  leased: ReadonlyMap<string, Leased>,
) {
  for (const key of unsettled) {
    const capability = adopted.has(key) ? leased.get(key)?.capability : undefined
    if (capability === undefined) continue
    unsettled.delete(key)
    if (capability.target.kind !== 'asset') continue
    const { assetRef, category, name } = capability.publication.reference
    const settings = { name: `${category}:${name}`, assetRef, target: capability.target }
    await options.settle(settings).catch(() => {
      options.warn(
        `the stored settings of ${settings.name} could not be brought onto its current definition`,
      )
    })
  }
}

const UNREADABLE = 'the held capabilities of gated categories could not be read'
const refusalsBegun = (
  before: readonly RefusedCapability[],
  next: readonly RefusedCapability[],
) => {
  const known = new Set(before.map(canonicalText))
  return next.filter(each => !known.has(canonicalText(each)))
}

type Named = Parameters<DeclarationStateRead>[0]
type Judgement = Readonly<{
  declared(key: string): boolean
  on: ReadonlySet<string> | undefined
  refused: readonly RefusedCapability[]
}>

function stateAmong(
  wanted: readonly GovernedCategoryCapability[],
  named: Parameters<DeclarationStateRead>[0],
  judgement: Judgement,
): Awaited<ReturnType<DeclarationStateRead>> {
  const held = wanted.find(
    ({ publication: { reference } }) =>
      reference.category === named.category && reference.name === named.name,
  )
  if (held === undefined) return { kind: 'not-held' }
  if (judgement.declared(keyOf(held))) return { kind: 'registered' }
  const { on } = judgement
  const onThese = on?.size === wanted.length && wanted.every(each => on.has(keyOf(each)))
  const lost = onThese
    ? judgement.refused.find(each => each.category === named.category && each.name === named.name)
    : undefined
  return lost === undefined ? { kind: 'pending' } : { kind: 'refused', reason: lost.reason }
}
const refusalText = ({ category, name, reason }: RefusedCapability) =>
  `the gated capability ${category}/${name} is not registered: ${
    reason === 'lease-budget'
      ? `the ${String(MAX_SCOPE_LEASES)} leases of the scope are all taken`
      : 'its registration was refused'
  }`
const declarationsOf = (
  capabilities: readonly GovernedCategoryCapability[],
  tenantRef: string,
): readonly PermissionDeclaration[] =>
  capabilities.flatMap(({ target, publication, declaration, interpretations }) =>
    target.kind !== 'asset'
      ? []
      : [
          {
            asset: { category: publication.reference.category, name: publication.reference.name },
            definition: null,
            governance: { declaration, interpretations },
            holdingRef: target.holdingRef,
            tenantRef,
          },
        ],
  )

function adoptLeased(
  options: CategoryCapabilitiesOptions,
  leased: ReadonlyMap<string, Leased>,
  current: Opened,
  wanted: ReadonlySet<string>,
) {
  const members = [...leased].map(
    ([key, { capability, contribution }]): GovernanceCollectionMember => ({
      contribution,
      definition: capability.declaration.reference,
      selectedTargets: wanted.has(key) ? [capability.target] : [],
    }),
  )
  return adoptMembers({ ...current, scope: options.scope, principal: options.principal }, [
    ...current.tools,
    ...members,
  ])
}

const ownersOf = (
  options: CategoryCapabilitiesOptions,
  desired: readonly GovernedCategoryCapability[],
): ContributeOwners =>
  options.templates.map(template => ({
    ownerId: template.ownerId,
    enforcementBindings: desired
      .filter(capability => capability.template.ownerId === template.ownerId)
      .flatMap(capability => capability.declaration.enforcementBindings),
  }))

async function releaseLease(
  options: CategoryCapabilitiesOptions,
  counts: Readonly<{ released: Map<string, number>; unsettled: Set<string> }>,
  { service }: Opened,
  lease: Leased,
): Promise<boolean> {
  const command = { contribution: lease.contribution }
  const result = await service.withdraw(whoOf(options), {
    ...command,
    operationId: canonicalDigest({ withdraw: command }),
  })
  if (result.kind !== 'released' && result.kind !== 'already-released') return false
  const key = keyOf(lease.capability)
  counts.released.set(key, (counts.released.get(key) ?? 0) + 1)
  counts.unsettled.delete(key)
  return true
}

async function releaseUnwanted(
  options: CategoryCapabilitiesOptions,
  held: Readonly<{
    leased: Map<string, Leased>
    adopted: Set<string>
    released: Map<string, number>
    unsettled: Set<string>
  }>,
  current: Opened,
  wanted: Readonly<{ within: readonly GovernedCategoryCapability[]; keys: ReadonlySet<string> }>,
): Promise<GovernedCategoryCapability[]> {
  const bridging: GovernedCategoryCapability[] = []
  for (const [key, lease] of held.leased) {
    if (wanted.keys.has(key)) continue
    if (held.adopted.has(key) && wanted.within.some(each => sameHolding(each, lease.capability)))
      bridging.push(lease.capability)
    held.adopted.delete(key)
    if (await releaseLease(options, held, current, lease)) held.leased.delete(key)
  }
  return bridging
}

// One capability is judged on its own holding; only a refusal of it needs the whole set it was judged among.
async function judgedAlone(
  options: CategoryCapabilitiesOptions,
  templates: ReadonlyMap<string, CategoryGateTemplate>,
  named: Named,
  judgement: () => Judgement,
): Promise<ReturnType<typeof stateAmong> | undefined> {
  if (options.heldAt === undefined) return undefined
  let target: AssetTarget | undefined
  try {
    target = await options.heldAt(named)
  } catch {
    return undefined
  }
  if (target === undefined) return { kind: 'not-held' }
  const read = await heldBy(options, target)
  if (read === undefined) return undefined
  const now = judgement()
  const state = stateAmong(namedBy(templates, read), named, { ...now, on: undefined })
  const lost = now.refused.some(
    each => each.category === named.category && each.name === named.name,
  )
  return state.kind === 'pending' && lost ? undefined : state
}

const sameHolding = (one: GovernedCategoryCapability, other: GovernedCategoryCapability) =>
  one.publication.reference.category === other.publication.reference.category &&
  one.publication.reference.name === other.publication.reference.name

function registrationRefusals(
  within: readonly GovernedCategoryCapability[],
  declined: ReadonlySet<string>,
  unknown: ReadonlySet<string>,
): RefusedCapability[] {
  return within
    .filter(capability => declined.has(keyOf(capability)) && !unknown.has(keyOf(capability)))
    .map(capability => refusal(capability, 'registration'))
}

function pendingWakes() {
  const waking = new Map<string, Readonly<{ named: Named; wake: PromiseWithResolvers<void> }>>()
  return {
    none: () => waking.size === 0,
    of(named: Named): Promise<void> {
      const key = canonicalText([named.category, named.name])
      const held = waking.get(key) ?? {
        named: { category: named.category, name: named.name },
        wake: Promise.withResolvers<void>(),
      }
      waking.set(key, held)
      return held.wake.promise
    },
    settle(left: (named: Named) => boolean) {
      for (const [key, { named, wake }] of waking) {
        if (!left(named)) continue
        waking.delete(key)
        wake.resolve()
      }
    },
  }
}

const adoptedOf = (leased: ReadonlyMap<string, Leased>, adopted: ReadonlySet<string>) =>
  [...leased].flatMap(([key, { capability }]) => (adopted.has(key) ? [capability] : []))

function declarationStates(
  options: CategoryCapabilitiesOptions,
  templates: ReadonlyMap<string, CategoryGateTemplate>,
  judgement: () => Judgement,
  tenant: Readonly<{ closed(): boolean; ask(named: Named): Promise<void> }>,
): DeclarationStateRead {
  return async named => {
    if (options.read === undefined) return { kind: 'unsupported' }
    if (tenant.closed()) return { kind: 'unreadable' }
    let state = await judgedAlone(options, templates, named, judgement)
    if (state === undefined) {
      const read = await heldBy(options)
      if (read === undefined) return { kind: 'unreadable' }
      state = stateAmong(namedBy(templates, read), named, judgement())
    }
    if (tenant.closed()) return { kind: 'unreadable' }
    return state.kind === 'pending' ? { kind: 'pending', settled: tenant.ask(named) } : state
  }
}

export function createCategoryCapabilities(options: CategoryCapabilitiesOptions) {
  const templates = new Map(options.templates.map(template => [template.category, template]))
  let desired: readonly GovernedCategoryCapability[] = []
  const leased = new Map<string, Leased>()
  const adopted = new Set<string>()
  const unsettled = new Set<string>()
  const released = new Map<string, number>()
  let refused: readonly RefusedCapability[] = []
  let judged: ReadonlySet<string> | undefined
  let declared: (() => void)[] = []
  let opened: Opened | undefined
  let running: Promise<void> = Promise.resolve()
  let again = false
  let following = false
  let closed = false
  const wakes = pendingWakes()
  const judgement = (): Judgement => ({
    declared: key => (following ? desired.some(each => keyOf(each) === key) : adopted.has(key)),
    on: judged,
    refused,
  })

  async function wake() {
    const read = wakes.none() || closed ? undefined : await heldBy(options)
    if (read === undefined || closed) return
    const wanted = namedBy(templates, read)
    wakes.settle(named => stateAmong(wanted, named, judgement()).kind !== 'pending')
  }
  const retry = unendedAgain(() => schedule())
  async function followed() {
    await retry.attempt(async () => ({ whole: await follow() }))
    await wake()
  }

  const registering = registrations(options, released, (capability, contribution) => {
    leased.set(keyOf(capability), { capability, contribution })
    unsettled.add(keyOf(capability))
  })

  function declare(capabilities: readonly GovernedCategoryCapability[]) {
    for (const withdraw of declared) withdraw()
    declared = declarationsOf(capabilities, options.scope.tenantRef).map(options.declare)
  }

  function publish(bridging: readonly GovernedCategoryCapability[] = []) {
    declare([...adoptedOf(leased, adopted), ...bridging])
  }

  async function follow(): Promise<boolean> {
    if (closed) return true
    const read = await heldBy(options)
    if (closed) return true
    if (read === undefined) {
      options.warn(UNREADABLE)
      return false
    }
    declare((desired = namedBy(templates, read)))
    judged = new Set(desired.map(keyOf))
    return true
  }

  const reconcile = (current: Opened) =>
    retry.attempt(async () => {
      const read = await heldBy(options)
      if (read === undefined) options.warn(UNREADABLE)
      const result = await (read === undefined
        ? adoptLeased(options, leased, current, new Set(desired.map(keyOf)))
        : reconcileOnto(current, read))
      const adoptedAll = read !== undefined && result.kind === 'installed'
      return { result, whole: adoptedAll && registering.unknown().size === 0 }
    })

  async function reconcileOnto(current: Opened, read: readonly GovernedCategoryCapability[]) {
    const wanted = namedBy(templates, read)
    const budget = Math.max(0, MAX_SCOPE_LEASES - current.tools.length)
    const within = wanted.slice(0, budget)
    const over = wanted.slice(budget).map(capability => refusal(capability, 'lease-budget'))
    desired = within
    const keys = new Set(within.map(keyOf))
    const retried = await registering.again(current)
    const state = { leased, adopted, released, unsettled }
    publish(await releaseUnwanted(options, state, current, { within, keys }))
    const skip = (key: string) => leased.has(key) || retried.asked.has(key)
    const fresh = await registering.register(current, within, skip)
    const declined = new Set([...retried.declined, ...fresh].map(keyOf))
    over.push(...registrationRefusals(within, declined, registering.unknown()))
    for (const each of refusalsBegun(refused, over)) options.warn(refusalText(each))
    refused = over
    judged = new Set(wanted.map(keyOf))
    const result = await adoptLeased(options, leased, current, keys)
    if (result.kind === 'installed')
      for (const key of leased.keys()) if (keys.has(key)) adopted.add(key)
    publish()
    if (result.kind === 'installed') await settleAdopted(options, unsettled, adopted, leased)
    return result
  }

  function schedule() {
    if (following && !closed) running = running.then(followed).catch(() => undefined)
    if (opened === undefined || closed || again) return
    again = true
    running = running.then(async () => {
      if (!again || opened === undefined || closed) return
      again = false
      try {
        const { result } = await reconcile(opened)
        if (result.kind !== 'installed')
          options.warn(`gated capabilities were not adopted: ${result.phase}`)
      } catch {
        options.warn('the reconciliation of gated capabilities threw')
      }
      await wake().catch(() => undefined)
    })
  }

  const stateOf = declarationStates(options, templates, judgement, {
    closed: () => closed,
    ask(named) {
      schedule()
      return wakes.of(named)
    },
  })

  return {
    definitions: definitionsOf(() => desired),
    owners: () => ownersOf(options, desired),
    refused: () => refused,
    stateOf,
    async open(current: Opened): Promise<ToolInstallationResult> {
      opened = current
      const first = running.then(async () => (await reconcile(current)).result)
      running = first.then(wake, wake).catch(() => undefined)
      return first
    },
    follow(): Promise<void> {
      following = true
      running = running.then(followed).catch(() => undefined)
      return running
    },
    changed: schedule,
    settled: () => running,
    close() {
      closed = true
      retry.close()
      for (const withdraw of declared) withdraw()
      declared = []
      wakes.settle(() => true)
    },
  }
}

export type CategoryCapabilities = ReturnType<typeof createCategoryCapabilities>
