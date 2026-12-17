import { type CategoryDisplay, type JudgeContext } from '@omne-harness/assets'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { summaryProblem } from './judge-definition.ts'
import { loopGraphGuide } from './loop-authoring.ts'
import type { LoopNodeCatalog } from './loop-catalog.ts'
import { parseLoopGraph } from './loop-check.ts'
import type { LoopGraph } from './loop-graph.ts'
import { freezeDeep, isPlain, loopGraphProblemText, plainOf, unread } from './loop-definition.ts'
import { LOOP_NAME } from './loop-name.ts'
import type { LoopData } from './loop-record.ts'

export const WORKFLOW_FILE = 'WORKFLOW.md'
export const WORKFLOW_GRAPH_FILE = 'workflow.json'

export type WorkflowShape = Readonly<Record<string, unknown>>

export type WorkflowDefinition = Readonly<{
  name: string
  summary: string
  description: string
  graph: LoopData
  input: WorkflowShape | null
  outcome: WorkflowShape | null
}>

/** What the owner of the category gives: the kinds of node a workflow has, what else it refuses in a graph, and which shapes it takes. */
export type WorkflowRules = Readonly<{
  catalog: LoopNodeCatalog
  graphDefects(graph: LoopGraph): readonly string[]
  shapeDefect(shape: WorkflowShape, of: 'input' | 'outcome'): string | null
}>

export type WorkflowDefinitionRefusal =
  | 'invalid-name'
  | 'name-mismatch'
  | 'invalid-summary'
  | 'invalid-description'
  | 'invalid-graph'
  | 'invalid-shape'
  | 'unknown-field'

export type WorkflowDefinitionProblem = Readonly<{
  code: WorkflowDefinitionRefusal
  reason: string
}>

type Decoded<Value> = Outcome<Value, WorkflowDefinitionProblem>

const BODY_KEYS = ['name', 'summary', 'description', 'graph', 'input', 'outcome', 'manifest']
const problem = (code: WorkflowDefinitionRefusal, reason: string): Decoded<never> =>
  fail({ code, reason })

function nameOf(value: unknown, context?: JudgeContext): Decoded<string> {
  if (typeof value !== 'string' || !LOOP_NAME.test(value))
    return problem(
      'invalid-name',
      `name ${JSON.stringify(value)} is not letters, digits, - and _ starting with a letter`,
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

function shapeOf(
  rules: WorkflowRules,
  value: unknown,
  of: 'input' | 'outcome',
): Decoded<WorkflowShape | null> {
  if (value === undefined) return succeed(null)
  if (!isPlain(value))
    return problem('invalid-shape', `${of} is not a shape: a JSON Schema written as a mapping`)
  const defect = rules.shapeDefect(value, of)
  return defect === null ? succeed(value) : problem('invalid-shape', defect)
}

function graphOf(rules: WorkflowRules, value: unknown): Decoded<LoopData> {
  const parsed = parseLoopGraph(value, rules.catalog)
  const said =
    'ok' in parsed ? rules.graphDefects(parsed.ok) : parsed.failure.map(loopGraphProblemText)
  if (said.length === 0) return succeed(value as LoopData)
  return problem('invalid-graph', `${WORKFLOW_GRAPH_FILE}: ${said.join('; ')}`)
}

/** The definition a workflow definition body holds, checked by the rules of the owner of the category. */
export function decodeWorkflowDefinition(
  rules: WorkflowRules,
  body: unknown,
  context?: JudgeContext,
): Decoded<WorkflowDefinition> {
  const plain = plainOf(body)
  if (plain === undefined) return problem('unknown-field', 'the body is not an object')
  const extra = unread(plain, BODY_KEYS)
  if (extra !== undefined) return problem('unknown-field', `the body has the field "${extra}"`)
  const name = nameOf(plain['name'], context)
  if (!('ok' in name)) return name
  const summary = summaryOf(plain['summary'])
  if (!('ok' in summary)) return summary
  const description = plain['description'] ?? ''
  if (typeof description !== 'string')
    return problem('invalid-description', 'the description is not text')
  const input = shapeOf(rules, plain['input'], 'input')
  if (!('ok' in input)) return input
  const outcome = shapeOf(rules, plain['outcome'], 'outcome')
  if (!('ok' in outcome)) return outcome
  const graph = graphOf(rules, plain['graph'])
  if (!('ok' in graph)) return graph
  return succeed(
    freezeDeep({
      name: name.ok,
      summary: summary.ok,
      description,
      graph: graph.ok,
      input: input.ok,
      outcome: outcome.ok,
    }),
  )
}

export function workflowDefinitionCategoryDisplay(rules: WorkflowRules): CategoryDisplay {
  return Object.freeze({
    title: '工作流定义',
    summary: '一张编排好的图：按名字发起一次，或在别的图里当一步用。',
    when: '几步活的次序是定死的、不需要 agent 每次自己决定时，做这一类。',
    trial: '发布之后按它的名字发起一次，Dispatch 里看得到它走到了哪一步。',
    creation: `一个目录，根下 ${WORKFLOW_FILE} 与 ${WORKFLOW_GRAPH_FILE}：${WORKFLOW_FILE} 的头部写名字、说明与可缺的输入形状、结局形状，${WORKFLOW_GRAPH_FILE} 是环图。`,
    authoring: [
      `A workflow definition is a directory with ${WORKFLOW_FILE} and ${WORKFLOW_GRAPH_FILE}. ${WORKFLOW_FILE}, whole and minimal:`,
      '---',
      'name: triage',
      'summary: Sorts the items it is given and says which need a person.',
      'input: { type: object, properties: { items: { type: array, items: { type: string } } }, required: [items], additionalProperties: false }',
      '---',
      `and ${WORKFLOW_GRAPH_FILE} beside it, the graph:`,
      '{ "start": "take", "vars": { "given": null }, "nodes": {',
      '  "take": { "kind": "take", "exits": { "taken": { "set": { "given": "answer" }, "to": "end" } } },',
      '  "end": { "kind": "finish", "reply": "\'sorted\'", "exits": { "vetoed": { "to": "end", "back": "budget" } } } } }',
      ...loopGraphGuide(rules.catalog),
      'input and outcome are optional JSON Schemas of an object. With input, a run is given JSON text that fits it; with outcome, the last reply of the run is JSON text that fits it.',
      'In multi-agent graphs (such as writer + reviewer loops), prefer mode "spawn" on agent nodes so each step runs as a clean child session, and route review outcomes with tolerant checks (for example decide, or answer.data.report.contains("APPROVED") with any non-approved report falling through to the bounded revision route rather than a hard fail node) so minor wording differences do not abort the workflow. Wait for a test DynamicWorkflow run to finish before reporting the output.',
      'Publishing checks the whole graph and refuses it with every node and exit that is wrong. Published, DynamicWorkflow run starts it by its name, and a workflow node of another graph runs it as one step.',
    ].join('\n'),
  })
}
