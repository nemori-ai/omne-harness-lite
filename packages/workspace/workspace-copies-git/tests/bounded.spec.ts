import { chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createGitCheckpoints } from '@omne-harness/workspace-copies-git'
import { done, put } from './repositories.ts'
import { scratch } from './scratch.ts'

const GIT =
  process.platform === 'darwin' ? '/Library/Developer/CommandLineTools/usr/bin/git' : '/usr/bin/git'
let place: Awaited<ReturnType<typeof scratch>>
beforeEach(async () => {
  place = await scratch()
})
afterEach(() => place.clear())

/** A git that writes down when each of it starts and ends. */
async function watched() {
  const log = join(place.base, 'log')
  const path = join(place.base, 'git')
  await writeFile(log, '')
  await writeFile(
    path,
    `#!/bin/sh\necho + >> ${log}\n${GIT} "$@"\ncode=$?\necho - >> ${log}\nexit $code\n`,
  )
  await chmod(path, 0o755)
  const store = createGitCheckpoints({
    person: null,
    git: path,
    scratchDirectory: join(place.base, 'merging'),
    repositoriesDirectory: join(place.base, 'kept'),
    copiesDirectory: join(place.base, 'copies'),
  })
  return {
    checkpoints: store.checkpointsOf('shop'),
    async told(): Promise<Readonly<{ runs: number; atOnce: number }>> {
      const marks = (await readFile(log, 'utf8')).split('\n').filter(Boolean)
      await writeFile(log, '')
      let [now, atOnce] = [0, 0]
      for (const mark of marks) {
        now += mark === '+' ? 1 : -1
        atOnce = Math.max(atOnce, now)
      }
      return { runs: marks.filter(mark => mark === '+').length, atOnce }
    },
  }
}

const many = (count: number, text: (at: number) => string) =>
  Object.fromEntries(Array.from({ length: count }, (_, at) => [`d${at % 9}/f${at}.txt`, text(at)]))

it('starts no git for the files that do not clash, however many there are', async () => {
  const { checkpoints, told } = await watched()
  const source = join(place.base, 'shop')
  await mkdir(source)
  const record = async () =>
    done(await checkpoints.record({ directory: source, as: 'plain', line: 'x' })).checkpoint
  await put(source, { ...many(400, at => `${at}\n`), gone: '1\n' })
  const base = await record()
  await put(source, { gone: '2\n' })
  const right = await record()
  const files = [{ path: 'gone' as never, kind: 'state' as const, state: null }]
  const left = done(await checkpoints.compose({ into: base, files, line: 'x' })).checkpoint
  await told()
  const names = { left: 'here', right: 'there' }
  const merge = done(await checkpoints.merge({ base, left, right, line: 'x', names }))
  expect(merge).toMatchObject({ kind: 'clashing', clashes: [{ kind: 'gone-and-changed' }] })
  expect((await told()).runs).toBeLessThan(40)
}, 60_000)

it('starts only so many at once, whoever asks and however many files clash', async () => {
  const { checkpoints, told } = await watched()
  const source = join(place.base, 'shop')
  await mkdir(source)
  const record = async (text: string) => {
    await put(
      source,
      many(12, () => `1\n${text}\n3\n`),
    )
    return done(await checkpoints.record({ directory: source, as: 'plain', line: 'x' })).checkpoint
  }
  const [base, left, right] = [await record('base'), await record('left'), await record('right')]
  await told()
  const names = { left: 'here', right: 'there' }
  const merges = await Promise.all(
    ['a', 'b', 'c'].map(line => checkpoints.merge({ base, left, right, line, names })),
  )
  for (const merge of merges) expect(done(merge)).toMatchObject({ kind: 'clashing' })
  const { runs, atOnce } = await told()
  expect(runs).toBeGreaterThan(200)
  expect(atOnce).toBeLessThanOrEqual(8)
}, 240_000)

it('takes files whose names together are longer than a command may be', async () => {
  const { checkpoints } = await watched()
  const source = join(place.base, 'shop')
  await mkdir(source)
  const above = Array.from({ length: 3 }, () => 'n'.repeat(200)).join('/')
  const paths = Array.from({ length: 130 }, (_, at) => `${above}/${at}`)
  const nothing = done(await checkpoints.record({ directory: source, as: 'plain', line: 'x' }))
  await put(source, { other: 'x', ...Object.fromEntries(paths.map(path => [path, `${path}\n`])) })
  const all = done(await checkpoints.record({ directory: source, as: 'plain', line: 'x' }))
  const composed = done(
    await checkpoints.compose({
      into: nothing.checkpoint,
      files: paths.map(path => ({
        path: path as never,
        kind: 'as-in' as const,
        checkpoint: all.checkpoint,
      })),
      line: 'x',
    }),
  )
  const { changes } = done(await checkpoints.compare(nothing.checkpoint, composed.checkpoint))
  expect(changes.map(({ path }) => path)).toEqual(paths.toSorted())
}, 60_000)

it('has one place that starts a program, which is where they are counted', async () => {
  const source = new URL('../src/', import.meta.url)
  const texts = await Promise.all(
    (await readdir(source)).map(async name => [
      name,
      await readFile(new URL(name, source), 'utf8'),
    ]),
  )
  const starters = texts.filter(([, text]) => text!.includes('child_process'))
  expect(starters.map(([name]) => name)).toEqual(['git-command.ts'])
  expect(starters[0]![1]!.match(/\bexecFile\(/gu)).toHaveLength(1)
})
