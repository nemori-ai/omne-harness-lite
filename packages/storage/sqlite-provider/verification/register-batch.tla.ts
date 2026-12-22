import {
  precheckRegisterBatch,
  settleRegisterBatch,
  type RegisterBatchItem,
} from '../src/worker/register-batch.ts'
import type { RegistrationSpec } from '../src/worker/protocol.ts'

const scope = { kind: 'tenant', tenant: 'tenant-a' } as const
const specA: RegistrationSpec = {
  scope,
  combinationVersion: 'v1',
  manifestDigest: 'a'.repeat(64),
  participants: ['ledger'],
}
const conflictingA: RegistrationSpec = { ...specA, manifestDigest: 'c'.repeat(64) }
const items: readonly RegisterBatchItem[] = [
  { spec: specA, stored: undefined },
  { spec: specA, stored: undefined },
  { spec: conflictingA, stored: undefined },
]

let stage = 0
let paused = false
let pauseCalls = 0
let resumeCalls = 0
let schema = 0
let readers = 1
let writes = 0
let freshCount = 0
let conflictIsolated = false
let badMigration = false
let violation = false

export const decide = () => {
  if (stage !== 0) return
  const precheck = precheckRegisterBatch(items)
  freshCount = precheck.fresh.length
  const pending = settleRegisterBatch(precheck, { kind: 'migration_pending' })
  const done = settleRegisterBatch(precheck, { kind: 'registered' })
  conflictIsolated =
    pending.replies[0]?.kind === 'migration_pending' &&
    pending.replies[1]?.kind === 'migration_pending' &&
    pending.replies[2]?.kind === 'conflict' &&
    done.replies[0]?.kind === 'registered' &&
    done.replies[1]?.kind === 'registered' &&
    done.replies[2]?.kind === 'conflict'
  stage = 1
}

export const pauseReaders = () => {
  if (stage !== 1 || paused) return
  paused = true
  pauseCalls += 1
  readers = 0
  schema += 1
  stage = 2
}

export const runMigration = () => {
  if (stage !== 2 || !paused) return
  if (badMigration) {
    writes = 0
  } else {
    writes = freshCount
  }
  stage = 3
}

export const resumeReaders = () => {
  if (!paused || stage !== 3) return
  paused = false
  resumeCalls += 1
  readers = 1
  stage = 4
}

export const invAtMostOnePause = () => pauseCalls <= 1

export const invPausedRetiresReaders = () => !paused || readers === 0

export const invSchemaMatchesPause = () => schema === pauseCalls

export const invResumeBalanced = () => paused || resumeCalls === pauseCalls

export const invConflictIsolatedAndDuplicateOnce = () =>
  stage === 0 || (conflictIsolated && freshCount === 1)

export const invNoWritesOnRollback = () => !badMigration || writes === 0

export const invNoViolation = () => !violation
