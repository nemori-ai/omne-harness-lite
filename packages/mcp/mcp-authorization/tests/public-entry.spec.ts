import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/mcp-authorization')

it('the public entry exports the rules and the grant machine', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'authorizationUrlOf',
    'canonicalIssuer',
    'challengeOf',
    'chooseRegistration',
    'createMcpAuthorization',
    'judgeCallback',
    'readResourceMetadata',
    'readServerMetadata',
    'readTokenAnswer',
    'scopesToAsk',
    'serverMetadataCandidatesOf',
  ])
})
