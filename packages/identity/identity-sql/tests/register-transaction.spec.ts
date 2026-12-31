import { tenant, type AccountId, type OrganizationId } from '@omne-harness/legal-identity'
import {
  requestIsRefused,
  type CommitRequestV2,
  type CommitResultV2,
} from '@omne-harness/sql-contract'
import {
  COMMIT_REJECT_REASONS,
  refusedCommit,
  unknownCommit,
} from '@omne-harness/sql-contract/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { randomIdentifiers, type IdentifierSource } from '@omne-harness/identity-sql'
import { withLostReplies } from './fixtures/faults.ts'
import { openProvider, type OpenedProvider } from './fixtures/provider.ts'

const open: OpenedProvider[] = []
afterEach(async () => {
  for (const entry of open.splice(0)) await entry.close()
})

async function provider(options: Parameters<typeof openProvider>[0] = {}) {
  const opened = await openProvider(options)
  open.push(opened)
  return opened
}

describe('registration is one transaction', () => {
  it('rolls back the account and the credential when the organization row cannot be written', async () => {
    const real = randomIdentifiers()
    let collideWith: OrganizationId | undefined
    const handed: { account?: AccountId } = {}
    const identifiers: IdentifierSource = {
      account: () => {
        const account = real.account()
        handed.account = account
        return account
      },
      organization: () => collideWith ?? real.organization(),
      login: () => real.login(),
    }
    const { provider: sql, storage } = await provider({ identifiers })
    const ada = await sql.operations.registerAndActivate({
      loginIdentifier: 'ada',
      credential: 'credential-ada',
    })
    if (ada.kind !== 'succeeded') throw new Error('ada did not register')
    collideWith = ada.organization
    const bob = await sql.operations.registerAndActivate({
      loginIdentifier: 'bob',
      credential: 'credential-bob',
    })
    expect(bob).toEqual({ kind: 'not-loginable' })
    expect(
      (await sql.operations.issueLogin({ loginIdentifier: 'bob', credential: 'credential-bob' }))
        .kind,
    ).toBe('uniform-auth-failure')
    if (handed.account === undefined) throw new Error('no account was handed out')
    const rejectedTenant = tenant(ada.organization, handed.account)
    expect((await sql.standing.read({ tenant: rejectedTenant })).kind).toBe('not-member')
    collideWith = undefined
    const again = await sql.operations.registerAndActivate({
      loginIdentifier: 'bob',
      credential: 'credential-bob',
    })
    expect(again.kind).toBe('succeeded')
    expect(
      (await sql.operations.issueLogin({ loginIdentifier: 'bob', credential: 'credential-bob' }))
        .kind,
    ).toBe('succeeded')
    void storage
  })

  it('rejects the promise when the commit and the recall query stay unknown', async () => {
    let lost: ReturnType<typeof withLostReplies> | undefined
    const { provider: sql } = await provider({
      wrap: storage => {
        lost = withLostReplies(storage, { commit: 'lost', query: 'unknown' })
        return lost
      },
    })
    await expect(
      sql.operations.registerAndActivate({ loginIdentifier: 'ada', credential: 'credential-ada' }),
    ).rejects.toThrow()
    expect(lost?.queries()).toBe(3)
  })

  it('answers succeeded when the recall query finds the committed receipt', async () => {
    const { provider: sql } = await provider({
      wrap: storage => withLostReplies(storage, { commit: 'lost', query: 'through' }),
    })
    const outcome = await sql.operations.registerAndActivate({
      loginIdentifier: 'ada',
      credential: 'credential-ada',
    })
    expect(outcome.kind).toBe('succeeded')
    expect(
      (await sql.operations.issueLogin({ loginIdentifier: 'ada', credential: 'credential-ada' }))
        .kind,
    ).toBe('succeeded')
  })
})

describe('a registration the storage did not take', () => {
  const ada = { loginIdentifier: 'ada', credential: 'credential-ada' }
  /** A provider whose next registration the storage answers as given; the ones after it go through. */
  async function answeredOnce(answer: (request: CommitRequestV2) => CommitResultV2) {
    let once = false
    const { provider: sql } = await provider({
      wrap: storage => ({
        ...storage,
        commit: (request, options) => {
          if (once || request.identity.operation !== 'identity.register-and-activate')
            return storage.commit(request, options)
          once = true
          return Promise.resolve(answer(request))
        },
        query: async identity => ({ kind: 'not_committed', identity }) as never,
      }),
    })
    return sql.operations
  }

  it.each(COMMIT_REJECT_REASONS)(
    'refused before the accept for %s, it cannot be opened only when the request itself is refused; anything else is no basis, and says nothing of the identifier',
    async reason => {
      const operations = await answeredOnce(request => refusedCommit(request, reason))
      expect(await operations.registerAndActivate(ada)).toEqual(
        requestIsRefused(reason)
          ? { kind: 'not-loginable' }
          : { kind: 'basis-unavailable', diagnostic: `registration-refused:${reason}` },
      )
      expect((await operations.registerAndActivate(ada)).kind).toBe('succeeded')
    },
  )

  it('found not committed when recalled, there is no basis to say it cannot be opened, and the same one goes through', async () => {
    const operations = await answeredOnce(request => unknownCommit(request, 'reply_wait_expired'))
    expect(await operations.registerAndActivate(ada)).toEqual({
      kind: 'basis-unavailable',
      diagnostic: 'registration-not-committed',
    })
    expect((await operations.registerAndActivate(ada)).kind).toBe('succeeded')
  })

  it('found rolled back when recalled, it cannot be opened: the identifier was taken', async () => {
    const lost = { now: false }
    const { provider: sql } = await provider({
      wrap: storage => ({
        ...storage,
        commit: async (request, options) => {
          const result = await storage.commit(request, options)
          return lost.now ? unknownCommit(request, 'reply_wait_expired') : result
        },
        query: async identity => ({ kind: 'rolled_back', identity }) as never,
      }),
    })
    expect((await sql.operations.registerAndActivate(ada)).kind).toBe('succeeded')
    lost.now = true
    expect(await sql.operations.registerAndActivate(ada)).toEqual({ kind: 'not-loginable' })
  })
})

describe('the stricter input rules', () => {
  it('refuses a login identifier over 1024 UTF-8 bytes and a credential over 4096 bytes', async () => {
    const { provider: sql, scrypt } = await provider()
    const longIdentifier = 'é'.repeat(513)
    const longCredential = 'c'.repeat(4097)
    expect(
      await sql.operations.registerAndActivate({
        loginIdentifier: longIdentifier,
        credential: 'credential',
      }),
    ).toEqual({ kind: 'not-loginable' })
    expect(
      await sql.operations.registerAndActivate({
        loginIdentifier: 'ada',
        credential: longCredential,
      }),
    ).toEqual({ kind: 'not-loginable' })
    expect(
      (
        await sql.operations.registerAndActivate({
          loginIdentifier: 'a'.repeat(1024),
          credential: 'c'.repeat(4096),
        })
      ).kind,
    ).toBe('succeeded')
    await scrypt.module.close()
    expect(
      await sql.operations.issueLogin({ loginIdentifier: 'ada', credential: longCredential }),
    ).toEqual({ kind: 'uniform-auth-failure' })
  })
})
