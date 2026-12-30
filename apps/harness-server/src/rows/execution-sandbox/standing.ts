import type { Context } from '@deepseek-ai/cordis'

/** Whether this machine has a sandbox for commands: settled once when the server starts, and never changed while it runs. */
export type SandboxStanding =
  | Readonly<{ kind: 'holds' }>
  | Readonly<{ kind: 'none'; why: 'not-listed' | 'no-way-here' | 'does-not-hold'; found?: string }>

const NOT_LISTED: SandboxStanding = Object.freeze({ kind: 'none', why: 'not-listed' })
const standings = new WeakMap<Context, Promise<SandboxStanding>>()

export const sandboxStandingOf = (ctx: Context): Promise<SandboxStanding> =>
  standings.get(ctx.root) ?? Promise.resolve(NOT_LISTED)

export function recordSandboxStanding(ctx: Context, standing: Promise<SandboxStanding>): void {
  ctx.effect(() => {
    standings.set(ctx.root, standing)
    return () => {
      if (standings.get(ctx.root) === standing) standings.delete(ctx.root)
    }
  }, 'execution-sandbox.standing')
}
