import type { OfficeLayout, Recounted, Seen, Unlaid } from '@omne-harness/office-files-engine'
import { attachOfficeLayout, createOfficeAuthor } from '@omne-harness/office-files-tools'
import { readJsonText } from '@omne-harness/json-text'
import { succeed } from '@omne-harness/operation-result'
import { createIndependentToolScope, executeTool } from '@omne-harness/tool'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import { callFailureText, ToolCallError } from '@omne-harness/tool-contract/provider'
import type { FilesAuthorEnvironment } from '@omne-harness/tool-definitions/authoring'
import { expect, it } from 'vitest'

const limits = {
  maxBytes: 999,
  maxDepth: 9,
  maxItems: 9,
  maxMembers: 9,
  maxStringLength: 99,
  maxNumberLength: 9,
}
function author(given: object = { resultMaxBytes: 65_536, fileMaxBytes: 100 }) {
  const read = readJsonText(JSON.stringify(given), limits)
  if (read.kind !== 'ok') throw new Error(read.kind)
  return createOfficeAuthor(read.value)
}

type Given = Readonly<{
  recounted?: Recounted | Unlaid
  seen?: Seen | Unlaid
  inside?: Readonly<{ said: string }> | Unlaid
  isAway?: boolean
  onWrite?: 'conflict'
}>
const COUNTED: Recounted = {
  bytes: new TextEncoder().encode('新'),
  written: [],
  apart: [],
  uncounted: [],
  fonts: [],
}
const SEEN: Seen = { pictures: [], pages: 1, fonts: [], found: [], unmeasured: [] }
const PNG = new Uint8Array([137, 80])

/** A call over files that are kept here, and a layout program that answers as the test says. */
const FINE = { said: 'Looked into the file.' }
function stand({
  recounted = COUNTED,
  seen = SEEN,
  inside = FINE,
  isAway = false,
  onWrite,
}: Given = {}) {
  const files = new Map(
    Object.entries({ '/w/a.xlsx': '表', '/w/old.xlsx': '旧', '/w/long.xlsx': 'x'.repeat(101) }),
  )
  const versions = new Map<string, number>()
  const versionOf = (path: string) => String(versions.get(path) ?? 1)
  const bytesOf = (path: string) => new TextEncoder().encode(files.get(path))
  const requestId = 'r'
  const missing = { kind: 'rejected', requestId, reason: 'notFound' } as const
  const identity = (path: string) => ({
    object: { token: path },
    handle: { object: { token: path }, generation: 'g' },
    version: versionOf(path),
  })
  const writes: object[] = []
  const asked: unknown[] = []
  const puts: Uint8Array[] = []
  const environment = {
    directory: '/w',
    files: {
      async stat({ path }: { path: string }) {
        if (path === '/w')
          return {
            kind: 'done',
            requestId,
            value: { ...identity(path), type: 'directory', sizeBytes: 0, modifiedMs: 1 },
          }
        if (!files.has(path)) return missing
        const sizeBytes = bytesOf(path).byteLength
        return {
          kind: 'done',
          requestId,
          value: { ...identity(path), type: 'file', sizeBytes, modifiedMs: 1 },
        }
      },
      async read({ path }: { path: string }) {
        if (!files.has(path)) return missing
        const bytes = bytesOf(path)
        return {
          kind: 'done',
          requestId,
          value: { ...identity(path), bytes, nextOffsetBytes: bytes.length, eof: true },
        }
      },
      async write(request: { path: string; bytes: Uint8Array; expectedVersion?: string }) {
        if (onWrite !== undefined) return { kind: 'rejected', requestId, reason: onWrite }
        const { bytes, ...rest } = request
        writes.push({ ...rest, text: new TextDecoder().decode(bytes) })
        versions.set(request.path, 2)
        return { kind: 'done', requestId, value: { ...identity(request.path), effect: 'replaced' } }
      },
    },
    media: {
      async put({ bytes }: { bytes: Uint8Array }) {
        puts.push(bytes)
        const ref = {
          storage: 'media',
          key: 'k',
          mediaType: 'image/png',
          bytes: '2',
          digest: `sha256:${'a'.repeat(64)}`,
        }
        return succeed({ ref, facts: { kind: 'image', widthPixels: 2, heightPixels: 1 } })
      },
    },
  } as unknown as FilesAuthorEnvironment
  const layout: OfficeLayout = {
    recounted: async (...given) => (asked.push(given[0]), recounted),
    seen: async (...given) => (asked.push(given[0]), seen),
    checked: async () => inside,
    close: async () => {},
  }

  async function call(command: string, args: object): Promise<unknown> {
    const made = author()
    if ('failure' in made) throw new Error(JSON.stringify(made.failure))
    const registration = readToolRegistration(made.ok)
    if (registration?.kind !== 'commands') throw new Error('no commands')
    const operation = registration.operations.find(([name]) => name === command)![1]
    const text = JSON.stringify(args)
    const parsed = operation.author.parameters.parse({
      original: text,
      effective: text,
      complete: true,
    })
    if ('failure' in parsed) throw new Error(JSON.stringify(parsed.failure))
    const scope = createIndependentToolScope({
      limits: {
        authorBufferBytes: 65_536,
        authorBufferItems: 100,
        authorWaitHistoryBytes: 65_536,
        authorWaitHistoryItems: 100,
      },
      signal: new AbortController().signal,
      process: null,
      waits: null,
    })
    if ('failure' in scope) throw new Error('no scope')
    const { executor } = operation.author
    if (!('execute' in executor)) throw new Error('it does not run at once')
    let failed: string | undefined
    const execute: typeof executor.execute = async (...given) => {
      try {
        return await executor.execute(...given)
      } catch (error) {
        if (!(error instanceof ToolCallError)) throw error
        failed = callFailureText(`Office ${command}`, error.failure)
        throw error
      }
    }
    const attached = isAway ? scope.ok : attachOfficeLayout(scope.ok, layout)
    const answer = await executeTool(parsed.ok, { execute }, environment, attached)
    if (failed !== undefined) return failed
    if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
    return answer.ok
  }
  return { call, writes, asked, puts }
}
const told = (answer: unknown) => String(Reflect.get(Object(answer), 'text') ?? answer).split('\n')
type Block = Readonly<{ kind: string; text?: string }>
const blocksOf = (answer: unknown) => Reflect.get(Object(answer), 'content') as readonly Block[]

it('writes the values that were counted over the file as it was read, and tells of each kind', async () => {
  const on = stand({
    recounted: {
      ...COUNTED,
      written: [
        { at: '表!B1', value: '42' },
        { at: '表!C1', value: '#DIV/0!' },
      ],
      apart: [{ at: '表!D1', kept: '1', counted: '2' }],
      uncounted: [{ at: '表!E1', why: 'outside' }],
    },
  })
  const answer = await on.call('recalc', { path: 'a.xlsx' })
  expect(told(answer)).toEqual([
    'done Office recalc path="a.xlsx" resolved_path="/w/a.xlsx" version="2"',
    'Written: 表!B1 = 42; 表!C1 = #DIV/0!.',
    'Errors among them: 表!C1 #DIV/0!.',
    'Left as they were, though counted otherwise here: 表!D1 keeps 1, counted 2. If they hang on your change, send the call again with base.',
    'Not counted: 表!E1 (takes from another workbook). Excel counts them when the file is opened there.',
  ])
  expect(Reflect.get(Object(answer), 'brief')).toBe('重算，写回 2 格')
  expect(on.writes).toEqual([
    { path: '/w/a.xlsx', mode: 'replace', expectedVersion: '1', text: '新' },
  ])
})

it('writes nothing when every value is right, and gives the base along', async () => {
  const on = stand({ recounted: { ...COUNTED, apart: [{ at: '表!D1', kept: '1', counted: '2' }] } })
  const answer = await on.call('recalc', { path: 'a.xlsx', base: 'old.xlsx' })
  expect(told(answer).slice(1)).toEqual([
    'No value had to be written.',
    'Left as they were, though counted otherwise here: 表!D1 keeps 1, counted 2. They hang on nothing that changed; tell the user rather than write them over.',
  ])
  expect(on.writes).toEqual([])
  const [{ bytes, base }] = on.asked as [Record<string, Uint8Array>]
  expect([bytes, base].map(each => new TextDecoder().decode(each))).toEqual(['表', '旧'])
})

it('says so when the file changed before the values could be written', async () => {
  const on = stand({
    recounted: { ...COUNTED, written: [{ at: '表!B1', value: '1' }] },
    onWrite: 'conflict',
  })
  expect(await on.call('recalc', { path: 'a.xlsx' })).toContain('"a.xlsx" (/w/a.xlsx)')
  expect(on.writes).toEqual([])
})

it('shows the pages asked for, each by its name, with what is wrong in them', async () => {
  const on = stand({
    seen: {
      pages: 9,
      pictures: [1, 3].map(page => ({ page, width: 2, height: 1, bytes: PNG })),
      found: [
        { at: '第 1 张 › 标题 1', says: 'its words leave it: 30 pt at the bottom' },
        { at: '', says: 'a number does not fit' },
      ],
      unmeasured: ['第 3 张 › 框'],
      fonts: ['方正小标宋'],
    },
  })
  const answer = await on.call('render', { path: 'a.xlsx', pages: ['3', '1-2', '2'] })
  expect(on.asked).toMatchObject([{ part: { pages: [3, 1, 2] } }])
  const content = blocksOf(answer)
  expect(content.map(({ kind, text }) => text?.split('\n') ?? kind)).toEqual([
    [
      'done Office render path="a.xlsx" resolved_path="/w/a.xlsx"',
      'Shown: 1, 3 of 9; give pages to see others.',
      'Wrong, as measured:',
      '- 第 1 张 › 标题 1: its words leave it: 30 pt at the bottom',
      '- a number does not fit',
      'Not measured: 第 3 张 › 框.',
      'Not on this computer, so the widths are not exact: 方正小标宋. Say so if the layout matters.',
      FINE.said,
    ],
    ['page 1'],
    'image',
    ['page 3'],
    'image',
  ])
  expect(on.puts).toEqual([PNG, PNG])
  expect(Reflect.get(Object(answer), 'brief')).toBe('看过排版，量出 2 处毛病')
})

it('shows one block of a sheet, and says when nothing was found wrong', async () => {
  const on = stand({
    seen: { ...SEEN, pictures: [{ sheet: '表', range: 'A1:B2', width: 2, height: 1, bytes: PNG }] },
  })
  const answer = await on.call('render', { path: 'a.xlsx', sheet: '表', range: 'A1:B2' })
  expect(on.asked).toMatchObject([{ part: { sheet: '表', range: 'A1:B2' } }])
  expect(blocksOf(answer).map(({ text }) => text)).toEqual([
    expect.stringMatching(/\nMeasured, and nothing found wrong: /u),
    '表!A1:B2',
    undefined,
  ])
  expect(Reflect.get(Object(answer), 'brief')).toBe('看过排版，没量出毛病')
})

it.each([
  [{ pages: ['0'] }, 'pages'],
  [{ pages: ['3-1'] }, 'pages'],
  [{ pages: ['全部'] }, 'pages'],
  [{ pages: ['1-500'] }, 'pages'],
  [{ range: 'A1' }, 'it goes with sheet'],
])('takes no part such as %j', async (part, said) => {
  const on = stand()
  expect(await on.call('render', { path: 'a.xlsx', ...part })).toContain(said)
  expect(on.asked).toEqual([])
})

it.each<[string, Given, object, string]>([
  ['nothing is there', {}, { path: 'gone.xlsx' }, 'there is nothing at'],
  ['it is a folder', {}, { path: '/w' }, '"/w" is not a file'],
  ['it is too large', {}, { path: 'long.xlsx' }, 'larger than the 100 bytes'],
  ['the program is away', { isAway: true }, { path: 'a.xlsx' }, 'the layout program is away now'],
  ...(
    [
      ['unreadable', 'cannot be taken: why; do not hand it over'],
      ['too-large', 'ask for fewer pages'],
      ['too-many', 'ask for fewer pages'],
      ['too-long', 'took too long: why'],
      ['stopped', 'Stopped: the call was asked to stop'],
      ['failed', 'the layout program failed on'],
    ] as const
  ).map(([none, said]): [string, Given, object, string] => [
    none,
    { seen: { none, said: 'why' }, recounted: { none, said: 'why' } },
    { path: 'a.xlsx' },
    said,
  ]),
])('says what stands in the way when %s', async (_, given, args, said) => {
  const on = stand(given)
  expect(await on.call('render', args)).toContain(said)
  expect(await on.call('recalc', args)).toContain(said)
  expect([on.writes, on.puts]).toEqual([[], []])
})

const UNCONFINED: Unlaid = { none: 'unavailable', said: 'there is no way to confine it' }

it('says what stands in the file where the layout cannot be shown, and that nobody looked at it', async () => {
  const on = stand({ seen: UNCONFINED, inside: { said: 'Wrong in the file:\n- #REF!: 表!B1' } })
  const answer = await on.call('render', { path: 'a.xlsx' })
  expect(blocksOf(answer).map(({ text }) => text)).toEqual([
    expect.stringMatching(/confine it\. Tell the user that nobody looked.*\nWrong in the file:\n/u),
  ])
  expect(Reflect.get(Object(answer), 'brief')).toBe('没看成排版，只查了文件')
})

it('shows the pictures of a file that it could not look into, and says so', async () => {
  const on = stand({ inside: { none: 'failed', said: 'it broke' } })
  expect(blocksOf(await on.call('render', { path: 'a.xlsx' })).at(0)?.text).toContain(
    'Not looked into: it broke.',
  )
})

it('has nothing to count with where the layout program does not run', async () => {
  const on = stand({ recounted: UNCONFINED })
  expect(await on.call('recalc', { path: 'a.xlsx' })).toContain('formulas were not counted')
  expect(on.writes).toEqual([])
})

it('takes no construction without its limits', () => {
  expect(author({ resultMaxBytes: 1 })).toMatchObject({ failure: { field: 'construction' } })
})
