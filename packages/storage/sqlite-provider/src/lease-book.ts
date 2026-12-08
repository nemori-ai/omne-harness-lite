import { DatabaseSync } from 'node:sqlite'
import type { KeptLease, LeaseBook } from './leases.ts'

export type LeaseBookDurability = Readonly<{
  journal: string
  synchronous: number
  fullfsync: number
}>

/** The owners of the domains, written in one small file of the storage service: a write returns once it is
 *  on the device, so a lease is never given on an owner a power loss could take back. */
export function openLeaseBook(
  path: string,
  platform: NodeJS.Platform = process.platform,
): Required<LeaseBook> & Readonly<{ close(): void; durability(): LeaseBookDurability }> {
  const db = new DatabaseSync(path)
  db.exec('pragma journal_mode = WAL')
  db.exec('pragma synchronous = FULL')
  if (platform === 'darwin') db.exec('pragma fullfsync = ON')
  db.exec(
    'create table if not exists lease (domain text primary key, epoch integer not null, owner text) without rowid',
  )
  db.exec(
    'create table if not exists lease_holder (domain text not null, owner text not null, primary key (domain, owner)) without rowid',
  )
  const put = db.prepare('insert or replace into lease (domain, epoch, owner) values (?, ?, ?)')
  const name = db.prepare('insert or ignore into lease_holder (domain, owner) values (?, ?)')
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
      if (kept.owner === null) return void put.run(domain, kept.epoch, kept.owner)
      db.exec('begin immediate')
      try {
        put.run(domain, kept.epoch, kept.owner)
        name.run(domain, kept.owner)
        db.exec('commit')
      } catch (error) {
        db.exec('rollback')
        throw error
      }
    },
    holders() {
      const held = new Map<string, string[]>()
      const rows = db.prepare('select domain, owner from lease_holder order by domain, owner')
      for (const row of rows.all()) {
        const domain = String(row['domain'])
        held.set(domain, [...(held.get(domain) ?? []), String(row['owner'])])
      }
      return held
    },
    close() {
      db.close()
    },
    durability() {
      const read = (pragma: string): unknown =>
        Object.values(db.prepare(`pragma ${pragma}`).get() ?? {})[0]
      return {
        journal: String(read('journal_mode')),
        synchronous: Number(read('synchronous')),
        fullfsync: Number(read('fullfsync')),
      }
    },
  }
}
