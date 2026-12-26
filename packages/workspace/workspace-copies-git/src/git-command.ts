import { execFile } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import { availableParallelism, devNull } from 'node:os'
import { join } from 'node:path'
import { takingTurns } from './taking-turns.ts'

/** `--merge-base` of `git merge-tree` came with it. */
const OLDEST = [2, 40] as const

/** Never by `PATH`: what stands there is up to whoever started the server. On macOS `/usr/bin/git` is left out,
 *  for without the developer tools it only asks the person to install them. */
const PLACES: Partial<Record<NodeJS.Platform, readonly string[]>> = {
  darwin: [
    '/opt/homebrew/bin/git',
    '/usr/local/bin/git',
    '/Library/Developer/CommandLineTools/usr/bin/git',
    '/Applications/Xcode.app/Contents/Developer/usr/bin/git',
  ],
  win32: ['C:\\Program Files\\Git\\cmd\\git.exe'],
}
const ELSEWHERE = ['/usr/bin/git', '/usr/local/bin/git', '/bin/git']

export type Git = Readonly<{ kind: 'git'; path: string }>
export type NoGit = Readonly<{ kind: 'unsupported'; reason: string }>

export type GitRun = Readonly<{ code: number; stdout: Buffer; stderr: string }>

export type GitRequest = Readonly<{
  settings?: readonly string[]
  args: readonly string[]
  input?: Buffer
  /** What it takes for the home of the user, and where it runs unless `at` says so: a directory with nothing else in it. */
  directory: string
  at?: string
  variables?: Readonly<Record<string, string | undefined>>
  timeoutMs: number
  signal?: AbortSignal
}>

/** Every variable git is given. Whatever the server was started with, `GIT_*` among it, does not get through. */
function environmentOf(directory: string): NodeJS.ProcessEnv {
  const { SystemRoot } = process.env
  return {
    ...(process.platform === 'win32' && SystemRoot !== undefined && { SystemRoot }),
    LC_ALL: 'C',
    HOME: directory,
    XDG_CONFIG_HOME: directory,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_SYSTEM: devNull,
    GIT_CONFIG_GLOBAL: devNull,
    GIT_ATTR_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
  }
}

/** Each is a process and three open files of ours, and is busy with a processor or the disk: more of them end no sooner. Every git of this process is started here. */
export const GITS_AT_ONCE = Math.min(8, Math.max(2, availableParallelism()))
const inTurn = takingTurns(GITS_AT_ONCE)

export const runGit = (git: Git, request: GitRequest): Promise<GitRun> =>
  inTurn(() => started(git, request))

function started(git: Git, request: GitRequest): Promise<GitRun> {
  const { settings = [], args, input, directory, at = directory, timeoutMs, signal } = request
  return new Promise((resolve, reject) => {
    const child = execFile(
      git.path,
      [...settings, ...args],
      {
        cwd: at,
        env: { ...environmentOf(directory), ...request.variables },
        ...(signal !== undefined && { signal }),
        encoding: 'buffer',
        maxBuffer: Number.POSITIVE_INFINITY,
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : error.code
        if (typeof code === 'number') resolve({ code, stdout, stderr: stderr.toString('utf8') })
        else if (error?.killed) reject(new Error(`git ${args[0]} took more than ${timeoutMs} ms`))
        else reject(error ?? new Error(`git ${args[0]} gave no exit code`))
      },
    )
    // Git may be done before it has read everything; how it ended says what that means.
    child.stdin?.on('error', () => undefined)
    child.stdin?.end(input)
  })
}

const isNewEnough = ([major, minor]: readonly [number, number]) =>
  major > OLDEST[0] || (major === OLDEST[0] && minor >= OLDEST[1])

async function placeOf(given: string | undefined): Promise<string | undefined> {
  for (const place of given === undefined ? (PLACES[process.platform] ?? ELSEWHERE) : [given])
    if (
      await access(place, constants.X_OK).then(
        () => true,
        () => false,
      )
    )
      return place
  return undefined
}

const needed = `This needs git ${OLDEST.join('.')} or newer`

export async function findGit(
  given: string | undefined,
  within: Pick<GitRequest, 'directory' | 'timeoutMs'>,
): Promise<Git | NoGit> {
  const path = await placeOf(given)
  if (path === undefined) return { kind: 'unsupported', reason: `${needed}; none is installed.` }
  const git: Git = { kind: 'git', path }
  const { stdout } = await runGit(git, { args: ['version'], ...within })
  const said = stdout.toString('utf8').trim()
  const [, major, minor] = /^git version (\d+)\.(\d+)/u.exec(said) ?? []
  return isNewEnough([Number(major), Number(minor)])
    ? git
    : { kind: 'unsupported', reason: `${needed}; ${join(path)} says: ${said || 'nothing'}.` }
}
