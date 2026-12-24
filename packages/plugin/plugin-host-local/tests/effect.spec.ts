import { describe, expect, it } from 'vitest'
import {
  pluginImpact,
  pluginPlacement,
  type ClientTold,
  type KnownPoint,
  type PluginHeld,
} from '@omne-harness/plugin-host-local'
import {
  ITEM_WAITS,
  PLUGIN_WAITS,
  readManifest,
  type PluginManifest,
} from '@omne-harness/plugin-protocol'

function manifest(name: string, client: readonly unknown[], server?: readonly unknown[]) {
  const read = readManifest(
    JSON.stringify({
      schema: 1,
      name,
      summary: `The ${name} plugin.`,
      client: { members: client },
      ...(server !== undefined && { server: { members: server } }),
    }),
  )
  if (read.kind !== 'read') throw new Error(read.reason)
  return read.manifest
}

const SEND = { point: 'shell.part-style', key: 'session.composer.send', data: { base: {} } }
const ACCENT = { point: 'shell.tokens', key: 'shell.app', data: { '--omne-accent': 'green' } }
const CARD = { point: 'session.tool-call', key: 'Web', module: 'card.js', export: 'card' }

const POINTS: readonly KnownPoint[] = [
  { name: 'shell.part-style', side: 'client', takes: 'data', when: 'running' },
  { name: 'shell.tokens', side: 'client', takes: 'data', when: 'running' },
  { name: 'session.tool-call', side: 'client', takes: 'code', when: 'running' },
  { name: 'shell.pages', side: 'client', takes: 'code', when: 'build' },
  { name: 'shell.sidebar', side: 'client', takes: 'code', when: 'running' },
  { name: 'skill.skills', side: 'server', takes: 'directory', when: 'running' },
]

const held = (name: string, body: PluginManifest, enabled = true): PluginHeld => ({
  name,
  manifest: body,
  enabled,
})

const lines = (answer: ReturnType<typeof pluginImpact>): readonly string[] =>
  answer.lines.map(
    line =>
      `${line.mark} ${line.of === null ? '' : `${line.of}: `}${line.point} / ${line.key}   ${line.says}`,
  )

describe('what publishing a plugin would change', () => {
  it('a server member under a key the deployment holds with a lock would not load: the preview says who holds it', () => {
    const SERVER: readonly KnownPoint[] = [
      { name: 'access.protocols', side: 'server', takes: 'code', when: 'running' },
    ]
    const members = [
      { point: 'access.protocols', key: 'usage/v1', module: 'p.js', export: 'make' },
      { point: 'access.protocols', key: 'mine/v1', module: 'p.js', export: 'make' },
    ]
    const answer = pluginImpact({
      name: 'rival',
      change: 'publish',
      manifest: manifest('rival', [], members),
      held: [],
      points: SERVER,
      lockedBy: (point, key) =>
        point === 'access.protocols' && key === 'usage/v1' ? 'usage-access' : undefined,
    })
    expect(lines(answer)).toEqual([
      "! access.protocols / usage/v1   → locked by usage-access: the deployment holds this key and a tenant's member does not replace it. The plugin would not load.",
      '+ access.protocols / mine/v1   → in effect',
    ])
    expect(answer.advice).toBe('Leave this member out, or give it another key.')
    // A client member is not asked: the lock is of the server tree.
    const client = pluginImpact({
      name: 'pill',
      change: 'publish',
      manifest: manifest('pill', [SEND]),
      held: [],
      points: POINTS,
      lockedBy: () => 'someone',
    })
    expect(lines(client)).toEqual(['+ shell.part-style / session.composer.send   → in effect'])
  })

  it('each member of a point that is there would be in effect; nothing else changes', () => {
    const answer = pluginImpact({
      name: 'pill',
      change: 'publish',
      manifest: manifest('pill', [SEND, ACCENT]),
      held: [],
      points: POINTS,
    })
    expect(lines(answer)).toEqual([
      '+ shell.part-style / session.composer.send   → in effect',
      '+ shell.tokens / shell.app   → in effect',
    ])
    expect(answer.loads).toBe('loads on: client. Server: nothing to load.')
    expect(answer.advice).toBeNull()
  })

  it('a member on a key another enabled plugin of the tenant holds is a conflict, and so becomes the other', () => {
    const answer = pluginImpact({
      name: 'pill',
      change: 'publish',
      manifest: manifest('pill', [SEND]),
      held: [held('round', manifest('round', [SEND])), held('off', manifest('off', [SEND]), false)],
      points: POINTS,
    })
    expect(lines(answer)).toEqual([
      '! shell.part-style / session.composer.send   → conflict with plugin round (same tenant). Neither would be in effect.',
      '~ round: shell.part-style / session.composer.send   in effect → conflict',
    ])
    expect(answer.advice).toBe('Disable round first, or leave this member out.')
  })

  it('on a point that tells its items by id, items of two plugins under other ids are not a conflict; under one id they are', () => {
    const side = (id: string) => ({
      point: 'shell.sidebar',
      key: '',
      id,
      module: 's.js',
      export: 's',
    })
    const publishing = (theirs: string) =>
      pluginImpact({
        name: 'weather',
        change: 'publish',
        manifest: manifest('weather', [side('weather-now')]),
        held: [held('notes', manifest('notes', [side(theirs)]))],
        points: POINTS,
      })
    expect(publishing('notes-recent').lines).toEqual([
      {
        mark: '+',
        of: null,
        point: 'shell.sidebar',
        key: '',
        id: 'weather-now',
        says: '→ in effect',
      },
    ])
    expect(publishing('weather-now').lines.map(line => [line.mark, line.of, line.id])).toEqual([
      ['!', null, 'weather-now'],
      ['~', 'notes', 'weather-now'],
    ])
  })

  it('members of two plugins on one point under other keys are not a conflict', () => {
    const SUBMIT = { point: 'shell.part-style', key: 'session.composer.submit', data: { base: {} } }
    const answer = pluginImpact({
      name: 'pill',
      change: 'publish',
      manifest: manifest('pill', [SEND]),
      held: [held('round', manifest('round', [SUBMIT]))],
      points: POINTS,
    })
    expect(lines(answer)).toEqual(['+ shell.part-style / session.composer.send   → in effect'])
  })

  it('a point that is not there now is said, with the nearest names that are', () => {
    const typo = { ...ACCENT, point: 'shell.token' }
    const answer = pluginImpact({
      name: 'green',
      change: 'publish',
      manifest: manifest('green', [typo]),
      held: [],
      points: POINTS,
    })
    expect(lines(answer)).toEqual([
      '! shell.token / shell.app   → shell.token is not a point now. Nearest: shell.tokens. It would not be placed.',
    ])
    expect(answer.advice).toBe(
      'OmneExtensionPoints find and tree list the points that are there now.',
    )
  })

  it('a member written the way its point does not take is said', () => {
    const wrong = {
      point: 'shell.part-style',
      key: 'session.composer.send',
      module: 'a.js',
      export: 'a',
    }
    const answer = pluginImpact({
      name: 'pill',
      change: 'publish',
      manifest: manifest('pill', [wrong]),
      held: [],
      points: POINTS,
    })
    expect(lines(answer)).toEqual([
      '! shell.part-style / session.composer.send   → shell.part-style takes data; this member gives code. OmneExtensionPoints show shell.part-style says what a member must give.',
    ])
  })

  it('data on a point that takes code is in effect when a guest form takes it, and said otherwise', () => {
    const block = { point: 'notes.blocks', key: 'notes.count', data: { from: 'count' } }
    const told = (form: boolean) =>
      lines(
        pluginImpact({
          name: 'notes',
          change: 'publish',
          manifest: manifest('notes', [], [block]),
          held: [],
          points: [
            {
              name: 'notes.blocks',
              side: 'server',
              takes: 'code',
              when: 'running',
              ...(form && { form: true }),
            },
          ],
        }),
      )
    expect(told(true)).toEqual(['+ notes.blocks / notes.count   → in effect'])
    expect(told(false)).toEqual([
      '! notes.blocks / notes.count   → notes.blocks takes code; this member gives data. OmneExtensionPoints show notes.blocks says what a member must give.',
    ])
  })

  it('a point fixed when the app is built is late', () => {
    const page = { point: 'shell.pages', key: 'reports', module: 'a.js', export: 'a' }
    const answer = pluginImpact({
      name: 'reports',
      change: 'publish',
      manifest: manifest('reports', [page]),
      held: [],
      points: POINTS,
    })
    expect(lines(answer)).toEqual([
      '! shell.pages / reports   → late: this point is fixed when the app is built. It would not show.',
    ])
  })

  it('a closed point is closed, with the reason the loader gives, before what it takes or when it is fixed', () => {
    const gate = { point: 'shell.gate', key: '', module: 'a.js', export: 'a' }
    const closed: KnownPoint = {
      name: 'shell.gate',
      side: 'client',
      takes: 'code',
      when: 'build',
      closed: { why: 'no-tenant', note: 'Nobody is signed in here.' },
    }
    const answer = pluginImpact({
      name: 'gate',
      change: 'publish',
      manifest: manifest('gate', [gate]),
      held: [],
      points: [...POINTS, closed],
    })
    expect(lines(answer)).toEqual([
      '! shell.gate /    → the point is closed to plugins (no-tenant): Nobody is signed in here. It would not be in effect.',
    ])
  })

  it('says so when the points of a side are not known: no client is connected', () => {
    const answer = pluginImpact({
      name: 'pill',
      change: 'publish',
      manifest: manifest('pill', [SEND]),
      held: [],
      points: POINTS.filter(point => point.side === 'server'),
      unknownSides: ['client'],
    })
    expect(lines(answer)).toEqual([
      '+ shell.part-style / session.composer.send   → placed when a client loads it; no client is connected now to say whether this point is there',
    ])
  })

  it('a new version of a held plugin: what it no longer writes goes away', () => {
    const answer = pluginImpact({
      name: 'pill',
      change: 'publish',
      manifest: manifest('pill', [SEND]),
      held: [held('pill', manifest('pill', [SEND, ACCENT]))],
      points: POINTS,
    })
    expect(lines(answer)).toEqual([
      '+ shell.part-style / session.composer.send   → in effect',
      '- shell.tokens / shell.app   → goes away: the new version does not write it',
    ])
  })

  it('a server member is said not to load: the server side does not load plugins', () => {
    const skill = { point: 'skill.skills', key: 'notes', directory: 'skills/notes' }
    const answer = pluginImpact({
      name: 'notes',
      change: 'publish',
      manifest: manifest('notes', [], [skill]),
      held: [],
      points: POINTS,
      serverLoads: false,
    })
    expect(lines(answer)).toEqual([
      '! skill.skills / notes   → not loaded: the server side does not load plugins in this build',
    ])
    expect(answer.loads).toBe('loads on: server.')
  })

  it('a plugin that reaches out says which hosts it would reach, one by one', () => {
    const skill = { point: 'skill.skills', key: 'notes', directory: 'skills/notes' }
    const read = readManifest(
      JSON.stringify({
        schema: 1,
        name: 'feeds',
        summary: 'Reads feeds.',
        server: {
          members: [skill],
          outbound: { hosts: ['127.0.0.1:1', 'feeds.example.com'], credentials: [] },
        },
      }),
    )
    if (read.kind !== 'read') throw new Error(read.reason)
    const told = (manifest: PluginManifest) =>
      pluginImpact({ name: 'feeds', change: 'enable', manifest, held: [], points: POINTS })
    expect(told(read.manifest)).toEqual({
      lines: [{ mark: '+', of: null, point: 'skill.skills', key: 'notes', says: '→ in effect' }],
      loads: 'loads on: server. Reaches out to: 127.0.0.1:1, feeds.example.com.',
      code: [],
      advice: null,
    })
    const bare = { ...read.manifest, server: { members: [] } }
    expect(told(bare).loads).toBe('nothing to load: the manifest writes no member.')
    const reachOnly = { ...read.manifest, server: { members: [], outbound: { hosts: ['x.io'] } } }
    expect(told(reachOnly).loads).toBe(
      'nothing to load: the manifest writes no member. Reaches out to: x.io.',
    )
  })
})

describe('a point whose data may use only the names it lists', () => {
  const TOKENS: KnownPoint = {
    name: 'shell.tokens',
    side: 'client',
    takes: 'data',
    when: 'running',
    dataKeys: ['--omne-accent', '--omne-accent-strong', '--omne-surface'],
  }
  const impactOf = (data: unknown) =>
    lines(
      pluginImpact({
        name: 'green',
        change: 'publish',
        manifest: manifest('green', [{ point: 'shell.tokens', key: 'shell.app', data }]),
        held: [],
        points: [TOKENS],
      }),
    )

  it('a name it does not list is said before anything is published, with the nearest it does list', () => {
    expect(impactOf({ '--accent': 'green' })).toEqual([
      '! shell.tokens / shell.app   → --accent is not a name this point takes. Nearest: --omne-accent. OmneExtensionPoints show shell.tokens lists them. It would not be in effect.',
    ])
  })

  it('names it lists are in effect; one wrong name among them is the one said', () => {
    expect(impactOf({ '--omne-accent': 'green', '--omne-surface': 'white' })).toEqual([
      '+ shell.tokens / shell.app   → in effect',
    ])
    expect(impactOf({ '--omne-accent': 'green', colour: 'x' })[0]).toContain(
      'colour is not a name this point takes. OmneExtensionPoints show shell.tokens lists them.',
    )
  })

  it('data that is not an object is left to the point to judge', () => {
    expect(impactOf('green')).toEqual(['+ shell.tokens / shell.app   → in effect'])
  })
})

describe('what is near a name that is not there', () => {
  const impactOf = (point: string) =>
    lines(
      pluginImpact({
        name: 'x',
        change: 'publish',
        manifest: manifest('x', [{ point, key: 'k', data: {} }]),
        held: [],
        points: POINTS,
      }),
    )[0]

  it('names nothing when no point is near: a far name is not offered as what was meant', () => {
    expect(impactOf('reports.sections')).toBe(
      '! reports.sections / k   → reports.sections is not a point now. It would not be placed.',
    )
  })

  it('names the nearest, three at the most', () => {
    expect(impactOf('shell.token')).toContain('Nearest: shell.tokens.')
    expect(impactOf('shell.page')).toContain('Nearest: shell.pages.')
  })

  it('says what the catalog would say when the place of a member breaks the arity of its point', () => {
    const ONE: KnownPoint = {
      name: 'notes.one',
      side: 'server',
      takes: 'data',
      when: 'running',
      rules: { arity: 'one', binding: 'run', item: { kind: 'data', fields: { label: 'string' } } },
    }
    const KEYED: KnownPoint = {
      name: 'notes.keyed',
      side: 'server',
      takes: 'data',
      when: 'running',
      rules: {
        arity: 'keyed-one',
        binding: 'run',
        item: { kind: 'data', fields: { label: 'string' } },
      },
    }
    const ans = pluginImpact({
      name: 'notes',
      change: 'publish',
      manifest: manifest(
        'notes',
        [],
        [
          { point: 'notes.one', key: 'k', data: { label: 'x' } },
          { point: 'notes.one', key: '', id: 'mine', data: { label: 'x' } },
          { point: 'notes.keyed', key: 'k', rank: 2, data: { label: 'x' } },
          { point: 'notes.keyed', key: 'k2', data: {} },
        ],
      ),
      held: [],
      points: [ONE, KEYED],
      files: ['plugin.json'],
    })
    expect(lines(ans)).toEqual([
      '! notes.one / k   → this point takes no key. OmneExtensionPoints show notes.one says what a member of it is. It would not be in effect.',
      '! notes.one /    → the point holds one item, so a member writes no id and no rank. OmneExtensionPoints show notes.one says what a member of it is. It would not be in effect.',
      '! notes.keyed / k   → the point holds one item for a key, so a member writes no id and no rank. OmneExtensionPoints show notes.keyed says what a member of it is. It would not be in effect.',
      '! notes.keyed / k2   → the item lacks label (string). OmneExtensionPoints show notes.keyed says what a member of it is. It would not be in effect.',
    ])
  })

  it('catches data misfits, key misfits, missing files and missing ports in preview, and prints what code must give back', () => {
    const RICH: readonly KnownPoint[] = [
      {
        name: 'notes.sources',
        side: 'server',
        takes: 'data',
        when: 'running',
        rules: {
          arity: 'keyed-one',
          binding: 'run',
          keyShape: { kind: 'pattern', pattern: '^notes\\.', says: 'notes.<name>' },
          item: {
            kind: 'data',
            fields: {},
            shape: { kind: 'object', fields: { url: { shape: { kind: 'text' } } } },
          },
        },
      },
      {
        name: 'notes.handler',
        side: 'server',
        takes: 'code',
        when: 'running',
        rules: {
          arity: 'keyed-one',
          binding: 'run',
          item: {
            kind: 'effect',
            fields: {},
            shape: {
              kind: 'object',
              fields: {
                run: { shape: { kind: 'function', takes: [], gives: { kind: 'boolean' } } },
              },
            },
          },
        },
      },
    ]
    const misfitAns = pluginImpact({
      name: 'notes',
      change: 'publish',
      manifest: manifest(
        'notes',
        [],
        [
          { point: 'notes.sources', key: 'notes.a', data: {} },
          { point: 'notes.sources', key: 'bad', data: { url: 'x' } },
          { point: 'notes.handler', key: 'h1', module: 'gone.js', export: 'make' },
          { point: 'notes.handler', key: 'h2', module: 'here.js', export: 'make' },
          { point: 'skill.skills', key: 's1', directory: 'skills/missing' },
          { point: 'skill.skills', key: 's2', directory: 'skills/present' },
        ],
      ),
      held: [],
      points: [
        ...RICH,
        { name: 'skill.skills', side: 'server', takes: 'directory', when: 'running' },
      ],
      files: ['plugin.json', 'here.js', 'skills/present/SKILL.md'],
    })
    expect(lines(misfitAns)).toEqual([
      '! notes.sources / notes.a   → url: nothing; this place takes text. OmneExtensionPoints show notes.sources says what a member of it is. It would not be in effect.',
      '! notes.sources / bad   → key: the text "bad"; this place takes text matching ^notes\\.. OmneExtensionPoints show notes.sources says what a member of it is. It would not be in effect.',
      '! notes.handler / h1   → module: the package has no file "gone.js"; write that file in the directory or fix module. It would not load.',
      '+ notes.handler / h2   → in effect if what make gives back fits (checked when loaded, not run here): { run: () => boolean }',
      '! skill.skills / s1   → directory: the package has no directory "skills/missing"; write it in the package or fix directory. It would not load.',
      '+ skill.skills / s2   → in effect',
    ])
    const portManifest = JSON.parse(
      JSON.stringify({
        schema: 1,
        name: 'notes',
        summary: 's',
        server: {
          needs: ['unknown-port'],
          members: [{ point: 'notes.handler', key: 'h2', module: 'here.js', export: 'make' }],
        },
      }),
    )
    const parsedPort = readManifest(JSON.stringify(portManifest))
    if (parsedPort.kind !== 'read') throw new Error(parsedPort.reason)
    const portAns = pluginImpact({
      name: 'notes',
      change: 'publish',
      manifest: parsedPort.manifest,
      held: [],
      points: RICH,
      files: ['plugin.json', 'here.js'],
      knownPorts: { server: ['storage'] },
    })
    expect(lines(portAns)[0]).toContain('port "unknown-port" is not lent on server (lent: storage)')
  })
})

describe('what disabling, removing or enabling a held plugin would change', () => {
  const round = held('round', manifest('round', [SEND]))

  it.each(['disable', 'remove'] as const)(
    '%s: its members go away, and what it was in conflict with comes back',
    change => {
      const answer = pluginImpact({
        name: 'pill',
        change,
        manifest: manifest('pill', [SEND, ACCENT]),
        held: [held('pill', manifest('pill', [SEND, ACCENT])), round],
        points: POINTS,
      })
      expect(lines(answer)).toEqual([
        '- shell.part-style / session.composer.send   → no longer in effect',
        '~ round: shell.part-style / session.composer.send   conflict → in effect',
        '- shell.tokens / shell.app   → no longer in effect; what it had replaced is back',
      ])
    },
  )

  it('enable: as publishing what it holds', () => {
    const answer = pluginImpact({
      name: 'pill',
      change: 'enable',
      manifest: manifest('pill', [SEND]),
      held: [held('pill', manifest('pill', [SEND]), false), round],
      points: POINTS,
    })
    expect(lines(answer)[0]).toBe(
      '! shell.part-style / session.composer.send   → conflict with plugin round (same tenant). Neither would be in effect.',
    )
  })
})

describe('where a held plugin is placed now', () => {
  const pill = manifest('pill', [SEND, CARD])
  const loaded = { client: 'desktop-1', state: 'loaded', reason: null } as const

  it('is in effect where every connected client loaded it', () => {
    const answer = pluginPlacement({
      name: 'pill',
      manifest: pill,
      enabled: true,
      held: [],
      clients: [loaded],
      server: null,
    })
    expect(answer.places).toEqual([
      {
        point: 'shell.part-style',
        key: 'session.composer.send',
        side: 'client',
        code: false,
        standing: 'in effect',
        says: '',
      },
      {
        point: 'session.tool-call',
        key: 'Web',
        side: 'client',
        code: true,
        standing: 'in effect',
        says: '',
      },
    ])
    expect(answer.clients).toEqual([{ label: 'desktop-1, connected', says: 'loaded' }])
    expect(answer.advice).toBeNull()
  })

  it('says under a client what it refused of the plugin lately', () => {
    const refused = [
      {
        at: '2026-11-28T06:00:00.000Z',
        target: 'weather/v1/look',
        rejection: { at: ['days'], given: '30', allows: 'a whole number from 1 to 7' },
      },
    ]
    const answer = pluginPlacement({
      name: 'pill',
      manifest: pill,
      enabled: true,
      held: [],
      clients: [{ ...loaded, refused }],
      server: null,
    })
    expect(answer.clients).toEqual([{ label: 'desktop-1, connected', says: 'loaded', refused }])
  })

  it('is not in effect where a client could not load it, with what the client said', () => {
    const failed = {
      client: 'desktop-1',
      state: 'failed',
      reason: 'card.js threw: TypeError',
    } as const
    const answer = pluginPlacement({
      name: 'pill',
      manifest: pill,
      enabled: true,
      held: [],
      clients: [failed],
      server: null,
    })
    expect(answer.places.map(place => [place.standing, place.says])).toEqual([
      ['not in effect', 'the client could not load it: card.js threw: TypeError'],
      ['not in effect', 'the client could not load it: card.js threw: TypeError'],
    ])
    expect(answer.clients).toEqual([
      { label: 'desktop-1, connected', says: 'failed: card.js threw: TypeError' },
    ])
    expect(answer.advice).toBe('Fix the file and publish again, or disable it.')
  })

  it('is told by the clients whose shell carries the member: one that does not carry it has no say (UR-0597, UR-0651)', () => {
    const page = { point: 'shell.pages', key: '', id: 'notes', module: 'page.js', export: 'page' }
    const timer = { point: 'desk.widget', key: 'pomodoro.timer', module: 't.js', export: 't' }
    const notes = manifest('notes', [page, timer])
    const main = { client: 'main-1', state: 'loaded', reason: null, notCarried: [timer] } as const
    const widgets = {
      client: 'widgets-1',
      state: 'loaded',
      reason: null,
      notCarried: [page],
    } as const
    const told = (clients: readonly ClientTold[]) =>
      pluginPlacement({
        name: 'notes',
        manifest: notes,
        enabled: true,
        held: [],
        clients,
        server: null,
      }).places.map(place => [place.point, place.standing, place.says])
    expect(told([main, widgets])).toEqual([
      ['shell.pages', 'in effect', ''],
      ['desk.widget', 'in effect', ''],
    ])
    expect(told([main, { client: 'widgets-1', state: null, reason: null }])).toEqual([
      ['shell.pages', 'in effect', ''],
      ['desk.widget', 'not known', 'a client has not loaded it yet'],
    ])
    const broken = {
      ...widgets,
      state: 'failed',
      reason: 't.js exports no function named t',
    } as const
    expect(told([main, broken])).toEqual([
      ['shell.pages', 'in effect', ''],
      [
        'desk.widget',
        'not in effect',
        'the client could not load it: t.js exports no function named t',
      ],
    ])
    expect(told([main])).toEqual([
      ['shell.pages', 'in effect', ''],
      ['desk.widget', 'not known', 'no connected client carries this point'],
    ])
  })

  it('is stopped where the app did not come up with it', () => {
    const stopped = { client: 'desktop-1', state: 'held', reason: null } as const
    const answer = pluginPlacement({
      name: 'pill',
      manifest: pill,
      enabled: true,
      held: [],
      clients: [stopped],
      server: null,
    })
    expect(answer.clients).toEqual([
      {
        label: 'desktop-1, connected',
        says: 'stopped: the app did not come up twice in a row with this one wanted. It runs without it. Publish a new version, or disable it.',
      },
    ])
    expect(answer.places[0]?.standing).toBe('not in effect')
  })

  it('is in conflict with another enabled plugin of the tenant on the same key', () => {
    const answer = pluginPlacement({
      name: 'pill',
      manifest: pill,
      enabled: true,
      held: [held('round', manifest('round', [SEND]))],
      clients: [loaded],
      server: null,
    })
    expect(answer.places[0]).toEqual({
      point: 'shell.part-style',
      side: 'client',
      code: false,
      key: 'session.composer.send',
      standing: 'conflict',
      says: 'with plugin round; neither is in effect',
    })
    expect(answer.places[1]?.standing).toBe('in effect')
  })

  it('tells the id of an item on a point that tells its items by id; pages of two plugins under other ids are both in effect', () => {
    const page = (id: string) => ({
      point: 'shell.sidebar',
      key: '',
      id,
      module: 's.js',
      export: 's',
    })
    const answer = pluginPlacement({
      name: 'weather',
      manifest: manifest('weather', [page('weather-now')]),
      enabled: true,
      held: [held('notes', manifest('notes', [page('notes-recent')]))],
      clients: [loaded],
      server: null,
    })
    expect(answer.places).toEqual([
      {
        point: 'shell.sidebar',
        key: '',
        id: 'weather-now',
        side: 'client',
        code: true,
        standing: 'in effect',
        says: '',
      },
    ])
  })

  it('is not known while no client is connected, and not in effect while it is disabled', () => {
    const none = pluginPlacement({
      name: 'pill',
      manifest: pill,
      enabled: true,
      held: [],
      clients: [],
      server: null,
    })
    expect(none.places[0]).toMatchObject({
      standing: 'not known',
      says: 'no client is connected to say',
    })
    expect(none.clients).toEqual([])
    const off = pluginPlacement({
      name: 'pill',
      manifest: pill,
      enabled: false,
      held: [],
      clients: [loaded],
      server: null,
    })
    expect(off.places[0]).toMatchObject({ standing: 'not in effect', says: 'it is disabled' })
  })

  it('is not in effect while a client waits for what it lacks, and says what the client waits for', () => {
    const answer = pluginPlacement({
      name: 'pill',
      manifest: pill,
      enabled: true,
      held: [],
      clients: [{ client: 'desktop-1', state: 'waiting', reason: 'the point session.tool-call' }],
      server: null,
    })
    expect(answer.places.map(place => [place.standing, place.says])).toEqual([
      ['not in effect', 'the client waits for what it lacks'],
      ['not in effect', 'the client waits for what it lacks'],
    ])
    expect(answer.clients).toEqual([
      {
        label: 'desktop-1, connected',
        says: 'waits for the point session.tool-call: it loads by itself when that is there',
      },
    ])
    const told = pluginPlacement({
      name: 'pill',
      manifest: pill,
      enabled: true,
      held: [],
      clients: [{ client: 'desktop-1', state: 'waiting', reason: null }],
      server: null,
    })
    expect(told.clients?.[0]?.says).toBe(
      'waits for what it lacks: it loads by itself when that is there',
    )
    const one = pluginPlacement({
      name: 'pill',
      manifest: pill,
      enabled: true,
      held: [],
      clients: [{ client: 'desktop-1', state: 'waiting', reason: null }, loaded],
      server: null,
    })
    expect(one.places[0]?.standing).toBe('not in effect')
  })

  it('says a client that told nothing of it has not loaded it yet', () => {
    const answer = pluginPlacement({
      name: 'pill',
      manifest: pill,
      enabled: true,
      held: [],
      clients: [{ client: 'desktop-1', state: null, reason: null }],
      server: null,
    })
    expect(answer.clients).toEqual([{ label: 'desktop-1, connected', says: 'not loaded yet' }])
    expect(answer.places[0]?.standing).toBe('not known')
  })

  it('tells each place on the server from the server, and each place on a client from the clients', () => {
    const label = { point: 'notes.labels', key: 'urgent', data: 1 }
    const both = manifest('pill', [SEND], [label])
    const at = (state: 'loading' | 'loaded' | 'failed' | 'held' | null) =>
      pluginPlacement({
        name: 'pill',
        manifest: both,
        enabled: true,
        held: [],
        clients: [loaded],
        server: { state, reason: state === 'failed' ? 'labels.js threw: boom' : null },
      }).places.map(place => [place.point, place.standing, place.says])
    expect(at('loaded')).toEqual([
      ['shell.part-style', 'in effect', ''],
      ['notes.labels', 'in effect', ''],
    ])
    expect(at('failed')[1]).toEqual([
      'notes.labels',
      'not in effect',
      'the server could not load it: labels.js threw: boom',
    ])
    expect(at('held')[1]?.[2]).toBe(
      'the server stopped loading it: it went down twice in a row while loading it or in calls of it. Publish a new version, or disable it and enable it again.',
    )
    expect(at('loading')[1]?.slice(1)).toEqual(['not known', 'the server is loading it'])
    expect(at(null)[1]?.slice(1)).toEqual(['not known', 'the server has not loaded it yet'])
    expect(at('failed')[0]?.[1]).toBe('in effect')
  })

  it('clients are not known when they cannot be read', () => {
    const answer = pluginPlacement({
      name: 'pill',
      manifest: pill,
      enabled: true,
      held: [],
      clients: null,
      server: null,
    })
    expect(answer.clients).toBeNull()
    expect(answer.places[0]).toMatchObject({ standing: 'not known' })
  })
})

describe('the names a person sees, on the lines of an impact and of where it is placed', () => {
  const page = {
    point: 'shell.pages',
    key: '',
    id: 'weather',
    title: '天气',
    module: 'p.js',
    export: 'page',
  }
  const titled: readonly KnownPoint[] = POINTS.map(point =>
    point.name === 'shell.pages' ? { ...point, title: '一级页面' } : point,
  )
  const named = (line: Readonly<{ title?: string; pointTitle?: string }>) => [
    line.title,
    line.pointTitle,
  ]

  it('a line carries the title the member gives itself and the title of its point', () => {
    const body = manifest('weather', [page, SEND])
    const impact = pluginImpact({
      name: 'weather',
      change: 'publish',
      manifest: body,
      held: [],
      points: titled,
    })
    expect(impact.lines.map(named)).toEqual([
      ['天气', '一级页面'],
      [undefined, undefined],
    ])
    const placed = pluginPlacement({
      name: 'weather',
      manifest: body,
      enabled: true,
      held: [],
      clients: null,
      server: null,
      points: titled,
    })
    expect(placed.places.map(named)).toEqual([
      ['天气', '一级页面'],
      [undefined, undefined],
    ])
  })
})

describe('a plugin that puts on a point it declares itself', () => {
  const rules = {
    name: 'draw.pieces',
    title: '画件',
    arity: 'keyed-one',
    binding: 'run',
    item: { kind: 'data', fields: { code: 'string' } },
  }
  const told = (data: unknown, declared: unknown = rules) =>
    lines(
      pluginImpact({
        name: 'draw',
        change: 'publish',
        manifest: manifest(
          'draw',
          [],
          [
            { point: 'dynamis.points', key: 'draw.pieces', data: declared },
            { point: 'draw.pieces', key: 'chart', data },
          ],
        ),
        held: [],
        points: POINTS,
      }),
    ).filter(each => each.includes('draw.pieces / chart'))

  it('tells of the member as the loader will take it: by the rules the package itself declares', () => {
    expect(told({ code: 'x' })).toEqual(['+ draw.pieces / chart   → in effect'])
    expect(told({ url: 'x' })[0]).toContain('the item lacks code (string)')
  })

  it('a declaration nothing can be judged by, or one closed to tenants, does not count as in effect', () => {
    expect(told({ code: 'x' }, { name: 'draw.pieces' })[0]).toMatch(/^!.*is not a point now/u)
    const only = { only: 'deployment', why: 'it is the deployment', note: 'ask the operator' }
    expect(told({ code: 'x' }, { ...rules, scopes: only })[0]).toMatch(
      /^!.*would not be in effect/u,
    )
  })
})

describe('disabling a plugin that declares a point', () => {
  it('names each other plugin that puts on that point: it waits until the point is back', () => {
    const rules = {
      name: 'atlas.sources',
      title: '主题的来源',
      arity: 'keyed-list',
      binding: 'run',
      item: { kind: 'data', fields: { url: 'string' } },
    }
    const atlas = manifest(
      'atlas',
      [],
      [{ point: 'dynamis.points', key: 'atlas.sources', data: rules }],
    )
    const more = manifest('more', [], [{ point: 'atlas.sources', key: 'park', data: { url: 'x' } }])
    const away = manifest('away', [], [{ point: 'atlas.sources', key: 'far', data: { url: 'y' } }])
    const answer = pluginImpact({
      name: 'atlas',
      change: 'disable',
      manifest: atlas,
      held: [held('atlas', atlas), held('more', more), held('away', away, false)],
      points: POINTS,
    })
    const waits = answer.lines.filter(each => each.point === 'atlas.sources')
    expect(waits.map(each => [each.mark, each.of, each.key])).toEqual([['~', 'more', 'park']])
    expect(waits[0]?.says).toMatch(/waits/u)
  })
})

describe('what went wrong on the server side goes out with the placement', () => {
  const pill = manifest('pill', [SEND])
  const failure = {
    member: { point: 'session.tool-call', key: 'Web', id: '' },
    version: 'sha256:abc',
    moment: 'call' as const,
    when: '2026-12-15T21:00:00Z',
    says: 'FAULT-7f3a: the tool refused to work',
  }

  it('names the member it happened in and keeps the order it was given', () => {
    const answer = pluginPlacement({
      name: 'pill',
      manifest: pill,
      enabled: true,
      held: [],
      clients: null,
      server: null,
      failures: [failure, { ...failure, moment: 'load', says: 'card.js could not be loaded' }],
    })
    expect(answer.failures).toEqual([
      {
        at: 'session.tool-call「Web」',
        moment: 'call',
        when: '2026-12-15T21:00:00Z',
        says: 'FAULT-7f3a: the tool refused to work',
      },
      {
        at: 'session.tool-call「Web」',
        moment: 'load',
        when: '2026-12-15T21:00:00Z',
        says: 'card.js could not be loaded',
      },
    ])
  })

  it('says nothing of them when it was told nothing: none is not the same as never went wrong', () => {
    const answer = pluginPlacement({
      name: 'pill',
      manifest: pill,
      enabled: true,
      held: [],
      clients: null,
      server: null,
    })
    expect(answer.failures).toBeUndefined()
  })
})

describe('an optional member on a point another plugin declares', () => {
  const TOOL = { point: 'skill.skills', key: 'life', directory: 'skills/life' }
  const PIECE = { point: 'drawing.pieces', key: 'weather', data: {}, optional: true }
  const life = manifest('life', [], [TOOL, PIECE])
  const waitsFor =
    'waits for point drawing.pieces, which another plugin declares: the rest of this plugin is in effect, and this one is put by itself once that point is there'

  it('while its point is not there, the server loaded the rest: that member waits and the others are in effect', () => {
    const at = (server: Parameters<typeof pluginPlacement>[0]['server']) =>
      pluginPlacement({
        name: 'life',
        manifest: life,
        enabled: true,
        held: [],
        clients: [],
        server,
      }).places.map(place => [place.point, place.standing, place.says])
    expect(at({ state: 'loaded', reason: null, present: [] })).toEqual([
      ['skill.skills', 'in effect', ''],
      ['drawing.pieces', 'waiting', waitsFor],
    ])
    expect(at({ state: 'loaded', reason: null, present: ['drawing.pieces'] })).toEqual([
      ['skill.skills', 'in effect', ''],
      ['drawing.pieces', 'in effect', ''],
    ])
    for (const server of [
      { state: 'failed', reason: 'boom', present: [] },
      { state: 'waiting', reason: 'port web' },
    ] as const) {
      const [rest, optional] = at(server)
      expect(optional?.slice(1)).toEqual(rest?.slice(1))
      expect(rest?.[1]).toBe('not in effect')
    }
  })

  it('published while its point is not there: the impact says it waits, not that it would not be placed', () => {
    const answer = pluginImpact({
      name: 'life',
      change: 'publish',
      manifest: life,
      held: [],
      points: POINTS,
    })
    const line = answer.lines.find(each => each.point === 'drawing.pieces')
    expect(line?.mark).toBe('+')
    expect(line?.says).toBe(
      '→ waits for point drawing.pieces, which another plugin declares: the rest of this plugin does not wait for it; this one is placed once that point is there',
    )
    expect(answer.advice ?? '').not.toMatch(/OmneExtensionPoints find/u)
  })

  it('the plugin that declares its point is disabled: only that member waits, the rest of its plugin stays', () => {
    const drawing = manifest(
      'drawing',
      [],
      [
        {
          point: 'dynamis.points',
          key: 'drawing.pieces',
          data: {
            name: 'drawing.pieces',
            title: '画件',
            arity: 'keyed-one',
            binding: 'run',
            item: { kind: 'data', fields: { code: 'string' } },
          },
        },
      ],
    )
    const answer = pluginImpact({
      name: 'drawing',
      change: 'disable',
      manifest: drawing,
      held: [held('drawing', drawing), held('life', life)],
      points: POINTS,
    })
    const waits = answer.lines.filter(each => each.point === 'drawing.pieces')
    expect(waits.map(each => [each.of, each.says])).toEqual([['life', ITEM_WAITS]])
    const required = manifest('life', [], [TOOL, { ...PIECE, optional: undefined }])
    const all = pluginImpact({
      name: 'drawing',
      change: 'remove',
      manifest: drawing,
      held: [held('drawing', drawing), held('life', required)],
      points: POINTS,
    })
    expect(
      all.lines.filter(each => each.point === 'drawing.pieces').map(each => [each.of, each.says]),
    ).toEqual([['life', PLUGIN_WAITS]])
  })

  it('the server tree cannot be read: an optional member is not known now, not waiting', () => {
    const answer = pluginImpact({
      name: 'life',
      change: 'publish',
      manifest: life,
      held: [],
      points: POINTS,
      unknownSides: ['server'],
    })
    expect(answer.lines.find(each => each.point === 'drawing.pieces')?.says).toBe(
      '→ placed when a server loads it; no server is connected now to say whether this point is there. The rest of this plugin does not wait for it',
    )
  })

  it('locked on a point there: only that member would not be put', () => {
    const answer = pluginImpact({
      name: 'life',
      change: 'publish',
      manifest: life,
      held: [],
      points: [
        ...POINTS,
        { name: 'drawing.pieces', side: 'server', takes: 'data', when: 'running' },
      ],
      lockedBy: point => (point === 'drawing.pieces' ? 'the deployment' : undefined),
    })
    expect(answer.lines.find(each => each.point === 'drawing.pieces')?.says).toMatch(
      /This one would not be put; the rest of this plugin would be in effect\.$/u,
    )
  })

  it('a member the server set aside is not in effect, with why, and the rest is in effect', () => {
    const places = pluginPlacement({
      name: 'life',
      manifest: life,
      enabled: true,
      held: [],
      clients: [],
      server: {
        state: 'loaded',
        reason: null,
        present: ['drawing.pieces'],
        aside: [{ point: 'drawing.pieces', key: 'weather', id: '', reason: 'it misfits' }],
      },
    })
    expect(places.places.map(place => [place.standing, place.says])).toEqual([
      ['in effect', ''],
      [
        'not in effect',
        'the server could not put this one, and the rest of this plugin is in effect: it misfits',
      ],
    ])
    expect(places.advice).not.toBe(null)
  })
})
