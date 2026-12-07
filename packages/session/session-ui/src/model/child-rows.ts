import { sessionName, type ListedSession } from './session-list.ts'

export type ChildRow = Readonly<{ session: string; title: string; open: boolean }>
/** Rows sent from one stop when two or more were, under that stop; a row on its own has no stop over it. */
export type ChildGroup = Readonly<{ station: string | null; rows: readonly ChildRow[] }>

const MOST_OPEN = 2

/** The sessions a session sent out, as rows: open as the person set them, else open while running and few run. */
export function arrangeChildren({
  children,
  sent,
  running,
  toggled,
}: Readonly<{
  children: readonly ListedSession[]
  sent: ReadonlyMap<string, string>
  running: ReadonlyMap<string, boolean>
  toggled: ReadonlyMap<string, boolean>
}>): readonly ChildGroup[] {
  const few = children.filter(child => running.get(child.session) === true).length <= MOST_OPEN
  const row = (child: ListedSession): ChildRow => ({
    session: child.session,
    title: sessionName(child),
    open: toggled.get(child.session) ?? (few && running.get(child.session) === true),
  })
  const from = new Map<string, number>()
  for (const child of children) {
    const station = sent.get(child.session)
    if (station !== undefined) from.set(station, (from.get(station) ?? 0) + 1)
  }
  const groups: { station: string | null; rows: ChildRow[] }[] = []
  for (const child of children) {
    const station = sent.get(child.session)
    const shared = station !== undefined && (from.get(station) ?? 0) > 1 ? station : null
    const group = shared === null ? undefined : groups.find(held => held.station === shared)
    if (group === undefined) groups.push({ station: shared, rows: [row(child)] })
    else group.rows.push(row(child))
  }
  return groups
}
