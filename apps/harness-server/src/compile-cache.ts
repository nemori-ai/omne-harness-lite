import { mkdirSync } from 'node:fs'
import * as nodeModule from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'

const flush = (nodeModule as { flushCompileCache?: () => void }).flushCompileCache

export function compileCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  const chosen = env['OMNE_COMPILE_CACHE_DIR']
  if (chosen !== undefined && chosen !== '') return chosen
  if (process.platform === 'darwin')
    return join(homedir(), 'Library', 'Caches', 'omne-harness', 'compile')
  if (process.platform === 'win32')
    return join(env['LOCALAPPDATA'] ?? homedir(), 'omne-harness', 'compile')
  return join(env['XDG_CACHE_HOME'] ?? join(homedir(), '.cache'), 'omne-harness', 'compile')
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
