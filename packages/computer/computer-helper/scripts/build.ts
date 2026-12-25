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

export function buildHelper(as: Signing, first = false): void {
  const contents = join(appPath(as), 'Contents')
  rmSync(appPath(as), { recursive: true, force: true })
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  writeFileSync(join(contents, 'Info.plist'), plist(as))
  const sources = readdirSync(native)
    .filter(name => name.endsWith('.swift'))
    .map(name => join(native, name))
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
  signApp(appPath(as), as, first)
}

if (import.meta.main) {
  if (process.platform !== 'darwin')
    process.stdout.write('the helper is built on macOS only: skipped\n')
  else {
    const asked = new Set(process.argv.slice(2))
    buildHelper(asked.has('--trial') ? TRIAL : HELPER, asked.has('--first-here'))
  }
}
