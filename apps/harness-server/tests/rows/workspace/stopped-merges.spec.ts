import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { clearStoppedMerges } from '../../../src/rows/workspace/stopped-merges.ts'

it('clears what a merge left whose process was stopped, and nothing else', async () => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'merges-')))
  mkdirSync(join(directory, 'merge-a1b2c3', 'objects'), { recursive: true })
  writeFileSync(join(directory, 'merge-a1b2c3', 'objects', 'pack'), 'a draft')
  writeFileSync(join(directory, 'notes'), 'mine')
  await clearStoppedMerges(directory)
  expect(readdirSync(directory)).toEqual(['notes'])
})

it('has nothing to clear where no merge was made yet, and makes nothing', async () => {
  const directory = join(realpathSync(mkdtempSync(join(tmpdir(), 'merges-'))), 'none')
  await clearStoppedMerges(directory)
  expect(existsSync(directory)).toBe(false)
})
