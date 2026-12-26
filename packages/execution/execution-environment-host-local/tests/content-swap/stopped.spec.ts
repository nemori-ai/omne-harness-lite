/**
 * @module-tag slow
 * Each case starts a process and kills it in the middle of a change.
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { SwapStep } from '../../src/content-swap/file-swap.ts'
import {
  asideIn,
  at,
  bench,
  by,
  clear,
  common,
  filesOf,
  holdsDirectories,
  sideNamesIn,
  type Bench,
} from './changing.ts'

const child = fileURLToPath(new URL('stopping-child.ts', import.meta.url))

let b: Bench
let path: string

beforeEach(async ({ skip }) => {
  skip(!holdsDirectories)
  b = await bench()
  path = join(b.dir, 'note.md')
})

afterEach(() => clear(b))

const onDisk = async () => (existsSync(path) ? await readFile(path, 'utf8') : null)

const setAside = async () => {
  const files = filesOf(b)
  const directory = asideIn(b)
  if (!existsSync(directory)) return []
  const texts = await Promise.all(
    (await readdir(directory)).map(async id => {
      const read = await files.readKept({ ...common, kept: { id } })
      return read.kind === 'done' ? new TextDecoder().decode(read.value.bytes) : read.kind
    }),
  )
  return texts.sort()
}

/** Where names are exchanged, the new content goes under the name of what was there first: it cannot be told from that. */
const given = by === 'link' ? [] : ['after']
/** The step the two ways have between the new content and the change itself. */
const byWay = (operation: string) =>
  [[operation, by === 'link' ? 'linked' : 'named', 'before', given]] as const

/** What is at the path once the process is gone, and what is set aside once the directory has been listed. */
const cases: readonly (readonly [string, SwapStep, string | null, readonly string[]])[] = [
  ['checked', 'created', 'before', []],
  ['checked', 'staged', 'before', []],
  ...byWay('checked'),
  ['checked', 'checked', 'before', []],
  ['checked', 'swapped', 'after', ['before']],
  ['crossed', 'swapped', 'after', ['theirs']],
  ['crossed', 'found', 'after', ['theirs']],
  ['crossed', 'kept', 'after', ['theirs', 'theirs']],
  ['checked', 'released', 'after', []],
  ['plain', 'created', 'before', []],
  ['plain', 'staged', 'before', []],
  ['plain', 'swapped', 'after', []],
  ['create', 'created', null, []],
  ['create', 'staged', null, []],
  ['create', 'swapped', 'after', []],
  ['new', 'created', null, []],
  ['new', 'staged', null, []],
  ['new', 'swapped', 'after', []],
  ...(process.platform !== 'darwin' ? ([['remove', 'linked', 'before', []]] as const) : []),
  ['remove', 'checked', 'before', []],
  ['remove', 'swapped', null, ['before']],
  ['remove', 'released', null, []],
  ...byWay('batch'),
  ['batch', 'checked', 'before', []],
  ['batch', 'swapped', 'after', ['before']],
  ['batch', 'released', 'after', []],
]

it.for(cases)(
  'a %s change stopped once %s leaves the file whole, and what it left is taken up',
  async ([operation, step, there, kept]) => {
    if (operation !== 'create' && operation !== 'new') await writeFile(path, 'before')
    const stopped = spawnSync(
      process.execPath,
      ['--conditions=source', child, operation, step, b.base, path],
      { encoding: 'utf8' },
    )
    expect(stopped.signal, stopped.stderr).toBe('SIGKILL')
    expect(await onDisk()).toBe(there)

    const files = filesOf(b, { rooted: true })
    if (there !== null)
      expect(await files.read(await at(path))).toMatchObject({
        kind: 'done',
        value: { bytes: new TextEncoder().encode(there) },
      })
    const listed = await files.list(await at(b.dir))
    expect(listed.kind === 'done' && listed.value.entries.map(entry => entry.name)).toEqual(
      there === null ? [] : ['note.md'],
    )
    expect(await sideNamesIn(b.dir)).toEqual([])
    expect(await onDisk()).toBe(there)
    expect(await setAside()).toEqual(kept)
  },
)
