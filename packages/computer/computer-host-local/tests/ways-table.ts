// What is known of every way of acting on every sort of surface. `quiet`: it takes nothing the person has, and has to be
// seen often enough to be called so (`node tests/ways-table.ts <file of the counts>`); `none`: there is no such way;
// `unproven`: it may be gone, watched like every other, and was not seen to do what it is for.
import { readFileSync } from 'node:fs'
import type { Cell } from '@omne-harness/computer/testing'

type Known = 'quiet' | 'unproven' | 'none'
export const WAYS: Readonly<Record<Cell, Known>> = {
  'native click': 'quiet',
  'native type': 'quiet',
  'native key': 'quiet',
  'native pick': 'quiet',
  'native set': 'quiet',
  'native select': 'quiet',
  'native rows': 'quiet',
  'native action': 'quiet',
  'native menu': 'quiet',
  // Only on the screen of the agents, where the keys of the person are kept from it: `real-own-menus.spec.ts` counts these.
  'native menu-of': 'unproven',
  'native hover': 'unproven',
  'native scroll': 'quiet',
  'native window': 'quiet',
  'native drag': 'quiet',
  'native file': 'quiet',
  // What comes up for it is put back, and it is not done there again: `real-own-asleep.spec.ts`.
  'native wake': 'unproven',
  'swiftui click': 'quiet',
  'swiftui type': 'quiet',
  'swiftui key': 'quiet',
  'swiftui pick': 'quiet',
  'swiftui set': 'quiet',
  'swiftui select': 'quiet',
  'swiftui rows': 'quiet',
  'swiftui action': 'quiet',
  'swiftui menu': 'quiet',
  'swiftui menu-of': 'unproven',
  'swiftui hover': 'unproven',
  'swiftui scroll': 'quiet',
  'swiftui window': 'quiet',
  'swiftui drag': 'quiet',
  'page click': 'quiet',
  'page type': 'quiet',
  'page key': 'quiet',
  'page pick': 'quiet',
  // The engine there is tells neither whether a box is ticked nor takes a value; another may.
  'page set': 'unproven',
  'page select': 'quiet',
  // In a page rows are clicked with the key held.
  'page rows': 'none',
  'page action': 'quiet',
  'page menu': 'quiet',
  'page menu-of': 'unproven',
  'page hover': 'unproven',
  'page scroll': 'quiet',
  'page window': 'quiet',
  'page drag': 'quiet',
  'picture click': 'quiet',
  'picture type': 'quiet',
  'picture drag': 'quiet',
  'picture menu-of': 'unproven',
  'picture hover': 'unproven',
  // The rest name an element, or none at all.
  'picture key': 'none',
  'picture pick': 'none',
  'picture set': 'none',
  'picture select': 'none',
  'picture rows': 'none',
  'picture action': 'none',
  'picture menu': 'none',
  'picture scroll': 'none',
  'picture window': 'none',
}

/** One count of `real-certify.spec.ts`. `void`: the person was at the pointer meanwhile, so it proves nothing. */
export type Count = Readonly<{
  app: string
  void: boolean
  cells: Readonly<Partial<Record<Cell, number>>>
  off: Readonly<Record<string, string>>
  disturbances: readonly unknown[]
}>
const [A_WAY, IN_APPS, A_CELL, IN_ALL] = [100, 3, 20, 300]

/** What keeps the table from being true by these counts; nothing when it is. */
export function lacking(counts: readonly Count[]): readonly string[] {
  const good = counts.filter(count => !count.void)
  const of = (cell: Cell, app?: string) =>
    good
      .filter(count => app === undefined || count.app === app)
      .reduce((sum, { cells }) => sum + (cells[cell] ?? 0), 0)
  const quiet = (Object.keys(WAYS) as Cell[]).filter(cell => WAYS[cell] === 'quiet')
  const apps = [...new Set(good.map(({ app }) => app))]
  const kinds = [...new Set(quiet.map(cell => cell.split(' ')[1]!))]
  const total = quiet.reduce((sum, cell) => sum + of(cell), 0)
  return [
    ...good.flatMap(({ app, off, disturbances }) =>
      disturbances.length + Object.keys(off).length === 0
        ? []
        : [`${app}: ${JSON.stringify({ off, disturbances })}`],
    ),
    ...quiet
      .filter(cell => of(cell) < A_CELL)
      .map(cell => `${cell}: ${String(of(cell))} of ${String(A_CELL)}`),
    ...kinds.flatMap(kind => {
      const cells = quiet.filter(cell => cell.endsWith(` ${kind}`))
      const all = cells.reduce((sum, cell) => sum + of(cell), 0)
      const inApps = apps.filter(app => cells.some(cell => of(cell, app) > 0)).length
      // A window of each sort is of another application here, and some ways are gone on fewer sorts.
      const wanted = cells.some(cell => cell.startsWith('picture'))
        ? IN_APPS
        : Math.min(IN_APPS, cells.length)
      return all >= A_WAY && inApps >= wanted
        ? []
        : [`${kind}: ${String(all)} of ${String(A_WAY)}, in ${String(inApps)} applications`]
    }),
    ...(total < IN_ALL ? [`${String(total)} of ${String(IN_ALL)} in all`] : []),
  ]
}

if (import.meta.main) {
  const rows = readFileSync(process.argv[2]!, 'utf8').trim().split('\n')
  const left = lacking(rows.map(row => JSON.parse(row) as Count))
  process.stdout.write(left.length === 0 ? 'the table holds\n' : `${left.join('\n')}\n`)
  process.exitCode = left.length === 0 ? 0 : 1
}
