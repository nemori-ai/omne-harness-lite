import { type CategoryDisplay, type JsonValue, type JudgeContext } from '@omne-harness/assets'
import { writeJsonText } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { checkJsonSchema, RUNTIME_DATA_LIMITS } from './check.ts'
import type { LoopPointPosition } from './extensions.ts'
import { summaryProblem } from './judge-definition.ts'
import { LOOP_DEFINITION_CATALOG } from './loop-catalog.ts'
import { parseLoopGraph } from './loop-check.ts'
import type { LoopGraph, LoopRegion } from './loop-graph.ts'
import type { LoopData } from './loop-record.ts'

export const LOOP_FILE = 'LOOP.md'
export const LOOP_GRAPH_FILE = 'loop.json'

export const LOOP_POINT_ALLOWS = ['rewrite', 'inject', 'veto', 'ask'] as const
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
  graph: LoopData
  points: readonly LoopPointDeclaration[]
}>

export type LoopDefinitionRefusal =
  | 'invalid-name'
  | 'name-mismatch'
  | 'invalid-summary'
  | 'invalid-description'
  | 'invalid-graph'
  | 'invalid-points'
  | 'unknown-field'

export type LoopDefinitionProblem = Readonly<{ code: LoopDefinitionRefusal; reason: string }>

const BODY_KEYS = ['name', 'summary', 'description', 'graph', 'points', 'manifest']
const POINT_KEYS = ['name', 'side', 'shape', 'allows', 'rewritable']
const LOOP_NAME_TEXT = '[A-Za-z][A-Za-z0-9_-]{0,63}'
const POINT_NAME_TEXT = '[a-z][a-z0-9_]{0,63}'
const LOOP_NAME = new RegExp(`^${LOOP_NAME_TEXT}$`, 'u')
const POINT_NAME = new RegExp(`^${POINT_NAME_TEXT}$`, 'u')
/** <loop>.<point>, by the rules of both names. */
export const LOOP_POINT_POSITION = new RegExp(`^${LOOP_NAME_TEXT}\\.${POINT_NAME_TEXT}$`, 'u')
const MAX_POINTS = 32
/** The name of the official loop: a session selects it like any other, and no tenant's loop takes it. */
export const OFFICIAL_LOOP_NAME = 'default'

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

type PointHead = Pick<LoopPointDeclaration, 'name' | 'side' | 'shape'>
type PointPowers = Pick<LoopPointDeclaration, 'allows' | 'rewritable'>

function pointHeadOf(at: string, value: Plain): Decoded<PointHead> {
  const { name, side, shape } = value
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
  return isPlain(shape) && shape['type'] === 'object'
    ? succeed({ name, side, shape })
    : problem(
        'invalid-points',
        `${at}: shape is not the JSON Schema of an object, {type: object, ...}`,
      )
}

function pointPowersOf(at: string, side: PointHead['side'], value: Plain): Decoded<PointPowers> {
  const allows = allowsOf(at, value['allows'])
  if (!('ok' in allows)) return allows
  if (side === 'after' && allows.ok.includes('veto'))
    return problem('invalid-points', `${at} is after: it cannot allow veto`)
  const rewritable = rewritableOf(at, value['rewritable'])
  if (!('ok' in rewritable)) return rewritable
  return allows.ok.includes('rewrite') === rewritable.ok.length > 0
    ? succeed({ allows: allows.ok, rewritable: rewritable.ok })
    : problem(
        'invalid-points',
        `${at}: rewritable lists the fields rewrite may change; give it when allows has rewrite, and only then`,
      )
}

function pointOf(index: number, value: unknown): Decoded<LoopPointDeclaration> {
  if (!isPlain(value)) return problem('invalid-points', `points[${String(index)}] is not a mapping`)
  const { name } = value
  const at =
    typeof name === 'string' ? `the point ${JSON.stringify(name)}` : `points[${String(index)}]`
  const head = pointHeadOf(at, value)
  if (!('ok' in head)) return head
  const powers = pointPowersOf(at, head.ok.side, value)
  return 'ok' in powers ? succeed({ ...head.ok, ...powers.ok }) : powers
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

function nameOf(value: unknown, context?: JudgeContext): Decoded<string> {
  if (typeof value !== 'string' || !LOOP_NAME.test(value))
    return problem(
      'invalid-name',
      `name ${JSON.stringify(value)} is not letters, digits, - and _ starting with a letter; the points of the loop are written <name>.<point>`,
    )
  if (value === OFFICIAL_LOOP_NAME)
    return problem(
      'invalid-name',
      `name ${OFFICIAL_LOOP_NAME} is the official loop's; name the loop otherwise`,
    )
  return context?.capabilityName === undefined || value === context.capabilityName
    ? succeed(value)
    : problem('name-mismatch', `name is ${value}, not the name it is published under`)
}

function summaryOf(value: unknown): Decoded<string> {
  if (typeof value !== 'string')
    return problem('invalid-summary', 'summary is missing or is not text')
  const said = summaryProblem(value)
  return said === undefined ? succeed(value) : problem('invalid-summary', said)
}

function descriptionOf(value: unknown): Decoded<string> {
  if (value === undefined) return succeed('')
  return typeof value === 'string'
    ? succeed(value)
    : problem('invalid-description', 'the description is not text')
}

const wrong = (...parts: readonly string[]): Decoded<never> =>
  problem('invalid-graph', [LOOP_GRAPH_FILE, ...parts].join(': '))

function pointProblem(
  region: LoopRegion,
  points: readonly LoopPointDeclaration[],
): Decoded<never> | undefined {
  for (const [name, node] of Object.entries(region.nodes)) {
    if (node.kind === 'map') {
      const inner = pointProblem(node.body, points)
      if (inner !== undefined) return inner
    }
    if (node.kind !== 'call' || node.entry !== 'extend') continue
    const { point, side } = node.request
    const asked = point?.form === 'literal' ? point.value : null
    const declared = points.find(each => each.name === asked)
    const named = points.map(each => each.name).join(', ')
    if (declared === undefined)
      return wrong(
        name,
        `the definition declares no point "${String(asked)}"; it declares ${named}`,
      )
    const at = side?.form === 'literal' ? side.value : null
    if (declared.side !== at)
      return wrong(
        name,
        `the definition declares the point "${declared.name}" as ${declared.side}, not ${String(at)}`,
      )
  }
  return undefined
}

function graphOf(value: unknown, points: readonly LoopPointDeclaration[]): Decoded<LoopData> {
  const parsed = parseLoopGraph(value, LOOP_DEFINITION_CATALOG)
  if (!('ok' in parsed)) {
    const found = parsed.failure.map(({ node, exit, reason }) =>
      [node, exit, reason].filter(part => part !== null).join(': '),
    )
    return wrong(found.join('; '))
  }
  const graph: LoopGraph = parsed.ok
  return pointProblem(graph, points) ?? succeed(value as LoopData)
}

/** A body as plain data: a JSON tree read here or kept in storage; anything else is none. */
function plainOf(body: unknown): Plain | undefined {
  try {
    const plain: unknown = JSON.parse(writeJsonText(body as JsonValue))
    return isPlain(plain) ? plain : undefined
  } catch {
    return undefined
  }
}

export const loopPointPosition = (loop: string, point: string): LoopPointPosition =>
  `${loop}.${point}`

/** Whether the text names a point a loop may declare: <loop>.<point> by the rules of both names. */
export const isLoopPointPosition = (value: unknown): value is LoopPointPosition =>
  typeof value === 'string' && LOOP_POINT_POSITION.test(value)

/** Why the object a loop hands the point does not fit its shape; null when it fits. */
export async function pointObjectProblem(
  point: LoopPointDeclaration,
  object: unknown,
): Promise<string | null> {
  if (!isPlain(object)) return 'the object is not a JSON object'
  const checked = await checkJsonSchema(
    `agent.loop-point.${point.name}`,
    point.shape,
    object,
    RUNTIME_DATA_LIMITS,
  )
  switch (checked.kind) {
    case 'valid':
      return null
    case 'invalid': {
      const [issue] = checked.issues
      return `the object does not fit the shape at /${issue.path.join('/')}: ${issue.code}`
    }
    case 'local-refusal':
      return `the object cannot be checked against the shape: ${checked.reason}`
  }
}

/** The definition a loop definition body holds, by the rules its package was read by. */
export function decodeLoopDefinition(
  body: unknown,
  context?: JudgeContext,
): Decoded<LoopDefinition> {
  const plain = plainOf(body)
  if (plain === undefined) return problem('unknown-field', 'the body is not an object')
  const extra = unread(plain, BODY_KEYS)
  if (extra !== undefined) return problem('unknown-field', `the body has the field "${extra}"`)
  const name = nameOf(plain['name'], context)
  if (!('ok' in name)) return name
  const summary = summaryOf(plain['summary'])
  if (!('ok' in summary)) return summary
  const description = descriptionOf(plain['description'])
  if (!('ok' in description)) return description
  const points = pointsOf(plain['points'])
  if (!('ok' in points)) return points
  const graph = graphOf(plain['graph'], points.ok)
  if (!('ok' in graph)) return graph
  return succeed(
    freezeDeep({
      name: name.ok,
      summary: summary.ok,
      description: description.ok,
      graph: graph.ok,
      points: points.ok,
    }),
  )
}

export const loopDefinitionCategoryDisplay: CategoryDisplay = Object.freeze({
  title: '环定义',
  summary: '一种推进方式：一张图决定一轮里先做什么、后做什么，可以声明别人能挂拓展件的点。',
  creation: `一个目录，根下 ${LOOP_FILE} 与 ${LOOP_GRAPH_FILE}：${LOOP_FILE} 的头部写名字、说明与点，${LOOP_GRAPH_FILE} 是环图。`,
  authoring: [
    `A loop definition is a directory with ${LOOP_FILE} and ${LOOP_GRAPH_FILE}. ${LOOP_FILE}, whole and minimal:`,
    '---',
    'name: careful',
    'summary: Asks the model, and lets a review point stop a reply before it is given.',
    'points:',
    '  - { name: review, side: before, shape: { type: object, properties: { text: { type: string } } }, allows: [veto] }',
    '---',
    `and ${LOOP_GRAPH_FILE} beside it, the graph:`,
    '{ "start": "take", "vars": { "reply": null }, "nodes": {',
    '  "take": { "kind": "take", "exits": { "taken": { "to": "model" } } },',
    '  "model": { "kind": "model", "exits": {',
    '    "reply": [ { "when": "size(answer.actions) > 0", "set": { "reply": "answer" }, "to": "act" },',
    '               { "set": { "reply": "answer" }, "to": "review" } ],',
    '    "interrupted": { "to": "end" }, "no_reply": { "to": "end" }, "not_taken": { "to": "end" },',
    '    "rejected": { "to": "model", "back": "budget" }, "lost": { "to": "model", "back": "budget" },',
    '    "needs_compaction": { "to": "end" }, "blocked": { "to": "end" } } },',
    '  "act": { "kind": "act", "actions": "reply.actions.map(action, action.id)",',
    '    "exits": { "done": { "to": "model", "back": "budget" } } },',
    '  "review": { "kind": "extend", "point": "review", "side": "before", "object": "{\\"text\\": reply.text}",',
    '    "exits": { "passed": { "to": "end" }, "vetoed": { "to": "model", "back": "budget" } } },',
    '  "end": { "kind": "finish", "exits": { "vetoed": { "to": "model", "back": "budget" } } } } }',
    'A graph is { start, vars?, nodes }. A node is { kind, its fields, exits }: exits gives every outcome of the node where to go. An exit is one route { to, when?, set?, back? } or a list of routes, each but the last with a when and the last without; the first whose when holds is taken. set writes variables of vars from expressions; every expression reads the variables, and in an exit also answer, what the node was answered. A route that goes back to a node already passed must bound the cycle: back is "budget" (the calls an execution may make bound it) or { "max": n, "exhausted": node }.',
    'The kinds and their outcomes: take (the waiting input) has taken; with "wait": true it waits for a person and also has nobody. model (ask the model with the conversation so far) has reply, interrupted, no_reply, not_taken, rejected, needs_compaction, lost, blocked; the answer of reply has text and actions. act (field actions: the ids of actions one reply proposed) has done; its answer has outcomes. compact has done. tool (fields name, arguments) has result, failed, blocked. extend (fields point, side, object: hands the object to a point this definition declares) has passed, and on the side before also vetoed. finish (field reply, optional) ends the run and has vetoed. fail (fields reason, and cause "cannot-fit" or vetoable true when they apply) ends it failed. choice has evaluated and makes no call. map (fields over, join "settle" or "first", limit?, body: a graph run once for each item, reading item) has done, or won and none; return and raise end one run of a body.',
    'A point is {name, side: before|after, shape, allows?, rewritable?}. shape is the JSON Schema of the object extend gives; allows lists what an extension there may do (rewrite, inject, veto, ask) and rewritable the paths a rewrite may change.',
    'Publishing checks the whole graph and refuses it with every node and exit that is wrong. Published, a session takes it with /loop <name> or with Loops use; the run after that goes by it.',
  ].join('\n'),
})
