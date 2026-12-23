import type { Outbound } from '@omne-harness/plugin-protocol'
import { describe, expect, it } from 'vitest'
import {
  answered,
  credentialValue,
  hostDeclared,
  outgoing,
  readRequest,
} from '../../../src/rows/plugin-outbound/request.ts'

const LIMIT = 16
const invalid = (why: string) => ({
  kind: 'refused',
  answer: { outcome: 'refused', reason: `invalid-request: ${why}` },
})

describe('reading a request the code wrote', () => {
  const rows: readonly (readonly [string, unknown, unknown])[] = [
    [
      'a whole request',
      {
        method: 'POST',
        host: 'API.example.com:8443',
        path: '/v1/items?after=3',
        headers: { accept: 'application/json' },
        body: 'hi',
        credential: 'token',
      },
      {
        kind: 'read',
        request: {
          method: 'POST',
          host: 'api.example.com:8443',
          path: '/v1/items?after=3',
          headers: { accept: 'application/json' },
          body: 'hi',
          credential: 'token',
        },
      },
    ],
    [
      'the least of one',
      { method: 'GET', host: 'a.example', path: '/' },
      { kind: 'read', request: { method: 'GET', host: 'a.example', path: '/', headers: {} } },
    ],
    ['not an object', 'GET /', invalid('the request is not an object')],
    [
      'a method of none of six',
      { method: 'get', host: 'a', path: '/' },
      invalid('the method is not one of GET, HEAD, POST, PUT, PATCH, DELETE'),
    ],
    ['no host', { method: 'GET', host: '', path: '/' }, invalid('host is not text')],
    [
      'a path without /',
      { method: 'GET', host: 'a', path: 'x' },
      invalid('path does not start with one /'),
    ],
    [
      'a path of another host',
      { method: 'GET', host: 'a', path: '//b/x' },
      invalid('path does not start with one /'),
    ],
    [
      'a path with a space',
      { method: 'GET', host: 'a', path: '/a b' },
      invalid('path has a space, a control character or a #'),
    ],
    [
      'headers of a number',
      { method: 'GET', host: 'a', path: '/', headers: { accept: 1 } },
      invalid('the header accept is not text'),
    ],
    [
      'a header the host sets',
      { method: 'GET', host: 'a', path: '/', headers: { Host: 'b' } },
      invalid('the header host is set by the host, not by the code'),
    ],
    [
      'a proxy header',
      { method: 'GET', host: 'a', path: '/', headers: { 'Proxy-Authorization': 'x' } },
      invalid('the header proxy-authorization is set by the host, not by the code'),
    ],
    [
      'a header value with a line break',
      { method: 'GET', host: 'a', path: '/', headers: { 'x-a': 'b\r\nhost: c' } },
      invalid('the header x-a has a line break in its value'),
    ],
    [
      'a header name that is no token',
      { method: 'GET', host: 'a', path: '/', headers: { 'a b': 'c' } },
      invalid('"a b" is not a header name'),
    ],
    [
      'a body on a GET',
      { method: 'GET', host: 'a', path: '/', body: 'x' },
      invalid('a GET request has no body'),
    ],
    [
      'a body over the limit',
      { method: 'POST', host: 'a', path: '/', body: 'é'.repeat(9) },
      {
        kind: 'refused',
        answer: { outcome: 'refused', reason: 'body-too-large: the request body is over 16 bytes' },
      },
    ],
    [
      'a credential that is not a name',
      { method: 'GET', host: 'a', path: '/', credential: '' },
      invalid('credential is not the name of a credential'),
    ],
  ]
  for (const [what, input, read] of rows)
    it(what, () => expect(readRequest(input as never, LIMIT)).toEqual(read))
})

describe('whether a host was declared', () => {
  const outbound: Outbound = { hosts: ['api.example.com', '127.0.0.1:8080'] }
  const rows: readonly (readonly [string, boolean])[] = [
    ['api.example.com', true],
    ['API.Example.com', true],
    ['api.example.com:443', false],
    ['127.0.0.1:8080', true],
    ['127.0.0.1', false],
    ['127.0.0.1:8081', false],
    ['example.com', false],
    ['evil.api.example.com', false],
  ]
  for (const [host, declared] of rows)
    it(`${host}: ${String(declared)}`, () => expect(hostDeclared(host, outbound)).toBe(declared))
  it('a plugin that declared no outbound has no host', () =>
    expect(hostDeclared('api.example.com', undefined)).toBe(false))
})

describe('the request as it leaves', () => {
  const request = {
    method: 'GET',
    host: 'api.example.com',
    path: '/v1?q=1',
    headers: { Authorization: 'mine', accept: '*/*' },
  } as const
  it('goes by https, the credential in place of the code header of its name', () =>
    expect(outgoing(request, { header: 'authorization', value: 'Bearer s3' })).toEqual({
      url: 'https://api.example.com/v1?q=1',
      method: 'GET',
      headers: { accept: '*/*', authorization: 'Bearer s3' },
    }))
  it.each([
    ['/v1', '/v1?key=s%263%2F'],
    ['/v1?', '/v1?key=s%263%2F'],
    ['/v1?q=a%2Cb&n', '/v1?q=a%2Cb&n&key=s%263%2F'],
    ['/v1?key=mine&q=1&k%65y=mine', '/v1?q=1&key=s%263%2F'],
    ['/v1?q=1&keys=2', '/v1?q=1&keys=2&key=s%263%2F'],
  ])(
    '%s: the credential in place of the code parameter of its name, the rest as written',
    (path, left) =>
      expect(outgoing({ ...request, path }, { query: 'key', value: 's&3/' })).toEqual({
        url: `https://api.example.com${left}`,
        method: 'GET',
        headers: request.headers,
      }),
  )
  it('goes by plain http to this machine alone, the code headers kept without a credential', () =>
    expect(outgoing({ ...request, host: '127.0.0.1:9', body: 'b', method: 'POST' })).toEqual({
      url: 'http://127.0.0.1:9/v1?q=1',
      method: 'POST',
      headers: { Authorization: 'mine', accept: '*/*' },
      body: 'b',
    }))
  it('the secret goes where the one {} of the format is', () =>
    expect(credentialValue('Bearer {}', 'a$&b')).toBe('Bearer a$&b'))
})

describe('the answer the code reads', () => {
  const bytes = new TextEncoder().encode('ok')
  it('leaves out set-cookie and any header with the secret in it', () =>
    expect(
      answered(
        {
          status: 200,
          headers: [
            ['Content-Type', 'text/plain'],
            ['set-cookie', 'a=b'],
            ['x-echo', 'Bearer s3cret'],
          ],
          bytes,
        },
        's3cret',
      ),
    ).toEqual({
      outcome: 'done',
      value: { status: 200, headers: { 'content-type': 'text/plain' }, body: 'ok' },
    }))
  it('leaves the secret out of an address it is told again in, as written and as encoded', () =>
    expect(
      answered(
        {
          status: 302,
          headers: [
            ['location', 'https://a.example/next?key=s%263'],
            ['x-page', '2'],
          ],
          bytes: new TextEncoder().encode('{"next":"/v1?key=s%263&page=2","key":"s&3"}'),
        },
        's&3',
      ),
    ).toEqual({
      outcome: 'done',
      value: {
        status: 302,
        headers: { 'x-page': '2' },
        body: '{"next":"/v1?key=***&page=2","key":"***"}',
      },
    }))
  it('gives a body that is not UTF-8 in base64', () =>
    expect(answered({ status: 302, headers: [], bytes: new Uint8Array([0xff, 0x00]) })).toEqual({
      outcome: 'done',
      value: { status: 302, headers: {}, body: '/wA=', encoding: 'base64' },
    }))
})
