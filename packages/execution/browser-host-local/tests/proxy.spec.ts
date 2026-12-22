import { describe, expect, it } from 'vitest'
import { HOST_LIMITS, type HostProxy } from '../src/host-protocol.ts'
import { normalizeBrowserProxy, type BrowserProxyConfig } from '../src/proxy.ts'

const VALID = [
  {
    name: 'an HTTP URL with percent-encoded credentials and a trimmed bypass',
    config: {
      server: 'http://us-res%401:s3cr3t%21@gate.proxy.example:7777',
      bypass: ' localhost, 127.0.0.1 ',
    },
    expected: {
      rules: 'http://gate.proxy.example:7777',
      bypass: 'localhost, 127.0.0.1',
      username: 'us-res@1',
      password: 's3cr3t!',
    },
  },
  {
    name: 'a SOCKS5 URL',
    config: { server: 'socks5://127.0.0.1:1080' },
    expected: {
      rules: 'socks5://127.0.0.1:1080',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'a SOCKS URL',
    config: { server: 'socks://gate.proxy.example:1080' },
    expected: {
      rules: 'socks://gate.proxy.example:1080',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'a SOCKS4 URL',
    config: { server: 'socks4://gate.proxy.example:1080' },
    expected: {
      rules: 'socks4://gate.proxy.example:1080',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'a host and port without a scheme',
    config: { server: 'gate.proxy.example:7777' },
    expected: {
      rules: 'gate.proxy.example:7777',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'a host and port padded with whitespace',
    config: { server: '  gate.proxy.example:7777  ' },
    expected: {
      rules: 'gate.proxy.example:7777',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'an IPv6 host and port without a scheme',
    config: { server: '[::1]:1080' },
    expected: {
      rules: '[::1]:1080',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'an HTTP rule prefix',
    config: { server: 'http=gate.proxy.example:7777' },
    expected: {
      rules: 'http=gate.proxy.example:7777',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'an HTTPS rule prefix',
    config: { server: 'https=gate.proxy.example:7777' },
    expected: {
      rules: 'https=gate.proxy.example:7777',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'a SOCKS rule prefix',
    config: { server: 'socks=gate.proxy.example:1080' },
    expected: {
      rules: 'socks=gate.proxy.example:1080',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'a SOCKS4 rule prefix',
    config: { server: 'socks4=gate.proxy.example:1080' },
    expected: {
      rules: 'socks4=gate.proxy.example:1080',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'a SOCKS5 rule prefix',
    config: { server: 'socks5=gate.proxy.example:1080' },
    expected: {
      rules: 'socks5=gate.proxy.example:1080',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'an FTP rule prefix',
    config: { server: 'ftp=gate.proxy.example:7777' },
    expected: {
      rules: 'ftp=gate.proxy.example:7777',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'an uppercase rule prefix normalized to lowercase',
    config: { server: 'HTTP=gate.proxy.example:7777' },
    expected: {
      rules: 'http=gate.proxy.example:7777',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'spaces around a rule prefix and its target',
    config: { server: 'http = gate.proxy.example:7777' },
    expected: {
      rules: 'http=gate.proxy.example:7777',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'a bare endpoint and a prefixed endpoint separated by a semicolon',
    config: { server: 'gate.proxy.example:7777;http=secure.proxy.example:7778' },
    expected: {
      rules: 'gate.proxy.example:7777;http=secure.proxy.example:7778',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'two prefixed endpoints separated by a comma',
    config: { server: 'http=gate.proxy.example:7777,https=secure.proxy.example:7778' },
    expected: {
      rules: 'http=gate.proxy.example:7777;https=secure.proxy.example:7778',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'endpoints with spaces around a separator',
    config: { server: 'gate.proxy.example:7777 ; http=secure.proxy.example:7778' },
    expected: {
      rules: 'gate.proxy.example:7777;http=secure.proxy.example:7778',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'a trailing separator',
    config: { server: 'gate.proxy.example:7777;' },
    expected: {
      rules: 'gate.proxy.example:7777',
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'a URL username without a password',
    config: { server: 'http://user@gate.proxy.example:7777' },
    expected: {
      rules: 'http://gate.proxy.example:7777',
      bypass: null,
      username: 'user',
      password: '',
    },
  },
  {
    name: 'a configured username without parsed credentials',
    config: { server: 'http://gate.proxy.example:7777', username: 'alice' },
    expected: {
      rules: 'http://gate.proxy.example:7777',
      bypass: null,
      username: 'alice',
      password: '',
    },
  },
  {
    name: 'configured credentials overriding parsed credentials',
    config: {
      server: 'http://parsed:pw@gate.proxy.example:7777',
      username: 'config',
      password: 'secret',
    },
    expected: {
      rules: 'http://gate.proxy.example:7777',
      bypass: null,
      username: 'config',
      password: 'secret',
    },
  },
  {
    name: 'a configured username keeping the parsed password',
    config: { server: 'http://parsed:pw@gate.proxy.example:7777', username: 'config' },
    expected: {
      rules: 'http://gate.proxy.example:7777',
      bypass: null,
      username: 'config',
      password: 'pw',
    },
  },
  {
    name: 'a configured password without parsed credentials',
    config: { server: 'http://gate.proxy.example:7777', password: 'secret' },
    expected: {
      rules: 'http://gate.proxy.example:7777',
      bypass: null,
      username: null,
      password: 'secret',
    },
  },
  {
    name: 'optional fields exactly at their limits',
    config: {
      server: 'http://gate.proxy.example:7777',
      bypass: 'b'.repeat(HOST_LIMITS.proxyBypass),
      username: 'u'.repeat(HOST_LIMITS.proxyCredential),
      password: 'p'.repeat(HOST_LIMITS.proxyCredential),
    },
    expected: {
      rules: 'http://gate.proxy.example:7777',
      bypass: 'b'.repeat(HOST_LIMITS.proxyBypass),
      username: 'u'.repeat(HOST_LIMITS.proxyCredential),
      password: 'p'.repeat(HOST_LIMITS.proxyCredential),
    },
  },
  {
    name: 'rules exactly at their limit',
    config: { server: `${'a'.repeat(HOST_LIMITS.proxyRules - 5)}:8080` },
    expected: {
      rules: `${'a'.repeat(HOST_LIMITS.proxyRules - 5)}:8080`,
      bypass: null,
      username: null,
      password: null,
    },
  },
  {
    name: 'a blank bypass normalized to null',
    config: { server: 'http://gate.proxy.example:7777', bypass: '   ' },
    expected: {
      rules: 'http://gate.proxy.example:7777',
      bypass: null,
      username: null,
      password: null,
    },
  },
] as const satisfies readonly { name: string; config: BrowserProxyConfig; expected: HostProxy }[]

const INVALID = [
  { name: 'a blank server', config: { server: '   ' } },
  { name: 'a javascript URL', config: { server: 'javascript:alert(1)' } },
  { name: 'a file URL', config: { server: 'file:///etc/passwd' } },
  { name: 'an FTP URL', config: { server: 'ftp://gate.proxy.example:7777' } },
  { name: 'a scheme ending in http', config: { server: 'xhttp://gate.proxy.example:7777' } },
  { name: 'a rule prefix ending in ftp', config: { server: 'xftp=gate.proxy.example:7777' } },
  {
    name: 'a rule prefix starting with ftp',
    config: { server: 'ftpball=gate.proxy.example:7777' },
  },
  { name: 'a rule prefix starting with http', config: { server: 'http2=gate.proxy.example:7777' } },
  { name: 'an unknown rule prefix', config: { server: 'bogus=gate.proxy.example:7777' } },
  { name: 'a host and port with a path', config: { server: 'gate.proxy.example:7777/path' } },
  { name: 'a host and port with userinfo', config: { server: 'a@b:80' } },
  { name: 'an empty rule prefix', config: { server: '=gate.proxy.example:7777' } },
  {
    name: 'a valid segment followed by an unknown prefix',
    config: { server: 'http=gate.proxy.example:7777;bogus=secure.proxy.example:7778' },
  },
  {
    name: 'a segment carrying embedded credentials',
    config: {
      server: 'socks5://user:pass@gate.proxy.example:1080;http=secure.proxy.example:7778',
    },
  },
  { name: 'only separators', config: { server: ';' } },
  {
    name: 'a server with a newline in its path',
    config: { server: 'http://gate.proxy.example:7777/\nX' },
  },
  {
    name: 'a bypass with a control character',
    config: { server: 'http://gate.proxy.example:7777', bypass: 'a\r\nb' },
  },
  {
    name: 'a username with a control character',
    config: { server: 'http://gate.proxy.example:7777', username: 'u\r\nu' },
  },
  {
    name: 'a password with a control character',
    config: { server: 'http://gate.proxy.example:7777', password: 'p\r\np' },
  },
  {
    name: 'a bypass past its limit',
    config: {
      server: 'http://gate.proxy.example:7777',
      bypass: 'b'.repeat(HOST_LIMITS.proxyBypass + 1),
    },
  },
  {
    name: 'a username past its limit',
    config: {
      server: 'http://gate.proxy.example:7777',
      username: 'u'.repeat(HOST_LIMITS.proxyCredential + 1),
    },
  },
  {
    name: 'a password past its limit',
    config: {
      server: 'http://gate.proxy.example:7777',
      password: 'p'.repeat(HOST_LIMITS.proxyCredential + 1),
    },
  },
  {
    name: 'rules past their limit',
    config: { server: Array(40).fill('http=gate.proxy.example:7777').join(';') },
  },
] as const satisfies readonly { name: string; config: BrowserProxyConfig }[]

describe('normalizeBrowserProxy', () => {
  it.each(VALID)('normalizes $name', ({ config, expected }) => {
    expect(normalizeBrowserProxy(config)).toEqual(expected)
  })

  it.each(INVALID)('refuses $name', ({ config }) => {
    expect(normalizeBrowserProxy(config)).toBeUndefined()
  })
})
