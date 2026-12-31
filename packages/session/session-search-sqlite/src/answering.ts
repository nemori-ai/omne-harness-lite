import { parentPort } from 'node:worker_threads'
import type { ThreadCall, ThreadReply } from './thread.ts'

/** Answers the calls of the thread that started this one, each by the method it names. */
export function answerFrom<S extends object>(store: S): void {
  const port = parentPort!
  port.on('message', ({ id, method, args }: ThreadCall) => {
    try {
      const asked = Reflect.get(store, method) as (...args: readonly unknown[]) => unknown
      port.postMessage({ id, result: asked(...args) } satisfies ThreadReply)
    } catch (cause) {
      port.postMessage({ id, error: String(cause) } satisfies ThreadReply)
    }
  })
}
