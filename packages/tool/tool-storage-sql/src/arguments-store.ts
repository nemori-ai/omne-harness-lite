import { createHash, randomUUID } from 'node:crypto'
import type { ArgumentsRef, ArgumentsText } from './kept-text.ts'
import type { SqlToolStorageOptions } from './options.ts'
import { requestOf, type TenantDomain } from './tenant.ts'
import {
  ARGUMENTS_CHUNK_BYTES,
  argumentsAddressOf,
  type ArgumentsFact,
  type BodyAddress,
  type BodyFacts,
  type DomainAddress,
} from './worker/facts.ts'
import { BODY_READ_HANDLER, PROTOCOL } from './worker/schema.ts'
import { isObject } from './worker/support.ts'

export const ARGUMENTS_READ_CHUNKS = 16

type Staged =
  | Readonly<{ kind: 'staged'; facts: readonly ArgumentsFact[] }>
  | Readonly<{ kind: 'failed'; diagnostic: string }>

async function send(
  options: SqlToolStorageOptions,
  at: TenantDomain,
  facts: BodyFacts,
): Promise<string | null> {
  const answer = await options.storage.commit(requestOf(options, at, facts))
  return answer.kind === 'committed' ? null : `the arguments were not stored: ${answer.kind}`
}

async function stageOne(
  options: SqlToolStorageOptions,
  at: TenantDomain,
  address: BodyAddress,
  given: ArgumentsText,
): Promise<string | null> {
  const data = Buffer.from(given.text)
  const chunks = Math.ceil(data.length / ARGUMENTS_CHUNK_BYTES)
  for (let seq = 0; seq < chunks; seq += 1) {
    const piece = data.subarray(seq * ARGUMENTS_CHUNK_BYTES, (seq + 1) * ARGUMENTS_CHUNK_BYTES)
    const failed = await send(options, at, {
      ...address,
      intent: 'body-put',
      seq,
      data: piece.toString('base64'),
    })
    if (failed !== null) return failed
  }
  return send(options, at, {
    ...address,
    intent: 'body-seal',
    chunks,
    bytes: given.bytes,
    digest: given.digest,
  })
}

export async function stageArguments(
  options: SqlToolStorageOptions,
  at: TenantDomain,
  domain: DomainAddress,
  texts: readonly ArgumentsText[],
  attempt = 1,
): Promise<Staged> {
  const facts: ArgumentsFact[] = []
  for (const { key, digest, bytes, text, program } of texts) {
    // The call holds it from its final; the store answers when it does not, and the next attempt brings it.
    if (program === 'again' && attempt === 1) {
      facts.push({ key, digest, bytes })
      continue
    }
    if (bytes <= ARGUMENTS_CHUNK_BYTES) {
      facts.push({ key, digest, bytes, text })
      continue
    }
    const failed = await stageOne(options, at, argumentsAddressOf(domain, key), {
      key,
      digest,
      bytes,
      text,
    })
    if (failed !== null) return { kind: 'failed', diagnostic: failed }
    facts.push({ key, digest, bytes })
  }
  return { kind: 'staged', facts }
}

export async function discardArguments(
  options: SqlToolStorageOptions,
  at: TenantDomain,
  domain: DomainAddress,
  texts: readonly ArgumentsText[],
): Promise<void> {
  // Program data stays: another record of the call may name it, and the call goes with all its texts.
  for (const { key, bytes, program } of texts)
    if (bytes > ARGUMENTS_CHUNK_BYTES && program === undefined)
      await send(options, at, { ...argumentsAddressOf(domain, key), intent: 'body-delete' })
}

export async function readArguments(
  options: SqlToolStorageOptions,
  at: TenantDomain,
  address: BodyAddress,
  stored: ArgumentsRef,
): Promise<Readonly<{ text: string }> | Readonly<{ diagnostic: string }>> {
  const pieces: Buffer[] = []
  for (let total = 1; pieces.length < total;) {
    const answer = await options.storage.read({
      domain: at.domain,
      handler: BODY_READ_HANDLER,
      protocol: PROTOCOL,
      requestKey: randomUUID(),
      input: { ...address, first: pieces.length, count: ARGUMENTS_READ_CHUNKS },
    })
    if (answer.kind !== 'read')
      return { diagnostic: answer.kind === 'cancelled' ? 'cancelled' : answer.reason }
    const output = isObject(answer.output) ? answer.output : {}
    const manifest = output['manifest']
    const chunks = output['chunks']
    if (!isObject(manifest) || typeof manifest['chunks'] !== 'number' || !Array.isArray(chunks))
      return { diagnostic: 'the arguments of a request are not stored' }
    total = manifest['chunks']
    if (chunks.length === 0 && pieces.length < total)
      return { diagnostic: 'the arguments of a request miss a chunk' }
    for (const chunk of chunks) {
      if (!isObject(chunk) || chunk['seq'] !== pieces.length || typeof chunk['data'] !== 'string')
        return { diagnostic: 'the arguments of a request miss a chunk' }
      pieces.push(Buffer.from(chunk['data'], 'base64'))
    }
  }
  const data = Buffer.concat(pieces)
  return createHash('sha256').update(data).digest('hex') === stored.digest
    ? { text: data.toString('utf8') }
    : { diagnostic: 'the arguments of a request differ from their digest' }
}
