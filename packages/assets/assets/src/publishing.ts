import { misfitText } from '@omne-harness/shape'
import { bodyMisfit } from './body-shape.ts'
import type { CategoryView, CreationMode } from './category-point.ts'
import { evaluate, type Candidate, type LayerInput } from './evaluate.ts'
import type { CapabilityId, JsonValue } from './identity.ts'
import type { PackageReader } from './package.ts'
import { copyTree } from './read-body.ts'

export type PublishContent =
  | Readonly<{ kind: 'data'; body: JsonValue }>
  | Readonly<{ kind: 'directory'; from: PackageReader }>

export type PublishExpectation = 'absent'

export type TenantPublishRequest<P> = Readonly<{
  operationId: string
  tenant: string
  principal: P
  capability: CapabilityId
  content: PublishContent
  expect?: PublishExpectation | undefined
  takenFrom?: string | undefined
}>

/**
 * Who published a version: a person, or an agent in its session; not known when the caller could not be told. Kept once, never changed.
 * `through` names the one a person let publish with a login of theirs; it is absent when the person did it.
 * `takenFrom` is the repository and commit they said they took it from; it is what they said and is not checked here.
 */
export type Publisher =
  | Readonly<{
      kind: 'person'
      principal: string
      through?: string | undefined
      takenFrom?: string | undefined
    }>
  | Readonly<{ kind: 'agent'; principal: string; session: string }>
  | Readonly<{ kind: 'unknown' }>

export const UNKNOWN_PUBLISHER: Publisher = Object.freeze({ kind: 'unknown' })

export type TenantPublishOutcome =
  | Readonly<{ kind: 'published'; version: string; holdingRef: string; changed: boolean }>
  | Readonly<{
      kind: 'denied' | 'unavailable' | 'unknown-category' | 'conflict' | 'operation-conflict'
    }>
  | Readonly<{ kind: 'invalid'; reason: string }>
  | Readonly<{ kind: 'unknown'; operationId: string }>

export type TenantPublishRefusal = Exclude<
  TenantPublishOutcome,
  Readonly<{ kind: 'published' | 'unknown' }>
>

export type TenantCheckOutcome =
  | Readonly<{ kind: 'checked'; version: string; references: readonly CapabilityId[] }>
  | TenantPublishRefusal

export type TenantActing<P> = Readonly<{
  admit(
    input: Readonly<{ principal: P; tenant: string }>,
  ): Promise<'admitted' | 'denied' | 'unavailable'>
}>

export type TenantPublisher = Readonly<{
  publish(
    input: Readonly<{
      operationId: string
      capability: CapabilityId
      content: PublishContent
      publisher?: Publisher
      expect?: PublishExpectation | undefined
    }>,
  ): Promise<TenantPublishOutcome>
  check(
    input: Readonly<{
      capability: CapabilityId
      content: PublishContent
      expect?: PublishExpectation | undefined
    }>,
  ): Promise<TenantCheckOutcome>
}>

export type TenantPublishing<P> = Readonly<{
  publish(request: TenantPublishRequest<P>): Promise<TenantPublishOutcome>
  check(request: TenantCheckRequest<P>): Promise<TenantCheckOutcome>
}>

export type TenantCheckRequest<P> = Omit<TenantPublishRequest<P>, 'operationId' | 'takenFrom'>

/** How a new holding would stand against what the wider layers hold under its name. */
export type PublishStanding =
  | Readonly<{ kind: 'free' }>
  | Readonly<{ kind: 'irreplaceable'; layer: string }>
  | Readonly<{ kind: 'unavailable' }>

const UNAVAILABLE = Object.freeze({ kind: 'unavailable' } as const)
const FREE: PublishStanding = Object.freeze({ kind: 'free' })
const NEW_HOLDING: Candidate = Object.freeze({
  asset: '\u0000a new holding',
  version: '',
  disabled: false,
  immutable: false,
  replaceLocked: false,
})

/** Weighs a new holding on `layer` as its only candidate, against the wider layers before it, by the same evaluation every reading uses. */
export function publishStanding(layers: readonly LayerInput[], layer: string): PublishStanding {
  const at = layers.findIndex(each => each.layer === layer)
  if (at === -1) return FREE
  const weighed = [...layers.slice(0, at), { layer, state: 'read', candidates: [NEW_HOLDING] }]
  const answer = evaluate({ layers: weighed as readonly LayerInput[], eligible: () => 'yes' })
  if (answer.kind === 'unavailable') return UNAVAILABLE
  const blocked = answer.filtered.find(each => each.candidate === NEW_HOLDING)
  return blocked?.by === undefined ? FREE : { kind: 'irreplaceable', layer: blocked.by }
}

/** What a publish meets before anything is staged; undefined: it goes on. A publish and its preview both ask this. */
export function publishRefusal(
  standing: PublishStanding,
  capability: CapabilityId,
): TenantPublishRefusal | undefined {
  if (standing.kind === 'free') return undefined
  if (standing.kind === 'unavailable') return UNAVAILABLE
  return {
    kind: 'invalid',
    reason: `irreplaceable-official: ${capability.category} ${capability.name} is held on the ${standing.layer} layer and cannot be replaced; nothing was published; publish it under another name`,
  }
}

export function creationRefusal(
  mode: CreationMode,
  content: PublishContent['kind'],
): string | undefined {
  if (mode === 'none') return 'creation-closed'
  if (mode === 'data' && content === 'directory') return 'not-a-directory-category'
  if (mode === 'directory' && content === 'data') return 'a-directory-category'
  return undefined
}

const BODY_NOT_READ = Object.freeze({ kind: 'invalid', reason: 'body-not-read' } as const)

/** A body is read here into the assets' own frozen copy, whoever gives it; the store takes no other. */
function contentOf(content: PublishContent): PublishContent | undefined {
  if (content.kind !== 'data') return content
  const body = copyTree(content.body, true)
  return body === undefined ? undefined : { kind: 'data', body }
}
function dataMisfit(
  categories: Pick<CategoryView, 'lookup'>,
  capability: CapabilityId,
  tenant: string,
  content: PublishContent,
): string | undefined {
  if (content.kind !== 'data') return undefined
  const contract = categories.lookup(capability.category, tenant)
  if (contract === undefined) return undefined
  const unfit = bodyMisfit(contract, content.body)
  return unfit === null ? undefined : misfitText(unfit)
}

export function createTenantPublishing<P>(ports: {
  acting: TenantActing<P>
  categories: Pick<CategoryView, 'describe' | 'lookup'>
  /** How a new holding of this tenant would stand against the wider layers; without it nothing wider is asked. */
  standing?(tenant: string, capability: CapabilityId): Promise<PublishStanding>
  publisherOf(tenant: string): Promise<TenantPublisher | undefined>
  whoPublishes?(principal: P): Publisher
}): TenantPublishing<P> {
  async function standingOf(request: TenantCheckRequest<P>): Promise<PublishStanding> {
    if (ports.standing === undefined) return FREE
    try {
      return await ports.standing(request.tenant, request.capability)
    } catch {
      return UNAVAILABLE
    }
  }
  async function admitted(request: TenantCheckRequest<P>) {
    try {
      return await ports.acting.admit({ principal: request.principal, tenant: request.tenant })
    } catch {
      return 'unavailable' as const
    }
  }
  async function publisher(tenant: string) {
    try {
      return await ports.publisherOf(tenant)
    } catch {
      return undefined
    }
  }
  type Judged = Readonly<{ content: PublishContent; local: TenantPublisher }>
  async function judged(request: TenantCheckRequest<P>): Promise<Judged | TenantPublishRefusal> {
    const content = contentOf(request.content)
    if (content === undefined) return BODY_NOT_READ
    const answer = await admitted(request)
    if (answer !== 'admitted') return { kind: answer }
    const listing = ports.categories.describe(request.capability.category, request.tenant)
    if (listing === undefined) return { kind: 'unknown-category' }
    if ('unusable' in listing) return UNAVAILABLE
    const refused = creationRefusal(listing.creation, request.content.kind)
    if (refused !== undefined) return { kind: 'invalid', reason: refused }
    const shadowed = publishRefusal(await standingOf(request), request.capability)
    if (shadowed !== undefined) return shadowed
    const unfit = dataMisfit(ports.categories, request.capability, request.tenant, content)
    if (unfit !== undefined) return { kind: 'invalid', reason: unfit }
    const local = await publisher(request.tenant)
    if (local === undefined) return UNAVAILABLE
    return { content, local }
  }
  return Object.freeze({
    async publish(request: TenantPublishRequest<P>): Promise<TenantPublishOutcome> {
      const ready = await judged(request)
      if ('kind' in ready) return ready
      const { operationId, capability } = request
      try {
        const who = ports.whoPublishes?.(request.principal) ?? UNKNOWN_PUBLISHER
        const { takenFrom } = request
        const publisher =
          who.kind === 'person' && takenFrom !== undefined ? { ...who, takenFrom } : who
        return await ready.local.publish({
          operationId,
          capability,
          content: ready.content,
          publisher,
          expect: request.expect,
        })
      } catch {
        return { kind: 'unknown', operationId }
      }
    },
    async check(request: TenantCheckRequest<P>): Promise<TenantCheckOutcome> {
      const ready = await judged(request)
      if ('kind' in ready) return ready
      try {
        return await ready.local.check({
          capability: request.capability,
          content: ready.content,
          expect: request.expect,
        })
      } catch {
        return UNAVAILABLE
      }
    },
  })
}
