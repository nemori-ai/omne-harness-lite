import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cachePathFor, childEnv, compileCacheDir } from '../src/compile-cache.ts'

describe('compile cache directory', () => {
  it('uses OMNE_COMPILE_CACHE_DIR when set', () => {
    expect(compileCacheDir({ OMNE_COMPILE_CACHE_DIR: '/custom/cache' })).toBe('/custom/cache')
  })

  it('prefers the same OS user cache over a changed HOME', () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'compile-cache-home-')))
    try {
      const dir = compileCacheDir({ HOME: home, USERPROFILE: home })
      const userHome = (() => {
        try {
          return userInfo().homedir
        } catch {
          return homedir()
        }
      })()
      if (userHome !== home) expect(dir.startsWith(userHome)).toBe(true)
      expect(dir.startsWith(home)).toBe(false)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('places the cache by platform', () => {
    expect(cachePathFor('darwin', '/u', {})).toBe('/u/Library/Caches/omne-harness/compile')
    expect(cachePathFor('win32', '/u', { LOCALAPPDATA: '/l' })).toBe('/l/omne-harness/compile')
    expect(cachePathFor('win32', '/u', {})).toBe('/u/omne-harness/compile')
    expect(cachePathFor('linux', '/u', { XDG_CACHE_HOME: '/x' })).toBe('/x/omne-harness/compile')
    expect(cachePathFor('linux', '/u', {})).toBe('/u/.cache/omne-harness/compile')
  })

  it('passes NODE_COMPILE_CACHE to children unless it is already set', () => {
    expect(childEnv({ OMNE_COMPILE_CACHE_DIR: '/x' })).toEqual({
      OMNE_COMPILE_CACHE_DIR: '/x',
      NODE_COMPILE_CACHE: '/x',
    })
    expect(childEnv({ NODE_COMPILE_CACHE: '/y' })).toEqual({ NODE_COMPILE_CACHE: '/y' })
  })
})
