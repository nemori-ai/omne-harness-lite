import { createHash } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import { inProcessPrincipalAuthority } from '@omne-harness/identity'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import { access, workspaceCodec } from '@omne-harness/legal-identity'
import { createFileWrites } from '@omne-harness/workspace'
import {
  loadBasis,
  type ContentVersion,
  type FileWrite,
  type InstanceId,
  type WriteName,
} from '@omne-harness/workspace-contract'
import { expect, it, vi } from 'vitest'
import {
  createBody,
  localityKey,
  type BodyPeers,
  type Locality,
} from '../../../src/locality/index.ts'
import { tenantJobsKey, type TenantJob } from '../../../src/rows/work-unit/tenant-jobs.ts'
import { writesAtHolder } from '../../../src/rows/workspace/writes-at-holder.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const workspace = workspaceCodec.parse('wsp_00000000000000000000000001')
if (!workspace.ok) throw new Error('fixture workspace')
const INSTANCE = 'wsi_00000000000000000000000001' as InstanceId
const AT = { workspace: workspace.value, instance: INSTANCE }
const FILE = { ...AT, path: 'src/cart.ts' }
const sha = (value: string): ContentVersion =>
  `sha256:${createHash('sha256').update(value).digest('hex')}`
const bytes = (value: string) => new TextEncoder().encode(value)
const PUT: FileWrite = {
  kind: 'put',
  content: { kind: 'whole', bytes: bytes('new') },
  over: 'absent',
}
const WRITTEN = { kind: 'written', version: sha('new'), overwritten: null, leftover: null }

const authority = inProcessPrincipalAuthority()
const actor = authority.issuer.issueSystem({ component: 'server-entry' })
if (!('ok' in actor)) throw new Error('fixture actor')
const acting = authority.issuer.issueActingForTenant({
  actor: actor.ok,
  tenant: TENANT,
  work: { owner: 'login', work: 'login-1' },
})
if (!('ok' in acting)) throw new Error('fixture principal')
const PERSON = access<unknown>(acting.ok, TENANT)

type World = {
  holder: string | null
  /** Who the ledger still says it is, when that is behind. */
  ledger?: string
  now: number
  answers: Map<string, Parameters<BodyPeers['answer']>[1]>
}

/** Workers over one directory of files; the tenant is held by at most one of them. */
function workersOf(names: readonly string[], holder: string | null) {
  const world: World = { holder, now: 1_000, answers: new Map() }
  const disk = new Map<string, string>()
  const all = names.map(self => {
    const ctx = new Context()
    const since = { ms: self === holder ? world.now : undefined }
    const wrote: string[] = []
    const lost = { answers: false }
    let held = Promise.resolve()
    const hold = () => {
      const { promise, resolve } = Promise.withResolvers<void>()
      held = promise
      return { resolve }
    }
    const peers: BodyPeers = {
      self,
      answer(topic, by) {
        world.answers.set(`${self}/${topic}`, by)
        return () => void world.answers.delete(`${self}/${topic}`)
      },
      async ask(owner, topic, asking) {
        const by = world.answers.get(`${owner}/${topic}`)
        if (by === undefined) throw new Error('no such process')
        const answer: unknown = JSON.parse(
          JSON.stringify(await by(JSON.parse(JSON.stringify(asking)))),
        )
        return lost.answers ? { kind: 'unknown', diagnostic: 'gone' } : { kind: 'answered', answer }
      },
      async holderOf() {
        const owner = world.ledger ?? world.holder
        return owner === null ? null : { owner, live: true }
      },
    }
    const locality = {
      selfSlot: () => self,
      async ownsTenant() {
        world.holder ??= self
        const isMine = world.holder === self
        since.ms = isMine ? (since.ms ?? world.now) : undefined
        return isMine
      },
      heldSince: () => since.ms,
      body: (topic: string, of: never, here: never) =>
        createBody(() => peers, new Set(), topic, of, here),
    } as unknown as Locality
    ctx.provide(principalIssuerKey, authority.issuer as never)
    ctx.provide(principalVerifierKey, authority.verifier as never)
    ctx.provide(localityKey, locality as never)
    const jobs: TenantJob[] = []
    ctx.provide(tenantJobsKey, {
      contribute: (job: TenantJob) => (jobs.push(job), () => undefined),
    } as never)
    const here = createFileWrites<unknown>({
      instances: {
        verify: async ({ principal }) =>
          (await authority.verifier.verify(principal)).kind === 'verified'
            ? {
                kind: 'attachable',
                directory: '/shop',
                rootIdentity: '1:2',
                attachment: { instance: INSTANCE, basis: loadBasis('unpinned') },
                evidence: { owner: 'workspace', record: 'r', revision: '1', digest: 'd' },
              }
            : { kind: 'not-permitted' },
      },
      contents: {
        read: async () => ({ kind: 'absent' }),
        async write({ path }, asked) {
          if (asked.kind !== 'put') throw new Error('not used here')
          wrote.push(Buffer.from(asked.bytes).toString())
          await held
          disk.set(path, wrote.at(-1) ?? '')
          return {
            kind: 'written',
            version: sha(wrote.at(-1) ?? ''),
            overwritten: null,
            leftover: null,
          }
        },
      },
      copies: { mergeFile: async ({ left }) => ({ kind: 'merged', content: left, changes: [] }) },
      news: { tell: () => undefined },
      changes: {
        record: async () => ({ kind: 'recorded', position: 1 }),
        missed: async () => undefined,
        madeAs: async () => ({ kind: 'not-recorded' }),
      },
      diagnose: () => undefined,
      now: () => world.now,
      parts: { heldBytes: 1_000, keepMs: 1_000, after: () => () => undefined },
    })
    const writes = writesAtHolder(ctx)(here)
    return { writes, wrote, lost, hold, job: () => jobs[0]! }
  })
  world.now = 2_500
  return { world, disk, workers: all }
}

let names = 0
const name = (atMs: number): WriteName => ({ id: `w-${++names}`, atMs })
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))

it('a write through any worker is made and known by the one that holds the tenant', async () => {
  const { workers, disk } = workersOf(['one', 'two'], 'two')
  await settle()
  const [one, two] = workers
  const named = name(2_000)
  expect(await one!.writes.write(PERSON, FILE, named, PUT, '你')).toEqual(WRITTEN)
  expect([one!.wrote, two!.wrote, disk.get('src/cart.ts')]).toEqual([[], ['new'], 'new'])
  for (const { writes } of workers)
    expect(await writes.fate(PERSON, AT, named)).toEqual({ kind: 'ended', end: WRITTEN })
  expect(await two!.writes.write(PERSON, FILE, named, PUT, '你')).toEqual(WRITTEN)
  expect(two!.wrote).toHaveLength(1)
})

it('parts sent through two workers meet, and are merged or written where they met', async () => {
  const { workers } = workersOf(['one', 'two'], 'two')
  await settle()
  const [one, two] = workers
  const named = name(2_000)
  const part = (index: number, value: string) =>
    ({ of: 'left', index, version: sha(value), bytes: bytes(value) }) as const
  expect(await one!.writes.sendPart(PERSON, AT, named, part(0, 'ab'))).toEqual({ kind: 'held' })
  expect(await two!.writes.sendPart(PERSON, AT, named, part(1, 'c'))).toEqual({ kind: 'held' })
  const base = { kind: 'whole', bytes: bytes('') } as const
  const left = { kind: 'parts', count: 2, version: sha('abc') } as const
  expect(await one!.writes.merge(PERSON, AT, named, { base, left, right: base })).toEqual({
    kind: 'merged',
    changes: [],
    version: sha('abc'),
    bytes: 3,
  })
})

it('an answer that was lost is asked for again, and the write is not made twice', async () => {
  const { workers } = workersOf(['one', 'two'], 'two')
  await settle()
  const [one, two] = workers
  const named = name(2_000)
  one!.lost.answers = true
  expect(await one!.writes.write(PERSON, FILE, named, PUT, '你')).toEqual({ kind: 'unknown' })
  expect(await one!.writes.fate(PERSON, AT, named)).toMatchObject({ kind: 'unavailable' })
  one!.lost.answers = false
  expect(await one!.writes.fate(PERSON, AT, named)).toEqual({ kind: 'ended', end: WRITTEN })
  expect(two!.wrote).toHaveLength(1)
})

it('a worker that takes the tenant over cannot tell of what was asked before, and makes none of it', async () => {
  const { world, workers } = workersOf(['one', 'two'], 'two')
  await settle()
  const [one, two] = workers
  const before = name(1_500)
  await one!.writes.write(PERSON, FILE, before, PUT, '你')
  world.now = 3_000
  world.holder = 'one'
  const forgotten = { kind: 'forgotten', afterMs: 3_000 }
  for (const { writes } of workers) {
    expect(await writes.fate(PERSON, AT, before)).toEqual(forgotten)
    expect(await writes.write(PERSON, FILE, before, PUT, '你')).toEqual(forgotten)
  }
  expect([one!.wrote, two!.wrote]).toEqual([[], ['new']])
  world.now = 3_001
  const again = name(3_001)
  expect(await two!.writes.write(PERSON, FILE, again, PUT, '你')).toEqual(WRITTEN)
  expect(one!.wrote).toEqual(['new'])
})

it('a worker that had the tenant before knows what it made itself, and nothing of the time between', async () => {
  const { world, workers } = workersOf(['one', 'two'], 'one')
  await settle()
  const [one] = workers
  const own = name(1_500)
  await one!.writes.write(PERSON, FILE, own, PUT, '你')
  world.holder = 'two'
  const between = name(1_600)
  await one!.writes.write(PERSON, FILE, between, PUT, '你')
  world.now = 3_000
  world.holder = 'one'
  expect(await one!.writes.fate(PERSON, AT, own)).toEqual({ kind: 'ended', end: WRITTEN })
  expect(await one!.writes.fate(PERSON, AT, between)).toEqual({
    kind: 'forgotten',
    afterMs: 3_000,
  })
})

it('a worker that lets a tenant go keeps nothing of its writes', async () => {
  const { workers } = workersOf(['one'], 'one')
  await settle()
  const [one] = workers
  const made = name(2_000)
  await one!.writes.write(PERSON, FILE, made, PUT, '你')
  const stop = await one!.job().start(TENANT)
  expect(await one!.writes.fate(PERSON, AT, made)).toEqual({ kind: 'ended', end: WRITTEN })
  await stop()
  expect(await one!.writes.fate(PERSON, AT, made)).toEqual({ kind: 'forgotten', afterMs: 2_500 })
})

it('a worker that lets a tenant go waits for its writes under way first, and says of them what became of them', async () => {
  const { world, workers, disk } = workersOf(['one'], 'one')
  await settle()
  const [one] = workers
  const slow = name(2_000)
  const stop = await one!.job().start(TENANT)
  const written = one!.hold()
  const made = one!.writes.write(PERSON, FILE, slow, PUT, '你')
  await vi.waitFor(() => expect(one!.wrote).toEqual(['new']))
  let isLeft = false
  const left = Promise.resolve(stop()).then(() => void (isLeft = true))
  const asked = one!.writes.fate(PERSON, AT, slow)
  await settle()
  expect([isLeft, disk.size]).toEqual([false, 0])
  written.resolve()
  expect(await Promise.all([made, asked])).toEqual([WRITTEN, { kind: 'ended', end: WRITTEN }])
  await left
  await one!.job().start(TENANT)
  world.now = 2_600
  expect(await one!.writes.write(PERSON, FILE, name(2_501), PUT, '你')).toEqual(WRITTEN)
})

it('a worker asked although it holds the tenant no more does not answer for it', async () => {
  const { world, workers } = workersOf(['one', 'two'], 'two')
  await settle()
  const [one, two] = workers
  const named = name(2_000)
  world.ledger = 'two'
  world.holder = 'three'
  expect(await one!.writes.write(PERSON, FILE, named, PUT, '你')).toMatchObject({
    kind: 'unavailable',
  })
  expect(two!.wrote).toEqual([])
})

it('a principal that was not issued here writes nothing', async () => {
  const { workers } = workersOf(['one', 'two'], 'two')
  await settle()
  const [one, two] = workers
  const forged = access<unknown>({ kind: 'acting-for-tenant' }, TENANT)
  expect(await one!.writes.write(forged, FILE, name(2_000), PUT, '你')).toMatchObject({
    kind: 'unavailable',
  })
  expect(two!.wrote).toEqual([])
})
