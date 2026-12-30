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

/** A graph with the models its caller names for its steps, in place of those it was written with; or what is wrong. */
export function withStepModels(
  catalog: LoopNodeCatalog,
  graph: LoopData,
  models: Readonly<Record<string, LoopStepModel>>,
): Readonly<{ graph: LoopData }> | Readonly<{ problems: readonly string[] }> {
  const steps = stepsOf(catalog, graph)
  const told = steps.map(({ path, kind }) => `${path} (${kind})`).join(', ')
  const problems: string[] = []
  let set = graph
  for (const [path, { model, effort }] of Object.entries(models)) {
    const step = steps.find(each => each.path === path)
    if (step === undefined) {
      problems.push(
        `models.${path}: no step of that name takes a model; ${told === '' ? 'this workflow has none' : `those that do: ${told}`}`,
      )
      continue
    }
    const field = effortField(step)
    if (effort !== undefined && field === undefined) {
      problems.push(`models.${path}: a ${step.kind} step takes no effort`)
      continue
    }
    set = written(set as Dict, path.split('.'), {
      ...(model === undefined ? {} : { model: JSON.stringify(model) }),
      ...(effort === undefined || field === undefined ? {} : { [field]: JSON.stringify(effort) }),
    })
  }
  return problems.length === 0 ? { graph: set } : { problems }
}
