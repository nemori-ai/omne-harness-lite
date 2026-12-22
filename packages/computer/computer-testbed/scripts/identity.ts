import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** The system keeps what the owner allowed under this bundle and this certificate: change either and it must be asked again. */
export const HAND_IDENTITY = { name: 'OMNE Trial Helper', bundle: 'ai.nemori.trial.helper' }

/** A keychain of its own, outside the login one: signing never asks for the owner's password. */
const keys = join(homedir(), 'Library', 'Application Support', 'omne-testbed', 'signing')
const CERTIFICATE = 'OMNE Trial Signing'

export function signHand(app: string): void {
  const keychain = join(keys, 'trial.keychain-db')
  if (!existsSync(keychain))
    throw new Error(`no signing keychain at ${keys}: the hand would lose what the owner allowed it`)
  const password = readFileSync(join(keys, 'pass'), 'utf8').trim()
  const env = { ...process.env, HOME: join(keys, 'home') }
  execFileSync('security', ['unlock-keychain', '-p', password, keychain], { stdio: 'inherit' })
  execFileSync('codesign', ['--force', '--sign', CERTIFICATE, '--timestamp=none', app], {
    stdio: 'inherit',
    env,
  })
}
