import { DatabaseSync } from 'node:sqlite'
import type { KeptLease, LeaseBook } from './leases.ts'

/** The owners of the domains, written in one small file of the storage service: a write returns once it is
 *  on the device, so a lease is never given on an owner a power loss could take back. */
export function openLeaseBook(
  path: string,
  platform: NodeJS.Platform = process.platform,
): LeaseBook & Readonly<{ close(): void }> {
  const db = new DatabaseSync(path)
  db.exec('pragma journal_mode = WAL')
  db.exec('pragma synchronous = FULL')
  if (platform === 'darwin') db.exec('pragma fullfsync = ON')
  db.exec(
    'create table if not exists lease (domain text primary key, epoch integer not null, owner text) without rowid',
  )
  const put = db.prepare('insert or replace into lease (domain, epoch, owner) values (?, ?, ?)')
  return {
    read() {
      const kept = new Map<string, KeptLease>()
      for (const row of db.prepare('select domain, epoch, owner from lease').all())
        kept.set(String(row['domain']), {
          epoch: Number(row['epoch']),
          owner: typeof row['owner'] === 'string' ? row['owner'] : null,
        })
      return kept
    },
    write(domain, kept) {
      put.run(domain, kept.epoch, kept.owner)
    },
    close() {
      db.close()
    },
  }
}
