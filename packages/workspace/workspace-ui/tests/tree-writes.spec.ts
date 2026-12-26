import { expect, it } from 'vitest'
import { SaveNames } from '../src/model/save-names.ts'
import { treeWrites } from '../src/model/tree-writes.ts'
import { fakeFiles, tenant, versionOf } from './fixtures/fake-files.ts'

const at = { tenant, workspace: 'wsp_1', instance: 'wsi_1' }
const cart = { at, path: 'src/cart.ts' }

function setup() {
  const fake = fakeFiles({ 'src/cart.ts': 'a', 'taken.ts': 'b' })
  const clock = { now: 1_000 }
  const writes = treeWrites(fake.client, new SaveNames(() => clock.now), () => true)
  const seen = { kind: 'file', version: versionOf('a') } as const
  const sent = () => fake.paths('write-file').length
  return { fake, writes, seen, sent }
}

it('says what became of it: done, something in the way and where, or no directory to go into', async () => {
  const { fake, writes, seen } = setup()
  expect(await writes.change({ at, path: 'docs' }, { kind: 'make-directory' })).toEqual({
    kind: 'done',
  })
  const move = (to: string, over: typeof seen = seen) =>
    writes.change(cart, { kind: 'move', to, seen: over })
  expect(await move('taken.ts')).toEqual({ kind: 'conflict', path: 'taken.ts' })
  expect(await move('none/cart.ts')).toEqual({ kind: 'absent' })
  const other = { kind: 'file', version: versionOf('z') } as const
  expect(await move('b.ts', other as typeof seen)).toEqual({ kind: 'conflict', path: cart.path })
  expect(await move('b.ts')).toEqual({ kind: 'done' })
  expect(await writes.change({ at, path: 'b.ts' }, { kind: 'remove', seen })).toEqual({
    kind: 'done',
  })
  expect([fake.held('b.ts'), fake.held('src/cart.ts')]).toEqual([undefined, undefined])
})

it('says in words what kept it from being done', async () => {
  const { fake, writes, seen } = setup()
  const said = async (outcome: string, body: unknown = {}) => {
    fake.writing.refuse = { outcome, body }
    return writes.change(cart, { kind: 'remove', seen })
  }
  expect(await said('invalid', { reason: 'shared' })).toEqual({ kind: 'refused', reason: 'shared' })
  expect(await said('denied')).toEqual({ kind: 'denied' })
  expect(await said('limited', { what: 'disk' })).toEqual({ kind: 'unavailable', why: '磁盘满了' })
  expect(await said('not-found', { what: 'instance', reason: 'gone' })).toEqual({
    kind: 'unavailable',
    why: '这个工作区现在用不了：这个工作区已经不在了',
  })
  expect(await said('unavailable')).toEqual({ kind: 'unavailable', why: '连不上服务' })
  expect(fake.held('src/cart.ts')).toBe('a')
})

it('whose answer was lost is asked about and not sent again, whether it was done or not', async () => {
  const { fake, writes, seen, sent } = setup()
  fake.writing.lose = 'answer'
  expect(await writes.change(cart, { kind: 'move', to: 'b.ts', seen })).toEqual({ kind: 'done' })
  fake.writing.lose = 'answer'
  expect(await writes.change({ at, path: 'b.ts' }, { kind: 'move', to: 'taken.ts', seen })).toEqual(
    {
      kind: 'conflict',
      path: 'taken.ts',
    },
  )
  fake.writing.lose = 'write'
  expect(await writes.change({ at, path: 'b.ts' }, { kind: 'remove', seen })).toEqual({
    kind: 'never-seen',
  })
  expect([sent(), fake.held('b.ts')]).toEqual([3, 'a'])
  const broken = { ...fake.client, 'write-file': () => Promise.reject(new Error('cut')) }
  const cut = treeWrites(broken, new SaveNames(() => 2_000), () => true)
  expect(await cut.change({ at, path: 'b.ts' }, { kind: 'remove', seen })).toEqual({
    kind: 'never-seen',
  })
})

it('that nobody answers about stays unknown and can be asked about later; after the service forgot, it never is known', async () => {
  const { fake, writes, seen, sent } = setup()
  fake.writing.lose = 'answer'
  fake.refuse('query-write-file', () => true)
  const unknown = await writes.change(cart, { kind: 'remove', seen })
  if (unknown.kind !== 'unknown' || unknown.id === null) throw new Error(JSON.stringify(unknown))
  fake.refuse('query-write-file', () => false)
  expect(await writes.outcomeOf(at, unknown.id)).toEqual({ kind: 'done' })
  fake.writing.restart(5_000, false)
  expect(await writes.outcomeOf(at, unknown.id)).toEqual({ kind: 'unknown', id: null })
  expect(sent()).toBe(1)
})

it('whose name the service does not take goes under a later one, and so often only', async () => {
  const { fake, writes, sent } = setup()
  fake.writing.forgottenMs = 9_000
  expect(await writes.change({ at, path: 'a' }, { kind: 'make-directory' })).toEqual({
    kind: 'done',
  })
  fake.writing.nowMs = 100
  fake.writing.passesMs = -10
  expect(await writes.change({ at, path: 'b' }, { kind: 'make-directory' })).toEqual({
    kind: 'unavailable',
    why: '这台设备的时间和服务的对不上',
  })
  expect([sent(), fake.held('b')]).toEqual([5, undefined])
})
