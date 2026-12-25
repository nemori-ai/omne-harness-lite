import type { BackgroundCallItem, BackgroundCallsView } from './background-calls.ts'
import type { WorkspaceSelectionView } from './workspace-selection.ts'

export type LeftPlace = Readonly<{ workspace: string; instance: string; name: string }>

/** The instances a session has attached, each once; null when that was not read. */
export function placesIn(view: WorkspaceSelectionView): readonly LeftPlace[] | null {
  if (view.kind !== 'read' || view.attached === undefined) return null
  const each = view.attached.map(
    ({ workspace, instance, name }) => [instance, { workspace, instance, name }] as const,
  )
  return [...new Map(each.toReversed()).values()].toReversed()
}

export function without(
  places: readonly LeftPlace[],
  others: readonly LeftPlace[],
): readonly LeftPlace[] {
  const there = new Set(others.map(({ instance }) => instance))
  return places.filter(({ instance }) => !there.has(instance))
}

export type LeftRunning = Readonly<{
  inside: readonly Readonly<{ call: BackgroundCallItem; place: LeftPlace }>[]
  untold: readonly BackgroundCallItem[]
}>

/** What still runs in these; `untold`: what runs too, and does not say where. */
export function runningIn(view: BackgroundCallsView, places: readonly LeftPlace[]): LeftRunning {
  const calls = view.kind === 'listed' ? view.calls : []
  const running = calls.filter(({ status }) => status !== 'ended-pending')
  return {
    inside: running.flatMap(call => {
      const { openedIn } = call
      const place = places.find(
        ({ workspace, instance }) =>
          openedIn?.workspace === workspace && openedIn.instance === instance,
      )
      return place === undefined ? [] : [{ call, place }]
    }),
    untold: running.filter(({ openedIn }) => openedIn == null),
  }
}
