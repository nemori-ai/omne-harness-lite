import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import type { FileDigest, FileRequest, FileSystemFacility } from '../index.ts'
import { NotApplicable, type ConformanceCase } from './case.ts'

/** One directory with nothing in it, and what the cases need to stand beside the facility. */
export type ContentChangesSubject = Readonly<{
  facility: FileSystemFacility<unknown>
  directory: string
  /** What there is to be changed the way it is offered here. */
  by: 'exchange' | 'link'
  request(path: string, objectAt?: string): Promise<FileRequest<unknown>>
  put(path: string, text: string): Promise<void>
  textAt(path: string): Promise<string | undefined>
  /** Does this once, when the next change has checked the content and has yet to put anything in its place. */
  onceChecked?(act: () => Promise<void>): void
  dispose?(): Promise<void>
}>

export type ContentChangesOptions = Readonly<{
  subject(): ContentChangesSubject | Promise<ContentChangesSubject>
}>

const bytes = (text: string) => new TextEncoder().encode(text)
const digestOf = (text: string): FileDigest =>
  `sha256:${createHash('sha256').update(text).digest('hex')}`
const holding = (text: string) => ({ expected: { digest: digestOf(text) } })

function matches(actual: unknown, expected: object): void {
  for (const [key, value] of Object.entries(expected))
    assert.deepEqual(Reflect.get(Object(actual), key), value, `${key} of ${JSON.stringify(actual)}`)
}
const conflict = (text: string | null) => ({
  kind: 'rejected',
  reason: 'conflict',
  present: text === null ? null : { digest: digestOf(text), executable: false },
})

/** A facility need not take every operation on the condition of a content; one that it takes it does as asked. */
function applicable<A extends Readonly<{ kind: string }>>(answer: A): A {
  if (answer.kind === 'rejected' && Reflect.get(answer, 'reason') === 'unsupported')
    throw new NotApplicable('not taken on the condition of a content here')
  return answer
}

type Case = (subject: ContentChangesSubject, file: string) => Promise<void>

async function write(
  { facility, request }: ContentChangesSubject,
  file: string,
  was: string,
  text: string,
) {
  const asked = { ...(await request(file)), ...holding(was) }
  return facility.write({ ...asked, mode: 'replace', bytes: bytes(text) })
}

async function setsAside(
  subject: ContentChangesSubject,
  file: string,
  change: () => Promise<unknown>,
) {
  if (subject.onceChecked === undefined)
    throw new NotApplicable('nothing comes between the check and the change here')
  subject.onceChecked(() => subject.put(file, 'theirs'))
  const answer = await change()
  matches(answer, { kind: 'done' })
  const kept: unknown = Reflect.get(Object(Reflect.get(Object(answer), 'value')), 'kept')
  assert.ok(kept, 'where the other content is')
  const asked = await subject.request(subject.directory)
  const read = await subject.facility.readKept({ ...asked, kept: kept as { id: string } })
  assert.ok(read.kind === 'done', JSON.stringify(read))
  assert.equal(new TextDecoder().decode(read.value.bytes), 'theirs')
}

const cases: Readonly<Record<string, Case>> = {
  'says that it changes files on their content, and how': async (subject, file) => {
    const asked = { ...(await subject.request(file)), contentChecked: true as const }
    const answer = await subject.facility.stat(asked)
    assert.ok(answer.kind === 'done', JSON.stringify(answer))
    assert.deepEqual(answer.value.contentChecked, { kind: 'offered', by: subject.by })
  },
  'replaces a file that has the content expected': async (subject, file) => {
    matches(await write(subject, file, 'before', 'after'), { kind: 'done' })
    assert.equal(await subject.textAt(file), 'after')
  },
  'answers a conflict with what is there and changes nothing': async (subject, file) => {
    matches(await write(subject, file, 'as it was', 'after'), conflict('before'))
    assert.equal(await subject.textAt(file), 'before')
  },
  'creates a file only where there is none': async (subject, file) => {
    const { directory, facility, request, textAt } = subject
    const create = async (path: string) =>
      facility.write({
        ...(await request(path, directory)),
        mode: 'create',
        bytes: bytes('new'),
        expected: 'absent',
      })
    matches(await create(file), conflict('before'))
    matches(await create(`${directory}/new`), { kind: 'done' })
    assert.equal(await textAt(file), 'before')
    assert.equal(await textAt(`${directory}/new`), 'new')
  },
  'removes a file only when it has the content expected': async (subject, file) => {
    const remove = async (was: string) =>
      subject.facility.remove({
        ...(await subject.request(file)),
        ...holding(was),
        recursive: false,
      })
    matches(applicable(await remove('as it was')), conflict('before'))
    assert.equal(await subject.textAt(file), 'before')
    matches(await remove('before'), { kind: 'done' })
    assert.equal(await subject.textAt(file), undefined)
  },
  'changes no file of a batch when one of them holds something else': async (subject, file) => {
    const { facility, directory, request, put, textAt } = subject
    const other = `${directory}/other`
    await put(other, 'before')
    const entry = async (path: string, was: string) => {
      const { named } = await request(path)
      return { path, named, bytes: bytes('after'), ...holding(was) }
    }
    const { path: _, named: __, ...asked } = await request(directory)
    const wrong = [await entry(file, 'before'), await entry(other, 'as it was')]
    matches(applicable(await facility.commitBatch({ ...asked, entries: wrong })), {
      kind: 'rejected',
      reason: 'conflict',
    })
    assert.deepEqual([await textAt(file), await textAt(other)], ['before', 'before'])
    const right = [await entry(file, 'before'), await entry(other, 'before')]
    matches(await facility.commitBatch({ ...asked, entries: right }), { kind: 'done' })
    assert.deepEqual([await textAt(file), await textAt(other)], ['after', 'after'])
  },
  'sets aside what another writes between the check and the replacement': (subject, file) =>
    setsAside(subject, file, () => write(subject, file, 'before', 'after')),
  'sets aside what another writes between the check and the removal': (subject, file) =>
    setsAside(subject, file, async () => {
      const removal = { ...(await subject.request(file)), ...holding('before') }
      return subject.facility.remove({ ...removal, recursive: false })
    }),
}

/** What a files facility that offers changes on the content of a file does with them, whatever it does them by. */
export const contentChangesConformance = ({
  subject,
}: ContentChangesOptions): readonly ConformanceCase[] =>
  Object.entries(cases).map(([name, check]) => ({
    name,
    async run() {
      const made = await subject()
      try {
        const file = `${made.directory}/note.md`
        await made.put(file, 'before')
        await check(made, file)
      } finally {
        await made.dispose?.()
      }
    },
  }))
