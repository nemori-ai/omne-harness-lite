import { createHash } from 'node:crypto'
import type { JsonValue } from '@omne-harness/sql-contract'
import { unpackText } from '@omne-harness/sql-contract/worker'
import { describe, expect, it } from 'vitest'
import participant from '../src/worker/participant.ts'
import { migratedPort } from './fixtures/sqlite-storage.ts'

describe('facts of another protocol', () => {
  it('are unsupported and write nothing', () => {
    const { port, rows } = migratedPort()
    expect(participant.execute({ intent: 'ledger', tenant: 'tenant-a' }, port)).toEqual({
      kind: 'unsupported',
      basis: { reason: 'facts' },
    })
    expect(rows('SELECT COUNT(*) AS n FROM tl_domain')).toEqual([{ n: 0n }])
  })
})

describe('the fixed part of a record', () => {
  const ledger = (expected: string, revision: string, writes: readonly JsonValue[]) => ({
    intent: 'ledger',
    tenant: 'tenant-a',
    kind: 'call',
    name: 'call-1',
    expected,
    revision,
    writes,
    asserts: [],
  })
  const put = (record: JsonValue, fixed?: JsonValue): JsonValue => ({
    op: 'put',
    key: 'call',
    record,
    ...(fixed === undefined ? {} : { fixed }),
  })
  const committed = { kind: 'participated', response: { kind: 'committed' } }

  it('is written when the command gives it and stays when a later put keeps it', () => {
    const { port, rows } = migratedPort()
    const given = { kind: 'given', value: { text: 'request' } }
    expect(participant.execute(ledger('0', '1', [put({ step: 1 }, given)]), port)).toEqual(
      committed,
    )
    expect(
      participant.execute(ledger('1', '2', [put({ step: 2 }, { kind: 'kept' })]), port),
    ).toEqual(committed)
    const stored = rows('SELECT record, fixed FROM tl_record')
    expect(stored).toHaveLength(1)
    const json = (cell: unknown): unknown => {
      if (!(cell instanceof Uint8Array)) throw new Error('a BLOB cell was expected')
      return JSON.parse(unpackText(cell))
    }
    expect(json(stored[0]?.['record'])).toEqual({ step: 2 })
    expect(json(stored[0]?.['fixed'])).toEqual({ text: 'request' })
  })

  it('stops a put that keeps a fixed part the store does not hold', () => {
    const { port, rows } = migratedPort()
    expect(
      participant.execute(ledger('0', '1', [put({ step: 1 }, { kind: 'kept' })]), port),
    ).toEqual({ kind: 'conflict', basis: { reason: 'fixed-missing' } })
    expect(participant.execute(ledger('0', '1', [put({ step: 1 })]), port)).toEqual(committed)
    expect(
      participant.execute(ledger('1', '2', [put({ step: 2 }, { kind: 'kept' })]), port),
    ).toEqual({ kind: 'conflict', basis: { reason: 'fixed-missing' } })
    expect(rows('SELECT COUNT(*) AS n FROM tl_record WHERE fixed IS NOT NULL')).toEqual([{ n: 0n }])
  })

  it('refuses a fixed part that is neither given nor kept', () => {
    const { port } = migratedPort()
    expect(
      participant.execute(ledger('0', '1', [put({ step: 1 }, { kind: 'other' })]), port),
    ).toEqual({ kind: 'unsupported', basis: { reason: 'facts' } })
  })
})

describe('the arguments of a request', () => {
  const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')
  const TEXT = '{"path":"report.md"}'
  const given = (text: string | undefined, digest = sha256(TEXT), bytes = TEXT.length) => ({
    key: 'call',
    digest,
    bytes,
    ...(text === undefined ? {} : { text }),
  })
  const ledger = (
    expected: string,
    revision: string,
    writes: readonly JsonValue[],
    texts: readonly JsonValue[],
  ) => ({
    intent: 'ledger',
    tenant: 'tenant-a',
    kind: 'call',
    name: 'call-1',
    expected,
    revision,
    writes,
    asserts: [],
    arguments: texts,
  })
  const put: JsonValue = {
    op: 'put',
    key: 'call',
    record: { step: 1 },
    fixed: { kind: 'given', value: { arguments: 'by digest' } },
  }
  const committed = { kind: 'participated', response: { kind: 'committed' } }
  const held = (rows: ReturnType<typeof migratedPort>['rows']) =>
    rows('SELECT call, body, chunks, bytes, digest FROM tl_body_manifest')

  it('are kept as one chunk of the call with the commit that admits it, when the commit carries the text', () => {
    const { port, rows } = migratedPort()
    expect(participant.execute(ledger('0', '1', [put], [given(TEXT)]), port)).toEqual(committed)
    expect(held(rows)).toEqual([
      { call: 'call-1', body: '#arguments/call', chunks: 1n, bytes: 20n, digest: sha256(TEXT) },
    ])
    const chunks = rows('SELECT seq, data FROM tl_body_chunk')
    expect(chunks).toHaveLength(1)
    expect(Buffer.from(chunks[0]?.['data'] as Uint8Array).toString('utf8')).toBe(TEXT)
  })

  it('stop the commit that names them while their chunks are not sealed, and writes nothing of it', () => {
    const { port, rows } = migratedPort()
    expect(participant.execute(ledger('0', '1', [put], [given(undefined)]), port)).toEqual({
      kind: 'conflict',
      basis: { reason: 'arguments-missing' },
    })
    const address = { tenant: 'tenant-a', call: 'call-1', body: '#arguments/call' }
    const data = Buffer.from(TEXT, 'utf8').toString('base64')
    participant.execute({ ...address, intent: 'body-put', seq: 0, data }, port)
    participant.execute(
      { ...address, intent: 'body-seal', chunks: 1, bytes: TEXT.length, digest: sha256(TEXT) },
      port,
    )
    expect(participant.execute(ledger('0', '1', [put], [given(undefined)]), port)).toEqual(
      committed,
    )
    expect(rows('SELECT COUNT(*) AS n FROM tl_record')).toEqual([{ n: 1n }])
  })

  it('fail the commit when the text or the sealed chunks differ from the digest the request names', () => {
    const { port } = migratedPort()
    expect(
      participant.execute(ledger('0', '1', [put], [given('{"path":"other.md"}')]), port),
    ).toMatchObject({ kind: 'failed' })
    expect(participant.execute(ledger('0', '1', [put], [given(TEXT)]), port)).toEqual(committed)
    expect(
      participant.execute(ledger('1', '2', [put], [given(undefined, sha256('{}'), 2)]), port),
    ).toMatchObject({ kind: 'failed' })
  })

  it('go with the record that is deleted and with the domain that is dropped, and leave the bodies of the call', () => {
    const { port, rows } = migratedPort()
    const body = { tenant: 'tenant-a', call: 'call-1', body: 'body-1' }
    participant.execute({ ...body, intent: 'body-put', seq: 0, data: 'QQ==' }, port)
    participant.execute(ledger('0', '1', [put], [given(TEXT)]), port)
    expect(held(rows)).toHaveLength(1)
    participant.execute(ledger('1', '2', [{ op: 'delete', key: 'call' }], []), port)
    expect(held(rows)).toEqual([])
    participant.execute(ledger('2', '3', [put], [given(TEXT)]), port)
    expect(held(rows)).toHaveLength(1)
    participant.execute(ledger('3', '0', [{ op: 'drop' }], []), port)
    expect(held(rows)).toEqual([])
    expect(rows('SELECT body FROM tl_body_chunk')).toEqual([{ body: 'body-1' }])
  })
})
