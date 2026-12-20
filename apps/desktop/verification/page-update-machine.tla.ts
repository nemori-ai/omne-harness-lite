import {
  UPDATE_START,
  stepUpdate,
  type Update,
  type UpdateEvent,
} from '../src/main/page-update-machine.ts'

const V1 = { version: '1.0.0', digest: 'd1', url: 'u1' }
const V2 = { version: '2.0.0', digest: 'd2', url: 'u2' }

let update: Update = UPDATE_START
let serving: 'd1' | 'd2' = 'd1'
let steps = 0

const apply = (event: UpdateEvent) => {
  steps += 1
  update = stepUpdate(update, event).update
}

export const doListedServingV1 = () => {
  if (steps >= 5) return
  serving = 'd1'
  apply({ kind: 'listed', versions: [V1, V2], serving: 'd1' })
}

export const doDownloadedV2 = () => {
  if (steps >= 5 || update.state.kind !== 'downloading') return
  apply({ kind: 'downloaded', offered: V2 })
}

export const doTriedOkV2 = () => {
  if (steps >= 5 || update.state.kind !== 'trying') return
  apply({ kind: 'tried-ok', offered: V2 })
}

export const doListedServingV2 = () => {
  if (steps >= 5) return
  serving = 'd2'
  apply({ kind: 'listed', versions: [V1, V2], serving: 'd2' })
}

export const invNeverOfferAlreadyServingVersion = () =>
  update.state.kind === 'unknown' || update.state.offered.digest !== serving
