import { randomUUID } from 'node:crypto'
import type { CommitResultV2, JsonValue } from '@omne-harness/sql-contract'
import type {
  ToolBodyChunk,
  ToolBodyDeleteAnswer,
  ToolBodyManifest,
  ToolBodyPermit,
  ToolBodyPermitKey,
  ToolBodyPutAnswer,
  ToolBodyRange,
  ToolBodyOpenReadAnswer,
  ToolBodyReadAnswer,
  ToolBodyRef,
  ToolBodySealAnswer,
  ToolBodyStore,
  ToolInstantClock,
} from '@omne-harness/tool-contract/provider'
import { verifyBodyPermit } from '@omne-harness/tool-contract/provider'
import { notWritten, unavailable, type NotWritten } from './ledger-wire.ts'
import type { SqlToolStorageOptions } from './options.ts'
import { requestOf, resolveTenant, type Resolution } from './tenant.ts'
import type { BodyAddress, BodyFacts, StopBasis } from './worker/facts.ts'
import { BODY_READ_CHUNKS, BODY_READ_HANDLER, PROTOCOL } from './worker/schema.ts'
import { isObject } from './worker/support.ts'

export type SqlToolBodyStoreOptions = SqlToolStorageOptions &
  Readonly<{
    permitKey: ToolBodyPermitKey
    clock: ToolInstantClock
  }>

export type SqlToolBodyStore = ToolBodyStore & Readonly<{ durability: 'durable' }>

function stopOf(basis: JsonValue): StopBasis | null {
  if (!isObject(basis)) return null
  if (basis['reason'] === 'body-conflict') return { reason: 'body-conflict' }
  if (basis['reason'] === 'body-not-ready' && typeof basis['diagnostic'] === 'string')
    return { reason: 'body-not-ready', diagnostic: basis['diagnostic'] }
  return null
}

type Outcome =
  | Readonly<{ kind: 'landed' }>
  | Readonly<{ kind: 'stopped'; basis: StopBasis }>
  | NotWritten

function outcomeOf(result: CommitResultV2, what: string): Outcome {
  const reply =
    result.kind === 'rolled_back' ? result.responses[result.responses.length - 1]?.reply : undefined
  const basis = reply?.kind === 'conflict' ? stopOf(reply.basis) : null
  if (basis !== null) return { kind: 'stopped', basis }
  return notWritten(result, what) ?? { kind: 'landed' }
}

const strayStop = (what: string, basis: StopBasis): NotWritten => ({
  kind: 'rejected',
  reason: `${what} stopped: ${basis.reason}`,
})

function manifestRowOf(value: JsonValue | undefined): ToolBodyManifest | null {
  if (!isObject(value)) return null
  const { chunks, bytes, digest } = value
  return typeof chunks === 'number' && typeof bytes === 'number' && typeof digest === 'string'
    ? { chunks, bytes, digest }
    : null
}

function chunkRowsOf(value: JsonValue | undefined): ToolBodyChunk[] | null {
  if (!Array.isArray(value)) return null
  const chunks: ToolBodyChunk[] = []
  for (const row of value) {
    if (!isObject(row) || typeof row['seq'] !== 'number' || typeof row['data'] !== 'string')
      return null
    chunks.push({ seq: row['seq'], bytes: new Uint8Array(Buffer.from(row['data'], 'base64')) })
  }
  return chunks
}

function addressOf(
  resolved: Extract<Resolution, { kind: 'ready' }>,
  body: ToolBodyRef,
): BodyAddress {
  return { tenant: resolved.at.tenant, call: body.call, body: body.body }
}

export function createSqlToolBodyStore(options: SqlToolBodyStoreOptions): SqlToolBodyStore {
  const permitFault = (permit: ToolBodyPermit) => {
    const verdict = verifyBodyPermit(options.permitKey, permit, options.clock.now())
    if (verdict === 'invalid-signature') return { kind: 'permit-invalid' } as const
    return verdict === 'expired' ? ({ kind: 'permit-expired' } as const) : null
  }

  const send = async (
    body: ToolBodyRef,
    facts: (address: BodyAddress) => BodyFacts,
    what: string,
  ) => {
    const resolved = await resolveTenant(options, body.tenant)
    if (resolved.kind !== 'ready') return unavailable(resolved.diagnostic)
    const answer = await options.storage.commit(
      requestOf(options, resolved.at, facts(addressOf(resolved, body))),
    )
    return outcomeOf(answer, what)
  }

  const put = async (
    permit: ToolBodyPermit,
    seq: number,
    bytes: Uint8Array,
  ): Promise<ToolBodyPutAnswer> => {
    const fault = permitFault(permit)
    if (fault !== null) return fault
    const outcome = await send(
      permit.claims,
      address => ({
        ...address,
        intent: 'body-put',
        seq,
        data: Buffer.from(bytes).toString('base64'),
      }),
      'body put',
    )
    if (outcome.kind === 'landed') return { kind: 'kept' }
    if (outcome.kind !== 'stopped') return outcome
    return outcome.basis.reason === 'body-conflict'
      ? { kind: 'conflict' }
      : strayStop('body put', outcome.basis)
  }

  const seal = async (
    permit: ToolBodyPermit,
    manifest: ToolBodyManifest,
  ): Promise<ToolBodySealAnswer> => {
    const fault = permitFault(permit)
    if (fault !== null) return fault
    const outcome = await send(
      permit.claims,
      address => ({ ...address, intent: 'body-seal', ...manifest }),
      'body seal',
    )
    if (outcome.kind === 'landed') return { kind: 'sealed' }
    if (outcome.kind !== 'stopped') return outcome
    switch (outcome.basis.reason) {
      case 'body-conflict':
        return { kind: 'conflict' }
      case 'body-not-ready':
        return { kind: 'not-ready', diagnostic: outcome.basis.diagnostic }
      default:
        return strayStop('body seal', outcome.basis)
    }
  }

  const readOnce = async (
    resolved: Extract<Resolution, { kind: 'ready' }>,
    body: ToolBodyRef,
    range: ToolBodyRange,
  ): Promise<ToolBodyReadAnswer> => {
    const answer = await options.storage.read({
      domain: resolved.at.domain,
      handler: BODY_READ_HANDLER,
      protocol: PROTOCOL,
      requestKey: randomUUID(),
      input: { ...addressOf(resolved, body), ...range },
    })
    if (answer.kind !== 'read')
      return unavailable(`body read: ${answer.kind === 'cancelled' ? 'cancelled' : answer.reason}`)
    const output = isObject(answer.output) ? answer.output : null
    if (output === null) return unavailable('body read: invalid stored body')
    if (output['manifest'] === null) return { kind: 'absent' }
    const manifest = manifestRowOf(output['manifest'])
    const chunks = chunkRowsOf(output['chunks'])
    return manifest === null || chunks === null
      ? unavailable('body read: invalid stored body')
      : { kind: 'found', manifest, chunks }
  }

  const read = async (body: ToolBodyRef, range: ToolBodyRange): Promise<ToolBodyReadAnswer> => {
    const resolved = await resolveTenant(options, body.tenant)
    if (resolved.kind !== 'ready') return unavailable(resolved.diagnostic)
    let manifest: ToolBodyManifest | null = null
    const chunks: ToolBodyChunk[] = []
    for (let first = range.first; first < range.first + range.count; first += BODY_READ_CHUNKS) {
      const count = Math.min(BODY_READ_CHUNKS, range.first + range.count - first)
      const part = await readOnce(resolved, body, { first, count })
      if (part.kind !== 'found') return part
      manifest = part.manifest
      chunks.push(...part.chunks)
      if (first + count >= manifest.chunks) break
    }
    return manifest === null
      ? readOnce(resolved, body, { first: range.first, count: 0 })
      : { kind: 'found', manifest, chunks }
  }

  const readOpen = (body: ToolBodyRef, range: ToolBodyRange) => readOpenBody(options, body, range)

  const remove = async (body: ToolBodyRef): Promise<ToolBodyDeleteAnswer> => {
    const outcome = await send(
      body,
      address => ({ ...address, intent: 'body-delete' }),
      'body delete',
    )
    if (outcome.kind === 'landed') return { kind: 'deleted' }
    return outcome.kind === 'stopped' ? strayStop('body delete', outcome.basis) : outcome
  }

  return { durability: 'durable', put, seal, read, readOpen, delete: remove }
}

// The chunks kept so far of a body sealed or not, from the first asked up to the first gap.
async function readOpenBody(
  options: SqlToolBodyStoreOptions,
  body: ToolBodyRef,
  range: ToolBodyRange,
): Promise<ToolBodyOpenReadAnswer> {
  const resolved = await resolveTenant(options, body.tenant)
  if (resolved.kind !== 'ready') return unavailable(resolved.diagnostic)
  const chunks: ToolBodyChunk[] = []
  for (let first = range.first; first < range.first + range.count; first += BODY_READ_CHUNKS) {
    const count = Math.min(BODY_READ_CHUNKS, range.first + range.count - first)
    const answer = await options.storage.read({
      domain: resolved.at.domain,
      handler: BODY_READ_HANDLER,
      protocol: PROTOCOL,
      requestKey: randomUUID(),
      input: { ...addressOf(resolved, body), first, count },
    })
    if (answer.kind !== 'read')
      return unavailable(`body read: ${answer.kind === 'cancelled' ? 'cancelled' : answer.reason}`)
    const output = isObject(answer.output) ? answer.output : null
    const part = output === null ? null : chunkRowsOf(output['chunks'])
    if (output === null || part === null || typeof output['held'] !== 'boolean')
      return unavailable('body read: invalid stored body')
    if (!output['held']) return { kind: 'absent' }
    for (const chunk of part) {
      if (chunk.seq !== range.first + chunks.length) return { kind: 'found', chunks }
      chunks.push(chunk)
    }
    if (part.length < count) break
  }
  return { kind: 'found', chunks }
}
