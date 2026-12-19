import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { openLeaseBook, type LeaseRules } from '@omne-harness/sqlite-provider'
import { unitOwnerOf } from './roles.ts'
import { SYSTEM_UNIT_DOMAIN, TENANT_UNIT_DOMAIN } from './unit-gate.ts'
import { workersOf } from './workers.ts'

export const UNIT_OWNERS_FILE = 'unit-owners.sqlite'

/** The rules of the units of one state directory: whose each unit is stays written under the storage root,
 *  and only the workers this distribution runs keep what is theirs. */
export function unitLeases(
  options: Readonly<{ stateRoot: string; distribution: unknown }>,
): LeaseRules {
  const directory = join(options.stateRoot, 'storage')
  mkdirSync(directory, { recursive: true })
  const owners = new Set(
    Array.from({ length: workersOf(options.distribution) }, (_, slot) => unitOwnerOf(slot)),
  )
  return {
    book: openLeaseBook(join(directory, UNIT_OWNERS_FILE)),
    serves: owner => owners.has(owner),
    lock: domain =>
      domain.endsWith(`/${TENANT_UNIT_DOMAIN}`) || domain.endsWith(`/${SYSTEM_UNIT_DOMAIN}`),
  }
}
