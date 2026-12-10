import {
  closeSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  writeSync,
} from 'node:fs'
import { dirname } from 'node:path'
import { accountCodec, organizationCodec, tenantCodec } from '@omne-harness/legal-identity'
import type { TenantDomain } from '@omne-harness/sql-contract'
import { z } from 'zod'
import { DOMAIN_RULE } from './config.ts'

export const DIRECTORY_FILE_FORMAT = 'tenant-domain-directory/1'

const fileSchema = z.strictObject({
  format: z.literal(DIRECTORY_FILE_FORMAT),
  domainRule: z.string(),
  tenants: z.array(z.string()),
})

export function deriveTransactionDomain(tenantText: string): string {
  const parsed = tenantCodec.parse(tenantText)
  if (!parsed.ok) throw new TypeError('not a tenant that legal-identity minted')
  const organization = organizationCodec.encode(parsed.value.organization)
  const account = accountCodec.encode(parsed.value.account)
  if (!organization.ok || !account.ok)
    throw new TypeError('not a tenant that legal-identity minted')
  return `tenant/${organization.value}/${account.value}`
}

export function entryOf(tenantText: string): TenantDomain {
  return {
    tenant: tenantText,
    domain: {
      scope: { kind: 'tenant', tenant: tenantText },
      transactionDomain: deriveTransactionDomain(tenantText),
    },
  }
}

export function readDirectoryFile(file: string): string[] {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    throw new Error('tenant domain directory file could not be read')
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('tenant domain directory file is corrupt: not JSON')
  }
  const parsed = fileSchema.safeParse(json)
  if (!parsed.success) throw new Error('tenant domain directory file is corrupt: invalid shape')
  if (parsed.data.domainRule !== DOMAIN_RULE)
    throw new Error('tenant domain directory file was written under a different rule')
  for (const tenant of parsed.data.tenants) {
    try {
      deriveTransactionDomain(tenant)
    } catch {
      throw new Error('tenant domain directory file is corrupt: an entry is not a tenant text')
    }
  }
  return parsed.data.tenants
}

export function fsyncDirectory(directory: string): void {
  if (process.platform === 'win32') return
  const fd = openSync(directory, 'r')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

function writeDirectoryFile(file: string, tenants: readonly string[]): void {
  if (!statSync(file).isFile()) throw new Error('tenant domain directory file is missing')
  const content = JSON.stringify(
    { format: DIRECTORY_FILE_FORMAT, domainRule: DOMAIN_RULE, tenants },
    null,
    2,
  )
  const temporary = `${file}.${String(process.pid)}.tmp`
  const fd = openSync(temporary, 'w')
  try {
    writeSync(fd, `${content}\n`)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(temporary, file)
  fsyncDirectory(dirname(file))
}

export type DirectoryListing =
  | Readonly<{ kind: 'listed'; tenants: readonly string[] }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** Where the list of registered tenants is kept. A tenant is added once and never removed. */
export type DirectoryStore = Readonly<{
  list(): Promise<DirectoryListing>
  add(tenantText: string): Promise<DirectoryListing>
}>

const notWritten: DirectoryListing = {
  kind: 'unavailable',
  diagnostic: 'the tenant domain directory could not be written',
}

/** The one writer of the directory file of a deployment. */
export function keepTenantDirectory(file: string): DirectoryStore {
  const tenants = readDirectoryFile(file)
  const listed = (): DirectoryListing => ({ kind: 'listed', tenants: [...tenants] })
  return {
    list: () => Promise.resolve(listed()),
    add: tenantText => {
      if (tenants.includes(tenantText)) return Promise.resolve(listed())
      try {
        deriveTransactionDomain(tenantText)
        writeDirectoryFile(file, [...tenants, tenantText])
      } catch {
        return Promise.resolve(notWritten)
      }
      tenants.push(tenantText)
      return Promise.resolve(listed())
    },
  }
}

export const TENANT_DIRECTORY_TOPIC = 'tenant-directory'

const askingSchema = z.union([
  z.strictObject({ do: z.literal('list') }),
  z.strictObject({ do: z.literal('add'), tenant: z.string() }),
])

const listingSchema = z.union([
  z.strictObject({ kind: z.literal('listed'), tenants: z.array(z.string()) }),
  z.strictObject({ kind: z.literal('unavailable'), diagnostic: z.string() }),
])

/** What the storage service's process answers its workers from the keeper it holds. */
export function answerDirectoryAsks(keeper: DirectoryStore): (asking: unknown) => Promise<unknown> {
  return asking => {
    const parsed = askingSchema.parse(asking)
    return parsed.do === 'list' ? keeper.list() : keeper.add(parsed.tenant)
  }
}

type Asked =
  | Readonly<{ kind: 'answered'; answer: unknown }>
  | Readonly<{ kind: 'failed' | 'unknown'; diagnostic: string }>

/** A worker's way to the keeper: every listing and every addition is asked of the storage service. */
export function keptByService(
  ask: (topic: string, asking: unknown) => Promise<Asked>,
): DirectoryStore {
  const asked = async (asking: unknown): Promise<DirectoryListing> => {
    const answer = await ask(TENANT_DIRECTORY_TOPIC, asking)
    if (answer.kind !== 'answered')
      return { kind: 'unavailable', diagnostic: `tenant directory: ${answer.diagnostic}` }
    const listing = listingSchema.safeParse(answer.answer)
    return listing.success
      ? listing.data
      : { kind: 'unavailable', diagnostic: 'tenant directory: the answer is not a listing' }
  }
  return { list: () => asked({ do: 'list' }), add: tenant => asked({ do: 'add', tenant }) }
}
