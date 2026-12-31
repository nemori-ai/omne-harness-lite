import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { expect, it } from 'vitest'
import {
  sessionIn,
  type Around,
} from '../../../../../packages/tool/tool-host-local/tests/files-call.ts'

const FILE = 'notes.md'
const LINES = 6
const FIRST = Array.from({ length: LINES }, (_, index) => `agent ${index}.0\n`).join('')

/** What a person does at one moment of a call: nothing, a save that is over before it goes on, into the file as it lies there or by another one put in its place, or one of the latter that goes on beside it. */
const MOMENTS = ['rest', 'into', 'over', 'beside'] as const
type Moment = (typeof MOMENTS)[number]
type Step = Readonly<{ command: 'edit' | 'patch' | 'write'; line: number; moments: Moment[] }>

const steps = fc.array(
  fc.record({
    command: fc.constantFrom('edit' as const, 'patch' as const, 'write' as const),
    line: fc.nat(LINES - 1),
    moments: fc.array(fc.constantFrom(...MOMENTS), { maxLength: 8 }),
  }),
  { minLength: 1, maxLength: 5 },
)

/** Saves as an editor does: all of the file, with one line more. */
function personIn(root: string) {
  const said: string[] = []
  const under: Promise<void>[] = []
  let turn = Promise.resolve()
  const save = (into: boolean) => {
    const line = `person ${said.length}\n`
    said.push(line)
    turn = turn.then(async () => {
      const text = await readFile(join(root, FILE), 'utf8')
      const own = join(root, into ? FILE : '.person')
      await writeFile(own, `${line}${text}`)
      if (!into) await rename(own, join(root, FILE))
    })
    under.push(turn)
    return turn
  }
  const during =
    (moments: readonly Moment[]): Around =>
    files => {
      const left = [...moments]
      const moment = async () => {
        const now = left.shift()
        if (now === undefined || now === 'rest') return
        const saved = save(now === 'into')
        if (now !== 'beside') await saved
      }
      return {
        ...files,
        async read(request) {
          await moment()
          return files.read(request)
        },
        async write(request) {
          await moment()
          return files.write(request)
        },
        async commitBatch(request) {
          await moment()
          return files.commitBatch(request)
        },
      }
    }
  return { said, during, over: () => Promise.all(under) }
}

/** Every line a person saved is in the file at the end, or was said to be set aside. */
async function keepsWhatIsSaid(given: readonly Step[], on: Around = files => files) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'files-together-')))
  try {
    const root = join(base, 'work')
    await mkdir(root)
    await writeFile(join(root, FILE), FIRST)
    const session = sessionIn(root, base)
    const person = personIn(root)
    const known = Array.from({ length: LINES }, (_, index) => `agent ${index}.0`)
    const told: string[] = []
    let round = 0
    const read = async () => {
      const answer = await session.call('read', { path: FILE }, { fromProgram: true })
      return (answer.data as { text: string }).text
    }
    let text = await read()
    for (const { command, line, moments } of given) {
      round += 1
      const [old_text = '', new_text] = [known[line], `agent ${line}.${round}`]
      const edit = { path: FILE, old_text, new_text }
      const params = {
        edit,
        patch: { edits: [edit] },
        write: { path: FILE, mode: 'replace', text: text.replace(old_text, new_text) },
      }[command]
      const around: Around = files => person.during(moments)(on(files))
      const answer = await session.call(command, params, { around })
      told.push(answer.text)
      await person.over()
      text = await read()
      const [now = ''] = new RegExp(`agent ${line}\\.\\d+`, 'u').exec(text) ?? []
      // A save that goes on beside the call may put back all of a file read before it.
      if (!moments.includes('beside')) expect(now).toBe(answer.isDone ? new_text : old_text)
      known[line] = now
    }
    const aside = told.filter(answer => /set.aside/u.test(answer)).length
    const lost = person.said.filter(line => !text.includes(line))
    return lost.length <= aside
  } finally {
    await rm(base, { recursive: true, force: true })
  }
}

it('loses no line a person saves while an agent changes the same file', { timeout: 120_000 }, () =>
  fc.assert(
    fc.asyncProperty(steps, given => keepsWhatIsSaid(given)),
    { numRuns: 60 },
  ),
)

it(
  'finds a lost line once the write goes on whatever the file holds',
  { timeout: 120_000 },
  async () => {
    const unconditional: Around = files => ({
      ...files,
      write: ({ expected: _expected, ...request }) => files.write(request),
      async commitBatch({ entries, ...request }) {
        const versions = entries.map(async ({ path, bytes, named }) => {
          const now = await files.stat({ ...request, path, named })
          const expectedVersion = now.kind === 'done' ? now.value.version : null
          return { path, bytes, named, expectedVersion }
        })
        return files.commitBatch({ ...request, entries: await Promise.all(versions) })
      },
    })
    const found = await fc.check(
      fc.asyncProperty(steps, given => keepsWhatIsSaid(given, unconditional)),
      { numRuns: 60 },
    )
    expect(found.failed).toBe(true)
  },
)
