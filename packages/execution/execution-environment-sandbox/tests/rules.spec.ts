import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { scopeStanding, type FilesScope } from '@omne-harness/execution-environment-contract'
import {
  areaOf,
  confinementRulesOf,
  type HiddenPlace,
  type RulesInput,
  type Treatment,
} from '@omne-harness/execution-environment-sandbox'

const HOME = '/Users/me'
const STATE = `${HOME}/Library/omne`
const hidden: readonly HiddenPlace[] = [
  { root: `${HOME}/.ssh`, as: 'refused' },
  { root: `${HOME}/.config/gh`, as: 'absent' },
  { root: STATE, as: 'absent', shown: [`${STATE}/assets`], mayHold: [`${STATE}/workspace`] },
]
const base: RulesInput = {
  scope: undefined,
  hidden,
  readable: ['/usr', '/System', `${HOME}/.zshrc`, `${HOME}/.config`, `${HOME}/.ssh`],
  own: ['/private/tmp/o/s0/t', `${STATE}/cache`],
  repositories: [],
  kept: [],
}
const WORK = `${HOME}/work`

function at(input: Partial<RulesInput>) {
  const rules = confinementRulesOf({ ...base, ...input })
  if ('refused' in rules) throw new Error(`refused: ${rules.refused}`)
  return { rules, of: (path: string): Treatment => areaOf(rules.areas, path)?.as ?? 'read' }
}
const isSeen = (as: Treatment) => as === 'read' || as === 'write'

describe('what a confined command meets', () => {
  it('writes the roots given and its own two places, and reads the rest but what is hidden', () => {
    const { of } = at({ scope: { write: WORK } })
    const met = {
      [WORK]: 'write',
      [`${WORK}/a/b`]: 'write',
      '/private/tmp/o/s0/t/x': 'write',
      [`${STATE}/cache/npm`]: 'write',
      [`${HOME}/Documents/plan.md`]: 'read',
      [`${HOME}/.zshrc`]: 'read',
      '/usr/bin/git': 'read',
      [`${HOME}/.ssh/id`]: 'refused',
      [`${HOME}/.config/gh/hosts.yml`]: 'absent',
      [`${HOME}/.config/fish`]: 'read',
      [`${STATE}/storage/db`]: 'absent',
      [`${STATE}/workspace/other`]: 'absent',
      [`${STATE}/assets/skills/a`]: 'read',
      '/private/tmp/o/s1/t': 'read',
    }
    expect(Object.fromEntries(Object.keys(met).map(path => [path, of(path)]))).toEqual(met)
  })

  it('writes nowhere but its own two places when a side is given without a root', () => {
    const { of } = at({ scope: { read: [], write: [] } })
    expect([WORK, `${HOME}/Documents`, '/private/etc'].map(of)).toEqual([
      'outside',
      'outside',
      'outside',
    ])
    expect(['/usr/lib', `${HOME}/.zshrc`, `${STATE}/cache`].map(of)).toEqual([
      'read',
      'read',
      'write',
    ])
  })

  it('writes everywhere but the system, the settings and what is hidden when no side is given', () => {
    const { of } = at({})
    expect([WORK, '/opt/x', '/usr/lib', `${HOME}/.zshrc`, `${HOME}/.ssh/id`].map(of)).toEqual([
      'write',
      'write',
      'read',
      'read',
      'refused',
    ])
  })

  it('takes a root below a settings directory, and not one as deep as it', () => {
    const below = at({ scope: { write: `${HOME}/.config/mine` } })
    expect(below.of(`${HOME}/.config/mine/a`)).toBe('write')
    expect(below.rules.withheld).toEqual([])
    const same = at({ scope: { write: `${HOME}/.config` } })
    expect(same.of(`${HOME}/.config/a`)).toBe('read')
    expect(same.rules.withheld).toEqual([`${HOME}/.config`])
  })

  it('takes a root in the state directory where one may lie, and the others there stay out of sight', () => {
    const mine = `${STATE}/workspace/mine`
    const { of } = at({ scope: { write: mine } })
    expect([mine, `${STATE}/workspace/other`, STATE].map(of)).toEqual(['write', 'absent', 'absent'])
  })

  it.each([`${HOME}/.ssh`, `${HOME}/.ssh/keys`, `${STATE}/storage`, STATE, `${STATE}/assets`])(
    'starts nothing with %s to write',
    root => {
      expect(confinementRulesOf({ ...base, scope: { write: [WORK, root] } })).toEqual({
        refused: root,
      })
    },
  )

  it('only reads what is shown of a place out of sight, though a call may write or read all of it', () => {
    const assets = `${STATE}/assets`
    expect(at({}).of(`${assets}/skills/a`)).toBe('read')
    expect(at({ scope: { read: assets, write: WORK } }).of(`${assets}/skills/a`)).toBe('read')
  })

  it('opens what an exclusion leaves out of itself, and refuses the rest of it', () => {
    const { of } = at({
      scope: {
        write: WORK,
        except: { read: [{ root: '/vault', below: 'deepest', but: ['/vault/open'] }] },
      },
      kept: ['/vault/kept', '/kept'],
    })
    expect(['/vault/a', '/vault/kept', '/vault/open/a', '/kept'].map(of)).toEqual([
      'refused',
      'refused',
      'read',
      'read',
    ])
  })

  it('measures a root against the settings by the deepest one that holds it, in whatever order given', () => {
    const mine = `${HOME}/.config/mine`
    for (const write of [
      [mine, HOME],
      [HOME, mine],
    ])
      expect(at({ scope: { write } }).of(`${mine}/a`)).toBe('write')
  })

  it('keeps out of an excluded root whatever lies deeper, but the git directory of the tree it works in', () => {
    const source = `${HOME}/source`
    const scope: FilesScope = {
      write: [`${source}/deep`, WORK],
      except: { write: [{ root: source, below: 'all' }] },
    }
    const { of, rules } = at({
      scope,
      repositories: [`${source}/.git`],
      kept: [`${source}/.git/hooks`],
    })
    expect([`${source}/deep/a`, `${source}/a`].map(of)).toEqual(['read', 'read'])
    expect([`${source}/.git/objects`, `${source}/.git/hooks/pre-push`].map(of)).toEqual([
      'write',
      'read',
    ])
    expect(rules.withheld).toEqual([`${source}/deep`])
  })
})

const names = ['a', 'b', '.git', 'hooks', '.ssh', 'c']
const path = fc
  .array(fc.constantFrom(...names), { minLength: 1, maxLength: 5 })
  .map(parts => `/${parts.join('/')}`)
const paths = fc.uniqueArray(path, { maxLength: 4 })
const side = fc.option(paths, { nil: undefined })
const excluded = fc.array(
  fc.oneof(
    fc.record({ root: path, below: fc.constant('all' as const) }),
    fc.record({ root: path, below: fc.constant('deepest' as const), but: paths }),
  ),
  { maxLength: 2 },
)
const scope: fc.Arbitrary<FilesScope> = fc
  .record({ read: side, write: side, notRead: excluded, notWrite: excluded })
  .map(({ read, write, notRead, notWrite }) => ({
    ...(read === undefined ? {} : { read }),
    ...(write === undefined ? {} : { write }),
    except: { read: notRead, write: notWrite },
  }))
const place: fc.Arbitrary<HiddenPlace> = fc
  .record({
    root: path,
    as: fc.constantFrom('refused' as const, 'absent' as const),
    shown: paths,
    mayHold: paths,
  })
  .map(({ root, as, shown, mayHold }) => ({
    root,
    as,
    shown: shown.map(each => root + each),
    mayHold: mayHold.map(each => root + each),
  }))
const input = fc.record({
  scope,
  hidden: fc.array(place, { maxLength: 3 }),
  readable: paths,
  own: fc.constant(['/own/t']),
  repositories: paths,
  kept: paths,
})
const within = (root: string, at: string) => at === root || at.startsWith(`${root}/`)
const under = (roots: readonly string[], at: string) => roots.some(root => within(root, at))
const roots = (given: string | readonly string[] | undefined) => [given ?? []].flat()

describe('whatever is given (INV-EE21, INV-EE25)', () => {
  const each = (
    check: (
      given: RulesInput & { scope: FilesScope },
      of: (at: string) => Treatment,
      at: string,
    ) => void,
  ) =>
    fc.assert(
      fc.property(input, fc.array(path, { minLength: 1, maxLength: 12 }), (given, asked) => {
        const rules = confinementRulesOf(given)
        if ('refused' in rules) return
        const of = (at: string): Treatment => areaOf(rules.areas, at)?.as ?? 'read'
        const inside = given.hidden.flatMap(({ root, shown = [], mayHold = [] }) => [
          root,
          ...shown,
          ...mayHold,
        ])
        for (const at of [...asked, ...inside, ...given.kept]) check(given, of, at)
      }),
      { numRuns: 3000 },
    )

  it('what is hidden is out of sight, but where it is shown or a root of the placement was taken', () => {
    each((given, of, at) => {
      for (const { root, shown = [], mayHold = [] } of given.hidden) {
        if (!within(root, at) || !isSeen(of(at))) continue
        const taken = [
          ...roots(given.scope.read),
          ...roots(given.scope.write),
          ...given.repositories,
        ]
        const opened = taken.filter(one => under(mayHold, one))
        expect(under([...shown, ...opened], at)).toBe(true)
      }
    })
  })

  it('what is kept is never written', () => {
    each((given, of, at) => {
      if (under(given.kept, at)) expect(of(at)).not.toBe('write')
    })
  })

  it('what is written is what the placement lets be written, its own places or its repository', () => {
    each((given, of, at) => {
      if (of(at) !== 'write' || under([...given.own, ...given.repositories], at)) return
      expect(scopeStanding(given.scope, 'write', at, 'posix').kind).toBe('inside')
      expect(scopeStanding(given.scope, 'read', at, 'posix').kind).not.toBe('excluded')
    })
  })

  it('what is seen is what the placement lets be read or written, or the system and the settings', () => {
    each((given, of, at) => {
      if (!isSeen(of(at))) return
      const more = [...given.own, ...given.repositories, ...given.readable, ...given.kept]
      const shown = given.hidden.flatMap(one => one.shown ?? [])
      if (under([...more, ...shown], at)) return
      const kinds = (['read', 'write'] as const).map(
        effect => scopeStanding(given.scope, effect, at, 'posix').kind,
      )
      expect(kinds).toContain('inside')
    })
  })
})
