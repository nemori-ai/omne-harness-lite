import { randomBytes } from 'node:crypto'
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readTenantText } from '@omne-harness/public-contract'

export interface LoginState {
  readonly version: 1
  readonly server: string
  readonly loginIdentifier: string
  readonly issuedAt: string
  readonly tenantId: string
  readonly loginProof: string
  readonly loginId?: string
  /** The name a person gave this login to another under; absent for a login of the person. */
  readonly delegate?: string
}

export type LoginStateRead =
  | { readonly kind: 'state'; readonly state: LoginState }
  | { readonly kind: 'failure'; readonly message: string }

export type LoginStateRemove =
  | { readonly kind: 'removed'; readonly path: string }
  | { readonly kind: 'failed'; readonly path: string; readonly code: string | undefined }

export type LoginStateWrite =
  | { readonly kind: 'written'; readonly path: string }
  | { readonly kind: 'failed'; readonly path: string; readonly code: string | undefined }

const fileName = 'login.json'
const keys = ['version', 'server', 'loginIdentifier', 'issuedAt', 'tenantId', 'loginProof'] as const
const optionalKeys = ['loginId', 'delegate'] as const

export function loginStatePath(directory: string): string {
  return join(directory, fileName)
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  return typeof error.code === 'string' ? error.code : undefined
}

export function otherUsersCanRead(mode: number): boolean {
  return (mode & 0o077) !== 0
}

export function writeLoginState(directory: string, state: LoginState): LoginStateWrite {
  const path = loginStatePath(directory)
  const temporary = join(directory, `${fileName}.${randomBytes(6).toString('hex')}.tmp`)
  try {
    writeFileSync(temporary, `${JSON.stringify(state)}\n`, { flag: 'wx', mode: 0o600 })
    renameSync(temporary, path)
    return { kind: 'written', path }
  } catch (error) {
    rmSync(temporary, { force: true })
    return { kind: 'failed', path, code: errorCode(error) }
  }
}

export function removeLoginState(directory: string): LoginStateRemove {
  const path = loginStatePath(directory)
  try {
    rmSync(path, { force: true })
    return { kind: 'removed', path }
  } catch (error) {
    return { kind: 'failed', path, code: errorCode(error) }
  }
}

function shapeOf(value: unknown): LoginState | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const present = optionalKeys.filter(key => key in record)
  if (
    Object.keys(record).length !== keys.length + present.length ||
    !keys.every(key => key in record)
  )
    return undefined
  if (record['version'] !== 1) return undefined
  const texts = [...keys.slice(1), ...present].map(key => record[key])
  if (!texts.every(text => typeof text === 'string' && text !== '')) return undefined
  if (readTenantText(record['tenantId'] as string) === undefined) return undefined
  return record as unknown as LoginState
}

export interface LoginStateReadOptions {
  readonly checkPermissions?: boolean
}

export function readLoginState(
  directory: string,
  options: LoginStateReadOptions = {},
): LoginStateRead {
  const path = loginStatePath(directory)
  const check = options.checkPermissions ?? process.platform !== 'win32'
  let content: string
  try {
    if (check && otherUsersCanRead(statSync(path).mode))
      return { kind: 'failure', message: 'omne: login state is readable by other users\n' }
    content = readFileSync(path, 'utf8')
  } catch (error) {
    const code = errorCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR')
      return { kind: 'failure', message: 'omne: not logged in\nRun omne login first.\n' }
    const reason = code === undefined ? '' : `: ${code}`
    return { kind: 'failure', message: `omne: cannot read login state ${path}${reason}\n` }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    return { kind: 'failure', message: 'omne: login state is invalid\n' }
  }
  const state = shapeOf(parsed)
  return state === undefined
    ? { kind: 'failure', message: 'omne: login state is invalid\n' }
    : { kind: 'state', state }
}
