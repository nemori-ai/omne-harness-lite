import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sessionIn, type Around } from '../files-call.ts'

let base: string
let root: string
beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'changed-since-')))
  root = join(base, 'shop')
  await mkdir(root)
})
afterEach(() => rm(base, { recursive: true, force: true }))

const session = (kept?: number) =>
  sessionIn(root, base, kept === undefined ? {} : { keptBytes: kept })
const save = (path: string, text: string | Uint8Array) => writeFile(join(root, path), text)
const held = (path: string) => readFile(join(root, path), 'utf8')

const FILE = 'cart.ts'
const FIRST = 'one\ntwo\nthree\nfour\n'
const PERSONS = 'zero\none\ntwo\nthree\nFOUR\n'
const edit = { path: FILE, old_text: 'two', new_text: '2' }

/** The three ways to change a file that is there. */
const changes = {
  edit: ['edit', edit],
  patch: ['patch', { edits: [edit] }],
  write: ['write', { path: FILE, mode: 'replace', text: 'all new\n' }],
} as const

type Own = ReturnType<typeof session>
const make = (own: Own, change: keyof typeof changes, options?: Parameters<Own['call']>[2]) => {
  const [command, args] = changes[change]
  return own.call(command, args, options)
}
const seenVersion = ({ touches }: Awaited<ReturnType<Own['call']>>) =>
  touches?.instances[0]?.files.map(({ kind, path }) => [kind, path])

describe('a file that is as this session left it', () => {
  it.each(['edit', 'patch', 'write'] as const)(
    'is changed by %s, and nothing is said',
    async change => {
      await save(FILE, FIRST)
      const own = session()
      await own.call('read', { path: FILE })
      const answer = await make(own, change)
      expect(answer).toMatchObject({ isDone: true })
      expect(answer.text).not.toContain('changed_since_read')
      expect(await held(FILE)).toBe(change === 'write' ? 'all new\n' : FIRST.replace('two', '2'))
      expect(await make(own, 'write')).toMatchObject({ isDone: true })
    },
  )
})

describe('a file that another changed since, where the text to replace still stands once', () => {
  it.each(['edit', 'patch'] as const)(
    'is changed by %s on top of that, and it is said which lines had changed',
    async change => {
      await save(FILE, FIRST)
      const own = session()
      await own.call('read', { path: FILE })
      await save(FILE, PERSONS)
      const answer = await make(own, change, { fromProgram: true })
      expect(answer.text).toContain(
        `changed_since_read=true "cart.ts" (${join(root, FILE)}) changed after this session last read or wrote it; this change was made on top of that, and nothing of it is lost; what had changed, by its lines just before this change: lines 1, 5.`.replace(
          `"cart.ts" (${join(root, FILE)})`,
          change === 'patch' ? JSON.stringify(join(root, FILE)) : `"cart.ts" (${join(root, FILE)})`,
        ),
      )
      expect(answer.data).toMatchObject({
        changed_since_read: change === 'patch' ? [join(root, FILE)] : true,
      })
      expect(await held(FILE)).toBe(PERSONS.replace('two', '2'))
      // It was told which lines had changed, and none of what is in them.
      const refused = await make(own, 'write')
      expect(refused).toMatchObject({ isDone: false })
      expect(refused.text).toContain('\n1\tzero\n')
      expect(await make(own, 'write')).toMatchObject({ isDone: true })
    },
  )

  it('is not written whole: the lines that changed are answered as they are now, and count as read', async () => {
    await save(FILE, FIRST)
    const own = session()
    await own.call('read', { path: FILE })
    await save(FILE, PERSONS)
    const answer = await make(own, 'write')
    expect(answer.isDone).toBe(false)
    expect(answer.text).toMatch(
      /^write changed nothing: "cart\.ts" \(.*\) changed after this session last read or wrote it, and writing all of it anew would lose that change\. Now: it has 5 lines; version "[^"]+"\. What changed, each line after its number:\n1\tzero\n5\tFOUR\nEverything else is as it was\.\nTo replace all of it knowingly, send the call again with expected_version="[^"]+"\. Decide from what is shown here: there is no need to read it again\.$/u,
    )
    expect(await held(FILE)).toBe(PERSONS)
    expect(seenVersion(answer)).toEqual([['read', FILE]])
    expect(await make(own, 'write')).toMatchObject({ isDone: true })
    expect(await held(FILE)).toBe('all new\n')
  })
})

describe.each([
  [
    'is gone',
    'zero\none\nthree\n',
    'does not stand in',
    '1\tzero\n(1 line taken out after line 2)',
  ],
  ['stands twice', 'one\ntwo\ntwo\nthree\nfour\n', 'stands 2 times in', '3\ttwo'],
])('a file that another changed since, where the text to replace %s', (_, now, why, shown) => {
  it.each(['edit', 'patch'] as const)(
    'is not changed by %s: what stands there now is answered, and counts as read',
    async change => {
      await save(FILE, FIRST)
      const own = session()
      await own.call('read', { path: FILE })
      await save(FILE, now)
      const answer = await make(own, change)
      expect(answer.text).toContain(`${change} changed nothing: `)
      expect(answer.text).toContain('changed after this session last read or wrote it: ')
      expect(answer.text).toContain(why)
      expect(answer.text).toContain(`What changed, each line after its number:\n${shown}`)
      expect(await held(FILE)).toBe(now)
      expect(await make(own, 'write')).toMatchObject({ isDone: true })
    },
  )

  it('is not written whole', async () => {
    await save(FILE, FIRST)
    const own = session()
    await own.call('read', { path: FILE })
    await save(FILE, now)
    const answer = await make(own, 'write')
    expect(answer).toMatchObject({ isDone: false })
    expect(answer.text).toContain(shown)
    expect(await held(FILE)).toBe(now)
  })
})

describe('a file this session has no record of', () => {
  it.each(['edit', 'patch'] as const)(
    'is changed by %s where the text stands once',
    async change => {
      await save(FILE, FIRST)
      const answer = await make(session(), change)
      expect(answer).toMatchObject({ isDone: true })
      expect(answer.text).not.toContain('changed_since_read')
      expect(await held(FILE)).toBe(FIRST.replace('two', '2'))
      const own = session()
      await make(own, change)
    },
  )

  it.each(['edit', 'patch'] as const)(
    'is not changed by %s where it does not, and does not count as read by that',
    async change => {
      await save(FILE, 'two two\n')
      const own = session()
      const answer = await make(own, change)
      expect(answer.text).toContain(`${change} did not run: one thing to correct.`)
      expect(answer.touches).toBeUndefined()
      expect(await make(own, 'write')).toMatchObject({ isDone: false })
      expect(await held(FILE)).toBe('two two\n')
    },
  )

  it('is written whole when it is empty', async () => {
    await save(FILE, '')
    expect(await make(session(), 'write')).toMatchObject({ isDone: true })
    expect(await held(FILE)).toBe('all new\n')
  })

  it('is not written whole when there is something in it: that is answered, and counts as read', async () => {
    await save(FILE, FIRST)
    const own = session()
    const answer = await make(own, 'write')
    expect(answer.text).toContain(
      'there is no record here that this session has read all of "cart.ts"',
    )
    expect(answer.text).toContain(
      'Its first lines, each after its number:\n1\tone\n2\ttwo\n3\tthree\n4\tfour\nThat is all of it.',
    )
    expect(await held(FILE)).toBe(FIRST)
    expect(await make(own, 'write')).toMatchObject({ isDone: true })
  })

  it('is one whose record cannot be read, and one that lies in no workspace', async () => {
    await save(FILE, FIRST)
    const own = session()
    await own.call('read', { path: FILE })
    own.recordNotRead()
    expect(await make(own, 'write')).toMatchObject({ isDone: false })
    const elsewhere = session()
    const detached = { isAttached: false }
    await elsewhere.call('read', { path: FILE }, detached)
    const refused = await make(elsewhere, 'write', detached)
    expect(refused).toMatchObject({ isDone: false })
    const [, version = ''] = /expected_version="([^"]+)"/u.exec(refused.text) ?? []
    const knowingly = { path: FILE, mode: 'replace', text: 'new\n', expected_version: version }
    expect(await elsewhere.call('write', knowingly, detached)).toMatchObject({ isDone: true })
    expect(await held(FILE)).toBe('new\n')
  })

  it('is one a command read, and a person changed before it is written whole', async () => {
    await save(FILE, FIRST)
    const own = session()
    expect(await held(FILE)).toBe(FIRST)
    await save(FILE, PERSONS)
    expect(await make(own, 'write')).toMatchObject({ isDone: false })
    expect(await held(FILE)).toBe(PERSONS)
  })

  it('is one it only looked at the facts of, or read a part of', async () => {
    await save(FILE, FIRST)
    const own = session()
    expect((await own.call('info', { path: FILE })).text).toContain('sample_eof=true')
    expect(await make(own, 'write')).toMatchObject({ isDone: false })
    const other = session()
    await other.call('read', { path: FILE, limit_bytes: 4 })
    expect(await make(other, 'write')).toMatchObject({ isDone: false })
  })
})

const numbers = (from: number, to: number, of = (n: number) => `line ${n}`) =>
  Array.from({ length: to - from + 1 }, (_, index) => `${of(from + index)}\n`).join('')

describe('what is shown of a file', () => {
  it('counts as read only when it is all the session had not seen, and it may be written whole knowingly', async () => {
    await save(FILE, numbers(1, 41))
    const own = session()
    const first = await make(own, 'write')
    expect(first.touches).toBeUndefined()
    const again = await make(own, 'write')
    expect(again).toMatchObject({ isDone: false })
    const [, version = ''] = /expected_version="([^"]+)"/u.exec(again.text) ?? []
    const knowingly = { path: FILE, mode: 'replace', text: 'new\n', expected_version: version }
    expect(await own.call('write', knowingly)).toMatchObject({ isDone: true })
  })

  it.each([
    ['a line too long to be shown whole', `${'x'.repeat(201)}\n`],
    ['no text', Uint8Array.from([0xff, 0xfe, 0, 1])],
  ])('does not count as read where there is %s', async (_, content) => {
    await save(FILE, content)
    const own = session()
    expect(await make(own, 'write')).toMatchObject({ isDone: false })
    expect(await make(own, 'write')).toMatchObject({ isDone: false })
  })

  it('counts for each file of a patch by itself: one there was no room for is not read', async () => {
    const own = session()
    for (const path of ['a', 'b']) {
      await save(path, FIRST)
      await own.call('read', { path })
    }
    await save('a', numbers(1, 40))
    await save('b', numbers(1, 3))
    const wanted = ['a', 'b'].map(path => ({ path, old_text: 'two', new_text: '2' }))
    const { text, touches } = await own.call('patch', { edits: wanted })
    expect(text).toContain('Changed too, and not shown: lines 1-3')
    expect(touches?.instances[0]?.files.map(({ path }) => path)).toEqual(['a'])
    const whole = (path: string) => own.call('write', { path, mode: 'replace', text: 'new\n' })
    expect(await whole('a')).toMatchObject({ isDone: true })
    expect(await whole('b')).toMatchObject({ isDone: false })
    expect(await held('b')).toBe(numbers(1, 3))
  })

  it('is no more than 40 lines: of one not read the first, and how many there are', async () => {
    await save(FILE, numbers(1, 100))
    const { text } = await make(session(), 'write')
    expect(text).toContain('it has 100 lines;')
    expect(text).toContain('\n40\tline 40\nNot shown: the other 60 lines.')
    expect(text).not.toContain('41\tline 41')
    expect(text).toContain('Read it again with Files read, then decide.')
  })

  it('is no more than 40 lines: of one that changed the numbers of the others', async () => {
    await save(FILE, numbers(1, 100))
    const own = session()
    await own.call('read', { path: FILE })
    await save(
      FILE,
      numbers(1, 30, n => `new ${n}`) + numbers(31, 60) + numbers(61, 100, n => `new ${n}`),
    )
    const { text } = await make(own, 'write')
    expect(text).toContain('\n30\tnew 30\n61\tnew 61\n')
    expect(text).toContain('\n70\tnew 70\nChanged too, and not shown: lines 71-100.')
    expect(text).not.toContain('71\tnew 71')
  })

  it('says how many bytes there are of one that is no text', async () => {
    await save(FILE, Uint8Array.from([0xff, 0xfe, 0, 1]))
    const { text } = await make(session(), 'write')
    expect(text).toContain('it has 4 bytes and is not text; version ')
  })

  it('says so where it is not known which lines changed', async () => {
    await save(FILE, FIRST)
    const own = session(4)
    await own.call('read', { path: FILE })
    await save(FILE, PERSONS)
    const refused = await make(own, 'write')
    expect(refused.text).toContain('Which lines changed is not known here. Its first lines')
    await save(FILE, `${PERSONS}more\n`)
    expect((await make(own, 'edit')).text).toContain('which lines is not known here')
  })
})

it('says where lines were taken out, at the start as well', async () => {
  await save(FILE, FIRST)
  const own = session()
  await own.call('read', { path: FILE })
  await save(FILE, 'two\nthree\n')
  const { text } = await make(own, 'write')
  expect(text).toContain('\n(1 line taken out at the start)\n(1 line taken out after line 2)\n')
})

it('goes by the version a call names, whatever the record says', async () => {
  await save(FILE, FIRST)
  const own = session()
  const { data } = await own.call('read', { path: FILE }, { fromProgram: true })
  const { version } = data as { version: string }
  const named = { path: FILE, mode: 'replace', text: 'new\n', expected_version: version }
  await save(FILE, PERSONS)
  const refused = await own.call('write', named)
  expect(refused.text).toContain(`is not at version ${JSON.stringify(version)} any more`)
  expect(refused.text).toContain('\n1\tzero\n5\tFOUR\n')
  expect(await held(FILE)).toBe(PERSONS)
  const again = await own.call('read', { path: FILE }, { fromProgram: true })
  const now = { ...named, expected_version: (again.data as { version: string }).version }
  expect(await session().call('write', now)).toMatchObject({ isDone: true })
})

it('appends to a file that changed since, and says what had changed', async () => {
  await save(FILE, FIRST)
  const own = session()
  await own.call('read', { path: FILE })
  await save(FILE, PERSONS)
  const answer = await own.call('write', { path: FILE, mode: 'append', text: 'five\n' })
  expect(answer.text).toContain('by its lines just before this change: lines 1, 5.')
  expect(await held(FILE)).toBe(`${PERSONS}five\n`)
  expect(await make(own, 'write')).toMatchObject({ isDone: false })
})

it('patches no file when one does not fit, and tells of the others that changed only when they are changed', async () => {
  await save('a', 'a\nb\n')
  await save('b', 'x\ny\n')
  const own = session()
  await own.call('read', { path: 'a' })
  await own.call('read', { path: 'b' })
  await save('a', 'A\nb\n')
  await save('b', 'X\ny\n')
  const edits = [
    { path: 'a', old_text: 'b', new_text: 'B' },
    { path: 'b', old_text: 'x', new_text: '1' },
  ]
  const refused = await own.call('patch', { edits })
  expect(refused.text).toContain('edits[1].old_text: it does not stand in')
  expect(refused.text).toContain('1\tX')
  expect(seenVersion(refused)).toEqual([['read', 'b']])
  expect([await held('a'), await held('b')]).toEqual(['A\nb\n', 'X\ny\n'])
  const fits = edits.map(each => ({ ...each, old_text: each.old_text.replace('x', 'X') }))
  const made = await own.call('patch', { edits: fits }, { fromProgram: true })
  expect(made.data).toMatchObject({ changed_since_read: [join(root, 'a')] })
  expect([await held('a'), await held('b')]).toEqual(['A\nB\n', '1\ny\n'])
})

/** A person writes at the moment of the write, so many times. */
const meeting =
  (times: number, person: (round: number) => Promise<void>): Around =>
  files => {
    let round = 0
    const meet = async () => {
      if (round < times) await person(round++)
    }
    return {
      ...files,
      write: async request => (await meet(), files.write(request)),
      commitBatch: async request => (await meet(), files.commitBatch(request)),
    }
  }

describe('a person who writes at the very moment of the write', () => {
  const met = (times: number) =>
    meeting(times, async round => save(FILE, `person ${round}\n${FIRST}`))

  it.each(['edit', 'patch'] as const)('keeps every line, and %s is made on top', async change => {
    await save(FILE, FIRST)
    const own = session()
    await own.call('read', { path: FILE })
    const answer = await make(own, change, { around: met(2) })
    expect(answer).toMatchObject({ isDone: true })
    expect(answer.text).toContain('changed_since_read=true')
    expect(await held(FILE)).toBe(`person 1\n${FIRST.replace('two', '2')}`)
  })

  it.each(['edit', 'patch'] as const)(
    'makes %s give up after so many tries, and say why',
    async change => {
      await save(FILE, FIRST)
      const answer = await make(session(), change, { around: met(9) })
      expect(answer.text).toContain('something else is writing to')
      expect(answer.text).toContain('in 3 tries it changed each time')
      expect(await held(FILE)).toBe(`person 2\n${FIRST}`)
    },
  )

  it('is not written over by a write of the whole', async () => {
    await save(FILE, FIRST)
    const own = session()
    await own.call('read', { path: FILE })
    const answer = await make(own, 'write', { around: met(1) })
    expect(answer.text).toContain('1\tperson 0')
    expect(await held(FILE)).toBe(`person 0\n${FIRST}`)
  })

  it('stops a patch at one file only: the others are changed, and it is said which', async () => {
    await save('a', 'a\n')
    await save('b', 'b\n')
    const edits = ['a', 'b'].map(path => ({ path, old_text: path, new_text: path.toUpperCase() }))
    const between: Around = files => ({
      ...files,
      async commitBatch(request) {
        const [first, ...others] = request.entries
        if (first === undefined || others.length === 0) return files.commitBatch(request)
        const made = await files.commitBatch({ ...request, entries: [first] })
        await save('b', 'nothing of it\n')
        if (made.kind !== 'done') return made
        return { ...made, value: { ...made.value, kind: 'unknown', reason: 'conflict' } }
      },
    })
    const answer = await session().call('patch', { edits }, { around: between })
    expect(answer.text).toContain('changed some of the files and not the others')
    expect(answer.text).toContain(`changed: ${JSON.stringify(join(root, 'a'))}`)
    expect(answer.text).toContain(`not changed: ${JSON.stringify(join(root, 'b'))}`)
    expect([await held('a'), await held('b')]).toEqual(['A\n', 'nothing of it\n'])
  })
})

describe('a disk that cannot check the content at the write', () => {
  const unguarded =
    (before?: () => Promise<void>): Around =>
    files => ({
      ...files,
      async write(request) {
        if (request.expected === undefined || request.expected === 'absent')
          return files.write(request)
        await before?.()
        return { kind: 'rejected', requestId: request.requestId, reason: 'unsupported' }
      },
      async commitBatch(request) {
        if (request.entries.every(entry => 'expectedVersion' in entry))
          return files.commitBatch(request)
        await before?.()
        return { kind: 'rejected', requestId: request.requestId, reason: 'unsupported' }
      },
    })

  it.each(['edit', 'patch', 'write'] as const)(
    'has %s look once more just before, and say what that does not guard',
    async change => {
      await save(FILE, FIRST)
      const own = session()
      await own.call('read', { path: FILE })
      const answer = await make(own, change, { around: unguarded() })
      expect(answer).toMatchObject({ isDone: true })
      expect(answer.text).toContain(
        'unguarded=true this disk cannot check the text at the very moment',
      )
    },
  )

  it.each(['edit', 'patch', 'write'] as const)(
    'has %s judged anew when that look finds a change',
    async change => {
      await save(FILE, FIRST)
      const own = session()
      await own.call('read', { path: FILE })
      const person = () => save(FILE, `person\n${FIRST}`)
      const answer = await make(own, change, { around: unguarded(person) })
      expect(answer.isDone).toBe(change !== 'write')
      expect(await held(FILE)).toBe(
        change === 'write' ? `person\n${FIRST}` : `person\n${FIRST.replace('two', '2')}`,
      )
    },
  )
})

it.each([
  ['write', { mode: 'replace', text: 'new\n' }],
  ['write', { mode: 'append', text: 'new\n' }],
  ['edit', { old_text: 'two', new_text: '2' }],
  ['patch', null],
])(
  'puts another file in the place of the old one for %s %j, and never cuts it short',
  async (command, args) => {
    await save(FILE, FIRST)
    const own = session()
    await own.call('read', { path: FILE })
    const requests: object[] = []
    const around: Around = files => ({
      ...files,
      write: request => (requests.push(request), files.write(request)),
      commitBatch: request => (requests.push(...request.entries), files.commitBatch(request)),
    })
    const params = args === null ? { edits: [edit] } : { path: FILE, ...args }
    expect(await own.call(command, params, { around })).toMatchObject({ isDone: true })
    expect(requests).toEqual([
      expect.objectContaining({ expected: { digest: expect.stringMatching(/^sha256:/u) } }),
    ])
    expect(await readdir(root)).toEqual([FILE])
  },
)
