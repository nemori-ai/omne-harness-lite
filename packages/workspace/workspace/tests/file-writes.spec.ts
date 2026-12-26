import { createHash } from 'node:crypto'
import {
  loadBasis,
  WRITE_BOUNDS,
  type ContentsWrite,
  type ContentsWritten,
  type ContentPart,
  type ContentVersion,
  type FileMerge,
  type FileNews,
  type FileWrite,
  type InstanceAt,
  type InstanceId,
  type MadeChange,
  type Verification,
  type WriteName,
} from '@omne-harness/workspace-contract'
import { createFileWrites } from '@omne-harness/workspace'
import { fakeAccess, fakeWorkspaceId } from '@omne-harness/workspace/testing'
import { describe, expect, it, vi } from 'vitest'

const ALICE = fakeAccess(1)
const BOB = fakeAccess(2)
const STRANGER = fakeAccess(3)
const INSTANCE = 'wsi_00000000000000000000000001' as InstanceId
const at = { workspace: fakeWorkspaceId(1), instance: INSTANCE }
const cart = { ...at, path: 'src/cart.ts' }
const text = (value: string) => new TextEncoder().encode(value)
const sha = (value: string | Uint8Array): ContentVersion =>
  `sha256:${createHash('sha256').update(value).digest('hex')}`
const START = 1_000
const NOW = START + 2_000
const ATTACHABLE: Verification = {
  kind: 'attachable',
  directory: '/shop',
  rootIdentity: '1:2',
  attachment: { instance: INSTANCE, basis: loadBasis('unpinned') },
  evidence: { owner: 'workspace', record: 'r', revision: '1', digest: 'd' },
}
const WRITTEN: ContentsWritten = {
  kind: 'written',
  version: sha('new'),
  overwritten: null,
  leftover: null,
}

type Options = {
  heldBytes?: number
  written?: () => Promise<ContentsWritten>
  /** What is at every path before it is written. */
  there?: string | Uint8Array
  /** How much of it a read gives. */
  readBytes?: number
  isRecording?: boolean
  isRefusing?: boolean
  /** The process stops once the file is written: whatever is recorded after that never comes to be. */
  stopsBeforeRecording?: boolean
  isUnreadable?: () => boolean
}

function setup(options: Options = {}) {
  const clock = { now: START }
  const due: { atMs: number; run: () => void }[] = []
  const done: unknown[] = []
  const told: FileNews[] = []
  const found: string[] = []
  const missed: InstanceAt[] = []
  const recorded: { place: InstanceAt; change: MadeChange; tenant: unknown }[] = []
  const merged: { answer: FileMerge; asked: unknown[] } = {
    answer: { kind: 'not-lines' },
    asked: [],
  }
  const make = () =>
    createFileWrites<string>({
      instances: {
        verify: async access =>
          access.principal === STRANGER.principal ? { kind: 'not-permitted' } : ATTACHABLE,
      },
      contents: {
        async read(_, { from }) {
          if (options.there === undefined) return { kind: 'absent' }
          const all = Buffer.from(options.there)
          const part = all.subarray(0, options.readBytes)
          const value = { version: sha(options.there), bytes: all.byteLength, from, part }
          return { kind: 'read', value }
        },
        async write(place, asked: ContentsWrite) {
          done.push([place, asked])
          return options.written === undefined ? WRITTEN : options.written()
        },
      },
      copies: {
        async mergeFile(versions) {
          merged.asked.push(versions)
          return merged.answer
        },
      },
      news: { tell: news => void told.push(news) },
      diagnose: each => void found.push(each),
      changes: {
        async record(tenant, place, change) {
          if (options.stopsBeforeRecording) return new Promise<never>(() => undefined)
          if (options.isRefusing) return { kind: 'refused', reason: 'no-instance' }
          if (!options.isRecording) return { kind: 'unavailable', diagnostic: 'store' }
          recorded.push({ tenant, place, change })
          return { kind: 'recorded', position: recorded.length }
        },
        missed: async (_, place) => missed.push(place) > 0,
        async madeAs({ tenant }, _, id) {
          if (options.isUnreadable?.()) return { kind: 'unavailable', diagnostic: 'store' }
          const made = recorded.find(each => each.tenant === tenant && each.change.id === id)
          if (made === undefined) return { kind: 'not-recorded' }
          const { files, aside = { overwritten: null, leftover: null } } = made.change
          return { kind: 'found', files, ...aside }
        },
      },
      now: () => clock.now,
      parts: {
        heldBytes: options.heldBytes ?? 1_000,
        keepMs: 600,
        after(ms, run) {
          const timer = { atMs: clock.now + ms, run }
          due.push(timer)
          return () => void due.splice(0, due.length, ...due.filter(each => each !== timer))
        },
      },
    })
  const pass = (ms: number) => {
    clock.now += ms
    for (const timer of due.slice()) if (timer.atMs <= clock.now) timer.run()
  }
  const writes = make()
  clock.now = NOW
  return { writes, make, clock, pass, done, told, found, missed, recorded, merged, due }
}

let names = 0
const name = (atMs = START + 1): WriteName => ({ id: `w-${++names}`, atMs })
const put = (bytes = 'new', over: ContentVersion | 'absent' = sha('old')): FileWrite => ({
  kind: 'put',
  content: { kind: 'whole', bytes: text(bytes) },
  over,
})
const part = (index: number, value: string, of: ContentPart['of'] = 'content'): ContentPart => ({
  of,
  index,
  version: sha(value),
  bytes: text(value),
})
const inParts = (whole: string, count: number): FileWrite => ({
  kind: 'put',
  content: { kind: 'parts', count, version: sha(whole) },
  over: 'absent',
})
const FORGOTTEN = { kind: 'forgotten', afterMs: START }

describe('a write', () => {
  it('goes to the place the instance was verified to be at, and is told of with who made it', async () => {
    const { writes, done, told } = setup()
    expect(await writes.write(ALICE, cart, name(), put())).toEqual(WRITTEN)
    const place = { tenant: ALICE.tenant, root: '/shop', rootIdentity: '1:2', path: 'src/cart.ts' }
    expect(done).toEqual([[place, { kind: 'put', bytes: text('new'), over: sha('old') }]])
    const by = { tenant: ALICE.tenant, reference: 'person', name: 'person' }
    expect(told).toEqual([
      { instance: INSTANCE, change: { files: ['src/cart.ts'], moved: [], by } },
    ])
  })

  it('tells of both places of a move, and which became which', async () => {
    const { writes, done, told } = setup()
    const seen = { kind: 'file', version: sha('old') } as const
    await writes.write(ALICE, cart, name(), { kind: 'move', to: 'src/basket.ts', seen })
    expect(done).toMatchObject([[{}, { kind: 'move', to: 'src/basket.ts', seen }]])
    expect(told[0]?.change).toMatchObject({
      files: ['src/cart.ts', 'src/basket.ts'],
      moved: [{ from: 'src/cart.ts', to: 'src/basket.ts' }],
    })
  })

  it('that changed nothing is not told of, and one nobody knows of is told as that much', async () => {
    const conflict = { kind: 'conflict', path: 'src/cart.ts', present: null } as never
    const refused = setup({ written: async () => conflict })
    expect(await refused.writes.write(ALICE, cart, name(), put())).toEqual(conflict)
    expect(refused.told).toEqual([])
    const broken = setup({ written: () => Promise.reject(new Error('gone')) })
    expect(await broken.writes.write(ALICE, cart, name(), put())).toEqual({
      kind: 'unknown',
      overwritten: null,
      leftover: null,
    })
    expect(broken.told).toEqual([{ instance: INSTANCE, change: null }])
    expect([broken.missed.length, refused.missed.length, broken.found]).toEqual([1, 0, []])
  })

  it('is refused for a path or a name that is none, and nowhere touches the root', async () => {
    const { writes, done } = setup()
    const seen = { kind: 'directory', modifiedMs: 1 } as const
    const bad = { kind: 'refused', reason: 'bad-path' }
    for (const path of ['../out', '/etc', '.', ''])
      expect(await writes.write(ALICE, { ...at, path }, name(), put())).toEqual(bad)
    for (const to of ['.', '../out'])
      expect(await writes.write(ALICE, cart, name(), { kind: 'move', to, seen })).toEqual(bad)
    for (const unnamed of [
      { id: '', atMs: 1 },
      { id: 'a', atMs: -1 },
      { id: 'a', atMs: 1.5 },
      { id: 'a'.repeat(129), atMs: 1 },
    ])
      expect(await writes.write(ALICE, cart, unnamed, put())).toEqual({
        kind: 'refused',
        reason: 'bad-request',
      })
    expect(done).toEqual([])
  })

  it('says the instance was replaced when another directory took its place meanwhile', async () => {
    const { writes } = setup({ written: async () => ({ kind: 'replaced' }) })
    expect(await writes.write(ALICE, cart, name(), put())).toEqual({
      kind: 'instance-unavailable',
      reason: 'replaced',
    })
  })
})

describe('the record of a write', () => {
  const record = (id: WriteName, ...files: unknown[]) => ({
    tenant: ALICE.tenant,
    place: cart,
    change: {
      id: `write:${createHash('sha256')
        .update(JSON.stringify([INSTANCE, id.id, id.atMs]))
        .digest('hex')}`,
      atMs: NOW,
      by: { reference: 'person', name: 'person' },
      aside: { overwritten: null, leftover: null },
      files,
    },
  })

  it('has the digests before and after and the lines that changed, and is what tells of it', async () => {
    const { writes, recorded, told } = setup({ isRecording: true, there: 'one\ntwo\n' })
    const named = name()
    const write = put('one\n2\n', sha('one\ntwo\n'))
    await writes.write(ALICE, cart, named, write)
    await writes.write(ALICE, cart, named, write)
    const place = { start: 1, count: 1 }
    const lines = {
      places: [{ before: place, after: place, text: { removed: ['two'], added: ['2'] } }],
      more: 0,
    }
    expect(recorded).toEqual([
      record(named, {
        kind: 'written',
        path: 'src/cart.ts',
        before: sha('one\ntwo\n'),
        after: sha('one\n2\n'),
        lines,
      }),
    ])
    expect(told).toEqual([])
  })

  it('that could not be made is told of with the reason and as missing, and so is the change', async () => {
    const { writes, found, told, missed } = setup()
    const named = name()
    expect(await writes.write(ALICE, cart, named, put())).toEqual(WRITTEN)
    expect(found).toEqual([`the write ${named.id} to ${INSTANCE} was made and not recorded: store`])
    expect(told).toHaveLength(1)
    expect(missed).toEqual([cart])
    await writes.write(ALICE, cart, name(), { kind: 'make-directory' })
    expect([found.length, told.length, missed.length]).toEqual([1, 2, 1])
  })

  it('that was refused is told of with the reason', async () => {
    const { writes, found } = setup({ isRefusing: true })
    await writes.write(ALICE, cart, name(), put())
    expect(found).toEqual([expect.stringMatching(/not recorded: no-instance$/u)])
  })

  it('has no lines where only a part of the content before could be read', async () => {
    const { writes, recorded } = setup({ isRecording: true, there: 'one\ntwo\n', readBytes: 4 })
    await writes.write(ALICE, cart, name(), put('one\n2\n', sha('one\ntwo\n')))
    expect(recorded).toMatchObject([{ change: { files: [{ lines: null }] } }])
  })

  it('has no lines where the content before is not the one written over, or is no text', async () => {
    for (const [there, over] of [
      ['another', sha('old')],
      [new Uint8Array([0xff]), sha(new Uint8Array([0xff]))],
      [undefined, sha('old')],
    ] as const) {
      const { writes, recorded } = setup({ isRecording: true, ...(there && { there }) })
      await writes.write(ALICE, cart, name(), put('new', over))
      expect(recorded).toMatchObject([{ change: { files: [{ before: over, lines: null }] } }])
    }
  })

  it('has a new file, a move and a removal, and no directory', async () => {
    const { writes, recorded, told } = setup({ isRecording: true })
    const seen = { kind: 'file', version: sha('old') } as const
    const directory = { kind: 'directory', modifiedMs: 1 } as const
    const files = async (write: FileWrite) => {
      await writes.write(ALICE, cart, name(), write)
      return (recorded.pop() as ReturnType<typeof record> | undefined)?.change.files
    }
    expect(await files(put('new', 'absent'))).toMatchObject([
      { kind: 'written', before: 'absent', after: sha('new'), lines: { places: [{}] } },
    ])
    expect(await files({ kind: 'move', to: 'b.ts', seen })).toEqual([
      { kind: 'moved', from: 'src/cart.ts', path: 'b.ts' },
    ])
    expect(await files({ kind: 'remove', seen })).toEqual([
      { kind: 'removed', path: 'src/cart.ts', before: sha('old') },
    ])
    expect(await files({ kind: 'remove', seen: directory })).toMatchObject([{ before: null }])
    expect(told).toEqual([])
    expect(await files({ kind: 'make-directory' })).toBeUndefined()
    expect(told).toHaveLength(1)
  })
})

describe('asking what became of a write', () => {
  it('after its answer was lost gives that answer, and sent again it is not made again', async () => {
    const { writes, done } = setup()
    const lost = name()
    await writes.write(ALICE, cart, lost, put())
    expect(await writes.fate(ALICE, at, lost)).toEqual({ kind: 'ended', end: WRITTEN })
    expect(await writes.write(ALICE, cart, lost, put())).toEqual(WRITTEN)
    expect(done).toHaveLength(1)
  })

  it('waits for one that is under way, as does the same one delivered again', async () => {
    const written = Promise.withResolvers<ContentsWritten>()
    const { writes, done } = setup({ written: () => written.promise })
    const slow = name()
    const first = writes.write(ALICE, cart, slow, put())
    const answers = Promise.all([
      first,
      writes.write(ALICE, cart, slow, put()),
      writes.fate(ALICE, at, slow),
    ])
    written.resolve(WRITTEN)
    expect(await answers).toEqual([WRITTEN, WRITTEN, { kind: 'ended', end: WRITTEN }])
    expect(done).toHaveLength(1)
  })

  it('of one that was never seen says so, and it is not made when it comes late', async () => {
    const { writes, done, told } = setup()
    const late = name()
    expect(await writes.fate(ALICE, at, late)).toEqual({ kind: 'never-seen' })
    expect(await writes.write(ALICE, cart, late, put())).toEqual({ kind: 'asked-before' })
    expect(await writes.fate(ALICE, at, late)).toEqual({ kind: 'never-seen' })
    expect([done, told]).toEqual([[], []])
  })

  it('refuses another write under a name that was used', async () => {
    const { writes, done } = setup()
    const used = name()
    const taken = { kind: 'refused', reason: 'name-taken' }
    await writes.write(ALICE, cart, used, put())
    expect(await writes.write(ALICE, cart, used, put('other'))).toEqual(taken)
    expect(await writes.write(ALICE, { ...at, path: 'b' }, used, put())).toEqual(taken)
    expect(done).toHaveLength(1)
  })

  it('says of what is older than it knows that it cannot tell, and does not make it', async () => {
    const { writes, make, done, clock } = setup()
    const before = name(START)
    expect(await writes.fate(ALICE, at, before)).toEqual(FORGOTTEN)
    expect(await writes.write(ALICE, cart, before, put())).toEqual(FORGOTTEN)
    clock.now += 100
    const made = name(START + 50)
    await writes.write(ALICE, cart, made, put())
    // Another process answers from now on: it has seen nothing of it.
    const after = make()
    expect(await after.fate(ALICE, at, made)).toEqual({ kind: 'forgotten', afterMs: NOW + 100 })
    expect(done).toHaveLength(1)
  })

  describe('from a process that knows no more of it', () => {
    const setAside = {
      ...WRITTEN,
      overwritten: 'kept-1',
      leftover: 'left-1',
    } as ContentsWritten

    it('is answered from the record, with what was put aside for it', async () => {
      const { writes, make, clock, done } = setup({
        isRecording: true,
        written: async () => setAside,
      })
      const [made, moved] = [name(START + 5), name(START + 6)]
      await writes.write(ALICE, cart, made, put())
      const seen = { kind: 'file', version: sha('new') } as const
      await writes.write(ALICE, cart, moved, { kind: 'move', to: 'b.ts', seen })
      clock.now += 100
      const after = make()
      expect(await after.fate(ALICE, at, made)).toEqual({ kind: 'ended', end: setAside })
      expect(await after.fate(ALICE, at, moved)).toMatchObject({ end: { version: null } })
      const forgotten = { kind: 'forgotten', afterMs: NOW + 100 }
      expect(await after.fate(BOB, at, made)).toEqual(forgotten)
      expect(await after.write(ALICE, cart, made, put())).toEqual(forgotten)
      expect(done).toHaveLength(2)
    })

    it('is not known when it stopped between the file and its record, and is not made again', async () => {
      const stopped = setup({ stopsBeforeRecording: true, written: async () => setAside })
      const made = name(START + 5)
      void stopped.writes.write(ALICE, cart, made, put())
      await vi.waitFor(() => expect(stopped.done).toHaveLength(1))
      stopped.clock.now += 100
      const after = stopped.make()
      const forgotten = { kind: 'forgotten', afterMs: NOW + 100 }
      expect(await after.fate(ALICE, at, made)).toEqual(forgotten)
      expect(await after.write(ALICE, cart, made, put())).toEqual(forgotten)
      expect(stopped.done).toHaveLength(1)
    })

    it('is not called unknown while the record cannot be read', async () => {
      let isUnreadable = true
      const options = { isRecording: true, isUnreadable: () => isUnreadable }
      const { writes, make, clock } = setup(options)
      const made = name(START + 5)
      await writes.write(ALICE, cart, made, put())
      clock.now += 100
      const after = make()
      expect(await after.fate(ALICE, at, made)).toMatchObject({ kind: 'unavailable' })
      isUnreadable = false
      expect(await after.fate(ALICE, at, made)).toMatchObject({ kind: 'ended' })
    })
  })

  it('of a tenant taken over from another process says so for all that was asked before', async () => {
    const { writes } = setup()
    const own = name(START + 10)
    await writes.write(ALICE, cart, own, put())
    writes.heldSince(ALICE.tenant, START + 100)
    writes.heldSince(ALICE.tenant, START + 50)
    const forgotten = { kind: 'forgotten', afterMs: START + 100 }
    expect(await writes.fate(ALICE, at, name(START + 99))).toEqual(forgotten)
    expect(await writes.fate(ALICE, at, own)).toEqual({ kind: 'ended', end: WRITTEN })
    expect(await writes.fate(BOB, at, name(START + 99))).toEqual({ kind: 'never-seen' })
  })

  it('is not made under a name given later than it is here, and says how late that is', async () => {
    const { writes, make, done, clock, told } = setup()
    const early = name(NOW + 60_000)
    const ahead = { kind: 'ahead', nowMs: NOW }
    expect(await writes.write(ALICE, cart, early, put())).toEqual(ahead)
    clock.now += 5_000
    const after = make()
    expect(await after.write(ALICE, cart, early, put())).toEqual({
      kind: 'ahead',
      nowMs: NOW + 5_000,
    })
    expect([done, told]).toEqual([[], []])
    expect(await after.write(ALICE, cart, name(clock.now), put())).toEqual({
      kind: 'forgotten',
      afterMs: NOW + 5_000,
    })
    clock.now += 1
    expect(await after.write(ALICE, cart, name(clock.now), put())).toEqual(WRITTEN)
  })

  it('asked about under such a name was never seen, and is not made once it is as late as that', async () => {
    const { writes, done, clock } = setup()
    const early = name(NOW + 10)
    expect(await writes.fate(ALICE, at, early)).toEqual({ kind: 'never-seen' })
    clock.now += 20
    expect(await writes.write(ALICE, cart, early, put())).toEqual({ kind: 'asked-before' })
    expect(done).toEqual([])
  })

  it('goes on under later names however many were asked about that are ahead, and though the clock went back', async () => {
    const { writes, clock } = setup()
    for (let index = 0; index < 1_100; index++)
      await writes.fate(ALICE, at, name(NOW + 86_400_000 + index))
    clock.now += 1
    const made = name(clock.now)
    expect(await writes.write(ALICE, cart, made, put())).toEqual(WRITTEN)
    clock.now -= 500
    expect(await writes.write(ALICE, cart, made, put())).toEqual(WRITTEN)
    expect(await writes.write(ALICE, cart, name(NOW + 1), put())).toEqual(WRITTEN)
    expect(await writes.write(ALICE, cart, name(NOW + 2), put())).toEqual({
      kind: 'ahead',
      nowMs: NOW + 1,
    })
  })

  it('of a tenant another process answers for by now is kept no more: what was made before cannot be told', async () => {
    const { writes, done } = setup()
    const made = name(NOW - 1)
    await writes.write(ALICE, cart, made, put())
    await writes.write(BOB, cart, made, put())
    await writes.letGo(ALICE.tenant)
    const forgotten = { kind: 'forgotten', afterMs: NOW }
    expect(await writes.fate(ALICE, at, made)).toEqual(forgotten)
    expect(await writes.write(ALICE, cart, made, put())).toEqual(forgotten)
    expect(await writes.fate(BOB, at, made)).toEqual({ kind: 'ended', end: WRITTEN })
    expect(done).toHaveLength(2)
  })

  it('of one tenant let go leaves what another was not asked for yet as it was', async () => {
    const { writes, clock } = setup()
    await writes.write(ALICE, cart, name(), put())
    const asked = name(clock.now)
    clock.now += 100
    await writes.letGo(ALICE.tenant)
    clock.now += 100
    expect(await writes.write(BOB, cart, asked, put())).toEqual(WRITTEN)
  })

  describe('of a tenant that is being let go', () => {
    const LETTING_GO = { kind: 'unavailable', diagnostic: 'letting-go' }

    async function leaving() {
      const written = Promise.withResolvers<ContentsWritten>()
      const answers = [() => written.promise]
      const world = setup({ written: () => answers.pop()?.() ?? Promise.resolve(WRITTEN) })
      const slow = name()
      const made = world.writes.write(ALICE, cart, slow, put())
      await vi.waitFor(() => expect(world.done).toHaveLength(1))
      const seen = { isGone: false }
      const gone = world.writes.letGo(ALICE.tenant).then(() => void (seen.isGone = true))
      return { ...world, written, slow, made, seen, gone }
    }

    it('takes no new one, and is not gone before those under way have ended', async () => {
      const { writes, written, slow, made, gone, seen, clock, done, due } = await leaving()
      expect(await writes.write(ALICE, cart, name(), put())).toEqual(LETTING_GO)
      expect(await writes.fate(ALICE, at, name())).toEqual(LETTING_GO)
      expect(await writes.sendPart(ALICE, at, name(), part(0, 'a'))).toEqual(LETTING_GO)
      expect(await writes.write(BOB, cart, name(), put())).toEqual(WRITTEN)
      const asked = writes.fate(ALICE, at, slow)
      const again = writes.write(ALICE, cart, slow, put())
      expect(seen.isGone).toBe(false)
      written.resolve(WRITTEN)
      expect(await Promise.all([made, asked, again])).toEqual([
        WRITTEN,
        { kind: 'ended', end: WRITTEN },
        WRITTEN,
      ])
      await gone
      expect(done).toHaveLength(2)
      expect(due).toEqual([])
      expect(await writes.fate(ALICE, at, slow)).toEqual({ kind: 'forgotten', afterMs: clock.now })
    })

    it('is waited for only so long, and what is under way is known until it has ended', async () => {
      const { writes, written, slow, made, gone, pass, clock } = await leaving()
      pass(15_000)
      await gone
      expect(await writes.write(ALICE, cart, name(clock.now), put())).toEqual(LETTING_GO)
      const asked = writes.fate(ALICE, at, slow)
      written.resolve(WRITTEN)
      expect(await asked).toEqual({ kind: 'ended', end: WRITTEN })
      await made
      expect(await writes.fate(ALICE, at, slow)).toMatchObject({ kind: 'forgotten' })
    })

    it('goes on where it was when this process answers for it again', async () => {
      const { writes, written, slow, made, gone } = await leaving()
      writes.takeUp(ALICE.tenant)
      expect(await writes.write(ALICE, cart, name(), put())).toEqual(WRITTEN)
      written.resolve(WRITTEN)
      await Promise.all([made, gone])
      expect(await writes.fate(ALICE, at, slow)).toEqual({ kind: 'ended', end: WRITTEN })
    })
  })

  it('forgets the oldest first, never one under way, and then cannot tell of it', async () => {
    const slow = Promise.withResolvers<ContentsWritten>()
    const answers = [() => slow.promise]
    const { writes, done } = setup({
      written: () => answers.pop()?.() ?? Promise.resolve(WRITTEN),
    })
    const first = name(START + 1)
    const running = writes.write(ALICE, cart, first, put())
    const second = name(START + 2)
    await writes.write(ALICE, cart, second, put())
    for (let index = 0; index < 999; index++) await writes.fate(ALICE, at, name(START + 3 + index))
    expect(await writes.fate(ALICE, at, second)).toEqual({ kind: 'forgotten', afterMs: START + 2 })
    expect(await writes.write(ALICE, cart, second, put())).toMatchObject({
      kind: 'forgotten',
    })
    slow.resolve(WRITTEN)
    expect(await running).toEqual(WRITTEN)
    expect(await writes.fate(ALICE, at, first)).toEqual({ kind: 'ended', end: WRITTEN })
    expect(done).toHaveLength(2)
  })
})

describe('someone else', () => {
  it('without a part in the workspace learns nothing of a name, and does not spoil it', async () => {
    const { writes, done } = setup()
    const named = name()
    const denied = { kind: 'not-permitted' }
    expect(await writes.fate(STRANGER, at, named)).toEqual(denied)
    expect(await writes.sendPart(STRANGER, at, named, part(0, 'a'))).toEqual(denied)
    expect(await writes.write(STRANGER, cart, named, put())).toEqual(denied)
    expect(await writes.write(ALICE, cart, named, put())).toEqual(WRITTEN)
    expect(await writes.fate(STRANGER, at, named)).toEqual(denied)
    expect(done).toHaveLength(1)
  })

  it('taking part too is told of their own writes only', async () => {
    const { writes, done } = setup()
    const named = name()
    await writes.write(ALICE, cart, named, put())
    expect(await writes.fate(BOB, at, named)).toEqual({ kind: 'never-seen' })
    expect(await writes.fate(ALICE, at, named)).toEqual({ kind: 'ended', end: WRITTEN })
    expect(done).toHaveLength(1)
  })
})

describe('a content sent in parts', () => {
  it('is written whole once every part is here, in whatever order they came', async () => {
    const { writes, done } = setup()
    const long = name()
    expect(await writes.write(ALICE, cart, long, inParts('abc', 3))).toEqual({
      kind: 'parts-unseen',
      of: 'content',
    })
    expect(await writes.sendPart(ALICE, at, long, part(2, 'c'))).toEqual({ kind: 'held' })
    expect(await writes.write(ALICE, cart, long, inParts('abc', 3))).toEqual({
      kind: 'parts-missing',
      of: 'content',
      missing: [0, 1],
    })
    await writes.sendPart(ALICE, at, long, part(0, 'a'))
    await writes.sendPart(ALICE, at, long, part(1, 'b'))
    expect(await writes.write(ALICE, cart, long, inParts('abc', 3))).toEqual(WRITTEN)
    expect(done).toMatchObject([[{}, { kind: 'put', bytes: Buffer.from('abc'), over: 'absent' }]])
    expect(await writes.write(ALICE, cart, long, inParts('abc', 3))).toEqual(WRITTEN)
    expect(done).toHaveLength(1)
  })

  it('knows a part sent again, and refuses another in its place or one that does not match its digest', async () => {
    const { writes } = setup()
    const long = name()
    await writes.sendPart(ALICE, at, long, part(0, 'a'))
    expect(await writes.sendPart(ALICE, at, long, part(0, 'a'))).toEqual({ kind: 'held' })
    expect(await writes.sendPart(ALICE, at, long, part(0, 'b'))).toEqual({ kind: 'other-bytes' })
    const wrong = { ...part(1, 'b'), version: sha('c') }
    const refused = { kind: 'refused', reason: 'wrong-digest' }
    expect(await writes.sendPart(ALICE, at, long, wrong)).toEqual(refused)
    expect(await writes.write(ALICE, cart, long, inParts('ab', 1))).toEqual(refused)
    for (const bad of [part(-1, 'a'), part(WRITE_BOUNDS.parts, 'a'), part(1, '')])
      expect(await writes.sendPart(ALICE, at, long, bad)).toEqual({
        kind: 'refused',
        reason: 'bad-request',
      })
  })

  it('is let go when no part came for a while, and each part gives it that while again', async () => {
    const { writes, pass, due } = setup()
    const long = name(START + 50)
    await writes.sendPart(ALICE, at, long, part(0, 'a'))
    pass(599)
    await writes.sendPart(ALICE, at, long, part(1, 'b'))
    pass(599)
    expect(await writes.write(ALICE, cart, long, inParts('abc', 3))).toMatchObject({
      missing: [2],
    })
    pass(1)
    expect(await writes.write(ALICE, cart, long, inParts('abc', 3))).toEqual({
      kind: 'parts-unseen',
      of: 'content',
    })
    expect(due).toEqual([])
  })

  it('answers busy when the parts held take up all the room, and has room again once a content is used or let go', async () => {
    const { writes } = setup({ heldBytes: 2 })
    const [one, two] = [name(), name()]
    await writes.sendPart(ALICE, at, one, part(0, 'a'))
    await writes.sendPart(ALICE, at, one, part(1, 'b'))
    expect(await writes.sendPart(BOB, at, two, part(0, 'c'))).toEqual({ kind: 'busy' })
    expect(await writes.sendPart(ALICE, at, one, part(1, 'b'))).toEqual({ kind: 'held' })
    await writes.write(ALICE, cart, one, inParts('ab', 2))
    expect(await writes.sendPart(BOB, at, two, part(0, 'cc'))).toEqual({ kind: 'held' })
    await writes.fate(BOB, at, two)
    expect(await writes.sendPart(ALICE, at, name(), part(0, 'dd'))).toEqual({ kind: 'held' })
  })

  it('takes no part for a write that was made or asked about', async () => {
    const { writes } = setup()
    const [made, asked] = [name(), name()]
    await writes.write(ALICE, cart, made, put())
    await writes.fate(ALICE, at, asked)
    for (const over of [made, asked])
      expect(await writes.sendPart(ALICE, at, over, part(0, 'a'))).toEqual({ kind: 'too-late' })
  })

  it('is let go when the write was refused for its name, which is never taken again', async () => {
    const { writes } = setup({ heldBytes: 2 })
    const [old, anew] = [name(START - 1), name()]
    await writes.sendPart(ALICE, at, old, part(0, 'ab'))
    expect(await writes.write(ALICE, cart, old, inParts('ab', 1))).toMatchObject(FORGOTTEN)
    expect(await writes.sendPart(ALICE, at, anew, part(0, 'ab'))).toEqual({ kind: 'held' })
    expect(await writes.write(ALICE, cart, anew, inParts('ab', 1))).toEqual(WRITTEN)
  })

  it('is refused above what can be edited in place, whole or in parts', async () => {
    const { writes, done } = setup({ heldBytes: 2 * WRITE_BOUNDS.contentBytes })
    const refused = { kind: 'refused', reason: 'too-large' }
    const bytes = new Uint8Array(WRITE_BOUNDS.contentBytes + 1)
    const whole = { kind: 'put', content: { kind: 'whole', bytes }, over: 'absent' } as const
    expect(await writes.write(ALICE, cart, name(), whole)).toEqual(refused)
    const long = name()
    const block = 'x'.repeat(WRITE_BOUNDS.partBytes)
    for (let index = 0; index < 9; index++)
      await writes.sendPart(ALICE, at, long, part(index, block))
    expect(await writes.write(ALICE, cart, long, inParts(block.repeat(9), 9))).toEqual(refused)
    expect(done).toEqual([])
  })
})

describe('merging', () => {
  const whole = (value: string) => ({ kind: 'whole', bytes: text(value) }) as const

  it('asks the one engine, answers what it answered with the version of the outcome, and touches no file', async () => {
    const { writes, merged, done, told } = setup()
    const span = { start: 0, count: 1 }
    const changes = [{ base: span, left: span, right: span, merged: span, by: 'left' }] as const
    merged.answer = { kind: 'merged', content: text('both'), changes }
    const named = name()
    await writes.sendPart(ALICE, at, named, part(0, 'le', 'left'))
    await writes.sendPart(ALICE, at, named, part(1, 'ft', 'left'))
    const left = { kind: 'parts', count: 2, version: sha('left') } as const
    const contents = { base: whole('base'), left, right: whole('right') }
    expect(await writes.merge(ALICE, at, named, contents)).toEqual({
      kind: 'merged',
      version: sha('both'),
      bytes: 4,
      changes,
    })
    const [asked] = merged.asked as { left: Uint8Array }[]
    expect(new TextDecoder().decode(asked?.left)).toBe('left')
    expect(await writes.merge(ALICE, at, named, contents)).toEqual({
      kind: 'parts-unseen',
      of: 'left',
    })
    await writes.sendPart(ALICE, at, named, part(1, 'ft', 'left'))
    expect(await writes.merge(ALICE, at, named, contents)).toEqual({
      kind: 'parts-missing',
      of: 'left',
      missing: [0],
    })
    expect([done, told]).toEqual([[], []])
  })

  it('says that there is no engine, and does not confuse it with one that failed', async () => {
    const { writes, merged } = setup()
    const contents = { base: whole('a'), left: whole('b'), right: whole('c') }
    merged.answer = { kind: 'unsupported', reason: 'no git' }
    expect(await writes.merge(ALICE, at, name(), contents)).toEqual(merged.answer)
    merged.answer = { kind: 'unavailable', reason: 'git ended with 128' }
    expect(await writes.merge(ALICE, at, name(), contents)).toEqual({
      kind: 'unavailable',
      diagnostic: 'merge',
    })
    expect(await writes.merge(STRANGER, at, name(), contents)).toEqual({ kind: 'not-permitted' })
  })
})

it('ends only when every write under way has, and takes nothing up meanwhile', async () => {
  const written = Promise.withResolvers<ContentsWritten>()
  const { writes, due } = setup({ written: () => written.promise })
  const slow = writes.write(ALICE, cart, name(), put())
  await writes.sendPart(ALICE, at, name(), part(0, 'a'))
  let isClosed = false
  const closed = writes.close().then(() => (isClosed = true))
  const closing = { kind: 'unavailable', diagnostic: 'closing' }
  expect(await writes.write(ALICE, cart, name(), put())).toEqual(closing)
  expect(await writes.fate(ALICE, at, name())).toEqual(closing)
  expect([isClosed, due]).toEqual([false, []])
  written.resolve(WRITTEN)
  expect(await slow).toEqual(WRITTEN)
  await closed
})
