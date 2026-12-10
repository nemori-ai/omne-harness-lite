import type { ToolPlacement } from '@omne-harness/tool-contract'
import { UsageError } from '../local/serve-command.ts'
import type { SlotStandings } from '../slot-standing.ts'

/** What a lab daemon passes on to its workers of placing: tools taken to declare an execution, workers that tell of more calls. */
export type LabPlacing = Readonly<{
  placeable: Readonly<Record<string, string>>
  queued: Readonly<Record<string, number>>
}>

const EXECUTIONS: readonly string[] = ['pure', 'pty', 'host-files']

function pairsOf<V>(
  given: readonly string[] | undefined,
  usage: string,
  valueOf: (text: string) => V | undefined,
): Readonly<Record<string, V>> {
  const out: Record<string, V> = {}
  for (const each of given ?? []) {
    const [name = '', text = ''] = each.split('=')
    const value = name === '' ? undefined : valueOf(text)
    if (value === undefined) throw new UsageError(usage)
    out[name] = value
  }
  return out
}

const countOf = (text: string): number | undefined =>
  text !== '' && Number.isSafeInteger(Number(text)) && Number(text) >= 0 ? Number(text) : undefined

export function labPlacingOf(
  declared: readonly string[] | undefined,
  simulated: readonly string[] | undefined,
): LabPlacing {
  return {
    placeable: pairsOf(declared, '--declare-placement takes <tool>=<pure|pty|host-files>', text =>
      EXECUTIONS.includes(text) ? text : undefined,
    ),
    queued: pairsOf(simulated, '--simulate-queued takes <worker-n>=<count>', countOf),
  }
}

export function applyLabPlacing(standings: SlotStandings, placing: LabPlacing | undefined): void {
  for (const [tool, execution] of Object.entries(placing?.placeable ?? {}))
    standings.declares(tool, { resources: [], execution: execution as ToolPlacement['execution'] })
  for (const [worker, more] of Object.entries(placing?.queued ?? {}))
    standings.simulates(worker, more)
}
