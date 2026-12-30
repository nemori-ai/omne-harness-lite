import { readTenantText } from '@omne-harness/public-contract'
import fc from 'fast-check'
import { expect, it } from 'vitest'
import { FreshMarks } from '../src/model/fresh-marks.ts'
import { FRESH_KEPT } from '../src/model/fresh-files.ts'
import { fakeFiles, tenant, type RecordedFile } from './fixtures/fake-files.ts'

const SHOP = { tenant, workspace: 'wsp_1', instance: 'wsi_1' }
const written = (path: string, version?: string): RecordedFile => ({
  kind: 'written',
  path,
  ...(version !== undefined && { version }),
})
const moved = (from: string, path: string): RecordedFile => ({ kind: 'moved', from, path })
const removed = (path: string): RecordedFile => ({ kind: 'removed', path })

function deviceStore() {
  const kept = new Map<string, string>()
  const store = () => ({
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  })
  return { kept, store }
}

function setup(store?: ConstructorParameters<typeof FreshMarks>[1]) {
  const fake = fakeFiles({})
  const marks = new FreshMarks(fake.client, store)
  const now = async (at = SHOP, of = marks) => {
    await of.readOn(at)
    return [...of.of(at).keys()].toSorted()
  }
  return { fake, marks, now }
}

it.each([
  ['agent', written('a'), ['a', 'dir/b']],
  ['agent', written('new'), ['dir/b', 'new']],
  ['agent', removed('dir'), []],
  ['agent', removed('dir/b'), []],
  ['agent', moved('dir', 'lib'), ['lib', 'lib/b']],
  ['agent', moved('dir/b', 'c'), ['c']],
  ['agent', moved('a', 'c'), ['c', 'dir/b']],
  ['another-participant', written('a'), ['a', 'dir/b']],
  ['another-participant', moved('dir/b', 'c'), ['c']],
  ['person', written('a'), ['dir/b']],
  ['person', written('dir/b'), ['dir/b']],
  ['person', removed('dir/b'), []],
  ['person', moved('a', 'c'), ['dir/b']],
  ['person', moved('dir', 'lib'), ['lib/b']],
] as const)('%s did %j, and dir/b was fresh: now %j is', async (who, what, fresh) => {
  const { fake, now } = setup()
  fake.record('agent', written('dir/b'))
  await now()
  fake.record(who, what)
  expect(await now()).toEqual(fresh)
})

it('looked at, a file is not fresh until it is changed again; one that begins with its name still is', async () => {
  const { fake, marks, now } = setup()
  fake.record('agent', written('a'), written('ab'), written('a/b'))
  await now()
  await marks.look({ at: SHOP, path: 'a' })
  expect(await now()).toEqual(['a/b', 'ab'])
  fake.record('agent', written('a'))
  expect(await now()).toEqual(['a', 'a/b', 'ab'])
})

it('what the person saved over here is looked at: what was changed after that, or saved elsewhere, is not', async () => {
  const { fake, marks, now } = setup()
  const a = { at: SHOP, path: 'a' }
  fake.record('agent', written('a', 'v1'), written('b', 'v1'), written('d/a', 'v2'))
  await now()
  fake.record('person', written('a', 'v2'))
  expect(await now()).toEqual(['a', 'b', 'd/a'])
  await marks.saved(a, 'v2')
  expect(await now()).toEqual(['b', 'd/a'])
  fake.record('agent', written('a', 'v3'))
  fake.record('person', written('a', 'v4'))
  fake.record('agent', written('a', 'v5'))
  await marks.saved(a, 'v4')
  expect(await now()).toEqual(['a', 'b', 'd/a'])
  fake.record('person', moved('a', 'c'))
  fake.record('person', written('c', 'v6'))
  await marks.saved({ at: SHOP, path: 'c' }, 'v6')
  expect(await now()).toEqual(['b', 'd/a'])
})

it('is new until it was drawn once; one kept on the device was, and a later change is another', async () => {
  const { store } = deviceStore()
  const { fake, marks, now } = setup(store)
  const a = { at: SHOP, path: 'a' }
  fake.record('agent', written('a'))
  await now()
  expect([marks.isNew(a, 1), new FreshMarks(fake.client, store).isNew(a, 1)]).toEqual([true, false])
  marks.drawn(a, 1)
  expect(marks.isNew(a, 1)).toBe(false)
  fake.record('agent', written('b'), written('a'))
  await now()
  expect([marks.isNew(a, 1), marks.isNew(a, 2)]).toEqual([false, true])
})

it('a change that was made and not heard of when a person looks is looked at too', async () => {
  const { fake, marks, now } = setup()
  for (const path of ['x', 'y', 'z', 'a']) fake.record('agent', written(path))
  await marks.look({ at: SHOP, path: 'a' })
  expect(await now()).toEqual(['x', 'y', 'z'])
})

it('looked at while the record is being read, a file does not come back with it', async () => {
  const { fake, marks, now } = setup()
  fake.record('agent', written('a'), written('b'))
  await now()
  for (const path of ['x', 'y', 'z']) fake.record('agent', written(path))
  const reading = marks.readOn(SHOP)
  marks.seen({ at: SHOP, path: 'a' })
  await reading
  expect(await now()).toEqual(['b', 'x', 'y', 'z'])
})

it('what could not be read leaves what is known, and is read on from there the next time', async () => {
  const { fake, now } = setup()
  for (const path of ['a', 'b', 'c', 'd', 'e']) fake.record('agent', written(path))
  fake.refuse('read-changes', body => Number(body['after']) >= 2)
  expect(await now()).toEqual(['a', 'b'])
  fake.offline(true)
  expect(await now()).toEqual(['a', 'b'])
  fake.offline(false)
  fake.refuse('read-changes', () => false)
  fake.asked.length = 0
  expect(await now()).toEqual(['a', 'b', 'c', 'd', 'e'])
  expect(fake.asked.map(({ body }) => body['after'])).toEqual([2, 4])
})

it('opened anew, what was not looked at is still fresh and what was is not; to another who signs in all is', async () => {
  const { kept, store } = deviceStore()
  const { fake, marks, now } = setup(store)
  fake.record('agent', written('a'), written('b'))
  await now()
  await marks.look({ at: SHOP, path: 'a' })
  const again = new FreshMarks(fake.client, store)
  expect([...again.of(SHOP).keys()]).toEqual(['b'])
  fake.asked.length = 0
  expect(await now(SHOP, again)).toEqual(['b'])
  expect(fake.asked).toHaveLength(1)
  const other = readTenantText(
    '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000002"}',
  )!
  expect(await now({ ...SHOP, tenant: other }, again)).toEqual(['a', 'b'])
  expect(await now(SHOP, again)).toEqual(['b'])
  const [key] = [...kept.keys()]
  for (const broken of ['not json', '{}', '[7,["x"],["y",-0.5,[]],["z",1,{}]]']) {
    kept.set(key!, broken)
    expect([...new FreshMarks(fake.client, store).of(SHOP).keys()]).toEqual([])
  }
})

it('knows that a stretch has no record until the person puts that away, also once opened anew', async () => {
  const { store } = deviceStore()
  const { fake, marks, now } = setup(store)
  fake.record('agent', written('a'))
  await now()
  expect(marks.hasGap(SHOP)).toBe(false)
  let told = 0
  marks.told.subscribe(() => void (told += 1))
  fake.miss()
  for (const path of ['b', 'c', 'd']) fake.record('agent', written(path))
  expect(await now()).toEqual(['a', 'b', 'c', 'd'])
  expect([marks.hasGap(SHOP), told]).toEqual([true, 1])
  const again = new FreshMarks(fake.client, store)
  expect([again.hasGap(SHOP), again.hasGap({ ...SHOP, instance: 'wsi_2' })]).toEqual([true, false])
  again.putGapAway(SHOP)
  await again.readOn(SHOP)
  expect(again.hasGap(SHOP)).toBe(false)
  expect(new FreshMarks(fake.client, store).hasGap(SHOP)).toBe(false)
  fake.miss()
  await again.readOn(SHOP)
  expect(again.hasGap(SHOP)).toBe(true)
})

it('a device that takes nothing: it is known as long as the page stands', async () => {
  const { fake, marks, now } = setup(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  fake.record('agent', written('a'), written('b'))
  await now()
  await marks.look({ at: SHOP, path: 'a' })
  expect(await now()).toEqual(['b'])
})

it('keeps the files changed last, and the instances read last as far as there is room', async () => {
  const { kept, store } = deviceStore()
  const { fake, now } = setup(store)
  const many = Array.from({ length: FRESH_KEPT }, (_, at) => written(`f${String(at)}`))
  fake.record('agent', written('first'))
  fake.record('agent', ...many)
  expect(await now()).toHaveLength(FRESH_KEPT)
  expect(await now()).not.toContain('first')
  fake.record('agent', written('last'))
  expect(await now()).toContain('last')
  for (let at = 0; at < 60; at += 1) await now({ ...SHOP, instance: `wsi_${String(at)}` })
  const text = [...kept.values()][0]!
  expect(text.length).toBeLessThan(600_000)
  const again = new FreshMarks(fake.client, store)
  expect(again.of({ ...SHOP, instance: 'wsi_59' }).size).toBe(FRESH_KEPT)
  expect(again.of({ ...SHOP, instance: 'wsi_0' }).size).toBe(0)
})

it('is marked until it is looked at, in whatever order others change it, it is looked at, and the record is read or fails', async () => {
  const PATHS = ['a', 'b'] as const
  const which = fc.constantFrom(...PATHS)
  const act = fc.oneof(
    fc.record({ kind: fc.constant('changed' as const), path: which }),
    fc.record({ kind: fc.constant('looked' as const), path: which }),
    fc.record({ kind: fc.constant('heard' as const) }),
    fc.record({ kind: fc.constant('answered' as const), isWell: fc.boolean() }),
  )
  await fc.assert(
    fc.asyncProperty(fc.array(act, { maxLength: 24 }), async acts => {
      const { fake } = setup()
      const waiting: ((isWell: boolean) => void)[] = []
      const marks = new FreshMarks({
        'read-changes': async asked => {
          const isWell = await new Promise<boolean>(resolve => waiting.push(resolve))
          if (!isWell) throw new Error('away')
          return fake.client['read-changes'](asked)
        },
      })
      const doing: Promise<void>[] = []
      const changedSince = new Map<string, boolean>()
      const looks = new Map<string, number>()
      const turn = () => new Promise(resolve => setTimeout(resolve))
      for (const each of acts) {
        if (each.kind === 'changed') {
          fake.record('agent', written(each.path))
          // One that comes while it is still being looked at may go either way.
          if ((looks.get(each.path) ?? 0) > 0) changedSince.delete(each.path)
          else changedSince.set(each.path, true)
        } else if (each.kind === 'looked') {
          looks.set(each.path, (looks.get(each.path) ?? 0) + 1)
          changedSince.set(each.path, false)
          const done = marks.look({ at: SHOP, path: each.path }).then(() => {
            looks.set(each.path, (looks.get(each.path) ?? 0) - 1)
          })
          doing.push(done)
        } else if (each.kind === 'heard') doing.push(marks.readOn(SHOP))
        else {
          // What is looked at while the record cannot be read is marked again rather than missed.
          if (!each.isWell && waiting.length > 0)
            for (const path of PATHS) if ((looks.get(path) ?? 0) > 0) changedSince.delete(path)
          waiting.shift()?.(each.isWell)
        }
        await turn()
      }
      doing.push(marks.readOn(SHOP))
      while (waiting.length > 0) {
        waiting.shift()?.(true)
        await turn()
      }
      await Promise.all(doing)
      const fresh = marks.of(SHOP)
      for (const [path, isChanged] of changedSince)
        expect([path, fresh.has(path)]).toEqual([path, isChanged])
    }),
    { numRuns: 300 },
  )
})
