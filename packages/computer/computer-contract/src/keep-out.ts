import type { AppKey } from './apps.ts'

export type ListedWhat = Readonly<{ app: AppKey }> | Readonly<{ opens: 'web-addresses' }>

const WEB = 'opens:web-addresses'
export const listedKey = (what: ListedWhat): string => ('app' in what ? what.app : WEB)

/** One change of a tenant to that list. It keeps changes and not the whole list, so that what the assembly adds later
 * still reaches a tenant that has changed it. `name` is what the person saw when they made the change. */
export type ListChange = Readonly<{ change: 'keep-out' | 'let-in'; key: string; name: string }>

export const LIST_CHANGE_LIMIT = 256
/** Marks the setting among others whose value is a list, for whoever draws it. */
export const LIST_CHANGES_TITLE = 'computer.list-changes'
export const listChangesSchema = {
  title: LIST_CHANGES_TITLE,
  type: 'array',
  maxItems: LIST_CHANGE_LIMIT,
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['change', 'key', 'name'],
    properties: {
      change: { type: 'string', enum: ['keep-out', 'let-in'] },
      key: { type: 'string', minLength: 1, maxLength: 1024 },
      name: { type: 'string', minLength: 1, maxLength: 256 },
    },
  },
} as const

const isChange = (value: unknown): value is ListChange => {
  if (typeof value !== 'object' || value === null) return false
  const { change, key, name } = value as Record<string, unknown>
  return (
    (change === 'keep-out' || change === 'let-in') &&
    typeof key === 'string' &&
    typeof name === 'string'
  )
}

/** The changes a stored value holds; undefined when it is none of this kind, which is never taken for no change. */
export const readListChanges = (value: unknown): readonly ListChange[] | undefined =>
  Array.isArray(value) && value.every(isChange) ? value : undefined

/** What a lasting answer of the person covers: an application, or for one that opens web addresses one website in it. */
export type ReleaseTarget = Readonly<{ app: AppKey; site: string | null }>
export type Denied = ReleaseTarget

/** As it is stored, and shown where the person takes it back. The key of an application may have blanks, a website none. */
export const releaseKeyOf = ({ app, site }: ReleaseTarget): string =>
  site === null ? app : `${app} ${site}`
const WITH_SITE = /^(.+) ([a-z][a-z0-9+.-]*:(?:\/\/\S+)?)$/i
export function releaseTargetIn(key: string): ReleaseTarget {
  const [, app, site] = WITH_SITE.exec(key) ?? []
  return app === undefined || site === undefined ? { app: key, site: null } : { app, site }
}

export type KeepOutView = Readonly<{
  apps: readonly Readonly<{ key: AppKey; name: string; running: boolean }>[]
  given: readonly Readonly<{
    key: string
    kind: 'app' | 'web-addresses'
    name: string | null
  }>[]
  denied: readonly Readonly<{ key: AppKey; name: string; site: string | null }>[]
  lookOnly: readonly Readonly<{ key: AppKey; name: string }>[]
}>
