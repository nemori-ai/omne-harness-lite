import { sessionProtocol } from '@omne-harness/session-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import { describe, expect, it } from 'vitest'
import {
  addressOf,
  routeKeyOf,
  routesOf,
  startsOf,
  tenantCallOf,
  unitNamed,
  unitOf,
  type RouteDeclaration,
} from '../src/route-request.ts'

const declaration: RouteDeclaration = {
  address: 'sessions/v1/send-input',
  field: 'session',
  commits: true,
}

describe('the address a request names and the unit it belongs to', () => {
  it('reads the protocol, its major version and the operation from the path', () => {
    expect(addressOf('/api/sessions/v1/send-input')).toBe('sessions/v1/send-input')
    expect(addressOf('/api/sessions/v12/observe-stream?x=1')).toBe('sessions/v12/observe-stream')
    expect(addressOf('/api/sessions/v12/observe/stream')).toBeUndefined()
    expect(addressOf('/api/sessions/send-input')).toBeUndefined()
    expect(addressOf('/api/sessions/v0/send-input')).toBeUndefined()
    expect(addressOf('/other/sessions/v1/send-input')).toBeUndefined()
  })

  it('takes the route field from the body under the acting tenant of the request', () => {
    const tenantText =
      '{"organization":"org_1agv4vfym4e07zx6k6nt7md0nr","account":"acc_znvan1y6t8hz4rr91pmkan1cx4"}'
    const body = Buffer.from(JSON.stringify({ session: 'a'.repeat(64), text: 'hi' }))
    expect(routeKeyOf(declaration, { 'omne-acting-tenant': tenantText }, body)).toBe(
      `${tenantText}/${'a'.repeat(64)}`,
    )
    expect(routeKeyOf(declaration, {}, body)).toBe(`/${'a'.repeat(64)}`)
  })

  it('says nothing when the body is not JSON, the field is missing, or the value is not a string', () => {
    expect(routeKeyOf(declaration, {}, Buffer.from('not json'))).toBeUndefined()
    expect(routeKeyOf(declaration, {}, Buffer.from('{}'))).toBeUndefined()
    expect(routeKeyOf(declaration, {}, Buffer.from('{"session":7}'))).toBeUndefined()
    expect(routeKeyOf(declaration, {}, Buffer.from('{"session":""}'))).toBeUndefined()
  })
})

describe('the tenant and session a routed call names', () => {
  const text = JSON.stringify({
    organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
    account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
  })
  const tenant = readTenantText(text)
  if (tenant === undefined) throw new Error('the fixture tenant must read')
  const named = (extra: Partial<RouteDeclaration>): RouteDeclaration => ({
    ...declaration,
    ...extra,
  })

  it('reads the tenant of the body as the text storage keeps it under', () => {
    expect(unitOf(named({ tenantField: 'tenant' }), {}, { session: 's-1', tenant })).toEqual({
      tenant: text,
      session: 's-1',
    })
    expect(unitOf(named({ tenantField: 'tenant' }), {}, { session: 's-1', tenant: text })).toEqual({
      tenant: text,
      session: 's-1',
    })
  })

  it('falls back to the acting tenant of the request when the body names none', () => {
    expect(
      unitOf(named({ tenantField: 'tenant' }), { 'omne-acting-tenant': text }, { session: 's-1' }),
    ).toEqual({ tenant: text, session: 's-1' })
    expect(unitOf(declaration, { 'omne-acting-tenant': text }, { session: 's-1' })).toEqual({
      tenant: text,
      session: 's-1',
    })
  })

  it('says nothing when the session or the tenant cannot be read', () => {
    expect(unitOf(named({ tenantField: 'tenant' }), {}, { session: 's-1' })).toBeUndefined()
    expect(
      unitOf(named({ tenantField: 'tenant' }), {}, { session: 's-1', tenant: 7 }),
    ).toBeUndefined()
    expect(unitOf(named({ tenantField: 'tenant' }), {}, { tenant })).toBeUndefined()
    expect(unitOf(declaration, {}, { session: 's-1' })).toBeUndefined()
  })
})

describe('the unit a route key names', () => {
  const text = JSON.stringify({
    organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
    account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
  })

  it('is the unit the worker holds for a request under that key', () => {
    const body = { session: 's-1' }
    const headers = { 'omne-acting-tenant': text }
    const key = routeKeyOf(declaration, headers, Buffer.from(JSON.stringify(body)))
    expect(key).toBe(`${text}/s-1`)
    expect(unitNamed(key)).toEqual(unitOf(declaration, headers, body))
    expect(unitNamed(key)).toEqual({ tenant: text, session: 's-1' })
  })

  it('takes the tenant the body names, the way the worker holds the unit', () => {
    const routed: RouteDeclaration = { ...declaration, tenantField: 'tenant' }
    const body = { session: 's-1', tenant: JSON.parse(text) as unknown }
    const key = routeKeyOf(routed, {}, Buffer.from(JSON.stringify(body)))
    expect(key).toBe(`${text}/s-1`)
    expect(unitNamed(key)).toEqual({ tenant: text, session: 's-1' })
  })

  it('names nothing when the key carries no tenant, no session, or is not a key', () => {
    expect(unitNamed('/s-1')).toBeUndefined()
    expect(unitNamed(`${text}/`)).toBeUndefined()
    expect(unitNamed('not a tenant/s-1')).toBeUndefined()
    expect(unitNamed(undefined)).toBeUndefined()
  })
})

describe('the operations of a protocol that start a session', () => {
  it('are the commits whose body names no session and whose success names one', () => {
    expect(startsOf(sessionProtocol)).toContain('session/v1/create-session')
    expect(startsOf(sessionProtocol)).not.toContain('session/v1/query-create-session')
    expect(startsOf(sessionProtocol)).not.toContain('session/v1/send-input')
  })

  it('are none in a protocol whose successes name no session', () => {
    expect(startsOf({ name: 'thing', major: 1, operations: {} } as never)).toEqual([])
  })
})

describe('the declarations a mounted protocol gives', () => {
  const routes = () => routesOf(sessionProtocol)
  const at = (name: string) => routes().find(route => route.address === `session/v1/${name}`)

  it('routes every operation whose body names a session under that session', () => {
    expect(at('send-input')).toEqual({
      address: 'session/v1/send-input',
      field: 'session',
      tenantField: 'tenant',
      commits: true,
    })
    expect(at('read-history')).toMatchObject({ field: 'session', commits: false })
    expect(at('cancel-run')).toMatchObject({ field: 'session', commits: true })
    expect(at('observe-session')).toMatchObject({ field: 'session', commits: false })
  })

  it('routes an observation by the session its open names, at the address the entry serves it under', () => {
    expect(at('observe-session')).toEqual({
      address: 'session/v1/observe-session',
      field: 'session',
      tenantField: 'tenant',
      commits: false,
    })
    expect(addressOf('/api/session/v1/observe-session')).toBe('session/v1/observe-session')
  })

  it('declares only addresses of the one shape the entry serves: protocol, major, one name', () => {
    const declared = routes().map(route => route.address)
    expect(declared.length).toBeGreaterThan(10)
    expect(declared.filter(address => addressOf(`/api/${address}`) !== address)).toEqual([])
    expect(declared.filter(address => address.split('/').length !== 3)).toEqual([])
  })

  it('leaves a creation and the listings unrouteable: their body names no session', () => {
    expect(at('create-session')).toBeUndefined()
    expect(at('list-sessions')).toBeUndefined()
    expect(at('search-history')).toBeUndefined()
    expect(at('query-create-session')).toBeUndefined()
  })
})

describe('what names nothing to route by', () => {
  const tenantA =
    '{"organization":"org_1agv4vfym4e07zx6k6nt7md0nr","account":"acc_znvan1y6t8hz4rr91pmkan1cx4"}'
  const tenantB =
    '{"organization":"org_1agv4vfym4e07zx6k6nt7md0nr","account":"acc_00000000000000000000000002"}'

  it('takes a path only under the api, with a named protocol, a major version and one name', () => {
    const none = [
      'api/sessions/v1/send-input',
      '/x/api/sessions/v1/send-input',
      '/api/sessions/v1',
      '/api/sessions/v1/',
      '/api/sessions/v1/a/b/c',
      '/api/9sessions/v1/send',
      '/api/!sessions/v1/send',
      '/api/sessions!/v1/send',
      '/api/ses_sions/v1/send',
      '/api/sessions/xv1/send',
      '/api/sessions/v1x/send',
      '/api/sessions/v01/send',
      '/api/sessions/v1/send/in_put',
      '/api/sessions/v1/9a/b',
      '/api/s/v9/a/b',
    ]
    for (const path of none) expect(addressOf(path), path).toBeUndefined()
    expect(addressOf('/api/s/v9/a')).toBe('s/v9/a')
  })

  it('reads no route key from a body that is JSON and not an object', () => {
    for (const body of ['null', '5', 'true'])
      expect(routeKeyOf(declaration, {}, Buffer.from(body)), body).toBeUndefined()
  })

  it('takes the tenant the body names before the acting tenant, and the acting tenant when the body names none it can read', () => {
    const routed: RouteDeclaration = { ...declaration, tenantField: 'tenant' }
    const headers = { 'omne-acting-tenant': tenantB }
    const key = (tenant: unknown) =>
      routeKeyOf(routed, headers, Buffer.from(JSON.stringify({ session: 's-1', tenant })))
    expect(key(JSON.parse(tenantA))).toBe(`${tenantA}/s-1`)
    expect(key(tenantA)).toBe(`${tenantA}/s-1`)
    expect(key({ organization: 'not an organization' })).toBe(`${tenantB}/s-1`)
    expect(key(7)).toBe(`${tenantB}/s-1`)
    expect(key(null)).toBe(`${tenantB}/s-1`)
  })

  it('names no unit for a body that is not an object, has no session, or has no tenant to go under', () => {
    const headers = { 'omne-acting-tenant': tenantA }
    expect(unitOf(declaration, headers, null)).toBeUndefined()
    expect(unitOf(declaration, headers, 'text')).toBeUndefined()
    expect(unitOf(declaration, headers, { session: '' })).toBeUndefined()
    expect(unitOf(declaration, {}, { session: 's-1' })).toBeUndefined()
    expect(unitOf(declaration, headers, { session: 's-1' })).toEqual({
      tenant: tenantA,
      session: 's-1',
    })
    const routed: RouteDeclaration = { ...declaration, tenantField: 'tenant' }
    expect(unitOf(routed, headers, { session: 's-1', tenant: readTenantText(tenantB) })).toEqual({
      tenant: tenantB,
      session: 's-1',
    })
    expect(unitOf(routed, headers, { session: 's-1', tenant: 7 })).toEqual({
      tenant: tenantA,
      session: 's-1',
    })
  })

  it('takes a call for a call of its tenant when it belongs to no session and starts none: the tenant its body names, as bytes on the wire or as the entry read it, else the acting one', () => {
    const plain = { unit: undefined, starts: false }
    const acting = { 'omne-acting-tenant': tenantB }
    const onTheWire = (tenant: unknown) => Buffer.from(JSON.stringify({ tenant }))
    expect(tenantCallOf(plain, acting, onTheWire(tenantA))).toBe(tenantA)
    expect(tenantCallOf(plain, acting, onTheWire(JSON.parse(tenantA)))).toBe(tenantA)
    expect(tenantCallOf(plain, acting, { tenant: readTenantText(tenantA) })).toBe(tenantA)
    expect(tenantCallOf(plain, {}, { tenant: tenantA })).toBe(tenantA)
    expect(tenantCallOf(plain, acting, {})).toBe(tenantB)
    expect(tenantCallOf(plain, acting, { tenant: 7 })).toBe(tenantB)
    expect(tenantCallOf(plain, acting, Buffer.from('not json'))).toBe(tenantB)
    expect(tenantCallOf(plain, acting, null)).toBe(tenantB)
  })

  it('takes no call for a call of a tenant when it belongs to a session, starts one, or names no tenant it can read', () => {
    const acting = { 'omne-acting-tenant': tenantA }
    expect(tenantCallOf({ unit: `${tenantA}/s-1`, starts: false }, acting, {})).toBeUndefined()
    expect(tenantCallOf({ unit: undefined, starts: true }, acting, {})).toBeUndefined()
    expect(tenantCallOf({ unit: undefined, starts: false }, {}, {})).toBeUndefined()
    expect(
      tenantCallOf({ unit: undefined, starts: false }, { 'omne-acting-tenant': 'nobody' }, {}),
    ).toBeUndefined()
  })

  const text = (kind: string) => ({ rule: { kind } })
  const body = (fields: unknown, kind = 'object') => ({ body: { rule: { kind, fields } } })
  const either = (...rules: unknown[]) => ({ body: { rule: { kind: 'one-of', rules } } })

  it('routes an operation only when every form of its body names the session as a text', () => {
    const contract = {
      name: 'thing',
      major: 2,
      operations: {
        plain: body({ session: text('session') }),
        'with-tenant': body({ session: text('text-64'), tenant: text('tenant') }),
        'tenant-not-text': body({ session: text('string'), tenant: text('number') }),
        numbered: body({ session: text('number') }),
        'kind-not-named': body({ session: { rule: {} } }),
        'rule-not-an-object': body({ session: { rule: 'text' } }),
        'field-not-an-object': body({ session: 'text' }),
        'no-fields': { body: { rule: { kind: 'object' } } },
        'not-an-object': body({ session: text('string') }, 'list'),
        'no-body': {},
        'no-rule': { body: {} },
        either: either(
          { kind: 'object', fields: { session: text('string') } },
          { kind: 'object', fields: { session: text('text') } },
        ),
        'either-not': either(
          { kind: 'object', fields: { session: text('string') } },
          { kind: 'object', fields: { other: text('string') } },
        ),
        'either-none': { body: { rule: { kind: 'one-of', rules: 'none' } } },
      },
      observations: {
        watch: { open: { rule: { kind: 'object', fields: { session: text('any-text') } } } },
        all: { open: { rule: { kind: 'object', fields: {} } } },
      },
    }
    expect(routesOf(contract as never)).toEqual([
      { address: 'thing/v2/plain', field: 'session', commits: false },
      { address: 'thing/v2/with-tenant', field: 'session', tenantField: 'tenant', commits: false },
      { address: 'thing/v2/tenant-not-text', field: 'session', commits: false },
      { address: 'thing/v2/either', field: 'session', commits: false },
      { address: 'thing/v2/watch', field: 'session', commits: false },
    ])
  })

  it('reads a field as a text only for the kinds that are texts', () => {
    const routed = (kind: string) =>
      routesOf({
        name: 'thing',
        major: 1,
        operations: { op: body({ session: text(kind) }) },
      } as never).length
    expect(['string', 'text', 'tenant', 'session', 'any-text', 'text-any'].map(routed)).toEqual([
      1, 1, 1, 1, 1, 1,
    ])
    expect(['number', 'context', 'a-text', ''].map(routed)).toEqual([0, 0, 0, 0])
  })

  it('gives no routes for a contract with no observations', () => {
    expect(routesOf({ name: 'thing', major: 1, operations: {} } as never)).toEqual([])
  })
})
