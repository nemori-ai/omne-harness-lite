import { RE2JS } from 're2js'
import { expect, it } from 'vitest'
import { compilePattern } from '../../src/file-search/pattern.ts'
import { hostFilesLimits } from '../../src/host-file-tree.ts'
import { walkSearch, type SearchAsked, type SearchedDirectory } from '../../src/file-search/walk.ts'

type Held = Readonly<{ [name: string]: string | Held }>

function memory(held: Held): SearchedDirectory & { open(): number } {
  let open = 1
  const directory = (at: Held): SearchedDirectory => ({
    names: Object.keys(at).sort(),
    undecodable: [],
    look: async name => ({
      object: { token: name },
      type: typeof at[name] === 'string' ? 'file' : 'directory',
    }),
    read: async name => new TextEncoder().encode(String(at[name])),
    enter: async name => {
      open++
      return directory(at[name] as Held)
    },
    close: async () => {
      open--
    },
  })
  return { ...directory(held), open: () => open }
}

const bounds = hostFilesLimits()
const compiled = (pattern: Parameters<typeof compilePattern>[0]): SearchAsked['pattern'] => {
  const { searchExpressionLength: length, searchExpressionSize: size } = bounds
  const made = compilePattern(pattern, false, { length, size })
  if (typeof made === 'string') throw new Error(made)
  return made
}

const asked = (overrides: Partial<SearchAsked>): SearchAsked => ({
  path: '/w',
  pattern: compiled({ by: 'text', text: 'needle' }),
  recursive: true,
  exclude: new Set(),
  ignoreFiles: [],
  ignoreAbove: [],
  after: undefined,
  outside: () => false,
  limits: { hits: 100, entries: 100, timeMs: 10, fileBytes: 1000 },
  now: () => 0,
  ...overrides,
})

const TREE = { a: 'needle', b: { c: 'needle', d: 'needle' }, e: 'needle' }

it('stops at the end of its time where it can go on, one entry at least further each call', async () => {
  let clock = 0
  const now = () => (clock += 10)
  const paths: string[] = []
  let after: SearchAsked['after']
  for (let calls = 1; ; calls++) {
    const start = memory(TREE)
    const found = await walkSearch(start, asked({ now, after }))
    paths.push(...found.hits.map(hit => hit.path))
    expect(start.open()).toBe(1)
    if (found.end.kind === 'complete') {
      expect(calls).toBe(5)
      break
    }
    expect(found.end.stopped).toBe('time')
    after = found.end.after
  }
  expect(paths).toEqual(['/w/a', '/w/b/c', '/w/b/d', '/w/e'])
})

it('stops inside a file when its time ends there, and goes on at the next line', async () => {
  const lines = Array.from({ length: 5000 }, (_, at) => (at % 1000 === 999 ? 'needle' : 'x')).join(
    '\n',
  )
  let clock = 0
  const late = asked({ now: () => (clock += 6) })
  const first = await walkSearch(memory({ a: lines }), late)
  expect(first.end).toEqual({ kind: 'more', after: { path: 'a', line: 4096 }, stopped: 'time' })
  const rest = await walkSearch(memory({ a: lines }), asked({ after: { path: 'a', line: 4096 } }))
  expect([...first.hits, ...rest.hits].map(hit => hit.line?.number)).toEqual([
    1000, 2000, 3000, 4000, 5000,
  ])
  expect(rest.end).toEqual({ kind: 'complete' })
})

it('its time ends between long lines too, and a line too long for the expression is told of once', async () => {
  const long = 'x'.repeat(30_000)
  const text = [long, 'y'.repeat(300_000), long, long, 'needle', 'y'.repeat(300_000)].join('\n')
  const pattern = compiled({ by: 'regex', regex: '[mn]eedle' })
  let after: SearchAsked['after']
  const lines: (number | undefined)[] = []
  let told = 0
  for (let calls = 1; ; calls++) {
    let clock = 0
    const limits = { hits: 100, entries: 100, timeMs: 10, fileBytes: 1e6 }
    const once = asked({ pattern, limits, after, now: () => (clock += 10) })
    const found = await walkSearch(memory({ a: text }), once)
    lines.push(...found.hits.map(hit => hit.line?.number))
    for (const { why, count, first } of found.skipped) {
      expect([why, first]).toEqual(['longLine', ['/w/a']])
      told += count
    }
    if (found.end.kind === 'complete') {
      expect(calls).toBeGreaterThan(1)
      break
    }
    expect(found.end.stopped).toBe('time')
    after = found.end.after
  }
  expect([lines, told]).toEqual([[5], 2])
})

it('does no more than its share of work in a turn, however short the lines and large the expression', async () => {
  const share = 2 ** 19
  for (const regex of ['totals+', '(.?){100}Q', '(.?){250}Q'])
    for (const line of ['export const total = 1', '']) {
      let clock = 0
      const limits = { hits: 100, entries: 100, timeMs: 10, fileBytes: 1e6 }
      const pattern = compiled({ by: 'regex', regex })
      const once = asked({ pattern, limits, now: () => (clock += 10) })
      const { end } = await walkSearch(memory({ a: `${line}\n`.repeat(3000) }), once)
      const lines = end.kind === 'more' ? (end.after.line ?? 0) : 0
      const work = lines * (line.length + 1) * RE2JS.compile(regex).programSize()
      expect(work).toBeLessThanOrEqual(share)
      expect(lines === 2048 || work > share / 2).toBe(true)
    }
})

it('neither finds nor enters what is outside the scope, by going on inside it too, and tells once', async () => {
  const outside = (path: string) => path === '/w/b' || path === '/w/a'
  const found = await walkSearch(memory(TREE), asked({ outside }))
  expect(found.hits.map(hit => hit.path)).toEqual(['/w/e'])
  expect(found.skipped).toEqual([{ why: 'outsideScope', count: 2, first: ['/w/a', '/w/b'] }])
  const inside = await walkSearch(memory(TREE), asked({ outside, after: { path: 'b/c' } }))
  expect(inside).toMatchObject({ hits: [{ path: '/w/e' }], skipped: [] })
})

it('tells that it could not read the rules of a directory, and searches it without them', async () => {
  const held = memory({ '.ignore': 'a', a: 'needle' })
  const start: SearchedDirectory = {
    ...held,
    read: async (name, most) => (name === '.ignore' ? 'tooLarge' : held.read(name, most)),
  }
  const found = await walkSearch(
    start,
    asked({ ignoreFiles: ['.ignore'], pattern: compiled({ by: 'name', glob: 'a' }) }),
  )
  expect(found.hits.map(hit => hit.path)).toEqual(['/w/a'])
  expect(found.skipped).toEqual([{ why: 'rulesUnread', count: 1, first: ['/w/.ignore'] }])
})
