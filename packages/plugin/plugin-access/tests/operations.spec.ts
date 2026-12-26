import { describe, expect, it } from 'vitest'
import { createWorld, fixtureLogin, loginIdentity, offered, type World } from './fixtures/world.ts'

const ALICE = fixtureLogin('a')
const signal = new AbortController().signal
const NOTES = offered('notes', 'v-notes', { client: true }, { 'main.js': 12, 'style.css': 3 })
const SYNC = offered('sync', 'v-sync', { server: true })
const BOTH = offered('board', 'v-board', { client: true, server: true })

const BODIES = {
  'list-wanted': { tenant: ALICE.tenant, side: 'client' },
  'read-file': {
    tenant: ALICE.tenant,
    name: 'notes',
    version: 'v-notes',
    path: 'main.js',
    offset: 4,
    limit: 8,
  },
  'report-loaded': {
    tenant: ALICE.tenant,
    client: 'desktop-1',
    plugins: [{ name: 'notes', version: 'v-notes', state: 'loaded', reason: null }],
    points: [{ name: 'notes.card', summary: 'How a note of one kind is drawn.' }],
    parts: [
      {
        name: 'notes.send',
        label: '发送按钮',
        summary: '把写好的一条发出去',
        depths: ['tokens', 'style'],
        within: null,
      },
    ],
  },
  'list-reports': { tenant: ALICE.tenant },
  'describe-data': { tenant: ALICE.tenant, name: 'notes' },
  'clear-data': { tenant: ALICE.tenant, name: 'notes' },
  'list-stock': { tenant: ALICE.tenant, point: 'file-view.views', key: '.excalidraw' },
  'install-stock': {
    tenant: ALICE.tenant,
    operation: 'op-1',
    name: 'excalidraw-view',
    version: 'sha256:carried',
  },
} as const
const { plugins: PLUGINS, points: POINTS, parts: PARTS } = BODIES['report-loaded']
const TREE = { points: POINTS, parts: PARTS }
type Name = keyof typeof BODIES
const NAMES = Object.keys(BODIES) as Name[]

function call(world: World, name: Name, body: unknown = BODIES[name]) {
  const handler = world.contribution.operations[name] as (
    call: unknown,
    body: unknown,
  ) => Promise<unknown>
  return handler({ principal: loginIdentity(ALICE), messageId: 'm-1', signal }, body)
}
const principal = { account: ALICE.account, tenant: ALICE.tenantText }

function serving() {
  const world = createWorld()
  world.offer({ kind: 'read', offered: [NOTES, SYNC, BOTH] })
  return world
}

describe('every operation of plugin/v1', () => {
  it.each(NAMES)('%s asks whether this login may act for the tenant, as text', async name => {
    const world = serving()
    await call(world, name)
    expect(world.asked).toEqual([principal])
  })

  it.each(NAMES)('%s is denied before the source is asked', async name => {
    const world = serving()
    world.refuseTargets('denied')
    expect(await call(world, name)).toEqual({ outcome: 'denied' })
    expect([
      world.lists,
      world.reads,
      world.reports.reportsOf(ALICE.tenantText),
      world.dataAsked,
      world.stockAsked,
    ]).toEqual([[], [], [], [], []])
  })

  it.each(NAMES)(
    '%s answers basis-unavailable when the acting cannot be judged or judging it breaks',
    async name => {
      for (const refusal of ['basis-unavailable', 'throw'] as const) {
        const world = serving()
        world.refuseTargets(refusal)
        expect(await call(world, name)).toEqual({ outcome: 'basis-unavailable' })
        expect([world.lists, world.reads]).toEqual([[], []])
      }
    },
  )

  it('a tenant that is no minted tenant identity is a fault of the caller', async () => {
    const world = serving()
    await expect(call(world, 'list-wanted', { tenant: {}, side: 'client' })).rejects.toThrow(
      'tenant is not a minted TenantId',
    )
    expect(world.lists).toEqual([])
  })
})

describe('what the deployment carries', () => {
  const VIEW = {
    name: 'excalidraw-view',
    summary: '看 Excalidraw 的图',
    version: 'sha256:carried',
    standing: 'absent' as const,
    places: [{ side: 'client' as const, point: 'file-view.views', key: '.excalidraw', code: true }],
    needs: [],
    hosts: [],
  }

  it('list-stock gives those of the point and key that were asked, as they are', async () => {
    const world = serving()
    world.answerStock({ kind: 'read', plugins: [VIEW] })
    expect(await call(world, 'list-stock')).toEqual({
      outcome: 'succeeded',
      body: { plugins: [VIEW] },
    })
    expect(world.stockAsked).toEqual([
      [
        'find',
        { principal, tenant: ALICE.tenantText },
        { point: 'file-view.views', key: '.excalidraw' },
      ],
    ])
  })

  it('list-stock that cannot be read is no empty list', async () => {
    const world = serving()
    for (const answer of [
      { kind: 'unavailable' } as const,
      () => {
        throw new Error('the registry went away')
      },
    ]) {
      world.answerStock(answer)
      expect(await call(world, 'list-stock')).toEqual({ outcome: 'basis-unavailable' })
    }
  })

  it('install-stock hands on the operation, the version the person saw, and not to replace unless it is said', async () => {
    const world = serving()
    world.answerInstall({ kind: 'installed', version: 'v', recalled: false, now: 'enabled' })
    expect(await call(world, 'install-stock')).toEqual({
      outcome: 'succeeded',
      body: { version: 'v', changed: true, now: 'enabled' },
    })
    expect(world.stockAsked).toEqual([
      [
        'install',
        { principal, tenant: ALICE.tenantText },
        {
          operationId: 'op-1',
          name: 'excalidraw-view',
          version: 'sha256:carried',
          replace: false,
        },
      ],
    ])
  })

  const conflict = (reason: string, held: string | null, stocked: string | null) => ({
    outcome: 'conflict',
    body: { reason, held, stocked },
  })
  it.each([
    [
      { kind: 'installed', version: 'v', recalled: true, now: 'removed' },
      { outcome: 'succeeded', body: { version: 'v', changed: false, now: 'removed' } },
    ],
    [
      { kind: 'unchanged', version: 'v', now: 'disabled' },
      { outcome: 'succeeded', body: { version: 'v', changed: false, now: 'disabled' } },
    ],
    [{ kind: 'differs', held: 'mine', stocked: 'v' }, conflict('held-other', 'mine', 'v')],
    [{ kind: 'other-version', stocked: 'v2' }, conflict('stock-other', null, 'v2')],
    [{ kind: 'operation-conflict' }, conflict('operation', null, null)],
    [{ kind: 'conflict' }, conflict('changed', null, null)],
    [{ kind: 'not-stocked' }, { outcome: 'not-found', body: {} }],
    [
      { kind: 'invalid', reason: 'odd' },
      { outcome: 'not-committed', body: { reason: 'refused', detail: 'odd' } },
    ],
    [{ kind: 'denied' }, { outcome: 'denied' }],
    [{ kind: 'unknown' }, { outcome: 'unknown' }],
    [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
  ] as const)('install-stock tells %o as %o', async (answer, due) => {
    const world = serving()
    world.answerInstall(answer)
    expect(await call(world, 'install-stock')).toEqual(due)
  })

  it('an install that breaks midway is not known, and is not told as refused', async () => {
    const world = serving()
    world.answerInstall(() => {
      throw new Error('the reply was lost')
    })
    expect(await call(world, 'install-stock')).toEqual({ outcome: 'unknown' })
  })
})

describe('list-wanted', () => {
  it('gives what this side is to load, by name, with the manifest as the source holds it', async () => {
    const world = serving()
    expect(await call(world, 'list-wanted')).toEqual({
      outcome: 'succeeded',
      body: {
        plugins: [
          {
            name: 'board',
            version: 'v-board',
            manifest: BOTH.manifestText,
            files: [{ path: 'main.js', digest: 'd-main.js', bytes: 10 }],
          },
          {
            name: 'notes',
            version: 'v-notes',
            manifest: NOTES.manifestText,
            files: [
              { path: 'main.js', digest: 'd-main.js', bytes: 12 },
              { path: 'style.css', digest: 'd-style.css', bytes: 3 },
            ],
          },
        ],
      },
    })
    expect(world.lists).toEqual([{ principal, tenant: ALICE.tenantText }])
    const server = await call(world, 'list-wanted', { tenant: ALICE.tenant, side: 'server' })
    expect(
      (server as { body: { plugins: { name: string }[] } }).body.plugins.map(each => each.name),
    ).toEqual(['board', 'sync'])
  })

  it('a name offered twice is not given', async () => {
    const world = createWorld()
    world.offer({ kind: 'read', offered: [NOTES, { ...NOTES, version: 'v-other' }] })
    expect(await call(world, 'list-wanted')).toEqual({
      outcome: 'succeeded',
      body: { plugins: [] },
    })
  })

  it('a source that is unavailable or throws is basis-unavailable', async () => {
    const world = createWorld()
    world.offer({ kind: 'unavailable' })
    expect(await call(world, 'list-wanted')).toEqual({ outcome: 'basis-unavailable' })
    world.offer(() => {
      throw new Error('the source broke')
    })
    expect(await call(world, 'list-wanted')).toEqual({ outcome: 'basis-unavailable' })
  })
})

describe('read-file', () => {
  const read = (world: World, change: object = {}) =>
    call(world, 'read-file', { ...BODIES['read-file'], ...change })
  const bytes = new Uint8Array([5, 6, 7])

  it('reads a file of a plugin this tenant is to load, from the source', async () => {
    const world = serving()
    world.answerRead({ kind: 'read', part: bytes, next: 7, bytes: 12 })
    expect(await read(world)).toEqual({
      outcome: 'succeeded',
      body: { part: bytes, next: 7, bytes: 12 },
    })
    expect(world.reads).toEqual([
      {
        asker: { principal, tenant: ALICE.tenantText },
        at: { name: 'notes', version: 'v-notes', path: 'main.js', offset: 4, limit: 8 },
      },
    ])
  })

  it.each([
    [{ name: 'other' }, 'plugin'],
    [{ version: 'v-old' }, 'plugin'],
    [{ path: 'missing.js' }, 'file'],
    [{ path: '../sync/main.js' }, 'file'],
    [{ path: '/main.js' }, 'file'],
  ] as const)('%j is not-found %s, and the source is not read', async (change, reason) => {
    const world = serving()
    expect(await read(world, change)).toEqual({ outcome: 'not-found', body: { reason } })
    expect(world.reads).toEqual([])
  })

  it('a name offered twice is no plugin to read', async () => {
    const world = createWorld()
    world.offer({ kind: 'read', offered: [NOTES, { ...NOTES, version: 'v-other' }] })
    expect(await read(world)).toEqual({ outcome: 'not-found', body: { reason: 'plugin' } })
  })

  it('what the source finds absent at reading is not-found, of what it says', async () => {
    for (const what of ['plugin', 'file'] as const) {
      const world = serving()
      world.answerRead({ kind: 'absent', what })
      expect(await read(world)).toEqual({ outcome: 'not-found', body: { reason: what } })
    }
  })

  it('a limit of nothing is limited; a limit above a part is read as one part', async () => {
    const world = serving()
    expect(await read(world, { limit: 0 })).toEqual({ outcome: 'limited', body: {} })
    world.answerRead({ kind: 'read', part: bytes, next: null, bytes: 12 })
    await read(world, { limit: 10_000_000 })
    expect(world.reads[0]?.at.limit).toBe(720_000)
  })

  it('a source that is unavailable or throws, in listing or in reading, is basis-unavailable', async () => {
    const unlisted = createWorld()
    unlisted.offer({ kind: 'unavailable' })
    expect(await read(unlisted)).toEqual({ outcome: 'basis-unavailable' })
    const unread = serving()
    expect(await read(unread)).toEqual({ outcome: 'basis-unavailable' })
    unread.answerRead(() => {
      throw new Error('the disk broke')
    })
    expect(await read(unread)).toEqual({ outcome: 'basis-unavailable' })
  })
})

describe('report-loaded', () => {
  it('records what a client loaded; the same client reporting again replaces it', async () => {
    const world = serving()
    world.reports.present(ALICE.tenantText, 'desktop-1')
    world.reports.present(ALICE.tenantText, 'web-2')
    expect(await call(world, 'report-loaded')).toEqual({ outcome: 'succeeded', body: {} })
    const failed = { name: 'notes', version: 'v-notes', state: 'failed', reason: 'it threw' }
    await call(world, 'report-loaded', {
      tenant: ALICE.tenant,
      client: 'web-2',
      plugins: [failed],
      points: [],
      parts: [],
    })
    await call(world, 'report-loaded', { ...BODIES['report-loaded'], plugins: [] })
    expect(world.reports.reportsOf(ALICE.tenantText)).toEqual([
      { client: 'desktop-1', plugins: [], ...TREE },
      { client: 'web-2', plugins: [failed], points: [], parts: [] },
    ])
    expect(world.reports.reportsOf(fixtureLogin('b').tenantText)).toEqual([])
  })

  it('is read back by list-reports, for the tenant the login acts for and no other', async () => {
    const world = serving()
    world.reports.present(ALICE.tenantText, 'desktop-1')
    expect(await call(world, 'list-reports')).toEqual({
      outcome: 'succeeded',
      body: { clients: [] },
    })
    await call(world, 'report-loaded')
    expect(await call(world, 'list-reports')).toEqual({
      outcome: 'succeeded',
      body: { clients: [{ client: 'desktop-1', plugins: PLUGINS, ...TREE }] },
    })
    const bob = fixtureLogin('b')
    const asBob = world.contribution.operations['list-reports'] as (
      call: unknown,
      body: unknown,
    ) => Promise<unknown>
    expect(
      await asBob({ principal: loginIdentity(bob), messageId: 'm-9' }, { tenant: bob.tenant }),
    ).toEqual({ outcome: 'succeeded', body: { clients: [] } })
  })

  it('keeps nothing of a client that is not there, and says so: the basis for keeping it is not available', async () => {
    const world = serving()
    expect(await call(world, 'report-loaded')).toEqual({ outcome: 'basis-unavailable' })
    expect(world.reports.reportsOf(ALICE.tenantText)).toEqual([])
  })

  it('keeps nothing that arrives after the client left', async () => {
    const world = serving()
    const leave = world.reports.present(ALICE.tenantText, 'desktop-1')
    await call(world, 'report-loaded')
    leave()
    expect(await call(world, 'report-loaded')).toEqual({ outcome: 'basis-unavailable' })
    expect(world.reports.reportsOf(ALICE.tenantText)).toEqual([])
  })

  it('a reading of the reports that breaks is basis-unavailable', async () => {
    const world = serving()
    world.reports.reportsOf = () => {
      throw new Error('the reports broke')
    }
    expect(await call(world, 'list-reports')).toEqual({ outcome: 'basis-unavailable' })
  })

  it('a record that breaks is unknown', async () => {
    const world = serving()
    world.reports.present(ALICE.tenantText, 'desktop-1')
    world.reports.record = () => {
      throw new Error('the record broke')
    }
    expect(await call(world, 'report-loaded')).toEqual({ outcome: 'unknown' })
  })
})

describe('observe-wanted', () => {
  const observe = (world: World, stop = new AbortController(), client = 'desktop-1') =>
    world.contribution.observations['observe-wanted']!(
      { principal: loginIdentity(ALICE), messageId: 'm-2', signal: stop.signal } as never,
      { tenant: ALICE.tenant, side: 'client', client } as never,
    )
  const clients = (world: World): string[] =>
    world.reports.reportsOf(ALICE.tenantText).map(each => each.client)

  it('is denied, or unavailable, before it subscribes', async () => {
    for (const refusal of ['denied', 'basis-unavailable', 'throw'] as const) {
      const world = serving()
      world.refuseTargets(refusal)
      expect(await observe(world)).toEqual({
        outcome: refusal === 'denied' ? 'denied' : 'basis-unavailable',
      })
      expect(world.listeners.size).toBe(0)
    }
  })

  it('says changed when the source says so, and stops listening when the connection ends', async () => {
    const world = serving()
    const stop = new AbortController()
    const opened = await observe(world, stop)
    if (opened.outcome !== 'succeeded') throw new Error(opened.outcome)
    expect(await opened.frames.next()).toEqual({ done: false, value: { kind: 'changed' } })
    const next = opened.frames.next()
    world.change()
    expect(await next).toEqual({ done: false, value: { kind: 'changed' } })
    expect(world.listeners.size).toBe(1)
    expect(world.subscribed).toEqual([ALICE.tenantText])
    stop.abort()
    expect(world.listeners.size).toBe(0)
    expect(await opened.frames.next()).toEqual({ done: true, value: 'unavailable' })
  })

  it('keeps what a client reported for as long as that client observes, and drops it when its last observation ends', async () => {
    const world = serving()
    const first = new AbortController()
    const second = new AbortController()
    await observe(world, first)
    await call(world, 'report-loaded')
    await observe(world, second)
    first.abort()
    expect(clients(world)).toEqual(['desktop-1'])
    second.abort()
    expect(clients(world)).toEqual([])
  })

  it('drops only what the client that left reported', async () => {
    const world = serving()
    const desktop = new AbortController()
    await observe(world, desktop)
    await observe(world, new AbortController(), 'web-2')
    await call(world, 'report-loaded')
    await call(world, 'report-loaded', { ...BODIES['report-loaded'], client: 'web-2' })
    desktop.abort()
    expect(clients(world)).toEqual(['web-2'])
  })

  it('does not count a client it refused as there: what that client tells is not kept', async () => {
    const world = serving()
    world.refuseTargets('denied')
    await observe(world)
    world.refuseTargets(undefined)
    expect(await call(world, 'report-loaded')).toEqual({ outcome: 'basis-unavailable' })
    expect(clients(world)).toEqual([])
  })
})

describe('the reports kept in the process', () => {
  it('keeps the reports of so many clients of one tenant and no more: the one that reported longest ago goes first', async () => {
    const world = createWorld({ perTenant: 2 })
    const report = { plugins: [], points: [], parts: [] }
    for (const [tenant, client] of [
      ['t', 'a'],
      ['t', 'b'],
      ['t', 'c'],
      ['u', 'z'],
    ] as const)
      world.reports.present(tenant, client)
    world.reports.record('t', 'a', report)
    world.reports.record('t', 'b', report)
    world.reports.record('t', 'a', report)
    world.reports.record('t', 'c', report)
    world.reports.record('u', 'z', report)
    expect(world.reports.reportsOf('t').map(each => each.client)).toEqual(['a', 'c'])
    expect(world.reports.reportsOf('u').map(each => each.client)).toEqual(['z'])
  })

  it('counts each time a client is there: leaving once is counted once, and it can come and leave again', () => {
    const world = createWorld()
    const report = { plugins: [], points: [], parts: [] }
    const first = world.reports.present('t', 'a')
    const second = world.reports.present('t', 'a')
    world.reports.record('t', 'a', report)
    first()
    first()
    expect(world.reports.reportsOf('t')).toHaveLength(1)
    second()
    expect(world.reports.reportsOf('t')).toEqual([])
    const again = world.reports.present('t', 'a')
    world.reports.record('t', 'a', report)
    again()
    expect(world.reports.reportsOf('t')).toEqual([])
  })

  it('says whether it kept what it was told', () => {
    const world = createWorld()
    const report = { plugins: [], points: [], parts: [] }
    expect(world.reports.record('t', 'a', report)).toBe('absent')
    const leave = world.reports.present('t', 'a')
    expect(world.reports.record('t', 'a', report)).toBe('kept')
    leave()
    expect(world.reports.record('t', 'a', report)).toBe('absent')
  })

  it('lets a client that told nothing leave', () => {
    const world = createWorld()
    world.reports.present('t', 'nobody')()
    expect(world.reports.reportsOf('t')).toEqual([])
  })

  it('hands out copies: what a caller does to a list it read does not change what is kept', async () => {
    const world = createWorld()
    world.reports.present('t', 'a')
    world.reports.record('t', 'a', { plugins: [], points: [], parts: [] })
    ;(world.reports.reportsOf('t') as unknown[]).length = 0
    expect(world.reports.reportsOf('t')).toHaveLength(1)
  })
})

describe('the data a plugin keeps', () => {
  const asker = {
    principal: { account: ALICE.account, tenant: ALICE.tenantText },
    tenant: ALICE.tenantText,
  }

  it('describe-data asks the data for this tenant and this name, and answers how much it keeps', async () => {
    const world = serving()
    expect(await call(world, 'describe-data')).toEqual({
      outcome: 'succeeded',
      body: { entries: 2, bytes: 30, updated: 7 },
    })
    expect(world.dataAsked).toEqual([['describe', asker, 'notes']])
    world.answerKept({ kind: 'unavailable' })
    expect(await call(world, 'describe-data')).toEqual({ outcome: 'basis-unavailable' })
  })

  it('clear-data answers what was deleted; a clear not known to have happened is unknown, never done', async () => {
    const world = serving()
    expect(await call(world, 'clear-data')).toEqual({ outcome: 'succeeded', body: { deleted: 2 } })
    expect(world.dataAsked).toEqual([['clear', asker, 'notes']])
    world.answerClear({ kind: 'unknown' })
    expect(await call(world, 'clear-data')).toEqual({ outcome: 'unknown' })
    world.answerClear(() => {
      throw new Error('the storage went away')
    })
    expect(await call(world, 'clear-data')).toEqual({ outcome: 'unknown' })
    world.answerClear({ kind: 'unavailable' })
    expect(await call(world, 'clear-data')).toEqual({ outcome: 'basis-unavailable' })
  })
})
