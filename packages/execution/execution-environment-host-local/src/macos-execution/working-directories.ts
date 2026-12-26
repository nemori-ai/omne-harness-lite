import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const LISTING_MS = 20_000
const LISTING_BYTES = 64 * 1024 * 1024
const run = promisify(execFile)

export async function workingDirectories(): Promise<readonly string[]> {
  const user = String(process.getuid?.() ?? '')
  const asked = ['-w', '-n', '-P', '-a', '-u', user, '-d', 'cwd', '-F', 'n']
  const { stdout } = await run('/usr/sbin/lsof', asked, {
    timeout: LISTING_MS,
    maxBuffer: LISTING_BYTES,
    env: { LC_ALL: 'C.UTF-8' },
  })
  return stdout
    .split('\n')
    .filter(line => line.startsWith('n'))
    .map(line => line.slice(1))
}
