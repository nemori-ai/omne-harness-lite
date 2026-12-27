import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PROBES } from './tool-probes.mjs'

const memberDir = fileURLToPath(new URL('..', import.meta.url))
const DEFAULT_MANIFEST = join(memberDir, 'config', 'tool-release.json')
const BUILT_MATERIALS = join(memberDir, 'dist', 'storage-materials.json')
const ZERO = `sha256:${'0'.repeat(64)}`

function parseArgs(argv) {
  const [command, ...rest] = argv
  const opts = {}
  for (let i = 0; i < rest.length; i += 2) opts[rest[i]] = rest[i + 1]
  const unknown = Object.keys(opts).filter(key => key !== '--manifest')
  if ((command !== 'check' && command !== 'write') || unknown.length > 0)
    throw new Error('usage: tool-release.mjs <check|write> [--manifest <JSON path>]')
  return { command, manifestPath: opts['--manifest'] ?? DEFAULT_MANIFEST }
}

/** What an official Plugin says its tool is constructed with, and the same with every number halved. */
function officialProbes(tools) {
  const halved = construction =>
    JSON.parse(JSON.stringify(construction), (_key, value) =>
      typeof value === 'number' ? Math.ceil(value / 2) : value,
    )
  return [halved, construction => construction].map(of =>
    Object.fromEntries(tools.map(({ name, construction }) => [name, of(construction)])),
  )
}

async function compute() {
  const release = await import('../src/entry/tool-release-manifest.ts')
  const { officialTools } = await import('../src/official-declared.ts')
  const probes = officialProbes(officialTools()).map((own, at) => ({ ...own, ...PROBES[at] }))
  const roots = await release.locateReleasePackages(memberDir)
  const modules = await release.importReleaseModules(roots)
  const artifacts = await release.scanArtifacts(roots)
  const version = JSON.parse(readFileSync(join(memberDir, 'package.json'), 'utf8')).version
  const tree = value => {
    const read = release.constructionTree(value)
    if (read === undefined) throw new Error('probe construction is not JSON')
    return read
  }
  // The draft only fixes each asset's adoption; its definitions are placeholders.
  const placeholder = {
    digest: ZERO,
    gates: [{ id: 'invoke', title: '调用', default: 'ask', commands: [] }],
  }
  const draft = release.composeManifest({
    version,
    artifacts,
    modules,
    definitions: Object.fromEntries(release.RELEASE_TOOLS.map(tool => [tool.name, placeholder])),
  })
  const definitions = {}
  for (const entry of draft.entries) {
    const module = modules[entry.module.export]
    const governance = release.governanceOf(entry)
    const [first, ...others] = probes.map(probe =>
      release.releasedDefinition(module, governance, tree(probe[entry.asset.name])),
    )
    if (others.some(other => JSON.stringify(other) !== JSON.stringify(first)))
      throw new Error(`the ${entry.asset.name} definition depends on construction values`)
    definitions[entry.asset.name] = first
  }
  const manifest = release.composeManifest({ version, artifacts, modules, definitions })
  return { manifest, text: release.manifestText(manifest) }
}

function diff(expected, committed) {
  const out = []
  if (committed?.generation !== expected.generation) out.push('generation')
  if (JSON.stringify(committed?.artifacts) !== JSON.stringify(expected.artifacts)) {
    const files = artifacts =>
      (Array.isArray(artifacts) ? artifacts : []).flatMap(own =>
        (own?.files ?? []).map(f => [`${own.package}/${f.path}`, f.sha256]),
      )
    const was = new Map(files(committed?.artifacts))
    const now = files(expected.artifacts)
    for (const [path, sha] of now) if (was.get(path) !== sha) out.push(`artifact ${path}`)
    for (const path of was.keys())
      if (!now.some(([other]) => other === path)) out.push(`-artifact ${path}`)
  }
  for (const entry of expected.entries) {
    const other = (committed?.entries ?? []).find(e => e?.asset?.name === entry.asset.name)
    if (JSON.stringify(other) !== JSON.stringify(entry)) out.push(`entry ${entry.asset.name}`)
  }
  if (JSON.stringify(committed?.consumer) !== JSON.stringify(expected.consumer))
    out.push('consumer')
  return out
}

const TEXTS_MEASURED = join(
  memberDir,
  '../../.meta_harness/optimization/official-tools-use/bench/run/tool_lever.mjs',
)

/** Whoever changes what a model reads of a tool comes through here: say which readings are out of date. It never fails the write. */
function remindOfReadings() {
  if (!existsSync(TEXTS_MEASURED)) return
  try {
    execFileSync(process.execPath, [TEXTS_MEASURED, 'drift'], { stdio: 'inherit' })
  } catch {
    console.error('tool-release: whether the texts were measured could not be told')
  }
}

async function main(argv) {
  const { command, manifestPath } = parseArgs(argv)
  const { manifest, text } = await compute()
  if (command === 'write') {
    writeFileSync(manifestPath, text)
    // The build keeps the storage materials of the manifest it was made with, and the storage refuses any other.
    if (manifestPath === DEFAULT_MANIFEST && existsSync(BUILT_MATERIALS))
      execFileSync(process.execPath, [join(memberDir, 'scripts', 'storage-materials.mjs')], {
        stdio: 'inherit',
      })
    if (manifestPath === DEFAULT_MANIFEST) remindOfReadings()
    return 0
  }
  const committed = readFileSync(manifestPath, 'utf8')
  if (committed === text) {
    console.log(
      `tool-release: ok entries=${manifest.entries.length} artifacts=${manifest.artifacts.reduce((n, own) => n + own.files.length, 0)} generation=${manifest.generation}`,
    )
    return 0
  }
  let items
  try {
    items = diff(manifest, JSON.parse(committed))
  } catch {
    items = ['bytes manifest is not valid JSON']
  }
  if (items.length === 0) items = ['bytes manifest differs only in formatting']
  console.error(['tool-release: mismatch', ...items].join('\n'))
  return 1
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (error) {
  console.error(`tool-release: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
