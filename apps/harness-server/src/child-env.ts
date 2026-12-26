import { childEnv } from './compile-cache.ts'
import type { Role } from './types.ts'

/** The environment of a child of the daemon. On macOS the allocator keeps large blocks after they are freed and they
 * go on counting as the process's memory; the storage process gives them back. A worker would pay for that in each step. */
export function envOfChild(
  role: Role,
  base: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const givesBack = role === 'storage' && platform === 'darwin'
  return { ...(givesBack ? { MallocLargeCache: '0' } : {}), ...childEnv(base) }
}
