// A code-signing identity of this Mac alone, so a locally built app keeps one identity across builds.
// The keychain trusts an app by its designated requirement: an ad-hoc signature makes that the hash of the
// code, so each build is a new app and macOS asks again for "omne Safe Storage". Signed by one certificate,
// every build is the same app, and the person allows it once.
//
//   node scripts/local-signing.ts   creates the identity in the login keychain when it is not there yet
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

/** The name the identity goes by; `OMNE_MAC_LOCAL_IDENTITY` names another one the person already has. */
export const LOCAL_IDENTITY = 'OMNE Local Code Signing'

type Run = (command: string, args: readonly string[]) => Readonly<{ code: number; out: string }>

const run: Run = (command, args) => {
  const done = spawnSync(command, [...args], { encoding: 'utf8' })
  return { code: done.status ?? 1, out: `${done.stdout ?? ''}${done.stderr ?? ''}` }
}

/** The identity a local build of this Mac signs with, if there is one: named, or the one this script made. */
export function localIdentity(
  env: Readonly<Record<string, string | undefined>>,
  listed: string,
): string | undefined {
  const named = env['OMNE_MAC_LOCAL_IDENTITY']?.trim()
  const wanted = named === undefined || named === '' ? LOCAL_IDENTITY : named
  return listed.includes(`"${wanted}"`) ? wanted : undefined
}

/**
 * Whether a packed app is signed again with the local identity: only on a Mac, only the app itself and not a
 * temporary slice of a universal build, and only where the configuration names no identity of its own (a
 * distribution build signs with its Developer ID instead).
 */
export function signsLocally(
  context: Readonly<{ platform: string; temporarySlice: boolean; configuredIdentity: unknown }>,
): boolean {
  return (
    context.platform === 'darwin' &&
    !context.temporarySlice &&
    (context.configuredIdentity === null || context.configuredIdentity === undefined)
  )
}

/** Signs the app with the local identity when there is one; says nothing and changes nothing when not. */
export function signWithLocalIdentity(
  app: string,
  env: Readonly<Record<string, string | undefined>>,
  runIt: Run = run,
): string | undefined {
  const identity = localIdentity(env, runIt('security', ['find-identity', '-p', 'codesigning']).out)
  if (identity === undefined) return undefined
  const signed = runIt('codesign', [
    '--force',
    '--deep',
    '--sign',
    identity,
    '--timestamp=none',
    app,
  ])
  if (signed.code !== 0) throw new Error(`codesign with ${identity} failed: ${signed.out.trim()}`)
  return identity
}

function create(): void {
  const listed = run('security', ['find-identity', '-p', 'codesigning']).out
  if (localIdentity({}, listed) !== undefined) {
    process.stdout.write(`${LOCAL_IDENTITY} is already in the keychain\n`)
    return
  }
  const dir = mkdtempSync(join(tmpdir(), 'omne-local-signing-'))
  try {
    const config = join(dir, 'cert.cnf')
    writeFileSync(
      config,
      [
        '[req]',
        'distinguished_name = dn',
        'x509_extensions = ext',
        'prompt = no',
        '[dn]',
        `CN = ${LOCAL_IDENTITY}`,
        '[ext]',
        'basicConstraints = critical,CA:false',
        'keyUsage = critical,digitalSignature',
        'extendedKeyUsage = critical,codeSigning',
      ].join('\n'),
    )
    const key = join(dir, 'key.pem')
    const cert = join(dir, 'cert.pem')
    const p12 = join(dir, 'identity.p12')
    const password = randomBytes(16).toString('hex')
    const steps: [string, string[]][] = [
      [
        'openssl',
        [
          'req',
          '-x509',
          '-newkey',
          'rsa:2048',
          '-nodes',
          '-days',
          '3650',
          '-keyout',
          key,
          '-out',
          cert,
          '-config',
          config,
        ],
      ],
      [
        'openssl',
        [
          'pkcs12',
          '-export',
          '-legacy',
          '-inkey',
          key,
          '-in',
          cert,
          '-out',
          p12,
          '-passout',
          `pass:${password}`,
        ],
      ],
      [
        'security',
        [
          'import',
          p12,
          '-k',
          join(homedir(), 'Library/Keychains/login.keychain-db'),
          '-P',
          password,
          '-T',
          '/usr/bin/codesign',
        ],
      ],
    ]
    for (const [command, args] of steps) {
      let done = run(command, args)
      // LibreSSL has no -legacy; its PKCS#12 is the legacy one already.
      if (done.code !== 0 && args.includes('-legacy'))
        done = run(
          command,
          args.filter(arg => arg !== '-legacy'),
        )
      if (done.code !== 0) throw new Error(`${command} failed: ${done.out.trim()}`)
    }
    process.stdout.write(
      `made ${LOCAL_IDENTITY} in the login keychain; local builds now sign with it. ` +
        'The first start of a build signed this way asks once for "omne Safe Storage": choose Always Allow.\n',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  if (process.platform !== 'darwin') {
    process.stderr.write('local-signing: only a Mac signs local builds\n')
    process.exit(2)
  }
  create()
}
