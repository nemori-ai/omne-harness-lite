import type { Context } from '@deepseek-ai/cordis'

const stopping = new WeakSet<Context>()

/** The whole server stops, not one row of it: said before anything stops, and never taken back. */
export const holdStopping = (root: Context): void => void stopping.add(root)

/** What is only waited for is left to wait: it is found again after the start, and nothing is decided for want of who has gone. */
export const isStopping = (ctx: Context): boolean => stopping.has(ctx.root)
