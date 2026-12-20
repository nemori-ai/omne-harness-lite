import { z } from 'zod'
import { defineSettings } from '@omne-harness/settings'
import type { DomainRef } from '@omne-harness/sql-contract'
import type { ReadPort } from '@omne-harness/sql-contract/worker'
import {
  assetSchema,
  domainSchema,
  holdingSchema,
  revisionSchema,
  summarySchema,
  versionSchema,
  type Holding,
  type Summary,
  type Version,
} from './schema.ts'
import { canonical, digest, equal, scopeRef, withinBudget } from './encoding.ts'

export const domainRecordSchema = z.strictObject({ domain: domainSchema, revision: revisionSchema })
export function readDomain(port: ReadPort) {
  const row = port.execute('SELECT record FROM al_domain WHERE id = 1 LIMIT 1', []).rows[0]
  return row ? decode(domainRecordSchema, row[0]) : null
}
const decodedBySchema = new WeakMap<object, Map<string, unknown>>()
const MAX_DECODED_PER_SCHEMA = 512

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  Object.freeze(value)
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) deepFreeze(value[index])
  } else {
    const keys = Object.keys(value)
    for (let index = 0; index < keys.length; index += 1)
      deepFreeze((value as Record<string, unknown>)[keys[index]!])
  }
  return value
}

function decodeImmutable<T>(schema: z.ZodType<T>, value: unknown): T {
  if (typeof value !== 'string') return decode(schema, value)
  let table = decodedBySchema.get(schema)
  if (table === undefined) {
    table = new Map()
    decodedBySchema.set(schema, table)
  }
  const hit = table.get(value)
  if (hit !== undefined) return hit as T
  const parsed = deepFreeze(decode(schema, value))
  if (table.size >= MAX_DECODED_PER_SCHEMA) {
    const oldest = table.keys().next().value
    if (oldest !== undefined) table.delete(oldest)
  }
  table.set(value, parsed)
  return parsed
}

export function decode<T>(schema: z.ZodType<T>, value: unknown): T {
  if (typeof value !== 'string' || Buffer.byteLength(value) > 1024 * 1024)
    throw new TypeError('Invalid assets record')
  const raw: unknown = JSON.parse(value)
  if (!withinBudget(raw)) throw new TypeError('Assets record exceeds budget')
  return schema.parse(raw)
}
export function foreign(current: ReturnType<typeof readDomain>, domain: DomainRef): boolean {
  return scopeRef(domain) === null || (current !== null && !equal(current.domain, domain))
}
export function belongs(port: ReadPort, domain: DomainRef): boolean {
  const record = readDomain(port)
  return record !== null && equal(record.domain, domain) && scopeRef(domain) !== null
}
export function assetKey(domain: DomainRef, assetRef: string): string {
  return canonical([domain, assetRef])
}
export function readAsset(port: ReadPort, domain: DomainRef, assetRef: string) {
  const row = port.execute('SELECT record FROM al_assets WHERE asset_key = ? LIMIT 1', [
    assetKey(domain, assetRef),
  ]).rows[0]
  if (!row) return null
  const asset = decode(assetSchema, row[0])
  if (!equal(asset.domain, domain) || asset.assetRef !== assetRef)
    throw new TypeError('Misbound asset record')
  return asset
}
export function readVersion(
  port: ReadPort,
  domain: DomainRef,
  assetRef: string,
  version: string,
): Version | null {
  const row = port.execute('SELECT record FROM al_versions WHERE version_key = ? LIMIT 1', [
    canonical([domain, assetRef, version]),
  ]).rows[0]
  if (!row) return null
  const result = decodeImmutable(versionSchema, row[0])
  if (!equal(result.domain, domain) || result.assetRef !== assetRef || result.version !== version)
    throw new TypeError('Misbound version record')
  validateDeclaration(result)
  return result
}
const summaryRecordSchema = z.strictObject({
  domain: domainSchema,
  assetRef: z.string(),
  version: z.string(),
  summary: summarySchema,
})
/** The asset summary stored with a version, or `null` when its category gave none. */
export function readSummary(
  port: ReadPort,
  domain: DomainRef,
  assetRef: string,
  version: string,
): Summary | null {
  const row = port.execute('SELECT record FROM al_summaries WHERE version_key = ? LIMIT 1', [
    canonical([domain, assetRef, version]),
  ]).rows[0]
  if (!row) return null
  const record = decodeImmutable(summaryRecordSchema, row[0])
  if (!equal(record.domain, domain) || record.assetRef !== assetRef || record.version !== version)
    throw new TypeError('Misbound summary record')
  return record.summary
}
const validatedDeclarations = new WeakSet<object>()
export function validateDeclaration(version: Pick<Version, 'declaration'>) {
  if (version.declaration.kind === 'none' || validatedDeclarations.has(version.declaration)) return
  const { definition, definitionRef } = version.declaration
  if (
    defineSettings(definition).kind !== 'defined' ||
    definitionRef.digest !== digest(definition) ||
    definitionRef.providerId !== definition.providerId ||
    definitionRef.definitionId !== definition.definitionId ||
    definitionRef.version !== definition.version
  )
    throw new TypeError('Invalid asset declaration')
  validatedDeclarations.add(version.declaration)
}
export function readHolding(port: ReadPort, domain: DomainRef, holdingRef: string): Holding | null {
  const row = port.execute(
    'SELECT record FROM al_holdings WHERE scope_key = ? AND holding_ref = ? LIMIT 1',
    [canonical(domain), holdingRef],
  ).rows[0]
  if (!row) return null
  const holding = boundHolding(row[0], domain)
  if (holding.holdingRef !== holdingRef) throw new TypeError('Misbound holding record')
  return holding
}
export function boundHolding(record: unknown, domain: DomainRef): Holding {
  const holding = decode(holdingSchema, record)
  if (!equal(holding.domain, domain) || holding.scopeRef !== scopeRef(domain))
    throw new TypeError('Misbound holding record')
  return holding
}
export function selectedVersion(port: ReadPort, holding: Holding) {
  const asset = readAsset(port, holding.domain, holding.assetRef)
  if (!asset || asset.category !== holding.category || asset.name !== holding.name) return null
  const version = readVersion(
    port,
    holding.domain,
    holding.assetRef,
    holding.selection.kind === 'pinned' ? holding.selection.version : asset.latestVersion,
  )
  if (!version || version.category !== holding.category || version.name !== holding.name)
    return null
  return {
    version,
    ownerRevision: Math.max(
      holding.ownerRevision,
      holding.selection.kind === 'follow' ? asset.ownerRevision : version.ownerRevision,
    ),
  }
}
