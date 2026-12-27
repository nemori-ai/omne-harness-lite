import { because } from './reasons.ts'
import { ROOT_PATH, relativePath, type RelativePath } from './files.ts'
import {
  NotSettings,
  readBoth,
  sectionIn,
  type SettingsTexts,
  type UnreadableSettings,
} from './workspace-settings.ts'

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
  | UnreadableSettings

const isPlace = (path: RelativePath | null): path is RelativePath =>
  path !== null && path !== ROOT_PATH

const READ: { readonly [K in keyof CopySettings]: (value: unknown) => CopySettings[K] } = {
  bring(value) {
    const paths = Array.isArray(value) ? value.map(relativePath) : [null]
    if (!paths.every(isPlace))
      throw new NotSettings('copies.bring is not a list of paths below the workspace')
    return paths
  },
  prepare: value => commandOf('prepare', value),
  check: value => commandOf('check', value),
}

function commandOf(name: string, value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '')
    throw new NotSettings(`copies.${name} is not a command`)
  return value
}

/** Only what is written there: null for what it takes back. */
function writtenIn(
  text: string,
): Readonly<{ settings: Partial<CopySettings>; unknown: readonly string[] }> {
  const copies = sectionIn(text, 'copies')
  const known = Object.entries(READ).flatMap(([name, read]) =>
    name in copies ? [[name, copies[name] === null ? null : read(copies[name])] as const] : [],
  )
  return {
    settings: Object.fromEntries(known),
    unknown: Object.keys(copies).filter(name => !(name in READ)),
  }
}

/** What is written locally goes before what is shared, name by name. */
export function readCopySettings(files: SettingsTexts): CopySettingsRead {
  const read = readBoth(files, writtenIn)
  if (read.kind === 'unreadable') {
    const line = / in line (\d+)$/u.exec(read.reason)?.[1]
    const word = line === undefined ? 'wrong-value' : 'not-json'
    return { ...read, reason: because(word, line ?? read.reason) }
  }
  const { shared, local } = read
  const { bring, prepare = null, check = null } = { ...shared?.settings, ...local?.settings }
  return {
    kind: 'read',
    settings: { bring: bring ?? [], prepare, check },
    unknown: [...(shared?.unknown ?? []), ...(local?.unknown ?? [])],
  }
}
