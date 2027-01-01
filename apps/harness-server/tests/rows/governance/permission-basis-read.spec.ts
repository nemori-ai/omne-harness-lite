import type { SessionDomainLookup } from '@omne-harness/sql-contract'
import { releasedDeclaration } from '../../../src/entry/permission-declarations.ts'
// @module-tag slow
import { afterEach, expect, it } from 'vitest'
import { effectiveArgumentsOf } from '@omne-harness/authorization'
import { createGovernanceCollection } from '@omne-harness/governance-local'
import type { TenantStandingReading } from '@omne-harness/identity'
import { succeed } from '@omne-harness/operation-result'
import { evaluatePermission, type PermissionBasisReading } from '@omne-harness/permissions'
import { sessionStorageMaterials } from '@omne-harness/session-storage-sql'
import type { ToolGate } from '@omne-harness/tool-contract'
import {
  PERMISSION_BASIS,
  permissionBasisParticipant,
} from '../../../dist/rows/governance/permission-basis.js'
import type { ReadingExecution } from '../../../src/rows/authorization/current-tool-permission.ts'
import { createPermissionBasisRead } from '../../../src/rows/governance/permission-basis-read.ts'
import {
  agentPermissionOperation,
  readingPermissionOperation,
  type ToolPermissionContext,
} from '../../../src/rows/authorization/current-tool-permission.ts'
import { brought, candidateOf } from '../adoptions/definitions.ts'
import { deployed, withLiveTree } from '../adoptions/support.ts'
import { createCaptureAgent } from './agent-capture-fixture.ts'
import { settingsPreparationWorld } from './settings-preparation-world.ts'

const worlds: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const CHANGED = '{"changed":true}'

const current = (reading: PermissionBasisReading) => {
  if (reading.kind !== 'current') throw new Error(JSON.stringify(reading))
  return reading
}

it('reads the basis of a real Agent action without a commit, and reads none once the contribution is withdrawn', async () => {
  const session = sessionStorageMaterials({ readOutputLimitBytes: 4 * 1024 * 1024 })
  const w = await settingsPreparationWorld({
    sessionWork: 'owner-session',
    extraParticipants: [...session.participants, permissionBasisParticipant()],
    extraMigrations: session.migrations,
    extraReadHandlers: session.readHandlers,
    projectionMembers: [
      'governance.target-projection',
      'settings.value-projection',
      'harness.governance-target-snapshot',
      PERMISSION_BASIS.participant,
    ],
  })
  worlds.push(w)
  const catalog = await w.service.readCatalog(w.access, {
    scope: w.scope,
    mode: 'management',
    targets: [],
    cursor: null,
    limit: 10,
  })
  if (catalog.kind !== 'page') throw new Error(JSON.stringify(catalog))
  const complete = [
    {
      contribution: catalog.items[0]!.contributions[0]!.contribution,
      selectedTargets: [w.target],
    },
  ]
  expect(
    await w.service.adopt(w.access, {
      scope: w.scope,
      operationId: 'basis-read-adopt',
      expectedDeclarationRevision: catalog.snapshot.declarationRevision,
      expectedAdoptionRevision: catalog.snapshot.adoptionRevision,
      collection: createGovernanceCollection({
        scope: w.scope,
        declarationRevision: catalog.snapshot.declarationRevision,
        complete: [{ ...complete[0]!, definition: w.declaration.reference }],
      }),
      complete,
    }),
  ).toMatchObject({ kind: 'adopted' })

  const original = await createCaptureAgent(w, candidateOf('alpha'))
  const { request } = original
  const RUN: ToolGate = { id: 'run', title: '执行', default: 'ask' }
  const definition = w.declaration.permissions.find(p => p.enforcementKey === 'tool.run')!
  const config = deployed(
    brought('alpha', {
      references: [],
      attributes: [],
      permissionBounds: [
        {
          capabilityId: definition.capabilityId,
          enforcementKey: definition.enforcementKey,
          allowedSet: [],
        },
      ],
    }),
  )
  let inquiry = await original.session.publishInquiry()
  let advanceAfterQualification = false
  let advanced: { before: string; after: string } | undefined
  let latest = request
  let commits = 0
  let sessionReads = 0
  let movedAfterRead: number | undefined
  const sessionReadDomains: string[] = []
  const asked: unknown[] = []
  let sessionDomain: Awaited<ReturnType<SessionDomainLookup['lookup']>> = {
    kind: 'ready',
    domain: w.domain,
  }
  const sessionDomains: SessionDomainLookup = {
    lookup: input => {
      asked.push(input)
      return Promise.resolve(sessionDomain)
    },
  }
  let standingReads = 0
  let standing: TenantStandingReading | undefined
  await withLiveTree(config, async ({ agent }) => {
    const read = createPermissionBasisRead({
      scope: w.scope,
      declarations: () =>
        w.release.kind === 'trusted' ? w.release.manifest.entries.map(releasedDeclaration) : [],
      storage: {
        ...w.storage,
        commit: (...args) => {
          commits += 1
          return w.storage.commit(...args)
        },
        read: async input => {
          if (input.handler === 'session.permission-current') {
            sessionReads += 1
            sessionReadDomains.push(input.domain.transactionDomain)
            if (movedAfterRead !== undefined && sessionReads > movedAfterRead) {
              const answer = await w.storage.read(input)
              if (answer.kind !== 'read') return answer
              return { ...answer, output: { ...(answer.output as object), revision: '999' } }
            }
          }
          return w.storage.read(input)
        },
      },
      domain: w.domain,
      epoch: w.epoch,
      identity: {
        verifier: w.identity.verifier,
        standing: {
          read: async input => {
            standingReads += 1
            return standing ?? w.identity.standing.read(input)
          },
        },
      },
      read: w.extendedRead,
      origins: () => ({
        action: {
          async qualify(input) {
            const result = await original.qualifier.qualify(input)
            if (!('failure' in result) && advanceAfterQualification) {
              advanceAfterQualification = false
              const moved = await original.advance({ changed: true }, 'advance-after-qualified')
              latest = moved.request
              advanced = { before: result.ok.revision, after: moved.revision }
            }
            return result
          },
        },
        running: {
          async of({ execution, ...access }) {
            const of = execution ?? request.execution
            const loop = await original.view.loopJournal.loadLoop({ ...access, execution: of })
            return 'ok' in loop ? succeed(loop.ok.definition) : loop
          },
        },
        adoptions: agent,
        sessionDomains,
        superiors: async () => [],
      }),
      accepting: () => true,
    })
    const action = (from = request): ToolPermissionContext => ({
      inquiry,
      principal: w.principal,
      tenant: w.principal.tenant,
      operation: agentPermissionOperation(from),
      capability: { category: 'tool', name: from.definition.name },
      definition: from.definition,
      effectiveArguments: from.effectiveArguments,
      gate: RUN,
      origin: {
        kind: 'agent-action',
        execution: from.execution,
        passage: from.passage,
        action: from.action,
        advance: from.advance,
        original: from.original,
      },
    })

    const first = await read.readCurrent(action())
    expect(first.request).not.toBeNull()
    const basis = current(first.reading)
    expect(evaluatePermission(basis.evaluation)).toMatchObject({
      kind: 'denied',
      reason: 'empty-bound',
    })
    expect(basis.evaluation.constraints).toMatchObject([
      { id: 'agent-definition', kind: 'available', effect: { kind: 'bound', allowedSet: [] } },
    ])
    expect(Object.keys(first).sort()).toEqual([
      'acting',
      'authorizations',
      'consumer',
      'reading',
      'request',
    ])
    // The session's rows are read where the lookup says that session keeps them.
    expect(asked.at(-1)).toEqual({
      tenant: first.request?.scope.tenantId,
      session: first.request?.scope.sessionId,
    })
    expect(sessionReadDomains.at(-1)).toBe(w.domain.transactionDomain)
    // One read observes the row, the tenant's domain computes from it, and a second read checks
    // the row did not move meanwhile: a row that moved gives no basis.
    expect(sessionReads).toBe(2)
    movedAfterRead = sessionReads + 1
    expect(await read.readCurrent(action())).toMatchObject({ reading: { kind: 'unavailable' } })
    expect(sessionReads).toBe(4)
    movedAfterRead = undefined
    const readsBefore = sessionReads
    sessionDomain = {
      kind: 'ready',
      domain: { ...w.domain, transactionDomain: 'session/elsewhere' },
    }
    expect(await read.readCurrent(action())).toMatchObject({ reading: { kind: 'unavailable' } })
    expect(sessionReadDomains.at(-1)).toBe('session/elsewhere')
    sessionDomain = { kind: 'unavailable', diagnostic: 'fixture' }
    expect(await read.readCurrent(action())).toMatchObject({ reading: { kind: 'unavailable' } })
    expect(sessionReads).toBe(readsBefore + 1)
    sessionDomain = { kind: 'ready', domain: w.domain }
    const inPass = action()
    const passed = await read.readCurrent({
      ...inPass,
      origin: { ...inPass.origin, kind: 'agent-action', pass: 'batch-1/pass-1' },
    } as ToolPermissionContext)
    expect(current(passed.reading).evaluation).toEqual(basis.evaluation)
    // A second action of the same pass and gate reads the session's rows no more.
    const readsOfPass = sessionReads
    const second = await read.readCurrent({
      ...inPass,
      origin: { ...inPass.origin, kind: 'agent-action', pass: 'batch-1/pass-1' },
    } as ToolPermissionContext)
    expect(current(second.reading).evaluation).toEqual(basis.evaluation)
    expect(sessionReads).toBe(readsOfPass)
    // An action outside a pass reads for itself: its own once authorization may be there.
    await read.readCurrent(action())
    expect(sessionReads).toBe(readsOfPass + 2)

    // A reading for the session is judged by the same layers as its Agent's action, and holds no once authorization.
    const reading = (execution: ReadingExecution = request.execution): ToolPermissionContext => ({
      ...action(),
      operation: readingPermissionOperation(execution),
      origin: { kind: 'session-reading', execution },
    })
    const asReading = await read.readCurrent(reading())
    expect(current(asReading.reading).evaluation).toEqual(basis.evaluation)
    expect(asReading.consumer).toBeNull()
    const atRest = await read.readCurrent(reading(null))
    expect(current(atRest.reading).evaluation).toEqual(basis.evaluation)
    expect(await read.readCurrent(reading('exec-of-nobody' as never))).toMatchObject({
      reading: { kind: 'denied' },
    })
    expect(
      await read.readCurrent({ ...reading(), operation: agentPermissionOperation(request) }),
    ).toMatchObject({ reading: { kind: 'denied' } })

    const published = inquiry
    inquiry = { ...inquiry, basis: { ...inquiry.basis, permissionRevision: '999' } }
    expect(await read.readCurrent(action())).toMatchObject({ reading: { kind: 'unavailable' } })
    inquiry = published

    advanceAfterQualification = true
    const raced = await read.readCurrent(action())
    expect(advanced?.after).not.toBe(advanced?.before)
    expect(current(raced.reading).evaluation).toEqual(basis.evaluation)
    expect(latest.effectiveArguments).toBe(CHANGED)
    const changed = await read.readCurrent(action(latest))
    expect(changed.request?.argumentsDigest).toBe(effectiveArgumentsOf(CHANGED).digest)
    expect(current(changed.reading).request).toEqual(changed.request)

    const reads = standingReads
    standing = { kind: 'not-member', evidence: { record: 'fixture', revision: '2' } }
    expect(await read.readCurrent(action(latest))).toEqual({
      request: null,
      reading: { kind: 'denied' },
      authorizations: null,
      consumer: null,
    })
    standing = { kind: 'unavailable', diagnostic: 'fixture' }
    expect(await read.readCurrent(action(latest))).toMatchObject({
      reading: { kind: 'unavailable' },
    })
    standing = undefined
    expect(standingReads).toBe(reads + 2)

    expect((await read.readCurrent(action(latest))).reading).toMatchObject({ kind: 'current' })
    expect(commits).toBe(0)
    expect(
      await w.service.withdraw(w.access, {
        operationId: 'basis-read-withdraw',
        contribution: complete[0]!.contribution,
      }),
    ).toMatchObject({ kind: 'released' })
    expect(await read.readCurrent(action(latest))).toMatchObject({
      reading: { kind: 'unavailable' },
    })
  })
}, 30_000)
