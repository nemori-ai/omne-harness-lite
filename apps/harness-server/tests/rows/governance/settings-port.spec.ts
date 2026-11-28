import type { PortCaller } from '@omne-harness/plugin-host-local'
import type { PortAnswer, PortData } from '@omne-harness/plugin-protocol'
import type { SettingDefinitions } from '@omne-harness/settings'
import { describe, expect, it } from 'vitest'
import {
  SETTINGS_PORT,
  settingsPortEntry,
  type SettingsReading,
} from '../../../src/rows/governance/settings-port.ts'

const item = (id: string, fallback: unknown) => ({
  id,
  groupId: 'look',
  category: 'preference',
  presentation: {
    title: id,
    description: `The ${id}.`,
    impact: 'Read again at the next call.',
    clear: 'Back to the default.',
    adoption: 'next-read',
  },
  valueSchema: { type: 'string' },
  default: fallback === undefined ? { kind: 'absent' } : { kind: 'value', value: fallback },
  merge: 'override',
  sensitivity: 'ordinary',
})

const declaration = (providerId: string, definitionId: string, items: readonly unknown[]) =>
  ({
    providerId,
    definitionId,
    version: '1',
    groups: [{ id: 'look', parentId: null, title: 'Look', description: 'How it looks.', order: 0 }],
    items,
  }) as SettingDefinitions

const TUNED = declaration('plugin:tuned', 'look', [
  item('greeting', 'hello'),
  item('motto', undefined),
  item('both', 'x'),
])
const AGAIN = declaration('plugin:tuned', 'more', [item('both', 'y')])
const OTHER = declaration('plugin:other', 'look', [item('theirs', 'no')])

const caller: PortCaller = { principal: null as never, tenant: 't1', plugin: 'tuned' }

type Read = (tenant: string, request: unknown) => Promise<unknown>

/** The port over the declarations of t1 and a settings read the case gives; what it was asked is kept. */
function port(read: Read | undefined) {
  const asked: unknown[] = []
  const reading: SettingsReading = {
    declared: tenant => (tenant === 't1' ? [TUNED, AGAIN, OTHER] : []),
    settings: () =>
      read === undefined
        ? undefined
        : ({
            bindingOf: (tenant: string, definition: SettingDefinitions) => ({
              request: { tenant, definition: definition.definitionId },
            }),
            read: (tenant: string, request: unknown) => {
              asked.push(request)
              return read(tenant, request)
            },
          } as never),
  }
  const entry = settingsPortEntry(reading)
  const opened = entry.item.make(caller) as Record<string, (input: PortData) => Promise<PortAnswer>>
  return { entry, call: (input: unknown) => opened['read']!(input as PortData), asked }
}

/** A read of one declaration whose tenant layer set these values. */
const basis = (definition: SettingDefinitions, values: Record<string, unknown>) => ({
  scopeKey: 's',
  revision: '1',
  completeness: 'complete',
  unavailableProviders: [],
  views: [
    {
      definition,
      state: {
        sources: [
          {
            id: 'tenant',
            values: Object.entries(values).map(([itemId, value]) => ({
              itemId,
              value: { kind: 'value', value },
              locked: false,
            })),
          },
        ],
      },
    },
  ],
})

describe('the port settings', () => {
  it('is put on plugin.ports under settings with one method, read', () => {
    const { entry } = port(undefined)
    expect([entry.point, entry.key, Object.keys(entry.item.methods)]).toEqual([
      'plugin.ports',
      SETTINGS_PORT,
      ['read'],
    ])
  })

  it('reads the value the tenant set, the default, or that there is none, for an item this plugin declared', async () => {
    const { call, asked } = port(async () => basis(TUNED, { greeting: 'hi there' }))
    expect(await call({ name: 'greeting' })).toEqual({
      outcome: 'done',
      value: { found: true, value: 'hi there' },
    })
    expect(asked).toEqual([{ tenant: 't1', definition: 'look' }])
    const unset = port(async () => basis(TUNED, {}))
    expect(await unset.call({ name: 'greeting' })).toEqual({
      outcome: 'done',
      value: { found: true, value: 'hello' },
    })
    expect(await unset.call({ name: 'motto' })).toEqual({
      outcome: 'done',
      value: { found: false },
    })
  })

  it.each([
    [null, 'invalid: name is the id of an item, a text that is not empty'],
    [{}, 'invalid: name is the id of an item, a text that is not empty'],
    [{ name: '' }, 'invalid: name is the id of an item, a text that is not empty'],
    [{ name: 3 }, 'invalid: name is the id of an item, a text that is not empty'],
    [{ name: 'theirs' }, 'not-declared: theirs is no item of the settings this plugin declared'],
    [{ name: 'nothing' }, 'not-declared: nothing is no item of the settings this plugin declared'],
    [{ name: 'both' }, 'ambiguous: two settings of this plugin have an item both'],
  ])('refuses %j without reading the settings: %s', async (input, reason) => {
    const { call, asked } = port(async () => basis(TUNED, {}))
    expect(await call(input)).toEqual({ outcome: 'refused', reason })
    expect(asked).toEqual([])
  })

  it.each<[string, Read | undefined, string]>([
    ['no settings service', undefined, 'the settings are not there now'],
    ['no read', async () => undefined, 'the settings of the tenant cannot be read now'],
    [
      'a refusal',
      async () => ({ kind: 'rejected', reason: 'forbidden' }),
      'the settings answered forbidden',
    ],
    [
      'a throw',
      () => Promise.reject(new Error('down')),
      'the settings of the tenant cannot be read now',
    ],
    [
      'no view',
      async () => ({ ...basis(TUNED, {}), views: [] }),
      'the settings did not answer for this declaration',
    ],
    [
      'a value that is not of the item',
      async () => basis(TUNED, { greeting: 7 }),
      'the value of the setting cannot be worked out now',
    ],
  ])('answers unavailable for %s', async (_case, read, reason) => {
    const { call } = port(read)
    expect(await call({ name: 'greeting' })).toEqual({ outcome: 'unavailable', reason })
  })
})
