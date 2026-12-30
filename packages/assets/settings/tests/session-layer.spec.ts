import { describe, expect, it } from 'vitest'
import {
  defineSettings,
  evaluateForSession,
  sessionTakes,
  settingsIdentity,
  type SettingDefinitions,
  type SettingSource,
} from '../src/index.ts'

type Item = SettingDefinitions['items'][number]
const item = (id: string, more: Partial<Item> = {}): Item => ({
  id,
  groupId: 'g',
  category: 'preference',
  presentation: { title: id, description: id, impact: id, clear: id, adoption: 'next-boundary' },
  valueSchema: { type: 'boolean' },
  default: { kind: 'value', value: false },
  merge: 'override',
  sensitivity: 'ordinary',
  ...more,
})
const definitionOf = (...items: Item[]): SettingDefinitions => ({
  providerId: 'session',
  definitionId: 'handoffs',
  version: '1',
  groups: [{ id: 'g', parentId: null, title: 'g', description: 'g', order: 0 }],
  items,
})
const open = item('unlimited', { perSession: true })
const definition = definitionOf(open, item('elsewhere'))
type Held = Readonly<{ value?: boolean | undefined; locked?: boolean }>
const tenant = ({ value, locked = false }: Held): SettingSource => ({
  id: 'tenant',
  values:
    value === undefined && !locked
      ? []
      : [
          {
            itemId: 'unlimited',
            value: value === undefined ? { kind: 'absent' } : { kind: 'value', value },
            locked,
          },
        ],
})
const effective = (held: Held, session: Readonly<Record<string, unknown>>, of = definition) => {
  const result = evaluateForSession({ definition: of, sources: [tenant(held)], session })
  if (result.kind !== 'complete') throw new Error(result.kind)
  const [first] = result.entries
  return [first?.value.kind === 'value' ? first.value.value : null, first?.source]
}

describe('what one session set of its own', () => {
  it('holds over the tenant, unless the tenant locked it; without one the tenant holds', () => {
    for (const value of [undefined, true, false])
      for (const locked of [false, true])
        for (const own of [undefined, true, false]) {
          const outer = value === undefined ? [false, 'default'] : [value, 'tenant']
          expect([
            { value, locked, own },
            effective(
              { ...(value === undefined ? {} : { value }), locked },
              own === undefined ? {} : { unlimited: own },
            ),
          ]).toEqual([
            { value, locked, own },
            own === undefined || locked ? outer : [own, 'session'],
          ])
        }
  })

  it('is as if unset where the declaration does not take it, and hurts no other item', () => {
    for (const session of [
      { unlimited: 'yes' },
      { unlimited: null },
      { gone: true },
      { elsewhere: true },
    ]) {
      expect(effective({ value: true }, session)).toEqual([true, 'tenant'])
      const all = evaluateForSession({ definition, sources: [tenant({})], session })
      expect(all).toMatchObject({ entries: [{}, { itemId: 'elsewhere', source: 'default' }] })
    }
    const retired = { reason: 'r', now: 'n' }
    const given = item('unlimited', {
      perSession: true,
      presentation: { ...open.presentation, retired },
    })
    expect(effective({}, { unlimited: true }, definitionOf(given))).toEqual([false, 'default'])
    expect(sessionTakes(undefined, true)).toBe(false)
  })
})

describe('an item a session may have its own value of', () => {
  it('is an open preference where the innermost value holds', () => {
    expect(defineSettings(definition).kind).toBe('defined')
    const wrong: Partial<Item>[] = [
      { category: 'governance' },
      { category: 'binding' },
      { merge: 'disabled' },
      { sensitivity: 'secret', default: { kind: 'absent' } },
    ]
    for (const more of wrong) {
      expect(defineSettings(definitionOf(item('x', more))).kind).toBe('defined')
      expect(defineSettings(definitionOf(item('x', { ...more, perSession: true })))).toEqual({
        kind: 'invalid_input',
      })
    }
  })

  it('means what it meant before a session could have its own, whichever sessions those are', () => {
    const some = item('unlimited', { perSession: true, sessionsOf: ['researcher'] })
    for (const each of [open, some])
      expect(settingsIdentity(definitionOf(each))).toEqual(
        settingsIdentity(definitionOf(item('unlimited'))),
      )
  })

  it('is kept to some agents, or told where a session begins, only when a session can have its own', () => {
    const told = { presentation: { ...open.presentation, opening: 'It costs more.' } }
    const none = item('x', { sessionsOf: [], perSession: true })
    expect(defineSettings(definitionOf(none)).kind).toBe('invalid_input')
    for (const more of [{ sessionsOf: ['researcher', 'writer'] }, told]) {
      expect(defineSettings(definitionOf(item('x', more))).kind).toBe('invalid_input')
      const given = item('x', { ...more, perSession: true })
      expect(defineSettings(definitionOf(given)).kind).toBe('defined')
    }
  })
})

it('is what the innermost layer says up to the first lock, for every way two layers and a session can be set', () => {
  const says = [undefined, true, false]
  const layers = says.flatMap(value => [false, true].map(locked => ({ value, locked })))
  const { presentation } = open
  const retired = { ...presentation, retired: { reason: 'r', now: 'n' } }
  const kinds = [open, item('unlimited'), { ...open, presentation: retired }]
  let walked = 0
  for (const [at, kind] of kinds.entries())
    for (const outer of layers)
      for (const inner of layers)
        for (const own of [...says, 'odd']) {
          const sources = [{ ...tenant(outer), id: 'organization' }, tenant(inner)]
          const session = own === undefined ? {} : { unlimited: own }
          const result = evaluateForSession({ definition: definitionOf(kind), sources, session })
          const held = outer.locked || inner.locked
          const inside = at === 0 && !held && typeof own === 'boolean' ? own : undefined
          const second = outer.locked ? undefined : inner.value
          const due = at === 2 ? false : (inside ?? second ?? outer.value ?? false)
          expect(result).toMatchObject({ entries: [{ value: { kind: 'value', value: due } }] })
          walked += 1
        }
  expect(walked).toBe(3 * 6 * 6 * 4)
})
