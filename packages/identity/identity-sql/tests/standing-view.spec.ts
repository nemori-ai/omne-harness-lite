import fc from 'fast-check'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_TEAM_ROLES, type IssuedLogin } from '@omne-harness/identity'
import {
  tenant,
  type AccountId,
  type OrganizationId,
  type TenantId,
} from '@omne-harness/legal-identity'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { createIdentitySql, randomIdentifiers, type IdentitySql } from '@omne-harness/identity-sql'
import { duration, openProvider, REFRESH, type OpenedProvider } from './fixtures/provider.ts'

const STANDING = 'identity.standing'

type Fault = 'none' | 'reply-lost' | 'dropped-unknown' | 'read-fails' | 'rejected'

type Instrumented = Readonly<{
  storage: SqlStorage
  arm(fault: Fault): void
  hold(): Readonly<{ reached: Promise<void>; release(): void }>
  standingReads(): number
  failedReads(): number
}>

function instrumented(storage: SqlStorage): Instrumented {
  let armed: Fault = 'none'
  let reads = 0
  let failed = 0
  let gate: Readonly<{ reached: () => void; released: Promise<void> }> | undefined
  const taken = (): Fault => {
    const fault = armed
    armed = 'none'
    return fault
  }
  return {
    arm(fault) {
      armed = fault
    },
    hold() {
      const reached = Promise.withResolvers<void>()
      const released = Promise.withResolvers<void>()
      gate = { reached: reached.resolve, released: released.promise }
      return { reached: reached.promise, release: released.resolve }
    },
    standingReads: () => reads,
    failedReads: () => failed,
    storage: {
      database: storage.database,
      registerCombination: input => storage.registerCombination(input),
      query: identity => storage.query(identity),
      read(request, options) {
        if (request.handler !== STANDING) return storage.read(request, options)
        reads += 1
        if (armed !== 'read-fails') return storage.read(request, options)
        armed = 'none'
        failed += 1
        return Promise.resolve({
          kind: 'unavailable',
          requestKey: request.requestKey,
          reason: 'read_failed',
          diagnostic: 'test fault',
        })
      },
      async commit(request, options) {
        const held = gate
        gate = undefined
        if (held !== undefined) {
          held.reached()
          await held.released
        }
        const fault = armed === 'read-fails' ? 'none' : taken()
        const unknown = { kind: 'unknown', identity: request.identity, diagnostic: 'test' } as const
        if (fault === 'dropped-unknown') return unknown
        if (fault === 'rejected')
          return {
            kind: 'rejected_before_accept',
            identity: request.identity,
            reason: 'domain_unavailable',
            diagnostic: 'test fault',
          }
        const result = await storage.commit(request, options)
        return fault === 'reply-lost' ? unknown : result
      },
    },
  }
}

type Deployment = Readonly<{
  opened: OpenedProvider
  provider: IdentitySql
  probe: Instrumented
  fresh(): IdentitySql
}>

const open: OpenedProvider[] = []
afterEach(async () => {
  for (const entry of open.splice(0)) await entry.close()
})

async function deploy(): Promise<Deployment> {
  let probe: Instrumented | undefined
  const opened = await openProvider({
    wrap: storage => {
      probe = instrumented(storage)
      return probe.storage
    },
  })
  open.push(opened)
  if (probe === undefined) throw new Error('the storage was not wrapped')
  const inner = opened.storage.storage
  return {
    opened,
    provider: opened.provider,
    probe,
    // A provider on a database object of its own has seen no commit and holds no view: it answers what the store holds.
    fresh: () =>
      createIdentitySql({
        storage: {
          database: {},
          registerCombination: input => inner.registerCombination(input),
          query: identity => inner.query(identity),
          read: (request, options) => inner.read(request, options),
          commit: (request, options) => inner.commit(request, options),
        },
        clock: opened.clock.clock,
        terms: opened.terms.source,
        invitationTerms: opened.invitationTerms.source,
        scrypt: opened.scrypt.module,
        decoyMaterial: opened.scrypt.decoyMaterial,
        accessRefreshGranularity: duration(REFRESH),
      }),
  }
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

async function join(provider: IdentitySql, team: Pick<Team, 'admin' | 'adminTenant'>, who: Person) {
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
  for (const member of members) await join(provider, team, member)
  const ids = randomIdentifiers()
  return {
    organization: created.organization,
    ...team,
    members,
    tenants: [
      admin.personal,
      created.tenant,
      ...members.map(member => member.personal),
      ...members.map(member => tenant(created.organization, member.account)),
      tenant(ids.organization(), ids.account()),
    ],
  }
}

type Act =
  | Readonly<{ kind: 'read'; tenant: number }>
  | Readonly<{ kind: 'remove' | 'join' | 'leave' | 'promote' | 'login'; member: number }>
  | Readonly<{ kind: 'fault'; fault: Exclude<Fault, 'none'> }>

const member = fc.integer({ min: 0, max: 1 })
const acts = fc.array(
  fc.oneof(
    {
      weight: 6,
      arbitrary: fc.integer({ min: 0, max: 6 }).map((at): Act => ({ kind: 'read', tenant: at })),
    },
    {
      weight: 6,
      arbitrary: fc
        .tuple(fc.constantFrom('remove', 'join', 'leave', 'promote', 'login' as const), member)
        .map(([kind, at]): Act => ({ kind, member: at })),
    },
    {
      weight: 1,
      arbitrary: fc
        .constantFrom('reply-lost', 'dropped-unknown', 'read-fails', 'rejected' as const)
        .map((fault): Act => ({ kind: 'fault', fault })),
    },
  ),
  { minLength: 1, maxLength: 16 },
)

async function perform(deployment: Deployment, team: Team, act: Exclude<Act, { kind: 'read' }>) {
  const { provider, probe } = deployment
  if (act.kind === 'fault') return probe.arm(act.fault)
  const who = team.members[act.member]
  if (who === undefined) throw new Error('no such member')
  const acting = { login: team.admin.login.login, actingTenant: team.adminTenant }
  const target = { ...acting, organization: team.organization, account: who.account }
  // An operation may throw when the outcome of its commit stays unknown: what it left behind is what the readings are compared on.
  await (async () => {
    switch (act.kind) {
      case 'remove':
        return provider.governance.removeMember({
          ...target,
          expectedRole: DEFAULT_TEAM_ROLES.member,
        })
      case 'promote':
        return provider.governance.changeMemberRole({
          ...target,
          expectedRole: DEFAULT_TEAM_ROLES.member,
          targetRole: DEFAULT_TEAM_ROLES.superAdmin,
        })
      case 'leave':
        return provider.governance.leaveOrganization({
          login: who.login.login,
          actingTenant: tenant(team.organization, who.account),
        })
      case 'join':
        return join(provider, team, who)
      case 'login':
        return provider.operations.issueLogin({
          loginIdentifier: who.identifier,
          credential: `credential-${who.identifier}`,
        })
    }
  })().catch(() => undefined)
}

describe('the standing of a tenant, answered from the view of the provider', () => {
  it(
    'is what a provider that reads the store every time answers, after any run of membership changes and faults',
    { timeout: 300_000 },
    async () => {
      await fc.assert(
        fc.asyncProperty(acts, async plan => {
          const deployment = await deploy()
          const team = await teamOf(deployment.provider)
          const same = async (target: TenantId): Promise<void> => {
            const expected = await deployment.fresh().standing.read({ tenant: target })
            const failed = deployment.probe.failedReads()
            const answered = await deployment.provider.standing.read({ tenant: target })
            if (deployment.probe.failedReads() > failed) expect(answered.kind).toBe('unavailable')
            else expect(answered).toEqual(expected)
          }
          const all = async (): Promise<void> => {
            for (const target of team.tenants) await same(target)
          }
          await all()
          for (const act of plan) {
            if (act.kind !== 'read') {
              await perform(deployment, team, act)
              if (act.kind !== 'fault') await all()
              continue
            }
            const target = team.tenants[act.tenant]
            if (target === undefined) throw new Error('no such tenant')
            await same(target)
          }
          await all()
          await open.splice(open.indexOf(deployment.opened), 1)[0]?.close()
        }),
        { numRuns: 25 },
      )
    },
  )

  it('reads the store once for a tenant, however many members there are and however often it is asked', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 4 }),
        fc.integer({ min: 1, max: 40 }),
        async (members, asks) => {
          const deployment = await deploy()
          const first = await person(deployment.provider, 'm0')
          const readsFor = async (count: number): Promise<number> => {
            const before = deployment.probe.standingReads()
            for (let index = 0; index < count; index += 1)
              expect(
                (await deployment.provider.standing.read({ tenant: first.personal })).kind,
              ).toBe('member')
            return deployment.probe.standingReads() - before
          }
          expect(await readsFor(asks)).toBe(1)
          for (let index = 1; index <= members; index += 1)
            await person(deployment.provider, `m${String(index)}`)
          expect(await readsFor(asks)).toBe(1)
          for (let index = members + 1; index <= members * 2; index += 1)
            await person(deployment.provider, `m${String(index)}`)
          expect(await readsFor(asks * 2)).toBe(1)
          await open.splice(open.indexOf(deployment.opened), 1)[0]?.close()
        },
      ),
      { numRuns: 8 },
    )
  })

  it('answers a tenant that was a member not-member right after it is removed, without being asked in between', async () => {
    const deployment = await deploy()
    const team = await teamOf(deployment.provider)
    const bob = team.members[0]
    if (bob === undefined) throw new Error('no member')
    const seat = tenant(team.organization, bob.account)
    expect((await deployment.provider.standing.read({ tenant: seat })).kind).toBe('member')
    const removed = await deployment.provider.governance.removeMember({
      login: team.admin.login.login,
      actingTenant: team.adminTenant,
      organization: team.organization,
      account: bob.account,
      expectedRole: DEFAULT_TEAM_ROLES.member,
    })
    expect(removed.kind).toBe('succeeded')
    expect((await deployment.provider.standing.read({ tenant: seat })).kind).toBe('not-member')
  })

  it('does not answer from the view while a commit of the provider is on its way', async () => {
    const deployment = await deploy()
    const ada = await person(deployment.provider, 'ada')
    await deployment.provider.standing.read({ tenant: ada.personal })
    const readsWhile = async (asks: number): Promise<number> => {
      const before = deployment.probe.standingReads()
      for (let index = 0; index < asks; index += 1)
        await deployment.provider.standing.read({ tenant: ada.personal })
      return deployment.probe.standingReads() - before
    }
    expect(await readsWhile(3)).toBe(0)
    const held = deployment.probe.hold()
    const registering = deployment.provider.operations.registerAndActivate({
      loginIdentifier: 'bob',
      credential: 'credential-bob',
    })
    await held.reached
    expect(await readsWhile(3)).toBe(3)
    held.release()
    expect((await registering).kind).toBe('succeeded')
    expect(await readsWhile(3)).toBe(1)
  })

  it('answers from the view again after a commit that the store refused before it ran', async () => {
    const deployment = await deploy()
    const ada = await person(deployment.provider, 'ada')
    await deployment.provider.standing.read({ tenant: ada.personal })
    deployment.probe.arm('rejected')
    await deployment.provider.operations.registerAndActivate({
      loginIdentifier: 'bob',
      credential: 'credential-bob',
    })
    const before = deployment.probe.standingReads()
    await deployment.provider.standing.read({ tenant: ada.personal })
    expect(deployment.probe.standingReads() - before).toBe(0)
  })

  it('reads the store every time once the outcome of a commit stayed unknown', async () => {
    const deployment = await deploy()
    const ada = await person(deployment.provider, 'ada')
    deployment.probe.arm('reply-lost')
    await person(deployment.provider, 'bob').catch(() => undefined)
    const before = deployment.probe.standingReads()
    for (let index = 0; index < 5; index += 1)
      expect((await deployment.provider.standing.read({ tenant: ada.personal })).kind).toBe(
        'member',
      )
    expect(deployment.probe.standingReads() - before).toBe(5)
  })

  it('keeps no answer it could not read: the next reading asks the store again', async () => {
    const deployment = await deploy()
    const ada = await person(deployment.provider, 'ada')
    deployment.probe.arm('read-fails')
    expect((await deployment.provider.standing.read({ tenant: ada.personal })).kind).toBe(
      'unavailable',
    )
    expect((await deployment.provider.standing.read({ tenant: ada.personal })).kind).toBe('member')
  })

  it('answers unavailable once it is stopped, whatever the view holds', async () => {
    const deployment = await deploy()
    const ada = await person(deployment.provider, 'ada')
    await deployment.provider.standing.read({ tenant: ada.personal })
    deployment.provider.stop()
    expect(await deployment.provider.standing.read({ tenant: ada.personal })).toEqual({
      kind: 'unavailable',
      diagnostic: 'provider-stopped',
    })
  })
})
