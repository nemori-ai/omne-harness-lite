import { expect, it } from 'vitest'

it('the root entry exports the identity port, the caller tokens, the member acting, the standing of a principal and the identity/v1 handlers', async () => {
  const root = (await import('@omne-harness/identity-access')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'createAccessIdentity',
    'createCallerTokens',
    'createIdentityOperations',
    'createMemberActing',
    'principalStandingOf',
  ])
})
