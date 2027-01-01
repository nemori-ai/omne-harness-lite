import { succeed } from '@omne-harness/operation-result'
import type { ToolResult } from '@omne-harness/tool-contract'
import {
  type FileCompareInput,
  type FileComparers,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'
import { createFilesAuthor } from '@omne-harness/tool-definitions'
import { expect, it } from 'vitest'
import { filesConstruction, filesFixture, productOf } from './fixtures/files.ts'
import { runRaw, value } from './run-author.ts'

const FOUND = { changed: [], followed: [], notices: [], unknown: [] }
type Answer = (input: FileCompareInput) => unknown
type Files = ReturnType<typeof filesFixture>['environment']['files']

/** One file to hand over and one it was made from, and a comparer that answers as the test says. */
function stand(
  answer: Answer | 'none' | 'absent',
  maxBytes = 100,
  filesOf: (files: Files) => Files = files => files,
) {
  const fixture = filesFixture({
    '/a.xlsx': '现在',
    '/old.xlsx': '底本',
    '/long.xlsx': 'x'.repeat(101),
    '/a.txt': '字',
  })
  fixture.stored.answer = put => succeed({ ...productOf(put), facts: { kind: 'file' } })
  const asked: FileCompareInput[] = []
  const borrowed: string[] = []
  const comparers: FileComparers = {
    borrow(extension) {
      borrowed.push(extension)
      if (typeof answer === 'string') return answer
      if (extension !== 'xlsx') return 'none'
      return {
        maxBytes,
        meant: '表!B2 for a cell',
        compare: async input => {
          asked.push(input)
          return answer(input) as never
        },
      }
    },
  }
  const author = value(createFilesAuthor(filesConstruction()))
  const publish = async (args: object, command = 'publish') => {
    const result = (await runRaw(
      author,
      command,
      { path: '/a.xlsx', ...args },
      {
        ...fixture.environment,
        files: filesOf(fixture.environment.files),
        comparers,
      },
    )) as ToolResult<ToolMessageContentBlock>
    const [first] = result.content
    const text = first?.kind === 'text' ? first.text : ''
    return { said: text.split('\n').slice(1, -1), brief: result.brief, result }
  }
  return { ...fixture, asked, borrowed, publish }
}
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes)
const BASE = { base: '/old.xlsx', meant: ['表!B2'] }

it('compares the bytes it hands over with the base, as what was meant and when', async () => {
  const on = stand(() => ({ kind: 'within', ...FOUND, changed: ['表!B2'] }))
  const { result } = await on.publish(BASE)
  expect(on.asked).toMatchObject([{ isNew: false, meant: ['表!B2'] }])
  expect([on.asked[0]!.now, on.asked[0]!.base].map(text)).toEqual(['现在', '底本'])
  expect(on.asked[0]!.at).toBeGreaterThan(Date.parse('2026-01-01'))
  expect(on.asked[0]!.signal).toBeInstanceOf(AbortSignal)
  expect(on.puts.map(({ bytes }) => text(bytes))).toEqual(['现在'])
  expect(result.content[1]).toMatchObject({ kind: 'file', name: 'a.xlsx' })
  await on.publish({ base: 'none' }, 'preview')
  expect(on.asked[1]).toMatchObject({ isNew: true, meant: [] })
  expect(on.asked[1]!.base).toBeUndefined()
})

it.each<[string, object, object, string[], string | undefined]>([
  [
    'only what was meant changed',
    {
      kind: 'within',
      changed: ['表!B2'],
      followed: ['表!B9', '总!A1'],
      notices: ['表!C3 may be old'],
      unknown: ['表!Z'],
    },
    BASE,
    [
      'Compared with its base: changed 1 place as meant (表!B2); nothing else.',
      'Changed along with them: 表!B9; 总!A1.',
      'To look at: 表!C3 may be old.',
      'In meant, but in neither file: "表!Z". Places are written so: 表!B2 for a cell.',
    ],
    '改了 1 处，跟着变 2 处，别的没动',
  ],
  [
    'nothing was found to look at',
    { kind: 'within', ...FOUND, changed: ['表!B2'] },
    BASE,
    ['Compared with its base: changed 1 place as meant (表!B2); nothing else.'],
    '改了 1 处，别的没动',
  ],
  [
    'only what nobody reads changed',
    { kind: 'within', ...FOUND },
    { base: '/old.xlsx' },
    ['Compared with its base: changed 0 places as meant; nothing else.'],
    '改了 0 处，别的没动',
  ],
  [
    'it could not be compared and no base was given',
    { kind: 'not-compared', why: 'it asks for a password' },
    {},
    ['Not compared with any base: it asks for a password. Nobody checked what else changed.'],
    '没有比成',
  ],
  [
    'nothing changed and nothing was to',
    { kind: 'same' },
    { base: '/old.xlsx' },
    ['Compared with its base: nothing is another.'],
    '和底本一样',
  ],
  [
    'it is new',
    { kind: 'new', created: '2027-01-01' },
    { base: 'none' },
    ['Not compared: it is new, by its own record made 2027-01-01.'],
    '新做的，没有比',
  ],
  [
    'it is new and places were written down without a base',
    { kind: 'new' },
    { meant: ['表!B2'] },
    ['Not compared: it is new.', 'meant was of no use: no base was given to compare with.'],
    '新做的，没有比',
  ],
  [
    'it could not be compared',
    { kind: 'not-compared', why: 'it asks for a password' },
    BASE,
    ['Not compared with its base: it asks for a password. Nobody checked what else changed.'],
    '没有比成',
  ],
])('hands a file over and says what was found when %s', async (_, answer, args, said, brief) => {
  const on = stand(() => answer)
  const told = await on.publish(args)
  expect(told.said).toEqual(said)
  expect(told.brief).toBe(brief)
  expect(on.puts).toHaveLength(1)
})

it.each<[string, object, object, string]>([
  [
    'more changed',
    {
      kind: 'beyond',
      ...FOUND,
      beyond: [{ at: '表!C3', says: 'its value changed', mayBeMeant: true }],
    },
    BASE,
    'publish did not run: "/a.xlsx" is another than its base in 1 place that meant does not name: "表!C3" (its value changed). Sending it again will not help. Instead: put them back as they were; or, where one was to change, add it to meant exactly as it is written here and send the call again.',
  ],
  [
    'what changed cannot be meant',
    {
      kind: 'beyond',
      ...FOUND,
      beyond: [{ at: '宏', says: 'the macros changed', mayBeMeant: false }],
    },
    BASE,
    'Instead: put them right: none of these goes through by naming it in meant.',
  ],
  [
    'some of it cannot be meant',
    {
      kind: 'beyond',
      ...FOUND,
      beyond: [
        { at: '宏', says: 'x', mayBeMeant: false },
        { at: '表', says: 'y', mayBeMeant: true },
      ],
    },
    BASE,
    '1 place of them cannot be meant and must be put right.',
  ],
  [
    'nothing changed though it was to',
    { kind: 'same' },
    BASE,
    '"/a.xlsx" says what its base says, and meant names 1 place that were to change.',
  ],
  [
    'it cannot be opened',
    { kind: 'broken', faults: ['a part is missing'] },
    {},
    '"/a.xlsx" cannot be opened: a part is missing.',
  ],
  [
    'it was made from another file and nobody says which',
    { kind: 'needs-base', because: 'created 2020-01-01' },
    {},
    '"/a.xlsx" was made from another file (created 2020-01-01), and the call does not say from which.',
  ],
])('keeps a file back and stores nothing when %s', async (_, answer, args, why) => {
  const on = stand(() => answer)
  await expect(on.publish(args)).rejects.toThrow(why)
  await expect(on.publish(args, 'preview')).rejects.toThrow(
    why.replace('publish did', 'preview did'),
  )
  expect(on.puts).toEqual([])
})

it('names twenty places and counts the others', async () => {
  const beyond = Array.from({ length: 23 }, (_, at) => ({
    at: `表!A${String(at)}`,
    says: 'x',
    mayBeMeant: true,
  }))
  const on = stand(() => ({ kind: 'beyond', ...FOUND, beyond }))
  await expect(on.publish(BASE)).rejects.toThrow(
    '"表!A19" (x); and 3 more, which a wider place in meant',
  )
  const many = stand(() => ({ kind: 'within', ...FOUND, changed: beyond.map(({ at }) => at) }))
  const { said, brief } = await many.publish(BASE)
  expect(said[0]).toMatch(
    /changed 23 places as meant \(表!A0;.*表!A19; and 3 more\); nothing else\.$/u,
  )
  expect(brief).toBe('改了 23 处，别的没动')
})

it.each<[string, Answer | 'absent', object, string]>([
  [
    'the comparer throws',
    () => {
      throw new Error('broken')
    },
    BASE,
    'the comparison broke',
  ],
  ['it answers what it may not', () => ({ kind: 'within' }), BASE, 'the comparison broke'],
  ['it is away', 'absent', BASE, 'what compares such files is away now'],
  [
    'the file is too large for it',
    () => ({ kind: 'same' }),
    { ...BASE, path: '/long.xlsx' },
    'it is larger than what is compared',
  ],
  [
    'the base is too large for it',
    () => ({ kind: 'same' }),
    { base: '/long.xlsx' },
    'the base is larger than the 100 bytes that are compared',
  ],
])('hands a file over unchecked, and says so, when %s', async (_, answer, args, why) => {
  const on = stand(answer)
  const { said, brief } = await on.publish(args)
  expect(said).toEqual([expect.stringContaining(`${why}. Nobody checked what else changed.`)])
  expect(brief).toBe('没有比成')
  expect(on.puts).toHaveLength(1)
})

it('hands over a file of a kind nobody compares as it ever did', async () => {
  const on = stand('none')
  const { said, brief, result } = await on.publish({ path: '/a.txt' })
  expect([said, brief]).toEqual([[], undefined])
  expect(result).not.toHaveProperty('brief')
  expect(on.borrowed).toEqual(['txt'])
  expect((await on.publish({ path: '/a.txt', base: '/old.xlsx' })).said).toEqual([
    'Not compared with its base: no comparison for .txt files here.',
  ])
  expect((await on.publish({ path: '/a.txt', base: 'none' })).said).toEqual([])
})

it('takes the base by a content reference, and fails as reading does when there is none to read', async () => {
  const on = stand(() => ({ kind: 'within', ...FOUND }))
  const ref = {
    storage: 'media',
    key: 'k',
    mediaType: 'x/y',
    bytes: '6',
    digest: `sha256:${'a'.repeat(64)}`,
  }
  on.originals.set(
    ref.digest,
    succeed({ mediaType: 'x/y', bytes: new TextEncoder().encode('附件') }) as never,
  )
  await on.publish({ base_ref: ref })
  expect(text(on.asked[0]!.base)).toBe('附件')
  await expect(
    on.publish({ base_ref: { ...ref, digest: `sha256:${'b'.repeat(64)}` } }),
  ).rejects.toThrow('nothing is kept under this reference')
  await expect(on.publish({ base: '/a.xlsx', base_ref: ref })).rejects.toThrow(
    'one of the two says what the file was made from',
  )
  await expect(on.publish({ base: '/gone.xlsx' })).rejects.toThrow(
    'there is nothing at "/gone.xlsx"',
  )
  expect(on.asked).toHaveLength(1)
  expect(on.puts).toHaveLength(1)
})

it('hands over what was compared, whatever becomes of the file meanwhile', async () => {
  const on = stand(() => {
    on.set('/a.xlsx', '换掉了')
    return { kind: 'within', ...FOUND }
  })
  await on.publish(BASE)
  expect(on.puts.map(({ bytes, declaredBytes }) => [text(bytes), declaredBytes])).toEqual([
    ['现在', 6],
  ])
})

it('does not fetch a base that is larger than what is compared', async () => {
  const on = stand(() => ({ kind: 'same' }))
  const digest = `sha256:${'c'.repeat(64)}`
  const ref = { storage: 'media', key: 'k', mediaType: 'x/y', bytes: '101', digest }
  expect((await on.publish({ base_ref: ref })).said).toEqual([
    'Not compared with its base: the base is larger than the 100 bytes that are compared. Nobody checked what else changed.',
  ])
  expect(on.asked).toEqual([])
})

type Read = Extract<Awaited<ReturnType<Files['read']>>, { kind: 'done' }>
/** The same files, where what one read gives is another thing. */
const reading =
  (of: string, change: (read: Read, offset: number) => Partial<Read['value']>) =>
  (files: Files): Files => ({
    ...files,
    async read(request) {
      const read = await files.read(request)
      if (read.kind !== 'done' || request.path !== of) return read
      return { ...read, value: { ...read.value, ...change(read, request.offsetBytes ?? 0) } }
    },
  })

it('reads a file to its end however little each read gives', async () => {
  const one = reading('/a.xlsx', ({ value: { bytes } }) => ({ bytes: bytes.subarray(0, 1) }))
  const on = stand(() => ({ kind: 'within', ...FOUND }), 100, one)
  await on.publish(BASE)
  expect(text(on.asked[0]!.now)).toBe('现在')
  expect(on.puts.map(({ bytes }) => text(bytes))).toEqual(['现在'])
})

it.each<[string, (read: Read, offset: number) => Partial<Read['value']>]>([
  ['is of another version', () => ({ version: 'another' })],
  ['ends early', () => ({ bytes: new Uint8Array() })],
  [
    'is longer than it was',
    ({ value: { bytes } }) => ({ bytes: new Uint8Array(bytes.length + 1) }),
  ],
])('hands nothing over when a file %s while it is read whole', async (_, change) => {
  for (const of of ['/a.xlsx', '/old.xlsx']) {
    const on = stand(() => ({ kind: 'within', ...FOUND }), 100, reading(of, change))
    await expect(on.publish(BASE)).rejects.toThrow(`"${of}" changed while it was read`)
    expect([on.asked, on.puts]).toEqual([[], []])
  }
})

it('hands nothing over when a file is replaced or gone between the first look and the reading', async () => {
  const looks = { count: 0 }
  const replaced = stand(
    () => ({ kind: 'within', ...FOUND }),
    100,
    files => ({
      ...files,
      async stat(request) {
        if (request.path === '/a.xlsx' && (looks.count += 1) === 2)
          replaced.set('/a.xlsx', '换掉', '2')
        return files.stat(request)
      },
    }),
  )
  await expect(replaced.publish(BASE)).rejects.toThrow('"/a.xlsx" changed while it was read')
  const gone = stand(
    () => ({ kind: 'within', ...FOUND }),
    100,
    files => ({
      ...files,
      read: request => files.read({ ...request, path: '/gone' }),
    }),
  )
  await expect(gone.publish(BASE)).rejects.toThrow('there is nothing at')
  expect([...replaced.puts, ...gone.puts]).toEqual([])
})
