import type { CommitRejectReason, ReadUnavailableReason, RegisterRejectReason } from './types.ts'

/** `definite`: asking again in this process gets the same refusal. */
export type RejectionNature = 'temporary' | 'definite'

type Natures<R extends string> = Readonly<Record<R, RejectionNature>>

const COMMIT_NATURE: Natures<CommitRejectReason> = {
  closing: 'temporary',
  queue_full: 'temporary',
  writer_not_current: 'temporary',
  domain_unavailable: 'temporary',
  cancelled: 'temporary',
  domain_quarantined: 'definite',
  field_missing: 'definite',
  unsupported_protocol: 'definite',
  release_outside_domain: 'definite',
  participant_repeated: 'definite',
  facts_not_json: 'definite',
  command_limit: 'definite',
  combination_unregistered: 'definite',
  manifest_mismatch: 'definite',
  material_unavailable: 'definite',
  participant_not_in_combination: 'definite',
  participant_dependency_missing: 'definite',
}

const REGISTER_NATURE: Natures<RegisterRejectReason> = {
  closing: 'temporary',
  queue_full: 'temporary',
  writer_not_current: 'temporary',
  domain_unavailable: 'temporary',
  domain_quarantined: 'definite',
  field_missing: 'definite',
  participant_empty: 'definite',
  participant_repeated: 'definite',
  material_unavailable: 'definite',
  combination_invalid: 'definite',
  manifest_mismatch: 'definite',
  domain_occupied: 'definite',
  registration_conflict: 'definite',
}

const READ_NATURE: Natures<ReadUnavailableReason> = {
  closing: 'temporary',
  queue_full: 'temporary',
  domain_unavailable: 'temporary',
  schema_unavailable: 'temporary',
  queue_timeout: 'temporary',
  read_timeout: 'temporary',
  worker_exited: 'temporary',
  read_failed: 'temporary',
  domain_quarantined: 'definite',
  invalid: 'definite',
  read_limit: 'definite',
  handler_unavailable: 'definite',
}

export const commitRejectionNature = (reason: CommitRejectReason): RejectionNature =>
  COMMIT_NATURE[reason]

/** Whether the request itself is at fault, so that a restart does not help: only then may a caller write the refusal down for good. */
export const requestIsRefused = (reason: CommitRejectReason): boolean =>
  COMMIT_NATURE[reason] === 'definite' && reason !== 'domain_quarantined'

export const registerRejectionNature = (reason: RegisterRejectReason): RejectionNature =>
  REGISTER_NATURE[reason]

export const readUnavailableNature = (reason: ReadUnavailableReason): RejectionNature =>
  READ_NATURE[reason]
