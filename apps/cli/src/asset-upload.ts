import { lstat, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AssetsProtocol } from '@omne-harness/assets-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { BodyOf } from '@omne-harness/sdk/core'
import type { CallResult } from './link.ts'

type Operations = AssetsProtocol['operations']
export type LocalFile = Readonly<{ path: string; file: string; bytes: number }>
export type Broken = Readonly<{ kind: 'broken'; reason: string }>
/** One call of assets/v1, with a message number of its own. */
export type AssetCall = <K extends keyof Operations & string>(
  operation: K,
  body: BodyOf<Operations[K]>,
) => Promise<CallResult>
export type Upload = Readonly<{
  call: AssetCall
  tenant: TenantId
  operation: string
  capability: Readonly<{ category: string; name: string }>
}>

/** Every regular file under the directory with its path in the package; anything else stops it all. */
export async function filesOf(root: string, prefix = ''): Promise<LocalFile[] | string> {
  const found: LocalFile[] = []
  const entries = await readdir(join(root, prefix), { withFileTypes: true })
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    const file = join(root, path)
    if (entry.isSymbolicLink()) return `${path} is a symbolic link`
    if (entry.isDirectory()) {
      const inner = await filesOf(root, path)
      if (typeof inner === 'string') return inner
      found.push(...inner)
    } else if (entry.isFile()) found.push({ path, file, bytes: (await lstat(file)).size })
    else return `${path} is not a regular file`
  }
  return found
}

export const readableFilesOf = (directory: string): Promise<LocalFile[] | string> =>
  filesOf(directory).catch(() => `cannot read ${directory}`)

async function send(
  { call, tenant, operation }: Upload,
  file: LocalFile,
  from: number,
  partBytes: number,
): Promise<CallResult | Broken | 'sent'> {
  const bytes = new Uint8Array(await readFile(file.file))
  let offset = from
  while (offset < bytes.length) {
    const part = bytes.subarray(offset, offset + partBytes)
    const result = await call('append-asset-upload', {
      tenant,
      upload: operation,
      path: file.path,
      offset,
      bytes: part,
    })
    if (result?.kind !== 'response' || result.outcome !== 'succeeded') return result
    const received = (result.body as { received: number }).received
    if (received <= offset) return { kind: 'broken', reason: `${file.path} did not advance` }
    offset = received
  }
  return 'sent'
}

/** Sends every file under the operation and commits nothing: what is there can be asked about, or committed. */
export async function stageFiles(
  upload: Upload,
  files: readonly LocalFile[],
): Promise<CallResult | Broken | 'staged'> {
  const { call, tenant, operation, capability } = upload
  const manifest = files.map(({ path, bytes }) => ({ path, bytes }))
  const begun = await call('begin-asset-upload', { tenant, operation, ...capability, manifest })
  if (begun?.kind !== 'response' || begun.outcome !== 'succeeded') return begun
  const { partBytes, received } = begun.body as {
    partBytes: number
    received: readonly { path: string; bytes: number }[]
  }
  for (const file of files) {
    const from = received.find(entry => entry.path === file.path)?.bytes ?? 0
    const stopped = await send(upload, file, from, partBytes)
    if (stopped !== 'sent') return stopped
  }
  return 'staged'
}
