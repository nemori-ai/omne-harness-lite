import { misfit, type Shape } from '@omne-harness/shape'
import { describe, expect, it } from 'vitest'
import {
  BEARER,
  placedValue,
  placementFaultText,
  placementFields,
  readPlacement,
  withParameter,
} from '@omne-harness/credential-place'

describe('a placement is one place and one format', () => {
  it.each([
    [{ header: 'X-api-key', format: '{}' }],
    [{ query: 'key', format: '{}' }],
    [{ ...BEARER }],
  ])('%o is read as written', written => {
    expect(readPlacement(written)).toEqual({ kind: 'read', placement: written })
  })

  it.each([
    ['no place', { format: '{}' }, ' does not say one of header and query'],
    [
      'two places',
      { header: 'a', query: 'b', format: '{}' },
      ' does not say one of header and query',
    ],
    [
      'a name no header has',
      { header: 'a b', format: '{}' },
      '.header is not the name of a request header',
    ],
    [
      'a header that is not text',
      { header: 1, format: '{}' },
      '.header is not the name of a request header',
    ],
    [
      'a header of the host',
      { header: 'Cookie', format: '{}' },
      '.header names cookie, a header the host keeps for itself',
    ],
    [
      'a proxy header',
      { header: 'Proxy-Auth', format: '{}' },
      '.header names proxy-auth, a header the host keeps for itself',
    ],
    [
      'a name no parameter has',
      { query: 'a=b', format: '{}' },
      '.query is not the name of a parameter of an address',
    ],
    ['no format', { query: 'key' }, '.format does not have one {} where the value goes'],
    [
      'a format with nowhere to write',
      { query: 'key', format: 'x' },
      '.format does not have one {} where the value goes',
    ],
    [
      'a format with two',
      { query: 'key', format: '{}{}' },
      '.format does not have one {} where the value goes',
    ],
    [
      'a field that is not of a placement',
      { query: 'key', format: '{}', prefix: 'x' },
      '.prefix is not a field of a credential',
    ],
  ])('%s is refused with where and why', (_, written, fault) => {
    const read = readPlacement(written)
    expect(read.kind === 'refused' && placementFaultText(read.fault)).toBe(fault)
  })

  it('what is read fits the declared shape', () => {
    const shape: Shape = { kind: 'object', fields: placementFields }
    expect(misfit(shape, { header: 'X-api-key', format: '{}' })).toBeNull()
    expect(misfit(shape, { query: 'key', format: '{}' })).toBeNull()
    expect(misfit(shape, { query: 'key' })).not.toBeNull()
  })
})

it.each([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
  'cookie',
  'proxy-authorization',
])(
  'a secret is never placed in %s, a header the host keeps for itself, however it is cased',
  header => {
    for (const written of [header, header.toUpperCase()])
      expect(readPlacement({ header: written, format: '{}' })).toEqual({
        kind: 'refused',
        fault: { code: 'reserved-header', field: 'header', header },
      })
  },
)

it('the secret is written as it is, also when it looks like a replacement pattern', () => {
  expect(placedValue('Bearer {}', 'a$&b')).toBe('Bearer a$&b')
})

describe('a parameter of the address', () => {
  it.each([
    ['/mcp', '/mcp?key=s%26%201'],
    ['https://x.io/mcp', 'https://x.io/mcp?key=s%26%201'],
    ['https://x.io/mcp?', 'https://x.io/mcp?key=s%26%201'],
    ['/mcp?a=1&key=old&b=2', '/mcp?a=1&b=2&key=s%26%201'],
    ['/mcp?k%65y=old', '/mcp?key=s%26%201'],
  ])('%s takes it, and one it had of that name goes', (address, found) => {
    expect(withParameter(address, 'key', 's& 1')).toBe(found)
  })
})
