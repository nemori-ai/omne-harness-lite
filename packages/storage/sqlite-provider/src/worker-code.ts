import { fileURLToPath } from 'node:url'
import type { SqlMaterialCatalog, WorkerCode } from '@omne-harness/sql-contract'
import { prebuiltKey } from './worker/prebuilt.ts'

export type ThreadRole = 'writer' | 'reader'

/** Where a thread of this role starts, and what it is told on its command line. */
export function threadEntry(
  role: ThreadRole,
  workerCode: WorkerCode | undefined,
): Readonly<{ url: URL; argv: readonly string[] }> {
  if (workerCode !== undefined) return { url: new URL(workerCode.moduleUrl), argv: [role] }
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
  return { url: new URL(`./worker/${role}.${extension}`, import.meta.url), argv: [] }
}

const tellsAddresses = (address: URL): boolean =>
  [...address.searchParams.values()].some(value => value.includes('file:'))

/** The modules of a catalogue that one built file can hold, by key. Left out: files a key cannot tell apart, being the
 * same bytes, and a module told where other files are, which is elsewhere in every installation. */
export function workerModules(catalog: SqlMaterialCatalog): ReadonlyMap<string, string> {
  const found = new Map<string, Set<string>>()
  const add = (digest: string, moduleUrl: string): void => {
    const key = prebuiltKey(digest, new URL(moduleUrl))
    found.set(key, (found.get(key) ?? new Set()).add(moduleUrl))
  }
  for (const item of catalog.participants) add(item.codeDigest, item.moduleUrl)
  for (const item of catalog.migrations) add(item.checksum, item.moduleUrl)
  for (const item of catalog.readHandlers) add(item.codeDigest, item.moduleUrl)
  const files = new Map<string, string>()
  for (const [key, addresses] of found) {
    const [address, ...others] = [...addresses].map(moduleUrl => new URL(moduleUrl))
    if (address !== undefined && others.length === 0 && !tellsAddresses(address))
      files.set(key, `${fileURLToPath(address)}${address.search}`)
  }
  return files
}

/** The source a bundler turns into the one file of `workerCode`; a module runs only when a thread asks for it. To code
 * that reads `import.meta.url` the bundler gives the address imported here, query and all, or it leaves the module out. */
export function workerEntrySource(files: ReadonlyMap<string, string>): string {
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
  const own = (name: string): string =>
    JSON.stringify(fileURLToPath(new URL(`./worker/${name}.${extension}`, import.meta.url)))
  const modules = [...files].map(
    ([key, file]) => `  [${JSON.stringify(key)}, () => import(${JSON.stringify(file)})],`,
  )
  return [
    `import { keepPrebuilt } from ${own('prebuilt')}`,
    'keepPrebuilt(new Map([',
    ...modules,
    ']))',
    `if (process.argv[2] === 'reader') await import(${own('reader')})`,
    `else await import(${own('writer')})`,
    '',
  ].join('\n')
}
