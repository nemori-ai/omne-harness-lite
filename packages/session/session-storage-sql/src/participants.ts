export {
  SESSION_RUN_LIVE_FACT,
  SESSION_RUN_LIVE_GUARD,
  RunLiveSchema,
  runLiveGuardFacts,
  type RunLive,
} from './run-live.ts'
export {
  SESSION_PERMISSION_CURRENT_HANDLER,
  SESSION_PERMISSION_MODE_HANDLER,
  SESSION_PERMISSION_CURRENT_FACT,
  SESSION_PERMISSION_GUARD,
  sessionPermissionGuardFacts,
  decodeSessionPermissionCurrent,
  decodeSessionPermissionMode,
  decodeSessionPermissionRead,
  type SessionPermissionRead,
  type SessionPermissionCurrent,
  type SessionPermissionCurrentRead,
  type SessionAuthorizations,
  type SessionPermissionReadResult,
  type SessionPermissionMode,
  type SessionPermissionModeResult,
} from './permission-current.ts'
import { SESSION_ORDINARY_BASIS, SESSION_COMMIT_PROTOCOL } from './commit-basis.ts'
import { sessionIntakeLimits, type SessionIntakeLimits } from '@omne-harness/session-contract'
import type {
  DurableEvidence,
  GuardCommand,
  RoutedInput,
  SessionCommand,
  SessionId,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import type {
  CommittedV2,
  FactCommandV2,
  JsonValue,
  RecordedReply,
} from '@omne-harness/sql-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { blobFacts, decodeValue, encodeValue, itemContent } from './codec.ts'
import type { ExecutionItemContentRecord, ExecutionItemKeyRecord } from './codec.ts'
import { encodeCompact } from './compact-codec.ts'
import { readCachedSessionWork } from './work-cache.ts'
import { SHARED_MEDIA, splitContent } from './shared-content.ts'

import { EXECUTION_RECORD_PARTICIPANT, recordOf, SESSION_PARTICIPANT } from './session-reply.ts'

export { EXECUTION_RECORD_PARTICIPANT, SESSION_PARTICIPANT }
// execution-record runs before session: ascending names keep that order, so the joint checks of session see the same commit.
export const SESSION_LOG_PARTICIPANTS: readonly [
  typeof EXECUTION_RECORD_PARTICIPANT,
  typeof SESSION_ORDINARY_BASIS,
  typeof SESSION_PARTICIPANT,
] = [EXECUTION_RECORD_PARTICIPANT, SESSION_ORDINARY_BASIS, SESSION_PARTICIPANT]

export const SESSION_PROTOCOL = SESSION_COMMIT_PROTOCOL
export const SESSION_READ_PROTOCOL = '1'
export const EXECUTION_RECORD_PROTOCOL = '1'

export const SESSION_HISTORY_ROOT_HANDLER = 'session.history-root'
export const SESSION_FORK_CALL_HANDLER = 'session.fork-call'
export const SESSION_WORK_HANDLER = 'session.work'
export const SESSION_INPUT_HANDLER = 'session.input'
export const SESSION_EXECUTION_HANDLER = 'session.execution'
export const SESSION_EXECUTION_SESSION_HANDLER = 'session.execution-session'
export const SESSION_EXECUTION_RUN_END_HANDLER = 'session.execution-run-end'
export const SESSION_FROZEN_MESSAGES_HANDLER = 'session.frozen-messages'
/** The most entries or digests one read of a page names. */
export const READ_PAGE_ROWS = 200
export const SESSION_COMPACTION_INPUT_CHECK_HANDLER = 'session.compaction-input-check'
export const SESSION_INPUT_SOURCES_HANDLER = 'session.input-sources'
export { sessionAtRest } from './at-rest.ts'
export {
  EXECUTION_ITEM_KEYS_A_READ,
  EXECUTION_RECORD_HANDLERS,
  decodeExecutionRequestChoices,
  decodeExecutionRequestKeys,
  decodeExecutionSessionAdoption,
  type ExecutionSessionAdoption,
} from './execution-reads.ts'

export type ExecutionRecordRetiredRead = Readonly<{ tenant: string; generation: string }>
export type ExecutionRecordRetired = Readonly<{
  kind: 'retired'
  settled: boolean
  waiting: readonly Readonly<{ session: string; execution: string }>[]
}>

export function decodeExecutionRecordRetired(output: JsonValue): ExecutionRecordRetired | null {
  const value = recordOf(output)
  const settled = value?.['settled']
  const waiting = listDecoded(value?.['waiting'], raw => {
    const item = recordOf(raw)
    return typeof item?.['session'] === 'string' && typeof item['execution'] === 'string'
      ? { session: item['session'], execution: item['execution'] }
      : null
  })
  return value?.['kind'] === 'retired' && typeof settled === 'boolean' && waiting !== null
    ? { kind: 'retired', settled, waiting }
    : null
}

export type SessionLookupAnswer =
  | Readonly<{
      kind: 'operation'
      digest: string
      form: string
      receipt: JsonValue
      result: JsonValue
      evidence: JsonValue
    }>
  | Readonly<{ kind: 'unknown' | 'no-session' }>

export function sessionLookupAnswer(
  responses: CommittedV2['responses'],
): SessionLookupAnswer | null {
  const entry = responses.find(item => item.participant === SESSION_PARTICIPANT)
  const answer = entry?.reply.kind === 'participated' ? entry.reply.response : null
  return typeof answer === 'object' && answer !== null && 'kind' in answer
    ? (answer as SessionLookupAnswer)
    : null
}

function withoutMessage(command: SessionCommand) {
  if (command.kind === 'recordMessage' && 'message' in command.input.value)
    return {
      ...command,
      input: { ...command.input, value: { ...command.input.value, message: null } },
    }
  if (command.kind !== 'create' || command.input.creation.initial === null) return command
  const { creation } = command.input
  const initial = { ...creation.initial, message: null }
  return { ...command, input: { ...command.input, creation: { ...creation, initial } } }
}

export function sessionCommandFacts(
  command: SessionCommand,
  guards: readonly GuardCommand[],
  intakeLimits?: SessionIntakeLimits,
  at: string | null = null,
  messageBody: string | null = null,
): FactCommandV2 {
  const sent = messageBody === null ? command : withoutMessage(command)
  return {
    participant: SESSION_PARTICIPANT,
    facts: {
      intent: 'command',
      command: encodeCompact(sent),
      ...(sent === command ? {} : { messageBody }),
      guards: encodeCompact(guards),
      intakeLimits: encodeValue(sessionIntakeLimits(intakeLimits)),
      ...(at === null ? {} : { at }),
    },
  }
}

export {
  admittedMessageDigest,
  sessionCheckDigest,
  sessionCheckFacts,
  type SessionAdmittedInput,
  type SessionCheck,
  type SessionCheckResult,
} from './session-check.ts'

export {
  decodeSessionReply,
  type SessionCommittedBatch,
  type SessionParticipation,
  type SessionWorkReply,
} from './session-reply.ts'

export { blobDigest, EXECUTION_BATCH_MAX_FACTS, EXECUTION_FACT_MAX_BYTES } from './codec.ts'
export { frozenHistoryClaim } from './frozen-history.ts'

export type ExecutionBoundaryRecord = Readonly<{
  execution: string
  revision: string
  receipt: DurableEvidence
  emittedThrough: string
  acknowledged: string
  ended: Readonly<{ sequence: string; source: DurableEvidence }> | null
}>

export type ExecutionEventProjection = Readonly<{
  sequence: string
  source: DurableEvidence
  kinds: readonly string[]
  consequences?: JsonValue
  control?: JsonValue
  batch?: JsonValue
}>

export type ExecutionFactRecord = Readonly<{
  execution?: string
  kind: string
  event?: ExecutionEventProjection
  body: JsonValue
}>

export type ExecutionBlobRecord = Readonly<{
  digest: string
  media: string
  payload: string
  shared?: boolean
  size?: number
}>

export { contentBatches } from './content-batches.ts'

export function blobRows(
  blob: ExecutionBlobRecord,
  budget: number,
): readonly ExecutionBlobRecord[] {
  const where = blob.shared === true ? { shared: true } : {}
  return splitContent(blob.payload, blob.media, budget).map(row =>
    row.media === SHARED_MEDIA
      ? { ...row, ...where }
      : { digest: row.digest, media: row.media, payload: row.payload, ...where },
  )
}

// One item of an execution view a publication opens or changes; `open` is its state after it.
export type ExecutionItemRecord = Readonly<{
  execution?: string
  family: string
  item: string
  change: 'opened' | 'changed'
  open: boolean
  body: JsonValue
}>

export type { ExecutionItemContentRecord, ExecutionItemKeyRecord } from './codec.ts'

export type ExecutionAdmissionRecord = Readonly<{
  input: string
  execution: string
  operation: string
  accepted: DurableEvidence
  grant: DurableEvidence
  attachment: string
  attempt?: string
}>

export type ExecutionRecordWrite = Readonly<{
  tenant: TenantId
  session: SessionId
  execution: string
  expected: string | null
  revision: string
  published: string
  operation: string
  digest: string
  facts: readonly ExecutionFactRecord[]
  blobs: readonly ExecutionBlobRecord[]
  claims?: readonly string[]
  items: readonly ExecutionItemRecord[]
  contents?: readonly ExecutionItemContentRecord[]
  discards?: readonly ExecutionItemKeyRecord[]
  boundaries: readonly ExecutionBoundaryRecord[]
  admissions: readonly ExecutionAdmissionRecord[]
  settledBy: string | null
  choices?: readonly Readonly<{ reference: string; payload: readonly JsonValue[] }>[]
  retain?: Readonly<{ reference: string; pub: string; digest: string; adoption: JsonValue }>
}>

export function executionRecordFacts(write: ExecutionRecordWrite): FactCommandV2 {
  const { facts, blobs, claims = [], items, contents = [], discards = [], ...rest } = write
  const encoded = encodeValue(rest) as Readonly<Record<string, JsonValue>>
  return {
    participant: EXECUTION_RECORD_PARTICIPANT,
    facts: {
      intent: 'publish',
      write: {
        ...encoded,
        facts: facts.map(({ execution, kind, event, body }) => ({
          ...(execution === undefined ? {} : { execution }),
          kind,
          body,
          ...(event === undefined
            ? {}
            : {
                event: {
                  ...(encodeValue({
                    sequence: event.sequence,
                    source: event.source,
                    kinds: event.kinds,
                  }) as Readonly<Record<string, JsonValue>>),
                  ...(event.consequences === undefined ? {} : { consequences: event.consequences }),
                  ...(event.control === undefined ? {} : { control: event.control }),
                  ...(event.batch === undefined ? {} : { batch: event.batch }),
                },
              }),
        })),
        blobs: blobFacts(blobs),
        ...(claims.length === 0 ? {} : { claims: [...claims] }),
        items: items.map(({ execution, family, item, change, open, body }) => ({
          ...(execution === undefined ? {} : { execution }),
          family,
          item,
          change,
          open,
          body,
        })),
        ...itemContent.facts(contents, discards),
      },
    },
  }
}

export type ExecutionBlobsWrite = Readonly<{
  tenant: TenantId
  execution?: string
  blobs: readonly ExecutionBlobRecord[]
  generation?: string
}>

export function executionRecordBlobFacts(write: ExecutionBlobsWrite): FactCommandV2 {
  return {
    participant: EXECUTION_RECORD_PARTICIPANT,
    facts: {
      intent: 'blobs',
      write: {
        tenant: encodeValue(write.tenant),
        ...(write.execution === undefined ? {} : { execution: write.execution }),
        ...(write.generation === undefined ? {} : { generation: write.generation }),
        blobs: blobFacts(write.blobs),
      },
    },
  }
}

export function executionRecordDiscardFacts(
  tenant: TenantId,
  digests: readonly string[],
): FactCommandV2 {
  return {
    participant: EXECUTION_RECORD_PARTICIPANT,
    facts: { intent: 'discard', write: { tenant: encodeValue(tenant), digests: [...digests] } },
  }
}

export function executionRecordSweepFacts(tenant: TenantId, generation: string): FactCommandV2 {
  return {
    participant: EXECUTION_RECORD_PARTICIPANT,
    facts: { intent: 'sweep', write: { tenant: encodeValue(tenant), generation } },
  }
}

export type ExecutionRecordSwept =
  | Readonly<{ kind: 'swept'; swept: string }>
  | Readonly<{ kind: 'failed'; diagnostic: string }>
  | Readonly<{ kind: 'unsupported'; reason: string }>

export function decodeExecutionSweepReply(reply: RecordedReply): ExecutionRecordSwept {
  switch (reply.kind) {
    case 'participated': {
      const swept = recordOf(reply.response)?.['swept']
      return typeof swept === 'string'
        ? { kind: 'swept', swept }
        : { kind: 'failed', diagnostic: 'a sweep reply without its count' }
    }
    case 'conflict':
      return { kind: 'failed', diagnostic: 'a sweep does not conflict' }
    case 'unsupported':
    case 'failed':
      return otherReply(reply)
  }
}

export type ExecutionRecordParticipation =
  | Readonly<{ kind: 'published'; published: string; digest: string }>
  | Readonly<{ kind: 'revision-conflict'; revision: string | null; published: string }>
  | Readonly<{ kind: 'operation-conflict'; digest: string; published: string }>
  | Readonly<{
      kind: 'item-conflict'
      execution: string
      family: string
      item: string
      held: 'none' | 'open' | 'closed'
    }>
  | Readonly<{ kind: 'content-missing'; missing: readonly string[] }>
  | Readonly<{ kind: 'failed'; diagnostic: string }>
  | Readonly<{ kind: 'unsupported'; reason: string }>

function otherReply(
  reply: Extract<RecordedReply, { kind: 'unsupported' | 'failed' }>,
):
  | Readonly<{ kind: 'failed'; diagnostic: string }>
  | Readonly<{ kind: 'unsupported'; reason: string }> {
  if (reply.kind === 'failed')
    return { kind: 'failed', diagnostic: `${reply.category}: ${reply.diagnostic}` }
  const reason = recordOf(reply.basis)?.['reason']
  return { kind: 'unsupported', reason: typeof reason === 'string' ? reason : 'unsupported' }
}

export function decodeExecutionRecordReply(reply: RecordedReply): ExecutionRecordParticipation {
  switch (reply.kind) {
    case 'participated': {
      const response = recordOf(reply.response)
      const published = response?.['published']
      const digest = response?.['digest']
      return typeof published === 'string' && typeof digest === 'string'
        ? { kind: 'published', published, digest }
        : { kind: 'failed', diagnostic: 'an execution-record reply without a count' }
    }
    case 'conflict': {
      const basis = recordOf(reply.basis)
      if (basis?.['kind'] === 'item') {
        const { execution, family, item, held } = basis
        return typeof execution === 'string' &&
          typeof family === 'string' &&
          typeof item === 'string' &&
          (held === 'none' || held === 'open' || held === 'closed')
          ? { kind: 'item-conflict', execution, family, item, held }
          : { kind: 'failed', diagnostic: 'an execution-record item conflict without a basis' }
      }
      const missing = basis?.['missing']
      if (basis?.['kind'] === 'content')
        return Array.isArray(missing) && missing.every(item => typeof item === 'string')
          ? { kind: 'content-missing', missing: missing as readonly string[] }
          : { kind: 'failed', diagnostic: 'an execution-record content conflict without a basis' }
      const published = basis?.['published']
      const revision = basis?.['revision']
      if (typeof published !== 'string')
        return { kind: 'failed', diagnostic: 'an execution-record conflict without a basis' }
      if (basis?.['kind'] === 'revision' && (typeof revision === 'string' || revision === null))
        return { kind: 'revision-conflict', revision, published }
      const digest = basis?.['digest']
      if (basis?.['kind'] === 'operation' && typeof digest === 'string')
        return { kind: 'operation-conflict', digest, published }
      return { kind: 'failed', diagnostic: 'an execution-record conflict without a basis' }
    }
    case 'unsupported':
    case 'failed':
      return otherReply(reply)
  }
}

export type ExecutionBlobsParticipation =
  | Readonly<{ kind: 'stored'; digests: readonly string[] }>
  | Readonly<{ kind: 'failed'; diagnostic: string }>
  | Readonly<{ kind: 'unsupported'; reason: string }>

export function decodeExecutionBlobsReply(reply: RecordedReply): ExecutionBlobsParticipation {
  switch (reply.kind) {
    case 'participated': {
      const stored = recordOf(reply.response)?.['stored']
      return Array.isArray(stored) && stored.every(item => typeof item === 'string')
        ? { kind: 'stored', digests: stored as string[] }
        : { kind: 'failed', diagnostic: 'a blocks reply without its digests' }
    }
    case 'conflict':
      return { kind: 'failed', diagnostic: 'a blocks write does not conflict' }
    case 'unsupported':
    case 'failed':
      return otherReply(reply)
  }
}

export type ExecutionFact = Readonly<{
  ord: number
  execution: string
  kind: string
  sequence: string | null
  kinds: readonly string[]
  event: JsonValue
  body: JsonValue
}>

export type ExecutionBatch = Readonly<{
  published: string
  operation: string | null
  facts: readonly ExecutionFact[]
}>

export type ExecutionRecordSettled = Readonly<{ kind: 'settled'; published: string }>
export type ExecutionReclaimedBatch = Readonly<{ published: string; execution: string }>

export type ExecutionRecordFactsRead = Readonly<{
  tenant: string
  session: string
  after: string
  execution?: string | null
}>
export type ExecutionRecordFactsPage =
  | Readonly<{
      kind: 'facts'
      published: string
      batches: readonly ExecutionBatch[]
      next: string | null
      reclaimed?: readonly ExecutionReclaimedBatch[]
    }>
  | ExecutionRecordMissing
  | ExecutionRecordDenied

function factOf(value: JsonValue): ExecutionFact | null {
  const fact = recordOf(value)
  if (fact === null) return null
  const { ord, execution, kind, sequence, kinds } = fact
  return typeof ord === 'number' &&
    typeof execution === 'string' &&
    typeof kind === 'string' &&
    isTextOrNull(sequence) &&
    Array.isArray(kinds) &&
    kinds.every(item => typeof item === 'string') &&
    'body' in fact
    ? {
        ord,
        execution,
        kind,
        sequence,
        kinds: kinds as string[],
        event: fact['event'] ?? null,
        body: fact['body'] ?? null,
      }
    : null
}

function batchOf(value: JsonValue): ExecutionBatch | null {
  const batch = recordOf(value)
  const facts = listDecoded(batch?.['facts'], factOf)
  return batch !== null &&
    typeof batch['published'] === 'string' &&
    isTextOrNull(batch['operation'] ?? null) &&
    facts !== null
    ? {
        published: batch['published'],
        operation: (batch['operation'] ?? null) as string | null,
        facts,
      }
    : null
}

export function decodeExecutionRecordFacts(output: JsonValue): ExecutionRecordFactsPage | null {
  const value = recordOf(output)
  if (value === null) return null
  if (value['kind'] !== 'facts') return refusalOf(value)
  const batches = listDecoded(value['batches'], batchOf)
  const reclaimed = listDecoded(value['reclaimed'] ?? [], reclaimedOf)
  const { published, next } = value
  return typeof published === 'string' &&
    isTextOrNull(next ?? null) &&
    batches !== null &&
    reclaimed !== null
    ? {
        kind: 'facts',
        published,
        batches,
        next: (next ?? null) as string | null,
        ...(reclaimed.length === 0 ? {} : { reclaimed }),
      }
    : null
}

function reclaimedOf(value: JsonValue): ExecutionReclaimedBatch | null {
  const item = recordOf(value)
  return typeof item?.['published'] === 'string' && typeof item['execution'] === 'string'
    ? { published: item['published'], execution: item['execution'] }
    : null
}

function settledOf(
  value: Readonly<{ readonly [key: string]: JsonValue }>,
): ExecutionRecordSettled | null {
  const published = value['published']
  return value['kind'] === 'settled' && typeof published === 'string'
    ? { kind: 'settled', published }
    : null
}

export type ExecutionRecordOpenRead = Readonly<{
  tenant: string
  session: string
  after?: string | null
}>
export type ExecutionOpenHead = Readonly<{
  execution: string
  revision: string
  receipt: JsonValue
  emittedThrough: string
}>
export type ExecutionRecordOpenPage =
  | Readonly<{
      kind: 'open'
      published: string
      executions: readonly ExecutionOpenHead[]
      next: string | null
    }>
  | ExecutionRecordMissing
  | ExecutionRecordDenied

function openHeadOf(value: JsonValue): ExecutionOpenHead | null {
  const head = recordOf(value)
  return head !== null &&
    typeof head['execution'] === 'string' &&
    typeof head['revision'] === 'string' &&
    typeof head['emittedThrough'] === 'string'
    ? {
        execution: head['execution'],
        revision: head['revision'],
        receipt: head['receipt'] ?? null,
        emittedThrough: head['emittedThrough'],
      }
    : null
}

export function decodeExecutionRecordOpen(output: JsonValue): ExecutionRecordOpenPage | null {
  const value = recordOf(output)
  if (value === null) return null
  if (value['kind'] !== 'open') return refusalOf(value)
  const executions = listDecoded(value['executions'], openHeadOf)
  const { published, next } = value
  return typeof published === 'string' && isTextOrNull(next ?? null) && executions !== null
    ? { kind: 'open', published, executions, next: (next ?? null) as string | null }
    : null
}

export type ExecutionRecordEventsRead = Readonly<{
  tenant: string
  session: string
  execution: string
  after: string
}>
export type ExecutionItemKey = Readonly<{ family: string; item: string }>
export type ExecutionItem = Readonly<{
  family: string
  item: string
  open: boolean
  pub: string
  body: JsonValue
  content?: string
}>

function itemKeyOf(value: JsonValue): ExecutionItemKey | null {
  const key = recordOf(value)
  return key !== null && typeof key['family'] === 'string' && typeof key['item'] === 'string'
    ? { family: key['family'], item: key['item'] }
    : null
}

function itemOf(value: JsonValue): ExecutionItem | null {
  const item = recordOf(value)
  const key = itemKeyOf(value)
  const content = itemContent.of(item)
  return item !== null &&
    key !== null &&
    content !== null &&
    typeof item['open'] === 'boolean' &&
    typeof item['pub'] === 'string' &&
    'body' in item
    ? { ...key, ...content, open: item['open'], pub: item['pub'], body: item['body'] ?? null }
    : null
}

export type ExecutionRecordOpenItemsRead = Readonly<{
  tenant: string
  session: string
  execution: string
  after: ExecutionItemKey | null
  /** Only the open items of these families; every family when absent. */
  families?: readonly string[]
  /** Closed items too: what an execution holds once it finishes. */
  all?: boolean
  /** Only the items whose key starts with this. */
  under?: string
}>
export type ExecutionRecordOpenItemsPage =
  | Readonly<{
      kind: 'open'
      published: string
      items: readonly ExecutionItem[]
      next: ExecutionItemKey | null
    }>
  | ExecutionRecordMissing
  | ExecutionRecordDenied
  | ExecutionRecordSettled

export function decodeExecutionRecordOpenItems(
  output: JsonValue,
): ExecutionRecordOpenItemsPage | null {
  const value = recordOf(output)
  if (value === null) return null
  if (value['kind'] !== 'open') return settledOf(value) ?? refusalOf(value)
  const items = listDecoded(value['items'], itemOf)
  const next = value['next'] === null ? null : itemKeyOf(value['next'] ?? null)
  const { published } = value
  return typeof published === 'string' &&
    items !== null &&
    (value['next'] === null || next !== null)
    ? { kind: 'open', published, items, next }
    : null
}

export type ExecutionRecordItemsRead = Readonly<{
  tenant: string
  session: string
  execution: string
  keys: readonly ExecutionItemKey[]
}>
export type ExecutionRecordItems =
  | Readonly<{
      kind: 'items'
      published: string
      items: readonly ExecutionItem[]
      /** The keys one page had no room for: read them next. */
      rest: readonly ExecutionItemKey[]
    }>
  | ExecutionRecordMissing
  | ExecutionRecordDenied
  | ExecutionRecordSettled

export function decodeExecutionRecordItems(output: JsonValue): ExecutionRecordItems | null {
  const value = recordOf(output)
  if (value === null) return null
  if (value['kind'] !== 'items') return settledOf(value) ?? refusalOf(value)
  const items = listDecoded(value['items'], itemOf)
  const rest = listDecoded(value['rest'], itemKeyOf)
  const { published } = value
  return typeof published === 'string' && items !== null && rest !== null
    ? { kind: 'items', published, items, rest }
    : null
}

export type ExecutionRecordBlobsRead = Readonly<{
  tenant: string
  execution?: string
  digests: readonly string[]
}>
export type ExecutionRecordBlobs = Readonly<{
  kind: 'blobs'
  blobs: readonly Readonly<{ digest: string; media: string; size: string; payload: string }>[]
  missing: readonly string[]
  rest: readonly string[]
}>

const textList = (value: JsonValue | undefined): string[] | null =>
  Array.isArray(value) && value.every(item => typeof item === 'string') ? (value as string[]) : null

export function decodeExecutionRecordBlobs(output: JsonValue): ExecutionRecordBlobs | null {
  const value = recordOf(output)
  if (value?.['kind'] !== 'blobs') return null
  const blobs = listDecoded(value['blobs'], raw => {
    const { digest, media, size, payload } = recordOf(raw) ?? {}
    return typeof digest === 'string' &&
      typeof media === 'string' &&
      typeof size === 'string' &&
      typeof payload === 'string'
      ? { digest, media, size, payload }
      : null
  })
  const missing = textList(value['missing'])
  const rest = textList(value['rest'])
  return blobs !== null && missing !== null && rest !== null
    ? { kind: 'blobs', blobs, missing, rest }
    : null
}

export type ExecutionRecordBlobRead = Readonly<{
  tenant: string
  execution?: string
  digest: string
}>
export type ExecutionRecordBlob =
  | Readonly<{ kind: 'blob'; digest: string; media: string; size: string; payload: string }>
  | ExecutionRecordDenied

export function decodeExecutionRecordBlob(output: JsonValue): ExecutionRecordBlob | null {
  const value = recordOf(output)
  if (value?.['kind'] === 'denied') return { kind: 'denied' }
  const { digest, media, size, payload } = value ?? {}
  return value?.['kind'] === 'blob' &&
    typeof digest === 'string' &&
    typeof media === 'string' &&
    typeof size === 'string' &&
    typeof payload === 'string'
    ? { kind: 'blob', digest, media, size, payload }
    : null
}

export type ExecutionRecordOperationRead = Readonly<{ tenant: string; operation: string }>
export type ExecutionRecordOperation = Readonly<{
  digest: string
  session: string
  execution: string
  published: string
  facts: readonly ExecutionFact[]
  reclaimed?: ExecutionTombstone
}>
export type ExecutionTombstone = Readonly<{ settled: string; revision: string; receipt: JsonValue }>

function tombstoneOf(value: JsonValue | undefined): ExecutionTombstone | null | 'malformed' {
  if (value === undefined || value === null) return null
  const tombstone = recordOf(value)
  const settled = tombstone?.['settled']
  const revision = tombstone?.['revision']
  return typeof settled === 'string' && typeof revision === 'string'
    ? { settled, revision, receipt: tombstone?.['receipt'] ?? null }
    : 'malformed'
}

export function decodeExecutionRecordOperation(
  output: JsonValue,
): ExecutionRecordOperation | null | 'malformed' {
  if (output === null) return null
  const value = recordOf(output)
  const facts = listDecoded(value?.['facts'], factOf)
  const { digest, session, execution, published } = value ?? {}
  const reclaimed = tombstoneOf(value?.['reclaimed'])
  return typeof digest === 'string' &&
    typeof session === 'string' &&
    typeof execution === 'string' &&
    typeof published === 'string' &&
    reclaimed !== 'malformed' &&
    facts !== null
    ? {
        digest,
        session,
        execution,
        published,
        facts,
        ...(reclaimed === null ? {} : { reclaimed }),
      }
    : 'malformed'
}

export {
  decodePreadmissionRecord,
  decodePreadmissionReply,
  preadmissionFacts,
  type PreadmissionIntent,
  type PreadmissionIntentWrite,
  type PreadmissionOutcome,
  type PreadmissionOutcomeWrite,
  type PreadmissionParticipation,
  type PreadmissionRead,
  type PreadmissionRecord,
} from './preadmission.ts'

export {
  decodeSessionExecution,
  decodeSessionExecutionRunEnd,
  readSessionExecution,
  type SessionExecution,
  type SessionExecutionAnswer,
  type SessionExecutionRead,
  type SessionExecutionRunEnd,
} from './execution-read.ts'

/** The model call a forked session continues, and the session it was forked from. */
export type SessionForkCall = Readonly<{
  source: string
  epoch: string
  upper: string
  /** Null: the store asked holds no reply at the place or before it. */
  reply: string | null
  previous: string | null
  call: string | null
}>

export function decodeSessionForkCall(output: JsonValue): SessionForkCall | null | 'malformed' {
  const value = recordOf(output)
  if (value?.['kind'] === 'none') return null
  const { source, epoch, upper, reply, previous, call } = value ?? {}
  const optional = (item: unknown) => item === null || typeof item === 'string'
  return value?.['kind'] === 'point' &&
    typeof source === 'string' &&
    typeof epoch === 'string' &&
    typeof upper === 'string' &&
    optional(reply) &&
    optional(previous) &&
    optional(call)
    ? {
        source,
        epoch,
        upper,
        reply: reply as string | null,
        previous: previous as string | null,
        call: call as string | null,
      }
    : 'malformed'
}

export type SessionHistoryRoot = Readonly<{
  position: string
  sessionPosition: string
  published: string
  revision: string | null
  source: DurableEvidence
}>

export function decodeSessionHistoryRoot(output: JsonValue): SessionHistoryRoot | null {
  const value = recordOf(output)
  if (value === null) return null
  const decoded = decodeValue(value) as Record<string, unknown>
  const { position, sessionPosition, published, revision, source } = decoded
  return typeof position === 'string' &&
    typeof sessionPosition === 'string' &&
    typeof published === 'string' &&
    (typeof revision === 'string' || revision === null) &&
    typeof source === 'object' &&
    source !== null
    ? { position, sessionPosition, published, revision, source: source as DurableEvidence }
    : null
}

export type SessionWorkRead =
  | Readonly<{ kind: 'state'; snapshot: WorkSnapshot }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'behind' }>

export { readCachedSessionWork }

export {
  registerSessionNotifier,
  throughSessionLog,
  type SessionCommitHeard,
  type SessionLogAt,
} from './committed.ts'
export {
  planPublishedCount,
  publishedCountsOf,
  type PublishedCountPlan,
  type PublishedCounts,
} from './published-count.ts'
export type { KeptEventsRead } from './kept-events.ts'

export function decodeSessionWork(output: JsonValue): SessionWorkRead | null {
  const value = recordOf(output)
  switch (value?.['kind']) {
    case 'state':
      return value['snapshot'] === undefined
        ? null
        : { kind: 'state', snapshot: decodeValue(value['snapshot']) as WorkSnapshot }
    case 'absent':
      return { kind: 'absent' }
    case 'behind':
      return { kind: 'behind' }
    default:
      return null
  }
}

export type SessionInputRead =
  | Readonly<{ kind: 'input'; value: Extract<RoutedInput, { kind: 'ordinary' }> }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'no-input' }>

export function decodeSessionInput(output: JsonValue): SessionInputRead | null {
  const value = recordOf(output)
  switch (value?.['kind']) {
    case 'input':
      return value['value'] === undefined
        ? null
        : {
            kind: 'input',
            value: decodeValue(value['value']) as Extract<RoutedInput, { kind: 'ordinary' }>,
          }
    case 'absent':
      return { kind: 'absent' }
    case 'no-input':
      return { kind: 'no-input' }
    default:
      return null
  }
}

export {
  SESSION_COMMIT_BASIS,
  SESSION_ORDINARY_BASIS,
  SessionCommitBasisSchema,
  sessionCommitCommands,
  sessionCommitDigest,
  sessionLookupCommands,
  type SessionCommitBasis,
} from './commit-basis.ts'
import {
  isTextOrNull,
  listDecoded,
  refusalOf,
  type ExecutionRecordDenied,
  type ExecutionRecordMissing,
} from './execution-record-codec.ts'
export {
  decodeExecutionRecordEvents,
  type ExecutionEvent,
  type ExecutionRecordDenied,
  type ExecutionRecordEventsPage,
  type ExecutionRecordMissing,
} from './execution-record-codec.ts'
