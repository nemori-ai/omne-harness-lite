import type { Context } from '@deepseek-ai/cordis'
import type { SwapWay } from '@omne-harness/assembly'
import { openControl, withStop, type ControlPort } from './control-port.ts'
import { answerParent, CONTROL_TOPIC } from './parent-channel.ts'
import type { LoadedRow } from './readiness.ts'
import type { RowSupervision } from './shutdown.ts'
import { isExternalRequest, type createExternals } from './external-live.ts'
import { createSwapper, type SwapInput } from './swap.ts'

type Record = { readonly kind: string } & Readonly<{ [key: string]: unknown }>

export type ServeWatch = Readonly<{
  registry: RowSupervision
  root: Context
  loaded: readonly LoadedRow[]
  undeclared: readonly string[]
  /** How each row is swapped: when what it needs comes back, a row that takes no new process runs again. */
  swapOf?: (row: string) => SwapWay
  stop: AbortSignal
  dependencyDeadlineMs: number
  startDeadlineMs: number
  write: (record: Record) => void
  stderr: (line: string) => void
  /** Where the control port of this run is opened, what a swap needs of the tree, and how a stop is asked. */
  control?: Readonly<{
    stateRoot: string
    stop?: (reason: string) => void
    /** True in a child of the daemon: the daemon holds the port and passes requests on. */
    viaParent?: boolean
    /** Adds or takes away an external row while running; absent where no external row runs. */
    externals?: ReturnType<typeof createExternals>
  }> &
    Pick<SwapInput, 'rows' | 'external' | 'trust' | 'applied' | 'wrap' | 'stopWithin'>
}>

export type Leaving = Readonly<{ code: 0 | 3 | 4; reason: string; row: string }>

function stopRequest(signal: AbortSignal): { promise: Promise<string>; cancel: () => void } {
  const reasonOf = () => (typeof signal.reason === 'string' ? signal.reason : 'stop signal')
  let onAbort = () => {}
  const promise = new Promise<string>(resolve => {
    if (signal.aborted) {
      resolve(reasonOf())
      return
    }
    onAbort = () => resolve(reasonOf())
    signal.addEventListener('abort', onAbort, { once: true })
  })
  return { promise, cancel: () => signal.removeEventListener('abort', onAbort) }
}

/** A run that cannot open its control port serves all the same: it only cannot be told to swap. */
async function controlOf(
  input: ServeWatch,
  hooks: Pick<SwapInput, 'swapped' | 'mismatched'>,
): Promise<ControlPort | undefined> {
  const { control, write, stderr } = input
  if (control === undefined) return undefined
  const { stateRoot, stop, viaParent, externals, ...tree } = control
  const handles = input.registry
  const swapper = createSwapper({
    ...tree,
    loaded: input.loaded,
    write,
    handles,
    standWithinMs: input.startDeadlineMs,
    ...hooks,
  })
  const answer: typeof swapper = async (asking, tell) => {
    if (typeof asking === 'object' && asking !== null && Reflect.get(asking, 'op') === 'status')
      return tell({ kind: 'status', external: externals?.status() ?? [] })
    return externals !== undefined && isExternalRequest(asking)
      ? externals(asking, tell)
      : swapper(asking, tell)
  }
  try {
    const handler = stop === undefined ? answer : withStop(answer, stop)
    const port =
      viaParent === true
        ? answerParent(CONTROL_TOPIC, answer)
        : await openControl(stateRoot, handler)
    // The record does not carry the path: it is the state directory, which stays off the output.
    write({ kind: 'control-port', open: true })
    return port
  } catch (error) {
    stderr(
      `serve: the control port is not open: ${error instanceof Error ? error.message : String(error)}`,
    )
    return undefined
  }
}

/** Serves until someone asks it to stop or the supervision of the rows says the process is to leave. */
export async function serveUntilStop(input: ServeWatch): Promise<Leaving | undefined> {
  const { registry, write, stderr } = input
  if (input.undeclared.length > 0)
    write({ kind: 'row-edges', undeclared: input.undeclared.toSorted() })
  const leaving = Promise.withResolvers<Leaving>()
  const unwatch = registry.watch(
    input.root,
    input.loaded.map(row => ({
      id: row.id,
      fiber: row.fiber,
      swap: input.swapOf?.(row.id) ?? 'restart',
    })),
    {
      dependencyDeadlineMs: input.dependencyDeadlineMs,
      startDeadlineMs: input.startDeadlineMs,
      moved: (row, standing) => write({ kind: 'row-supervision', row, standing }),
      exit: leaving.resolve,
    },
  )
  const control = await controlOf(input, {
    swapped: (row, fiber) => {
      Object.assign(row, { fiber })
      unwatch.replace(row.id, fiber)
    },
    mismatched: row => leaving.resolve({ code: 0, reason: 'swap-mismatch', row }),
  })
  const request = stopRequest(input.stop)
  const won = await Promise.race([request.promise, leaving.promise])
  request.cancel()
  unwatch.stop()
  await control?.close()
  if (typeof won === 'string') {
    stderr(`serve: stop requested: ${won}`)
    return undefined
  }
  write({ kind: 'supervision-exit', row: won.row, reason: won.reason, code: won.code })
  stderr(`serve: row ${won.row}: ${won.reason}; the process leaves`)
  return won
}
