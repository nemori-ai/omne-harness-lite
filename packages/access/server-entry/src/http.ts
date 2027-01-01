import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type {
  CallerToKeep,
  CredentialedCall,
  InProcessAnswer,
  InProcessCall,
  KeptCaller,
} from '@omne-harness/access-cordis-contract'
import {
  LOOPBACK_ADDRESS,
  OUTPUT_LIMITS,
  ServerEntryConfigError,
  checkConfig,
  readLimits,
  type ServerEntryConfig,
} from './config.ts'
import { accessContribution } from './availability/availability.ts'
import type { RegistryForEntry } from './registry/registry.ts'
import { writeBare } from './pipeline/answer.ts'
import {
  createCallerKeeping,
  createCredentialCalls,
  createForwardedCalls,
  createInProcessCalls,
} from './pipeline/in-process.ts'
import {
  createPipeline,
  type ForwardedAnswer,
  type ForwardedCall,
  type PipelineAccess,
  type Pipeline,
  type RequestSlots,
} from './pipeline/pipeline.ts'

export type Listening = Readonly<{ address: string; port: number }>

export type ServerEntryAccess = Omit<PipelineAccess, 'registry'> & {
  readonly registry: RegistryForEntry
}

export interface ServerEntry {
  start(): Promise<Listening>
  stop(): Promise<void>
  call(input: InProcessCall): Promise<InProcessAnswer>
  callWithToken(input: CredentialedCall): Promise<InProcessAnswer>
  keepCaller(input: CallerToKeep): Promise<KeptCaller>
  callForwarded(input: ForwardedCall): Promise<ForwardedAnswer>
  /** Whether an observation of the unit is open: somebody watches it. */
  unitWatched(unit: string): boolean
  endUnitObservations(unit: string): void
}

const UNAVAILABLE: InProcessAnswer = { kind: 'not-executed', reason: 'unavailable' }
const NOT_KEPT: KeptCaller = { outcome: 'basis-unavailable' }

/** The two ways of doing an operation inside the server, for a login found again or on a caller token, and the sealing of a caller into a token. */
function inProcessOf(access: ServerEntryAccess | undefined, config: ServerEntryConfig) {
  if (access === undefined) return undefined
  const limits = {
    bodyLimits: config.maxBodyBytes,
    readLimits: (maxBytes: number) => readLimits(config, maxBytes),
    writeLimits: OUTPUT_LIMITS,
  }
  return {
    call: createInProcessCalls(access, limits),
    withToken: createCredentialCalls(access, limits),
    forwarded: createForwardedCalls(access, limits),
    keep: createCallerKeeping(access),
  }
}

function listenOn(created: Server, config: ServerEntryConfig): Promise<Listening> {
  return new Promise<Listening>((resolve, reject) => {
    const failed = (error: Error): void => reject(error)
    created.once('error', failed)
    const socketPath = config.listenPath
    if (socketPath !== undefined) {
      created.listen(socketPath, () => {
        created.off('error', failed)
        resolve({ address: socketPath, port: 0 })
      })
      return
    }
    created.listen(config.listenPort, LOOPBACK_ADDRESS, () => {
      created.off('error', failed)
      const address = created.address()
      if (address === null || typeof address === 'string') {
        reject(new ServerEntryConfigError('server-entry: the listener has no address'))
        return
      }
      resolve({ address: address.address, port: address.port })
    })
  })
}

export function createServerEntry(input: {
  readonly config: ServerEntryConfig
  readonly access?: ServerEntryAccess
}): ServerEntry {
  const config = checkConfig(input.config)

  let server: Server | undefined
  let listening: Listening | undefined
  let halting = new AbortController()
  let inFlight = 0
  let activeRequests = 0
  const drained: (() => void)[] = []

  const slots: RequestSlots = {
    take: res => {
      if (activeRequests >= config.maxInFlightRequests) return undefined
      activeRequests += 1
      let held = true
      const release = (): void => {
        if (!held) return
        held = false
        activeRequests -= 1
        res.off('close', release)
      }
      res.once('close', release)
      return release
    },
  }
  const pipeline: Pipeline | undefined =
    input.access === undefined
      ? undefined
      : createPipeline(input.access, {
          loopback: LOOPBACK_ADDRESS,
          bodyLimits: config.maxBodyBytes,
          readLimits: maxBytes => readLimits(config, maxBytes),
          writeLimits: OUTPUT_LIMITS,
          slots,
          observations: config.observation,
          heartbeatMs: config.heartbeatIntervalMs,
        })

  const inProcess = inProcessOf(input.access, config)

  const settle = (): void => {
    inFlight -= 1
    if (inFlight === 0) for (const resolve of drained.splice(0)) resolve()
  }

  const notFound = async (_req: IncomingMessage, res: ServerResponse): Promise<void> => {
    writeBare(res, 404)
  }

  const onRequest = (req: IncomingMessage, res: ServerResponse): void => {
    if (halting.signal.aborted) {
      res.destroy()
      return
    }
    inFlight += 1
    const finished = new Promise<void>(resolve => {
      res.once('close', resolve)
    })
    const route = pipeline === undefined ? notFound : pipeline.handle
    route(req, res, halting.signal)
      .catch(() => {
        if (!res.headersSent) writeBare(res, 500)
        else res.destroy()
      })
      .finally(() => {
        void finished.then(settle)
      })
  }

  let takeDownAccess: (() => Promise<void>) | undefined
  return {
    call: async call => (inProcess === undefined ? UNAVAILABLE : inProcess.call(call)),
    callWithToken: async call =>
      inProcess === undefined ? UNAVAILABLE : inProcess.withToken(call),
    keepCaller: async caller => (inProcess === undefined ? NOT_KEPT : inProcess.keep(caller)),
    callForwarded: async call =>
      inProcess === undefined ? { kind: 'answer', answer: UNAVAILABLE } : inProcess.forwarded(call),
    unitWatched: unit => pipeline?.unitWatched(unit) === true,
    endUnitObservations: unit => pipeline?.endUnitObservations(unit),
    start() {
      if (listening !== undefined) return Promise.resolve(listening)
      if (config.listenAddress !== LOOPBACK_ADDRESS)
        return Promise.reject(
          new ServerEntryConfigError(
            `server-entry: listenAddress must be ${LOOPBACK_ADDRESS}; the entry does not rewrite another address`,
          ),
        )
      halting = new AbortController()
      const access = input.access
      try {
        takeDownAccess = access?.registry.own(
          accessContribution(
            access.registry,
            access.availabilityBacklog,
            access.tenantScope,
            access.server,
          ),
        )
      } catch (error) {
        return Promise.reject(error)
      }
      const created = createServer(
        { requireHostHeader: false, requestTimeout: 0, headersTimeout: 60_000 },
        onRequest,
      )
      server = created
      return listenOn(created, config).then(
        answer => {
          listening = answer
          return answer
        },
        error => {
          void takeDownAccess?.()
          takeDownAccess = undefined
          throw error
        },
      )
    },
    async stop() {
      const current = server
      if (current === undefined) return
      server = undefined
      listening = undefined
      const closed = new Promise<void>(resolve => {
        current.close(() => resolve())
      })
      const observations = pipeline?.endObservations()
      halting.abort()
      await observations
      if (inFlight > 0) await new Promise<void>(resolve => drained.push(resolve))
      const takeDown = takeDownAccess
      takeDownAccess = undefined
      await takeDown?.()
      current.closeAllConnections()
      await closed
    },
  }
}
