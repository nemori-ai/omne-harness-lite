import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/identity')

it('publishes the first identity shapes: the principal authority, the qualifications and the role mapping', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(
    [
      'ACCOUNT_PREFERENCE_LIMITS',
      'DEFAULT_TEAM_MODEL',
      'DEFAULT_TEAM_ROLES',
      'DEFAULT_TEAM_ROLE_MAPPING',
      'QUALIFICATIONS',
      'governanceModelEquals',
      'inProcessPrincipalAuthority',
      'isDelegateName',
      'isQualification',
      'qualificationsOf',
      'scopeOf',
      'standingPrincipalRef',
      'standingReservationId',
      'isStandingBinding',
      'isStandingReservation',
    ].sort(),
  )
})
