import type { TextOfFile, TextOfFileAnswer } from '@omne-harness/execution-environment-contract'
import { describe, expect, it } from 'vitest'
import { access, directory, join, pagedTree, put, reasons, searched, TREES } from './trees.ts'

type Read = Parameters<TextOfFile<unknown>['read']>[0]

/** Reads what is named `.docx` as the test says, and knows nothing else. */
function reader(
  answer: (input: Read) => Promise<TextOfFileAnswer> | TextOfFileAnswer,
  most = 1_000_000,
) {
  const asked: Read[] = []
  const port: TextOfFile<unknown> = {
    takes: name => (name.endsWith('.docx') ? most : undefined),
    async read(input) {
      asked.push({ ...input, bytes: Uint8Array.from(input.bytes) })
      return answer(input)
    },
  }
  return { port, asked }
}
const packed = (text: string) => new TextEncoder().encode(`PK\0${text}`)
const TEXT = '付款方式\theading: 付款方式\n付款方式 › 第 1 段\t违约金 5%'
const fine = { pattern: { by: 'text', text: '违约金' } } as const

describe.each(Object.entries(TREES))('a search by content, %s', (_, tree) => {
  it('looks through the text read out of a file, and says of a hit that it was', async () => {
    const root = await directory()
    await put(root, { 'a.docx': packed('a'), 'b.txt': '违约金', 'c.bin': packed('违约金') })
    const { port, asked } = reader(() => ({ kind: 'text', text: TEXT }))
    const found = await searched(tree({ textOf: port }), root, fine)
    expect(found.hits.map(({ path, line }) => ({ path, line }))).toEqual([
      {
        path: join(root, 'a.docx'),
        line: { number: 2, excerpt: '付款方式 › 第 1 段\t违约金 5%', readOut: true },
      },
      { path: join(root, 'b.txt'), line: { number: 1, excerpt: '违约金' } },
    ])
    expect(asked).toEqual([
      { access, name: 'a.docx', bytes: packed('a'), signal: expect.any(AbortSignal) },
    ])
    expect(reasons(found.skipped, root)).toEqual({ binary: ['c.bin'] })
  })

  it('leaves out what has no text to give, what is not known and what was not read now, each with its reason, and goes on', async () => {
    const root = await directory()
    await put(root, {
      'busy.docx': packed('notNow'),
      'broken.docx': packed('throw'),
      'locked.docx': packed('unreadable'),
      'other.docx': packed('unknown'),
      'plain.docx': '违约金',
      'z.docx': packed('text'),
    })
    const { port } = reader(({ bytes }) => {
      const kind = new TextDecoder().decode(bytes).slice(3)
      if (kind === 'throw') throw new Error('broken')
      return kind === 'text' ? { kind, text: TEXT } : ({ kind } as TextOfFileAnswer)
    })
    const found = await searched(tree({ textOf: port }), root, fine)
    expect(found.hits.map(({ path }) => path)).toEqual([
      join(root, 'plain.docx'),
      join(root, 'z.docx'),
    ])
    expect(reasons(found.skipped, root)).toEqual({
      notReadThisTime: ['broken.docx', 'busy.docx'],
      unreadableInside: ['locked.docx'],
      binary: ['other.docx'],
    })
    expect(found.end).toEqual({ kind: 'complete' })
    for (const without of [
      await searched(tree(), root, fine),
      await searched(tree({ textOf: port }), root, { ...fine, plainOnly: true }),
    ])
      expect(reasons(without.skipped, root)).toEqual({
        binary: ['broken.docx', 'busy.docx', 'locked.docx', 'other.docx', 'z.docx'],
      })
  })

  it('reads a file as large as the reader takes, and a text no larger than before', async () => {
    const root = await directory()
    const long = 'x'.repeat(200)
    await put(root, {
      'fits.docx': packed(long),
      'just.docx': 'y'.repeat(100),
      'large.docx': packed(long.repeat(5)),
      'large.txt': long,
      'text.docx': long,
    })
    const { port, asked } = reader(() => ({ kind: 'text', text: TEXT }), 500)
    const limits = { searchFileBytes: 100 }
    const found = await searched(tree({ textOf: port, limits }), root, fine)
    expect(asked.map(({ name }) => name)).toEqual(['fits.docx'])
    expect(reasons(found.skipped, root)).toEqual({
      tooLarge: ['large.docx', 'large.txt', 'text.docx'],
    })
  })

  it('waits for a reader that takes its time, within the time of the search', async () => {
    const root = await directory()
    await put(root, { 'a.docx': packed('a') })
    const { port } = reader(async () => {
      await new Promise(resolve => setTimeout(resolve, 50))
      return { kind: 'text', text: TEXT }
    })
    const found = await searched(tree({ textOf: port }), root, fine)
    expect(found.hits).toHaveLength(1)
    expect(found.end).toEqual({ kind: 'complete' })
  })

  it('goes on inside a text read out, at the line it stopped before', async () => {
    const root = await directory()
    await put(root, { 'a.docx': packed('a') })
    const lines = Array.from({ length: 5 }, (_unused, at) => `表!A${String(at + 1)}\t违约金`)
    const { port } = reader(() => ({ kind: 'text', text: lines.join('\n') }))
    const once = tree({ textOf: port })
    const first = await searched(once, root, { ...fine, limit: 2 })
    expect(first.end).toMatchObject({ kind: 'more', stopped: 'hits' })
    if (first.end.kind !== 'more') return
    const rest = await searched(once, root, { ...fine, after: first.end.after })
    expect([...first.hits, ...rest.hits].map(({ line }) => line?.excerpt)).toEqual(lines)
  })

  it('keeps the beginning of a long line, which says where it stands', async () => {
    const root = await directory()
    await put(root, { 'a.docx': packed('a') })
    const lines = [0, 100, 150, 160, 200, 250, 900].flatMap(before =>
      [0, 3, 400].map(
        after => `付款方式 › 第 9 段\t${'条'.repeat(before)}违约金${'款'.repeat(after)}`,
      ),
    )
    const { port } = reader(() => ({ kind: 'text', text: lines.join('\n') }))
    const { hits } = await searched(tree({ textOf: port }), root, fine)
    expect(hits).toHaveLength(lines.length)
    for (const { line } of hits) {
      expect(line!.excerpt.startsWith('付款方式 › 第 9 段\t')).toBe(true)
      expect(line!.excerpt).toContain('违约金')
      expect(line!.excerpt.length).toBeLessThanOrEqual(241)
    }
  })

  it('stops before a file its time does not reach, and reads it first the next time; one that is never done is left out', async () => {
    const root = await directory()
    await put(root, { 'a.txt': '违约金', 'b.docx': packed('b'), 'c.txt': '违约金' })
    const aborted: boolean[] = []
    const { port, asked } = reader(({ signal }) => {
      signal.addEventListener('abort', () => aborted.push(true))
      return new Promise(() => {})
    })
    const slow = tree({ textOf: port, limits: { searchTimeMs: 30 } })
    const paths: string[] = []
    let after
    let skipped: Record<string, string[]> = {}
    for (let calls = 0; calls < 10; calls += 1) {
      const found = await searched(slow, root, { ...fine, ...(after && { after }) })
      paths.push(...found.hits.map(({ path }) => path.slice(root.length + 1)))
      skipped = { ...skipped, ...reasons(found.skipped, root) }
      if (found.end.kind === 'complete') break
      after = found.end.after
    }
    expect(paths).toEqual(['a.txt', 'c.txt'])
    expect(skipped).toEqual({ tooLarge: ['b.docx'] })
    expect(asked.length).toBeLessThanOrEqual(2)
    expect(aborted).toHaveLength(asked.length)
  })
})

it.each([0, 1])('cuts no character of an excerpt in two, %i before', async shift => {
  const root = await directory()
  await put(root, { 'a.docx': packed('a') })
  const before = 'x'.repeat(shift) + '😀'.repeat(200)
  const text = `第 1 段\t${before}违约金${'😀'.repeat(200)}`
  const { port } = reader(() => ({ kind: 'text', text }))
  const { hits } = await searched(pagedTree({ textOf: port }), root, fine)
  const excerpt = hits[0]!.line!.excerpt
  expect(excerpt).toContain('😀违约金😀')
  expect(excerpt.isWellFormed()).toBe(true)
})

it('goes by the time it gave the reader, not by a clock that is a moment behind it', async () => {
  const root = await directory()
  await put(root, { 'a.txt': '违约金', 'b.docx': packed('b'), 'c.txt': '违约金' })
  const { port } = reader(() => new Promise(() => {}))
  const behind = pagedTree({ textOf: port, limits: { searchTimeMs: 30 }, now: () => 0 })
  const first = await searched(behind, root, fine)
  expect(first).toMatchObject({ skipped: [], end: { kind: 'more', stopped: 'time' } })
  if (first.end.kind !== 'more') return
  const rest = await searched(behind, root, { ...fine, after: first.end.after })
  expect(rest.end).toEqual({ kind: 'complete' })
  expect(reasons(rest.skipped, root)).toEqual({ tooLarge: ['b.docx'] })
  expect([...first.hits, ...rest.hits].map(({ path }) => path)).toEqual([
    join(root, 'a.txt'),
    join(root, 'c.txt'),
  ])
})
