import { describe, expect, it } from 'vitest'
import { programItemOf } from '@omne-harness/agent-contract'
import type { NamedExtension } from '@omne-harness/loop-extension-contract'
import type { SwitchStanding } from '../../../src/rows/agent-adoptions/definition-switches.ts'
import {
  readNamedChecks,
  refusalOf,
  type NamedChecksPorts,
  type Naming,
} from '../../../src/rows/agent-adoptions/named-checks.ts'

const who = { principal: 'who', tenant: 'tenant' } as never as Parameters<typeof readNamedChecks>[1]

const usable = (name: string, runs: 'builtin' | 'command' = 'builtin'): NamedExtension => ({
  kind: 'usable',
  runs,
  member: {
    capability: name,
    assetRef: `asset/${name}`,
    version: 'v1',
    declaration: {
      name,
      position: 'before_action',
      power: 'veto',
      implementation: { kind: 'builtin', builtinName: name },
    },
  },
})
const reference = (name: string, extra: object = {}) => ({
  capability: { category: 'loop-extension', name },
  ...extra,
})
const naming = (references: Naming['references'], carried = false): Naming => ({
  name: 'packer',
  references,
  carried,
})

/** Answers from two tables, and keeps what was asked. */
function ports(
  standings: Readonly<Record<string, NamedExtension>>,
  switches: Readonly<Record<string, SwitchStanding>> = {},
) {
  const asked: string[] = []
  const given: NamedChecksPorts = {
    async named(_access, extension) {
      asked.push(extension)
      return standings[extension] ?? { kind: 'unusable', reason: 'this tenant does not hold it' }
    },
    async switchOf(_tenant, name, item) {
      asked.push(`${name}:${item}`)
      return switches[item] ?? 'closed'
    },
  }
  return { given, asked }
}
const names = (read: Awaited<ReturnType<typeof readNamedChecks>>) =>
  read.kind === 'read' ? read.members.map(({ declaration }) => declaration.name) : read

describe('the checks a definition names', () => {
  it('costs nothing when it names none', async () => {
    const { given, asked } = ports({})
    const tool = { capability: { category: 'tool', name: 'Files' } }
    expect(names(await readNamedChecks(given, who, naming([tool])))).toEqual([])
    expect(asked).toEqual([])
  })

  it('come in the order it writes them, each at the version in force', async () => {
    const { given } = ports({ b: usable('b'), a: usable('a') })
    const read = await readNamedChecks(given, who, naming([reference('b'), reference('a')]))
    expect(names(read)).toEqual(['b', 'a'])
    if (read.kind !== 'read') throw new Error(read.kind)
    expect(read.members[0]?.implementation).toMatchObject({ name: 'b', revision: 'v1' })
  })

  it('refuses the definition at the first one it cannot have, and names it and why', async () => {
    const { given } = ports({ a: usable('a') })
    const read = await readNamedChecks(given, who, naming([reference('a'), reference('gone')]))
    if (read.kind !== 'refused') throw new Error(read.kind)
    expect(read.extension).toBe('gone')
    expect(refusalOf(read)).toMatch(/gone.*does not hold/u)
  })

  it('goes without one it can spare, and keeps the rest', async () => {
    const { given } = ports({ a: usable('a') })
    const spare = reference('gone', { optional: true })
    const read = await readNamedChecks(given, who, naming([spare, reference('a')]))
    expect(names(read)).toEqual(['a'])
    expect(read).toMatchObject({ left: [{ extension: 'gone' }] })
  })

  it.each([
    ['needed', {}],
    ['spare', { optional: true }],
  ])(
    'is unavailable, and not refused or left out, when a %s one cannot be read',
    async (_, extra) => {
      const { given } = ports({ a: { kind: 'unavailable', diagnostic: 'away' } })
      expect(await readNamedChecks(given, who, naming([reference('a', extra)]))).toEqual({
        kind: 'unavailable',
        diagnostic: 'away',
      })
    },
  )
})

describe('a check that runs a program on the machine of the person', () => {
  const item = programItemOf('script')
  const standings = { script: usable('script', 'command') }
  const references = [reference('script')]

  it.each([
    ['open', 'read'],
    ['closed', 'refused'],
    ['unavailable', 'unavailable'],
  ] as const)('with its switch %s, comes to %s', async (standing, kind) => {
    const { given, asked } = ports(standings, { [item]: standing })
    expect((await readNamedChecks(given, who, naming(references))).kind).toBe(kind)
    expect(asked).toEqual(['script', `packer:${item}`])
  })

  it('is never open for a definition a workspace carries: its switch is not even asked', async () => {
    const { given, asked } = ports(standings, { [item]: 'open' })
    expect((await readNamedChecks(given, who, naming(references, true))).kind).toBe('refused')
    expect(asked).toEqual(['script'])
  })

  it('asks for no switch where the check runs no program', async () => {
    const { given, asked } = ports({ script: usable('script') })
    expect(names(await readNamedChecks(given, who, naming(references)))).toEqual(['script'])
    expect(asked).toEqual(['script'])
  })
})
