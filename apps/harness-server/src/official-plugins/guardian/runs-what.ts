import { dirname, join, resolve } from 'node:path'
import type { RunsWhat } from '@omne-harness/guardian-plugin/cordis'
import { remotesUsedBy, scriptsRunBy, type ScriptRun } from '@omne-harness/tool-definitions'

/** A text file of the place the command works in. Null: it is not there, may not be read, is no text, or is longer than that. */
export type ReadText = (path: string, mostBytes: number) => Promise<string | null>
type Script = RunsWhat['scripts'][number]

const SCRIPTS = 3
/** A script longer than this is told as not read: half of one hides what the other half does. */
const SCRIPT_CHARACTERS = 8_000
const SCRIPT_BYTES = SCRIPT_CHARACTERS * 4
const PACKAGE_BYTES = 1_048_576
const CONFIG_BYTES = 262_144
const PARENTS = 24
const MAKEFILES = ['GNUmakefile', 'makefile', 'Makefile', 'justfile', 'Justfile']

const short = (text: string | null) =>
  text === null || text.length > SCRIPT_CHARACTERS ? null : text

/** What a package has under these names, with what runs before and after it. Undefined: it has none. */
function entryOf(text: string, name: string): string | undefined {
  const { scripts } = JSON.parse(text) as { scripts?: Readonly<Record<string, unknown>> }
  if (typeof scripts?.[name] !== 'string') return undefined
  return [`pre${name}`, name, `post${name}`]
    .flatMap(each => (typeof scripts[each] === 'string' ? [`${each}: ${scripts[each]}`] : []))
    .join('\n')
}

async function packaged(
  { name, cwd, isSure }: Extract<ScriptRun, { kind: 'package' }>,
  read: ReadText,
): Promise<Script | null> {
  const named = `package.json: ${name}`
  const path = cwd === null ? null : join(cwd, 'package.json')
  const text = path === null ? null : await read(path, PACKAGE_BYTES)
  const unread: Script = { path: path ?? named, named, text: null }
  if (text === null) return unread
  try {
    const entry = entryOf(text, name)
    if (entry !== undefined) return { ...unread, text: short(entry) }
  } catch {
    return unread
  }
  return isSure ? unread : null
}

async function made(
  { file, cwd, targets }: Extract<ScriptRun, { kind: 'make' }>,
  read: ReadText,
): Promise<Script> {
  const tried = file === null ? MAKEFILES : [file]
  for (const each of cwd === null ? [] : tried) {
    const path = resolve(cwd!, each)
    const text = await read(path, SCRIPT_BYTES)
    if (text !== null) return { path, named: [each, ...targets].join(' '), text: short(text) }
  }
  const named = ['Makefile', ...targets].join(' ')
  return { path: named, named, text: null }
}

async function scriptOf(run: ScriptRun, read: ReadText): Promise<Script | null> {
  if (run.kind === 'package') return packaged(run, read)
  if (run.kind === 'make') return made(run, read)
  const { named, path } = run
  const text = path === null ? null : await read(path, SCRIPT_BYTES)
  return { path: path ?? named, named, text: short(text) }
}

const SECTION = /^\s*\[\s*([\w.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/u
const SETTING = /^\s*(\w+)\s*=\s*(.*?)\s*$/u

/** The address the remotes of a repository stand for, by name; null where the file rewrites addresses, so that none can be told from it. */
export function remotesIn(config: string): ReadonlyMap<string, string> | null {
  const remotes = new Map<string, string>()
  let remote: string | undefined
  for (const line of config.split('\n')) {
    const section = SECTION.exec(line)
    if (section !== null) {
      const [, kind = '', name] = section
      if (/^url$|^include(?:if)?$/iu.test(kind)) return null
      remote = kind.toLowerCase() === 'remote' ? name : undefined
      continue
    }
    const [, key = '', value = ''] = SETTING.exec(line) ?? []
    if (remote === undefined || value === '') continue
    if (/^pushurl$/iu.test(key)) remotes.set(remote, value)
    else if (/^url$/iu.test(key) && !remotes.has(remote)) remotes.set(remote, value)
  }
  return remotes
}

/** The settings of the repository right here; null where there is one whose settings cannot be read. Undefined: there is none. */
async function configAt(at: string, read: ReadText): Promise<string | null | undefined> {
  const git = join(at, '.git')
  const config = await read(join(git, 'config'), CONFIG_BYTES)
  if (config !== null) return config
  const pointer = await read(git, CONFIG_BYTES)
  if (pointer === null)
    return (await read(join(git, 'HEAD'), CONFIG_BYTES)) === null ? undefined : null
  const named = /^gitdir: (.+?)\s*$/u.exec(pointer)?.[1]
  if (named === undefined) return null
  const kept = resolve(at, named)
  const common = (await read(join(kept, 'commondir'), CONFIG_BYTES))?.trim() ?? '.'
  return read(join(resolve(kept, common), 'config'), CONFIG_BYTES)
}

async function remotesOf(cwd: string, read: ReadText) {
  let at = cwd
  for (let left = PARENTS; left > 0; left -= 1) {
    const config = await configAt(at, read)
    if (config !== undefined) return config === null ? null : remotesIn(config)
    const up = dirname(at)
    if (up === at) return null
    at = up
  }
  return null
}

type Address = RunsWhat['addresses'][number]
async function addressOf(
  { name, cwd }: ReturnType<typeof remotesUsedBy>[number],
  read: ReadText,
): Promise<Address> {
  const remotes = cwd === null ? null : await remotesOf(cwd, read)
  const [only, ...more] = remotes?.keys() ?? []
  const meant = name ?? (more.length === 0 ? (only ?? 'origin') : 'origin')
  return { name: meant, address: remotes?.get(meant) ?? null }
}

/** What a command line runs and where the names in it lead, read as the command itself would read them. */
export async function runsWhat(
  script: string,
  from: string,
  home: string | undefined,
  read: ReadText,
): Promise<RunsWhat> {
  const runs = scriptsRunBy(script, from, home) ?? []
  const first = await Promise.all(runs.map(run => scriptOf(run, read)))
  const found = first.filter(each => each !== null)
  // An entry of a package mostly runs a file in turn: that one is what does the work.
  const nested = runs.flatMap((run, at) => {
    const text = run.kind === 'package' ? first[at]?.text : null
    const lines = text?.replaceAll(/^\w[\w:-]*: /gmu, '')
    return typeof lines === 'string' && run.kind === 'package' && run.cwd !== null
      ? (scriptsRunBy(lines, run.cwd, home) ?? []).filter(each => each.kind === 'file')
      : []
  })
  found.push(...(await Promise.all(nested.map(run => scriptOf(run, read)))).filter(x => x !== null))
  const [shown, more] = [found.slice(0, SCRIPTS), found.slice(SCRIPTS)]
  const addresses = await Promise.all(
    remotesUsedBy(script, from, home).map(used => addressOf(used, read)),
  )
  return { scripts: [...shown, ...more.map(each => ({ ...each, text: null }))], addresses }
}
