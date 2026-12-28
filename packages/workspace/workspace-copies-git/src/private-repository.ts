import { because } from '@omne-harness/workspace-contract'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { checkpointId, type CheckpointId, type CopyTrouble } from '@omne-harness/workspace-contract'
import { findGit, runGit, type Git, type GitRequest, type GitRun } from './git-command.ts'

export class CopyTroubleFound extends Error {
  readonly trouble: CopyTrouble
  constructor(trouble: CopyTrouble) {
    super('reason' in trouble ? trouble.reason : `${trouble.checkpoint} is gone`)
    this.trouble = trouble
  }
}
export const unsupported = (reason: string) => new CopyTroubleFound({ kind: 'unsupported', reason })

export async function answering<T>(work: () => Promise<T>): Promise<T | CopyTrouble> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof CopyTroubleFound) return error.trouble
    return { kind: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
  }
}

/** Every byte goes in and comes out as it is, whatever the attributes in the directory say. */
const ATTRIBUTES = '* -text -eol -ident -filter -working-tree-encoding -export-subst merge\n'
/** `fsync`: a checkpoint that was answered is there after the power fails. `renames`: what clashes is said, never guessed around. */
export const PRIVATE_SETTINGS = [
  'core.hooksPath=',
  'core.fsmonitor=false',
  'core.autocrlf=false',
  'core.fsync=committed,reference',
  'gc.auto=0',
  'maintenance.auto=false',
  'merge.renames=false',
  'merge.directoryRenames=false',
].flatMap(setting => ['-c', setting])
const THEIR_SETTINGS = ['core.hooksPath=', 'core.fsmonitor=false', 'gc.auto=0'].flatMap(setting => [
  '-c',
  setting,
])
/** One author at one time, so that the same content makes the same checkpoint. */
const NOBODY = {
  GIT_AUTHOR_NAME: 'omne',
  GIT_AUTHOR_EMAIL: 'omne@localhost',
  GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z',
  GIT_COMMITTER_NAME: 'omne',
  GIT_COMMITTER_EMAIL: 'omne@localhost',
  GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
}

export type RepositoryOptions = Readonly<{
  repositoriesDirectory: string
  copiesDirectory: string
  git?: string
  timeoutMs: number
}>

type Asked = Omit<GitRequest, 'args' | 'directory' | 'timeoutMs'> &
  Readonly<{ index?: string; worksOn?: string }>

export type PrivateRepository = Readonly<{
  place: string
  copiesDirectory: string
  git(args: readonly string[], asked?: Asked): Promise<GitRun>
  ask(args: readonly string[], asked?: Asked): Promise<GitRun>
  askTheirs(
    directory: string,
    args: readonly string[],
    asked?: Pick<GitRequest, 'input' | 'variables'>,
  ): Promise<GitRun>
  theirs(
    directory: string,
    args: readonly string[],
    asked?: Pick<GitRequest, 'input' | 'variables'>,
  ): Promise<GitRun>
  scratch<T>(work: (file: string) => Promise<T>): Promise<T>
}>

export const missing = (error: unknown): null => {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
  throw error
}

export const isThere = (path: string): Promise<boolean> =>
  lstat(path).then(
    () => true,
    () => false,
  )

function succeeded(run: GitRun, args: readonly string[]): GitRun {
  if (run.code !== 0) throw new Error(run.stderr.trim() || `git ${args[0]} ended with ${run.code}`)
  return run
}

export function gitFinder(options: RepositoryOptions) {
  let known: Git | undefined
  return async (): Promise<Git> => {
    if (known !== undefined && (await isThere(known.path))) return known
    const home = join(options.repositoriesDirectory, 'home')
    await mkdir(home, { recursive: true, mode: 0o700 })
    const found = await findGit(options.git, { directory: home, timeoutMs: options.timeoutMs })
    if (found.kind === 'unsupported') throw new CopyTroubleFound(found)
    known = found
    return found
  }
}

export async function openRepository(
  options: RepositoryOptions,
  git: Git,
  name: string,
): Promise<PrivateRepository> {
  const { repositoriesDirectory, timeoutMs } = options
  const directory = join(repositoriesDirectory, 'home')
  const place = join(repositoriesDirectory, name)
  const repository = join(place, 'store.git')

  const ask: PrivateRepository['ask'] = (args, { index, worksOn, ...asked } = {}) =>
    runGit(git, {
      settings: [...PRIVATE_SETTINGS, ...(asked.settings ?? [])],
      args: [`--git-dir=${repository}`, ...(worksOn ? [`--work-tree=${worksOn}`] : []), ...args],
      directory,
      timeoutMs,
      ...((asked.at ?? worksOn) !== undefined && { at: asked.at ?? worksOn! }),
      ...(asked.input !== undefined && { input: asked.input }),
      ...(asked.signal !== undefined && { signal: asked.signal }),
      variables: {
        ...NOBODY,
        GIT_LITERAL_PATHSPECS: '1',
        ...(index !== undefined && { GIT_INDEX_FILE: index }),
        ...asked.variables,
      },
    })

  const askTheirs: PrivateRepository['askTheirs'] = (at, args, asked) =>
    runGit(git, { settings: THEIR_SETTINGS, args, directory, at, timeoutMs, ...asked })

  if (!(await isThere(repository))) {
    // Made aside and moved in whole: another process may make it at the same time, and a stop leaves no half of it.
    await mkdir(place, { recursive: true, mode: 0o700 })
    const made = join(place, `making-${randomUUID()}.git`)
    const args = ['init', '--quiet', '--bare', '--template=', made]
    succeeded(await runGit(git, { args, directory, timeoutMs }), args)
    await mkdir(join(made, 'info'))
    await writeFile(join(made, 'info', 'attributes'), ATTRIBUTES)
    await rename(made, repository).catch(async (error: unknown) => {
      await rm(made, { recursive: true, force: true })
      if (!(await isThere(repository))) throw error
    })
  }

  return {
    place,
    copiesDirectory: options.copiesDirectory,
    ask,
    git: async (args, asked) => succeeded(await ask(args, asked), args),
    askTheirs,
    theirs: async (at, args, asked) => succeeded(await askTheirs(at, args, asked), args),
    async scratch(work) {
      const file = join(place, `scratch-${randomUUID()}`)
      try {
        return await work(file)
      } finally {
        await Promise.all([file, `${file}.lock`].map(each => rm(each, { force: true })))
      }
    },
  }
}

export const lines = (text: Buffer): readonly string[] =>
  textOf(text)
    .split('\0')
    .filter(line => line !== '')

/** A name that is no text cannot be told to anyone, so nothing is done with the directory it is in. */
export function textOf(bytes: Buffer): string {
  const text = bytes.toString('utf8')
  if (Buffer.from(text, 'utf8').equals(bytes)) return text
  const at = text.split('\0').find(line => line.includes('\uFFFD'))
  throw unsupported(because('name-not-text', at ?? '?'))
}

/** Without parents: only a commit can be the base of a merge in every git that will do. */
export async function commitOf(repository: PrivateRepository, tree: string): Promise<CheckpointId> {
  const args = ['commit-tree', '--no-gpg-sign', '-m', 'checkpoint', tree]
  const made = checkpointId((await repository.git(args)).stdout.toString('utf8').trim())
  if (made === null) throw new Error('git commit-tree named no commit')
  return made
}

export async function checkpointOf(
  repository: PrivateRepository,
  tree: string,
  line: string,
): Promise<CheckpointId> {
  const made = await commitOf(repository, tree)
  await hold(repository, line, [made])
  return made
}

export const nameOf = (text: string): string => createHash('sha256').update(text).digest('hex')
const lineRef = (line: string): string => `refs/omne/${nameOf(line)}`

const heldBy = (line: string, checkpoint: CheckpointId): string => `${lineRef(line)}/${checkpoint}`

export async function hold(
  repository: PrivateRepository,
  line: string,
  checkpoints: readonly CheckpointId[],
): Promise<void> {
  const input = [...new Set(checkpoints)]
    .map(each => `update ${heldBy(line, each)}\0${each}\0\0`)
    .join('')
  await repository.git(['update-ref', '--stdin', '-z'], { input: Buffer.from(input) })
}

export async function heldRefs(
  repository: PrivateRepository,
  line: string,
): Promise<readonly string[]> {
  const args = ['for-each-ref', '--format=%(refname)', `${lineRef(line)}/`]
  return (await repository.git(args)).stdout.toString('utf8').split('\n').filter(Boolean)
}

export async function expectKept(
  repository: PrivateRepository,
  checkpoints: readonly CheckpointId[],
): Promise<void> {
  const input = Buffer.from(checkpoints.map(each => `${each}^{tree}\n`).join(''))
  const { stdout } = await repository.git(['cat-file', '--batch-check=%(objecttype)'], { input })
  const missing = stdout
    .toString('utf8')
    .split('\n')
    .findIndex(line => line.endsWith('missing'))
  const checkpoint = checkpoints[missing]
  if (checkpoint !== undefined) throw new CopyTroubleFound({ kind: 'gone', checkpoint })
}
