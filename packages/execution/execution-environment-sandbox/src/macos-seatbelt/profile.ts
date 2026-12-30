import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { areaOf, depthOf, type Area, type Treatment } from '../rules.ts'
import { SEATBELT_RULES } from './rules-text.ts'

const run = promisify(execFile)

const KINDS: Readonly<Record<Treatment, string>> = {
  write: 'write',
  read: 'read',
  refused: 'secret',
  absent: 'hidden',
}
const parentsOf = (path: string): readonly string[] =>
  path
    .split('/')
    .slice(1, -1)
    .map((_, index, names) => `/${names.slice(0, index + 1).join('/')}`)

/** The places from the outside in, and the way to each one seen inside another that is not: a program that cannot look at a
 *  directory above cannot stand in it either. */
export function placeParameters(areas: readonly Area[]): readonly string[] {
  const isClosed = (path: string) =>
    ['refused', 'absent'].includes(areaOf(areas, path)?.as ?? 'read')
  const seen = areas.filter(({ as }) => as === 'write' || as === 'read')
  const ways = new Set(seen.flatMap(({ path }) => [...parentsOf(path), '/']).filter(isClosed))
  return [
    ...areas.map(({ path, as }, order) => ({ path, kind: KINDS[as], order })),
    ...[...ways].map(path => ({ path, kind: 'pass', order: areas.length })),
  ]
    .toSorted((a, b) => depthOf(a.path) - depthOf(b.path) || a.order - b.order)
    .map(({ path, kind }, index) => `AREA_${index}=${kind}:${path}`)
}

export const MARK_LENGTH = 20
/** No program listens on it, so closing it closes nothing. Zero would read as any port. */
const NO_PORT = 1
const BLANK_MARK = 'T'.repeat(MARK_LENGTH)

/** The name of a temporary directory, all of one length, so that one can be written over another. */
export const slotName = (slot: number): string => `s${String(slot).padStart(7, '0')}`
/** Stands for it in the places given to compile; no slot has this name. In small letters, as the compiler keeps paths. */
export const ANY_SLOT = 'sqxzqxzq'

/** What one start fills in: who it is in the log of the system, which slot it has, its door, and the ports somebody listens on already. */
export type Filling = Readonly<{
  mark: string
  slot: number
  door: number | null
  closed: readonly number[]
}>
export type Profile = Readonly<{ slots: number; fill(filling: Filling): Buffer }>

export type ProfileInput = Readonly<{
  areas: readonly Area[]
  /** The directory the system gives every program of this user; in the sandbox it is not there. */
  sharedTemporary: string
  /** Ports of this machine it may open and reach, but those filled in as closed. Zero: none of them. */
  slots: number
}>

const bytesOf = (port: number) => Buffer.from([port & 255, port >> 8])

function* placesOf(bytes: Buffer, wanted: Buffer): Generator<number> {
  for (let at = bytes.indexOf(wanted); at >= 0; at = bytes.indexOf(wanted, at + 1)) yield at
}

const HIGH = 0x80

/** Ports to stand for the ones filled in later: both bytes high, and none like two bytes of a path. */
function standIns(count: number, places: readonly string[], attempt: number): readonly number[] {
  const taken = new Set<number>()
  for (const place of places) {
    const bytes = Buffer.from(place)
    for (let at = 0; at + 1 < bytes.length; at += 1) taken.add(bytes.readUInt16LE(at))
  }
  const found: number[] = []
  for (let turn = attempt * 977; found.length < count; turn += 1) {
    const port = ((HIGH + (Math.floor(turn / 127) % 127)) << 8) | (HIGH + (turn % 127))
    if (!taken.has(port)) found.push(port)
  }
  return found
}

/** What the launcher said of it, without the arguments it was started with. */
const saidBy = (error: unknown): string => {
  const said = error instanceof Error ? String(Reflect.get(error, 'stderr') ?? '') : ''
  return said.split('\n').find(line => line !== '') ?? 'the launcher did not answer'
}

const ATTEMPTS = 8

/** Compiles the rules of these places once; every start only fills its own values into the bytes. */
export async function compileProfile(
  launcher: string,
  { areas, sharedTemporary, slots }: ProfileInput,
  directory: string,
): Promise<Profile> {
  const places = placeParameters(areas)
  const stage = await mkdtemp(join(directory, 'rules-'))
  try {
    const text = join(stage, 'rules.sb')
    const made = join(stage, 'rules.bin')
    await writeFile(text, SEATBELT_RULES)
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const [door, ...closed] = standIns(slots + 1, places, attempt)
      const given = [
        `TAG=${BLANK_MARK}`,
        `PROXY=${door}`,
        `USERTEMP=${sharedTemporary}`,
        ...places,
        ...(slots === 0 ? [] : ['LOCAL=1']),
        ...closed.map((port, index) => `NOPORT_${index}=${port}`),
      ]
      const args = ['-o', made, '-f', text, ...given.flatMap(each => ['-D', each])]
      await run(launcher, args, { env: {}, timeout: 30_000 }).catch((error: unknown) => {
        throw new Error(saidBy(error))
      })
      const bytes = await readFile(made)
      const marks = [...placesOf(bytes, Buffer.from(BLANK_MARK))]
      const spots = [door!, ...closed].map(port => [...placesOf(bytes, bytesOf(port))])
      const slotsAt = [...placesOf(bytes, Buffer.from(ANY_SLOT))]
      if (marks.length > 0 && spots.every(found => found.length === 1))
        return profileOf(bytes, { marks, slotsAt, spots: spots.flat() })
    }
    throw new Error('the compiled rules do not show where their values stand')
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

type Blanks = Readonly<Record<'marks' | 'slotsAt' | 'spots', readonly number[]>>

function profileOf(bytes: Buffer, { marks, slotsAt, spots }: Blanks): Profile {
  const [doorAt, ...closedAt] = spots
  return Object.freeze({
    slots: closedAt.length,
    fill({ mark, slot, door, closed }: Filling): Buffer {
      if (mark.length !== MARK_LENGTH || closed.length > closedAt.length)
        throw new RangeError('a filling does not fit the compiled rules')
      const filled = Buffer.from(bytes)
      for (const at of marks) filled.write(mark, at, 'latin1')
      for (const at of slotsAt) filled.write(slotName(slot), at, 'latin1')
      filled.writeUInt16LE(door ?? NO_PORT, doorAt!)
      closedAt.forEach((at, index) => filled.writeUInt16LE(closed[index] ?? NO_PORT, at))
      return filled
    },
  })
}
