import { join } from 'node:path'
import fc from 'fast-check'
import { afterEach, expect, it } from 'vitest'
import { DEFAULT_TEAM_ROLES, type IssuedLogin } from '@omne-harness/identity'
import {
  tenant,
  type AccountId,
  type OrganizationId,
  type TenantId,
} from '@omne-harness/legal-identity'
import type { ScopePosition, SqlStorage } from '@omne-harness/sql-contract'
import { connectStorage, serveStorage } from '@omne-harness/sqlite-provider'
import { createIdentitySql, type IdentitySql } from '@omne-harness/identity-sql'
import { duration, openProvider, REFRESH, type OpenedProvider } from './fixtures/provider.ts'

type Worker = Readonly<{ provider: IdentitySql; storage: SqlStorage & { close(): void } }>

type World = Readonly<{
  opened: OpenedProvider
  workers: readonly [Worker, Worker]
  /** A provider with no view of its own: what the store holds now. */
  store(): IdentitySql
  close(): Promise<void>
}>

const worlds: World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

function providerOn(
  opened: OpenedProvider,
  storage: SqlStorage,
  position?: ScopePosition,
): IdentitySql {
  return createIdentitySql({
    storage,
    ...(position === undefined ? {} : { position }),
    clock: opened.clock.clock,
    terms: opened.terms.source,
    invitationTerms: opened.invitationTerms.source,
    scrypt: opened.scrypt.module,
    decoyMaterial: opened.scrypt.decoyMaterial,
    accessRefreshGranularity: duration(REFRESH),
  })
}

/** Two worker processes, each on a connection of its own to one storage service, each with a view of its own. */
async function world(): Promise<World> {
  const opened = await openProvider()
  const inner = opened.storage.storage
  const socket = join(opened.storage.base, 's.sock')
  const served = await serveStorage({ socket, storage: inner })
  const worker = async (): Promise<Worker> => {
    const storage = await connectStorage(socket)
    return { provider: providerOn(opened, storage, storage.position), storage }
  }
  const workers = [await worker(), await worker()] as const
  const made: World = {
    opened,
    workers,
    store: () =>
      providerOn(opened, {
        database: {},
        registerCombination: input => inner.registerCombination(input),
        query: identity => inner.query(identity),
        read: (request, options) => inner.read(request, options),
        commit: (request, options) => inner.commit(request, options),
      }),
    async close() {
      for (const each of workers) {
        each.provider.stop()
        each.storage.close()
      }
      await served.close()
      await opened.close()
    },
  }
  worlds.push(made)
  return made
}

type Person = Readonly<{
  identifier: string
  account: AccountId
  personal: TenantId
  login: IssuedLogin
}>

async function person(provider: IdentitySql, identifier: string): Promise<Person> {
  const credentials = { loginIdentifier: identifier, credential: `credential-${identifier}` }
  const registered = await provider.operations.registerAndActivate(credentials)
  if (registered.kind !== 'succeeded') throw new Error('registration failed')
  const login = await provider.operations.issueLogin(credentials)
  if (login.kind !== 'succeeded') throw new Error('issue failed')
  return { identifier, account: registered.account, personal: registered.tenant, login }
}

type Team = Readonly<{
  organization: OrganizationId
  admin: Person
  adminTenant: TenantId
  members: readonly Person[]
  tenants: readonly TenantId[]
}>

async function enlist(
  provider: IdentitySql,
  team: Pick<Team, 'admin' | 'adminTenant'>,
  who: Person,
) {
  const invited = await provider.governance.issueMemberInvitation({
    login: team.admin.login.login,
    actingTenant: team.adminTenant,
    invitedLoginIdentifier: who.identifier,
  })
  if (invited.kind !== 'succeeded') return
  await provider.governance.acceptMemberInvitation({
    login: who.login.login,
    actingTenant: who.personal,
    invitation: invited.invitation,
    expectedState: 'open',
  })
}

async function teamOf(provider: IdentitySql): Promise<Team> {
  const admin = await person(provider, 'ada')
  const members = [await person(provider, 'bob'), await person(provider, 'eve')]
  const created = await provider.governance.createOrganization({
    login: admin.login.login,
    actingTenant: admin.personal,
    createCallId: 'team',
    name: 'Team',
    governanceModelId: 'default-team',
  })
  if (created.kind !== 'succeeded') throw new Error(`create ${created.kind}`)
  const switched = await provider.governance.switchCurrentTenant({
    login: admin.login.login,
    actingTenant: admin.personal,
    tenant: created.tenant,
  })
  if (switched.kind !== 'succeeded') throw new Error(`switch ${switched.kind}`)
  const team = { admin, adminTenant: created.tenant }
  for (const member of members) await enlist(provider, team, member)
  return {
    organization: created.organization,
    ...team,
    members,
    tenants: members.map(member => tenant(created.organization, member.account)),
  }
}

type Act =
  | Readonly<{ kind: 'read'; by: 0 | 1; member: number }>
  | Readonly<{ kind: 'remove' | 'join'; by: 0 | 1; member: number }>

const by = fc.constantFrom(0 as const, 1 as const)
const member = fc.integer({ min: 0, max: 1 })
const acts = fc.array(
  fc.oneof(
    { weight: 3, arbitrary: fc.record({ kind: fc.constant('read' as const), by, member }) },
    {
      weight: 2,
      arbitrary: fc.record({
        kind: fc.constantFrom('remove' as const, 'join' as const),
        by,
        member,
      }),
    },
  ),
  { minLength: 2, maxLength: 12 },
)

async function change(
  provider: IdentitySql,
  team: Team,
  act: Extract<Act, { kind: 'remove' | 'join' }>,
) {
  const who = team.members[act.member]
  if (who === undefined) throw new Error('no such member')
  if (act.kind === 'join') return enlist(provider, team, who)
  await provider.governance.removeMember({
    login: team.admin.login.login,
    actingTenant: team.adminTenant,
    organization: team.organization,
    account: who.account,
    expectedRole: DEFAULT_TEAM_ROLES.member,
  })
}

it(
  'answers the standing a process asks for as the store holds it, whichever process committed the change (MemberViews ViewCurrent)',
  { timeout: 600_000 },
  async () => {
    const seen = new Set<string>()
    await fc.assert(
      fc.asyncProperty(acts, async plan => {
        seen.add(JSON.stringify(plan))
        const made = await world()
        const team = await teamOf(made.workers[0].provider)
        for (const act of plan) {
          const worker = made.workers[act.by]
          if (act.kind !== 'read') {
            await change(worker.provider, team, act)
            continue
          }
          const target = team.tenants[act.member]
          if (target === undefined) throw new Error('no such tenant')
          const held = await made.store().standing.read({ tenant: target })
          expect(await worker.provider.standing.read({ tenant: target })).toEqual(held)
        }
        await made.close()
        worlds.splice(worlds.indexOf(made), 1)
      }),
      { numRuns: 20, endOnFailure: true },
    )
    console.info(`MemberViews: ${String(seen.size)} distinct plans`)
  },
)

it('reads once while it can learn the position, and the store every time it cannot, whatever the view holds', async () => {
  const opened = await openProvider()
  const inner = opened.storage.storage
  let reads = 0
  let answer: 'unavailable' | 'throws' | 'at' = 'at'
  const counted: SqlStorage = {
    database: {},
    registerCombination: input => inner.registerCombination(input),
    query: identity => inner.query(identity),
    read: (request, options) => {
      if (request.handler === 'identity.standing') reads += 1
      return inner.read(request, options)
    },
    commit: (request, options) => inner.commit(request, options),
  }
  const position: ScopePosition = async () => {
    if (answer === 'throws') throw new Error('service away')
    return answer === 'at'
      ? { kind: 'at', position: { generation: 1, seq: 0 } }
      : { kind: 'unavailable', diagnostic: 'storage_service_gone' }
  }
  const provider = providerOn(opened, counted, position)
  const someone = await person(provider, 'zoe')
  const read = () => provider.standing.read({ tenant: someone.personal })
  try {
    answer = 'at'
    const first = reads
    await read()
    await read()
    expect(reads - first).toBe(1)
    for (const each of ['unavailable', 'throws'] as const) {
      answer = each
      const before = reads
      await read()
      await read()
      expect(reads - before).toBe(2)
    }
  } finally {
    provider.stop()
    await opened.close()
  }
})
