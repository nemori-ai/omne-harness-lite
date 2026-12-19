import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import type { LlmModelRequest } from '@omne-harness/model-contract'
import { judgeModelMessage, messagesWitness } from '@omne-harness/model-contract/provider'
import { ofKind } from '@omne-harness/model-contract/testing'
import { createSqlModelCommands } from '@omne-harness/model-storage-sql'
import type { CommitRequestV2, CommitResultV2, SqlStorage } from '@omne-harness/sql-contract'
import { unpackText } from '@omne-harness/sql-contract/worker'
import { chunkDigest } from '../src/body-facts.ts'
import { textChunks as chunksOf } from '@omne-harness/sql-contract'
import { RequestBodies, requestChunks } from '../src/request-body.ts'
import {
  DIGEST,
  REQUEST,
  callId,
  coreOptions,
  instanceId,
  lookup,
  opId,
  proof,
  sqliteStorage,
  tenantOf,
  textOf,
  type Principal,
} from './fixture.ts'

const A = tenantOf('a')
const DOMAIN = 'body'
const CHUNK_BYTES = 1024

function requestOf(length: number): LlmModelRequest {
  const text = 'é"\\\n😀'.repeat(Math.ceil(length / 6)).slice(0, length)
  const copy: { messages: { blocks: { text?: string }[] }[] } = JSON.parse(JSON.stringify(REQUEST))
  const block = copy.messages[0]?.blocks[0]
  if (block === undefined) throw new Error('fixture request')
  block.text = text
  return copy as unknown as LlmModelRequest
}

type Intercept = (request: CommitRequestV2, intent: unknown) => CommitResultV2 | null

type Extra = Readonly<{
  clock?: Readonly<{ now: () => string }>
  requestChunkGraceMs?: number
  callView?: Readonly<{ callBytes: number }>
}>

function process(
  sqlite: ReturnType<typeof sqliteStorage>,
  intercept: Intercept = () => null,
  chunkBytes = CHUNK_BYTES,
  extra: Extra = {},
) {
  const sizes: { intent: unknown; bytes: number; recall: string | undefined }[] = []
  const reads: { handler: string; bytes: number }[] = []
  const storage: SqlStorage = {
    ...sqlite.storage,
    async read(request) {
      const result = await sqlite.storage.read(request)
      const bytes = Buffer.byteLength(JSON.stringify(result), 'utf8')
      reads.push({ handler: request.handler, bytes })
      return result
    },
    commit(request) {
      const intent = request.commands[0]?.facts['intent']
      sizes.push({
        intent,
        bytes: Buffer.byteLength(JSON.stringify(request.commands), 'utf8'),
        recall: request.identity.recall,
      })
      const answered = intercept(request, intent)
      return answered === null ? sqlite.storage.commit(request) : Promise.resolve(answered)
    },
  }
  const core = coreOptions([A])
  const { commands } = createSqlModelCommands<Principal>({
    ...core.options,
    ...extra,
    storage,
    domains: lookup([textOf(A)], DOMAIN),
    requestChunkBytes: chunkBytes,
    combination: { combinationVersion: 'v1', manifestDigest: DIGEST },
  })
  const admit = (name: string, request: LlmModelRequest) => ({
    ...core.admitOf(A, callId(name), opId(`admit-${name}`)),
    request,
  })
  return { commands, admit, sizes, reads }
}

function chunkRows(sqlite: ReturnType<typeof sqliteStorage>, call: string) {
  return sqlite.rows(
    DOMAIN,
    'SELECT seq, total FROM md_request WHERE tenant = ? AND call = ? ORDER BY seq',
    [textOf(A), call],
  )
}

const CHUNK_OF_SEQ_0 = 'SELECT chunk FROM md_request WHERE seq = 0 LIMIT 1'

function longer(request: LlmModelRequest, extra: string): LlmModelRequest {
  const copy: { messages: { blocks: { text?: string }[] }[] } = JSON.parse(JSON.stringify(request))
  const block = copy.messages[0]?.blocks[0]
  if (block?.text === undefined) throw new Error('fixture request')
  block.text += extra
  return copy as unknown as LlmModelRequest
}

const chunksOfRequest = (request: LlmModelRequest): readonly string[] =>
  requestChunks(request, CHUNK_BYTES).map(chunkDigest)

async function readFresh(
  sqlite: ReturnType<typeof sqliteStorage>,
  input: ReturnType<ReturnType<typeof process>['admit']>,
) {
  const fresh = process(sqlite)
  return fresh.commands.loadRequest({
    ...input,
    principal: fresh.admit('fresh', REQUEST).principal,
  })
}

function storedChunkDigests(sqlite: ReturnType<typeof sqliteStorage>): ReadonlySet<string> {
  return new Set(sqlite.rows(DOMAIN, 'SELECT chunk FROM md_chunk', []).map(row => String(row[0])))
}

const unknownOf = (request: CommitRequestV2): CommitResultV2 => ({
  kind: 'unknown',
  identity: request.identity,
  diagnostic: null,
})

describe('cutting a body into chunks', () => {
  it('gives chunks that put together are the text, each within the encoded size', () => {
    const text = requestOf(5000).messages[0]?.blocks[0]
    if (text?.kind !== 'text') throw new Error('fixture')
    for (const bytes of [16, 100, 1024, 1 << 20]) {
      const chunks = chunksOf(text.text, bytes)
      expect(chunks.join('')).toBe(text.text)
      for (const chunk of chunks)
        expect(Buffer.byteLength(JSON.stringify(chunk), 'utf8')).toBeLessThanOrEqual(bytes)
    }
  })

  it('fills a chunk to the encoded size when the text allows it', () => {
    expect(chunksOf('a'.repeat(5000), 1024).map(chunk => chunk.length)).toEqual([
      1022, 1022, 1022, 1022, 912,
    ])
  })

  it('does not cut a surrogate pair', () => {
    for (const chunk of chunksOf('😀'.repeat(50), 16)) expect(chunk).toMatch(/^(?:😀)+$/u)
  })

  it('gives no chunk for the empty text and one chunk for a text that fits', () => {
    expect(chunksOf('', 16)).toEqual([])
    expect(chunksOf('abc', 16)).toEqual(['abc'])
  })
})

describe('cutting a request at its messages', () => {
  const said = (id: string, text: string): unknown => {
    const done = judgeModelMessage({
      id: `msg_${id.padEnd(22, '0')}`,
      role: 'user',
      blocks: [{ kind: 'text', id: `b-${id}`, visibility: { toHuman: true, toModel: true }, text }],
    })
    if (!('ok' in done)) throw new Error('fixture message')
    return done.ok
  }
  const conversation = (seed: number, length: number): unknown[] =>
    fc
      .sample(fc.string({ unit: 'binary', maxLength: 3000 }), { seed, numRuns: length })
      .map((text, at) => said(`s${seed}m${at}`, text))
  const over = (messages: readonly unknown[]): LlmModelRequest =>
    ({ ...REQUEST, messages }) as unknown as LlmModelRequest
  const encoded = (chunk: string): number => Buffer.byteLength(JSON.stringify(chunk), 'utf8')

  it('gives chunks that put together are the request text, each within the encoded size', () => {
    for (let seed = 1; seed <= 30; seed += 1)
      for (const bytes of [64, 1024, 65_536]) {
        const request = over(conversation(seed, 1 + (seed % 9)))
        const chunks = requestChunks(request, bytes)
        expect(chunks.join('')).toBe(JSON.stringify(request))
        for (const chunk of chunks) expect(encoded(chunk)).toBeLessThanOrEqual(bytes)
      }
  })

  // The packing the cut must give: the text before the messages, each message, the text after,
  // put in a chunk while the chunk holds them, each group then cut as any text is.
  function packed(request: LlmModelRequest, bytes: number): readonly string[] {
    const whole = JSON.stringify(request)
    const list = `[${request.messages.map(each => JSON.stringify(each)).join(',')}]`
    const at = whole.indexOf(`"messages":${list}`) + '"messages":'.length
    const parts = [
      whole.slice(0, at + 1),
      ...request.messages.map((each, index) => (index > 0 ? ',' : '') + JSON.stringify(each)),
      whole.slice(at + list.length - 1),
    ]
    const groups: string[] = []
    for (const part of parts) {
      const last = groups.at(-1)
      if (last !== undefined && encoded(last + part) <= bytes)
        groups[groups.length - 1] = last + part
      else groups.push(part)
    }
    return groups.flatMap(group => chunksOf(group, bytes))
  }

  it('packs whole messages into a chunk while it holds them, as the reference packs them', () => {
    for (let seed = 1; seed <= 30; seed += 1)
      for (const bytes of [64, 1024, 4096, 65_536]) {
        const log = conversation(seed, 1 + (seed % 12))
        for (const length of [1, log.length]) {
          const request = over(log.slice(0, length))
          expect(requestChunks(request, bytes)).toEqual(packed(request, bytes))
        }
      }
  })

  it('cuts a request with a long text before its messages as the reference does', () => {
    const request = { ...over(conversation(3, 6)), system: [{ text: 'x'.repeat(5000) }] }
    expect(requestChunks(request as never, 1024)).toEqual(packed(request as never, 1024))
  })

  it('cuts a run of messages again when its chunk size, its place or its members change', () => {
    const big = (id: string, at: number) => said(id, String.fromCharCode(97 + at).repeat(1500))
    const [x1, x2, x3, lead, other] = [said('x1', 'one'), said('x2', 'two'), said('x3', 'six')]
      .concat([big('lead', 1), big('other', 2)])
      .map(each => each as object)
    const withSystem = (messages: readonly unknown[]) =>
      ({ ...over(messages), system: [{ text: 'h'.repeat(5000) }] }) as never as LlmModelRequest
    const cases: readonly [readonly unknown[], number][] = [
      ...[600, 700, 800].flatMap((bytes): [readonly unknown[], number][] => [
        [[x1, x2, lead], bytes],
        [[x1, x3, lead], bytes],
        [[x1, x2, x3, lead], bytes],
      ]),
      [[lead, other, x1], 1024],
      [[lead, other, x1], 1280],
      [[other, lead, x1], 1280],
    ]
    for (const [messages, bytes] of cases) {
      const request = withSystem(messages)
      expect(requestChunks(request, bytes)).toEqual(packed(request, bytes))
    }
  })

  it('writes a message that was not judged anew, so a change in it shows', () => {
    const plain = { id: `msg_${'p'.padEnd(22, '0')}`, role: 'user', blocks: [] as unknown[] }
    const [judged, after] = [said('j', 'judged'), said('k', 'k'.repeat(1500))]
    const request = () => ({
      ...over([judged, plain, after]),
      system: [{ text: 'h'.repeat(5000) }],
    })
    requestChunks(request() as never, 1024)
    plain.blocks.push({
      kind: 'text',
      id: 'b',
      visibility: { toHuman: true, toModel: true },
      text: 'later',
    })
    expect(requestChunks(request() as never, 1024).join('')).toBe(JSON.stringify(request()))
  })

  it('cuts a request whose own text holds an empty string or the mark it splits at', () => {
    for (const text of ['', '\u0000omne-request-messages\u0000'])
      for (const bytes of [64, 1024]) {
        const request = {
          ...over(conversation(5, 4)),
          system: [{ text }],
        } as never as LlmModelRequest
        const chunks = requestChunks(request, bytes)
        expect(chunks.join('')).toBe(JSON.stringify(request))
        expect(chunks).toEqual(
          text === '' ? packed(request, bytes) : chunksOf(JSON.stringify(request), bytes),
        )
      }
  })

  it('cuts a request without messages as one text', () => {
    const request = { kind: 'decisions', question: 'q'.repeat(3000) } as never
    expect(requestChunks(request, 1024)).toEqual(chunksOf(JSON.stringify(request), 1024))
  })

  it('keeps the chunks of the earlier messages when a message is added', () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      const log = conversation(seed, 12)
      const before = new Set(requestChunks(over(log.slice(0, 11)), 1024))
      const after = requestChunks(over(log), 1024)
      expect(after.join('')).toBe(JSON.stringify(over(log)))
      const added = requestChunks(over(log.slice(11)), 1024).length
      expect(after.filter(chunk => !before.has(chunk)).length).toBeLessThanOrEqual(added + 1)
    }
  })

  it('digests only the chunks a longer history adds', () => {
    const log = conversation(7, 300)
    const work = (length: number): number => {
      let digests = 0
      const bodies = new RequestBodies({ bytes: 1024, graceMs: 0, clock: () => 0 }, text => {
        digests += 1
        return chunkDigest(text)
      })
      bodies.plan('t', { request: over(log.slice(0, length - 1)), digest: 'd' }, false)
      digests = 0
      const written = vi.spyOn(JSON, 'stringify')
      bodies.plan('t', { request: over(log.slice(0, length)), digest: 'd' }, false)
      const earlier = written.mock.calls.filter(([value]) =>
        log.slice(0, length - 1).includes(value),
      )
      written.mockRestore()
      expect(earlier).toHaveLength(0)
      return digests
    }
    expect(work(290)).toBeLessThanOrEqual(work(20) + 2)
    expect(work(290)).toBeLessThan(10)
  })
})

describe('the chunk size of the assembly', () => {
  it('must be positive and leave room in one read of a chunk and in one page of a call', () => {
    const sqlite = sqliteStorage()
    expect(() => process(sqlite, undefined, 0)).toThrow(/requestChunkBytes/)
    expect(() => process(sqlite, undefined, 4 * 1024 * 1024)).toThrow(
      'requestChunkBytes exceeds what one model.request read can carry',
    )
    expect(() => process(sqlite, undefined, 4 * 1024 * 1024 - 64 * 1024)).toThrow(
      'requestChunkBytes exceeds what one model.call read can carry',
    )
    expect(() => process(sqlite, undefined, 3 * 1024 * 1024 + 1)).toThrow(/model\.call/)
    expect(() => process(sqlite, undefined, 3 * 1024 * 1024)).not.toThrow()
  })
})

describe('the body of an admitted call', () => {
  it('writes a body of one chunk in the commit of the admission itself', async () => {
    const sqlite = sqliteStorage()
    const p = process(sqlite, undefined, 65536)
    expect(await p.commands.admit(p.admit('small', REQUEST))).toHaveProperty('ok')
    expect(p.sizes.map(size => size.intent)).toEqual(['write'])
    expect(chunkRows(sqlite, 'mcall_small')).toEqual([[0n, 1n]])
  })

  it('writes a body of several chunks before the call, and reads the same request back', async () => {
    const sqlite = sqliteStorage()
    const p = process(sqlite)
    const request = requestOf(5000)
    const input = p.admit('large', request)
    expect(await p.commands.admit(input)).toHaveProperty('ok')
    const rows = chunkRows(sqlite, 'mcall_large')
    expect(rows.length).toBeGreaterThan(1)
    expect(rows).toEqual(rows.map((_, seq) => [BigInt(seq), BigInt(rows.length)]))
    expect(p.sizes.map(size => size.intent)).toEqual([...rows.map(() => 'body-chunk'), 'write'])
    for (const size of p.sizes) expect(size.bytes).toBeLessThan(CHUNK_BYTES + 4096)
    expect(p.sizes.filter(size => size.intent === 'body-chunk').map(size => size.recall)).toEqual(
      rows.map(() => 'never'),
    )

    expect(await p.commands.loadRequest(input)).toEqual({ ok: request })
    const recovery = await p.commands.loadRecovery(input)
    if (!('ok' in recovery)) throw new Error('no recovery record')
    expect(recovery.ok.request).not.toHaveProperty('messages')
    expect(ofKind(recovery.ok.request, 'llm').witness).toEqual(
      messagesWitness(request.messages.map(message => message.id)),
    )
    const [head] = sqlite.rows(DOMAIN, 'SELECT request FROM md_call WHERE call = ?', [
      'mcall_large',
    ])
    expect(unpackText(head?.[0] as Uint8Array)).not.toContain('😀')
  })

  it('makes every commit after the admission the same size for a small and a large request', async () => {
    const later = async (length: number) => {
      const sqlite = sqliteStorage()
      const p = process(sqlite)
      const input = p.admit('sized', requestOf(length))
      expect(await p.commands.admit(input)).toHaveProperty('ok')
      const before = p.sizes.length
      const claimed = await p.commands.claim({
        ...input,
        operation: opId('claim'),
        instance: instanceId(),
        continuity: proof(input.call),
      })
      expect(claimed).toHaveProperty('ok')
      return p.sizes.slice(before).map(size => size.bytes)
    }
    const small = await later(10)
    expect(small).toHaveLength(1)
    expect(await later(200_000)).toEqual(small)
  })

  it('reads the state of the call in the same size for a small and a large request', async () => {
    const stateRead = async (length: number) => {
      const sqlite = sqliteStorage()
      const p = process(sqlite, undefined, CHUNK_BYTES, { callView: { callBytes: 0 } })
      const input = p.admit('sized', requestOf(length))
      expect(await p.commands.admit(input)).toHaveProperty('ok')
      p.reads.length = 0
      expect(await p.commands.loadRecovery(input)).toHaveProperty('ok')
      return p.reads
    }
    const small = await stateRead(10)
    expect(small.map(read => read.handler)).toEqual(['model.call'])
    expect(await stateRead(200_000)).toEqual(small)
  })

  it('reads the body one chunk at a time, each read within the chunk size', async () => {
    const sqlite = sqliteStorage()
    const p = process(sqlite)
    const input = p.admit('paged', requestOf(20_000))
    expect(await p.commands.admit(input)).toHaveProperty('ok')
    expect(await p.commands.loadRequest(input)).toEqual({ ok: input.request })
    p.reads.length = 0
    expect(await p.commands.loadRequest(input)).toEqual({ ok: input.request })
    const bodyReads = p.reads.filter(read => read.handler === 'model.request')
    expect(bodyReads).toHaveLength(chunkRows(sqlite, 'mcall_paged').length)
    for (const read of bodyReads) expect(read.bytes).toBeLessThan(CHUNK_BYTES + 4096)
  })

  it('hands the request it admitted to the send in the same process, with no body read', async () => {
    const sqlite = sqliteStorage()
    const p = process(sqlite)
    const input = p.admit('kept', requestOf(20_000))
    expect(await p.commands.admit(input)).toHaveProperty('ok')
    p.reads.length = 0
    expect(await p.commands.loadRequest(input)).toEqual({ ok: input.request })
    expect(p.reads.filter(read => read.handler === 'model.request')).toEqual([])
  })

  it('admits on the chunks its own list names, whatever another list says', async () => {
    const sqlite = sqliteStorage()
    let once = true
    const p = process(sqlite, (_request, intent) => {
      if (intent === 'write' && once) {
        once = false
        sqlite.seed(DOMAIN, 'UPDATE md_request SET digest = ?', ['f'.repeat(64)])
      }
      return null
    })
    const input = p.admit('other', requestOf(5000))
    expect(await p.commands.admit(input)).toHaveProperty('ok')
    expect(await readFresh(sqlite, input)).toEqual({ ok: input.request })
  })

  it('keeps no chunk of an admission with another input for a call that exists', async () => {
    const sqlite = sqliteStorage()
    const p = process(sqlite)
    const first = p.admit('same', requestOf(5000))
    expect(await p.commands.admit(first)).toHaveProperty('ok')
    const owned = sqlite.rows(DOMAIN, 'SELECT digest, seq FROM md_request ORDER BY seq', [])
    expect(await p.commands.admit(p.admit('same', requestOf(7000)))).toHaveProperty('failure')
    expect(sqlite.rows(DOMAIN, 'SELECT digest, seq FROM md_request ORDER BY seq', [])).toEqual(
      owned,
    )
    expect(await p.commands.loadRequest(first)).toEqual({ ok: first.request })
  })

  it('writes nothing when a call that released its material is admitted again', async () => {
    const sqlite = sqliteStorage()
    const p = process(sqlite)
    const input = p.admit('again', requestOf(5000))
    expect(await p.commands.admit(input)).toHaveProperty('ok')
    sqlite.seed(DOMAIN, 'UPDATE md_call SET request = NULL', [])
    sqlite.seed(DOMAIN, 'DELETE FROM md_request', [])
    p.sizes.length = 0
    expect(await p.commands.admit(input)).toHaveProperty('ok')
    expect(p.sizes).toEqual([])
    expect(chunkRows(sqlite, 'mcall_again')).toEqual([])
  })

  it('uploads again when a chunk it counted on is gone at the commit, and then admits', async () => {
    const sqlite = sqliteStorage()
    let once = true
    const p = process(sqlite, (_request, intent) => {
      if (intent === 'write' && once) {
        once = false
        sqlite.seed(DOMAIN, `DELETE FROM md_chunk WHERE chunk = (${CHUNK_OF_SEQ_0})`, [])
      }
      return null
    })
    const input = p.admit('gap', requestOf(5000))
    expect(await p.commands.admit(input)).toHaveProperty('ok')
    const rows = chunkRows(sqlite, 'mcall_gap')
    expect(rows).toEqual(rows.map((_, seq) => [BigInt(seq), BigInt(rows.length)]))
    expect(await readFresh(sqlite, input)).toEqual({ ok: input.request })
  })

  it('uploads again when a chunk an earlier admission stored is gone, and then admits', async () => {
    const sqlite = sqliteStorage()
    let armed = false
    const p = process(sqlite, (_request, intent) => {
      if (intent === 'write' && armed) {
        armed = false
        sqlite.seed(DOMAIN, `DELETE FROM md_chunk WHERE chunk = (${CHUNK_OF_SEQ_0})`, [])
      }
      return null
    })
    const first = requestOf(5000)
    expect(await p.commands.admit(p.admit('one', first))).toHaveProperty('ok')
    armed = true
    p.sizes.length = 0
    const input = p.admit('two', longer(first, 'x'.repeat(40)))
    expect(await p.commands.admit(input)).toHaveProperty('ok')
    expect(p.sizes.filter(size => size.intent === 'body-chunk').length).toBeGreaterThanOrEqual(
      chunksOfRequest(input.request).length,
    )
    expect(await readFresh(sqlite, input)).toEqual({ ok: input.request })
  })

  it('answers unavailable when a chunk commit is not confirmed, and the retry leaves one body', async () => {
    const sqlite = sqliteStorage()
    let lost = false
    const p = process(sqlite, (request, intent) => {
      if (intent !== 'body-chunk' || lost || request.commands[0]?.facts['seq'] !== 1) return null
      lost = true
      return unknownOf(request)
    })
    const input = p.admit('lost', requestOf(5000))
    expect(await p.commands.admit(input)).toMatchObject({
      failure: { kind: 'unavailable', dependency: 'model-records' },
    })
    expect(sqlite.rows(DOMAIN, 'SELECT call FROM md_call', [])).toEqual([])
    expect(await p.commands.admit(input)).toHaveProperty('ok')
    const rows = chunkRows(sqlite, 'mcall_lost')
    expect(rows).toEqual(rows.map((_, seq) => [BigInt(seq), BigInt(rows.length)]))
    expect(await p.commands.loadRequest(input)).toEqual({ ok: input.request })
  })

  it('deletes, at the first admission of a new process, the chunks that no call owns', async () => {
    const sqlite = sqliteStorage()
    const crashed = process(sqlite, (request, intent) =>
      intent === 'write' || intent === 'body-discard' ? unknownOf(request) : null,
    )
    await crashed.commands.admit(crashed.admit('orphan', requestOf(5000)))
    expect(chunkRows(sqlite, 'mcall_orphan').length).toBeGreaterThan(1)
    expect(sqlite.rows(DOMAIN, 'SELECT call FROM md_call', [])).toEqual([])

    const next = process(sqlite)
    const input = next.admit('next', requestOf(3000))
    expect(await next.commands.admit(input)).toHaveProperty('ok')
    expect(chunkRows(sqlite, 'mcall_orphan')).toEqual([])
    expect(chunkRows(sqlite, 'mcall_next').length).toBeGreaterThan(1)
    expect(await next.commands.loadRequest(input)).toEqual({ ok: input.request })
  })

  it('keeps the body through a later write to the call that still holds it', async () => {
    const sqlite = sqliteStorage()
    const p = process(sqlite)
    const input = p.admit('held', requestOf(5000))
    expect(await p.commands.admit(input)).toHaveProperty('ok')
    const claimed = await p.commands.claim({
      ...input,
      operation: opId('claim-held'),
      instance: instanceId(),
      continuity: proof(input.call),
    })
    expect(claimed).toHaveProperty('ok')
    expect(await readFresh(sqlite, input)).toEqual({ ok: input.request })
  })

  it('deletes, at the first admission of a new process, the lists no call owns, when that admission is one chunk', async () => {
    const sqlite = sqliteStorage()
    const crashed = process(sqlite, (request, intent) =>
      intent === 'write' || intent === 'body-discard' ? unknownOf(request) : null,
    )
    await crashed.commands.admit(crashed.admit('orphan', requestOf(5000)))
    expect(chunkRows(sqlite, 'mcall_orphan').length).toBeGreaterThan(1)
    const next = process(sqlite, undefined, 65536)
    expect(await next.commands.admit(next.admit('small', REQUEST))).toHaveProperty('ok')
    expect(next.sizes.map(size => size.intent)).toEqual(['write'])
    expect(chunkRows(sqlite, 'mcall_orphan')).toEqual([])
  })

  it('drops the list it uploaded when the commit of the admission is not confirmed', async () => {
    const sqlite = sqliteStorage()
    const p = process(sqlite, (request, intent) => (intent === 'write' ? unknownOf(request) : null))
    await p.commands.admit(p.admit('unconfirmed', requestOf(5000)))
    expect(p.sizes.map(size => size.intent)).toContain('body-discard')
    expect(chunkRows(sqlite, 'mcall_unconfirmed')).toEqual([])
  })

  it('keeps the chunks of a call that holds its material when a new process sweeps', async () => {
    const sqlite = sqliteStorage()
    const first = process(sqlite)
    const kept = first.admit('kept', requestOf(5000))
    expect(await first.commands.admit(kept)).toHaveProperty('ok')
    const next = process(sqlite)
    const other = next.admit('other', REQUEST)
    expect(await next.commands.admit(other)).toHaveProperty('ok')
    expect(await next.commands.loadRequest({ ...kept, principal: other.principal })).toEqual({
      ok: kept.request,
    })
  })
})

describe('the chunks two admissions share', () => {
  it('are stored once; the later admission writes only its new chunks', async () => {
    const sqlite = sqliteStorage()
    const p = process(sqlite)
    const first = p.admit('one', requestOf(5000))
    const second = p.admit('two', longer(first.request, 'x'.repeat(40)))
    expect(await p.commands.admit(first)).toHaveProperty('ok')
    p.sizes.length = 0
    expect(await p.commands.admit(second)).toHaveProperty('ok')
    const before = new Set(chunksOfRequest(first.request))
    const fresh = chunksOfRequest(second.request).filter(chunk => !before.has(chunk))
    expect(fresh.length).toBeLessThan(chunksOfRequest(second.request).length)
    expect(p.sizes.map(size => size.intent)).toEqual(
      fresh.length <= 1 ? ['write'] : [...fresh.map(() => 'body-chunk'), 'write'],
    )
    expect(storedChunkDigests(sqlite)).toEqual(new Set([...before, ...fresh]))
    expect(await readFresh(sqlite, first)).toEqual({ ok: first.request })
    expect(await readFresh(sqlite, second)).toEqual({ ok: second.request })
  })

  it('keeps a chunk no call lists through the grace, deletes it after, and keeps one listed again', async () => {
    const sqlite = sqliteStorage()
    let at = Date.parse('2026-10-19T00:00:00.000Z')
    const clock = { now: () => new Date(at).toISOString() }
    const p = process(sqlite, undefined, CHUNK_BYTES, { clock, requestChunkGraceMs: 60_000 })
    const released = p.admit('released', requestOf(5000))
    const listedAgain = p.admit('listed', requestOf(3000))
    expect(await p.commands.admit(released)).toHaveProperty('ok')
    expect(await p.commands.admit(listedAgain)).toHaveProperty('ok')
    for (const call of ['mcall_released', 'mcall_listed']) {
      sqlite.seed(DOMAIN, 'UPDATE md_call SET request = NULL WHERE call = ?', [call])
      sqlite.seed(DOMAIN, 'DELETE FROM md_request WHERE call = ?', [call])
    }
    const only = (request: LlmModelRequest, other: LlmModelRequest) => {
      const others = new Set(chunksOfRequest(other))
      return chunksOfRequest(request).filter(chunk => !others.has(chunk))
    }
    const goneLater = only(released.request, listedAgain.request)
    const keptLater = only(listedAgain.request, released.request)

    at += 1_000
    expect(await p.commands.admit(p.admit('marks', REQUEST))).toHaveProperty('ok')
    for (const chunk of [...goneLater, ...keptLater])
      expect(storedChunkDigests(sqlite)).toContain(chunk)

    at += 1_000
    const again = p.admit('again', listedAgain.request)
    expect(await p.commands.admit(again)).toHaveProperty('ok')

    at += 120_000
    expect(await p.commands.admit(p.admit('sweeps', REQUEST))).toHaveProperty('ok')
    const left = storedChunkDigests(sqlite)
    for (const chunk of goneLater) expect(left).not.toContain(chunk)
    for (const chunk of keptLater) expect(left).toContain(chunk)
    expect(await readFresh(sqlite, again)).toEqual({ ok: again.request })
  })

  it('counts the grace of a chunk listed again from the sweep after it is let go again', async () => {
    const sqlite = sqliteStorage()
    let at = Date.parse('2026-10-19T00:00:00.000Z')
    const clock = { now: () => new Date(at).toISOString() }
    const p = process(sqlite, undefined, CHUNK_BYTES, { clock, requestChunkGraceMs: 60_000 })
    const release = (call: string) => {
      sqlite.seed(DOMAIN, 'UPDATE md_call SET request = NULL WHERE call = ?', [call])
      sqlite.seed(DOMAIN, 'DELETE FROM md_request WHERE call = ?', [call])
    }
    const first = p.admit('first', requestOf(5000))
    expect(await p.commands.admit(first)).toHaveProperty('ok')
    release('mcall_first')
    at += 1_000
    expect(await p.commands.admit(p.admit('marks', REQUEST))).toHaveProperty('ok')
    at += 1_000
    expect(await p.commands.admit(p.admit('again', first.request))).toHaveProperty('ok')
    release('mcall_again')
    at += 50_000
    expect(await p.commands.admit(p.admit('marks-again', REQUEST))).toHaveProperty('ok')
    at += 20_000
    expect(await p.commands.admit(p.admit('sweeps', REQUEST))).toHaveProperty('ok')
    const left = storedChunkDigests(sqlite)
    for (const chunk of chunksOfRequest(first.request)) expect(left).toContain(chunk)
  })

  it('read back as admitted for every call that holds its request, in any order of admissions, releases and time', async () => {
    const step = fc.oneof(
      fc.record({ op: fc.constant('admit' as const), base: fc.nat(3), extra: fc.nat(300) }),
      fc.record({ op: fc.constant('release' as const), pick: fc.nat(20) }),
      fc.record({ op: fc.constant('wait' as const), ms: fc.integer({ min: 0, max: 120_000 }) }),
    )
    await fc.assert(
      fc.asyncProperty(fc.array(step, { maxLength: 10 }), async steps => {
        const sqlite = sqliteStorage()
        let at = Date.parse('2026-10-19T00:00:00.000Z')
        const clock = { now: () => new Date(at).toISOString() }
        const p = process(sqlite, undefined, CHUNK_BYTES, { clock, requestChunkGraceMs: 60_000 })
        const held: ReturnType<typeof p.admit>[] = []
        for (const [n, item] of steps.entries()) {
          if (item.op === 'wait') at += item.ms
          if (item.op === 'admit') {
            const input = p.admit(
              `c${String(n)}`,
              longer(requestOf(2000 + 1000 * item.base), 'y'.repeat(item.extra)),
            )
            expect(await p.commands.admit(input)).toHaveProperty('ok')
            held.push(input)
          }
          if (item.op === 'release' && held.length > 0) {
            const [gone] = held.splice(item.pick % held.length, 1)
            sqlite.seed(DOMAIN, 'UPDATE md_call SET request = NULL WHERE call = ?', [
              String(gone?.call),
            ])
            sqlite.seed(DOMAIN, 'DELETE FROM md_request WHERE call = ?', [String(gone?.call)])
          }
        }
        for (const input of held)
          expect(await readFresh(sqlite, input)).toEqual({ ok: input.request })
      }),
      { numRuns: 15 },
    )
  })
})
