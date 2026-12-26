import { readdir, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { CheckpointId } from '@omne-harness/workspace-contract'
import { createGitCheckpoints } from '@omne-harness/workspace-copies-git'
import { done, put, world, type World } from './repositories.ts'

let here: World
beforeEach(async () => {
  here = await world()
})
afterEach(() => here.clear())

const kept = async () => {
  const at = join(here.base, 'kept')
  return join(
    at,
    (await readdir(at)).find(name => name !== 'home')!,
  )
}
/** As if everything had been written some hours ago. */
async function makeOld(at: string) {
  const before = Date.now() / 1000 - 3 * 3600
  for (const entry of await readdir(at, { recursive: true, withFileTypes: true }))
    if (entry.isFile()) await utimes(join(entry.parentPath, entry.name), before, before)
}

it('keeps a checkpoint as long as one line holds it, and gives its place back after', async () => {
  const large = Array.from({ length: 20_000 }, () => Math.random().toString(36)).join('\n')
  await put(here.source, { large })
  const first = (await here.record(here.source, 'a')).checkpoint
  done(await here.checkpoints.hold('b', [first, first]))
  await put(here.source, { large: 'small now\n' })
  const second = (await here.record(here.source, 'a')).checkpoint

  done(await here.checkpoints.release('a', [first]))
  await makeOld(await kept())
  done(await here.checkpoints.reclaim())
  expect(await here.text(first, 'large')).toHaveLength(large.length)

  done(await here.checkpoints.release('b'))
  await makeOld(await kept())
  const { bytes } = done(await here.checkpoints.reclaim())
  expect(bytes).toBeGreaterThan(50_000)
  const gone = { kind: 'gone', checkpoint: first }
  expect(await here.checkpoints.read(first, 'large' as never, 10)).toEqual(gone)
  expect(await here.checkpoints.compare(second, first)).toEqual(gone)
  expect(await here.checkpoints.hold('c', [first])).toEqual(gone)
  expect(
    await here.checkpoints.lay({ checkpoint: first, directory: here.copyAt('x'), of: null }),
  ).toEqual(gone)
  expect(await here.text(second, 'large')).toBe('small now\n')

  // The index still names what was given back: recorded anew all the same.
  await put(here.source, { large })
  expect((await here.record(here.source, 'a')).checkpoint).toBe(first)
  expect(await here.text(first, 'large')).toHaveLength(large.length)
})

it('does not give back what was made a moment ago, for another process may be about to hold it', async () => {
  await put(here.source, { a: '1\n' })
  const { checkpoint } = await here.record()
  done(await here.checkpoints.release('source'))
  done(await here.checkpoints.reclaim())
  expect(await here.text(checkpoint, 'a')).toBe('1\n')
})

it('has the checkpoints of each workspace for itself, and those of the last process', async () => {
  await put(here.source, { a: '1\n' })
  const { checkpoint } = await here.record()
  const again = createGitCheckpoints({
    person: null,
    scratchDirectory: join(here.base, 'merging'),
    repositoriesDirectory: join(here.base, 'kept'),
    copiesDirectory: join(here.base, 'copies'),
  })
  const read = (workspace: string) =>
    again.checkpointsOf(workspace).read(checkpoint, 'a' as never, 10)
  expect(await read('shop')).toMatchObject({ kind: 'file' })
  expect(await read('another')).toEqual({ kind: 'gone', checkpoint })
})

it('says that it cannot keep copies, and why, where there is no git', async () => {
  const none = createGitCheckpoints({
    person: null,
    scratchDirectory: join(here.base, 'merging'),
    repositoriesDirectory: join(here.base, 'kept'),
    copiesDirectory: join(here.base, 'copies'),
    git: join(here.base, 'none'),
  })
  const reason = 'This needs git 2.40 or newer; none is installed.'
  expect(await none.support()).toEqual({ kind: 'unsupported', reason })
  expect(await here.store.support()).toEqual({ kind: 'supported' })
  const asked = { directory: here.source, as: 'plain', line: 's' } as const
  expect(await none.checkpointsOf('shop').record(asked)).toEqual({ kind: 'unsupported', reason })
})

it('names the same line the same way however it is spelled, and never mixes two', async () => {
  await put(here.source, { a: '1\n' })
  const lines = ['copy:1', 'copy:10', '../x', 'a b\n', '工作线']
  const checkpoints: CheckpointId[] = []
  for (const [at, line] of lines.entries()) {
    await put(here.source, { a: `${at}\n` })
    checkpoints.push((await here.record(here.source, line)).checkpoint)
  }
  done(await here.checkpoints.release('copy:1'))
  await makeOld(await kept())
  done(await here.checkpoints.reclaim())
  const left = await Promise.all(
    checkpoints.map(each => here.checkpoints.read(each, 'a' as never, 10)),
  )
  expect(left.map(({ kind }) => kind)).toEqual(['gone', 'file', 'file', 'file', 'file'])
})
