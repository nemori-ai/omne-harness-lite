// node scripts/build.ts [--own-screen]: compiles the programs of the testbed into out/, or only what those trials need.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { compile, SYSTEM } from '@omne-harness/computer-helper/compile'
import { signApp, TRIAL } from '@omne-harness/computer-helper/signing'
import {
  appPath,
  BOXES,
  CANVAS,
  DESKS,
  EAGER,
  ENGINE,
  FORWARD,
  HAND,
  MODERN,
  PERSON,
  SUBJECT,
  SURFACE,
  type App,
} from '../src/apps.ts'
import { DISPLAYS, EDGES, LOAD, OUTSIDE } from '../src/outside.ts'

const root = resolve(import.meta.dirname, '..')

const plist = ({ name, bundle, hidden }: App) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${bundle}</string>
<key>CFBundleName</key><string>${name}</string>
<key>CFBundleExecutable</key><string>${name}</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSMinimumSystemVersion</key><string>${SYSTEM}</string>
<key>LSUIElement</key><${String(hidden)}/>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
`

/** What each takes of the common parts; whoever is not named takes them all. */
const COMMON: Readonly<Record<string, (name: string) => boolean>> = {
  boxes: name => name.endsWith('card.swift'),
  desk: () => false,
  canvas: () => false,
  surface: () => false,
}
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
  const sources = [
    ...swiftIn('common').filter(name => COMMON[app.source]?.(name) ?? true),
    ...swiftIn(app.source),
  ]
  compile(sources, executable)
  if (app === HAND) signApp(appPath(app), TRIAL)
  else signFreely(appPath(app))
}
const signFreely = (app: string) =>
  execFileSync('codesign', ['--force', '--sign', '-', app], { stdio: 'inherit' })

/** Compiled once: the others differ by what they are called alone. */
function buildDesks(): void {
  const [first, ...rest] = [...DESKS, EAGER] as unknown as [App, ...App[]]
  buildApp(first)
  for (const app of rest) {
    const contents = join(appPath(app), 'Contents')
    rmSync(appPath(app), { recursive: true, force: true })
    mkdirSync(join(contents, 'MacOS'), { recursive: true })
    writeFileSync(join(contents, 'Info.plist'), plist(app))
    cpSync(join(appPath(first), 'Contents/MacOS', first.name), join(contents, 'MacOS', app.name))
    signFreely(appPath(app))
  }
}

/** The engine as it was downloaded, under a name and an identity of its own. */
function buildEngine(): void {
  const made = appPath(ENGINE)
  const engine = createRequire(import.meta.url)('electron') as string
  rmSync(made, { recursive: true, force: true })
  // Nothing is copied where the disk can share it.
  execFileSync('cp', ['-cR', resolve(dirname(engine), '../..'), made])
  const executable = ENGINE.name.replaceAll(' ', '')
  renameSync(join(made, 'Contents/MacOS/Electron'), join(made, 'Contents/MacOS', executable))
  const said = {
    CFBundleIdentifier: ENGINE.bundle,
    CFBundleName: ENGINE.name,
    CFBundleDisplayName: ENGINE.name,
    CFBundleExecutable: executable,
  }
  for (const [key, value] of Object.entries(said))
    execFileSync('plutil', ['-replace', key, '-string', value, join(made, 'Contents/Info.plist')])
  cpSync(join(root, 'native', ENGINE.source), join(made, 'Contents/Resources/app'), {
    recursive: true,
  })
  signFreely(made)
}
/** Programs without a window, that whoever runs the trials starts by themselves. */
function buildTools(): void {
  mkdirSync(dirname(OUTSIDE), { recursive: true })
  compile(swiftIn('outside'), OUTSIDE)
  compile(swiftIn('load'), LOAD)
  compile(swiftIn('edges'), EDGES)
  compile(swiftIn('displays'), DISPLAYS, join(root, '../computer-helper/native/display.h'))
}

if (import.meta.main) {
  const own = process.argv.includes('--own-screen')
  if (process.platform === 'darwin') {
    // Building the driver anew asks for nothing: it is signed as before. It is left alone where it is not needed.
    for (const app of own
      ? [BOXES, CANVAS, SURFACE]
      : [HAND, PERSON, SUBJECT, FORWARD, MODERN, BOXES, CANVAS, SURFACE])
      buildApp(app)
    buildDesks()
    buildEngine()
    buildTools()
  } else process.stdout.write('the testbed is built on macOS only: skipped\n')
}
