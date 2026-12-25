// What a process loads before it knows which rows it has. The daemon has none and the storage process has the storage rows, so
// neither may reach the code of the domains by a static import: it would stay in memory for as long as the process runs.
import { readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const src = fileURLToPath(new URL('../src', import.meta.url))
const STATIC =
  /^(?:import|export)\s(?!type\s)[^;'"]*?from\s*'(\.{1,2}\/[^']+)'|^import\s*'(\.{1,2}\/[^']+)'/gmu

function reached(entry: string): string[] {
  const seen = new Set([join(src, entry)])
  for (const file of seen)
    for (const [, named, bare] of readFileSync(file, 'utf8').matchAll(STATIC))
      seen.add(resolve(dirname(file), named ?? bare ?? ''))
  return [...seen].map(file => relative(src, file))
}

/** The modules of this application through which the code of all domains comes in. */
const DOMAINS = [
  'release-checks.ts',
  'rows/storage/catalog.ts',
  'rows/storage/production-catalog.ts',
  'state-layout.ts',
]

describe('what a process loads whatever its role', () => {
  it.each([
    'daemon.ts',
    'run.ts',
    'serve-start.ts',
    'entry/storage-host.ts',
    'rows/storage/material-file.ts',
  ])('%s reaches no code of the domains', entry => {
    expect(reached(entry).filter(file => DOMAINS.includes(file))).toEqual([])
  })

  it('the walk itself sees a static import: the row of a domain reaches the catalog', () => {
    expect(reached('rows/goal/index.ts')).toEqual(expect.arrayContaining(DOMAINS.slice(1, 3)))
  })
})
