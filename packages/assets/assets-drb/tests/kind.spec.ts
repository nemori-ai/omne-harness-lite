import { describe, expect, it } from 'vitest'
import { NO_CONTRIBUTION, type DrbId } from '@omne-harness/drb-contract'
import { ASKER, ROLE, asset, assetWorld, capability, held } from './world.ts'

const DRB = 'drb_00000001' as DrbId
const TOOL = asset('capability')
const OBJECT = asset('object')

describe('recognising an asset member', () => {
  it('finds an asset the tenant can read, by the category and name of its identity', async () => {
    const world = assetWorld()
    expect(await world.kind.resolve(TOOL, ASKER)).toEqual({
      state: 'found',
      title: 'Review',
      describe: 'reviews a change',
    })
    world.answers(held({ kind: 'selected' }, null))
    expect(await world.kind.resolve(OBJECT, ASKER)).toEqual({
      state: 'found',
      title: 'skill:review',
      describe: 'version 3',
    })
    expect(world.asked).toEqual([capability('skill', 'review'), capability('skill', 'review')])
  })

  it('answers not found alike for an absent asset and one the tenant may not read', async () => {
    const world = assetWorld()
    for (const kind of ['absent', 'denied'] as const) {
      world.answers({ kind })
      expect(await world.kind.resolve(TOOL, ASKER)).toEqual({ state: 'not-found' })
      expect(await world.kind.availability(TOOL, ASKER)).toEqual({
        state: 'unavailable',
        reason: 'no such asset, or you may not see it',
      })
    }
  })

  it('is usable when held and selected, and says why not when disabled, without eligibility or blocked', async () => {
    const world = assetWorld()
    const answers = []
    for (const standing of [
      { kind: 'selected' },
      { kind: 'filtered', reason: 'disabled' },
      { kind: 'filtered', reason: 'ineligible' },
      { kind: 'filtered', reason: 'blocked', by: 'organization' },
    ] as const) {
      world.answers(held(standing))
      answers.push(await world.kind.availability(OBJECT, ASKER))
    }
    expect(answers).toEqual([
      { state: 'ready' },
      { state: 'unavailable', reason: 'it is disabled; enable it to use it' },
      { state: 'unavailable', reason: 'this tenant has no eligibility to use it' },
      { state: 'unavailable', reason: 'a layer above blocks it (organization)' },
    ])
  })

  it('answers basis unavailable when the assets or its layer cannot be read, or the port throws', async () => {
    const world = assetWorld()
    world.answers({ kind: 'unavailable' })
    const down = { state: 'basis-unavailable', reason: 'the assets cannot be read now' }
    expect(await world.kind.resolve(TOOL, ASKER)).toEqual(down)
    expect(await world.kind.availability(TOOL, ASKER)).toEqual(down)
    world.answers(held({ kind: 'unavailable', layer: 'organization' }))
    expect(await world.kind.availability(TOOL, ASKER)).toEqual({
      state: 'basis-unavailable',
      reason: 'the layer organization cannot be read now',
    })
    world.answers(new Error('boom'))
    const threw = { state: 'basis-unavailable', reason: 'the assets could not be asked: boom' }
    expect(await world.kind.resolve(TOOL, ASKER)).toEqual(threw)
    expect(await world.kind.availability(TOOL, ASKER)).toEqual(threw)
  })

  it('reads an identity or a scope not of its shape as naming nothing, and asks nobody', async () => {
    const world = assetWorld()
    const refs = [
      asset(undefined),
      asset('tool'),
      asset(null),
      { kind: 'asset', identity: 'skill:review', scope: 'capability' },
      { kind: 'asset', identity: 'skill:review', scope: { as: 'object', extra: 1 } },
      asset('object', 'review'),
      asset('object', ':review'),
      asset('object', 'skill:'),
    ]
    for (const ref of refs) {
      expect(await world.kind.resolve(ref, ASKER)).toEqual({ state: 'not-found' })
      expect(await world.kind.operations(ref, ROLE, ASKER)).toEqual({
        state: 'unsupported',
        reason: 'no such asset, or you may not see it',
      })
      expect(await world.kind.contributes(ref, ASKER)).toEqual(NO_CONTRIBUTION)
    }
    expect(world.asked).toEqual([])
  })
})

describe('an asset held as a capability', () => {
  it('has no operations and brings its own reference as a source of the layer', async () => {
    const world = assetWorld()
    expect(await world.kind.operations(TOOL, ROLE, ASKER)).toEqual({
      state: 'unsupported',
      reason: 'held as a capability: it is used, not managed, here',
    })
    expect(await world.kind.contributes(TOOL, ASKER)).toEqual({
      roots: [],
      layer: [{ key: 'asset:skill:review', source: { kind: 'asset', asset: 'skill:review' } }],
    })
  })
})

describe('an asset held as a work object', () => {
  it('brings nothing to a session', async () => {
    expect(await assetWorld().kind.contributes(OBJECT, ASKER)).toEqual(NO_CONTRIBUTION)
  })

  it('hands show, impact, publish, enable and disable to OmneExtensions with its category and name', async () => {
    const answer = await assetWorld().kind.operations(OBJECT, ROLE, ASKER)
    if (answer.state !== 'supported') throw new Error(answer.reason)
    expect(answer.value.map(spec => [spec.name, spec.target, spec.effect])).toEqual(
      ['show', 'impact', 'publish', 'enable', 'disable'].map(name => [
        name,
        { tool: 'OmneExtensions', command: name },
        'internal',
      ]),
    )
    const bind = (name: string, input: Parameters<(typeof answer.value)[number]['bind']>[0]) =>
      answer.value.find(spec => spec.name === name)!.bind(input, OBJECT.scope)
    expect([
      bind('show', {}),
      bind('impact', { change: 'disable' }),
      bind('publish', { id: 'a1', dir: 'draft' }),
      bind('enable', { id: 'a2', category: 'skill', name: 'review' }),
    ]).toEqual([
      { ok: true, arguments: { category: 'skill', name: 'review' } },
      { ok: true, arguments: { change: 'disable', category: 'skill', name: 'review' } },
      { ok: true, arguments: { id: 'a1', dir: 'draft', category: 'skill', name: 'review' } },
      { ok: true, arguments: { id: 'a2', category: 'skill', name: 'review' } },
    ])
    expect([
      bind('disable', { id: 'a3', name: 'other' }),
      bind('enable', { id: 'a3', category: 'tool' }),
      bind('disable', {}),
      bind('show', { dir: 'x' }),
      bind('show', []),
    ]).toEqual([
      { ok: false, reason: 'this member is skill:review; it names no other extension' },
      { ok: false, reason: 'this member is skill:review; it names no other extension' },
      { ok: false, reason: 'disable needs id' },
      { ok: false, reason: 'show has no field dir' },
      { ok: false, reason: 'the input is an object of named fields' },
    ])
  })
})

describe('changes and settling', () => {
  it('can only be queried, has nothing to settle, and on waking says whether it could be read', async () => {
    const world = assetWorld()
    expect(await world.kind.changes(OBJECT, ASKER)).toEqual({
      state: 'query-only',
      how: 'show reads it again',
    })
    for (const event of ['sleep', 'release', 'delete'] as const)
      expect(await world.kind.settle(TOOL, event, DRB, ASKER)).toEqual({ state: 'done' })
    expect(world.asked).toEqual([])
    expect(await world.kind.settle(TOOL, 'wake', DRB, ASKER)).toEqual({
      state: 'done',
      verified: true,
    })
    world.answers({ kind: 'unavailable' })
    expect(await world.kind.settle(TOOL, 'wake', DRB, ASKER)).toEqual({
      state: 'done',
      verified: false,
      note: 'the assets cannot be read now',
    })
  })
})
