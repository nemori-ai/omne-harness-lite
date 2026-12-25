import { link, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { at, bench, clear, filesOf, holdsDirectories, type Bench } from './changing.ts'

let b: Bench
beforeEach(async ({ skip }) => {
  skip(!holdsDirectories)
  b = await bench()
  await writeFile(join(b.dir, 'one'), 'content')
})
afterEach(() => clear(b))

const move = async (from: string, to: string, replace: boolean, target = to) =>
  filesOf(b).move({
    ...(await at(join(b.dir, from))),
    target: { path: join(b.dir, to), named: (await at(join(b.dir, target))).named },
    replace,
  })

it('leaves one name of a file that is moved over its other name', async () => {
  await link(join(b.dir, 'one'), join(b.dir, 'two'))
  expect(await move('one', 'two', true)).toMatchObject({ kind: 'done' })
  expect(await readdir(b.dir)).toEqual(['two'])
  expect(await readFile(join(b.dir, 'two'), 'utf8')).toBe('content')
})

it('keeps a file that is moved over itself', async () => {
  await link(join(b.dir, 'one'), join(b.dir, 'two'))
  expect(await move('one', 'one', true)).toMatchObject({ kind: 'done' })
  expect(await move('one', 'one', false)).toMatchObject({ kind: 'rejected', reason: 'conflict' })
  expect(await readdir(b.dir)).toEqual(['one', 'two'])
})
