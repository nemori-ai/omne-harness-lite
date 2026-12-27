import { afterEach, beforeEach, expect, it } from 'vitest'
import { git, world, type World } from './repositories.ts'

let here: World
beforeEach(async () => {
  here = await world()
  await git(here.source, 'init', '--quiet')
})
afterEach(() => here.clear())

const commit = async () => {
  await git(here.source, 'commit', '--quiet', '--allow-empty', '-m', 'one more')
  return git(here.source, 'rev-parse', 'HEAD')
}
const isAfter = (earlier: string, later: string) =>
  here.checkpoints.isAfter(here.source, { earlier, later })

it('a commit is after those in its history, and after no other', async () => {
  const first = await commit()
  const second = await commit()
  expect(await isAfter(first, second)).toEqual({ kind: 'told', isAfter: true })
  expect(await isAfter(first, first)).toEqual({ kind: 'told', isAfter: true })
  expect(await isAfter(second, first)).toEqual({ kind: 'told', isAfter: false })
})

it('nothing is after a commit that is not there any more, and what cannot be looked at is not told', async () => {
  const first = await commit()
  expect(await isAfter('0'.repeat(39) + '1', first)).toEqual({ kind: 'told', isAfter: false })
  const later = `${'0'.repeat(39)}1`
  expect(await isAfter(first, later)).toMatchObject({ kind: 'unavailable' })
})

it('counts the commits a directory is on that no branch and no tag has', async () => {
  await commit()
  const commits = async () => here.checkpoints.commitsIn(here.source)
  expect(await commits()).toEqual({ kind: 'told', commits: 0 })
  await git(here.source, 'checkout', '--quiet', '--detach')
  await commit()
  await commit()
  expect(await commits()).toEqual({ kind: 'told', commits: 2 })
  await git(here.source, 'tag', 'kept')
  expect(await commits()).toEqual({ kind: 'told', commits: 0 })
})
