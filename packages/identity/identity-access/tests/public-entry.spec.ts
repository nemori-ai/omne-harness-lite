import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/identity-access')

it('the root entry exports the identity port, the caller tokens, the member acting, the standing of a principal and the identity/v1 handlers', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'createAccessIdentity',
    'createCallerTokens',
    'createIdentityOperations',
    'createMemberActing',
    'delegationOf',
    'principalStandingOf',
  ])
})
