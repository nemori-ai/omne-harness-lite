// The storage materials as data: what the build writes says what the code computes, wherever the packages are.
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  checkMaterialFile,
  readMaterialFile,
  writeMaterialFile,
} from '../../../src/rows/storage/material-file.ts'
import { productionStorageCatalog } from '../../../src/rows/storage/production-catalog.ts'

const directory = realpathSync(mkdtempSync(join(tmpdir(), 'material-file-')))
const written = pathToFileURL(join(directory, 'written.json'))
beforeAll(() => writeMaterialFile(written))
afterAll(() => rmSync(directory, { recursive: true, force: true }))

const changed = (name: string, change: (text: string) => string): URL => {
  const text = readFileSync(written, 'utf8')
  const next = change(text)
  expect(next).not.toBe(text)
  const file = pathToFileURL(join(directory, name))
  writeFileSync(file, next)
  return file
}

describe('the file of storage materials', () => {
  it('reads as the catalog the code computes, and names no place on this machine', async () => {
    expect(readMaterialFile(written)).toEqual(await productionStorageCatalog())
    expect(readFileSync(written, 'utf8')).not.toContain('file:')
  })

  it.each([
    [
      'a digest',
      (text: string) => text.replace(/"codeDigest":"[0-9a-f]{4}/u, '"codeDigest":"0000'),
    ],
    ['a table', (text: string) => text.replace('"readTables":["', '"readTables":["not_there","')],
    ['a path', (text: string) => text.replace('"path":"', '"path":"elsewhere/')],
  ])('is refused by the build when it says another %s than the code', async (what, change) => {
    await expect(checkMaterialFile(changed(`${what}.json`, change))).rejects.toThrow(
      'differ from what the code computes',
    )
  })

  it('is not read when the tool release changed after it was built', () => {
    const file = changed('release.json', text =>
      text.replace(/"release":"[0-9a-f]{4}/u, '"release":"0000'),
    )
    expect(() => readMaterialFile(file)).toThrow('build harness-server again')
  })
})
