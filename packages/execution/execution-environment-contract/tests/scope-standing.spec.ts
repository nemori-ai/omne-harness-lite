import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  excludedBelow,
  filesScopeKey,
  scopeRootOf,
  scopeStanding,
  takesWhole,
  withinScope,
  type ExcludedRoot,
  type FilesScope,
} from '../src/index.ts'

const nested = (root: string) => ({ root, below: 'deepest' }) as const
const whole = (root: string): ExcludedRoot => ({ root, below: 'all' })

/** The directories from the path itself up to the top. */
function upward(path: string): readonly string[] {
  const parts = path.split('/').filter(part => part !== '')
  return parts.map((_, i) => `/${parts.slice(0, parts.length - i).join('/')}`).concat('/')
}

/** The rule read off the SPEC one directory at a time, with no notion of depth or of segments. */
function plainly(
  roots: readonly string[] | undefined,
  excluded: readonly ExcludedRoot[],
  path: string,
): boolean {
  const at = (dir: string, below: ExcludedRoot['below']) =>
    excluded.some(each => each.root === dir && each.below === below)
  const above = upward(path)
  const but = excluded.flatMap(each => (each.below === 'deepest' ? (each.but ?? []) : []))
  if (above.some(dir => at(dir, 'all'))) return false
  for (const dir of above) {
    if (at(dir, 'deepest')) return false
    if ((roots ?? but).includes(dir)) return true
  }
  return roots === undefined
}

// Three names and four levels: random roots lie below one another, and below the paths, often.
const directory = (max: number) =>
  fc
    .array(fc.constantFrom('a', 'b', 'c'), { minLength: 0, maxLength: max })
    .map(parts => `/${parts.join('/')}`)
const roots = fc.option(fc.array(directory(3), { maxLength: 3 }), { nil: undefined })
const giving = fc
  .record({ root: directory(3), but: fc.array(directory(4), { maxLength: 2 }) })
  .map(({ root, but }): ExcludedRoot => ({ ...nested(root), but }))
const excluded = fc.array(fc.oneof(directory(4).map(nested), giving, directory(4).map(whole)), {
  maxLength: 4,
})
const scopeOf = (
  side: readonly string[] | undefined,
  except: readonly ExcludedRoot[],
): FilesScope => ({
  ...(side === undefined ? {} : { write: side }),
  except: { write: except },
})

describe('whether a path lies in a scope that leaves roots out', () => {
  it('answers as a plain walk up from the path does, for any roots nested in any way', () => {
    fc.assert(
      fc.property(roots, excluded, directory(5), (side, except, path) => {
        expect(withinScope(scopeOf(side, except), 'write', path, 'posix')).toBe(
          plainly(side, except, path),
        )
      }),
      { numRuns: 5_000 },
    )
  })

  it('names what the path is out by, and the allowed root it is in by', () => {
    fc.assert(
      fc.property(roots, excluded, directory(5), (side, except, path) => {
        const scope = scopeOf(side, except)
        const standing = scopeStanding(scope, 'write', path, 'posix')
        const root = scopeRootOf(scope, 'write', path, 'posix')
        if (standing.kind === 'excluded') {
          expect(except).toContain(standing.by)
          expect(upward(path)).toContain(standing.by.root)
        }
        if (standing.kind === 'inside' && side !== undefined) {
          const own = upward(path).find(dir => side.includes(dir))
          expect(root).toBe(own)
        } else expect(root).toBeUndefined()
      }),
      { numRuns: 2_000 },
    )
  })

  it('gives the same answers and the same key for one set of roots in any order, given twice or once', () => {
    fc.assert(
      fc.property(fc.array(directory(3), { maxLength: 3 }), excluded, (side, except) => {
        const one = scopeOf(side, except)
        const other = scopeOf([...side, ...side].reverse(), [...except, ...except].reverse())
        expect(filesScopeKey(other)).toEqual(filesScopeKey(one))
      }),
    )
  })

  it('leaves the other side alone', () => {
    const scope: FilesScope = { write: '/w', except: { write: [nested('/w/ref')] } }
    expect(withinScope(scope, 'read', '/w/ref/x', 'posix')).toBe(true)
    expect(withinScope({ except: { read: [whole('/w')] } }, 'read', '/w/x', 'posix')).toBe(false)
    expect(withinScope({ except: { read: [whole('/w')] } }, 'write', '/w/x', 'posix')).toBe(true)
  })

  it('weighs an ordinary excluded root with the allowed ones, and takes out the whole of the other kind', () => {
    const roots = ['/w', '/w/ref/draft']
    const ordinary: FilesScope = { write: roots, except: { write: [nested('/w/ref')] } }
    expect(withinScope(ordinary, 'write', '/w/x', 'posix')).toBe(true)
    expect(withinScope(ordinary, 'write', '/w/ref/x', 'posix')).toBe(false)
    expect(withinScope(ordinary, 'write', '/w/ref/draft/x', 'posix')).toBe(true)
    const source: FilesScope = { write: roots, except: { write: [whole('/w/ref')] } }
    expect(withinScope(source, 'write', '/w/ref/draft/x', 'posix')).toBe(false)
  })

  it('gives back a directory below an excluded root by name on a side that is not limited, and nowhere else', () => {
    const except = {
      write: [{ ...nested('/w/ref'), but: ['/w/ref/draft'] }, nested('/w/ref/draft/x')],
    }
    const at = (path: string, scope: FilesScope = { except }) =>
      withinScope(scope, 'write', path, 'posix')
    expect(at('/w/ref/a')).toBe(false)
    expect(at('/w/ref/draft/a')).toBe(true)
    expect(at('/w/ref/draft/x/a')).toBe(false)
    expect(at('/away')).toBe(true)
    expect(at('/w/ref/draft/a', { write: '/w', except })).toBe(false)
    expect(at('/w/ref/draft/a', { except: { write: [...except.write, whole('/w')] } })).toBe(false)
  })

  it('holds a directory both allowed and excluded as excluded, however each is spelled', () => {
    const scope: FilesScope = { write: ['/w/ref/'], except: { write: [nested('/w//ref')] } }
    expect(withinScope(scope, 'write', '/w/ref/x', 'posix')).toBe(false)
    const windows: FilesScope = { write: 'C:\\W', except: { write: [nested('c:/w/REF')] } }
    expect(withinScope(windows, 'write', 'C:\\w\\ref\\x', 'windows')).toBe(false)
    expect(withinScope(windows, 'write', 'C:\\w\\reference\\x', 'windows')).toBe(true)
  })

  it('lets no path that cannot be told through a side that is not limited but leaves a root out', () => {
    const scope: FilesScope = { except: { write: [nested('/w/ref')] } }
    for (const path of ['/w/x/../ref/a', 'w/ref/a', '/w/\0'])
      expect(scopeStanding(scope, 'write', path, 'posix'), path).toEqual({ kind: 'outside' })
    expect(withinScope({ except: { write: [] } }, 'write', '/w/../x', 'posix')).toBe(true)
  })

  it('takes the whole side out when an excluded root is no plain absolute path', () => {
    for (const root of ['ref', '/w/../ref']) {
      const scope: FilesScope = { write: '/w', except: { write: [nested(root)] } }
      expect(withinScope(scope, 'write', '/w/x', 'posix'), root).toBe(false)
    }
  })
})

it('finds an excluded root below a path that is taken whole, or the path itself', () => {
  const by = nested('/w/a/ref')
  const scope: FilesScope = { write: '/w', except: { write: [by] } }
  expect(excludedBelow(scope, 'write', '/w/a', 'posix')).toBe(by)
  expect(excludedBelow(scope, 'write', '/w/a/ref', 'posix')).toBe(by)
  expect(excludedBelow(scope, 'write', '/w/a/ref/x', 'posix')).toBeUndefined()
  expect(excludedBelow(scope, 'write', '/w/b', 'posix')).toBeUndefined()
  expect(excludedBelow(scope, 'read', '/w/a', 'posix')).toBeUndefined()
})

it('takes the whole of its path with a move and with a removal that goes down, not with a search or a list, which go round what is left out', () => {
  expect(takesWhole('move', false)).toBe(true)
  expect(takesWhole('remove', true)).toBe(true)
  expect(takesWhole('remove', false)).toBe(false)
  expect(takesWhole('search', true)).toBe(false)
  expect(takesWhole('list', true)).toBe(false)
})

it('tells scopes apart by what they leave out and how, and not by the words that go with it', () => {
  const key = (...except: ExcludedRoot[]) => filesScopeKey({ except: { write: except } })
  expect(key(nested('/w'))).not.toEqual(key(whole('/w')))
  expect(key(nested('/w'))).not.toEqual(key(nested('/v')))
  expect(key(nested('/w'))).not.toEqual(filesScopeKey({ except: { read: [nested('/w')] } }))
  expect(key()).toEqual(filesScopeKey({}))
  expect(key({ ...nested('/w'), but: ['/w/a'] })).not.toEqual(key(nested('/w')))
  expect(key({ root: '/w', below: 'all', why: 'x', instead: '/v' })).toEqual(key(whole('/w')))
})
