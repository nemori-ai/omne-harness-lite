import { readSnapshot, type CategoryDisplay, type JudgeContext } from '@omne-harness/assets'
import { writeJsonText } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { summaryProblem } from './judge-definition.ts'

export const LOOP_FILE = 'LOOP.md'
export const LOOP_SCRIPT = 'loop.ts'

export const LOOP_POINT_ALLOWS = ['rewrite', 'veto', 'ask'] as const
export type LoopPointAllow = (typeof LOOP_POINT_ALLOWS)[number]

export type LoopPointDeclaration = Readonly<{
  name: string
  side: 'before' | 'after'
  shape: Readonly<Record<string, unknown>>
  allows: readonly LoopPointAllow[]
  rewritable: readonly (readonly string[])[]
}>

export type LoopDefinition = Readonly<{
  name: string
  summary: string
  description: string
  source: string
  points: readonly LoopPointDeclaration[]
}>

export type LoopDefinitionRefusal =
  | 'invalid-name'
  | 'name-mismatch'
  | 'invalid-summary'
  | 'invalid-description'
  | 'invalid-source'
  | 'invalid-points'
  | 'unknown-field'

export type LoopDefinitionProblem = Readonly<{ code: LoopDefinitionRefusal; reason: string }>

const BODY_KEYS = ['name', 'summary', 'description', 'source', 'points', 'manifest']
const POINT_KEYS = ['name', 'side', 'shape', 'allows', 'rewritable']
const LOOP_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u
const POINT_NAME = /^[a-z][a-z0-9_]{0,63}$/u
const MAX_POINTS = 32

type Plain = Readonly<Record<string, unknown>>
type Decoded<Value> = Outcome<Value, LoopDefinitionProblem>

const isPlain = (value: unknown): value is Plain =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const problem = (code: LoopDefinitionRefusal, reason: string): Decoded<never> =>
  fail({ code, reason })
const unread = (value: Plain, known: readonly string[]) =>
  Object.keys(value).find(key => !known.includes(key))

function freezeDeep<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) freezeDeep(child)
    Object.freeze(value)
  }
  return value
}

function allowsOf(at: string, value: unknown): Decoded<readonly LoopPointAllow[]> {
  if (value === undefined) return succeed([])
  const known = `a point allows ${LOOP_POINT_ALLOWS.join(', ')}`
  if (!Array.isArray(value))
    return problem('invalid-points', `${at}: allows is not a list; ${known}`)
  const allows: LoopPointAllow[] = []
  for (const item of value) {
    const allow = LOOP_POINT_ALLOWS.find(each => each === item)
    if (allow === undefined)
      return problem('invalid-points', `${at}: allows has ${JSON.stringify(item)}; ${known}`)
    if (allows.includes(allow))
      return problem('invalid-points', `${at}: allows names ${allow} twice`)
    allows.push(allow)
  }
  return succeed(allows)
}

function rewritableOf(at: string, value: unknown): Decoded<readonly (readonly string[])[]> {
  if (value === undefined) return succeed([])
  const isPath = (path: unknown) =>
    Array.isArray(path) &&
    path.length > 0 &&
    path.every(step => typeof step === 'string' && step !== '')
  return Array.isArray(value) && value.every(isPath)
    ? succeed(value as string[][])
    : problem(
        'invalid-points',
        `${at}: rewritable is not a list of paths, each a non-empty list of field names`,
      )
}

function pointOf(index: number, value: unknown): Decoded<LoopPointDeclaration> {
  if (!isPlain(value)) return problem('invalid-points', `points[${String(index)}] is not a mapping`)
  const { name, side, shape } = value
  const at =
    typeof name === 'string' ? `the point ${JSON.stringify(name)}` : `points[${String(index)}]`
  const extra = unread(value, POINT_KEYS)
  if (extra !== undefined)
    return problem(
      'invalid-points',
      `${at} has the field "${extra}", which is not read; the fields are ${POINT_KEYS.join(', ')}`,
    )
  if (typeof name !== 'string' || !POINT_NAME.test(name))
    return problem(
      'invalid-points',
      `${at}: the name is not lower-case letters, digits and _, starting with a letter`,
    )
  if (side !== 'before' && side !== 'after')
    return problem(
      'invalid-points',
      `${at}: side is ${JSON.stringify(side)}; it is before or after`,
    )
  if (!isPlain(shape) || shape['type'] !== 'object')
    return problem(
      'invalid-points',
      `${at}: shape is not the JSON Schema of an object, {type: object, ...}`,
    )
  const allows = allowsOf(at, value['allows'])
  if (!('ok' in allows)) return allows
  if (side === 'after' && allows.ok.includes('veto'))
    return problem('invalid-points', `${at} is after: it cannot allow veto`)
  const rewritable = rewritableOf(at, value['rewritable'])
  if (!('ok' in rewritable)) return rewritable
  if (allows.ok.includes('rewrite') !== rewritable.ok.length > 0)
    return problem(
      'invalid-points',
      `${at}: rewritable lists the fields rewrite may change; give it when allows has rewrite, and only then`,
    )
  return succeed({ name, side, shape, allows: allows.ok, rewritable: rewritable.ok })
}

function pointsOf(value: unknown): Decoded<readonly LoopPointDeclaration[]> {
  if (!Array.isArray(value)) return problem('invalid-points', 'points is not a list')
  if (value.length > MAX_POINTS)
    return problem('invalid-points', `there are more than ${String(MAX_POINTS)} points`)
  const points: LoopPointDeclaration[] = []
  for (const [index, item] of value.entries()) {
    const point = pointOf(index, item)
    if (!('ok' in point)) return point
    if (points.some(each => each.name === point.ok.name))
      return problem(
        'invalid-points',
        `the point ${JSON.stringify(point.ok.name)} is declared twice`,
      )
    points.push(point.ok)
  }
  return succeed(points)
}

/** The definition a loop definition body holds, by the rules its package was read by. */
export function decodeLoopDefinition(
  body: unknown,
  context?: JudgeContext,
): Decoded<LoopDefinition> {
  const node = readSnapshot(body)
  if (node?.kind !== 'object') return problem('unknown-field', 'the body is not an object')
  const plain = JSON.parse(writeJsonText(node)) as Plain
  const extra = unread(plain, BODY_KEYS)
  if (extra !== undefined) return problem('unknown-field', `the body has the field "${extra}"`)
  const { name, summary, source } = plain
  const description = plain['description'] ?? ''
  if (typeof name !== 'string' || !LOOP_NAME.test(name))
    return problem(
      'invalid-name',
      `name ${JSON.stringify(name)} is not letters, digits, - and _ starting with a letter; the points of the loop are written <name>.<point>`,
    )
  if (context?.capabilityName !== undefined && name !== context.capabilityName)
    return problem('name-mismatch', `name is ${name}, not the name it is published under`)
  const said =
    typeof summary === 'string' ? summaryProblem(summary) : 'summary is missing or is not text'
  if (said !== undefined || typeof summary !== 'string')
    return problem('invalid-summary', said ?? '')
  if (typeof description !== 'string')
    return problem('invalid-description', 'the description is not text')
  if (typeof source !== 'string' || source.trim() === '')
    return problem('invalid-source', `${LOOP_SCRIPT} is empty`)
  const points = pointsOf(plain['points'])
  if (!('ok' in points)) return points
  return succeed(freezeDeep({ name, summary, description, source, points: points.ok }))
}

export const loopDefinitionCategoryDisplay: CategoryDisplay = Object.freeze({
  title: '环定义',
  summary: '一种推进方式：一段脚本决定一轮里先做什么、后做什么，可以声明别人能挂拓展件的点。',
  creation: `一个目录，根下 ${LOOP_FILE} 与 ${LOOP_SCRIPT}：${LOOP_FILE} 的头部写名字、说明与点，${LOOP_SCRIPT} 是脚本。`,
  authoring: [
    `A loop definition is a directory with ${LOOP_FILE} and ${LOOP_SCRIPT}. ${LOOP_FILE}, whole and minimal:`,
    '---',
    'name: careful',
    'summary: Asks the model, and lets a review point stop a reply before it is given.',
    'points:',
    '  - { name: review, side: before, shape: { type: object, properties: { text: { type: string } } }, allows: [veto] }',
    '---',
    `and ${LOOP_SCRIPT} beside it:`,
    'await take()',
    'for (;;) {',
    '  const reply = await model()',
    '  if (reply.actions.length > 0) { await Promise.all(reply.actions.map(act)); continue }',
    "  const review = await extend('review', { text: reply.text })",
    '  if (!review.veto) return finish(reply.text)',
    '}',
    `${LOOP_SCRIPT} decides what the run does next: take() takes the waiting input, model() asks the model with the conversation so far, act(action) runs an action the model asked for, tool(name, params) calls a tool for the script alone, extend(point, object) passes a declared point, finish(reply) and fail(reason) end the run. Each answers once and is kept, so the script runs again from the top with the same answers: it reads no clock, no random number, no file and no network.`,
    'A point is {name, side: before|after, shape, allows?, rewritable?}. shape is the JSON Schema of the object extend gives; allows lists what an extension there may do beyond looking: rewrite (the fields in rewritable), veto (before only) and ask. Extensions are put on a point as <loop>.<point>.',
    'Published, a session takes it with /loop <name> or with Loops use; the run after that goes by it.',
  ].join('\n'),
})
