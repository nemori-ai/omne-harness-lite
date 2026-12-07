import { pageBundlesProtocol } from '@omne-harness/page-bundle-protocol'
import { createClient, type ReadRetry, type Transport } from '@omne-harness/sdk/core'
import { encodeInstant } from '@omne-harness/utc-instant'
import { PAGE_BUNDLES } from '../shared/page-bundle-path.ts'
import { partsOf, type Part } from './plugin-files.ts'

/** One version the server supplies, with its time written out. */
export type ListedBundle = Readonly<{
  version: string
  digest: string
  note: string
  publisher: string
  time: string
  commit: string
}>

export type PageBundleList =
  | Readonly<{ kind: 'listed'; versions: readonly ListedBundle[] }>
  | Readonly<{ kind: 'denied' | 'unavailable' }>

export type PageBundleFileAt = Readonly<{ version: string; path: string }>

export type PageBundleFile =
  | Readonly<{ kind: 'file'; bytes: number; parts: AsyncIterableIterator<Uint8Array> }>
  | Readonly<{ kind: 'not-found' | 'denied' | 'unavailable' }>

const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/u
const PATH = /^(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9._+\-/]+$/u
const PART_BYTES = 720_000

/** The version and path a request names under the bridge; none when it names no file of a page bundle. */
export function pageBundleFileAt(pathname: string): PageBundleFileAt | undefined {
  if (!pathname.startsWith(`${PAGE_BUNDLES}/`)) return
  const [version, ...rest] = pathname.slice(PAGE_BUNDLES.length + 1).split('/')
  const path = rest.join('/')
  if (version === undefined || !VERSION.test(version) || !PATH.test(path)) return
  return { version, path }
}

export async function listPageBundles(
  transport: Transport,
  readRetry: ReadRetry,
): Promise<PageBundleList> {
  const answer = await createClient(pageBundlesProtocol, transport, { readRetry }).list({})
  if (answer.outcome === 'denied') return { kind: 'denied' }
  if (answer.outcome !== 'succeeded') return { kind: 'unavailable' }
  const versions = answer.body.versions.map(each => ({ ...each, time: encodeInstant(each.time) }))
  return { kind: 'listed', versions }
}

/** Opens one file of a version the server supplies. Whether it is there is known from its first part. */
export async function openPageBundleFile(
  transport: Transport,
  at: PageBundleFileAt,
  readRetry: ReadRetry,
): Promise<PageBundleFile> {
  const client = createClient(pageBundlesProtocol, transport, { readRetry })
  const ask = (offset: number) =>
    client['read-file']({ version: at.version, path: at.path, offset, limit: PART_BYTES })
  const first = await ask(0)
  if (first.outcome === 'not-found' || first.outcome === 'denied') return { kind: first.outcome }
  if (first.outcome !== 'succeeded') return { kind: 'unavailable' }
  const more = async (offset: number): Promise<Part | undefined> => {
    const answer = await ask(offset)
    return answer.outcome === 'succeeded' ? answer.body : undefined
  }
  return { kind: 'file', bytes: first.body.bytes, parts: partsOf(first.body, more) }
}
