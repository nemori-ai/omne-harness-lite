import { beforeAll, describe, expect, it } from 'vitest'
import {
  decideSettingsRebase,
  type SettingDefinitions,
  type SettingsState,
} from '@omne-harness/settings'
import {
  toolPermissionRelease,
  type ReleasedGate,
} from '../../../src/entry/tool-permission-release.ts'
import { loadProductionRelease } from '../../../src/entry/tool-release.ts'
import type { ToolReleaseEntry } from '../../../src/entry/tool-release-manifest.ts'
import {
  reconcileToolSettings,
  releaseRebaseAssignments,
  type ReleaseSettingsMaintenance,
} from '../../../src/rows/governance/tool-settings-rebase.ts'

let shell: ToolReleaseEntry
beforeAll(async () => {
  const release = await loadProductionRelease()
  if (release.kind !== 'trusted') throw new Error(JSON.stringify(release))
  shell = release.manifest.entries.find(entry => entry.asset.name === 'Shell')!
})

function declared(change: (gate: ReleasedGate) => ReleasedGate = gate => gate): SettingDefinitions {
  const governance = toolPermissionRelease({
    name: 'Shell',
    adoption: shell.asset.adoption,
    module: shell.module,
    definition: shell.definition,
    gates: shell.gates.map(gate => (gate.id === 'run' ? change(gate) : gate)),
  })
  return governance.declaration.settings[0]!
}

const deny = { kind: 'value' as const, value: { pick: 'deny', allowedSet: null } }
const stored: SettingsState = {
  revision: 2,
  sources: [
    {
      id: 'tenant',
      values: [
        { itemId: 'read', value: deny, locked: false },
        { itemId: 'run', value: deny, locked: false },
      ],
    },
  ],
}
const runChanged = [
  { sourceId: 'tenant', itemId: 'read', disposition: 'retain' },
  { sourceId: 'tenant', itemId: 'run', disposition: 'discard' },
]

it('keeps every value whose item declaration is word for word the same', () => {
  expect(releaseRebaseAssignments(declared(), stored, declared())).toEqual([
    { sourceId: 'tenant', itemId: 'read', disposition: 'retain' },
    { sourceId: 'tenant', itemId: 'run', disposition: 'retain' },
  ])
})

type Picked = 'deny' | 'ask' | 'auto'
type Rule = {
  pick: Picked | null
  allowedSet: null
  targets?: { target: string; pick: Picked }[]
}
const holding = (value: Rule, locked = false): SettingsState => ({
  revision: 2,
  sources: [{ id: 'tenant', values: [{ itemId: 'run', value: { kind: 'value', value }, locked }] }],
})
const fateOf = (previous: SettingDefinitions, value: Rule, next: SettingDefinitions) =>
  releaseRebaseAssignments(previous, holding(value), next)[0]!.disposition

describe('what a person decided of a gate', () => {
  const targeted = (gate: ReleasedGate): ReleasedGate => ({ ...gate, targeted: true })
  const capped = (gate: ReleasedGate): ReleasedGate => ({
    ...gate,
    default: 'ask',
    ceiling: 'ask',
  })
  const mixed: Rule = {
    pick: 'ask',
    allowedSet: null,
    targets: [
      { target: 'a', pick: 'auto' },
      { target: 'b', pick: 'deny' },
    ],
  }
  const denied: Rule = { pick: 'deny', allowedSet: null }
  const allowed: Rule = { pick: 'auto', allowedSet: null }

  it.each<[string, (gate: ReleasedGate) => ReleasedGate]>([
    ['gains a command', gate => ({ ...gate, commands: [...gate.commands, 'kill'] })],
    [
      'has its commands in another order',
      gate => ({ ...gate, commands: ['kill', ...gate.commands] }),
    ],
    ['is called otherwise', gate => ({ ...gate, title: `新${gate.title}` })],
  ])('stays when the gate %s, for the whole gate and for each target', (_case, change) => {
    const next = declared(gate => change(targeted(gate)))
    for (const value of [mixed, denied, allowed])
      expect(fateOf(declared(targeted), value, next)).toBe('retain')
  })

  it('stays when the gate begins to ask of targets, or has another default', () => {
    expect(fateOf(declared(), denied, declared(targeted))).toBe('retain')
    const later = declared(gate => ({ ...gate, default: gate.default === 'ask' ? 'auto' : 'ask' }))
    expect(fateOf(declared(), denied, later)).toBe('retain')
  })

  it('goes where the gate no longer takes it: a refusal stays under a bound that ends a permission', () => {
    expect(fateOf(declared(), denied, declared(capped))).toBe('retain')
    expect(fateOf(declared(), allowed, declared(capped))).toBe('discard')
  })

  it('goes with the gate, and never passes to another one', () => {
    const renamed = declared(gate => ({ ...gate, id: 'run-again' }))
    expect(fateOf(declared(), denied, renamed)).toBe('discard')
  })

  it('is a refusal after every change of a gate that keeps its name, and what is kept is always taken', () => {
    const either = [false, true]
    const gates = either.flatMap(more =>
      either.flatMap(asksTargets =>
        either.flatMap(bounded =>
          (['deny', 'ask'] as const).map(byDefault =>
            declared(base => ({
              ...base,
              title: more ? `新${base.title}` : base.title,
              default: byDefault,
              commands: more ? [...base.commands, 'kill'] : base.commands,
              ...(asksTargets ? { targeted: true as const } : {}),
              ...(bounded ? { ceiling: 'ask' as const } : {}),
            })),
          ),
        ),
      ),
    )
    for (const previous of gates)
      for (const next of gates)
        for (const whole of ['deny', 'ask', 'auto'] as const) {
          const state = holding({ pick: whole, allowedSet: null } satisfies Rule)
          const assignments = releaseRebaseAssignments(previous, state, next)
          if (whole === 'deny') expect(assignments[0]!.disposition).toBe('retain')
          const refOf = ({ providerId, definitionId, version }: SettingDefinitions) => ({
            providerId,
            definitionId,
            version,
            digest: 'd'.repeat(64),
          })
          const [from, to] = [refOf(previous), refOf(next)]
          expect(
            decideSettingsRebase({
              command: {
                protocol: 'settings-rebase/1',
                requestId: 'r',
                operationId: 'o',
                target: { kind: 'asset', holdingRef: 'h', scopeRef: 's' },
                from,
                to,
                expectedRevision: 2,
                assignments: [...assignments],
              },
              state,
              previousDefinition: from,
              nextDefinition: to,
              definition: next,
              sourceIds: ['tenant'],
            }).kind,
          ).toMatch(/^(changed|no_change)$/u)
        }
  })
})

describe('what was set of an ordinary item', () => {
  const limited = (change: (item: SettingDefinitions['items'][number]) => object = () => ({})) => {
    const base = declared()
    const item = {
      id: 'waitMs',
      groupId: base.groups[0]!.id,
      category: 'preference',
      presentation: {
        title: 'Wait',
        description: 'How long.',
        impact: 'At the next call.',
        clear: 'Back to the default.',
        adoption: 'next-read',
        unit: 'ms',
      },
      valueSchema: { type: 'integer', minimum: 0, maximum: 100 },
      default: { kind: 'value', value: 5 },
      merge: 'override',
      sensitivity: 'ordinary',
    } as SettingDefinitions['items'][number]
    return { ...base, items: [{ ...item, ...change(item) }] } as SettingDefinitions
  }
  const fate = (next: SettingDefinitions) =>
    releaseRebaseAssignments(
      limited(),
      {
        revision: 1,
        sources: [
          {
            id: 'tenant',
            values: [{ itemId: 'waitMs', value: { kind: 'value', value: 7 }, locked: false }],
          },
        ],
      },
      next,
    )[0]!.disposition

  it('stays when only its words changed, and goes when what it means did', () => {
    const worded = (words: object) =>
      limited(item => ({ presentation: { ...item.presentation, ...words } }))
    expect(fate(worded({ title: 'Waiting', description: 'For how long.' }))).toBe('retain')
    expect(fate(worded({ unit: 's' }))).toBe('discard')
    expect(
      fate(limited(() => ({ valueSchema: { type: 'integer', minimum: 0, maximum: 50 } }))),
    ).toBe('discard')
    expect(fate(limited(() => ({ default: { kind: 'value', value: 6 } })))).toBe('discard')
  })
})

describe('what was set of an item whose schema takes further members', () => {
  const flags = { type: 'object', additionalProperties: { type: 'boolean' } }
  const closed = (members: readonly string[], over: object = {}) => ({
    type: 'object',
    properties: Object.fromEntries(members.map(member => [member, flags])),
    additionalProperties: false,
    ...over,
  })
  const holdingItem = (valueSchema: object): SettingDefinitions => {
    const base = declared()
    const item = {
      id: 'switches',
      groupId: base.groups[0]!.id,
      category: 'preference',
      presentation: {
        title: 'Switches',
        description: 'Which are on.',
        impact: 'At the next read.',
        clear: 'Back to the release.',
        adoption: 'next-read',
      },
      valueSchema,
      default: { kind: 'absent' },
      merge: 'override',
      sensitivity: 'ordinary',
    } as SettingDefinitions['items'][number]
    return { ...base, items: [item] }
  }
  const fate = (before: object, after: object) =>
    releaseRebaseAssignments(
      holdingItem(before),
      {
        revision: 1,
        sources: [
          {
            id: 'tenant',
            values: [
              {
                itemId: 'switches',
                value: { kind: 'value', value: { llm: { a: true } } },
                locked: false,
              },
            ],
          },
        ],
      },
      holdingItem(after),
    )[0]!.disposition
  const inside = (schema: object) => closed([], { properties: { llm: schema } })

  it('stays when a closed object may name more, at the top or within a member', () => {
    expect(fate(closed(['llm']), closed(['llm', 'rerank']))).toBe('retain')
    expect(fate(inside(closed(['a'])), inside(closed(['a', 'b'])))).toBe('retain')
  })

  it.each([
    ['a member went', closed(['llm', 'live']), closed(['llm'])],
    ['a new member has to be there', closed(['llm']), closed(['llm', 'x'], { required: ['x'] })],
    ['a member takes something else', closed(['llm']), inside({ type: 'object' })],
    [
      'the object took any member before',
      closed(['llm'], { additionalProperties: true }),
      closed(['llm', 'rerank'], { additionalProperties: true }),
    ],
    [
      'the object was closed and is open',
      closed(['llm']),
      closed(['llm', 'x'], { additionalProperties: true }),
    ],
  ])('goes when %s', (_case, before, after) => {
    expect(fate(before, after)).toBe('discard')
  })
})

it('drops the value of an item the new definition no longer declares', () => {
  const previous = declared()
  const without = { ...previous, items: previous.items.filter(item => item.id !== 'run') }
  expect(releaseRebaseAssignments(previous, stored, without)).toEqual(runChanged)
})

const definitionRef = { owner: 'asset:tool/Shell', id: 'gates', revision: 'r1' } as never
const tool = {
  name: 'Shell',
  assetRef: 'tool/Shell',
  target: { owner: 'asset:tool/Shell' } as never,
}

function reconciliation(
  observe: Awaited<ReturnType<ReleaseSettingsMaintenance['observe']>>,
  versions: 'readable' | 'unreadable',
  rebase:
    | ReleaseSettingsMaintenance['rebase']
    | Awaited<ReturnType<ReleaseSettingsMaintenance['rebase']>>,
) {
  const warnings: string[] = []
  const input = {
    tenantRef: 'tenant-a',
    warn: (message: string) => warnings.push(message),
    releaseSettings: {
      observe: async () => observe,
      rebase: typeof rebase === 'function' ? rebase : async () => rebase,
    },
    assets: {
      listVersions: async () =>
        versions === 'readable'
          ? { kind: 'page', versions: ['v1'], next: null }
          : { kind: 'unavailable' },
      readVersion: async () => ({
        kind: 'version',
        version: { declaration: { kind: 'declared', definitionRef, definition: declared() } },
      }),
    },
  } as never
  return { input, warnings }
}

const changed = { kind: 'changed', stored: { definitionRef, state: stored } } as const

it('warns once, naming the step, whenever a reconciliation could not finish and is left to the next open', async () => {
  const cases = [
    reconciliation({ kind: 'unknown' }, 'readable', { kind: 'current' }),
    reconciliation(changed, 'unreadable', { kind: 'current' }),
    reconciliation(changed, 'readable', { kind: 'unavailable', phase: 'commit' }),
  ]
  for (const { input } of cases) await reconcileToolSettings(input, tool)
  expect(cases.map(item => item.warnings.length)).toEqual([1, 1, 1])
  expect(cases[0]!.warnings[0]).toContain('settings projection unavailable')
  expect(cases[1]!.warnings[0]).toContain('versions of tool/Shell unavailable')
  expect(cases[2]!.warnings[0]).toContain('rebase commit unavailable')
  for (const { warnings } of cases)
    expect(warnings[0]).toContain('the next open of governance tries again')
})

it('says which decisions were lost to a change, and nothing of what they were', async () => {
  const next = declared(gate => ({ ...gate, id: 'run-again' }))
  const lost = reconciliation(changed, 'readable', async (_target, decide) => {
    decide(changed.stored, next)
    return { kind: 'rebased', revision: 3 }
  })
  await reconcileToolSettings(lost.input, tool)
  expect(lost.warnings).toHaveLength(1)
  expect(lost.warnings[0]).toContain('Shell')
  expect(lost.warnings[0]).toContain('run')
  expect(lost.warnings[0]).not.toContain('deny')
})

it('stays quiet when the target is current or the rebase is done', async () => {
  const cases = [
    reconciliation({ kind: 'current' }, 'readable', { kind: 'current' }),
    reconciliation(changed, 'readable', { kind: 'rebased', revision: 3 }),
  ]
  for (const { input } of cases) await reconcileToolSettings(input, tool)
  expect(cases.map(item => item.warnings)).toEqual([[], []])
})
