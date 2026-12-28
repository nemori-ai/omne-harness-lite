import { describe, expect, it } from 'vitest'
import { OFFICIAL_LOOP } from '@omne-harness/agent'
import { definitionLoopStanding, type LoopFacts } from '@omne-harness/agent-contract'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import { heldLoops, oneLoop } from '../../../src/rows/agent-loops/catalog.ts'
import { loopStandingOf, loopTarget, notOfCalls } from '../../../src/rows/session-access/loops.ts'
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

const GIVEN = async (): Promise<LoopFacts> => ({
  found: [],
  definitions: { kind: 'any' },
  modelKinds: { kind: 'any' },
  workflows: { kind: 'any' },
})

describe('whether a session of an Agent definition may select a name', () => {
  const open = definitionLoopStanding({ references: [] })
  const basisOf = (name: string, version: string) => ({
    kind: 'selectable',
    basis: { owner: 'agent-loops', record: name, revision: version, digest: version },
  })
  const reads = {
    ...definition('reads'),
    graph: straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]], { finish: 'read' }),
  }

  it('answers selectable with the judgment it fits by, the reason it may not, or unavailable', async () => {
    const layers = layersOf([{ name: 'careful' }, { name: 'off', disabled: true }])
    expect(await loopTarget(layers, 'careful', open, GIVEN)).toEqual(
      basisOf('careful', 'sha256:v1'),
    )
    expect(await loopTarget(layers, 'off', open, GIVEN)).toEqual({
      kind: 'refused',
      reason: 'disabled',
      detail: null,
    })
    expect(await loopTarget(layers, 'nope', open, GIVEN)).toEqual({
      kind: 'refused',
      reason: 'unknown-name',
      detail: null,
    })
    expect(await loopTarget(undefined, 'careful', open, GIVEN)).toEqual({ kind: 'unavailable' })
    const faulty = layersOf([{ name: 'careful' }], 'candidates')
    expect(await loopTarget(faulty, 'careful', open, GIVEN)).toEqual({ kind: 'unavailable' })
  })

  it('cannot judge without the Agent definition: unavailable, not selectable', async () => {
    const layers = layersOf([{ name: 'careful' }])
    expect(await loopTarget(layers, 'careful', undefined, GIVEN)).toEqual({ kind: 'unavailable' })
    expect(await loopTarget(layers, 'default', undefined, GIVEN)).toEqual({ kind: 'unavailable' })
  })

  it('a loop that uses a tool the definition does not reference is unfit, and says what is missing', async () => {
    const layers = layersOf([{ name: 'reads', body: reads }])
    expect(await loopTarget(layers, 'reads', open, GIVEN)).toEqual({
      kind: 'refused',
      reason: 'unfit',
      detail: 'the definition references no tool named read_file',
    })
    const referenced = definitionLoopStanding({
      references: [{ capability: { category: 'tool', name: 'read_file' } }],
    })
    expect(await loopTarget(layers, 'reads', referenced, GIVEN)).toEqual(
      basisOf('reads', 'sha256:v1'),
    )
  })

  it('a loop outside the scope the definition writes is not allowed, with everything that is missing', async () => {
    const layers = layersOf([{ name: 'reads', body: reads }])
    const scoped = definitionLoopStanding({ references: [], allowedLoops: ['default'] })
    expect(await loopTarget(layers, 'reads', scoped, GIVEN)).toEqual({
      kind: 'refused',
      reason: 'not-allowed',
      detail:
        'the definition does not allow the loop reads; the definition references no tool named read_file',
    })
  })

  it('the official loop is judged like any other, without the layers', async () => {
    expect(await loopTarget(undefined, 'default', open, GIVEN)).toEqual(
      basisOf('default', OFFICIAL_LOOP.version),
    )
    const scoped = definitionLoopStanding({
      references: [],
      defaultLoop: 'careful',
      allowedLoops: ['careful'],
    })
    expect(await loopTarget(undefined, 'default', scoped, GIVEN)).toEqual({
      kind: 'refused',
      reason: 'not-allowed',
      detail: 'the definition does not allow the loop default',
    })
  })
})

describe('the loop of calls (AG-64)', () => {
  const calling = (allowedLoops?: readonly string[]) =>
    definitionLoopStanding({
      references: [],
      ...(allowedLoops === undefined ? {} : { allowedLoops: [...allowedLoops] }),
    })

  it('is no name a session, a dispatch or an agent can select, whatever the definition allows', async () => {
    for (const standing of [calling(), calling(['default', 'live'])])
      expect(await loopTarget(undefined, 'live', standing, GIVEN)).toEqual({
        kind: 'refused',
        reason: 'unknown-name',
        detail: null,
      })
  })

  it('kept as the choice of a session of before, is none; the front of a call runs it', () => {
    const relation = { kind: 'child', parent: 'ses_1', basis: { record: 'leg/l1' } }
    const at = (purpose: string, name: string, more = {}) =>
      notOfCalls({ kind: 'named', name }, { creation: { purpose, ...more } } as never)
    expect(at('conversation', 'live')).toEqual({ kind: 'none' })
    expect(at('call', 'live', { relation })).toEqual({ kind: 'named', name: 'live' })
    // A member names the purpose of a session they make, never whose child it is.
    expect(at('call', 'live')).toEqual({ kind: 'none' })
    expect(at('conversation', 'careful')).toEqual({ kind: 'named', name: 'careful' })
  })
})

describe('how the Agent definition of a session stands to loops, as the adoptions resolve it', () => {
  const asked = {
    principal: {},
    tenant: 'tenant' as never,
    adoption: { name: 'coding@1' } as never,
  }
  const withAdoptions = (adoptions: unknown) =>
    loopStandingOf({ get: () => adoptions } as never)(asked)
  const definition = { references: [], defaultLoop: 'careful' }

  it('is read from the definition the adoption resolves to, for the one who asks', async () => {
    const seen: unknown[] = []
    const resolve = async (input: unknown) => {
      seen.push(input)
      return { ok: { definition, extensions: [] } }
    }
    expect(await withAdoptions({ resolve })).toEqual(definitionLoopStanding(definition))
    expect(seen).toEqual([asked])
  })

  it('is not known while the adoptions are away or refuse: nothing is assumed in its place', async () => {
    expect(await withAdoptions(undefined)).toBeUndefined()
    const resolve = async () => ({ failure: { kind: 'unavailable' } })
    expect(await withAdoptions({ resolve })).toBeUndefined()
  })
})

describe('what only the moment can say of a loop (AG-53, as the session sees it)', () => {
  const open = definitionLoopStanding({ references: [] })

  it('asks only for what the graph names; a kind with no model now is unfit, and an unreadable moment is unavailable', async () => {
    const layers = layersOf([{ name: 'careful' }])
    const asked: unknown[] = []
    const none = async (asks: unknown): Promise<LoopFacts> => {
      asked.push(asks)
      return {
        found: [],
        definitions: { kind: 'listed', names: [] },
        modelKinds: { kind: 'listed', kinds: [] },
        workflows: { kind: 'listed', names: [] },
      }
    }
    expect(await loopTarget(layers, 'careful', open, none)).toEqual({
      kind: 'refused',
      reason: 'unfit',
      detail: 'no llm model can be chosen now',
    })
    expect(asked).toMatchObject([{ definitions: [], modelKinds: ['llm'] }])
    expect(await loopTarget(layers, 'careful', open, async () => undefined)).toEqual({
      kind: 'unavailable',
    })
  })
})
