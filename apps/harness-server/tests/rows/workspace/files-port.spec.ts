import { describe, expect, it } from 'vitest'
import { HELD, HERE, THERE, declaring, portOf, type Given } from './files-port-world.ts'

const refusedAs = (kind: string) => ({
  outcome: 'refused',
  reason: expect.stringMatching(new RegExp(`^${kind}: `, 'u')),
})

const nextOf = (answer: unknown): string => (answer as { value: { next: string } }).value.next

describe('where a plugin reads', () => {
  it('is the instance its tool call was pinned to, in the directories only it interprets', async () => {
    const { ask, asked } = portOf()
    expect(await ask('list', {})).toEqual({
      outcome: 'done',
      value: { entries: [{ name: 'docs', kind: 'directory' }], skipped: [], next: null },
    })
    const first = await ask('list', { path: 'docs/sub' })
    await ask('list', { path: 'docs/sub', after: nextOf(first) })
    expect(asked).toEqual([
      [`/work/${HERE}`, 'docs/sub', { limit: 500 }],
      [`/work/${HERE}`, 'docs/sub', { after: 'z', limit: 500 }],
    ])
  })

  it('is, of a tool call, only one that it was pinned to, whatever the tenant has', async () => {
    const { ask, asked } = portOf()
    expect(await ask('list', { path: 'docs', instance: THERE })).toEqual(refusedAs('not-attached'))
    expect(asked).toEqual([])
    const both = portOf({ pinned: [HELD, { ...HELD, instance: THERE }] })
    await both.ask('list', { path: 'docs', instance: THERE })
    expect(both.asked).toMatchObject([[`/work/${THERE}`, 'docs', {}]])
  })

  it.each<[string, Given]>([
    ['to none', { pinned: [] }],
    ['once and is over', { call: 'call-0' }],
  ])(
    'is nowhere for a tool call that was pinned %s, and says what to do first',
    async (_, given) => {
      const answer = await portOf(given).ask('list', { path: 'docs' })
      expect(answer).toEqual(refusedAs('not-attached'))
      expect(JSON.stringify(answer)).toContain('attach that workspace to the session first')
    },
  )

  it('has to be written for a call that was pinned to two, and is told which', async () => {
    const pinned = [HELD, { ...HELD, instance: THERE, root: '/work/notes' }]
    const answer = await portOf({ pinned }).ask('list', { path: 'docs' })
    expect(answer).toEqual(refusedAs('which-instance'))
    expect(JSON.stringify(answer)).toContain(`${HERE}, ${THERE} (notes)`)
  })

  it('has to be written, among those of the tenant, for what is no tool call', async () => {
    const { ask, asked } = portOf({ call: null })
    const answer = await ask('list', { path: 'docs' })
    expect(answer).toEqual(refusedAs('which-instance'))
    expect(JSON.stringify(answer)).toContain(`${HERE} (place-0), ${THERE} (place-1)`)
    const other = `wsi_${'c'.repeat(26)}`
    expect(await ask('list', { path: 'docs', instance: other })).toEqual(refusedAs('not-permitted'))
    await ask('list', { path: 'docs', instance: THERE })
    expect(asked).toMatchObject([[`/work/${THERE}`, 'docs', {}]])
  })

  it('says so when there is no workspace, and that it cannot tell when one of them cannot be read', async () => {
    const none = await portOf({ call: null, held: [] }).ask('list', {})
    expect(none).toEqual({ outcome: 'refused', reason: expect.stringContaining('no workspace') })
    for (const given of [{ held: null }, { held: 'one-away' as const }])
      expect(await portOf({ call: null, ...given }).ask('list', {})).toMatchObject({
        outcome: 'unavailable',
      })
  })
})

describe('what a plugin does not read (INV-WS33)', () => {
  it.each<[string, Given, string]>([
    ['beside the directory', {}, 'src/a.ts'],
    ['above it', {}, '.'],
    ['out of the workspace', {}, 'docs/../../etc'],
    ['by a name that only begins the same', {}, 'docs-private/a.md'],
    [
      'in a directory inside of it that is declared as something else',
      { declared: declaring({ docs: 'vault', 'docs/code': 'code' }) },
      'docs/code/x.ts',
    ],
    ['what another plugin interprets', { interpreters: { vault: 'other' } }, 'docs/a.md'],
    ['what two interpret, or nobody any more', { interpreters: {} }, 'docs/a.md'],
    ['what is declared as nothing here', { declared: '{}' }, 'docs/a.md'],
  ])('%s', async (_, given, path) => {
    const { ask, asked } = portOf({ ...given, texts: { [path]: 'secret' } })
    expect(await ask('list', { path })).toEqual(refusedAs('outside'))
    expect(await ask('find', { path, name: 'a' })).toEqual(refusedAs('outside'))
    expect(await ask('read', { paths: [path] })).toEqual({
      outcome: 'done',
      value: { files: [{ path, kind: 'refused', reason: 'outside' }], rest: [] },
    })
    expect(asked).toEqual([])
  })

  it('names in its refusal what it may read, and leaves out of what it finds what it may not', async () => {
    const declared = declaring({ docs: 'vault', 'docs/code': 'code' })
    const { ask } = portOf({ declared })
    expect(JSON.stringify(await ask('list', { path: 'src' }))).toContain('may read docs')
    expect(await ask('find', { path: 'docs', name: '*' })).toEqual({
      outcome: 'done',
      value: {
        hits: [{ path: 'docs/a.md', kind: 'file', line: null }],
        skipped: [],
        next: expect.stringMatching(/^[\w-]+$/u),
      },
    })
  })

  it.each<[string, Given]>([
    ['the file cannot be read', { declared: '{ "conventions": ' }],
    ['what interprets them cannot be read', { interpreters: null }],
  ])('does not say that there is nothing when %s', async (_, given) => {
    expect(await portOf(given).ask('list', {})).toMatchObject({ outcome: 'unavailable' })
  })
})

describe('what a plugin reads of files', () => {
  it('is each file of those it names, and of each that it could not read, why', async () => {
    const texts = {
      'docs/a.md': '甲',
      'docs/b.bin': new Uint8Array([0xff, 0xfe]),
      'docs/c.md': { kind: 'refused', reason: 'is-link' },
      'docs/d.md': { kind: 'unavailable', diagnostic: 'changing' },
    } as const
    const paths = ['docs/a.md', 'docs/b.bin', 'docs/c.md', 'docs/d.md', 'docs/e.md']
    expect(await portOf({ texts }).ask('read', { paths })).toEqual({
      outcome: 'done',
      value: {
        files: [
          { path: paths[0], kind: 'read', text: '甲', version: 'sha256:0', bytes: 3, next: null },
          { path: paths[1], kind: 'refused', reason: 'not-text' },
          { path: paths[2], kind: 'refused', reason: 'is-link' },
          { path: paths[3], kind: 'unread', reason: 'changing' },
          { path: paths[4], kind: 'gone' },
        ],
        rest: [],
      },
    })
  })

  it('comes in parts that begin and end between characters', async () => {
    const long = `a${'长'.repeat(400_000)}`
    const { ask } = portOf({ texts: { 'docs/long.md': long } })
    let from: number | null = 0
    let read = ''
    let parts = 0
    while (from !== null) {
      const answer = await ask('read', { paths: ['docs/long.md'], from })
      if (answer.outcome !== 'done') throw new Error(answer.outcome)
      const [file] = (answer.value as { files: { text: string; next: number | null }[] }).files
      read += file!.text
      from = file!.next
      parts += 1
    }
    expect(read).toBe(long)
    expect(parts).toBe(3)
  })

  it('stops when the answer is full, and says which are left', async () => {
    const names = Array.from({ length: 30 }, (_, n) => `docs/${String(n)}.md`)
    const texts = Object.fromEntries(names.map(name => [name, 'x'.repeat(500_000)]))
    const answer = await portOf({ texts }).ask('read', { paths: names })
    const { files, rest } = (
      answer as unknown as { value: { files: { path: string }[]; rest: string[] } }
    ).value
    expect([...files.map(({ path }) => path), ...rest]).toEqual(names)
    expect(files.length).toBe(16)
  })

  it('goes on where a page ended, only by what that page gave', async () => {
    const { ask, asked } = portOf()
    const page = { path: 'docs', name: '*' }
    const next = nextOf(await ask('find', page))
    await ask('find', { ...page, after: next })
    expect(asked.at(-1)).toMatchObject([
      '/work/' + HERE,
      'docs',
      { after: { path: 'docs/b.md', line: 3 } },
    ])
    const elsewhere = nextOf(await portOf().ask('find', page))
    const changed = `${next.slice(0, -2)}AA`
    for (const after of [
      'docs/b.md',
      '',
      elsewhere,
      changed,
      nextOf(await ask('list', { path: 'docs' })),
    ])
      expect(await ask('find', { ...page, after }), after).toEqual(refusedAs('invalid'))
    expect(await ask('list', { path: 'docs', after: 'm' })).toEqual(refusedAs('invalid'))
  })

  it('refuses what cannot be asked', async () => {
    const { ask } = portOf()
    expect(await ask('read', { paths: [] })).toEqual(refusedAs('invalid'))
    expect(await ask('read', { paths: ['docs/a', 'docs/b'], from: 3 })).toEqual(
      refusedAs('invalid'),
    )
    expect(await ask('find', { path: 'docs' })).toEqual(refusedAs('invalid'))
    expect(await ask('find', { path: 'docs', name: 'a', text: 'b' })).toEqual(refusedAs('invalid'))
  })
})

it('is told that nothing can be read while what the conventions bring cannot be', async () => {
  const asked = { tool: 'vault__backlinks', command: 'run', arguments: {} }
  expect(await portOf({ asked, operations: null }).ask('list', {})).toMatchObject({
    outcome: 'unavailable',
  })
})
