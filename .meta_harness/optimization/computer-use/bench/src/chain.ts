/** What one step goes through, in order. The first link that breaks is where the step was lost. */
export const LINKS = [
  'present',
  'observed',
  'delivered',
  'chosen',
  'routed',
  'revalidated',
  'sent',
  'received',
  'changed',
  'judged',
] as const
export type Link = (typeof LINKS)[number]

export type Evidence = 'held' | 'broken'

/** One step of a run. A link with no entry has no evidence, which is not the same as having held. */
export type Step = Readonly<{
  id: string
  cell: string
  links: Readonly<Partial<Record<Link, Evidence>>>
  /** The later step that made good what this one lost. */
  recoveredBy?: string
}>

export type Break =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'broken'; link: Link }>
  | Readonly<{ kind: 'no-evidence'; link: Link }>

/** Walks the chain in order. Missing evidence stops the walk: what lies behind it is never blamed. */
export function breakOf(step: Step): Break {
  for (const link of LINKS) {
    const evidence = step.links[link]
    if (evidence === undefined) return { kind: 'no-evidence', link }
    if (evidence === 'broken') return { kind: 'broken', link }
  }
  return { kind: 'none' }
}

/** What stopped a run before the chain is even looked at. */
export type Fault = 'rig' | 'task' | 'check'

export type Run = Readonly<{
  task: string
  passed: boolean
  fault?: Fault
  steps: readonly Step[]
}>

export type Cause =
  | Readonly<{ kind: 'passed' }>
  | Readonly<{ kind: 'fault'; fault: Fault }>
  | Readonly<{ kind: 'link'; link: Link; step: string; cell: string }>
  | Readonly<{ kind: 'no-evidence'; link: Link; step: string }>
  | Readonly<{ kind: 'planning' }>

/** A loss counts as made good only by a step that came after it. */
function checked(steps: readonly Step[]): readonly Step[] {
  const places = new Map(steps.map((step, at) => [step.id, at]))
  if (places.size !== steps.length) throw new Error('two steps share an id')
  steps.forEach((step, at) => {
    if (step.recoveredBy !== undefined && !((places.get(step.recoveredBy) ?? -1) > at))
      throw new Error(`${step.id} was not made good by a later step`)
  })
  return steps
}

/** The one main cause of a run: its first loss that no later step made good. Every step sound means the plan was wrong. */
export function causeOf(run: Run): Cause {
  if (run.fault !== undefined) return { kind: 'fault', fault: run.fault }
  if (run.passed) return { kind: 'passed' }
  if (run.steps.length === 0) return { kind: 'no-evidence', link: LINKS[0], step: '' }
  for (const step of checked(run.steps)) {
    if (step.recoveredBy !== undefined) continue
    const found = breakOf(step)
    if (found.kind === 'broken')
      return { kind: 'link', link: found.link, step: step.id, cell: step.cell }
    if (found.kind === 'no-evidence')
      return { kind: 'no-evidence', link: found.link, step: step.id }
  }
  return { kind: 'planning' }
}

export type Budget = Readonly<{
  runs: number
  passed: number
  planning: number
  faults: Readonly<Partial<Record<Fault, number>>>
  links: Readonly<Partial<Record<Link, number>>>
  noEvidence: Readonly<Partial<Record<Link, number>>>
  cells: Readonly<Record<string, number>>
  /** Losses that a later step made good. They cost time and belong to no run's cause. */
  recovered: Readonly<Partial<Record<Link, number>>>
}>

const tally = <Key extends string>(keys: readonly Key[]): Partial<Record<Key, number>> => {
  const counted: Partial<Record<Key, number>> = {}
  for (const key of keys) counted[key] = (counted[key] ?? 0) + 1
  return counted
}

/** The error budget: every run lands in exactly one place, so the parts add up to the whole. */
export function budgetOf(runs: readonly Run[]): Budget {
  const causes = runs.map(causeOf)
  const recovered = runs
    .flatMap(run => checked(run.steps))
    .filter(step => step.recoveredBy !== undefined)
    .map(breakOf)
    .filter(found => found.kind === 'broken')
  const lost = causes.filter(cause => cause.kind === 'link')
  return {
    runs: runs.length,
    passed: causes.filter(cause => cause.kind === 'passed').length,
    planning: causes.filter(cause => cause.kind === 'planning').length,
    faults: tally(causes.filter(cause => cause.kind === 'fault').map(cause => cause.fault)),
    links: tally(lost.map(cause => cause.link)),
    noEvidence: tally(
      causes.filter(cause => cause.kind === 'no-evidence').map(cause => cause.link),
    ),
    cells: tally(lost.map(cause => `${cause.cell} / ${cause.link}`)) as Record<string, number>,
    recovered: tally(recovered.map(found => found.link)),
  }
}
