import type { Asked } from './types.ts'

const UNANSWERED: Asked<never> = { kind: 'unknown', diagnostic: 'ask_deadline' }

/** An answer that does not come in time, or a question that throws, is not known; it is never asked twice. */
export function within<T>(asking: Promise<Asked<T>>, ms: number): Promise<Asked<T>> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<Asked<T>>(resolve => {
    timer = setTimeout(resolve, ms, UNANSWERED)
    timer.unref()
  })
  return Promise.race([asking.catch(() => UNANSWERED), late]).finally(() => clearTimeout(timer))
}
