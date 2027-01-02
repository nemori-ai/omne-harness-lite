import { commandStanding } from './command-standing.ts'
import { lastingCopy } from '@omne-harness/canonical-json/record'
import { randomUUID } from 'node:crypto'
import type { ContentBlock } from '@omne-harness/content-block'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  Access,
  DurableEvidence,
  FixedToolRequest,
  SourceLayer,
  ToolAvailability,
  ToolCallId,
  ToolDefinition,
} from '@omne-harness/tool-contract'
import {
  sameBindingKey,
  sameShape,
  sameSourceLayer,
  shapeOf,
  type ToolAuthority,
  type ToolBindingDrain,
  type ToolBindingEntry,
  type ToolBindingKey,
  type ToolBindingKeyFailure,
  type ToolBindingRegistry,
  type ToolBindingScope,
  type ToolContribution,
  type ToolContributionFailure,
  type ToolLoadedRegistration,
} from '@omne-harness/tool-contract/provider'
import type { Adoption } from '@omne-harness/tool-contract'

export type LocalToolAuthorityFailure =
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'invalid'; reason: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  | Readonly<{ kind: 'missing'; evidence: DurableEvidence }>

/** A version no longer held cannot be contributed: to the registry that is an invalid contribution. */
export function contributionFailure(
  failure: LocalToolAuthorityFailure,
): Exclude<LocalToolAuthorityFailure, { kind: 'missing' }> {
  return failure.kind === 'missing'
    ? { kind: 'invalid', reason: 'the version is no longer held' }
    : failure
}

export interface LocalToolContributionVerifier<P> {
  verify(authority: ToolAuthority): Outcome<ToolAuthority, LocalToolAuthorityFailure>
  admits(
    access: Access<P>,
    layer: SourceLayer,
  ): Outcome<void, Exclude<LocalToolAuthorityFailure, { kind: 'invalid' | 'missing' }>>
}

/** Where the rows are held. Two rows of one key whose digests differ are both held, and neither is in effect. */
export interface ToolBindingHolding {
  hold(key: string, digest: string, row: object): () => void
  current(): readonly object[]
}

/** Rows held in memory, for a use without the registry of extension points. */
export function heldInMemory(): ToolBindingHolding {
  let held: readonly Readonly<{ key: string; digest: string; row: object }>[] = []
  return {
    hold(key, digest, row) {
      const mine = { key, digest, row }
      held = [...held, mine]
      return () => {
        held = held.filter(each => each !== mine)
      }
    },
    current() {
      const digests = new Map<string, Set<string>>()
      for (const { key, digest } of held)
        digests.set(key, new Set([...(digests.get(key) ?? []), digest]))
      const taken = new Set<string>()
      return held.flatMap(({ key, row }) => {
        if ((digests.get(key)?.size ?? 0) > 1 || taken.has(key)) return []
        taken.add(key)
        return [row]
      })
    },
  }
}

/** The text a binding key is held under: equal keys give equal texts. */
export function bindingKeyText(key: ToolBindingKey): string {
  const { layer, asset } = key
  const where =
    layer.kind === 'official'
      ? ['official']
      : layer.kind === 'organization'
        ? ['organization', layer.organization.text]
        : layer.kind === 'tenant'
          ? ['tenant', layer.tenant.organization.text, layer.tenant.account.text]
          : ['workspace', layer.workspace.text]
  const { owner, name, revision, digest } = asset.adoption
  return JSON.stringify([...where, asset.name, owner, name, revision, digest])
}

type Own = Readonly<{ token: string; fiber: string; key: ToolBindingKey }>

/** The rows this registry put, each with what takes it back. */
function ownRows<R extends Own>(holding: ToolBindingHolding) {
  const mine = new Map<string, Readonly<{ row: R; withdraw(): void }>>()
  return {
    hold(row: R, digest: string) {
      mine.set(row.token, { row, withdraw: holding.hold(bindingKeyText(row.key), digest, row) })
    },
    remove(token: string): boolean {
      const held = mine.get(token)
      mine.delete(token)
      held?.withdraw()
      return held !== undefined
    },
    of: (fiber: string) =>
      [...mine.values()].flatMap(({ row }) => (row.fiber === fiber ? [row] : [])),
  }
}

export type LocalToolBindingRegistryInput<P> = Readonly<{
  verifier?: LocalToolContributionVerifier<P> | null
  fiber(): string | null
  holding?: ToolBindingHolding
}>

export type ToolListing = Readonly<{
  entry: ToolBindingEntry
  definition: ToolDefinition
  executor: Adoption
}>

export interface ToolListingSource<P> {
  listings(
    access: Access<P>,
  ): Outcome<readonly ToolListing[], Extract<ToolContributionFailure, { kind: 'unavailable' }>>
}

export type ToolBindingPin = Readonly<{ release(): void }>

export type ToolBindingSelection<P, E, B extends ContentBlock> = Readonly<{
  loaded: ToolLoadedRegistration<E, B>
  pin: ToolBindingPin
  repin(
    access: Access<P>,
    call: ToolCallId,
  ): Outcome<ToolBindingPin, Readonly<{ kind: 'unavailable'; diagnostic: string }>>
}>

export interface LocalToolBindingRegistry<P, E, B extends ContentBlock>
  extends ToolBindingRegistry<P, E, B>, ToolListingSource<P> {
  pin(key: ToolBindingKey, call: ToolCallId): Outcome<ToolBindingPin, ToolBindingKeyFailure>
  /** The registration a call of this availability would run, read without pinning it. */
  peek(
    access: Access<P>,
    availability: Extract<ToolAvailability, { kind: 'available' }>,
  ): Outcome<ToolLoadedRegistration<E, B>, Readonly<{ kind: 'unavailable'; diagnostic: string }>>
  selectAndPin(
    access: Access<P>,
    request: FixedToolRequest,
    call: ToolCallId,
    isResuming?: boolean,
  ): Outcome<ToolBindingSelection<P, E, B>, Readonly<{ kind: 'unavailable'; diagnostic: string }>>
  retire(fiber: string): void
}

type Row<E, B extends ContentBlock> = {
  readonly token: string
  readonly ordinal: string
  readonly fiber: string
  readonly digest: string
  readonly key: ToolBindingKey
  readonly loaded: ToolLoadedRegistration<E, B>
  readonly contribution: ToolContribution
  readonly pinned: Map<symbol, ToolCallId>
  state: 'live' | 'draining'
}

function visibleTo(layer: SourceLayer, tenant: Access<unknown>['tenant']): boolean {
  switch (layer.kind) {
    case 'official':
      return true
    case 'organization':
      return layer.organization.text === tenant.organization.text
    case 'tenant':
      return sameSourceLayer(layer, { kind: 'tenant', tenant })
    case 'workspace':
      return false
    default: {
      const unreachable: never = layer
      return unreachable
    }
  }
}

const tenantUnreadable = fail({
  kind: 'unavailable',
  diagnostic: 'tenant eligibility is unavailable',
} as const)
const noAuthor = fail({
  kind: 'unavailable',
  diagnostic: 'no accessible same-shape author',
} as const)

function selected<E, B extends ContentBlock>(
  visible: readonly Row<E, B>[],
  availability: Extract<ToolAvailability, { kind: 'available' }>,
): Row<E, B> | undefined {
  const key = {
    layer: availability.layer,
    asset: { name: availability.definition.name, adoption: availability.definition.adoption },
  }
  const shape = shapeOf(availability.definition)
  const same = visible.filter(row => sameShape(row.loaded.shape, shape))
  const live = same.filter(candidate => candidate.state === 'live')
  return live.find(candidate => sameBindingKey(candidate.key, key)) ?? live[0]
}

function takingUp<E, B extends ContentBlock>(
  visible: readonly Row<E, B>[],
  { availability, command }: Pick<FixedToolRequest, 'availability' | 'command'>,
  isResuming: boolean,
): Row<E, B> | undefined {
  if (!isResuming || availability.kind !== 'available') return undefined
  const { name } = availability.definition
  return visible.find(
    ({ state, key, loaded }) =>
      state === 'live' &&
      key.asset.name === name &&
      sameSourceLayer(key.layer, availability.layer) &&
      commandStanding(availability, loaded, command) === 'stands',
  )
}

type RowFacts = Pick<Row<unknown, ContentBlock>, 'key' | 'ordinal' | 'digest' | 'state' | 'fiber'> &
  Readonly<{
    loaded: Pick<ToolLoadedRegistration<unknown, ContentBlock>, 'definition' | 'executor' | 'shape'>
  }>

const entryOf = (row: RowFacts): ToolBindingEntry =>
  Object.freeze({
    key: row.key,
    ordinal: row.ordinal,
    digest: row.digest,
    shape: row.loaded.shape,
    state: row.state,
    fiber: row.fiber,
  })

const listedAtState = new WeakMap<RowFacts, ToolListing>()

function listingOf(row: RowFacts): ToolListing {
  const known = listedAtState.get(row)
  if (known?.entry.state === row.state) return known
  const { key, shape, ...entry } = entryOf(row)
  const { layer, asset } = key
  const listing: ToolListing = Object.freeze({
    entry: Object.freeze({
      ...entry,
      key: Object.freeze({ layer: Object.freeze({ ...layer }), asset: lastingCopy(asset) }),
      shape: lastingCopy(shape),
    }),
    definition: row.loaded.definition,
    executor: lastingCopy(row.loaded.executor),
  })
  listedAtState.set(row, listing)
  return listing
}

export function createLocalToolBindingRegistry<
  P,
  E = unknown,
  B extends ContentBlock = ContentBlock,
>(input: LocalToolBindingRegistryInput<P>): LocalToolBindingRegistry<P, E, B> {
  const holding = input.holding ?? heldInMemory()
  const own = ownRows<Row<E, B>>(holding)
  const retired = new Set<string>()
  let minted = 0

  const rows = () => holding.current() as readonly Row<E, B>[]
  const find = (key: ToolBindingKey): Row<E, B> | undefined =>
    rows().find(row => sameBindingKey(row.key, key))
  const remove = own.remove
  const visibleRows = (access: Access<P>): Row<E, B>[] | null =>
    tenantCodec.encode(access.tenant).ok
      ? rows().filter(row => visibleTo(row.key.layer, access.tenant))
      : null

  const register: ToolBindingRegistry<P, E, B>['register'] = request => {
    const verifier = input.verifier ?? null
    if (verifier === null)
      return fail({ kind: 'unavailable', diagnostic: 'no contribution verifier is injected' })
    const fiber = input.fiber()
    if (fiber === null || fiber === '')
      return fail({ kind: 'unavailable', diagnostic: 'the caller fiber is unknown' })
    if (retired.has(fiber))
      return fail({ kind: 'unavailable', diagnostic: 'the caller fiber has exited' })
    const access = { principal: request.principal, tenant: request.tenant }
    const verified = verifier.verify(request.authority)
    if ('failure' in verified) return fail(contributionFailure(verified.failure))
    const admitted = verifier.admits(access, verified.ok.layer)
    if ('failure' in admitted) return admitted
    const key: ToolBindingKey = { layer: verified.ok.layer, asset: verified.ok.asset }
    const { loaded } = request
    if (!sameBindingKey(loaded.key, key)) return fail({ kind: 'invalid', reason: 'key' })
    if (!sameShape(loaded.shape, shapeOf(loaded.definition)))
      return fail({ kind: 'invalid', reason: 'shape' })
    const digest = loaded.executor.digest
    const held = own.of(fiber).find(row => sameBindingKey(row.key, key))
    if (held !== undefined)
      return held.digest === digest ? succeed(held.contribution) : fail({ kind: 'conflict' })
    minted += 1
    const token = randomUUID()
    const contribution: ToolContribution = Object.freeze({
      key,
      token,
      ordinal: String(minted),
      release: () => Object.freeze({ removed: remove(token) }),
    })
    const row: Row<E, B> = {
      token,
      ordinal: contribution.ordinal,
      fiber,
      digest,
      key,
      loaded,
      contribution,
      pinned: new Map(),
      state: 'live',
    }
    own.hold(row, digest)
    return succeed(contribution)
  }

  const snapshot = (scope: ToolBindingScope<P>) => {
    if ('scope' in scope) return succeed(Object.freeze(rows().map(entryOf)))
    const visible = visibleRows(scope)
    return visible === null ? tenantUnreadable : succeed(Object.freeze(visible.map(entryOf)))
  }

  const drain = (key: ToolBindingKey): Outcome<ToolBindingDrain, ToolBindingKeyFailure> => {
    const row = find(key)
    if (row === undefined) return fail({ kind: 'unknown-key' })
    return succeed(
      Object.freeze({
        pins: String(row.pinned.size),
        inflight: Object.freeze([...new Set(row.pinned.values())]),
      }),
    )
  }

  const mark =
    (state: Row<E, B>['state']) =>
    (key: ToolBindingKey): Outcome<void, ToolBindingKeyFailure> => {
      const row = find(key)
      if (row === undefined) return fail({ kind: 'unknown-key' })
      row.state = state
      return succeed(undefined)
    }

  const pinRow = (row: Row<E, B>, call: ToolCallId): ToolBindingPin => {
    const hold = Symbol('pin')
    row.pinned.set(hold, call)
    return Object.freeze({ release: () => void row.pinned.delete(hold) })
  }

  return Object.freeze({
    register,
    snapshot,
    pins: key => {
      const row = find(key)
      return row === undefined ? fail({ kind: 'unknown-key' }) : succeed(String(row.pinned.size))
    },
    close: mark('draining'),
    reopen: mark('live'),
    drain,
    listings: access => {
      const visible = visibleRows(access)
      return visible === null ? tenantUnreadable : succeed(Object.freeze(visible.map(listingOf)))
    },
    pin: (key, call) => {
      const row = find(key)
      if (row === undefined) return fail({ kind: 'unknown-key' })
      return succeed(pinRow(row, call))
    },
    peek: (access, availability) => {
      const visible = visibleRows(access)
      if (visible === null) return tenantUnreadable
      const row = selected(visible, availability)
      return row === undefined ? noAuthor : succeed(row.loaded)
    },
    selectAndPin: (access, request, call, isResuming = false) => {
      const visible = visibleRows(access)
      if (visible === null) return tenantUnreadable
      const availability = request.availability
      if (availability.kind !== 'available')
        return fail({ kind: 'unavailable', diagnostic: 'the fixed tool is unavailable' })
      const row = selected(visible, availability) ?? takingUp(visible, request, isResuming)
      if (row === undefined) return noAuthor
      return succeed({
        loaded: row.loaded,
        pin: pinRow(row, call),
        repin: (access, call) => {
          const current = visibleRows(access)
          if (current === null) return tenantUnreadable
          if (!current.includes(row))
            return fail({
              kind: 'unavailable',
              diagnostic: 'original author registration is absent',
            })
          return succeed(pinRow(row, call))
        },
      })
    },
    retire: fiber => {
      retired.add(fiber)
      for (const row of own.of(fiber)) row.contribution.release()
    },
  } satisfies LocalToolBindingRegistry<P, E, B>)
}
