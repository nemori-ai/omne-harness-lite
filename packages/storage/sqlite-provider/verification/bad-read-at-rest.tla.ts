import { Leases, type KeptLease } from '../src/leases.ts'

// A read that claims nothing: a unit let go by its last holder has no answer, though nothing disturbs the read.
const UNIT = 'session/one'
const disk = new Map<string, KeptLease>()
const leases = new Leases({
  book: { read: () => disk, write: (domain, kept) => void disk.set(domain, kept) },
})
const w1 = { id: 'w1' }
let written = false
let resting = false
let at: 'idle' | 'read' | 'unavailable' = 'idle'

export const w1Writes = () => {
  if (written) return
  leases.open(UNIT, 'w1', w1)
  written = true
}

export const w1LetsGo = () => {
  if (!written || resting) return
  leases.close(UNIT, w1)
  resting = true
}

export const readerOnlyAsks = () => {
  if (!written || at !== 'idle') return
  at = leases.ownerOf(UNIT)?.live === true ? 'read' : 'unavailable'
}

export const invWrittenUnitIsAnswered = () => at !== 'unavailable'
