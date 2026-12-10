import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'

type Place = Readonly<{ root: string; domain: Readonly<{ transactionDomain: string }> }>

/** Rows of the governance domain as they are on disk, read beside the storage. */
export function query(w: Place | { activation: Place }, sql: string): Record<string, unknown>[] {
  const { root, domain } = 'activation' in w ? w.activation : w
  const name = Buffer.from(domain.transactionDomain).toString('hex')
  const db = new DatabaseSync(join(root, 'domains', `${name}.sqlite`), {
    readOnly: true,
    timeout: 5000,
  })
  try {
    return db.prepare(sql).all() as Record<string, unknown>[]
  } finally {
    db.close()
  }
}
