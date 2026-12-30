import type { LoopNodeCatalog } from './loop-catalog.ts'
import type { LoopData } from './loop-record.ts'

/** The model and the effort one step runs on, as the caller of a graph names them. */
export type LoopStepModel = Readonly<{ model?: string | undefined; effort?: string | undefined }>

type Dict = Readonly<Record<string, LoopData>>
type Step = Readonly<{ path: string; kind: string; fields: LoopNodeCatalog[string]['fields'] }>

const isDict = (value: LoopData | undefined): value is Dict =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const EFFORT_FIELDS = ['effort', 'reasoningEffort'] as const
const effortField = ({ fields }: Step) => EFFORT_FIELDS.find(name => fields[name] !== undefined)

/** Every step of a graph that takes a model, by its place: the names of the nodes down to it, joined by a point. */
function stepsOf(catalog: LoopNodeCatalog, region: LoopData | undefined, at = ''): readonly Step[] {
  const nodes = isDict(region) && isDict(region['nodes']) ? region['nodes'] : {}
  return Object.entries(nodes).flatMap(([name, node]) => {
    if (!isDict(node)) return []
    const kind = String(node['kind'])
    const fields = catalog[kind]?.fields ?? {}
    const own = fields['model'] === undefined ? [] : [{ path: at + name, kind, fields }]
    return [...own, ...stepsOf(catalog, node['body'], `${at}${name}.`)]
  })
}

function written(region: Dict, path: readonly string[], set: Dict): Dict {
  const [name = '', ...rest] = path
  const nodes = region['nodes'] as Dict
  const node = nodes[name] as Dict
  const next =
    rest.length === 0
      ? { ...node, ...set }
      : { ...node, body: written(node['body'] as Dict, rest, set) }
  return { ...region, nodes: { ...nodes, [name]: next } }
}

type Setting = Readonly<{ set: Dict }> | Readonly<{ problem: string }>

const literal = (name: string, value: string | undefined): Dict =>
  value === undefined ? {} : { [name]: JSON.stringify(value) }

function settingOf(steps: readonly Step[], path: string, asked: LoopStepModel): Setting {
  const step = steps.find(each => each.path === path)
  if (step === undefined) {
    const told = steps.map(each => `${each.path} (${each.kind})`).join(', ')
    const which = told === '' ? 'this workflow has none' : `those that do: ${told}`
    return { problem: `models.${path}: no step of that name takes a model; ${which}` }
  }
  const effort = effortField(step)
  if (asked.effort !== undefined && effort === undefined)
    return { problem: `models.${path}: a ${step.kind} step takes no effort` }
  return { set: { ...literal('model', asked.model), ...literal(effort ?? '', asked.effort) } }
}

/** A graph with the models its caller names for its steps, in place of those it was written with; or what is wrong. */
export function withStepModels(
  catalog: LoopNodeCatalog,
  graph: LoopData,
  models: Readonly<Record<string, LoopStepModel>>,
): Readonly<{ graph: LoopData }> | Readonly<{ problems: readonly string[] }> {
  const steps = stepsOf(catalog, graph)
  const settings = Object.entries(models).map(
    ([path, asked]) => [path, settingOf(steps, path, asked)] as const,
  )
  const problems = settings.flatMap(([, setting]) =>
    'problem' in setting ? [setting.problem] : [],
  )
  if (problems.length > 0) return { problems }
  return {
    graph: settings.reduce<LoopData>(
      (made, [path, setting]) =>
        'set' in setting ? written(made as Dict, path.split('.'), setting.set) : made,
      graph,
    ),
  }
}
