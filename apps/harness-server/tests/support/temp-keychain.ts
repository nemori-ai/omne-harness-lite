import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Makes `home` a directory with its own default keychain. A child process run with that HOME then
 * uses the credential store of macOS for real, and never the keychain of the person who runs the
 * tests. Other platforms have no key store wired, so there is nothing to prepare. A directory that was
 * prepared before keeps its keychain and gets it unlocked again.
 */
export function prepareKeychain(home: string): void {
  if (process.platform !== 'darwin') return
  mkdirSync(join(home, 'Library', 'Keychains'), { recursive: true })
  mkdirSync(join(home, 'Library', 'Preferences'), { recursive: true })
  const keychain = join(home, 'Library', 'Keychains', 'test.keychain-db')
  const security = (...args: string[]) =>
    execFileSync('/usr/bin/security', args, {
      env: { ...process.env, HOME: home },
      stdio: 'ignore',
      timeout: 60_000,
      killSignal: 'SIGKILL',
    })
  if (!existsSync(keychain)) security('create-keychain', '-p', '', keychain)
  security('default-keychain', '-s', keychain)
  security('list-keychains', '-s', keychain)
  security('unlock-keychain', '-p', '', keychain)
  security('set-keychain-settings', keychain)
}
