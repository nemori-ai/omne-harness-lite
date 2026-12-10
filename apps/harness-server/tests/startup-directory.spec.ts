import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { RowSpec } from '../src/loader.ts'
import { DOMAIN_RULE } from '../src/rows/session-storage/config.ts'
import {
  prepareStartupDirectory,
  prepareTreeDirectory,
  treeDirectoryFile,
} from '../src/startup-directory.ts'
import { isDirectoryRow, pluginRows, type PluginRow, type TreeRow } from '../src/types.ts'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const scratch = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'startup-directory-')))
  made.push(dir)
  return dir
}

const spec = (id: string, implementation: 'real' | 's0-double', config: Record<string, unknown>) =>
  ({ row: { id, config }, implementation }) as unknown as RowSpec
const storage = (implementation: 'real' | 's0-double', storageRoot: string) =>
  spec('storage', implementation, { storageRoot })
const session = (implementation: 'real' | 's0-double', directoryFile: string) =>
  spec('session-storage', implementation, {
    combinationVersion: '1',
    directoryFile,
    domainRule: DOMAIN_RULE,
  })

describe('prepareStartupDirectory', () => {
  it('creates the directory file in the root of the real storage row, not of an earlier row', () => {
    const base = scratch()
    const decoyRoot = join(base, 'decoy-root')
    const realRoot = join(base, 'real-root')
    const directoryFile = join(realRoot, 'directory.sqlite')
    prepareStartupDirectory([
      spec('identity', 'real', { storageRoot: join(base, 'identity-root') }),
      storage('s0-double', decoyRoot),
      storage('real', realRoot),
      session('real', directoryFile),
    ])
    expect(existsSync(directoryFile)).toBe(true)
    expect(existsSync(decoyRoot)).toBe(false)
    expect(existsSync(join(base, 'identity-root'))).toBe(false)
  })

  it('does nothing when the directory is not the enabled real one', () => {
    const base = scratch()
    const directoryFile = join(base, 'root', 'directory.sqlite')
    expect(() => prepareStartupDirectory([session('s0-double', directoryFile)])).not.toThrow()
    expect(() => prepareStartupDirectory([])).not.toThrow()
    expect(() =>
      prepareStartupDirectory([
        storage('real', join(base, 'root')),
        session('s0-double', directoryFile),
      ]),
    ).not.toThrow()
    expect(existsSync(join(base, 'root'))).toBe(false)
  })

  it('refuses a real directory when no real storage row exists', () => {
    const base = scratch()
    const directoryFile = join(base, 'root', 'directory.sqlite')
    expect(() =>
      prepareStartupDirectory([
        storage('s0-double', join(base, 'root')),
        session('real', directoryFile),
      ]),
    ).toThrow('real directory requires a real storage row')
    expect(existsSync(join(base, 'root'))).toBe(false)
  })
})

describe('the tenant directory as the tree of a daemon names it', () => {
  const row = (id: string, plugin: string, config: Record<string, unknown>) =>
    ({ id, plugin, config, source: 'release' }) as unknown as PluginRow
  const sessionRow = (plugin: string, directoryFile: string) =>
    row('session-storage', plugin, {
      combinationVersion: '1',
      directoryFile,
      domainRule: DOMAIN_RULE,
    })

  it('names the directory file of the real session storage, and none for a stub or a tree without one', () => {
    const file = join(scratch(), 'root', 'directory.sqlite')
    expect(
      treeDirectoryFile([
        row('storage', 'storage', { directoryFile: 'decoy' }),
        sessionRow('real', file),
      ]),
    ).toBe(file)
    expect(treeDirectoryFile([sessionRow('stubPlugin', file)])).toBeUndefined()
    expect(treeDirectoryFile([row('storage', 'storage', { directoryFile: file })])).toBeUndefined()
    expect(treeDirectoryFile([])).toBeUndefined()
  })

  it('creates the file in the root of the real storage row, not of a stub or of another row', () => {
    const base = scratch()
    const realRoot = join(base, 'real-root')
    const file = join(realRoot, 'directory.sqlite')
    prepareTreeDirectory([
      row('identity', 'identity', { storageRoot: join(base, 'identity-root') }),
      row('storage', 'stubPlugin', { storageRoot: join(base, 'decoy-root') }),
      row('storage', 'storage', { storageRoot: realRoot }),
      sessionRow('real', file),
    ])
    expect(existsSync(file)).toBe(true)
    expect(existsSync(join(base, 'decoy-root'))).toBe(false)
    expect(existsSync(join(base, 'identity-root'))).toBe(false)
  })

  it('does nothing without a real session storage, whatever storage the tree has', () => {
    const base = scratch()
    const file = join(base, 'root', 'directory.sqlite')
    expect(() => prepareTreeDirectory([])).not.toThrow()
    expect(() => prepareTreeDirectory([sessionRow('stubPlugin', file)])).not.toThrow()
    prepareTreeDirectory([
      row('storage', 'storage', { storageRoot: join(base, 'root') }),
      sessionRow('stubPlugin', file),
    ])
    expect(existsSync(join(base, 'root'))).toBe(false)
  })

  it('refuses a real directory when the tree has no real storage row', () => {
    const base = scratch()
    const file = join(base, 'root', 'directory.sqlite')
    expect(() =>
      prepareTreeDirectory([
        row('storage', 'stubPlugin', { storageRoot: join(base, 'root') }),
        sessionRow('real', file),
      ]),
    ).toThrow('real directory requires a real storage row')
    expect(() => prepareTreeDirectory([sessionRow('real', file)])).toThrow(
      'real directory requires a real storage row',
    )
    expect(existsSync(join(base, 'root'))).toBe(false)
  })

  it('tells a row from a version directory by its directory, and keeps only the plugin rows', () => {
    const plugin = row('storage', 'storage', {})
    const external = { id: 'x', directory: '/v/1', config: {}, source: 'operator' } as TreeRow
    expect(isDirectoryRow(external)).toBe(true)
    expect(isDirectoryRow(plugin)).toBe(false)
    expect(pluginRows([plugin, external])).toEqual([plugin])
  })
})
