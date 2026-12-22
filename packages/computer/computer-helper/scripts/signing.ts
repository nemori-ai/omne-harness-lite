import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** The system keeps the permissions a person gave under this bundle and this certificate, and asks anew when either changes. */
export type Signing = Readonly<{
  directory: string
  name: string
  bundle: string
  certificate: string
  /** Where its keychain is, outside the login one: signing asks nobody for a password. */
  keys: string
  /** Whether a machine without the certificate makes one, as it has given this program no permission yet. */
  madeHere: boolean
}>

const support = join(homedir(), 'Library', 'Application Support')

export const HELPER: Signing = {
  directory: 'release',
  name: 'omne',
  bundle: 'ai.nemori.omne.computer-helper',
  certificate: 'omne computer helper',
  keys: join(support, 'omne-signing', 'computer-helper'),
  madeHere: true,
}

export const TRIAL: Signing = {
  directory: 'trial',
  name: 'OMNE Trial Helper',
  bundle: 'ai.nemori.trial.helper',
  certificate: 'OMNE Trial Signing',
  keys: join(support, 'omne-testbed', 'signing'),
  madeHere: false,
}

const keychainOf = (as: Signing) =>
  join(as.keys, as.madeHere ? 'signing.keychain-db' : 'trial.keychain-db')
/** The list of keychains `codesign` looks through is kept by home directory; this one names only ours. */
const environmentOf = (as: Signing) => ({ ...process.env, HOME: join(as.keys, 'home') })

const request = (name: string) => `[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = ${name}
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
`

/** Its key never leaves the new keychain, and the keychain of the login user is not touched. */
function makeCertificate(as: Signing): void {
  const at = (name: string) => join(as.keys, name)
  const [keychain, password] = [keychainOf(as), randomBytes(16).toString('hex')]
  const security = (...args: readonly string[]) =>
    execFileSync('security', [...args], {
      env: environmentOf(as),
      stdio: ['ignore', 'ignore', 'inherit'],
    })
  const openssl = (...args: readonly string[]) =>
    execFileSync('/usr/bin/openssl', [...args], { stdio: ['ignore', 'ignore', 'pipe'] })
  // Without its password, what an attempt cut short left here opens nothing.
  rmSync(as.keys, { recursive: true, force: true })
  mkdirSync(at('home/Library/Preferences'), { recursive: true, mode: 0o700 })
  try {
    writeFileSync(at('request'), request(as.certificate))
    writeFileSync(at('key.pem'), '', { mode: 0o600 })
    writeFileSync(at('identity.p12'), '', { mode: 0o600 })
    openssl(
      ...[
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '3650',
        '-config',
        at('request'),
      ],
      ...['-keyout', at('key.pem'), '-out', at('cert.pem')],
    )
    openssl(
      ...['pkcs12', '-export', '-inkey', at('key.pem'), '-in', at('cert.pem')],
      ...['-out', at('identity.p12'), '-passout', `pass:${password}`],
    )
    security('create-keychain', '-p', password, keychain)
    security('set-keychain-settings', keychain)
    security('unlock-keychain', '-p', password, keychain)
    security(
      'import',
      at('identity.p12'),
      '-k',
      keychain,
      '-P',
      password,
      '-T',
      '/usr/bin/codesign',
    )
    const users = 'apple-tool:,apple:,codesign:'
    security('set-key-partition-list', '-S', users, '-s', '-k', password, keychain)
    security('list-keychains', '-d', 'user', '-s', keychain)
    writeFileSync(at('pass'), password, { mode: 0o600 })
  } finally {
    for (const name of ['request', 'key.pem', 'identity.p12']) rmSync(at(name), { force: true })
  }
}

export function signApp(app: string, as: Signing): void {
  const password = join(as.keys, 'pass')
  if (!existsSync(password)) {
    if (!as.madeHere)
      throw new Error(
        `no signing keychain at ${as.keys}: the permissions the person gave would be lost`,
      )
    makeCertificate(as)
  }
  const unlock = ['unlock-keychain', '-p', readFileSync(password, 'utf8').trim(), keychainOf(as)]
  execFileSync('security', unlock, { stdio: 'inherit' })
  execFileSync('codesign', ['--force', '--sign', as.certificate, '--timestamp=none', app], {
    stdio: 'inherit',
    env: environmentOf(as),
  })
}
