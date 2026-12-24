export type CapacityTab = Readonly<{
  id: string
  scope: string
  /** The person has it or locked it, or somebody watches it. */
  kept: boolean
  touched: number
  waiting: number
}>

export function idleReclaimable(tab: CapacityTab, now: number, tabIdleMs: number): boolean {
  return !tab.kept && tab.waiting === 0 && now - tab.touched >= tabIdleMs
}

export function reclaimableIds(
  tabs: readonly CapacityTab[],
  now: number,
  tabIdleMs: number,
): string[] {
  return tabs.filter(tab => idleReclaimable(tab, now, tabIdleMs)).map(tab => tab.id)
}

export function nextIdleAt(tabs: readonly CapacityTab[], tabIdleMs: number): number | undefined {
  let earliest: number | undefined
  for (const tab of tabs) {
    if (tab.kept || tab.waiting > 0) continue
    const due = tab.touched + tabIdleMs
    if (earliest === undefined || due < earliest) earliest = due
  }
  return earliest
}
