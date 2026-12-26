import { afterEach, beforeEach, expect, it } from 'vitest'
import type { InstanceAt } from '@omne-harness/workspace-contract'
import { linesOf } from './lines.ts'
import { filesOf, git, put, world, type World } from './world.ts'

let here: World
let lines: ReturnType<typeof linesOf>
let root: string
let at: InstanceAt
beforeEach(async () => {
  here = await world()
  lines = linesOf(here)
  ;({ root, at } = await here.shop())
})
afterEach(() => here.clear())

const toOther = () => git(root, 'checkout', '--quiet', '-B', 'other')
const back = () => git(root, 'checkout', '--quiet', 'main')
const OTHER = { kind: 'other-branch', now: 'other', was: 'main' }

it('writes nothing when the branch was changed after the source was looked at', async () => {
  const { copy, directory } = await here.copyOf('fee', at)
  await put(directory, { 'src/a.ts': 'a\n', 'src/b.ts': 'b\n' })
  const landings = here.landings({
    permits: {
      mayWrite: async () => {
        await toOther()
        return { kind: 'allowed' }
      },
    },
  })
  expect(await lines.land('fee', at, landings)).toMatchObject({
    end: { kind: 'stopped', stop: OTHER, landing: null },
  })
  expect(Object.keys(await filesOf(root))).not.toContain('src/a.ts')
  expect((await here.recordOf(copy)).state).toEqual({ kind: 'open' })
  await back()
  expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
})

it('is not done when the branch was changed while it wrote: a part may be on the other one', async () => {
  const { copy, directory } = await here.copyOf('fee', at)
  await put(directory, { 'src/a.ts': 'a\n', 'src/b.ts': 'b\n' })
  here.disk.hooks.after = async ({ path }) => {
    if (path === 'src/b.ts') await toOther()
  }
  expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'stopped', stop: OTHER } })
  expect((await here.recordOf(copy)).state).toEqual({ kind: 'unfinished' })
  delete here.disk.hooks.after
  await back()
  expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
  expect(await filesOf(root)).toMatchObject({ 'src/a.ts': 'a\n', 'src/b.ts': 'b\n' })
})

it('goes by the commit where the source is on no branch', async () => {
  await git(root, 'checkout', '--quiet', '--detach')
  const { directory } = await here.copyOf('fee', at)
  await put(directory, { 'src/a.ts': 'a\n' })
  const was = await git(root, 'rev-parse', 'HEAD')
  await git(root, 'commit', '--quiet', '--allow-empty', '-m', 'another')
  const now = await git(root, 'rev-parse', 'HEAD')
  expect(await lines.land('fee', at)).toMatchObject({
    end: { stop: { kind: 'other-branch', now, was } },
  })
  await git(root, 'checkout', '--quiet', '--detach', was)
  expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
})

it('lands in a copy whatever its agent committed there', async () => {
  const outer = await here.copyOf('outer', at)
  const inner = { ...at, instance: outer.copy }
  const { directory } = await here.copyOf('inner', inner)
  await put(directory, { 'src/a.ts': 'a\n' })
  await git(outer.directory, 'commit', '--quiet', '--allow-empty', '-m', 'of the agent')
  expect(await lines.land('inner', inner)).toMatchObject({ end: { kind: 'landed' } })
  expect(await filesOf(outer.directory)).toHaveProperty(['src/a.ts'])
})
