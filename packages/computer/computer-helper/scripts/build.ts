// node scripts/build.ts [--trial [--first-here]]: compiles the helper and puts its app together. `--trial` signs it as the
// hand of the testbed, which has both permissions here: for tests, never for a release. `--first-here`, once on a machine
// that gave it none yet, makes the identity to give them to.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { HELPER, signApp, TRIAL, type Signing } from './signing.ts'

const root = resolve(import.meta.dirname, '..')
const native = join(root, 'native')

export const appPath = (as: Signing): string => join(root, as.directory, `${as.name}.app`)

const plist = ({ name, bundle }: Signing) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${bundle}</string>
<key>CFBundleName</key><string>${name}</string>
<key>CFBundleExecutable</key><string>${name}</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.0.0</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>LSUIElement</key><true/>
</dict></plist>
`

const partsWith = (isWanted: (name: string) => boolean) =>
  readdirSync(native)
    .filter(name => name.endsWith('.swift') && isWanted(name))
    .map(name => join(native, name))

function buildApp(app: string, as: Signing, sources: readonly string[], first = false): string {
  const contents = join(app, 'Contents')
  rmSync(app, { recursive: true, force: true })
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  writeFileSync(join(contents, 'Info.plist'), plist(as))
  const executable = join(contents, 'MacOS', as.name)
  execFileSync(
    'xcrun',
    [
      'swiftc',
      '-O',
      '-import-objc-header',
      join(native, 'display.h'),
      ...sources,
      '-o',
      executable,
    ],
    { stdio: 'inherit' },
  )
  signApp(app, as, first)
  return executable
}

export const buildHelper = (as: Signing, first = false): string =>
  buildApp(
    appPath(as),
    as,
    partsWith(() => true),
    first,
  )

/** A program of the tests with the parts of the helper in it, under the identity the person gave the permissions to: they
 * give them once, and nothing that merely runs the tests needs any. Answers where the program is. */
export const buildTrial = (place: string, main: string): string =>
  buildApp(join(place, `${TRIAL.name}.app`), TRIAL, [
    ...partsWith(name => name !== 'main.swift'),
    join(root, 'tests', main),
  ])

if (import.meta.main) {
  if (process.platform !== 'darwin')
    process.stdout.write('the helper is built on macOS only: skipped\n')
  else {
    const asked = new Set(process.argv.slice(2))
    buildHelper(asked.has('--trial') ? TRIAL : HELPER, asked.has('--first-here'))
  }
}
