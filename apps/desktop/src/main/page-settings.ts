import { readFileSync } from 'node:fs'
import type { SuperviseConfig } from '@omne-harness/assembly'
import { parsePublisherKeys } from '@omne-harness/assembly-cordis'

/** The keys of the publisher the application ships beside its bundles, in `config/publisher-keys.json`: the one in use and the next. */
export function shippedKeys(path: string): Readonly<{ keys: readonly string[]; problem?: string }> {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return { keys: [], problem: `${path} cannot be read` }
  }
  const read = parsePublisherKeys(text)
  return read.ok ? { keys: read.keys } : { keys: [], problem: `${path}: ${read.reason}` }
}

export const PAGE_TRIAL: SuperviseConfig = { fallLimit: 3, backoffBaseMs: 250, backoffMaxMs: 2_000 }

export type PageSettings = Readonly<{
  publisherKeys: readonly string[]
  /** How long one load may take to render something. */
  mountMs: number
  /** How long a rendered page stays up before the version counts as settled. */
  stableMs: number
  /** How often the connected server is asked which page bundles it supplies. */
  checkEveryMs: number
  /** How long the system has had no input before a waiting version is switched to. */
  idleMs: number
}>

const RELEASE: Omit<PageSettings, 'publisherKeys'> = {
  mountMs: 15_000,
  stableMs: 10_000,
  checkEveryMs: 30 * 60_000,
  idleMs: 5 * 60_000,
}

/** The release profile reads nothing from the environment; the others take a key and shorter times for their runs. */
export function pageSettings(env: NodeJS.ProcessEnv, shipped: readonly string[]): PageSettings {
  if (OMNE_BUILD_PROFILE === 'release') return { publisherKeys: shipped, ...RELEASE }
  const ms = (name: string, otherwise: number): number => {
    const given = Number(env[name])
    return Number.isInteger(given) && given > 0 ? given : otherwise
  }
  const key = env['OMNE_PAGE_PUBLISHER_KEY']
  return {
    publisherKeys: key === undefined || key === '' ? shipped : [...shipped, key],
    mountMs: ms('OMNE_PAGE_MOUNT_MS', RELEASE.mountMs),
    stableMs: ms('OMNE_PAGE_STABLE_MS', RELEASE.stableMs),
    checkEveryMs: ms('OMNE_PAGE_CHECK_MS', RELEASE.checkEveryMs),
    idleMs: ms('OMNE_PAGE_IDLE_MS', RELEASE.idleMs),
  }
}
