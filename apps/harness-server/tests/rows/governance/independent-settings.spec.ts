import { describe, expect, it } from 'vitest'
import { calendarEnvironmentSettings } from '@omne-harness/calendar-local'
import { sessionIntakeSettings } from '@omne-harness/session-adapters/cordis'
import { targetSortKey, type SettingDefinitions, type SettingsTarget } from '@omne-harness/settings'
import {
  independentTarget,
  independentTargetsOf,
  type IndependentTargetsInput,
} from '../../../src/rows/governance/independent-settings.ts'
import { settingsDefinitionRef } from '../../../src/rows/governance/tool-settings-rebase.ts'
import type { ReleaseSettingsRebaseDecision } from '../../../src/rows/governance/settings-rebase.ts'

const TENANT = 'tenant-a'
const CALENDAR = JSON.stringify(['calendar', 'environment'])
const INTAKE = JSON.stringify(['session', 'intake'])

function layout(ownerRef = 'harness.independent-settings') {
  return [{ sourceId: 'tenant', ownerRef, scope: { kind: 'tenant', subjectRef: TENANT } }]
}

const NO_ASSETS: IndependentTargetsInput['holdings'] = {
  of: async () => undefined,
  isRemoved: async () => false,
}

type Stored = Readonly<{
  definition: SettingDefinitions
  ownerRef?: string
  retired?: boolean
  before?: SettingDefinitions
}>
const refOf = (definition: SettingDefinitions) => settingsDefinitionRef(definition)
const versionOf = ({ version }: SettingDefinitions) => version

/** The targets of a tenant over a map keyed by definition id, and what was set of each under which definition. */
function owner(
  stored: Map<string, Stored | 'throws' | 'rejected'>,
  { conflicts = 0, values = new Map<string, SetUnder>(), rebaseFails = 0 } = {},
) {
  const reads: string[] = []
  const writes: string[] = []
  const said: string[] = []
  const left = { conflicts, rebaseFails }
  const put = (id: string, definition: SettingDefinitions) => {
    const held = stored.get(id)
    const before = typeof held === 'object' ? held.definition : undefined
    stored.set(id, { definition, ...(before === undefined ? {} : { before }) })
  }
  const input = {
    tenantRef: TENANT,
    warn: (message: string) => said.push(message),
    holdings: NO_ASSETS,
    owner: {
      openTargets: async () => ({ kind: 'targets', targets: [], next: null }),
      async readTarget(target: { definitionId: string }) {
        reads.push(target.definitionId)
        const found = stored.get(target.definitionId)
        if (found === undefined) return { kind: 'not_found' }
        if (found === 'throws') throw new Error('the store is gone')
        if (found === 'rejected') return { kind: 'rejected', reason: 'unavailable' }
        return {
          kind: 'found',
          retired: found.retired ?? false,
          projection: { definition: found.definition, sources: layout(found.ownerRef) },
          ...(found.before === undefined ? {} : { before: found.before }),
        }
      },
      async mutate(command: {
        record: { target: { definitionId: string }; definition: SettingDefinitions }
      }) {
        const { target, definition } = command.record
        writes.push(target.definitionId)
        const held = stored.get(target.definitionId)
        if (typeof held === 'object' && versionOf(held.definition) === versionOf(definition))
          return { kind: 'rejected', reason: 'definition_changed' }
        put(target.definitionId, definition)
        if (left.conflicts > 0) {
          left.conflicts -= 1
          return { kind: 'rejected', reason: 'revision_conflict' }
        }
        return { kind: 'committed' }
      },
    },
    releaseSettings: {
      async rebase(target: { definitionId: string }, decide: ReleaseSettingsRebaseDecision) {
        const set = values.get(target.definitionId)
        const held = stored.get(target.definitionId)
        if (set === undefined || typeof held !== 'object') return { kind: 'current' }
        if (refOf(set.under).digest === refOf(held.definition).digest) return { kind: 'current' }
        if (left.rebaseFails > 0) {
          left.rebaseFails -= 1
          return { kind: 'unavailable', phase: 'commit' }
        }
        const itemIds = Object.keys(set.values)
        const state = {
          revision: 1,
          sources: [
            {
              id: 'tenant',
              values: itemIds.map(itemId => ({
                itemId,
                value: { kind: 'value' as const, value: set.values[itemId] as never },
                locked: false,
              })),
            },
          ],
        }
        const assignments = decide(
          { definitionRef: refOf(set.under), state } as never,
          held.definition,
        )
        if (assignments === undefined) return { kind: 'undecided' }
        const kept = assignments.filter(each => each.disposition === 'retain')
        values.set(target.definitionId, {
          under: held.definition,
          values: Object.fromEntries(kept.map(({ itemId }) => [itemId, set.values[itemId]])),
        })
        return { kind: 'rebased', revision: 2 }
      },
    },
  }
  return { reads, writes, said, values, input: input as unknown as IndependentTargetsInput }
}
type SetUnder = Readonly<{ under: SettingDefinitions; values: Readonly<Record<string, unknown>> }>

const changed = (
  definition: SettingDefinitions,
  version = definition.version,
): SettingDefinitions => ({
  ...definition,
  version,
  groups: definition.groups.map(group => ({ ...group, description: `${group.description}（改）` })),
})

describe('opening one group of independent settings for a tenant (table six)', () => {
  it('a missing target is opened once and is ready', async () => {
    const w = owner(new Map())
    const states = await independentTargetsOf(w.input).ensure([calendarEnvironmentSettings])
    expect(states.get(CALENDAR)).toBe('ready')
    expect(w.writes).toEqual(['environment'])
  })

  it('a target with the same declaration and layout is ready and not written', async () => {
    const w = owner(new Map([['environment', { definition: calendarEnvironmentSettings }]]))
    const states = await independentTargetsOf(w.input).ensure([calendarEnvironmentSettings])
    expect(states.get(CALENDAR)).toBe('ready')
    expect(w.writes).toEqual([])
  })

  it.each([
    ['the same version with other content', { definition: changed(calendarEnvironmentSettings) }],
    [
      'another source layout',
      { definition: calendarEnvironmentSettings, ownerRef: 'someone-else' },
    ],
    ['a retired target', { definition: calendarEnvironmentSettings, retired: true }],
  ] as const)('%s leaves only this group unavailable', async (_case, stored) => {
    const w = owner(new Map<string, Stored>([['environment', stored]]))
    const states = await independentTargetsOf(w.input).ensure([
      calendarEnvironmentSettings,
      sessionIntakeSettings,
    ])
    expect(states.get(CALENDAR)).toBe('unavailable')
    expect(states.get(INTAKE)).toBe('ready')
    expect(w.writes.filter(id => id === 'intake')).toEqual(['intake'])
  })

  it.each(['throws', 'rejected'] as const)(
    'a store that %s leaves the group unavailable and is tried again next time',
    async failure => {
      const stored = new Map<string, Stored | 'throws' | 'rejected'>([['environment', failure]])
      const w = owner(stored)
      const targets = independentTargetsOf(w.input)
      expect((await targets.ensure([calendarEnvironmentSettings])).get(CALENDAR)).toBe(
        'unavailable',
      )
      stored.delete('environment')
      expect((await targets.ensure([calendarEnvironmentSettings])).get(CALENDAR)).toBe('ready')
      expect(w.reads.filter(read => read === 'environment').length).toBeGreaterThan(1)
    },
  )

  it('someone else opening it first is read again and judged by the rows above', async () => {
    const w = owner(new Map(), { conflicts: 1 })
    const states = await independentTargetsOf(w.input).ensure([calendarEnvironmentSettings])
    expect(states.get(CALENDAR)).toBe('ready')
  })

  it('reads that need the same group at once open it once: the later ones wait for that opening', async () => {
    const stored = new Map<string, Stored>()
    const writes: string[] = []
    let writing = false
    const slow = {
      openTargets: async () => ({ kind: 'targets', targets: [], next: null }),
      async readTarget(target: { definitionId: string }) {
        const found = stored.get(target.definitionId)
        return found === undefined
          ? { kind: 'not_found' }
          : {
              kind: 'found',
              retired: false,
              projection: { definition: found.definition, sources: layout() },
            }
      },
      async mutate(command: {
        record: { target: { definitionId: string }; definition: SettingDefinitions }
      }) {
        writes.push(command.record.target.definitionId)
        if (writing) return { kind: 'rejected', reason: 'unavailable' }
        writing = true
        await new Promise(resolve => setTimeout(resolve, 5))
        stored.set(command.record.target.definitionId, { definition: command.record.definition })
        writing = false
        return { kind: 'committed' }
      },
    } as never
    const targets = independentTargetsOf({
      owner: slow,
      tenantRef: TENANT,
      releaseSettings: { rebase: async () => ({ kind: 'current' }) },
      holdings: NO_ASSETS,
      warn: () => undefined,
    })
    const states = await Promise.all([
      targets.ensure([calendarEnvironmentSettings]),
      targets.ensure([calendarEnvironmentSettings]),
      targets.ensure([calendarEnvironmentSettings, sessionIntakeSettings]),
    ])
    expect(states.map(state => state.get(CALENDAR))).toEqual(['ready', 'ready', 'ready'])
    expect(states[2]?.get(INTAKE)).toBe('ready')
    expect(writes).toEqual(['environment', 'intake'])
  })

  it('a ready group is remembered by its declaration and not read again', async () => {
    const w = owner(new Map())
    const targets = independentTargetsOf(w.input)
    await targets.ensure([calendarEnvironmentSettings])
    const before = w.reads.length
    expect((await targets.ensure([calendarEnvironmentSettings])).get(CALENDAR)).toBe('ready')
    expect(w.reads.length).toBe(before)
    await targets.ensure([changed(calendarEnvironmentSettings, '2')])
    expect(w.reads.length).toBeGreaterThan(before)
  })
})

describe('a declaration that moved on', () => {
  const now = calendarEnvironmentSettings
  const reworded = changed(now, '2')
  const ASIA = { calendar: 'cn-legal-holidays', timezone: 'Asia/Tokyo' }
  const faced = (definition: SettingDefinitions, version: string): SettingDefinitions => ({
    ...definition,
    version,
    items: definition.items.map(item => ({
      ...item,
      presentation: {
        ...item.presentation,
        experiment: { consequence: 'c', owner: 'o', review: '0.2.0' },
      },
    })),
  })
  /** The same declaration, with another meaning of one item. */
  const remeant = (definition: SettingDefinitions, itemId: string, version: string) => ({
    ...definition,
    version,
    items: definition.items.map(item =>
      item.id === itemId
        ? { ...item, presentation: { ...item.presentation, adoption: 'reload' as const } }
        : item,
    ),
  })
  const set = (under = now) => new Map([['environment', { under, values: ASIA }]])
  const held = (...definitions: SettingDefinitions[]) =>
    new Map<string, Stored>([
      [
        'environment',
        { definition: definitions[0]!, ...(definitions[1] && { before: definitions[1] }) },
      ],
    ])
  const open = async (w: ReturnType<typeof owner>, definition: SettingDefinitions) =>
    (await independentTargetsOf(w.input).ensure([definition])).get(CALENDAR)

  it('keeps what a person set where only its words or its experiment face are others', async () => {
    for (const next of [reworded, faced(now, '2')]) {
      const w = owner(held(now), { values: set() })
      expect(await open(w, next)).toBe('ready')
      expect(w.values.get('environment')).toEqual({ under: next, values: ASIA })
      expect(w.said).toEqual([])
    }
    const back = owner(held(faced(now, '2')), { values: set(faced(now, '2')) })
    expect(await open(back, now)).toBe('ready')
    expect(back.values.get('environment')?.values).toEqual(ASIA)
  })

  it('leaves behind only the item that means something else, and says which', async () => {
    const w = owner(held(now), { values: set() })
    expect(await open(w, remeant(now, 'timezone', '2'))).toBe('ready')
    expect(w.values.get('environment')?.values).toEqual({ calendar: ASIA.calendar })
    expect(w.said).toEqual([expect.stringContaining('without what was set of timezone')])
  })

  it('ends a move that a process left halfway, and only then begins the next', async () => {
    const halfway = owner(held(reworded, now), { values: set() })
    expect(await open(halfway, reworded)).toBe('ready')
    expect(halfway.writes).toEqual([])
    expect(halfway.values.get('environment')).toEqual({ under: reworded, values: ASIA })
    const third = changed(reworded, '3')
    const further = owner(held(reworded, now), { values: set() })
    expect(await open(further, third)).toBe('ready')
    expect(further.values.get('environment')).toEqual({ under: third, values: ASIA })
  })

  it('answers unavailable while the values did not move, and tries again', async () => {
    const w = owner(held(now), { values: set(), rebaseFails: 1 })
    const targets = independentTargetsOf(w.input)
    expect((await targets.ensure([reworded])).get(CALENDAR)).toBe('unavailable')
    expect(w.values.get('environment')?.under).toBe(now)
    expect((await targets.ensure([reworded])).get(CALENDAR)).toBe('ready')
    expect(w.values.get('environment')).toEqual({ under: reworded, values: ASIA })
  })

  it('moves nothing that was set under a definition it does not know', async () => {
    const w = owner(held(reworded, now), { values: set(changed(now, '0')) })
    expect(await open(w, reworded)).toBe('unavailable')
    expect(w.values.get('environment')?.values).toEqual(ASIA)
  })
})

describe('settings an asset brought', () => {
  const brought = (providerId = 'plugin:shops', definitionId = 'mcp:tea'): SettingDefinitions => ({
    ...calendarEnvironmentSettings,
    providerId,
    definitionId,
  })
  const target = (definition: SettingDefinitions, holdingRef?: string): SettingsTarget => ({
    ...independentTarget(definition, TENANT),
    ...(holdingRef === undefined ? {} : { holdingRef }),
  })

  /** The targets of a tenant over a map keyed by target, beside what it holds: a name to its holding. */
  function world(open: readonly SettingsTarget[] = []) {
    const at = (named: SettingsTarget) => JSON.stringify(targetSortKey(named))
    type Row = { target: SettingsTarget; definition?: SettingDefinitions; retired: boolean }
    const rows = new Map(
      open.map((each): [string, Row] => [at(each), { target: each, retired: false }]),
    )
    const w = {
      rows,
      held: new Map<string, string>(),
      removed: new Set<string>(),
      fails: false,
      pages: 0,
      said: [] as string[],
      open: () => [...rows.values()].filter(({ retired }) => !retired).map(row => row.target),
      remove(name: string) {
        w.removed.add(w.held.get(name) ?? '')
        w.held.delete(name)
      },
    }
    const input = {
      tenantRef: TENANT,
      warn: (message: string) => w.said.push(message),
      holdings: {
        async of({ category, name }: { category: string; name: string }) {
          if (w.fails) throw new Error('the assets are away')
          return w.held.get(`${category}:${name}`)
        },
        isRemoved: async (holding: string) => w.removed.has(holding),
      },
      releaseSettings: { rebase: async () => ({ kind: 'current' }) },
      owner: {
        async openTargets({ after }: { after: string | null }) {
          w.pages += 1
          const rest = [...rows].filter(([key, row]) => !row.retired && key > (after ?? '')).sort()
          const page = rest.slice(0, 1)
          return {
            kind: 'targets',
            targets: page.map(([, row]) => ({ target: row.target, ownerRevision: 1 })),
            next: rest.length > 1 ? page[0]?.[0] : null,
          }
        },
        async readTarget(named: SettingsTarget) {
          const row = rows.get(at(named))
          return row === undefined
            ? { kind: 'not_found' }
            : {
                kind: 'found',
                retired: row.retired,
                projection: { definition: row.definition, sources: layout() },
              }
        },
        async mutate(command: {
          kind: string
          target?: SettingsTarget
          record?: { target: SettingsTarget; definition: SettingDefinitions }
        }) {
          if (command.record !== undefined) {
            const { target: named, definition } = command.record
            rows.set(at(named), { target: named, definition, retired: false })
          } else rows.get(at(command.target!))!.retired = true
          return { kind: 'committed' }
        },
      },
    }
    return { w, targets: independentTargetsOf(input as unknown as IndependentTargetsInput) }
  }
  const stateIn = (
    states: ReadonlyMap<string, string>,
    { providerId, definitionId }: SettingDefinitions,
  ) => states.get(JSON.stringify([providerId, definitionId]))

  it('are of the holding that brought them, and stay while it is held, declared or not', async () => {
    const { w, targets } = world()
    w.held.set('plugin:shops', 'held-1')
    expect(stateIn(await targets.ensure([brought()]), brought())).toBe('ready')
    expect(w.open()).toEqual([target(brought(), 'held-1')])
    targets.changed()
    await targets.ensure([])
    expect(w.open()).toEqual([target(brought(), 'held-1')])
    expect(await targets.current(target(brought()))).toEqual(target(brought(), 'held-1'))
  })

  it('go with the holding once it is removed, and the name held again has its own', async () => {
    const { w, targets } = world()
    w.held.set('plugin:shops', 'held-1')
    await targets.ensure([brought(), calendarEnvironmentSettings])
    w.remove('plugin:shops')
    targets.changed()
    // The plugin is still being unloaded: what it declared is there a moment longer.
    expect(stateIn(await targets.ensure([brought()]), brought())).toBe('unavailable')
    expect(w.open()).toEqual([target(calendarEnvironmentSettings)])
    w.held.set('plugin:shops', 'held-2')
    targets.changed()
    await targets.ensure([brought()])
    expect(w.open()).toEqual([target(calendarEnvironmentSettings), target(brought(), 'held-2')])
  })

  it('a holding that is not found but not removed either keeps what was set for it', async () => {
    const { w, targets } = world([target(brought(), 'held-1')])
    await targets.ensure([])
    expect(w.open()).toEqual([target(brought(), 'held-1')])
  })

  it('left open without a holding, from before targets named one, are retired; those of no asset are not', async () => {
    const calendar = target(calendarEnvironmentSettings)
    const { w, targets } = world([calendar, target(brought()), target(brought('plugin:old'))])
    await targets.ensure([])
    expect(w.open()).toEqual([calendar])
  })

  it('are looked through once after each change of the assets, by all the reads there are at once', async () => {
    const { w, targets } = world()
    await Promise.all([targets.ensure([]), targets.ensure([])])
    await targets.ensure([])
    expect(w.pages).toBe(1)
    targets.changed()
    await targets.ensure([])
    expect(w.pages).toBe(2)
  })

  it('cannot be told while the assets are away: unavailable, said once read again, and nothing is retired', async () => {
    const { w, targets } = world([target(brought(), 'held-1')])
    w.fails = true
    expect(stateIn(await targets.ensure([brought()]), brought())).toBe('unavailable')
    expect(w.open()).toEqual([target(brought(), 'held-1')])
    w.fails = false
    w.held.set('plugin:shops', 'held-2')
    expect(stateIn(await targets.ensure([brought()]), brought())).toBe('ready')
  })
})
