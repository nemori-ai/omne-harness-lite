import { join } from 'node:path'
import { canonicalFile } from './claims.ts'

/** Where the database of one transaction domain lives under a storage root. */
export function domainFileOf(storageRoot: string, domain: string): string {
  return canonicalFile(join(storageRoot, 'domains', fileNameOf(domain)))
}

const fileNameOf = (domain: string): string =>
  `${Buffer.from(domain, 'utf8').toString('hex')}.sqlite`

/** The same for one provider, whose root stays where it is: the root is resolved once, not at every sync. */
export function domainFilesUnder(storageRoot: string): (domain: string) => string {
  let directory: string | undefined
  return domain => {
    directory ??= canonicalFile(join(storageRoot, 'domains'))
    return join(directory, fileNameOf(domain))
  }
}
