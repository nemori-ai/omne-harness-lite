import { describe, expect, it } from 'vitest'
import {
  parsePlace,
  placeOf,
  placeText,
  samePlace,
  type SessionPlace,
} from '@omne-harness/session-contract'
import { testingWorkspace } from '@omne-harness/session-contract/testing'

const NOWHERE: SessionPlace = { workspace: null, workspaceAttachment: null }
const shop = testingWorkspace('wsp_00000000000000000000000001')
const docs = testingWorkspace('wsp_00000000000000000000000002')
const at = (workspace: typeof shop, instance: string, basis = 'b1'): SessionPlace => ({
  workspace,
  workspaceAttachment: { instance, basis },
})
const inDrb = (drb: string, basis = 'in-use@1'): SessionPlace => ({
  ...NOWHERE,
  drb: { drb, basis },
})
const EMPTIED: SessionPlace = { ...NOWHERE, emptied: true }
const BOTH = [
  { workspace: 'wsp_1', instance: 'i1', name: 'shop', writable: true },
  { workspace: 'wsp_2', instance: 'i2', name: 'docs', writable: false },
]
const PLACES: readonly SessionPlace[] = [
  NOWHERE,
  EMPTIED,
  at(shop, 'i1'),
  inDrb('drb_1'),
  { ...at(shop, 'i1'), attached: BOTH.slice(0, 1) },
  { ...inDrb('drb_1'), attached: BOTH },
]
const sessionAt = (creation: SessionPlace, ...changed: readonly SessionPlace[]) =>
  ({
    creation,
    changes: changed.map(({ workspace, ...rest }) => ({
      kind: 'workspace',
      value: workspace,
      ...rest,
    })),
  }) as never

describe('the place a new session takes from another', () => {
  it.each(PLACES)('is where that session stands now, not where it was made: %o', place => {
    expect(placeOf(sessionAt(place))).toEqual(place)
    for (const before of PLACES) expect(placeOf(sessionAt(before, place))).toEqual(place)
  })

  it.each(PLACES)('reads back from its text as it was: %o', place => {
    expect(parsePlace(placeText(place))).toEqual(place)
  })

  it.each(['', 'not json', 'null', '7', '{}', '{"workspace":"not one"}'])(
    'is not read from a text that is none: %s',
    text => {
      expect(parsePlace(text)).toBeNull()
    },
  )

  it.each(PLACES)(
    'is sealed when that session was made sealed, wherever it went since: %o',
    place => {
      const sealed = { ...place, sealed: true } as const
      expect(placeOf(sessionAt(sealed))).toEqual(sealed)
      for (const before of PLACES)
        expect(placeOf(sessionAt({ ...before, sealed: true }, place))).toEqual(sealed)
      expect(placeOf(sessionAt(place))).not.toHaveProperty('sealed')
      expect(parsePlace(placeText(sealed))).toEqual(sealed)
      expect(samePlace(sealed, place)).toBe(false)
      expect(samePlace(sealed, { ...sealed })).toBe(true)
    },
  )

  it('has no text while its workspace is not a minted one', () => {
    const forged = { ...at(shop, 'i1'), workspace: { text: 'forged' } } as never
    expect(() => placeText(forged)).toThrow('was not minted')
  })

  it('is the same place whatever evidence it stands on, and another one when any part of it differs', () => {
    expect(samePlace(at(shop, 'i1'), at(shop, 'i1', 'b2'))).toBe(true)
    expect(samePlace(inDrb('drb_1'), inDrb('drb_1', 'in-use@2'))).toBe(true)
    expect(samePlace(inDrb('drb_1'), { ...inDrb('drb_1'), attached: BOTH })).toBe(true)
    const all = [NOWHERE, EMPTIED, at(shop, 'i1'), at(shop, 'i2'), at(docs, 'i1'), inDrb('drb_1')]
    for (const one of [...all, inDrb('drb_2')])
      for (const other of [...all, inDrb('drb_2')])
        expect(samePlace(one, other)).toBe(one === other || placeText(one) === placeText(other))
  })
})
