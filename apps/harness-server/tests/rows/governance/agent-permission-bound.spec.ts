import { describe, expect, it } from 'vitest'
import { evaluatePermission, type PermissionConstraint } from '@omne-harness/permissions'
import {
  readAgentPermissionConstraint,
  superiorConstraints,
} from '../../../src/rows/governance/agent-permission-bound.ts'
import { permissionFixture } from './permission-fixture.ts'
import { brought, candidateOf } from '../adoptions/definitions.ts'
import { access, deployed, withLiveTree } from '../adoptions/support.ts'

const bound = {
  capabilityId: 'commands',
  enforcementKey: 'commands.run',
  allowedSet: [] as readonly string[],
}
function config(permissionBounds?: readonly (typeof bound)[]) {
  return deployed(
    brought('alpha', {
      references: [],
      attributes: [],
      ...(permissionBounds === undefined ? {} : { permissionBounds }),
    }),
  )
}
function evaluate(constraint: PermissionConstraint) {
  const fixture = permissionFixture()
  fixture.pick('trusted')
  fixture.current.evaluation.requiredConstraintIds = ['agent-definition']
  fixture.current.evaluation.constraints = [constraint]
  return evaluatePermission(fixture.current.evaluation)
}

describe('exact adopted Agent definition permission constraint', () => {
  it('keeps an empty author bound prohibitive after the real adoption service resolves it', async () => {
    const fixture = permissionFixture()
    const { value } = await withLiveTree(config([bound]), ({ agent }) =>
      readAgentPermissionConstraint({
        adoptions: agent,
        resolution: { ...access, adoption: candidateOf('alpha') },
        scope: fixture.action.request.scope,
        definition: fixture.released.definition,
      }),
    )
    expect(value.constraint).toMatchObject({
      kind: 'available',
      effect: { kind: 'bound', allowedSet: [] },
    })
    expect(evaluate(value.constraint)).toMatchObject({ kind: 'denied', reason: 'empty-bound' })
  })
  it.each([
    { label: 'no author restriction', bounds: undefined },
    {
      label: 'different enforcement key',
      bounds: [{ ...bound, enforcementKey: 'commands.install' }],
    },
  ])('preserves other governance when there is $label', async ({ bounds }) => {
    const fixture = permissionFixture()
    const { value } = await withLiveTree(config(bounds), ({ agent }) =>
      readAgentPermissionConstraint({
        adoptions: agent,
        resolution: { ...access, adoption: candidateOf('alpha') },
        scope: fixture.action.request.scope,
        definition: fixture.released.definition,
      }),
    )
    expect(value.constraint).toMatchObject({
      kind: 'available',
      effect: { allowedSet: ['blocked', 'review', 'trusted'] },
    })
    expect(evaluate(value.constraint)).toMatchObject({ kind: 'effective', value: 'trusted' })
    fixture.current.evaluation.requiredConstraintIds = ['agent-definition']
    fixture.current.evaluation.constraints = [value.constraint]
    fixture.pick('blocked')
    expect(evaluatePermission(fixture.current.evaluation)).toMatchObject({ kind: 'denied' })
  })

  it('does not fall back to a different revision of the same definition identity', async () => {
    const fixture = permissionFixture()
    const { value } = await withLiveTree(config(), ({ agent }) =>
      readAgentPermissionConstraint({
        adoptions: agent,
        resolution: { ...access, adoption: { ...candidateOf('alpha'), revision: 'old' } },
        scope: fixture.action.request.scope,
        definition: fixture.released.definition,
      }),
    )
    expect(value.constraint.kind).toBe('unavailable')
    expect(evaluate(value.constraint)).toMatchObject({ kind: 'unavailable' })
  })

  it('does not discard an unsupported author value to turn the bound into no restriction', async () => {
    const fixture = permissionFixture()
    const { value } = await withLiveTree(
      config([{ ...bound, allowedSet: ['retired-value'] }]),
      ({ agent }) =>
        readAgentPermissionConstraint({
          adoptions: agent,
          resolution: { ...access, adoption: candidateOf('alpha') },
          scope: fixture.action.request.scope,
          definition: fixture.released.definition,
        }),
    )
    expect(value.constraint.kind).toBe('unavailable')
    expect(evaluate(value.constraint)).toMatchObject({ kind: 'unavailable' })
  })

  it('converts a failed owner read to unavailable without publishing its exception', async () => {
    const fixture = permissionFixture()
    const value = await readAgentPermissionConstraint({
      adoptions: {
        resolve: async () => {
          throw new Error('private-source-detail')
        },
      },
      resolution: { ...access, adoption: candidateOf('alpha') },
      scope: fixture.action.request.scope,
      definition: fixture.released.definition,
    })
    expect(value.constraint.kind).toBe('unavailable')
    expect(JSON.stringify(value)).not.toContain('private-source-detail')
  })
})

describe('the bounds of the sessions above', () => {
  const gateOf = (fixture: ReturnType<typeof permissionFixture>) => ({
    scope: fixture.action.request.scope,
    definition: fixture.released.definition,
  })
  const above = (name: string, allowedSet?: readonly string[]) => ({
    adoption: candidateOf(name),
    definition: {
      category: 'AgentDefinition' as const,
      name,
      type: 'master' as const,
      summary: 'Works.',
      references: [],
      attributes: [],
      ...(allowedSet === undefined ? {} : { permissionBounds: [{ ...bound, allowedSet }] }),
    },
  })
  const judged = (superiors: Parameters<typeof superiorConstraints>[0]) => {
    const fixture = permissionFixture()
    fixture.pick('trusted')
    const constraints = [...superiorConstraints(superiors, gateOf(fixture))]
    fixture.current.evaluation.constraints = constraints
    const { declaration } = fixture.current.evaluation
    if (declaration.kind !== 'available') throw new Error('the gate is not declared')
    declaration.definition.comparison = {
      strictOrder: ['blocked', 'review', 'trusted'],
      distances: [
        [0, 1, 2],
        [1, 0, 1],
        [2, 1, 0],
      ],
    }
    fixture.current.evaluation.requiredConstraintIds = constraints.map(({ id }) => id)
    return evaluatePermission(fixture.current.evaluation)
  }

  it('all hold, each under a name of its own, however far above and whatever lies between', () => {
    expect(judged([])).toMatchObject({ kind: 'effective', value: 'trusted' })
    expect(judged([above('alpha')])).toMatchObject({ kind: 'effective', value: 'trusted' })
    const far = [above('alpha'), above('beta', ['blocked', 'review'])]
    expect(judged(far)).toMatchObject({ kind: 'effective', value: 'review' })
    expect(judged([above('alpha', ['review']), above('beta', ['trusted'])])).toMatchObject({
      kind: 'denied',
      reason: 'empty-bound',
    })
  })

  it('are unavailable, and not taken as none, when those above cannot be read', () => {
    expect(judged(undefined)).toMatchObject({ kind: 'unavailable' })
  })
})
