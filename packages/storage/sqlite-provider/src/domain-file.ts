import { join } from 'node:path'
import { canonicalFile } from './claims.ts'

/** Where the database of one transaction domain lives under a storage root. */
export function domainFileOf(storageRoot: string, domain: string): string {
  const name = Buffer.from(domain, 'utf8').toString('hex')
  return canonicalFile(join(storageRoot, 'domains', `${name}.sqlite`))
}
