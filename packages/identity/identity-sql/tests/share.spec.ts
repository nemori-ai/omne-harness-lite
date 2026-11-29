import type { SqlStorage } from '@omne-harness/sql-contract'
import { afterEach, expect, it } from 'vitest'
import { openProvider, type OpenedProvider } from './fixtures/provider.ts'

const READS = {
  issueBasis: 'identity.issue-basis',
  loginByProof: 'identity.login-by-proof',
  standing: 'identity.standing',
  governance: 'identity.governance',
}
const COMMITS = {
  register: 'identity.register-and-activate',
  issueLogin: 'identity.issue-login',
  writePreference: 'identity.write-account-preference',
  switchTenant: 'identity.switch-current-tenant',
}

type Seen = Readonly<{ name: string; share: string | undefined }>

function recorded() {
  const seen: Seen[] = []
  const wrap = (storage: SqlStorage): SqlStorage => ({
    database: storage.database,
    registerCombination: input => storage.registerCombination(input),
    query: identity => storage.query(identity),
    read(request, options) {
      seen.push({ name: request.handler, share: options?.share })
      return storage.read(request, options)
    },
    commit(request, options) {
      seen.push({ name: request.identity.operation, share: options?.share })
      return storage.commit(request, options)
    },
  })
  /** The one share every request of this name went on while the act ran. */
  const shareOf = async (name: string, act: () => Promise<unknown>): Promise<string> => {
    const from = seen.length
    await act()
    const shares = new Set(
      seen
        .slice(from)
        .filter(entry => entry.name === name)
        .map(entry => entry.share),
    )
    const [share] = shares
    if (shares.size !== 1 || share === undefined || share === '')
      throw new Error(`${name} went on ${JSON.stringify([...shares])}`)
    return share
  }
  return { wrap, shareOf }
}

const open: OpenedProvider[] = []
afterEach(async () => {
  for (const entry of open.splice(0)) await entry.close()
})

async function opened() {
  const record = recorded()
  const provider = await openProvider({ wrap: record.wrap })
  open.push(provider)
  const { operations, governance, standing } = provider.provider
  const credentialsOf = (loginIdentifier: string) => ({
    loginIdentifier,
    credential: `credential-${loginIdentifier}`,
  })
  const register = async (loginIdentifier: string) => {
    const registered = await operations.registerAndActivate(credentialsOf(loginIdentifier))
    if (registered.kind !== 'succeeded') throw new Error('the account was not registered')
    return registered
  }
  const issue = async (loginIdentifier: string) => {
    const issued = await operations.issueLogin(credentialsOf(loginIdentifier))
    if (issued.kind !== 'succeeded') throw new Error('the login was not issued')
    return issued
  }
  return { ...record, operations, governance, standing, register, issue }
}

it('recognizes a login on the share of its credential: the same each time, another for another login', async () => {
  const { shareOf, operations, register, issue } = await opened()
  await register('ada')
  await register('bob')
  const [ada, bob] = [await issue('ada'), await issue('bob')]
  const recognize = (loginProof: string) =>
    shareOf(READS.loginByProof, () => operations.recognizeLogin({ loginProof }))
  const first = await recognize(ada.loginProof)
  expect(await recognize(ada.loginProof)).toBe(first)
  expect(await recognize(bob.loginProof)).not.toBe(first)
})

it('registers and reads the basis of a login on the share of the login identifier', async () => {
  const { shareOf, operations, register, issue } = await opened()
  const ada = await shareOf(COMMITS.register, () => register('ada'))
  expect(await shareOf(COMMITS.register, () => register('bob'))).not.toBe(ada)
  expect(await shareOf(READS.issueBasis, () => issue('ada'))).toBe(ada)
  const refused = () => operations.issueLogin({ loginIdentifier: 'ada', credential: 'wrong' })
  expect(await shareOf(READS.issueBasis, refused)).toBe(ada)
  expect(await shareOf(READS.issueBasis, () => issue('bob'))).not.toBe(ada)
})

it('records a login, reads standing and acts for a tenant on the share of that tenant, whichever login acts', async () => {
  const { shareOf, governance, standing, register, issue } = await opened()
  const [ada, bob] = [await register('ada'), await register('bob')]
  const first = await issue('ada')
  const tenant = await shareOf(READS.standing, () => standing.read({ tenant: ada.tenant }))
  expect(await shareOf(READS.standing, () => standing.read({ tenant: bob.tenant }))).not.toBe(
    tenant,
  )
  let second: Awaited<ReturnType<typeof issue>> | undefined
  expect(await shareOf(COMMITS.issueLogin, async () => void (second = await issue('ada')))).toBe(
    tenant,
  )
  for (const login of [first.login, second!.login]) {
    const acting = { login, actingTenant: ada.tenant }
    expect(await shareOf(READS.governance, () => governance.queryIssuedInvitations(acting))).toBe(
      tenant,
    )
    const switching = () => governance.switchCurrentTenant({ ...acting, tenant: ada.tenant })
    expect(await shareOf(COMMITS.switchTenant, switching)).toBe(tenant)
  }
})

it('reads and writes what belongs to the caller alone on the share of the calling login', async () => {
  const { shareOf, governance, register, issue } = await opened()
  await register('ada')
  await register('bob')
  const [ada, bob] = [await issue('ada'), await issue('bob')]
  const current = (login: typeof ada.login) =>
    shareOf(READS.governance, () => governance.queryCurrentTenant({ login }))
  const write = (login: typeof ada.login) =>
    shareOf(COMMITS.writePreference, () =>
      governance.writeAccountPreference({ login, name: 'theme', value: 'dark', expected: '0' }),
    )
  const caller = await current(ada.login)
  expect(await current(ada.login)).toBe(caller)
  expect(await write(ada.login)).toBe(caller)
  expect(await current(bob.login)).not.toBe(caller)
  expect(await write(bob.login)).not.toBe(caller)
})

it('gives the storage a share it takes for the longest login identifier there is', async () => {
  const { shareOf, operations } = await opened()
  const credentials = { loginIdentifier: '登'.repeat(341), credential: 'credential-long' }
  const registering = async () =>
    expect((await operations.registerAndActivate(credentials)).kind).toBe('succeeded')
  const share = await shareOf(COMMITS.register, registering)
  const issuing = async () =>
    expect((await operations.issueLogin(credentials)).kind).toBe('succeeded')
  expect(await shareOf(READS.issueBasis, issuing)).toBe(share)
})
