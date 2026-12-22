// node scripts/build.ts: compiles the host against the system's WebKit and puts its app together in out/.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { HOST_PROTOCOL, HOST_PROTOCOL_KEY } from '@omne-harness/browser-host-local/host-protocol'
import { build } from 'vite'

export const appDir = resolve(import.meta.dirname, '..')
export const PRODUCT_NAME = 'Omne Agent Browser'
const BUNDLE_ID = 'ai.nemori.omne.agent-browser'
/** The first system whose engine takes a proxy per identity. */
const SYSTEM = '14.0'
const ARCH = { arm64: 'arm64', x64: 'x86_64' }[process.arch as 'arm64' | 'x64']
export const outDir = join(appDir, 'out', process.arch === 'arm64' ? 'mac-arm64' : 'mac')
export const appPath = join(outDir, `${PRODUCT_NAME}.app`)

const scriptsDir = join(appDir, 'dist')

const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${BUNDLE_ID}</string>
<key>CFBundleName</key><string>${PRODUCT_NAME}</string>
<key>CFBundleExecutable</key><string>${PRODUCT_NAME}</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.0.0</string>
<key>LSMinimumSystemVersion</key><string>${SYSTEM}</string>
<key>LSUIElement</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>
<key>${HOST_PROTOCOL_KEY}</key><integer>${String(HOST_PROTOCOL)}</integer>
</dict></plist>
`

async function buildPageScripts(): Promise<void> {
  rmSync(scriptsDir, { recursive: true, force: true })
  for (const name of ['isolated', 'page'])
    await build({
      root: appDir,
      configFile: false,
      logLevel: 'warn',
      build: {
        outDir: scriptsDir,
        emptyOutDir: false,
        minify: true,
        target: 'safari17',
        lib: {
          entry: join(appDir, 'src', 'page', `${name}.ts`),
          formats: ['iife'],
          name: `omne_${name}`,
          fileName: () => `${name}.js`,
        },
      },
    })
}

export async function buildHost(): Promise<void> {
  const contents = join(appPath, 'Contents')
  rmSync(appPath, { recursive: true, force: true })
  for (const name of ['MacOS', 'Resources']) mkdirSync(join(contents, name), { recursive: true })
  await buildPageScripts()
  for (const name of ['isolated.js', 'page.js'])
    copyFileSync(join(scriptsDir, name), join(contents, 'Resources', name))
  writeFileSync(join(contents, 'Info.plist'), plist)
  const native = join(appDir, 'native')
  const sources = readdirSync(native)
    .filter(name => name.endsWith('.swift'))
    .map(name => join(native, name))
  const executable = join(contents, 'MacOS', PRODUCT_NAME)
  const target = `${ARCH}-apple-macos${SYSTEM}`
  const run = (command: string, args: readonly string[]) =>
    execFileSync(command, [...args], { stdio: 'inherit' })
  run('xcrun', ['swiftc', '-O', '-target', target, ...sources, '-o', executable])
  run('codesign', ['--force', '--options', 'runtime', '--sign', '-', appPath])
}

if (import.meta.main) {
  if (process.platform === 'darwin') await buildHost()
  else {
    await buildPageScripts()
    process.stdout.write('agent-browser: the host builds on macOS only; built the page scripts\n')
  }
}
