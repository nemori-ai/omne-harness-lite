// node scripts/build.ts: compiles the programs of the testbed and puts their apps together in out/.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { HAND_IDENTITY, signHand } from './identity.ts'

const root = resolve(import.meta.dirname, '..')
export const outDir = join(root, 'out')

type App = Readonly<{ name: string; bundle: string; source: string; hidden: boolean }>

export const HAND: App = { ...HAND_IDENTITY, source: 'hand', hidden: true }
export const WINDOWS: readonly App[] = ['Person', 'Subject'].map(name => ({
  name: `Testbed ${name}`,
  bundle: `ai.nemori.omne.testbed.${name.toLowerCase()}`,
  source: 'window',
  hidden: false,
}))

export const appPath = (app: App): string => join(outDir, `${app.name}.app`)

const plist = ({ name, bundle, hidden }: App) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${bundle}</string>
<key>CFBundleName</key><string>${name}</string>
<key>CFBundleExecutable</key><string>${name}</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>LSUIElement</key><${String(hidden)}/>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
`

const swiftIn = (directory: string) =>
  readdirSync(join(root, 'native', directory))
    .filter(name => name.endsWith('.swift'))
    .map(name => join(root, 'native', directory, name))

function buildApp(app: App): void {
  const contents = join(appPath(app), 'Contents')
  rmSync(appPath(app), { recursive: true, force: true })
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  writeFileSync(join(contents, 'Info.plist'), plist(app))
  const executable = join(contents, 'MacOS', app.name)
  const sources = [...swiftIn('common'), ...swiftIn(app.source)]
  execFileSync('xcrun', ['swiftc', '-O', ...sources, '-o', executable], { stdio: 'inherit' })
  if (app === HAND) signHand(appPath(app))
  else execFileSync('codesign', ['--force', '--sign', '-', appPath(app)], { stdio: 'inherit' })
}

if (import.meta.main) {
  if (process.platform === 'darwin') for (const app of [HAND, ...WINDOWS]) buildApp(app)
  else process.stdout.write('the testbed is built on macOS only: skipped\n')
}
