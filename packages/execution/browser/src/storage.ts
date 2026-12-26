import type { BrowserStorage } from './backend.ts'

/** A stable key for one origin's snapshot: the entries sorted by name. */
export function storageKeyOf(items: BrowserStorage): string {
  return JSON.stringify(Object.entries(items).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

/** The seed fills only keys the page has not written; keys the page already has stay as they are. */
export function fillMissing(existing: BrowserStorage, seed: BrowserStorage): BrowserStorage {
  return { ...seed, ...existing }
}
