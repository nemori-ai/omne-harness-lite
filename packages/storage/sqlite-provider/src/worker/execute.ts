import type { DatabaseSync } from 'node:sqlite'
import {
  combinationManifest,
  manifestDigest,
  type CommitRequestV2,
  type FailureCategory,
  type JsonValue,
  type ParticipantDescriptor,
  type ParticipatedEntry,
  type ParticipatedReply,
  type ReceiptV2,
  type RecordedReply,
  type SqlIdentity,
  type StoppingEntry,
} from '@omne-harness/sql-contract'
import {
  packText,
  unpackText,
  type ParticipantModule,
  type ParticipantPort,
} from '@omne-harness/sql-contract/worker'
import { clipDiagnostic } from '../fields.ts'
import { canonicalJson, isStrictJson, utf8Length } from '../json.ts'
import type { WorkerState } from './domain.ts'
import { SqlGateway, compiledOnce, participantDecision, participantPolicy } from './ports.ts'
import type { CommitWorkerRejection, QueryReply, WorkerEnv } from './protocol.ts'
import { tallyOf } from './statements.ts'

type FactKey = Readonly<{ key: string; protocol: string }>
const factId = (fact: FactKey): string => JSON.stringify([fact.key, fact.protocol])
const sortNames = (names: readonly string[]): string[] => [...names].sort()

export function readReceipt(db: DatabaseSync, identity: SqlIdentity): ReceiptV2 | null {
  const row = compiledOnce(
    db,
    'select receipt from _sql_receipt where operation = ? and operation_key = ?',
  ).get(identity.operation, identity.operationKey) as { receipt: Uint8Array } | undefined
  return row === undefined ? null : (JSON.parse(unpackText(row.receipt)) as ReceiptV2)
}

const stored = (receipt: ReceiptV2): ReceiptV2 =>
  ({
    ...receipt,
    responses: receipt.responses.map(entry =>
      entry.reply.kind === 'participated' && entry.reply.carried !== undefined
        ? { ...entry, reply: { kind: 'participated', response: entry.reply.response } }
        : entry,
    ),
  }) as unknown as ReceiptV2

export function insertReceipt(db: DatabaseSync, receipt: ReceiptV2): void {
  compiledOnce(
    db,
    'insert into _sql_receipt(operation, operation_key, kind, input_digest, receipt) values (?, ?, ?, ?, ?)',
  ).run(
    receipt.identity.operation,
    receipt.identity.operationKey,
    receipt.kind,
    receipt.inputDigest,
    packText(JSON.stringify(stored(receipt))),
  )
}

export function recordCommitted(
  db: DatabaseSync,
  request: CommitRequestV2,
  receipt: ReceiptV2,
  keep: boolean,
): void {
  const released = (request.releases ?? []).filter(identity => identity.recall !== 'never')
  if (released.length > 0) {
    const remove = compiledOnce(
      db,
      'delete from _sql_receipt where operation = ? and operation_key = ?',
    )
    for (const identity of released) remove.run(identity.operation, identity.operationKey)
  }
  if (keep) insertReceipt(db, receipt)
}

export function receiptOf(
  kind: 'committed' | 'rolled_back',
  request: CommitRequestV2,
  inputDigest: string,
  entries: readonly (ParticipatedEntry | StoppingEntry)[],
): ReceiptV2 {
  return {
    kind,
    identity: request.identity,
    inputDigest,
    combinationVersion: request.combinationVersion,
    manifestDigest: request.manifestDigest,
    responses: entries,
  } as unknown as ReceiptV2
}

export function runQuery(state: WorkerState, identity: SqlIdentity): QueryReply {
  if (identity.recall === 'never') return { kind: 'none' }
  const receipt = readReceipt(state.db as DatabaseSync, identity)
  return receipt === null ? { kind: 'none' } : { kind: 'receipt', receipt }
}

function dependencyMissing(
  named: readonly string[],
  members: readonly string[],
  descriptors: ReadonlyMap<string, ParticipantDescriptor>,
): boolean {
  const providers = new Map<string, string>()
  for (const name of members)
    for (const fact of descriptors.get(name)?.providesFacts ?? []) providers.set(factId(fact), name)
  return named.some(name =>
    (descriptors.get(name)?.requiresFacts ?? []).some(fact => {
      const provider = providers.get(factId(fact))
      return provider !== undefined && !named.includes(provider)
    }),
  )
}

export function executionOrder(
  named: readonly string[],
  descriptors: ReadonlyMap<string, ParticipantDescriptor>,
): string[] {
  const providers = new Map<string, string>()
  for (const name of named)
    for (const fact of descriptors.get(name)?.providesFacts ?? []) providers.set(factId(fact), name)
  const order: string[] = []
  const remaining = new Set(named)
  while (remaining.size > 0) {
    const next = sortNames([...remaining]).find(name =>
      (descriptors.get(name)?.requiresFacts ?? []).every(fact => {
        const provider = providers.get(factId(fact))
        return provider === undefined || provider === name || !remaining.has(provider)
      }),
    )
    if (next === undefined) throw new Error('fact dependency cycle in a registered combination')
    order.push(next)
    remaining.delete(next)
  }
  return order
}

const membersKnown = new WeakMap<WorkerEnv, Map<string, readonly string[] | null>>()

/** The participants of a registration row, or null when this worker's catalogue does not give its manifest. */
function membersOf(
  env: WorkerEnv,
  row: Readonly<{ manifest_digest: string; participants: string }>,
): readonly string[] | null {
  let known = membersKnown.get(env)
  if (known === undefined) membersKnown.set(env, (known = new Map()))
  const key = `${row.manifest_digest}\u0000${row.participants}`
  const kept = known.get(key)
  if (kept !== undefined) return kept
  const members = JSON.parse(row.participants) as string[]
  const judged = combinationManifest({ catalog: env.catalog, participants: members })
  const answer =
    judged.kind === 'manifest' && manifestDigest(judged.manifest) === row.manifest_digest
      ? Object.freeze(members)
      : null
  known.set(key, answer)
  return answer
}

export function checkRegistration(
  db: DatabaseSync,
  env: WorkerEnv,
  request: CommitRequestV2,
  descriptors: ReadonlyMap<string, ParticipantDescriptor>,
): CommitWorkerRejection | null {
  const row = compiledOnce(
    db,
    'select manifest_digest, participants from _sql_registration where combination_version = ?',
  ).get(request.combinationVersion) as { manifest_digest: string; participants: string } | undefined
  if (row === undefined) return 'combination_unregistered'
  if (row.manifest_digest !== request.manifestDigest) return 'manifest_mismatch'
  const members = membersOf(env, row)
  if (members === null) return 'material_unavailable'
  const named = request.commands.map(command => command.participant)
  if (!named.every(name => members.includes(name))) return 'participant_not_in_combination'
  if (dependencyMissing(named, members, descriptors)) return 'participant_dependency_missing'
  return null
}

type Run =
  | Readonly<{
      kind: 'participated'
      reply: ParticipatedReply
      provided: ReadonlyMap<string, JsonValue>
      written: ReadonlySet<string>
    }>
  | Readonly<{ kind: 'stopped'; reply: RecordedReply }>
  | Readonly<{ kind: 'environment'; error: unknown }>

type Violation = 'port_violation' | 'fact_violation'

function judgeReply(
  reply: unknown,
): Readonly<{ kind: 'ok' | 'stop'; reply: RecordedReply }> | null {
  if (typeof reply !== 'object' || reply === null) return null
  const record = reply as Record<string, unknown>
  switch (record['kind']) {
    case 'participated': {
      if (!('response' in record) || !isStrictJson(record['response'])) return null
      const carried = record['carried']
      if (carried !== undefined && typeof carried !== 'string') return null
      const response = record['response']
      return {
        kind: 'ok',
        reply: { kind: 'participated', response, ...(carried === undefined ? {} : { carried }) },
      }
    }
    case 'conflict':
    case 'unsupported':
      return 'basis' in record && isStrictJson(record['basis'])
        ? { kind: 'stop', reply: { kind: record['kind'], basis: record['basis'] } }
        : null
    case 'failed':
      return typeof record['diagnostic'] === 'string'
        ? {
            kind: 'stop',
            reply: {
              kind: 'failed',
              category: 'participant_reported',
              diagnostic: record['diagnostic'],
            },
          }
        : null
    default:
      return null
  }
}

function cloneJson<T extends JsonValue>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(item => cloneJson(item as JsonValue)) as unknown as T
  // Spread first: every key is then the copy's own, so writing `__proto__` does not reach the prototype.
  const out: Record<string, JsonValue> = { ...(value as { readonly [key: string]: JsonValue }) }
  for (const key of Object.keys(out)) out[key] = cloneJson(out[key]!)
  return out as T
}

function runOne(
  db: DatabaseSync,
  env: WorkerEnv,
  descriptor: ParticipantDescriptor,
  module: ParticipantModule,
  facts: Readonly<Record<string, JsonValue>>,
  cell: ReadonlyMap<string, JsonValue>,
): Run {
  const failed = (category: FailureCategory, text: string = category): Run => ({
    kind: 'stopped',
    reply: {
      kind: 'failed',
      category,
      diagnostic: clipDiagnostic(text, env.maxDiagnosticBytes),
    },
  })
  const gateway = new SqlGateway(
    db,
    participantDecision(descriptor.ownedTables, descriptor.readTables, descriptor.allowedFunctions),
    {
      policy: participantPolicy(
        descriptor.ownedTables,
        descriptor.readTables,
        descriptor.allowedFunctions,
      ),
      ...(env.statementReadings
        ? { counted: { tally: tallyOf(env), owner: descriptor.participant } }
        : {}),
    },
  )
  const provided = new Map<string, JsonValue>()
  let violation: Violation | null = null
  let open = true
  const violate = (category: Violation, text: string): never => {
    violation ??= category
    open = false
    gateway.close()
    throw new Error(text)
  }
  const guard = (): void => {
    if (!open) violate(violation ?? 'port_violation', 'port is closed')
  }
  const port: ParticipantPort = {
    execute(sql, params) {
      guard()
      try {
        return gateway.execute(sql, params)
      } catch (error) {
        if (gateway.violated) violation ??= 'port_violation'
        throw error
      }
    },
    requireFact(key) {
      guard()
      if (!descriptor.requiresFacts.some(fact => factId(fact) === factId(key)))
        violate('fact_violation', 'fact not declared as required')
      const value = cell.get(factId(key))
      if (value === undefined) violate('fact_violation', 'fact was not provided')
      return cloneJson(value as JsonValue)
    },
    provideFact(key, value) {
      guard()
      if (!descriptor.providesFacts.some(fact => factId(fact) === factId(key)))
        violate('fact_violation', 'fact not declared as provided')
      if (provided.has(factId(key))) violate('fact_violation', 'fact provided twice')
      if (!isStrictJson(value)) violate('fact_violation', 'fact is not JSON')
      provided.set(factId(key), cloneJson(value))
    },
  }
  let reply: unknown
  let threw = false
  try {
    reply = module.execute(cloneJson(facts), port)
  } catch {
    threw = true
  }
  open = false
  gateway.close()
  if (violation !== null) return failed(violation)
  if (gateway.violated) return failed('port_violation')
  if (gateway.environmentFailure !== null)
    return { kind: 'environment', error: gateway.environmentFailure }
  if (threw) return failed(gateway.dataFailure ? 'sql_error' : 'participant_threw')
  const judged = judgeReply(reply)
  if (judged === null) return failed('invalid_reply')
  if (judged.reply.kind === 'participated') {
    if (gateway.dataFailure) return failed('sql_error')
    return { kind: 'participated', reply: judged.reply, provided, written: gateway.written }
  }
  if (judged.reply.kind === 'failed') return failed('participant_reported', judged.reply.diagnostic)
  return { kind: 'stopped', reply: judged.reply }
}

export type Outcome =
  | Readonly<{
      kind: 'participated'
      entries: (ParticipatedEntry | StoppingEntry)[]
      /** The tables the participants of the operation may have written. */
      wrote: readonly string[]
      /** The participants that may have written, of those that took part. */
      writers: readonly string[]
    }>
  | Readonly<{ kind: 'stopped'; entries: (ParticipatedEntry | StoppingEntry)[] }>
  | Readonly<{ kind: 'environment'; error: unknown }>

export function runParticipants(
  db: DatabaseSync,
  env: WorkerEnv,
  order: readonly string[],
  descriptors: ReadonlyMap<string, ParticipantDescriptor>,
  modules: ReadonlyMap<string, ParticipantModule>,
  request: CommitRequestV2,
): Outcome {
  const entries: (ParticipatedEntry | StoppingEntry)[] = []
  const cell = new Map<string, JsonValue>()
  const factsOf = new Map(request.commands.map(command => [command.participant, command.facts]))
  const carrying: Carrying[] = []
  const wrote = new Set<string>()
  const writers: string[] = []
  let responseBytes = 0
  for (const name of order) {
    const descriptor = descriptors.get(name) as ParticipantDescriptor
    const run = runOne(
      db,
      env,
      descriptor,
      modules.get(name) as ParticipantModule,
      factsOf.get(name) ?? {},
      cell,
    )
    if (run.kind === 'environment') return run
    let reply: RecordedReply = run.reply
    if (reply.kind !== 'failed') {
      const size = utf8Length(
        canonicalJson(reply.kind === 'participated' ? reply.response : reply.basis),
      )
      responseBytes += size
      if (size > env.maxResponseBytes || responseBytes > env.maxOperationResponseBytes)
        reply = {
          kind: 'failed',
          category: 'response_limit',
          diagnostic: clipDiagnostic('response_limit', env.maxDiagnosticBytes),
        }
      else if (reply.kind === 'participated' && reply.carried !== undefined) {
        const carried = utf8Length(reply.carried)
        carrying.push({ at: entries.length, size: size + carried, carried })
      }
    }
    if (reply.kind === 'participated' && run.kind === 'participated') {
      for (const [id, value] of run.provided) cell.set(id, value)
      for (const table of run.written) wrote.add(table)
      if (run.written.size > 0) writers.push(name)
      entries.push({ participant: name, protocol: descriptor.protocol, reply })
      continue
    }
    entries.push({ participant: name, protocol: descriptor.protocol, reply } as StoppingEntry)
    return { kind: 'stopped', entries: withinBudget(entries, carrying, responseBytes, env) }
  }
  return {
    kind: 'participated',
    entries: withinBudget(entries, carrying, responseBytes, env),
    wrote: [...wrote].sort(),
    writers,
  }
}

type Carrying = Readonly<{ at: number; size: number; carried: number }>

function withinBudget(
  entries: (ParticipatedEntry | StoppingEntry)[],
  carrying: readonly Carrying[],
  responseBytes: number,
  env: WorkerEnv,
): (ParticipatedEntry | StoppingEntry)[] {
  let total = responseBytes
  for (const { at, size, carried } of carrying) {
    if (size <= env.maxResponseBytes && total + carried <= env.maxOperationResponseBytes) {
      total += carried
      continue
    }
    const entry = entries[at] as ParticipatedEntry
    entries[at] = { ...entry, reply: { kind: 'participated', response: entry.reply.response } }
  }
  return entries
}
