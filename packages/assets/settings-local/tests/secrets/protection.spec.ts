import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  accountCodec,
  organizationCodec,
  tenant,
  type TenantId,
} from '@omne-harness/legal-identity'
import { parseSecretText, type SecretBindingKey, type SecretText } from '@omne-harness/settings'
import { afterEach, describe, expect, it, vi } from 'vitest'

const fsReads = vi.hoisted(() => ({ count: 0 }))
vi.mock('node:fs', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs')>()
  const read = actual.readFileSync as (...args: unknown[]) => unknown
  return {
    ...actual,
    readFileSync: ((...args: unknown[]) => {
      fsReads.count += 1
      return read(...args)
    }) as unknown as typeof actual.readFileSync,
  }
})
import {
  UNPROTECTED,
  createSecretVault,
  discardSecretVault,
  inspectSecretVault,
  openSecretVault,
  platformVaultKeys,
  type MasterKeyStore,
  type VaultKeys,
} from '../../src/secrets/index.ts'
import { keyringMasterKeys } from '../../src/secrets/master-key.ts'
import { MASTER_KEY_BYTES, openSecret, sealSecret } from '../../src/secrets/sealing.ts'

const SECRET_A = 'sk-sentinel-sealed-a-7f3a'
const SECRET_B = 'sk-sentinel-sealed-b-91c2'

function text(raw: string): SecretText {
  const parsed = parseSecretText(raw)
  if (!parsed.ok) throw new Error(`fixture secret ${parsed.reason}`)
  return parsed.value
}
const keyOf = (name: string): SecretBindingKey => ({
  scope: { layer: 'official' },
  target: { owner: 'model', key: name },
  purpose: 'model-send',
})
const KEY_A = keyOf('provider a')
const KEY_B = keyOf('provider b')

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function scratch(): string {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'secret-vault-keys-')))
  directories.push(directory)
  return join(directory, 'model-vault.json')
}

type Fault = 'none' | 'read' | 'create' | 'remove'
function memoryKeys() {
  const held = new Map<string, Uint8Array>()
  let fault: Fault = 'none'
  let reads = 0
  const store: MasterKeyStore = {
    read(vaultId) {
      reads += 1
      if (fault === 'read') return 'unavailable'
      const key = held.get(vaultId)
      return key === undefined ? 'absent' : { kind: 'key', key }
    },
    create(vaultId, key) {
      if (fault === 'create') return 'unavailable'
      held.set(vaultId, key)
      return 'created'
    },
    remove(vaultId) {
      if (fault === 'remove') return 'unavailable'
      return held.delete(vaultId) ? 'removed' : 'absent'
    },
  }
  const keys: VaultKeys = { protection: 'os-keychain', store }
  return {
    keys,
    held,
    fail(next: Fault) {
      fault = next
    },
    reads: () => reads,
  }
}

function created(path: string, keys: VaultKeys) {
  const result = createSecretVault({ path, keys })
  if (result.kind !== 'open') throw new Error(`vault not created: ${result.kind}`)
  return result.vault
}
type StoredFile = {
  version: number
  vaultId: string
  protection: string
  bindings: { target: { key: string }; secret: string }[]
}
const fileOf = (path: string): StoredFile => JSON.parse(readFileSync(path, 'utf8')) as StoredFile
const storedOf = (path: string, key: SecretBindingKey): string => {
  const found = fileOf(path).bindings.find(item => item.target.key === key.target.key)
  if (found === undefined) throw new Error('fixture binding')
  return found.secret
}

describe('sealing one secret', () => {
  const key = randomBytes(MASTER_KEY_BYTES)
  const context = '["vault","official","model","provider a","model-send"]'

  it.each([
    ['plain text', SECRET_A],
    ['text outside ASCII', '密码-пароль-🔑'],
    ['text with a lone surrogate', `a\ud800b`],
    ['the longest text a custodian may keep', 'k'.repeat(65_536)],
  ])('opens %s as it was sealed', (_name, secret) => {
    expect(openSecret(key, context, sealSecret(key, context, secret))).toBe(secret)
  })

  it('seals the same secret to another text each time, and never shows the secret', () => {
    const first = sealSecret(key, context, SECRET_A)
    const second = sealSecret(key, context, SECRET_A)
    expect(first).not.toBe(second)
    expect(first).toMatch(/^[A-Za-z0-9_-]+$/)
    for (const sealed of [first, second]) {
      expect(sealed).not.toContain(SECRET_A)
      expect(Buffer.from(sealed, 'base64url').toString('latin1')).not.toContain(SECRET_A)
    }
  })

  it('opens nothing under another key or another context', () => {
    const sealed = sealSecret(key, context, SECRET_A)
    expect(openSecret(randomBytes(MASTER_KEY_BYTES), context, sealed)).toBeUndefined()
    expect(openSecret(key, `${context} `, sealed)).toBeUndefined()
  })

  it('opens nothing when any byte of the sealed text changed', () => {
    const bytes = Buffer.from(sealSecret(key, context, SECRET_A), 'base64url')
    for (const index of [0, 11, 12, bytes.length - 17, bytes.length - 16, bytes.length - 1]) {
      const changed = Buffer.from(bytes)
      changed[index] = changed[index]! ^ 1
      expect(openSecret(key, context, changed.toString('base64url')), String(index)).toBeUndefined()
    }
  })

  it.each([
    ['empty text', ''],
    ['text shorter than a nonce and a tag', Buffer.alloc(27).toString('base64url')],
    ['a sealed text cut short', sealSecret(key, context, SECRET_A).slice(0, -4)],
    ['text that is not sealed', SECRET_A],
  ])('opens nothing from %s', (_name, sealed) => {
    expect(openSecret(key, context, sealed)).toBeUndefined()
  })
})

describe('what a vault file holds', () => {
  it('a protected vault holds no secret as it is, and opens it again with its master key', () => {
    const path = scratch()
    const memory = memoryKeys()
    const vault = created(path, memory.keys)
    expect(vault.protection).toBe('os-keychain')
    expect(vault.bind(KEY_A, text(SECRET_A), null)).toBe('written')

    const raw = readFileSync(path, 'utf8')
    expect(raw).not.toContain(SECRET_A)
    expect(fileOf(path)).toMatchObject({ version: 3, protection: 'os-keychain' })
    expect([...memory.held.keys()]).toEqual([fileOf(path).vaultId])

    const again = openSecretVault({ path, keys: memory.keys })
    if (again.kind !== 'open') throw new Error('the vault did not open again')
    expect(again.vault.use(KEY_A)).toEqual({ kind: 'secret', value: SECRET_A })
    expect(inspectSecretVault({ path, keys: memory.keys })).toEqual({
      kind: 'readable',
      protection: 'os-keychain',
    })
  })

  it('an unprotected vault holds the secret as it is, and says that it is not protected', () => {
    const path = scratch()
    const vault = created(path, UNPROTECTED)
    expect(vault.protection).toBe('none')
    expect(vault.bind(KEY_A, text(SECRET_A), null)).toBe('written')
    expect(storedOf(path, KEY_A)).toBe(SECRET_A)
    expect(inspectSecretVault({ path, keys: UNPROTECTED })).toEqual({
      kind: 'readable',
      protection: 'none',
    })
  })

  it('a write of one binding leaves the sealed text of the others as it was', () => {
    const path = scratch()
    const vault = created(path, memoryKeys().keys)
    vault.bind(KEY_A, text(SECRET_A), null)
    const before = storedOf(path, KEY_A)
    vault.bind(KEY_B, text(SECRET_B), null)
    expect(storedOf(path, KEY_A)).toBe(before)
    expect(vault.use(KEY_A)).toEqual({ kind: 'secret', value: SECRET_A })
    expect(vault.use(KEY_B)).toEqual({ kind: 'secret', value: SECRET_B })
  })

  it('two vaults never share an identity or a master key', () => {
    const memory = memoryKeys()
    created(scratch(), memory.keys)
    created(scratch(), memory.keys)
    const [first, second] = [...memory.held.entries()]
    expect(first![0]).not.toBe(second![0])
    expect(Buffer.from(first![1]).equals(Buffer.from(second![1]))).toBe(false)
    expect(first![1]).toHaveLength(MASTER_KEY_BYTES)
  })
})

describe('the file and the keys must agree', () => {
  function protectedVault() {
    const path = scratch()
    const memory = memoryKeys()
    const vault = created(path, memory.keys)
    vault.bind(KEY_A, text(SECRET_A), null)
    return { path, memory, vault, vaultId: fileOf(path).vaultId }
  }

  it('a protected vault without a key store is unavailable for its key', () => {
    const { path } = protectedVault()
    expect(openSecretVault({ path, keys: UNPROTECTED })).toEqual({
      kind: 'unavailable',
      cause: 'key',
    })
  })

  it('an unprotected vault is refused where a key store is', () => {
    const path = scratch()
    created(path, UNPROTECTED).bind(KEY_A, text(SECRET_A), null)
    const raw = readFileSync(path, 'utf8')
    expect(openSecretVault({ path, keys: memoryKeys().keys })).toEqual({
      kind: 'unavailable',
      cause: 'unprotected',
    })
    expect(inspectSecretVault({ path, keys: memoryKeys().keys })).toEqual({
      kind: 'unavailable',
      cause: 'unprotected',
    })
    expect(readFileSync(path, 'utf8')).toBe(raw)
  })

  it.each([
    ['the master key is gone', (memory: ReturnType<typeof memoryKeys>) => memory.held.clear()],
    [
      'the key store cannot be read',
      (memory: ReturnType<typeof memoryKeys>) => memory.fail('read'),
    ],
  ])('%s: a secret is unavailable, writes are not written, the file stays', (_name, breakIt) => {
    const { path, memory, vault } = protectedVault()
    const raw = readFileSync(path, 'utf8')
    breakIt(memory)

    expect(vault.use(KEY_A)).toBe('unavailable')
    expect(vault.useMany([KEY_A])).toBe('unavailable')
    expect(vault.snapshot()).toBe('unavailable')
    expect(vault.bind(KEY_B, text(SECRET_B), null)).toBe('not-written')
    expect(vault.unbind(KEY_A)).toBe('not-written')
    expect(openSecretVault({ path, keys: memory.keys })).toEqual({
      kind: 'unavailable',
      cause: 'key',
    })
    expect(inspectSecretVault({ path, keys: memory.keys })).toEqual({
      kind: 'unavailable',
      cause: 'key',
    })
    expect(readFileSync(path, 'utf8')).toBe(raw)
  })

  it('whether a secret is there is asked of the file alone, also while its master key is gone', () => {
    const { memory, vault } = protectedVault()
    const bound = { kind: 'bound', life: 'active', configuredAt: null }
    const answers = () => [
      vault.describe(KEY_A),
      vault.describe(KEY_B),
      vault.describeMany([KEY_A, KEY_B]),
      vault.list({ layer: 'official' }, null, 10),
    ]
    const expected = [
      bound,
      { kind: 'unbound' },
      {
        kind: 'states',
        states: new Map<SecretBindingKey, unknown>([
          [KEY_A, bound],
          [KEY_B, { kind: 'unbound' }],
        ]),
      },
      { entries: [{ target: KEY_A.target, purpose: KEY_A.purpose, presence: bound }], next: null },
    ]
    const before = memory.reads()
    expect(answers()).toEqual(expected)
    memory.held.clear()
    memory.fail('read')
    expect(answers()).toEqual(expected)
    expect(memory.reads()).toBe(before)
  })

  it('a file whose protection is not that of the key store answers nothing, not even presence', () => {
    const { path, vault } = protectedVault()
    const other = scratch()
    created(other, UNPROTECTED).bind(KEY_A, text(SECRET_A), null)
    writeFileSync(path, readFileSync(other))
    expect(vault.describe(KEY_A)).toBe('unavailable')
    expect(vault.describeMany([KEY_A])).toBe('unavailable')
    expect(vault.list({ layer: 'official' }, null, 10)).toBe('unavailable')
    expect(vault.use(KEY_A)).toBe('unavailable')
  })

  it('a master key that comes back makes the vault readable again', () => {
    const { memory, vault, vaultId } = protectedVault()
    const key = memory.held.get(vaultId)!
    memory.held.clear()
    expect(vault.use(KEY_A)).toBe('unavailable')
    memory.held.set(vaultId, key)
    expect(vault.use(KEY_A)).toEqual({ kind: 'secret', value: SECRET_A })
  })

  it('a sealed text moved to another binding opens nothing, and the others still open', () => {
    const { path, vault } = protectedVault()
    vault.bind(KEY_B, text(SECRET_B), null)
    const file = fileOf(path)
    const [first, second] = file.bindings
    writeFileSync(
      path,
      JSON.stringify({ ...file, bindings: [first, { ...second!, secret: first!.secret }] }),
    )
    expect(vault.use(KEY_B)).toBe('unavailable')
    expect(vault.use(KEY_A)).toEqual({ kind: 'secret', value: SECRET_A })
    expect(vault.describe(KEY_B)).toMatchObject({ kind: 'bound', life: 'active' })
  })

  it('a sealed text under the key of another vault opens nothing', () => {
    const { path, memory, vault, vaultId } = protectedVault()
    memory.held.set(vaultId, randomBytes(MASTER_KEY_BYTES))
    expect(vault.use(KEY_A)).toBe('unavailable')
    expect(vault.bind(KEY_B, text(SECRET_B), null)).toBe('written')
    expect(vault.use(KEY_B)).toEqual({ kind: 'secret', value: SECRET_B })
    expect(readFileSync(path, 'utf8')).not.toContain(SECRET_B)
  })
})

describe('a sealed text belongs to one binding', () => {
  const account = accountCodec.parse('acc_abcdefghjkmnpqrstvwxyz2345')
  const organization = organizationCodec.parse('org_abcdefghjkmnpqrstvwxyz2345')
  if (!account.ok || !organization.ok) throw new Error('fixture identity')
  const who = tenant(organization.value, account.value)
  const other: readonly (readonly [string, SecretBindingKey])[] = [
    ['scope', { ...KEY_A, scope: { layer: 'tenant', tenant: who } }],
    ['owner', { ...KEY_A, target: { ...KEY_A.target, owner: 'tool' } }],
    ['target key', { ...KEY_A, target: { ...KEY_A.target, key: 'provider b' } }],
    ['purpose', { ...KEY_A, purpose: 'setting' }],
  ]

  it.each(other)('opens nothing in a binding with another %s', (_name, key) => {
    const path = scratch()
    const vault = created(path, memoryKeys().keys)
    vault.bind(KEY_A, text(SECRET_A), null)
    vault.bind(key, text(SECRET_B), null)
    const file = fileOf(path)
    const [first, second] = file.bindings
    writeFileSync(
      path,
      JSON.stringify({ ...file, bindings: [first, { ...second!, secret: first!.secret }] }),
    )
    expect(vault.use(key)).toBe('unavailable')
    expect(vault.use(KEY_A)).toEqual({ kind: 'secret', value: SECRET_A })
  })
})

describe('a sealed text belongs to one vault', () => {
  it('opens nothing in the same binding of another vault, also under the same master key', () => {
    const memory = memoryKeys()
    const first = scratch()
    const second = scratch()
    created(first, memory.keys).bind(KEY_A, text(SECRET_A), null)
    const other = created(second, memory.keys)
    other.bind(KEY_A, text(SECRET_B), null)
    memory.held.set(fileOf(second).vaultId, memory.held.get(fileOf(first).vaultId)!)

    const moved = { ...fileOf(second), bindings: fileOf(first).bindings }
    writeFileSync(second, JSON.stringify(moved))
    expect(other.use(KEY_A)).toBe('unavailable')
  })
})

describe('the key store over the credential store of the system', () => {
  type Stored = { password: string | null; fail?: boolean }
  function binding(stored: Stored) {
    class Entry {
      getPassword(): string | null {
        if (stored.fail) throw new Error('Platform failure: A default keychain could not be found.')
        return stored.password
      }
      setPassword(password: string): void {
        if (stored.fail) throw new Error('Platform failure')
        stored.password = password
      }
      deletePassword(): boolean {
        if (stored.fail) throw new Error('Platform failure')
        const had = stored.password !== null
        stored.password = null
        return had
      }
    }
    return keyringMasterKeys(() => ({ Entry }) as never)
  }
  const key = randomBytes(MASTER_KEY_BYTES)

  it('keeps a master key and gives the same bytes back, then forgets it', () => {
    const stored: Stored = { password: null }
    const store = binding(stored)
    expect(store.read('vault')).toBe('absent')
    expect(store.create('vault', key)).toBe('created')
    const read = store.read('vault')
    expect(typeof read !== 'string' && Buffer.from(read.key).equals(key)).toBe(true)
    expect(store.remove('vault')).toBe('removed')
    expect(store.remove('vault')).toBe('absent')
    expect(store.read('vault')).toBe('absent')
  })

  it('is unavailable when the credential store fails, for every operation', () => {
    const store = binding({ password: null, fail: true })
    expect(store.read('vault')).toBe('unavailable')
    expect(store.create('vault', key)).toBe('unavailable')
    expect(store.remove('vault')).toBe('unavailable')
  })

  it('is unavailable when the binding cannot be loaded', () => {
    const store = keyringMasterKeys(() => {
      throw new Error('Cannot find module')
    })
    expect(store.read('vault')).toBe('unavailable')
    expect(store.create('vault', key)).toBe('unavailable')
  })

  it.each([
    ['a shorter key', Buffer.alloc(MASTER_KEY_BYTES - 1).toString('base64')],
    ['a longer key', Buffer.alloc(MASTER_KEY_BYTES + 1).toString('base64')],
    ['text that is no key', 'not a key'],
  ])('does not give %s as a master key', (_name, password) => {
    expect(binding({ password }).read('vault')).toBe('unavailable')
  })
})

describe('making and discarding a vault', () => {
  it('makes no file when its master key cannot be made', () => {
    const path = scratch()
    const memory = memoryKeys()
    memory.fail('create')
    expect(createSecretVault({ path, keys: memory.keys })).toEqual({
      kind: 'unavailable',
      cause: 'key',
    })
    expect(existsSync(path)).toBe(false)
  })

  it('seals the secrets it is seeded with', () => {
    const path = scratch()
    const memory = memoryKeys()
    const result = createSecretVault({
      path,
      keys: memory.keys,
      seed: [{ key: KEY_A, secret: text(SECRET_A), configuredAt: null }],
    })
    if (result.kind !== 'open') throw new Error('the vault was not created')
    expect(readFileSync(path, 'utf8')).not.toContain(SECRET_A)
    expect(result.vault.use(KEY_A)).toEqual({ kind: 'secret', value: SECRET_A })
  })

  it('opens the vault that is already there, with the keys it was made with', () => {
    const path = scratch()
    const memory = memoryKeys()
    created(path, memory.keys).bind(KEY_A, text(SECRET_A), null)
    const again = createSecretVault({ path, keys: memory.keys })
    expect(again).toMatchObject({ kind: 'open', created: false })
    expect(memory.held.size).toBe(1)
    expect(createSecretVault({ path, keys: UNPROTECTED })).toEqual({
      kind: 'unavailable',
      cause: 'key',
    })
  })

  it('discarding a vault removes its file and its master key', () => {
    const path = scratch()
    const memory = memoryKeys()
    created(path, memory.keys)
    discardSecretVault({ path, keys: memory.keys })
    expect(existsSync(path)).toBe(false)
    expect(memory.held.size).toBe(0)
  })

  it('discarding a file that is no vault removes the file and touches no key', () => {
    const path = scratch()
    const memory = memoryKeys()
    created(scratch(), memory.keys)
    writeFileSync(path, '{"version":2,"bindings":[]}')
    discardSecretVault({ path, keys: memory.keys })
    expect(existsSync(path)).toBe(false)
    expect(memory.held.size).toBe(1)
  })
})

describe('the format before protection', () => {
  it('a version 2 file is corrupt for every key store and is not rewritten', () => {
    const path = scratch()
    const raw = JSON.stringify({
      version: 2,
      bindings: [
        {
          scope: { layer: 'official' },
          target: { owner: 'model', key: 'provider a' },
          purpose: 'model-send',
          secret: SECRET_A,
          life: 'active',
        },
      ],
    })
    writeFileSync(path, raw)
    for (const keys of [UNPROTECTED, memoryKeys().keys]) {
      expect(openSecretVault({ path, keys })).toEqual({ kind: 'unavailable', cause: 'corrupt' })
    }
    expect(readFileSync(path, 'utf8')).toBe(raw)
  })

  it.each([
    ['no identity', { version: 3, protection: 'none', bindings: [] }],
    [
      'an identity of another shape',
      { version: 3, vaultId: 'x', protection: 'none', bindings: [] },
    ],
    ['no protection', { version: 3, vaultId: 'A'.repeat(22), bindings: [] }],
    [
      'a protection it does not know',
      { version: 3, vaultId: 'A'.repeat(22), protection: 'file', bindings: [] },
    ],
  ])('a version 3 file with %s is corrupt', (_name, content) => {
    const path = scratch()
    writeFileSync(path, JSON.stringify(content))
    expect(openSecretVault({ path, keys: UNPROTECTED })).toEqual({
      kind: 'unavailable',
      cause: 'corrupt',
    })
  })
})

describe('reading many bindings in one pass', () => {
  const KEY_C = keyOf('provider c')
  const KEY_D = keyOf('provider d')
  const account = accountCodec.parse('acc_abcdefghjkmnpqrstvwxyz2345')
  const organization = organizationCodec.parse('org_abcdefghjkmnpqrstvwxyz2345')
  if (!account.ok || !organization.ok) throw new Error('fixture identity')
  const copied = { ...tenant(organization.value, account.value) } as TenantId

  function protectedVault() {
    const path = scratch()
    const memory = memoryKeys()
    const vault = created(path, memory.keys)
    vault.bind(KEY_A, text(SECRET_A), null)
    vault.bind(KEY_B, text(SECRET_B), null)
    vault.bind(KEY_C, text(SECRET_A), null)
    vault.revise(bindings =>
      bindings.map(item => {
        if (item.key.target.key === KEY_B.target.key) return { ...item, life: 'revoked' }
        if (item.key.target.key === KEY_C.target.key) return { ...item, life: 'unreadable' }
        return item
      }),
    )
    return { path, memory, vault }
  }

  it('answers every key as the single-key calls do', () => {
    const { vault } = protectedVault()
    const keys = [KEY_A, KEY_B, KEY_C, KEY_D]
    const described = vault.describeMany(keys)
    if (typeof described === 'string') throw new Error(`describeMany: ${described}`)
    const used = vault.useMany(keys)
    if (typeof used === 'string') throw new Error(`useMany: ${used}`)
    for (const key of keys) {
      expect(described.states.get(key)).toEqual(vault.describe(key))
      expect(used.items.get(key)).toEqual(vault.use(key))
    }
    expect(used.items.get(KEY_A)).toEqual({ kind: 'secret', value: SECRET_A })
    expect(used.items.get(KEY_B)).toBe('denied')
    expect(used.items.get(KEY_C)).toBe('unavailable')
    expect(used.items.get(KEY_D)).toBe('missing')
  })

  it('a batch reads the file once, and its master key once and only to use a secret', () => {
    const { memory, vault } = protectedVault()
    const keys = [KEY_A, KEY_B, KEY_C, KEY_D]
    const readsBefore = memory.reads()
    fsReads.count = 0
    expect(typeof vault.describeMany(keys)).toBe('object')
    expect(fsReads.count).toBe(1)
    expect(memory.reads() - readsBefore).toBe(0)

    const usedBefore = memory.reads()
    fsReads.count = 0
    expect(typeof vault.useMany(keys)).toBe('object')
    expect(fsReads.count).toBe(1)
    expect(memory.reads() - usedBefore).toBe(1)
  })

  it('a missing master key makes a batch of secrets unavailable, and its return makes it readable again', () => {
    const { memory, vault, path } = protectedVault()
    const keys = [KEY_A, KEY_B]
    const vaultId = fileOf(path).vaultId
    const held = memory.held.get(vaultId)
    if (held === undefined) throw new Error('fixture master key')
    memory.held.clear()
    expect(vault.useMany(keys)).toBe('unavailable')
    expect(vault.describeMany(keys)).toEqual({
      kind: 'states',
      states: new Map([
        [KEY_A, { kind: 'bound', life: 'active', configuredAt: null }],
        [KEY_B, { kind: 'bound', life: 'revoked', configuredAt: null }],
      ]),
    })
    memory.held.set(vaultId, held)
    const used = vault.useMany(keys)
    if (typeof used === 'string') throw new Error(`useMany: ${used}`)
    expect(used.items.get(KEY_A)).toEqual({ kind: 'secret', value: SECRET_A })
    expect(used.items.get(KEY_B)).toBe('denied')
  })

  it('follows the single-key rules for empty keys, unminted keys and a closed vault', () => {
    const { vault, path } = protectedVault()
    expect(vault.describeMany([])).toEqual({ kind: 'states', states: new Map() })
    expect(vault.useMany([])).toEqual({ kind: 'secrets', items: new Map() })

    const unminted: SecretBindingKey = { ...KEY_A, scope: { layer: 'tenant', tenant: copied } }
    expect(vault.describe(unminted)).toBe('denied')
    expect(vault.describeMany([unminted])).toBe('denied')
    const used = vault.useMany([unminted, KEY_A])
    if (typeof used === 'string') throw new Error(`useMany: ${used}`)
    expect(used.items.get(unminted)).toBe('denied')
    expect(used.items.get(KEY_A)).toEqual({ kind: 'secret', value: SECRET_A })

    const before = readFileSync(path, 'utf8')
    vault.close()
    expect(vault.describeMany([KEY_A])).toBe('denied')
    expect(vault.useMany([KEY_A])).toBe('denied')
    expect(readFileSync(path, 'utf8')).toBe(before)
  })
})

describe('the key store of this platform', () => {
  const keys = platformVaultKeys()
  // A HOME without a keychain, or a session that may not use one, has no usable store to test.
  const usable = keys.protection === 'os-keychain' && keys.store.read('A'.repeat(22)) === 'absent'

  it.runIf(process.platform !== 'darwin')('has none where no credential store is wired', () => {
    expect(keys).toEqual({ protection: 'none' })
  })

  it.runIf(process.platform === 'darwin')('is the keychain on macOS', () => {
    expect(keys.protection).toBe('os-keychain')
    expect(platformVaultKeys('linux')).toEqual({ protection: 'none' })
    expect(platformVaultKeys('win32')).toEqual({ protection: 'none' })
  })

  it.skipIf(!usable)(
    'keeps a vault readable across two openings, and forgets its key when the vault is discarded',
    () => {
      const path = scratch()
      const vault = created(path, keys)
      const { vaultId } = fileOf(path)
      try {
        expect(vault.bind(KEY_A, text(SECRET_A), null)).toBe('written')
        expect(readFileSync(path, 'utf8')).not.toContain(SECRET_A)
        const again = openSecretVault({ path, keys })
        if (again.kind !== 'open') throw new Error(`the vault did not open again: ${again.cause}`)
        expect(again.vault.use(KEY_A)).toEqual({ kind: 'secret', value: SECRET_A })
      } finally {
        discardSecretVault({ path, keys })
      }
      expect(existsSync(path)).toBe(false)
      if (keys.protection === 'os-keychain') expect(keys.store.read(vaultId)).toBe('absent')
    },
  )
})
