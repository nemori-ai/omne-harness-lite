import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { InstanceAt } from '@omne-harness/workspace-contract'
import { linesOf } from './lines.ts'
import { ALICE, filesOf, put, world, type World } from './world.ts'

let here: World
let lines: ReturnType<typeof linesOf>
let root: string
let at: InstanceAt
let fee: Awaited<ReturnType<World['copyOf']>>

const loseIndexes = async () => {
  const kept = join(here.base, 'kept')
  for (const name of (await readdir(kept)).filter(each => each !== 'home'))
    await rm(join(kept, name, 'index'), { recursive: true, force: true })
  const copies = join(here.base, 'copies')
  for (const room of await readdir(copies))
    await rm(join(copies, room, '.omne-index'), { force: true })
}

describe.each(['shop', 'plain'] as const)('in a %s, a file that comes to be ignored', kind => {
  beforeEach(async () => {
    here = await world()
    lines = linesOf(here)
    ;({ root, at } =
      kind === 'shop'
        ? await here.shop()
        : await here.plain('notes', { 'notes.md': 'theirs\n', '.gitignore': '.env\n' }))
    await put(root, { 'notes.md': 'theirs\n' })
    fee = await here.copyOf('fee', at)
  })
  afterEach(() => here.clear())

  it.each([false, true])(
    'in the copy stays in the source, whether the index is there or not (%s)',
    async isLost => {
      await put(fee.directory, { '.gitignore': '.env\nnotes.md\n', 'fee.ts': 'fee\n' })
      if (isLost) await loseIndexes()
      expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
      expect(await filesOf(root)).toMatchObject({ 'notes.md': 'theirs\n', 'fee.ts': 'fee\n' })
      expect(await filesOf(fee.directory)).toHaveProperty(['notes.md'])
      expect(await lines.land('fee', at)).toEqual({ kind: 'nothing-to-land' })
      const looked = await here.service.look(ALICE, fee.copy)
      expect(looked).toMatchObject({ changes: [] })
    },
  )

  it('in the source stays in the copy, and what a person wrote to it stays as well', async () => {
    await put(root, { '.gitignore': '.env\nnotes.md\n', 'notes.md': 'and more\n' })
    await loseIndexes()
    await put(fee.directory, { 'fee.ts': 'fee\n' })
    await lines.land('fee', at)
    expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
    expect(await filesOf(root)).toMatchObject({ 'notes.md': 'and more\n', 'fee.ts': 'fee\n' })
    expect(await filesOf(fee.directory)).toHaveProperty(['notes.md'])
  })

  it('in the copy lands with nothing of what is written to it after, and lets others go on', async () => {
    await put(fee.directory, { '.gitignore': '.env\nnotes.md\n', 'notes.md': 'of the copy\n' })
    await put(root, { 'notes.md': 'changed in the source\n' })
    await lines.land('fee', at)
    await lines.land('fee', at)
    expect(await filesOf(root)).toMatchObject({
      'notes.md': 'changed in the source\n',
      '.gitignore': '.env\nnotes.md\n',
    })
    expect((await filesOf(fee.directory))['notes.md']).toBe('of the copy\n')
  })

  it('and is removed there is removed in the source, for that was done', async () => {
    await put(fee.directory, { '.gitignore': '.env\nnotes.md\n', 'notes.md': null })
    expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
    expect(await filesOf(root)).not.toHaveProperty(['notes.md'])
  })
})
