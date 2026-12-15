// node scripts/build.ts: bundles the entry and the preload into dist/app, the only directory electron-builder packs.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { join, resolve } from 'node:path'
import { build } from 'vite'

export const appDir = resolve(import.meta.dirname, '..')
export const bundleDir = join(appDir, 'dist', 'app')
export const PRODUCT_NAME = 'Omne Agent Browser'

const external = ['electron', ...builtinModules.flatMap(name => [name, `node:${name}`])]

/** A sandboxed preload can only be CommonJS; the entry is an ES module. */
const bundle = (entry: string, format: 'es' | 'cjs', fileName: string) =>
  build({
    root: appDir,
    configFile: false,
    logLevel: 'warn',
    build: {
      outDir: bundleDir,
      emptyOutDir: false,
      minify: false,
      target: 'node22',
      lib: { entry: join(appDir, 'src', entry), formats: [format], fileName: () => fileName },
      rollupOptions: { external },
    },
  })

if (import.meta.main) {
  rmSync(bundleDir, { recursive: true, force: true })
  mkdirSync(bundleDir, { recursive: true })
  await bundle('main.ts', 'es', 'main.js')
  await bundle('preload.ts', 'cjs', 'preload.cjs')
  writeFileSync(
    join(bundleDir, 'package.json'),
    `${JSON.stringify({ name: 'omne-agent-browser', productName: PRODUCT_NAME, version: '0.0.0', type: 'module', main: 'main.js' }, null, 2)}\n`,
  )
}
