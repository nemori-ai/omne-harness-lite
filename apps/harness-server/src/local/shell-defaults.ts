import { pathsOf } from './locations.ts'
import { isSecretName } from './settings.ts'

const POWERSHELL_ARGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'] as const

export const WINDOWS_POWERSHELL_PRELUDE = [
  '$omneUtf8 = New-Object System.Text.UTF8Encoding $false',
  '[Console]::InputEncoding = $omneUtf8',
  '[Console]::OutputEncoding = $omneUtf8',
  '$OutputEncoding = $omneUtf8',
  "$PSDefaultParameterValues['Get-Content:Encoding'] = 'UTF8'",
  "$PSDefaultParameterValues['Select-String:Encoding'] = 'UTF8'",
  'Remove-Variable omneUtf8',
  '',
].join('; ')

const WINDOWS_POWERSHELL_ARGS = [
  '-NoLogo',
  '-NoProfile',
  '-NonInteractive',
  '-ExecutionPolicy',
  'Bypass',
  '-Command',
  WINDOWS_POWERSHELL_PRELUDE,
] as const

export function shellArguments(platform: NodeJS.Platform, executable: string): readonly string[] {
  const name = pathsOf(platform)
    .basename(executable)
    .toLowerCase()
    .replace(/\.exe$/, '')
  if (name !== 'powershell' && name !== 'pwsh') return ['-c']
  return platform === 'win32' ? WINDOWS_POWERSHELL_ARGS : POWERSHELL_ARGS
}

const NOBODY_AT_GIT = { GIT_PAGER: 'cat', GIT_EDITOR: 'true', GIT_TERMINAL_PROMPT: '0' } as const

export function shellEnvironment(
  platform: NodeJS.Platform,
  saved: Readonly<Record<string, string>>,
  hostFilesDir: string,
): Record<string, string> {
  const kept = Object.fromEntries(Object.entries(saved).filter(([name]) => !isSecretName(name)))
  if (platform !== 'win32')
    return {
      PAGER: 'cat',
      ...NOBODY_AT_GIT,
      PATH: '/usr/bin:/bin',
      ...kept,
      TMPDIR: hostFilesDir,
    }
  const systemRoot = kept['SystemRoot'] ?? 'C:\\Windows'
  return {
    ...NOBODY_AT_GIT,
    SystemRoot: systemRoot,
    WINDIR: systemRoot,
    ...kept,
    TEMP: hostFilesDir,
    TMP: hostFilesDir,
  }
}
