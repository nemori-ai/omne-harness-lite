import {
  conventionName,
  relativePath,
  type ConventionHere,
  type ConventionsHere,
} from '@omne-harness/workspace-contract'
import { describe, expect, it } from 'vitest'
import { conventionsTold } from '../src/index.ts'

const VAULT = conventionName('obsidian-vault')!
const ALL = { skill: () => true, tool: () => true }
const inEffect = (isThere = true): ConventionHere['standing'] => ({
  kind: 'in-effect',
  convention: VAULT,
  isThere,
  interpretation: {
    title: 'Obsidian 库',
    says: 'One note a file.',
    skill: 'vault-care',
    operations: [
      {
        name: 'backlinks',
        says: 'what links to a note',
        tool: 'vault__backlinks',
        command: 'run',
        effect: 'internal',
        requires: [],
        paths: ['note'],
        fills: { instance: 'instance', directory: 'vault' },
      },
    ],
  },
})
const at = (
  path: string,
  standing: ConventionHere['standing'] = inEffect(),
  stocked: ConventionHere['stocked'] = null,
): ConventionHere => ({
  path: relativePath(path)!,
  isThere: !('isThere' in standing) || standing.isThere,
  writtenIn: 'shared',
  standing,
  stocked,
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

  it('names the directory, what it is, and the Skill to read, and says each convention once', () => {
    expect(conventionsTold(one(at('docs'), at('wiki')), ALL)).toEqual({
      note: expect.stringContaining('read the Skill'),
      directories: [
        { path: 'docs', convention: VAULT },
        { path: 'wiki', convention: VAULT },
      ],
      conventions: [
        { name: VAULT, state: 'in-effect', says: 'One note a file.', skill: 'vault-care' },
      ],
    })
  })

  it('says which of the names it writes is not there', () => {
    const told = conventionsTold(one(at('docs')), { skill: () => false, tool: () => false })
    expect(told?.conventions).toMatchObject([
      { lacks: ['Skill vault-care', 'tool vault__backlinks'] },
    ])
  })

  it.each([
    [{ kind: 'not-installed', convention: VAULT, isThere: true }, { state: 'not-installed' }],
    [
      { kind: 'conflict', convention: VAULT, by: ['one', 'two'] },
      { state: 'in-conflict', between: ['one', 'two'] },
    ],
    [
      { kind: 'uninterpreted', convention: VAULT, reason: 'away' },
      { state: 'not-readable', reason: 'away' },
    ],
  ] as const)('tells of $kind without a word on how to work there', (standing, told) => {
    expect(conventionsTold(one(at('docs', standing)), ALL)).toEqual({
      directories: [{ path: 'docs', convention: VAULT }],
      conventions: [{ name: VAULT, ...told }],
    })
  })

  it('names the plugin that knows it when it only has to be installed', () => {
    const standing = { kind: 'not-installed', convention: VAULT, isThere: true } as const
    const stocked = {
      plugin: 'obsidian-vault',
      version: 'sha256:0',
      convention: VAULT,
      interpretation: { title: '', says: '' },
      standing: 'absent',
    } as const
    expect(conventionsTold(one(at('docs', standing, stocked)), ALL)).toMatchObject({
      directories: [{ path: 'docs' }],
      conventions: [{ plugin: 'obsidian-vault' }],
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
