import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { readJsonText, writeJsonText, type JsonLimits } from '@omne-harness/json-text'
import type { EmbeddingAsk, ModelBlock, RerankAsk } from '@omne-harness/model-contract'
import type { CallAccountReport } from '@omne-harness/model-contract/provider'
import type { RouteAccounting } from '../config.ts'
import { composeFamilies, familyRecords, recordProvider, type PiFamily } from '../family-table.ts'
import {
  isBindingOf,
  type PiEmbeddingBinding,
  type PiMaterializedMedia,
  type PiRerankBinding,
} from '../family.ts'
import { embeddingCodec, rerankCodec } from '../reading/codec.ts'

type Binding = PiEmbeddingBinding | PiRerankBinding
type Told = Readonly<{ block: ModelBlock; account: CallAccountReport }>
type Sample = Readonly<{
  body: string
  read(answer: string): Told | Readonly<{ problem: string }>
}>
/** Puts the body one model is asked with to its upstream, and gives back the body it answered. */
export type ReadingSend = (path: 'embeddings' | 'rerank', body: string) => Promise<string>

const LIMITS: JsonLimits = {
  maxBytes: 4_194_304,
  maxDepth: 32,
  maxItems: 65_536,
  maxMembers: 1024,
  maxStringLength: 4_194_304,
  maxNumberLength: 64,
}
const FILE = 'record.json'

/** A red square. */
const SQUARE_IN_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR42mO4IydHU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULAJI2YD30P/0LAAAAAElFTkSuQmCC'
const SQUARE = Buffer.from(SQUARE_IN_BASE64, 'base64')
const PICTURE: PiMaterializedMedia = (() => {
  const reference = {
    storage: 'local',
    key: 'square',
    mediaType: 'image/png',
    bytes: String(SQUARE.length),
    digest: `sha256:${createHash('sha256').update(SQUARE).digest('hex')}` as const,
  }
  return {
    reference,
    mime: 'image/png',
    bytes: SQUARE,
    measurement: { reference, bytes: reference.bytes, mediaType: 'image/png', kind: 'file' },
  }
})()
const said = (text: string) => ({ kind: 'text', text }) as const
const picture = { kind: 'media', ref: PICTURE.reference } as const

/** What every record is asked: two sentences, a picture beside them where it takes one so, as documents and in its shortest length. */
function embeddingAskOf(binding: PiEmbeddingBinding, textApart: boolean): EmbeddingAsk {
  const words = [
    [said('The night train was cancelled.')],
    [said('Chop the onions before the garlic.')],
  ] as const
  const dimensions = binding.dimensions.toSorted((a, b) => Number(a) - Number(b))[0]
  return {
    items: 'image' in binding.media && !textApart ? [...words, [picture]] : words,
    ...(binding.purposes.document === undefined ? {} : { purpose: 'document' as const }),
    ...(dimensions === undefined ? {} : { dimensions }),
  }
}

function rerankAskOf(binding: PiRerankBinding): RerankAsk {
  const words = [
    [said('Chop the onions before the garlic.')],
    [said('The night train to Vienna was cancelled at ten.')],
    [said('Le train de nuit a été annulé.')],
  ] as const
  return {
    query: [said('夜班火车取消了')],
    documents: 'image' in binding.media ? [...words, [picture]] : words,
    top: '2',
  }
}

const codecOf = ({ binding, textApart }: Bound) =>
  isBindingOf(binding, 'embedding')
    ? embeddingCodec(binding, embeddingAskOf(binding, textApart), {
        maxResultBytes: 1_048_576,
        json: LIMITS,
      })
    : rerankCodec(binding, rerankAskOf(binding), { json: LIMITS })

function sampleOf(bound: Bound, accounting: RouteAccounting): Sample {
  const codec = codecOf(bound)
  const encoded = codec.encode([PICTURE], [])
  if ('failure' in encoded) throw new Error(JSON.stringify(encoded.failure))
  return {
    body: writeJsonText(encoded.ok.body),
    read(answer) {
      const value = readJsonText(answer, LIMITS)
      if (value.kind !== 'ok') return { problem: 'the answer is not JSON' }
      const accepted = codec.createDecoder(accounting).accept({ kind: 'data', value: value.value })
      if ('failure' in accepted) return { problem: JSON.stringify(accepted.failure) }
      const block = accepted.ok.find(fact => fact.kind === 'block-seal')?.block
      const account = accepted.ok.find(fact => fact.kind === 'account')?.value
      return block === undefined || account === undefined
        ? { problem: 'no block or account' }
        : { block, account }
    },
  }
}

type ReadingFamily = PiFamily<Binding>
type Bound = Readonly<{ name: string; directory: string; binding: Binding; textApart: boolean }>
async function boundOf(families: readonly ReadingFamily[]): Promise<readonly Bound[]> {
  const contributions = composeFamilies(families)
  return Promise.all(
    families.flatMap(familyRecords).map(async ({ adoption, record }) => {
      const supplier = {
        adoption,
        provider: recordProvider(record),
        model: record.route.model,
        credential: { layer: 'official' },
      } as const
      const acquired = await contributions.acquire(supplier, new AbortController().signal)
      if (!('ok' in acquired)) throw new Error(JSON.stringify(acquired.failure))
      const binding = acquired.ok
      if (!isBindingOf(binding, 'embedding') && !isBindingOf(binding, 'rerank'))
        throw new Error(`${record.name} reads no items`)
      return {
        name: record.name,
        directory: join(encodeURIComponent(record.name), record.revision),
        binding,
        textApart: /"textApart":true/u.test(JSON.stringify(record)),
      }
    }),
  )
}

const pathOf = ({ endpoint }: Binding) =>
  endpoint.startsWith('embeddings') ? 'embeddings' : 'rerank'
const pretty = (value: unknown) => `${JSON.stringify(value, null, 1)}\n`

/** Asks every record that has no recording yet, and keeps what was asked, what came back and what was read of it. */
export async function captureReadingRecords(
  families: readonly ReadingFamily[],
  root: string,
  accounting: RouteAccounting,
  send: ReadingSend,
): Promise<readonly string[]> {
  const told: string[] = []
  for (const each of await boundOf(families)) {
    const { name, directory, binding } = each
    const kept = join(root, directory)
    if (await readFile(join(kept, FILE), 'utf8').catch(() => null)) continue
    const { body, read } = sampleOf(each, accounting)
    const answer = await send(pathOf(binding), body)
    const facts = read(answer)
    if ('problem' in facts) {
      told.push(`${name}: ${facts.problem}: ${answer.slice(0, 300)}`)
      continue
    }
    await mkdir(kept, { recursive: true })
    await writeFile(
      join(kept, FILE),
      pretty({ request: JSON.parse(body), answer: JSON.parse(answer), facts }),
    )
    told.push(`${name}: recorded`)
  }
  return told
}

/** What in the recordings of a member no longer holds: a record without one, one without a record, a request asked otherwise, an answer read otherwise. */
export async function readingRecordProblems(
  families: readonly ReadingFamily[],
  root: string,
  accounting: RouteAccounting,
): Promise<readonly string[]> {
  const bound = await boundOf(families)
  const problems: string[] = []
  for (const each of bound) {
    const { name, directory } = each
    const text = await readFile(join(root, directory, FILE), 'utf8').catch(() => null)
    if (text === null) {
      problems.push(`${name}: not recorded`)
      continue
    }
    const { request, answer, facts } = JSON.parse(text) as Record<string, unknown>
    const { body, read } = sampleOf(each, accounting)
    if (!isDeepStrictEqual(JSON.parse(body), request)) problems.push(`${name}: asked otherwise`)
    const now: unknown = JSON.parse(JSON.stringify(read(JSON.stringify(answer))))
    if (!isDeepStrictEqual(now, facts)) problems.push(`${name}: read otherwise`)
  }
  const known = new Set(bound.map(({ directory }) => directory))
  for (const name of await readdir(root))
    for (const revision of await readdir(join(root, name)))
      if (!known.has(join(name, revision))) problems.push(`${join(name, revision)}: of no record`)
  return problems
}
