import { mkdirSync, realpathSync, statSync } from 'node:fs'
import {
  openSecretVault,
  platformVaultKeys,
  type UnavailableCause,
  type VaultKeys,
} from '@omne-harness/settings-local/secrets'
import {
  LocalProfileError,
  externalRowInserts,
  localOperatorLayer,
  type LocalLayer,
} from './operator-defaults.ts'
import { resolveLocations, type LocationInput } from './locations.ts'
import { readSettings, type ServerSettings } from './settings.ts'

export type LocalServeInput = LocationInput &
  Readonly<{
    needOperator: boolean
    needStateRoot: boolean
    distribution: unknown
    shutdownDeadlineMs: number
    vaultKeys?: VaultKeys
    /** The browser host program the running release carries, used when the settings name none. */
    shippedBrowserHost?: string
  }>

export type LocalServe =
  | Readonly<{
      kind: 'ready'
      operator?: LocalLayer
      stateRoot?: string
      settings?: ServerSettings
    }>
  | Readonly<{ kind: 'not-set-up'; detail: string }>
  | Readonly<{ kind: 'refused'; message: string }>

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function realWorkspace(path: string): string | undefined {
  if (!isDirectory(path)) return undefined
  try {
    return realpathSync.native(path)
  } catch {
    return undefined
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

const REBUILD =
  'Run `harness-server setup --replace-credential` to build a new vault with a new credential.'

function vaultFix(path: string, cause: Exclude<UnavailableCause, 'missing'>): string {
  if (cause === 'key')
    return (
      'Its master key is not in the credential store of this system, or this process cannot read the store. ' +
      'On macOS the login keychain of this user must be reachable; allow the access when the system asks.\n' +
      REBUILD
    )
  if (cause === 'unprotected')
    return `It holds its secrets as they are, and this system has a credential store.\n${REBUILD}`
  return isFile(path) ? REBUILD : 'It is not a file. Remove it, then run `harness-server setup`.'
}

function vaultProblem(path: string, keys: VaultKeys): LocalServe | undefined {
  const opened = openSecretVault({ path, keys })
  if (opened.kind === 'open') {
    opened.vault.close()
    return undefined
  }
  if (opened.cause === 'missing')
    return { kind: 'not-set-up', detail: `no model credential vault at ${path}` }
  return {
    kind: 'refused',
    message: `the model credential vault ${path} cannot be read (${opened.cause})\n${vaultFix(path, opened.cause)}`,
  }
}

/** The ffmpeg and ffprobe the operator named; both or neither, since the release ships neither. */
function videoTools(
  env: LocalServeInput['env'],
): Readonly<{ ffmpeg: string; ffprobe: string }> | null {
  const ffmpeg = env['OMNE_FFMPEG']
  const ffprobe = env['OMNE_FFPROBE']
  return ffmpeg === undefined || ffmpeg === '' || ffprobe === undefined || ffprobe === ''
    ? null
    : { ffmpeg, ffprobe }
}

export function localServeInputs(input: LocalServeInput): LocalServe {
  if (!input.needOperator && !input.needStateRoot) return { kind: 'ready' }
  const located = resolveLocations(input)
  if (located.kind === 'refused') return { kind: 'refused', message: located.message }
  const { locations } = located
  if (input.needStateRoot && !isDirectory(locations.stateDir))
    return { kind: 'not-set-up', detail: `no state directory at ${locations.stateDir}` }
  const stateRoot = input.needStateRoot ? { stateRoot: locations.stateDir } : {}
  if (!input.needOperator) return { kind: 'ready', ...stateRoot }

  const read = readSettings(locations.settingsFile)
  if (read.kind === 'missing')
    return { kind: 'not-set-up', detail: `no settings at ${locations.settingsFile}` }
  if (read.kind === 'invalid')
    return {
      kind: 'refused',
      message:
        `the settings at ${locations.settingsFile} are not valid: ${read.reason}\n` +
        'Edit the file to fix it. `harness-server setup --reset` replaces it with default values.',
    }
  const { settings } = read
  const vault = vaultProblem(
    locations.vaultFile,
    input.vaultKeys ?? platformVaultKeys(input.platform),
  )
  if (vault !== undefined) return vault
  const workspace = realWorkspace(settings.workspace)
  if (workspace === undefined)
    return {
      kind: 'refused',
      message:
        `the workspace ${settings.workspace} is not a directory\n` +
        'Create it, or run `harness-server setup --reconfigure --workspace <dir>`.',
    }
  try {
    mkdirSync(locations.hostFilesDir, { recursive: true, mode: 0o700 })
    const profile = localOperatorLayer({
      distribution: input.distribution,
      locations,
      settings: {
        ...settings,
        workspace,
        ...(settings.browserHost === undefined && input.shippedBrowserHost !== undefined
          ? { browserHost: input.shippedBrowserHost }
          : {}),
      },
      shutdownDeadlineMs: input.shutdownDeadlineMs,
      platform: input.platform,
      video: videoTools(input.env),
    })
    const external = externalRowInserts(input.distribution, settings.externalRows)
    const operator = { ops: [...profile.ops, ...external] }
    return { kind: 'ready', operator, settings, ...stateRoot }
  } catch (error: unknown) {
    if (error instanceof LocalProfileError) return { kind: 'refused', message: error.message }
    return { kind: 'refused', message: `cannot prepare ${locations.hostFilesDir}` }
  }
}
