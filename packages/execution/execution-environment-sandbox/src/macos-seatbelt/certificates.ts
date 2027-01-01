import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)
const KEPT_BY_THE_SYSTEM = '/System/Library/Keychains/SystemRootCertificates.keychain'
const SHIPPED = '/etc/ssl/cert.pem'

/** The certificates this system trusts, for programs that may not ask it: the file it ships lacks some that common sites use. */
export async function givenCertificates(into: string, signal?: AbortSignal): Promise<string> {
  try {
    const { stdout } = await run(
      '/usr/bin/security',
      ['find-certificate', '-a', '-p', KEPT_BY_THE_SYSTEM],
      { env: {}, maxBuffer: 16 * 1024 * 1024, timeout: 10_000, signal },
    )
    if (!stdout.includes('BEGIN CERTIFICATE')) return SHIPPED
    await writeFile(into, stdout, { mode: 0o600 })
    return into
  } catch {
    return SHIPPED
  }
}
