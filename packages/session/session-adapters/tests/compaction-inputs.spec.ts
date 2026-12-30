import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { decodeActionId, decodeAgentExecutionId } from '@omne-harness/agent-contract'
import { sampleCompactionInput } from '@omne-harness/agent-contract/testing'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import { decodeModelCallId } from '@omne-harness/model-contract'
import {
  createSessionCompactionInputs,
  type CompactionInputBytes,
} from '../src/compaction-inputs.ts'

function ok<T>(answer: { ok: T } | { failure: unknown }): T {
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return answer.ok
}
const parsed = tenantCodec.parse(
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000000"}',
)
if (!parsed.ok) throw new Error('invalid tenant fixture')
const access = { principal: 'alice', tenant: parsed.value }
const execution = ok(decodeAgentExecutionId('execution'))
const preparation = ok(decodeActionId('preparation'))
const digest = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`
function fixture() {
  const blobs = new Map<string, string>()
  const roots = new Map<string, string>()
  const reads: (readonly string[] | null)[] = []
  const bytes: CompactionInputBytes<string> = {
    publish: async input => {
      for (const blob of input.blobs) {
        expect(digest(blob.payload)).toBe(blob.digest)
        blobs.set(blob.digest, blob.payload)
      }
      const record = `session/${input.execution}/${input.preparation}/${input.manifest}`
      roots.set(record, input.manifest)
      return succeed({ owner: 'test', record, revision: '1', digest: input.manifest })
    },
    open: async input => {
      reads.push(null)
      const root = roots.get(input.source.record)
      if (root === undefined) return fail({ kind: 'denied', action: 'read' })
      const manifest = blobs.get(root)
      if (manifest === undefined)
        return fail({ kind: 'unavailable', owner: 'bytes', diagnostic: 'missing' })
      return succeed({
        manifest,
        async bodies(digests) {
          reads.push([...digests])
          const found = new Map<string, string>()
          for (const digest of digests) {
            const text = blobs.get(digest)
            if (text === undefined) return fail({ kind: 'reclaimed' as const })
            found.set(digest, text)
          }
          return succeed(found)
        },
      })
    },
  }
  const { outputMessageId: _allocatedByHolder, ...value } = sampleCompactionInput()
  return { blobs, roots, reads, bytes, input: { ...access, execution, preparation, value } }
}

it('stores a reference manifest and unique message bodies, then reads through a fresh instance', async () => {
  const f = fixture()
  const ref = ok(await createSessionCompactionInputs(f.bytes).freeze(f.input))
  const manifest = f.blobs.get(f.roots.get(ref.source.record) ?? '')
  expect(manifest).toBeDefined()
  expect(manifest).not.toContain('Keep the unfinished work.')
  expect(f.blobs.size).toBe(3)
  const read = ok(await createSessionCompactionInputs(f.bytes).read({ ...access, reference: ref }))
  expect(read.history).toEqual(f.input.value.history)
  expect(read.frame).toEqual(f.input.value.frame)
  expect(read.target).toEqual(f.input.value.target)
  expect(digest(manifest ?? '')).toBe(ref.digest)
  // The manifest, then every body at once: a longer history takes no more reads.
  expect(f.reads).toEqual([null, [expect.any(String), expect.any(String)]])
  // A message shown to the model as the log holds it is kept, judged and handed on once.
  expect(read.history.entries[0]?.represented[0]).toBe(read.history.entries[0]?.message)
  const same = ok(await createSessionCompactionInputs(f.bytes).freeze(f.input))
  expect(same).toEqual(ref)
  expect(f.blobs.size).toBe(3)
})

it('refuses missing or changed content without reconstructing it from current history', async () => {
  const f = fixture()
  const store = createSessionCompactionInputs(f.bytes)
  const ref = ok(await store.freeze(f.input))
  const body = [...f.blobs.keys()].find(key => key !== f.roots.get(ref.source.record))
  if (body === undefined) throw new Error('no body')
  f.blobs.set(body, '{}')
  expect(await store.read({ ...access, reference: ref })).toHaveProperty('failure.kind', 'invalid')
  f.blobs.delete(body)
  expect(await store.read({ ...access, reference: ref })).toHaveProperty(
    'failure.kind',
    'reclaimed',
  )
})

it('hands what one read built to the next read alone, which is asked for its standing all the same', async () => {
  const f = fixture()
  const store = createSessionCompactionInputs(f.bytes)
  const reference = ok(await store.freeze(f.input))
  const first = ok(await store.read({ ...access, reference }))
  expect(ok(await store.read({ ...access, reference }))).toBe(first)
  const bodies = [expect.any(String), expect.any(String)]
  expect(f.reads).toEqual([null, bodies, null])
  expect(ok(await store.read({ ...access, reference }))).toEqual(first)
  expect(f.reads).toEqual([null, bodies, null, null, bodies])
  f.roots.clear()
  expect(await store.read({ ...access, reference })).toHaveProperty('failure.kind', 'denied')
})

it('keeps what it built for each task when the reads of several compactions cross', async () => {
  const f = fixture()
  const store = createSessionCompactionInputs(f.bytes)
  const references = []
  for (const name of ['one', 'two', 'three'])
    references.push(ok(await store.freeze({ ...f.input, preparation: ok(decodeActionId(name)) })))
  const built = []
  for (const reference of references) built.push(ok(await store.read({ ...access, reference })))
  const before = f.reads.length
  for (const [at, reference] of references.entries())
    expect(ok(await store.read({ ...access, reference }))).toBe(built[at])
  expect(f.reads.slice(before)).toEqual([null, null, null])
})

it('keeps what it built for a few tasks only, and builds the earliest again', async () => {
  const f = fixture()
  const store = createSessionCompactionInputs(f.bytes)
  const references = []
  for (const name of ['one', 'two', 'three', 'four', 'five'])
    references.push(ok(await store.freeze({ ...f.input, preparation: ok(decodeActionId(name)) })))
  for (const reference of references) ok(await store.read({ ...access, reference }))
  const before = f.reads.length
  for (const reference of references.toReversed()) ok(await store.read({ ...access, reference }))
  expect(f.reads.slice(before).filter(asked => asked !== null)).toHaveLength(1)
  expect(f.reads.at(-1)).not.toBeNull()
})

it('refuses a manifest that is not the one the reference names', async () => {
  const f = fixture()
  const store = createSessionCompactionInputs(f.bytes)
  const ref = ok(await store.freeze(f.input))
  const other = { ...ref, digest: `sha256:${'0'.repeat(64)}` }
  expect(await store.read({ ...access, reference: other })).toHaveProperty(
    'failure.kind',
    'invalid',
  )
})

it('keeps a message shown otherwise than the log holds it beside the original', async () => {
  const f = fixture()
  const entry = f.input.value.history.entries[0]!
  const shown = { ...entry.message, blocks: entry.message.blocks.slice(0, 1) }
  const cut = { ...shown, blocks: shown.blocks.map(block => ({ ...block, id: 'cut' })) }
  const history = {
    ...f.input.value.history,
    entries: [{ ...entry, represented: [cut] as unknown as typeof entry.represented }],
  }
  const store = createSessionCompactionInputs(f.bytes)
  const ref = ok(await store.freeze({ ...f.input, value: { ...f.input.value, history } }))
  const read = ok(await store.read({ ...access, reference: ref }))
  expect(read.history).toEqual(history)
})

it('gives way to the other work of the process while it goes through a long history', async () => {
  const f = fixture()
  const entry = f.input.value.history.entries[0]!
  const entries = Array.from({ length: 3000 }, (_, at) => {
    const block = { ...entry.message.blocks[0]!, text: `${String(at)} ${'words '.repeat(600)}` }
    const message = { ...entry.message, blocks: [block] } as unknown as typeof entry.message
    return { ...entry, sequence: String(at + 1), message, represented: [message] }
  }) as unknown as typeof f.input.value.history.entries
  const history = { ...f.input.value.history, entries }
  let turns = 0
  const beat = setInterval(() => (turns += 1), 0)
  // Each look at the clock finds a millisecond gone: how fast this machine is does not decide how often it gives way.
  let clock = 0
  vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1))
  const store = createSessionCompactionInputs(f.bytes)
  const ref = ok(await store.freeze({ ...f.input, value: { ...f.input.value, history } }))
  const frozen = turns
  expect(frozen).toBeGreaterThan(0)
  ok(await store.read({ ...access, reference: ref }))
  clearInterval(beat)
  vi.restoreAllMocks()
  expect(turns).toBeGreaterThan(frozen)
})

it('preserves the model-call source needed to measure retained history after a restart', async () => {
  const f = fixture()
  const sourceCall = ok(decodeModelCallId('mcall_source'))
  const value = {
    ...f.input.value,
    history: {
      ...f.input.value.history,
      entries: f.input.value.history.entries.map(entry => ({ ...entry, sourceCall })),
    },
  }
  const ref = ok(await createSessionCompactionInputs(f.bytes).freeze({ ...f.input, value }))
  const read = ok(await createSessionCompactionInputs(f.bytes).read({ ...access, reference: ref }))
  expect(read.history.entries.map(entry => entry.sourceCall)).toEqual([sourceCall])
})

it('keeps the call the main loop continues, and how its prefix changed, across a restart', async () => {
  const f = fixture()
  const continues = { call: ok(decodeModelCallId('mcall_main')), change: 'tool-set' as const }
  const ref = ok(
    await createSessionCompactionInputs(f.bytes).freeze({
      ...f.input,
      value: { ...f.input.value, continues },
    }),
  )
  const read = ok(await createSessionCompactionInputs(f.bytes).read({ ...access, reference: ref }))
  expect(read.continues).toEqual(continues)
  const none = ok(await createSessionCompactionInputs(f.bytes).freeze(f.input))
  const plain = ok(
    await createSessionCompactionInputs(f.bytes).read({ ...access, reference: none }),
  )
  expect(plain).not.toHaveProperty('continues')
})
