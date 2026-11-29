import { describe, expect, it } from 'vitest'
import { heldLoops, oneLoop } from '../../../src/rows/agent-loops/catalog.ts'
import { loopTarget } from '../../../src/rows/session-access/loops.ts'
import { definition, layersOf } from './loop-layers.ts'

describe('the loop definition of one name in force for a tenant', () => {
  it('is the held one, decoded from its stored body, with the version in force', async () => {
    const found = await oneLoop(layersOf([{ name: 'careful', version: 'sha256:v2' }]), 'careful')
    expect(found).toEqual({
      ok: {
        kind: 'held',
        name: 'careful',
        version: 'sha256:v2',
        definition: definition('careful'),
      },
    })
  })

  it('is disabled when the tenant turned it off, and none when nothing of that name is held', async () => {
    const layers = layersOf([{ name: 'careful', disabled: true }])
    expect(await oneLoop(layers, 'careful')).toEqual({ ok: { kind: 'disabled', name: 'careful' } })
    expect(await oneLoop(layers, 'other')).toEqual({ ok: null })
    expect(await oneLoop(layers, 'not a name')).toEqual({ ok: null })
  })

  it.each([
    ['its layer cannot be read', [{ name: 'careful' }], 'candidates'],
    ['its body is gone', [{ name: 'careful', body: null }], undefined],
    [
      'its body is not a loop definition',
      [{ name: 'careful', body: { name: 'careful' } }],
      undefined,
    ],
    ['its body names another loop', [{ name: 'careful', body: definition('other') }], undefined],
  ] as const)('is unknown when %s', async (_, held, fault) => {
    expect(await oneLoop(layersOf(held, fault), 'careful')).toEqual({ failure: 'unavailable' })
  })
})

describe('every loop definition the tenant holds', () => {
  it('lists each name once over every page, sorted, the disabled ones as disabled', async () => {
    const held = [{ name: 'gamma' }, { name: 'alpha', disabled: true }, { name: 'beta' }]
    const listed = await heldLoops(layersOf(held))
    expect('ok' in listed && listed.ok.map(one => [one.name, one.kind])).toEqual([
      ['alpha', 'disabled'],
      ['beta', 'held'],
      ['gamma', 'held'],
    ])
  })

  it.each([
    ['a layer cannot be listed', [{ name: 'beta' }], 'list'],
    ['the listing is partial', [{ name: 'beta' }], 'partial'],
    ['one definition cannot be read', [{ name: 'alpha' }, { name: 'beta', body: null }], undefined],
  ] as const)('is unknown as a whole when %s', async (_, held, fault) => {
    expect(await heldLoops(layersOf(held, fault))).toEqual({ failure: 'unavailable' })
  })
})

describe('whether a session may select a name', () => {
  it('answers selectable, the reason it may not, or unavailable', async () => {
    const layers = layersOf([{ name: 'careful' }, { name: 'off', disabled: true }])
    expect(await loopTarget(layers, 'careful')).toEqual({ kind: 'selectable' })
    expect(await loopTarget(layers, 'off')).toEqual({
      kind: 'refused',
      reason: 'disabled',
      detail: null,
    })
    expect(await loopTarget(layers, 'nope')).toEqual({
      kind: 'refused',
      reason: 'unknown-name',
      detail: null,
    })
    expect(await loopTarget(undefined, 'careful')).toEqual({ kind: 'unavailable' })
    expect(await loopTarget(layersOf([{ name: 'careful' }], 'candidates'), 'careful')).toEqual({
      kind: 'unavailable',
    })
  })
})
