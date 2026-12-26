// Builds the server into a few hundred files that share their code: a process then opens those, not thousands.
// Usage: node scripts/server-bundle.mjs (after tsc wrote dist)
import { readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { canonicalDigest } from '@omne-harness/tool'
import { app, built, bundled, dist, recorded } from './bundling.mjs'

const { BUNDLE_DIRECTORY, BUNDLE_ENTRIES, BUNDLE_RECORD } = await built('running-code.js')
const { locateReleasePackages, RELEASE_ENTRY_FILE, scanArtifacts } = await built(
  'entry/tool-release-manifest.js',
)
const outdir = join(dist, BUNDLE_DIRECTORY)
const INSTALLED = join(dist, 'installed.js')

/** What an extension or the tool release may ask for by name: what the server's own packages give, their test doubles aside. */
function modulesByName() {
  const names = Object.keys(
    JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')).dependencies,
  )
  return names
    .filter(name => /^@(omne-harness|deepseek-ai)\//.test(name))
    .flatMap(name => {
      const manifest = join(realpathSync(join(app, 'node_modules', name)), 'package.json')
      const { exports } = JSON.parse(readFileSync(manifest, 'utf8'))
      return Object.entries(exports ?? {})
        .filter(
          ([path, { import: own, default: any = own }]) =>
            any && !/testing|conformance|\*/.test(path),
        )
        .map(([path]) => `${name}${path.slice(1)}`)
    })
}

/** Modules by name that are loaded together: each name on its own would split the bundle once more for everybody. */
const together = (names, from = name => name) => `
${names.map((name, at) => `import * as m${at} from ${JSON.stringify(from(name))}`).join('\n')}
export default { ${names.map((name, at) => `${JSON.stringify(name)}: m${at}`).join(', ')} }
`
const roots = await locateReleasePackages(app)
const released = Object.keys(roots)
const others = modulesByName().filter(name => !released.includes(name))
const sources = {
  'omne:released': together(released, name => join(roots[name], RELEASE_ENTRY_FILE)),
  'omne:others': together(others),
  [INSTALLED]: `
const released = new Set(${JSON.stringify(released)})
const others = new Set(${JSON.stringify(others)})
export const bundledRelease = ${JSON.stringify(canonicalDigest(await scanArtifacts(roots)))}
export const installed = async name => {
  if (released.has(name)) return (await import('omne:released')).default[name]
  return others.has(name) ? (await import('omne:others')).default[name] : import(name)
}
`,
}
/** What the server asks for by name is what is built in. */
const byName = {
  name: 'by-name',
  setup(building) {
    building.onResolve({ filter: /^omne:(released|others)$/ }, ({ path }) => ({
      path,
      namespace: 'by-name',
    }))
    const given = ({ path }) =>
      sources[path] && { contents: sources[path], resolveDir: dist, loader: 'js' }
    building.onLoad({ filter: /./, namespace: 'by-name' }, given)
    building.onLoad({ filter: /[\\/]installed\.js$/ }, given)
  },
}

rmSync(outdir, { recursive: true, force: true })
const files = await bundled(outdir, {
  entryPoints: Object.fromEntries(
    Object.entries(BUNDLE_ENTRIES).map(([name, file]) => [name, join(dist, file)]),
  ),
  outdir,
  splitting: true,
  before: [byName],
})
writeFileSync(join(dist, BUNDLE_RECORD), `${JSON.stringify({ inputs: recorded(files) })}\n`)
