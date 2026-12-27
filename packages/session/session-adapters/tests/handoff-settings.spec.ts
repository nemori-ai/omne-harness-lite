import { describe, expect, it } from 'vitest'
import { settingItem } from '@omne-harness/session-contract'
import { evidence } from '@omne-harness/session-contract/testing'
import { defineSettings } from '@omne-harness/settings'
import {
  handoffsLiftedBy,
  sessionHandoffSettings,
  unlimitedHandoffsItem,
} from '../src/handoff-settings.ts'

type Set = Readonly<{ value: boolean | null; locked?: boolean }>
const layer = (id: string, { value, locked = false }: Set) => ({
  id,
  values: [
    {
      itemId: 'unlimited',
      value: value === null ? ({ kind: 'absent' } as const) : ({ kind: 'value', value } as const),
      locked,
    },
  ],
})
const thread = (value: boolean | null) => ({
  changes: [
    {
      kind: 'declaration',
      item: unlimitedHandoffsItem,
      value: value === null ? null : ({ kind: 'boolean', value } as const),
      basis: evidence('set'),
    } as const,
  ],
})

describe('whether the limit of the handoffs is lifted', () => {
  it('is a setting a session can have of its own, and off until somebody turns it on', () => {
    expect(defineSettings(sessionHandoffSettings).kind).toBe('defined')
    expect(handoffsLiftedBy([], {})).toBe(false)
    expect(unlimitedHandoffsItem).toBe(
      settingItem({ providerId: 'session', definitionId: 'handoffs', itemId: 'unlimited' }),
    )
  })

  it('goes by the thread where it says, by the tenant where it does not or was cleared', () => {
    for (const tenant of [true, false, null])
      for (const own of [true, false, null]) {
        const lifted = handoffsLiftedBy([layer('tenant', { value: tenant })], thread(own))
        expect([tenant, own, lifted]).toEqual([tenant, own, own ?? tenant ?? false])
      }
  })

  it('goes by the layer that locked it, whatever the thread says', () => {
    for (const held of [true, false])
      for (const own of [true, false, null])
        expect(
          handoffsLiftedBy([layer('tenant', { value: held, locked: true })], thread(own)),
        ).toBe(held)
  })

  it('is not lifted by layers that do not fit the declaration', () => {
    const odd = [
      { id: 'tenant', values: [{ ...layer('x', { value: true }).values[0]!, itemId: 'gone' }] },
    ]
    expect(handoffsLiftedBy(odd, thread(true))).toBe(false)
  })
})
