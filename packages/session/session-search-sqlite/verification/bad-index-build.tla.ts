import { standingOf, type BegunUnder, type Found } from '../src/standing.ts'

/** Must fail: a build is gone on with whatever rules it was begun under. The index of one tenant across an upgrade that changes the text rules, a restart of the machine and a file that is lost. Between any two steps of the follower and of a search, the log may grow and any of these may happen. */
type Built = Readonly<{ generation: number; covered: number; rules: string }>
const LOG = 2
const goesOn = (begun: BegunUnder, at: BegunUnder) => Math.abs(begun.boot - at.boot) <= 1
const now = (): BegunUnder => ({ boot, rules })

let rules = 'old'
let boot = 0
let head = 1
let issued = 1
let current: Built | null = { generation: 1, covered: 0, rules: 'old' }
let lost = false
let building: (Built & BegunUnder) | null = null
let faults: string[] = []
const fault = (what: string) => {
  if (!faults.includes(what)) faults = [...faults, what]
}

const found = (): Found => {
  if (current === null) return { kind: 'none' }
  if (lost) return { kind: 'unreadable', diagnostic: 'lost' }
  return current.rules === rules
    ? { kind: 'sound', generation: current.generation }
    : { kind: 'outdated' }
}
const underWay = () => (building !== null && goesOn(building, now()) ? building : null)
const standing = () => standingOf(found(), underWay()?.generation ?? null)

export const doGrows = () => {
  if (head < LOG) head += 1
}
export const doUpgrades = () => {
  rules = 'new'
}
export const doMachineRestarts = () => {
  if (boot === 0) boot = 2
}
export const doLosesTheFile = () => {
  if (current !== null) lost = true
}
/** One step of the follower: a row and its cover, a build begun, or a build adopted. Whatever is not ready is built, beside what is there. */
export const doFollows = () => {
  if (standing().kind === 'ready') {
    if (current!.covered < head) current = { ...current!, covered: current!.covered + 1 }
    return
  }
  const begun = underWay()
  if (begun === null) {
    if (issued > 4) return
    issued += 1
    building = { generation: issued, covered: 0, ...now() }
    return
  }
  if (begun.rules !== rules) return fault('rows of two rules in one file')
  if (begun.boot !== boot) return fault('a build the restart may have torn is gone on with')
  if (begun.covered < head) building = { ...begun, covered: begun.covered + 1 }
  else {
    current = { generation: begun.generation, covered: head, rules }
    building = null
    lost = false
  }
}
export const doSearches = () => {
  const state = standing()
  if (state.kind === 'broken') {
    if (!lost) fault('unavailable while nothing is lost')
    return
  }
  const read = state.kind === 'absent' ? null : state.generation
  if (read === null) return
  if (read !== current?.generation) fault('reads a generation that is not the current one')
  if (current?.rules !== rules) fault('reads rows of other rules')
}

export const invNothingWentWrong = () => faults.length === 0
/** Whatever happened, a build under way is one the follower can write to. */
export const invABuildCanBeFinished = () => {
  const begun = underWay()
  return begun === null || (begun.rules === rules && begun.boot === boot)
}
export const invACoverIsWithinTheLog = () => (current?.covered ?? 0) <= head
