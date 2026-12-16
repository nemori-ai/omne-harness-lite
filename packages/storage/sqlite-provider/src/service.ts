import { createServer, connect } from 'node:net'
import type { Socket } from 'node:net'
import type {
  CombinationRegistrationV2,
  CommitNotice,
  CommitOptions,
  CommitRequestV2,
  DomainRef,
  PositionAnswer,
  QueryResultV2,
  ReadOptions,
  ReadRequest,
  ReadResult,
  RegisterResultV2,
  ScopePosition,
  SqlIdentity,
  SqlStorage,
  StandAnswer,
  StandDomain,
  StorageControl,
  StorageNotices,
  StorageScope,
  StorageSyncResult,
} from '@omne-harness/sql-contract'
import {
  attachNotices,
  noticesOf,
  Notices,
  positionsOf,
  type OriginNotice,
  type ScopePositions,
} from './notices.ts'
import { Holds, type HoldAnswer, type StorageHolder } from './holds.ts'
import { Leases, leaseKeyOf, type LeaseRules, type OpenAnswer } from './leases.ts'

/** What a worker asks of the storage service; the options of `read` and `commit` travel with the call. */
export type StorageCall =
  | Readonly<{ op: 'register'; args: readonly [CombinationRegistrationV2] }>
  | Readonly<{ op: 'commit'; args: readonly [CommitRequestV2, CommitOptions?] }>
  | Readonly<{ op: 'query'; args: readonly [SqlIdentity] }>
  | Readonly<{ op: 'read'; args: readonly [ReadRequest, ReadOptions?] }>
  | Readonly<{ op: 'sync'; args: readonly [SyncScope?] }>
  | Readonly<{ op: 'ask'; args: readonly [topic: string, asking: unknown] }>
  | Readonly<{ op: 'open'; args: readonly [domain: string, owner: string, moving?: boolean] }>
  | Readonly<{ op: 'stand'; args: readonly [domain: DomainRef, owner: string, moving?: boolean] }>
  | Readonly<{ op: 'position'; args: readonly [scope: StorageScope] }>
  | Readonly<{ op: 'close'; args: readonly [domain: string, to?: string] }>
  | Readonly<{ op: 'owner'; args: readonly [domain: string] }>
  | Readonly<{ op: 'holders'; args: readonly [domain: string] }>
  | Readonly<{ op: 'left'; args: readonly [owner: string] }>

export type StorageAsks = Readonly<Record<string, (asking: unknown) => Promise<unknown>>>

export type AskAnswer =
  | Readonly<{ kind: 'answered'; answer: unknown }>
  | Readonly<{ kind: 'failed'; diagnostic: string }>
  | Readonly<{ kind: 'unknown'; diagnostic: string }>

type Sync = StorageControl['sync']
type SyncScope = Parameters<Sync>[0]

const NO_SYNC: Sync = () =>
  Promise.resolve({ kind: 'unknown', diagnostic: 'storage_service_serves_no_sync' })

type Answer = Readonly<{ id: number; reply: unknown }> | Readonly<{ id: number; failure: string }>
type Frame = Answer | Readonly<{ notice: CommitNotice }>

/** The storage service stopped answering: what was in flight has no result, and the caller says unknown. */
export class StorageServiceGone extends Error {}

const LEASE_OPS: ReadonlySet<string> = new Set(['open', 'close', 'owner', 'left', 'holders'])

function notInProcess(op: StorageCall['op']): string | undefined {
  if (LEASE_OPS.has(op) || op === 'stand') return 'a lease needs the connection that asks for it'
  return op === 'position' ? 'a position is the service numbering its commits' : undefined
}

type LeaseCall = Extract<StorageCall, { op: 'open' | 'close' | 'owner' | 'left' | 'holders' }>

const isLeaseCall = (call: StorageCall): call is LeaseCall => LEASE_OPS.has(call.op)

function leaseAnswer(leases: Leases, call: LeaseCall, holder: object): unknown {
  switch (call.op) {
    case 'open': {
      const [domain, owner, moving] = call.args
      return leases.open(domain, owner, holder, moving === true) satisfies OpenAnswer
    }
    case 'close': {
      const [domain, to] = call.args
      return leases.close(domain, holder, typeof to === 'string' ? to : null)
    }
    case 'owner':
      return leases.ownerOf(call.args[0]) ?? null
    case 'holders':
      return leases.holders(call.args[0])
    case 'left':
      return leases.leftBy(call.args[0])
  }
}

type Stand = Extract<StorageCall, { op: 'stand' }>['args']

const SERVICE_GONE = { kind: 'unavailable', diagnostic: 'storage_service_gone' } as const

export function positionAnswer(
  positions: ScopePositions | undefined,
  scope: StorageScope,
): PositionAnswer {
  return positions === undefined
    ? { kind: 'unavailable', diagnostic: 'storage_service_numbers_no_commits' }
    : { kind: 'at', position: positions.positionOf(scope) }
}

function stood(
  leases: Leases,
  positions: ScopePositions | undefined,
  [domain, owner, moving]: Stand,
  asking: Readonly<{ holder: object; origin: string }>,
): StandAnswer {
  if (positions === undefined)
    return { kind: 'unavailable', diagnostic: 'storage_service_numbers_no_commits' }
  const key = leaseKeyOf(domain.scope, domain.transactionDomain)
  const answer = leases.stand(key, owner, asking.holder, moving === true)
  if (answer.kind === 'unavailable') return answer
  const at = {
    epoch: answer.epoch,
    committed: positions.positionOf(domain.scope),
    lastByOthers: positions.lastByOthers(domain.scope, asking.origin),
  }
  return answer.kind === 'held'
    ? { kind: 'held', owner: answer.owner, ...at }
    : { kind: 'opened', ...at }
}

function asked(asks: StorageAsks, [topic, asking]: Extract<StorageCall, { op: 'ask' }>['args']) {
  const answer = Object.hasOwn(asks, topic) ? asks[topic] : undefined
  if (answer === undefined) throw new Error('storage_service_serves_no_such_ask')
  return answer(asking)
}

export function dispatchStorage(
  storage: SqlStorage,
  call: StorageCall,
  sync: Sync = NO_SYNC,
  asks: StorageAsks = {},
): Promise<unknown> {
  const refused = notInProcess(call.op)
  if (refused !== undefined) throw new Error(refused)
  switch (call.op) {
    case 'ask':
      return asked(asks, call.args)
    case 'sync':
      return sync(...call.args)
    case 'register':
      return storage.registerCombination(...call.args) as Promise<RegisterResultV2>
    case 'commit':
      return storage.commit(...call.args)
    case 'query':
      return storage.query(...call.args)
    case 'read':
      return storage.read(...call.args)
    default:
      throw new Error('unknown storage operation')
  }
}

const lineOf = (value: unknown): string => `${JSON.stringify(value)}\n`

const commitDomain = (request: CommitRequestV2): string =>
  leaseKeyOf(request.identity.scope, request.identity.transactionDomain)

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function connectionNames(): (socket: Socket) => string {
  const names = new WeakMap<Socket, string>()
  let made = 0
  return socket => {
    const known = names.get(socket)
    if (known !== undefined) return known
    made += 1
    names.set(socket, String(made))
    return String(made)
  }
}

function fanOut(sockets: ReadonlySet<Socket>, originOf: (socket: Socket) => string) {
  return (told: OriginNotice): void => {
    const { origin, ...notice } = told
    const line = lineOf({ notice })
    const own = lineOf({ notice: { ...notice, own: true } })
    for (const socket of sockets)
      if (!socket.destroyed) socket.write(origin === originOf(socket) ? own : line)
  }
}

/** Answers the storage calls of worker processes on a socket of this platform. */
export function serveStorage(
  input: Readonly<{
    socket: string
    storage: SqlStorage
    sync?: Sync
    asks?: StorageAsks
    stop?: AbortSignal
    unlink?(path: string): void
    /** Where the owners of the domains are written down, and which owners the assembly runs. */
    leases?: LeaseRules
  }>,
): Promise<Readonly<{ close(): Promise<void> }>> {
  const sockets = new Set<Socket>()
  const leases = new Leases(input.leases)
  const holders = new WeakMap<Socket, object>()
  const originOf = connectionNames()
  const holderOf = (socket: Socket): object => {
    const known = holders.get(socket)
    if (known !== undefined) return known
    const made = {}
    holders.set(socket, made)
    return made
  }
  const server = createServer({ allowHalfOpen: false }, socket => {
    sockets.add(socket)
    socket.setEncoding('utf8')
    let pending = ''
    socket.on('data', (bytes: string) => {
      pending += bytes
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        if (line === '') continue
        void answer(socket, line)
      }
    })
    const gone = (): void => {
      leases.drop(holderOf(socket))
      sockets.delete(socket)
    }
    socket.on('close', gone)
    socket.on('error', gone)
  })
  const positions = positionsOf(input.storage)
  const serveCall = async (call: StorageCall, socket: Socket): Promise<unknown> => {
    if (call.op === 'position') return positionAnswer(positions, call.args[0])
    if (call.op === 'stand')
      return stood(leases, positions, call.args, {
        holder: holderOf(socket),
        origin: originOf(socket),
      })
    if (isLeaseCall(call)) return leaseAnswer(leases, call, holderOf(socket))
    if (call.op === 'commit') {
      const [request, options] = call.args
      if (!leases.admits(commitDomain(request), holderOf(socket), options?.epoch))
        return { kind: 'unknown', identity: request.identity, diagnostic: 'epoch_not_current' }
      const asked = { ...options, origin: originOf(socket) }
      return dispatchStorage(input.storage, { op: 'commit', args: [request, asked] })
    }
    return dispatchStorage(input.storage, call, input.sync, input.asks)
  }
  const answer = async (socket: Socket, line: string): Promise<void> => {
    let parsed: Readonly<{ id: number; call: StorageCall }>
    try {
      parsed = JSON.parse(line) as Readonly<{ id: number; call: StorageCall }>
    } catch {
      return
    }
    let reply: Answer
    try {
      reply = { id: parsed.id, reply: await serveCall(parsed.call, socket) }
    } catch (error) {
      reply = { id: parsed.id, failure: errorText(error) }
    }
    if (!socket.destroyed) socket.write(lineOf(reply))
  }
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    input.unlink?.(input.socket)
    server.listen(input.socket, () => {
      server.off('error', reject)
      server.on('error', () => undefined)
      const unsubscribe = noticesOf(input.storage)?.subscribe(fanOut(sockets, originOf))
      const close = () =>
        new Promise<void>(done => {
          unsubscribe?.()
          for (const socket of sockets) socket.destroy()
          server.close(() => done())
        })
      input.stop?.addEventListener('abort', () => void close(), { once: true })
      resolve({ close })
    })
  })
}

type Call = (op: StorageCall['op'], args: readonly unknown[]) => Promise<unknown>

/** The four operations over one way to call the service; a service that is gone answers unknown. */
function operationsOver(call: Call): SqlStorage {
  const unknownOf = (error: unknown): boolean => error instanceof StorageServiceGone
  const storage: SqlStorage = {
    database: Object.freeze({}),
    registerCombination: input =>
      (call('register', [input]) as Promise<RegisterResultV2>).catch(error => {
        if (unknownOf(error))
          return {
            kind: 'unknown',
            key: {
              scope: input.scope,
              transactionDomain: input.transactionDomain,
              combinationVersion: input.combinationVersion,
            },
            diagnostic: 'storage_service_gone',
          } satisfies RegisterResultV2
        throw error
      }),
    commit: (input, options) =>
      (
        call('commit', options === undefined ? [input] : [input, options]) as Promise<
          Awaited<ReturnType<SqlStorage['commit']>>
        >
      ).catch(error => {
        if (unknownOf(error))
          return {
            kind: 'unknown',
            identity: input.identity,
            diagnostic: 'storage_service_gone',
          } satisfies Awaited<ReturnType<SqlStorage['commit']>>
        throw error
      }),
    query: identity =>
      (call('query', [identity]) as Promise<QueryResultV2>).catch(error => {
        if (unknownOf(error))
          return { kind: 'unknown', identity, diagnostic: 'storage_service_gone' }
        throw error
      }),
    read: (input, options) =>
      (
        call('read', options === undefined ? [input] : [input, options]) as Promise<ReadResult>
      ).catch(error => {
        if (unknownOf(error))
          return {
            kind: 'unavailable',
            requestKey: input.requestKey,
            reason: 'worker_exited',
            diagnostic: 'storage_service_gone',
          } satisfies ReadResult
        throw error
      }),
  }
  return storage
}

export type UnitOwner = Readonly<{ owner: string; live: boolean }>

const unlessGone = <T, G>(asked: Promise<T>, gone: G): Promise<T | G> =>
  asked.catch((error: unknown) => {
    if (error instanceof StorageServiceGone) return gone
    throw error
  })

export type ServiceStorage = SqlStorage &
  Readonly<{
    sync: Sync
    ask(topic: string, asking: unknown): Promise<AskAnswer>
    open(domain: string, owner: string, moving?: boolean): Promise<OpenAnswer>
    release(domain: string, to?: string): Promise<boolean>
    hold(domain: string, moving?: boolean): Promise<HoldAnswer>
    stand: StandDomain
    position: ScopePosition
    holding(domain: string): number | undefined
    ownerOf(domain: string): Promise<UnitOwner | null | undefined>
    holders(domain: string): Promise<readonly string[] | undefined>
    leftBy(owner: string): Promise<readonly string[]>
    close(): void
  }>

function standingOver(call: Call, holds: Holds, owner: string | undefined): StandDomain {
  return async (domain, moving) => {
    if (owner === undefined)
      return { kind: 'unavailable', diagnostic: 'this connection holds as nobody' }
    const answer = await unlessGone(
      call('stand', [domain, owner, moving === true]) as Promise<StandAnswer>,
      { kind: 'unavailable', diagnostic: 'storage_service_gone' } as const,
    )
    holds.stood(leaseKeyOf(domain.scope, domain.transactionDomain), answer)
    return answer
  }
}

export function connectStorage(
  socket: string,
  options: Readonly<{ holder?: StorageHolder }> = {},
): Promise<ServiceStorage> {
  const waiting = new Map<
    number,
    Readonly<{ resolve(reply: unknown): void; reject(error: Error): void }>
  >()
  let nextId = 1
  let live: Socket | undefined
  let dialing: Promise<Socket> | undefined
  let closed = false
  const local = new Notices(0)
  const gone = (): StorageServiceGone => new StorageServiceGone('storage service gone')
  const holds = new Holds(options.holder, (domain, owner, moving) =>
    unlessGone(call('open', [domain, owner, moving === true]) as Promise<OpenAnswer>, SERVICE_GONE),
  )
  const answered = (line: string): void => {
    let frame: Frame
    try {
      frame = JSON.parse(line) as Frame
    } catch {
      return
    }
    if ('notice' in frame) return void local.deliver(frame.notice)
    const waiter = waiting.get(frame.id)
    waiting.delete(frame.id)
    if (waiter === undefined) return
    if ('failure' in frame) waiter.reject(new Error(frame.failure))
    else waiter.resolve(frame.reply)
  }
  const dial = (): Promise<Socket> =>
    new Promise((resolve, reject) => {
      const connection = connect(socket)
      let pending = ''
      const lost = (): void => {
        if (live === connection) live = undefined
        holds.lost()
        for (const waiter of waiting.values()) waiter.reject(gone())
        waiting.clear()
        reject(gone())
      }
      connection.setEncoding('utf8')
      connection.on('data', (bytes: string) => {
        pending += bytes
        const lines = pending.split('\n')
        pending = lines.pop() ?? ''
        for (const line of lines) if (line !== '') answered(line)
      })
      connection.on('error', lost)
      connection.on('close', lost)
      connection.once('connect', () => {
        live = connection
        resolve(connection)
      })
    })
  /** The live connection, or a new one: a service that came back is reached at the next call. */
  const linked = (): Promise<Socket> => {
    if (closed) return Promise.reject(gone())
    if (live !== undefined) return Promise.resolve(live)
    dialing ??= dial()
      .then(connection => {
        local.deliver({ kind: 'resubscribed' })
        return connection
      })
      .finally(() => {
        dialing = undefined
      })
    return dialing
  }
  const call = async (op: StorageCall['op'], args: readonly unknown[]): Promise<unknown> => {
    const connection = await linked()
    const id = nextId
    nextId += 1
    return new Promise((settle, fail) => {
      waiting.set(id, { resolve: settle, reject: fail })
      connection.write(lineOf({ id, call: { op, args } }))
    })
  }
  return dial().then(() => {
    const storage = operationsOver(call)
    const notices: StorageNotices = {
      subscribe(onNotice) {
        const unsubscribe = local.subscribe(onNotice)
        queueMicrotask(() => {
          try {
            onNotice({ kind: 'resubscribed' })
          } catch {}
        })
        return unsubscribe
      },
    }
    const sync: Sync = scope =>
      (call('sync', scope === undefined ? [] : [scope]) as Promise<StorageSyncResult>).catch(
        error => {
          if (error instanceof StorageServiceGone)
            return { kind: 'unknown', diagnostic: 'storage_service_gone' } as const
          throw error
        },
      )
    const ask: ServiceStorage['ask'] = (topic, asking) =>
      call('ask', [topic, asking]).then(
        (answer): AskAnswer => ({ kind: 'answered', answer }),
        (error: unknown): AskAnswer =>
          error instanceof StorageServiceGone
            ? { kind: 'unknown', diagnostic: 'storage_service_gone' }
            : { kind: 'failed', diagnostic: errorText(error) },
      )
    const release: ServiceStorage['release'] = (domain, to) => {
      holds.released(domain)
      return (call('close', [domain, to]) as Promise<boolean>).catch(error => {
        if (error instanceof StorageServiceGone) return false
        throw error
      })
    }
    const commit: SqlStorage['commit'] = async (input, given) => {
      const under = await holds.under(input, given)
      if ('refused' in under)
        return { kind: 'unknown', identity: input.identity, diagnostic: under.refused }
      return storage.commit(input, under.options)
    }
    const service: ServiceStorage = Object.freeze({
      ...storage,
      commit,
      sync,
      ask,
      open: (domain: string, owner: string, moving?: boolean) => holds.open(domain, owner, moving),
      release,
      hold: (domain: string, moving?: boolean) => holds.hold(domain, moving),
      stand: standingOver(call, holds, options.holder?.owner),
      position: (scope: StorageScope) =>
        unlessGone(call('position', [scope]) as Promise<PositionAnswer>, SERVICE_GONE),
      holders: (domain: string) =>
        unlessGone(call('holders', [domain]) as Promise<readonly string[]>, undefined),
      holding: (domain: string) => holds.epochOf(domain),
      ownerOf: (domain: string) =>
        unlessGone(call('owner', [domain]) as Promise<UnitOwner | null>, undefined),
      leftBy: (owner: string) =>
        unlessGone(call('left', [owner]) as Promise<readonly string[]>, []),
      close: () => {
        closed = true
        live?.destroy()
      },
    })
    attachNotices(service, notices)
    return service
  })
}
