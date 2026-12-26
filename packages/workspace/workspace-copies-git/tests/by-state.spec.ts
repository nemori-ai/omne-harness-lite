import { chmod, lstat, readlink, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { CheckpointId, RelativePath } from '@omne-harness/workspace-contract'
import { done, put, treeOf, world, type World } from './repositories.ts'

let here: World
beforeEach(async () => {
  here = await world()
})
afterEach(() => here.clear())

const paths = (...all: readonly string[]) => all as readonly RelativePath[]
const states = async (from: CheckpointId, to: CheckpointId) =>
  done(await here.checkpoints.compare(from, to)).changes.flatMap(change =>
    change.kind === 'added' || change.kind === 'changed' ? [change.after.state] : [],
  )

it('reads many contents at once by what a comparison calls them, and says which are larger', async () => {
  const before = (await here.record()).checkpoint
  const bytes = Uint8Array.from([0, 10, 255, 13, 10])
  await put(here.source, { a: bytes, b: '', c: 'x'.repeat(100), d: bytes })
  const all = await states(before, (await here.record()).checkpoint)
  const { contents } = done(await here.checkpoints.contents(all, 50))
  expect(contents).toEqual([bytes, new Uint8Array(), null, bytes])
  expect(done(await here.checkpoints.sizes(all)).sizes).toEqual([5, 0, 100, 5])
  expect(await here.checkpoints.contents([], 50)).toEqual({ kind: 'contents', contents: [] })
  expect(await here.checkpoints.contents([`100644:${'0'.repeat(40)}`], 50)).toMatchObject({
    kind: 'unavailable',
  })
})

it('puts a file as a state says, and takes one away', async () => {
  await put(here.source, { a: 'one\n', 'run.sh': 'x\n' })
  const before = (await here.record()).checkpoint
  await put(here.source, { a: 'two\n' })
  await chmod(join(here.source, 'run.sh'), 0o755)
  const after = (await here.record()).checkpoint
  const [a = '', run = ''] = await states(before, after)
  const files = [
    { path: 'a' as RelativePath, kind: 'state', state: null },
    { path: 'copied.sh' as RelativePath, kind: 'state', state: run },
    { path: 'b' as RelativePath, kind: 'state', state: a },
  ] as const
  const { checkpoint } = done(
    await here.checkpoints.compose({ into: before, files, line: 'another' }),
  )
  const directory = join(here.base, 'copies', 'c')
  done(await here.checkpoints.lay({ checkpoint, directory, of: null }))
  const laid = await treeOf(directory)
  expect(Object.keys(laid)).toEqual(['b', 'copied.sh', 'run.sh'])
  expect(laid['copied.sh']).toMatch(/^program/u)
})

it('finds the files with a line that begins so, among those named', async () => {
  await put(here.source, {
    'a.ts': 'one\n<<<<<<< [here] $x\n',
    'b.ts': 'one <<<<<<< [here]\n',
    'c d.ts': '<<<<<<< [here]\n',
    'e.bin': Uint8Array.from([0, 10, ...Buffer.from('<<<<<<< [here]')]),
  })
  const { checkpoint } = await here.record()
  const find = async (...all: readonly string[]) =>
    done(await here.checkpoints.withLine(checkpoint, '<<<<<<< [here]', paths(...all))).paths
  expect(await find('a.ts', 'b.ts', 'c d.ts', 'e.bin')).toEqual(['a.ts', 'c d.ts', 'e.bin'])
  expect(await find('b.ts')).toEqual([])
  expect(await find()).toEqual([])
  const many = Array.from({ length: 600 }, (_, at) => `none-${at}`)
  expect(await find(...many, 'a.ts')).toEqual(['a.ts'])
})

it('counts the bytes of a checkpoint', async () => {
  await put(here.source, { a: 'x'.repeat(100), 'b/c': 'y'.repeat(23) })
  const { checkpoint } = await here.record()
  expect(done(await here.checkpoints.bytesIn(checkpoint, null)).bytes).toBe(123)
  await put(here.source, { a: 'z'.repeat(7) })
  const after = (await here.record()).checkpoint
  expect(done(await here.checkpoints.bytesIn(after, checkpoint)).bytes).toBe(7)
})

it('lays some files over a copy: a link, a file and one that is gone', async () => {
  await put(here.source, { a: '1\n', b: '1\n', gone: '1\n' })
  const before = (await here.record()).checkpoint
  const directory = join(here.base, 'copies', 'c')
  done(await here.checkpoints.lay({ checkpoint: before, directory, of: null }))
  await put(here.source, { a: '2\n', b: '2\n' })
  await symlink('a', join(here.source, 'way'))
  await rm(join(here.source, 'gone'))
  const { checkpoint } = await here.record()
  await writeFile(join(directory, 'b'), 'written here\n')
  const asked = { checkpoint, directory, paths: paths('a', 'way', 'gone') }
  expect(await here.checkpoints.layFiles(asked)).toEqual({ kind: 'laid' })
  expect((await lstat(join(directory, 'way'))).isSymbolicLink()).toBe(true)
  expect(await readlink(join(directory, 'way'))).toBe('a')
  const copy = await here.record(directory, 'copy')
  expect(await here.text(copy.checkpoint, 'a')).toBe('2\n')
  expect(await here.text(copy.checkpoint, 'b')).toBe('written here\n')
  expect(await here.text(copy.checkpoint, 'gone')).toEqual({ kind: 'absent' })
  expect(await here.checkpoints.layFiles({ ...asked, directory: here.source })).toMatchObject({
    kind: 'unsupported',
  })
})

it('calls the sides of a clash by the names given, on one line each', async () => {
  await put(here.source, { a: '1\n2\n3\n' })
  const base = (await here.record()).checkpoint
  await put(here.source, { a: '1\nours\n3\n' })
  const left = (await here.record()).checkpoint
  await put(here.source, { a: '1\ntheirs\n3\n' })
  const right = (await here.record()).checkpoint
  const names = { left: '副本里：运费', right: 'the source\n(优惠券)' }
  const merge = done(await here.checkpoints.merge({ base, left, right, line: 'x', names }))
  if (merge.kind !== 'clashing') throw new Error(merge.kind)
  expect(await here.text(merge.marked, 'a')).toBe(
    '1\n<<<<<<< 副本里：运费\nours\n=======\ntheirs\n>>>>>>> the source (优惠券)\n3\n',
  )
})
