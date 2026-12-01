import type {
  Adoption,
  AgentExecutionId,
  DurableEvidence,
  ModelReplyAdmission,
} from '@omne-harness/agent-contract'
import { journalEvidence, JOURNAL_OWNER } from './journal-values.ts'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
// The reply admission ledger of an execution: its records by sequence, its projection, the pages a
// reader reads and the read positions a commit saves.

export type AdmissionRecord = Readonly<{
  fact: ModelReplyAdmission
  publication: DurableEvidence
  basis: DurableEvidence | null
  present: boolean
}>

export type AdmissionProjection = Readonly<{
  rule: Adoption
  consecutive: number
  total: number
  last: DurableEvidence | null
  sequence: number
  basis: DurableEvidence
}>

export type AdmissionLedger = Readonly<{
  origin: DurableEvidence | null
  retainedFrom: number
  rangesFrom: number
  projection: AdmissionProjection
}>

export type AdmissionScope = Readonly<{
  parts: readonly string[]
  owner: string
  mint(record: string, revision: number): DurableEvidence
}>

export function admissionScopeOf(
  session: string,
  tenant: TenantId,
  id: AgentExecutionId,
): AdmissionScope {
  const encoded = tenantCodec.encode(tenant)
  return {
    parts: [encoded.ok ? encoded.value : '', session, id],
    owner: JOURNAL_OWNER,
    mint: journalEvidence,
  }
}

const PREFIX = 'reply-admission-prefix'

function recordOf(scope: AdmissionScope, kind: string, sequence: number): string {
  return `${JSON.stringify(scope.parts)}/${kind}/${sequence}`
}

export function originLedger(scope: AdmissionScope, rule: Adoption, revision: number) {
  const origin = scope.mint(recordOf(scope, PREFIX, 0), revision)
  const ledger: AdmissionLedger = {
    origin,
    retainedFrom: 1,
    rangesFrom: 0,
    projection: { rule, consecutive: 0, total: 0, last: null, sequence: 0, basis: origin },
  }
  return ledger
}

function stepProjection(
  projection: AdmissionProjection,
  fact: ModelReplyAdmission,
  basis: DurableEvidence,
): AdmissionProjection {
  return fact.decision === 'rejected'
    ? {
        ...projection,
        consecutive: projection.consecutive + 1,
        total: projection.total + 1,
        sequence: projection.sequence + 1,
        basis,
      }
    : {
        ...projection,
        consecutive: 0,
        last: fact.source,
        sequence: projection.sequence + 1,
        basis,
      }
}

export function admit(
  scope: AdmissionScope,
  ledger: AdmissionLedger,
  fact: ModelReplyAdmission,
  revision: number,
  publication: DurableEvidence,
): Readonly<{ record: AdmissionRecord; ledger: AdmissionLedger }> {
  const sequence = ledger.projection.sequence + 1
  const basis = scope.mint(recordOf(scope, PREFIX, sequence), revision)
  return {
    record: { fact, publication, basis, present: true },
    ledger: { ...ledger, projection: stepProjection(ledger.projection, fact, basis) },
  }
}

function admissionKey(fact: ModelReplyAdmission): string {
  return JSON.stringify([fact.call, fact.resultVersion])
}

type Rows = readonly (AdmissionRecord | undefined)[]

export function knownAdmission(rows: Rows, fact: ModelReplyAdmission): AdmissionRecord | undefined {
  const key = admissionKey(fact)
  return rows.find(record => record !== undefined && admissionKey(record.fact) === key)
}
