import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, realpath, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'

/** One commit of a repository: a branch or a tag can move, so neither names what is taken. */
export type GitSource = Readonly<{ address: string; commit: string }>
type Held = Readonly<{ category: string; name: string }>
export type Taken = Readonly<{ root: string; dispose(): Promise<void> }>

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u
const ADDRESS = /^(?:https:\/\/|ssh:\/\/|file:\/\/\/|\/|[\w.-]+@[\w.-]+:)[^\s]+$/u
const SECRET = /^(?:https:\/\/[^/]*@|ssh:\/\/[^/@]*:[^/]*@)/u

export function gitSourceOf(text: string): GitSource | string {
  const at = text.lastIndexOf('#')
  const address = at < 0 ? text : text.slice(0, at)
  const commit = at < 0 ? '' : text.slice(at + 1)
  if (SECRET.test(address))
    return 'the address carries a login; leave it out and let git ask for it, because the address is kept with what is published'
  if (!ADDRESS.test(address))
    return `${JSON.stringify(address)} is not an address git takes here: https://, ssh://, git@host:path or an absolute path`
  return COMMIT.test(commit)
    ? { address, commit }
    : `write the full commit after #, such as ${address}#<40 hex digits>: a branch or a tag can move`
}

const GIT = ['-c', 'protocol.ext.allow=never', '-c', 'core.hooksPath=/dev/null']

function git(cwd: string, args: readonly string[]): Promise<string | undefined> {
  return new Promise(done => {
    execFile('git', [...GIT, ...args], { cwd, encoding: 'utf8' }, (error, _out, err) =>
      done(error === null ? undefined : err.trim() || error.message),
    )
  })
}

/** The files of that commit, in a directory of their own. Git checks what it fetched against the commit asked for. */
export async function takeCommit({ address, commit }: GitSource): Promise<Taken | string> {
  const root = await mkdtemp(join(tmpdir(), 'omne-add-'))
  const dispose = () => rm(root, { recursive: true, force: true })
  const steps = [
    ['init', '--quiet'],
    ['fetch', '--quiet', '--depth', '1', '--no-tags', '--', address, commit],
    ['checkout', '--quiet', '--detach', commit],
  ]
  for (const args of steps) {
    const failed = await git(root, args)
    if (failed === undefined) continue
    await dispose()
    return `git ${args[0]}: ${failed}`
  }
  await rm(join(root, '.git'), { recursive: true, force: true }).catch(async (error: unknown) => {
    await dispose()
    throw error
  })
  return { root, dispose }
}

/** A directory of what was taken, by its path from the root; one that a link leads out of it is none. */
export async function directoryIn(root: string, path: string): Promise<string | undefined> {
  const real = await realpath(join(root, path)).catch(() => undefined)
  const home = await realpath(root)
  if (real === undefined || (real !== home && !real.startsWith(`${home}${sep}`))) return undefined
  return (await stat(real)).isDirectory() ? real : undefined
}

/** What the files of a directory say it is: a plugin or a skin by its manifest, a skill by its front matter. */
export function heldOf({
  manifest,
  skill,
}: Readonly<{ manifest?: string; skill?: string }>): Held | undefined {
  if (manifest !== undefined)
    try {
      const { name, kind } = Object(JSON.parse(manifest)) as { name?: unknown; kind?: unknown }
      if (typeof name === 'string') return { category: kind === 'skin' ? 'skin' : 'plugin', name }
    } catch {
      return undefined
    }
  const named = /^---\r?\n(?:[\s\S]*?\n)?name:[ \t]*["']?([\w-]+)["']?[ \t]*(?:\r?\n|$)/u.exec(
    skill ?? '',
  )?.[1]
  return named === undefined ? undefined : { category: 'skill', name: named }
}

export async function heldIn(directory: string): Promise<Held | undefined> {
  const [manifest, skill] = await Promise.all(
    ['plugin.json', 'SKILL.md'].map(name =>
      readFile(join(directory, name), 'utf8').catch(() => undefined),
    ),
  )
  return heldOf({
    ...(manifest !== undefined && { manifest }),
    ...(skill !== undefined && { skill }),
  })
}

/** The directories of a repository that say what they are, from its root down. */
export async function heldUnder(root: string, prefix = ''): Promise<string[]> {
  if ((await heldIn(join(root, prefix))) !== undefined) return [prefix === '' ? '.' : prefix]
  const entries = await readdir(join(root, prefix), { withFileTypes: true })
  const inner = entries.filter(each => each.isDirectory() && each.name !== 'node_modules')
  const found = await Promise.all(
    inner.map(({ name }) => heldUnder(root, prefix === '' ? name : `${prefix}/${name}`)),
  )
  return found.flat().sort()
}
