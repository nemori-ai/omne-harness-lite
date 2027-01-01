import type { ContentBlock } from '@omne-harness/content-block'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  acceptedRelation,
  CALL_RECORD_KEY,
  canonicalDigest,
  hostKey,
  recordKey,
  type CallRecord,
  type HostRecord,
  type LedgerDomain,
  type LedgerRecord,
  type ToolLedgerStore,
  type ToolSourceGuard,
} from '@omne-harness/tool'
import {
  COMMAND_CALL_MAX_BYTES,
  decodeCommandCallText,
  decodeToolCallId,
  decodeToolOperationId,
  resolveToolInvocationRef,
  type Access,
  type ConsumerRef,
  type FixedToolRequest,
  type InterruptionCause,
  type Reply,
  type ToolCallFields,
  type ToolCallId,
  type ToolControl,
  type ToolDelivery,
  type ToolForwardIntent,
  type ToolTerminal,
} from '@omne-harness/tool-contract'
import {
  commandArguments,
  fixedRequestReference,
  judgeFixedToolRequest,
  judgeToolArguments,
  judgeToolInvokeRequest,
  needsIntent,
  toolInvokeRequestOf,
  type CallAccess,
  type ToolForwardBinding,
  type ToolForwardedResult,
  type ToolForwardLeft,
  type ToolForwardParent,
  type ToolForwardSource,
  type ToolForwardSourceOutcome,
} from '@omne-harness/tool-contract/provider'
import type { ResolveDefinition } from './definition-resolution.ts'
import type {
  LocalInvocationSource,
  LocalInvocationSourceInput,
  PrincipalJson,
} from './invocation-source.ts'
import { forwardedControl, type EndForwarded } from './forwarded-ends.ts'
import { argumentLimitsOf } from './ledger-guards.ts'
import { leavingOf, type AskerEnd, type Place } from './late-outcome-judgments.ts'
import { endOf, isOriginal, leftRecord, sealRecord, tellOutcome } from './late-outcomes.ts'
import { isReceivedCopyKey, receivedCopyKey, sourceDomain, sourceKey } from './source-identities.ts'
import { createParentChecks, type OwnerOf } from './source-parent.ts'

export { isReceivedCopyKey, receivedCopyKey, sourceDomain, sourceKey }

export const TOOL_FORWARDING_OWNER = '@omne-harness/tool-host-local/tools-forwarding'
export const FORWARDING_SOURCE = 'invocation-source'
export const forwardingConsumer = (call: string): ConsumerRef => ({
  owner: TOOL_FORWARDING_OWNER,
  work: call,
  position: 'execute',
  purpose: 'tools-target',
})
export const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null
export function isPrincipalJson(value: unknown): value is PrincipalJson {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    (Array.isArray(value)
      ? value.every(isPrincipalJson)
      : isObject(value) && Object.values(value).every(isPrincipalJson))
  )
}
function normalizeJson(value: ToolForwardIntent['arguments']): ToolForwardIntent['arguments'] {
  if (value.kind === 'object')
    return {
      kind: 'object',
      entries: [...value.entries]
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
        .map(entry => ({ key: entry.key, value: normalizeJson(entry.value) })),
    }
  if (value.kind === 'array') return { kind: 'array', items: value.items.map(normalizeJson) }
  return value
}
export const forwardingIntentDigest = (intent: ToolForwardIntent) =>
  canonicalDigest({ ...intent, arguments: normalizeJson(intent.arguments) })
const same = (a: unknown, b: unknown) => canonicalDigest(a) === canonicalDigest(b)
const SOURCE_AWAY = {
  kind: 'unavailable' as const,
  dependency: FORWARDING_SOURCE,
  diagnostic: 'The original forwarding association cannot be verified.',
}
const unavailable = () => fail(SOURCE_AWAY)
const notRegistered = () => ({ kind: 'rejected' as const, failure: SOURCE_AWAY })
const denied = () => fail({ kind: 'denied' as const, action: 'admit' })
/** Refused because it is not what the parent asked for or was given, never because it may not be asked. */
export const OTHER_TARGET = { kind: 'denied' as const, action: 'forward-other-target' }
const otherBinding = () => fail({ kind: 'denied' as const, action: 'forward-other-binding' })

export type StoredForward = Readonly<{
  raw: Readonly<Record<string, unknown>>
  call: ToolForwardBinding['call']
  admission: ToolForwardBinding['admission']
  request: FixedToolRequest
  principal: PrincipalJson
  origin: Readonly<Record<string, unknown>>
}>
export const parseForward = (host: HostRecord) => parseIssued(host, 'forwarded')

/** A source this host issued for a call another call made: forwarded by `Tools`, or one position of a program. */
export function parseIssued(
  host: HostRecord,
  origin: 'forwarded' | 'program',
): StoredForward | null {
  const { value } = host
  if (
    !isObject(value) ||
    value.kind !== 'invocation-source' ||
    !isObject(value.origin) ||
    value.origin.kind !== origin ||
    !isPrincipalJson(value.principal)
  )
    return null
  if (typeof value.call !== 'string' || typeof value.admission !== 'string') return null
  const call = decodeToolCallId(value.call),
    admission = decodeToolOperationId(value.admission)
  const request = judgeFixedToolRequest(host.request)
  if ('failure' in call || 'failure' in admission || 'failure' in request) return null
  if (
    value.fixedDigest !== canonicalDigest(fixedRequestReference(request.ok)) ||
    value.requestDigest !== canonicalDigest(toolInvokeRequestOf(request.ok)) ||
    !same(value.invocation, request.ok.invocation)
  )
    return null
  return {
    raw: value,
    call: call.ok,
    admission: admission.ok,
    request: request.ok,
    principal: value.principal,
    origin: value.origin,
  }
}
export const issuedBinding = (stored: StoredForward): ToolForwardBinding => ({
  call: stored.call,
  admission: stored.admission,
  request: stored.request,
  recovered: true,
})

type CallParts = Readonly<{
  definition: FixedToolRequest['availability']['definition']
  command: string | null
  arguments: FixedToolRequest['arguments']
}>
type TargetCall = Omit<FixedToolRequest, 'invocation'>
const partsOf = (request: TargetCall): CallParts => ({
  definition: request.availability.definition,
  command: request.command,
  arguments: request.arguments,
})
const FORWARDED_ARGUMENT_LIMITS = argumentLimitsOf(COMMAND_CALL_MAX_BYTES)
type Unread = Readonly<{ kind: 'invalid'; field: string; reason: string }>
const unread = (reason: string) => fail<Unread>({ kind: 'invalid', field: 'arguments', reason })
function parsedArguments(call: CallParts): Outcome<IntentValue, Unread> {
  const cut = commandArguments(call.definition, call.command, call.arguments)
  if ('failure' in cut) return unread(cut.failure.reason)
  const parsed = judgeToolArguments(cut.ok, FORWARDED_ARGUMENT_LIMITS)
  if ('ok' in parsed) return succeed(parsed.ok.effective)
  return unread('reason' in parsed.failure ? parsed.failure.reason : 'they are not complete')
}
export function forwardIntentOf(request: FixedToolRequest): ToolForwardIntent | null {
  return forwardIntentOfCall(partsOf(request))
}
type IntentValue = ToolForwardIntent['arguments']

const intentCommandOf = (value: IntentValue | undefined): string | null | undefined => {
  if (value === undefined || value.kind === 'null') return null
  return value.kind === 'string' ? value.value : undefined
}

const NO_ARGUMENTS: IntentValue = Object.freeze({ kind: 'object', entries: Object.freeze([]) })
const fieldOf = (args: IntentValue, key: string) =>
  args.kind === 'object' ? args.entries.find(entry => entry.key === key)?.value : undefined
function readIntent(call: CallParts): Outcome<ToolForwardIntent, Unread> {
  const args = parsedArguments(call)
  if ('failure' in args) return args
  const name = fieldOf(args.ok, 'name')
  const command = intentCommandOf(fieldOf(args.ok, 'command'))
  if (name?.kind !== 'string' || command === undefined) return unread('they name no target')
  const given = fieldOf(args.ok, 'arguments') ?? NO_ARGUMENTS
  return succeed({ name: name.value, command, arguments: normalizeJson(given) })
}
export function forwardIntentOfCall(call: CallParts): ToolForwardIntent | null {
  const read = readIntent(call)
  return 'ok' in read ? read.ok : null
}
export function statedIntentOf({
  definition,
  arguments: given,
}: Pick<CallParts, 'definition' | 'arguments'>): string | null {
  if (definition.kind === 'function') return null
  const call = decodeCommandCallText(definition, given.effective)
  return 'ok' in call ? call.ok.intent : null
}
function lineFor(parent: FixedToolRequest, { definition, command }: CallParts): string | null {
  return definition.kind === 'commands' && needsIntent(definition, command)
    ? statedIntentOf(partsOf(parent))
    : null
}
const PINNED = ['scope', 'requesterScope', 'context', 'workspace', 'resources'] as const
/** What every call a call makes takes from it as it is; the pinned directory too, absent or not. */
export const pinnedOf = (request: ToolCallFields): readonly unknown[] => [
  ...PINNED.map(key => request[key]),
  request.directory ?? null,
]
const ceilingsOf = (request: ToolCallFields) => [
  ...pinnedOf(request),
  request.limits.concurrency,
  request.limits.scopeBudget,
]
function waitsWithin(
  parent: ToolCallFields,
  target: TargetCall,
  given: ToolForwardIntent['arguments'],
): boolean {
  const flag = fieldOf(given, 'run_in_background')
  const isAsked =
    target.mode === parent.mode ||
    (flag?.kind === 'boolean' && flag.value) ||
    acceptedRelation({ ...target, mode: 'foreground' }) === target.mode
  const isBounded = (['foregroundMs', 'backgroundAfterMs'] as const).every(
    limit => parent.limits[limit] === null || target.limits[limit] === parent.limits[limit],
  )
  return isAsked && isBounded
}

function targetFault(
  parent: FixedToolRequest,
  intent: ToolForwardIntent,
  target: TargetCall,
): Unread | typeof OTHER_TARGET | null {
  const called = partsOf(target)
  if (
    intent.name === 'Tools' ||
    called.definition.name !== intent.name ||
    called.command !== intent.command
  )
    return OTHER_TARGET
  const given = parsedArguments(called)
  if ('failure' in given) return given.failure
  const isAsAsked =
    same(normalizeJson(given.ok), normalizeJson(intent.arguments)) &&
    statedIntentOf(called) === lineFor(parent, called) &&
    target.batchDecision === null &&
    same(ceilingsOf(parent), ceilingsOf(target)) &&
    waitsWithin(parent, target, given.ok)
  return isAsAsked ? null : OTHER_TARGET
}

const sameRequest = (left: FixedToolRequest, right: FixedToolRequest) =>
  same(fixedRequestReference(left), fixedRequestReference(right))

export function forwardCommitted(
  commit: Awaited<ReturnType<ToolLedgerStore['commit']>>,
  ids: Pick<ToolForwardBinding, 'call' | 'admission'>,
  request: FixedToolRequest,
): ToolForwardSourceOutcome | null {
  if (commit.kind === 'committed') return { kind: 'bound', ...ids, request, recovered: false }
  if (commit.kind === 'unknown') return { kind: 'issuance-unknown', ...ids }
  if (commit.kind === 'unavailable')
    return {
      kind: 'rejected',
      failure: {
        kind: 'unavailable',
        dependency: FORWARDING_SOURCE,
        diagnostic: commit.diagnostic,
      },
    }
  if (commit.kind === 'rejected')
    return {
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'storage', reason: commit.reason },
    }
  return null
}

export const isSeal = (row: LedgerRecord): boolean =>
  row.kind === 'host' && isObject(row.host.value) && row.host.value.kind === 'forwarding-sealed'

export async function readIssued(
  store: ToolLedgerStore,
  tenant: LedgerDomain['tenant'],
  consumer: ConsumerRef,
  origin: 'forwarded' | 'program',
) {
  const read = await store.readRecord(sourceDomain(tenant, consumer), hostKey(sourceKey(consumer)))
  if (read.kind !== 'complete') return unavailable()
  const row = read.record
  if (row === null || isSeal(row)) return succeed({ read, stored: null, sealed: row !== null })
  const stored = row.kind === 'host' ? parseIssued(row.host, origin) : null
  return stored === null ? unavailable() : succeed({ read, stored, sealed: false })
}

async function isReceived<P>(
  store: ToolLedgerStore,
  { tenant, consumer, reference, result }: ToolForwardedResult<P>,
): Promise<boolean> {
  const key = canonicalDigest({ kind: 'result', producer: 'tool', reference, result })
  const record = hostKey(receivedCopyKey(consumer, key))
  const read = await store.readRecord(sourceDomain(tenant, consumer), record).catch(() => null)
  return read?.kind === 'complete' && read.record !== null
}

const outcomeIn = (consumer: ConsumerRef) => (row: LedgerRecord) => {
  if (row.kind !== 'host' || !isReceivedCopyKey(consumer, row.host.key)) return []
  const { value } = row.host
  if (!isObject(value) || !isObject(value.payload)) return []
  const payload = value.payload as unknown as ToolDelivery<ContentBlock>
  return isOriginal(payload) ? [payload] : []
}

function placeOf(consumer: ConsumerRef, records: readonly LedgerRecord[]): Place {
  const row = records.find(
    record => record.kind === 'host' && record.host.key === sourceKey(consumer),
  )
  if (row === undefined) return 'open'
  return isSeal(row) ? 'sealed' : 'taken'
}

type Asker = Pick<ToolForwardParent<unknown>, 'tenant' | 'call'>
type Leaving =
  | Readonly<{ kind: 'left' | 'sealed' | 'untold' | 'unavailable' }>
  | Readonly<{ kind: 'saved'; delivery: Extract<ToolDelivery<ContentBlock>, { kind: 'result' }> }>

/** Decides the place of an asker that waits no more; with nobody to tell, a place that is taken is left as it is. */
async function leavingAt<P>(
  input: LocalInvocationSourceInput<P>,
  { tenant, call }: Asker,
  end: AskerEnd,
): Promise<Leaving> {
  const { store, commitAttempts } = input
  const consumer = forwardingConsumer(call)
  const domain = sourceDomain(tenant, consumer)
  const mark = leftRecord(consumer, end)
  for (let attempt = 0; attempt < commitAttempts; attempt++) {
    const read = await store.read(domain)
    if (read.kind !== 'complete') return { kind: 'unavailable' }
    const [delivery] = read.records.flatMap(outcomeIn(consumer))
    const marked = read.records.some(row => recordKey(row) === recordKey(mark))
    const place = placeOf(consumer, read.records)
    const leaving = leavingOf({ place, saved: delivery !== undefined, marked })
    if (leaving === 'sealed') return { kind: 'sealed' }
    if (leaving !== 'seal' && input.outcomes?.() === undefined) return { kind: 'untold' }
    if (delivery !== undefined && leaving === 'bring-it-back') return { kind: 'saved', delivery }
    if (leaving === 'left') return { kind: 'left' }
    const committed = await store.commit({
      domain,
      expected: read.revision,
      revision: nextSourceRevision(read.revision),
      writes: [{ kind: 'put', record: leaving === 'seal' ? sealRecord(consumer) : mark }],
    })
    if (committed.kind === 'committed') return { kind: leaving === 'seal' ? 'sealed' : 'left' }
    if (committed.kind === 'unavailable' || committed.kind === 'rejected') break
  }
  return { kind: 'unavailable' }
}

const LEFT: Readonly<Record<Leaving['kind'], ToolForwardLeft>> = {
  left: 'told',
  saved: 'received',
  sealed: 'not-executed',
  untold: 'untold',
  unavailable: 'untold',
}

const wasCutOff = (terminal: ToolTerminal | undefined): boolean =>
  terminal?.kind === 'interrupted' ||
  (terminal?.kind === 'failed' && terminal.cause === 'runtime-lost')

type HeardHere = 'decided' | 'undecided' | 'nothing'
type LastStep<P> = CallAccess<P> &
  Readonly<{ terminal?: ToolTerminal; heard: HeardHere; endForwarded: EndForwarded<P> | undefined }>

async function controlOf(
  store: ToolLedgerStore,
  { tenant, call }: Asker,
  cause: Extract<InterruptionCause, { kind: 'control' }>,
): Promise<ToolControl | null> {
  const read = await store.readRecord({ kind: 'call', tenant, call }, CALL_RECORD_KEY)
  if (read.kind !== 'complete') return null
  const controls = read.record?.kind === 'call' ? read.record.call.state.controls : []
  const asked = controls.find(({ operation }) => operation === cause.operation)
  if (asked !== undefined) return asked.intent
  return cause.withdrawn
    ? { kind: 'withdraw', reach: 'foreground-and-unadmitted' }
    : { kind: 'stop' }
}

async function endedWithParent<P>(
  store: ToolLedgerStore,
  { principal, tenant, call, terminal, endForwarded }: LastStep<P>,
  target: StoredForward,
): Promise<boolean> {
  if (terminal?.kind !== 'interrupted' || terminal.cause.kind !== 'control') return true
  if (endForwarded === undefined) return true
  const intent = await controlOf(store, { tenant, call }, terminal.cause)
  if (intent === null) return false
  const operation = forwardedControl(call, terminal.cause.operation)
  return endForwarded({ principal, tenant, target, operation, intent })
}

async function brokeOff<P>(
  input: LocalInvocationSourceInput<P>,
  asker: LastStep<P>,
): Promise<'released' | 'unavailable'> {
  const { tenant, terminal, heard } = asker
  if (terminal === undefined) return 'released'
  const end = endOf(terminal)
  // A completed answer leaves its place open only when it was not sure, so what is not known is asked of the place.
  const isUnheard = heard === 'nothing' && end === 'answered'
  const isUndecided = heard === 'undecided' || isUnheard
  if (end === 'answered' && !isUndecided) return 'released'
  const found = await readIssued(input.store, tenant, forwardingConsumer(asker.call), 'forwarded')
  if ('failure' in found) return 'unavailable'
  const { stored, sealed } = found.ok
  if (sealed || (stored === null && !isUndecided && !wasCutOff(terminal))) return 'released'
  const leaving = await leavingAt(input, asker, end)
  if (leaving.kind === 'sealed') return 'released'
  if (stored === null || leaving.kind === 'unavailable') return 'unavailable'
  if (leaving.kind !== 'saved')
    return (await endedWithParent(input.store, asker, stored)) ? 'released' : 'unavailable'
  if (isUnheard) return 'released'
  const tell = input.outcomes?.()
  if (tell === undefined) return 'unavailable'
  const principal = input.principalCodec.decode(stored.principal)
  if ('failure' in principal) return 'unavailable'
  const outcome = { delivery: leaving.delivery, stored, asker: end }
  const told = await tellOutcome(input.store, tell, { principal: principal.ok, tenant }, outcome)
  return told ? 'released' : 'unavailable'
}

type Alone = 'stands' | 'not-alone' | 'denied' | 'unknown'

// Tool may delete a parent's records before its forwarded child's: the binding stored when it forwarded then stands.
async function aloneOf<P>(
  input: LocalInvocationSourceInput<P>,
  access: Access<P>,
  stored: StoredForward,
): Promise<Alone> {
  const decoded = input.principalCodec.decode(stored.principal)
  if ('failure' in decoded || typeof stored.origin.parent !== 'string') return 'unknown'
  const subject = await input.authority.samePrincipal({
    current: access.principal,
    original: decoded.ok,
  })
  if (subject.kind === 'denied') return 'denied'
  const id = decodeToolCallId(stored.origin.parent)
  if (subject.kind !== 'allowed' || 'failure' in id) return 'unknown'
  const read = await input.store.read({ kind: 'call', tenant: access.tenant, call: id.ok })
  if (read.kind !== 'complete') return 'unknown'
  return read.records.some(row => row.kind === 'call') ? 'not-alone' : 'stands'
}

const standsAlone = async <P>(
  input: LocalInvocationSourceInput<P>,
  access: Access<P>,
  stored: StoredForward,
): Promise<boolean> => (await aloneOf(input, access, stored)) === 'stands'

type Lookup<P> = ToolForwardSource<P>['lookup']

function standingLookup<P>(
  input: LocalInvocationSourceInput<P>,
  lookup: Lookup<P>,
  storedOf: (access: Access<P>, consumer: ConsumerRef) => ReturnType<typeof readIssued>,
): Lookup<P> {
  return async access => {
    const found = await lookup(access)
    if ('ok' in found || found.failure.kind !== 'denied') return found
    const ref = resolveToolInvocationRef(access.reference, access.tenant)
    if ('failure' in ref) return found
    const read = await storedOf(access, forwardingConsumer(ref.ok.call))
    if ('failure' in read) return unavailable()
    const { stored } = read.ok
    if (stored === null || stored.origin.admission !== ref.ok.admission) return found
    const alone = await aloneOf(input, access, stored)
    if (alone === 'stands')
      return succeed({ kind: 'bound' as const, binding: issuedBinding(stored) })
    return alone === 'unknown' ? unavailable() : found
  }
}

type Recover<P> = (
  access: Access<P> & Pick<ToolForwardBinding, 'call' | 'admission' | 'request'>,
) => Reply<{ principal: PrincipalJson }>

function standingAlone<P>(
  input: LocalInvocationSourceInput<P>,
  recover: Recover<P>,
  storedOf: (access: Access<P>, consumer: ConsumerRef) => ReturnType<typeof readIssued>,
): Recover<P> {
  return async access => {
    const recovered = await recover(access)
    if ('ok' in recovered || recovered.failure.kind === 'denied') return recovered
    const found = await storedOf(access, access.request.consumer)
    const stored = 'ok' in found ? found.ok.stored : null
    return stored !== null && (await standsAlone(input, access, stored))
      ? succeed({ principal: stored.principal })
      : recovered
  }
}

function forwardedOwnerOf<P>(
  input: LocalInvocationSourceInput<P>,
  storedOf: (access: Access<P>, consumer: ConsumerRef) => ReturnType<typeof readIssued>,
  verifyStored: (access: Access<P>, stored: StoredForward) => Reply<CallRecord>,
): OwnerOf<P> {
  return async access => {
    const { consumer } = access.request
    if (consumer.owner !== TOOL_FORWARDING_OWNER) return succeed({ kind: 'waits', consumer })
    const found = await storedOf(access, consumer)
    if ('failure' in found) return found
    const { stored } = found.ok
    if (
      stored === null ||
      stored.call !== access.call ||
      !sameRequest(stored.request, access.request)
    )
      return denied()
    const carrier = await verifyStored(access, stored)
    if ('ok' in carrier)
      return succeed(
        carrier.ok.state.phase === 'settled'
          ? { kind: 'ended' }
          : { kind: 'waits', consumer: carrier.ok.request.consumer },
      )
    const isAlone = carrier.failure.kind !== 'denied' && (await standsAlone(input, access, stored))
    return isAlone ? succeed({ kind: 'ended' }) : carrier
  }
}

function forwardingOf<P>(
  input: LocalInvocationSourceInput<P>,
  directGuard: ToolSourceGuard<P>,
  identitiesOf: (
    tenant: LedgerDomain['tenant'],
    consumer: ConsumerRef,
  ) => Pick<ToolForwardBinding, 'call' | 'admission'>,
  resolveDefinition: ResolveDefinition<P>,
) {
  const { readParent, checkParent: checkStarted } = createParentChecks(input, directGuard)
  const checkParent = (parent: ToolForwardParent<P>) =>
    checkStarted(parent, input.forwarding, row => row.request.command === 'execute')
  const verifyStored = async (access: Access<P>, stored: StoredForward): Reply<CallRecord> => {
    const decoded = input.principalCodec.decode(stored.principal)
    if ('failure' in decoded) return unavailable()
    const subject = await input.authority.samePrincipal({
      current: access.principal,
      original: decoded.ok,
    })
    if (subject.kind === 'denied') return denied()
    if (subject.kind !== 'allowed') return unavailable()
    if (typeof stored.origin.parent !== 'string') return unavailable()
    const id = decodeToolCallId(stored.origin.parent)
    if ('failure' in id) return unavailable()
    const read = await readParent({ ...access, call: id.ok })
    if ('failure' in read || read.ok.start === null) return unavailable()
    const parent = read.ok
    if (parent.start?.kind !== 'start') return unavailable()
    const checked = await checkParent({
      ...access,
      call: parent.call,
      start: parent.start,
      request: parent.request,
    })
    if ('failure' in checked) return checked
    const intent = forwardIntentOf(parent.request)
    const origin = stored.origin
    const { invocation, ...target } = stored.request
    const expected = identitiesOf(access.tenant, forwardingConsumer(parent.call))
    if (
      intent === null ||
      origin.slot !== 'execute' ||
      origin.admission !== parent.admission ||
      origin.requestDigest !== canonicalDigest(fixedRequestReference(parent.request)) ||
      !same(origin.start, parent.start) ||
      !same(origin.intent, intent) ||
      origin.intentDigest !== canonicalDigest(intent) ||
      !same(invocation, parent.request.invocation) ||
      !same(stored.request.consumer, forwardingConsumer(parent.call)) ||
      !same(expected, { call: stored.call, admission: stored.admission }) ||
      targetFault(parent.request, intent, target) !== null
    )
      return otherBinding()
    return succeed(parent)
  }
  const storedOf = (access: Access<P>, consumer: ConsumerRef) =>
    readIssued(input.store, access.tenant, consumer, 'forwarded')
  const recoverBinding = async (
    access: Access<P> & Pick<ToolForwardBinding, 'call' | 'admission' | 'request'>,
  ): Reply<{ principal: PrincipalJson }> => {
    const found = await storedOf(access, access.request.consumer)
    if ('failure' in found) return found
    const stored = found.ok.stored
    if (
      stored === null ||
      stored.call !== access.call ||
      stored.admission !== access.admission ||
      !sameRequest(stored.request, access.request)
    )
      return denied()
    const checked = await verifyStored(access, stored)
    return 'failure' in checked ? checked : succeed({ principal: stored.principal })
  }
  const source: ToolForwardSource<P> = {
    async resolve(given) {
      try {
        const fixed = judgeFixedToolRequest(given.request)
        if ('failure' in fixed)
          return { kind: 'rejected', failure: { kind: 'invalid', ...fixed.failure } }
        const intentSnapshot = structuredClone(given.intent)
        const judged = judgeToolInvokeRequest({
          ...given.target,
          consumer: forwardingConsumer(given.call),
        })
        const parent = { ...given, request: fixed.ok, start: structuredClone(given.start) }
        const checked = await checkParent(parent)
        if ('failure' in checked)
          return checked.failure.kind === 'commit-unknown'
            ? { kind: 'association-unknown' }
            : { kind: 'rejected', failure: checked.failure }
        const asked = readIntent(partsOf(parent.request))
        if ('failure' in asked) return { kind: 'rejected', failure: asked.failure }
        const intent = asked.ok
        const consumer = forwardingConsumer(parent.call)
        const ids = identitiesOf(parent.tenant, consumer)
        for (let attempt = 0; attempt < input.commitAttempts; attempt++) {
          const found = await storedOf(parent, consumer)
          if ('failure' in found) return notRegistered()
          if (found.ok.sealed) return { kind: 'not-executed' }
          const known = found.ok.stored
          if (known !== null) {
            const current = await verifyStored(parent, known)
            if ('failure' in current)
              return current.failure.kind === 'commit-unknown'
                ? { kind: 'association-unknown' }
                : { kind: 'rejected', failure: current.failure }
            if (
              forwardingIntentDigest(intent) !== forwardingIntentDigest(intentSnapshot) ||
              !same(known.origin.start, parent.start)
            )
              return { kind: 'rejected', failure: { kind: 'conflict', operation: known.admission } }
            return { kind: 'bound', ...issuedBinding(known) }
          }
          if (forwardingIntentDigest(intent) !== forwardingIntentDigest(intentSnapshot))
            return { kind: 'rejected', failure: OTHER_TARGET }
          if ('failure' in judged)
            return { kind: 'rejected', failure: { kind: 'invalid', ...judged.failure } }
          const availability = await resolveDefinition(parent, judged.ok.availability)
          if ('failure' in availability) return { kind: 'rejected', failure: availability.failure }
          const target = { ...judged.ok, availability: availability.ok }
          const fault = targetFault(parent.request, intent, target)
          if (fault !== null) return { kind: 'rejected', failure: fault }
          const request = { ...target, invocation: parent.request.invocation }
          const value = {
            kind: 'invocation-source',
            ...ids,
            requestDigest: canonicalDigest(judged.ok),
            fixedDigest: canonicalDigest(fixedRequestReference(request)),
            invocation: request.invocation,
            principal: input.principalCodec.encode(parent.principal),
            origin: {
              kind: 'forwarded',
              parent: parent.call,
              admission: checked.ok.admission,
              start: parent.start,
              requestDigest: canonicalDigest(fixedRequestReference(parent.request)),
              slot: 'execute',
              intent,
              intentDigest: canonicalDigest(intent),
            },
          }
          const { read } = found.ok
          const revision = nextSourceRevision(read.revision)
          let commit
          try {
            commit = await input.store.commit({
              domain: sourceDomain(parent.tenant, consumer),
              expected: read.revision,
              revision,
              writes: [
                {
                  kind: 'put',
                  record: { kind: 'host', host: { key: sourceKey(consumer), value, request } },
                },
              ],
            })
          } catch {
            return { kind: 'issuance-unknown', ...ids }
          }
          const outcome = forwardCommitted(commit, ids, request)
          if (outcome !== null) return outcome
        }
        return notRegistered()
      } catch {
        return notRegistered()
      }
    },
    async lookup(access) {
      try {
        const ref = resolveToolInvocationRef(access.reference, access.tenant)
        if ('failure' in ref) return denied()
        const parent = await readParent({ ...access, call: ref.ok.call })
        if ('failure' in parent) return parent
        if (parent.ok.admission !== ref.ok.admission) return denied()
        const found = await storedOf(access, forwardingConsumer(parent.ok.call))
        if ('failure' in found) return found
        if (found.ok.stored === null) {
          const { call, request, start } = parent.ok
          if (start?.kind !== 'start') return denied()
          const checked = await checkParent({ ...access, call, request, start })
          if ('failure' in checked) return checked
          if (found.ok.sealed) return succeed({ kind: 'not-executed' })
          return succeed({ kind: 'unresolved', ended: checked.ok.state.phase === 'settled' })
        }
        const checked = await verifyStored(access, found.ok.stored)
        return 'failure' in checked
          ? checked
          : succeed({ kind: 'bound', binding: issuedBinding(found.ok.stored) })
      } catch {
        return unavailable()
      }
    },
    received: given => isReceived(input.store, given),
  }
  const releaseReceivedCopies = async (
    given: Readonly<{
      tenant: LedgerDomain['tenant']
      call: ToolCallId
      request: FixedToolRequest
    }>,
  ): Promise<'released' | 'unavailable'> => {
    if (input.forwarding === undefined || !input.forwarding.isParent(given.request))
      return 'released'
    const consumer = forwardingConsumer(given.call)
    const domain = sourceDomain(given.tenant, consumer)
    for (let attempt = 0; attempt < input.commitAttempts; attempt++) {
      const read = await input.store.read(domain)
      if (read.kind !== 'complete') return 'unavailable'
      const copies = read.records.filter(
        row => row.kind === 'host' && isReceivedCopyKey(consumer, row.host.key),
      )
      if (copies.length === 0) return 'released'
      let committed
      try {
        committed = await input.store.commit({
          domain,
          expected: read.revision,
          revision: nextSourceRevision(read.revision),
          writes: copies.map(row => ({ kind: 'delete' as const, key: recordKey(row) })),
        })
      } catch {
        return 'unavailable'
      }
      if (committed.kind === 'committed') return 'released'
      if (committed.kind === 'unavailable') return 'unavailable'
    }
    return 'unavailable'
  }
  return { source, recoverBinding, verifyStored, storedOf, releaseReceivedCopies }
}

import { decodeToolRevision } from '@omne-harness/tool-contract/provider'
export function nextSourceRevision(revision: string) {
  const parsed = decodeToolRevision((BigInt(revision) + 1n).toString())
  if ('failure' in parsed) throw new Error('Invalid invocation source revision')
  return parsed.ok
}

// What a parent received for its target it may release only once it brought the result back. The marks live in this process.
export function createInvocationForwarding<P>(...args: Parameters<typeof forwardingOf<P>>): Omit<
  ReturnType<typeof forwardingOf<P>>,
  'releaseReceivedCopies'
> &
  Readonly<{
    standing: (access: Access<P>, stored: StoredForward) => Promise<boolean>
    ownerOf: OwnerOf<P>
    releaseReceivedCopies: LocalInvocationSource<P>['releaseReceivedCopies']
  }> {
  const forwards = forwardingOf(...args)
  const presented = new Set<string>()
  const undecided = new Set<string>()
  const asked = new Set<string>()
  const keyOf = (parent: Readonly<{ tenant: unknown; call: ToolCallId }>) =>
    JSON.stringify([parent.tenant, parent.call])
  const heardOf = (key: string): HeardHere => {
    if (undecided.has(key)) return 'undecided'
    return asked.has(key) ? 'decided' : 'nothing'
  }
  return {
    ...forwards,
    standing: (access, stored) => standsAlone(args[0], access, stored),
    ownerOf: forwardedOwnerOf(args[0], forwards.storedOf, forwards.verifyStored),
    recoverBinding: standingAlone(args[0], forwards.recoverBinding, forwards.storedOf),
    source: {
      ...forwards.source,
      async resolve(given) {
        const key = keyOf(given)
        asked.add(key)
        const bound = await forwards.source.resolve(given)
        if (bound.kind === 'rejected' || bound.kind === 'not-executed') asked.delete(key)
        return bound
      },
      lookup: standingLookup(args[0], forwards.source.lookup, forwards.storedOf),
      presented: parent => void presented.add(keyOf(parent)),
      leave: parent =>
        leavingAt(args[0], parent, 'answered').then(
          ({ kind }) => LEFT[kind],
          () => 'untold',
        ),
      undecided: parent => void undecided.add(keyOf(parent)),
    },
    async releaseReceivedCopies(given, endForwarded) {
      const key = keyOf(given)
      const { request } = given
      const isAsker =
        args[0].forwarding?.isParent(request) === true && request.command === 'execute'
      if (isAsker && !presented.has(key)) {
        const asker = { ...given, heard: heardOf(key), endForwarded }
        const left = await brokeOff(args[0], asker).catch(() => 'unavailable' as const)
        if (left === 'released') {
          undecided.delete(key)
          asked.delete(key)
        }
        return left
      }
      if (!presented.has(key)) return 'released'
      const released = await forwards.releaseReceivedCopies(given)
      if (released === 'released') {
        presented.delete(key)
        asked.delete(key)
      }
      return released
    },
  }
}
