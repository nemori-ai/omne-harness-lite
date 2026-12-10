import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { ptyFork, ptyHandle, type Initial } from './terminal-gate-core.ts'

const require = createRequire(import.meta.url)

export type Fork = (...args: unknown[]) => unknown

export type PtySpec = Readonly<{
  config: Pick<Initial, 'cwd' | 'env' | 'columns' | 'rows'>
  script: string
  helper?: string | undefined
  onExit: (code: number, signal: number | undefined) => void
}>

export type PtySession = Readonly<{ fd: number; pid: number }>

/** node-pty's native fork; undefined when the module does not load or names no fork. */
export function nodePtyFork(load: () => unknown = () => require('node-pty')): Fork | undefined {
  try {
    return ptyFork(load())
  } catch {
    return undefined
  }
}

/** Starts the shell driver as its pty's session leader and answers the fd the gate polls. */
export function openPty(fork: Fork | undefined, spec: PtySpec): PtySession | undefined {
  if (fork === undefined) return undefined
  const arguments_ = [
    '/bin/bash',
    ['--noprofile', '--norc', '-c', spec.script],
    Object.entries(spec.config.env).map(([key, value]) => `${key}=${value}`),
    spec.config.cwd,
    spec.config.columns,
    spec.config.rows,
    -1,
    -1,
    false,
    spec.helper ?? '',
    spec.onExit,
  ]
  return ptyHandle(fork(...arguments_))
}

/** The native `spawn-helper` of the loaded node-pty, which its fork needs on macOS. */
export function spawnHelperPath(): string | undefined {
  try {
    const lib = dirname(require.resolve('node-pty'))
    const utils: unknown = require(join(lib, 'utils.js'))
    const load: unknown =
      typeof utils === 'object' && utils !== null
        ? Reflect.get(utils, 'loadNativeModule')
        : undefined
    if (typeof load !== 'function') return undefined
    const native: unknown = Reflect.apply(load, utils, ['pty'])
    const dir: unknown =
      typeof native === 'object' && native !== null ? Reflect.get(native, 'dir') : undefined
    return typeof dir === 'string' ? resolve(lib, `${dir}/spawn-helper`) : undefined
  } catch {
    return undefined
  }
}

export const spawnHelperExecutable = (): Promise<boolean> => {
  const path = spawnHelperPath()
  return path === undefined
    ? Promise.resolve(false)
    : access(path, constants.X_OK).then(
        () => true,
        () => false,
      )
}
