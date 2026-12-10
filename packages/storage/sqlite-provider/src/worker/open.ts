import type { DatabaseSync } from 'node:sqlite'
import { isOwnerDomain, type StorageScope } from '@omne-harness/sql-contract'

export const MIN_SQLITE_VERSION = '3.51.3'

function parts(version: string): number[] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version)
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function isSupportedSqliteVersion(version: string): boolean {
  const have = parts(version)
  const floor = parts(MIN_SQLITE_VERSION) as number[]
  if (have === null) return false
  for (let index = 0; index < 3; index += 1) {
    const a = have[index] as number
    const b = floor[index] as number
    if (a !== b) return a > b
  }
  return true
}

export type PragmaJudgement =
  | Readonly<{ kind: 'ok' }>
  | Readonly<{ kind: 'mismatch'; diagnostic: string }>

function read(db: DatabaseSync, name: string): unknown {
  const row = db.prepare(`pragma ${name}`).get() as Record<string, unknown> | undefined
  return row?.[name]
}

export function applyPragmas(
  db: DatabaseSync,
  config: Readonly<{ walAutocheckpointPages: number; journalSizeLimitBytes: number }>,
): PragmaJudgement {
  const expected: readonly [string, string | number, unknown][] = [
    ['journal_mode', 'WAL', 'wal'],
    ['synchronous', 'FULL', 2],
    ['foreign_keys', 'ON', 1],
    ['wal_autocheckpoint', config.walAutocheckpointPages, config.walAutocheckpointPages],
    ['journal_size_limit', config.journalSizeLimitBytes, config.journalSizeLimitBytes],
  ]
  for (const [name, value, want] of expected) {
    db.exec(`pragma ${name} = ${String(value)}`)
    const got = read(db, name)
    if (got !== want) return { kind: 'mismatch', diagnostic: `pragma_${name}_mismatch` }
  }
  // FULL without fullfsync waits for the drive, not the device cache; only macOS separates the two.
  if (process.platform === 'darwin') {
    db.exec('pragma fullfsync = ON')
    if (read(db, 'fullfsync') !== 1)
      return { kind: 'mismatch', diagnostic: 'pragma_fullfsync_mismatch' }
  }
  return { kind: 'ok' }
}

/** Shared domains keep every commit on disk; a domain that belongs to one owner syncs when asked. */
export function applySyncMode(
  db: DatabaseSync,
  scope: StorageScope,
  domain: string,
): PragmaJudgement {
  if (scope.kind === 'system' || !isOwnerDomain(domain)) return { kind: 'ok' }
  db.exec('pragma synchronous = NORMAL')
  return read(db, 'synchronous') === 1
    ? { kind: 'ok' }
    : { kind: 'mismatch', diagnostic: 'pragma_synchronous_mismatch' }
}

/** What this build promises each class of domain, for the startup report to name. */
export function durabilityLevels(platform: NodeJS.Platform = process.platform): Readonly<{
  shared: 'FULL' | 'FULL+fullfsync'
  owner: 'NORMAL+datasync'
}> {
  return { shared: platform === 'darwin' ? 'FULL+fullfsync' : 'FULL', owner: 'NORMAL+datasync' }
}
