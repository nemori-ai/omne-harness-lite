import { registerHooks } from 'node:module'

const EVERY_MS = 1_000

let end: (() => void) | undefined

/** A child of the daemon says it is starting until the start has its outcome. Loading modules holds the main
 *  thread and no timer runs, so each module loaded is a step too. */
export function beginStartBeat(argv: readonly string[], everyMs = EVERY_MS): void {
  if (process.send === undefined || !argv.includes('--role')) return
  let saidAt = Number.NEGATIVE_INFINITY
  const step = (): void => {
    const now =
      /* wall-clock: operation-timing -- how long ago this process last said it is starting */ performance.now()
    if (now - saidAt < everyMs || !process.connected) return
    saidAt = now
    process.send?.({ control: 'starting' }, () => undefined)
  }
  const hooks = registerHooks({
    load(url, context, nextLoad) {
      step()
      return nextLoad(url, context)
    },
  })
  const timer = setInterval(step, everyMs)
  timer.unref()
  end = () => {
    clearInterval(timer)
    hooks.deregister()
    end = undefined
  }
}

export const endStartBeat = (): void => end?.()
