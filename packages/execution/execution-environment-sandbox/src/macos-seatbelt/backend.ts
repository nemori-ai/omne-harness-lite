import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Confined, Confinement, SandboxBackend } from '../backend.ts'
import type { HiddenPlace } from '../rules.ts'
import {
  ANY_SLOT,
  compileProfile,
  MARK_LENGTH,
  slotName,
  type Profile,
  type ProfileInput,
} from './profile.ts'
import { launcherProgram } from './programs.ts'
import { proveSeatbelt } from './prove.ts'

const run = promisify(execFile)

/** pnpm writes its locks at this one place, whatever it is told. */
const pnpmLocks = () => `/private/tmp/pnpm-store-operation-locks-${process.getuid?.() ?? 0}`

/** Short on purpose: a socket in a temporary directory has 104 bytes for its whole path. Not below the directory the
 *  system gives this user, which the rules hide. */
const BASE = '/private/tmp/omne-'
/** Room for the ports somebody listens on, beside the doors of the others. */
const LISTENING_ROOM = 128
const PROFILES_KEPT = 32

export type SeatbeltOptions = Readonly<{
  /** How many doors there may be, each closed to every sandbox but its own. */
  doors: number
}>

const newMark = () => randomBytes(MARK_LENGTH / 2).toString('hex')

export async function createSeatbeltBackend({ doors }: SeatbeltOptions): Promise<SandboxBackend> {
  const [base, shared] = await Promise.all([
    mkdtemp(BASE).then(path => realpath(path)),
    run('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { env: {} }).then(({ stdout }) =>
      realpath(stdout.trim()),
    ),
  ])
  const runs = join(base, 'run')
  await mkdir(runs, { mode: 0o700 })
  const temporaryOf = (slot: number) => join(base, slotName(slot))
  const profiles = new Map<string, Promise<Profile>>()

  async function profileFor(launcher: string, input: ProfileInput): Promise<Profile> {
    const key = JSON.stringify([input.slots, input.areas])
    const known = profiles.get(key)
    profiles.delete(key)
    const made = known ?? compileProfile(launcher, input, runs)
    profiles.set(key, made)
    made.catch(() => profiles.delete(key))
    const oldest = profiles.size > PROFILES_KEPT ? profiles.keys().next().value : undefined
    if (oldest !== undefined) profiles.delete(oldest)
    return made
  }

  async function confine(
    { slot, areas, door, closed }: Confinement,
    { executable, args }: Readonly<{ executable: string; args: readonly string[] }>,
  ): Promise<Confined> {
    const launcher = await launcherProgram()
    if (launcher.kind !== 'ready') throw new Error(`the launcher is missing: ${launcher.missing}`)
    const room = doors + LISTENING_ROOM
    const known = closed === 'all' || closed.length > room ? undefined : closed
    const own = temporaryOf(slot)
    const profile = await profileFor(launcher.path, {
      areas: areas.map(area =>
        area.path === own ? { ...area, path: join(base, ANY_SLOT) } : area,
      ),
      sharedTemporary: shared,
      slots: known === undefined ? 0 : room,
    })
    const mark = newMark()
    const rules = join(runs, `${mark}.rules`)
    const status = join(runs, `${mark}.status`)
    await writeFile(rules, profile.fill({ mark, slot, door, closed: known ?? [] }), { mode: 0o600 })
    return {
      executable: launcher.path,
      args: ['-b', rules, '-s', status, '--', executable, ...args],
      async held() {
        const told = await readFile(status, 'utf8').catch(() => '')
        await Promise.all([rules, status].map(path => rm(path, { force: true })))
        if (told.startsWith('A\nX')) return { kind: 'not-held', why: `${executable} did not start` }
        if (told.startsWith('A')) return { kind: 'held' }
        return {
          kind: 'not-held',
          why: 'the sandbox could not be made, so the command did not run',
        }
      },
    }
  }

  const hidden: readonly HiddenPlace[] = [{ root: base, as: 'absent' }]
  return Object.freeze({
    hidden,
    own: [pnpmLocks()],
    temporaryOf,
    async clear(slot: number) {
      const own = temporaryOf(slot)
      await rm(own, { recursive: true, force: true })
      await mkdir(own, { mode: 0o700 })
    },
    confine,
    prove: () => proveSeatbelt({ confine, temporaryOf, hidden }),
    async close() {
      await rm(base, { recursive: true, force: true })
    },
  })
}
