import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Confined, Confinement, SandboxBackend } from '../backend.ts'
import type { HiddenPlace } from '../rules.ts'
import { createDenials } from './denials.ts'
import { findTools, givenFound } from './found-tools.ts'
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
import { givenCertificates } from './certificates.ts'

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
  signal?: AbortSignal
}>

const randomText = (length: number) => randomBytes(length / 2).toString('hex')
const PREFIX_LENGTH = 8

export async function createSeatbeltBackend({
  doors,
  signal,
}: SeatbeltOptions): Promise<SandboxBackend> {
  const given = await run('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { env: {}, signal })
  const shared = await realpath(given.stdout.trim())
  const base = await realpath(await mkdtemp(BASE))
  const closable = doors + LISTENING_ROOM
  const prefix = randomText(PREFIX_LENGTH)
  const denials = createDenials(prefix)
  const runs = join(base, 'run')
  const close = async () => {
    denials.close()
    // One that just ended may still be emptying its own place in there.
    await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
  await mkdir(runs, { mode: 0o700 })
  const trustedCertificates = await givenCertificates(join(base, 'certificates.pem'), signal)
  if (signal?.aborted) {
    await close()
    throw signal.reason
  }
  const temporaryOf = (slot: number) => join(base, slotName(slot))
  const profiles = new Map<string, Promise<Profile>>()

  async function profileFor(
    launcher: string,
    input: ProfileInput,
    calledOff?: AbortSignal,
  ): Promise<Profile> {
    const key = JSON.stringify([input.slots, input.open, input.areas])
    const known = profiles.get(key)
    profiles.delete(key)
    const made = known ?? compileProfile(launcher, input, runs, calledOff)
    profiles.set(key, made)
    made.catch(() => profiles.delete(key))
    const oldest = profiles.size > PROFILES_KEPT ? profiles.keys().next().value : undefined
    if (oldest !== undefined) profiles.delete(oldest)
    return made
  }

  async function confine(
    { slot, areas, door, closed, open, terminal }: Confinement,
    calledOff?: AbortSignal,
  ): Promise<Confined> {
    const launcher = await launcherProgram()
    if (launcher.kind !== 'ready') throw new Error(`the launcher is missing: ${launcher.missing}`)
    const own = temporaryOf(slot)
    const input: ProfileInput = {
      areas: areas.map(area =>
        area.path === own ? { ...area, path: join(base, ANY_SLOT) } : area,
      ),
      sharedTemporary: shared,
      ...(closed === 'all' ? { slots: 0, open } : { slots: closable, open: [] }),
    }
    const profile = await profileFor(launcher.path, input, calledOff)
    const mark = prefix + randomText(MARK_LENGTH - PREFIX_LENGTH)
    const rules = join(runs, `${mark}.rules`)
    const status = join(runs, `${mark}.status`)
    await writeFile(
      rules,
      profile.fill({ mark, slot, door, closed: closed === 'all' ? [] : closed }),
      { mode: 0o600 },
    )
    return {
      prefix: [
        launcher.path,
        '-b',
        rules,
        '-s',
        status,
        ...givenFound(shared, own),
        ...(terminal === undefined ? [] : ['-t']),
        ...(terminal ?? []).flatMap(descriptor => ['-k', String(descriptor)]),
        '--',
      ],
      ...denials.follow(mark, areas),
      async held() {
        const told = await readFile(status, 'utf8').catch(() => '')
        await Promise.all([rules, status].map(path => rm(path, { force: true })))
        if (told.startsWith('A\nX')) return { kind: 'not-held', why: 'the program did not start' }
        if (told.startsWith('A')) return { kind: 'held' }
        return {
          kind: 'not-held',
          why: 'the sandbox could not be made, so the command did not run',
        }
      },
    }
  }

  const hidden: readonly HiddenPlace[] = [
    { root: base, as: 'absent', shown: [trustedCertificates] },
  ]
  return Object.freeze({
    hidden,
    own: [pnpmLocks()],
    trustedCertificates,
    closable,
    temporaryOf,
    async clear(slot: number) {
      const own = temporaryOf(slot)
      await rm(own, { recursive: true, force: true })
      await mkdir(own, { mode: 0o700 })
    },
    confine: (confinement: Confinement) => confine(confinement),
    async placed(pids: readonly number[], slots: readonly number[]) {
      const launcher = await launcherProgram()
      if (launcher.kind !== 'ready' || pids.length === 0) return new Map()
      const args = ['-p', ...slots.map(temporaryOf), ...pids.map(String)]
      const { stdout } = await run(launcher.path, args, { env: {} })
      return new Map(
        [...stdout.matchAll(/^(\d+) (-?\d+)$/gmu)].map(([, pid, at]) => [
          Number(pid),
          slots[Number(at)] ?? null,
        ]),
      )
    },
    async prove(calledOff?: AbortSignal) {
      const [proof] = await Promise.all([
        proveSeatbelt({ confine, temporaryOf, hidden }, calledOff),
        findTools(calledOff),
      ])
      return proof
    },
    close,
  })
}
