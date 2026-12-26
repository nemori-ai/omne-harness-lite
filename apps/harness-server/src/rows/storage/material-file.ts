import { createHash } from 'node:crypto'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { findPackageJSON } from 'node:module'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import type { SqlMaterialCatalog } from '@omne-harness/sql-contract'
import { officialPackages } from '../../official-declared.ts'

/** Where a module is, whatever directory the packages are installed in. A query value that names modules is kept as data. */
type Address = Readonly<{
  package: string
  path: string
  query?: readonly (readonly [name: string, value: string | Readonly<{ json: unknown }>])[]
}>
type Kept = Readonly<{ release: string; catalog: unknown }>

const BUILT_FILE = new URL('../../storage-materials.json', import.meta.url)
const RELEASE_FILE = new URL('../../../config/tool-release.json', import.meta.url)

function mapped(value: unknown, replace: (value: unknown) => unknown): unknown {
  const replaced = replace(value)
  if (replaced !== undefined) return replaced
  if (Array.isArray(value)) return value.map(item => mapped(item, replace))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, mapped(item, replace)]),
  )
}

const isHref = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith('file:')

function addressOf(href: string): Address {
  const url = new URL(href)
  const file = fileURLToPath(new URL(url.pathname, 'file:'))
  const manifest = findPackageJSON(pathToFileURL(file))
  if (manifest === undefined) throw new Error(`no package holds the storage material ${href}`)
  const query = [...url.searchParams].map(
    ([name, value]) =>
      [name, value.includes('file:') ? { json: portable(JSON.parse(value)) } : value] as const,
  )
  return {
    package: (JSON.parse(readFileSync(manifest, 'utf8')) as { name: string }).name,
    path: relative(dirname(manifest), file).split(sep).join('/'),
    ...(query.length === 0 ? {} : { query }),
  }
}

const portable = (value: unknown): unknown =>
  mapped(value, each => (isHref(each) ? addressOf(each) : undefined))

/** Where the manifest truly is: in a deployed release a package's own dependencies lie beside that place, not beside the link to it. */
function manifestFrom(name: string, base: string): string | undefined {
  try {
    const found = findPackageJSON(name, base)
    return found === undefined ? undefined : realpathSync(found)
  } catch {
    return undefined
  }
}

/** The manifest of a package this member depends on, or of one an official Plugin brings. */
function installedManifest(name: string): string {
  const plugins = officialPackages().flatMap(each => manifestFrom(each, import.meta.url) ?? [])
  for (const base of [import.meta.url, ...plugins]) {
    const found = manifestFrom(name, base)
    if (found !== undefined) return found
  }
  throw new Error(`the package ${name} is not installed`)
}

function hrefOf(address: Address): string {
  const manifest = installedManifest(address.package)
  const url = pathToFileURL(join(dirname(manifest), address.path))
  for (const [name, value] of address.query ?? [])
    url.searchParams.set(
      name,
      typeof value === 'string' ? value : JSON.stringify(placed(value.json)),
    )
  return url.href
}

const isAddress = (value: unknown): value is Address =>
  typeof value === 'object' && value !== null && 'package' in value && 'path' in value

const placed = (value: unknown): unknown =>
  mapped(value, each => (isAddress(each) ? hrefOf(each) : undefined))

const releaseNow = (): string =>
  createHash('sha256').update(readFileSync(RELEASE_FILE)).digest('hex')

export function readMaterialFile(file: URL): SqlMaterialCatalog {
  const kept = JSON.parse(readFileSync(file, 'utf8')) as Kept
  if (kept.release !== releaseNow())
    throw new Error('the storage materials are of another tool release: build harness-server again')
  return placed(kept.catalog) as SqlMaterialCatalog
}

const computed = async (): Promise<SqlMaterialCatalog> =>
  (await import('./production-catalog.ts')).productionStorageCatalog()

/** Fails unless the file, read where it now is, says what the running code computes. */
export async function checkMaterialFile(file: URL = BUILT_FILE): Promise<void> {
  if (!isDeepStrictEqual(readMaterialFile(file), await computed()))
    throw new Error('the storage materials of the build differ from what the code computes')
}

/** The last step of the build: the catalog of the built code as data, checked against that code. */
export async function writeMaterialFile(file: URL = BUILT_FILE): Promise<void> {
  const kept: Kept = { release: releaseNow(), catalog: portable(await computed()) }
  writeFileSync(file, `${JSON.stringify(kept)}\n`)
  await checkMaterialFile(file)
}

/** The catalog as the build wrote it, which loads no code of the domains; run from source there is no build, so it is computed. */
export const builtStorageCatalog = async (): Promise<SqlMaterialCatalog> =>
  import.meta.url.endsWith('.ts') ? computed() : readMaterialFile(BUILT_FILE)
