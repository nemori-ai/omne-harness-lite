import type { LiveTimer } from './segments.ts'

export const TURN_WRITE_CAP_MS = 5000

export type TurnWriteGate = Readonly<{
  onCallerDelta(): void
  onModelCommitted(): void
  sendContext(message: Readonly<Record<string, unknown>>): void
  flush(): void
  end(): void
}>

/** Buffers mid-turn context appends while an unanswered caller turn is active, flushing on commit or safety cap. */
export function createTurnWriteGate(
  emit: (message: Readonly<Record<string, unknown>>) => void,
  timer: LiveTimer,
  capMs: number = TURN_WRITE_CAP_MS,
): TurnWriteGate {
  let holding = false
  let cancelCap: (() => void) | null = null
  const queue: Readonly<Record<string, unknown>>[] = []

  const clearCap = () => {
    cancelCap?.()
    cancelCap = null
  }

  const flush = () => {
    holding = false
    clearCap()
    for (const msg of queue.splice(0)) emit(msg)
  }

  return {
    onCallerDelta() {
      holding = true
      clearCap()
      cancelCap = timer(capMs, flush)
    },
    onModelCommitted() {
      if (holding || queue.length > 0) flush()
    },
    sendContext(message) {
      if (!holding) {
        emit(message)
        return
      }
      const prev = queue.at(-1)
      if (
        prev !== undefined &&
        prev['delegation_id'] === message['delegation_id'] &&
        prev['content'] === message['content']
      ) {
        queue[queue.length - 1] = message
        return
      }
      queue.push(message)
    },
    flush,
    end() {
      holding = false
      clearCap()
      queue.length = 0
    },
  }
}
