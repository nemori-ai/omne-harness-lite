import type { JsonLimits } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { z } from 'zod'
import { copyPlain } from './check.ts'
import {
  loopNodeOutcomes,
  loopNodeVariant,
  type LoopFieldRule,
  type LoopNodeCatalog,
  type LoopNodeEntry,
} from './loop-catalog.ts'
import { knownAnswer, unknownAnswerField } from './loop-answer-fields.ts'
import { checkLoopExpression } from './loop-expression.ts'
import {
  loopExitRoutes,
  loopNodeExits,
  loopNodeWays,
  loopRegionReach,
  type LoopExit,
  type LoopField,
  type LoopGraph,
  type LoopGraphProblem,
  type LoopGraphProblemCode,
  type LoopNode,
  type LoopRegion,
  type LoopRoute,
} from './loop-graph.ts'

/** The bounds of a graph as data: past them it is not read. */
export const LOOP_GRAPH_LIMITS: JsonLimits = {
  maxBytes: 1_000_000,
  maxDepth: 64,
  maxItems: 100_000,
  maxMembers: 1_000,
  maxStringLength: 100_000,
  maxNumberLength: 100,
}

const NODE_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u
const VARIABLE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/u
const PLACE_NAMES = ['answer', 'item', 'index']

const COUNT = z.number().int().positive()
const EXITS = z.record(z.string(), z.unknown()).optional()
const BOUND = z.union([
  z.undefined().transform(() => null),
  z.literal('budget').transform(() => ({ by: 'budget' as const })),
  z
    .strictObject({ max: COUNT, exhausted: z.string() })
    .transform(bound => ({ by: 'count' as const, ...bound })),
])
const ROUTE = z.strictObject({
  to: z.string(),
  when: z.string().optional(),
  set: z.record(z.string(), z.string()).default({}),
  back: z.unknown().optional(),
})
const REGION = z.strictObject({
  start: z.string(),
  vars: z.record(z.string(), z.json()).default({}),
  nodes: z.record(z.string(), z.unknown()),
})
const NODE = z.looseObject({ kind: z.string() })
const CHOICE = z.strictObject({ kind: z.literal('choice'), exits: EXITS })
const MAP = z.strictObject({
  kind: z.literal('map'),
  over: z.string(),
  join: z.enum(['settle', 'first']),
  limit: COUNT.nullable().default(null),
  body: z.record(z.string(), z.unknown()),
  exits: EXITS,
})
const RETURN = z.strictObject({
  kind: z.literal('return'),
  value: z.string().nullable().default(null),
})
const RAISE = z.strictObject({
  kind: z.literal('raise'),
  reason: z.string().nullable().default(null),
})

type Site = Readonly<{
  catalog: LoopNodeCatalog
  path: readonly string[]
  problems: LoopGraphProblem[]
}>
type At = Readonly<{ site: Site; node: string | null; exit: string | null }>
type Written = Readonly<Record<string, unknown>>

const show = (value: unknown) => String(JSON.stringify(value)).slice(0, 120)
const list = (names: readonly string[]) => names.join(', ') || 'none'

function refuse({ site, node, exit }: At, code: LoopGraphProblemCode, reason: string): undefined {
  site.problems.push({ code, path: site.path, node, exit, reason })
  return undefined
}

function shaped<T>(
  at: At,
  shape: z.ZodType<T>,
  raw: unknown,
  code: LoopGraphProblemCode,
  usage: string,
): T | undefined {
  const read = shape.safeParse(raw)
  return read.success ? read.data : refuse(at, code, `${show(raw)} is not ${usage}`)
}

function fielded<T>(at: At, shape: z.ZodType<T>, raw: Written): T | undefined {
  const read = shape.safeParse(raw)
  if (read.success) return read.data
  for (const { code, path, message } of read.error.issues) {
    const missing = raw[String(path[0])] === undefined
    refuse(
      at,
      code === 'unrecognized_keys' ? 'unknown-field' : missing ? 'missing-field' : 'invalid-field',
      `${String(raw['kind'])}: ${[...path, message].join(': ')}`,
    )
  }
  return undefined
}

function routeOf(at: At, raw: unknown): Readonly<{ route: LoopRoute; when?: string }> | undefined {
  const read = shaped(at, ROUTE, raw, 'malformed', 'a route: a mapping of to, when, set and back')
  if (read === undefined) return undefined
  const back = shaped(
    at,
    BOUND,
    read.back,
    'invalid-bound',
    'a bound: "budget", or { max, exhausted } with a positive count and the node to go to after it',
  )
  if (back === undefined) return undefined
  const route = { to: read.to, set: read.set, back }
  return read.when === undefined ? { route } : { route, when: read.when }
}

function exitOf(at: At, raw: unknown): LoopExit | undefined {
  const written: readonly unknown[] = Array.isArray(raw) ? raw : [raw]
  const routes = written.flatMap(each => routeOf(at, each) ?? [])
  if (routes.length < written.length) return undefined
  const last = routes.at(-1)
  if (last === undefined || last.when !== undefined)
    return refuse(
      at,
      'invalid-table',
      'the last route of an exit has no when: it is where the rest goes',
    )
  const guarded = routes.flatMap(({ route, when }) =>
    when === undefined ? [] : [{ ...route, when }],
  )
  return guarded.length === routes.length - 1
    ? { guarded, otherwise: last.route }
    : refuse(at, 'invalid-table', 'only the last route of an exit goes without a when')
}

/** The exits a node writes for these outcomes; an outcome without one, and an exit for no outcome, are problems. */
function exitsOf(
  at: At,
  written: Written = {},
  outcomes: readonly string[],
): Readonly<Record<string, LoopExit>> {
  const has = `${String(at.node)}'s outcomes are ${list(outcomes)}`
  for (const exit of outcomes)
    if (!Object.hasOwn(written, exit))
      refuse({ ...at, exit }, 'missing-exit', `there is no exit for "${exit}"; ${has}`)
  return Object.fromEntries(
    Object.entries(written).flatMap(([exit, raw]) => {
      if (!outcomes.includes(exit))
        return refuse({ ...at, exit }, 'extra-exit', `"${exit}" is no outcome; ${has}`) ?? []
      const read = exitOf({ ...at, exit }, raw)
      return read === undefined ? [] : [[exit, read]]
    }),
  )
}

function choiceOf(at: At, raw: Written): LoopNode | undefined {
  const read = fielded(at, CHOICE, raw)
  const evaluated = read && exitsOf(at, read.exits, ['evaluated'])['evaluated']
  return evaluated && { kind: 'choice', evaluated }
}

function mapOf(at: At, raw: Written): LoopNode | undefined {
  const { site } = at
  const read = fielded(at, MAP, raw)
  if (read === undefined) return undefined
  const body = regionOf({ ...site, path: [...site.path, String(at.node)] }, read.body)
  const exits = exitsOf(at, read.exits, read.join === 'settle' ? ['done'] : ['won', 'none'])
  const { done, won, none } = exits
  const { over, limit } = read
  if (body === undefined) return undefined
  if (read.join === 'settle')
    return done && { kind: 'map', over, limit, body, join: 'settle', done }
  return won && none && { kind: 'map', over, limit, body, join: 'first', won, none }
}

function endOf(at: At, raw: Written, kind: 'return' | 'raise'): LoopNode | undefined {
  if (at.site.path.length === 0)
    return refuse(
      at,
      'misplaced-kind',
      `${kind} ends a share of a map; the top region ends with finish or fail`,
    )
  return kind === 'return' ? fielded(at, RETURN, raw) : fielded(at, RAISE, raw)
}

function fieldOf(rule: LoopFieldRule, value: unknown): LoopField {
  return rule.form === 'literal'
    ? { form: 'literal', value: z.json().parse(value) }
    : { form: 'expression', source: String(value) }
}

function callShape({ fields }: LoopNodeEntry) {
  return z.strictObject({
    kind: z.string(),
    exits: EXITS,
    ...Object.fromEntries(
      Object.entries(fields).map(([name, rule]) => {
        const accepts = rule.form === 'expression' ? z.string() : rule.accepts
        return [name, rule.required ? accepts : accepts.optional()]
      }),
    ),
  })
}

function requestOf({ fields }: LoopNodeEntry, raw: Written): Readonly<Record<string, LoopField>> {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([name, rule]) =>
      raw[name] === undefined ? [] : [[name, fieldOf(rule, raw[name])] as const],
    ),
  )
}

function unspawnedWithoutAgent(
  { fields }: LoopNodeEntry,
  request: Readonly<Record<string, LoopField>>,
): boolean {
  if (fields['agent'] === undefined) return false
  const mode = request['mode']
  return request['agent'] === undefined && !(mode?.form === 'literal' && mode.value === 'spawn')
}

const unnamedCopy = (request: Readonly<Record<string, LoopField>>): boolean => {
  const { isolated, name } = request
  return isolated?.form === 'literal' && isolated.value === true && name === undefined
}

function collidingQuestion(request: Readonly<Record<string, LoopField>>): string | null {
  const questions = request['questions']
  if (questions?.form !== 'literal') return null
  const name = request['name']
  const question = name?.form === 'literal' ? String(name.value) : 'choice'
  return Object.hasOwn(Object(questions.value), question) ? question : null
}

function checkCallRequest(
  at: At,
  entry: LoopNodeEntry,
  kind: string,
  request: Readonly<Record<string, LoopField>>,
): boolean {
  if (unspawnedWithoutAgent(entry, request)) {
    refuse(at, 'missing-field', `${kind}: agent is required unless mode is spawn`)
    return false
  }
  if (unnamedCopy(request)) {
    refuse(at, 'missing-field', `${kind}: name is required with isolated: true`)
    return false
  }
  const colliding = collidingQuestion(request)
  if (colliding !== null) {
    refuse(
      at,
      'invalid-field',
      `${kind}: questions cannot also use the question name "${colliding}"`,
    )
    return false
  }
  const both = (entry.exclusive ?? []).filter(name => request[name] !== undefined)
  if (both.length > 1) {
    refuse(at, 'invalid-field', `${kind}: write one of ${both.join(' and ')}, not both`)
    return false
  }
  return true
}

function callOf(at: At, raw: Written, kind: string): LoopNode | undefined {
  const { catalog, path } = at.site
  const entry = Object.hasOwn(catalog, kind) ? catalog[kind] : undefined
  if (entry === undefined)
    return refuse(
      at,
      'unknown-kind',
      `there is no kind "${kind}"; the kinds are choice, map, return, raise, ${list(Object.keys(catalog))}`,
    )
  if (entry.where === 'top' && path.length > 0)
    return refuse(
      at,
      'misplaced-kind',
      `${kind} stands only in the top region, not in the body of a map`,
    )
  const read = fielded(at, callShape(entry), raw)
  if (read === undefined) return undefined
  const request = requestOf(entry, raw)
  if (!checkCallRequest(at, entry, kind, request)) return undefined
  const literals = Object.fromEntries(
    Object.entries(request).flatMap(([name, field]) =>
      field.form === 'literal' ? [[name, field.value]] : [],
    ),
  )
  const variant = loopNodeVariant(entry, literals)
  const exits = exitsOf(at, read.exits, loopNodeOutcomes(entry, literals))
  const unattended = variant !== null && 'unattended' in variant ? variant.unattended : null
  return { kind: 'call', entry: kind, request, exits, unattended }
}

function nodeOf(site: Site, node: string, raw: unknown): LoopNode | undefined {
  const at = { site, node, exit: null }
  if (!NODE_NAME.test(node))
    return refuse(
      at,
      'invalid-name',
      `the node name ${show(node)} is not letters, digits, _ and -, starting with a letter`,
    )
  const written = shaped(at, NODE, raw, 'malformed', 'a node: a mapping with a kind')
  if (written === undefined) return undefined
  const { kind } = written
  if (kind === 'choice') return choiceOf(at, written)
  if (kind === 'map') return mapOf(at, written)
  if (kind === 'return' || kind === 'raise') return endOf(at, written, kind)
  return callOf(at, written, kind)
}

function regionOf(site: Site, raw: unknown): LoopRegion | undefined {
  const at = { site, node: null, exit: null }
  const usage = 'a region: a mapping of start, vars and nodes'
  const written = shaped(at, REGION, raw, 'malformed', usage)
  if (written === undefined) return undefined
  const { start, vars } = written
  const bad = Object.keys(vars).find(
    name => !VARIABLE_NAME.test(name) || PLACE_NAMES.includes(name),
  )
  if (bad !== undefined)
    refuse(
      at,
      'invalid-name',
      `the variable name ${show(bad)} is not letters, digits and _, starting with a letter, or it is one of ${list(PLACE_NAMES)}, which an expression reads from its place`,
    )
  if (!Object.hasOwn(written.nodes, start))
    refuse(
      at,
      'unknown-start',
      `the start "${start}" is not a node; the nodes are ${list(Object.keys(written.nodes))}`,
    )
  const nodes = Object.fromEntries(
    Object.entries(written.nodes).flatMap(([name, node]) => {
      const read = nodeOf(site, name, node)
      return read === undefined ? [] : [[name, read]]
    }),
  )
  return { start, vars, nodes }
}

function ways(site: Site, { nodes }: LoopRegion): boolean {
  const lost = Object.entries(nodes).flatMap(([node, written]) =>
    loopNodeWays(written).flatMap(({ outcome, to }) =>
      Object.hasOwn(nodes, to) ? [] : [{ node, outcome, to }],
    ),
  )
  for (const { node, outcome, to } of lost)
    refuse(
      { site, node, exit: outcome },
      'unknown-target',
      `"${to}" is not a node of this region; the nodes are ${list(Object.keys(nodes))}`,
    )
  return lost.length === 0
}

/** Reports the ways without a bound that close a cycle: every cycle needs a bounded route. */
function bounded(site: Site, { nodes }: LoopRegion): void {
  const walking = new Set<string>()
  const done = new Set<string>()
  const walk = (node: string): void => {
    if (done.has(node)) return
    walking.add(node)
    for (const { outcome, to, bound } of loopNodeWays(nodes[node]!)) {
      if (bound) continue
      if (walking.has(to))
        refuse(
          { site, node, exit: outcome },
          'unbounded-cycle',
          `the route to "${to}" closes a cycle no route of which has a bound; give one of them back: "budget", or back: { max, exhausted }`,
        )
      else walk(to)
    }
    walking.delete(node)
    done.add(node)
  }
  for (const node of Object.keys(nodes)) walk(node)
}

function reached(site: Site, region: LoopRegion): void {
  const seen = loopRegionReach(region)
  for (const node of Object.keys(region.nodes))
    if (!seen.has(node))
      refuse(
        { site, node, exit: null },
        'unreachable',
        `no route from the start "${region.start}" reaches ${node}`,
      )
}

function sourcesOf(node: LoopNode): readonly string[] {
  switch (node.kind) {
    case 'call':
      return Object.values(node.request).flatMap(field =>
        field.form === 'expression' ? [field.source] : [],
      )
    case 'map':
      return [node.over]
    case 'return':
      return node.value === null ? [] : [node.value]
    case 'raise':
      return node.reason === null ? [] : [node.reason]
    case 'choice':
      return []
  }
}

function reads(
  at: At,
  source: string,
  readable: readonly string[],
  known: ReturnType<typeof knownAnswer> = [],
): void {
  const wrong = checkLoopExpression(source, readable) ?? unknownAnswerField(source, known)
  if (wrong !== null) refuse(at, 'invalid-expression', `${source}: ${wrong}`)
}

/** What a region reads and sets: a node reads the variables in scope, its exits the answer as well. */
function scoped(site: Site, { vars, nodes }: LoopRegion, around: readonly string[]): string[] {
  const own = Object.keys(vars)
  const readable = [...new Set([...around, ...own])]
  const answered = [...readable, 'answer']
  for (const [node, written] of Object.entries(nodes)) {
    for (const source of sourcesOf(written)) reads({ site, node, exit: null }, source, readable)
    for (const [exit, { guarded, otherwise }] of loopNodeExits(written)) {
      const at = { site, node, exit }
      const known = knownAnswer(written, exit, site.catalog)
      for (const { when } of guarded) reads(at, when, answered, known)
      for (const { set } of loopExitRoutes({ guarded, otherwise }))
        for (const [name, source] of Object.entries(set)) {
          if (!own.includes(name))
            refuse(
              at,
              'unknown-variable',
              `set names "${name}", which this region does not declare; its variables are ${list(own)}`,
            )
          reads(at, source, answered, known)
        }
    }
  }
  return readable
}

/** The rules of a region the shape of its data cannot say, then those of the regions inside it. */
function lawful(site: Site, region: LoopRegion, around: readonly string[]): void {
  const readable = scoped(site, region, around)
  if (ways(site, region)) {
    bounded(site, region)
    reached(site, region)
  }
  for (const [node, written] of Object.entries(region.nodes))
    if (written.kind === 'map')
      lawful({ ...site, path: [...site.path, node] }, written.body, [...readable, 'item', 'index'])
}

type Checked = Outcome<LoopGraph, readonly LoopGraphProblem[]>

const CHECKED_GRAPHS = 32
const keptOf = new WeakMap<LoopNodeCatalog, Map<string, Checked>>()

function frozen<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  for (const inner of Object.values(value)) frozen(inner)
  return Object.freeze(value)
}

/** The graph the data writes, checked against the catalog; or everything wrong with it, each with its place. The same data is checked once: its answer is frozen and given again. */
export function parseLoopGraph(
  raw: unknown,
  catalog: LoopNodeCatalog,
): Outcome<LoopGraph, readonly LoopGraphProblem[]> {
  const plain = copyPlain(raw, LOOP_GRAPH_LIMITS)
  if (!plain.ok) return checkedGraph(plain, catalog)
  const kept = keptOf.get(catalog) ?? new Map<string, Checked>()
  keptOf.set(catalog, kept)
  const text = JSON.stringify(plain.value)
  const checked = kept.get(text) ?? frozen(checkedGraph(plain, catalog))
  kept.delete(text)
  kept.set(text, checked)
  const [oldest] = kept.keys()
  if (kept.size > CHECKED_GRAPHS && oldest !== undefined) kept.delete(oldest)
  return checked
}

function checkedGraph(plain: ReturnType<typeof copyPlain>, catalog: LoopNodeCatalog): Checked {
  const site: Site = { catalog, path: [], problems: [] }
  const region = plain.ok
    ? regionOf(site, plain.value)
    : refuse(
        { site, node: null, exit: null },
        'malformed',
        'the graph is not plain data within the limits of one',
      )
  if (region === undefined || site.problems.length > 0) return fail(site.problems)
  lawful(site, region, [])
  return site.problems.length > 0 ? fail(site.problems) : succeed(region as LoopGraph)
}
