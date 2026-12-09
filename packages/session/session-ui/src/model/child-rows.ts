import { sessionName, type ListedSession } from './session-list.ts'

export type ChildRow = Readonly<{ session: string; title: string; open: boolean }>
/** Rows sent from one stop when two or more were, under that stop; a row on its own has no stop over it. */
export type ChildGroup = Readonly<{ station: string | null; rows: readonly ChildRow[] }>

const MOST_OPEN = 2

type Arrangement = Readonly<{
  children: readonly ListedSession[]
  sent: ReadonlyMap<string, string>
  running: ReadonlyMap<string, boolean>
  toggled: ReadonlyMap<string, boolean>
}>

/** Whether a row is open: as the person set it; else while it runs, when few run. */
function openness({ children, running, toggled }: Arrangement): (session: string) => boolean {
  const few = children.filter(child => running.get(child.session) === true).length <= MOST_OPEN
  return session => toggled.get(session) ?? (few && running.get(session) === true)
}

/** The stop over each child: the one that sent it, when it sent two or more of them. */
function sharedStops({ children, sent }: Arrangement): (session: string) => string | null {
  const from = new Map<string, number>()
  for (const child of children) {
    const station = sent.get(child.session)
    if (station !== undefined) from.set(station, (from.get(station) ?? 0) + 1)
  }
  return session => {
    const station = sent.get(session)
    return station !== undefined && (from.get(station) ?? 0) > 1 ? station : null
  }
}

/** The sessions a session sent out, as rows: those one stop sent together under it, at the place of the first. */
export function arrangeChildren(arrangement: Arrangement): readonly ChildGroup[] {
  const open = openness(arrangement)
  const over = sharedStops(arrangement)
  const groups: { station: string | null; rows: ChildRow[] }[] = []
  for (const child of arrangement.children) {
    const row = { session: child.session, title: sessionName(child), open: open(child.session) }
    const station = over(child.session)
    const group = station === null ? undefined : groups.find(held => held.station === station)
    if (group === undefined) groups.push({ station, rows: [row] })
    else group.rows.push(row)
  }
  return groups
}
