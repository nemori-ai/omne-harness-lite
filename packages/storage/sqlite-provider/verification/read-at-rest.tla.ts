// The steps of a read of a unit (`unitStorage.read`, `heldReads`) between its awaits, over the real lease ledger:
// w2 reads; w1 and w3 claim, let go, fall and come back in between.
import { Leases, type KeptLease } from '../src/leases.ts'

const UNIT = 'session/one'
const ENV_MOVES = 3
const disk = new Map<string, KeptLease>()
const leases = new Leases({
  book: { read: () => disk, write: (domain, kept) => void disk.set(domain, kept) },
})
const holders = { w1: { id: 'w1' }, w2: { id: 'w2' }, w3: { id: 'w3' } }
type Name = keyof typeof holders

let up = { w1: true, w3: true }
let locked: Name[] = []
let at: 'idle' | 'claims' | 'asks' | 'read' | 'unavailable' = 'idle'
let asked: Name | null = null
let moves = 0
let movedInside = false
let doubleLock = false
let unreachable = false
let readWithoutLock = false

const lockOf = (name: Name) => {
  if (locked.includes(name)) return
  if (locked.length > 0) doubleLock = true
  locked = [...locked, name]
}
const claims = (name: Name) => {
  const answer = leases.open(UNIT, name, holders[name])
  if (answer.kind === 'opened') lockOf(name)
  return answer
}
const moved = () => {
  moves += 1
  if (at === 'claims' || at === 'asks') movedInside = true
}

const other = (name: 'w1' | 'w3') => ({
  claims: () => {
    if (moves >= ENV_MOVES || !up[name] || locked.includes(name)) return
    claims(name)
    moved()
  },
  letsGo: () => {
    if (moves >= ENV_MOVES || !locked.includes(name)) return
    locked = locked.filter(each => each !== name)
    leases.close(UNIT, holders[name])
    moved()
  },
  falls: () => {
    if (moves >= ENV_MOVES || !up[name]) return
    up = { ...up, [name]: false }
    locked = locked.filter(each => each !== name)
    leases.drop(holders[name])
    moved()
  },
  returns: () => {
    if (moves >= ENV_MOVES || up[name]) return
    up = { ...up, [name]: true }
    moved()
  },
})

export const w1Claims = other('w1').claims
export const w1LetsGo = other('w1').letsGo
export const w1Falls = other('w1').falls
export const w1Returns = other('w1').returns
export const w3Claims = other('w3').claims
export const w3LetsGo = other('w3').letsGo

export const readerAsksWhose = () => {
  if (at !== 'idle') return
  const owner = leases.ownerOf(UNIT)
  asked = owner?.live === true ? (owner.owner as Name) : null
  at = asked === null ? 'claims' : 'asks'
}

export const readerClaims = () => {
  if (at !== 'claims') return
  const held = claims('w2')
  asked = held.kind === 'held' ? (held.owner as Name) : null
  at = held.kind === 'opened' ? 'read' : 'asks'
  if (at === 'read' && !locked.includes('w2')) readWithoutLock = true
}

export const holderAnswers = () => {
  if (at !== 'asks' || asked === null || asked === 'w2') return
  if (!up[asked]) {
    unreachable = true
    at = 'unavailable'
    return
  }
  at = locked.includes(asked) || claims(asked).kind === 'opened' ? 'read' : 'unavailable'
  if (at === 'read' && !locked.includes(asked)) readWithoutLock = true
}

export const invOneLock = () => !doubleLock && locked.length <= 1
export const invUndisturbedReadIsAnswered = () => at !== 'unavailable' || movedInside || unreachable
export const invReadIsUnderTheLockOfWhoAnswers = () => !readWithoutLock
