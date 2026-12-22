import { accessSync, constants, mkdirSync } from 'node:fs'
import * as nodeModule from 'node:module'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'

const flush = (nodeModule as { flushCompileCache?: () => void }).flushCompileCache

function userHome(): string | undefined {
  try {
    const home = userInfo().homedir
    return home === '' ? undefined : home
  } catch {
    return undefined
  }
}

export function cachePathFor(
  platform: NodeJS.Platform,
  home: string,
  env: NodeJS.ProcessEnv,
): string {
  const base =
    platform === 'darwin'
      ? join(home, 'Library', 'Caches')
      : platform === 'win32'
        ? (env['LOCALAPPDATA'] ?? home)
        : (env['XDG_CACHE_HOME'] ?? join(home, '.cache'))
  return join(base, 'omne-harness', 'compile')
}

function cachePathUnder(home: string, env: NodeJS.ProcessEnv): string {
  return cachePathFor(process.platform, home, env)
}

function usableCacheDir(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    accessSync(dir, constants.R_OK | constants.W_OK | constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function compileCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  const chosen = env['OMNE_COMPILE_CACHE_DIR']
  if (chosen !== undefined && chosen !== '') return chosen
  const real = userHome()
  if (real !== undefined) {
    const dir = cachePathUnder(real, env)
    if (usableCacheDir(dir)) return dir
  }
  return cachePathUnder(homedir(), env)
}

export function enableCompileCache(): void {
  if (process.env['NODE_COMPILE_CACHE'] !== undefined) return
  try {
    const dir = compileCacheDir()
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    nodeModule.enableCompileCache(dir)
  } catch {}
}

export function flushCompileCache(): void {
  try {
    flush?.()
  } catch {}
}

export function childEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (base['NODE_COMPILE_CACHE'] !== undefined) return base
  return { ...base, NODE_COMPILE_CACHE: compileCacheDir(base) }
}
