import type { AgentExecutionId, DurableEvidence } from '@omne-harness/agent-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { resolveModelInvocationRef } from '@omne-harness/model-contract'
import { decodeFixedRequestRecord } from '@omne-harness/request-context-contract'
import type { Outcome } from '@omne-harness/operation-result'
import type { SessionId, WorkSnapshot } from '@omne-harness/session-contract'
import type { SessionRequestChoice } from '@omne-harness/session-cordis-contract'
import {
  SESSION_FORK_CALL_HANDLER,
  decodeSessionForkCall,
  EXECUTION_RECORD_HANDLERS,
  decodeExecutionRecordItems,
  decodeExecutionRequestChoices,
  decodeExecutionRequestKeys,
  decodeExecutionSessionAdoption,
  type SessionForkCall,
} from '@omne-harness/session-storage-sql/participants'
import type { JsonValue } from '@omne-harness/sql-contract'
import { viewOfItems, type ExecutionView, type RequestView } from '../journal/index.ts'
import { SESSION_FORM } from './adoption-rows.ts'
import { blobRowDigest } from './journal-batch.ts'
import { readBlob, type Reader, type Scope } from './journal-read.ts'
import { contextEpochOf, epochBegins } from './history-epoch.ts'
import { keep } from '../testing/canonical.ts'

type AdoptedPart = Readonly<{
  order: string
  execution: string
  reference: string
  fixed: DurableEvidence
  coverage: DurableEvidence | null
  schema: RequestView['schema']
  record: JsonValue
}>

export type Unread = Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type AdoptedRead = Readonly<{ kind: 'value'; value: AdoptedPart | null }> | Unread
/** A forked session asked for the request it continues: the one adopted for the call that wrote the reply at its point. */
export type Forked = Readonly<{ kind: 'forked' }> & SessionForkCall
export type ForkPoint = Pick<SessionForkCall, 'epoch' | 'previous'> & Readonly<{ reply: string }>
export type ForkPlace = Pick<SessionForkCall, 'epoch' | 'upper'>

export type ChoicesRead =
  | Readonly<{ kind: 'value'; value: readonly SessionRequestChoice[] | null }>
  | Unread

const unread = (diagnostic: string): Unread => ({ kind: 'unavailable', diagnostic })

/** The latest request adopted in the session, the one for the call a reference names, or the one for a call. */
export type AdoptedScope = Readonly<{
  tenant: TenantId
  session: SessionId
  reference?: string | undefined
  call?: string | undefined
  point?: ForkPoint | undefined
  fork?: ForkPlace | undefined
  inherited?: true | undefined
}>

const namesCall = (tenant: TenantId, call: string) => (reference: string) => {
  const parts = resolveModelInvocationRef(reference, tenant)
  return 'ok' in parts && parts.ok.call === call
}

/** The request adopted last in the session, or the one adopted for the named model call. */
function adoptedIn(
  executions: Iterable<ExecutionView>,
  reference: string | undefined,
  names?: (reference: string) => boolean,
): Readonly<{ execution: string; request: RequestView }> | null {
  let latest: Readonly<{ execution: string; request: RequestView }> | null = null
  for (const execution of executions) {
    const request =
      names !== undefined
        ? (execution.requests.findLast(
            each => each.voided === null && names(String(each.reference)),
          ) ?? null)
        : reference === undefined
          ? execution.adopted
          : (execution.requests.findLast(each => each.reference === reference) ?? null)
    if (request !== null && (latest === null || request.pub > latest.request.pub))
      latest = { execution: execution.execution, request }
  }
  return latest
}

const isRecord = (value: JsonValue | undefined): value is { readonly [key: string]: JsonValue } =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function parsed(payload: string): Readonly<{ record: JsonValue }> | Unread {
  try {
    return { record: JSON.parse(payload) as JsonValue }
  } catch (error) {
    return unread(`the record block does not decode: ${String(error)}`)
  }
}

const lastParsed = new WeakMap<
  Map<string, string>,
  Readonly<{ digest: string; body: Readonly<{ record: JsonValue }> }>
>()

function recordOf(
  blobs: Map<string, string>,
  digest: string,
  payload: string,
): Readonly<{ record: JsonValue }> | Unread {
  const known = lastParsed.get(blobs)
  if (known?.digest === digest) return known.body
  const body = parsed(payload)
  if ('kind' in body) return body
  lastParsed.set(blobs, { digest, body: keep(body) })
  return body
}

async function kept(read: Reader, scope: Scope): Promise<AdoptedPart | null | Unread> {
  const output = await read(EXECUTION_RECORD_HANDLERS.sessionAdoption, scope)
  if (output.kind === 'unread') return unread(`the kept adoption is not readable: ${output.reason}`)
  const decoded = decodeExecutionSessionAdoption(output.output)
  if (decoded === null) return unread('the kept adoption does not decode')
  if (decoded.value === null) return null
  const { reference, pub, execution, payload, adoption } = decoded.value
  const { fixed, coverage, schema } = adoption
  if (!isRecord(fixed) || !isRecord(schema) || !(coverage === null || isRecord(coverage)))
    return unread('the kept adoption does not decode')
  const body = parsed(payload)
  if ('kind' in body) return body
  return {
    order: pub,
    execution,
    reference,
    fixed: fixed as DurableEvidence,
    coverage: coverage as DurableEvidence | null,
    schema: schema as RequestView['schema'],
    record: body.record,
  }
}

async function live(
  read: Reader,
  scope: Scope,
  blobs: Map<string, string>,
  latest: Readonly<{ execution: string; request: RequestView }>,
): Promise<AdoptedRead> {
  const digest = blobRowDigest(latest.request.record.digest)
  let payload = blobs.get(digest)
  if (payload === undefined) {
    const found = await readBlob(read, scope.tenant, latest.execution, digest)
    if (typeof found !== 'string') return unread(`the record block ${digest} is not readable`)
    blobs.set(digest, found)
    payload = found
  }
  const body = recordOf(blobs, digest, payload)
  if ('kind' in body) return body
  return {
    kind: 'value',
    value: {
      order: String(latest.request.pub),
      execution: latest.execution,
      reference: String(latest.request.reference),
      fixed: latest.request.fixed,
      coverage: latest.request.coverage,
      schema: latest.request.schema,
      record: body.record,
    },
  }
}

/** Without a reference, the adoption the session kept from a settled execution wins when later. */
type Found = Readonly<{ execution: string; request: RequestView }>

/** The request a call was adopted for that has left the open view, while its execution is unsettled. */
async function storedFor(
  read: Reader,
  scope: Scope,
  call: string,
  names: (reference: string) => boolean,
): Promise<Found | null | Unread> {
  const output = await read(EXECUTION_RECORD_HANDLERS.requestKeys, { ...scope, call })
  if (output.kind === 'unread') return unread(`the request keys are not readable: ${output.reason}`)
  const key = decodeExecutionRequestKeys(output.output)?.find(each => names(each.item))
  if (key === undefined) return null
  const keys = [{ family: 'request', item: key.item }]
  const items = await read(EXECUTION_RECORD_HANDLERS.items, {
    ...scope,
    execution: key.execution,
    keys,
  })
  if (items.kind === 'unread') return unread(`the request is not readable: ${items.reason}`)
  const found = decodeExecutionRecordItems(items.output)
  if (found?.kind !== 'items') return null
  const request = viewOfItems(key.execution as AgentExecutionId, found.items).requests.at(-1)
  return request === undefined || request.voided !== null
    ? null
    : { execution: key.execution, request }
}

async function storedRequests(read: Reader, scope: Scope): Promise<readonly Found[] | Unread> {
  const output = await read(EXECUTION_RECORD_HANDLERS.requestKeys, { ...scope, call: null })
  if (output.kind === 'unread') return unread(`the request keys are not readable: ${output.reason}`)
  const found: Found[] = []
  for (const key of decodeExecutionRequestKeys(output.output) ?? []) {
    const keys = [{ family: 'request', item: key.item }]
    const items = await read(EXECUTION_RECORD_HANDLERS.items, {
      ...scope,
      execution: key.execution,
      keys,
    })
    if (items.kind === 'unread') return unread(`the request is not readable: ${items.reason}`)
    const decoded = decodeExecutionRecordItems(items.output)
    const request =
      decoded?.kind === 'items'
        ? viewOfItems(key.execution as AgentExecutionId, decoded.items).requests.at(-1)
        : undefined
    if (request !== undefined && request.voided === null)
      found.push({ execution: key.execution, request })
  }
  return found
}

function boundedBy(point: ForkPoint, part: AdoptedPart): boolean {
  const decoded = decodeFixedRequestRecord(part.record)
  if ('failure' in decoded) return false
  const { epoch, upper } = decoded.ok.coverage.history
  const boundary = upper.kind === 'empty' ? 0n : BigInt(upper.seq) + 1n
  const previous = point.previous === null ? 0n : BigInt(point.previous)
  return (
    epoch === contextEpochOf(point.epoch) && previous <= boundary && boundary < BigInt(point.reply)
  )
}

/** The request of the call that wrote the reply at a fork point: the newest one whose boundary comes right before it. */
async function adoptedAt(
  input: Readonly<{ executions: Iterable<ExecutionView>; read: Reader; scope: Scope }> &
    Readonly<{ blobs: Map<string, string> }>,
  point: ForkPoint,
): Promise<AdoptedRead> {
  const stored = await storedRequests(input.read, input.scope)
  if ('kind' in stored) return stored
  const open = [...input.executions].flatMap(execution =>
    execution.requests
      .filter(request => request.voided === null)
      .map(request => ({ execution: execution.execution, request })),
  )
  const parts: AdoptedPart[] = []
  for (const found of [...open, ...stored]) {
    const read = await live(input.read, input.scope, input.blobs, found)
    if (read.kind !== 'value') return read
    if (read.value !== null) parts.push(read.value)
  }
  const retained = await kept(input.read, input.scope)
  if (retained !== null && 'kind' in retained) return retained
  if (retained !== null) parts.push(retained)
  const value = parts
    .filter(part => boundedBy(point, part))
    .reduce<AdoptedPart | null>(
      (newest, part) =>
        newest === null || BigInt(part.order) > BigInt(newest.order) ? part : newest,
      null,
    )
  return { kind: 'value', value }
}

async function forkedFrom(
  read: Reader,
  scope: Scope,
  at?: ForkPlace,
): Promise<AdoptedRead | Forked> {
  const output = await read(
    SESSION_FORK_CALL_HANDLER,
    at === undefined ? { ...scope } : { ...scope, at },
  )
  if (output.kind === 'unread') return unread(`the fork is not readable: ${output.reason}`)
  const fork = decodeSessionForkCall(output.output)
  if (fork === 'malformed') return unread('the fork does not decode')
  return fork === null ? { kind: 'value', value: null } : { kind: 'forked', ...fork }
}

async function adoptedAtFork(
  input: Parameters<typeof readAdoptedIn>[0],
  fork: ForkPlace,
): Promise<AdoptedRead | Forked> {
  const at = await forkedFrom(input.session, input.scope, fork)
  if (at.kind !== 'forked') return at
  if (at.reply === null) return { kind: 'value', value: null }
  const { tenant, session } = input.by
  const by =
    at.call === null
      ? { tenant, session, point: { epoch: at.epoch, reply: at.reply, previous: at.previous } }
      : { tenant, session, call: at.call }
  return readAdoptedIn({ ...input, by })
}

export async function readAdoptedIn(
  input: Readonly<{
    executions: Iterable<ExecutionView>
    by: AdoptedScope
    read: Reader
    session: Reader
    scope: Scope
    blobs: Map<string, string>
  }>,
): Promise<AdoptedRead | Forked> {
  if (input.by.inherited === true) return forkedFrom(input.session, input.scope)
  if (input.by.fork !== undefined) return adoptedAtFork(input, input.by.fork)
  if (input.by.point !== undefined && input.by.call === undefined)
    return adoptedAt(input, input.by.point)
  const { reference, call, tenant } = input.by
  const names = call === undefined ? undefined : namesCall(tenant, call)
  const inView = adoptedIn(input.executions, reference, names)
  const latest =
    inView === null && names !== undefined && call !== undefined
      ? await storedFor(input.read, input.scope, call, names)
      : inView
  if (latest !== null && 'kind' in latest) return latest
  if (reference !== undefined || (names !== undefined && latest !== null))
    return latest === null
      ? { kind: 'value', value: null }
      : live(input.read, input.scope, input.blobs, latest)
  const retained = await kept(input.read, input.scope)
  if (retained !== null && 'kind' in retained) return retained
  if (names !== undefined)
    return {
      kind: 'value',
      value: retained !== null && names(retained.reference) ? retained : null,
    }
  if (
    latest === null ||
    (retained !== null && BigInt(retained.order) >= BigInt(latest.request.pub))
  )
    return { kind: 'value', value: retained }
  return live(input.read, input.scope, input.blobs, latest)
}

const NOTHING: AdoptedRead = { kind: 'value', value: null }

function adoptedBefore({ record }: AdoptedPart, begins: bigint): boolean {
  const decoded = decodeFixedRequestRecord(record)
  return 'ok' in decoded && epochBegins(decoded.ok.coverage.history.epoch) < begins
}

type Failed = Readonly<{ kind: string; diagnostic?: string }>
export const unreadOf = ({ kind, diagnostic }: Failed): Unread =>
  unread(kind === 'unavailable' && diagnostic !== undefined ? diagnostic : kind)

export const beginsOf = (work: Outcome<WorkSnapshot | null, Failed>): bigint | Unread =>
  'failure' in work ? unreadOf(work.failure) : BigInt(work.ok?.segment?.from ?? 0)

export async function readAdopted(
  input: Parameters<typeof readAdoptedIn>[0],
  current: () => Promise<bigint | Unread>,
): Promise<AdoptedRead | Forked> {
  const { reference, call, point, fork } = input.by
  if ([reference, call, point, fork].some(name => name !== undefined)) return readAdoptedIn(input)
  const begins = await current()
  return typeof begins === 'bigint' ? readAdoptedSince(input, begins) : begins
}

export async function readAdoptedSince(
  input: Parameters<typeof readAdoptedIn>[0],
  begins: bigint,
): Promise<AdoptedRead | Forked> {
  if (begins === 0n) return readAdoptedIn(input)
  if (input.by.inherited === true) return NOTHING
  const read = await readAdoptedIn(input)
  const earlier = read.kind === 'value' && read.value !== null && adoptedBefore(read.value, begins)
  return earlier ? NOTHING : read
}

const FORMS: ReadonlySet<unknown> = new Set(Object.values(SESSION_FORM))
const isForm = (value: unknown): value is SessionRequestChoice['choice'] => FORMS.has(value)

function choiceOf(value: JsonValue): SessionRequestChoice | null {
  if (!isRecord(value)) return null
  const { message, block, choice, mediaType } = value
  return typeof message === 'string' &&
    typeof block === 'string' &&
    isForm(choice) &&
    (mediaType === null || typeof mediaType === 'string')
    ? { message, block, choice, mediaType }
    : null
}

export async function readChoices(
  read: Reader,
  scope: Scope & Readonly<{ reference: string }>,
): Promise<ChoicesRead> {
  const output = await read(EXECUTION_RECORD_HANDLERS.requestChoices, scope)
  if (output.kind === 'unread') return unread(`the choices are not readable: ${output.reason}`)
  const decoded = decodeExecutionRequestChoices(output.output)
  if (decoded === null) return unread('the choices do not decode')
  if (decoded.value === null) return { kind: 'value', value: null }
  const choices = decoded.value.map(choiceOf)
  return choices.every(item => item !== null)
    ? { kind: 'value', value: choices }
    : unread('the choices do not decode')
}
