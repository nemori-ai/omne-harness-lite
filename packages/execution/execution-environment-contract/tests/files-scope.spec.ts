import { describe, expect, it } from 'vitest'
import {
  fileEffects,
  filesScopeKey,
  scopeRootOf,
  scopeRoots,
  segmentsBelow,
  windowsPathSegments,
  withinScope,
  type FilesScope,
} from '../src/index.ts'

const blog: FilesScope = { read: '/home/a', write: '/home/a/blog' }

describe('a side with several roots allows the union of what lies below each', () => {
  const several: FilesScope = { read: ['/w/a', '/w/b', '/w/a/deep'], write: ['/w/b'] }

  it('holds a path below any root and refuses one below none', () => {
    expect(withinScope(several, 'read', '/w/a/x', 'posix')).toBe(true)
    expect(withinScope(several, 'read', '/w/b/x', 'posix')).toBe(true)
    expect(withinScope(several, 'read', '/w/c/x', 'posix')).toBe(false)
    expect(withinScope(several, 'read', '/w', 'posix')).toBe(false)
    expect(withinScope(several, 'write', '/w/a/x', 'posix')).toBe(false)
    expect(withinScope(several, 'write', '/w/b/x', 'posix')).toBe(true)
  })

  it('names the root a path falls under, the deepest when several hold it', () => {
    expect(scopeRootOf(several, 'read', '/w/a/x', 'posix')).toBe('/w/a')
    expect(scopeRootOf(several, 'read', '/w/a/deep/x', 'posix')).toBe('/w/a/deep')
    expect(scopeRootOf(several, 'read', '/w/a/deep', 'posix')).toBe('/w/a/deep')
    expect(scopeRootOf(several, 'read', '/w/c', 'posix')).toBeUndefined()
    expect(scopeRootOf({}, 'read', '/w/c', 'posix')).toBeUndefined()
  })

  it('names the deepest root whatever the order the roots are given in', () => {
    const roots = ['/w/a', '/w/a/deep', '/w/a/deep/er', '/w/b']
    for (const order of [roots, roots.toReversed(), [roots[1]!, roots[0]!, roots[3]!, roots[2]!]]) {
      expect(scopeRootOf({ read: order }, 'read', '/w/a/deep/er/x', 'posix')).toBe('/w/a/deep/er')
      expect(scopeRootOf({ write: order }, 'write', '/w/a/deep/x', 'posix')).toBe('/w/a/deep')
      expect(scopeRootOf({ read: order }, 'read', '/w/a/x', 'posix')).toBe('/w/a')
    }
    expect(scopeRootOf({ read: ['C:\\w', 'c:\\w\\d'] }, 'read', 'C:\\W\\D\\x', 'windows')).toBe(
      'c:\\w\\d',
    )
  })

  it('keeps the root that comes first when two hold a path equally deep, however each is spelled', () => {
    for (const roots of [
      ['/w/a', '/w/a/'],
      ['/w//a', '/w/a'],
      ['/w/a', '/w/./a'],
    ] as const) {
      expect(scopeRootOf({ read: roots }, 'read', '/w/a/x', 'posix'), String(roots)).toBe(roots[0])
      expect(scopeRootOf({ read: [...roots].reverse() }, 'read', '/w/a/x', 'posix')).toBe(
        roots[roots.length - 1],
      )
    }
  })

  it('allows nothing on a side with no root at all, unlike a side left out', () => {
    expect(withinScope({ read: [] }, 'read', '/w/a', 'posix')).toBe(false)
    expect(withinScope({ read: [] }, 'write', '/w/a', 'posix')).toBe(true)
    expect(scopeRoots({ read: [] }, 'read')).toEqual([])
    expect(scopeRoots({ read: [] }, 'write')).toBeUndefined()
  })

  it('gives each root once and one root as itself', () => {
    expect(scopeRoots({ read: '/w/a' }, 'read')).toEqual(['/w/a'])
    expect(scopeRoots({ read: ['/w/a', '/w/b', '/w/a'] }, 'read')).toEqual(['/w/a', '/w/b'])
  })

  it('tells scopes apart by their roots and not by the order or the spelling of one root', () => {
    expect(filesScopeKey(undefined)).toBeNull()
    expect(filesScopeKey({})).toEqual([null, null, null, null])
    expect(filesScopeKey({ read: '/w/a' })).toEqual(['/w/a', null, null, null])
    expect(filesScopeKey({ read: ['/w/a'] })).toEqual(filesScopeKey({ read: '/w/a' }))
    expect(filesScopeKey({ write: ['/w/b', '/w/a', '/w/b'] })).toEqual(
      filesScopeKey({ write: ['/w/a', '/w/b'] }),
    )
    expect(filesScopeKey({ read: ['/w/a', '/w/b'] })).not.toEqual(filesScopeKey({ read: '/w/a' }))
    expect(filesScopeKey({ read: [] })).not.toEqual(filesScopeKey({}))
    expect(filesScopeKey({ write: '/w/b' })).toEqual([null, '/w/b', null, null])
    expect(filesScopeKey({ read: '/w/a', write: ['/w/c', '/w/b'] })).toEqual([
      '/w/a',
      ['/w/b', '/w/c'],
      null,
      null,
    ])
  })
})

describe('whether a path lies in a files scope, by segments only', () => {
  it('lets anything through on a side with no root', () => {
    expect(withinScope({}, 'read', '/etc/passwd', 'posix')).toBe(true)
    expect(withinScope({ read: '/home/a' }, 'write', '/etc/passwd', 'posix')).toBe(true)
  })

  it('takes the root of the effect: reads below the read root, writes below the write root', () => {
    expect(withinScope(blog, 'read', '/home/a/notes.txt', 'posix')).toBe(true)
    expect(withinScope(blog, 'write', '/home/a/notes.txt', 'posix')).toBe(false)
    expect(withinScope(blog, 'write', '/home/a/blog/post.md', 'posix')).toBe(true)
    expect(withinScope(blog, 'write', '/home/a/blog', 'posix')).toBe(true)
  })

  it('is not fooled by a sibling with the same prefix, `..`, a relative path or a NUL', () => {
    for (const path of [
      '/home/a/blogger/x',
      '/home/a/blog/../x',
      'home/a/blog/x',
      '/home/a/blog/\0x',
    ])
      expect(withinScope(blog, 'write', path, 'posix'), path).toBe(false)
    expect(withinScope(blog, 'write', '/home/a/blog/./x', 'posix')).toBe(true)
    expect(withinScope(blog, 'write', '/home//a/blog/x', 'posix')).toBe(true)
  })

  it('gives the segments below the root, in their own case on Windows', () => {
    expect(segmentsBelow('/home/a', '/home/a/b/c', 'posix')).toEqual(['b', 'c'])
    expect(segmentsBelow('/home/a', '/home/a', 'posix')).toEqual([])
    expect(segmentsBelow('/home/a', '/home', 'posix')).toBeUndefined()
    expect(segmentsBelow('C:\\Users\\a', 'c:/users/A/New File.txt', 'windows')).toEqual([
      'New File.txt',
    ])
    expect(segmentsBelow('C:\\Users\\a', 'D:\\Users\\a\\x', 'windows')).toBeUndefined()
    expect(segmentsBelow('/home/a', '/home/A/x', 'posix')).toBeUndefined()
  })

  it('refuses Windows paths that are not plain absolute ones', () => {
    expect(windowsPathSegments('relative\\x')).toEqual({ ok: false, refusal: 'form' })
    expect(windowsPathSegments('C:\\a\\..\\b')).toEqual({ ok: false, refusal: 'parent' })
    expect(windowsPathSegments('C:\\a\\con')).toEqual({ ok: false, refusal: 'form' })
    expect(windowsPathSegments('C:\\a\\x:stream')).toEqual({ ok: false, refusal: 'form' })
    expect(windowsPathSegments('C:\\a\\trailing.')).toEqual({ ok: false, refusal: 'form' })
    expect(withinScope({ write: 'C:\\a' }, 'write', 'C:\\a\\..\\b', 'windows')).toBe(false)
    expect(windowsPathSegments('xC:\\a')).toEqual({ ok: false, refusal: 'form' })
    expect(windowsPathSegments('C:\\a\\com1')).toEqual({ ok: false, refusal: 'form' })
    for (const name of ['icon', 'comx', 'lptx', 'console.log'])
      expect(windowsPathSegments(`C:\\a\\${name}`), name).toEqual({
        ok: true,
        drive: 'C:',
        segments: ['a', name],
      })
  })

  it('drops empty and `.` segments, and refuses a root or path that is not absolute or is shorter', () => {
    expect(segmentsBelow('/a', '/a/./b//c', 'posix')).toEqual(['b', 'c'])
    expect(segmentsBelow('C:\\a', 'C:\\a\\.\\b\\\\c', 'windows')).toEqual(['b', 'c'])
    expect(segmentsBelow('a/b', '/a/b/c', 'posix')).toBeUndefined()
    expect(segmentsBelow('C:\\a\\b', 'C:\\a', 'windows')).toBeUndefined()
    expect(segmentsBelow('/a/b', '/a', 'posix')).toBeUndefined()
  })
})

it('limits reads by the read root and writes by the write root; a move writes its source and its target, a copy reads its source', () => {
  // execution SPEC: reads are read, stat, list and search; writes are write, remove and mkdir.
  expect(fileEffects).toEqual({
    read: { path: 'read' },
    stat: { path: 'read' },
    list: { path: 'read' },
    search: { path: 'read' },
    recoverBatch: { path: 'read' },
    listKept: { path: 'read' },
    readKept: { path: 'read' },
    write: { path: 'write' },
    mkdir: { path: 'write' },
    remove: { path: 'write' },
    commitBatch: { path: 'write' },
    move: { path: 'write', target: 'write' },
    copy: { path: 'read', target: 'write' },
  })
  expect(Object.isFrozen(fileEffects)).toBe(true)
})
