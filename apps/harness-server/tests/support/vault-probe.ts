import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const APP = fileURLToPath(new URL('../..', import.meta.url))

const PROBE = `
import { openSecretVault, platformVaultKeys } from '@omne-harness/settings-local/secrets'
const path = process.env.VAULT_PROBE_PATH
const secret = process.env.VAULT_PROBE_SECRET
const opened = openSecretVault({ path, keys: platformVaultKeys() })
if (opened.kind !== 'open') process.exit(3)
const listed = opened.vault.list({ layer: 'official' }, null, 64)
if (typeof listed === 'string') process.exit(4)
const held = listed.entries.some(entry => {
  const key = { scope: { layer: 'official' }, target: entry.target, purpose: entry.purpose }
  const taken = opened.vault.use(key)
  return typeof taken !== 'string' && taken.value === secret
})
process.exit(held ? 0 : 1)
`

/**
 * Whether the vault at `path` gives `secret` back for one of its official bindings, asked from a
 * child process with the environment of the server under test. The child uses the key store of
 * that environment: on macOS the keychain the test prepared, never the one of the person.
 */
export function vaultHolds(env: NodeJS.ProcessEnv, path: string, secret: string): boolean {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', PROBE], {
    cwd: APP,
    env: { ...env, VAULT_PROBE_PATH: path, VAULT_PROBE_SECRET: secret },
  })
  if (child.status === 0) return true
  if (child.status === 1) return false
  throw new Error(`the vault probe exited ${String(child.status)}: ${child.stderr.toString()}`)
}
