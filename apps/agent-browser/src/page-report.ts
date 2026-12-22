import { readPageEvent, type HostPageEvent } from '@omne-harness/browser-host-local/host-protocol'

/** The channel on which a frame asks whether its window is a popup a shown page opened: the page in it may close it. */
export const POPUP_CHANNEL = 'omne-popup'

/** The channel on which a tab's own preload reports what it held back. */
export const PAGE_CHANNEL = 'omne-page'

/** The channel on which a tab's preload asks, and then hears, whether its page is sealed off the pasteboard. */
export const SEAL_CHANNEL = 'omne-seal'

/** The channel on which a frame asks for, and then hears, the kept local-storage seed of its origin. */
export const STORAGE_SEED_CHANNEL = 'omne-storage-seed'

/** The channel on which a frame reports the local-storage snapshot of its origin. */
export const STORAGE_SNAPSHOT_CHANNEL = 'omne-storage-snapshot'

export type StorageSnapshot = Readonly<{ origin: string; items: Readonly<Record<string, string>> }>

export function readStorageSnapshot(value: unknown): StorageSnapshot | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const fields = value as Record<string, unknown>
  const { origin, items } = fields
  if (typeof origin !== 'string' || origin.length === 0 || origin.length > 2048) return undefined
  if (typeof items !== 'object' || items === null || Array.isArray(items)) return undefined
  const kept: Record<string, string> = {}
  let bytes = 0
  for (const [key, each] of Object.entries(items as Record<string, unknown>)) {
    if (typeof each !== 'string') return undefined
    bytes += key.length + each.length
    if (bytes > 65536) return undefined
    kept[key] = each
  }
  return { origin, items: kept }
}

const FROM_RENDERER: ReadonlySet<HostPageEvent['kind']> = new Set([
  'dialog-closed',
  'chooser-refused',
  'copy-refused',
])

/** A renderer's report, read as untrusted: only what a preload holds back can come from there. */
export function readRendererReport(value: unknown): HostPageEvent | undefined {
  const happened = readPageEvent(value)
  return happened !== undefined && FROM_RENDERER.has(happened.kind) ? happened : undefined
}
