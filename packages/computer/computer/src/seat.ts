import type { StepRefusal, WayOff } from '@omne-harness/computer-contract'
import type { DesktopAccount } from './account.ts'
import type { AppFacts, SeenElement } from './eyes.ts'
import type { HandStep } from './hands.ts'
import type { Timers } from './timers.ts'
import { within, type Way } from './ways.ts'

const AGAIN_MS = 1000
/** To have an application take itself for the one in use before it is sent anything: some bring their windows up for it. */
export const WAKING = 'native wake'
const CONTROL_CHARS = 120
/** An element of a page or of SwiftUI takes input another way than the rest, and what only a picture shows a third. */
type Surface = 'page' | 'swiftui' | 'picture' | 'native'
/** A way of acting on one sort of surface: what is known of it in one window is taken to hold in the next. */
export type Cell = `${Surface} ${HandStep['do']}` | 'native file' | typeof WAKING
type Control = `${Cell} · ${string}`

export function cellOf({ step, at }: Way, elements: readonly SeenElement[]): Cell {
  const isIn = (role: string) =>
    at === null ? elements.some(one => one.role === role) : within(elements, at, role) !== undefined
  const spot = 'at' in step ? step.at : 'from' in step ? step.from : undefined
  const surface: Surface =
    spot !== undefined && 'point' in spot
      ? 'picture'
      : isIn('web area')
        ? 'page'
        : isIn('hosting view')
          ? 'swiftui'
          : 'native'
  return `${surface} ${step.do}`
}
export type By = Readonly<{ cell: Cell; control?: Control }>
export function byOf(way: Way, elements: readonly SeenElement[]): By {
  const { step, at } = way
  const element = elements.find(({ id }) => id === at)
  const named = element === undefined || element.name === '' ? [] : [element.role, element.name]
  const words = [
    ...named,
    ...('path' in step ? step.path : []),
    ...(step.do === 'key' ? [...step.held, step.key] : []),
  ]
  const cell = cellOf(way, elements)
  if (words.length === 0) return { cell }
  return { cell, control: `${cell} · ${words.join(' · ').slice(0, CONTROL_CHARS)}` }
}
const OF_THE_CONTROL: ReadonlySet<string> = new Set(['clipboard', 'opened'])

/** An application as it was when a way touched the person there; another version of it or of the system is tried anew. */
export type Tried = Readonly<Pick<AppFacts, 'key' | 'version' | 'system'>>
const rowOf = ({ key, version, system }: Tried, cell: Cell | Control) =>
  JSON.stringify([cell, system, key, version])
const APPS_TO_BE_OFF_EVERYWHERE = 2

export function isOff(rows: Iterable<string>, app: Tried, cell: Cell | Control): boolean {
  const others = new Set<string>()
  for (const row of rows) {
    const [off, system, key, version] = JSON.parse(row) as readonly string[]
    if (off !== cell || system !== app.system) continue
    if (key !== app.key) others.add(key!)
    else if (version === app.version) return true
  }
  // The rest is sent all the same where one is not woken, and nearly all need it.
  if (cell === WAKING) return false
  return !cell.includes(' · ') && others.size >= APPS_TO_BE_OFF_EVERYWHERE
}

/** The ways that touched what the person has: off as soon as it is seen, and on the disk for whoever comes next. */
export class WaysOff {
  private readonly rows = new Set<string>()
  private readonly account: DesktopAccount
  private readonly timers: Timers
  over = false

  constructor(account: DesktopAccount, timers: Timers) {
    this.account = account
    this.timers = timers
  }
  read(rows: readonly string[]): void {
    for (const row of rows) this.rows.add(row)
  }
  listed(apps: readonly AppFacts[]): readonly WayOff[] {
    const rows = [...this.rows].map(row => JSON.parse(row) as readonly string[])
    const cells = [...new Set(rows.map(([cell]) => cell as Cell | Control))].sort()
    return cells.flatMap((way): readonly WayOff[] => {
      const off = apps.filter(app => this.off(app, way))
      const own = off.filter(app => this.rows.has(rowOf(app, way)))
      // Off where it touched nothing itself: it is so in every application.
      if (own.length < off.length) return [{ way, app: null }]
      return own.map(({ key, name }) => ({ way, app: { key, name } }))
    })
  }
  async reopen(way: string, app: string | null): Promise<boolean> {
    for (const row of this.rows) {
      const [cell, , key] = JSON.parse(row) as readonly string[]
      if (cell !== way || (app !== null && key !== app)) continue
      if (!(await this.account.way(row, null).catch(() => false))) return false
      this.rows.delete(row)
    }
    return true
  }
  refuses(app: Tried, { cell, control }: By): StepRefusal | undefined {
    if (this.off(app, cell)) return 'no-quiet-way'
    return control !== undefined && this.off(app, control) ? 'touches-person' : undefined
  }
  off(app: Tried, cell: Cell | Control): boolean {
    return isOff(this.rows, app, cell)
  }
  touched(app: Tried, { cell, control }: By, what: string): void {
    const off = OF_THE_CONTROL.has(what) ? control : cell
    if (off === undefined) return
    const row = rowOf(app, off)
    if (this.rows.has(row)) return
    this.rows.add(row)
    void this.write(row, what)
  }
  private async write(row: string, what: string): Promise<void> {
    // One that was opened again meanwhile is not to come back as off with whoever keeps this next.
    if (this.over || !this.rows.has(row)) return
    if (await this.account.way(row, what).catch(() => false)) return
    this.timers.after(AGAIN_MS, () => void this.write(row, what))
  }
}
