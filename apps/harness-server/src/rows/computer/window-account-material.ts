import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { SqlMaterialCatalog } from '@omne-harness/sql-contract'
import { z } from 'zod'

export const WINDOW_ACCOUNT = {
  participant: 'harness.computer-windows',
  protocol: 'harness-computer-windows/1',
}
export const WINDOW_ACCOUNT_MIGRATION = {
  owner: WINDOW_ACCOUNT.participant,
  id: 'computer-windows-1',
}
export const TERM_TABLE = 'computer_term'
export const WINDOW_TABLE = 'computer_windows'
export const LOCK_TABLE = 'computer_locks'
export const WAY_TABLE = 'computer_ways'
export const COMPUTER_DOMAIN = {
  scope: { kind: 'system' as const },
  transactionDomain: 'system.computer',
}
/** More rows than this are a failure: a window left out of an answer would be anybody's. */
export const MOST_WINDOWS = 5000

/** Each holder of the desktop takes a term of its own, and what one of an earlier term still writes is not kept. */
export const windowAccountFactSchema = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('take') }),
  z.strictObject({
    do: z.literal('keep'),
    term: z.int().min(1),
    window: z.string().min(1),
    owner: z.string().min(1).nullable(),
  }),
  /** `owed`: the scopes still to be told of it; null: the lock is off. */
  z.strictObject({
    do: z.literal('lock'),
    term: z.int().min(1),
    lock: z.string().min(1),
    owed: z.array(z.string().min(1)).nullable(),
  }),
  z.strictObject({
    do: z.literal('way'),
    term: z.int().min(1),
    way: z.string().min(1),
    touched: z.string(),
  }),
])
export const takenSchema = z.strictObject({
  term: z.int().min(1),
  windows: z.array(z.tuple([z.string(), z.string()])),
  locks: z.array(z.tuple([z.string(), z.array(z.string())])),
  ways: z.array(z.string()),
})
export const keptSchema = z.strictObject({ kept: z.boolean() })

function file(name: string) {
  const url = new URL(`./${name}.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url)
  const digest = createHash('sha256').update(readFileSync(url)).digest('hex')
  return { moduleUrl: url.href, digest }
}

/** The account of the windows, for the production storage catalog. */
export function computerStorageMaterials(): Pick<
  SqlMaterialCatalog,
  'participants' | 'migrations' | 'readHandlers'
> {
  const participant = file('window-account-participant')
  const migration = file('window-account-migration')
  return {
    participants: [
      {
        ...WINDOW_ACCOUNT,
        moduleUrl: participant.moduleUrl,
        codeDigest: participant.digest,
        ownedTables: [TERM_TABLE, WINDOW_TABLE, LOCK_TABLE, WAY_TABLE],
        readTables: [],
        requiresFacts: [],
        providesFacts: [],
        allowedFunctions: [],
        grouping: 'singleton',
      },
    ],
    migrations: [
      {
        ...WINDOW_ACCOUNT_MIGRATION,
        moduleUrl: migration.moduleUrl,
        checksum: migration.digest,
        requires: [],
      },
    ],
    readHandlers: [],
  }
}
