import { ROOT_PATH, relativePath, type RelativePath } from './files.ts'

export const SHARED_SETTINGS = '.omne/workspace.json' as RelativePath
export const LOCAL_SETTINGS = '.omne.local/workspace.json' as RelativePath

/** What a project writes under `copies`. A command that is null is not written. */
export type CopySettings = Readonly<{
  /** Files that are ignored and go into a copy all the same. */
  bring: readonly RelativePath[]
  prepare: string | null
  check: string | null
}>

export type CopySettingsRead =
  /** `unknown`: names written there that mean nothing here, so that a misspelled one is seen. */
  | Readonly<{ kind: 'read'; settings: CopySettings; unknown: readonly string[] }>
  | Readonly<{ kind: 'unreadable'; file: RelativePath; reason: string }>

type Written = Readonly<Record<string, unknown>>
class Unreadable extends Error {}

const isObject = (value: unknown): value is Written =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function objectAt(holder: Written, name: string): Written {
  const value = holder[name] ?? {}
  if (!isObject(value)) throw new Unreadable(`${name} is not an object`)
  return value
}

const isPlace = (path: RelativePath | null): path is RelativePath =>
  path !== null && path !== ROOT_PATH

const READ: { readonly [K in keyof CopySettings]: (value: unknown) => CopySettings[K] } = {
  bring(value) {
    const paths = Array.isArray(value) ? value.map(relativePath) : [null]
    if (!paths.every(isPlace))
      throw new Unreadable('copies.bring is not a list of paths below the workspace')
    return paths
  },
  prepare: value => commandOf('prepare', value),
  check: value => commandOf('check', value),
}

function commandOf(name: string, value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '')
    throw new Unreadable(`copies.${name} is not a command`)
  return value
}

/** Only what is written there: null for what it takes back. */
function writtenIn(
  text: string,
): Readonly<{ settings: Partial<CopySettings>; unknown: readonly string[] }> {
  const parsed: unknown = JSON.parse(text)
  if (!isObject(parsed)) throw new Unreadable('it is not an object')
  const copies = objectAt(parsed, 'copies')
  const known = Object.entries(READ).flatMap(([name, read]) =>
    name in copies ? [[name, copies[name] === null ? null : read(copies[name])] as const] : [],
  )
  return {
    settings: Object.fromEntries(known),
    unknown: Object.keys(copies).filter(name => !(name in READ)),
  }
}

/** Each is the text of a file, null when there is none. What is written locally goes before what is shared, name by name. */
export function readCopySettings(
  files: Readonly<{ shared: string | null; local: string | null }>,
): CopySettingsRead {
  const unknown: string[] = []
  let found: Partial<CopySettings> = {}
  for (const [file, text] of [
    [SHARED_SETTINGS, files.shared],
    [LOCAL_SETTINGS, files.local],
  ] as const) {
    if (text === null) continue
    try {
      const written = writtenIn(text)
      unknown.push(...written.unknown)
      found = { ...found, ...written.settings }
    } catch (error) {
      return { kind: 'unreadable', file, reason: (error as Error).message }
    }
  }
  const { bring, prepare = null, check = null } = found
  return { kind: 'read', settings: { bring: bring ?? [], prepare, check }, unknown }
}
