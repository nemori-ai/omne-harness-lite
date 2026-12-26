import {
  capabilityId,
  digestBytes,
  type CapabilityId,
  type PackageReader,
} from '@omne-harness/assets'
import {
  pluginEffect,
  type KnownPoint,
  type ListedPlugin,
  type PluginEffectPorts,
} from '@omne-harness/plugin-host-local'
import { readManifest, type Kept } from '@omne-harness/plugin-protocol'
import { describe, expect, it } from 'vitest'

const manifestText = (name: string, members: readonly unknown[], kind?: 'skin'): string =>
  JSON.stringify({
    schema: 1,
    name,
    summary: `The ${name} plugin.`,
    ...(kind !== undefined && { kind }),
    client: { members },
  })

function listed(
  name: string,
  members: readonly unknown[],
  enabled = true,
  kind?: 'skin',
): ListedPlugin {
  const read = readManifest(manifestText(name, members, kind))
  if (read.kind !== 'read') throw new Error(read.reason)
  return {
    category: kind ?? 'plugin',
    name,
    enabled,
    official: false,
    manifest: read.manifest,
    held: { asset: `held/${name}`, version: `sha256:${'a'.repeat(64)}` },
  }
}

/** A directory not yet published, held in memory. */
function directory(files: Readonly<Record<string, string>>): PackageReader {
  const bytes = (path: string) => new TextEncoder().encode(files[path])
  return {
    manifest: async () => ({
      ok: {
        entries: Object.keys(files).map(path => ({
          path,
          bytes: bytes(path).length,
          digest: digestBytes(bytes(path)),
        })),
      },
    }),
    open: async path => (path in files ? { ok: bytes(path) } : { failure: 'entry-not-found' }),
  }
}

const SEND = { point: 'shell.part-style', key: 'session.composer.send', data: { base: {} } }
const STYLE: KnownPoint = { name: 'shell.part-style', side: 'client', takes: null, when: null }

const held = (category: string, name: string): CapabilityId => {
  const made = capabilityId(category, name)
  if (!made.ok) throw new Error('capability')
  return made.id
}
const plugin = (name: string): CapabilityId => held('plugin', name)

function world(over: Partial<PluginEffectPorts> = {}) {
  const asked: string[] = []
  const effect = pluginEffect({
    listed: async tenant => (asked.push(`listed ${tenant}`), { kind: 'read', plugins: [] }),
    serverPoints: () => [
      { name: 'skill.skills', side: 'server', takes: 'directory', when: 'running' },
    ],
    clients: tenant => (asked.push(`clients ${tenant}`), []),
    server: () => null,
    ...over,
  })
  return { effect, asked }
}

const client = (plugins: readonly { version: string; state: 'loaded' | 'failed' }[] = []) => ({
  client: 'desktop-1',
  points: [{ name: STYLE.name }],
  plugins: plugins.map(({ version, state }) => ({
    name: 'tidy',
    version,
    state,
    reason: state === 'failed' ? 'card.js threw' : null,
  })),
})

describe('what a change of a plugin would do', () => {
  const tidy = directory({ 'plugin.json': manifestText('tidy', [SEND]) })
  const publish = (from: PackageReader) =>
    ({
      tenant: 'alice',
      capability: plugin('tidy'),
      change: 'publish',
      content: { kind: 'directory', from },
    }) as const

  it('reads the manifest of a directory not yet published, against the points a client told', async () => {
    const { effect, asked } = world({ clients: () => [client()] })
    expect(await effect.impact.of(publish(tidy))).toEqual({
      kind: 'changes',
      lines: [
        {
          mark: '+',
          of: null,
          point: 'shell.part-style',
          key: 'session.composer.send',
          says: '→ in effect',
        },
      ],
      loads: 'loads on: client. Server: nothing to load.',
      advice: null,
      code: [],
    })
    expect(asked).toEqual(['listed alice'])
  })

  it('names each member that is code, with the side it runs on (C306)', async () => {
    const { effect } = world({ clients: () => [client()] })
    const drawn = { point: 'shell.icon', key: 'send', module: 'skin.js', export: 'send' }
    const told = await effect.impact.of(
      publish(directory({ 'plugin.json': manifestText('tidy', [SEND, drawn]), 'skin.js': '' })),
    )
    expect(told).toMatchObject({
      kind: 'changes',
      code: [{ point: 'shell.icon', key: 'send', side: 'client' }],
    })
  })

  it('names the images over 2 MiB in its advice and changes nothing else: what would change, and the publishing, stay as they are', async () => {
    const MiB = 1024 * 1024
    const sized = (extra: readonly Readonly<{ path: string; bytes: number }>[]): PackageReader => ({
      manifest: async () => {
        const read = await tidy.manifest()
        if (!('ok' in read)) return read
        const more = extra.map(each => ({ ...each, digest: `sha256:${'b'.repeat(64)}` }))
        return { ok: { entries: [...read.ok.entries, ...more] } }
      },
      open: tidy.open,
    })
    const { effect } = world({ clients: () => [client()] })
    const plain = await effect.impact.of(publish(tidy))
    const heavy = await effect.impact.of(
      publish(
        sized([
          { path: 'art/bg.png', bytes: 3 * MiB + 200_000 },
          { path: 'art/edge.webp', bytes: 2 * MiB },
          { path: 'art/wall.avif', bytes: 2 * MiB + 1 },
          { path: 'data/big.json', bytes: 5 * MiB },
        ]),
      ),
    )
    if (plain.kind !== 'changes' || heavy.kind !== 'changes') throw new Error('unread')
    expect(plain.advice ?? '').not.toContain('MiB')
    expect(heavy.lines).toEqual(plain.lines)
    expect(heavy.loads).toEqual(plain.loads)
    expect(heavy.advice).toContain('art/bg.png (3.2 MiB), art/wall.avif (2.0 MiB)')
    expect(heavy.advice).not.toContain('edge.webp')
    expect(heavy.advice).not.toContain('big.json')
  })

  it('takes what a client told of a point: how a member is written, when it may change, and the names its data may use', async () => {
    const told = {
      client: 'desktop-1',
      plugins: [],
      points: [
        {
          name: 'shell.part-style',
          contract: { item: { kind: 'pure' }, binding: 'run' },
        },
        {
          name: 'shell.tokens',
          contract: { item: { kind: 'data' }, binding: 'run' },
          dataKeys: [{ name: '--omne-accent' }],
        },
        { name: 'shell.pages', contract: { item: { kind: 'pure' }, binding: 'build' } },
      ],
    } as const
    const { effect } = world({ clients: () => [told] })
    const of = async (member: unknown) => {
      const from = directory({ 'plugin.json': manifestText('tidy', [member]) })
      const answer = await effect.impact.of(publish(from))
      return answer.kind === 'changes' ? answer.lines[0]?.says : answer.reason
    }
    expect(await of(SEND)).toContain('shell.part-style takes code; this member gives data')
    expect(await of({ point: 'shell.tokens', key: 'shell.app', data: { accent: 'g' } })).toContain(
      'accent is not a name this point takes. Nearest: --omne-accent.',
    )
    expect(
      await of({ point: 'shell.pages', key: 'reports', module: 'a.js', export: 'a' }),
    ).toContain('late: this point is fixed when the app is built')
  })

  it('checks a client data member against the shape reported by the client, and checks client lent ports', async () => {
    const shape = JSON.stringify({
      kind: 'object',
      fields: { label: { shape: { kind: 'text' } } },
    })
    const told = {
      client: 'desktop-1',
      plugins: [],
      ports: [{ key: 'observe' }],
      points: [
        {
          name: 'shell.say-phrase',
          contract: { item: { kind: 'data', shape }, binding: 'run' },
        },
      ],
    } as const
    const { effect } = world({ clients: () => [told] })
    const bad = directory({
      'plugin.json': manifestText('tidy', [{ point: 'shell.say-phrase', key: 'hi', data: {} }]),
    })
    const res = await effect.impact.of(publish(bad))
    expect(res.kind === 'changes' && res.lines[0]?.says).toContain(
      'label: nothing; this place takes text',
    )
    const missingPort = directory({
      'plugin.json': JSON.stringify({
        schema: 1,
        name: 'tidy',
        summary: 's',
        client: {
          needs: ['no-port'],
          members: [{ point: 'shell.say-phrase', key: 'hi', data: { label: 'Hi' } }],
        },
      }),
    })
    const portRes = await effect.impact.of(publish(missingPort))
    expect(portRes.kind === 'changes' && portRes.lines[0]?.says).toContain(
      'port "no-port" is not lent on client',
    )

    const { effect: withProtocols } = world({
      clients: () => [told],
      server: () => new Map(),
      serverProtocols: () => ['notification/v2'],
      serverPoints: () => [
        { name: 'access.protocols', side: 'server', takes: 'code', when: 'running' },
      ],
    })
    const officialProto = directory({
      'plugin.json': JSON.stringify({
        schema: 1,
        name: 'tidy',
        summary: 's',
        client: {
          needs: ['notification/v2'],
          members: [{ point: 'shell.say-phrase', key: 'hi', data: { label: 'Hi' } }],
        },
      }),
    })
    const protoOk = await withProtocols.impact.of(publish(officialProto))
    expect(protoOk.kind === 'changes' && protoOk.lines[0]?.mark).toBe('+')

    const ownProto = directory({
      'plugin.json': JSON.stringify({
        schema: 1,
        name: 'tidy',
        summary: 's',
        client: {
          needs: ['tidy-api/v1'],
          members: [{ point: 'shell.say-phrase', key: 'hi', data: { label: 'Hi' } }],
        },
        server: {
          members: [{ point: 'access.protocols', key: 'tidy-api/v1', module: 'p.js', export: 'p' }],
        },
      }),
      'p.js': 'export const p = () => ({})',
    })
    const ownProtoOk = await withProtocols.impact.of(publish(ownProto))
    expect(ownProtoOk.kind === 'changes' && ownProtoOk.lines.every(l => l.mark === '+')).toBe(true)

    const missingProto = directory({
      'plugin.json': JSON.stringify({
        schema: 1,
        name: 'tidy',
        summary: 's',
        client: {
          needs: ['unknown/v9'],
          members: [{ point: 'shell.say-phrase', key: 'hi', data: { label: 'Hi' } }],
        },
      }),
    })
    const protoBad = await withProtocols.impact.of(publish(missingProto))
    expect(protoBad.kind === 'changes' && protoBad.lines[0]?.mark).toBe('!')
    expect(protoBad.kind === 'changes' && protoBad.lines[0]?.says).toContain(
      'protocol "unknown/v9" is not served',
    )

    const { effect: withServerAndLocks } = world({
      clients: () => [
        {
          ...told,
          ports: [{ key: 'observe' }, { key: 'call' }],
        },
      ],
      server: () => new Map(),
      serverPorts: () => ['storage', 'outbound'],
      serverPoints: () => [
        { name: 'tool.tools', side: 'server', takes: 'directory', when: 'running' },
      ],
      lockedBy: (_tenant, point, key) =>
        point === 'tool.tools' && key === 'Files' ? 'host' : undefined,
    })
    const serverNeedsAndLock = directory({
      'plugin.json': JSON.stringify({
        schema: 1,
        name: 'tidy',
        summary: 's',
        client: {
          needs: ['observe', 'bad/v1/extra'],
          members: [{ point: 'shell.say-phrase', key: 'hi', data: { label: 'Hi' } }],
        },
        server: {
          needs: ['storage', 'notification/v2'],
          members: [{ point: 'tool.tools', key: 'Files', directory: 'd' }],
        },
      }),
      'd/tool.json': '{}',
    })
    const serverRes = await withServerAndLocks.impact.of(publish(serverNeedsAndLock))
    expect(serverRes.kind === 'changes' && serverRes.lines.map(l => l.says).join('\n')).toContain(
      'port "bad/v1/extra" is not lent on client (lent: observe, call)',
    )
    expect(serverRes.kind === 'changes' && serverRes.lines.map(l => l.says).join('\n')).toContain(
      'port "notification/v2" is not lent on server (lent: storage, outbound)',
    )

    const lockOnly = directory({
      'plugin.json': JSON.stringify({
        schema: 1,
        name: 'tidy',
        summary: 's',
        server: {
          needs: ['storage'],
          members: [{ point: 'tool.tools', key: 'Files', directory: 'd' }],
        },
      }),
      'd/tool.json': '{}',
    })
    const lockRes = await withServerAndLocks.impact.of(publish(lockOnly))
    expect(lockRes.kind === 'changes' && lockRes.lines[0]?.says).toContain('host')
  })

  it('says which fields of the manifest are not read, and where members go', async () => {
    const text = JSON.stringify({
      schema: 1,
      name: 'tidy',
      summary: 's',
      version: '1.0.0',
      members: [SEND],
    })
    const answer = await world().effect.impact.of(publish(directory({ 'plugin.json': text })))
    expect(answer.kind === 'changes' && answer.advice).toBe(
      'plugin.json has fields that are not read: members, version. A manifest reads schema, name, summary, kind, client and server; members go under client or server.',
    )
  })

  it('marks secrets, custom permission gates and device ports that only a person can complete', async () => {
    const told = {
      client: 'desktop-1',
      plugins: [],
      ports: [{ key: 'observe' }],
      points: [{ name: STYLE.name }],
    } as const
    const { effect } = world({
      clients: () => [told],
      serverPoints: () => [
        {
          name: 'governance.permission-declarations',
          side: 'server',
          takes: 'data',
          when: 'running',
        },
      ],
    })
    const text = JSON.stringify({
      schema: 1,
      name: 'watcher',
      summary: 's',
      client: { needs: ['observe'], members: [SEND] },
      server: {
        outbound: {
          hosts: ['api.example.test'],
          credentials: [
            { name: 'apiKey', title: 'API key', header: 'Authorization', format: 'Bearer {}' },
          ],
        },
        members: [
          {
            point: 'governance.permission-declarations',
            key: 'plugin/watcher',
            data: {
              asset: { category: 'plugin', name: 'watcher' },
              gates: [{ id: 'pin', title: '贴公告' }],
            },
          },
        ],
      },
    })
    const answer = await effect.impact.of(publish(directory({ 'plugin.json': text })))
    expect(answer.kind === 'changes' && answer.advice).toContain('apiKey')
    expect(answer.kind === 'changes' && answer.advice).toContain('pin')
    expect(answer.kind === 'changes' && answer.advice).toContain('observe')
  })

  it('says a client point is not known while no client is connected', async () => {
    const answer = await world().effect.impact.of(publish(tidy))
    expect(answer.kind === 'changes' && answer.lines[0]?.says).toContain(
      'no client is connected now',
    )
  })

  it.each([
    [
      'a manifest that cannot be read',
      directory({ 'plugin.json': '{"schema":1,"name":"Tidy"}' }),
      'plugin.json: the name "Tidy" is not lower-case letters, digits and hyphens',
    ],
    ['a directory without one', directory({ 'card.js': '' }), 'the directory has no plugin.json'],
  ])('says why for %s', async (_name, from, reason) => {
    expect(await world().effect.impact.of(publish(from))).toEqual({ kind: 'unavailable', reason })
  })

  it('says a plugin is published from a directory when given a body', async () => {
    const answer = await world().effect.impact.of({
      tenant: 'alice',
      capability: plugin('tidy'),
      change: 'publish',
      content: { kind: 'data', body: { kind: 'null' } },
    })
    expect(answer).toEqual({
      kind: 'unavailable',
      reason: 'a plugin is published from a directory',
    })
  })

  it('takes the manifest of a held one from what the tenant holds; one it does not hold is said', async () => {
    const { effect } = world({
      listed: async () => ({ kind: 'read', plugins: [listed('tidy', [SEND])] }),
    })
    const held = await effect.impact.of({
      tenant: 'alice',
      capability: plugin('tidy'),
      change: 'disable',
    })
    expect(held.kind === 'changes' && held.lines.map(line => line.mark)).toEqual(['-'])
    expect(
      await effect.impact.of({ tenant: 'alice', capability: plugin('none'), change: 'remove' }),
    ).toEqual({ kind: 'unavailable', reason: 'the tenant holds no plugin named none' })
  })

  it('tells the members of an official one in effect without asking the loader, which does not load it', async () => {
    const own = { ...listed('tidy', []), official: true }
    const member = { point: 'agent.definitions', key: 'coding', directory: 'agents/coding' }
    const manifest = { ...own.manifest, server: { members: [member] } }
    const { effect } = world({
      listed: async () => ({ kind: 'read', plugins: [{ ...own, manifest }] }),
      server: () => new Map(),
    })
    const placed = await effect.placement.of({ tenant: 'alice', capability: plugin('tidy') })
    expect(placed).toMatchObject({
      kind: 'placed',
      places: [{ point: 'agent.definitions', key: 'coding', standing: 'in effect' }],
    })
  })

  it('is unavailable when what the tenant holds cannot be read', async () => {
    const { effect } = world({ listed: async () => ({ kind: 'unavailable' }) })
    const reason = 'what the tenant holds cannot be read now'
    expect(
      await effect.impact.of({ tenant: 'alice', capability: plugin('tidy'), change: 'disable' }),
    ).toEqual({ kind: 'unavailable', reason })
    expect(await effect.placement.of({ tenant: 'alice', capability: plugin('tidy') })).toEqual({
      kind: 'unavailable',
      reason,
    })
  })
})

describe('where a held plugin is placed now', () => {
  const holding = {
    listed: async () => ({ kind: 'read', plugins: [listed('tidy', [SEND])] }) as const,
  }
  const placed = (over: Partial<PluginEffectPorts>) =>
    world({ ...holding, ...over }).effect.placement.of({
      tenant: 'alice',
      capability: plugin('tidy'),
    })

  it('is in effect where a client told it loaded the version the tenant holds', async () => {
    const version = 'a'.repeat(64)
    expect(await placed({ clients: () => [client([{ version, state: 'loaded' }])] })).toEqual({
      kind: 'placed',
      places: [
        {
          point: 'shell.part-style',
          key: 'session.composer.send',
          side: 'client',
          code: false,
          standing: 'in effect',
          says: '',
        },
      ],
      clients: [{ label: 'desktop-1, connected', says: 'loaded' }],
      advice: null,
    })
  })

  it('names a member without a title by the label a client gives the part its key names (UR-0644)', async () => {
    const titled = { ...SEND, key: 'shell.app', title: '全应用的颜色' }
    const unnamed = { point: 'shell.part-style', key: 'session.unknown-part', data: { base: {} } }
    const told = {
      ...client(),
      points: [
        {
          name: 'shell.part-style',
          contract: {
            item: { kind: 'data' },
            binding: 'run',
            keyFrom: 'shell.parts',
            title: '部位的样式',
          },
        },
        {
          name: 'shell.pages',
          contract: { item: { kind: 'pure' }, binding: 'run', keyFrom: null },
        },
      ],
      parts: [
        { name: 'session.composer.send', label: '发送按钮' },
        { name: 'shell.app', label: '整个应用' },
      ],
    }
    const page = { point: 'shell.pages', key: 'session.composer.send', module: 'p.js', export: 'p' }
    const members = [SEND, titled, unnamed, page]
    const ports = {
      listed: async () => ({ kind: 'read', plugins: [listed('tidy', members)] }) as const,
      clients: () => [told],
    }
    const names = (lines: readonly Readonly<{ title?: string; pointTitle?: string }>[]) =>
      lines.map(line => [line.title, line.pointTitle])
    const expected = [
      ['发送按钮', '部位的样式'],
      ['全应用的颜色', '部位的样式'],
      [undefined, '部位的样式'],
      [undefined, undefined],
    ]
    const { effect } = world(ports)
    const placed = await effect.placement.of({ tenant: 'alice', capability: plugin('tidy') })
    expect(placed.kind === 'placed' && names(placed.places)).toEqual(expected)
    const impact = await effect.impact.of({
      tenant: 'alice',
      capability: plugin('tidy'),
      change: 'disable',
    })
    expect(impact.kind === 'changes' && names(impact.lines)).toEqual(expected)
  })

  it('carries what a client refused of the version the tenant holds', async () => {
    const version = 'a'.repeat(64)
    const refused = [
      {
        at: '2026-11-28T06:00:00.000Z',
        target: 'tidy/v1/add',
        rejection: { at: ['text'], given: '""', allows: 'a text of at least one character' },
      },
    ]
    const told = client([{ version, state: 'loaded' }])
    const answer = await placed({
      clients: () => [{ ...told, plugins: told.plugins.map(each => ({ ...each, refused })) }],
    })
    expect(answer.kind === 'placed' && answer.clients).toEqual([
      { label: 'desktop-1, connected', says: 'loaded', refused },
    ])
  })

  it('carries what went wrong on a connected client (draw and event failures) into ClientLine.failed', async () => {
    const version = 'a'.repeat(64)
    const failures = [
      {
        point: 'shell.pages',
        key: '',
        id: 'weather',
        moment: 'draw' as const,
        when: '2026-12-16T19:00:00Z',
        says: 'Error: page render exploded',
      },
      {
        point: 'shell.actions',
        key: '',
        id: 'weather.refresh',
        moment: 'event' as const,
        when: '2026-12-16T19:00:01Z',
        says: 'Error: button event exploded',
      },
    ]
    const told = client([{ version, state: 'loaded' }])
    const answer = await placed({
      clients: () => [{ ...told, plugins: told.plugins.map(each => ({ ...each, failures })) }],
    })
    expect(answer.kind === 'placed' && answer.clients).toEqual([
      {
        label: 'desktop-1, connected',
        says: 'loaded',
        failed: [
          {
            at: 'shell.pages「weather」',
            moment: 'draw',
            when: '2026-12-16T19:00:00Z',
            says: 'Error: page render exploded',
          },
          {
            at: 'shell.actions「weather.refresh」',
            moment: 'event',
            when: '2026-12-16T19:00:01Z',
            says: 'Error: button event exploded',
          },
        ],
      },
    ])
  })

  it('counts nothing a client told of another version', async () => {
    const version = 'b'.repeat(64)
    const stale = await placed({ clients: () => [client([{ version, state: 'loaded' }])] })
    expect(stale.kind === 'placed' && stale.clients).toEqual([
      { label: 'desktop-1, connected', says: 'not loaded yet' },
    ])
  })

  it('tells an optional member waiting while the server loaded the rest, from the points the server put', async () => {
    const read = readManifest(
      JSON.stringify({
        schema: 1,
        name: 'tidy',
        summary: 'The tidy plugin.',
        server: {
          members: [
            { point: 'notes.labels', key: 'urgent', data: 1 },
            { point: 'board.cards', key: 'tidy', data: 1, optional: true },
          ],
        },
      }),
    )
    if (read.kind !== 'read') throw new Error(read.reason)
    const serverSide = { ...listed('tidy', []), manifest: read.manifest }
    const V = 'a'.repeat(64)
    const placesOf = async (kept: Kept) => {
      const answer = await world({
        listed: async () => ({ kind: 'read', plugins: [serverSide] }),
        clients: () => [],
        server: () => new Map([['tidy', kept]]),
      }).effect.placement.of({ tenant: 'alice', capability: plugin('tidy') })
      return answer.kind === 'placed' ? answer.places : answer
    }
    const standings = async (present?: readonly string[]) => {
      const places = await placesOf({
        kind: 'loaded',
        version: V,
        ...(present !== undefined && { present }),
      })
      return Array.isArray(places) ? places.map(place => place.standing) : places
    }
    expect(await standings([])).toEqual(['in effect', 'waiting'])
    expect(await standings()).toEqual(['in effect', 'waiting'])
    expect(await standings(['board.cards'])).toEqual(['in effect', 'in effect'])

    const aside = await placesOf({
      kind: 'loaded',
      version: V,
      present: ['board.cards'],
      aside: [{ point: 'board.cards', key: 'tidy', id: '', reason: 'the point refused the data' }],
    })
    expect(Array.isArray(aside) && aside.map(({ standing, says }) => [standing, says])).toEqual([
      ['in effect', ''],
      [
        'not in effect',
        'the server could not put this one, and the rest of this plugin is in effect: the point refused the data',
      ],
    ])

    const regenerating = async (overPresent: readonly string[], present: readonly string[]) => {
      const places = await placesOf({
        kind: 'loading',
        version: V,
        next: 'keep',
        present,
        over: V,
        overPresent,
      })
      return Array.isArray(places) ? places.map(place => place.standing) : places
    }
    expect(await regenerating([], ['board.cards'])).toEqual(['in effect', 'not known'])
    expect(await regenerating(['board.cards'], [])).toEqual(['in effect', 'not known'])
    expect(await regenerating(['board.cards'], ['board.cards'])).toEqual(['in effect', 'in effect'])
    expect(
      await placesOf({ kind: 'loading', version: V, next: 'keep', over: 'b'.repeat(64) }).then(
        places => (Array.isArray(places) ? places.map(place => place.standing) : places),
      ),
    ).toEqual(['not known', 'not known'])
  })

  it('tells a place on the server from what the server says of the version the tenant holds', async () => {
    const read = readManifest(
      JSON.stringify({
        schema: 1,
        name: 'tidy',
        summary: 'The tidy plugin.',
        server: { members: [{ point: 'notes.labels', key: 'urgent', data: 1 }] },
      }),
    )
    if (read.kind !== 'read') throw new Error(read.reason)
    const serverSide = { ...listed('tidy', []), manifest: read.manifest }
    const at = (server: PluginEffectPorts['server']) =>
      world({
        listed: async () => ({ kind: 'read', plugins: [serverSide] }),
        clients: () => [],
        server,
      }).effect.placement.of({ tenant: 'alice', capability: plugin('tidy') })
    const says = async (server: PluginEffectPorts['server']) => {
      const answer = await at(server)
      return answer.kind === 'placed'
        ? [answer.places[0]?.standing, answer.places[0]?.says]
        : answer
    }
    const failed = { kind: 'failed', version: 'a'.repeat(64), reason: 'boom' } as const
    expect(await says(() => new Map([['tidy', failed]]))).toEqual([
      'not in effect',
      'the server could not load it: boom',
    ])
    expect(
      await says(() => new Map([['tidy', { kind: 'loaded', version: 'a'.repeat(64) }]])),
    ).toEqual(['in effect', ''])
    expect(
      await says(() => new Map([['tidy', { kind: 'loaded', version: 'b'.repeat(64) }]])),
    ).toEqual(['not known', 'the server has not loaded it yet'])
    expect(await says(() => new Map())).toEqual(['not known', 'the server has not loaded it yet'])
    expect(await says(() => undefined)).toEqual(['not known', 'the server cannot be read now'])
    expect(
      await says(async () => new Map([['tidy', { kind: 'loaded', version: 'a'.repeat(64) }]])),
    ).toEqual(['in effect', ''])
    expect(await says(() => null)).toEqual([
      'not in effect',
      'the server side does not load plugins in this build',
    ])
    const advised = await at(() => new Map([['tidy', failed]]))
    expect(advised.kind === 'placed' && advised.advice).toBe(
      'Fix the file and publish again, or disable it.',
    )
  })

  it('names the hosts the server side reaches, in the order its manifest writes them, and none when it writes none', async () => {
    const reaching = (outbound: unknown) => {
      const read = readManifest(
        JSON.stringify({
          schema: 1,
          name: 'feeds',
          summary: 'The feeds plugin.',
          server: { members: [], ...(outbound !== undefined && { outbound }) },
        }),
      )
      if (read.kind !== 'read') throw new Error(read.reason)
      const plugins = [{ ...listed('feeds', []), manifest: read.manifest }]
      return world({ listed: async () => ({ kind: 'read', plugins }) }).effect.placement.of({
        tenant: 'alice',
        capability: plugin('feeds'),
      })
    }
    const outbound = { hosts: ['feeds.example.com', '127.0.0.1:8080'], credentials: [] }
    const none = { kind: 'placed', places: [], clients: [], advice: null }
    expect(await reaching(outbound)).toStrictEqual({
      ...none,
      reaches: ['feeds.example.com', '127.0.0.1:8080'],
    })
    expect(await reaching(undefined)).toStrictEqual(none)
  })

  it('gives no clients when they cannot be read, and says one it does not hold', async () => {
    const unread = await placed({ clients: () => undefined })
    expect(unread.kind === 'placed' && unread.clients).toBeNull()
    expect(
      await world().effect.placement.of({ tenant: 'alice', capability: plugin('tidy') }),
    ).toEqual({ kind: 'unavailable', reason: 'the tenant holds no plugin named tidy' })
  })
})

describe('a skin among what the tenant holds', () => {
  const version = 'a'.repeat(64)
  const told = (name: string) => ({
    ...client(),
    plugins: [{ name, version, state: 'loaded' as const, reason: null }],
  })
  const holding = {
    listed: async () =>
      ({
        kind: 'read',
        plugins: [
          listed('brand', [SEND]),
          listed('sea', [SEND], true, 'skin'),
          listed('ink', [SEND], true, 'skin'),
        ],
      }) as const,
  }
  const WORN =
    'This is a skin: its members count while it is the skin worn. With one skin enabled the interface wears it; with more, the one a person chose on the assets page.'

  it('rivals nothing where another skin and a plain plugin put on the same key, and says that it counts while worn', async () => {
    const { effect } = world({ ...holding, clients: () => [told('sea')] })
    const placed = await effect.placement.of({ tenant: 'alice', capability: held('skin', 'sea') })
    expect(placed).toMatchObject({
      kind: 'placed',
      places: [{ key: 'session.composer.send', standing: 'in effect', says: '' }],
      advice: WORN,
    })
    const impact = await effect.impact.of({
      tenant: 'alice',
      capability: held('skin', 'sea'),
      change: 'enable',
    })
    expect(impact.kind === 'changes' && impact.lines.map(line => line.mark)).toEqual(['+'])
    expect(impact.kind === 'changes' && impact.advice).toBe(WORN)
  })

  it('is no rival of a plain plugin on the same key', async () => {
    const { effect } = world({ ...holding, clients: () => [told('brand')] })
    expect(
      await effect.placement.of({ tenant: 'alice', capability: plugin('brand') }),
    ).toMatchObject({
      kind: 'placed',
      places: [{ standing: 'in effect' }],
      advice: null,
    })
  })

  it('is told of under its own category: a name held as a skin is not held as a plugin', async () => {
    const { effect } = world(holding)
    expect(await effect.placement.of({ tenant: 'alice', capability: plugin('sea') })).toEqual({
      kind: 'unavailable',
      reason: 'the tenant holds no plugin named sea',
    })
  })
})

describe('最近失败原因只给持有这份 Plugin 的租户', () => {
  const failure = {
    member: { point: 'tool.entry-sources', key: 'faulty__', id: '' },
    version: 'sha256:abc',
    moment: 'call' as const,
    when: '2026-12-15T22:00:00Z',
    says: 'FAULT-7f3a: the tool refused to work',
  }
  const holding = {
    listed: async (tenant: string) => ({
      kind: 'read' as const,
      plugins: tenant === 'alice' ? [listed('tidy', [SEND])] : [],
    }),
  }

  it('持有它的租户读得回，每条带成员、哪一刻与那句话', async () => {
    const asked: string[] = []
    const placed = await world({
      ...holding,
      failures: (tenant, name) => (asked.push(`${tenant}/${name}`), [failure]),
    }).effect.placement.of({ tenant: 'alice', capability: plugin('tidy') })
    if (placed.kind !== 'placed') throw new Error(JSON.stringify(placed))
    expect(asked, 'asked for this tenant and this plugin alone').toEqual(['alice/tidy'])
    expect(placed.failures).toEqual([
      {
        at: 'tool.entry-sources「faulty__」',
        moment: 'call',
        when: '2026-12-15T22:00:00Z',
        says: 'FAULT-7f3a: the tool refused to work',
      },
    ])
  })

  it('别的租户读到的和这一份不存在时一样，口根本不被问', async () => {
    const asked: string[] = []
    const placed = await world({
      ...holding,
      failures: (tenant, name) => (asked.push(`${tenant}/${name}`), [failure]),
    }).effect.placement.of({ tenant: 'mallory', capability: plugin('tidy') })
    expect(placed.kind).toBe('unavailable')
    expect(JSON.stringify(placed)).not.toContain('FAULT-7f3a')
    expect(asked, 'a tenant that does not hold it never reaches the book').toEqual([])
  })
})
