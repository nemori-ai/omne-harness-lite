import { describe, expect, it } from 'vitest'
import { canonicalIssuer, scopesToAsk } from '@omne-harness/mcp-authorization'
import { ISSUER, REDIRECT, RESOURCE, keyOf, never, serverMetadata, world } from './fixture.ts'

// Shapes Google's Workspace MCP servers served on 2026-12-07: the resource metadata names the issuer with a
// trailing slash, the authorization server metadata states it without one, and a tool's metadata lists any-of scopes.
const GOOGLE_ISSUER = 'https://accounts.google.com'
const GMAIL_SUPPORTED = [
  'https://mail.google.com/',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
]
const DECLARED = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.modify',
]

function googleWorld() {
  const w = world()
  w.server.documents.set('https://mcp.example/.well-known/oauth-protected-resource/mcp', {
    resource: RESOURCE,
    authorization_servers: [`${GOOGLE_ISSUER}/`],
    scopes_supported: GMAIL_SUPPORTED,
  })
  w.server.documents.set(
    `${GOOGLE_ISSUER}/.well-known/oauth-authorization-server`,
    serverMetadata({
      issuer: GOOGLE_ISSUER,
      authorization_endpoint: `${GOOGLE_ISSUER}/o/oauth2/v2/auth`,
      token_endpoint: 'https://oauth2.googleapis.com/token',
      registration_endpoint: undefined,
      code_challenge_methods_supported: ['plain', 'S256'],
    }),
  )
  return w
}

const configured = { clientId: 'client-desktop.apps.googleusercontent.com' }

describe('an issuer written with only a trailing slash is the same issuer (F1)', () => {
  it('connects where the resource names https://accounts.google.com/ and the server says https://accounts.google.com', async () => {
    const w = googleWorld()
    const begun = await w.authorization.begin({
      key: keyOf(),
      target: RESOURCE,
      configured,
      redirectUri: REDIRECT,
      initiator: 'alice',
      signal: never,
    })
    if (!('ok' in begun)) throw new Error(JSON.stringify(begun))
    const url = new URL(begun.ok.url)
    expect(url.origin + url.pathname).toBe(`${GOOGLE_ISSUER}/o/oauth2/v2/auth`)
    const pending = await w.records.take(keyOf().tenant, url.searchParams.get('state') ?? '')
    if (!('ok' in pending) || pending.ok === 'absent') throw new Error('no pending')
    expect(pending.ok.issuer).toBe(GOOGLE_ISSUER)
  })

  it('takes away only a lone slash; a path, a query or a slash after a path stays as written', () => {
    expect(canonicalIssuer('https://accounts.google.com/')).toBe('https://accounts.google.com')
    expect(canonicalIssuer('https://accounts.google.com')).toBe('https://accounts.google.com')
    expect(canonicalIssuer('https://a.example/t1')).toBe('https://a.example/t1')
    expect(canonicalIssuer('https://a.example/t1/')).toBe('https://a.example/t1/')
    expect(canonicalIssuer('https://a.example/?x=1')).toBe('https://a.example/?x=1')
  })

  it('a server stating another issuer is still refused', async () => {
    const w = googleWorld()
    w.server.documents.set(
      `${GOOGLE_ISSUER}/.well-known/oauth-authorization-server`,
      serverMetadata({ issuer: ISSUER }),
    )
    const begun = await w.authorization.begin({
      key: keyOf(),
      target: RESOURCE,
      configured,
      redirectUri: REDIRECT,
      initiator: 'alice',
      signal: never,
    })
    expect(begun).toEqual({ failure: 'issuer-mismatch' })
  })
})

describe('a first connection asks for what the endpoint declares (F2)', () => {
  it('asks for the three declared scopes, not the five the resource lists', async () => {
    const w = googleWorld()
    const begun = await w.authorization.begin({
      key: keyOf(),
      target: RESOURCE,
      configured,
      declaredScopes: DECLARED,
      redirectUri: REDIRECT,
      initiator: 'alice',
      signal: never,
    })
    if (!('ok' in begun)) throw new Error(JSON.stringify(begun))
    expect(new URL(begun.ok.url).searchParams.get('scope')).toBe(DECLARED.join(' '))
  })

  it('without a declaration the protocol decides: the challenge first, then all the resource lists', async () => {
    const w = googleWorld()
    const begun = await w.authorization.begin({
      key: keyOf(),
      target: RESOURCE,
      configured,
      redirectUri: REDIRECT,
      initiator: 'alice',
      signal: never,
    })
    if (!('ok' in begun)) throw new Error(JSON.stringify(begun))
    expect(new URL(begun.ok.url).searchParams.get('scope')).toBe(GMAIL_SUPPORTED.join(' '))
  })

  it('the choice as a table', () => {
    expect(scopesToAsk(DECLARED, ['c'], GMAIL_SUPPORTED)).toEqual(DECLARED)
    expect(scopesToAsk(undefined, ['c'], GMAIL_SUPPORTED)).toEqual(['c'])
    expect(scopesToAsk([], ['c'], GMAIL_SUPPORTED)).toEqual(['c'])
    expect(scopesToAsk(undefined, [], GMAIL_SUPPORTED)).toEqual(GMAIL_SUPPORTED)
    expect(scopesToAsk(undefined, [], [])).toEqual([])
  })
})

describe('the client a plugin brings for an issuer is used when the endpoint has none (F5)', () => {
  const shared = [
    { issuer: `${GOOGLE_ISSUER}/`, clientId: 'plugin-client.apps.googleusercontent.com' },
  ]

  it('picks the shared client whose issuer is the server, the lone slash not counting', async () => {
    const w = googleWorld()
    const begun = await w.authorization.begin({
      key: keyOf(),
      target: RESOURCE,
      sharedClients: shared,
      redirectUri: REDIRECT,
      initiator: 'alice',
      signal: never,
    })
    if (!('ok' in begun)) throw new Error(JSON.stringify(begun))
    expect(new URL(begun.ok.url).searchParams.get('client_id')).toBe(
      'plugin-client.apps.googleusercontent.com',
    )
  })

  it("the endpoint's own client wins over the shared one", async () => {
    const w = googleWorld()
    const begun = await w.authorization.begin({
      key: keyOf(),
      target: RESOURCE,
      configured,
      sharedClients: shared,
      redirectUri: REDIRECT,
      initiator: 'alice',
      signal: never,
    })
    if (!('ok' in begun)) throw new Error(JSON.stringify(begun))
    expect(new URL(begun.ok.url).searchParams.get('client_id')).toBe(configured.clientId)
  })

  it('a shared client for another issuer is not used: without registration the connection cannot begin', async () => {
    const w = googleWorld()
    const begun = await w.authorization.begin({
      key: keyOf(),
      target: RESOURCE,
      sharedClients: [{ issuer: 'https://login.example', clientId: 'other' }],
      redirectUri: REDIRECT,
      initiator: 'alice',
      signal: never,
    })
    expect(begun).toEqual({ failure: 'no-registration' })
  })
})
