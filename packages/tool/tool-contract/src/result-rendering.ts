import type { ContentBlock } from '@omne-harness/content-block'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { TextResultFactory, ToolAuthor } from './authoring.ts'
import { isToolBrief } from './brief.ts'
import type { ResultPolicy } from './execution.ts'
import { jsonTextBytes, jsonValue } from './json-tree.ts'
import { personBlocks } from './person-text.ts'
import type { ToolRenderedResult, ToolResultData } from './results.ts'
import { describeRejection, isPlainObject, reject, slot, text, type Check } from './shape.ts'
import { sameAdoption, sameSchemaIdentity } from './value-shapes.ts'

type Step<T> = Outcome<T, Readonly<{ reason: string }>>
type Rendering<B extends ContentBlock> = Step<ToolRenderedResult<B>>
type Author<B extends ContentBlock> = ToolAuthor<unknown, unknown, unknown, B>
type Ordinary<B extends ContentBlock> = Extract<Author<B>, { kind: 'ordinary' }>
type Structured<B extends ContentBlock> = Extract<Author<B>, { kind: 'structured' }>

function failed(stage: string, reason: string): Step<never> {
  return fail({ reason: `${stage}: ${reason}` })
}

function outcome<T>(stage: string, returned: unknown, ok: Check<T>): Step<T> {
  if (!isPlainObject(returned)) return failed(stage, 'not-an-outcome')
  const success = slot(returned, 'ok')
  if (success.kind === 'value') {
    const checked = ok(success.value, 'ok')
    return 'failure' in checked ? failed(stage, describeRejection(checked.failure)) : checked
  }
  const failure = slot(returned, 'failure')
  const reason =
    failure.kind === 'value' && isPlainObject(failure.value)
      ? slot(failure.value, 'reason')
      : undefined
  if (reason?.kind === 'value' && typeof reason.value === 'string')
    return failed(stage, reason.value)
  return failed(stage, 'not-an-outcome')
}

function callAuthor<T>(stage: string, call: () => unknown, ok: Check<T>): Step<T> {
  let returned: unknown
  try {
    returned = call()
  } catch (error) {
    return failed(stage, error instanceof Error ? error.message : 'thrown')
  }
  return outcome(stage, returned, ok)
}

const resultObject: Check<object> = (value, at) =>
  isPlainObject(value) ? succeed(value) : reject(at, 'type')

function isNone(value: unknown): boolean {
  if (!isPlainObject(value)) return false
  const kind = slot(value, 'kind')
  return kind.kind === 'value' && kind.value === 'none'
}

const EMPTY: Readonly<Record<'original' | 'attachments' | 'data', (value: unknown) => boolean>> = {
  original: isNone,
  attachments: value => Array.isArray(value) && value.length === 0,
  data: isNone,
}

function structuredOnly(result: object): string | undefined {
  for (const [name, empty] of Object.entries(EMPTY)) {
    const read = slot(result, name)
    if (read.kind === 'accessor' || (read.kind === 'value' && !empty(read.value))) return name
  }
  return undefined
}

/** What a program catches is one sentence: the record of the call carries it whole. */
const FAILURE_MESSAGE_MAX = 8192

function programData<B extends ContentBlock>(
  value: unknown,
  program: Ordinary<B>['program'],
): Step<ToolResultData> {
  if (program.kind === 'none') return succeed({ kind: 'none' })
  const tree = callAuthor(
    'program',
    () => program.encode(value),
    encoded => (encoded === null ? succeed(null) : jsonValue(encoded, 'data.value')),
  )
  if ('failure' in tree) return tree
  if (tree.ok === null) {
    const failure = program.failure?.(value)
    if (failure === undefined) return succeed({ kind: 'none' })
    const message = failure.message.slice(0, FAILURE_MESSAGE_MAX).toWellFormed()
    return succeed({ kind: 'none', failure: { ...failure, message } })
  }
  if (jsonTextBytes(tree.ok) > program.schema.maxBytes) return failed('program', 'too-large')
  return succeed(
    Object.freeze({
      kind: 'json',
      contract: program.adoption,
      schema: program.schema.identity,
      value: tree.ok,
    }),
  )
}

function dataMismatch<B extends ContentBlock>(
  data: ToolResultData,
  program: Structured<B>['program'],
): string | undefined {
  if (data.kind === 'none') return undefined
  if (program.kind === 'none') return 'program-mismatch'
  if (!sameAdoption(data.contract, program.adoption)) return 'program-mismatch'
  if (!sameSchemaIdentity(data.schema, program.schema.identity)) return 'program-mismatch'
  const tree = jsonValue(data.value, 'value')
  if ('failure' in tree) return describeRejection(tree.failure)
  return jsonTextBytes(tree.ok) > program.schema.maxBytes ? 'too-large' : undefined
}

function judged<B extends ContentBlock>(
  policy: ResultPolicy<B>,
  result: ToolRenderedResult<ContentBlock>,
): Rendering<B> {
  const checked = policy.judgeResult(result)
  return 'ok' in checked ? checked : failed('policy', checked.failure.reason)
}

/** What a facility saw is told by the host alone: an author who gives it is refused. */
function claimedObservation(value: unknown) {
  if (typeof value !== 'object' || value === null) return undefined
  const claimed = ['directoryVisits', 'directoryVisit', 'fileTouches'].find(name => name in value)
  return claimed === undefined ? undefined : failed(claimed, 'reserved for facility observations')
}

function renderOrdinary<B extends ContentBlock>(
  value: unknown,
  author: Ordinary<B>,
  factory: TextResultFactory<B>,
  policy: ResultPolicy<B>,
): Rendering<B> {
  const rendered = callAuthor('render', () => author.renderer.render(value), text)
  if ('failure' in rendered) return rendered
  const produced = outcome('text', factory.text(rendered.ok), resultObject)
  if ('failure' in produced) return produced
  const claimed = claimedObservation(produced.ok)
  if (claimed !== undefined) return claimed
  const extra = structuredOnly(produced.ok)
  if (extra !== undefined) return failed('text', `${extra} is only for a structured return`)
  const data = programData(value, author.program)
  if ('failure' in data) return data
  const group = ephemeralGroupOf(value, author)
  if ('failure' in group) return group
  const shown = produced.ok as ToolRenderedResult<ContentBlock>
  const result: ToolRenderedResult<ContentBlock> = {
    ...shown,
    content: [...shown.content, ...forPersonOf(value, author)],
    ...(group.ok === undefined ? {} : { ephemeralGroup: group.ok }),
    ...briefOf(value, author),
    data: data.ok,
  }
  return judged(policy, result)
}

function briefOf<B extends ContentBlock>(value: unknown, author: Ordinary<B>) {
  try {
    const brief: unknown = author.brief?.(value)
    return isToolBrief(brief) ? { brief } : {}
  } catch {
    return {}
  }
}

function forPersonOf<B extends ContentBlock>(value: unknown, author: Ordinary<B>) {
  try {
    return personBlocks(author.forPerson?.(value))
  } catch {
    return []
  }
}

function ephemeralGroupOf<B extends ContentBlock>(
  value: unknown,
  author: Ordinary<B>,
): Step<string | undefined> {
  if (author.ephemeralGroup === undefined) return succeed(undefined)
  try {
    const group = author.ephemeralGroup(value)
    return group === undefined || typeof group === 'string'
      ? succeed(group)
      : failed('group', 'type')
  } catch (error) {
    return failed('group', error instanceof Error ? error.message : 'thrown')
  }
}

function renderStructured<B extends ContentBlock>(
  value: unknown,
  author: Structured<B>,
  policy: ResultPolicy<B>,
): Rendering<B> {
  const claimed = claimedObservation(value)
  if (claimed !== undefined) return claimed
  const result = judged(policy, value as ToolRenderedResult<ContentBlock>)
  if ('failure' in result) return result
  const mismatch = dataMismatch(result.ok.data, author.program)
  return mismatch === undefined ? result : failed('data', mismatch)
}

export function renderToolResult<A, R, E, B extends ContentBlock>(
  value: R,
  author: Extract<ToolAuthor<A, R, E, B>, { kind: 'ordinary' }>,
  text: TextResultFactory<B>,
  policy: ResultPolicy<B>,
): Rendering<B>
export function renderToolResult<A, E, B extends ContentBlock>(
  value: ToolRenderedResult<B>,
  author: Extract<ToolAuthor<A, never, E, B>, { kind: 'structured' }>,
  text: TextResultFactory<B>,
  policy: ResultPolicy<B>,
): Rendering<B>
export function renderToolResult<B extends ContentBlock>(
  value: unknown,
  author: Author<B>,
  text: TextResultFactory<B>,
  policy: ResultPolicy<B>,
): Rendering<B> {
  switch (author.kind) {
    case 'ordinary':
      return renderOrdinary(value, author, text, policy)
    case 'structured':
      return renderStructured(value, author, policy)
    default:
      return unknownKind(author)
  }
}

function unknownKind(_author: never): Step<never> {
  return failed('author', 'kind')
}
