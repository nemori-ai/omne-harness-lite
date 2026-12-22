import {
  precheckRegisterBatch,
  settleRegisterBatch,
  type RegisterBatchItem,
} from '../src/worker/register-batch.ts'
import type { RegistrationSpec } from '../src/worker/protocol.ts'

const scope = { kind: 'tenant', tenant: 'tenant-a' } as const
const spec: RegistrationSpec = {
  scope,
  combinationVersion: 'v1',
  manifestDigest: 'a'.repeat(64),
  participants: ['ledger'],
}
const items: readonly RegisterBatchItem[] = [{ spec, stored: undefined }]

let readers = 1
let wroteWithoutPause = false
let done = false

export const writeWithoutPause = () => {
  if (done) return
  const precheck = precheckRegisterBatch(items)
  settleRegisterBatch(precheck, { kind: 'registered' })
  wroteWithoutPause = true
  done = true
}

export const invNoWritesWhileReadersActive = () => !wroteWithoutPause || readers === 0
