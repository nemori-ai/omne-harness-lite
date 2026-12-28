import type { PreferenceStore } from './theme.ts'

/** A text kept on this device for each tenant, under one prefix. What the text says is its owner's to read. */
export type TenantTexts = Readonly<{
  read(tenant: string): string | null
  write(tenant: string, text: string): void
}>

/** Reads answer nothing and writes do nothing where the device keeps no storage: the page goes on without. */
export function storedTenantTexts(store: () => PreferenceStore, prefix: string): TenantTexts {
  return {
    read(tenant) {
      try {
        return store().getItem(`${prefix}${tenant}`)
      } catch {
        return null
      }
    },
    write(tenant, text) {
      try {
        store().setItem(`${prefix}${tenant}`, text)
      } catch {}
    },
  }
}

/** The look a person chose is kept under this prefix, by tenant. */
export const LOOK_KEY = 'omne.look.'
export const FILE_VIEWS_KEY = 'omne.file-views'
export const COMPARED_VIEWS_KEY = 'omne.compared-file-views'

/** The places a person last let a session work in are kept under this prefix, by tenant. */
export const PLACES_KEY = 'omne.places.'

/** The Agent definition a person last picked for new sessions is kept under this prefix, by tenant. */
export const NEW_SESSION_AGENT_KEY = 'omne.new-session-agent.'

/** One text of this device, whoever is signed in. */
export function storedText(store: () => PreferenceStore, key: string) {
  const kept = storedTenantTexts(store, key)
  return { read: () => kept.read(''), write: (text: string) => kept.write('', text) }
}
