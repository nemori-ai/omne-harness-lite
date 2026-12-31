// A stored row that does not read is a fact of the store: every read of its call answers it as a definite
// failure. A store that cannot answer now stays unavailable, and answers once it can.
import { describe, expect, it } from 'vitest'
import { isUnreadable } from '@omne-harness/model-contract/provider'
import { packText } from '@omne-harness/sql-contract/worker'
import { createSqlModelCommands } from '../src/index.ts'
import {
  callId,
  coreOptions,
  DIGEST,
  lookup,
  opId,
  sqliteStorage,
  tenantOf,
  textOf,
  type Principal,
} from './fixture.ts'

const A = tenantOf('a')

async function admitted() {
  const sqlite = sqliteStorage()
  const core = coreOptions([A])
  // Each reads the store itself: the view belongs to one database object.
  const commandsNow = (read: typeof sqlite.storage.read = sqlite.storage.read) =>
    createSqlModelCommands<Principal>({
      ...core.options,
      storage: {
        ...sqlite.storage,
        database: {},
        read,
      },
      domains: lookup([textOf(A)], 'shared'),
      requestChunkBytes: 65536,
      combination: { combinationVersion: 'v1', manifestDigest: DIGEST },
    }).commands
  const admission = core.admitOf(A, callId('one'), opId('admit'))
  expect(await commandsNow().admit(admission)).toHaveProperty('ok')
  const { principal, tenant, call } = admission
  const access = { principal, tenant, call }
  const asked = async (commands = commandsNow()) => ({
    recovery: await commands.loadRecovery(access),
    recall: await commands.recall({ ...access, admission: opId('admit') }),
    dispatches: await commands.dispatches(access),
    query: await commands.query({ ...access, operation: opId('admit') }),
  })
  const damage = (value: Uint8Array) =>
    sqlite.seed('shared', 'UPDATE md_call SET state = ? WHERE call = ?', [value, call])
  return { sqlite, commandsNow, asked, damage }
}

describe('a call whose stored row does not read', () => {
  it.each([
    ['text that is no JSON', packText('not json')],
    ['JSON of another shape', packText('{"phase":"unheard-of"}')],
    ['packed bytes that do not unpack', new Uint8Array([1, 2, 3])],
  ])('answers every read of it as unreadable, for %s', async (_name, value) => {
    const w = await admitted()
    w.damage(value)
    for (const [command, answer] of Object.entries(await w.asked())) {
      if (!('failure' in answer)) throw new Error(`${command} answered`)
      expect(answer.failure, command).toMatchObject({ kind: 'invalid', field: 'stored-row' })
      expect(isUnreadable(answer.failure)).toBe(true)
    }
  })

  it('stays unavailable while the store cannot answer, and reads once it can', async () => {
    const w = await admitted()
    const down = await w.asked(
      w.commandsNow(async () => ({ kind: 'unavailable', reason: 'read_failed' }) as never),
    )
    for (const [command, answer] of Object.entries(down))
      expect(answer, command).toMatchObject({ failure: { kind: 'unavailable' } })
    for (const [command, answer] of Object.entries(await w.asked()))
      expect(answer, command).toHaveProperty('ok')
  })
})
