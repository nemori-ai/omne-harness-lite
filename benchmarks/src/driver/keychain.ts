import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

/** On macOS the product keeps its vault key in the keychain of HOME: a made-up HOME gets a keychain of its own. */
export function prepareKeychain(home: string): void {
  if (process.platform !== 'darwin') return
  mkdirSync(join(home, 'Library', 'Keychains'), { recursive: true })
  mkdirSync(join(home, 'Library', 'Preferences'), { recursive: true })
  const keychain = join(home, 'Library', 'Keychains', 'bench.keychain-db')
  const security = (...args: string[]) =>
    execFileSync('/usr/bin/security', args, {
      env: { ...process.env, HOME: home },
      stdio: 'ignore',
    })
  if (!existsSync(keychain)) security('create-keychain', '-p', '', keychain)
  security('default-keychain', '-s', keychain)
  security('list-keychains', '-s', keychain)
  security('unlock-keychain', '-p', '', keychain)
  security('set-keychain-settings', keychain)
}
