import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { PortFetch } from '@electron-webhost/port-fetch'
import { PAGE_BUNDLES, pageBundleFilePath } from '../shared/page-bundle-path.ts'
import { APP_ORIGIN, toInternalUrl } from './app-url.ts'
import type { CookieJar } from './cookie-jar.ts'
import type { Offered } from './page-update-machine.ts'

const MANIFEST = 'manifest.json'
const SIGNATURE = 'manifest.sig'
const PATH = /^(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9._+\-/]+$/u

export type PageFeed = Readonly<{
  /** The versions the connected server supplies, oldest first; undefined when it cannot be asked now. */
  list(signal?: AbortSignal): Promise<readonly Offered[] | undefined>
  /** Writes every file of a version into a directory: its manifest, the files it names, its signature. Throws when one cannot be had. */
  download(offered: Offered, into: string, signal: AbortSignal): Promise<void>
}>

type Options = Readonly<{ upstream: PortFetch; cookies: Pick<CookieJar, 'cookieHeader'> }>

const isText = (value: unknown): value is string => typeof value === 'string'

function offeredOf(value: unknown): Offered | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const { version, digest, note, publisher, time, commit } = value as Record<string, unknown>
  const all = [version, digest, note, publisher, time, commit]
  return all.every(isText)
    ? ({ version, digest, note, publisher, time, commit } as Offered)
    : undefined
}

/** The connected server's page bundles, asked through the forwarding layer with the login of the app's cookie jar. */
export function pageFeed({ upstream, cookies }: Options): PageFeed {
  async function get(path: string, signal?: AbortSignal): Promise<Response> {
    const url = toInternalUrl(`${APP_ORIGIN}${path}`)
    if (url === null) throw new Error(`no internal address for ${path}`)
    const cookie = await cookies.cookieHeader(path)
    const headers = new Headers(cookie === undefined ? {} : { cookie })
    return upstream(new Request(url, { headers, ...(signal && { signal }) }))
  }
  async function bytesOf(offered: Offered, path: string, signal: AbortSignal): Promise<Buffer> {
    const answer = await get(pageBundleFilePath(offered.version, path), signal)
    if (answer.status !== 200) throw new Error(`${path} of ${offered.version}: ${answer.status}`)
    return Buffer.from(await answer.arrayBuffer())
  }
  return {
    async list(signal) {
      try {
        const answer = await get(PAGE_BUNDLES, signal)
        if (answer.status !== 200) return undefined
        const { versions } = (await answer.json()) as { versions?: unknown }
        if (!Array.isArray(versions)) return undefined
        const offered = versions.map(offeredOf)
        return offered.every(each => each !== undefined) ? offered : undefined
      } catch {
        return undefined
      }
    },
    async download(offered, into, signal) {
      const manifest = await bytesOf(offered, MANIFEST, signal)
      const { files } = JSON.parse(manifest.toString('utf8')) as { files?: Record<string, unknown> }
      const paths = Object.keys(files ?? {})
      const outside = paths.find(path => !PATH.test(path))
      if (outside !== undefined)
        throw new Error(`the manifest names a path outside the version: ${outside}`)
      await mkdir(into, { recursive: true })
      const write = async (path: string, bytes: Buffer) => {
        await mkdir(dirname(join(into, path)), { recursive: true })
        await writeFile(join(into, path), bytes)
      }
      await write(MANIFEST, manifest)
      for (const path of [...paths, SIGNATURE])
        await write(path, await bytesOf(offered, path, signal))
    },
  }
}
