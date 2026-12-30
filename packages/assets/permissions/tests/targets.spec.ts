import { describe, expect, it } from 'vitest'
import {
  definePermission,
  evaluatePermission,
  projectPermissionSettings,
  type PermissionRule,
} from '@omne-harness/permissions'
import { definition, evaluation, source } from './fixtures.ts'

const A = 'https://a.test'
const B = 'https://b.test'
type Layer = 'organization' | 'tenant' | 'session'

function targeted() {
  const input = evaluation()
  ;(input.declaration.definition as Record<string, unknown>)['targeted'] = true
  return input
}
function withRule(input: ReturnType<typeof evaluation>, layer: Layer, rule: PermissionRule) {
  return { ...input, sources: { ...input.sources, [layer]: { ...source(null), rule } } }
}
const at = (input: object, target?: string) =>
  evaluatePermission(target === undefined ? input : { ...input, target })
const valueOf = (result: ReturnType<typeof evaluatePermission>) =>
  result.kind === 'effective' ? result.value : result.kind

describe('a layer takes its pick for the target first (table two, the nine cells)', () => {
  const plain: PermissionRule = { pick: 'ask', allowedSet: null }
  const forA: PermissionRule = {
    pick: 'ask',
    allowedSet: null,
    targets: [{ target: A, pick: 'auto' }],
  }
  const forB: PermissionRule = {
    pick: 'ask',
    allowedSet: null,
    targets: [{ target: B, pick: 'auto' }],
  }

  it('uses the plain pick at a gate that is not targeted, with a target or without', () => {
    expect(valueOf(at(withRule(evaluation(), 'tenant', plain), A))).toBe('ask')
    expect(valueOf(at(withRule(evaluation(), 'tenant', plain)))).toBe('ask')
  })

  it('refuses a pick for a target at a gate that is not targeted: no such value can be written', () => {
    expect(at(withRule(evaluation(), 'tenant', forA), A)).toEqual({
      kind: 'invalid-input',
      reason: 'rule',
    })
    expect(at(withRule(evaluation(), 'tenant', forB))).toEqual({
      kind: 'invalid-input',
      reason: 'rule',
    })
  })

  it('uses the plain pick at a targeted gate when the layer has no pick for any target', () => {
    expect(valueOf(at(withRule(targeted(), 'tenant', plain), A))).toBe('ask')
    expect(valueOf(at(withRule(targeted(), 'tenant', plain)))).toBe('ask')
  })

  it('uses the pick for this target when the target is read, and the plain pick when it is not', () => {
    expect(valueOf(at(withRule(targeted(), 'tenant', forA), A))).toBe('auto')
    expect(valueOf(at(withRule(targeted(), 'tenant', forA)))).toBe('ask')
  })

  it('uses the plain pick when the layer picks only for other targets', () => {
    expect(valueOf(at(withRule(targeted(), 'tenant', forB), A))).toBe('ask')
    expect(valueOf(at(withRule(targeted(), 'tenant', forB)))).toBe('ask')
  })

  it('takes a pick for the target outside the allowed set of its layer as no pick for it', () => {
    const locked = {
      pick: 'ask',
      allowedSet: ['deny', 'ask'],
      targets: [{ target: A, pick: 'auto' }],
    }
    expect(valueOf(at(withRule(targeted(), 'tenant', locked), A))).toBe('ask')
  })
})

describe('the layers compose as before once each layer has taken its pick', () => {
  it('lets a prohibition of an outer layer pin through a lasting release of one site', () => {
    const input = withRule(targeted(), 'tenant', {
      pick: null,
      allowedSet: null,
      targets: [{ target: A, pick: 'auto' }],
    })
    const pinned = { ...input, sources: { ...input.sources, organization: source('deny') } }
    expect(at(pinned, A)).toMatchObject({ kind: 'denied', reason: 'active-prohibition' })
  })

  it('lets one site be released while the layer prohibits the rest', () => {
    const input = withRule(targeted(), 'tenant', {
      pick: 'deny',
      allowedSet: null,
      targets: [{ target: A, pick: 'auto' }],
    })
    expect(valueOf(at(input, A))).toBe('auto')
    expect(at(input, B)).toMatchObject({ kind: 'denied', reason: 'active-prohibition' })
    expect(at(input)).toMatchObject({ kind: 'denied', reason: 'active-prohibition' })
  })

  it('keeps counting a plain value written before the gate was targeted', () => {
    expect(valueOf(at(withRule(targeted(), 'tenant', { pick: 'auto', allowedSet: null }), A))).toBe(
      'auto',
    )
  })
})

describe('the picks for targets of one gate are bounded and well formed', () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      target: `https://s${String(index)}.test`,
      pick: 'auto',
    }))

  it('takes up to 256 targets and refuses the next, and refuses a target named twice', () => {
    expect(
      valueOf(
        at(
          withRule(targeted(), 'tenant', { pick: null, allowedSet: null, targets: many(256) }),
          'https://s255.test',
        ),
      ),
    ).toBe('auto')
    expect(
      at(withRule(targeted(), 'tenant', { pick: null, allowedSet: null, targets: many(257) })),
    ).toEqual({
      kind: 'invalid-input',
      reason: 'structure',
    })
    const twice = [
      { target: A, pick: 'auto' },
      { target: A, pick: 'deny' },
    ]
    expect(
      at(withRule(targeted(), 'tenant', { pick: null, allowedSet: null, targets: twice }), A),
    ).toEqual({
      kind: 'invalid-input',
      reason: 'rule',
    })
  })

  it('refuses a pick for a target that the definition does not declare, and a default with targets where none is told apart', () => {
    const undeclared = { pick: null, allowedSet: null, targets: [{ target: A, pick: 'maybe' }] }
    expect(at(withRule(targeted(), 'tenant', undeclared), A)).toEqual({
      kind: 'invalid-input',
      reason: 'rule',
    })
    const defaultRule = {
      pick: 'ask',
      allowedSet: null,
      targets: [{ target: A, pick: 'auto' }],
    }
    expect(definePermission({ ...definition(), defaultRule })).toEqual({
      kind: 'invalid-input',
      reason: 'definition',
    })
    expect(definePermission({ ...definition(), targeted: true, defaultRule })).toMatchObject({
      kind: 'defined',
    })
  })
  })

  it('lets the setting of a targeted gate hold the picks for targets, and keeps every other setting as it was', () => {
    const plain = projectPermissionSettings(definition())
    const sites = projectPermissionSettings({ ...definition(), targeted: true })
    if (plain.kind !== 'projected' || sites.kind !== 'projected') throw new Error('projected')
    const schemaOf = (projection: typeof plain) =>
      projection.definition.items[0]!.valueSchema as { properties: Record<string, unknown> }
    expect(Object.keys(schemaOf(plain).properties)).toEqual(['pick', 'allowedSet'])
    expect(Object.keys(schemaOf(sites).properties)).toEqual(['pick', 'allowedSet', 'targets'])
  })
})

// Seeded, so a red run repeats: the same draws every time.
function draws(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('a rule for one target never decides for another target or for an unread one (I-17)', () => {
  const VALUES = [null, 'deny', 'ask', 'auto'] as const
  const SITES = [A, B, 'https://c.test'] as const

  function rule(next: () => number): PermissionRule {
    const choose = <T>(items: readonly T[]) => items[Math.floor(next() * items.length)]!
    const targets = SITES.filter(() => next() < 0.5).map(target => ({
      target,
      pick: choose(['deny', 'ask', 'auto']),
    }))
    const allowedSet = next() < 0.3 ? ['deny', 'ask'] : null
    return { pick: choose(VALUES), allowedSet, ...(targets.length === 0 ? {} : { targets }) }
  }
  const only = (input: ReturnType<typeof targeted>, target: string | undefined) => {
    const sources = Object.fromEntries(
      Object.entries(input.sources).map(([layer, layerSource]) => {
        if (!('rule' in layerSource)) return [layer, layerSource]
        const { targets, ...plain } = layerSource.rule as PermissionRule
        const kept = targets?.filter(entry => entry.target === target) ?? []
        return [
          layer,
          { ...layerSource, rule: kept.length === 0 ? plain : { ...plain, targets: kept } },
        ]
      }),
    )
    return { ...input, sources }
  }

  it('gives each action the answer it would get if the layers held picks for its own target alone', () => {
    const next = draws(20261216)
    let compared = 0
    for (let round = 0; round < 3000; round += 1) {
      let input: ReturnType<typeof targeted> = targeted()
      for (const layer of ['organization', 'tenant', 'session'] as const)
        if (next() < 0.8) input = withRule(input, layer, rule(next))
      const target = next() < 0.25 ? undefined : SITES[Math.floor(next() * SITES.length)]
      const answer = at(input, target)
      expect(answer.kind).not.toBe('invalid-input')
      expect(answer).toEqual(at(only(input, target), target))
      compared += 1
    }
    expect(compared).toBe(3000)
  })
})

describe('what the declaration itself allows for a target', () => {
  function brought(isTargeted: boolean) {
    const input = { ...(isTargeted ? targeted() : evaluation()) }
    ;(input.declaration.definition as Record<string, unknown>)['defaultRule'] = {
      pick: 'ask',
      allowedSet: null,
      targets: [{ target: A, pick: 'auto' }],
    }
    return { ...input, sources: { ...input.sources, tenant: source(null) } }
  }

  it('holds for that target alone, until a layer picks for the gate or for it', () => {
    expect(valueOf(at(brought(true), A))).toBe('auto')
    expect(valueOf(at(brought(true), B))).toBe('ask')
    expect(valueOf(at(brought(true)))).toBe('ask')
    const shut = { pick: null, allowedSet: null, targets: [{ target: A, pick: 'deny' }] }
    expect(at(withRule(brought(true), 'tenant', shut), A)).toMatchObject({ kind: 'denied' })
  })

  it('cannot be declared at a gate that tells no target apart', () => {
    expect(at(brought(false), A)).toMatchObject({ kind: 'invalid-input' })
  })
})
