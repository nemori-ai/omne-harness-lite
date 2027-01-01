import { readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { duration, openProvider } from './fixtures/provider.ts'
import { identityDomainFile } from './fixtures/storage.ts'

const ADA = { loginIdentifier: 'ada', credential: 'credential-of-ada' }
const THERE = { platform: 'slack:T1', account: 'U1' }

async function bound() {
  const opened = await openProvider()
  const { operations, outside } = opened.provider
  const registered = await operations.registerAndActivate(ADA)
  const issued = await operations.issueLogin(ADA)
  if (registered.kind !== 'succeeded' || issued.kind !== 'succeeded') throw new Error('no login')
  const acting = { login: issued.login, actingTenant: registered.tenant }
  const asked = await outside.begin({ ...acting, platform: THERE.platform })
  if (asked.kind !== 'succeeded') throw new Error(asked.kind)
  const inFile = async () =>
    (await readFile(identityDomainFile(opened.storage.storageRoot))).includes(asked.code)
  expect(await inFile()).toBe(false)
  expect(await outside.complete({ ...THERE, code: asked.code })).toEqual({ kind: 'bound' })
  const sql = <T>(work: (database: DatabaseSync) => T): T => {
    const database = new DatabaseSync(identityDomainFile(opened.storage.storageRoot))
    try {
      return work(database)
    } finally {
      database.close()
    }
  }
  return { opened, outside, acting, sql, code: asked.code }
}

it('ID-66: a credential that was replaced takes what was bound under it along, and a new binding stands', async () => {
  const { opened, outside, acting, sql } = await bound()
  try {
    expect((await outside.recognize(THERE)).kind).toBe('bound')
    sql(database => database.exec('UPDATE id_credential SET revision = revision + 1'))
    expect(await outside.recognize(THERE)).toEqual({ kind: 'not-bound' })
    const tenant = acting.actingTenant
    expect(await outside.accountOf({ tenant, platform: THERE.platform })).toEqual({
      kind: 'not-bound',
    })
    expect(await outside.list(acting)).toEqual({ kind: 'succeeded', accounts: [] })
    expect(await outside.remove({ ...acting, platform: THERE.platform })).toEqual({
      kind: 'no-change',
    })
    const again = await outside.begin({ ...acting, platform: THERE.platform })
    if (again.kind !== 'succeeded') throw new Error(again.kind)
    expect(await outside.complete({ ...THERE, code: again.code })).toEqual({ kind: 'bound' })
    expect((await outside.recognize(THERE)).kind).toBe('bound')
  } finally {
    await opened.close()
  }
})

it('ID-65: a code is stored as its digest, and is gone once used', async () => {
  const { opened, sql, code } = await bound()
  try {
    expect(sql(database => database.prepare('SELECT * FROM id_binding_code').all())).toEqual([])
    const everything = sql(database =>
      ['id_bound_account', 'id_binding_try'].flatMap(table =>
        database.prepare(`SELECT * FROM ${table}`).all(),
      ),
    )
    expect(everything).toHaveLength(1)
    expect(JSON.stringify(everything)).not.toContain(code)
  } finally {
    await opened.close()
  }
})

it('ID-65: what was tried a day ago is forgotten, so strangers leave no rows behind', async () => {
  const { opened, outside, sql } = await bound()
  try {
    const wrong = (account: string) =>
      outside.complete({ platform: THERE.platform, account, code: 'ACDE3467' })
    for (const account of ['U2', 'U3']) await wrong(account)
    opened.clock.advanceBy(duration('PT86400S'))
    await wrong('U4')
    const left = sql(database => database.prepare('SELECT outside FROM id_binding_try').all())
    expect(left.map(row => row['outside'])).toEqual(['U4'])
  } finally {
    await opened.close()
  }
})
