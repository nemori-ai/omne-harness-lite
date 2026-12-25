import { createHash } from 'node:crypto'
import type { BigIntStats } from 'node:fs'
import type { ContentVersion } from '@omne-harness/workspace-contract'

/** Two writes within one tick of a file system leave the same times, so a file is known by them only when it was at rest this long. */
const AT_REST_MS = 2_000
const REMEMBERED = 1_000

export function stampOf(stat: BigIntStats): string {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
}

export function versionDigest() {
  const hash = createHash('sha256')
  return {
    add: (bytes: Uint8Array): void => void hash.update(bytes),
    version: (): ContentVersion => `sha256:${hash.digest('hex')}`,
  }
}

export function versionOf(bytes: Uint8Array): ContentVersion {
  const digest = versionDigest()
  digest.add(bytes)
  return digest.version()
}

/** The versions of the files read last, so that a big file read in parts is not read whole for each. */
export function createKnownVersions(now: () => number) {
  const known = new Map<string, ContentVersion>()
  return {
    of(stat: BigIntStats): ContentVersion | undefined {
      const stamp = stampOf(stat)
      const version = known.get(stamp)
      if (version === undefined) return undefined
      known.delete(stamp)
      known.set(stamp, version)
      return version
    },
    /** `stat` was taken before the content was read, and is the same after it. */
    keep(stat: BigIntStats, version: ContentVersion): void {
      if (now() - Number(stat.ctimeMs) < AT_REST_MS) return
      known.set(stampOf(stat), version)
      const [oldest] = known.keys()
      if (known.size > REMEMBERED && oldest !== undefined) known.delete(oldest)
    },
  }
}

export type KnownVersions = ReturnType<typeof createKnownVersions>
