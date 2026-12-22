import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** The system keeps the permissions a person gave under this bundle and this certificate, and asks anew when either changes. */
export type Signing = Readonly<{
  directory: string
  name: string
  bundle: string
  certificate: string
  /** A keychain of its own, outside the login one: signing asks nobody for a password. */
  keys: string
  keychain: string
}>

const support = join(homedir(), 'Library', 'Application Support')

export const HELPER: Signing = {
  directory: 'release',
  name: 'omne',
  bundle: 'ai.nemori.omne.computer-helper',
  certificate: 'omne computer helper',
  keys: join(support, 'omne-signing'),
  keychain: 'helper.keychain-db',
}

export const TRIAL: Signing = {
  directory: 'trial',
  name: 'OMNE Trial Helper',
  bundle: 'ai.nemori.trial.helper',
  certificate: 'OMNE Trial Signing',
  keys: join(support, 'omne-testbed', 'signing'),
  keychain: 'trial.keychain-db',
}

export function signApp(app: string, as: Signing): void {
  const keychain = join(as.keys, as.keychain)
  if (!existsSync(keychain))
    throw new Error(
      `no signing keychain at ${as.keys}: signed any other way, the permissions the person gave would be lost`,
    )
  const password = readFileSync(join(as.keys, 'pass'), 'utf8').trim()
  execFileSync('security', ['unlock-keychain', '-p', password, keychain], { stdio: 'inherit' })
  execFileSync('codesign', ['--force', '--sign', as.certificate, '--timestamp=none', app], {
    stdio: 'inherit',
    env: { ...process.env, HOME: join(as.keys, 'home') },
  })
}
