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
  const gates = definition.gates!.map(gate => (gate.id === 'run' ? { ...gate, ceiling } : gate))
  return { ...definition, gates }
}

describe('the ceiling of a gate is in the digest of the definition (B)', () => {
  it('changes the digest when a gate gains a ceiling, and leaves it as it was without one', () => {
    const plain = judgeToolDefinition(shellDefinition())
    const bounded = judgeToolDefinition(withCeiling('ask'))
    if (!('ok' in plain) || !('ok' in bounded)) throw new Error('judged')
    expect(canonicalDigest(plain.ok)).toEqual(shell!.definition)
    expect(canonicalDigest(bounded.ok)).not.toEqual(shell!.definition)
    expect(shell!.gates.map(gate => Object.keys(gate))).toEqual([
      ['id', 'title', 'default', 'commands'],
      ['id', 'title', 'default', 'commands'],
    ])
  })
})

function governanceWith(ceiling: 'ask' | 'deny', pick: 'ask' | 'deny') {
  const gates = shell!.gates.map(gate =>
    gate.id === 'run' ? { ...gate, default: pick, ceiling } : gate,
  )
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
  it('declares the ceiling as the bound of the author default', () => {
    const declared = (ceiling: 'ask' | 'deny', pick: 'ask' | 'deny') =>
      governanceWith(ceiling, pick).declaration.permissions.map(permission => [
        permission.enforcementKey,
        permission.defaultRule,
      ])
    expect(declared('ask', 'ask')).toEqual([
      ['tool.read', { pick: 'auto', allowedSet: null }],
      ['tool.run', { pick: 'ask', allowedSet: ['deny', 'ask'] }],
    ])
    expect(declared('deny', 'deny')).toEqual([
      ['tool.read', { pick: 'auto', allowedSet: null }],
      ['tool.run', { pick: 'deny', allowedSet: ['deny'] }],
    ])
  })

  it('a ceiling of ask: a tenant picking auto gets ask, picking deny gets deny', () => {
    expect(effectiveOf(material('ask', 'auto'))).toEqual('ask')
    expect(effectiveOf(material('ask', null))).toEqual('ask')
    expect(evaluatePermission(material('ask', 'deny'))).toMatchObject({
      kind: 'denied',
      reason: 'active-prohibition',
    })
  })

  it('a ceiling of deny: whatever a tenant picks is deny', () => {
    for (const pick of ['auto', 'ask', null])
      expect(effectiveOf(material('deny', pick))).toEqual('deny')
  })

  it('refuses a tenant writing auto under a ceiling of ask, and writes ask or deny', () => {
    const judge = (pick: string) =>
      judgePermissionAssignment({
        layer: 'tenant',
        rule: { pick, allowedSet: null },
        current: material('ask', null),
      })
    expect(judge('auto')).toEqual({ kind: 'denied', reason: 'outside-bound' })
    expect(judge('ask')).toEqual({ kind: 'valid', basis: 'current-bounds' })
    expect(judge('deny')).toEqual({ kind: 'valid', basis: 'restrictive' })
  })
})
