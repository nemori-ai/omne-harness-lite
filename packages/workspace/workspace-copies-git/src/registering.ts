import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, rm, rmdir, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { isThere, missing, type PrivateRepository } from './private-repository.ts'
import { copyIn, isAtItsPlace, moveFile, roomOf } from './rooms.ts'
import { takingTurnsBy } from './taking-turns.ts'

/** Written before the directory is registered. Of one that went while its repository was away, it is kept until that is there again. */
export type Registration = Readonly<{ of: string; common: string; identity: string; copy: string }>

const OURS = 'an isolated copy of omne: it is taken away there'
export const LOCK = ['--lock', '--reason', OURS]

/** Git reads every registration of a repository to write one, and fails on one that is half written. */
export const registering = takingTurnsBy()

const owedIn = ({ place }: PrivateRepository): string => join(place, 'registrations')
export async function repositoryOf(
  repository: PrivateRepository,
  directory: string,
): Promise<Pick<Registration, 'common' | 'identity'> | null> {
  if (!(await isThere(directory))) return null
  const args = ['rev-parse', '--path-format=absolute', '--git-common-dir']
  const run = await repository.theirs(directory, args).catch(() => null)
  if (run === null) return null
  const common = run.stdout.toString('utf8').replace(/\n$/u, '')
  const { dev, ino } = await stat(common, { bigint: true })
  return { common, identity: `${dev}:${ino}` }
}

/** One of before told the directory: of which copy that is, its place says. */
export async function readRegistration(
  note: string,
): Promise<(Registration & Readonly<{ directory?: string }>) | null> {
  const text = await readFile(note, 'utf8').catch(missing)
  try {
    const known = JSON.parse(text ?? 'null') as (Registration & { directory?: string }) | null
    if (known === null) return null
    return { ...known, copy: known.copy ?? copyIn(roomOf(known.directory!)) }
  } catch {
    return null
  }
}

/** Whether the directory says that this is what its repository keeps of it. */
async function names(directory: string, admin: string): Promise<boolean> {
  const text = await readFile(join(directory, '.git'), 'utf8').catch(() => '')
  const [, named] = /^gitdir: (.+?)\n?$/u.exec(text) ?? []
  if (named === undefined) return false
  const [one, other] = await Promise.all(
    [resolve(directory, named), admin].map(path => realpath(path).catch(() => path)),
  )
  return one === other
}

/** Of one copy, what the repository keeps of directories that are no more: git tells them by their places, and several may have been at one. */
async function forgetThoseGone({ common, copy }: Registration, copiesDirectory: string) {
  const [all, root] = [join(common, 'worktrees'), await realpath(copiesDirectory)]
  for (const name of (await readdir(all).catch(missing)) ?? []) {
    const admin = join(all, name)
    const [at, why] = await Promise.all(
      ['gitdir', 'locked'].map(file => readFile(join(admin, file), 'utf8').catch(() => '')),
    )
    const directory = dirname(resolve(admin, at!.trim()))
    const room = roomOf(directory)
    if (why!.trim() !== OURS || dirname(room) !== root || copyIn(room) !== copy) continue
    // One that is being laid out moves in with its room: it is looked for beside first, and then there.
    if (!isAtItsPlace(room) && (await isThere(room))) continue
    if (await names(join(root, copy, basename(directory)), admin)) continue
    await rm(admin, { recursive: true, force: true, maxRetries: 3 })
  }
  await rmdir(all).catch(() => undefined)
}

/** Of the copy, and with it of others that went while its repository was away. */
export async function unregister(
  repository: PrivateRepository,
  copy: string,
  own: readonly string[],
) {
  const { copiesDirectory } = repository
  const owed = owedIn(repository)
  await mkdir(owed, { recursive: true })
  for (const note of own) if (await isThere(note)) await moveFile(note, join(owed, randomUUID()))
  const known = await Promise.all(
    (await readdir(owed)).map(async name => {
      const note = join(owed, name)
      const registration = await readRegistration(note)
      const { directory } = registration ?? {}
      const isStillLaid = directory !== undefined && (await isThere(directory))
      return { note, registration: isStillLaid ? null : registration }
    }),
  )
  const all = known.flatMap(({ note, registration }) =>
    registration === null ? [] : [{ note, ...registration }],
  )
  let isHeld = false
  const settled = new Set<string>()
  for (const { of, identity } of all.filter(each => each.copy === copy)) {
    if ((await repositoryOf(repository, of))?.identity === identity) settled.add(identity)
    else isHeld = true
  }
  for (const each of all.filter(({ identity }) => settled.has(identity))) {
    await registering(each.identity, () => forgetThoseGone(each, copiesDirectory))
    await rm(each.note, { force: true })
  }
  return isHeld ? 'held' : 'none'
}
