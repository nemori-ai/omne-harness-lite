import { describe, expect, it } from 'vitest'
import {
  evaluatePermission,
  judgePermissionAssignment,
  type PermissionEvaluation,
} from '@omne-harness/permissions'
import { canonicalDigest } from '@omne-harness/tool'
import type { ToolGate } from '@omne-harness/tool-contract'
import { deriveDefinition, judgeToolDefinition } from '@omne-harness/tool-contract/provider'
import { loadProductionRelease } from '../../src/entry/tool-release.ts'
import { toolPermissionRelease } from '../../src/entry/tool-permission-release.ts'
import { constructionTree, governanceOf } from '../../src/entry/tool-release-manifest.ts'

const release = await loadProductionRelease()
if (release.kind !== 'trusted') throw new Error('Production release unavailable')
const shell = release.manifest.entries.find(item => item.asset.name === 'Shell')
if (shell === undefined) throw new Error('Shell release missing')

function shellDefinition() {
  const module = release.kind === 'trusted' ? release.modules.shellToolModule : undefined
  const construction = constructionTree({
    resultMaxBytes: 1,
    executable: 'probe',
    argsPrefix: [],
    env: {},
  })
  if (module === undefined || construction === undefined) throw new Error('Shell module')
  const created = module.createAuthor(construction)
  if ('failure' in created) throw new Error(created.failure.field)
  return deriveDefinition(governanceOf(shell!), created.ok.facts)
}

function withCeiling(ceiling: ToolGate['ceiling']) {
  const definition = shellDefinition()
  if (definition.kind !== 'commands') throw new Error('Shell has commands')
  const gates = definition.gates!.map(gate =>
    gate.id === 'run' ? { ...gate, default: 'ask' as const, ceiling } : gate,
  )
  return { ...definition, gates }
}

describe('the ceiling of a gate is in the digest of the definition (B)', () => {
  it('changes the digest when a gate gains a ceiling, and leaves it as it was without one', () => {
    const plain = judgeToolDefinition(shellDefinition())
    const bounded = judgeToolDefinition(withCeiling('ask'))
    if (!('ok' in plain) || !('ok' in bounded)) throw new Error('judged')
    expect(canonicalDigest(plain.ok)).toEqual(shell!.definition)
    expect(canonicalDigest(bounded.ok)).not.toEqual(shell!.definition)
    const plainly = ['id', 'title', 'default', 'commands']
    expect(shell!.gates.map(gate => Object.keys(gate).toSorted())).toEqual(
      [plainly, plainly, [...plainly, 'targeted', 'known'], plainly].map(keys => keys.toSorted()),
    )
  })
})

function governanceWith(ceiling: 'ask' | 'deny', pick: 'ask' | 'deny') {
  const two = shell!.gates.filter(({ id }) => id === 'read' || id === 'run')
  const gates = two.map(gate => (gate.id === 'run' ? { ...gate, default: pick, ceiling } : gate))
  return toolPermissionRelease({
    name: 'Shell',
    adoption: shell!.asset.adoption,
    module: shell!.module,
    definition: shell!.definition,
    gates,
  })
}

function material(ceiling: 'ask' | 'deny', tenantPick: string | null): PermissionEvaluation {
  const { interpretations } = governanceWith(ceiling, ceiling)
  const run = interpretations.find(value => value.binding.enforcementKey === 'tool.run')!
  const scope = {
    tenantId: 'tenant-a',
    targetId: 'target-a',
    organizationId: 'organization-a',
    sessionId: 'session-a',
    deploymentId: 'local',
    logicalServiceId: 'harness',
  }
  const definition = run.definition.reference
  return {
    scope,
    definition,
    capabilityId: run.binding.capabilityId,
    enforcementKey: run.binding.enforcementKey,
    declaration: { kind: 'available', definition: run.definition },
    sources: {
      organization: { kind: 'absent', revision: '1' },
      tenant:
        tenantPick === null
          ? { kind: 'absent', revision: '1' }
          : {
              kind: 'available',
              sourceRef: 'tenant-settings',
              revision: '2',
              scope,
              definition,
              rule: { pick: tenantPick, allowedSet: null },
            },
      session: { kind: 'absent', revision: '1' },
    },
    requiredConstraintIds: [],
    constraints: [],
    adoptionRevision: '1',
    targetRevision: '1',
  }
}

const effectiveOf = (evaluation: PermissionEvaluation) => {
  const result = evaluatePermission(evaluation)
  return result.kind === 'effective' ? result.value : result.kind
}

describe('the ceiling of a gate bounds what every layer picks (C)', () => {
  const offered = (ceiling: 'ask' | 'deny', pick: 'ask' | 'deny') => {
    const { declaration, interpretations } = governanceWith(ceiling, pick)
    return declaration.permissions.map((permission, index) => [
      permission.enforcementKey,
      permission.values.map(value => value.id),
      permission.comparison,
      permission.defaultRule,
      interpretations[index]!.effects,
    ])
  }
  const read = [
    'tool.read',
    ['deny', 'ask', 'auto'],
    {
      strictOrder: ['deny', 'ask', 'auto'],
      distances: [
        [0, 1, 2],
        [1, 0, 1],
        [2, 1, 0],
      ],
    },
    { pick: 'auto', allowedSet: null },
    [
      { value: 'deny', effect: 'deny' },
      { value: 'ask', effect: 'need-decision' },
      { value: 'auto', effect: 'allow' },
    ],
  ]

  it('declares only the values no wider than the ceiling, and no second bound on the default', () => {
    expect(offered('ask', 'ask')).toEqual([
      read,
      [
        'tool.run',
        ['deny', 'ask'],
        {
          strictOrder: ['deny', 'ask'],
          distances: [
            [0, 1],
            [1, 0],
          ],
        },
        { pick: 'ask', allowedSet: null },
        [
          { value: 'deny', effect: 'deny' },
          { value: 'ask', effect: 'need-decision' },
        ],
      ],
    ])
    expect(offered('deny', 'deny')).toEqual([
      read,
      [
        'tool.run',
        ['deny'],
        { strictOrder: ['deny'], distances: [[0]] },
        { pick: 'deny', allowedSet: null },
        [{ value: 'deny', effect: 'deny' }],
      ],
    ])
  })

  it('declares the release and delete gates of DRB with deny and ask only', () => {
    const drb = release.manifest.entries.find(item => item.asset.name === 'DRB')
    if (drb === undefined) throw new Error('DRB release missing')
    const { asset, module, definition, gates } = drb
    const derived = toolPermissionRelease({
      name: 'DRB',
      adoption: asset.adoption,
      module,
      definition,
      gates,
    })
    expect(drb.governance).toEqual(derived)
    expect(
      derived.declaration.permissions.map(permission => [
        permission.enforcementKey,
        permission.values,
        permission.defaultRule,
      ]),
    ).toEqual(
      ['tool.release', 'tool.delete'].map(key => [
        key,
        [
          { id: 'deny', title: '不允许', description: 'agent 不能用。', permitsOperation: false },
          { id: 'ask', title: '询问', description: '每次先问你。', permitsOperation: true },
        ],
        { pick: 'ask', allowedSet: null },
      ]),
    )
  })

  it('a ceiling of ask: a tenant picking ask or nothing gets ask, picking deny gets deny', () => {
    expect(effectiveOf(material('ask', 'ask'))).toEqual('ask')
    expect(effectiveOf(material('ask', null))).toEqual('ask')
    expect(evaluatePermission(material('ask', 'deny'))).toMatchObject({
      kind: 'denied',
      reason: 'active-prohibition',
    })
  })

  it('a ceiling of deny: a tenant picking nothing gets deny, picking deny denies', () => {
    expect([material('deny', null), material('deny', 'deny')].map(effectiveOf)).toEqual([
      'deny',
      'denied',
    ])
  })

  it('refuses a tenant writing auto under a ceiling of ask as no value of it, and writes ask or deny', () => {
    const judge = (pick: string) =>
      judgePermissionAssignment({
        layer: 'tenant',
        rule: { pick, allowedSet: null },
        current: material('ask', null),
      })
    expect(judge('auto')).toEqual({ kind: 'invalid-input', reason: 'rule' })
    expect(judge('ask')).toEqual({ kind: 'valid', basis: 'current-bounds' })
    expect(judge('deny')).toEqual({ kind: 'valid', basis: 'restrictive' })
  })
})
