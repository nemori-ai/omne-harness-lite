import type { SqliteStorageConfig } from './config.ts'
import { Places } from './places.ts'
import { WaitingQueue, type Acquired, type Flow, type Resource } from './waiting.ts'

export type { Acquired } from './waiting.ts'

type Write = Flow & Readonly<{ requestBytes: number }>

function countedQueue(perDomain: number, global: number): WaitingQueue<Flow> {
  const places = new Places({ perShare: perDomain, perDomain, global })
  return new WaitingQueue<Flow>(
    { fit: need => places.fit(need), take: need => places.take(need) },
    { perDomain, global },
  )
}

export class Admission {
  private readonly writes: WaitingQueue<Write>
  private readonly controls: WaitingQueue<Flow>
  private readonly queries: WaitingQueue<Flow>
  private inFlightBytes = 0
  private responseBytes = 0
  private readonly config: SqliteStorageConfig

  constructor(config: SqliteStorageConfig) {
    this.config = config
    const writes = new Places({
      perShare: config.admissionPerShare,
      perDomain: config.admissionQueueLimit,
      global: config.globalAdmissionLimit,
    })
    const { globalInFlightWriteBytes, maxOperationResponseBytes, globalWriteResponseBytes } = config
    const write: Resource<Write> = {
      fit: need => {
        const counted = writes.fit(need)
        if (counted !== 'fits') return counted
        return this.inFlightBytes + need.requestBytes <= globalInFlightWriteBytes &&
          this.responseBytes + maxOperationResponseBytes <= globalWriteResponseBytes
          ? 'fits'
          : 'global'
      },
      take: need => {
        const giveCount = writes.take(need)
        this.inFlightBytes += need.requestBytes
        this.responseBytes += maxOperationResponseBytes
        return () => {
          giveCount()
          this.inFlightBytes -= need.requestBytes
          this.responseBytes -= maxOperationResponseBytes
        }
      },
    }
    this.writes = new WaitingQueue(write, {
      perDomain: config.admissionQueueLimit,
      global: config.globalAdmissionLimit,
    })
    this.controls = countedQueue(config.controlQueuePerDomain, config.controlQueueGlobal)
    this.queries = countedQueue(config.queryQueuePerDomain, config.queryQueueGlobal)
  }

  reserveWrite(
    flow: Flow,
    requestBytes: number,
    signal?: AbortSignal,
  ): Acquired | Promise<Acquired> {
    return this.writes.acquire({ ...flow, requestBytes }, this.config.admissionWaitMs, signal)
  }

  reserveControl(domain: string): Acquired | Promise<Acquired> {
    return this.controls.acquire({ domain, share: '' }, this.config.admissionWaitMs)
  }

  reserveQuery(domain: string): Acquired | Promise<Acquired> {
    return this.queries.acquire({ domain, share: '' }, this.config.admissionWaitMs)
  }

  close(): void {
    this.writes.close()
    this.controls.close()
    this.queries.close()
  }
}

export class PendingIndex {
  private readonly counts = new Map<string, number>()

  add(key: string): void {
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1)
  }

  remove(key: string): void {
    const left = (this.counts.get(key) ?? 1) - 1
    if (left <= 0) this.counts.delete(key)
    else this.counts.set(key, left)
  }

  has(key: string): boolean {
    return this.counts.has(key)
  }
}
