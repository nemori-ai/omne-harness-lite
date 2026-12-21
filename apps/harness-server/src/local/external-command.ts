import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import { parseArgs } from 'node:util'
import { askControl } from '../control-port.ts'
import { resolveLocations } from './locations.ts'
import { UsageError } from './serve-command.ts'
import { readSettings, writeSettings, type ExternalRowSetting } from './settings.ts'

export const EXTERNAL_USAGE =
  'usage: external add <id> <abs plugin directory> [--config <json>] | external remove <id> | external list'

type Line = Readonly<Record<string, unknown>>
export type ExternalDeps = Readonly<{
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  home: string
  ask?: (stateRoot: string, asking: Line) => Promise<readonly Line[]>
}>

const defaults: ExternalDeps = { platform: process.platform, env: process.env, home: homedir() }

function configOf(text: string | undefined): ExternalRowSetting['config'] {
  if (text === undefined) return {}
  try {
    return JSON.parse(text) as ExternalRowSetting['config']
  } catch {
    throw new UsageError('--config must be JSON')
  }
}

/**
 * Adds an external row to this machine's server, or takes one away. The running server judges and mounts
 * it first; the settings keep it for the next start only once the server took it, or when no server runs.
 * Exit 0: done. 3: the server refused, with the reason; the settings are as they were. 1: no settings to
 * change. 2: usage.
 */
export async function externalCommand(
  argv: readonly string[],
  out: (line: string) => void,
  err: (line: string) => void,
  deps: ExternalDeps = defaults,
): Promise<number> {
  const { positionals, values } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { config: { type: 'string' } },
  })
  const [action, id, directory] = positionals
  const located = resolveLocations(deps)
  if (located.kind === 'refused') {
    err(`external: ${located.message}`)
    return 1
  }
  const { settingsFile, stateDir } = located.locations
  const read = readSettings(settingsFile)
  if (read.kind !== 'read') {
    err(
      read.kind === 'missing'
        ? `external: no settings at ${settingsFile}; run \`harness-server setup\` first`
        : `external: the settings at ${settingsFile} are not valid: ${read.reason}`,
    )
    return 1
  }
  const rows = read.settings.externalRows ?? []
  if (action === 'list' && positionals.length === 1) {
    for (const row of rows) out(JSON.stringify(row))
    return 0
  }
  let asking: Readonly<Record<string, unknown>>
  let next: ExternalRowSetting[]
  if (action === 'add' && positionals.length === 3 && id !== undefined && directory !== undefined) {
    if (!isAbsolute(directory))
      throw new UsageError('the plugin directory must be an absolute path')
    const row = { id, directory, config: configOf(values.config) }
    asking = { op: 'external', action: 'add', ...row }
    next = rows.some(each => each.id === id)
      ? rows.map(each => (each.id === id ? row : each))
      : [...rows, row]
  } else if (action === 'remove' && positionals.length === 2 && id !== undefined) {
    if (!rows.some(each => each.id === id)) {
      err(`external: the settings hold no external row "${id}"`)
      return 3
    }
    asking = { op: 'external', action: 'remove', id }
    next = rows.filter(each => each.id !== id)
  } else throw new UsageError('expected add, remove or list')

  const ask = deps.ask ?? askControl
  let lines: readonly Line[] | undefined
  try {
    lines = await ask(stateDir, asking)
  } catch {
    lines = undefined
  }
  const outcome = lines?.at(-1)?.['outcome']
  for (const line of lines ?? []) out(JSON.stringify(line))
  if (lines !== undefined && outcome === 'refused' && action === 'add') return 3
  const { externalRows: _, ...rest } = read.settings
  writeSettings(settingsFile, next.length === 0 ? rest : { ...rest, externalRows: next }, () => {})
  if (lines === undefined)
    out(
      JSON.stringify({
        kind: 'settings',
        externalRows: next.map(each => each.id),
        note: 'no server is running; the next start mounts these rows',
      }),
    )
  return 0
}
