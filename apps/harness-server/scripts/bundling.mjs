// What every file this build makes out of modules shares: how a module of it finds its own address and its native packages.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { findPackageJSON } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

export const app = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'))
export const dist = join(app, 'dist')

/** Packages that find a file of machine code from where their own files are: they stay as they are installed. */
const NATIVE = ['@napi-rs/keyring', 'node-pty', 'node-screenshots', 'sharp']

/** Imports a module this build already wrote. */
export const built = file => import(pathToFileURL(join(dist, file)).href)

export const digestOf = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const portable = path => path.split(sep).join('/')
const readJson = file => JSON.parse(readFileSync(file, 'utf8'))

const packages = new Map()
/** The package a folder belongs to: where it starts, and how the files of this folder are read. */
function packageOf(folder) {
  if (packages.has(folder)) return packages.get(folder)
  const manifest = join(folder, 'package.json')
  const said = existsSync(manifest) ? readJson(manifest) : {}
  // A folder inside a package may hold a manifest that only says how its files are read.
  const outer = said.name === undefined ? packageOf(dirname(folder)) : { root: folder }
  const found = { root: outer.root, type: said.type ?? outer.type }
  packages.set(folder, found)
  return found
}

/** The folder of a package as another one has it; none for an optional one that is not installed. */
function folderOf(name, from) {
  try {
    return dirname(realpathSync(findPackageJSON(name, pathToFileURL(join(from, 'package.json')))))
  } catch {
    return undefined
  }
}

/** How the app reaches each package it is installed with, by the package's folder: the names of the packages on the way. */
function reachedFrom(root) {
  const ways = new Map([[root, []]])
  for (const [folder, way] of ways) {
    const { dependencies, optionalDependencies, peerDependencies } = readJson(
      join(folder, 'package.json'),
    )
    for (const name of Object.keys({
      ...dependencies,
      ...optionalDependencies,
      ...peerDependencies,
    })) {
      const next = folderOf(name, folder)
      if (next !== undefined && !ways.has(next)) ways.set(next, [...way, name])
    }
  }
  return ways
}

const ADDRESS = 'omne:address'
const OWN_ADDRESS = /\bimport\.meta\.(url|resolve)\b/

/** An installed release lays its packages out in other folders than a checkout, so a package is found by the names on the way to it. */
const addressSource = outdir => `
import { realpathSync } from 'node:fs'
import { createRequire, findPackageJSON } from 'node:module'
import { dirname, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
const roots = new Map([['', new URL(${JSON.stringify(`${portable(relative(outdir, app))}/`)}, __bundle).href]])
function rootOf(way) {
  const key = way.join(' ')
  if (!roots.has(key)) {
    const found = findPackageJSON(way.at(-1), rootOf(way.slice(0, -1)) + 'package.json')
    roots.set(key, pathToFileURL(dirname(realpathSync(found)) + sep).href)
  }
  return roots.get(key)
}
export const addressOf = (way, path) => new URL(path, rootOf(way)).href
export const requireFrom = (way, path) => createRequire(addressOf(way, path))
/** Finds by name what require would: the files of a package that are named by their path are the same ones. */
export const resolveFrom = address => name => pathToFileURL(createRequire(address).resolve(name)).href
`

/** Every module goes on saying the address of its own file, and native packages load from where they are installed. */
function ownAddress(outdir) {
  const ways = reachedFrom(app)
  const native = new RegExp(
    `^(${NATIVE.map(name => name.replace('/', String.raw`\/`)).join('|')})$`,
  )
  const placeOf = (file, query = '') => {
    const { root } = packageOf(dirname(file))
    const way = ways.get(root)
    if (way === undefined) throw new Error(`no package the app is installed with leads to ${file}`)
    return `${JSON.stringify(way)}, ${JSON.stringify(encodeURI(portable(relative(root, file))) + query)}`
  }
  return {
    name: 'own-address',
    setup(building) {
      building.onResolve({ filter: /^omne:address$/ }, ({ path }) => ({ path, namespace: 'omne' }))
      building.onLoad({ filter: /./, namespace: 'omne' }, () => ({
        contents: addressSource(outdir),
        resolveDir: app,
      }))
      building.onResolve({ filter: native }, ({ path, importer }) => ({
        path,
        namespace: 'native',
        pluginData: placeOf(importer),
      }))
      building.onLoad({ filter: /./, namespace: 'native' }, ({ path, pluginData }) => ({
        contents: `module.exports = require('${ADDRESS}').requireFrom(${pluginData})(${JSON.stringify(path)})`,
      }))
      building.onLoad({ filter: /\.[cm]?js$/, namespace: 'file' }, ({ path, suffix }) => {
        const source = readFileSync(path, 'utf8').replace(/^#!.*/, '')
        if (OWN_ADDRESS.test(source))
          return {
            contents: `import { addressOf as __addressOf, resolveFrom as __resolveFrom } from '${ADDRESS}';const __ownAddress = __addressOf(${placeOf(path, suffix)}), __ownResolve = __resolveFrom(__ownAddress);${source}`,
          }
        const isModule = path.endsWith('.mjs') || packageOf(dirname(path)).type === 'module'
        if ((!isModule || path.endsWith('.cjs')) && /\b__(dirname|filename)\b/.test(source))
          return {
            contents: `var __filename = require('node:url').fileURLToPath(require('${ADDRESS}').addressOf(${placeOf(path)})), __dirname = require('node:path').dirname(__filename);${source}`,
          }
        return undefined
      })
    },
  }
}

/** The main file of jsonc-parser is UMD, whose inner requires no bundler follows: its own ESM build of the same version stands in. */
const jsoncParser = {
  name: 'jsonc-parser',
  setup(building) {
    building.onResolve({ filter: /^jsonc-parser$/ }, ({ resolveDir }) =>
      building.resolve('jsonc-parser/lib/esm/main.js', { kind: 'import-statement', resolveDir }),
    )
  },
}

/** What a module may say of itself and the bundle answers: anything else would answer for the bundle's file. */
function refuseOtherAddresses(files) {
  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    const said = /\bimport\.meta\.(?!(?:url|resolve)\b)\w+/.exec(source)
    if (said !== null) throw new Error(`${file} says ${said[0]}, which a bundle cannot answer`)
    if (file.includes(`${sep}node_modules${sep}`) && /require\([^)]*\.node['"`]\s*\)/.test(source))
      throw new Error(`${file} loads machine code: name its package among the native ones`)
  }
}

/** Bundles for this Node into a folder of dist, and answers what went in: every file by its address on this disk. */
export async function bundled(outdir, { before = [], ...options }) {
  const { metafile } = await build({
    absWorkingDir: dist,
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    // The files Node itself would load.
    mainFields: ['main'],
    plugins: [...before, ownAddress(outdir), jsoncParser],
    define: { 'import.meta.url': '__ownAddress', 'import.meta.resolve': '__ownResolve' },
    // CommonJS dependencies require Node's own modules.
    banner: {
      js: "import { createRequire as __createRequire } from 'node:module'; const __bundle = import.meta.url; const require = __createRequire(__bundle);",
    },
    metafile: true,
    logLevel: 'warning',
    ...options,
  })
  const files = Object.keys(metafile.inputs)
    .filter(input => existsSync(resolve(dist, input)))
    .map(input => resolve(dist, input))
  refuseOtherAddresses(files)
  return files
}

/** The digests of our own files that went in, by path from dist. What others published never changes where it is installed. */
export const recorded = files =>
  Object.fromEntries(
    files
      .filter(file => !file.includes(`${sep}node_modules${sep}`))
      .map(file => [portable(relative(dist, file)), digestOf(file)]),
  )
