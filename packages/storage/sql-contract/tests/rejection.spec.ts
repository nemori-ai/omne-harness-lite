import { describe, expect, it } from 'vitest'
import {
  commitRejectionNature,
  readUnavailableNature,
  registerRejectionNature,
  requestIsRefused,
} from '../src/index.ts'
import type {
  CommitRejectReason,
  ReadUnavailableReason,
  RegisterRejectReason,
  RejectionNature,
} from '../src/index.ts'

const commit: Readonly<Record<CommitRejectReason, RejectionNature>> = {
  closing: 'temporary',
  queue_full: 'temporary',
  writer_not_current: 'temporary',
  domain_unavailable: 'temporary',
  cancelled: 'temporary',
  field_missing: 'definite',
  unsupported_protocol: 'definite',
  release_outside_domain: 'definite',
  participant_repeated: 'definite',
  domain_quarantined: 'definite',
  facts_not_json: 'definite',
  command_limit: 'definite',
  combination_unregistered: 'definite',
  manifest_mismatch: 'definite',
  material_unavailable: 'definite',
  participant_not_in_combination: 'definite',
  participant_dependency_missing: 'definite',
}

const register: Readonly<Record<RegisterRejectReason, RejectionNature>> = {
  closing: 'temporary',
  queue_full: 'temporary',
  writer_not_current: 'temporary',
  domain_unavailable: 'temporary',
  field_missing: 'definite',
  participant_empty: 'definite',
  participant_repeated: 'definite',
  material_unavailable: 'definite',
  combination_invalid: 'definite',
  manifest_mismatch: 'definite',
  domain_quarantined: 'definite',
  domain_occupied: 'definite',
  registration_conflict: 'definite',
}

const read: Readonly<Record<ReadUnavailableReason, RejectionNature>> = {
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

const rows = <R extends string>(table: Readonly<Record<R, RejectionNature>>) =>
  Object.entries(table) as [R, RejectionNature][]

describe('the nature of a refusal, one row for every reason', () => {
  it.each(rows(commit))('a commit refused for %s is %s', (reason, nature) => {
    expect(commitRejectionNature(reason)).toBe(nature)
  })

  it.each(rows(commit))(
    'a commit refused for %s, %s: the request is at fault unless a restart helps',
    (reason, nature) => {
      expect(requestIsRefused(reason)).toBe(
        nature === 'definite' && reason !== 'domain_quarantined',
      )
    },
  )

  it.each(rows(register))('a registration refused for %s is %s', (reason, nature) => {
    expect(registerRejectionNature(reason)).toBe(nature)
  })

  it.each(rows(read))('a read unavailable for %s is %s', (reason, nature) => {
    expect(readUnavailableNature(reason)).toBe(nature)
  })
})
