import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  ARGUMENTS_CHUNK_BYTES,
  ARGUMENTS_READ_CHUNKS,
  readArguments,
  stageArguments,
} from '../src/arguments-store.ts'
import { READ_OUTPUT_BYTES } from '../src/worker/schema.ts'
import { argumentsRefOf } from '../src/ledger-wire.ts'

const address = { tenant: 'tenant-a', call: 'call-1', body: '#arguments/call' }
const domain = { tenant: 'tenant-a', kind: 'call', name: 'call-1' } as const
const at = { domain: { transactionDomain: 'dom_0' }, tenant: 'tenant-a' } as never

function store(chunkBytes = 4) {
  const chunks = new Map<number, Buffer>()
  let manifest: { chunks: number; bytes: number; digest: string } | null = null
  const commits: { intent: string; bytes: number }[] = []
  const options = {
    combination: { combinationVersion: 'c1', manifestDigest: 'a'.repeat(64) },
    storage: {
      commit(request: { commands: readonly { facts: Record<string, unknown> }[] }) {
        const facts = request.commands[0]?.facts ?? {}
        commits.push({
          intent: String(facts['intent']),
          bytes: Buffer.byteLength(JSON.stringify(facts)),
        })
        if (facts['intent'] === 'body-put')
          chunks.set(Number(facts['seq']), Buffer.from(String(facts['data']), 'base64'))
        if (facts['intent'] === 'body-seal')
          manifest = {
            chunks: Number(facts['chunks']),
            bytes: Number(facts['bytes']),
            digest: String(facts['digest']),
          }
        return Promise.resolve({ kind: 'committed' })
      },
      read(request: { input: { first: number; count: number } }) {
        const { first, count } = request.input
        const found = [...chunks.entries()]
          .filter(([seq]) => seq >= first && seq < first + Math.min(count, chunkBytes))
          .sort(([left], [right]) => left - right)
          .map(([seq, data]) => ({ seq, data: data.toString('base64') }))
        return Promise.resolve({ kind: 'read', output: { manifest, held: true, chunks: found } })
      },
    },
  } as never
  return { options, chunks, commits, forget: () => (manifest = null) }
}

describe('the arguments of a request above one chunk', () => {
  const text = JSON.stringify({ report: '长报告 '.repeat(60_000) })
  const stored = argumentsRefOf(text)

  it('are written as chunks of at most the chunk bytes and sealed, and the ledger fact then carries no text', async () => {
    const s = store()
    const staged = await stageArguments(s.options, at, domain, [{ key: 'call', ...stored, text }])
    expect(staged).toEqual({ kind: 'staged', facts: [{ key: 'call', ...stored }] })
    const puts = s.commits.filter(commit => commit.intent === 'body-put')
    expect(puts).toHaveLength(Math.ceil(stored.bytes / ARGUMENTS_CHUNK_BYTES))
    for (const put of puts) expect(put.bytes).toBeLessThan((ARGUMENTS_CHUNK_BYTES * 4) / 3 + 512)
    expect(s.commits.at(-1)?.intent).toBe('body-seal')
    expect(await readArguments(s.options, at, address, stored)).toEqual({ text })
  })

  it('go with the ledger fact when one chunk holds them', async () => {
    const s = store()
    const small = argumentsRefOf('{}')
    expect(
      await stageArguments(s.options, at, domain, [{ key: 'call', ...small, text: '{}' }]),
    ).toEqual({ kind: 'staged', facts: [{ key: 'call', ...small, text: '{}' }] })
    expect(s.commits).toEqual([])
  })

  it('read as unavailable when a chunk is missing, changed, or the manifest is not there', async () => {
    const s = store()
    await stageArguments(s.options, at, domain, [{ key: 'call', ...stored, text }])
    const first = s.chunks.get(0)
    s.chunks.set(0, Buffer.from(first!.map(byte => byte ^ 1)))
    expect(await readArguments(s.options, at, address, stored)).toEqual({
      diagnostic: 'the arguments of a request differ from their digest',
    })
    s.chunks.set(0, first!)
    s.chunks.delete(1)
    expect(await readArguments(s.options, at, address, stored)).toHaveProperty('diagnostic')
    s.forget()
    expect(await readArguments(s.options, at, address, stored)).toEqual({
      diagnostic: 'the arguments of a request are not stored',
    })
  })

  it('are read in pages that one read can carry', () => {
    expect((ARGUMENTS_READ_CHUNKS * ARGUMENTS_CHUNK_BYTES * 4) / 3 + 65536).toBeLessThan(
      READ_OUTPUT_BYTES,
    )
  })

  it('name the digest of their UTF-8 bytes', () => {
    expect(argumentsRefOf('中')).toEqual({
      digest: createHash('sha256').update(Buffer.from('中', 'utf8')).digest('hex'),
      bytes: 3,
    })
  })
})
