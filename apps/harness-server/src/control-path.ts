import { createHash } from 'node:crypto'
import { join } from 'node:path'

export const CONTROL_SOCKET = 'control.sock'

/** The control port is a file of the state directory: who can write there is the operator. */
export function controlPath(
  stateRoot: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform !== 'win32') return join(stateRoot, CONTROL_SOCKET)
  return `\\\\.\\pipe\\omne-control-${createHash('sha256').update(stateRoot).digest('hex').slice(0, 32)}`
}
