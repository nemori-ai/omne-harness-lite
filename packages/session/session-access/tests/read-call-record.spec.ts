import { describe, expect, it, vi } from 'vitest'
import type { JsonValue } from '@omne-harness/json-text'
import type { HistoryPage } from '@omne-harness/session-contract'
import { readCallRecord, type ReadCallRecordPorts } from '../src/read-call-record.ts'
import type { KeptValue } from '../src/ports.ts'
import { fixtureLogin, loginIdentity } from './fixtures/world.ts'

const ALICE = fixtureLogin('a')
const text = (value: string): JsonValue => ({ kind: 'string', value })
const object = (members: Readonly<Record<string, JsonValue>>): JsonValue => ({
  kind: 'object',
  entries: Object.entries(members).map(([key, value]) => ({ key, value })),
})
const record = (id: string, request: string, answer: string) => ({
  id,
  revision: id,
  kind: 'run.call-recorded',
  payload: object({
    run: text('run-1'),
    record: object({
      call: { kind: 'number', lexeme: id },
      node: text('read'),
      request: text(request),
      outcome: object({ kind: text('heard'), answer: text(answer) }),
    }),
  }),
})
const recordAt = (id: string) => record(id, `r${id}`, `a${id}`)
const page = (entries: readonly unknown[], next: string | null, exhausted = next === null) =>
  ({ ok: { entries, next, exhausted } }) as unknown as { ok: HistoryPage }

type Scripted = Readonly<{
  pages?: readonly ReturnType<typeof page>[]
  begin?: 'throw' | Readonly<{ failure: Readonly<{ kind: 'denied'; action: string }> }>
  kept?: KeptValue | 'throw' | 'absent' | Readonly<Record<string, KeptValue>>
  refusal?: 'denied'
}>

function ports(scripted: Scripted = {}) {
  const pages = [...(scripted.pages ?? [page([], null)])]
  const begin = vi.fn(async () => {
    if (scripted.begin === 'throw') throw new Error('history fault')
    return scripted.begin ?? pages.shift()!
  })
  const next = vi.fn(async () => pages.shift()!)
  const read = vi.fn(async ({ digest }: { digest: string }) => {
    if (scripted.kept === 'throw') throw new Error('kept fault')
    const kept = scripted.kept
    if (kept !== undefined && kept !== 'absent' && 'kind' in kept) return kept as KeptValue
    if (kept !== undefined && kept !== 'absent' && digest in kept) return kept[digest]!
    return { kind: 'read', value: text(`content of ${digest}`) } as const
  })
  const access = { principal: 'alice', tenant: ALICE.tenant, session: 'ses_w' }
  const built: ReadCallRecordPorts = {
    admit: async () =>
      scripted.refusal === undefined
        ? ({ access, tenantText: 'alice', faces: { history: { begin, next } } } as never)
        : { outcome: scripted.refusal },
    kept: () => (scripted.kept === 'absent' ? undefined : { read }),
    settings: { maxPageBytes: 4096 },
  }
  return { built, begin, next, read }
}

const ask = (built: ReadCallRecordPorts, entry: string) =>
  readCallRecord(built, loginIdentity(ALICE), { tenant: ALICE.tenant, session: 'ses_w', entry })

describe('read-call-record (C408)', () => {
  it('finds the record in this session, newest first, and reads what its digests refer to, never one the caller names', async () => {
    const { built, begin, next, read } = ports({
      pages: [page([record('9', 'r9', 'a9')], 'cursor:1'), page([record('4', 'r4', 'a4')], null)],
    })
    expect(await ask(built, '4')).toEqual({
      outcome: 'succeeded',
      body: { request: text('content of r4'), answer: text('content of a4') },
    })
    expect(begin).toHaveBeenCalledWith(
      expect.objectContaining({
        kinds: ['run.call-recorded'],
        from: null,
        direction: 'backward',
        pageBytes: 4096,
        session: 'ses_w',
      }),
    )
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ cursor: 'cursor:1' }))
    expect(read.mock.calls.map(([asked]) => asked)).toEqual([
      { tenant: ALICE.tenant, session: 'ses_w', digest: 'r4' },
      { tenant: ALICE.tenant, session: 'ses_w', digest: 'a4' },
    ])
  })

  it('answers not found for an entry that is not a record of this session, and reads nothing', async () => {
    const { built, read } = ports({ pages: [page([record('9', 'r9', 'a9')], null)] })
    expect(await ask(built, '4')).toEqual({ outcome: 'not-found', body: {} })
    expect(read).not.toHaveBeenCalled()
  })

  it('passes a refusal of the session or its history through, and answers the basis unavailable when a port is away, faults or cannot read', async () => {
    expect(await ask(ports({ refusal: 'denied' }).built, '4')).toEqual({ outcome: 'denied' })
    const unavailable = { outcome: 'basis-unavailable' }
    const found = [page([record('4', 'r4', 'a4')], null)]
    expect(await ask(ports({ begin: 'throw' }).built, '4')).toEqual(unavailable)
    const denied = { failure: { kind: 'denied', action: 'history.begin' } } as const
    expect(await ask(ports({ begin: denied }).built, '4')).toEqual({ outcome: 'denied' })
    expect(await ask(ports({ pages: found, kept: 'absent' }).built, '4')).toEqual(unavailable)
    expect(await ask(ports({ pages: found, kept: 'throw' }).built, '4')).toEqual(unavailable)
    const away = { kind: 'unavailable' } as const
    expect(await ask(ports({ pages: found, kept: away }).built, '4')).toEqual(unavailable)
    const bare = { ...record('4', 'r4', 'a4'), payload: text('no record') }
    expect(await ask(ports({ pages: [page([bare], null)] }).built, '4')).toEqual(unavailable)
  })

  it('reads nothing of a record that does not name both its digests', async () => {
    const unavailable = { outcome: 'basis-unavailable' }
    const record = (members: Readonly<Record<string, JsonValue>>) => ({
      ...recordAt('4'),
      payload: object({ run: text('run-1'), ...members }),
    })
    const outcome = object({ kind: text('heard'), answer: text('a4') })
    for (const each of [
      record({}),
      record({ record: object({ outcome }) }),
      record({ record: object({ request: text('r4'), outcome: object({ kind: text('heard') }) }) }),
    ]) {
      const { built, read } = ports({ pages: [page([each], null)] })
      expect(await ask(built, '4')).toEqual(unavailable)
      expect(read).not.toHaveBeenCalled()
    }
  })

  it('stops at the last page, whether it says so or has no cursor, and answers not found', async () => {
    for (const last of [page([], 'cursor:9', true), page([], null, false)]) {
      const { built, next } = ports({ pages: [last] })
      expect(await ask(built, '4')).toEqual({ outcome: 'not-found', body: {} })
      expect(next).not.toHaveBeenCalled()
    }
  })

  it('answers the basis unavailable when only one of the two values reads', async () => {
    for (const kept of [
      { r4: { kind: 'read', value: text('r') }, a4: { kind: 'unavailable' } },
      { r4: { kind: 'unavailable' }, a4: { kind: 'read', value: text('a') } },
    ] as const) {
      const { built } = ports({ pages: [page([record('4', 'r4', 'a4')], null)], kept })
      expect(await ask(built, '4')).toEqual({ outcome: 'basis-unavailable' })
    }
  })
})
