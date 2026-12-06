import { sessionProtocol } from '@omne-harness/session-protocol'
import { describe, expect, it } from 'vitest'
import { addressOf, routeKeyOf, routesOf, type RouteDeclaration } from '../src/route-request.ts'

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
    const body = Buffer.from(JSON.stringify({ session: 'a'.repeat(64), text: 'hi' }))
    expect(routeKeyOf(declaration, { 'omne-acting-tenant': 'tenant/x' }, body)).toBe(
      `tenant/x/${'a'.repeat(64)}`,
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
