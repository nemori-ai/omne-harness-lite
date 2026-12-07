import { sessionProtocol } from '@omne-harness/session-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import { describe, expect, it } from 'vitest'
import {
  addressOf,
  routeKeyOf,
  routesOf,
  unitNamed,
  unitOf,
  type RouteDeclaration,
} from '../src/route-request.ts'

const declaration: RouteDeclaration = {
  address: 'sessions/v1/send-input',
  field: 'session',
}

describe('the address a request names and the unit it belongs to', () => {
  it('reads the protocol, its major version and the operation from the path', () => {
    expect(addressOf('/api/sessions/v1/send-input')).toBe('sessions/v1/send-input')
    expect(addressOf('/api/sessions/v12/observe/stream?x=1')).toBe('sessions/v12/observe/stream')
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

describe('the declarations a mounted protocol gives', () => {
  const routes = routesOf(sessionProtocol)
  const at = (name: string) => routes.find(route => route.address === `session/v1/${name}`)

  it('routes every operation whose body names a session under that session', () => {
    expect(at('send-input')).toEqual({
      address: 'session/v1/send-input',
      field: 'session',
      tenantField: 'tenant',
    })
    expect(at('read-history')).toMatchObject({ field: 'session' })
    expect(at('cancel-run')).toMatchObject({ field: 'session' })
    expect(
      routes.find(route => route.address === 'session/v1/observe/observe-session')?.field,
    ).toBe('session')
  })

  it('leaves a creation and the listings unrouteable: their body names no session', () => {
    expect(at('create-session')).toBeUndefined()
    expect(at('list-sessions')).toBeUndefined()
    expect(at('search-history')).toBeUndefined()
    expect(at('query-create-session')).toBeUndefined()
  })
})
