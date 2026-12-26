import {
  CHANGE_BOUNDS,
  type ChangedFile,
  type InstanceId,
  type MadeChange,
  type RelativePath,
  type Verification,
} from '@omne-harness/workspace-contract'
import { createFileChanges } from '@omne-harness/workspace'
import { createMemoryStore, fakeAccess, fakeWorkspaceId } from '@omne-harness/workspace/testing'
import { tenantCodec, workspaceCodec } from '@omne-harness/legal-identity'
import { describe, expect, it, vi } from 'vitest'

const [ALICE, BOB, STRANGER] = [fakeAccess(1), fakeAccess(2), fakeAccess(3)]
const INSTANCE = 'wsi_00000000000000000000000001' as InstanceId
const AT = { workspace: fakeWorkspaceId(1), instance: INSTANCE }
const DENIED: Verification = { kind: 'not-permitted' }
const text = (parsed: { ok: true; value: string } | { ok: false }) => {
  if (!parsed.ok) throw new Error('fixture')
  return parsed.value
}

const removed = (path: string): ChangedFile => ({
  kind: 'removed',
  path: path as RelativePath,
  before: null,
})
const made = (id: string, files: readonly ChangedFile[] = [removed(`${id}.ts`)]): MadeChange => ({
  id,
  atMs: 1_000,
  by: { reference: `session:${id}`, name: 'agent' },
  files,
})

async function setup() {
  const store = createMemoryStore()
  await store.register({
    tenant: text(tenantCodec.encode(ALICE.tenant)),
    operation: 'r',
    digest: 'd',
    workspace: text(workspaceCodec.encode(AT.workspace)),
    instance: INSTANCE,
    type: 'plain' as never,
    node: 'n',
    occupancy: '/a',
    address: '/a',
    material: {},
  })
  const clock = { now: 1_000 }
  const heard: string[] = []
  const found: string[] = []
  const due: { atMs: number; run: () => void }[] = []
  const pass = async (ms: number) => {
    clock.now += ms
    for (const timer of due.filter(({ atMs }) => atMs <= clock.now)) {
      due.splice(due.indexOf(timer), 1)
      timer.run()
    }
    await new Promise(resolve => setImmediate(resolve))
  }
  const keepMs = async (tenant: typeof ALICE.tenant): Promise<number> =>
    tenant === BOB.tenant ? 10 : 100
  const processOf = (heard: string[], kept: typeof store = store, keeping = keepMs) =>
    createFileChanges<string>({
      store: kept,
      instances: {
        verify: async access =>
          access.principal === STRANGER.principal
            ? DENIED
            : ({ kind: 'attachable', directory: '/a' } as Verification),
      },
      contents: {
        stat: async () => ({ kind: 'absent' }),
        read: async () => ({ kind: 'absent' }),
      },
      news: { recorded: instance => void heard.push(instance) },
      now: () => clock.now,
      keepMs: keeping,
      after(ms, run) {
        const timer = { atMs: clock.now + ms, run }
        due.push(timer)
        return () => void due.splice(0, due.length, ...due.filter(each => each !== timer))
      },
      diagnose: each => void found.push(each),
    })
  const changes = processOf(heard)
  return { store, clock, heard, found, due, pass, changes, processOf, another: processOf([]) }
}

it('tells what was changed since a position, by name only to the tenant it was done for', async () => {
  const { changes, heard } = await setup()
  expect(await changes.since(ALICE, AT, null)).toEqual({
    kind: 'read',
    changes: [],
    position: 0,
    isAll: true,
    isWhole: true,
  })
  expect(await changes.record(ALICE.tenant, AT, made('a'))).toEqual({
    kind: 'recorded',
    position: 1,
  })
  expect(await changes.record(BOB.tenant, AT, made('b'))).toEqual({ kind: 'recorded', position: 2 })
  expect(heard).toEqual([INSTANCE, INSTANCE])
  const own = { kind: 'named', reference: 'session:a', name: 'agent' }
  const seen = await changes.since(ALICE, AT, 0)
  expect(seen).toMatchObject({
    position: 2,
    changes: [
      { id: 'a', atMs: 1_000, by: own, files: [removed('a.ts')] },
      { id: 'b', by: { kind: 'another-participant' } },
    ],
  })
  expect(JSON.stringify(seen)).not.toContain('session:b')
  expect(await changes.since(ALICE, AT, null)).toMatchObject({ changes: [], position: 2 })
  expect(await changes.since(ALICE, AT, 2)).toMatchObject({ changes: [], position: 2 })
})

it('records whole milliseconds, whatever the clock tells', async () => {
  const { changes, clock, store } = await setup()
  clock.now += 0.4
  await changes.record(ALICE.tenant, AT, { ...made('a'), atMs: 1_000.7 })
  const read = await store.changes({ instance: INSTANCE, after: 0, limit: 9, atMs: 1_000 })
  if (read.kind !== 'read') throw new Error(read.kind)
  const [kept] = read.value.changes
  expect(kept?.atMs).toBe(1_000)
  expect(Number.isInteger(kept?.expiresAtMs)).toBe(true)
})

it('goes on from the last one told when there are more than fit', async () => {
  const { changes } = await setup()
  for (const id of ['a', 'b', 'c']) await changes.record(ALICE.tenant, AT, made(id))
  const first = await changes.since(ALICE, AT, 0, 2)
  expect(first).toMatchObject({ position: 2, isAll: false })
  expect(await changes.since(ALICE, AT, 2, 2)).toMatchObject({
    changes: [{ id: 'c' }],
    position: 3,
    isAll: true,
  })
})

it('finds a change by its id, with what was put aside for it, for whom it was made and as long as it is kept', async () => {
  const { changes, clock, store } = await setup()
  const aside = { overwritten: 'kept-1', leftover: 'left-1' }
  await changes.record(ALICE.tenant, AT, { ...made('a'), aside })
  await changes.record(ALICE.tenant, AT, made('b'))
  const found = { kind: 'found', files: [removed('a.ts')], ...aside }
  expect(await changes.madeAs(ALICE, AT, 'a')).toEqual(found)
  expect(await changes.madeAs(ALICE, AT, 'b')).toMatchObject({
    overwritten: null,
    leftover: null,
  })
  const none = { kind: 'not-recorded' }
  expect(await changes.madeAs(BOB, AT, 'a')).toEqual(none)
  expect(await changes.madeAs(ALICE, { ...AT, instance: `${INSTANCE}2` as never }, 'a')).toEqual(
    none,
  )
  expect(await changes.madeAs(STRANGER, AT, 'a')).toEqual(DENIED)
  clock.now += 100
  expect(await changes.madeAs(ALICE, AT, 'a')).toEqual(none)
  store.fail('unreadable')
  expect(await changes.madeAs(ALICE, AT, 'b')).toMatchObject({ kind: 'unavailable' })
})

it('tells nothing to one without a part in the workspace', async () => {
  const { changes } = await setup()
  await changes.record(ALICE.tenant, AT, made('a'))
  expect(await changes.since(STRANGER, AT, 0)).toEqual(DENIED)
})

it('keeps a change as long as the tenant wants that made it, and says when some are gone', async () => {
  const { changes, clock } = await setup()
  await changes.record(ALICE.tenant, AT, made('a'))
  await changes.record(BOB.tenant, AT, made('b'))
  await changes.record(ALICE.tenant, AT, made('c'))
  clock.now += 10
  const seen = await changes.since(ALICE, AT, 0)
  expect(seen).toMatchObject({ changes: [{ id: 'a' }, { id: 'c' }], isWhole: false })
  expect(await changes.since(ALICE, AT, 2)).toMatchObject({ isWhole: true })
  clock.now += 90
  expect(await changes.since(ALICE, AT, 2)).toMatchObject({
    changes: [],
    position: 3,
    isWhole: false,
  })
})

it('says why a change was not recorded, and then tells nobody of it', async () => {
  const { changes, store, heard } = await setup()
  const other = { ...AT, instance: 'wsi_00000000000000000000000009' as InstanceId }
  expect(await changes.record(ALICE.tenant, other, made('a'))).toEqual({
    kind: 'refused',
    reason: 'no-instance',
  })
  for (const change of [made(''), made('a', [])])
    expect(await changes.record(ALICE.tenant, AT, change)).toEqual({
      kind: 'refused',
      reason: 'bad-request',
    })
  store.fail('lost')
  expect(await changes.record(ALICE.tenant, AT, made('a'))).toMatchObject({ kind: 'unavailable' })
  expect(heard).toEqual([])
  store.fail('unreadable')
  expect(await changes.since(ALICE, AT, 0)).toMatchObject({ kind: 'unavailable' })
})

describe('one of more files than a record holds', () => {
  const files = Array.from({ length: 2 * CHANGE_BOUNDS.files + 1 }, (_, at) => removed(`${at}`))
  const many = { ...made('a', files), aside: { overwritten: 'kept-1', leftover: null } }

  it('is recorded as several, each with its own id, and told again as the same ones', async () => {
    const { changes } = await setup()
    expect(await changes.record(ALICE.tenant, AT, many)).toEqual({ kind: 'recorded', position: 3 })
    expect(await changes.record(ALICE.tenant, AT, many)).toEqual({ kind: 'recorded', position: 3 })
    const seen = await changes.since(ALICE, AT, 0)
    if (seen.kind !== 'read') throw new Error(seen.kind)
    expect(seen).toMatchObject({ position: 3, isWhole: true })
    expect(seen.changes.flatMap(change => change.files)).toEqual(files)
    expect(new Set(seen.changes.map(({ id }) => id)).size).toBe(3)
    expect(seen.changes[0]).toMatchObject({ id: 'a', by: { reference: 'session:a' } })
    expect(await changes.madeAs(ALICE, AT, 'a')).toMatchObject({ overwritten: 'kept-1' })
  })

  it('of which some could not be recorded, is recorded whole when it is told again', async () => {
    const { store, processOf } = await setup()
    let left = 1
    const changes = processOf([], {
      ...store,
      recordChange: async command =>
        left-- !== 0 ? store.recordChange(command) : { kind: 'rolled-back' },
    })
    expect(await changes.record(ALICE.tenant, AT, many)).toMatchObject({ kind: 'unavailable' })
    expect(await changes.record(ALICE.tenant, AT, many)).toEqual({ kind: 'recorded', position: 3 })
    expect(await changes.since(BOB, AT, 0)).toMatchObject({
      changes: { length: 3 },
      isWhole: true,
    })
  })
})

it('one that could not be recorded leaves nothing: whoever made it tells it again, or that it is missing', async () => {
  const { changes, store, due } = await setup()
  store.fail('rolled-back')
  expect(await changes.record(ALICE.tenant, AT, made('a'))).toMatchObject({ kind: 'unavailable' })
  store.fail('none')
  expect(await changes.since(ALICE, AT, 0)).toMatchObject({ position: 0, isWhole: true })
  expect(due).toEqual([])
  expect(await changes.record(ALICE.tenant, AT, made('a'))).toEqual({
    kind: 'recorded',
    position: 1,
  })
})

it('one cannot be recorded while it cannot be read how long it is to be kept, and that leaves nothing either', async () => {
  const { processOf, changes, due } = await setup()
  const other = processOf([], undefined, () => Promise.reject(new Error('down')))
  expect(await other.record(ALICE.tenant, AT, made('a'))).toMatchObject({ kind: 'unavailable' })
  expect(await changes.since(ALICE, AT, 0)).toMatchObject({ position: 0, isWhole: true })
  expect(due).toEqual([])
})

it('one keeps the time it was made at, however late it is told, and is kept from then on it was told', async () => {
  const { changes, clock } = await setup()
  clock.now = 5_000
  await changes.record(ALICE.tenant, AT, { ...made('late'), atMs: 1_200 })
  clock.now += 99
  expect(await changes.since(ALICE, AT, 0)).toMatchObject({
    changes: [{ id: 'late', atMs: 1_200 }],
  })
})

describe('of an instance that is no longer in use', () => {
  const NEXT = 'wsi_00000000000000000000000002' as InstanceId
  const there = { ...AT, instance: NEXT }
  const swapped = async () => {
    const world = await setup()
    const [tenant, workspace] = [
      text(tenantCodec.encode(ALICE.tenant)),
      text(workspaceCodec.encode(AT.workspace)),
    ]
    const given = { tenant, workspace, digest: 'd' }
    await world.store.dissociate({ ...given, operation: 'x', instance: INSTANCE })
    const place = { node: 'n', occupancy: '/a', address: '/a', material: {} }
    await world.store.associate({ ...given, ...place, operation: 'y', instance: NEXT, revision: 2 })
    return world
  }

  it('a change is recorded under it, and the one in use at the same place says that one is missing', async () => {
    const { changes, heard } = await swapped()
    for (let told = 0; told < 2; told += 1)
      expect(await changes.record(ALICE.tenant, AT, made('a'))).toEqual({
        kind: 'recorded',
        position: 1,
      })
    expect(await changes.since(ALICE, AT, 0)).toMatchObject({ changes: [{ id: 'a' }] })
    expect(await changes.since(ALICE, there, 0)).toMatchObject({
      changes: [],
      position: 1,
      isWhole: false,
    })
    expect(new Set(heard)).toEqual(new Set([INSTANCE, NEXT]))
  })

  it('one that is missing is missing in both', async () => {
    const { changes } = await swapped()
    expect(await changes.missed(ALICE.tenant, AT, 'try-on')).toBe(true)
    for (const at of [AT, there])
      expect(await changes.since(ALICE, at, 0)).toMatchObject({ position: 1, isWhole: false })
  })
})

it('one that no record will tell of is missing for whoever reads on, once the store can be reached again', async () => {
  const { changes, store, heard } = await setup()
  await changes.record(ALICE.tenant, AT, made('a'))
  store.fail('rolled-back')
  expect(await changes.missed(ALICE.tenant, AT, 'try-on')).toBe(false)
  expect(await changes.since(ALICE, AT, 1)).toMatchObject({ changes: [], isWhole: false })
  store.fail('none')
  heard.length = 0
  expect(await changes.since(BOB, AT, 1)).toMatchObject({ position: 2, isWhole: false })
  expect(heard).toEqual([INSTANCE])
  expect(await changes.since(ALICE, AT, 2)).toMatchObject({ isWhole: true })
  expect(await changes.missed(ALICE.tenant, AT, 'try-on')).toBe(true)
  expect(await changes.since(ALICE, AT, 2)).toMatchObject({ position: 3, isWhole: false })
})

it('one that is told again owes nothing here while it cannot be noted', async () => {
  const { changes, store, due } = await setup()
  store.fail('rolled-back')
  expect(await changes.missed(ALICE.tenant, AT, 'told-again')).toBe(false)
  store.fail('none')
  expect(due).toEqual([])
  expect(await changes.since(ALICE, AT, 0)).toMatchObject({ position: 0, isWhole: true })
  expect(await changes.missed(ALICE.tenant, AT, 'told-again')).toBe(true)
  expect(await changes.since(ALICE, AT, 0)).toMatchObject({ position: 1, isWhole: false })
})

it('one that is missing and could not be noted is noted with the next that is recorded', async () => {
  const { changes, store } = await setup()
  store.fail('rolled-back')
  await changes.missed(ALICE.tenant, AT, 'try-on')
  store.fail('none')
  await changes.record(ALICE.tenant, AT, made('b'))
  const seen = await changes.since(ALICE, AT, 0)
  expect(seen).toMatchObject({ changes: [{ id: 'b' }], position: 1, isAll: false, isWhole: false })
  expect(await changes.since(ALICE, AT, 1)).toMatchObject({ position: 2, isWhole: false })
})

it('one being recorded as the process stops is waited for', async () => {
  const { store, processOf, another } = await setup()
  const held = Promise.withResolvers<void>()
  const changes = processOf([], {
    ...store,
    recordChange: async command => (await held.promise, store.recordChange(command)),
  })
  const recording = changes.record(ALICE.tenant, AT, made('a'))
  let isClosed = false
  const closing = changes.close().then(() => void (isClosed = true))
  await new Promise(resolve => setImmediate(resolve))
  expect(isClosed).toBe(false)
  held.resolve()
  await Promise.all([recording, closing])
  expect(await another.since(BOB, AT, 0)).toMatchObject({ position: 1, isWhole: true })
})

describe('one that could not even be noted', () => {
  const owing = async () => {
    const world = await setup()
    await world.changes.record(ALICE.tenant, AT, made('a'))
    world.store.fail('rolled-back')
    await world.changes.missed(ALICE.tenant, AT, 'try-on')
    world.heard.length = 0
    return world
  }
  const others = { position: 1, isAll: true, isWhole: true }

  it('is noted by the process that made it, though nobody asks it for anything, and told of there', async () => {
    const { store, pass, heard, due, another, changes } = await owing()
    store.fail('none')
    expect(await another.since(BOB, AT, 1)).toMatchObject(others)
    await pass(1_000)
    expect(await another.since(BOB, AT, 1)).toMatchObject({ position: 2, isWhole: false })
    expect([heard, due]).toEqual([[INSTANCE], []])
    expect(await changes.since(ALICE, AT, 2)).toMatchObject({ position: 2, isWhole: true })
  })

  it('is tried again later and later, and once a minute in the end', async () => {
    const { store, pass, due, clock, another } = await owing()
    const waits: number[] = []
    for (let round = 0; round < 9; round += 1) {
      expect(due).toHaveLength(1)
      const wait = due[0]!.atMs - clock.now
      waits.push(wait)
      await pass(wait)
    }
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000])
    store.fail('none')
    await pass(60_000)
    expect(await another.since(BOB, AT, 1)).toMatchObject({ position: 2, isWhole: false })
    store.fail('rolled-back')
    await another.missed(ALICE.tenant, AT, 'try-on')
    expect(due.map(({ atMs }) => atMs - clock.now)).toEqual([1_000])
  })

  it('is still owed when one noted before it came through and it did not', async () => {
    const { store, due, processOf } = await setup()
    const answers = Array.from({ length: 2 }, () =>
      Promise.withResolvers<Awaited<ReturnType<typeof store.noteUnrecorded>>>(),
    )
    const waiting = answers.map(({ promise }) => promise)
    const changes = processOf([], { ...store, noteUnrecorded: () => waiting.shift()! })
    const first = changes.missed(ALICE.tenant, AT, 'try-on')
    await vi.waitFor(() => expect(waiting).toHaveLength(1))
    const both = [first, changes.missed(ALICE.tenant, AT, 'try-on')]
    answers[0]!.resolve({
      kind: 'committed',
      value: { kind: 'recorded', position: 1, beside: null },
    })
    answers[1]!.resolve({ kind: 'rolled-back' })
    await Promise.all(both)
    expect(due).toHaveLength(1)
  })

  it('is noted at once when asked, before anything under way has ended', async () => {
    const { store, changes, another, due } = await owing()
    store.fail('none')
    await changes.noteOwed()
    expect(await another.since(BOB, AT, 1)).toMatchObject({ position: 2, isWhole: false })
    expect(due).toEqual([])
  })

  it('is tried once more when the process stops, and what is left is said; nothing goes on after that', async () => {
    const world = await owing()
    await world.changes.close()
    expect([world.due, world.found]).toEqual([[], [expect.stringContaining(INSTANCE)]])
    const other = await owing()
    other.store.fail('none')
    await other.changes.close()
    expect([other.due, other.found]).toEqual([[], []])
    expect(await other.another.since(BOB, AT, 1)).toMatchObject({ position: 2, isWhole: false })
    other.store.fail('rolled-back')
    await other.changes.missed(ALICE.tenant, AT, 'try-on')
    expect([other.due, other.found.length]).toEqual([[], 1])
  })
})

it('drops the lines before the places, and the places before the files, of a change too large to keep', async () => {
  const { changes } = await setup()
  const span = { start: 0, count: 1 }
  const written = (places: number, line: string): ChangedFile => ({
    kind: 'written',
    path: 'a.ts' as RelativePath,
    before: null,
    after: null,
    lines: {
      places: Array.from({ length: places }, () => ({
        before: span,
        after: span,
        text: { removed: [], added: [line] },
      })),
      more: 0,
    },
  })
  const files = (count: number, file: ChangedFile) => Array.from({ length: count }, () => file)
  await changes.record(ALICE.tenant, AT, made('a', files(30, written(20, 'x'.repeat(400)))))
  await changes.record(ALICE.tenant, AT, made('b', files(900, written(20, 'x'.repeat(400)))))
  const seen = await changes.since(ALICE, AT, 0)
  if (seen.kind !== 'read') throw new Error(seen.kind)
  const [first, last] = seen.changes.map(({ files: [file] }) => file)
  expect(first).toMatchObject({ lines: { places: { length: 20, 0: { text: null } } } })
  expect(last).toMatchObject({ lines: null })
  expect(seen.changes[1]?.files).toHaveLength(900)
})
