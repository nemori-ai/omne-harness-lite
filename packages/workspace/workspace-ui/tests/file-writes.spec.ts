import { formatInstant } from '@omne-harness/ui-kit'
import { expect, it } from 'vitest'
import { PART_BYTES } from '../src/model/file-parts.ts'
import { fileWrites } from '../src/model/file-writes.ts'
import { SaveNames } from '../src/model/save-names.ts'
import { WHOLE_BYTES } from '../src/model/sent-parts.ts'
import { fakeFiles, tenant, versionOf } from './fixtures/fake-files.ts'

const at = { tenant, workspace: 'wsp_1', instance: 'wsi_1' }
const cart = { at, path: 'src/cart.ts' }

function setup(content = 'a\nb\n') {
  const fake = fakeFiles({ 'src/cart.ts': content })
  const clock = { now: 1_000 }
  const names = new SaveNames(() => clock.now)
  const writes = fileWrites(fake.client, names)
  return { fake, clock, names, writes, over: versionOf(content) }
}

it('a content is written over the version it was made from, and over no other', async () => {
  const { fake, names, writes, over } = setup()
  const mine = { kind: 'written', version: versionOf('mine'), overwritten: null, leftover: null }
  expect(await writes.put(cart, names.next(), 'mine', over)).toEqual(mine)
  expect(fake.held('src/cart.ts')).toBe('mine')
  const met = { kind: 'conflict', version: versionOf('mine'), overwritten: null }
  expect(await writes.put(cart, names.next(), 'again', over)).toEqual(met)
  expect(await writes.put(cart, names.next(), 'new', null)).toEqual(met)
  expect(fake.held('src/cart.ts')).toBe('mine')
})

it('a long content goes in parts, and those that did not come through are sent again', async () => {
  const { fake, names, writes, over } = setup()
  const long = 'x'.repeat(WHOLE_BYTES + 1)
  fake.writing.dropParts = 1
  expect(await writes.put(cart, names.next(), long, over)).toMatchObject({ kind: 'written' })
  expect(fake.held('src/cart.ts') === long).toBe(true)
  const sent = fake.asked.filter(({ operation }) => operation === 'send-file-part')
  expect(sent.map(({ body }) => body['index'])).toEqual([0, 1, 0])
  expect((sent[0]!.body['bytes'] as Uint8Array).byteLength).toBe(PART_BYTES)
  fake.writing.dropParts = 99
  const reason = '没有交全，再存一次'
  expect(await writes.put(cart, names.next(), `${long}y`, versionOf(long))).toEqual({
    kind: 'unavailable',
    reason,
  })
})

it('says in words what kept a write from being made, and never that when nobody knows', async () => {
  const { fake, names, writes, over } = setup()
  const said = async (outcome: string, body: unknown = {}) => {
    fake.writing.refuse = { outcome, body }
    const written = await writes.put(cart, names.next(), 'mine', over)
    return 'reason' in written ? [written.kind, written.reason] : written.kind
  }
  expect(await said('limited', { what: 'disk' })).toEqual(['refused', '磁盘满了'])
  const freesAtMs = new Date(2027, 0, 8, 15, 30).getTime()
  expect(await said('limited', { what: 'overwritten', freesAtMs })).toEqual([
    'refused',
    `服务用来留住被盖掉内容的地方满了，留不住就不写。最早 ${formatInstant(new Date(freesAtMs).toISOString())} 空出一些`,
  ])
  expect(await said('limited', { what: 'too-large-to-keep', mostBytes: 3 << 20 })).toEqual([
    'refused',
    '文件太大，被盖掉时留不住：能改的最大 3 MB',
  ])
  expect(await said('invalid', { reason: 'shared' })).toEqual([
    'refused',
    '它还有别的名字（硬链接），存了会断开那个名字',
  ])
  expect(await said('invalid', { reason: 'never heard of' })).toEqual(['refused', '服务没有收下'])
  expect(await said('denied')).toBe('denied')
  expect(await said('not-found', { what: 'path' })).toBe('absent')
  expect(await said('not-found', { what: 'instance', reason: 'gone' })).toEqual([
    'unavailable',
    '这个工作区现在用不了：这个工作区已经不在了',
  ])
  expect(await said('basis-unavailable')).toEqual(['unavailable', '工作区暂时读不到'])
  expect(await said('unavailable')).toEqual(['unavailable', '连不上服务'])
  for (const outcome of ['uncertain', 'unknown']) expect(await said(outcome)).toBe('unknown')
  fake.writing.refuse = { outcome: 'not-committed', body: { why: 'asked-before' } }
  expect(await writes.put(cart, names.next(), 'mine', over)).toEqual({ kind: 'unknown' })
  expect(fake.held('src/cart.ts')).toBe('a\nb\n')
})

it('what became of a write is asked by its name, and one that did not come is not taken in later', async () => {
  const { fake, names, writes, over } = setup()
  fake.writing.lose = 'answer'
  const made = names.next()
  expect(await writes.put(cart, made, 'mine', over)).toEqual({ kind: 'unknown' })
  expect(await writes.fate(at, made)).toMatchObject({ kind: 'written', version: versionOf('mine') })
  fake.writing.lose = 'write'
  const lost = names.next()
  expect(await writes.put(cart, lost, 'more', versionOf('mine'))).toEqual({ kind: 'unknown' })
  expect(await writes.fate(at, lost)).toEqual({ kind: 'never-seen' })
  expect(await writes.put(cart, lost, 'more', versionOf('mine'))).toEqual({ kind: 'unknown' })
  expect(fake.held('src/cart.ts')).toBe('mine')
  fake.offline(true)
  expect(await writes.fate(at, lost)).toEqual({ kind: 'no-word' })
})

it('a service that started anew answers from its record, or that it cannot tell, and takes later names', async () => {
  const { fake, clock, names, writes, over } = setup()
  const made = names.next()
  await writes.put(cart, made, 'mine', over)
  fake.writing.restart(5_000)
  expect(await writes.fate(at, made)).toMatchObject({ kind: 'written' })
  fake.writing.restart(5_000, false)
  // The clock here is behind the one there, and the first save finds that out.
  clock.now = 2_000
  const refused = { kind: 'name-refused' }
  expect(await writes.put(cart, names.next(), 'more', versionOf('mine'))).toEqual(refused)
  expect(await writes.put(cart, names.next(), 'more', versionOf('mine'))).toMatchObject({
    kind: 'written',
  })
  expect(await writes.fate(at, made)).toEqual({ kind: 'forgotten' })
  const ends = []
  for (let turn = 1; turn <= 3; turn += 1) {
    fake.writing.restart(turn * 10_000)
    ends.push(await writes.put(cart, names.next(), 'last', versionOf('more')))
  }
  expect(ends).toEqual([
    refused,
    refused,
    { kind: 'unavailable', reason: '服务这时接不下，没有写，稍后再存' },
  ])
  expect(fake.held('src/cart.ts')).toBe('more')
})

it('where the clock is ahead of that of the service, nothing is written until it goes by that one', async () => {
  const { fake, clock, names, writes, over } = setup()
  clock.now = 90_000
  fake.writing.nowMs = 5_000
  const early = names.next()
  expect(await writes.put(cart, early, 'mine', over)).toEqual({ kind: 'name-refused' })
  expect(fake.held('src/cart.ts')).toBe('a\nb\n')
  clock.now += 10
  expect(await writes.put(cart, names.next(), 'mine', over)).toMatchObject({ kind: 'written' })
  fake.writing.nowMs = 0
  fake.writing.passesMs = 0
  const ends = []
  for (let turn = 0; turn < 3; turn += 1) {
    clock.now += 10
    ends.push(await writes.put(cart, names.next(), 'more', versionOf('mine')))
  }
  expect(ends).toEqual([
    { kind: 'name-refused' },
    { kind: 'name-refused' },
    { kind: 'unavailable', reason: '这台设备的时间和服务的对不上' },
  ])
})

it('two sides are merged where the service merges them, and the result is put together here', async () => {
  const { fake, writes } = setup()
  const base = 'a\nb\nc\nd\n'
  const merged = await writes.merge(at, { base, draft: 'A\nb\nc\nd\n', now: 'a\nb\nc\nd\ne\n' })
  expect(merged).toMatchObject({
    kind: 'merged',
    content: 'A\nb\nc\nd\ne\n',
    changes: [{ by: 'draft' }, { by: 'now' }],
  })
  expect(
    await writes.merge(at, { base, draft: 'X\nb\nc\nd\n', now: 'Y\nb\nc\nD\n' }),
  ).toMatchObject({
    kind: 'overlapping',
    overlaps: [{ draft: { start: 0, count: 1 }, now: { start: 0, count: 1 } }],
    changes: [{ by: 'now' }],
  })
  const long = `${'x'.repeat(400 * 1024)}\n`
  const parts = await writes.merge(at, { base: long, draft: `${long}mine\n`, now: `one\n${long}` })
  expect(parts).toMatchObject({ kind: 'merged', content: `one\n${long}mine\n` })
  expect(fake.asked.filter(({ operation }) => operation === 'send-file-part')).toHaveLength(3)
  fake.offline(true)
  expect(await writes.merge(at, { base, draft: 'A\n', now: 'B\n' })).toMatchObject({
    kind: 'unmerged',
  })
})

it('a merge that does not add up to what the service merged is none', async () => {
  const { fake, names } = setup()
  const client = {
    ...fake.client,
    'merge-files': async (body: Parameters<(typeof fake.client)['merge-files']>[0]) => {
      const answer = await fake.client['merge-files'](body)
      const { body: merged } = answer as unknown as { body: object }
      return { ...answer, body: { ...merged, version: versionOf('something else') } } as never
    },
  }
  const writes = fileWrites(client, names)
  expect(
    await writes.merge(at, { base: 'a\nb\n', draft: 'A\nb\n', now: 'a\nb\nc\n' }),
  ).toMatchObject({ kind: 'unmerged' })
})
