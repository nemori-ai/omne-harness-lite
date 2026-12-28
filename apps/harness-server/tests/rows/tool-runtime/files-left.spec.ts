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
import type { DrbId, MemberId, SelectedMember } from '@omne-harness/drb-contract'
import { rootsInDrb } from '../../../src/rows/drb-session/call-roots.ts'
import { carriedOn, withheld } from '../../../src/rows/drb-session/held.ts'
import { directoriesOf } from '../../../src/rows/drb-session/places.ts'
import { filesLeft } from '../../../src/rows/tool-runtime/files-left.ts'

type Limit = 'own' | 'none'
/** `freed`: what a person let of one for reading only be written since: all of it, or a directory in it. */
type Dir = Readonly<{
  path: string
  isReadOnly: boolean
  reads: Limit
  writes: Limit
  isLost: boolean
  freed?: string
}>
const EFFECTS = ['read', 'write'] as const satisfies readonly FileEffect[]
const DRB = 'drb_00000001'
const holds = (root: string, path: string) => segmentsBelow(root, path, 'posix') !== undefined
const freedIn = ({ path, freed }: Dir) => (freed === '' ? path : `${path}${freed ?? ''}`)

const memberOf = ({ path, isReadOnly, reads, writes }: Dir, at: number) => {
  const scope = {
    ...(reads === 'own' ? { read: path } : {}),
    ...(writes === 'own' ? { write: path } : {}),
  }
  return {
    from: [`m${String(at + 1)}` as MemberId],
    within: DRB as DrbId,
    ref: { kind: 'dir', identity: path, ...(isReadOnly ? { scope: { readonly: true } } : {}) },
    role: { name: path, purpose: '' },
    directory: true,
    gave: { state: 'given', roots: [{ directory: path, name: path, writable: true, scope }] },
  } as const satisfies SelectedMember
}

/** What a session that has these attached pins a call to, and what is left of it once some are lost. */
function left(dirs: readonly Dir[]) {
  const members = dirs.map(memberOf)
  const lets = members.filter((_, at) => !dirs[at]!.isReadOnly).map(each => each.gave)
  const marks = members.flatMap(({ from: [id], ref, role: { name }, gave }, at) =>
    dirs[at]!.isReadOnly ? [{ mark: `${DRB}/${id}#1`, ref, name, attached: true, gave, lets }] : [],
  )
  const freed = dirs.flatMap((dir, at) =>
    dir.isReadOnly && dir.freed !== undefined
      ? [
          {
            mark: `${DRB}/m${String(at + 1)}#1`,
            allows: dir.freed === '' ? null : freedIn(dir),
          },
        ]
      : [],
  )
  const stood = { ...directoriesOf({ members }, []), writes: dirs.map(({ path }) => path) }
  const carried = carriedOn(
    marks,
    { carried: [], moves: [{ drb: DRB, entered: false, frees: freed }] },
    DRB,
    stood.writes,
  )
  const { files, places } = withheld(stood, carried, DRB)
  const asked = rootsInDrb(places).map((root, at) =>
    dirs[at]!.isLost ? { root, lost: 'gone' } : { root },
  )
  return { pinned: files as FilesScope, now: filesLeft(files, asked) }
}

/** Whether one for reading only keeps a path from being written: it lies in it, and neither in one attached in it to be written nor in what a person let. */
const shuts = (dirs: readonly Dir[], dir: Dir, path: string): boolean =>
  dir.isReadOnly &&
  holds(dir.path, path) &&
  !(dir.freed !== undefined && holds(freedIn(dir), path)) &&
  !dirs.some(
    ({ path: inner, isReadOnly }) =>
      !isReadOnly && inner !== dir.path && holds(dir.path, inner) && holds(inner, path),
  )

/** Read off the rule, path by path: one that stands lets it, of the deepest over it one stands, and none for reading only shuts it. */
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
  return isLet && stands && (effect === 'read' || !dirs.some(dir => shuts(dirs, dir, path)))
}

const path = (max: number) =>
  fc
    .array(fc.constantFrom('a', 'b'), { minLength: 1, maxLength: max })
    .map(parts => `/${parts.join('/')}`)
const limit = fc.constantFrom<Limit>('own', 'own', 'none')
const dir: fc.Arbitrary<Dir> = fc.record(
  {
    path: path(3),
    isReadOnly: fc.boolean(),
    reads: limit,
    writes: limit,
    isLost: fc.boolean(),
    freed: fc.constantFrom('', '/a', '/b'),
  },
  { requiredKeys: ['path', 'isReadOnly', 'reads', 'writes', 'isLost'] },
)
/** One in another in another, the one between lost, and the innermost for reading only and let of. */
const around = fc
  .tuple(
    dir,
    dir,
    dir,
    fc.constantFrom('a', 'b'),
    fc.constantFrom('a', 'b'),
    fc.array(dir, { maxLength: 1 }),
  )
  .map(([outer, between, inner, one, two, more]): readonly Dir[] => [
    { ...outer, path: '/a', isLost: false },
    { ...between, path: `/a/${one}`, isLost: true },
    { freed: '', ...inner, path: `/a/${one}/${two}`, isReadOnly: true, isLost: false },
    ...more,
  ])
const dirs = fc.oneof(
  { weight: 3, arbitrary: fc.array(dir, { minLength: 1, maxLength: 4 }) },
  { weight: 1, arbitrary: around },
)
const isWrittenAround = (given: readonly Dir[], at: string) =>
  given.some(
    lost =>
      lost.isLost &&
      given.some(
        inner =>
          inner.isReadOnly &&
          inner.freed !== undefined &&
          inner.path !== lost.path &&
          holds(lost.path, inner.path) &&
          holds(freedIn(inner), at),
      ),
  )
const EVERY = ['a', 'b'].flatMap(one =>
  ['', '/a', '/b'].flatMap(two =>
    (two === '' ? ['', '/a'] : ['', '/a', '/b']).map(three => `/${one}${two}${three}`),
  ),
)

describe('what is left of the files of a call when some of its roots are lost', () => {
  it('is what the rule says of every path, and never more than it was pinned to', () => {
    const seen = new Set<string>()
    let writtenAround = 0
    fc.assert(
      fc.property(dirs, path(4), (given, drawn) => {
        const { pinned, now } = left(given)
        for (const at of new Set([drawn, ...given.map(each => each.path)])) {
          for (const effect of EFFECTS) {
            const may = withinScope(now, effect, at, 'posix')
            seen.add(`${effect} ${String(may)}`)
            expect(may, `${effect} ${at}`).toBe(mayTouch(given, effect, at))
            expect(!may || withinScope(pinned, effect, at, 'posix')).toBe(true)
          }
          if (withinScope(now, 'write', at, 'posix') && isWrittenAround(given, at))
            writtenAround += 1
        }
      }),
      { numRuns: 5_000 },
    )
    expect(seen.size).toBe(4)
    expect(writtenAround).toBeGreaterThan(100)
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

  it('writes what a person let of a place for reading only as the session does, while another root is lost', () => {
    const own = { reads: 'own', writes: 'own', isLost: false } as const
    const twice = [
      { path: '/a', ...own, isReadOnly: false },
      { path: '/a/b', ...own, isReadOnly: true, freed: '/a' },
      { path: '/a/b', ...own, isReadOnly: false },
      { path: '/c', ...own, isReadOnly: true, freed: '' },
      { path: '/c', ...own, isReadOnly: false },
    ] as const
    const { pinned, now } = left([
      ...twice,
      { path: '/b', ...own, isReadOnly: false, isLost: true },
    ])
    const writes = (files: FilesScope) =>
      ['/a/x', '/a/b/x', '/a/b/a/x', '/c/x', '/b/x'].filter(at =>
        withinScope(files, 'write', at, 'posix'),
      )
    expect(writes(pinned)).toEqual(['/a/x', '/a/b/a/x', '/c/x', '/b/x'])
    expect(writes(now)).toEqual(['/a/x', '/a/b/a/x', '/c/x'])
  })

  it('lets nothing be written that was not before, in a root that stands inside one that is lost', () => {
    const own = { reads: 'own', writes: 'own', isLost: false } as const
    const { pinned, now } = left([
      { path: '/a', ...own, writes: 'none', isReadOnly: false },
      { path: '/b', ...own, isReadOnly: true, isLost: true },
      { path: '/b/b', ...own, isReadOnly: true, freed: '' },
    ])
    for (const files of [pinned, now])
      expect(withinScope(files, 'write', '/b/b/x', 'posix')).toBe(false)
    expect(withinScope(now, 'read', '/b/b/x', 'posix')).toBe(true)
  })

  it('still writes a root for reading only that a person let of, inside one that is lost, by the one around both', () => {
    const own = { reads: 'own', writes: 'own', isLost: false } as const
    const { pinned, now } = left([
      { path: '/a', ...own, isReadOnly: false },
      { path: '/a/a', ...own, isReadOnly: false, isLost: true },
      { path: '/a/a/b', ...own, isReadOnly: true, freed: '' },
    ])
    const writes = (files: FilesScope) =>
      ['/a/x', '/a/a/x', '/a/a/b', '/a/a/b/x'].filter(at =>
        withinScope(files, 'write', at, 'posix'),
      )
    expect(writes(pinned)).toEqual(['/a/x', '/a/a/x', '/a/a/b', '/a/a/b/x'])
    expect(writes(now)).toEqual(['/a/x', '/a/a/b', '/a/a/b/x'])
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
