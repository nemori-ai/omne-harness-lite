import { execFile, spawnSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'
import { outsideWords } from '@omne-harness/cli'
import { build } from 'esbuild'
import type { Snapshot } from './snapshot.ts'
import { licencesOf } from './third-party.ts'
import { declarationsOf } from './types.ts'

const MEMBER = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TREE = resolve(MEMBER, '../..')

/** The two places that can read a registry whole: the release tree's test row and the desktop's own client tree. */
const DUMPS = [
  ['server', 'apps/harness-server', 'slow', 'tests/rows/plugin-server/registry-dump.spec.ts'],
  ['client', 'apps/desktop', 'fast', 'tests/every-point.spec.tsx'],
] as const

function run(command: string, args: readonly string[], cwd: string): string {
  const ran = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (ran.status !== 0) throw new Error(`${command} ${args.join(' ')}:\n${ran.stdout}${ran.stderr}`)
  return ran.stdout.trim()
}

const execute = promisify(execFile)
const TELLS_HOW = /OmneExtension(?:s|Points)\b/u

/** Has each place write what it can read; the two are apart, so they run together. */
async function dumpTo(directory: string): Promise<void> {
  await Promise.all(
    DUMPS.map(([side, member, mode, file]) =>
      execute('pnpm', ['exec', 'vitest', 'run', '--mode', mode, file, '-t', 'as data'], {
        cwd: join(TREE, member),
        env: { ...process.env, OMNE_REGISTRY_DUMP: join(directory, `${side}.json`) },
        maxBuffer: 64 * 1024 * 1024,
      }),
    ),
  )
}

const read = (file: string): Record<string, unknown> =>
  JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>

export function snapshotFrom(directory: string, commit: string): Snapshot {
  const { sight } = read(join(directory, 'server.json'))
  const { client } = read(join(directory, 'client.json'))
  if (sight === undefined || client === undefined) throw new Error('a dump tells no sight')
  return { commit, ...(sight as Omit<Snapshot, 'commit' | 'client'>), client } as Snapshot
}

/** The guides the agents inside follow, as they are, in the words of the command line: whichever tell how to extend. */
function writeGuides(out: string): void {
  const guides = join(out, 'guides')
  rmSync(guides, { recursive: true, force: true })
  const files = run('git', ['ls-files', 'packages/*/*/skills/*/SKILL.md'], TREE).split('\n')
  for (const file of files) {
    if (!TELLS_HOW.test(readFileSync(join(TREE, file), 'utf8'))) continue
    const from = join(TREE, dirname(file))
    const to = join(guides, basename(from))
    for (const path of run('git', ['ls-files'], from).split('\n')) {
      if (path.startsWith('.')) continue
      const bytes = readFileSync(join(from, path))
      mkdirSync(dirname(join(to, path)), { recursive: true })
      writeFileSync(join(to, path), path.endsWith('.md') ? outsideWords(bytes.toString()) : bytes)
    }
  }
}

/** The tree as it is written into the public repository: what is made here, and the few files a person wrote. */
export async function assemble(snapshot: Snapshot, out: string): Promise<void> {
  const kit = join(out, 'kit')
  rmSync(kit, { recursive: true, force: true })
  mkdirSync(kit, { recursive: true })
  const { metafile } = await build({
    entryPoints: [join(MEMBER, 'src/bin.ts')],
    outfile: join(kit, 'kit.mjs'),
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    mainFields: ['module', 'main'],
    minify: true,
    legalComments: 'none',
    metafile: true,
    absWorkingDir: MEMBER,
    logLevel: 'error',
    banner: { js: "import{createRequire as r}from'node:module';const require=r(import.meta.url);" },
  })
  writeFileSync(join(kit, 'THIRD-PARTY.txt'), licencesOf(metafile, MEMBER))
  writeFileSync(join(kit, 'snapshot.json'), `${JSON.stringify(snapshot)}\n`)
  writeFileSync(join(kit, 'omne.d.ts'), declarationsOf(snapshot))
  writeGuides(out)
  cpSync(join(MEMBER, 'resources'), out, { recursive: true })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: 'string' } } })
  if (values.out === undefined) throw new Error('assemble --out <directory>')
  if (run('git', ['status', '--porcelain'], TREE) !== '')
    throw new Error(
      'the tree has changes that are in no commit: the kit names the commit it is from',
    )
  const commit = run('git', ['rev-parse', 'HEAD'], TREE)
  const dumps = realpathSync(mkdtempSync(join(tmpdir(), 'omne-kit-')))
  try {
    await dumpTo(dumps)
    const checks = ['exec', 'vitest', 'run', '--mode', 'slow', 'tests/kit.spec.ts']
    await execute('pnpm', checks, { cwd: MEMBER, env: { ...process.env, OMNE_KIT_DUMPS: dumps } })
    await assemble(snapshotFrom(dumps, commit), resolve(values.out))
  } finally {
    rmSync(dumps, { recursive: true })
  }
}
