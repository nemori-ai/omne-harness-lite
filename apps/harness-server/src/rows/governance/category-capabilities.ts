import { randomUUID } from 'node:crypto'
import { assetsPublicationCommand } from '@omne-harness/assets-local'
import { canonicalText } from '@omne-harness/authorization'
import {
  GovernanceDefinitionIdentitySchema,
  type GovernanceContributionRef,
  type GovernanceDefinitionSource,
} from '@omne-harness/governance-contract'
import type {
  GovernanceAdmissionGrant,
  GovernanceCollectionMember,
} from '@omne-harness/governance-local'
import { standingPrincipalRef } from '@omne-harness/identity'
import { SettingsProjectionBindingSchema } from '@omne-harness/settings-local'
import type { DomainRef, SqlStorage } from '@omne-harness/sql-contract'
import type { AssetTarget, SettingsPageKey, SettingsPageRequest } from '@omne-harness/settings'
import { canonicalDigest } from '@omne-harness/tool'
import { monotonicClock } from '../../shutdown.ts'
import { templateNamed, type CategoryGateTemplate } from '../../entry/category-gates.ts'
import type {
  DeclarationRefusal,
  DeclarationStateRead,
  PermissionDeclaration,
} from '../../entry/permission-declarations.ts'
import {
  ANSWER_HELD,
  governedCategoryCapabilitiesSchema,
  type GovernedCategoryCapability,
} from './governed-capabilities.ts'
import { NAMED_TARGETS } from './governed-capture.ts'
import { readProjection, type ProjectionRead } from './projection-read.ts'
import {
  adoptMembers,
  type GovernanceService,
  type ToolInstallationResult,
} from './tool-installation.ts'
import {
  MAX_SCOPE_LEASES,
  fitting,
  keyOf,
  registrationRefusals,
  registrations,
  whoOf,
  type RefusedCapability,
  type ToolPlaces,
  type RegistrationOptions,
} from './category-registration.ts'
import { endsInARow, unadoptedSchema, type UnadoptedLimit } from './unadopted.ts'
import { unendedAgain } from './unended-again.ts'

type ContributeOwners = Extract<GovernanceAdmissionGrant, { action: 'contribute' }>['owners']

export type CategoryCapabilitiesOptions = RegistrationOptions &
  Readonly<{
    templates: readonly CategoryGateTemplate[]
    domain: DomainRef
    storage: Pick<SqlStorage, 'read'>
    read: ProjectionRead | undefined
    declare(declaration: PermissionDeclaration): () => void
    heldAt?(named: Readonly<{ category: string; name: string }>): Promise<AssetTarget | undefined>
    warn(message: string): void
    titleOf?(category: string): string
    unadopted?: UnadoptedLimit
    tools?: ToolPlaces
    now?(): number
  }>

type Opened = Readonly<{
  epoch: string
  service: GovernanceService
  tools: readonly GovernanceCollectionMember[]
  readRefusal?(): string | null
}>
type Leased = Readonly<{
  capability: GovernedCategoryCapability
  contribution: GovernanceContributionRef
}>
const HELD_AT_ONCE = 64
const PAGES = 1024
type HeldRequest = Readonly<
  | { targets: readonly AssetTarget[]; page?: undefined }
  | { targets: readonly []; page: SettingsPageRequest }
>

async function readHeld(
  options: CategoryCapabilitiesOptions,
  read: ProjectionRead,
  request: HeldRequest,
) {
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
      selectionRef: null,
      ...request,
    },
  })
  const answer = await readProjection(options.storage, options.domain, read, [
    assetsPublicationCommand(capture, NAMED_TARGETS),
    ANSWER_HELD,
  ])
  if (answer.kind === 'unavailable') return { unread: answer.reason === null ? MALFORMED : null }
  if (answer.kind === 'stopped') return { unread: `${answer.participant} stopped` }
  const parsed = governedCategoryCapabilitiesSchema.safeParse(answer.response)
  return parsed.success ? parsed.data : { unread: MALFORMED }
}
const MALFORMED = 'malformed'
/** What is held, or why that is not known: null when the store could not answer now. */
type HeldNow = readonly GovernedCategoryCapability[]
type HeldRead =
  | Readonly<{ held: HeldNow; unread?: undefined }>
  | Readonly<{ unread: string | null }>

/** What the tenant holds now of the gated categories, as the storage participant derives it, page by page; one holding when it is named. Keys do not move, so one held all along is on a page: what comes or goes meanwhile is the next reconciliation's. */
async function heldBy(
  options: CategoryCapabilitiesOptions,
  target?: AssetTarget,
): Promise<HeldRead> {
  const { read, templates } = options
  if (read === undefined) return { unread: null }
  if (target !== undefined) return readHeld(options, read, { targets: [target] })
  if (templates.length === 0) return { held: [] }
  const categories = templates.map(({ category }) => category)
  const found: GovernedCategoryCapability[] = []
  let after: SettingsPageKey | null = null
  for (let pages = 0; pages < PAGES; pages += 1) {
    const page = { kind: 'asset' as const, categories, after, limit: HELD_AT_ONCE }
    const held = await readHeld(options, read, { targets: [], page })
    if ('unread' in held) return held
    found.push(...held.held)
    if (held.next === null) return { held: found }
    after = held.next
  }
  return { unread: 'more pages than are read' }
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

/** Why an adoption ended, where another try finds the same; null where the store may only have been away. */
function definiteEnd(result: ToolInstallationResult, { readRefusal }: Opened): string | null {
  if (result.kind === 'installed') return null
  const { phase, reason = null, definite = false } = result
  if (phase === 'catalog') return (readRefusal?.() ?? null) === null ? phase : null
  return definite ? `${phase} ${String(reason)}` : null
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
  unadopted: boolean
}>
const UNADOPTED = { kind: 'refused', reason: 'unadopted' } as const
/** A holding by what it is called, or by its holding and the category where that is known. */
export type Published = Named | Readonly<{ holdingRef: string; category?: string }>
const isAsked = ({ target, publication }: GovernedCategoryCapability, asked: Published) =>
  'holdingRef' in asked
    ? target.kind === 'asset' && target.holdingRef === asked.holdingRef
    : isNamed(publication.reference, asked)
const isNamed = (each: Named, named: Named) =>
  each.category === named.category && each.name === named.name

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
  const lost = onThese ? judgement.refused.find(each => isNamed(each, named)) : undefined
  if (lost !== undefined) return { kind: 'refused', reason: lost.reason }
  return judgement.unadopted ? UNADOPTED : { kind: 'pending' }
}
const refusalText = ({ category, name, reason }: RefusedCapability) =>
  `the gated capability ${category}/${name} is not registered: ${
    {
      'lease-budget': `the ${String(MAX_SCOPE_LEASES)} leases of the scope are all taken`,
      'item-budget': 'the scope has no room left for what it declares',
      registration: 'its registration was refused',
    }[reason]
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

function declarationsIn(options: CategoryCapabilitiesOptions) {
  let declared: (() => void)[] = []
  return {
    are(capabilities: readonly GovernedCategoryCapability[]) {
      for (const withdraw of declared) withdraw()
      declared = declarationsOf(capabilities, options.scope.tenantRef).map(options.declare)
    },
  }
}

const capabilitiesIn = (leased: ReadonlyMap<string, Leased>) =>
  [...leased.values()].map(({ capability }) => capability)
const assetTargetsOf = (capabilities: readonly GovernedCategoryCapability[]) =>
  capabilities.flatMap(({ target }) => (target.kind === 'asset' ? [target] : []))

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
  released: Map<string, number>,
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
  released.set(key, (released.get(key) ?? 0) + 1)
  return true
}

async function releaseUnwanted(
  options: CategoryCapabilitiesOptions,
  held: Readonly<{
    leased: Map<string, Leased>
    adopted: Set<string>
    released: Map<string, number>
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
    if (await releaseLease(options, held.released, current, lease)) held.leased.delete(key)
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
  if (read.unread !== undefined) return undefined
  const now = judgement()
  const state = stateAmong(namedBy(templates, read.held), named, { ...now, on: undefined })
  const isLost = now.refused.some(each => isNamed(each, named))
  return isLost && ['pending', 'refused'].includes(state.kind) ? undefined : state
}

const sameHolding = (one: GovernedCategoryCapability, other: GovernedCategoryCapability) =>
  one.publication.reference.category === other.publication.reference.category &&
  one.publication.reference.name === other.publication.reference.name

const toolsOf = (
  { tools }: CategoryCapabilitiesOptions,
  opened: Opened | undefined,
): ToolPlaces => ({
  leases: opened?.tools.length ?? tools?.leases ?? 0,
  items: tools?.items ?? 0,
})
const failuresOf = ({ unadopted, now }: CategoryCapabilitiesOptions) =>
  endsInARow(unadopted ?? unadoptedSchema.parse({}), now ?? (() => monotonicClock.now()))
function lastJudged({ warn }: CategoryCapabilitiesOptions) {
  let wanted: readonly GovernedCategoryCapability[] = []
  let on: ReadonlySet<string> | undefined
  let refused: readonly RefusedCapability[] = []
  return {
    wanted: () => wanted,
    on: () => on,
    refused: () => refused,
    takes(now: typeof wanted, over: typeof refused) {
      for (const each of refusalsBegun(refused, over)) warn(refusalText(each))
      refused = over
      wanted = now
      on = new Set(now.map(keyOf))
    },
  }
}
type RoomOf = () => NonNullable<DeclarationRefusal['room']>
const titlesOf = (
  options: CategoryCapabilitiesOptions,
  taken: readonly GovernedCategoryCapability[],
) => {
  const taking = new Set(taken.map(({ template }) => template.category))
  return [...taking].map(category => options.titleOf?.(category) ?? category)
}
const withRoom = ({ reason }: DeclarationRefusal, roomOf: RoomOf): DeclarationRefusal =>
  reason === 'lease-budget' || reason === 'item-budget' ? { reason, room: roomOf() } : { reason }

function refusalAmong(
  capability: GovernedCategoryCapability,
  { declared, refused, unadopted }: Judgement,
  roomOf: RoomOf,
): DeclarationRefusal | undefined {
  if (declared(keyOf(capability))) return undefined
  const lost = refused.find(each => isNamed(each, capability.publication.reference))
  if (lost !== undefined) return withRoom(lost, roomOf)
  return unadopted ? { reason: UNADOPTED.reason } : undefined
}

async function saying(
  { warn }: CategoryCapabilitiesOptions,
  reconciled: Promise<Readonly<{ result: ToolInstallationResult }>>,
) {
  try {
    const { result } = await reconciled
    if (result.kind !== 'installed') warn(`gated capabilities were not adopted: ${result.phase}`)
  } catch {
    warn('the reconciliation of gated capabilities threw')
  }
}

/** Whether a holding that was just published finds a place: judged on what is held now, in the order the reconciliation will, and not waited for. */
function refusalsNow(
  options: CategoryCapabilitiesOptions,
  templates: ReadonlyMap<string, CategoryGateTemplate>,
  judgement: () => Judgement,
  tools: () => ToolPlaces,
) {
  const scopeRef = options.scope.tenantRef
  const isGated = async (published: Published) => {
    if (published.category !== undefined) return templates.has(published.category)
    const { holdingRef } = published as Readonly<{ holdingRef: string }>
    const alone = await heldBy(options, { kind: 'asset', holdingRef, scopeRef })
    return alone.unread === undefined && alone.held.length > 0
  }
  return async (published: Published): Promise<DeclarationRefusal | undefined> => {
    if (!(await isGated(published))) return undefined
    const read = await heldBy(options)
    if (read.unread !== undefined) return undefined
    const wanted = namedBy(templates, read.held)
    const own = wanted.find(each => isAsked(each, published))
    if (own === undefined) return undefined
    const { within, over } = fitting(wanted, tools())
    const roomOf = () => ({ taken: within.length, by: titlesOf(options, within) })
    return refusalAmong(own, { ...judgement(), refused: over }, roomOf)
  }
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
  tenant: Readonly<{ closed(): boolean; ask(named: Named): Promise<void>; roomOf: RoomOf }>,
): DeclarationStateRead {
  return async named => {
    if (options.read === undefined) return { kind: 'unsupported' }
    if (tenant.closed()) return { kind: 'unreadable' }
    let state = await judgedAlone(options, templates, named, judgement)
    if (state === undefined) {
      const read = await heldBy(options)
      if (read.unread !== undefined)
        return judgement().unadopted ? UNADOPTED : { kind: 'unreadable' }
      state = stateAmong(namedBy(templates, read.held), named, judgement())
    }
    if (tenant.closed()) return { kind: 'unreadable' }
    if (state.kind === 'refused') return { kind: state.kind, ...withRoom(state, tenant.roomOf) }
    return state.kind === 'pending' ? { kind: 'pending', settled: tenant.ask(named) } : state
  }
}

async function heldOrSaid(options: CategoryCapabilitiesOptions): Promise<HeldRead> {
  const read = await heldBy(options)
  if (read.unread !== undefined) options.warn(UNREADABLE)
  return read
}

export function createCategoryCapabilities(options: CategoryCapabilitiesOptions) {
  const templates = new Map(options.templates.map(template => [template.category, template]))
  let desired: readonly GovernedCategoryCapability[] = []
  const leased = new Map<string, Leased>()
  const adopted = new Set<string>()
  const released = new Map<string, number>()
  const last = lastJudged(options)
  let opened: Opened | undefined
  let running: Promise<void> = Promise.resolve()
  let again = false
  let following = false
  let closed = false
  const queue = (work: () => Promise<void>) => (running = running.then(work).catch(() => undefined))
  const wakes = pendingWakes()
  const failures = failuresOf(options)
  const judgement = (): Judgement => ({
    declared: key => (following ? desired.some(each => keyOf(each) === key) : adopted.has(key)),
    on: last.on(),
    refused: last.refused(),
    unadopted: failures.stands(),
  })

  async function wake() {
    if (wakes.none() || closed) return
    const read = await heldBy(options)
    if (closed) return
    if (read.unread !== undefined) return failures.stands() ? wakes.settle(() => true) : undefined
    const wanted = namedBy(templates, read.held)
    wakes.settle(named => stateAmong(wanted, named, judgement()).kind !== 'pending')
  }
  const retry = unendedAgain(() => schedule())
  const followed = () => retry.attempt(async () => ({ whole: await follow() })).then(wake)

  const registering = registrations(options, released, (capability, contribution) => {
    leased.set(keyOf(capability), { capability, contribution })
  })

  const declaring = declarationsIn(options)
  const publish = (bridging: readonly GovernedCategoryCapability[] = []) =>
    declaring.are([...adoptedOf(leased, adopted), ...bridging])

  async function follow(): Promise<boolean> {
    const read = await heldOrSaid(options)
    if (closed) return true
    if (read.unread !== undefined) {
      failures.ended(read.unread)
      return false
    }
    failures.ended(undefined)
    const wanted = namedBy(templates, read.held)
    const { within, over } = fitting(wanted, toolsOf(options, undefined))
    declaring.are((desired = within))
    last.takes(wanted, over)
    return true
  }

  const reconcile = (current: Opened) =>
    retry.attempt(async () => {
      const read = await heldOrSaid(options)
      const result = await (read.unread === undefined
        ? reconcileOnto(current, read.held)
        : adoptLeased(options, leased, current, new Set(desired.map(keyOf))))
      const adoptedAll = read.unread === undefined && result.kind === 'installed'
      failures.ended(adoptedAll ? undefined : (read.unread ?? definiteEnd(result, current)))
      return { result, whole: adoptedAll && registering.unknown().size === 0 }
    })

  async function reconcileOnto(current: Opened, read: HeldNow) {
    const wanted = namedBy(templates, read)
    const { within, over } = fitting(wanted, toolsOf(options, current))
    desired = within
    const keys = new Set(within.map(keyOf))
    const retried = await registering.again(current)
    const state = { leased, adopted, released }
    publish(await releaseUnwanted(options, state, current, { within, keys }))
    const skip = (key: string) => leased.has(key) || retried.asked.has(key)
    const fresh = await registering.register(current, within, skip)
    const declined = new Set([...retried.declined, ...fresh].map(keyOf))
    over.push(...registrationRefusals(within, declined, registering))
    last.takes(wanted, over)
    const result = await adoptLeased(options, leased, current, keys)
    if (result.kind === 'installed')
      for (const key of leased.keys()) if (keys.has(key)) adopted.add(key)
    publish()
    return result
  }

  function schedule() {
    if (following && !closed) void queue(followed)
    if (opened === undefined || closed || again) return
    again = true
    void queue(async () => {
      if (!again || opened === undefined || closed) return
      again = false
      await saying(options, reconcile(opened))
      await wake()
    })
  }

  const taking = () => (following ? desired : capabilitiesIn(leased))
  const roomOf = () => ({ taken: taking().length, by: titlesOf(options, taking()) })
  return {
    definitions: definitionsOf(() => desired),
    owners: () => ownersOf(options, desired),
    targets: () => assetTargetsOf(taking()),
    refused: last.refused,
    stateOf: declarationStates(options, templates, judgement, {
      roomOf,
      closed: () => closed,
      ask(named) {
        schedule()
        return wakes.of(named)
      },
    }),
    refusalOf: (named: Named) => {
      const capability = last.wanted().find(each => isNamed(each.publication.reference, named))
      return capability === undefined ? undefined : refusalAmong(capability, judgement(), roomOf)
    },
    async open(current: Opened): Promise<ToolInstallationResult> {
      opened = current
      const first = running.then(async () => (await reconcile(current)).result)
      running = first.then(wake, wake).catch(() => undefined)
      return first
    },
    follow() {
      following = true
      return queue(followed)
    },
    changed: schedule,
    settled: () => running,
    refusalNow: refusalsNow(options, templates, judgement, () => toolsOf(options, opened)),
    close() {
      closed = true
      retry.close()
      declaring.are([])
      wakes.settle(() => true)
    },
  }
}

export type CategoryCapabilities = ReturnType<typeof createCategoryCapabilities>
