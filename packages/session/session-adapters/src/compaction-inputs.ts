import { createHash } from 'node:crypto'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { z } from 'zod'
import type {
  Access,
  ActionId,
  AgentExecutionId,
  CompactionInput,
  CompactionInputStore,
  DurableEvidence,
  Failure,
  Reply,
  VisibleHistoryEntry,
} from '@omne-harness/agent-contract'
import {
  compactionHeadValue,
  decodeCompactionEntry,
  decodeCompactionHead,
} from '@omne-harness/agent-contract'
import { judgeMessage, parseMessageId, type Message } from '@omne-harness/message'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import { canonical } from './testing/canonical.ts'

type CompactionInputBlob = Readonly<{
  digest: string
  payload: string
  history?: Readonly<{ entry: string; epoch: string }>
}>
export interface CompactionInputBytes<P> {
  publish(
    input: Access<P> &
      Readonly<{
        execution: AgentExecutionId
        preparation: ActionId
        manifest: string
        blobs: readonly CompactionInputBlob[]
      }>,
  ): Reply<DurableEvidence>
  open(input: Access<P> & Readonly<{ source: DurableEvidence }>): Reply<
    Readonly<{
      manifest: string
      /** The bodies of these digests, each checked against its own; one that is gone answers `reclaimed`. */
      bodies(digests: readonly string[]): Reply<ReadonlyMap<string, string>>
    }>
  >
}

const hash = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`
const schema = Object.freeze({
  owner: '@omne-harness/session-adapters',
  name: 'compaction-input',
  revision: '2',
  digest: hash('compaction-input/2'),
})
const invalid = (field: string, reason: string): Failure => ({ kind: 'invalid', field, reason })
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/)
/** The manifest names the frame and every message by digest; what is left of the input it holds as it is. */
const manifestSchema = z
  .object({
    frame: digest,
    entries: z.array(z.object({ message: digest, represented: z.array(digest) }).passthrough()),
    head: z.object({}).passthrough(),
  })
  .strict()

const STRETCH_MS = 20

function stretches(): () => Promise<void> {
  const now = () =>
    /* wall-clock: operation-timing -- how long a stretch has run decides when it gives way; it never reaches a result */ performance.now()
  let since = now()
  return async () => {
    if (now() - since < STRETCH_MS) return
    await nextTurn()
    since = now()
  }
}

function same(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null)
    return false
  if (Array.isArray(left) !== Array.isArray(right)) return false
  const keys = Object.keys(left)
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      key =>
        Object.hasOwn(right, key) &&
        same((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]),
    )
  )
}

type Frozen = Omit<CompactionInput, 'outputMessageId'>

async function manifestOf(value: CompactionInput) {
  const head = compactionHeadValue({ ...value, frame: { system: [], tools: [] } })
  if ('failure' in head) return fail(invalid('input', head.failure.field))
  const pause = stretches()
  const blobs = new Map<string, CompactionInputBlob>()
  const retain = (body: unknown, history?: CompactionInputBlob['history']) => {
    const payload = canonical(body)
    const digest = hash(payload)
    if (blobs.get(digest)?.history === undefined)
      blobs.set(digest, { digest, payload, ...(history === undefined ? {} : { history }) })
    return digest
  }
  const { epoch } = value.history
  const entries: unknown[] = []
  for (const { message, represented, ...entry } of value.history.entries) {
    const named = retain(message, { entry: entry.ref, epoch })
    entries.push({
      ...entry,
      message: named,
      represented: represented.map(shown => (same(shown, message) ? named : retain(shown))),
    })
    await pause()
  }
  const manifest = retain({ frame: retain(value.frame), entries, head: head.ok })
  return succeed({ manifest, blobs: [...blobs.values()] })
}

/** How many tasks may stand between their two reads before the earliest is read again. */
const HANDED = 4

export function createSessionCompactionInputs<P>(
  bytes: CompactionInputBytes<P>,
): CompactionInputStore<P> {
  // A task is read twice, by the provider that works on it and by the agent that judges its result: the second read
  // takes what the first one built, and is asked for its standing all the same.
  const handed = new Map<string, CompactionInput>()
  return {
    async freeze(input) {
      const tenant = tenantCodec.encode(input.tenant)
      if (!tenant.ok) return fail({ kind: 'denied', action: 'freeze-compaction-input' })
      const value: Frozen = input.value
      const allocated = createHash('sha256')
        .update(canonical([tenant.value, input.execution, input.preparation, value.history.source]))
        .digest('base64url')
        .slice(0, 22)
      const id = parseMessageId(`msg_${allocated}`)
      if (!id.ok) return fail(invalid('outputMessageId', 'allocation failed'))
      const made = await manifestOf({ ...value, outputMessageId: id.value })
      if ('failure' in made) return made
      const published = await bytes.publish({ ...input, ...made.ok })
      return 'failure' in published
        ? published
        : succeed({ source: published.ok, schema, digest: made.ok.manifest })
    },
    async read({ reference, ...input }) {
      if (canonical(reference.schema) !== canonical(schema))
        return fail(invalid('schema', 'unknown frozen input schema'))
      const opened = await bytes.open({ ...input, source: reference.source })
      if ('failure' in opened) return opened
      if (hash(opened.ok.manifest) !== reference.digest)
        return fail(invalid('input', 'frozen input digest mismatch'))
      const built = handed.get(reference.digest)
      if (built !== undefined) {
        handed.delete(reference.digest)
        return succeed(built)
      }
      const manifest = manifestSchema.safeParse(parsed(opened.ok.manifest))
      if (!manifest.success) return fail(invalid('manifest', 'invalid reference manifest'))
      const { frame, entries, head } = manifest.data
      const named = entries.flatMap(entry => [entry.message, ...entry.represented])
      const bodies = await opened.ok.bodies([...new Set([frame, ...named])])
      if ('failure' in bodies) return bodies
      const read = await inputOf(head, frame, entries, bodies.ok)
      if ('failure' in read) return read
      const [oldest] = handed.keys()
      if (handed.size >= HANDED && oldest !== undefined) handed.delete(oldest)
      handed.set(reference.digest, read.ok)
      return read
    },
  }
}

function parsed(text: string | undefined): unknown {
  try {
    return text === undefined ? undefined : (JSON.parse(text) as unknown)
  } catch {
    return undefined
  }
}

type EntryManifest = z.infer<typeof manifestSchema>['entries'][number]

async function inputOf(
  head: unknown,
  frame: string,
  entries: readonly EntryManifest[],
  bodies: ReadonlyMap<string, string>,
): Reply<CompactionInput> {
  const read = decodeCompactionHead({ ...(head as object), frame: parsed(bodies.get(frame)) })
  if ('failure' in read) return fail(invalid('input', read.failure.field))
  const pause = stretches()
  const messages = new Map<string, Message>()
  const messageOf = (digest: string): Message | null => {
    const known = messages.get(digest)
    if (known !== undefined) return known
    const judged = judgeMessage(parsed(bodies.get(digest)))
    if ('rejected' in judged) return null
    messages.set(digest, judged.ok)
    return judged.ok
  }
  const history: VisibleHistoryEntry[] = []
  for (const { message, represented, ...said } of entries) {
    const own = messageOf(message)
    const shown = represented.map(messageOf)
    if (own === null || shown.some(each => each === null))
      return fail(invalid('input', 'a message of the frozen input does not decode'))
    const entry = decodeCompactionEntry(said, own, shown as readonly Message[])
    if ('failure' in entry) return fail(invalid('input', entry.failure.field))
    history.push(entry.ok)
    await pause()
  }
  return succeed({ ...read.ok, history: { ...read.ok.history, entries: history } })
}
