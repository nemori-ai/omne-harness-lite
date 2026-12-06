import { completedInDirectory, outputPolicyOf } from '../process-result.ts'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import type {
  CommandFacility,
  CommandOutcome,
  FacilityReason,
  FacilityResult,
  ManagedResource,
  ProcessHandle,
  ResidueReport,
} from '@omne-harness/execution-environment-contract'
import {
  createGateReader,
  createOutputBuffer,
  type GateFrame,
  type HostCommands,
  type HostCommandsInput,
  type OutputBuffer,
} from '../host-command.ts'
import type { SessionReader } from './compile.ts'
import { domainReference, type DomainIndex } from './domain-index.ts'
import { killTree } from '../process-tree.ts'
import { macosResidue } from './residue.ts'
import {
  readBootId,
  readIdentity,
  stopRecordedDomain,
  type SessionCoordinate,
  type StopStatus,
} from './session.ts'

export type MacosPrerequisite =
  | 'command-line-tools'
  | 'session-reader'
  | 'bash'
  | 'node-pty'
  | 'spawn-helper'

export type MacosCommandsInput = Omit<
  HostCommandsInput,
  'prerequisites' | 'retained' | 'unavailable'
> &
  Readonly<{
    reader(): Promise<SessionReader>
    domains: DomainIndex | undefined
    unavailable(missing: readonly MacosPrerequisite[]): void
    bootId?: () => Promise<string | undefined>
  }>

type StartRequest = Parameters<CommandFacility<unknown>['start']>[0]
type Event = 'ready' | 'started' | 'spawnFailed' | 'ended' | 'late'

const monotonicMs = () =>
  /* wall-clock: operation-timing -- Bound a start and measure a process duration. */ performance.now()

const gateScript = fileURLToPath(
  new URL(
    import.meta.url.endsWith('.ts') ? './command-gate.ts' : './command-gate.js',
    import.meta.url,
  ),
)

export const gateEnvironment: Readonly<Record<string, string>> = Object.freeze({
  PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
})

const hasNul = (text: string) => text.includes('\u0000')
const invalidPath = (path: string) => !isAbsolute(path) || hasNul(path)

export function macosRequestIssue(request: StartRequest): FacilityReason | undefined {
  if (request.binding.kind !== 'host_machine') return 'unsupported'
  if (request.outputMode !== 'separate' || request.geometry !== undefined) return 'unsupported'
  if (invalidPath(request.executable) || invalidPath(request.cwd)) return 'invalidInput'
  if (request.args.some(arg => typeof arg !== 'string' || hasNul(arg))) return 'invalidInput'
  const invalidVariable = ([name, value]: readonly [string, unknown]) =>
    name === '' || name.includes('=') || hasNul(name) || typeof value !== 'string' || hasNul(value)
  if (Object.entries(request.env).some(invalidVariable)) return 'invalidInput'
  return undefined
}

export const readerMissing = (
  reading: Extract<SessionReader, { kind: 'missing' }>,
): MacosPrerequisite =>
  reading.missing === 'commandLineTools' ? 'command-line-tools' : 'session-reader'

type Entry = {
  readonly resource: ManagedResource
  readonly gate: ChildProcess
  readonly buffer: OutputBuffer
  readonly outcome: Promise<CommandOutcome>
  coordinate: SessionCoordinate | undefined
  gateGone: boolean
  ended: boolean
  confirmed: boolean
  startDirectory?: string
  startedAt: number | undefined
  exit: Extract<GateFrame, { kind: 'exit' }>['exit'] | undefined
  members: number | null
  stopRequested: boolean
  released: boolean
  stopping: Promise<StopStatus> | undefined
  signal: (event: Exclude<Event, 'late'>) => void
  readonly exited: Promise<void>
  sendControl(message: Readonly<Record<string, unknown>>): void
  closeControl(): void
}

function deferred<T>(): Readonly<{ promise: Promise<T>; settle(value: T): void }> {
  let settle: (value: T) => void = () => undefined
  const promise = new Promise<T>(resolve => {
    settle = resolve
  })
  return { promise, settle }
}

const idle = (): void => undefined

function nextEvent(entry: Entry, deadline: number): Promise<Event> {
  return new Promise(resolve => {
    if (entry.ended) return resolve('ended')
    const timer = setTimeout(
      () => {
        entry.signal = idle
        resolve('late')
      },
      Math.max(0, deadline - monotonicMs()),
    )
    entry.signal = event => {
      clearTimeout(timer)
      entry.signal = idle
      resolve(event)
    }
  })
}

export function createMacosHostCommands(input: MacosCommandsInput): HostCommands {
  const { settings, ledger, retention } = input
  const bootIdOf = input.bootId ?? readBootId
  const live = new Set<Entry>()
  const inFlight = new Set<Promise<unknown>>()
  let sealed = false

  const scopeClosed = () =>
    retention !== undefined &&
    (retention.released.aborted || retention.processes?.closed.aborted === true)

  const forceStop = (entry: Entry): Promise<StopStatus> => {
    if (entry.confirmed) return Promise.resolve('confirmed')
    entry.stopping ??= (async (): Promise<StopStatus> => {
      entry.stopRequested = true
      const reading = await input.reader()
      let status: StopStatus = 'unconfirmed'
      const coordinate = entry.coordinate
      if (coordinate === undefined) {
        // The gate leads its own group, so the group is the gate and the command's whole tree.
        if (!entry.gateGone && entry.gate.pid !== undefined) killTree(entry.gate.pid, 'SIGKILL')
        status = await Promise.race([
          entry.exited.then((): StopStatus => 'confirmed'),
          new Promise<StopStatus>(resolve =>
            setTimeout(resolve, settings.stopBoundMs, 'unconfirmed'),
          ),
        ])
      } else if (reading.kind === 'ready')
        status = await stopRecordedDomain({
          reader: reading.path,
          coordinate,
          bootId: await bootIdOf(),
          boundMs: settings.stopBoundMs,
        })
      entry.closeControl()
      let recorded: Awaited<ReturnType<typeof ledger.stopped>> = 'unavailable'
      try {
        recorded = await ledger.stopped(entry.resource.key, status)
      } catch {}
      if (status === 'confirmed' && recorded === 'recorded') {
        await input.domains?.forget(entry.resource.key)
        entry.confirmed = true
        live.delete(entry)
      }
      return status
    })().finally(() => {
      entry.stopping = undefined
    })
    return entry.stopping
  }

  const gracefulStop = async (entry: Entry): Promise<StopStatus> => {
    if (entry.exit === undefined && !entry.ended) {
      entry.sendControl({ c: 'term' })
      const exited = await Promise.race([
        entry.exited.then(() => true),
        new Promise<false>(resolve => setTimeout(resolve, settings.graceMs, false)),
      ])
      if (!exited) {
        try {
          await ledger.stopped(entry.resource.key, 'unconfirmed')
        } catch {}
        return 'unconfirmed'
      }
    }
    return forceStop(entry)
  }

  const dispose = (entry: Entry): ResidueReport => {
    const residue = macosResidue({
      members: entry.members,
      policy: settings.residuePolicy,
      bound: retention?.processes !== undefined,
      sameScope: retention?.scope.ref === input.scope.ref,
      closed: scopeClosed() || entry.released || entry.stopRequested,
    })
    void forceStop(entry)
    return residue
  }

  const launch = (resource: ManagedResource, request: StartRequest, reader: string): Entry => {
    const gate = spawn(process.execPath, [gateScript, resource.key, reader], {
      detached: true,
      cwd: '/',
      env: { ...gateEnvironment },
      stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
    })
    const pipe = gate.stdio[3]
    const writable: Writable | undefined =
      pipe !== null && pipe !== undefined && 'write' in pipe ? pipe : undefined
    writable?.on('error', () => undefined)
    gate.stderr?.resume()
    const buffer = createOutputBuffer({ maxBufferedBytes: settings.maxBufferedBytes })
    const frames = createGateReader({ maxChunkBytes: settings.maxChunkBytes })
    const outcome = deferred<CommandOutcome>()
    const exited = deferred<void>()
    const entry: Entry = {
      resource,
      gate,
      buffer,
      outcome: outcome.promise,
      coordinate: undefined,
      gateGone: false,
      ended: false,
      confirmed: false,
      startedAt: undefined,
      exit: undefined,
      members: null,
      stopRequested: false,
      released: false,
      stopping: undefined,
      signal: idle,
      exited: exited.promise,
      closeControl: () => writable?.end(),
      sendControl: message => {
        if (writable !== undefined && !writable.writableEnded)
          writable.write(`${JSON.stringify(message)}\n`)
      },
    }
    const elapsed = () =>
      entry.startedAt === undefined ? 0 : Math.round(monotonicMs() - entry.startedAt)
    const endOutput = () => {
      if (entry.ended) return
      entry.ended = true
      buffer.close()
      exited.settle()
      entry.signal('ended')
    }
    const onExit = (exit: NonNullable<Entry['exit']>) => {
      const durationMs = elapsed()
      endOutput()
      const residue = dispose(entry)
      outcome.settle({ kind: 'completed', exit, durationMs, output: buffer.summary(), residue })
    }
    const end = () => {
      if (entry.ended) return
      endOutput()
      outcome.settle({
        kind: 'failed',
        reason: 'effectUnknown',
        observedDurationMs: elapsed(),
        output: buffer.summary(),
      })
      if (!entry.confirmed && entry.startedAt !== undefined) void forceStop(entry)
    }
    const apply = (frame: GateFrame) => {
      switch (frame.kind) {
        case 'ready':
          entry.signal('ready')
          break
        case 'started':
          if (frame.cwd !== undefined) entry.startDirectory = frame.cwd
          entry.startedAt = monotonicMs()
          entry.signal('started')
          break
        case 'spawnFailed':
          entry.signal('spawnFailed')
          break
        case 'data':
          buffer.push(frame.stream, frame.bytes)
          break
        case 'dropped':
          break
        case 'exit':
          entry.exit = frame.exit
          entry.members = frame.members
          onExit(frame.exit)
          break
        default: {
          const exhaustive: never = frame
          return exhaustive
        }
      }
    }
    gate.stdout?.on('data', (bytes: Buffer) => {
      if (entry.ended) return
      const step = frames.push(bytes)
      for (const frame of step.frames) apply(frame)
      if (step.kind === 'fault') {
        end()
        void forceStop(entry)
      }
    })
    gate.once('exit', () => {
      entry.gateGone = true
    })
    gate.once('close', end)
    gate.once('error', () => {
      entry.gateGone = true
      end()
    })
    writable?.write(
      `${JSON.stringify({
        executable: request.executable,
        args: request.args,
        cwd: request.cwd,
        env: request.env,
        stdin: request.stdin === undefined ? null : Buffer.from(request.stdin).toString('base64'),
        maxChunkBytes: settings.maxChunkBytes,
      })}\n`,
    )
    live.add(entry)
    return entry
  }

  const handleOf = (entry: Entry, bootId: string): ProcessHandle =>
    Object.freeze({
      process: Object.freeze({ id: entry.resource.key, generation: bootId }),
      outputMode: 'separate',
      output: entry.buffer.output,
      outputPolicy: outputPolicyOf(settings),
      result: entry.outcome,
      stop: (mode: 'graceful' | 'forced') =>
        mode === 'graceful' ? gracefulStop(entry) : forceStop(entry),
    })

  const admit = async (
    request: StartRequest,
  ): Promise<FacilityReason | Readonly<{ reader: string; bootId: string }>> => {
    const issue = macosRequestIssue(request)
    if (issue !== undefined) return issue
    const reading = await input.reader()
    if (reading.kind !== 'ready') {
      input.unavailable([readerMissing(reading)])
      return 'unavailable'
    }
    if (sealed) return 'closed'
    const bootId = await bootIdOf()
    return bootId === undefined ? 'unavailable' : { reader: reading.path, bootId }
  }

  const start = async (request: StartRequest): Promise<FacilityResult<ProcessHandle>> => {
    const requestId = request.requestId
    const rejected = (reason: FacilityReason): FacilityResult<never> => ({
      kind: 'rejected',
      requestId,
      reason,
    })
    const admitted = await admit(request)
    if (typeof admitted === 'string') return rejected(admitted)
    const { reader, bootId } = admitted
    const key = randomUUID()
    const resource: ManagedResource = {
      key,
      provider: input.provider,
      reference: domainReference(key, bootId, input.scope),
    }
    let planned: Awaited<ReturnType<typeof ledger.plan>> = 'unavailable'
    try {
      planned = await ledger.plan(resource)
    } catch {}
    if (planned !== 'recorded') return rejected(planned)
    const deadline = monotonicMs() + settings.startBoundMs
    const entry = launch(resource, request, reader)
    const refuse = async (reason: FacilityReason) => {
      await forceStop(entry)
      return rejected(sealed ? 'closed' : reason)
    }
    const ready = await nextEvent(entry, deadline)
    if (ready === 'late') {
      entry.closeControl()
      return { kind: 'unknown', requestId }
    }
    if (ready !== 'ready' || entry.gate.pid === undefined) return refuse('unavailable')
    const identity = await readIdentity({
      reader,
      pid: entry.gate.pid,
      boundMs: Math.max(1, deadline - monotonicMs()),
    })
    if (identity?.kind !== 'alive' || identity.sid !== entry.gate.pid) return refuse('unavailable')
    const coordinate: SessionCoordinate = {
      bootId,
      sessions: [{ sid: identity.sid, start: identity.start }],
    }
    // The marker exists before GO: a provider that dies after this point leaves a listed domain.
    if (
      input.domains !== undefined &&
      !(await input.domains.record(resource, input.scope, coordinate))
    )
      return refuse('unavailable')
    entry.coordinate = coordinate
    let permit: Awaited<ReturnType<typeof ledger.permit>> = 'unavailable'
    try {
      permit = await ledger.permit(key)
    } catch {}
    if (permit !== 'confirmed') return refuse(permit)
    if (sealed) return refuse('closed')
    entry.sendControl({ c: 'go' })
    const started = await nextEvent(entry, deadline)
    if (started === 'started')
      return completedInDirectory(requestId, handleOf(entry, bootId), entry.startDirectory)
    if (started === 'spawnFailed') return refuse('unavailable')
    return { kind: 'unknown', requestId }
  }

  return Object.freeze({
    facility: {
      containment: 'none' as const,
      start(request: StartRequest) {
        const running = start(request)
        inFlight.add(running)
        return running.finally(() => inFlight.delete(running))
      },
    },
    seal() {
      sealed = true
    },
    inFlight: () => inFlight.size,
    settled: () => Promise.allSettled(inFlight).then(() => undefined),
    async stopAll() {
      const entries = [...live]
      for (const entry of entries) entry.released = true
      await Promise.all(entries.map(entry => forceStop(entry)))
      return [...live].map(entry => entry.resource)
    },
    unconfirmed: () => [...live].map(entry => entry.resource),
  })
}
