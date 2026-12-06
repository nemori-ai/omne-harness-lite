import type { TenantId } from '@omne-harness/legal-identity'
import type { Qualification, RoleRef } from './qualification.ts'

export type StandingEvidence = Readonly<{ record: string; revision: string }>

export type TenantStandingReading =
  | Readonly<{
      kind: 'member'
      role: RoleRef
      qualifications: readonly Qualification[]
      evidence: StandingEvidence
    }>
  | Readonly<{ kind: 'not-member'; evidence: StandingEvidence }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export interface TenantStandingSource {
  read(input: Readonly<{ tenant: TenantId }>): Promise<TenantStandingReading>
}

/** Whether one principal is a member of one tenant now: the kind and nothing else, read on every call. */
export type PrincipalStanding = Readonly<{ kind: 'member' | 'not-member' | 'unavailable' }>

export interface PrincipalStandingSource {
  read(input: Readonly<{ principal: unknown; tenant: string }>): Promise<PrincipalStanding>
}
