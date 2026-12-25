import type { CommittedBatch } from './judgments.ts'
import type { HistoryEntry } from './faces.ts'
import type { WorkSnapshot } from './values.ts'
import type { SessionEntry } from './entries.ts'
import { toJsonValue } from './entries.ts'
import { decide } from './decide.ts'
import { INITIALIZATION_PROTOCOL, type InitializationGuardFacts } from './initialization-schema.ts'
import {
  initializationKey,
  sameInitializationValue as same,
  tenantText,
} from './initialization-plan.ts'
import { digestOf } from './operations.ts'

import { withIntakeTerms, type IntakeTerms } from './input-sources.ts'
import { bornRegistrations } from './scope-registrations.ts'
import { forkAsRecorded, relatedAsRecorded } from './standing.ts'
function historicalGuard(facts: InitializationGuardFacts) {
  return {
    owner: 'session-initialization',
    participant: 'session-evidence',
    protocol: INITIALIZATION_PROTOCOL,
    facts: toJsonValue(facts),
  }
}

// The log is the truth of what an admission fixed: the replay reads the values it recorded.
function recordedTerms(
  created: Extract<SessionEntry, { kind: 'session.created' }>,
  decoded: readonly SessionEntry[],
): IntakeTerms {
  const routed = decoded.find(entry => entry.kind === 'intake.routed' && 'source' in entry)
  return {
    ...(routed !== undefined && 'source' in routed
      ? { source: { kind: 'admitted', source: routed.source } }
      : {}),
    ...(created.verdict === undefined ? {} : { verdict: created.verdict }),
  }
}

/** Outside a creation, only an unarchive writes initial registrations: those its scope is born with. */
function laterScopeRefusal(
  previous: WorkSnapshot | null,
  decoded: readonly SessionEntry[],
): string | null {
  const born = decoded.filter(entry => 'initialization' in entry)
  const unarchived = decoded.find(entry => entry.kind === 'session.unarchived')
  if (unarchived === undefined || previous === null)
    return born.length > 0 ? 'initialization success facts have no corresponding result' : null
  return same(born, bornRegistrations(previous, unarchived.scope))
    ? null
    : 'the registrations of an unarchived scope are not those the creation recorded'
}

export function validateInitializationBatch(
  previous: WorkSnapshot | null,
  batch: CommittedBatch,
  decoded: readonly SessionEntry[],
): string | null {
  try {
    const created = decoded.find(entry => entry.kind === 'session.created')
    const outcomes = decoded.filter(entry => entry.kind === 'session.initialization-item')
    let decision
    if (created !== undefined) {
      if (previous !== null || decoded[0] !== created || created.initializationProtocol !== 1)
        return 'invalid initialization creation position or protocol'
      const expected = created.creation.initialization?.results ?? []
      const facts: InitializationGuardFacts = {
        version: 1,
        command: 'create',
        binding: {
          tenant: tenantText(created.tenant),
          session: created.session,
          operation: created.operation,
          createOperation: created.operation,
        },
        input: created.input,
        initialAdoption: created.initialAdoption,
        requirements: created.requirements,
        plan: created.plan,
        results: expected.map(result => {
          const found = outcomes.find(
            entry => initializationKey(entry.result) === initializationKey(result),
          )
          if (found === undefined) throw new Error('creation result has no initialization fact')
          return found.outcome
        }),
      }
      decision = decide(
        null,
        {
          kind: 'create',
          input: {
            tenant: created.tenant,
            session: created.session,
            operation: created.operation,
            creation: created.creation,
          },
        },
        withIntakeTerms([historicalGuard(facts)], recordedTerms(created, decoded)),
        null,
        {
          compaction: null,
          ...relatedAsRecorded(created.creation, created.tree),
          ...forkAsRecorded(created.creation),
        },
      )
    } else if (outcomes.length > 0) {
      const entry = outcomes[0]
      if (entry === undefined || outcomes.length !== 1 || previous === null)
        return 'initialization completion has no unique original item'
      const command = {
        kind: 'completeInitialization' as const,
        input: {
          tenant: previous.tenant,
          session: previous.session,
          operation: entry.operation,
          result: entry.result,
        },
      }
      const facts: InitializationGuardFacts = {
        version: 1,
        command: command.kind,
        binding: {
          tenant: tenantText(previous.tenant),
          session: previous.session,
          operation: entry.operation,
          createOperation: entry.createOperation,
        },
        input: toJsonValue({ ...command.input, tenant: tenantText(previous.tenant) }),
        initialAdoption: null,
        requirements: null,
        plan: [entry.plan],
        results: [entry.outcome],
      }
      decision = decide(previous, command, [historicalGuard(facts)], null, { compaction: null })
    } else return laterScopeRefusal(previous, decoded)
    if (decision.kind !== 'entries')
      return `invalid initialization history: ${JSON.stringify(decision)}`
    // The reducer has already admitted the batch's exact interpreter. Replay compares the
    // facts as encoded by that release, including origins and all initialization payloads.
    const actual = batch.entries.map(({ id: _id, revision: _revision, ...entry }) => entry)
    const expected = decision.entries.map(entry => ({ ...entry, schema: actual[0]!.schema }))
    return same(actual, expected)
      ? null
      : 'initialization batch facts, bindings or references are inconsistent'
  } catch (error) {
    return `missing or malformed initialization history: ${error instanceof Error ? error.message : String(error)}`
  }
}

function entryEvidence(snapshot: WorkSnapshot, entry: HistoryEntry) {
  return {
    owner: '@omne-harness/session-contract',
    record: JSON.stringify([tenantText(snapshot.tenant), snapshot.session, entry.id]),
    revision: entry.revision,
    digest: `sha256:${digestOf(entry)}`,
  }
}

export function initializationProjection(
  snapshot: WorkSnapshot,
  entry: SessionEntry,
  row: HistoryEntry,
  batch: CommittedBatch,
): WorkSnapshot['initialization'] {
  const state = snapshot.initialization
  if (state === undefined) return undefined
  if (entry.kind === 'session.initialization-item') {
    const first = batch.entries[0]
    const last = batch.entries.at(-1)
    if (first === undefined || last === undefined)
      throw new Error('empty committed initialization batch')
    return {
      ...state,
      results: [
        ...state.results,
        {
          operation: entry.operation,
          outcome: entry.outcome,
          facts: entry.facts,
          entry: entryEvidence(snapshot, row),
          revision: row.revision,
          range: { first: first.id, last: last.id },
        },
      ],
    }
  }
  if (entry.kind === 'session.context-registration-changed' && entry.initialization !== undefined)
    return {
      ...state,
      registrations: [
        ...state.registrations,
        {
          plan: entry.initialization.plan,
          prepared: entry.initialization.prepared,
          decision: entry.initialization.decision,
          entry: entryEvidence(snapshot, row),
        },
      ],
    }
  return state
}
