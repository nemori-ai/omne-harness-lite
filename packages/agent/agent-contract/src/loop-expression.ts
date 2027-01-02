import { Environment, type ASTNode, type ParseResult } from '@marcbachmann/cel-js'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { LoopData } from './loop-record.ts'

const OPTIONS = { homogeneousAggregateLiterals: false } as const
// json(value): any data as JSON text.
// Both environments know them: the one that checks and the one that evaluates.
const withFunctions = (environment: Environment) =>
  environment.registerFunction('json(dyn): string', value => JSON.stringify(leaving(value)))
const evaluating = withFunctions(new Environment({ ...OPTIONS, unlistedVariablesAreDyn: true }))
const parsed = new Map<string, ParseResult>()

const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? ''

/** Whether the expression reads only the names its place can read; a string says what is wrong with it. */
export function checkLoopExpression(source: string, readable: readonly string[]): string | null {
  const environment = withFunctions(new Environment({ ...OPTIONS, unlistedVariablesAreDyn: false }))
  for (const name of readable) environment.registerVariable(name, 'dyn')
  try {
    const checked = environment.check(source)
    return checked.valid ? null : firstLine(checked.error)
  } catch (error) {
    return firstLine(error)
  }
}

// null is an item, or a key worked out at the run.
export type ReadPath = readonly (string | null)[]

const BINDING = new Set(['all', 'exists', 'exists_one', 'filter', 'map'])
const isNode = (value: unknown): value is ASTNode =>
  typeof value === 'object' && value !== null && 'op' in value && 'args' in value
const nodesIn = (value: unknown): readonly ASTNode[] =>
  isNode(value) ? [value] : Array.isArray(value) ? value.flatMap(nodesIn) : []

export function pathsRead(source: string, name: string): readonly ReadPath[] {
  const found: ReadPath[] = []
  const walk = (node: ASTNode, below: ReadPath): void => {
    if (node.op === 'id') {
      if (node.args === name) found.push(below)
    } else if (node.op === '.') walk(node.args[0], [node.args[1], ...below])
    else if (node.op === '[]') {
      const [from, key] = node.args
      const step = key.op === 'value' && typeof key.args === 'string' ? key.args : null
      walk(from, [step, ...below])
      walk(key, [])
    } else if (node.op === 'rcall' && BINDING.has(node.args[0])) {
      const [, over, [bound, ...inside]] = node.args
      walk(over, [])
      if (bound?.op === 'id' && bound.args === name) return
      for (const each of inside) walk(each, [])
    } else for (const each of nodesIn(node.args)) walk(each, [])
  }
  walk(evaluating.parse(source).ast, [])
  return found
}

// CEL counts in integers of their own: a JSON integer goes in as one and comes back a number.
function entering(value: LoopData): unknown {
  if (typeof value === 'number') return Number.isInteger(value) ? BigInt(value) : value
  if (Array.isArray(value)) return value.map(entering)
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, entering(each)]))
  return value
}

function leaving(value: unknown): LoopData {
  if (typeof value === 'bigint') return Number(value)
  if (Array.isArray(value)) return value.map(leaving)
  if (value instanceof Map)
    return Object.fromEntries([...value].map(([key, each]) => [String(key), leaving(each)]))
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, leaving(each)]))
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return value
  throw new Error(`the expression answered a ${typeof value}, which is no loop data`)
}

/** What the expression is over the data: the one place a loop expression is evaluated. */
export function evaluateLoopExpression(
  source: string,
  data: Readonly<Record<string, LoopData>>,
): Outcome<LoopData, string> {
  try {
    let run = parsed.get(source)
    if (run === undefined) {
      run = evaluating.parse(source)
      parsed.set(source, run)
    }
    const names = Object.fromEntries(
      Object.entries(data).map(([name, each]) => [name, entering(each)]),
    )
    return succeed(leaving(run(names)))
  } catch (error) {
    return fail(firstLine(error))
  }
}
