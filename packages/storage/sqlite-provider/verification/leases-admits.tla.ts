import { Leases, type KeptLease, type LeaseBook } from '../src/leases.ts'

const disk = new Map<string, KeptLease>()
const book: LeaseBook = {
  read: () => disk,
  write: (d, k) => void disk.set(d, k),
}
const leases = new Leases({ book })
const h1 = { id: 'h1' }
const h2 = { id: 'h2' }

let w2AdmittedWithoutEpochWhileOwnedByW1 = false
let step = 0

export const w1Opens = () => {
  if (step !== 0) return
  leases.open('d1', 'w1', h1)
  step = 1
}

export const w1Drops = () => {
  if (step !== 1) return
  leases.drop(h1)
  step = 2
}

export const w2TriesOpenAndCommit = () => {
  if (step !== 2) return
  leases.open('d1', 'w2', h2)
  const owner = leases.ownerOf('d1')
  const admitted = leases.admits('d1', h2, undefined)
  if (owner !== undefined && owner.owner === 'w1' && admitted)
    w2AdmittedWithoutEpochWhileOwnedByW1 = true
  step = 3
}

export const invNoUnownedCommitWhileKeptByAnother = () => !w2AdmittedWithoutEpochWhileOwnedByW1
