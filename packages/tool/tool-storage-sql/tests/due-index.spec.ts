import type { DueEntry, LedgerCommitInput, LedgerDomain } from '@omne-harness/tool'
import { describe, expect, it, vi } from 'vitest'
import { DueIndex, LAST_INSTANT, nameOf } from '../src/due-index.ts'

type Write = LedgerCommitInput['writes'][number]
type Now = Parameters<DueIndex['answer']>[0]

const call = (name: number): LedgerDomain =>
  ({ kind: 'call', tenant: 'tenant-a', call: `call-${String(name)}` }) as unknown as LedgerDomain
const at = (minute: number): Now =>
  new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString() as Now
const commit = (domain: LedgerDomain, ...writes: object[]): LedgerCommitInput =>
  ({ domain, writes: writes as Write[] }) as unknown as LedgerCommitInput
const schedule = (key: string, minute: number) => ({ kind: 'schedule', key, dueAt: at(minute) })
const read = (entries: readonly DueEntry[]) => ({ kind: 'complete', entries }) as const

/** The plain way: a list of all the entries, looked through each time. */
class Plain {
  entries: DueEntry[] = []
  follows({ domain, writes }: LedgerCommitInput): void {
    const mine = (entry: DueEntry) =>
      entry.domain.kind === domain.kind && nameOf(entry.domain) === nameOf(domain)
    for (const write of writes as readonly (Write & { key?: string; dueAt?: string })[]) {
      this.entries = this.entries.filter(
        entry => !mine(entry) || (write.kind !== 'drop' && entry.key !== write.key),
      )
      if (write.kind === 'schedule')
        this.entries.push({ domain, key: write.key, dueAt: write.dueAt } as DueEntry)
    }
  }
  answer(now: string, limit: number): readonly DueEntry[] {
    const text = (entry: DueEntry) => [entry.dueAt, entry.key, nameOf(entry.domain)].join(' ')
    return this.entries
      .filter(entry => entry.dueAt <= now)
      .sort((left, right) => (text(left) < text(right) ? -1 : 1))
      .slice(0, limit)
  }
}

describe('the due index', () => {
  it('answers what looking through every entry answers, over commits of every kind', () => {
    let state = 7
    const next = (below: number): number => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0
      return Math.floor((state / 2 ** 32) * below)
    }
    const index = DueIndex.of(read([]))!
    const plain = new Plain()
    for (let step = 0; step < 3000; step += 1) {
      const key = `k${String(next(3))}`
      const write = [
        schedule(key, next(60)),
        schedule(key, next(60)),
        { kind: 'unschedule', key },
        { kind: 'drop' },
      ][next(4)]!
      const input = commit(call(next(12)), write)
      expect(index.follows(input)).toBe(true)
      plain.follows(input)
      const [now, limit] = [at(next(61)), 1 + next(8)]
      expect(index.answer(now, limit)).toEqual(read(plain.answer(now, limit)))
    }
  })

  it('looks at no entry while the earliest is not due, however many there are', () => {
    const index = DueIndex.of(read([]))!
    for (let name = 0; name < 500; name += 1) index.follows(commit(call(name), schedule('k', 30)))
    index.answer(at(1), 10)
    const looked = vi.spyOn(Map.prototype, 'values')
    try {
      for (let name = 500; name < 600; name += 1) {
        index.follows(commit(call(name), schedule('k', 40)))
        expect(index.answer(at(2), 10).kind).toBe('complete')
      }
      expect(looked).not.toHaveBeenCalled()
    } finally {
      looked.mockRestore()
    }
  })

  it('an entry due at the last instant there is, is due then', () => {
    const entry = { domain: call(1), key: 'k', dueAt: LAST_INSTANT } as unknown as DueEntry
    expect(DueIndex.of(read([entry]))!.answer(LAST_INSTANT, 1)).toEqual(read([entry]))
  })
})
