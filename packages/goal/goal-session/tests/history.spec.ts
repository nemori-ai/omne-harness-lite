import { describe, expect, it } from 'vitest'
import { HISTORY_PAGE_LIMIT, lastSaid } from '../src/index.ts'
import { at, opened, page, SESSION, TENANT, world } from './world.ts'

const text = (value: string) => ({ kind: 'string', value })
const object = (entries: Readonly<Record<string, unknown>>) => ({
  kind: 'object',
  entries: Object.entries(entries).map(([key, value]) => ({ key, value })),
})
/** An assistant entry that asks for tool calls, with the arguments in the tagged form the history keeps. */
const asking = (...calls: readonly (readonly [string, string, unknown])[]) => ({
  kind: 'message.assistant',
  payload: {
    message: {
      role: 'assistant',
      blocks: [
        { kind: 'text', text: 'on it' },
        ...calls.map(([callId, name, args]) => ({
          kind: 'tool_call',
          callId,
          name,
          arguments: args,
        })),
      ],
    },
  },
})
const answering = (callId: string, ...texts: readonly string[]) => ({
  kind: 'message.tool',
  payload: {
    message: {
      role: 'tool',
      blocks: [
        { kind: 'tool_result', callId },
        ...texts.map(value => ({ kind: 'text', text: value })),
      ],
    },
  },
})
const run = (script: string) => object({ command: text('execute'), script: text(script) })

describe('the tool calls a judging is shown', () => {
  it('are read from after the moment the goal was set, page after page, and described by the assembly', async () => {
    const { history, state, asked } = world()
    state.pages = [
      page([asking(['c1', 'Shell', run('pnpm test')])], 'cursor-1'),
      page([answering('c1', 'all green'), asking(['c2', 'Shell', run('pnpm lint')])], 'cursor-2'),
      page([answering('c2', 'clean')]),
    ]
    expect(await history.calls(TENANT, SESSION, at('41'))).toEqual({
      kind: 'read',
      value: [
        {
          ref: 's1:c1',
          order: 0,
          tool: 'Shell',
          command: 'pnpm test',
          path: null,
          exit: 0,
          output: 'shown: all green',
          writes: false,
        },
        {
          ref: 's1:c2',
          order: 1,
          tool: 'Shell',
          command: 'pnpm lint',
          path: null,
          exit: 0,
          output: 'shown: clean',
          writes: false,
        },
      ],
    })
    expect(asked).toEqual([
      { after: '41', cursor: null },
      { after: '41', cursor: 'cursor-1' },
      { after: '41', cursor: 'cursor-2' },
    ])
  })

  it('are read from the beginning for a goal set before the session had any entry', async () => {
    const { history, asked } = world()
    expect(await history.calls(TENANT, SESSION, at(null))).toEqual({ kind: 'read', value: [] })
    expect(asked).toEqual([{ after: null, cursor: null }])
  })

  it('cannot be told when a page is away, a read throws, or the history does not end within the limit', async () => {
    const away = world()
    away.state.pages = [page([], 'more'), { kind: 'unavailable' }]
    expect(await away.history.calls(TENANT, SESSION, at('41'))).toEqual({ kind: 'unavailable' })
    const down = world()
    down.breakHistory()
    expect(await down.history.calls(TENANT, SESSION, at('41'))).toEqual({ kind: 'unavailable' })
    const endless = world()
    endless.state.pages = Array.from({ length: HISTORY_PAGE_LIMIT + 1 }, () => page([], 'more'))
    expect(await endless.history.calls(TENANT, SESSION, at('41'))).toEqual({ kind: 'unavailable' })
    expect(endless.asked).toHaveLength(HISTORY_PAGE_LIMIT)
  })

  it('take the page limit a segment at a time: a long work is read to its end', async () => {
    const long = world()
    const each = HISTORY_PAGE_LIMIT - 1
    long.state.pages = [1, 2, 3].flatMap(ordinal => [
      page([opened(ordinal)], 'more', ordinal),
      ...Array.from({ length: each - 1 }, () => page([], 'more', ordinal)),
    ])
    long.state.pages.push(page([], null, 3))
    expect(await long.history.calls(TENANT, SESSION, at('41'))).toEqual({ kind: 'read', value: [] })
    expect(long.asked).toHaveLength(3 * each + 1)
  })

  it('are named by the segment of each page, and of each segment that begins on one', async () => {
    const { history, state } = world()
    state.pages = [
      page([asking(['c1', 'Shell', run('one')]), answering('c1', 'first')], 'cursor-1', 2),
      page([opened(3), asking(['c1', 'Shell', run('two')])], 'cursor-2', 3),
      page([answering('c1', 'second')], null, 3),
    ]
    expect(await history.calls(TENANT, SESSION, at('41'))).toMatchObject({
      value: [
        { ref: 's2:c1', order: 0, command: 'one', output: 'shown: first' },
        { ref: 's3:c1', order: 1, command: 'two', output: 'shown: second' },
      ],
    })
  })

  describe('beside what was written by none of them', () => {
    const wrote = (path: string) => ({
      tool: 'by the system',
      command: null,
      path,
      exit: null,
      writes: true,
      output: `${path} was brought in`,
    })
    const reminding = (id: string, words: string) => ({
      id,
      kind: 'message.system_reminder',
      payload: { message: { role: 'system_reminder', blocks: [{ kind: 'text', text: words }] } },
    })
    const reminder = (words: string) =>
      words.startsWith('Changed: ') ? words.slice(9).split(' ').map(wrote) : []
    const pages = () => [
      page([
        reminding('r0', 'Changed: a.ts b.ts'),
        asking(['c1', 'Shell', run('test')]),
        answering('c1', 'passed'),
        reminding('r1', 'Changed: c.ts'),
        reminding('r2', 'something else'),
        asking(['c2', 'Shell', run('test')], ['c3', 'Shell', run('lint')]),
        answering('c3', 'clean'),
        answering('c2', 'passed again'),
      ]),
    ]

    it('stand where a reminder tells of it, and what no entry tells yet stands last', async () => {
      const sinceTheLast = async () => ({
        kind: 'read' as const,
        value: [{ ref: 'took/d.ts', ...wrote('d.ts') }],
      })
      const { history, state } = world({ reminder, sinceTheLast })
      state.pages = pages()
      const read = await history.calls(TENANT, SESSION, at('41'))
      const calls = read.kind === 'read' ? read.value : []
      expect(calls.map(({ order, path, command }) => [order, path ?? command])).toEqual([
        [0, 'a.ts'],
        [1, 'b.ts'],
        [2, 'test'],
        [3, 'c.ts'],
        [4, 'lint'],
        [5, 'test'],
        [6, 'd.ts'],
      ])
      expect(new Set(calls.map(({ ref }) => ref)).size).toBe(calls.length)
    })

    it('is not what a reminder holds for a person alone', async () => {
      const { history, state } = world({ reminder })
      const told = reminding('r0', 'Changed: a.ts')
      const visibility = { toHuman: true, toModel: false }
      const blocks = [{ kind: 'text', text: 'Changed: a.ts', visibility }]
      state.pages = [page([{ ...told, payload: { message: { role: 'system_reminder', blocks } } }])]
      expect(await history.calls(TENANT, SESSION, at('41'))).toEqual({ kind: 'read', value: [] })
    })

    it('cannot be told while that cannot be', async () => {
      const { history, state } = world({ sinceTheLast: async () => ({ kind: 'unavailable' }) })
      state.pages = pages()
      expect(await history.calls(TENANT, SESSION, at('41'))).toEqual({ kind: 'unavailable' })
    })
  })

  it('are none for a text that names no tenant: nothing is read', async () => {
    const { history, asked } = world()
    expect(await history.calls('not-a-tenant', SESSION, at('41'))).toEqual({
      kind: 'read',
      value: [],
    })
    expect(asked).toEqual([])
  })
})

describe('what the agent last said', () => {
  const saying = (...texts: readonly string[]) => ({
    kind: 'message.assistant',
    payload: {
      message: { role: 'assistant', blocks: texts.map(value => ({ kind: 'text', text: value })) },
    },
  })

  it('is the words of the last entry it wrote, when it asked for no tool there', () => {
    const made = [asking(['c1', 'Shell', run('pnpm test')]), answering('c1', 'all green')]
    expect(lastSaid([...made, saying('写好了。', '共两处。')])).toBe('写好了。\n共两处。')
    expect(lastSaid([saying('先看看'), ...made])).toBeNull()
    expect(lastSaid(made)).toBeNull()
    expect(lastSaid([answering('c1', 'all green')])).toBeNull()
    expect(lastSaid([saying('  ')])).toBeNull()
    expect(lastSaid([])).toBeNull()
  })

  it('is read from after a moment, page after page; a history that cannot be read is unavailable', async () => {
    const { history, state, asked, breakHistory } = world()
    state.pages = [page([saying('早先的话')], 'cursor-1'), page([saying('写好了。')])]
    expect(await history.said(TENANT, SESSION, at('41'))).toEqual({
      kind: 'read',
      value: '写好了。',
    })
    expect(asked).toEqual([
      { after: '41', cursor: null },
      { after: '41', cursor: 'cursor-1' },
    ])
    breakHistory()
    expect(await history.said(TENANT, SESSION, at('41'))).toEqual({ kind: 'unavailable' })
  })
})
