import { createRequire } from 'node:module'
import { MASTER_KEY_BYTES } from './sealing.ts'

/** What keeps the secrets of a vault from whoever reads its file. */
export type SecretProtection = 'os-keychain' | 'none'

export type MasterKeyRead = Readonly<{ kind: 'key'; key: Uint8Array }> | 'absent' | 'unavailable'

/** Where the master keys of protected vaults live: one key for each vault, named by its identity. */
export type MasterKeyStore = Readonly<{
  read(vaultId: string): MasterKeyRead
  create(vaultId: string, key: Uint8Array): 'created' | 'unavailable'
  remove(vaultId: string): 'removed' | 'absent' | 'unavailable'
}>

/** The key store a vault is made and opened with, or the statement that there is none. */
export type VaultKeys =
  | Readonly<{ protection: 'none' }>
  | Readonly<{ protection: 'os-keychain'; store: MasterKeyStore }>

export const UNPROTECTED: VaultKeys = { protection: 'none' }

const KEYCHAIN_SERVICE = 'omne-harness secret vault'

type Keyring = typeof import('@napi-rs/keyring')

/** The key store over the credential store binding. `load` gives the binding when it is first used. */
export function keyringMasterKeys(load: () => Keyring): MasterKeyStore {
  const entry = (vaultId: string) => new (load().Entry)(KEYCHAIN_SERVICE, vaultId)
  return {
    read(vaultId) {
      try {
        const stored = entry(vaultId).getPassword()
        if (stored === null) return 'absent'
        const key = Buffer.from(stored, 'base64')
        return key.length === MASTER_KEY_BYTES ? { kind: 'key', key } : 'unavailable'
      } catch {
        return 'unavailable'
      }
    },
    create(vaultId, key) {
      try {
        entry(vaultId).setPassword(Buffer.from(key).toString('base64'))
        return 'created'
      } catch {
        return 'unavailable'
      }
    },
    remove(vaultId) {
      try {
        return entry(vaultId).deletePassword() ? 'removed' : 'absent'
      } catch {
        return 'unavailable'
      }
    },
  }
}

/** The key store of the platform this process runs on. Only macOS has one wired. */
export function platformVaultKeys(platform: NodeJS.Platform = process.platform): VaultKeys {
  if (platform !== 'darwin') return UNPROTECTED
  const require = createRequire(import.meta.url)
  return {
    protection: 'os-keychain',
    store: keyringMasterKeys(() => require('@napi-rs/keyring') as Keyring),
  }
}
