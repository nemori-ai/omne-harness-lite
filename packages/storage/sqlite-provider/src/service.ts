import { createServer, connect } from 'node:net'
import type { Socket } from 'node:net'
import type {
  CombinationRegistrationV2,
  CommitNotice,
  CommitOptions,
  CommitRequestV2,
  QueryResultV2,
  ReadOptions,
  ReadRequest,
  ReadResult,
  RegisterResultV2,
  SqlIdentity,
  SqlStorage,
  StorageControl,
  StorageNotices,
  StorageSyncResult,
} from '@omne-harness/sql-contract'
import { attachNotices, noticesOf, Notices } from './notices.ts'

/** The storage operations a worker asks of the storage service. The first argument of `read`/`commit`
 *  may carry options that only the worker's side decides; they travel with the call. */
export type StorageCall =
  | Readonly<{ op: 'register'; args: readonly [CombinationRegistrationV2] }>
  | Readonly<{ op: 'commit'; args: readonly [CommitRequestV2, CommitOptions?] }>
  | Readonly<{ op: 'query'; args: readonly [SqlIdentity] }>
  | Readonly<{ op: 'read'; args: readonly [ReadRequest, ReadOptions?] }>
  | Readonly<{ op: 'sync'; args: readonly [SyncScope?] }>

type Sync = StorageControl['sync']
type SyncScope = Parameters<Sync>[0]

/** A worker lets an effect leave only on `synced`: a service that cannot say so says unknown. */
const NO_SYNC: Sync = () =>
  Promise.resolve({ kind: 'unknown', diagnostic: 'storage_service_serves_no_sync' })

type Answer = Readonly<{ id: number; reply: unknown }> | Readonly<{ id: number; failure: string }>
type Frame = Answer | Readonly<{ notice: CommitNotice }>

/** The storage service stopped answering: what was in flight has no result, and the caller says unknown. */
export class StorageServiceGone extends Error {}

export function dispatchStorage(
  storage: SqlStorage,
  call: StorageCall,
  sync: Sync = NO_SYNC,
): Promise<unknown> {
  switch (call.op) {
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

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Answers the storage calls of worker processes on a socket of this platform. */
export function serveStorage(
  input: Readonly<{
    socket: string
    storage: SqlStorage
    sync?: Sync
    stop?: AbortSignal
    unlink?(path: string): void
  }>,
): Promise<Readonly<{ close(): Promise<void> }>> {
  const sockets = new Set<Socket>()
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
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => sockets.delete(socket))
  })
  const answer = async (socket: Socket, line: string): Promise<void> => {
    let parsed: Readonly<{ id: number; call: StorageCall }>
    try {
      parsed = JSON.parse(line) as Readonly<{ id: number; call: StorageCall }>
    } catch {
      return
    }
    let reply: Answer
    try {
      reply = {
        id: parsed.id,
        reply: await dispatchStorage(input.storage, parsed.call, input.sync),
      }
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
      const unsubscribe = noticesOf(input.storage)?.subscribe(notice => {
        const line = lineOf({ notice })
        for (const socket of sockets) if (!socket.destroyed) socket.write(line)
      })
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

export type ServiceStorage = SqlStorage & Readonly<{ sync: Sync; close(): void }>

export function connectStorage(socket: string): Promise<ServiceStorage> {
  return new Promise(resolve => {
    const connection = connect(socket)
    const waiting = new Map<
      number,
      Readonly<{ resolve(reply: unknown): void; reject(error: Error): void }>
    >()
    let nextId = 1
    let gone = false
    const failAll = (): void => {
      gone = true
      for (const waiter of waiting.values())
        waiter.reject(new StorageServiceGone('storage service gone'))
      waiting.clear()
    }
    let pending = ''
    const local = new Notices(0)
    connection.setEncoding('utf8')
    connection.on('data', (bytes: string) => {
      pending += bytes
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        if (line === '') continue
        let frame: Frame
        try {
          frame = JSON.parse(line) as Frame
        } catch {
          continue
        }
        if ('notice' in frame) {
          local.deliver(frame.notice)
          continue
        }
        const waiter = waiting.get(frame.id)
        waiting.delete(frame.id)
        if (waiter === undefined) continue
        if ('failure' in frame) waiter.reject(new Error(frame.failure))
        else waiter.resolve(frame.reply)
      }
    })
    connection.on('error', failAll)
    connection.on('close', failAll)
    connection.once('connect', () => {
      const call = (op: StorageCall['op'], args: readonly unknown[]): Promise<unknown> => {
        if (gone) return Promise.reject(new StorageServiceGone('storage service gone'))
        const id = nextId
        nextId += 1
        return new Promise((settle, fail) => {
          waiting.set(id, { resolve: settle, reject: fail })
          connection.write(lineOf({ id, call: { op, args } }))
        })
      }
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
      const notices: StorageNotices = {
        subscribe(onNotice) {
          const unsubscribe = local.subscribe(onNotice)
          queueMicrotask(() => {
            try {
              onNotice({ kind: 'resubscribed' })
            } catch {
              // The subscriber's own failure.
            }
          })
          return unsubscribe
        },
      }
      const sync: Sync = scope =>
        (call('sync', scope === undefined ? [] : [scope]) as Promise<StorageSyncResult>).catch(
          error => {
            if (unknownOf(error))
              return { kind: 'unknown', diagnostic: 'storage_service_gone' } as const
            throw error
          },
        )
      const answered: ServiceStorage = Object.freeze({
        ...storage,
        sync,
        close: () => connection.destroy(),
      })
      attachNotices(answered, notices)
      resolve(answered)
    })
  })
}
