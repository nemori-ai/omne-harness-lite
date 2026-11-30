import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { inventory } from './index.ts'

export const IDENTITY_FILE = 'omne-identity.json'

export type ArtifactIdentity = Readonly<{
  product: string
  version: string
  commit: string
  build: string
  protocols: readonly string[]
}>

type Manifest = Readonly<{
  name: string
  version: string
  dependencies?: Readonly<Record<string, string>>
  exports?: unknown
}>

const manifestOf = (root: string): Manifest =>
  JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Manifest

/** What `defineProtocol` made among the exports of these modules, as `<name>/v<major>`, sorted. */
export function protocolsIn(modules: readonly Readonly<Record<string, unknown>>[]): string[] {
  const found = new Set<string>()
  for (const module of modules)
    for (const value of Object.values(module)) {
      if (typeof value !== 'object' || value === null) continue
      const name: unknown = Reflect.get(value, 'name')
      const major: unknown = Reflect.get(value, 'major')
      const operations: unknown = Reflect.get(value, 'operations')
      if (typeof name === 'string' && typeof major === 'number' && typeof operations === 'object')
        found.add(`${name}/v${String(major)}`)
    }
  return [...found].sort()
}

/** The protocol contracts the app reaches through its own packages, each imported where it is linked. */
async function protocolModules(app: string): Promise<Readonly<Record<string, unknown>>[]> {
  const seen = new Set<string>([realpathSync(app)])
  const protocols = new Map<string, string>()
  const queue = [realpathSync(app)]
  for (let root = queue.shift(); root !== undefined; root = queue.shift())
    for (const name of Object.keys(manifestOf(root).dependencies ?? {})) {
      if (!name.startsWith('@omne-harness/')) continue
      const linked = realpathSync(join(root, 'node_modules', ...name.split('/')))
      if (name.endsWith('-protocol') || name === '@omne-harness/public-contract')
        protocols.set(name, linked)
      if (!seen.has(linked)) {
        seen.add(linked)
        queue.push(linked)
      }
    }
  return Promise.all(
    [...protocols].map(async ([name, root]) => {
      const exports = Reflect.get(Object(manifestOf(root).exports), '.')
      const entry: unknown = Reflect.get(Object(exports), 'import')
      if (typeof entry !== 'string') throw new Error(`${name} has no import entry`)
      return (await import(pathToFileURL(join(root, entry)).href)) as Record<string, unknown>
    }),
  )
}

/** The build number: a digest of what the built directory holds, the identity file aside. */
export async function buildOf(dist: string): Promise<string> {
  const entries = (await inventory(dist)).filter(entry => entry.path !== IDENTITY_FILE)
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex')
}

function commitOf(app: string): string {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: app, encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
}

/** Writes `omne-identity.json` into the built directory of an app and answers what it wrote. */
export async function writeIdentity(
  input: Readonly<{ app: string; dist: string; commit?: string }>,
): Promise<ArtifactIdentity> {
  const manifest = manifestOf(input.app)
  const identity: ArtifactIdentity = {
    product: manifest.name,
    version: manifest.version,
    commit: input.commit ?? commitOf(input.app),
    build: await buildOf(input.dist),
    protocols: protocolsIn(await protocolModules(input.app)),
  }
  writeFileSync(join(input.dist, IDENTITY_FILE), `${JSON.stringify(identity, null, 2)}\n`)
  return identity
}

/** node src/identity.ts --app <app> --dist <built directory>; `OMNE_BUILD_COMMIT` names the commit when given. */
export async function main(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<string> {
  const { values } = parseArgs({
    args: [...argv],
    options: { app: { type: 'string' }, dist: { type: 'string' } },
    strict: true,
  })
  if (values.app === undefined || values.dist === undefined)
    throw new Error('--app and --dist are required')
  const commit = env['OMNE_BUILD_COMMIT']
  const written = await writeIdentity({
    app: values.app,
    dist: values.dist,
    ...(commit === undefined || commit === '' ? {} : { commit }),
  })
  return `${JSON.stringify(written)}\n`
}

if (import.meta.main)
  main(process.argv.slice(2), process.env).then(
    text => void process.stdout.write(text),
    (error: unknown) => {
      process.stderr.write(`identity: ${error instanceof Error ? error.message : String(error)}\n`)
      process.exitCode = 1
    },
  )
