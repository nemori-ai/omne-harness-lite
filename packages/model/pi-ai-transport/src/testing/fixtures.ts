import type { RouteAccounting } from '../config.ts'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { readJsonText, writeJsonText, type JsonLimits } from '@omne-harness/json-text'
import { type Adoption, type LlmModelRequest, type Supplier } from '@omne-harness/model-contract'
import { judgeFixedModelRequest, type SentFact } from '@omne-harness/model-contract/provider'
import { sorted } from '../chat-completions/json.ts'
import { decodeBody, type Progress } from '../fact-stream.ts'
import { composeFamilies, familyRecords, recordProvider, type PiFamily } from '../family-table.ts'
import {
  chatBindingsOf,
  type PiChatBinding,
  type PiFamilyContributions,
  type PiMaterializedMedia,
} from '../family.ts'
import { terminationOf } from '../termination.ts'
import { frameLimitsOf, replyBudgetOf, type ReplyBudget } from '../reply-budget.ts'

export const GATEWAY_END_MARKER = '[DONE]'

/** How the gateway the recordings were made through accounts: it names who served, and looks a cost up afterwards. */
export const OPENROUTER_ACCOUNTING: RouteAccounting = Object.freeze({
  place: 'openrouter',
  costUnit: 'openrouter-credit',
  generation: Object.freeze({ requestHeader: 'x-generation-id', path: '/api/v1/generation' }),
})

// Which interface of the gateway ends its stream with a marker; a recording made elsewhere simply has none.
const GATEWAY_END_MARKERS: Readonly<Record<PiChatBinding['endpoint'], string | null>> = {
  'chat-completions': GATEWAY_END_MARKER,
  messages: null,
  responses: GATEWAY_END_MARKER,
}
function endMarkerOf(endpoint: PiChatBinding['endpoint']): string | null {
  return GATEWAY_END_MARKERS[endpoint]
}

export const FIXTURE_FILES = ['request.json', 'stream.sse', 'facts.json'] as const

export type FixtureReport = Readonly<{ problems: readonly string[] }>

/** The binding a recording's route acquires from the composed families, or why it does not. */
export async function acquireRecorded(
  contributions: PiFamilyContributions,
  { adoption, record }: ReturnType<typeof familyRecords>[number],
): Promise<Readonly<{ ok: PiChatBinding }> | Readonly<{ failed: string }>> {
  const supplier: Supplier = {
    adoption,
    provider: recordProvider(record),
    model: record.route.model,
    credential: { layer: 'official' },
  }
  const acquired = await chatBindingsOf(contributions).acquire(
    supplier,
    new AbortController().signal,
  )
  return 'ok' in acquired
    ? { ok: acquired.ok }
    : { failed: `acquire failed: ${JSON.stringify(acquired.failure)}` }
}

export function fixtureDirectory(record: Readonly<{ name: string; revision: string }>): string {
  return join(encodeURIComponent(record.name), encodeURIComponent(record.revision))
}

/** The media a fixture's request refers to, as its capture read them; none by default. */
export type FixtureMedia = (request: LlmModelRequest) => readonly PiMaterializedMedia[]

/** Checks each record of the family against its fixture directory, whatever engine it binds. */
export async function checkRecordFixtures(
  family: PiFamily,
  root: string,
  media: FixtureMedia = () => [],
): Promise<FixtureReport> {
  const records = familyRecords(family)
  const contributions = composeFamilies([family])
  const problems: string[] = []
  for (const { adoption, record } of records) {
    const label = `${record.name}/${record.revision}`
    const directory = join(root, fixtureDirectory(record))
    const files = await readFixtureFiles(directory)
    if ('missing' in files) {
      problems.push(...files.missing.map(file => `${label}: missing ${file}`))
      continue
    }
    const acquired = await acquireRecorded(contributions, { adoption, record })
    if (!('ok' in acquired)) {
      problems.push(`${label}: ${acquired.failed}`)
      continue
    }
    try {
      const encoded = checkEncode(label, acquired.ok, files.request, media)
      problems.push(...encoded.problems)
      if (encoded.request !== null)
        problems.push(
          ...(await checkDecode(label, acquired.ok, encoded.request, files.stream, files.facts)),
        )
    } finally {
      await acquired.ok.release()
    }
  }
  problems.push(...(await extraDirectories(root, records)))
  return Object.freeze({ problems: Object.freeze(problems) })
}

type FixtureFiles =
  | Readonly<{ request: string; stream: Uint8Array; facts: string }>
  | Readonly<{ missing: readonly string[] }>

async function readFixtureFiles(directory: string): Promise<FixtureFiles> {
  const request = await readOrNull(join(directory, 'request.json'))
  const stream = await readOrNull(join(directory, 'stream.sse'))
  const facts = await readOrNull(join(directory, 'facts.json'))
  if (request === null || stream === null || facts === null) {
    const found = { 'request.json': request, 'stream.sse': stream, 'facts.json': facts }
    return { missing: FIXTURE_FILES.filter(file => found[file] === null) }
  }
  const decoder = new TextDecoder()
  return { request: decoder.decode(request), stream, facts: decoder.decode(facts) }
}

async function readOrNull(path: string): Promise<Uint8Array | null> {
  try {
    return await readFile(path)
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  )
}

function budgetsOf(size: number): JsonLimits {
  const bound = Math.max(1, size)
  return {
    maxBytes: bound,
    maxDepth: bound,
    maxItems: bound,
    maxMembers: bound,
    maxStringLength: bound,
    maxNumberLength: bound,
  }
}

type EncodeCheck = Readonly<{
  problems: readonly string[]
  request: LlmModelRequest | null
}>

function checkEncode(
  label: string,
  binding: PiChatBinding,
  text: string,
  media: FixtureMedia,
): EncodeCheck {
  const where = `${label}: request.json`
  const tree = readJsonText(text, budgetsOf(new TextEncoder().encode(text).length))
  if (tree.kind !== 'ok' || tree.value.kind !== 'object')
    return { problems: [`${where} is not a JSON object`], request: null }
  const keys = tree.value.entries.map(entry => entry.key).toSorted()
  if (!isDeepStrictEqual(keys, ['body', 'request']))
    return { problems: [`${where} must have exactly the members request and body`], request: null }
  const expected = tree.value.entries.find(entry => entry.key === 'body')?.value
  const plain: unknown = JSON.parse(text)
  const request = judgeFixedModelRequest(
    typeof plain === 'object' && plain !== null ? Reflect.get(plain, 'request') : undefined,
  )
  if (!('ok' in request) || expected === undefined)
    return {
      problems: [
        `${where}: the contract refuses the request: ${JSON.stringify(failureOf(request))}`,
      ],
      request: null,
    }
  if (request.ok.kind !== 'llm')
    return { problems: [`${where}: the request is not a chat request`], request: null }
  const index = request.ok.suppliers.findIndex(supplier =>
    sameAdoption(supplier.adoption, binding.adoption),
  )
  const declaration = request.ok.declarations[index]
  if (declaration === undefined)
    return { problems: [`${where}: no supplier of the request is this record`], request: null }
  const encoded = binding.encode({
    request: request.ok,
    media: media(request.ok),
    declaration,
    unaccepted: [],
  })
  if (!('ok' in encoded))
    return {
      problems: [`${label}: encode failed: ${JSON.stringify(encoded.failure)}`],
      request: null,
    }
  const actualText = writeJsonText(encoded.ok.body)
  const expectedText = writeJsonText(sorted(expected))
  if (actualText === expectedText) return { problems: [], request: request.ok }
  return {
    problems: [
      `${label}: the encoded body differs from request.json body\n  expected ${expectedText}\n  actual   ${actualText}`,
    ],
    request: request.ok,
  }
}

function sameAdoption(left: Adoption, right: Adoption): boolean {
  return (
    left.owner === right.owner &&
    left.name === right.name &&
    left.revision === right.revision &&
    left.digest === right.digest
  )
}

function failureOf(outcome: object): unknown {
  return 'failure' in outcome ? outcome.failure : null
}

async function checkDecode(
  label: string,
  binding: PiChatBinding,
  request: LlmModelRequest,
  stream: Uint8Array,
  factsText: string,
): Promise<readonly string[]> {
  let expected: unknown
  try {
    expected = JSON.parse(factsText)
  } catch {
    return [`${label}: facts.json is not JSON`]
  }
  if (!Array.isArray(expected)) return [`${label}: facts.json is not an array of facts`]
  const actual = await replayStream(binding, stream, request)
  const plainActual: unknown = JSON.parse(JSON.stringify(actual))
  if (isDeepStrictEqual(plainActual, expected)) return []
  return [
    `${label}: the facts of stream.sse differ from facts.json\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(plainActual)}`,
  ]
}

function budgetOf(request: LlmModelRequest): ReplyBudget {
  const budget = replyBudgetOf(request)
  if (budget === null) throw new Error('a request needs an output limit or a window')
  return budget
}

export async function replayStream(
  binding: PiChatBinding,
  stream: Uint8Array,
  request: LlmModelRequest,
  accounting: RouteAccounting = OPENROUTER_ACCOUNTING,
): Promise<readonly SentFact[]> {
  const facts: SentFact[] = []
  const progress: Progress = { bodyComplete: false }
  const budget = budgetOf(request)
  const decoding = decodeBody({
    body: oneChunk(stream),
    decoder: binding.createDecoder({ request, accounting, budget }),
    url: new URL('https://api.test.example/v1/'),
    endMarker: endMarkerOf(binding.endpoint),
    limits: frameLimitsOf(budget, budgetsOf(stream.length)),
    letGo: () => undefined,
    progress,
  })
  let step = await decoding.next()
  while (step.done !== true) {
    facts.push(step.value)
    step = await decoding.next()
  }
  facts.push({ kind: 'ended', termination: terminationOf(step.value) })
  return facts
}

async function* oneChunk(bytes: Uint8Array): AsyncGenerator<Uint8Array, void, undefined> {
  yield bytes
}

async function directoriesOf(path: string): Promise<readonly string[]> {
  try {
    const entries = await readdir(path, { withFileTypes: true })
    return entries.filter(entry => entry.isDirectory()).map(entry => entry.name)
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

async function extraDirectories(
  root: string,
  records: readonly Readonly<{ adoption: Adoption; record: { name: string; revision: string } }>[],
): Promise<readonly string[]> {
  const expected = new Set(records.map(({ record }) => fixtureDirectory(record)))
  const names = new Set(records.map(({ record }) => encodeURIComponent(record.name)))
  const problems: string[] = []
  for (const name of (await directoriesOf(root)).toSorted()) {
    if (!names.has(name)) {
      problems.push(`extra directory ${name}: no record has this name`)
      continue
    }
    for (const revision of (await directoriesOf(join(root, name))).toSorted())
      if (!expected.has(join(name, revision)))
        problems.push(`extra directory ${join(name, revision)}: no record has this revision`)
  }
  return problems
}
