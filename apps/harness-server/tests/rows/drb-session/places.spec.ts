import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  readsOnly,
  type DrbId,
  type GivenMark,
  type Json,
  type MemberId,
  type SelectedMember,
} from '@omne-harness/drb-contract'
import {
  segmentsBelow,
  withinScope,
  type FileEffect,
} from '@omne-harness/execution-environment-contract'
import type { CarriedMark, DrbPlace, FilesReach } from '@omne-harness/session-adapters'
import {
  CARRIED_LIMIT,
  carriedOn,
  whyUnwritable,
  withheld,
} from '../../../src/rows/drb-session/held.ts'
import { directoriesOf } from '../../../src/rows/drb-session/places.ts'

type Wide = 'own' | 'no limit'
/** One directory of a selection: where it is, whether it is for reading only, how far its kind lets writes and reads go, and a directory its kind keeps from being written whatever else is there. */
type Dir = Readonly<{
  path: string
  readonly?: boolean
  writes?: Wide
  reads?: Wide
  source?: string
}>

const DRB = 'drb_00000001' as DrbId
const AWAY = { state: 'unread', reason: 'its owner is away' } as const

function member(dir: Dir, at: number, answers = true): SelectedMember {
  const { path, readonly = false, writes = 'own', reads = 'own', source } = dir
  const except = source === undefined ? {} : { except: { write: [{ root: source, below: 'all' }] } }
  const scope = {
    ...(reads === 'own' ? { read: path } : {}),
    ...(writes === 'own' ? { write: path } : {}),
    ...except,
  } as Json
  return {
    from: [`m${String(at + 1)}` as MemberId],
    within: DRB,
    ref: { kind: 'dir', identity: path, ...(readonly ? { scope: { readonly: true } } : {}) },
    role: { name: `role ${path}`, purpose: '' },
    directory: true,
    ...(source === undefined ? {} : { bars: true as const }),
    gave: answers
      ? { state: 'given', roots: [{ directory: path, name: path, writable: true, scope }] }
      : AWAY,
  }
}
const all = (dirs: readonly Dir[], silent: readonly number[] = []) => ({
  members: dirs.map((dir, at) => member(dir, at, !silent.includes(at))),
})

type Now = Readonly<{ carried: readonly CarriedMark[]; places: readonly DrbPlace[] }>
const NOTHING: Now = { carried: [], places: [] }
/** What a session that selects them may reach at one step, after the step before: each marked when all of them were there. */
function stepped({ members }: ReturnType<typeof all>, before: Now = NOTHING) {
  const reads = ({ ref }: SelectedMember) => readsOnly(ref)
  const lets = members.filter(each => !reads(each)).map(each => each.gave)
  const given = members.flatMap((each): GivenMark[] => {
    const [id] = each.from
    const said = { ref: each.ref, name: each.role.name, attached: true, gave: each.gave }
    return [
      ...(reads(each) ? [{ mark: `${DRB}/${id!}#1`, ...said, lets }] : []),
      ...(each.bars === true ? [{ mark: `${DRB}/${id!}#bars`, ...said, lets: [] }] : []),
    ]
  })
  const { places, files, unanswered } = directoriesOf({ members }, before.places)
  const writes = places.flatMap(each => (each.state === 'usable' ? [each.directory] : []))
  const carried = carriedOn(given, { carried: before.carried, moves: [] }, DRB, writes)
  return { unanswered, carried, ...withheld({ places, files, writes }, carried, DRB) }
}
const within = (files: FilesReach, effect: FileEffect, path: string) =>
  withinScope(files, effect, path, 'posix')
const holds = (root: string, path: string) => segmentsBelow(root, path, 'posix') !== undefined

/** Whether a path may be written, read off the rules one by one, for directories that all answered. */
function writableBy(dirs: readonly Dir[], path: string): boolean {
  if (dirs.some(({ source }) => source !== undefined && holds(source, path))) return false
  const given = dirs.some(
    dir => dir.readonly !== true && (dir.writes === 'no limit' || holds(dir.path, path)),
  )
  const lets = (outer: string) =>
    dirs.some(
      ({ path: inner, readonly }) =>
        readonly !== true && inner !== outer && holds(outer, inner) && holds(inner, path),
    )
  const shut = dirs.some(dir => dir.readonly === true && holds(dir.path, path) && !lets(dir.path))
  return given && !shut
}

// One-letter names three deep: directories lie in one another often, and as long as their depth.
const path = (max: number) =>
  fc
    .array(fc.constantFrom('a', 'b'), { minLength: 1, maxLength: max })
    .map(parts => `/${parts.join('/')}`)
const wide = fc.constantFrom<Wide>('own', 'own', 'no limit')
const dir: fc.Arbitrary<Dir> = fc.record(
  { path: path(3), readonly: fc.boolean(), writes: wide, reads: wide, source: path(3) },
  { requiredKeys: ['path', 'readonly', 'writes', 'reads'] },
)
const dirs = fc.array(dir, { maxLength: 4 })
const RUNS = { numRuns: 3_000 }

describe('how far file requests reach over the places of a DRB together', () => {
  it('is what the rules say path by path, for directories lying in one another in any way', () => {
    const seen = new Set<boolean>()
    fc.assert(
      fc.property(dirs, path(4), (given, at) => {
        const { files } = stepped(all(given))
        const writable = writableBy(given, at)
        seen.add(writable)
        expect(within(files, 'write', at)).toBe(writable)
        const readable = given.some(each => each.reads === 'no limit' || holds(each.path, at))
        expect(within(files, 'read', at)).toBe(readable)
      }),
      RUNS,
    )
    expect(seen.size).toBe(2)
  })

  it('never grows when any of them stop answering, now or for some steps, whether or not they ever answered', () => {
    const lost = fc.array(fc.nat(3), { maxLength: 4 })
    fc.assert(
      fc.property(dirs, lost, lost, path(4), (given, first, second, at) => {
        const whole = stepped(all(given))
        const once = stepped(all(given, first), whole)
        const again = stepped(all(given, second), once)
        const unheard = stepped(all(given, first))
        for (const effect of ['read', 'write'] as const) {
          const full = within(whole.files, effect, at)
          for (const less of [once, again])
            expect(!within(less.files, effect, at) || full).toBe(true)
          expect(!within(unheard.files, effect, at) || full).toBe(true)
        }
      }),
      RUNS,
    )
  })

  it('keeps the first the main place, whatever each of them answers', () => {
    fc.assert(
      fc.property(dirs, fc.array(fc.nat(3)), (given, silent) => {
        const { places } = directoriesOf(all(given, silent), [])
        expect(places.filter(each => each.main).map(each => each.member)).toEqual(
          given.length === 0 ? [] : ['m1'],
        )
      }),
    )
  })

  it('is nothing at all without a place', () => {
    expect(directoriesOf(all([]), [])).toEqual({
      places: [],
      unanswered: [],
      files: { read: [], write: [] },
    })
  })

  it('gives back a directory to write inside one for reading only, limited or not', () => {
    const inside = [{ path: '/lib', readonly: true }, { path: '/lib/pkg' }]
    for (const writes of ['own', 'no limit'] as const) {
      const { files } = stepped(all([{ path: '/app', writes }, ...inside]))
      const at = (path: string) => within(files, 'write', path)
      expect([at('/app/x'), at('/lib/x'), at('/lib/pkg/x')], writes).toEqual([true, false, true])
      expect(at('/else')).toBe(writes === 'no limit')
    }
  })
})

describe('a place for reading only that does not answer', () => {
  const given = [
    { path: '/shop', writes: 'no limit' },
    { path: '/docs', readonly: true },
  ] as const

  it('still keeps its last directory from being written, step after step', () => {
    let before: Now = stepped(all(given))
    for (let step = 0; step < 3; step += 1) {
      const now = stepped(all(given, [1]), before)
      expect(now.unwritable).toBeUndefined()
      expect(now.places[1]).toMatchObject({ member: 'm2', writable: false, ...AWAY })
      expect([within(now.files, 'write', '/docs/a'), within(now.files, 'write', '/x')]).toEqual([
        false,
        true,
      ])
      before = now
    }
  })

  it('leaves nothing to write when where it is was never told, and says which it is', () => {
    const now = stepped(all(given, [1]))
    expect(now.files.write).toEqual([])
    expect(now.unwritable).toContain('which directory role /docs keeps from being written')
    expect(stepped(all(given, [1]), now).files.write).toEqual([])
    expect(stepped(all(given), now).unwritable).toBeUndefined()
    expect(within(stepped(all(given), now).files, 'write', '/x')).toBe(true)
  })
})

describe('a place that keeps another directory from being written, and does not answer', () => {
  const given = [
    { path: '/shop', writes: 'no limit' },
    { path: '/copy', source: '/shop/src' },
  ] as const

  it('still keeps what it kept, step after step, and leaves nothing to write when that was never told', () => {
    let before: Now = stepped(all(given))
    for (let step = 0; step < 3; step += 1) {
      const now = stepped(all(given, [1]), before)
      const at = (path: string) => within(now.files, 'write', path)
      expect([now.unwritable, at('/shop/src/a'), at('/shop/a')]).toEqual([undefined, false, true])
      before = now
    }
    const never = stepped(all(given, [1]))
    expect(never.files.write).toEqual([])
    expect(never.unwritable).toContain('which directory role /copy keeps from being written')
    expect(stepped(all(given, [1]), never).files.write).toEqual([])
  })

  it('takes only itself away when its kind says it keeps nothing', () => {
    const { files, unwritable } = stepped(all([{ path: '/shop' }, { path: '/docs' }], [1]))
    expect(unwritable).toBeUndefined()
    expect(within(files, 'write', '/shop/a')).toBe(true)
  })
})

describe('the marks a session keeps from elsewhere', () => {
  const from = (at: number, freed = false): CarriedMark => ({
    mark: `drb_00000009/m${String(at + 1)}#1`,
    name: `ref ${String(at)}`,
    roots: [{ root: `/ref/${String(at)}` }],
    ...(freed ? { freed: true } : {}),
  })
  const standing = { files: {}, places: [], writes: [] }
  const kept = (count: number, freed = 0) =>
    withheld(
      standing,
      Array.from({ length: count }, (_, at) => from(at, at < freed)),
      DRB,
    )

  it('are taken out up to the most there may be, then nothing is written, and it says which to let go of', () => {
    const most = kept(CARRIED_LIMIT)
    expect(most.unwritable).toBeUndefined()
    expect([within(most.files, 'write', '/ref/7/a'), within(most.files, 'write', '/x')]).toEqual([
      false,
      true,
    ])
    const over = kept(CARRIED_LIMIT + 2)
    expect(over.files.write).toEqual([])
    expect(over.unwritable).toContain('lets go of 2 of them, for example ref 0, ref 1')
    expect(kept(CARRIED_LIMIT + 2, 2).unwritable).toBeUndefined()
  })

  it('are let go of until the session comes again to the DRB they were found through', () => {
    const mark = `${DRB}/m1#1`
    const gave = { state: 'given', roots: [{ directory: '/ref', name: 'ref', writable: true }] }
    const given = [{ mark, ref: { kind: 'x', identity: 'ref' }, name: 'ref', gave, lets: [] }]
    const all = [{ mark, allows: null }]
    const some = [{ mark, allows: '/ref/in' }]
    const here = { drb: DRB, entered: false, frees: [] }
    const away = { drb: null, entered: false, frees: [] }
    const back = { drb: DRB, entered: true, frees: [] }
    const after = (before: Partial<CarriedMark>, ...moves: object[]) => {
      const carried = [{ mark, name: 'ref', ...before }]
      const [now] = carriedOn(given as never, { carried, moves: moves as never }, DRB, [])
      return [now?.freed === true, now?.allows ?? []]
    }
    expect(after({}, { ...away, frees: all })).toEqual([true, []])
    expect(after({ freed: true }, away)).toEqual([true, []])
    expect(after({}, { ...away, frees: all }, back)).toEqual([false, []])
    expect(after({ freed: true }, back, away)).toEqual([false, []])
    expect(after({}, { ...back, frees: all })).toEqual([false, []])
    expect(after({}, back, { ...here, frees: all })).toEqual([true, []])
    expect(after({}, { ...away, frees: some }, back)).toEqual([false, ['/ref/in']])
  })

  it('are read with the same reason nothing is written, for a person', () => {
    const marks = Array.from({ length: CARRIED_LIMIT + 2 }, (_, at) => from(at))
    const { roots: _never, ...untold } = from(0)
    expect(whyUnwritable(marks, DRB)).toEqual({ why: 'too-many', kept: 258, most: 256 })
    expect(whyUnwritable(marks.slice(2), DRB)).toBeUndefined()
    expect(whyUnwritable([...marks, untold], DRB)).toEqual({ why: 'untold', name: 'ref 0' })
    expect(whyUnwritable([{ ...untold, freed: true }], DRB)).toBeUndefined()
  })

  it('leave a place to be written as far as the rest of what is attached lets it be, whatever its own mark says', () => {
    const [app, ref] = ['/app', '/app/ref'].map((directory, at) => ({
      ...stepped(all([{ path: directory, readonly: at === 1 }])).places[0]!,
      member: `m${String(at + 1)}`,
    }))
    const at = { files: { write: '/app' }, places: [app!, ref!], writes: ['/app'] }
    const writable = (marks: readonly CarriedMark[]) =>
      withheld(at, marks, DRB).places.map(each => each.writable)
    const mark = { mark: `${DRB}/m2#1`, name: 'ref', roots: [{ root: '/app/ref' }] }
    expect(writable([mark])).toEqual([true, false])
    expect(writable([{ ...mark, freed: true }])).toEqual([true, true])
  })

  it('keep every directory they are of from being written, also one that another of them lets be', () => {
    const at = { files: { write: '/app' }, places: [], writes: ['/app'] }
    const outer = {
      mark: `${DRB}/m1#1`,
      name: 'ref',
      roots: [{ root: '/app/ref' }],
      lets: ['/app/ref/in/deep', '/app/ref/free'],
    }
    const two = {
      mark: `${DRB}/m2#1`,
      name: 'two',
      roots: [{ root: '/app/ref/in' }, { root: '/app/more' }],
    }
    const { files } = withheld(at, [outer, two], DRB)
    const writes = ['/app/x', '/app/ref/free/x', '/app/ref/x', '/app/ref/in/deep/x', '/app/more/x']
    expect(writes.filter(path => withinScope(files, 'write', path, 'posix'))).toEqual([
      '/app/x',
      '/app/ref/free/x',
    ])
  })

  it('say which directory, why it is and what to change instead, as long as nothing in it may be written', () => {
    const why = { why: 'its work is in a copy', instead: '/copy' }
    const marks = [{ ...from(1), roots: [{ root: '/src', ...why }] }]
    const { files } = withheld(standing, marks, DRB)
    expect(files.except?.write).toEqual([{ root: '/src', below: 'all', ...why }])
  })
})

describe('the places of a DRB as a session is told them', () => {
  it('say of a directory that it can be written only when all of them together let it', () => {
    const { places } = stepped(
      all([
        { path: '/shop' },
        { path: '/shop', readonly: true },
        { path: '/docs' },
        { path: '/docs/src' },
        { path: '/copy', source: '/docs/src' },
      ]),
    )
    expect(places.map(({ member, writable }) => [member, writable])).toEqual([
      ['m1', false],
      ['m2', false],
      ['m3', true],
      ['m4', false],
      ['m5', true],
    ])
  })

  it('name a member that gives no directory only when it did not answer', () => {
    const asset = (gave: SelectedMember['gave'], at: number): SelectedMember => {
      const { directory: _directory, ...plain } = member({ path: '/x' }, at)
      return { ...plain, role: { name: `asset ${String(at)}`, purpose: '' }, gave }
    }
    const members = [asset({ state: 'nothing' }, 0), asset(AWAY, 1)]
    expect(directoriesOf({ members }, [])).toMatchObject({
      places: [],
      unanswered: [{ member: 'm2', name: 'asset 1', reason: 'its owner is away' }],
    })
  })
})
