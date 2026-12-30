import { commitRejectionNature } from '../rejection.ts'
import type {
  CommitRejectReason,
  CommitRejectedV2,
  CommitRequestV2,
  CommitResultV2,
  ReadRequest,
  ReadResult,
  ReadUnavailableReason,
  SqlStorage,
} from '../types.ts'

const REASONS: Readonly<Record<CommitRejectReason, true>> = {
  closing: true,
  cancelled: true,
  field_missing: true,
  unsupported_protocol: true,
  release_outside_domain: true,
  participant_repeated: true,
  facts_not_json: true,
  command_limit: true,
  queue_full: true,
  writer_not_current: true,
  domain_unavailable: true,
  domain_quarantined: true,
  combination_unregistered: true,
  manifest_mismatch: true,
  material_unavailable: true,
  participant_not_in_combination: true,
  participant_dependency_missing: true,
}

/** Every reason a commit can be refused for, so that an adapter's test walks through all of them. */
export const COMMIT_REJECT_REASONS = Object.keys(REASONS) as readonly CommitRejectReason[]

/** A commit refused before it was accepted; the diagnostic carries words of its own, to be found again. */
export const refusedCommit = (
  { identity }: Pick<CommitRequestV2, 'identity'>,
  reason: CommitRejectReason,
  diagnostic = `${reason}: said by the storage`,
) => ({ kind: 'rejected_before_accept', identity, reason, diagnostic }) as CommitRejectedV2

export const unknownCommit = (
  { identity }: Pick<CommitRequestV2, 'identity'>,
  diagnostic = 'reply lost',
): CommitResultV2 => ({ kind: 'unknown', identity, diagnostic })

export const unavailableRead = (
  { requestKey }: Pick<ReadRequest, 'requestKey'>,
  reason: ReadUnavailableReason,
  diagnostic = `${reason}: said by the storage`,
) => ({ kind: 'unavailable', requestKey, reason, diagnostic }) as ReadResult

type CommitAnswerCase = Readonly<{
  name: string
  answer: (request: CommitRequestV2) => CommitResultV2
  /** `known`: it is certain that nothing was written. */
  known: boolean
  lasting: boolean
  said: string
}>

const rolledBackCommit = (request: CommitRequestV2): CommitResultV2 => ({
  kind: 'rolled_back',
  identity: request.identity,
  inputDigest: 'a'.repeat(64),
  combinationVersion: request.combinationVersion,
  manifestDigest: request.manifestDigest,
  responses: [
    {
      participant: request.commands[0]?.participant ?? 'participant',
      protocol: '1',
      reply: { kind: 'failed', category: 'sql_error', diagnostic: 'injected' },
    },
  ],
  recalled: false,
})

/** Every answer to a commit that did not write, with what the caller of an adapter has to be told apart by. */
export const UNWRITTEN_COMMITS: readonly CommitAnswerCase[] = [
  ...COMMIT_REJECT_REASONS.map(reason => ({
    name: `refused for ${reason}`,
    answer: (request: CommitRequestV2) => refusedCommit(request, reason),
    known: true,
    lasting: commitRejectionNature(reason) === 'definite',
    said: `${reason}: said by the storage`,
  })),
  {
    name: 'rolled back by a failed participant',
    answer: rolledBackCommit,
    known: true,
    lasting: false,
    said: 'rolled back: sql_error',
  },
  {
    name: 'lost on its way back',
    answer: request => unknownCommit(request),
    known: false,
    lasting: false,
    said: 'reply lost',
  },
]

/** What stands between the callers and the storage while a fault lasts; `next` asks the storage itself. */
export type SqlStorageFault = Readonly<{
  commit?: (
    request: CommitRequestV2,
    next: () => Promise<CommitResultV2>,
  ) => CommitResultV2 | Promise<CommitResultV2>
  read?: (request: ReadRequest, next: () => Promise<ReadResult>) => ReadResult | Promise<ReadResult>
}>

/** A storage that answers as the fault says until it recovers: the end is the test's, not the clock's. */
export function faultySqlStorage(storage: SqlStorage, first: SqlStorageFault = {}) {
  let fault = first
  const faulty: SqlStorage = {
    database: storage.database,
    registerCombination: input => storage.registerCombination(input),
    query: identity => storage.query(identity),
    commit(request, options) {
      const next = () => storage.commit(request, options)
      return fault.commit === undefined ? next() : Promise.resolve(fault.commit(request, next))
    },
    read(request, options) {
      const next = () => storage.read(request, options)
      return fault.read === undefined ? next() : Promise.resolve(fault.read(request, next))
    },
  }
  return {
    storage: faulty,
    fails: (next: SqlStorageFault) => void (fault = next),
    recovers: () => void (fault = {}),
  }
}
