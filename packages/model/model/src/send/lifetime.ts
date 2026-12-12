import type { ContinuedCall } from '@omne-harness/model-contract'
import type {
  MaterializedLiveTransport,
  MaterializedTransport,
  PreparedTransport,
} from '@omne-harness/model-contract/provider'
import type { SendResource } from './types.ts'

/** The facts only an answer brings: headers alone, a retry or a diagnostic are none. */
const ANSWERS: ReadonlySet<string> = new Set([
  'block-open',
  'block-delta',
  'block-replace',
  'block-seal',
  'account',
  'submitted',
  'product',
])

export class SendLifetime {
  resource: SendResource | undefined
  prepared: PreparedTransport | undefined
  materialized: MaterializedTransport | MaterializedLiveTransport | undefined
  continued?: ContinuedCall
  /** The gate the request passed, told once whether an answer began. */
  gate?: Readonly<{ started(): void; ended(): void }>
  private answered = false
  private closing: Promise<void> | undefined

  saw(fact: unknown): void {
    if (this.answered || !ANSWERS.has((fact as { kind?: string }).kind ?? '')) return
    this.answered = true
    this.gate?.started()
  }

  close(): Promise<void> {
    this.closing ??= this.releaseAll()
    return this.closing
  }
  private async releaseAll(): Promise<void> {
    let failed = false
    for (const release of [
      () => this.materialized?.close(),
      () => this.prepared?.close(),
      () => this.resource?.release(),
    ]) {
      try {
        await release()
      } catch {
        failed = true
      }
    }
    if (!this.answered) this.gate?.ended()
    if (failed) throw new Error('model-send resource-release-failed')
  }
}

export function ownedFacts<F>(
  source: AsyncIterable<F>,
  lifetime: SendLifetime,
  finished: () => void,
): AsyncIterable<F> {
  let handed = false
  return {
    [Symbol.asyncIterator]() {
      if (handed) throw new Error('model-send facts-already-consumed')
      handed = true
      let iterator: AsyncIterator<F> | undefined
      let ended = false
      let queue = Promise.resolve()
      const get = () => (iterator ??= source[Symbol.asyncIterator]())
      const finish = async () => {
        ended = true
        await lifetime.close()
        finished()
      }
      function serial<T>(action: () => Promise<T>): Promise<T> {
        const result = queue.then(action)
        queue = result.then(
          () => undefined,
          () => undefined,
        )
        return result
      }
      return {
        next: () =>
          serial(async () => {
            if (ended) return { done: true, value: undefined }
            try {
              const result = await get().next()
              if (result.done) await finish()
              else lifetime.saw(result.value)
              return result
            } catch {
              await finish()
              throw new Error('model-send fact-stream-failed')
            }
          }),
        return: () =>
          serial(async () => {
            if (!ended) {
              try {
                await get().return?.()
              } catch {
                await finish()
                throw new Error('model-send fact-return-failed')
              }
              await finish()
            } else await lifetime.close()
            return { done: true, value: undefined }
          }),
        throw: () =>
          serial(async () => {
            if (!ended) {
              try {
                if (get().throw) await get().throw?.(new Error('model-send consumer-closed'))
                else await get().return?.()
              } catch {
              } finally {
                await finish()
              }
            } else await lifetime.close()
            throw new Error('model-send consumer-closed')
          }),
      }
    },
  }
}
