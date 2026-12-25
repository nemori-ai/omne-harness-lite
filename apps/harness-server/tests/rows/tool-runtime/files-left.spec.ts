import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  excludedBelow,
  scopeStanding,
  segmentsBelow,
  withinScope,
  type FileEffect,
  type FilesScope,
} from '@omne-harness/execution-environment-contract'
import type { DrbPlace } from '@omne-harness/session-adapters'
import { rootsInDrb } from '../../../src/rows/drb-session/call-roots.ts'
import { joinedReach } from '../../../src/rows/drb-session/places.ts'
import { filesLeft } from '../../../src/rows/tool-runtime/files-left.ts'

type Limit = 'own' | 'none'
type Dir = Readonly<{
  path: string
  isReadOnly: boolean
  reads: Limit
  writes: Limit
  isLost: boolean
}>
const EFFECTS = ['read', 'write'] as const satisfies readonly FileEffect[]
const holds = (root: string, path: string) => segmentsBelow(root, path, 'posix') !== undefined

const placeOf = ({ path, isReadOnly, reads, writes }: Dir, at: number) => {
  const files = {
    ...(reads === 'own' ? { read: path } : {}),
    ...(writes === 'own' ? { write: path } : {}),
  }
  const head = { member: `m${String(at + 1)}`, name: path, purpose: '', main: at === 0 }
  const ref = { kind: 'dir', identity: path, ...(isReadOnly ? { scope: { readonly: true } } : {}) }
  return {
    ...head,
    state: 'usable',
    writable: !isReadOnly,
    directory: path,
    files,
    ref,
  } as const satisfies DrbPlace
}

function left(dirs: readonly Dir[]) {
  const places = dirs.map(placeOf)
  const { files } = joinedReach(
    places.map((place, at) => ({ place, readonly: dirs[at]!.isReadOnly, told: true })),
  )
  const asked = rootsInDrb(places).map((root, at) =>
    dirs[at]!.isLost ? { root, lost: 'gone' } : { root },
  )
  return { pinned: files as FilesScope, now: filesLeft(files, asked) }
}

/** Read off the rule, path by path: one that stands lets it, and of the deepest over it one stands and none is for reading only. */
function mayTouch(dirs: readonly Dir[], effect: FileEffect, path: string): boolean {
  const over = dirs.filter(dir => holds(dir.path, path))
  const depth = Math.max(...over.map(dir => dir.path.length))
  const home = over.filter(dir => dir.path.length === depth)
  const limitOf = (dir: Dir) => (effect === 'read' ? dir.reads : dir.writes)
  const isLet = dirs.some(
    dir =>
      !dir.isLost &&
      (effect === 'read' || !dir.isReadOnly) &&
      (limitOf(dir) === 'none' || holds(dir.path, path)),
  )
  const stands = home.length === 0 || home.some(dir => !dir.isLost)
  return isLet && stands && (effect === 'read' || !home.some(dir => dir.isReadOnly))
}

const path = (max: number) =>
  fc
    .array(fc.constantFrom('a', 'b'), { minLength: 1, maxLength: max })
    .map(parts => `/${parts.join('/')}`)
const limit = fc.constantFrom<Limit>('own', 'own', 'none')
const dir: fc.Arbitrary<Dir> = fc.record({
  path: path(3),
  isReadOnly: fc.boolean(),
  reads: limit,
  writes: limit,
  isLost: fc.boolean(),
})
const dirs = fc.array(dir, { minLength: 1, maxLength: 4 })
const EVERY = ['a', 'b'].flatMap(one =>
  ['', '/a', '/b'].flatMap(two =>
    (two === '' ? ['', '/a'] : ['', '/a', '/b']).map(three => `/${one}${two}${three}`),
  ),
)

describe('what is left of the files of a call when some of its roots are lost', () => {
  it('is what the rule says of every path, and never more than it was pinned to', () => {
    const seen = new Set<string>()
    fc.assert(
      fc.property(dirs, path(4), (given, at) => {
        const { pinned, now } = left(given)
        for (const effect of EFFECTS) {
          const may = withinScope(now, effect, at, 'posix')
          seen.add(`${effect} ${String(may)}`)
          expect(may, `${effect} ${at}`).toBe(mayTouch(given, effect, at))
          expect(!may || withinScope(pinned, effect, at, 'posix')).toBe(true)
        }
      }),
      { numRuns: 5_000 },
    )
    expect(seen.size).toBe(4)
  })

  it('lets a whole tree be taken only when nothing in it is out', () => {
    fc.assert(
      fc.property(dirs, path(2), (given, at) => {
        const { now } = left(given)
        const isWhole =
          withinScope(now, 'write', at, 'posix') &&
          excludedBelow(now, 'write', at, 'posix') === undefined
        const inIt = EVERY.filter(each => holds(at, each))
        if (isWhole) expect(inIt.every(each => mayTouch(given, 'write', each))).toBe(true)
      }),
      { numRuns: 3_000 },
    )
  })

  it('is what was pinned, itself, while every one stands', () => {
    const { pinned, now } = left([
      { path: '/a', isReadOnly: true, reads: 'own', writes: 'none', isLost: false },
      { path: '/a/b', isReadOnly: false, reads: 'none', writes: 'own', isLost: false },
    ])
    expect(now).toBe(pinned)
  })

  it('says why a directory is out', () => {
    const own = { isReadOnly: false, reads: 'own', writes: 'own' } as const
    const { now } = left([
      { path: '/a', ...own, isLost: false },
      { path: '/a/b', ...own, isLost: true },
    ])
    for (const effect of EFFECTS)
      expect(scopeStanding(now, effect, '/a/b/x', 'posix')).toEqual({
        kind: 'excluded',
        by: { root: '/a/b', below: 'deepest', why: 'gone' },
      })
  })
})
