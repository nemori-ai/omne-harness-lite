// What a process loads before it knows which rows it has. The daemon has none and the storage process has the storage rows, so
// neither may reach the code of the domains by a static import: it would stay in memory for as long as the process runs.
import { readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { OFFICIAL_PLUGINS } from '../src/official-plugins.ts'

const src = fileURLToPath(new URL('../src', import.meta.url))
const STATIC =
  /^(?:import|export)\s(?!type\s)[^;'"]*?from\s*'(\.{1,2}\/[^']+)'|^import\s*'(\.{1,2}\/[^']+)'/gmu

const PACKAGE = /^import\s(?!type\s)[^;'"]*?from\s*'(@[^']+)'/gmu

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

  it('what every process reads of the official Plugins brings no package but the ones that say it', () => {
    const packages = (file: string) =>
      [...readFileSync(file, 'utf8').matchAll(PACKAGE)].map(([, name]) => name)
    expect(
      packages(join(src, 'official-plugins.ts')).filter(name => !name!.endsWith('declares')),
    ).toEqual([])
    const said = Object.values(OFFICIAL_PLUGINS).flatMap(({ declares }) =>
      declares === undefined
        ? []
        : [
            join(
              dirname(fileURLToPath(import.meta.resolve(`${declares.package}/declares`))),
              'declares.js',
            ),
          ],
    )
    expect(said.length).toBeGreaterThan(0)
    expect(said.flatMap(packages)).toEqual([])
  })

  it('the walk itself sees a static import: the row of a domain reaches the catalog', () => {
    expect(reached('rows/dispatch/index.ts')).toEqual(expect.arrayContaining(DOMAINS.slice(1, 3)))
  })
})
