import {
  conventionName,
  relativePath,
  type ConventionHere,
  type ConventionsHere,
} from '@omne-harness/workspace-contract'
import { describe, expect, it } from 'vitest'
import { conventionsTold } from '../src/index.ts'

const VAULT = conventionName('obsidian-vault')!
const ALL = () => true
const inEffect = (isThere = true): ConventionHere['standing'] => ({
  kind: 'in-effect',
  convention: VAULT,
  isThere,
  interpretation: {
    title: 'Obsidian 库',
    says: 'One note a file.',
    skill: 'vault-care',
  },
})
const at = (path: string, standing: ConventionHere['standing'] = inEffect()): ConventionHere => ({
  path: relativePath(path)!,
  isThere: !('isThere' in standing) || standing.isThere,
  writtenIn: 'shared',
  standing,
  stocked: null,
})
const here = (directories: readonly ConventionHere[], total = directories.length) =>
  ({
    kind: 'read',
    declared: { kind: 'read', directories, total },
    proposed: [],
  }) satisfies ConventionsHere
const one = (...directories: readonly ConventionHere[]) => [
  { workspace: 'shop', here: here(directories) },
]

describe('what an agent is told of the conventions where it works', () => {
  it('tells nothing where nothing is declared', () => {
    expect(conventionsTold([], ALL)).toBeNull()
    expect(conventionsTold(one(), ALL)).toBeNull()
  })

  it('names the directory, what it is, and its Skill, and says each convention once', () => {
    expect(conventionsTold(one(at('docs'), at('wiki')), ALL)).toEqual({
      directories: [
        { path: 'docs', convention: VAULT },
        { path: 'wiki', convention: VAULT },
      ],
      conventions: [{ name: VAULT, says: 'One note a file.', skill: 'vault-care' }],
    })
  })

  it('names no Skill that is not there', () => {
    const asked: string[] = []
    const none = (name: string) => (asked.push(name), false)
    expect(conventionsTold(one(at('docs')), none)?.conventions).toEqual([
      { name: VAULT, says: 'One note a file.' },
    ])
    expect(asked).toEqual(['vault-care'])
  })

  it.each([
    { kind: 'not-installed', convention: VAULT, isThere: true },
    { kind: 'conflict', convention: VAULT, by: ['one', 'two'] },
    { kind: 'uninterpreted', convention: VAULT, reason: 'away' },
  ] as const)('tells of $kind only what the directory is declared to be', standing => {
    expect(conventionsTold(one(at('docs', standing)), ALL)).toEqual({
      directories: [{ path: 'docs', convention: VAULT }],
    })
  })

  it('only counts a directory that is gone and one with a path too long to be told', () => {
    const gone = at('docs', { kind: 'not-installed', convention: VAULT, isThere: false })
    const told = conventionsTold(one(gone, at('y'.repeat(7_000)), at('wiki')), ALL)
    expect(told?.directories).toEqual([{ path: 'wiki', convention: VAULT }])
    expect(told?.more).toEqual({ directories: 2, writtenIn: '.omne/workspace.json' })
  })

  it('cuts why a file could not be read, which may repeat what it says', () => {
    const file = relativePath('.omne/workspace.json')!
    const declared = { kind: 'unreadable', file, reason: 'z'.repeat(50_000) } as const
    const told = conventionsTold(
      [{ workspace: 'shop', here: { kind: 'read', declared, proposed: [] } }],
      ALL,
    )
    expect(JSON.stringify(told).length).toBeLessThan(1_000)
  })

  it('says of which workspace each is once there are several, and of one it cannot read, why', () => {
    const file = relativePath('.omne/workspace.json')!
    const unread: ConventionsHere = {
      kind: 'read',
      declared: { kind: 'unreadable', file, reason: 'it is not JSON' },
      proposed: [],
    }
    const both = [
      { workspace: 'shop', here: here([at('docs')]) },
      { workspace: 'notes', here: unread },
    ]
    expect(conventionsTold(both, ALL)).toMatchObject({
      directories: [{ workspace: 'shop', path: 'docs' }],
      unread: [{ workspace: 'notes', file, reason: 'it is not JSON' }],
    })
  })

  it('lists fifty, says how many more there are, and never outgrows its bytes', () => {
    const many = Array.from({ length: 80 }, (_, n) => at(`d${n}`))
    const told = conventionsTold([{ workspace: 'shop', here: here(many, 90) }], ALL)
    expect(told?.directories).toHaveLength(50)
    expect(told?.more).toEqual({ directories: 40, writtenIn: '.omne/workspace.json' })
    const long = many.map((_, n) => at(`${'长'.repeat(200)}${n}`))
    const cut = conventionsTold(one(...long), ALL)!
    expect(new TextEncoder().encode(JSON.stringify(cut)).byteLength).toBeLessThanOrEqual(8_000)
    expect(cut.directories.length + cut.more!.directories).toBe(80)
    expect(cut.directories.length).toBeGreaterThan(5)
  })
})
