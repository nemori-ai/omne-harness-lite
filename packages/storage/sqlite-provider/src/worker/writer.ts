import { parentPort, workerData } from 'node:worker_threads'
import { openDomain, registerBatchInDomain, rollbackQuietly, type WorkerState } from './domain.ts'
import { ModuleCache } from './modules.ts'
import { runQuery } from './execute.ts'
import { runLoad, runRead } from './read-port.ts'
import { WalMaintainer } from './wal.ts'
import { GroupRunner, isCommitJob, type Queued } from './group.ts'
import type {
  InternalErrorReply,
  SettleReply,
  SettledSet,
  WithdrawnReply,
  WorkerEnv,
  WorkerEnvelope,
  WorkerEvent,
  WorkerRequest,
  WriteSetNote,
} from './protocol.ts'
import { workerTally } from './statements.ts'

const port = parentPort
if (port === null) throw new Error('writer.ts must run in a Worker')
const env = workerData as WorkerEnv
const state: WorkerState = {
  db: null,
  modules: new ModuleCache(),
  writeGeneration: null,
  scope: null,
}
const closingFlag = new Int32Array(env.closingFlag)
const closing = (): boolean => Atomics.load(closingFlag, 0) === 1
const runner = new GroupRunner(env, state, closing)
const wal = new WalMaintainer(
  env,
  () => state.db,
  walState =>
    port.postMessage({
      event: 'wal',
      generation: env.generation,
      state: walState,
    } satisfies WorkerEvent),
)
const WITHDRAWABLE: ReadonlySet<WorkerRequest['kind']> = new Set([
  'register_batch',
  'commit',
  'query',
])
const inbox: Queued[] = []
let notify: (() => void) | null = null
let pumping = false

const tally = env.statementReadings ? workerTally() : null

/** One request of the Worker to itself: the write set has been open as long as it may. */
const OWN_SETTLE = 0
const WRITE_SET_MAX_OPERATIONS = 4096
const settledSets: SettledSet[] = []
let lostSet: string | null = null
/** A write set was lost: the Worker ends after it has said so. */
let ending = false
let lingerTimer: NodeJS.Timeout | null = null

function writeSetNote(): WriteSetNote | undefined {
  if (!runner.lingers()) return undefined
  const lost = lostSet
  lostSet = null
  return {
    open: runner.openSince !== null,
    settled: settledSets.splice(0),
    ...(lost === null ? {} : { lost }),
  }
}

const post = (id: number, reply: unknown): void => {
  const statements = tally?.drain() ?? []
  const writeSet = writeSetNote()
  port.postMessage({
    id,
    generation: env.generation,
    reply,
    ...(statements.length === 0 ? {} : { statements }),
    ...(writeSet === undefined ? {} : { writeSet }),
  } satisfies WorkerEnvelope)
}

const tellReadBegan = (id: number): void =>
  port.postMessage({
    event: 'read-began',
    generation: env.generation,
    id,
  } satisfies WorkerEvent)

const tellWriteSet = (): void => {
  const writeSet = writeSetNote()
  if (writeSet === undefined) return
  port.postMessage({
    event: 'write-set',
    generation: env.generation,
    writeSet,
  } satisfies WorkerEvent)
}

/** Commits the open write set before anything that must not see it open. */
function settleWriteSet(): SettleReply {
  if (lingerTimer !== null) clearTimeout(lingerTimer)
  lingerTimer = null
  const outcome = runner.settle()
  if (outcome.kind === 'settled' && outcome.set.operations > 0) settledSets.push(outcome.set)
  if (outcome.kind !== 'lost') return { kind: 'settled' }
  ending = true
  lostSet = outcome.diagnostic
  return { kind: 'lost', diagnostic: outcome.diagnostic }
}

function armLinger(): void {
  const since = runner.openSince
  if (since === null || lingerTimer !== null) return
  const left =
    since +
    env.writeSetLingerMs -
    /* wall-clock: operation-timing -- How long a write set has been open (SPEC write set). */ performance.now()
  lingerTimer = setTimeout(
    () => {
      lingerTimer = null
      inbox.push({
        id: OWN_SETTLE,
        request: { kind: 'settle' },
        arrivedAt:
          /* wall-clock: operation-timing -- How long a write set has been open (SPEC write set). */ performance.now(),
      })
      notify?.()
      void pump()
    },
    Math.max(0, left),
  )
  lingerTimer.unref()
}

function internalError(error: unknown): InternalErrorReply {
  return {
    kind: 'internal_error',
    diagnostic: error instanceof Error ? error.name : 'internal_error',
  }
}

function waitForArrival(ms: number): Promise<void> {
  return new Promise(resolve => {
    const done = (): void => {
      clearTimeout(timer)
      notify = null
      resolve()
    }
    const timer = setTimeout(done, ms)
    notify = done
  })
}

function closeAndExit(): never {
  try {
    state.db?.close()
  } catch {}
  process.exit(0)
}

/** A read of the domain on the write connection: it sees the open write set and leaves it open. */
async function readThrough(
  id: number,
  request: Extract<WorkerRequest, { kind: 'read' }>,
): Promise<unknown> {
  await runLoad({ db: state.db, modules: state.modules, tally }, request.handler)
  tellReadBegan(id)
  const { fatal, ...reply } = await runRead(
    { db: state.db, modules: state.modules, tally },
    request.handler,
    request.input,
  )
  if (fatal !== true) return reply
  ending = true
  if (runner.openSince !== null) {
    runner.abandon()
    lostSet = 'write_set_aborted'
  }
  return reply
}

async function handle(item: Queued): Promise<unknown> {
  const { request } = item
  if (request.kind === 'read') return readThrough(item.id, request)
  const settled = settleWriteSet()
  if (request.kind === 'settle') return settled
  switch (request.kind) {
    case 'open': {
      const reply = await openDomain(env, state, request.create)
      runner.invalidate()
      return reply
    }
    case 'register_batch': {
      const { reply, migrated } = await registerBatchInDomain(
        env,
        state,
        request.registrations,
        request.readersPaused,
      )
      if (migrated) runner.invalidate()
      return reply
    }
    case 'query':
      return runQuery(state, request.identity)
    case 'close':
      try {
        state.db?.close()
      } catch {}
      state.db = null
      return { kind: 'closed' }
    case 'commit':
      throw new Error('a commit runs in a group')
  }
}

async function runGroup(first: Queued): Promise<void> {
  if (!isCommitJob(first)) return
  const jobs = await runner.collect(first, inbox, waitForArrival)
  const posted = new Set<number>()
  if (closing()) {
    for (const job of jobs) post(job.id, { kind: 'withdrawn' } satisfies WithdrawnReply)
    return
  }
  try {
    const result = await runner.run(jobs, (id, reply) => {
      posted.add(id)
      post(id, reply)
    })
    inbox.unshift(...result.unstarted)
    if (result.lost !== undefined) {
      lostSet = result.lost
      tellWriteSet()
    }
    if (result.fatal) closeAndExit()
    if (runner.openOperations >= WRITE_SET_MAX_OPERATIONS) {
      settleWriteSet()
      tellWriteSet()
      if (ending) closeAndExit()
    }
    armLinger()
  } catch (error) {
    const answered = runner.openOperations > 0
    runner.abandon()
    if (state.db !== null) rollbackQuietly(state.db)
    for (const job of jobs) if (!posted.has(job.id)) post(job.id, internalError(error))
    if (answered) {
      lostSet = 'write_set_aborted'
      tellWriteSet()
      closeAndExit()
    }
  }
}

async function dispatch(item: Queued): Promise<void> {
  if (item.request.kind !== 'read') wal.noteCommit()
  if (isCommitJob(item)) return runGroup(item)
  let reply: unknown
  try {
    reply =
      closing() && WITHDRAWABLE.has(item.request.kind)
        ? ({ kind: 'withdrawn' } satisfies WithdrawnReply)
        : await handle(item)
  } catch (error) {
    reply = internalError(error)
  }
  if (item.id === OWN_SETTLE) tellWriteSet()
  else post(item.id, reply)
  if (item.request.kind === 'close' || ending) closeAndExit()
}

async function pump(): Promise<void> {
  if (pumping) return
  pumping = true
  try {
    for (let item = inbox.shift(); item !== undefined; item = inbox.shift()) {
      await dispatch(item)
      maintain()
    }
  } finally {
    pumping = false
  }
}

port.on('message', (message: { id: number; request: Queued['request'] }) => {
  inbox.push({
    id: message.id,
    request: message.request,
    arrivedAt:
      /* wall-clock: operation-timing -- Group collection window and execution slice (SPEC 7.3). */ performance.now(),
  })
  notify?.()
  void pump()
})

function maintain(): void {
  if (closing()) return
  try {
    wal.tick()
  } catch {}
}

setInterval(() => {
  if (!pumping) maintain()
}, env.checkpointIntervalMs).unref()
