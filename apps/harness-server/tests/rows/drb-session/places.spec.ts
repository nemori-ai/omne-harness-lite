import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  DRB_KIND,
  type DrbId,
  type Json,
  type MemberId,
  type SelectedMember,
} from '@omne-harness/drb-contract'
import {
  segmentsBelow,
  withinScope,
  type FileEffect,
} from '@omne-harness/execution-environment-contract'
import type { DrbPlace, FilesReach } from '@omne-harness/session-adapters'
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
    within: 'drb_00000001' as DrbId,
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
const within = (files: FilesReach, effect: FileEffect, path: string) =>
  withinScope(files, effect, path, 'linux')
const holds = (root: string, path: string) => segmentsBelow(root, path, 'linux') !== undefined

/** Whether a path may be written, read off the rules one by one, for directories that all answered. */
function writableBy(dirs: readonly Dir[], path: string): boolean {
  if (dirs.some(({ source }) => source !== undefined && holds(source, path))) return false
  const given = dirs.some(
    dir => dir.readonly !== true && (dir.writes === 'no limit' || holds(dir.path, path)),
  )
  const around = dirs.filter(dir => holds(dir.path, path))
  const deepest = Math.max(...around.map(dir => dir.path.length))
  return given && !around.some(dir => dir.path.length === deepest && dir.readonly === true)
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
        const { files } = directoriesOf(all(given), [])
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
        const whole = directoriesOf(all(given), [])
        const once = directoriesOf(all(given, first), whole.places)
        const again = directoriesOf(all(given, second), once.places)
        const unheard = directoriesOf(all(given, first), [])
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
      const { files } = directoriesOf(all([{ path: '/app', writes }, ...inside]), [])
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

  it('still keeps its last directory from being written, step after step, and opens when the mark is gone', () => {
    const { places } = directoriesOf(all(given), [])
    let before: readonly DrbPlace[] = places
    for (let step = 0; step < 3; step += 1) {
      const now = directoriesOf(all(given, [1]), before)
      expect(now.unwritable).toBeUndefined()
      expect(now.places[1]).toEqual({
        member: 'm2',
        name: 'role /docs',
        purpose: '',
        main: false,
        writable: false,
        ...AWAY,
        except: { write: [{ root: '/docs', below: 'deepest' }] },
      })
      expect([within(now.files, 'write', '/docs/a'), within(now.files, 'write', '/x')]).toEqual([
        false,
        true,
      ])
      before = now.places
    }
  })

  it('leaves nothing to write when where it is was never told, and says which it is and why', () => {
    const now = directoriesOf(all(given, [1]), [])
    expect(now.files.write).toEqual([])
    expect(now.unwritable).toBe(
      'nothing may be written now: which directory role /docs keeps from being written cannot be told (its owner is away)',
    )
    expect(directoriesOf(all(given, [1]), now.places).files.write).toEqual([])
    expect(directoriesOf(all(given), now.places).unwritable).toBeUndefined()
    expect(within(directoriesOf(all(given), now.places).files, 'write', '/x')).toBe(true)
  })

  it('leaves nothing to write while a DRB held in it is gone, whatever was marked in that one', () => {
    const { members } = all([{ path: '/shop', writes: 'no limit' }, { path: '/docs' }], [1])
    const lost = { ...members[1]!, ref: { kind: DRB_KIND, identity: 'drb_00000002' } }
    const gone = directoriesOf({ members: [members[0]!, lost] }, [])
    expect([gone.files.write, gone.places[1]?.writable]).toEqual([[], false])
    expect(directoriesOf({ members: [members[0]!, lost] }, gone.places).files.write).toEqual([])
    expect(directoriesOf({ members: [members[0]!] }, gone.places).unwritable).toBeUndefined()
  })

  it('leaves nothing to write when it was marked only after it stopped answering', () => {
    const open = [{ path: '/shop', writes: 'no limit' }, { path: '/docs' }] as const
    const silent = directoriesOf(all(open, [1]), directoriesOf(all(open), []).places)
    expect(within(silent.files, 'write', '/docs/a')).toBe(true)
    expect(directoriesOf(all(given, [1]), silent.places).files.write).toEqual([])
  })
})

describe('a place that keeps another directory from being written, and does not answer', () => {
  const given = [
    { path: '/shop', writes: 'no limit' },
    { path: '/copy', source: '/shop/src' },
  ] as const

  it('still keeps what it kept, step after step, and leaves nothing to write when that was never told', () => {
    let before = directoriesOf(all(given), []).places
    for (let step = 0; step < 3; step += 1) {
      const now = directoriesOf(all(given, [1]), before)
      const at = (path: string) => within(now.files, 'write', path)
      expect([now.unwritable, at('/shop/src/a'), at('/shop/a')]).toEqual([undefined, false, true])
      before = now.places
    }
    const never = directoriesOf(all(given, [1]), [])
    expect(never.files.write).toEqual([])
    expect(never.unwritable).toBe(
      'nothing may be written now: which directory role /copy keeps from being written cannot be told (its owner is away)',
    )
    expect(directoriesOf(all(given, [1]), never.places).files.write).toEqual([])
  })

  it('takes only itself away when its kind says it keeps nothing', () => {
    const { files, unwritable } = directoriesOf(
      all([{ path: '/shop' }, { path: '/docs' }], [1]),
      [],
    )
    expect(unwritable).toBeUndefined()
    expect(within(files, 'write', '/shop/a')).toBe(true)
  })
})

describe('the places of a DRB as a session is told them', () => {
  it('say of a directory that it can be written only when all of them together let it', () => {
    const { places } = directoriesOf(
      all([
        { path: '/shop' },
        { path: '/shop', readonly: true },
        { path: '/docs' },
        { path: '/docs/src' },
        { path: '/copy', source: '/docs/src' },
      ]),
      [],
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
