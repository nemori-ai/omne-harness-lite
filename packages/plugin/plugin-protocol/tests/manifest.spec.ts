import { describe, expect, it } from 'vitest'
import {
  MANIFEST_FILE,
  hostOf,
  memberKind,
  optionalFault,
  readManifest,
  type PluginManifest,
} from '@omne-harness/plugin-protocol'

const GREEN: PluginManifest = {
  schema: 1,
  name: 'brand-green',
  summary: 'The accent of the application in green.',
  client: {
    members: [
      { point: 'shell.tokens', key: 'shell.app', data: { tokens: { '--omne-accent': '#0a7a4a' } } },
      { point: 'session.tool-call', key: 'Web', module: 'cards/web.js', export: 'webCard' },
    ],
  },
  server: {
    needs: ['extensions'],
    members: [{ point: 'skill.skills', key: 'tidy', directory: 'skills/tidy' }],
  },
}

const text = (value: unknown): string => JSON.stringify(value)
const refusal = (value: unknown): string => {
  const read = readManifest(typeof value === 'string' ? value : text(value))
  if (read.kind !== 'refused') throw new Error('the manifest was read')
  return read.reason
}
const withMember = (member: unknown): unknown => ({ ...GREEN, client: { members: [member] } })

describe('the manifest of a plugin', () => {
  it('is the file plugin.json, read as it is written: its sides, and each member one item on one point', () => {
    expect(MANIFEST_FILE).toBe('plugin.json')
    expect(readManifest(text(GREEN))).toStrictEqual({ kind: 'read', manifest: GREEN, unread: [] })
    expect(GREEN.client?.members.map(memberKind)).toEqual(['data', 'module'])
    expect(GREEN.server?.members.map(memberKind)).toEqual(['directory'])
  })

  it('may have one side only, or none; fields it does not know are left out', () => {
    const { server: _server, ...clientOnly } = GREEN
    expect(readManifest(text(clientOnly))).toEqual({
      kind: 'read',
      manifest: clientOnly,
      unread: [],
    })
    const bare = { schema: 1, name: 'bare', summary: 'Nothing yet.' }
    expect(readManifest(text({ ...bare, version: '1', later: true }))).toEqual({
      kind: 'read',
      manifest: bare,
      unread: ['later', 'version'],
    })
  })

  it.each([
    ['text that is not JSON', '{ not json', 'the manifest is not JSON'],
    ['a list', [], 'the manifest is not an object'],
    ['null', null, 'the manifest is not an object'],
    ['a summary that is not text', { ...GREEN, summary: 5 }, 'the summary is empty'],
    [
      'needs with one that is not a name',
      { ...GREEN, server: { needs: ['extensions', 1], members: [] } },
      'server.needs is not a list of names',
    ],
    [
      'needs with an empty name',
      { ...GREEN, server: { needs: [''], members: [] } },
      'server.needs is not a list of names',
    ],
    [
      'another schema',
      { ...GREEN, schema: 2 },
      'the manifest is of schema 2; this reader knows schema 1',
    ],
    [
      'no schema',
      { name: 'x', summary: 'y' },
      'the manifest is of schema undefined; this reader knows schema 1',
    ],
    [
      'a name with capitals',
      { ...GREEN, name: 'Brand' },
      'the name "Brand" is not lower-case letters, digits and hyphens',
    ],
    [
      'a name with a slash',
      { ...GREEN, name: 'a/b' },
      'the name "a/b" is not lower-case letters, digits and hyphens',
    ],
    ['an empty summary', { ...GREEN, summary: ' ' }, 'the summary is empty'],
    [
      'a name that is not text',
      { ...GREEN, name: true },
      'the name true is not lower-case letters, digits and hyphens',
    ],
    [
      'a name that is null',
      { ...GREEN, name: null },
      'the name null is not lower-case letters, digits and hyphens',
    ],
    ['a side that is not an object', { ...GREEN, client: [] }, 'client is not an object'],
    [
      'members that are not a list',
      { ...GREEN, client: { members: {} } },
      'client.members is not a list',
    ],
    [
      'needs that are not names',
      { ...GREEN, server: { needs: [1], members: [] } },
      'server.needs is not a list of names',
    ],
  ])('refuses %s and says why', (_name, value, reason) => {
    expect(refusal(value)).toBe(reason)
  })

  it.each([
    ['is not an object', 'words', 'client.members[0] is not an object'],
    ['is null', null, 'client.members[0] is not an object'],
    ['names a blank point', { point: '  ', key: 'k', data: 1 }, 'client.members[0] names no point'],
    [
      'writes a module with an empty export',
      { point: 'p.q', key: 'k', module: 'a.js', export: '' },
      'client.members[0] writes a module without the name of its export',
    ],
    [
      'writes a path that is not text',
      { point: 'p.q', key: 'k', directory: 5 },
      'client.members[0]: 5 is not a path inside the package',
    ],
    [
      'writes a path with a step in place',
      { point: 'p.q', key: 'k', directory: 'a/./b' },
      'client.members[0]: a/./b is not a path inside the package',
    ],
    [
      'writes a path that begins with a sign',
      { point: 'p.q', key: 'k', directory: '!a' },
      'client.members[0]: !a is not a path inside the package',
    ],
    [
      'writes a path that ends with a sign',
      { point: 'p.q', key: 'k', directory: 'a!' },
      'client.members[0]: a! is not a path inside the package',
    ],
    [
      'writes a path with an empty segment',
      { point: 'p.q', key: 'k', directory: 'a//b' },
      'client.members[0]: a//b is not a path inside the package',
    ],
    ['names no point', { key: 'k', data: 1 }, 'client.members[0] names no point'],
    ['has no key', { point: 'p.q', data: 1 }, 'client.members[0] has no key'],
    [
      'writes none of the three',
      { point: 'p.q', key: 'k' },
      'client.members[0] writes none of data, directory and module',
    ],
    [
      'writes two of the three',
      { point: 'p.q', key: 'k', data: 1, module: 'a.js', export: 'a' },
      'client.members[0] writes data and module; a member writes one',
    ],
    [
      'writes a module without its export',
      { point: 'p.q', key: 'k', module: 'a.js' },
      'client.members[0] writes a module without the name of its export',
    ],
    [
      'writes a module that is not a .js file',
      { point: 'p.q', key: 'k', module: 'a.ts', export: 'a' },
      'client.members[0]: the module a.ts is not a .js file',
    ],
    [
      'writes a path that leaves the package',
      { point: 'p.q', key: 'k', module: '../a.js', export: 'a' },
      'client.members[0]: ../a.js is not a path inside the package',
    ],
    [
      'writes an absolute path',
      { point: 'p.q', key: 'k', directory: '/etc' },
      'client.members[0]: /etc is not a path inside the package',
    ],
    [
      'has an id that is not text',
      { point: 'p.q', key: 'k', data: 1, id: 3 },
      'client.members[0] has an id that is not text',
    ],
    [
      'has a rank that is not a number',
      { point: 'p.q', key: 'k', data: 1, rank: 'first' },
      'client.members[0] has a rank that is not a number',
    ],
  ])('refuses a member that %s, naming the member', (_name, member, reason) => {
    expect(refusal(withMember(member))).toBe(reason)
  })

  it('says what it is in kind: nothing written is a plain plugin, skin is a skin', () => {
    const { server: _server, ...clientOnly } = GREEN
    const plain = readManifest(text(clientOnly))
    expect(plain.kind === 'read' && 'kind' in plain.manifest).toBe(false)
    const skin = { ...clientOnly, kind: 'skin' }
    expect(readManifest(text(skin))).toStrictEqual({ kind: 'read', manifest: skin, unread: [] })
  })

  it.each([['theme'], ['Skin'], [''], [null], [1], [['skin']]])(
    'refuses the kind %j, which it does not know, and says which it knows: it is not read as a plain plugin',
    kind => {
      expect(refusal({ ...GREEN, kind })).toBe(
        `the kind ${JSON.stringify(kind)} is not one this reader knows; it knows skin`,
      )
    },
  )

  it('names the side and the place of the member it refuses', () => {
    const value = {
      ...GREEN,
      server: { members: [GREEN.server!.members[0], { point: 'p.q', key: 'k' }] },
    }
    expect(refusal(value)).toBe('server.members[1] writes none of data, directory and module')
  })

  it('keeps the id and the rank a member writes, and null as data', () => {
    const member = { point: 'p.q', key: 'k', id: 'one', rank: 3, data: null }
    expect(readManifest(text(withMember(member)))).toMatchObject({
      kind: 'read',
      manifest: { client: { members: [member] } },
    })
  })
})

it('a rank too large to be a number is refused', () => {
  const written =
    '{"schema":1,"name":"x","summary":"y","client":{"members":[{"point":"p.q","key":"k","data":1,"rank":1e999}]}}'
  expect(readManifest(written)).toEqual({
    kind: 'refused',
    reason: 'client.members[0] has a rank that is not a number',
  })
})

describe('what the server side of a manifest says it reaches out to', () => {
  const TOKEN = { name: 'token', title: 'API token', header: 'Authorization', format: 'Bearer {}' }
  const KEY = { name: 'api.key', title: 'Key', header: 'x-api-key', format: '{}' }
  const MAP = { name: 'map', title: 'Map key', query: 'key', format: '{}' }
  const withOutbound = (outbound: unknown): unknown => ({
    ...GREEN,
    server: { ...GREEN.server, outbound },
  })
  const answer = (outbound: unknown) => readManifest(text(withOutbound(outbound)))
  const read = (outbound: unknown) => ({
    kind: 'read',
    manifest: { ...GREEN, server: { ...GREEN.server, outbound } },
    unread: [],
  })
  const refused = (reason: string) => ({ kind: 'refused', reason })
  const credential = (fields: Readonly<Record<string, unknown>>) => ({
    hosts: ['api.example.com'],
    credentials: [{ ...TOKEN, ...fields }],
  })
  const NOT_HOST = 'is not a lower-case host name or IPv4 address with an optional port'

  const table: readonly (readonly [string, unknown, unknown])[] = [
    ['one host', { hosts: ['api.example.com'] }, read({ hosts: ['api.example.com'] })],
    [
      'hosts with ports, an address and localhost, and two credentials',
      { hosts: ['127.0.0.1:1', 'localhost:65535', 'a-b.c9.io'], credentials: [TOKEN, KEY] },
      read({ hosts: ['127.0.0.1:1', 'localhost:65535', 'a-b.c9.io'], credentials: [TOKEN, KEY] }),
    ],
    [
      'a credential that goes into a parameter of the address',
      { hosts: ['x.io'], credentials: [MAP] },
      read({ hosts: ['x.io'], credentials: [MAP] }),
    ],
    [
      'a credential that goes into both a header and a parameter',
      credential({ query: 'key' }),
      refused('server.outbound.credentials[0] does not say one of header and query'),
    ],
    [
      'a credential that does not say where it goes',
      credential({ header: undefined }),
      refused('server.outbound.credentials[0] does not say one of header and query'),
    ],
    ...['', 'a key', 'key=1&x', 7].map((query): readonly [string, unknown, unknown] => [
      `the parameter ${JSON.stringify(query)}`,
      credential({ header: undefined, query }),
      refused('server.outbound.credentials[0].query is not the name of a parameter of an address'),
    ]),
    [
      'an empty list of credentials',
      { hosts: ['x.io'], credentials: [] },
      read({ hosts: ['x.io'], credentials: [] }),
    ],
    ['outbound that is not an object', ['x.io'], refused('server.outbound is not an object')],
    ['no hosts', {}, refused('server.outbound.hosts is not a list of one host or more')],
    [
      'an empty list of hosts',
      { hosts: [] },
      refused('server.outbound.hosts is not a list of one host or more'),
    ],
    [
      'hosts that are not a list',
      { hosts: 'x.io' },
      refused('server.outbound.hosts is not a list of one host or more'),
    ],
    [
      'a host that is not text',
      { hosts: ['x.io', 7] },
      refused(`server.outbound.hosts[1]: 7 ${NOT_HOST}`),
    ],
    [
      'a host with capitals',
      { hosts: ['API.example.com'] },
      refused(`server.outbound.hosts[0]: "API.example.com" ${NOT_HOST}`),
    ],
    [
      'a host with a scheme',
      { hosts: ['https://x.io'] },
      refused(`server.outbound.hosts[0]: "https://x.io" ${NOT_HOST}`),
    ],
    [
      'a host with a path',
      { hosts: ['x.io/feed'] },
      refused(`server.outbound.hosts[0]: "x.io/feed" ${NOT_HOST}`),
    ],
    [
      'a host with a user',
      { hosts: ['me@x.io'] },
      refused(`server.outbound.hosts[0]: "me@x.io" ${NOT_HOST}`),
    ],
    [
      'a port of 0',
      { hosts: ['x.io:0'] },
      refused(`server.outbound.hosts[0]: "x.io:0" ${NOT_HOST}`),
    ],
    [
      'a port past 65535',
      { hosts: ['x.io:65536'] },
      refused(`server.outbound.hosts[0]: "x.io:65536" ${NOT_HOST}`),
    ],
    [
      'an address past 255',
      { hosts: ['10.0.0.256'] },
      refused(`server.outbound.hosts[0]: "10.0.0.256" ${NOT_HOST}`),
    ],
    ['an empty host', { hosts: [''] }, refused(`server.outbound.hosts[0]: "" ${NOT_HOST}`)],
    [
      'credentials that are not a list',
      { hosts: ['x.io'], credentials: TOKEN },
      refused('server.outbound.credentials is not a list'),
    ],
    [
      'a credential that is not an object',
      { hosts: ['x.io'], credentials: ['token'] },
      refused('server.outbound.credentials[0] is not an object'),
    ],
    [
      'a credential named as no setting item is',
      credential({ name: '-token' }),
      refused('server.outbound.credentials[0].name is not the name of a setting item'),
    ],
    [
      'a credential with no name',
      credential({ name: undefined }),
      refused('server.outbound.credentials[0].name is not the name of a setting item'),
    ],
    [
      'two credentials of one name',
      { hosts: ['x.io'], credentials: [TOKEN, KEY, { ...KEY, header: 'x-other' }] },
      refused('server.outbound.credentials[2].name api.key is the name of another one'),
    ],
    [
      'a credential with an empty title',
      credential({ title: ' ' }),
      refused('server.outbound.credentials[0].title is empty'),
    ],
    [
      'a header that is not a header name',
      credential({ header: 'x api' }),
      refused('server.outbound.credentials[0].header is not the name of a request header'),
    ],
    [
      'a header that is not text',
      credential({ header: 3 }),
      refused('server.outbound.credentials[0].header is not the name of a request header'),
    ],
    ...[
      'Host',
      'connection',
      'content-length',
      'transfer-encoding',
      'keep-alive',
      'upgrade',
      'te',
      'trailer',
      'Cookie',
      'Proxy-Authorization',
    ].map((header): readonly [string, unknown, unknown] => [
      `the header ${header}`,
      credential({ header }),
      refused(
        `server.outbound.credentials[0].header names ${header.toLowerCase()}, a header the host keeps for itself`,
      ),
    ]),
    [
      'a format with no {}',
      credential({ format: 'Bearer' }),
      refused('server.outbound.credentials[0].format does not have one {} where the value goes'),
    ],
    [
      'a format with two {}',
      credential({ format: '{}:{}' }),
      refused('server.outbound.credentials[0].format does not have one {} where the value goes'),
    ],
    [
      'a format that is not text',
      credential({ format: 1 }),
      refused('server.outbound.credentials[0].format does not have one {} where the value goes'),
    ],
  ]
  it.each(table)('%s: answers the whole of it', (_name, outbound, answered) => {
    expect(answer(outbound)).toEqual(answered)
  })

  it('is written on the server side alone', () => {
    const value = { ...GREEN, client: { ...GREEN.client, outbound: { hosts: ['x.io'] } } }
    expect(readManifest(text(value))).toEqual({
      kind: 'refused',
      reason: 'client.outbound: only the server side reaches out; write it under server',
    })
  })
})

describe('the OAuth clients the server side of a manifest brings', () => {
  const GOOGLE = { issuer: 'https://accounts.google.com', title: 'Google OAuth 客户端' }
  const withOAuth = (oauth: unknown, side: 'server' | 'client' = 'server'): unknown =>
    side === 'server'
      ? { ...GREEN, server: { ...GREEN.server, oauth } }
      : { ...GREEN, client: { members: [], oauth } }
  const answer = (oauth: unknown, side: 'server' | 'client' = 'server') =>
    readManifest(text(withOAuth(oauth, side)))

  it('reads one client per issuer', () => {
    expect(answer({ clients: [GOOGLE] })).toEqual({
      kind: 'read',
      manifest: { ...GREEN, server: { ...GREEN.server, oauth: { clients: [GOOGLE] } } },
      unread: [],
    })
  })

  const table: readonly (readonly [string, unknown, string, ('server' | 'client')?])[] = [
    ['no clients', { clients: [] }, 'server.oauth.clients is not a list of one to 8 clients'],
    [
      'an issuer that is not https',
      { clients: [{ ...GOOGLE, issuer: 'http://accounts.google.com' }] },
      'server.oauth.clients[0].issuer is not an https address of an authorization server',
    ],
    [
      'the same issuer twice',
      { clients: [GOOGLE, GOOGLE] },
      'server.oauth.clients[1].issuer https://accounts.google.com is the issuer of another one',
    ],
    [
      'an empty title',
      { clients: [{ ...GOOGLE, title: ' ' }] },
      'server.oauth.clients[0].title is empty',
    ],
    [
      'clients on the client side',
      { clients: [GOOGLE] },
      'client.oauth: OAuth clients are used by the server side; write it under server',
      'client',
    ],
  ]
  for (const [name, oauth, reason, side] of table)
    it(`refuses ${name}`, () => {
      expect(answer(oauth, side)).toEqual({ kind: 'refused', reason })
    })
})

describe('the operator rows a plugin brings', () => {
  const HOST = {
    id: 'av-project-host',
    title: 'The project host of the audiovisual creator',
    directory: 'operator/av-project-host',
    requires: ['protocolCalls', 'deploymentContributions'],
  }
  const withRows = (rows: unknown): unknown => ({ ...GREEN, operator: { rows } })

  it('are read with the directory each lies in, its title and the services it says it needs', () => {
    expect(readManifest(text(withRows([HOST])))).toStrictEqual({
      kind: 'read',
      manifest: { ...GREEN, operator: { rows: [HOST] } },
      unread: [],
    })
  })

  const table: readonly (readonly [string, unknown, string])[] = [
    ['rows that are not a list', 'x', 'operator.rows is not a list of one to 4 rows'],
    ['no rows', [], 'operator.rows is not a list of one to 4 rows'],
    [
      'an id that is no row name',
      [{ ...HOST, id: 'Av Host' }],
      'operator.rows[0].id "Av Host" is not lower-case letters, digits and hyphens',
    ],
    [
      'the same id twice',
      [HOST, HOST],
      'operator.rows[1].id av-project-host is the id of another one',
    ],
    [
      'a directory outside the package',
      [{ ...HOST, directory: '../host' }],
      'operator.rows[0].directory is not a path inside the package',
    ],
    ['an empty title', [{ ...HOST, title: ' ' }], 'operator.rows[0].title is empty'],
    [
      'services that are not names',
      [{ ...HOST, requires: [''] }],
      'operator.rows[0].requires is not a list of service names',
    ],
  ]
  for (const [name, rows, reason] of table)
    it(`refuses ${name}`, () => {
      expect(readManifest(text(withRows(rows)))).toEqual({ kind: 'refused', reason })
    })
})

describe('a member that is optional', () => {
  const PIECE = { point: 'drawing.pieces', key: 'weather', data: {} }
  const TOOL = { point: 'tool.sources', key: 'life', data: {} }
  const withServer = (...members: unknown[]): unknown => ({
    schema: 1,
    name: 'local-life',
    summary: 'Life near you.',
    server: { members },
  })

  it('is read on the server side, and the member keeps it; a member that does not write it has none', () => {
    const read = readManifest(text(withServer(TOOL, { ...PIECE, optional: true })))
    expect(read.kind === 'read' && read.manifest.server?.members).toStrictEqual([
      TOOL,
      { ...PIECE, optional: true },
    ])
  })

  it('writes true or nothing', () => {
    for (const optional of [false, 'yes', 1, null])
      expect(refusal(withServer({ ...PIECE, optional }))).toBe(
        'server.members[0] has an optional that is not true',
      )
  })

  it('is refused on the client side: no plugin declares a point there', () => {
    expect(
      refusal({
        ...GREEN,
        client: { members: [{ point: 'session.tool-call', key: 'Web', data: {}, optional: true }] },
      }),
    ).toBe(
      'client.members[0] (session.tool-call, Web): optional is for a point another plugin declares; no plugin declares a point on the client',
    )
  })

  it("is refused on a point of the plugin's own", () => {
    expect(
      refusal(withServer(TOOL, { point: 'local-life.cards', key: 'a', data: {}, optional: true })),
    ).toBe(
      "server.members[1] (local-life.cards, a): optional is for a point another plugin declares; local-life.cards is this plugin's own",
    )
  })

  it('leaves out a field of a member it does not know, and does not name it as unread', () => {
    const read = readManifest(text(withServer({ ...PIECE, later: 1 })))
    expect(read).toStrictEqual({
      kind: 'read',
      manifest: withServer(PIECE),
      unread: [],
    })
  })
})

describe('optionalFault', () => {
  const member = { point: 'tool.sources', key: 'life', data: {}, optional: true as const }
  const official = (host: string) => host === 'tool'

  it('refuses a point of the application when it is told which hosts are', () => {
    expect(optionalFault('local-life', member, 'server', 'server.members[0]', official)).toBe(
      'server.members[0] (tool.sources, life): optional is for a point another plugin declares; tool.sources is a point of the application',
    )
    expect(optionalFault('local-life', member, 'server', 'server.members[0]')).toBeUndefined()
  })

  it('answers nothing for a member that is not optional, or one on a point of another plugin', () => {
    const { optional: _, ...plain } = member
    expect(optionalFault('local-life', plain, 'server', 'x', official)).toBeUndefined()
    expect(
      optionalFault('local-life', { ...member, point: 'drawing.pieces' }, 'server', 'x', official),
    ).toBeUndefined()
  })

  it('takes the host as the name before the first dot', () => {
    expect(hostOf('generative-ui.pieces.more')).toBe('generative-ui')
    expect(hostOf('alone')).toBe('alone')
  })
})
