import type { Context } from '@deepseek-ai/cordis'

const stopping = new WeakSet<Context>()
const told = new WeakMap<Context, Set<() => void>>()

/** The whole server stops, not one row of it: said before anything stops, and never taken back. */
export function holdStopping(root: Context): void {
  if (stopping.has(root)) return
  stopping.add(root)
  for (const listener of told.get(root) ?? []) listener()
}

/** Told as soon as the server is to stop, before the first row does: for what would only wait. Ends with the scope. */
export function onStopping(ctx: Context, listener: () => void): void {
  const listeners = told.get(ctx.root) ?? new Set()
  told.set(ctx.root, listeners)
  ctx.effect(() => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }, 'server.stopping')
}

/** What is only waited for is left to wait: it is found again after the start, and nothing is decided for want of who has gone. */
export const isStopping = (ctx: Context): boolean => stopping.has(ctx.root)
