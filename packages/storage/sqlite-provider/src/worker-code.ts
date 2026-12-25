import { fileURLToPath } from 'node:url'
import type { SqlMaterialCatalog, WorkerCode } from '@omne-harness/sql-contract'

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

/** The modules of a catalogue that one built file can hold, each by its digest. A module that is told something in its
 * address, and files with the same bytes, are left out: a digest does not say which of them is meant. */
export function workerModules(catalog: SqlMaterialCatalog): ReadonlyMap<string, string> {
  const found = new Map<string, Set<string>>()
  const add = (digest: string, moduleUrl: string): void => {
    found.set(digest, (found.get(digest) ?? new Set()).add(moduleUrl))
  }
  for (const item of catalog.participants) add(item.codeDigest, item.moduleUrl)
  for (const item of catalog.migrations) add(item.checksum, item.moduleUrl)
  for (const item of catalog.readHandlers) add(item.codeDigest, item.moduleUrl)
  const files = new Map<string, string>()
  for (const [digest, addresses] of found) {
    const [address, ...others] = [...addresses].map(moduleUrl => new URL(moduleUrl))
    if (address !== undefined && others.length === 0 && address.search === '')
      files.set(digest, fileURLToPath(address))
  }
  return files
}

/** The source a bundler turns into the one file of `workerCode`. A module runs only when a thread asks for it. Leave out
 * a module whose code reads `import.meta.url`: built in, it would find the address of the built file. */
export function workerEntrySource(files: ReadonlyMap<string, string>): string {
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
  const own = (name: string): string =>
    JSON.stringify(fileURLToPath(new URL(`./worker/${name}.${extension}`, import.meta.url)))
  const modules = [...files].map(
    ([digest, file]) => `  [${JSON.stringify(digest)}, () => import(${JSON.stringify(file)})],`,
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
