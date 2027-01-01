import { commitCall, UNAVAILABLE, type Answer } from './answers.ts'
import type { RequestJournal } from './ports.ts'
import {
  enqueue,
  headOf,
  isQueued,
  lanesOf,
  leave,
  restore,
  type QueuedRequest,
  type RequestCandidate,
} from './request-queue.ts'

type Settled = Answer<'send-input'> | Answer<'interrupt-input'>

export type Admission = Readonly<{ kind: 'settled'; answer: Settled }> | Readonly<{ kind: 'retry' }>

export type RequestDrain = Readonly<{
  enqueue(candidate: RequestCandidate): Promise<Settled>
  isQueued(tenant: string, session: string, acceptId: string): boolean
  stop(): void
}>

export type RequestDrainInput = Readonly<{
  journal: RequestJournal
  admit(request: QueuedRequest): Promise<Admission>
  limit: number
  retryDelaysMs: readonly number[]
}>

const UNKNOWN: Settled = Object.freeze({ outcome: 'unknown' as const })

function delayAfter(delaysMs: readonly number[], failures: number): number {
  return delaysMs[Math.min(failures, delaysMs.length) - 1] ?? 0
}

export function createRequestDrain(input: RequestDrainInput): RequestDrain {
  const { journal, limit, retryDelaysMs } = input
  let queue = restore(journal.pending)
  let stopped = false
  /** On their way into the journal, or into the session: how each of them ends is not known yet. */
  const underway = new Set<QueuedRequest>()
  const waiters = new Map<QueuedRequest, ((answer: Settled) => void)[]>()
  const draining = new Set<string>()
  const timers = new Map<ReturnType<typeof setTimeout>, () => void>()

  function settled(request: QueuedRequest): Promise<Settled> {
    return new Promise(resolve => {
      waiters.set(request, [...(waiters.get(request) ?? []), resolve])
    })
  }

  function answerWaiters(request: QueuedRequest, answer: Settled): void {
    for (const resolve of waiters.get(request) ?? []) resolve(answer)
    waiters.delete(request)
  }

  function settle(request: QueuedRequest, answer: Settled): void {
    queue = leave(queue, request.tenant, request.session, request.acceptId)
    answerWaiters(request, answer)
  }

  function pause(delayMs: number): Promise<void> {
    return new Promise(resolve => {
      const done = () => {
        clearTimeout(timer)
        timers.delete(timer)
        resolve()
      }
      const timer = setTimeout(done, delayMs)
      timers.set(timer, done)
    })
  }

  async function drain(lane: string, tenant: string, session: string): Promise<void> {
    let failures = 0
    for (;;) {
      const head = headOf(queue, tenant, session)
      if (stopped || head === undefined || underway.has(head)) break
      underway.add(head)
      const admitted = await commitCall(() => input.admit(head))
      if (admitted !== 'unknown' && admitted.kind === 'settled') {
        await journal.append({ kind: 'left', tenant, session, acceptId: head.acceptId })
        underway.delete(head)
        settle(head, admitted.answer)
        failures = 0
        continue
      }
      underway.delete(head)
      if (stopped) {
        answerWaiters(head, UNKNOWN)
        break
      }
      failures += 1
      await pause(delayAfter(retryDelaysMs, failures))
    }
    draining.delete(lane)
  }

  function push(tenant: string, session: string): void {
    const lane = JSON.stringify([tenant, session])
    if (draining.has(lane)) return
    draining.add(lane)
    void drain(lane, tenant, session)
  }

  for (const [tenant, session] of lanesOf(queue)) push(tenant, session)

  return {
    async enqueue(candidate) {
      if (stopped) {
        const { tenant, session, acceptId } = candidate
        return isQueued(queue, tenant, session, acceptId) ? UNKNOWN : UNAVAILABLE
      }
      const decided = enqueue(queue, candidate, limit)
      if (decided.kind === 'limited')
        return { outcome: 'limited', body: { resource: 'pending-inputs', limit } }
      if (decided.kind === 'conflict') return { outcome: 'conflict', body: {} }
      const { request } = decided
      const answer = settled(request)
      if (decided.kind === 'same') return answer
      queue = decided.queue
      underway.add(request)
      const durable = await journal.append({ kind: 'enqueued', ...request })
      underway.delete(request)
      if (!durable) settle(request, UNAVAILABLE)
      else if (stopped) answerWaiters(request, UNKNOWN)
      push(request.tenant, request.session)
      return answer
    },
    isQueued: (tenant, session, acceptId) => isQueued(queue, tenant, session, acceptId),
    stop() {
      stopped = true
      for (const done of Array.from(timers.values())) done()
      timers.clear()
      for (const request of Array.from(waiters.keys()))
        if (!underway.has(request)) answerWaiters(request, UNKNOWN)
    },
  }
}
