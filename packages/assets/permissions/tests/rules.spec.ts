import { expect, it } from 'vitest'
import {
  definePermission,
  evaluatePermission,
  projectPermissionSettings,
} from '@omne-harness/permissions'
import { definition, evaluation, source } from './fixtures.ts'

it('intersects default locks, all governing locks, and named external bounds', () => {
  for (const layer of ['organization', 'tenant', 'session']) {
    const locked = evaluation()
    expect(
      evaluatePermission({
        ...locked,
        sources: { ...locked.sources, [layer]: source('auto', ['ask']) },
      }),
    ).toMatchObject({ kind: 'effective', value: 'ask', allowedSet: ['ask'] })
  }
  const input = evaluation()
  input.declaration.definition.defaultRule = { pick: 'auto', allowedSet: ['deny', 'ask'] }
  input.sources.organization = source('ask', ['ask', 'auto'])
  expect(evaluatePermission(input)).toMatchObject({
    kind: 'effective',
    value: 'ask',
    allowedSet: ['ask'],
  })
  input.constraints[0].effect.allowedSet = ['deny']
  expect(evaluatePermission(input)).toMatchObject({ kind: 'denied', reason: 'empty-bound' })
  input.declaration.definition.defaultRule.allowedSet = null
  input.sources.organization = source('auto')
  input.constraints[0].effect.allowedSet = ['ask']
  expect(evaluatePermission(input)).toMatchObject({
    kind: 'effective',
    value: 'ask',
    allowedSet: ['ask'],
  })
})

it('uses the innermost legal pick before considering declared nearest distance', () => {
  const input = evaluation()
  input.declaration.definition.defaultRule.pick = 'auto'
  input.sources.tenant = source('ask')
  expect(evaluatePermission(input)).toMatchObject({
    kind: 'effective',
    value: 'ask',
    selection: 'pick',
  })
  input.sources.organization = source(null, ['deny', 'auto'])
  expect(evaluatePermission(input)).toMatchObject({
    kind: 'effective',
    value: 'auto',
    selection: 'pick',
  })
})

it('lets an external bound only take away: never looser than the layers come to without it', () => {
  const values = ['deny', 'ask', 'auto']
  const sets = [1, 2, 3, 4, 5, 6, 7].map(mask => values.filter((_, at) => mask & (1 << at)))
  const rank = (result: ReturnType<typeof evaluatePermission>) =>
    result.kind === 'effective' ? values.indexOf(result.value) : 0
  let held = 0
  for (const byAuthor of values)
    for (const mine of [null, ...values])
      for (const ours of [null, ...sets])
        for (const bound of sets) {
          const input = evaluation()
          input.declaration.definition.defaultRule.pick = byAuthor
          input.sources.tenant = source(mine)
          input.sources.organization = source(null, ours)
          const free = evaluatePermission(input)
          input.constraints[0].effect.allowedSet = bound
          const result = evaluatePermission(input)
          expect(rank(result)).toBeLessThanOrEqual(rank(free))
          if (result.kind === 'effective') expect(bound).toContain(result.value)
          else expect(result).toMatchObject({ kind: 'denied' })
          held += 1
        }
  expect(held).toBe(3 * 4 * 8 * 7)
})

it('does not turn asking into doing by a bound that admits nothing stricter', () => {
  const input = evaluation()
  input.sources.tenant = source('ask')
  input.constraints[0].effect.allowedSet = ['auto']
  expect(evaluatePermission(input)).toMatchObject({ kind: 'denied', reason: 'empty-bound' })
  input.constraints[0].effect.allowedSet = ['deny', 'auto']
  expect(evaluatePermission(input)).toMatchObject({ kind: 'effective', value: 'deny' })
})

it('preserves every active prohibition but lets an inner pick replace a denied default', () => {
  expect(evaluatePermission(evaluation())).toMatchObject({ kind: 'effective', value: 'auto' })
  for (const layer of ['organization', 'tenant', 'session']) {
    const input = evaluation()
    expect(
      evaluatePermission({ ...input, sources: { ...input.sources, [layer]: source('deny') } }),
    ).toMatchObject({ kind: 'denied', reason: 'active-prohibition' })
  }
  const input = evaluation()
  expect(
    evaluatePermission({
      ...input,
      constraints: [{ ...input.constraints[0], effect: { kind: 'prohibition' } }],
    }),
  ).toMatchObject({ kind: 'denied', reason: 'active-prohibition' })
})

it('uses the declared nonuniform distance and strictness only for fallback', () => {
  const input = evaluation()
  input.declaration.definition.defaultRule.pick = 'ask'
  input.sources.tenant = source('ask')
  input.sources.organization = source(null, ['deny', 'auto'])
  input.declaration.definition.comparison.strictOrder = ['auto', 'ask', 'deny']
  expect(evaluatePermission(input)).toMatchObject({
    kind: 'effective',
    value: 'deny',
    permitsOperation: false,
    selection: 'nearest',
  })
  input.declaration.definition.comparison.distances = [
    [0, 1, 2],
    [1, 0, 1],
    [2, 1, 0],
  ]
  expect(evaluatePermission(input)).toMatchObject({ kind: 'effective', value: 'auto' })
  input.declaration.definition.comparison.strictOrder.reverse()
  expect(evaluatePermission(input)).toMatchObject({ kind: 'effective', value: 'deny' })
  expect(
    evaluatePermission({
      ...input,
      declaration: {
        kind: 'available',
        definition: { ...input.declaration.definition, comparison: null },
      },
    }),
  ).toMatchObject({ kind: 'unavailable', missingBasis: ['comparison'] })
})

it('rejects unavailable prerequisites without masking independently known denials', () => {
  const input = evaluation()
  expect(evaluatePermission({ ...input, constraints: [] })).toMatchObject({
    kind: 'unavailable',
    missingBasis: ['constraint/agent'],
  })
  for (const layer of ['organization', 'tenant', 'session']) {
    expect(
      evaluatePermission({
        ...input,
        sources: { ...input.sources, [layer]: { kind: 'unavailable', sourceRef: layer } },
      }),
    ).toMatchObject({ kind: 'unavailable', missingBasis: [layer] })
  }
  expect(
    evaluatePermission({ ...input, declaration: { kind: 'unavailable', sourceRef: 'provider' } }),
  ).toMatchObject({ kind: 'unavailable' })
  const missing = { ...input, declaration: { kind: 'unavailable', sourceRef: 'replacement' } }
  expect(
    evaluatePermission({
      ...missing,
      constraints: [{ ...input.constraints[0], effect: { kind: 'prohibition' } }],
    }),
  ).toMatchObject({ kind: 'denied', reason: 'active-prohibition' })
  expect(
    evaluatePermission({
      ...missing,
      constraints: [{ ...input.constraints[0], effect: { kind: 'bound', allowedSet: [] } }],
    }),
  ).toMatchObject({ kind: 'denied', reason: 'empty-bound' })
  expect(
    evaluatePermission({
      ...missing,
      constraints: [{ ...input.constraints[0], effect: { kind: 'bound', allowedSet: ['ask'] } }],
    }),
  ).toMatchObject({ kind: 'unavailable' })
})

it('rejects forged tenant, target, service, definition and capability bindings', () => {
  for (const field of [
    'tenantId',
    'targetId',
    'logicalServiceId',
    'deploymentId',
    'sessionId',
    'organizationId',
  ]) {
    const input = evaluation()
    expect(
      evaluatePermission({
        ...input,
        sources: {
          ...input.sources,
          tenant: { ...source('auto'), scope: { ...input.scope, [field]: 'other' } },
        },
      }),
    ).toMatchObject({ kind: 'invalid-input', reason: 'binding' })
  }
  const input = evaluation()
  const other = {
    ...source('auto'),
    definition: {
      ...input.definition,
      origin: { kind: 'independent', providerId: 'other', definitionRef: 'shell-v1' },
    },
  }
  expect(
    evaluatePermission({ ...input, sources: { ...input.sources, tenant: other } }),
  ).toMatchObject({ kind: 'invalid-input', reason: 'binding' })
  expect(
    evaluatePermission({
      ...input,
      constraints: [{ ...input.constraints[0], enforcementKey: 'other' }],
    }),
  ).toMatchObject({ kind: 'invalid-input', reason: 'binding' })
  expect(
    evaluatePermission({
      ...input,
      scope: { ...input.scope, sessionId: null },
      sources: { ...input.sources, session: source('auto') },
    }),
  ).toMatchObject({ kind: 'invalid-input' })
})

it('rejects a constraint borrowed from another scope or capability', () => {
  const input = evaluation()
  for (const field of Object.keys(input.scope)) {
    expect(
      evaluatePermission({
        ...input,
        constraints: [{ ...input.constraints[0], scope: { ...input.scope, [field]: 'other' } }],
      }),
    ).toEqual({ kind: 'invalid-input', reason: 'binding' })
  }
  expect(
    evaluatePermission({
      ...input,
      constraints: [{ ...input.constraints[0], capabilityId: 'other' }],
    }),
  ).toEqual({ kind: 'invalid-input', reason: 'binding' })
})

it('rejects undeclared values, invalid comparisons, duplicate identities and workspace assignments', () => {
  const input = evaluation()
  expect(
    evaluatePermission({ ...input, sources: { ...input.sources, workspace: source('auto') } }),
  ).toMatchObject({ kind: 'invalid-input' })
  expect(
    evaluatePermission({ ...input, sources: { ...input.sources, tenant: source('invented') } }),
  ).toMatchObject({ kind: 'invalid-input', reason: 'rule' })
  expect(
    evaluatePermission({ ...input, constraints: [...input.constraints, ...input.constraints] }),
  ).toMatchObject({ kind: 'invalid-input', reason: 'rule' })
  expect(
    definePermission({ ...definition(), comparison: { strictOrder: ['ask'], distances: [[0]] } }),
  ).toMatchObject({ kind: 'invalid-input', reason: 'definition' })
  expect(
    definePermission({
      ...definition(),
      comparison: {
        strictOrder: ['deny', 'ask', 'auto'],
        distances: [
          [0, 1, 4],
          [2, 0, 3],
          [4, 3, 0],
        ],
      },
    }),
  ).toMatchObject({ kind: 'invalid-input', reason: 'definition' })
  expect(definePermission({ ...definition(), enforcementKey: '' })).toMatchObject({
    kind: 'invalid-input',
  })
  expect(
    definePermission({ ...definition(), values: [...definition().values, ...definition().values] }),
  ).toMatchObject({ kind: 'invalid-input' })
})

it('supports asset declarations and nonpersistent items without inventing a Settings store', () => {
  const asset = {
    ...definition(),
    reference: {
      ...definition().reference,
      origin: { kind: 'asset', assetId: 'asset-a', releaseRef: 'release-1' },
    },
  }
  expect(definePermission(asset).kind).toBe('defined')
  expect(projectPermissionSettings({ ...asset, settings: null })).toEqual({
    kind: 'not-configurable',
  })
  const result = evaluatePermission(evaluation())
  expect(result).toMatchObject({
    scope: { tenantId: 'tenant-a' },
    definition: { revision: '1' },
    revisionVector: expect.arrayContaining([
      { axis: 'constraint/agent', sourceRef: 'agent-definition', revision: '1' },
    ]),
  })
})
