import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { destinationAt, destinationOf } from '@omne-harness/execution-environment-contract'

const keyOf = (text: string) => destinationOf(text)?.key

describe('one way to write a destination, for whoever names one', () => {
  it.each([
    ['example.com:443', 'example.com:443'],
    ['EXAMPLE.Com.:443', 'example.com:443'],
    ['例子.测试:80', 'xn--fsqu00a.xn--0zwm56d:80'],
    ['bücher.example:8443', 'xn--bcher-kva.example:8443'],
    ['1.2.3.4:22', '1.2.3.4:22'],
    ['0x01020304:22', '1.2.3.4:22'],
    ['[2001:DB8::1]:443', '[2001:db8::1]:443'],
    ['[::ffff:1.2.3.4]:443', '1.2.3.4:443'],
    ['with_underscore.example:443', 'with_underscore.example:443'],
  ])('%s is %s', (text, key) => {
    expect(keyOf(text)).toBe(key)
  })

  it.each([
    'localhost',
    'LOCALHOST.',
    '127.0.0.1',
    '127.1',
    '127.8.9.1',
    '0.0.0.0',
    '[::1]',
    '[::]',
    '[::ffff:127.0.0.1]',
  ])('%s is this machine', host => {
    expect(destinationOf(`${host}:5432`)).toEqual({
      host: 'localhost',
      port: 5432,
      key: 'localhost:5432',
    })
  })

  it.each([
    'host',
    'example.com',
    'example.com:',
    'example.com:0',
    'example.com:65536',
    'example.com:080x',
    '*.example.com:443',
    'example.com:*',
    'me@example.com:443',
    'me:pass@example.com:443',
    'https://example.com:443',
    'example.com:443/path',
    'exa mple.com:443',
    ' example.com:443',
    'example.com:443\n',
    'exam%70le.com:443',
    '::1:443',
    '[::1',
    '[1.2.3.4]:443',
    '-bad.example:443',
    'a..b:443',
    '.:443',
    ':443',
    '',
    `${'a'.repeat(64)}.example:443`,
  ])('%j is no destination', text => {
    expect(destinationOf(text)).toBeUndefined()
  })

  const port = fc.integer({ min: 1, max: 65_535 })

  it('written again it is the same, and either way of giving it agrees', () => {
    fc.assert(
      fc.property(fc.domain(), port, (host, at) => {
        const once = destinationOf(`${host.toUpperCase()}.:${at}`)
        expect(once).toBeDefined()
        expect(destinationOf(once!.key)).toEqual(once)
        expect(destinationAt(host, at)).toEqual(once)
      }),
    )
  })

  it('an address given bare, as SOCKS5 gives it, is the one written in brackets', () => {
    fc.assert(
      fc.property(fc.ipV6(), port, (address, at) => {
        expect(destinationAt(address, at)).toEqual(destinationOf(`[${address}]:${at}`))
      }),
    )
  })

  it('whatever is given, a key reads back as itself', () => {
    const near = fc
      .tuple(
        fc.constantFrom('127.0.0.1', '[::1]', 'a.b', '%61.b', 'a@b', '１.b', ''),
        fc.string(),
        port,
      )
      .map(([host, more, at]) => `${host}${more}:${at}`)
    fc.assert(
      fc.property(fc.oneof(fc.string({ unit: 'binary' }), near), text => {
        const found = destinationOf(text)
        if (found !== undefined) expect(destinationOf(found.key)).toEqual(found)
      }),
      { numRuns: 1000 },
    )
  })
})
