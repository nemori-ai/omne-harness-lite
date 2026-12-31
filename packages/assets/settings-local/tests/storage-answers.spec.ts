import { afterEach, describe, expect, it } from 'vitest'
import {
  requestIsRefused,
  type CommitRejectReason,
  type SqlStorage,
} from '@omne-harness/sql-contract'
import {
  COMMIT_REJECT_REASONS,
  faultySqlStorage,
  refusedCommit,
  unavailableRead,
  unknownCommit,
} from '@omne-harness/sql-contract/testing'
import { createStandaloneSettingsOwner } from '../src/index.ts'
import { createCatalogTerminals } from '../src/catalog-terminals.ts'
import {
  createOrganizationSettingsCurrent,
  createSettingsSourceReservations,
} from '../src/preparation.ts'
import { standingPrincipalRef } from '@omne-harness/identity'
import { openOrganizationCurrentWorld } from './organization-current-world.ts'
import { openPreparedServiceWorld } from './prepared-service-world.ts'
import { openSourceServiceWorld, source } from './source-service-world.ts'
import { definition } from './world.ts'
import { sourceRequest } from './source-retention-world.ts'

const closing: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close()
})

/** The reason a caller acts on, for each reason the storage gives. */
function reasonFor(reason: CommitRejectReason) {
  if (reason === 'closing') return 'closing'
  if (reason === 'command_limit') return 'limit_exceeded'
  return requestIsRefused(reason) ? 'unsupported' : 'unavailable'
}
const refusalOf = (reason: CommitRejectReason) => ({
  kind: 'rejected',
  reason: reasonFor(reason),
  diagnostic: `${reason}: said by the storage`,
})
const answering = (commit: SqlStorage['commit']): SqlStorage =>
  ({ commit, read: () => Promise.reject(new Error('not read')) }) as never

const tenant = { kind: 'tenant', tenant: 'tenant-a' } as const
const domain = { scope: tenant, transactionDomain: 'tenant/settings' }
const registration = { combinationVersion: 'c/1', manifestDigest: 'a'.repeat(64) }
const target = {
  kind: 'independent',
  providerId: definition.providerId,
  definitionId: definition.definitionId,
  scopeRef: 'tenant-a',
} as const
const record = {
  publicationRef: null,
  target,
  definition,
  sources: [
    {
      sourceId: 'tenant',
      ownerRef: 'settings',
      scope: { kind: 'tenant', subjectRef: 'tenant-a' },
    },
  ],
  grants: [{ sourceId: 'tenant', actions: ['set'] }],
}

describe.each([
  [
    'a change of a target',
    (storage: SqlStorage) =>
      createStandaloneSettingsOwner({ storage, domain, ...registration }).mutate({
        kind: 'provision',
        operationId: 'one',
        expectedRevision: null,
        record,
      } as never),
  ],
  [
    'a batch of targets',
    (storage: SqlStorage) =>
      createStandaloneSettingsOwner({ storage, domain, ...registration }).provisionMany({
        operationId: 'many',
        items: [{ record }],
      } as never),
  ],
] as const)('%s', (_name, write) => {
  it.each(COMMIT_REJECT_REASONS)('refused for %s was not made, and says why', async reason => {
    const storage = answering(async request => refusedCommit(request, reason))
    expect(await write(storage)).toEqual(refusalOf(reason))
  })

  it('whose reply is lost is unknown', async () => {
    const storage = answering(async request => unknownCommit(request))
    expect(await write(storage)).toMatchObject({ kind: 'unknown' })
  })
})

describe('the seal of a catalog capture', () => {
  const binding = {
    domain,
    principalRef: 'principal',
    subject: { kind: 'catalog-capture', tenantRef: 'tenant-a', deploymentRef: 'test' },
    operationId: 'capture',
    commandDigest: 'b'.repeat(64),
  } as never
  it.each([
    ['refused', async (request: never) => refusedCommit(request, 'queue_full'), 'queue_full: said'],
    ['lost', async (request: never) => unknownCommit(request), 'reply lost'],
  ] as const)('that the storage %s is unavailable with its words', async (_how, commit, said) => {
    const seals = createCatalogTerminals({
      storage: answering(commit as never),
      domain,
      ...registration,
    })
    expect(await seals.seal(binding)).toEqual({
      kind: 'unavailable',
      diagnostic: expect.stringContaining(said),
    })
  })
})

it('a plan whose capture the storage did not take says why, and one whose reply is lost is planned again', async () => {
  const w = await openOrganizationCurrentWorld()
  closing.push(() => w.close())
  const plan = (commit: SqlStorage['commit']) =>
    createOrganizationSettingsCurrent({
      storage: answering(commit),
      domain: w.domain,
      capture: registration,
      configuration: w.configuration,
    }).plan(w.principal, {
      identity: {
        domain: w.domain,
        principalRef: standingPrincipalRef(w.principal),
        operation: { target: w.target, operationId: w.command.operationId },
      },
      intent: { kind: 'change', command: w.command },
    })
  for (const reason of COMMIT_REJECT_REASONS)
    expect(await plan(async request => refusedCommit(request, reason))).toEqual(refusalOf(reason))
  expect(await plan(async request => unknownCommit(request))).toEqual({
    kind: 'rejected',
    reason: 'unavailable',
    diagnostic: 'reply lost',
  })
})

it('a source reservation says why it was not made or could not be read, and is made when it comes again', async () => {
  const w = await openSourceServiceWorld({
    seal: async request => ({ kind: 'terminal', request, outcome: 'aborted' }),
  })
  closing.push(() => w.close())
  const faulty = faultySqlStorage(w.storage)
  const sources = createSettingsSourceReservations({ ...w.options, storage: faulty.storage })
  const request = { ...sourceRequest(), source }
  const reserve = () => sources.service.reserve(request.destination.identity.principalRef, request)
  for (const reason of COMMIT_REJECT_REASONS) {
    faulty.fails({ commit: input => refusedCommit(input, reason) })
    expect(await reserve()).toEqual(refusalOf(reason))
  }
  faulty.fails({ commit: input => unknownCommit(input) })
  expect(await reserve()).toMatchObject({ reason: 'unavailable', diagnostic: 'reply lost' })
  faulty.fails({ read: input => unavailableRead(input, 'queue_timeout') })
  expect(await reserve()).toMatchObject({
    reason: 'unavailable',
    diagnostic: 'queue_timeout: said by the storage',
  })
  faulty.recovers()
  expect(await reserve()).toMatchObject({ kind: 'held' })
})

describe('a change through its preparation', () => {
  async function world() {
    let faulty: ReturnType<typeof faultySqlStorage> | undefined
    const w = await openPreparedServiceWorld(options => {
      faulty = faultySqlStorage(options.storage)
      return { ...options, storage: faulty.storage }
    })
    closing.push(() => w.close())
    const refusing = (operation: string, reason: CommitRejectReason = 'queue_full') =>
      faulty!.fails({
        commit: (input, next) =>
          input.identity.operation === operation ? refusedCommit(input, reason) : next(),
      })
    const prepare = () => w.service.prepareChange(w.context, w.command)
    const prepared = async () => {
      const answer = await prepare()
      if (answer.kind !== 'prepared') throw new Error(JSON.stringify(answer))
      return answer.preparation
    }
    return { ...w, faulty: faulty!, refusing, prepare, prepared }
  }

  it.each(['settings.checkpoint', 'settings.ready'])(
    'is not prepared while the storage does not take %s, and is prepared when it comes again',
    async operation => {
      const w = await world()
      w.refusing(operation)
      expect(await w.prepare()).toEqual(refusalOf('queue_full'))
      w.faulty.recovers()
      expect(await w.prepare()).toMatchObject({ kind: 'prepared' })
    },
  )

  it('is not committed while the storage does not take the commit, keeps its preparation, and is committed when it comes again', async () => {
    const w = await world()
    const commit = { requestId: 'commit', preparation: await w.prepared() }
    for (const reason of COMMIT_REJECT_REASONS) {
      w.refusing('settings.attempt.commit', reason)
      expect(await w.service.commitChange(w.context, commit)).toEqual(refusalOf(reason))
    }
    w.faulty.recovers()
    expect(await w.service.commitChange(w.context, commit)).toMatchObject({ kind: 'committed' })
  })

  it('is unknown, never "not done", when its commit was taken and cannot be read back', async () => {
    const w = await world()
    const commit = { requestId: 'commit', preparation: await w.prepared() }
    w.faulty.fails({
      commit(input, next) {
        if (input.identity.operation === 'settings.attempt.commit')
          w.faulty.fails({ read: read => unavailableRead(read, 'queue_full') })
        return next()
      },
    })
    expect(await w.service.commitChange(w.context, commit)).toMatchObject({ kind: 'unknown' })
    w.faulty.recovers()
    expect(await w.service.commitChange(w.context, commit)).toMatchObject({ kind: 'committed' })
  })

  it('is not cancelled while the storage does not take the cancel, and is when it comes again', async () => {
    const w = await world()
    const cancel = { requestId: 'cancel', operation: (await w.prepared()).operation }
    w.refusing('settings.recovery')
    expect(await w.service.cancelChange(w.context, cancel)).toEqual(refusalOf('queue_full'))
    w.faulty.recovers()
    expect(await w.service.cancelChange(w.context, cancel)).toMatchObject({ kind: 'aborted' })
  })
})
