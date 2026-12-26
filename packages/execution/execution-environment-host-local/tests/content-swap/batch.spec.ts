import { chmod, link, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { FileBatchEntry } from '@omne-harness/execution-environment-contract'
import type { SwapStep } from '../../src/content-swap/file-swap.ts'
import { sideNames } from '../../src/content-swap/side-names.ts'
import { hostObjectToken } from '../../src/host-files.ts'
import {
  bench,
  clear,
  common,
  digestOf,
  filesOf,
  holdsDirectories,
  keptText,
  mayAnything,
  sideNamesIn,
  text,
  type Bench,
  type Files,
} from './changing.ts'

let b: Bench

beforeEach(async ({ skip }) => {
  skip(!holdsDirectories)
  b = await bench()
  for (const name of ['a', 'b']) await writeFile(join(b.dir, name), `${name} before`)
})

afterEach(() => clear(b))

const there = (name: string) => readFile(join(b.dir, name), 'utf8')

async function over(name: string, was = `${name} before`): Promise<FileBatchEntry> {
  const path = join(b.dir, name)
  const named = await hostObjectToken(path)
  return { path, named, bytes: text(`${name} after`), expected: { digest: digestOf(was) } }
}

const fresh = async (name: string): Promise<FileBatchEntry> => ({
  path: join(b.dir, name),
  named: await hostObjectToken(b.dir),
  bytes: text(`${name} after`),
  expectedVersion: null,
})

const commit = (files: Files, entries: readonly FileBatchEntry[]) =>
  files.commitBatch({ ...common, entries })

/** Runs `act` once, when the first change of the batch has got as far as `step`. */
function once(step: SwapStep, act: () => Promise<unknown>) {
  let isDue = true
  return async (done: SwapStep) => {
    if (done !== step || !isDue) return
    isDue = false
    await act()
  }
}

it('puts every file in place on the content it was read with, and leaves no name of its own', async () => {
  const answer = await commit(filesOf(b), [await over('a'), await fresh('c'), await over('b')])
  expect(answer).toMatchObject({ kind: 'done', value: { kind: 'committed' } })
  expect(answer).not.toHaveProperty('value.kept')
  expect([await there('a'), await there('b'), await there('c')]).toEqual([
    'a after',
    'b after',
    'c after',
  ])
  expect(await sideNamesIn(b.dir)).toEqual([])
})

it('changes no file when one of them holds something else', async () => {
  expect(await commit(filesOf(b), [await over('a'), await over('b', 'as it was')])).toEqual({
    kind: 'rejected',
    requestId: 'r',
    reason: 'conflict',
  })
  expect([await there('a'), await there('b')]).toEqual(['a before', 'b before'])
  expect(await sideNamesIn(b.dir)).toEqual([])
})

it('goes by the content and not by the time of a file', async () => {
  const entry = await over('a')
  await writeFile(join(b.dir, 'a'), 'a before')
  expect(await commit(filesOf(b), [entry])).toMatchObject({ value: { kind: 'committed' } })
})

it('sets aside what another program wrote after the check, and says of which file', async () => {
  const files = filesOf(b, {
    onStep: once('checked', () => writeFile(join(b.dir, 'a'), 'theirs')),
  })
  const answer = await commit(files, [await over('a'), await over('b')])
  if (answer.kind !== 'done') throw new Error(JSON.stringify(answer))
  expect(answer.value).toMatchObject({ kind: 'committed', kept: [{ path: join(b.dir, 'a') }] })
  const [aside] = answer.value.kept ?? []
  expect(await keptText(files, { value: aside })).toBe('theirs')
  expect([await there('a'), await there('b')]).toEqual(['a after', 'b after'])
})

it('stops where a file was replaced under the batch, and says which were put in place', async () => {
  const files = filesOf(b, {
    onStep: once('released', async () => {
      await writeFile(join(b.dir, 'other'), 'theirs')
      await rename(join(b.dir, 'other'), join(b.dir, 'b'))
    }),
  })
  expect(await commit(files, [await over('a'), await over('b')])).toMatchObject({
    kind: 'done',
    value: { kind: 'unknown', reason: 'conflict', published: [join(b.dir, 'a')] },
  })
  expect([await there('a'), await there('b')]).toEqual(['a after', 'theirs'])
  expect(await sideNamesIn(b.dir)).toEqual([])
})

it('parts no file from its second name', async () => {
  await link(join(b.dir, 'b'), join(b.dir, 'also b'))
  const refused = { kind: 'rejected', reason: 'unsupported' }
  expect(await commit(filesOf(b), [await over('a'), await over('b')])).toMatchObject(refused)
  expect([await there('a'), await there('also b')]).toEqual(['a before', 'b before'])
})

it('keeps the permissions of a file whatever the process takes from new ones', async () => {
  await chmod(join(b.dir, 'a'), 0o664)
  expect(await commit(filesOf(b), [await over('a')])).toMatchObject({ kind: 'done' })
  expect((await stat(join(b.dir, 'a'))).mode & 0o777).toBe(0o664)
})

it('says that the room for what is set aside is full, which a full disk does not', async () => {
  const limits = { overwrittenRetainedBytes: 16 }
  const files = filesOf(b, {
    limits,
    onStep: once('checked', () => writeFile(join(b.dir, 'a'), 'their text, and long')),
  })
  expect(await commit(files, [await over('a')])).toMatchObject({ kind: 'done' })
  const full = { kind: 'rejected', requestId: 'r', reason: 'capacity', full: 'setAside' }
  expect(await commit(files, [await over('b')])).toMatchObject(full)
  expect(await there('b')).toBe('b before')
})

it('tells what a stopped change had left apart from what another wrote', async () => {
  const files = filesOf(b, {
    onStep: once('checked', () => writeFile(join(b.dir, 'a'), 'theirs')),
  })
  await writeFile(join(b.dir, sideNames('b').held), 'long before')
  expect(await commit(files, [await over('a'), await over('b')])).toMatchObject({
    value: {
      kept: [{ path: join(b.dir, 'a') }],
      leftover: [{ path: join(b.dir, 'b') }],
    },
  })
})

it('holds every name of the batch until all of it is in place', async () => {
  let other: Promise<unknown> | undefined
  let isDone = false
  const files = filesOf(b, {
    onStep: once('released', async () => {
      const late = await over('b', 'b after')
      other = commit(filesOf(b), [late]).finally(() => (isDone = true))
      await new Promise(resolve => setTimeout(resolve, 60))
      expect(isDone).toBe(false)
    }),
  })
  expect(await commit(files, [await over('a'), await over('b')])).toMatchObject({
    value: { kind: 'committed' },
  })
  await other
  expect(await there('b')).toBe('b after')
})

it('changes nothing when one of the files may not be written to', async ({ skip }) => {
  skip(mayAnything)
  await chmod(join(b.dir, 'b'), 0o444)
  expect(await commit(filesOf(b), [await over('a'), await over('b')])).toEqual({
    kind: 'rejected',
    requestId: 'r',
    reason: 'notAuthorized',
  })
  expect([await there('a'), await there('b')]).toEqual(['a before', 'b before'])
  expect(await sideNamesIn(b.dir)).toEqual([])
})
