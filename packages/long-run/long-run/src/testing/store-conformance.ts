import { bookOf, type Ask, type Item } from '@omne-harness/long-run-contract'
import type { LongRunStore, WriteCommand } from '../store.ts'

/** A store under test and what each case of it must answer; the runner compares. */
export type StoreCase = Readonly<{
  name: string
  run(store: LongRunStore): Promise<unknown>
  is: unknown
}>

const T = 'tenant'
const L = 'line'
const { head: HEAD } = bookOf({ line: L, by: 'agent', at: '2026-12-31T08:00:00Z', through: '0' })
const ask = (no: number, more: Partial<Ask> = {}): Ask => ({
  no,
  says: `ask ${no}`,
  was: null,
  revision: 1,
  since: '0',
  next: null,
  standing: { kind: 'open', back: null },
  ...more,
})
const item = (no: number, became: string | null = null): Item => ({
  kind: 'word',
  no,
  at: String(no),
  paths: [],
  became,
})
const write = (expected: number, more: Partial<WriteCommand> = {}): WriteCommand => ({
  line: L,
  expected,
  head: HEAD,
  asks: [],
  items: [],
  due: null,
  operation: null,
  ...more,
})
const written = { kind: 'committed', value: { kind: 'written' } }

export const longRunStoreConformance: readonly StoreCase[] = [
  {
    name: 'a line nobody opened has no book, and version zero',
    run: async store => [
      await store.load(T, L, 'op'),
      await store.version(T, L),
      await store.lines(T),
    ],
    is: [
      { kind: 'read', value: { book: null, answer: null } },
      { kind: 'read', value: 0 },
      { kind: 'read', value: [] },
    ],
  },
  {
    name: 'a write stands on the version it names and takes the next one; on another it changes nothing',
    run: async store => [
      await store.write(T, write(0, { asks: [ask(1)] })),
      await store.write(T, write(0, { asks: [ask(1, { says: 'late' })] })),
      await store.write(T, write(1, { asks: [ask(2)] })),
      await store.load(T, L, null),
    ],
    is: [
      written,
      { kind: 'committed', value: { kind: 'stale' } },
      written,
      {
        kind: 'read',
        value: {
          book: { head: { ...HEAD, version: 2 }, asks: [ask(1), ask(2)], items: [] },
          answer: null,
        },
      },
    ],
  },
  {
    name: 'an operation that comes again is told what it was told, whatever version it names, and writes nothing',
    run: async store => {
      const operation = { id: 'op', answer: { touched: ['R1'] } }
      return [
        await store.write(T, write(0, { operation })),
        await store.write(T, write(7, { operation: { id: 'op', answer: { touched: ['R9'] } } })),
        await store.version(T, L),
        (await store.load(T, L, 'op')) as unknown,
      ]
    },
    is: [
      written,
      { kind: 'committed', value: { kind: 'recalled', answer: { touched: ['R1'] } } },
      { kind: 'read', value: 1 },
      {
        kind: 'read',
        value: {
          book: { head: { ...HEAD, version: 1 }, asks: [], items: [] },
          answer: { touched: ['R1'] },
        },
      },
    ],
  },
  {
    name: 'what was dropped and what has its outcome is not read again; the rest is, in its order',
    run: async store => {
      await store.write(
        T,
        write(0, { asks: [ask(1), ask(2)], items: [item(1), item(2), item(10)] }),
      )
      await store.write(
        T,
        write(1, { asks: [ask(1, { standing: { kind: 'dropped' } })], items: [item(2, 'R2')] }),
      )
      const read = await store.load(T, L, null)
      return read.kind === 'read' ? [read.value.book?.asks, read.value.book?.items] : read
    },
    is: [[ask(2)], [item(1), item(10)]],
  },
  {
    name: 'words are read by their number whatever became of them, and changes are not among them',
    run: async store => {
      const change: Item = { ...item(2), kind: 'change' }
      const items = [item(3), item(1), item(2), item(10), change]
      await store.write(T, write(0, { items }))
      await store.write(T, write(1, { items: [item(2, 'R1'), item(3, 'nothing')] }))
      return [
        await store.words(T, L, 2, 9),
        await store.words(T, L, 1, 10),
        await store.words(T, 'elsewhere', 1, 10),
      ]
    },
    is: [
      [item(2, 'R1'), item(3, 'nothing')],
      [item(1), item(2, 'R1'), item(3, 'nothing'), item(10)],
      [],
    ].map(value => ({ kind: 'read', value })),
  },
  {
    name: 'what is owed is found from its moment on, by the moment and not by its text',
    run: async store => {
      await store.write(
        T,
        write(0, { line: 'a', head: { ...HEAD, line: 'a' }, due: '2027-01-01T09:00:00+08:00' }),
      )
      await store.write(
        T,
        write(0, { line: 'b', head: { ...HEAD, line: 'b' }, due: '2027-01-01T03:00:00Z' }),
      )
      await store.write(T, write(0, { line: 'c', head: { ...HEAD, line: 'c' } }))
      const before = await store.owing(T, '2027-01-01T00:59:59Z')
      const between = await store.owing(T, '2027-01-01T01:00:00Z')
      const after = await store.owing(T, '2027-01-01T03:00:00Z')
      await store.write(T, write(1, { line: 'a', head: { ...HEAD, line: 'a' } }))
      return [before, between, after, await store.owing(T, '2027-01-01T03:00:00Z')]
    },
    is: [
      { lines: [], next: '2027-01-01T09:00:00+08:00' },
      { lines: ['a'], next: '2027-01-01T03:00:00Z' },
      { lines: ['a', 'b'], next: null },
      { lines: ['b'], next: null },
    ].map(value => ({ kind: 'read', value })),
  },
  {
    name: 'one tenant has nothing of another',
    run: async store => {
      await store.write(T, write(0, { asks: [ask(1)] }))
      return [await store.lines('other'), await store.version('other', L), await store.lines(T)]
    },
    is: [
      { kind: 'read', value: [] },
      { kind: 'read', value: 0 },
      { kind: 'read', value: [L] },
    ],
  },
]
