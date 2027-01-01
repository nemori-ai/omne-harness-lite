import {
  SERVER_RUNTIME,
  serverInstall,
  type ServerEntry,
  type ServerInstallPorts,
  type ServerPoint,
} from '@omne-harness/plugin-host-local'
import { catalogContract } from '@omne-harness/dynamis'
import {
  memberDigest,
  type Member,
  type PointRules,
  type Wanted,
} from '@omne-harness/plugin-protocol'
import { describe, expect, it } from 'vitest'

const SCOPE = ['tenant', 'alice'] as const
const rules = (
  kind: 'data' | 'pure',
  binding: 'run' | 'build' = 'run',
  arity: PointRules['arity'] = 'keyed-list',
): PointRules => ({
  arity,
  binding,
  item: { kind, fields: kind === 'data' ? { colour: 'string' } : { greet: 'function' } },
})
const DATA: ServerPoint = { kind: 'point', rules: rules('data') }
const CODE: ServerPoint = { kind: 'point', rules: rules('pure') }
const POINTS: Readonly<Record<string, ServerPoint>> = {
  'notes.labels': DATA,
  'notes.greeters': CODE,
  'notes.renderers': CODE,
  'notes.pages': { kind: 'point', rules: rules('data', 'build') },
  'notes.single': { kind: 'point', rules: rules('data', 'run', 'one') },
  'skill.skills': {
    kind: 'category',
    category: 'skill',
    takes: 'directory',
    place: directory => ({ within: directory }),
  },
  'mcp.endpoints': {
    kind: 'category',
    category: 'mcp',
    takes: 'data',
    place: at => ({ valueAt: at }),
  },
}
const FILES = [{ path: 'greet.js', digest: 'sha256:g' }]
const LABEL: Member = { point: 'notes.labels', key: 'urgent', data: { colour: 'red' } }
const GREETER: Member = {
  point: 'notes.greeters',
  key: 'hello',
  module: 'greet.js',
  export: 'make',
}

const wanted = (...members: Member[]): Wanted => ({
  name: 'tidy',
  version: 'v1',
  members,
  needs: [],
  files: FILES,
})
const BOUND = { ports: {}, close: () => undefined }
const DATA_OF_DECLARATIONS: ServerPoint = {
  kind: 'point',
  rules: {
    arity: 'keyed-one',
    binding: 'run',
    item: { kind: 'data', fields: catalogContract.item.fields as never },
  },
}

function world(over: Partial<ServerInstallPorts> = {}) {
  const placed: (readonly ServerEntry[])[] = []
  const removed: number[] = []
  const loaded: string[] = []
  const ports: ServerInstallPorts = {
    scope: SCOPE,
    point: name => POINTS[name],
    guestForm: point =>
      point === 'notes.greeters' ? made => ({ greet: () => String(made) }) : undefined,
    needs: () => ({ kind: 'adopted', bind: () => BOUND }),
    load: async file => {
      loaded.push(`${file.path} ${file.digest}`)
      return { make: () => 'hello' }
    },
    async put(entries) {
      placed.push(entries)
      const at = placed.length
      return () => void removed.push(at)
    },
    ...over,
  }
  return { install: serverInstall(ports), placed, removed, loaded }
}

const reasonOf = async (w: ReturnType<typeof world>, ...members: Member[]) => {
  const outcome = await w.install(wanted(...members))
  return outcome.kind === 'failed' ? outcome.reason : outcome.kind
}

describe('the members a plugin writes for the server, put by the loader', () => {
  it('puts a member of data as one entry in the scope of the tenant that holds the plugin, and takes it back', async () => {
    const w = world()
    const ranked: Member = {
      point: 'notes.labels',
      key: 'later',
      id: 'b',
      rank: 3,
      data: { colour: 'blue' },
    }
    const outcome = await w.install(wanted(LABEL, ranked))
    expect(w.placed).toEqual([
      [
        {
          point: 'notes.labels',
          key: 'urgent',
          id: '',
          scope: SCOPE,
          rank: 0,
          digest: memberDigest(LABEL, FILES),
          item: { colour: 'red' },
        },
        {
          point: 'notes.labels',
          key: 'later',
          id: 'b',
          rank: 3,
          scope: SCOPE,
          digest: memberDigest(ranked, FILES),
          item: { colour: 'blue' },
        },
      ],
    ])
    if (outcome.kind !== 'installed') throw new Error(JSON.stringify(outcome))
    expect(w.removed).toEqual([])
    outcome.remove()
    expect(w.removed).toEqual([1])
  })

  it('loads the file of a member of code as it is listed, hands its export the ports alone, and puts what the point makes of it', async () => {
    const seen: unknown[] = []
    const w = world({
      load: async () => ({
        make(this: unknown, ...given: unknown[]) {
          seen.push(this, given.length, Object.keys(given[0] as object), Object.isFrozen(given[0]))
          return 'made'
        },
      }),
    })
    expect((await w.install(wanted(GREETER))).kind).toBe('installed')
    expect(seen).toEqual([undefined, 1, ['ports'], true])
    expect(w.placed[0]?.[0]).toMatchObject({
      point: 'notes.greeters',
      key: 'hello',
      scope: SCOPE,
      item: { greet: expect.any(Function) },
    })
  })

  it('loads a file by the digest the package lists for it', async () => {
    const w = world()
    await w.install(wanted(GREETER))
    expect(w.loaded).toEqual(['greet.js sha256:g'])
  })

  it.each([
    [
      'data on a point that takes code and has no guest form',
      { point: 'notes.renderers', key: 'k', data: 1 },
      'member 1 (notes.renderers k): the point takes code; this member gives data',
    ],
    [
      'code on a point that takes data',
      { point: 'notes.labels', key: 'k', module: 'greet.js', export: 'make' },
      'member 1 (notes.labels k): the point takes data; this member gives code',
    ],
    [
      'a directory on a point that is not of a category',
      { point: 'notes.labels', key: 'k', directory: 'd' },
      'member 1 (notes.labels k): the point takes data; this member gives a directory',
    ],
    [
      'a point fixed when the application is built',
      { point: 'notes.pages', key: 'k', data: 1 },
      'member 1 (notes.pages k): the point is fixed when the application is built',
    ],
    [
      'data on the point of a category',
      { point: 'skill.skills', key: 'k', data: 1 },
      'member 1 (skill.skills k): the point takes a directory; this member gives data',
    ],
    [
      'a file the package does not have',
      { point: 'notes.greeters', key: 'k', module: 'other.js', export: 'make' },
      'member 1 (notes.greeters k): the package has no file other.js',
    ],
    [
      'a key on a point that takes none',
      { point: 'notes.single', key: 'k', data: { colour: 'red' } },
      'member 2 (notes.single k): this point takes no key',
    ],
    [
      'an id on a point that holds one item for a key',
      { point: 'notes.single', key: '', id: 'b', data: { colour: 'blue' } },
      'member 2 (notes.single ): the point holds one item, so a member writes no id and no rank',
    ],
    [
      'data that misses a field the point declares',
      { point: 'notes.labels', key: 'later', data: {} },
      'member 2 (notes.labels later): the item lacks colour (string)',
    ],
  ] as const)('refuses %s, and puts nothing', async (_name, member, reason) => {
    const w = world()
    expect(await reasonOf(w, LABEL, member as Member)).toBe(reason.replace('member 1', 'member 2'))
    expect(w.placed).toEqual([])
  })

  it('puts a directory on the point of a category as the item that category makes of it', async () => {
    const w = world()
    const skill: Member = { point: 'skill.skills', key: 'notes', directory: 'skills/notes' }
    expect((await w.install(wanted(skill))).kind).toBe('installed')
    expect(w.placed).toEqual([
      [
        {
          point: 'skill.skills',
          key: 'notes',
          id: '',
          scope: SCOPE,
          rank: 0,
          digest: memberDigest(skill, FILES),
          item: { within: 'skills/notes' },
        },
      ],
    ])
  })

  it('puts data on the point of a data category as the item it makes of where that data is in the manifest', async () => {
    const w = world()
    const shop: Member = { point: 'mcp.endpoints', key: 'shop', data: { name: 'shop' } }
    expect((await w.install(wanted(LABEL, shop))).kind).toBe('installed')
    expect(w.placed[0]?.map(entry => [entry.point, entry.item])).toEqual([
      ['notes.labels', { colour: 'red' }],
      ['mcp.endpoints', { valueAt: 'plugin.json#/server/members/1/data' }],
    ])
  })

  it('puts what the category makes alongside a member of data with it, in the same batch, so they come and go together', async () => {
    const endpoints = POINTS['mcp.endpoints'] as Extract<ServerPoint, { kind: 'category' }>
    const alongside = (key: string, data: unknown) => [
      { point: 'settings.independent', key: `plugin/${key}`, id: '', item: { of: data } },
    ]
    const w = world({
      point: name => (name === 'mcp.endpoints' ? { ...endpoints, alongside } : POINTS[name]),
    })
    const shop: Member = { point: 'mcp.endpoints', key: 'shop', data: { name: 'shop' } }
    expect((await w.install(wanted(shop))).kind).toBe('installed')
    expect(w.placed).toHaveLength(1)
    expect(w.placed[0]?.map(entry => [entry.point, entry.key, entry.scope, entry.item])).toEqual([
      ['mcp.endpoints', 'shop', SCOPE, { valueAt: 'plugin.json#/server/members/0/data' }],
      ['settings.independent', 'plugin/shop', SCOPE, { of: { name: 'shop' } }],
    ])
  })

  it('a category that cannot make what goes alongside a member fails the plugin, with what it said', async () => {
    const endpoints = POINTS['mcp.endpoints'] as Extract<ServerPoint, { kind: 'category' }>
    const alongside = () => {
      throw new Error('its settings carry no address')
    }
    const w = world({
      point: name => (name === 'mcp.endpoints' ? { ...endpoints, alongside } : POINTS[name]),
    })
    const shop: Member = { point: 'mcp.endpoints', key: 'shop', data: { name: 'shop' } }
    expect(await reasonOf(w, shop)).toBe(
      'member 1 (mcp.endpoints shop): its settings carry no address',
    )
    expect(w.placed).toEqual([])
  })

  it('a category that cannot make an item of the directory fails the plugin, with what it said', async () => {
    const w = world({
      point: name =>
        name === 'skill.skills'
          ? {
              kind: 'category',
              category: 'skill',
              takes: 'directory',
              place: () => {
                throw new Error('skill is not there now')
              },
            }
          : POINTS[name],
    })
    expect(
      await reasonOf(w, { point: 'skill.skills', key: 'notes', directory: 'skills/notes' }),
    ).toBe('member 1 (skill.skills notes): skill is not there now')
    expect(w.placed).toEqual([])
  })

  it('without a guest form, code goes the generic way: a function fills the one field that is a function', async () => {
    const greet = () => 'hello'
    const w = world({ guestForm: () => undefined, load: async () => ({ make: () => greet }) })
    expect(await w.install(wanted(GREETER))).toMatchObject({ kind: 'installed' })
    expect(w.placed[0]?.[0]?.item).toEqual({ greet })
  })

  it('without a guest form, a point that names its caller has each call of the code open the ports for that caller', async () => {
    const opened: unknown[] = []
    const bind = (principal: unknown) => (opened.push(principal), BOUND)
    const named: ServerPoint = {
      kind: 'point',
      rules: { ...rules('pure'), caller: { argument: 0, field: 'who' } },
    }
    const w = world({
      guestForm: () => undefined,
      point: name => (name === 'notes.greeters' ? named : POINTS[name]),
      needs: () => ({ kind: 'adopted', bind }),
      load: async () => ({
        make: () => (at: { who: string; ports: object }) =>
          `${at.who} ${String(at.ports === BOUND.ports)}`,
      }),
    })
    expect(await w.install(wanted(GREETER))).toMatchObject({ kind: 'installed' })
    const item = w.placed[0]?.[0]?.item as { greet(at: object): string }
    expect(item.greet({ who: 'alice' })).toBe('alice true')
    expect(item.greet({ who: 'bob' })).toBe('bob true')
    expect(opened).toEqual(['alice', 'bob'])
  })

  it('without a guest form, what the code gave that is no item of the point fails the plugin, saying what it asks for', async () => {
    const w = world({ guestForm: () => undefined })
    expect(await reasonOf(w, GREETER)).toBe(
      'member 1 (notes.greeters hello): what was given is not an item of the point, which asks for greet',
    )
  })

  it('refuses two members at one place', async () => {
    const w = world()
    expect(await reasonOf(w, LABEL, { ...LABEL, data: 2 })).toBe(
      'member 2 (notes.labels urgent): another member of this plugin is at the same place',
    )
  })

  it.each([
    [
      'the file cannot be loaded',
      { load: async () => Promise.reject(new Error('syntax')) },
      'greet.js could not be loaded: syntax',
    ],
    [
      'the file exports no such function',
      { load: async () => ({ other: () => 1 }) },
      'greet.js exports no function named make',
    ],
    [
      'the export throws',
      {
        load: async () => ({
          make: () => {
            throw new Error('boom')
          },
        }),
      },
      'make threw: boom',
    ],
    [
      'the point cannot take what the export made',
      {
        guestForm: (point: string) =>
          point === 'notes.greeters'
            ? () => {
                throw new Error('not a greeter')
              }
            : undefined,
      },
      'the point refused what make made: not a greeter',
    ],
  ] as const)('fails when %s, with the member and the reason', async (_name, over, reason) => {
    const w = world(over as Partial<ServerInstallPorts>)
    expect(await reasonOf(w, LABEL, GREETER)).toBe(`member 2 (notes.greeters hello): ${reason}`)
    expect(w.placed).toEqual([])
  })

  it('fails as a whole when the registry refuses what is put, with what it said', async () => {
    const w = world({
      put: async () => {
        throw new Error('held: another item is at notes.labels urgent')
      },
    })
    expect(await reasonOf(w, LABEL)).toBe(
      'the registry refused it: held: another item is at notes.labels urgent',
    )
  })

  it('pins the ports the plugin needs before anything: one that is not there fails the whole, and nothing is loaded or put', async () => {
    const asked: (readonly string[])[] = []
    const w = world({
      needs: names => (asked.push(names), { kind: 'missing', names: ['store'] }),
    })
    const outcome = await w.install({
      ...wanted(LABEL, GREETER),
      needs: ['notifications', 'store'],
    })
    expect(outcome).toEqual({ kind: 'waiting', lacks: [{ kind: 'port', name: 'store' }] })
    expect(asked).toEqual([['notifications', 'store']])
    expect(w.loaded).toEqual([])
    expect(w.placed).toEqual([])
  })

  it('hands the guest form the key of the member and the binder of the ports it pinned', async () => {
    const given: unknown[] = []
    const bind = (principal: unknown) => (given.push(principal), BOUND)
    const w = world({
      needs: () => ({ kind: 'adopted', bind }),
      guestForm: () => (made, context) => {
        given.push(made, context.key)
        given.push(context.bind('p-alice'))
        return { greet: () => 'item' }
      },
    })
    expect((await w.install(wanted(GREETER))).kind).toBe('installed')
    expect(given).toEqual(['hello', 'hello', 'p-alice', BOUND])
  })

  it("hands the guest form what the plugin's manifest puts at a point as data, as written, and nothing of other points or of code", async () => {
    const seen: unknown[] = []
    const w = world({
      guestForm: point =>
        point === 'notes.greeters'
          ? (made, context) => {
              seen.push(context.placed?.('notes.labels'), context.placed?.('notes.greeters'))
              return { greet: () => String(made) }
            }
          : undefined,
    })
    const other: Member = { point: 'notes.labels', key: 'calm', data: { colour: 'blue' } }
    expect((await w.install(wanted(LABEL, GREETER, other))).kind).toBe('installed')
    expect(seen).toEqual([
      [
        { key: 'urgent', data: { colour: 'red' } },
        { key: 'calm', data: { colour: 'blue' } },
      ],
      [],
    ])
  })

  it('hands the data of a member on a point with a guest form to that form, after the ports are pinned, and puts what it made', async () => {
    const given: unknown[] = []
    const w = world({
      guestForm: () => (made, context) => {
        given.push(made, context.key, context.plugin, context.bind('p-alice'), context.asks)
        return { greet: () => 'from data' }
      },
    })
    const member: Member = { point: 'notes.greeters', key: 'hi', data: { words: 'hello' } }
    expect((await w.install(wanted(member))).kind).toBe('installed')
    expect(given).toEqual([{ words: 'hello' }, 'hi', 'tidy', BOUND, { needs: [] }])
    expect(w.loaded).toEqual([])
    expect(w.placed[0]?.[0]).toMatchObject({ point: 'notes.greeters', key: 'hi', scope: SCOPE })
    const placedItem = w.placed[0]?.[0]?.item as { greet(): string }
    expect(placedItem.greet()).toBe('from data')
  })

  it('a point that takes data and has a guest form hands it the data too', async () => {
    const w = world({ guestForm: () => made => ({ colour: `held ${JSON.stringify(made)}` }) })
    expect((await w.install(wanted(LABEL))).kind).toBe('installed')
    expect(w.placed[0]?.[0]?.item).toEqual({ colour: 'held {"colour":"red"}' })
  })

  it('a guest form that refuses the data fails the plugin as it does for code, with what it said, and puts nothing', async () => {
    const refusing = () => {
      throw new TypeError('the code gives { greet }')
    }
    const w = world({ guestForm: point => (point === 'notes.greeters' ? refusing : undefined) })
    const member: Member = { point: 'notes.greeters', key: 'hi', data: {} }
    expect(await reasonOf(w, LABEL, member)).toBe(
      'member 2 (notes.greeters hi): the point refused the data: the code gives { greet }',
    )
    expect(w.placed).toEqual([])
  })

  it('a plugin that writes no member for the server is installed and puts nothing', async () => {
    const w = world()
    expect((await w.install(wanted())).kind).toBe('installed')
    expect(w.placed).toEqual([])
    expect(SERVER_RUNTIME).toBe(
      [
        'A module member is loaded on the server when the plugin it belongs to is loaded, from the directory of',
        'the version this tenant holds, and only once its bytes match the digest the package lists.',
        'Its named export is called once with the ports the plugin named in needs; what it gives back is the item,',
        'judged against the rules of the point before it is put. A port that is not there answers unavailable, and',
        'the plugin that needs it is not loaded at all.',
        'It reaches the network only through the hosts its manifest lists under server.outbound, with the',
        'credentials a person sets for it there; it opens nothing else and reads no file of another plugin.',
        'A call that throws, answers the wrong shape or never answers leaves the point answering as its rules say,',
        'and the plugin is told; what it already put stays put until it is unloaded as a whole.',
      ].join(' '),
    )
  })
})

describe('the two points of the server tree that the loading of plugins owns', () => {
  it('are declarations the registry takes, fixed when the application is built so a plugin can place neither a port nor a guest form; a port is an object that makes one, seen from the scope of a tenant', async () => {
    const { declare, empty, install } = await import('@omne-harness/dynamis')
    const { portsContract, guestFormsContract, PORTS_POINT, GUEST_FORMS_POINT } =
      await import('@omne-harness/plugin-host-local')
    const made = install(empty, { fiber: 'test', generation: 1 }, [
      declare(portsContract),
      declare(guestFormsContract),
    ])
    expect(made.kind).toBe('installed')
    if (made.kind !== 'installed') return
    const { ask } = await import('@omne-harness/dynamis')
    const lent = install(made.registry, { fiber: 'notification', generation: 1 }, [
      {
        point: PORTS_POINT,
        key: 'notifications',
        id: '',
        scope: [],
        rank: 0,
        digest: 'd',
        item: { make: () => ({}) },
      },
      {
        point: PORTS_POINT,
        key: 'bare',
        id: '',
        scope: [],
        rank: 0,
        digest: 'e',
        item: () => ({}),
      },
    ])
    if (lent.kind !== 'installed') throw new Error(lent.kind)
    expect(ask(lent.registry, PORTS_POINT, 'notifications', ['tenant', 'alice']).kind).toBe('one')
    expect(ask(lent.registry, PORTS_POINT, 'bare', ['tenant', 'alice']).kind).toBe('none')
    expect([portsContract.name, guestFormsContract.name]).toEqual([PORTS_POINT, GUEST_FORMS_POINT])
    expect([portsContract.binding, guestFormsContract.binding]).toEqual(['build', 'build'])
  })
})

describe('a plugin that puts on a point it declares itself', () => {
  it('does not wait for itself: the point counts as there, and the declaration and the member go in one batch', async () => {
    const own: PointRules = {
      arity: 'keyed-list',
      binding: 'run',
      item: { kind: 'data', fields: { url: 'string' } },
    }
    const declared = { name: 'tidy.sources', ...own }
    const w = world({
      point: name => (name === 'dynamis.points' ? DATA_OF_DECLARATIONS : POINTS[name]),
    })
    const outcome = await w.install(
      wanted(
        { point: 'dynamis.points', key: 'tidy.sources', data: declared },
        { point: 'tidy.sources', key: 'park', data: { url: 'https://park.example' } },
      ),
    )
    expect(outcome.kind).toBe('installed')
    expect(w.placed[0]?.map(entry => `${entry.point} ${entry.key}`)).toEqual([
      'dynamis.points tidy.sources',
      'tidy.sources park',
    ])
  })

  it('still waits for a point it does not declare', async () => {
    const w = world({
      point: name => (name === 'dynamis.points' ? DATA_OF_DECLARATIONS : POINTS[name]),
    })
    const outcome = await w.install(
      wanted({ point: 'other.sources', key: 'park', data: { url: 'x' } }),
    )
    expect(outcome).toEqual({ kind: 'waiting', lacks: [{ kind: 'point', name: 'other.sources' }] })
  })
})

describe('a plugin that lacks only what is not there now waits; anything else wrong is a failure', () => {
  const ABSENT: Member = { point: 'notes.none', key: 'k', data: 1 }
  const WRONG: Member = { point: 'notes.renderers', key: 'k', data: 1 }

  it('a member on a point that is not there now: it waits for the point, loads no code and puts nothing', async () => {
    const w = world()
    expect(await w.install(wanted(GREETER, ABSENT))).toEqual({
      kind: 'waiting',
      lacks: [{ kind: 'point', name: 'notes.none' }],
    })
    expect(w.loaded).toEqual([])
    expect(w.placed).toEqual([])
  })

  it('a port and a point both absent: it waits for both, each named once', async () => {
    const w = world({ needs: () => ({ kind: 'missing', names: ['store'] }) })
    const twice: Member = { point: 'notes.none', key: 'other', data: 2 }
    expect(await w.install({ ...wanted(ABSENT, twice), needs: ['store'] })).toEqual({
      kind: 'waiting',
      lacks: [
        { kind: 'port', name: 'store' },
        { kind: 'point', name: 'notes.none' },
      ],
    })
  })

  it('something absent and something wrong: it failed, with the wrong member as the reason', async () => {
    const w = world({ needs: () => ({ kind: 'missing', names: ['store'] }) })
    expect(await w.install({ ...wanted(ABSENT, WRONG), needs: ['store'] })).toEqual({
      kind: 'failed',
      reason: 'member 2 (notes.renderers k): the point takes code; this member gives data',
    })
  })
})

describe('the code of a plugin runs traced to it', () => {
  it('its file is loaded, its export is called and its form is given the scope the loader names', async () => {
    const order: string[] = []
    let depth = 0
    const within = <T>(run: () => T): T => {
      depth += 1
      try {
        return run()
      } finally {
        depth -= 1
      }
    }
    let given: { within?: unknown } = {}
    const w = world({
      within,
      load: async () => (
        order.push(`load ${String(depth)}`),
        { make: () => (order.push(`make ${String(depth)}`), 'hello') }
      ),
      guestForm: () => (made, context) => ((given = context), { greet: () => String(made) }),
    })
    expect((await w.install(wanted(GREETER))).kind).toBe('installed')
    expect(order).toEqual(['load 1', 'make 1'])
    expect(given.within).toBeTypeOf('function')
  })

  it('without a scope from the loader, the form is given none', async () => {
    let given: object = {}
    const w = world({ guestForm: () => (made, context) => ((given = context), { greet: made }) })
    await w.install(wanted(GREETER))
    expect('within' in given).toBe(false)
  })
})

describe('点说了一项长什么样时，客人交回的东西在装载这一刻核到底', () => {
  const shaped: PointRules = {
    arity: 'keyed-list',
    binding: 'run',
    item: {
      kind: 'pure',
      fields: { greet: 'function' },
      shape: {
        kind: 'object',
        fields: {
          greet: { shape: { kind: 'function', takes: [], gives: { kind: 'text' } } },
          title: { shape: { kind: 'text' } },
        },
      },
    },
  }
  const worldOf = (make: () => unknown) =>
    world({
      point: name => (name === 'notes.greeters' ? { kind: 'point', rules: shaped } : POINTS[name]),
      guestForm: () => undefined,
      load: async () => ({ make }),
    })

  it('合形状的照常装上', async () => {
    const told = await worldOf(() => ({ greet: () => 'hi', title: 'Greeters' })).install(
      wanted(GREETER),
    )
    expect(told.kind).toBe('installed')
  })

  it('少一栏时装不上，说的是哪一栏', async () => {
    const told = await worldOf(() => ({ greet: () => 'hi' })).install(wanted(GREETER))
    expect(told.kind).not.toBe('installed')
    expect(JSON.stringify(told)).toContain('title')
  })

  it('该是函数的位置给了别的，装不上并说出那一处', async () => {
    const told = await worldOf(() => ({ greet: 'not a function', title: 'x' })).install(
      wanted(GREETER),
    )
    expect(told.kind).not.toBe('installed')
    expect(JSON.stringify(told)).toContain('greet')
  })
})

describe('客人的函数抛出来时，装载方留下一条原因', () => {
  const shaped: PointRules = {
    arity: 'keyed-list',
    binding: 'run',
    item: {
      kind: 'pure',
      fields: { greet: 'function' },
      shape: {
        kind: 'object',
        fields: { greet: { shape: { kind: 'function', takes: [], gives: { kind: 'text' } } } },
      },
    },
  }

  const worldOf = (make: () => unknown, told: (failure: unknown) => void) =>
    world({
      point: name => (name === 'notes.greeters' ? { kind: 'point', rules: shaped } : POINTS[name]),
      guestForm: () => undefined,
      load: async () => ({ make }),
      told: told as never,
      now: () => '2026-12-15T00:00:00Z',
    })

  it('调用抛出：留一条带位置的原因，调用方得到空', async () => {
    const kept: Record<string, unknown>[] = []
    const w = worldOf(
      () => ({
        greet: () => {
          throw new Error('FAULT-7f3a')
        },
      }),
      failure => kept.push(failure as Record<string, unknown>),
    )
    expect((await w.install(wanted(GREETER))).kind).toBe('installed')
    const placed = w.placed[0]?.[0] as { item: { greet: () => unknown } } | undefined
    expect(placed?.item.greet()).toBeUndefined()
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({
      moment: 'call',
      says: 'Error: FAULT-7f3a',
      member: { point: 'notes.greeters', key: 'hello', id: '/greet' },
    })
  })

  it('不抛的照常答，谁也不打扰', async () => {
    const kept: unknown[] = []
    const w = worldOf(
      () => ({ greet: () => 'hi' }),
      failure => kept.push(failure),
    )
    await w.install(wanted(GREETER))
    const placed = w.placed[0]?.[0] as { item: { greet: () => unknown } } | undefined
    expect(placed?.item.greet()).toBe('hi')
    expect(kept).toEqual([])
  })

  it('调用交回的值不合声明：留一条 return 原因并说出位置，调用方得到空', async () => {
    const kept: Record<string, unknown>[] = []
    const w = worldOf(
      () => ({ greet: () => 42 }),
      failure => kept.push(failure as Record<string, unknown>),
    )
    expect((await w.install(wanted(GREETER))).kind).toBe('installed')
    const placed = w.placed[0]?.[0] as { item: { greet: () => unknown } } | undefined
    expect(placed?.item.greet()).toBeUndefined()
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({
      moment: 'return',
      says: 'the value: the number 42; this place takes text',
      member: { point: 'notes.greeters', key: 'hello', id: '/greet' },
    })
  })

  it('没有给 told 时有形状的代码成员照样原样运行，guestContext 也不带 reporting；给了 told 时 guestForm 经 reporting 记下默认时钟与 member.id', async () => {
    const seenUntold: Record<string, unknown>[] = []
    const untoldForm = world({
      guestForm: () => (made, ctx) => {
        seenUntold.push(ctx as unknown as Record<string, unknown>)
        return { greet: () => String(made) }
      },
      load: async () => ({ make: () => 'ok' }),
    })
    expect((await untoldForm.install(wanted(GREETER))).kind).toBe('installed')
    expect('reporting' in (seenUntold[0] ?? {})).toBe(false)

    const untoldShaped = world({
      point: name => (name === 'notes.greeters' ? { kind: 'point', rules: shaped } : POINTS[name]),
      guestForm: () => undefined,
      load: async () => ({ make: () => ({ greet: () => 42 }) }),
    })
    expect((await untoldShaped.install(wanted(GREETER))).kind).toBe('installed')
    const placedUntold = untoldShaped.placed[0]?.[0] as { item: { greet: () => unknown } }
    expect(placedUntold.item.greet()).toBe(42)

    const recorded: Record<string, unknown>[] = []
    const withDefaultClock = world({
      told: failure => recorded.push(failure as unknown as Record<string, unknown>),
      guestForm: () => (made, ctx) => {
        ctx.reporting?.failed('return', 'form caught bad answer', ['op'])
        return { greet: () => String(made) }
      },
      load: async () => ({ make: () => 'ok' }),
    })
    expect((await withDefaultClock.install(wanted({ ...GREETER, id: 'm7' }))).kind).toBe(
      'installed',
    )
    expect((await withDefaultClock.install(wanted(GREETER))).kind).toBe('installed')
    expect(recorded).toHaveLength(2)
    expect(recorded[0]).toMatchObject({
      moment: 'return',
      says: 'form caught bad answer',
      member: { point: 'notes.greeters', key: 'hello', id: 'm7/op' },
      when: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/u),
    })
    expect(recorded[1]).toMatchObject({
      member: { point: 'notes.greeters', key: 'hello', id: '/op' },
    })
  })
})

describe('a member that is optional, on a point another plugin declares', () => {
  const PIECES = 'drawing.pieces'
  const MORE = 'drawing.more'
  const PIECE: Member = { point: PIECES, key: 'weather', data: { colour: 'blue' }, optional: true }
  const EXTRA: Member = { point: MORE, key: 'map', data: { colour: 'green' }, optional: true }
  const MISSING: Member = { point: 'notes.absent', key: 'x', data: { colour: 'grey' } }
  const withPoints = (...there: string[]) =>
    world({ point: name => (there.includes(name) ? DATA : POINTS[name]) })
  const keysOf = (w: ReturnType<typeof world>) =>
    w.placed.flatMap(batch => batch.map(entry => `${entry.point} ${entry.key}`))

  it('its point not there: the plugin is installed with the rest, and lacks nothing', async () => {
    const w = withPoints()
    expect((await w.install(wanted(LABEL, PIECE), [])).kind).toBe('installed')
    expect(keysOf(w)).toEqual(['notes.labels urgent'])
    const judged = withPoints()
    expect((await judged.install(wanted(LABEL, PIECE))).kind).toBe('installed')
    expect(keysOf(judged)).toEqual(['notes.labels urgent'])
  })

  it('its point there and named there for this generation: it is put with the rest', async () => {
    const w = withPoints(PIECES)
    expect((await w.install(wanted(LABEL, PIECE), [PIECES])).kind).toBe('installed')
    expect(keysOf(w)).toEqual(['notes.labels urgent', `${PIECES} weather`])
    const judged = withPoints(PIECES)
    await judged.install(wanted(LABEL, PIECE))
    expect(keysOf(judged)).toEqual(['notes.labels urgent', `${PIECES} weather`])
  })

  it('its point there but not named for this generation: it is put aside, and its lock is not asked', async () => {
    const asked: string[] = []
    const w = world({
      point: name => (name === PIECES ? DATA : POINTS[name]),
      lockedBy: point => {
        asked.push(point)
        return undefined
      },
    })
    expect((await w.install(wanted(LABEL, PIECE), [])).kind).toBe('installed')
    expect(keysOf(w)).toEqual(['notes.labels urgent'])
    expect(asked).toEqual(['notes.labels'])
  })

  it('named for this generation but gone by the time it is put: put aside, still installed', async () => {
    const w = withPoints()
    expect((await w.install(wanted(LABEL, PIECE), [PIECES])).kind).toBe('installed')
    expect(keysOf(w)).toEqual(['notes.labels urgent'])
  })

  it('a required point and an optional one both absent: it waits for the required one alone', async () => {
    const w = withPoints()
    expect(await w.install(wanted(LABEL, MISSING, PIECE), [])).toEqual({
      kind: 'waiting',
      lacks: [{ kind: 'point', name: 'notes.absent' }],
    })
  })

  it('there but written wrong: only it is set aside, with why, and the rest is installed', async () => {
    const w = withPoints(PIECES)
    const wrong: Member = { ...PIECE, data: { colour: 1 } }
    const outcome = await w.install(wanted(LABEL, wrong), [PIECES])
    expect(outcome).toMatchObject({
      kind: 'installed',
      aside: [{ point: PIECES, key: 'weather', id: '', reason: expect.stringMatching(/colour/u) }],
    })
    expect(keysOf(w)).toEqual(['notes.labels urgent'])
  })

  it('there but locked: only it is set aside, naming the lock', async () => {
    const w = world({
      point: name => (name === PIECES ? DATA : POINTS[name]),
      lockedBy: point => (point === PIECES ? 'the deployment' : undefined),
    })
    const outcome = await w.install(wanted(LABEL, PIECE), [PIECES])
    expect(outcome).toMatchObject({
      kind: 'installed',
      aside: [
        {
          point: PIECES,
          key: 'weather',
          reason: expect.stringMatching(/locked by the deployment/u),
        },
      ],
    })
    expect(keysOf(w)).toEqual(['notes.labels urgent'])
  })

  it('there, as code that throws: only it is set aside, and the rest is installed', async () => {
    const w = world({
      point: name => (name === PIECES ? CODE : POINTS[name]),
      load: async () => ({
        make: () => {
          throw new Error('no pieces')
        },
      }),
    })
    const code: Member = {
      point: PIECES,
      key: 'weather',
      module: 'greet.js',
      export: 'make',
      optional: true,
    }
    const outcome = await w.install(wanted(LABEL, code), [PIECES])
    expect(outcome).toMatchObject({
      kind: 'installed',
      aside: [{ point: PIECES, key: 'weather', reason: expect.stringMatching(/no pieces/u) }],
    })
    expect(keysOf(w)).toEqual(['notes.labels urgent'])
  })

  it('every member put or set aside: nothing is set aside when all fit', async () => {
    const outcome = await withPoints(PIECES).install(wanted(LABEL, PIECE), [PIECES])
    expect(outcome.kind === 'installed' && outcome.aside).toBe(undefined)
  })

  it('a required member written wrong still fails the plugin, whatever the optional ones do', async () => {
    const w = withPoints(PIECES)
    const outcome = await w.install(
      wanted({ ...LABEL, data: { colour: 1 } }, { ...PIECE, data: { colour: 1 } }),
      [PIECES],
    )
    expect(outcome.kind).toBe('failed')
    expect(w.placed).toEqual([])
  })

  it('on a point of the application, there or not: the plugin fails, naming the member', async () => {
    const onApp: Member = { ...LABEL, optional: true }
    for (const present of [[], ['notes.labels'], undefined]) {
      const w = world({ official: host => host === 'notes' })
      expect(await w.install(wanted(onApp), present)).toEqual({
        kind: 'failed',
        reason:
          'server.members[0] (notes.labels, urgent): optional is for a point another plugin declares; notes.labels is a point of the application',
      })
      expect(w.placed).toEqual([])
    }
  })

  it('a declaration of a point cannot be optional', async () => {
    const declaring: Member = {
      point: 'dynamis.points',
      key: 'tidy.board',
      data: {},
      optional: true,
    }
    expect(await reasonOf(world(), declaring)).toBe(
      'server.members[0] (dynamis.points, tidy.board): optional is for a point another plugin declares; this member declares a point',
    )
  })

  it("on the plugin's own point: the plugin fails", async () => {
    const own: Member = { point: 'tidy.board', key: 'a', data: {}, optional: true }
    expect(await reasonOf(world(), own)).toMatch(/tidy\.board is this plugin's own$/u)
  })

  it('whatever optional points are there, what is required is put the same, and the optional ones put are those there and named', async () => {
    const OPTIONAL = [PIECES, MORE]
    const subsets = (all: readonly string[]): string[][] =>
      all.reduce<string[][]>((sets, one) => [...sets, ...sets.map(set => [...set, one])], [[]])
    for (const required of [true, false]) {
      const members = [required ? LABEL : MISSING, PIECE, EXTRA]
      const base = await withPoints().install(wanted(...members), [])
      for (const there of subsets(OPTIONAL))
        for (const present of [...subsets(OPTIONAL), undefined]) {
          const w = withPoints(...there)
          const outcome = await w.install(wanted(...members), present)
          if (!required) {
            expect(outcome).toEqual({
              kind: 'waiting',
              lacks: [{ kind: 'point', name: 'notes.absent' }],
            })
            continue
          }
          expect(outcome.kind).toBe(base.kind)
          const entries = w.placed.flat()
          const kept = entries.filter(entry => !OPTIONAL.includes(entry.point))
          expect(kept).toEqual([
            {
              point: 'notes.labels',
              key: 'urgent',
              id: '',
              scope: SCOPE,
              rank: 0,
              digest: memberDigest(LABEL, FILES),
              item: { colour: 'red' },
            },
          ])
          const put = entries.filter(entry => OPTIONAL.includes(entry.point)).map(e => e.point)
          const expected = OPTIONAL.filter(
            point => there.includes(point) && (present === undefined || present.includes(point)),
          )
          expect(put).toEqual(expected)
        }
    }
  })
})
