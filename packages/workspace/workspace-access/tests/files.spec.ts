import type { FrameOf, LoginIdentity } from '@omne-harness/access-cordis-contract'
import {
  FILE_PAGES,
  PERSON,
  type FileChange,
  type InstanceId,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { describe, expect, it } from 'vitest'
import { OTHER, TENANT, tenantOf, world } from './fixtures/world.ts'

const INSTANCE = 'wsi_00000000000000000000000001'
const WORKSPACE = 'wsp_00000000000000000000000001'
const AT = { workspace: WORKSPACE, instance: INSTANCE, path: 'src' }
const NAMES = ['list-files', 'look-at-file', 'seek-file', 'read-file', 'find-files'] as const
const MARK = { mark: '7:9' }
const PATTERN = { by: 'name', name: 'a' }

async function shop() {
  const w = world()
  w.things.put('/shop', {})
  await w.call('register', { operation: 'op-1', address: '/shop' })
  const every = (overrides: Record<string, unknown> = {}, tenant = TENANT) =>
    Promise.all(
      NAMES.map(name =>
        w.call(
          name,
          {
            ...AT,
            ...(name === 'find-files' ? { pattern: PATTERN } : {}),
            ...(name === 'seek-file' ? MARK : {}),
            ...overrides,
          },
          tenant,
        ),
      ),
    )
  const answers = (answer: unknown) =>
    (w.read.answers = Object.fromEntries(
      ['list', 'look', 'seek', 'read', 'find'].map(name => [name, answer]),
    ) as never)
  return { ...w, every, answers }
}

describe('reading the files of an instance', () => {
  it('reads where the verified instance is, and goes on where the caller says', async () => {
    const w = await shop()
    const place = { tenant: tenantOf(TENANT), root: '/shop', rootIdentity: '1:1', path: 'src' }
    await w.call('list-files', { ...AT, after: 'b', limit: 2 })
    await w.call('look-at-file', AT)
    await w.call('seek-file', { ...AT, ...MARK })
    await w.call('read-file', { ...AT, from: 3, limit: 4 })
    const after = { path: 'src/a.ts', line: 7 }
    const asked = { pattern: PATTERN, ignoreCase: true, everything: true, after }
    await w.call('find-files', { ...AT, ...asked })
    expect(w.read.asked).toEqual([
      ['list', place, { after: 'b', limit: 2 }],
      ['look', place],
      ['seek', place, '7:9'],
      ['read', place, { from: 3, bytes: 4 }, undefined],
      ['find', place, { ...asked, limit: FILE_PAGES.hits }],
    ])
  })

  it('answers what was read', async () => {
    const w = await shop()
    const file = { kind: 'file', bytes: 3, modifiedMs: -5, ignored: false } as const
    const skipped = [{ why: 'binary', count: 1, first: ['a.png'] }]
    const read = (value: unknown) => ({ kind: 'read', value }) as never
    w.read.answers = {
      list: read({
        entries: [
          { name: 'a.ts', ...file },
          { name: 'out', kind: 'link', ignored: true },
        ],
        skipped,
        next: 'out',
      }),
      look: read({
        ...file,
        saving: { kind: 'absent', why: 'shared' },
        mark: '7:9',
        spelled: 'Src',
      }),
      seek: read({ path: 'lib/a.ts', isWhole: true }),
      read: read({ version: 'sha256:0', bytes: 3, from: 0, part: Uint8Array.of(0, 1, 2) }),
      find: read({
        hits: [{ path: 'src/a.ts', kind: 'file', line: { number: 1, excerpt: 'a' } }],
        skipped,
        end: { kind: 'more', after: { path: 'src/a.ts', line: 1 }, stopped: 'hits' },
      }),
    }
    expect((await w.every()).map(answer => (answer as { body: unknown }).body)).toEqual([
      {
        entries: [
          { name: 'a.ts', ...file, modifiedMs: 0 },
          { name: 'out', kind: 'link', ignored: true },
        ],
        skipped,
        next: 'out',
      },
      {
        ...file,
        modifiedMs: 0,
        saving: { kind: 'absent', why: 'shared' },
        mark: '7:9',
        spelled: 'Src',
      },
      { path: 'lib/a.ts', isWhole: true },
      { version: 'sha256:0', bytes: 3, from: 0, part: 'AAEC' },
      {
        hits: [{ path: 'src/a.ts', kind: 'file', line: { number: 1, excerpt: 'a' } }],
        skipped,
        end: { kind: 'more', after: { path: 'src/a.ts', line: 1 }, stopped: 'hits' },
      },
    ])
  })

  it.each([
    [{ kind: 'absent' }, { outcome: 'not-found', body: { what: 'path' } }],
    [
      { kind: 'replaced' },
      { outcome: 'not-found', body: { what: 'instance', reason: 'replaced' } },
    ],
    [
      { kind: 'refused', reason: 'through-link' },
      { outcome: 'invalid', body: { reason: 'through-link' } },
    ],
    [{ kind: 'unavailable', diagnostic: '/shop' }, { outcome: 'basis-unavailable' }],
  ])('answers %j as %j', async (answer, outcome) => {
    const w = await shop()
    w.answers(answer)
    expect(await w.every()).toEqual(Array(5).fill(outcome))
  })

  it('is denied to a tenant without a relation, and to anyone for what is no workspace or instance', async () => {
    const w = await shop()
    const denied = Array(5).fill({ outcome: 'denied' })
    expect(await w.every({}, OTHER)).toEqual(denied)
    expect(await w.every({ workspace: 'nope' })).toEqual(denied)
    expect(await w.every({ workspace: 'wsp_00000000000000000000000009' })).toEqual(denied)
    expect(await w.every({ instance: 'nope' })).toEqual(denied)
    expect(w.read.asked).toEqual([])
  })

  it('refuses a path that is not below the root, and a place to go on from that is none', async () => {
    const w = await shop()
    expect(await w.every({ path: '../secret' })).toEqual(
      Array(5).fill({ outcome: 'invalid', body: { reason: 'bad-path' } }),
    )
    expect(await w.call('find-files', { ...AT, pattern: PATTERN, after: { path: '/a' } })).toEqual({
      outcome: 'invalid',
      body: { reason: 'bad-request' },
    })
    expect(w.read.asked).toEqual([])
  })
})

type Frame = FrameOf<WorkspaceProtocol['observations']['observe-files']>

describe('observing the files of an instance', () => {
  async function observed(tenant = TENANT, overrides = {}) {
    const w = await shop()
    const controller = new AbortController()
    const open = () =>
      w.contribution.observations['observe-files'](
        {
          principal: {} as LoginIdentity,
          messageId: 'm-1',
          revision: 2,
          signal: controller.signal,
        },
        { tenant: tenantOf(tenant), workspace: WORKSPACE, instance: INSTANCE, ...overrides },
      )
    const frames = async () => {
      const opened = await open()
      if (opened.outcome !== 'succeeded') throw new Error(opened.outcome)
      return opened.frames
    }
    const tell = (change: FileChange | null, instance = INSTANCE) =>
      w.news.tell({ instance: instance as InstanceId, change })
    return { ...w, open, frames, tell }
  }
  const path = (text: string) => text as RelativePath

  it('is not opened for a tenant without a relation, or while nothing can be verified or heard', async () => {
    expect(await (await observed(OTHER)).open()).toEqual({ outcome: 'denied' })
    expect(await (await observed(TENANT, { workspace: 'x' })).open()).toEqual({ outcome: 'denied' })
    const gone = await observed()
    gone.things.things.get('/shop')!.state = 'gone'
    expect(await gone.open()).toEqual({ outcome: 'basis-unavailable' })
    const deaf = await observed()
    deaf.state.listens = false
    expect(await deaf.open()).toEqual({ outcome: 'basis-unavailable' })
    const refused = await observed()
    refused.state.login = 'denied'
    expect(await refused.open()).toEqual({ outcome: 'denied' })
  })

  it('tells what changed and what did it to its own tenant, as another participant to the others', async () => {
    const w = await observed()
    const frames = await w.frames()
    expect((await frames.next()).value).toEqual({ kind: 'changed' })
    const moved = [{ from: path('old.ts'), to: path('new.ts') }]
    const by = (tenant: string, reference = 'session:a') => ({
      tenant: tenantOf(tenant),
      reference,
      name: 'agent',
    })
    w.tell({ files: [path('new.ts')], moved, by: by(TENANT) })
    w.tell({ files: [path('a.ts')], moved: [], by: { tenant: tenantOf(TENANT), ...PERSON } })
    w.tell({ files: [path('b.ts')], moved: [], by: by(OTHER, 'person') })
    w.tell({ files: [path('c.ts')], moved: [], by: null })
    w.tell(null)
    w.tell(null, 'wsi_00000000000000000000000009')
    const told: Frame[] = []
    for (let count = 0; count < 5; count++) told.push((await frames.next()).value as Frame)
    expect(told).toEqual([
      {
        kind: 'changed',
        change: { files: ['new.ts'], moved, by: { kind: 'named', name: 'agent', who: 'agent' } },
      },
      {
        kind: 'changed',
        change: { files: ['a.ts'], moved: [], by: { kind: 'named', name: '你', who: 'person' } },
      },
      {
        kind: 'changed',
        change: { files: ['b.ts'], moved: [], by: { kind: 'another-participant' } },
      },
      { kind: 'changed', change: { files: ['c.ts'], moved: [], by: { kind: 'unknown' } } },
      { kind: 'changed' },
    ])
  })

  it('gives no frame to a tenant whose relation has ended', async () => {
    const w = await observed(OTHER)
    const grant = { operation: 'op-2', workspace: WORKSPACE, target: OTHER }
    await w.call('grant-participation', grant)
    const frames = await w.frames()
    expect((await frames.next()).value).toEqual({ kind: 'changed' })
    await w.call('remove', { ...grant, operation: 'op-3' })
    w.tell({ files: [path('secret.ts')], moved: [], by: null })
    expect(await frames.next()).toEqual({ done: true, value: 'denied' })
  })
})
