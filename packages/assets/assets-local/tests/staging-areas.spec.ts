import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { discardStagingAreas } from '../src/packages.ts'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function rootWith(areas: Readonly<Record<string, readonly string[]>>): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'omne-staging-areas-')))
  roots.push(root)
  for (const [area, stagings] of Object.entries(areas)) {
    await mkdir(join(root, area))
    for (const staging of stagings) {
      await mkdir(join(root, area, staging))
      await writeFile(join(root, area, staging, 'files'), staging)
    }
  }
  return root
}

it('clears and removes only the named staging areas the caller calls retired, counting what it discarded', async () => {
  const root = await rootWith({
    '.staging': ['shared'],
    '.staging-1': ['a'],
    '.staging-2': ['b', 'c'],
    '.staging-3': ['d'],
    tools: ['e'],
  })
  const named: string[] = []
  const discarded = await discardStagingAreas(root, name => {
    named.push(name)
    return Number(name) > 1
  })
  expect(discarded).toBe(3)
  expect(named.sort()).toEqual(['1', '2', '3'])
  expect((await readdir(root)).sort()).toEqual(['.staging', '.staging-1', 'tools'])
  expect(await readdir(join(root, '.staging-1'))).toEqual(['a'])
})

it('discards nothing under a root that is not there', async () => {
  expect(await discardStagingAreas(join(tmpdir(), 'omne-staging-areas-none'), () => true)).toBe(0)
})
