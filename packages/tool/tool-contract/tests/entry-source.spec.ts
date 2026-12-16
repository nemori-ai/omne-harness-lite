import { describe, expect, it } from 'vitest'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import {
  isToolSourcePrefix,
  toolSourcePrefixProblem,
  isToolSourceSuspension,
  judgeToolSourceListing,
  type ToolSourceEntry,
} from '@omne-harness/tool-contract/provider'
import type { ContentBlock } from '@omne-harness/content-block'
import {
  createMemoryToolEntrySource,
  runConformanceCase,
  testingSourceEntry,
  testingTenant,
  toolEntrySourceConformance,
} from '@omne-harness/tool-contract/testing'
import { adoption, metadata, parameters, structuredReturns } from './tool-values.ts'

function definition(name: string): ToolDefinition {
  return {
    ...metadata(),
    name,
    kind: 'commands',
    encoding: 'wrapped',
    commands: [
      {
        name: 'query',
        summary: 'Query the source.',
        parameters: { kind: 'declared', value: parameters() },
        returns: structuredReturns,
      },
    ],
  }
}

function entry(name: string, over: Partial<ToolSourceEntry> = {}): ToolSourceEntry {
  return {
    capability: { category: 'probe', name: name.replace('probe__', '') },
    definition: definition(name),
    executor: adoption('probe-executor'),
    availability: { kind: 'available' },
    ...over,
  }
}

const breach = (listing: Parameters<typeof judgeToolSourceListing>[1], prefix = 'probe__') => {
  const judged = judgeToolSourceListing(prefix, listing)
  return 'failure' in judged ? judged.failure : undefined
}

describe('the prefix of a tool entry source', () => {
  it.each(['mcp__', 'probe__', 'a1__'])('%s is a prefix', prefix => {
    expect(isToolSourcePrefix(prefix)).toBe(true)
  })

  it.each(['', 'mcp', 'mcp_', 'Mcp__', '__', 'mcp__x', '1a__', 'a-b__'])(
    '%s is no prefix',
    prefix => {
      expect(isToolSourcePrefix(prefix)).toBe(false)
    },
  )
})

describe('the listing of a tool entry source', () => {
  it('stands when every name is under the prefix and every definition is lawful', () => {
    const listing = {
      entries: [
        entry('probe__alpha'),
        entry('probe__beta', {
          availability: { kind: 'known-unavailable', reason: 'no connection' },
        }),
      ],
      withheld: [{ name: 'probe__gamma', reason: 'never listed' }],
    }
    expect(judgeToolSourceListing('probe__', listing)).toEqual({ ok: listing })
    expect(judgeToolSourceListing('probe__', { entries: [], withheld: [] })).toMatchObject({
      ok: {},
    })
  })

  it.each([
    [
      'an entry outside the prefix',
      { entries: [entry('other__alpha')], withheld: [] },
      'name-outside-prefix',
    ],
    [
      'a withheld name outside the prefix',
      { entries: [], withheld: [{ name: 'Shell', reason: 'x' }] },
      'name-outside-prefix',
    ],
    [
      'two entries of one name',
      { entries: [entry('probe__a'), entry('probe__a')], withheld: [] },
      'duplicate-name',
    ],
    [
      'a withheld name that is also an entry',
      { entries: [entry('probe__a')], withheld: [{ name: 'probe__a', reason: 'x' }] },
      'duplicate-name',
    ],
    [
      'a definition that is not lawful',
      {
        entries: [
          entry('probe__a', { definition: { ...definition('probe__a'), description: ' ' } }),
        ],
        withheld: [],
      },
      'definition',
    ],
    [
      'a capability without a name',
      {
        entries: [entry('probe__a', { capability: { category: 'probe', name: '' } })],
        withheld: [],
      },
      'capability',
    ],
  ])('is a breach for %s', (_name, listing, reason) => {
    expect(breach(listing)).toMatchObject({ reason })
  })

  it('is a breach for returns that are not a tool result, and for parameters the executor owns', () => {
    const ordinary = definition('probe__a')
    if (ordinary.kind !== 'commands') throw new Error('fixture')
    const [command] = ordinary.commands
    const returns = { ...structuredReturns, kind: 'ordinary', value: { kind: 'encoded-value' } }
    expect(
      breach({
        entries: [
          entry('probe__a', {
            definition: { ...ordinary, commands: [{ ...command!, returns }] } as never,
          }),
        ],
        withheld: [],
      }),
    ).toBeDefined()
    expect(
      breach({
        entries: [
          entry('probe__a', {
            definition: {
              ...ordinary,
              commands: [{ ...command!, parameters: { kind: 'executor-owned' } }],
            },
          }),
        ],
        withheld: [],
      }),
    ).toEqual({ name: 'probe__a', reason: 'executor-owned-parameters' })
  })

  // TL-71: the source hands over whether an entry is open to programs, and what it gives them.
  it('stands with an entry that is open to programs and declares the value it gives them', () => {
    const base = definition('probe__open')
    if (base.kind !== 'commands') throw new Error('fixture')
    const program = {
      kind: 'json',
      contract: adoption('program-data'),
      schema: { id: 'probe/out', revision: '1', digest: 'sha256:out' },
      definition: parameters(),
      maxBytes: 1024,
      external: true,
    } as const
    const open: ToolDefinition = {
      ...base,
      programmable: true,
      commands: base.commands.map(command => ({
        ...command,
        program: { kind: 'open', unless: [] },
        returns: { ...structuredReturns, program },
      })),
    }
    expect(
      breach({ entries: [entry('probe__open', { definition: open })], withheld: [] }),
    ).toBeUndefined()
  })

  it('is a breach when the prefix itself is not one', () => {
    expect(breach({ entries: [], withheld: [] }, 'probe')).toEqual({
      name: 'probe',
      reason: 'prefix',
    })
  })
})

describe('the memory source stands as an entry source', () => {
  const owner = {
    principal: 'owner',
    tenant: testingTenant(`org_${'a'.repeat(26)}`, `acc_${'1'.repeat(26)}`),
  }
  const stranger = {
    principal: 'stranger',
    tenant: testingTenant(`org_${'b'.repeat(26)}`, `acc_${'2'.repeat(26)}`),
  }
  for (const conformance of toolEntrySourceConformance<string, ContentBlock>()) {
    it(`${conformance.clause}: ${conformance.name}`, async () => {
      const source = createMemoryToolEntrySource<string, ContentBlock>({
        prefix: 'probe__',
        listing: access =>
          access.principal === 'owner'
            ? {
                entries: [
                  testingSourceEntry({ name: 'probe__a', category: 'probe' }),
                  testingSourceEntry({ name: 'probe__b', category: 'probe', unavailable: 'down' }),
                ],
                withheld: [{ name: 'probe__c', reason: 'not acquired' }],
              }
            : { entries: [], withheld: [] },
        execute: () => Promise.reject(new Error('the conformance suite does not call')),
      })
      expect(await runConformanceCase(conformance, { source, owner, stranger })).toEqual({
        kind: 'passed',
      })
    })
  }
})

describe('a suspension is told from a result by its kind (C108)', () => {
  const rendered = {
    content: [],
    data: { kind: 'none' as const },
    original: { kind: 'none' as const },
    attachments: [],
  }
  it.each([
    [
      'a suspension',
      { kind: 'suspended', state: new Uint8Array(), wait: {}, closedResult: 'x' },
      true,
    ],
    ['a result', rendered, false],
    ['a result of another kind of thing', { ...rendered, kind: 'other' }, false],
  ])('%s', (_label, answer, suspended) => {
    expect(isToolSourceSuspension(answer as never)).toBe(suspended)
  })
})

describe('被拒的前缀说得出不许的是哪一处', () => {
  it('中间的下划线：报错指到那个字符，不只说「小写、两个下划线结尾」', () => {
    const said = toolSourcePrefixProblem('shared_window__')
    expect(said, 'shared_window__ 合「小写、两个下划线结尾」这句话，却被拒').not.toBeNull()
    expect(said).toContain('_')
    expect(said).toContain('shared_window__')
  })

  it.each([
    ['Mcp__', 'M'],
    ['a-b__', '-'],
    ['1a__', '1'],
  ])('%s 被拒时说出是哪个字符不许', (prefix, offending) => {
    expect(toolSourcePrefixProblem(prefix)).toContain(offending)
  })

  it.each(['mcp', 'mcp_'])('%s 没有以两个下划线结尾，就说这一条', prefix => {
    expect(toolSourcePrefixProblem(prefix)).toContain('__')
  })

  it('合规的答没有问题', () => {
    for (const prefix of ['mcp__', 'probe__', 'a1__'])
      expect(toolSourcePrefixProblem(prefix)).toBeNull()
  })
})
