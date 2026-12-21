import { readFileSync } from 'node:fs'
import { posix, win32 } from 'node:path'
import { DEFAULT_SERVER } from '../shared/server.ts'

export type ServerInput = Readonly<{
  platform: NodeJS.Platform
  env: Readonly<Record<string, string | undefined>>
  home: string | undefined
  readFile?: (path: string) => string
}>

export type ServerChoice = Readonly<{
  origin: string
  from: 'environment' | 'local-settings' | 'default'
  /** Why the local settings were not used, when they exist and give no port. */
  problem?: string
}>

/** The settings file of this machine's server, as `harness-server setup` writes it (apps/harness-server/SPEC.md 本机单用户档). */
function settingsFile(input: ServerInput): string | undefined {
  const path = input.platform === 'win32' ? win32 : posix
  const absolute = (value: string | undefined) => {
    const text = value?.trim()
    return text !== undefined && text !== '' && path.isAbsolute(text) ? text : undefined
  }
  const moved = input.env['OMNE_SERVER_HOME']
  if (moved !== undefined) {
    const home = absolute(moved)
    return home === undefined ? undefined : path.join(home, 'config', 'server.json')
  }
  if (input.platform === 'win32') {
    const base =
      absolute(input.env['LOCALAPPDATA']) ??
      (input.home === undefined ? undefined : path.join(input.home, 'AppData', 'Local'))
    return base === undefined ? undefined : path.join(base, 'omne', 'config', 'server.json')
  }
  const base =
    absolute(input.env['XDG_CONFIG_HOME']) ??
    (input.home === undefined ? undefined : path.join(input.home, '.config'))
  return base === undefined ? undefined : path.join(base, 'omne', 'server.json')
}

/**
 * Where the desktop finds the server: `OMNE_SERVER`; else the port this machine's server settings give,
 * on the loopback; else the default. Settings that exist and give no port fall to the default, and say why.
 */
export function chooseServer(input: ServerInput): ServerChoice {
  const named = input.env['OMNE_SERVER']
  if (named !== undefined && named.trim() !== '') return { origin: named, from: 'environment' }
  const file = settingsFile(input)
  if (file === undefined) return { origin: DEFAULT_SERVER, from: 'default' }
  let text: string
  try {
    text = (input.readFile ?? (each => readFileSync(each, 'utf8')))(file)
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : ''
    return code === 'ENOENT'
      ? { origin: DEFAULT_SERVER, from: 'default' }
      : { origin: DEFAULT_SERVER, from: 'default', problem: `cannot read ${file}` }
  }
  let port: unknown
  try {
    port = (JSON.parse(text) as { port?: unknown }).port
  } catch {
    port = undefined
  }
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535)
    return { origin: DEFAULT_SERVER, from: 'default', problem: `${file} gives no port` }
  return { origin: `http://127.0.0.1:${String(port)}`, from: 'local-settings' }
}
