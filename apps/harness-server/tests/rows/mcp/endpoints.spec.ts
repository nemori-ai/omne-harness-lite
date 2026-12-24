import { expect, it } from 'vitest'
import { inProcessPrincipalAuthority } from '@omne-harness/identity'
import {
  accountCodec,
  organizationCodec,
  tenant,
  tenantCodec,
  type TenantId,
} from '@omne-harness/legal-identity'
import type { EndpointRef } from '@omne-harness/mcp-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { mcpNotificationPrincipalOf } from '../../../src/entry/principals.ts'
import { LOGIN_WORK_OWNER } from '../../../src/rows/authorization/principals.ts'
import { credentialBinding } from '../../../src/rows/mcp/credential.ts'
import {
  createEndpointAdoption,
  createEndpointEligibility,
  heldEndpointRefs,
  programCallsOpen,
  type CredentialPresence,
  type EndpointFacts,
  type PlacedEndpoint,
} from '../../../src/rows/mcp/endpoints.ts'
import { isNotificationAdapter } from '../../../src/rows/mcp/principal-key.ts'
import { fixtureEnv } from '../../entry/support.ts'

function tenantOf(last: string): TenantId {
  const organization = organizationCodec.parse(`org_0123456789abcdefghjkmnpqr${last}`)
  const account = accountCodec.parse(`acc_0123456789abcdefghjkmnpqr${last}`)
  if (!organization.ok || !account.ok) throw new TypeError('bad tenant sample')
  return tenant(organization.value, account.value)
}

const home = tenantOf('s')
const text = (value: string) => ({ kind: 'string', value })
const ref = { name: 'docs', holding: 'held-docs' } as unknown as EndpointRef

function factsWith(
  presence: () => Outcome<CredentialPresence, 'unknown'>,
  auth: 'static' | 'oauth' = 'static',
): EndpointFacts {
  const held = {
    kind: 'holding',
    holding: {
      name: 'docs',
      holdingRef: 'held-docs',
      revision: '1',
      ownerRevision: '1',
      enabled: true,
      state: 'held',
    },
    selected: {
      version: 'v1',
      ownerRevision: '1',
      body: {
        kind: 'object',
        entries: [
          { key: 'name', value: text('docs') },
          { key: 'transport', value: text('streamable-http') },
          { key: 'auth', value: text(auth) },
        ],
      },
    },
  }
  return {
    placed: async () => succeed([]),
    assets: async () =>
      ({
        readHeldCapability: async () => held,
        listHeld: async () => ({ kind: 'page', items: [], next: null }),
      }) as never,
    settings: async () =>
      new Map([
        ['target', { kind: 'set', value: 'https://peer.example/mcp', revision: '2' }],
        ['connect-timeout', { kind: 'unset', revision: '0' }],
        ['credential', { kind: 'secret', revision: '0' }],
        ['client-id', { kind: 'unset', revision: '0' }],
      ]),
    credential: async () => presence(),
    placedCredential: async () => {
      throw new Error('an endpoint the tenant holds keeps its credential under its own settings')
    },
  }
}

it('a secured endpoint adopts its credential once one is kept, and its revision moves with it', async () => {
  let presence: CredentialPresence = { bound: false, revision: 'unbound' }
  const adoption = createEndpointAdoption(factsWith(() => succeed(presence)))
  const asker = { principal: null, tenant: home }
  const before = await adoption.endpoint(asker, ref)
  if (!('ok' in before) || before.ok === 'not-adopted') throw new Error(JSON.stringify(before))
  expect(before.ok.settings.credential).toEqual({ kind: 'absent' })

  presence = { bound: true, revision: '2026-11-23T15:00:00Z' }
  const after = await adoption.endpoint(asker, ref)
  if (!('ok' in after) || after.ok === 'not-adopted') throw new Error(JSON.stringify(after))
  expect(after.ok.settings.credential).toEqual({
    kind: 'value',
    value: credentialBinding('held-docs', 'docs'),
  })
  expect(after.ok.revision).not.toBe(before.ok.revision)
})

it('an OAuth endpoint always hands MCP the binding of its grant; the credential a person types is not asked (C204)', async () => {
  const adoption = createEndpointAdoption(
    factsWith(() => {
      throw new Error('the typed credential is not asked')
    }, 'oauth'),
  )
  const adopted = await adoption.endpoint({ principal: null, tenant: home }, ref)
  if (!('ok' in adopted) || adopted.ok === 'not-adopted') throw new Error(JSON.stringify(adopted))
  expect(adopted.ok.settings.credential).toEqual({
    kind: 'value',
    value: credentialBinding('held-docs', 'docs', 'oauth'),
  })
})

it('an endpoint whose credential cannot be told is not known, not adopted without it', async () => {
  const adoption = createEndpointAdoption(factsWith(() => fail('unknown')))
  expect(await adoption.endpoint({ principal: null, tenant: home }, ref)).toEqual(fail('unknown'))
})

// MC-26: program calls are open only when the holder set them to true; anything else is not open.
it.each([
  ['set to true', new Map([['program-calls', { kind: 'set', value: true, revision: '3' }]]), true],
  [
    'set to false',
    new Map([['program-calls', { kind: 'set', value: false, revision: '3' }]]),
    false,
  ],
  [
    'set to a text',
    new Map([['program-calls', { kind: 'set', value: 'true', revision: '3' }]]),
    false,
  ],
  ['not set', new Map([['program-calls', { kind: 'unset', revision: '0' }]]), false],
  ['not among the settings', new Map(), false],
  ['not readable', 'unknown', false],
] as const)('program calls of an endpoint whose setting is %s', async (_state, items, open) => {
  const settings = (async () => items) as EndpointFacts['settings']
  expect(await programCallsOpen({ settings }, home, 'docs')).toBe(open)
})

// C16: an endpoint a plugin put is the plugin and the key; its settings are the plugin's declaration for it.
const bodyOf = (auth: string) => ({
  kind: 'object',
  entries: [
    { key: 'name', value: text('notes') },
    { key: 'transport', value: text('streamable-http') },
    { key: 'auth', value: text(auth) },
  ],
})
const placedRef = { name: 'notes', holding: 'plugin:tidy/notes' } as unknown as EndpointRef
function placedFacts(
  placed: Partial<PlacedEndpoint> = {},
  auth = 'none',
  kept: Outcome<CredentialPresence, 'unknown'> = succeed({ bound: false, revision: 'unbound' }),
): EndpointFacts {
  const endpoint = {
    name: 'notes',
    holding: 'plugin:tidy/notes',
    enabled: true,
    revision: 'r1',
    body: bodyOf(auth),
    ...placed,
  } as PlacedEndpoint
  const settings = new Map([
    ['target', { kind: 'set', value: 'https://notes.example/mcp', revision: '1' }],
    ['connect-timeout', { kind: 'set', value: 5000, revision: '1' }],
    ['client-id', { kind: 'unset', revision: '0' }],
  ] as const)
  return {
    placed: async () => succeed([endpoint]),
    assets: async () =>
      ({
        readHeldCapability: async () => ({ kind: 'absent' }),
        listHeld: async () => ({ kind: 'page', items: [], next: null }),
      }) as never,
    settings: async (_tenant, key) => (key === 'plugin:tidy/notes' ? settings : new Map()),
    credential: async () => {
      throw new Error("a plugin's endpoint keeps no credential under settings of its own")
    },
    placedCredential: async (_tenant, holding) => {
      if (auth !== 'static') throw new Error('only a static endpoint asks for a kept credential')
      return holding === 'plugin:tidy/notes' ? kept : fail('unknown')
    },
  }
}

it("lists an endpoint a plugin put, and adopts it with the plugin's settings for it, read by its identity", async () => {
  const facts = placedFacts()
  expect(await heldEndpointRefs(facts, home)).toEqual(succeed([placedRef]))
  const adopted = await createEndpointAdoption(facts).endpoints(
    { principal: null, tenant: home },
    null,
  )
  if (!('ok' in adopted)) throw new Error(JSON.stringify(adopted))
  expect(adopted.ok.map(each => [each.ref, each.settings])).toEqual([
    [
      placedRef,
      {
        target: { kind: 'value', value: 'https://notes.example/mcp' },
        connectTimeout: { kind: 'value', value: 5000 },
        credential: { kind: 'absent' },
      },
    ],
  ])
})

it("a plugin's endpoint nobody gave an address is at the address its body gives as a default; a set address wins", async () => {
  const body = {
    kind: 'object',
    entries: [
      ...(bodyOf('oauth') as { entries: unknown[] }).entries,
      {
        key: 'defaults',
        value: {
          kind: 'object',
          entries: [{ key: 'target', value: text('https://gmailmcp.googleapis.com/mcp/v1') }],
        },
      },
    ],
  }
  const facts = placedFacts({ body } as Partial<PlacedEndpoint>, 'oauth')
  const unset = new Map([
    ['target', { kind: 'unset', revision: '0' }],
    ['connect-timeout', { kind: 'set', value: 5000, revision: '1' }],
    ['client-id', { kind: 'unset', revision: '0' }],
  ] as const)
  const defaulted = { ...facts, settings: async () => unset }
  const adopt = async (f: EndpointFacts) => {
    const adopted = await createEndpointAdoption(f).endpoints(
      { principal: null, tenant: home },
      null,
    )
    if (!('ok' in adopted)) throw new Error(JSON.stringify(adopted))
    return adopted.ok.map(each => each.settings.target)
  }
  expect(await adopt(defaulted)).toEqual([
    { kind: 'value', value: 'https://gmailmcp.googleapis.com/mcp/v1' },
  ])
  expect(await adopt(facts)).toEqual([{ kind: 'value', value: 'https://notes.example/mcp' }])
})

it('a tenant that never registered assets holds no endpoint: only what its plugins put, and no held one is asked of; assets that cannot be had are not known', async () => {
  const none = { ...placedFacts(), assets: async () => 'none' as const }
  expect(await heldEndpointRefs(none, home)).toEqual(succeed([placedRef]))
  const adoption = createEndpointAdoption({ ...none, placed: async () => succeed([]) })
  expect(await adoption.endpoints({ principal: null, tenant: home }, null)).toEqual(succeed([]))
  expect(await adoption.endpoint({ principal: null, tenant: home }, ref)).toEqual(
    succeed('not-adopted'),
  )
  const away = { ...placedFacts(), assets: async () => undefined }
  expect(await heldEndpointRefs(away, home)).toEqual(fail('unknown'))
})

it("binds the grant of a plugin's OAuth endpoint to the plugin and the key; a static one is bound once its credential is kept under the plugin, unset before, and not known while the custody is away", async () => {
  const asker = { principal: null, tenant: home }
  const oauth = await createEndpointAdoption(placedFacts({}, 'oauth')).endpoint(asker, placedRef)
  if (!('ok' in oauth) || oauth.ok === 'not-adopted') throw new Error(JSON.stringify(oauth))
  expect(oauth.ok.settings.credential).toEqual({
    kind: 'value',
    value: credentialBinding('plugin:tidy/notes', 'notes', 'oauth'),
  })
  const adoptedWith = async (kept?: Outcome<CredentialPresence, 'unknown'>) =>
    createEndpointAdoption(placedFacts({}, 'static', kept)).endpoint(asker, placedRef)
  const unbound = await adoptedWith()
  if (!('ok' in unbound) || unbound.ok === 'not-adopted') throw new Error(JSON.stringify(unbound))
  expect(unbound.ok.settings.credential).toEqual({ kind: 'absent' })
  const bound = await adoptedWith(succeed({ bound: true, revision: 'live/1' }))
  if (!('ok' in bound) || bound.ok === 'not-adopted') throw new Error(JSON.stringify(bound))
  expect(bound.ok.settings.credential).toEqual({
    kind: 'value',
    value: credentialBinding('plugin:tidy/notes', 'notes'),
  })
  expect(await adoptedWith(fail('unknown'))).toEqual(fail('unknown'))
})

it('an identity no plugin of the tenant puts now is not adopted and not eligible; a disabled one is refused as disabled', async () => {
  const asker = { principal: null, tenant: home }
  const other = { name: 'notes', holding: 'plugin:other/notes' } as unknown as EndpointRef
  expect(await createEndpointAdoption(placedFacts()).endpoint(asker, other)).toEqual(
    succeed('not-adopted'),
  )
  const principal = {
    kind: 'acting-for-tenant',
    tenant: home,
    work: { owner: 'identity-login', work: 'login-1' },
    actor: { kind: 'system', component: 'identity' },
  }
  const login = { principal, tenant: home } as never
  const eligibility = (placed: Partial<PlacedEndpoint>) =>
    createEndpointEligibility(placedFacts(placed), isNotificationAdapter)
  expect(await eligibility({}).check(login, other)).toEqual({
    kind: 'refused',
    reason: 'not-eligible',
  })
  expect(await eligibility({ enabled: false }).check(login, placedRef)).toEqual({
    kind: 'refused',
    reason: 'disabled',
  })
  const adapter = { principal: mcpNotificationPrincipalOf(fixtureEnv([]).env), tenant: home }
  expect(await eligibility({}).check(adapter, placedRef)).toEqual({ kind: 'granted' })
  expect(await eligibility({ enabled: false }).check(adapter, placedRef)).toEqual({
    kind: 'refused',
    reason: 'disabled',
  })
})

it("one plugin's endpoint is judged and adopted from that endpoint alone, not from every endpoint the plugins put", async () => {
  const asked: unknown[] = []
  const base = placedFacts()
  const facts: EndpointFacts = {
    ...base,
    placed: async (tenant, one) => {
      asked.push(one)
      return base.placed(tenant, one)
    },
  }
  const adapter = { principal: mcpNotificationPrincipalOf(fixtureEnv([]).env), tenant: home }
  expect(
    await createEndpointEligibility(facts, isNotificationAdapter).check(adapter, placedRef),
  ).toEqual({ kind: 'granted' })
  await createEndpointAdoption(facts).endpoint({ principal: null, tenant: home }, placedRef)
  expect(asked).toEqual([placedRef, placedRef])
})

// The notification adapter uses an endpoint as the tenant it is asked for does: held by that tenant and enabled.
it('who may use a held endpoint: each principal against each fact of the endpoint, the tenant always the asked one', async () => {
  const other = tenantOf('t')
  const { env } = fixtureEnv([])
  const authority = inProcessPrincipalAuthority()
  const loginOf = (of: TenantId) => {
    const actor = authority.issuer.issueSystem({ component: 'identity' })
    if (!('ok' in actor)) throw new Error(JSON.stringify(actor))
    const login = authority.issuer.issueActingForTenant({
      actor: actor.ok,
      tenant: of,
      work: { owner: LOGIN_WORK_OWNER, work: 'login-1' },
    })
    if (!('ok' in login)) throw new Error(JSON.stringify(login))
    return login.ok
  }
  const another = authority.issuer.issueSystem({ component: 'tenant-domain-scanner' })
  if (!('ok' in another)) throw new Error(JSON.stringify(another))
  const principals = {
    'login of the tenant': loginOf(home),
    'login of another tenant': loginOf(other),
    'notification adapter': mcpNotificationPrincipalOf(env),
    'another system principal': another.ok,
    'a value no one issued': { kind: 'stranger' },
  }
  const holding = (enabled: boolean) => ({
    kind: 'holding',
    holding: { name: 'docs', holdingRef: 'held-docs', enabled, state: 'held' },
  })
  const homeFacts = {
    'held and enabled': () => holding(true),
    'held and disabled': () => holding(false),
    'not held': () => ({ kind: 'absent' }),
    unreadable: () => ({ kind: 'rejected', reason: 'unavailable' }),
  }
  const encoded = tenantCodec.encode(home)
  if (!encoded.ok) throw new Error('bad tenant sample')
  const homeRef = encoded.value
  const factsOf = (read: () => object): EndpointFacts =>
    ({
      placed: async () => succeed([]),
      assets: async (tenantRef: string) => ({
        readHeldCapability: async () => (tenantRef === homeRef ? read() : holding(true)),
      }),
    }) as never
  const table: Record<string, Record<string, unknown>> = {}
  for (const [who, principal] of Object.entries(principals)) {
    table[who] = {}
    for (const [fact, read] of Object.entries(homeFacts))
      table[who][fact] = await createEndpointEligibility(
        factsOf(read),
        isNotificationAdapter,
      ).check({ principal, tenant: home }, ref)
  }
  const granted = { kind: 'granted' }
  const disabled = { kind: 'refused', reason: 'disabled' }
  const refused = { kind: 'refused', reason: 'not-eligible' }
  const unknown = { kind: 'unknown' }
  const allRefused = {
    'held and enabled': refused,
    'held and disabled': refused,
    'not held': refused,
    unreadable: refused,
  }
  expect(table).toEqual({
    'login of the tenant': {
      'held and enabled': granted,
      'held and disabled': disabled,
      'not held': refused,
      unreadable: unknown,
    },
    'login of another tenant': allRefused,
    'notification adapter': {
      'held and enabled': granted,
      'held and disabled': disabled,
      'not held': refused,
      unreadable: unknown,
    },
    'another system principal': allRefused,
    'a value no one issued': allRefused,
  })
})
