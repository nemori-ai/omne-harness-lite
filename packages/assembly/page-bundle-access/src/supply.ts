import { createHash } from 'node:crypto'
import { open, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MANIFEST_FILE, SIGNATURE_FILE, verifyVersion } from '@omne-harness/assembly-cordis'
import { compareInstants, parseInstant, type Instant } from '@omne-harness/utc-instant'
import type { PageBundleAccessInput } from './ports.ts'

const RELEASE_FILE = 'release.json'
const NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/u

/** One version the server supplies: the facts `list` gives, and the digest of every file a client may read. */
export type SuppliedVersion = Readonly<{
  version: string
  digest: string
  note: string
  publisher: string
  time: Instant
  commit: string
  directory: string
  files: ReadonlyMap<string, string>
}>

export type Supplied =
  | Readonly<{ kind: 'read'; versions: readonly SuppliedVersion[] }>
  | Readonly<{ kind: 'unreadable' }>

export type FilePart = Readonly<{ part: Uint8Array; next: number | null; bytes: number }>

type Judged =
  | Readonly<{ kind: 'supplied'; version: SuppliedVersion }>
  | Readonly<{ kind: 'refused' }>

const sha256 = (bytes: Uint8Array | string): string =>
  createHash('sha256').update(bytes).digest('hex')

const missing = (error: unknown): boolean => (error as { code?: unknown }).code === 'ENOENT'

function releaseOf(
  text: string,
): Omit<SuppliedVersion, 'version' | 'digest' | 'directory' | 'files'> | undefined {
  try {
    const { note, publisher, time, commit } = JSON.parse(text) as Record<string, unknown>
    const at = typeof time === 'string' ? parseInstant(time) : undefined
    const texts = [note, publisher, commit].every(each => typeof each === 'string')
    if (!texts || at === undefined || !at.ok) return undefined
    return {
      note: note as string,
      publisher: publisher as string,
      time: at.value,
      commit: commit as string,
    }
  } catch {
    return undefined
  }
}

/** The page bundles the server supplies now. What was judged is kept by the bytes of its manifest and signature: a version is judged again only when they change. */
export function createSupply(input: PageBundleAccessInput) {
  const judged = new Map<string, Readonly<{ seal: string; verdict: Judged }>>()

  async function judge(version: string, directory: string): Promise<Judged> {
    const [manifest, signature] = await Promise.all(
      [MANIFEST_FILE, SIGNATURE_FILE].map(file =>
        readFile(join(directory, file)).catch(() => undefined),
      ),
    )
    const seal = `${manifest === undefined ? '-' : sha256(manifest)} ${signature === undefined ? '-' : sha256(signature)}`
    const kept = judged.get(directory)
    if (kept?.seal === seal) return kept.verdict
    const verdict = await judgeAnew(version, directory, manifest, signature)
    judged.set(directory, { seal, verdict })
    return verdict
  }

  async function judgeAnew(
    version: string,
    directory: string,
    manifest: Buffer | undefined,
    signature: Buffer | undefined,
  ): Promise<Judged> {
    const refuse = (why: string): Judged => {
      input.warn(`page bundle ${version} in ${directory} is not supplied: ${why}`)
      return { kind: 'refused' }
    }
    const verified = await verifyVersion(directory, {
      publisherKeys: input.publisherKeys(),
      named: [],
    })
    if (verified.kind === 'refused') return refuse(`${verified.reason}: ${verified.detail}`)
    const listed = (JSON.parse(String(manifest)) as { files: Record<string, string> }).files
    const releaseDigest = listed[RELEASE_FILE]
    const releaseText = await readFile(join(directory, RELEASE_FILE), 'utf8').catch(() => undefined)
    if (
      releaseDigest === undefined ||
      releaseText === undefined ||
      sha256(releaseText) !== releaseDigest
    )
      return refuse(`${RELEASE_FILE} is not in its manifest`)
    const release = releaseOf(releaseText)
    if (release === undefined)
      return refuse(
        `${RELEASE_FILE} does not give note, publisher, time and commit as text with time an instant`,
      )
    const digest = sha256(manifest as Buffer)
    const files = new Map([
      ...Object.entries(listed),
      [MANIFEST_FILE, digest],
      [SIGNATURE_FILE, sha256(signature as Buffer)],
    ])
    return { kind: 'supplied', version: { version, digest, ...release, directory, files } }
  }

  async function versionsIn(
    directory: string,
    shipped: boolean,
  ): Promise<SuppliedVersion[] | undefined> {
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch (error) {
      return shipped && missing(error) ? [] : undefined
    }
    const found: SuppliedVersion[] = []
    for (const entry of entries
      .filter(each => each.isDirectory())
      .toSorted((a, b) => (a.name < b.name ? -1 : 1))) {
      if (!NAME.test(entry.name)) {
        input.warn(
          `page bundle ${entry.name} in ${directory} is not supplied: it is no version name`,
        )
        continue
      }
      const verdict = await judge(entry.name, join(directory, entry.name))
      if (verdict.kind === 'supplied') found.push(verdict.version)
    }
    return found
  }

  /** One version per name: the same name with two different manifests is neither. */
  function once(versions: readonly SuppliedVersion[]): SuppliedVersion[] {
    const byName = new Map<string, SuppliedVersion[]>()
    for (const each of versions)
      byName.set(each.version, [...(byName.get(each.version) ?? []), each])
    const kept: SuppliedVersion[] = []
    for (const [name, same] of byName) {
      if (same.every(each => each.digest === same[0]!.digest)) kept.push(same[0]!)
      else
        input.warn(
          `page bundle ${name} is not supplied: ${same.map(each => each.directory).join(' and ')} hold different versions of that name`,
        )
    }
    return kept.toSorted(
      (a, b) => compareInstants(a.time, b.time) || (a.version < b.version ? -1 : 1),
    )
  }

  return {
    async list(): Promise<Supplied> {
      const { shipped, named } = input.sources()
      const all: SuppliedVersion[] = []
      const places = [
        { directory: shipped, isShipped: true },
        ...named.map(directory => ({ directory, isShipped: false })),
      ]
      for (const { directory, isShipped } of places) {
        const found = await versionsIn(directory, isShipped)
        if (found === undefined) return { kind: 'unreadable' }
        all.push(...found)
      }
      return { kind: 'read', versions: once(all) }
    },
    /** A part of a file of a supplied version; the path is one the version's manifest names. */
    async part(
      version: SuppliedVersion,
      path: string,
      offset: number,
      limit: number,
    ): Promise<FilePart> {
      const file = await open(join(version.directory, ...path.split('/')), 'r')
      try {
        const { size } = await file.stat()
        const length = Math.max(0, Math.min(limit, size - offset))
        const part = new Uint8Array(length)
        const { bytesRead } =
          length === 0 ? { bytesRead: 0 } : await file.read(part, 0, length, offset)
        const end = offset + bytesRead
        return { part: part.subarray(0, bytesRead), next: end < size ? end : null, bytes: size }
      } finally {
        await file.close()
      }
    },
  }
}

export type Supply = ReturnType<typeof createSupply>
