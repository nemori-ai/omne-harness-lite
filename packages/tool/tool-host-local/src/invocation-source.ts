import { createForwardedResultReader } from './forwarding-results.ts'
import type { ToolAccessGuard } from '@omne-harness/tool'
import type { ResultPolicy } from '@omne-harness/tool-contract/provider'
import type { ToolInvocationQueries } from '@omne-harness/tool-contract'
import {
  createInvocationForwarding,
  TOOL_FORWARDING_OWNER,
  isPrincipalJson,
  parseIssued,
} from './invocation-forwarding.ts'
import {
  createInvocationPrograms,
  TOOL_PROGRAM_OWNER,
  type InvocationPrograms,
} from './program-source.ts'
import {
  createProgramArrivals,
  createProgramReceiver,
  type ProgramArrivals,
} from './program-receiver.ts'
import { createForwardingReceiver } from './forwarding-receiver.ts'
import type { TellLateOutcome } from './late-outcomes.ts'
import type { TellFilesTouched } from './told-touches.ts'
import { fail } from '@omne-harness/operation-result'
import type {
  Reply,
  ToolAvailabilityReference,
  ToolPlacement,
  ToolResultReceiver,
  ToolTerminal,
} from '@omne-harness/tool-contract'
import type {
  CallAccess,
  ToolChildren,
  ToolStartAuthority,
  ToolForwardSource,
} from '@omne-harness/tool-contract/provider'
import { randomUUID } from 'node:crypto'
import type { ContentBlock } from '@omne-harness/content-block'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import {
  CALL_RECORD_KEY,
  canonicalDigest,
  hostKey,
  isTenantShape,
  type AccessVerdict,
  type LedgerDomain,
  type LedgerRecordRead,
  type SourceVerdict,
  type ToolInvokeAuthority,
  type ToolLedgerStore,
  type ToolSourceGuard,
} from '@omne-harness/tool'
import {
  decodeToolCallId,
  decodeToolOperationId,
  type Access,
  type FixedToolRequest,
  type ToolAvailability,
  type ToolCallId,
  type ToolDefiniteFailure,
  type ToolInvocation,
  type ToolInvokeRequest,
  type ToolOperationId,
} from '@omne-harness/tool-contract'
import type { EndForwarded } from './forwarded-ends.ts'
import { invocationSourceIdentities, sourceDomain, sourceKey } from './source-identities.ts'
import {
  createDefinitionResolution,
  declaredPlacement,
  type LocalCurrentDefinitions,
  type ResolveDefinition,
} from './definition-resolution.ts'
import {
  decodeToolRevision,
  fixToolRequest,
  fixedRequestReference,
  judgeToolInvokeRequest,
  judgeHandoff,
  toolInvokeRequestOf,
  type ToolInvocationSourceIssuer,
  type ToolInvocationSourceOutcome,
  type ToolOperationIdentities,
} from '@omne-harness/tool-contract/provider'

type TenantId = LedgerDomain['tenant']

export { invocationSourceIdentities } from './source-identities.ts'

const INVOCATION_SOURCE_OWNER = '@omne-harness/tool-host-local'
const ISSUED_OWNERS: ReadonlyMap<string, 'forwarded' | 'program'> = new Map([
  [TOOL_FORWARDING_OWNER, 'forwarded'],
  [TOOL_PROGRAM_OWNER, 'program'],
])

export type PrincipalJson =
  | null
  | boolean
  | number
  | string
  | readonly PrincipalJson[]
  | Readonly<{ [key: string]: PrincipalJson }>

export type PrincipalCodec<P> = Readonly<{
  encode(principal: P): PrincipalJson
  decode(value: PrincipalJson): Outcome<P, Readonly<{ reason: string }>>
}>

export type LocalInvocationSourceInput<P> = Readonly<{
  store: ToolLedgerStore
  authority: ToolInvokeAuthority<P>
  principalCodec: PrincipalCodec<P>
  definitions: LocalCurrentDefinitions<P>
  commitAttempts: number
  /** Tells whoever began the work what a call that another call made did with files. */
  filesTouched?: TellFilesTouched<P>
  /** Tells whoever began the work what came of a call `Tools` made for it after that call had answered. */
  outcomes?: () => TellLateOutcome<P> | undefined
  forwarding?: Readonly<{
    authority(): ToolStartAuthority<P> | undefined
    isParent(request: FixedToolRequest): boolean
    results?: Readonly<{
      access: ToolAccessGuard<P>
      policy: ResultPolicy<ContentBlock>
      pageBytes: number
    }>
  }>
  programs?: Readonly<{
    authority(): ToolStartAuthority<P> | undefined
    isParent(request: FixedToolRequest): boolean
    children(): ToolChildren<P> | undefined
  }>
}>

export type LocalInvocationSource<P, B extends ContentBlock = ContentBlock> = Readonly<{
  issuer: ToolInvocationSourceIssuer<P>
  guard: ToolSourceGuard<P>
  forwarding: ToolForwardSource<P>
  receiver: ToolResultReceiver<P, B>
  programs: Pick<InvocationPrograms<P>, 'source' | 'prepare' | 'ownerOf'> &
    Readonly<{ arrivals: ProgramArrivals; receiver: ToolResultReceiver<P, B> }>
  forwardedResult: ToolInvocationQueries<P, ContentBlock>['readResult']
  recoverBinding(
    input: Omit<CallAccess<P>, 'principal'> &
      Readonly<{ admission: ToolOperationId; request: FixedToolRequest }>,
  ): Reply<{ principal: PrincipalJson }>
  /** The last step of a call that may have forwarded one; `end` sends on the control that ended it. */
  releaseReceivedCopies(
    input: CallAccess<P> & Readonly<{ request: FixedToolRequest; terminal?: ToolTerminal }>,
    end?: EndForwarded<P>,
  ): Promise<'released' | 'unavailable'>
  /** What the tool a request names declares of where it may run; nothing when it declares none or cannot be read. */
  placementOf(
    access: Access<P>,
    reference: ToolAvailabilityReference,
  ): Promise<ToolPlacement | undefined>
}>

type Binding = Readonly<{
  kind: 'invocation-source'
  call: ToolCallId
  admission: ToolOperationId
  requestDigest: string
  fixedDigest: string
  invocation: ToolInvocation
  principal: PrincipalJson
}>

const denied: ToolDefiniteFailure = { kind: 'denied', action: 'admit' }

function rejected(failure: ToolDefiniteFailure): ToolInvocationSourceOutcome {
  return { kind: 'rejected', failure }
}

function unavailable(dependency: string, diagnostic: string): ToolInvocationSourceOutcome {
  return rejected({ kind: 'unavailable', dependency, diagnostic })
}

const THROWN = 'threw an exception; its message is not reported'

async function checked(ask: () => Promise<AccessVerdict>): Promise<AccessVerdict> {
  try {
    return await ask()
  } catch {
    return { kind: 'unavailable', diagnostic: `the invoke authority ${THROWN}` }
  }
}

function identity<T>(decoded: { ok: T } | { failure: unknown }, text: string): T {
  if ('failure' in decoded) throw new Error(`the source minted an illegal identity: ${text}`)
  return decoded.ok
}

function tenantText(tenant: TenantId): readonly [string, string] {
  return [tenant.organization.text, tenant.account.text]
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
}

function parseBinding(value: unknown): Binding | null {
  if (!isRecord(value) || value.kind !== 'invocation-source') return null
  if (
    typeof value.call !== 'string' ||
    typeof value.admission !== 'string' ||
    typeof value.requestDigest !== 'string' ||
    typeof value.fixedDigest !== 'string' ||
    !isPrincipalJson(value.principal) ||
    !isRecord(value.invocation) ||
    value.invocation.kind !== 'direct'
  )
    return null
  const call = decodeToolCallId(value.call),
    admission = decodeToolOperationId(value.admission)
  const source = judgeHandoff({ kind: 'retained', custody: value.invocation.source })
  if (
    'failure' in call ||
    'failure' in admission ||
    'failure' in source ||
    source.ok.kind !== 'retained'
  )
    return null
  return {
    kind: 'invocation-source',
    call: call.ok,
    admission: admission.ok,
    requestDigest: value.requestDigest,
    fixedDigest: value.fixedDigest,
    invocation: { kind: 'direct', source: source.ok.custody },
    principal: value.principal,
  }
}

type IssuePlan = Readonly<{
  tenant: TenantId
  consumer: FixedToolRequest['consumer']
  request: ToolInvokeRequest
  availability: ToolAvailability
  requestDigest: string
  call: ToolCallId
  admission: ToolOperationId
  encoded: PrincipalJson
}>

function digestOf(request: FixedToolRequest): string | null {
  try {
    return canonicalDigest(fixedRequestReference(request))
  } catch {
    return null
  }
}

function bindsTo(binding: Binding, call: ToolCallId, operation: ToolOperationId, fixed: string) {
  return binding.call === call && binding.admission === operation && binding.fixedDigest === fixed
}

function subjectVerdict(same: AccessVerdict | 'undecodable'): SourceVerdict {
  if (same === 'undecodable')
    return { kind: 'unavailable', diagnostic: 'the stored principal cannot be decoded' }
  if (same.kind === 'unavailable') return same
  if (same.kind === 'denied') return { kind: 'forged', reason: 'different-subject' }
  return { kind: 'trusted' }
}

function nextRevision(revision: string) {
  const decoded = decodeToolRevision((BigInt(revision) + 1n).toString())
  if ('failure' in decoded) throw new Error('the source minted an illegal revision')
  return decoded.ok
}

async function recoveredCall<P>(
  store: ToolLedgerStore,
  resolveDefinition: ResolveDefinition<P>,
  access: Access<P>,
  known: Binding,
  request: ToolInvokeRequest,
): Promise<ToolInvocationSourceOutcome> {
  let read: LedgerRecordRead
  try {
    const domain = { kind: 'call', tenant: access.tenant, call: known.call } as const
    read = await store.readRecord(domain, CALL_RECORD_KEY)
  } catch {
    return unavailable('invocation-source', `the source store ${THROWN}`)
  }
  if (read.kind !== 'complete') return unavailable('invocation-source', read.diagnostic)
  const bound = (fixed: FixedToolRequest): ToolInvocationSourceOutcome => ({
    kind: 'bound',
    call: known.call,
    admission: known.admission,
    request: fixed,
    recovered: true,
  })
  if (read.record?.kind === 'call') return bound(read.record.call.request)
  const availability = await resolveDefinition(access, request.availability)
  if ('failure' in availability) return rejected(availability.failure)
  return bound(fixToolRequest(request, availability.ok.definition, known.invocation))
}

async function bindSource(
  store: ToolLedgerStore,
  read: Extract<LedgerRecordRead, { kind: 'complete' }>,
  plan: IssuePlan,
): Promise<ToolInvocationSourceOutcome | null> {
  const { tenant, consumer, request, availability, requestDigest, call, admission, encoded } = plan
  const invocation: ToolInvocation = Object.freeze({
    kind: 'direct',
    source: Object.freeze({
      owner: INVOCATION_SOURCE_OWNER,
      record: `invocation-source:${call}`,
      revision: '1',
      digest: canonicalDigest({ tenant: tenantText(tenant), call, admission, requestDigest }),
    }),
  })
  const binding: Binding = {
    kind: 'invocation-source',
    call,
    admission,
    requestDigest,
    fixedDigest: canonicalDigest({ ...request, invocation }),
    invocation,
    principal: encoded,
  }
  let committed: Awaited<ReturnType<typeof store.commit>>
  try {
    committed = await store.commit({
      domain: sourceDomain(tenant, consumer),
      expected: read.revision,
      revision: nextRevision(read.revision),
      writes: [
        {
          kind: 'put',
          record: { kind: 'host', host: { key: sourceKey(consumer), value: binding } },
        },
      ],
    })
  } catch {
    return { kind: 'issuance-unknown', call, admission }
  }
  if (committed.kind === 'committed')
    return {
      kind: 'bound',
      call,
      admission,
      request: fixToolRequest(request, availability.definition, invocation),
      recovered: false,
    }
  if (committed.kind === 'unknown') return { kind: 'issuance-unknown', call, admission }
  if (committed.kind === 'unavailable')
    return unavailable('invocation-source', committed.diagnostic)
  if (committed.kind === 'rejected')
    return rejected({ kind: 'invalid', field: 'storage', reason: committed.reason })
  return null
}

function programSide<P, B extends ContentBlock>(
  input: LocalInvocationSourceInput<P>,
  programs: InvocationPrograms<P>,
): LocalInvocationSource<P, B>['programs'] {
  const arrivals = createProgramArrivals()
  return { ...programs, arrivals, receiver: createProgramReceiver<P, B>(input, arrivals) }
}

type Issued = Readonly<{
  recoverBinding(
    access: Access<unknown> &
      Readonly<{ call: ToolCallId; admission: ToolOperationId; request: FixedToolRequest }>,
  ): Reply<unknown>
}>

/** A call this host issued itself is verified against its own stored source; any other is direct. */
function routedGuard<P>(
  direct: ToolSourceGuard<P>,
  originOf: (issued: 'forwarded' | 'program') => Issued,
): ToolSourceGuard<P> {
  return {
    async verify(access) {
      const issued = ISSUED_OWNERS.get(access.request.consumer.owner)
      if (issued === undefined) return direct.verify(access)
      const diagnostic = `The ${issued} source cannot be verified.`
      try {
        const answer = await originOf(issued).recoverBinding({
          ...access,
          admission: access.operation,
        })
        if ('ok' in answer) return { kind: 'trusted' }
        return answer.failure.kind === 'denied'
          ? { kind: 'forged', reason: `${issued}-binding-mismatch` }
          : { kind: 'unavailable', diagnostic }
      } catch {
        return { kind: 'unavailable', diagnostic }
      }
    },
  }
}

export function createLocalInvocationSource<P, B extends ContentBlock = ContentBlock>(
  input: LocalInvocationSourceInput<P>,
): LocalInvocationSource<P, B> {
  const built = buildInvocationSource<P, B>(input)
  const resolve = createDefinitionResolution(input.store, input.definitions)
  return Object.freeze({ ...built, placementOf: declaredPlacement(resolve) })
}

function buildInvocationSource<P, B extends ContentBlock>(
  input: LocalInvocationSourceInput<P>,
): Omit<LocalInvocationSource<P, B>, 'placementOf'> {
  const { store, authority, principalCodec, commitAttempts } = input
  if (!Number.isSafeInteger(commitAttempts) || commitAttempts <= 0)
    throw new TypeError('commitAttempts: range')
  if (typeof store?.readRecord !== 'function') throw new TypeError('store: missing')
  if (typeof authority?.qualify !== 'function') throw new TypeError('authority: missing')
  if (typeof principalCodec?.encode !== 'function') throw new TypeError('principalCodec: missing')
  if (typeof input.definitions?.current !== 'function') throw new TypeError('definitions: missing')
  const resolveDefinition = createDefinitionResolution(store, input.definitions)
  const readBinding = async (
    tenant: TenantId,
    consumer: FixedToolRequest['consumer'],
  ): Promise<Extract<LedgerRecordRead, { kind: 'complete' }> | string> => {
    let result: LedgerRecordRead
    try {
      result = await store.readRecord(sourceDomain(tenant, consumer), hostKey(sourceKey(consumer)))
    } catch {
      return `the source store ${THROWN}`
    }
    return result.kind === 'complete' ? result : result.diagnostic
  }

  const bindingOf = (
    read: Extract<LedgerRecordRead, { kind: 'complete' }>,
  ): Binding | null | 'unreadable' => {
    const record = read.record
    if (record === null) return null
    if (record.kind !== 'host') return 'unreadable'
    return parseBinding(record.host.value) ?? 'unreadable'
  }

  const decodePrincipal = (value: PrincipalJson): P | null => {
    try {
      const decoded = principalCodec.decode(value)
      return 'failure' in decoded ? null : decoded.ok
    } catch {
      return null
    }
  }

  const sameSubject = (current: P, binding: Binding): Promise<AccessVerdict | 'undecodable'> => {
    const original = decodePrincipal(binding.principal)
    if (original === null) return Promise.resolve('undecodable')
    return checked(() => authority.samePrincipal({ current, original }))
  }

  const admit = async (
    principal: P,
    tenant: TenantId,
    consumer: FixedToolRequest['consumer'],
  ): Promise<ToolInvocationSourceOutcome | null> => {
    if (!isTenantShape(tenant)) return rejected(denied)
    const qualified = await checked(() => authority.qualify({ principal, tenant, consumer }))
    if (qualified.kind === 'denied') return rejected(denied)
    if (qualified.kind === 'unavailable')
      return unavailable('invoke-authority', qualified.diagnostic)
    return null
  }

  const encodePrincipal = (
    principal: P,
  ): Readonly<{ encoded: PrincipalJson }> | ToolInvocationSourceOutcome => {
    try {
      return { encoded: principalCodec.encode(principal) }
    } catch {
      return unavailable('principal-codec', `the principal codec ${THROWN}`)
    }
  }

  const recall = async (
    known: Binding,
    principal: P,
    requestDigest: string,
  ): Promise<ToolInvocationSourceOutcome | null> => {
    const same = await sameSubject(principal, known)
    if (same === 'undecodable') return { kind: 'association-unknown' }
    if (same.kind === 'denied') return rejected(denied)
    if (same.kind === 'unavailable') return unavailable('invoke-authority', same.diagnostic)
    return known.requestDigest === requestDigest
      ? null
      : rejected({ kind: 'conflict', operation: known.admission })
  }

  const issuer: ToolInvocationSourceIssuer<P> = {
    resolve: async input => {
      const judged = judgeToolInvokeRequest(input.request)
      if ('failure' in judged) return rejected({ kind: 'invalid', ...judged.failure })
      const request = judged.ok
      if (ISSUED_OWNERS.has(request.consumer.owner)) return rejected(denied)
      const { principal, tenant } = input
      const refused = await admit(principal, tenant, request.consumer)
      if (refused !== null) return refused
      const kept = encodePrincipal(principal)
      if (!('encoded' in kept)) return kept
      const consumer = request.consumer
      const { call, admission } = invocationSourceIdentities(tenant, consumer)
      const requestDigest = canonicalDigest(request)
      let availability: ToolAvailability | null = null

      for (let attempt = 0; attempt < commitAttempts; attempt += 1) {
        const read = await readBinding(tenant, consumer)
        if (typeof read === 'string') return unavailable('invocation-source', read)
        const known = bindingOf(read)
        if (known === 'unreadable') return { kind: 'association-unknown' }
        if (known !== null)
          return (
            (await recall(known, principal, requestDigest)) ??
            recoveredCall(store, resolveDefinition, { principal, tenant }, known, request)
          )
        if (availability === null) {
          const resolved = await resolveDefinition({ principal, tenant }, request.availability)
          if ('failure' in resolved) return rejected(resolved.failure)
          const refused = input.refusal?.({ ...request, availability: resolved.ok }) ?? null
          if (refused !== null) return rejected(refused)
          availability = resolved.ok
        }
        const issued = await bindSource(store, read, {
          tenant,
          consumer,
          request,
          availability,
          requestDigest,
          call,
          admission,
          encoded: kept.encoded,
        })
        if (issued !== null) return issued
      }
      return unavailable('invocation-source', `${commitAttempts} revision conflicts in a row`)
    },
  }

  const directGuard: ToolSourceGuard<P> = {
    verify: async ({ principal, tenant, call, operation, request }) => {
      const fixed = digestOf(request)
      if (fixed === null) return { kind: 'forged', reason: 'request-not-canonical' }
      if (!isTenantShape(tenant)) return { kind: 'forged', reason: 'tenant-shape' }
      const read = await readBinding(tenant, request.consumer)
      if (typeof read === 'string') return { kind: 'unavailable', diagnostic: read }
      const binding = bindingOf(read)
      if (binding === null) return { kind: 'forged', reason: 'unknown-source' }
      if (binding === 'unreadable')
        return { kind: 'unavailable', diagnostic: 'the stored binding cannot be read' }
      if (!bindsTo(binding, call, operation, fixed))
        return { kind: 'forged', reason: 'binding-mismatch' }
      const same = await sameSubject(principal, binding)
      return subjectVerdict(same)
    },
  }

  const originOf = (issued: 'forwarded' | 'program'): Issued =>
    issued === 'program' ? programs : forwards
  const guard: ToolSourceGuard<P> = routedGuard(directGuard, originOf)
  const forwards = createInvocationForwarding(
    input,
    guard,
    invocationSourceIdentities,
    resolveDefinition,
  )
  const programs = createInvocationPrograms(
    input,
    guard,
    invocationSourceIdentities,
    resolveDefinition,
    forwards.ownerOf,
  )
  const receiver = createForwardingReceiver(input, forwards)
  const recoverBinding: LocalInvocationSource<P, B>['recoverBinding'] = async access => {
    const unavailable = () =>
      fail({
        kind: 'unavailable' as const,
        dependency: 'invocation-source',
        diagnostic: 'The original source binding cannot be verified.',
      })
    try {
      if (!isTenantShape(access.tenant)) return unavailable()
      const read = await readBinding(access.tenant, access.request.consumer)
      if (typeof read === 'string') return unavailable()
      const row = read.record
      if (
        row?.kind !== 'host' ||
        !isRecord(row.host.value) ||
        !isPrincipalJson(row.host.value.principal)
      )
        return unavailable()
      const encoded = row.host.value.principal
      if (decodePrincipal(encoded) === null) return unavailable()
      const fixed = canonicalDigest(fixedRequestReference(access.request))
      const issued = ISSUED_OWNERS.get(access.request.consumer.owner)
      if (issued !== undefined) {
        const stored = parseIssued(row.host, issued)
        if (
          stored === null ||
          stored.call !== access.call ||
          stored.admission !== access.admission ||
          canonicalDigest(fixedRequestReference(stored.request)) !== fixed
        )
          return unavailable()
        return succeed({ principal: encoded })
      }
      const stored = parseBinding(row.host.value)
      if (stored === null || !bindsTo(stored, access.call, access.admission, fixed))
        return unavailable()
      const { invocation } = access.request
      const request = toolInvokeRequestOf(access.request)
      const source = {
        owner: INVOCATION_SOURCE_OWNER,
        record: `invocation-source:${access.call}`,
        revision: '1',
        digest: canonicalDigest({
          tenant: tenantText(access.tenant),
          call: access.call,
          admission: access.admission,
          requestDigest: canonicalDigest(request),
        }),
      }
      if (
        invocation.kind !== 'direct' ||
        stored.requestDigest !== canonicalDigest(request) ||
        canonicalDigest(source) !== canonicalDigest(invocation.source)
      )
        return unavailable()
      return succeed({ principal: encoded })
    } catch {
      return unavailable()
    }
  }
  return Object.freeze({
    issuer,
    guard,
    forwarding: forwards.source,
    receiver,
    programs: programSide<P, B>(input, programs),
    forwardedResult: createForwardedResultReader(input, forwards),
    recoverBinding,
    releaseReceivedCopies: forwards.releaseReceivedCopies,
  })
}

export function createLocalOperationIdentities(): ToolOperationIdentities {
  return Object.freeze({
    newOperation: () =>
      Promise.resolve(succeed(identity(decodeToolOperationId(`op-${randomUUID()}`), 'operation'))),
  })
}
