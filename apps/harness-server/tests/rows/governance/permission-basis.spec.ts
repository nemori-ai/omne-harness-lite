import { expect, it } from 'vitest'
import { canonicalText } from '@omne-harness/authorization'
import {
  evaluatePermission,
  type PermissionBasisRequest,
  type PermissionConstraint,
} from '@omne-harness/permissions'
import type { SessionPermissionCurrent } from '@omne-harness/session-storage-sql/participants'
import type { FactKey, JsonValue } from '@omne-harness/sql-contract'
import {
  PERMISSION_BASIS,
  permissionBasisCommands,
  permissionBasisFact,
  permissionBasisSchema,
} from '../../../src/rows/governance/permission-basis.ts'
import basisParticipant from '../../../src/rows/governance/permission-basis-participant.ts'
import { targetSnapshotFact } from '../../../src/rows/governance/target-snapshot.ts'
import { settingsSnapshotFixture } from './settings-snapshot-fixture.ts'

function world() {
  const { snapshot } = settingsSnapshotFixture()
  snapshot.binding.mode = 'runtime'
  const tenantRef = JSON.stringify({
    organization: 'org_00000000000000000000000001',
    account: 'acc_00000000000000000000000002',
  })
  snapshot.binding.scope = {
    ...snapshot.binding.scope,
    tenantRef,
    visibility: { kind: 'tenant', tenantRef },
  }
  const definition = snapshot.declaration.permissions[0]!
  const binding = snapshot.enforcementBindings.find(
    value =>
      value.capabilityId === definition.capabilityId &&
      value.enforcementKey === definition.enforcementKey,
  )!
  const permission: PermissionBasisRequest = {
    scope: {
      tenantId: snapshot.binding.scope.tenantRef,
      organizationId: 'organization',
      sessionId: 'session',
      targetId: canonicalText(snapshot.binding.target),
      deploymentId: snapshot.binding.scope.deploymentId,
      logicalServiceId: snapshot.binding.scope.logicalServiceId,
    },
    definition: definition.reference,
    operation: { owner: 'tool', operationId: 'call' },
    implementationRef: binding.implementationRef,
    argumentsDigest: 'a'.repeat(64),
    capabilityId: binding.capabilityId,
    enforcementKey: binding.enforcementKey,
  }
  const source = { owner: 'session', record: 'permission', revision: '1', digest: 'sha256:fixture' }
  const session: SessionPermissionCurrent = {
    kind: 'current',
    tenant: permission.scope.tenantId,
    session: 'session',
    capabilityId: permission.capabilityId,
    enforcementKey: permission.enforcementKey,
    revision: '1',
    source,
    mode: {
      adopted: {
        kind: 'tenant-default',
        source: { owner: 'session', name: 'modes', revision: '1', digest: 'sha256:modes' },
      },
      override: null,
    },
    assignment: null,
  }
  const request = {
    snapshot: snapshot.binding,
    permission,
    session,
    constraints: [] as PermissionConstraint[],
    requiredConstraintIds: [] as string[],
  }
  const facts = new Map<string, JsonValue>([
    [targetSnapshotFact.key, snapshot as unknown as JsonValue],
  ])
  const port = {
    execute: () => {
      throw new Error('the basis participant reads no table')
    },
    requireFact: (fact: FactKey) => {
      const value = facts.get(fact.key)
      if (value === undefined) throw new Error(`missing ${fact.key}`)
      return value
    },
    provideFact: (fact: FactKey, value: JsonValue) => {
      facts.set(fact.key, value)
    },
  }
  const run = (changed: Partial<typeof request> = {}) =>
    basisParticipant.execute({ request: { ...request, ...changed } as unknown as JsonValue }, port)
  return { snapshot, definition, permission, session, source, request, facts, port, run }
}

it('computes the tenant-domain basis from the target snapshot and the Session permission', () => {
  const w = world()
  const reply = w.run()
  if (reply.kind !== 'participated') throw new Error(JSON.stringify(reply))
  const basis = permissionBasisSchema.parse(reply.response)
  expect(basis.permission).toEqual(w.permission)
  expect(basis.evaluation.sources.session).toMatchObject({ kind: 'absent' })
  expect(basis.evaluation.sources.organization).toMatchObject({ kind: 'unavailable' })
  expect(w.facts.get(permissionBasisFact.key)).toEqual(reply.response)
})

it('applies a Session prohibition and the constraints of the origin of the action', () => {
  const w = world()
  w.session.assignment = {
    capabilityId: w.permission.capabilityId,
    enforcementKey: w.permission.enforcementKey,
    definition: w.permission.definition,
    rule: { pick: 'deny', allowedSet: null },
    source: w.source,
  }
  const constraint = { id: 'agent-definition', kind: 'unavailable' as const, sourceRef: 'agent' }
  const reply = w.run({ constraints: [constraint], requiredConstraintIds: ['agent-definition'] })
  if (reply.kind !== 'participated') throw new Error(JSON.stringify(reply))
  const { evaluation } = permissionBasisSchema.parse(reply.response)
  expect(evaluation.constraints).toEqual([constraint])
  expect(evaluatePermission(evaluation)).toMatchObject({
    kind: 'denied',
    reason: 'active-prohibition',
  })
})

it('does not participate for another snapshot binding', () => {
  const w = world()
  expect(w.run({ snapshot: { ...w.snapshot.binding, captureId: 'other-read' } })).toEqual({
    kind: 'unsupported',
    basis: { reason: 'permission-basis-binding' },
  })
  expect(w.facts.has(permissionBasisFact.key)).toBe(false)
})

it('takes the Session permission from the observation of the request, and asks its domain for no fact of the session', () => {
  const w = world()
  const asked: string[] = []
  const port = {
    ...w.port,
    requireFact: (fact: FactKey) => {
      asked.push(fact.key)
      return w.port.requireFact(fact)
    },
  }
  const observed = { ...w.session, revision: '2' }
  const reply = basisParticipant.execute(
    { request: { ...w.request, session: observed } as unknown as JsonValue },
    port,
  )
  expect(reply.kind).toBe('participated')
  expect(asked).toEqual([targetSnapshotFact.key])
})

it('ends both command lists with the basis command, and names no participant of the session domain', () => {
  const w = world()
  for (const configuration of ['mapped', 'unmapped'] as const) {
    const names = permissionBasisCommands(w.request, configuration).map(
      command => command.participant,
    )
    expect(names.at(-1)).toBe(PERMISSION_BASIS.participant)
    expect(names).not.toContain('session-permission-guard')
  }
})
