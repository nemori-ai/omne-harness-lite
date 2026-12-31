import type { Ask, Head, Item } from '@omne-harness/long-run-contract'
import {
  commitWrite,
  type Answered,
  type LongRunStore,
  type LongRunTxn,
  type StoreAnswer,
  type StoreRead,
  type WriteResult,
} from '../store.ts'

type Row = {
  head: Head
  due: string | null
  asks: Map<number, Ask>
  items: Map<string, Item>
  operations: Map<string, Answered>
}
export type MemoryFault = 'unknown-after-commit' | 'unknown-before-commit' | 'rolled-back'
export type MemoryLongRunStore = LongRunStore &
  Readonly<{
    /** The next write answers this instead of its result. */
    failNext(fault: MemoryFault): void
    /** Reads answer `unavailable` while this is off. */
    readable(on: boolean): void
    /** What was asked of it since it was made. */
    asked(): Readonly<{ reads: number; writes: number }>
    items(tenant: string, line: string): readonly Item[]
  }>

const isOver = (due: string, now: string): boolean => Date.parse(due) <= Date.parse(now)

function memoryTxn(rows: Map<string, Row>): LongRunTxn {
  return {
    version: line => rows.get(line)?.head.version ?? 0,
    answered: (line, operation) => rows.get(line)?.operations.get(operation) ?? null,
    put({ line, head, due, asks, items, operation }) {
      const held = rows.get(line)
      const row: Row = {
        head,
        due,
        asks: new Map(held?.asks),
        items: new Map(held?.items),
        operations: new Map(held?.operations),
      }
      for (const ask of asks) row.asks.set(ask.no, ask)
      for (const item of items) row.items.set(`${item.kind}${item.no}`, item)
      if (operation !== null) row.operations.set(operation.id, operation.answer)
      rows.set(line, row)
    },
  }
}

const copied = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

export function createMemoryLongRunStore(): MemoryLongRunStore {
  const tenants = new Map<string, Map<string, Row>>()
  let fault: MemoryFault | null = null
  let isReadable = true
  let [reads, writes] = [0, 0]
  const rowsOf = (tenant: string) => {
    const rows = tenants.get(tenant) ?? new Map<string, Row>()
    tenants.set(tenant, rows)
    return rows
  }
  const read = async <T>(
    tenant: string,
    of: (rows: Map<string, Row>) => T,
  ): Promise<StoreRead<T>> => {
    reads += 1
    return isReadable
      ? { kind: 'read', value: copied(of(rowsOf(tenant))) }
      : { kind: 'unavailable' }
  }
  return {
    load: (tenant, line, operation) =>
      read(tenant, rows => {
        const row = rows.get(line)
        if (row === undefined) return { book: null, answer: null }
        const asks = [...row.asks.values()]
          .filter(ask => ask.standing.kind !== 'dropped')
          .sort((one, other) => one.no - other.no)
        const items = [...row.items.values()].filter(item => item.became === null)
        const answer = operation === null ? null : (row.operations.get(operation) ?? null)
        return { book: { head: row.head, asks, items }, answer }
      }),
    version: (tenant, line) => read(tenant, rows => rows.get(line)?.head.version ?? 0),
    words: (tenant, line, from, to) =>
      read(tenant, rows =>
        [...(rows.get(line)?.items.values() ?? [])]
          .filter(({ kind, no }) => kind === 'word' && no >= from && no <= to)
          .sort((one, other) => one.no - other.no),
      ),
    lines: tenant => read(tenant, rows => [...rows.keys()].sort()),
    owing: (tenant, now) =>
      read(tenant, rows => {
        const due = [...rows].flatMap(([line, row]) =>
          row.due === null ? [] : [{ line, at: row.due }],
        )
        const later = due.filter(({ at }) => !isOver(at, now)).map(({ at }) => at)
        const lines = due.filter(({ at }) => isOver(at, now)).map(({ line }) => line)
        const next = later.sort((one, other) => Date.parse(one) - Date.parse(other))[0] ?? null
        return { lines: lines.sort(), next }
      }),
    async write(tenant, command): Promise<StoreAnswer<WriteResult>> {
      writes += 1
      const failing = fault
      fault = null
      if (failing === 'rolled-back') return { kind: 'rolled-back' }
      if (failing === 'unknown-before-commit') return { kind: 'unknown' }
      const value = commitWrite(memoryTxn(rowsOf(tenant)), copied(command))
      return failing === 'unknown-after-commit' ? { kind: 'unknown' } : { kind: 'committed', value }
    },
    failNext: next => void (fault = next),
    readable: on => void (isReadable = on),
    asked: () => ({ reads, writes }),
    items: (tenant, line) => copied([...(rowsOf(tenant).get(line)?.items.values() ?? [])]),
  }
}
